import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { VerdantMcpRuntime, type UniversalThreadEvent } from '../../scripts/verdant-mcp-server';
import { createFixtureAssessor } from './releaseQualification.fixture.mjs';
import { readHumanReleaseRequest, signHumanReleaseRequest } from './verdantHumanReleaseSession';
import { REQUIRED_RELEASE_GATES, SPACE_STEWARD_SIGNATURE_SCHEMA } from './verdantSpaceProposals';
import { STEWARD_BOOTSTRAP_SCHEMA, STEWARD_THRESHOLD_SCHEMA } from './verdantStewardship';
import { p256KeyThumbprint, verifyStitchThreadEvent } from './verdantStitchSync';

async function exerciseIssuerSession(kind: 'agent' | 'human', t: TestContext) {
  // Governance folds break equal timestamps by event ID. Advance the fixture clock
  // between dependent actions so the signed records express their required order.
  const clock = t.mock.timers;
  clock.enable({ apis: ['Date'], now: Date.now() });
  const dir = mkdtempSync(join(tmpdir(), 'verdant-human-issuer-test-'));
  let publishCalls = 0;
  const options = {
    cwd: dir, dataDir: join(dir, 'mcp'), custodyDir: join(dir, 'custody'), followedMailboxes: [],
    writeRoutes: [], fetchImpl: async () => new Response('offline fixture', { status: 404 }),
    uiPublishRunner: () => { publishCalls++; throw Error('unexpected publication'); },
  };
  const seed = new VerdantMcpRuntime(options);
  let runtime: VerdantMcpRuntime | undefined;
  try {
    const steward = await seed.ensureInitialized();
    seed.dispose();
    runtime = new VerdantMcpRuntime({ ...options, owners: [{
      role: 'verdantui-release-steward', publicKeyXY: [steward.publicKeyJwk.x!, steward.publicKeyJwk.y!],
    }] });
    const rt = runtime;
    assert.equal((await rt.ensureInitialized()).prismId, steward.prismId);
    const assessor = await createFixtureAssessor();
    const room = await rt.createThread({ title: 'Test release', cardinality: 'dyadic', participants: [
      { prismId: steward.prismId, kind, label: 'Test steward' }, { ...assessor.member, kind: 'agent' },
    ] });
    assert.notEqual(assessor.member.prismId, steward.prismId);
    const readThread = async (threadId: string, viewerPrismId: string) => {
      const res = await rt.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'resources/read',
        params: { uri: 'verdant://thread/' + threadId, viewerPrismId } });
      assert.ok(res?.result, 'thread resource must be available');
      return JSON.parse((res.result as { contents: { text: string }[] }).contents[0].text);
    };
    const sign = async (args: Record<string, unknown>) => {
      const res = await rt.callTool('verdant_space_proposal', args);
      if (res.isError) throw Error(res.content[0].text);
      return JSON.parse(res.content[0].text);
    };
    const session = { principalPrismId: steward.prismId, readThread, sign, subscribe: () => () => {} };
    for (const data of [
      { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] },
      { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 },
    ]) {
      clock.tick(1);
      await rt.sendThreadEvent({ threadId: room.id, kind: 'frame-update', body: 'Fixture stewardship', data });
    }

    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', ...args],
      { cwd: dir, encoding: 'utf8' }).trim();
    git('init', '-q');
    writeFileSync(join(dir, 'test-product.txt'), 'human approval integration fixture\n');
    git('add', '--', 'test-product.txt'); git('commit', '-qm', 'fixture');
    const commit = git('rev-parse', 'HEAD');
    const tree = git('rev-parse', 'HEAD^{tree}');
    const proposalId = 'human-session-fixture';
    const route = { threadId: room.id, proposalId };
    const act = async (action: string, args = {}) => {
      clock.tick(1);
      const result = await rt.callTool('verdant_space_proposal', { action, ...route, ...args });
      assert.equal(result.isError, false, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    await act('create', { context: 'releases', title: 'Fixture', summary: 'Isolated human signature',
      refiners: [steward.prismId], body: { version: '0.0.0', commit, tree } });
    await act('agree'); await act('promote');
    const job = await assessor.attach(rt, room, steward.prismId).job(proposalId, commit, tree);
    const scope = { ...route, viewerPrismId: steward.prismId, revisionDigest: job.revisionDigest };
    const snapshot = async () => (await readThread(room.id, steward.prismId)).events as UniversalThreadEvent[];
    const signatures = async () => (await snapshot()).filter(e => e.data?.schema === SPACE_STEWARD_SIGNATURE_SCHEMA);
    assert.equal(await readHumanReleaseRequest(session, scope), null);
    clock.tick(1);
    await job.report(REQUIRED_RELEASE_GATES.slice(0, -1));
    assert.equal(await readHumanReleaseRequest(session, scope), null);
    await job.report(REQUIRED_RELEASE_GATES.slice(-1));
    assert.equal(await readHumanReleaseRequest(session, scope), null, 'passing results alone do not deliver a request');
    clock.tick(1);
    const requestId = await job.request();
    const request = await readHumanReleaseRequest(session, scope);
    if (kind === 'agent') {
      assert.equal(request, null, 'a helper session must never expose a human signing action');
      const view = await readThread(room.id, steward.prismId);
      const machineRequest = view.execution.declarations.find((d: { signingRequest?: unknown }) => d.signingRequest).signingRequest;
      assert.equal(machineRequest.id, requestId, 'helper fixture has its own valid delivered request');
      assert.equal(view.execution.humanSignerPrismId, undefined);
      await assert.rejects(sign({ action: 'sign', ...route, revisionDigest: job.revisionDigest, signingRequestId: requestId,
        humanSigningSubject: { viewerPrismId: steward.prismId, runId: machineRequest.runId, candidateCommit: commit, candidateTree: tree },
      }), /QUALIFICATION_REFUSED authenticated human signer/);
      assert.equal((await signatures()).length, 0);
      assert.equal(publishCalls, 0);
      return;
    }
    assert.ok(request);
    assert.equal(request.id, requestId);
    assert.equal(request.proposalId, proposalId);
    assert.equal(request.revisionDigest, job.revisionDigest);
    assert.equal(request.candidateCommit, commit);
    assert.equal(request.candidateTree, tree);
    const receipt = (await snapshot()).find(e => e.id === request.id);
    assert.ok(receipt);
    assert.equal(receipt.senderPrismId, assessor.member.prismId);
    assert.equal(receipt.data?.runId, request.runId);
    assert.equal(receipt.data?.steward, steward.prismId);
    assert.equal(receipt.data?.revisionDigest, request.revisionDigest);
    assert.equal(receipt.data?.commit, request.candidateCommit);
    assert.equal(receipt.data?.tree, request.candidateTree);
    const humanThumb = p256KeyThumbprint(steward.publicKeyJwk)!;
    const assessorThumb = p256KeyThumbprint(receipt.publicKeyJwk)!;
    assert.notEqual(humanThumb, assessorThumb);
    const pinnedKeys = new Map([[steward.prismId, humanThumb], [assessor.member.prismId, assessorThumb]]);
    assert.equal((await verifyStitchThreadEvent({ thread: room, pinnedKeys, event: receipt })).ok, true);
    assert.equal(await readHumanReleaseRequest(session, { ...scope, viewerPrismId: assessor.member.prismId }), null);
    const otherView = await readThread(room.id, assessor.member.prismId);
    assert.ok(!otherView.execution?.humanSignerPrismId);
    assert.ok(!otherView.execution?.declarations?.some((d: {signingRequest?: unknown}) => d.signingRequest));
    await assert.rejects(signHumanReleaseRequest(session, scope, { ...request, id: 'stale-fixture-request' }));
    const matchingArgs = { action: 'sign', ...route, revisionDigest: job.revisionDigest, signingRequestId: requestId,
      humanSigningSubject: { viewerPrismId: steward.prismId, runId: request.runId, candidateCommit: commit, candidateTree: tree } };
    await assert.rejects(sign({ ...matchingArgs, signingRequestId: 'stale-fixture-request' }), /ERR_SIGNING_REQUEST_MISMATCH/);
    for (const override of [{ candidateTree: commit }, { candidateCommit: tree }, { runId: 'other-fixture-job' }]) {
      await assert.rejects(sign({ ...matchingArgs, humanSigningSubject: { ...matchingArgs.humanSigningSubject, ...override } }),
        /ERR_SIGNING_REQUEST_MISMATCH/);
    }
    await assert.rejects(sign({ ...matchingArgs, humanSigningSubject: {
      ...matchingArgs.humanSigningSubject, viewerPrismId: assessor.member.prismId,
    } }), /QUALIFICATION_REFUSED authenticated human signer/);
    assert.equal((await signatures()).length, 0);
    clock.tick(1);
    const eventId = await signHumanReleaseRequest(session, scope, request);
    const signed = await signatures();
    assert.equal(signed.length, 1);
    assert.equal(signed[0].id, eventId);
    assert.equal(signed[0].senderPrismId, steward.prismId);
    assert.equal(signed[0].senderKind, 'human');
    assert.equal(signed[0].data?.proposalId, proposalId);
    assert.equal(signed[0].data?.revisionDigest, job.revisionDigest);
    assert.equal(signed[0].data?.signingRequestId, requestId);
    assert.equal((await verifyStitchThreadEvent({ thread: room, pinnedKeys, event: signed[0] })).ok, true);
    assert.equal(publishCalls, 0);
  } finally {
    (runtime ?? seed).dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('human issuer session signs the displayed release request with the human key only after actual predecessor delivery',
  t => exerciseIssuerSession('human', t));
test('helper with a delivered request and steward authority cannot sign through the human session',
  t => exerciseIssuerSession('agent', t));
