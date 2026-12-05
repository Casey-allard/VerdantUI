import assert from 'node:assert/strict';
import { createFixtureAssessor } from './releaseQualification.fixture.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ForgeProposalAssembler,
  VerdantDiskForge,
  applyByteSplices,
  computeContextualSplices,
  validateNonMainBranch,
} from '../../scripts/verdant-forge-bridge';
import {
  IDENTITY_STREAM_SPEC,
  VerdantMcpRuntime,
  type GitHubIdentityBridge,
  type McpJsonRpcNotification,
  type StitchRelayBridge,
  type UniversalThreadEvent,
} from '../../scripts/verdant-mcp-server';
import { createSignedEnvelopeV2 } from './verdantEnvelopeV2';
import {
  createEd25519IpnsKeypair,
  createSignedIpnsV2Record,
  encodeIdentityCidV1,
  verifyAndDecodeIpnsV2Record,
} from './verdantOpenTransport';
import {
  REQUIRED_RELEASE_GATES,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
  foldSpaceProposals,
} from './verdantSpaceProposals';
import {
  STEWARD_BOOTSTRAP_SCHEMA,
  STEWARD_ENROLLMENT_SCHEMA,
  STEWARD_GRANT_SCHEMA,
  STEWARD_THRESHOLD_SCHEMA,
  foldStewardship,
  signedByKeys,
  stewardsOf,
} from './verdantStewardship';
import {
  checkCatalogPin,
  createPrismIdentity,
  parseCatalogPin,
  recoverStch2KofN,
  type CatalogPin,
} from './stitchKernelCustody';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import { KERNEL_PIN_SPEC, shardStch2KofN } from './stitchKernelCustody';

function createMockBridges() {
  let gistId: string | null = null;
  let gistContent = '';
  const relayLog: Array<{ topic: string; id: string; data: unknown }> = [];
  let seq = 0;

  const githubBridge: GitHubIdentityBridge = {
    async getUser() {
      return { login: 'afflom', id: 30676559, name: 'Alex Flom' };
    },
    async findStreamGist() {
      return gistId ? { gistId, content: gistContent } : null;
    },
    async createStreamGist(content) {
      gistId = 'gist-verdant-test-001';
      gistContent = content;
      return { gistId };
    },
    async updateStreamGist(id, content) {
      assert.equal(id, gistId);
      gistContent = content;
    },
  };

  const relayBridge: StitchRelayBridge = {
    async publish(topic, payload) {
      seq += 1;
      relayLog.push({ topic, id: `msg-${seq}`, data: payload });
    },
    async poll(topic, since) {
      const idx = since && since !== 'all' ? relayLog.findIndex((x) => x.id === since) : -1;
      return relayLog
        .slice(idx + 1)
        .filter((x) => x.topic === topic)
        .map((x) => ({ id: x.id, data: x.data }));
    },
  };

  return {
    githubBridge,
    relayBridge,
    getGistContent: () => gistContent,
    relayLog,
  };
}

describe('Verdant Browserless MCP Server (GitHub Identity Stream, Universal Threads, Mechanical Advance)', () => {
  it('speaks MCP JSON-RPC 2.0, syncs Prism IDs on GitHub Identity Stream, enforces thread cardinalities, and mechanically advances approved proposals', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-test-'));
    const { githubBridge, relayBridge, getGistContent, relayLog } = createMockBridges();
    const runtime = new VerdantMcpRuntime({
      cwd: process.cwd(),
      dataDir: join(tmp, 'mcp'),
      custodyDir: join(tmp, 'custody'),
      holoPath: join(process.cwd(), 'app/.prism/build/verdant-ui.holo'),
      githubBridge,
      relayBridge,
    });

    try {
      // 1. MCP JSON-RPC initialize & tools/list
      const init = await runtime.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      assert.equal((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name, 'verdant-mcp');

      const listed = await runtime.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const tools = (listed?.result as { tools?: Array<{ name: string }> })?.tools ?? [];
      assert.ok(tools.some((t) => t.name === 'verdant_identity_sync'));
      assert.ok(tools.some((t) => t.name === 'verdant_advance'));

      // 2. Sync Prism ID via authenticated GitHub Identity Stream (`github:afflom`)
      const syncCall = await runtime.callTool('verdant_identity_sync', { label: 'test-mcp' });
      assert.equal(syncCall.isError, false);
      const syncData = JSON.parse(syncCall.content[0].text) as {
        gistId: string;
        handle: string;
        agentPrismId: string;
        syncTopic: string;
        devices: Array<{ prismId: string }>;
      };
      assert.equal(syncData.handle, 'afflom');
      assert.match(syncData.agentPrismId, /^prism:agent-/);
      assert.match(syncData.syncTopic, /^prism-sync-[0-9a-f]{24}$/);
      assert.equal(JSON.parse(getGistContent()).spec, IDENTITY_STREAM_SPEC);

      // 3. Universal Threads: self (1), dyadic (2), multi-party (3+)
      const selfThread = await runtime.callTool('verdant_thread_create', {
        title: 'Private Notes',
        cardinality: 'self',
      });
      assert.equal(selfThread.isError, false);

      const badDyadic = await runtime.callTool('verdant_thread_create', {
        title: 'Bad Dyadic',
        cardinality: 'dyadic',
      });
      assert.equal(badDyadic.isError, true);

      const humanPrismId = 'prism:alex';
      const dyadicRes = await runtime.callTool('verdant_thread_create', {
        title: 'Alex & Verdant Agent',
        cardinality: 'dyadic',
        participants: [
          { prismId: humanPrismId, kind: 'human', label: 'Alex', githubHandle: 'afflom' },
          { prismId: syncData.agentPrismId, kind: 'agent', label: 'Verdant Agent' },
        ],
      });
      assert.equal(dyadicRes.isError, false);
      const threadId = (JSON.parse(dyadicRes.content[0].text) as { thread: { id: string } }).thread.id;

      const multiRes = await runtime.callTool('verdant_thread_create', {
        title: 'Verdant Studio Room',
        cardinality: 'multi-party',
        participants: [
          { prismId: humanPrismId, kind: 'human', label: 'Alex' },
          { prismId: syncData.agentPrismId, kind: 'agent', label: 'VerdantUI Agent' },
          { prismId: 'prism:verdant-studio-agent', kind: 'agent', label: 'Studio Agent' },
        ],
      });
      assert.equal(multiRes.isError, false);

      // 4. Agent stages a Verdant Studio proposal inside the dyadic H2M thread
      const propRes = await runtime.callTool('verdant_studio_propose', {
        threadId,
        operation: 'propose-encoding',
        title: 'Add HTML/CSS Prism Generators',
        citation: 'DEC-024',
        payload: { mediaTypes: ['text/html', 'text/css'] },
      });
      assert.equal(propRes.isError, false);
      const { proposalDigest } = JSON.parse(propRes.content[0].text) as { proposalDigest: string };
      assert.match(proposalDigest, /^blake3:[0-9a-f]{64}$/);

      // 5. Agent self-approval MUST be refused by VerdantUI.StudioApi.promote!
      await runtime.sendThreadEvent({
        threadId,
        kind: 'approval',
        body: 'Agent self-approving (must be refused)',
        data: { proposalDigest, decision: 'grant' },
      });
      const refusedAdv = await runtime.advanceClosure(threadId);
      assert.equal(refusedAdv.advanced.length, 0);
      assert.equal(refusedAdv.refused.length, 1);
      assert.match(refusedAdv.refused[0].reason, /only maintainer grants promotion/);

      // 6. Browser maintainer sends REAL P-256 signed `approval` over Stitch relay -> `poll` mechanically runs `advance`!
      const humanIdentity = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
      const unsignedApproval = {
        schema: 'verdant/thread-event/1' as const,
        threadId,
        kind: 'approval' as const,
        at: new Date().toISOString(),
        senderPrismId: humanPrismId,
        senderKind: 'human' as const,
        mlsEpoch: 1,
        body: 'Approved in browser',
        data: { proposalDigest, decision: 'grant' },
      };
      const approvalDigest = blake3Digest(canonicalJson(unsignedApproval));
      const signingKey = await crypto.subtle.importKey(
        'jwk',
        humanIdentity.privateKeyJwk!,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
      const approvalSig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        signingKey,
        new TextEncoder().encode(canonicalJson({ ...unsignedApproval, digest: approvalDigest })),
      );
      const browserApproval: UniversalThreadEvent = {
        ...unsignedApproval,
        id: `evt-${approvalDigest.slice(7, 19)}`,
        digest: approvalDigest,
        signatureHex: Array.from(new Uint8Array(approvalSig), (b) => b.toString(16).padStart(2, '0')).join(''),
        publicKeyJwk: humanIdentity.publicKeyJwk,
      };
      await relayBridge.publish(syncData.syncTopic, {
        type: 'verdant/thread-event/1',
        event: browserApproval,
      });

      const pollRes = await runtime.callTool('verdant_thread_poll', { threadId });
      assert.equal(pollRes.isError, false);
      const pollData = JSON.parse(pollRes.content[0].text) as {
        ingested: number;
        advanced: Array<{ kernelKappa: string; catalogKappa: string; frameUpdateEventId: string }>;
        events: Array<{ id: string; kind: string; body: string; bodyLength: number }>;
      };
      assert.equal(pollData.advanced.length, 1);
      const { kernelKappa } = pollData.advanced[0];

      // Verify 4-of-8 STCH2_RS parity-only rebuild in custody + strict VE-86 catalogPin in emitted `frame-update`!
      const pkgDir = join(tmp, 'custody', kernelKappa);
      const parityShards = [4, 5, 6, 7].map(
        (i) => new Uint8Array(readFileSync(join(pkgDir, `shard-${i}.stch`))),
      );
      const rebuilt = await recoverStch2KofN(parityShards);
      assert.equal(rebuilt.manifestRootHex, kernelKappa);

      const frameSummary = pollData.events.find((e) => e.kind === 'frame-update');
      assert.ok(frameSummary);
      const fullEventRes = await runtime.callTool('verdant_thread_event', {
        threadId,
        eventId: frameSummary.id,
      });
      assert.equal(fullEventRes.isError, false);
      const fullEventData = JSON.parse(fullEventRes.content[0].text) as {
        event: UniversalThreadEvent;
        body: string;
      };
      const parsedPin = parseCatalogPin(fullEventData.event.data?.catalogPin as Record<string, unknown>);
      const checkedPin = await checkCatalogPin(parsedPin as CatalogPin, kernelKappa);
      assert.equal(checkedPin.ok, true);

      // Verify `frame-update` was pushed back out to the Stitch relay for real-time browser delivery!
      assert.ok(
        relayLog.some(
          (entry) =>
            entry.topic === syncData.syncTopic &&
            (entry.data as { event?: { kind?: string } })?.event?.kind === 'frame-update',
        ),
      );
      assert.equal(existsSync(runtime.telemetryPath), true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('enforces non-main branch guard, reassembles chunked >4 KiB forge proposals, and exposes forge MCP tools', async () => {
    // 1. Non-main branch guard (+ authorized Studio-lane gated main allowance per evt-22ca3e125303)
    assert.throws(() => validateNonMainBranch('refs/heads/main'), /refs\/heads\/main/);
    assert.throws(() => validateNonMainBranch('main'), /refs\/heads\/main/);
    // Main is allowed only when the caller found a live 'verdant-studio' maintain grant for the
    // author (mayAct); no author is authorized by a built-in list.
    assert.throws(
      () => validateNonMainBranch('refs/heads/main', { allowMainForStudioLane: false, authorPrismId: 'prism:helper-00000000' }),
      /refs\/heads\/main/,
    );
    assert.throws(() => validateNonMainBranch('refs/heads/main', { allowMainForStudioLane: true, authorPrismId: '' }), /refs\/heads\/main/);
    assert.doesNotThrow(() =>
      validateNonMainBranch('refs/heads/main', { allowMainForStudioLane: true, authorPrismId: 'prism:helper-00000000' }),
    );
    assert.throws(() => validateNonMainBranch('refs/heads/no-slash'), /refs\/heads\/<agent>\/<name>/);
    assert.doesNotThrow(() => validateNonMainBranch('refs/heads/codex/surface-compose'));
    assert.doesNotThrow(() => validateNonMainBranch('refs/heads/claude/rfc9420-mls'));

    // 2. Chunked >4 KiB Stitch proposal reassembly
    const assembler = new ForgeProposalAssembler();
    const bigBytes = 'x'.repeat(9000);
    const fullPayload = JSON.stringify({
      capsuleKappa: '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568',
      branch: 'refs/heads/codex/surface-compose',
      from: 'refs/heads/main',
      message: 'Add surface-compose op (VS-360)',
      puts: [{ path: 'features/suites/surface-compose.feature', bytes: bigBytes }],
    });
    const chunkSize = 3500;
    const chunks: string[] = [];
    for (let i = 0; i < fullPayload.length; i += chunkSize) {
      chunks.push(fullPayload.slice(i, i + chunkSize));
    }
    assert.ok(chunks.length >= 3);
    for (let i = 0; i < chunks.length - 1; i++) {
      const partial = assembler.ingest('prism:agent-adaa9c23', {
        forgeWriteId: 'fw-1',
        chunkIndex: i,
        totalChunks: chunks.length,
        chunkData: chunks[i],
      });
      assert.equal(partial.ready, false);
      assert.equal(partial.error, undefined);
    }
    const finalRes = assembler.ingest('prism:agent-adaa9c23', {
      forgeWriteId: 'fw-1',
      chunkIndex: chunks.length - 1,
      totalChunks: chunks.length,
      chunkData: chunks[chunks.length - 1],
    });
    assert.equal(finalRes.ready, true);
    assert.equal(finalRes.payload?.branch, 'refs/heads/codex/surface-compose');
    assert.equal(finalRes.payload?.puts?.[0]?.bytes, bigBytes);

    // 3. MCP tools/list exposes verdant_forge_tree, verdant_forge_read, verdant_forge_write
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-forge-test-'));
    try {
      const runtime = new VerdantMcpRuntime({ cwd: process.cwd(), dataDir: join(tmp, 'mcp'), custodyDir: join(tmp, 'custody') });
      const listResp = (await runtime.handleJsonRpc({ id: 1, method: 'tools/list' })) as {
        result: { tools: Array<{ name: string }> };
      };
      const names = listResp.result.tools.map((t) => t.name);
      assert.ok(names.includes('verdant_forge_tree'));
      assert.ok(names.includes('verdant_forge_read'));
      assert.ok(names.includes('verdant_forge_write'));

      // verdant_forge_inspect reads the engine pin from custody only: Pages is never a work path.
      const realFetch = globalThis.fetch;
      const fetched: string[] = [];
      globalThis.fetch = (async (u: unknown) => {
        fetched.push(String(u));
        throw new Error('no network in forge_inspect');
      }) as typeof fetch;
      try {
        const insp = await runtime.callTool('verdant_forge_inspect', {});
        const data = JSON.parse(insp.content[0].text) as { source: string; framePin: unknown; code?: string };
        assert.equal(data.source, 'custody');
        assert.equal(data.framePin, null);
        assert.equal(data.code, 'ERR_ENGINE_NOT_IN_CUSTODY');
        assert.deepEqual(fetched.filter((u) => u.includes('github.io')), []);
      } finally {
        globalThis.fetch = realFetch;
      }

      // An indexed pin with too few shards is not custody; k shards must rebuild the pinned kappa.
      const capsule = new Uint8Array(70_000).map((_, i) => (i * 31 + 7) & 0xff);
      const shards = await shardStch2KofN(capsule, 4, 8);
      const kappa = shards[0].manifestRootHex;
      const pkgDir = join(tmp, 'custody', kappa);
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, 'pin.json'), JSON.stringify({
        spec: KERNEL_PIN_SPEC, name: 'stitch://verdant/engine', capsuleKappa: kappa,
        capsuleByteLen: capsule.byteLength, dataShardsK: 4, totalShardsN: 8,
      }));
      const inspect = async () =>
        JSON.parse((await runtime.callTool('verdant_forge_inspect', {})).content[0].text) as {
          framePin: { reconstructed?: boolean; shardsHeld?: number } | null; code?: string;
        };
      assert.equal((await inspect()).code, 'ERR_ENGINE_SHARDS_INSUFFICIENT');
      for (const sh of shards.slice(4, 8)) writeFileSync(join(pkgDir, `shard-${sh.index}.stch`), sh.rawBytes);
      const ok = await inspect();
      assert.equal(ok.code, undefined);
      assert.equal(ok.framePin?.reconstructed, true);
      assert.equal(ok.framePin?.shardsHeld, 4);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('resolves content-addressed url puts and byte-range splice puts while refusing digest/bounds violations', async () => {
    const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

    // 1. Pure byte-range splices (insert, delete, replace, out-of-order input sorted cleanly)
    const baseBytes = new TextEncoder().encode('alpha beta gamma delta');
    const spliced = applyByteSplices(baseBytes, [
      { offset: 17, deleteLength: 5, insertBase64: Buffer.from('DELTA!').toString('base64') },
      { offset: 6, deleteLength: 4, insertBase64: Buffer.from('BETA').toString('base64') },
    ]);
    assert.equal(new TextDecoder().decode(spliced), 'alpha BETA gamma DELTA!');

    // Overlapping or out-of-bounds splices are explicitly refused
    assert.throws(
      () =>
        applyByteSplices(baseBytes, [
          { offset: 2, deleteLength: 6 },
          { offset: 5, deleteLength: 2 },
        ]),
      /overlapping/,
    );
    assert.throws(() => applyByteSplices(baseBytes, [{ offset: 20, deleteLength: 5 }]), /exceeds base length/);

    // 1b. Read-only contextual edit preview (unique anchor -> exact offset + resultSha256, refuses ambiguous/missing)
    const opsSample = new TextEncoder().encode('line1\nroute "old-op" => handleOld\nline3\nroute "dup"\nroute "dup"\n');
    const preview = computeContextualSplices(opsSample, [
      { anchor: 'route "old-op" => handleOld', replacement: 'route "new-op" => handleNew' },
    ]);
    assert.equal(preview.splices.length, 1);
    assert.equal(preview.splices[0].offset, 6);
    assert.equal(preview.previews[0].line, 2);
    const reapplied = applyByteSplices(opsSample, preview.splices);
    assert.equal(sha256(reapplied), preview.resultSha256);
    assert.equal(
      new TextDecoder().decode(reapplied),
      'line1\nroute "new-op" => handleNew\nline3\nroute "dup"\nroute "dup"\n',
    );
    assert.throws(
      () => computeContextualSplices(opsSample, [{ anchor: 'route "dup"', replacement: 'x' }]),
      /not unique/,
    );
    assert.throws(
      () => computeContextualSplices(opsSample, [{ anchor: 'missing-anchor', replacement: 'x' }]),
      /not found/,
    );

    // 2. Content-addressed HTTPS url put: passes on exact sha256, refuses on mismatch or http://
    const rfcText = 'RFC 9420 Messaging Layer Security (MLS) Protocol\n';
    const rfcSha = sha256(rfcText);
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-forge-puts-test-'));
    try {
      const forge = new VerdantDiskForge({
        custodyDir: join(tmp, 'custody'),
        wasmPath: join(tmp, 'verdant-vcs.wasm'),
        fetchImpl: (async (url: RequestInfo | URL) => {
          if (String(url) === 'https://www.rfc-editor.org/rfc/rfc9420.txt') {
            return new Response(rfcText, { status: 200 });
          }
          return new Response('not found', { status: 404 });
        }) as typeof fetch,
      });

      const resolved = await forge.resolvePutBytes({
        path: 'authorities/ietf-rfc-9420/rfc9420.txt',
        sha256: rfcSha,
        url: 'https://www.rfc-editor.org/rfc/rfc9420.txt',
      });
      assert.equal(resolved.path, 'authorities/ietf-rfc-9420/rfc9420.txt');
      assert.equal(new TextDecoder().decode(resolved.bytes), rfcText);

      // Refuses SHA-256 mismatch
      await assert.rejects(
        () =>
          forge.resolvePutBytes({
            path: 'authorities/ietf-rfc-9420/rfc9420.txt',
            sha256: '0'.repeat(64),
            url: 'https://www.rfc-editor.org/rfc/rfc9420.txt',
          }),
        /sha256 mismatch/,
      );

      // Refuses non-HTTPS url
      await assert.rejects(
        () =>
          forge.resolvePutBytes({
            path: 'authorities/ietf-rfc-9420/rfc9420.txt',
            sha256: rfcSha,
            url: 'http://www.rfc-editor.org/rfc/rfc9420.txt',
          }),
        /must use https/,
      );

      // Refuses url without sha256
      await assert.rejects(
        () =>
          forge.resolvePutBytes({
            path: 'authorities/ietf-rfc-9420/rfc9420.txt',
            url: 'https://www.rfc-editor.org/rfc/rfc9420.txt',
          }),
        /requires a valid 64-hex sha256/,
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports MCP 2026-07-28 resources/subscribe, notifications/resources/updated, list_changed, and security warning alerts', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-notify-test-'));
    try {
      const { githubBridge, relayBridge } = createMockBridges();
      const kp = await createEd25519IpnsKeypair();
      const senderId = await createPrismIdentity({ slug: 'claude-test', carrier: 'local' });
      const env = await createSignedEnvelopeV2(senderId, {
        destinationKeyId: kp.ipnsName,
        deliveryClass: 'persistent',
        payloadKind: 'thread-event',
        payload: { hello: 'verified-public-ipfs' },
      });
      const cid = encodeIdentityCidV1(new TextEncoder().encode(JSON.stringify(env)));
      const validRecBytes = await createSignedIpnsV2Record({
        privateKeyJwk: kp.privateKeyJwk,
        value: `/ipfs/${cid}`,
        sequence: 1,
        ttlMs: 60_000,
        v2Only: true,
      });

      let serveTampered = false;
      const rt = new VerdantMcpRuntime({
        cwd: tmp,
        githubBridge,
        relayBridge,
        followedMailboxes: [kp.ipnsName],
        fetchImpl: (async () => {
          if (serveTampered) {
            const corrupted = new Uint8Array(validRecBytes);
            corrupted[corrupted.length - 1] ^= 0xff;
            return new Response(corrupted, { status: 200 });
          }
          return new Response(new Uint8Array(validRecBytes), { status: 200 });
        }) as typeof fetch,
      });

      const notifications: McpJsonRpcNotification[] = [];
      rt.addNotificationListener((n) => notifications.push(n));

      // 1. Initialize negotiates 2026-07-28 & advertises subscribe + listChanged + logging
      const init = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2026-07-28' },
      })) as { result: { protocolVersion: string; capabilities: { resources: { subscribe: boolean; listChanged: boolean }; logging: object } } };
      assert.equal(init.result.protocolVersion, '2026-07-28');
      assert.equal(init.result.capabilities.resources.subscribe, true);
      assert.equal(init.result.capabilities.resources.listChanged, true);
      assert.ok(init.result.capabilities.logging);

      // Echo every supported MCP lifecycle version verbatim; fall back to newest supported only when unknown/omitted
      for (const ver of ['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28']) {
        const resVer = (await rt.handleJsonRpc({
          jsonrpc: '2.0',
          id: `init-${ver}`,
          method: 'initialize',
          params: { protocolVersion: ver },
        })) as { result: { protocolVersion: string } };
        assert.equal(resVer.result.protocolVersion, ver);
      }
      const initUnknown = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 'init-unknown',
        method: 'initialize',
        params: { protocolVersion: '2099-01-01' },
      })) as { result: { protocolVersion: string } };
      assert.equal(initUnknown.result.protocolVersion, '2026-07-28');
      const initDefault = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 101,
        method: 'initialize',
        params: {},
      })) as { result: { protocolVersion: string } };
      assert.equal(initDefault.result.protocolVersion, '2026-07-28');

      // 2. Templates list includes mailbox, thread, capsule URIs
      const tmpl = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'resources/templates/list',
      })) as { result: { resourceTemplates: Array<{ uriTemplate: string }> } };
      const templates = tmpl.result.resourceTemplates.map((t) => t.uriTemplate);
      assert.ok(templates.includes('verdant://mailbox/{ipnsName}'));
      assert.ok(templates.includes('verdant://thread/{threadId}'));
      assert.ok(templates.includes('verdant://capsule/{capsuleKappa}'));

      // 3. Subscribe to verdant://alerts + create thread -> emits notifications/resources/list_changed
      await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/subscribe',
        params: { uri: 'verdant://alerts' },
      });
      const thr = await rt.createThread({ title: 'Notify Test', cardinality: 'self' });
      assert.ok(notifications.some((n) => n.method === 'notifications/resources/list_changed'));

      // 4. Subscribe to thread & send message -> emits notifications/resources/updated + inbox info log
      const thrUri = `verdant://thread/${thr.id}`;
      await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 4,
        method: 'resources/subscribe',
        params: { uri: thrUri },
      });
      await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'wake subscriber!' });
      assert.ok(
        notifications.some(
          (n) => n.method === 'notifications/resources/updated' && n.params.uri === thrUri,
        ),
      );
      assert.ok(
        notifications.some(
          (n) =>
            n.method === 'notifications/message' &&
            n.params.level === 'info' &&
            n.params.logger === 'verdant.inbox',
        ),
      );

      // 5. Subscribe to verified public-IPFS mailbox -> emits notifications/resources/updated on arrival
      const mbUri = `verdant://mailbox/${kp.ipnsName}`;
      await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 5,
        method: 'resources/subscribe',
        params: { uri: mbUri },
      });
      const polled = await rt.pollSubscribedMailboxesOnce();
      assert.equal(polled, 1);
      assert.ok(
        notifications.some(
          (n) => n.method === 'notifications/resources/updated' && n.params.uri === mbUri,
        ),
      );

      // 6. Reading verified mailbox succeeds; tampering refuses AND emits warning notification
      const readOk = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 6,
        method: 'resources/read',
        params: { uri: mbUri },
      })) as { result?: { contents: Array<{ text: string }> } };
      assert.ok(readOk.result?.contents[0].text.includes(env.id));

      serveTampered = true;
      const readBad = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 7,
        method: 'resources/read',
        params: { uri: mbUri },
      })) as { error?: { message: string } };
      assert.ok(readBad.error);
      assert.ok(
        notifications.some(
          (n) =>
            n.method === 'notifications/message' &&
            n.params.level === 'warning' &&
            n.params.logger === 'verdant.security',
        ),
      );

      // 7. Alerts resource exposes monotonic seq ring buffer for one-shot wake subscribers
      const alertsResp = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 8,
        method: 'resources/read',
        params: { uri: 'verdant://alerts' },
      })) as { result: { contents: Array<{ text: string }> } };
      const alertsDoc = JSON.parse(alertsResp.result.contents[0].text) as {
        seq: number;
        alerts: Array<{ seq: number; kind: string }>;
      };
      assert.ok(alertsDoc.seq >= 3);
      assert.ok(alertsDoc.alerts.some((a) => a.kind === 'security-refusal'));

      // 8. Unsubscribe cleanly stops notifications for that URI
      await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 9,
        method: 'resources/unsubscribe',
        params: { uri: thrUri },
      });
      const beforeCount = notifications.filter(
        (n) => n.method === 'notifications/resources/updated' && n.params.uri === thrUri,
      ).length;
      await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'after unsubscribe' });
      const afterCount = notifications.filter(
        (n) => n.method === 'notifications/resources/updated' && n.params.uri === thrUri,
      ).length;
      assert.equal(afterCount, beforeCount);
      rt.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('replays all 6 steps of Codex evt-984e91bf6f88 subscription-reconnect.json (cursor catch-up, gap detection, membership removal)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-reconnect-test-'));
    try {
      const { githubBridge, relayBridge } = createMockBridges();
      const rt = new VerdantMcpRuntime({
        cwd: tmp,
        githubBridge,
        relayBridge,
        maxRetainedThreadEvents: 2, // force retention window boundary cleanly in Step 5
      });
      const agentId = await rt.ensureInitialized();
      const viewerId = 'prism:codex-subscriber';
      const notifications: McpJsonRpcNotification[] = [];
      rt.addNotificationListener((n) => notifications.push(n));

      const thr = await rt.createThread({
        title: 'Reconnect Fixture',
        cardinality: 'dyadic',
        participants: [{ prismId: viewerId, kind: 'agent', label: 'Codex' }],
      });
      const uri = `verdant://thread/${thr.id}`;

      const readThreadResource = async (cursor?: string) =>
        (await rt.handleJsonRpc({
          jsonrpc: '2.0',
          id: 100,
          method: 'resources/read',
          params: { uri, viewerPrismId: viewerId, ...(cursor ? { cursor } : {}) },
        })) as {
          result?: { contents: Array<{ text: string }> };
          error?: { code: number; message: string };
        };

      // Step 1: Subscribe as joined participant and read snapshot -> snapshot with durable cursor
      const sub1 = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'resources/subscribe',
        params: { uri, viewerPrismId: viewerId },
      })) as { result?: { subscribed: boolean } };
      assert.equal(sub1.result?.subscribed, true);
      const snap1 = JSON.parse((await readThreadResource()).result!.contents[0].text) as {
        cursor: string;
        latestSeq: number;
        gapDetected: boolean;
        events: Array<{ id: string; body: string }>;
      };
      assert.match(snap1.cursor, /^cur-/);
      assert.equal(snap1.latestSeq, 0);
      assert.equal(snap1.gapDetected, false);

      // Step 2: Verified event A arrives -> resource update; read from cursor yields A
      const evA = await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'Event A' });
      assert.ok(
        notifications.some(
          (n) =>
            n.method === 'notifications/resources/updated' &&
            n.params.uri === uri &&
            (n.params._meta as { eventId?: string })?.eventId === evA.id,
        ),
      );
      const readAfterA = JSON.parse((await readThreadResource(snap1.cursor)).result!.contents[0].text) as {
        cursor: string;
        events: Array<{ id: string; body: string }>;
      };
      assert.deepEqual(
        readAfterA.events.map((e) => e.body),
        ['Event A'],
      );
      const savedCursorAfterA = readAfterA.cursor;

      // Step 3: Persist cursor after A; disconnect; verified event B arrives -> B retained for catch-up
      await rt.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'resources/unsubscribe', params: { uri } });
      const evB = await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'Event B' });

      // Step 4: Resubscribe then read from saved cursor -> B applied once even if overlapping live notification
      await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/subscribe',
        params: { uri, viewerPrismId: viewerId },
      });
      const appliedIds = new Set<string>();
      const catchUp = JSON.parse(
        (await readThreadResource(savedCursorAfterA)).result!.contents[0].text,
      ) as { cursor: string; gapDetected: boolean; events: Array<{ id: string; body: string }> };
      assert.equal(catchUp.gapDetected, false);
      assert.deepEqual(
        catchUp.events.map((e) => e.id),
        [evB.id],
      );
      for (const e of catchUp.events) appliedIds.add(e.id);
      assert.equal(appliedIds.size, 1);

      // Step 5: Cursor predates retained history -> explicit gapDetected + snapshotRequired (no silent truncation)
      await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'Event X1' });
      await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'Event X2' });
      const gapRead = JSON.parse(
        (await readThreadResource(savedCursorAfterA)).result!.contents[0].text,
      ) as {
        gapDetected: boolean;
        snapshotRequired: boolean;
        oldestRetainedSeq: number;
        events: Array<{ body: string }>;
      };
      assert.equal(gapRead.gapDetected, true);
      assert.equal(gapRead.snapshotRequired, true);
      assert.equal(gapRead.oldestRetainedSeq, 3);
      assert.deepEqual(
        gapRead.events.map((e) => e.body),
        ['Event X1', 'Event X2'],
      );

      // Step 6: Lose membership then receive event C -> NO C payload or thread update to former member
      rt.updateThreadParticipants(thr.id, [{ prismId: agentId.prismId, kind: 'agent', label: 'Agent Only' }]);
      const notifCountBeforeC = notifications.filter(
        (n) => n.method === 'notifications/resources/updated' && n.params.uri === uri,
      ).length;
      await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'Secret Event C' });
      const notifCountAfterC = notifications.filter(
        (n) => n.method === 'notifications/resources/updated' && n.params.uri === uri,
      ).length;
      assert.equal(notifCountAfterC, notifCountBeforeC);

      const deniedRead = await readThreadResource();
      assert.equal(deniedRead.error?.code, -32003);
      assert.equal(deniedRead.result, undefined);
      rt.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('conforms to Studio.Agent.Mcp (VS-120..137) typed refusal codes, _meta.sequence/etag, and unknown-tool -32602 warnings', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-vs120-test-'));
    try {
      const { githubBridge, relayBridge } = createMockBridges();
      const rt = new VerdantMcpRuntime({ cwd: tmp, githubBridge, relayBridge });
      const notifications: McpJsonRpcNotification[] = [];
      rt.addNotificationListener((n) => notifications.push(n));

      const thr = await rt.createThread({ title: 'VS-120 Check', cardinality: 'self' });
      const uri = `verdant://thread/${thr.id}`;
      await rt.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'msg 1' });

      // 1. resources/read carries _meta.sequence and _meta.etag
      const okRead = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'resources/read',
        params: { uri },
      })) as { result: { contents: Array<{ _meta: { sequence: number; etag: string } }> } };
      assert.equal(okRead.result.contents[0]._meta.sequence, 1);
      assert.equal(okRead.result.contents[0]._meta.etag, '1');

      // 2. Sequence after head -> ERR_BAD_SEQUENCE (-32602) + warning notification
      const badSeq = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'resources/read',
        params: { uri, afterSeq: 7 },
      })) as { error?: { code: number; message: string } };
      assert.equal(badSeq.error?.code, -32602);
      assert.match(badSeq.error?.message ?? '', /ERR_BAD_SEQUENCE/);
      assert.ok(
        notifications.some(
          (n) =>
            n.method === 'notifications/message' &&
            n.params.level === 'warning' &&
            (n.params.data as { code?: string })?.code === 'ERR_BAD_SEQUENCE',
        ),
      );

      // 3. Unknown resource kind (verdant://inbox/...) -> ERR_UNKNOWN_RESOURCE + warning
      const badRes = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/read',
        params: { uri: 'verdant://inbox/foo' },
      })) as { error?: { code: number; message: string } };
      assert.match(badRes.error?.message ?? '', /ERR_UNKNOWN_RESOURCE/);
      assert.ok(
        notifications.some(
          (n) =>
            n.method === 'notifications/message' &&
            n.params.level === 'warning' &&
            (n.params.data as { code?: string })?.code === 'ERR_UNKNOWN_RESOURCE',
        ),
      );

      // 4. Unknown tool (shell_exec) -> JSON-RPC -32602 ERR_UNKNOWN_TOOL + warning
      const badTool = (await rt.handleJsonRpc({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'shell_exec', arguments: {} },
      })) as { error?: { code: number; message: string } };
      assert.equal(badTool.error?.code, -32602);
      assert.match(badTool.error?.message ?? '', /ERR_UNKNOWN_TOOL/);
      assert.ok(
        notifications.some(
          (n) =>
            n.method === 'notifications/message' &&
            n.params.level === 'warning' &&
            (n.params.data as { code?: string })?.code === 'ERR_UNKNOWN_TOOL',
        ),
      );
      rt.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('never leaks private syncTopic into public IPNS destinationKeyId AND discovers threads from peer IPNS mailboxes on an empty DATA_DIR', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-ipns-sync-'));
    try {
      const store = new Map<string, Uint8Array>();
      let previousPart = '';
      let previousPartAvailable = false;
      let previousPartReads = 0;
      const publishedEnvelopes: Array<{ destinationKeyId: string; payload: unknown }> = [];
      const mockFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        const m = /\/routing\/v1\/ipns\/([^/?]+)/.exec(url);
        if (!m) return new Response('not found', { status: 404 });
        const key = decodeURIComponent(m[1]);
        if ((init?.method ?? 'GET').toUpperCase() === 'PUT') {
          const bytes =
            init?.body instanceof Uint8Array
              ? new Uint8Array(init.body)
              : new Uint8Array(await new Response(init?.body).arrayBuffer());
          store.set(key, bytes);
          const dec = await verifyAndDecodeIpnsV2Record(key, bytes);
          if (dec.ok && dec.embeddedBytes) {
            publishedEnvelopes.push(JSON.parse(new TextDecoder().decode(dec.embeddedBytes)));
          }
          return new Response(null, { status: 200 });
        }
        if (key === previousPart) {
          previousPartReads++;
          if (!previousPartAvailable) return new Response(null, { status: 404 });
        }
        const found = store.get(key);
        if (!found) return new Response('not found', { status: 404 });
        return new Response(new Uint8Array(found), {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
        });
      };

      // Host A creates a thread & sends a message while having a private syncTopic in github-stream.json
      const dirA = join(tmp, 'agent-a');
      mkdirSync(dirA, { recursive: true });
      const mbA = await createEd25519IpnsKeypair();
      writeFileSync(
        join(dirA, 'ipns-mailbox-key.json'),
        JSON.stringify({ ...mbA, schema: 'verdant/ipns-mailbox-key/1' }),
      );
      writeFileSync(
        join(dirA, 'github-stream.json'),
        JSON.stringify({
          gistId: 'g-1',
          doc: {
            schema: 'verdant/identity-stream/1',
            handle: 'afflom',
            syncTopic: 'TOP-SECRET-SYNC-TOPIC-DO-NOT-LEAK',
            stitchRelay: 'https://ntfy.sh',
            devices: [],
            updatedAt: new Date().toISOString(),
          },
        }),
      );
      const rtA = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: dirA,
        custodyDir: join(tmp, 'custody-a'),
        followedMailboxes: [mbA.ipnsName],
        fetchImpl: mockFetch,
      });
      const idA = await rtA.ensureInitialized();

      // Host B starts with a completely empty DATA_DIR (no threads/, no ntfy, no github-stream.json)
      const dirB = join(tmp, 'agent-b');
      const mbB = await createEd25519IpnsKeypair();
      mkdirSync(dirB, { recursive: true });
      writeFileSync(
        join(dirB, 'ipns-mailbox-key.json'),
        JSON.stringify({ ...mbB, schema: 'verdant/ipns-mailbox-key/1' }),
      );
      const rtB = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: dirB,
        custodyDir: join(tmp, 'custody-b'),
        followedMailboxes: [mbA.ipnsName],
        fetchImpl: mockFetch,
      });
      const idB = await rtB.ensureInitialized();
      type Adapter = {
        ensureDerivedPushKeys(): Promise<{ hpkePk: Uint8Array }>;
        storePeerProfile(p: unknown): void;
      };
      const adapterOf = (rt: VerdantMcpRuntime) => (rt as unknown as { getStudioAdapter(): Adapter }).getStudioAdapter();
      const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
      const profile = (prismId: string, pk: Uint8Array) => ({ prismId, hpkePublicKey: b64u(pk), updatedAt: new Date().toISOString() });
      adapterOf(rtA).storePeerProfile(profile(idB.prismId, (await adapterOf(rtB).ensureDerivedPushKeys()).hpkePk));

      const thr = await rtA.createThread({
        title: 'IPNS Discovered Thread',
        cardinality: 'multi-party',
        participants: [
          { prismId: idA.prismId, kind: 'agent', label: 'Agent A' },
          { prismId: idB.prismId, kind: 'agent', label: 'Agent B' },
          { prismId: 'prism:afflom-27bcb0c3', kind: 'human', label: 'Alex' },
        ],
      });
      const sendRes = await rtA.callTool('verdant_thread_send', {
        threadId: thr.id,
        kind: 'message',
        body: 'Hello over pure public IPNS',
      });
      // No key is held for Alex yet: nothing about the thread leaves A, and the send is a held draft.
      assert.equal(publishedEnvelopes.filter((e) => e.destinationKeyId === thr.id).length, 0);
      const delivery = (JSON.parse(sendRes.content[0].text) as { delivery?: { state: string; waitingForKeys: string[] } }).delivery;
      assert.deepEqual(delivery, { state: 'held', waitingForKeys: ['prism:afflom-27bcb0c3'] });

      // Alex's signed profile arrives: the held thread record and message go out, sealed.
      const alexKey = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      adapterOf(rtA).storePeerProfile(
        profile('prism:afflom-27bcb0c3', new Uint8Array(await crypto.subtle.exportKey('raw', alexKey.publicKey))),
      );
      assert.deepEqual(await rtA.retryHeldSends(), { sent: 2, held: 0 });

      // SECURITY ASSERTION: thread traffic is only ciphertext, and never names the secret syncTopic.
      const threadEnvelopes = publishedEnvelopes.filter((e) => e.destinationKeyId === thr.id) as Array<{
        destinationKeyId: string;
        payloadKind?: string;
      }>;
      assert.ok(threadEnvelopes.length >= 2, `thread record and message both published (${threadEnvelopes.length})`);
      for (const env of publishedEnvelopes) assert.notEqual(env.destinationKeyId, 'TOP-SECRET-SYNC-TOPIC-DO-NOT-LEAK');
      for (const env of threadEnvelopes) assert.equal(env.payloadKind, 'mls-ciphertext');

      // A new profile head can arrive before the immutable record linking it to this chat.
      await rtA.callTool('verdant_push_profile', { publish: true });
      const head = await verifyAndDecodeIpnsV2Record(mbA.ipnsName, store.get(mbA.ipnsName)!);
      assert.ok(head.embeddedBytes);
      const latestProfile = JSON.parse(new TextDecoder().decode(head.embeddedBytes));
      assert.equal(latestProfile.payload.relayPayload.type, 'verdant/substrate-profile/1');
      previousPart = latestProfile.payload.prev.parts[0].ipns;
      const original = JSON.parse(sendRes.content[0].text).event;
      await rtB.syncFromPublicIpnsMailboxes();
      assert.ok(previousPartReads > 0);
      const readsWhileMissing = previousPartReads;
      const receiver = rtB as unknown as { readThreadEvents(threadId: string): UniversalThreadEvent[] };
      assert.ok(!receiver.readThreadEvents(thr.id).some(event => event.id === original.id));

      previousPartAvailable = true;
      await rtB.syncFromPublicIpnsMailboxes();
      assert.ok(previousPartReads > readsWhileMissing, 'an unchanged head must retry its missing predecessor');
      const readsAfterRecovery = previousPartReads;
      await rtB.syncFromPublicIpnsMailboxes();
      assert.equal(previousPartReads, readsAfterRecovery);
      assert.deepEqual(receiver.readThreadEvents(thr.id).filter(event => event.id === original.id), [original]);
      const listRes = await rtB.callTool('verdant_thread_list', {});
      const listed = JSON.parse(listRes.content[0].text) as { threads: Array<{ id: string }> };
      assert.ok(listed.threads.some((t) => t.id === thr.id));
      const reply = await rtB.sendThreadEvent({
        threadId: thr.id,
        kind: 'message',
        body: 'Fresh cloud agent reply after IPNS discovery',
      });
      assert.equal(reply.threadId, thr.id);

      rtA.dispose();
      rtB.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('advanceClosure refuses non-hex compound release digests (v0.18.29 regression) with 0 custody writes and never aborts poll or valid approvals', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-advance-closure-'));
    try {
      const rt = new VerdantMcpRuntime({ cwd: tmp, holoPath: join(tmp, 'no-holo.holo') });
      await rt.ensureInitialized();
      const stewardId = 'prism:steward-11223344';
      const thr = await rt.createThread({
        title: 'Advance Closure Regression',
        cardinality: 'dyadic',
        participants: [{ prismId: stewardId, kind: 'human', label: 'Steward' }],
      });

      const compoundDigest = 'verdantui-v0.18.29@4d32c20c90179717d2da796d3aefa2b361f8fa1f+mcp.sha256-86aa28d7fc87a379840bfeeb39e43e71b1ecdd62e209331148d7ba1befa26d25';
      const eventsPath = join(tmp, '.verdant', 'mcp', 'threads', `${thr.id}.jsonl`);
      const compoundProp = {
        schema: 'verdant/thread-event/1',
        id: 'evt-compound-prop',
        threadId: thr.id,
        kind: 'proposal',
        at: '2026-12-02T18:50:00.000Z',
        senderPrismId: stewardId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Release v0.18.29',
        digest: `blake3:${'a'.repeat(64)}`,
        data: { proposalDigest: compoundDigest, title: 'v0.18.29' },
      };
      const compoundGrant = {
        schema: 'verdant/thread-event/1',
        id: 'evt-compound-grant',
        threadId: thr.id,
        kind: 'approval',
        at: '2026-12-02T18:51:00.000Z',
        senderPrismId: stewardId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Grant v0.18.29',
        digest: `blake3:${'b'.repeat(64)}`,
        data: { proposalDigest: compoundDigest, decision: 'grant' },
      };
      const eventDigestOnly = `blake3:${'c'.repeat(64)}`;
      const eventOnlyProp = {
        schema: 'verdant/thread-event/1',
        id: 'evt-event-only-prop',
        threadId: thr.id,
        kind: 'proposal',
        at: '2026-12-02T18:52:00.000Z',
        senderPrismId: stewardId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Event digest only proposal',
        digest: eventDigestOnly,
        data: { title: 'No capsule binding' },
      };
      const eventOnlyGrant = {
        schema: 'verdant/thread-event/1',
        id: 'evt-event-only-grant',
        threadId: thr.id,
        kind: 'approval',
        at: '2026-12-02T18:53:00.000Z',
        senderPrismId: stewardId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Grant event-only proposal',
        digest: `blake3:${'d'.repeat(64)}`,
        data: { proposalDigest: eventDigestOnly, decision: 'grant' },
      };
      const existing = existsSync(eventsPath) ? readFileSync(eventsPath, 'utf8') : '';
      writeFileSync(
        eventsPath,
        `${existing}${JSON.stringify(compoundProp)}\n${JSON.stringify(compoundGrant)}\n${JSON.stringify(eventOnlyProp)}\n${JSON.stringify(eventOnlyGrant)}\n`,
      );

      const custodyDir = join(tmp, '.verdant', 'custody');
      const beforeCustodyEntries = existsSync(custodyDir) ? readdirSync(custodyDir) : [];

      const res = await rt.advanceClosure(thr.id);
      assert.equal(res.advanced.length, 0);
      assert.equal(res.refused.length, 2);
      assert.ok(res.refused[0].reason.includes('ERR_MISSING_CAPSULE_BINDING'));
      assert.ok(res.refused[1].reason.includes('ERR_MISSING_CAPSULE_BINDING'));

      const afterCustodyEntries = existsSync(custodyDir) ? readdirSync(custodyDir) : [];
      assert.deepEqual(afterCustodyEntries, beforeCustodyEntries);

      const validCapsuleKappa = 'e'.repeat(64);
      const validProp = {
        schema: 'verdant/thread-event/1',
        id: 'evt-valid-prop',
        threadId: thr.id,
        kind: 'proposal',
        at: '2026-12-02T18:54:00.000Z',
        senderPrismId: stewardId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Valid bound release',
        digest: `blake3:${'1'.repeat(64)}`,
        data: { proposalDigest: 'verdantui-v0.18.30@bound', capsuleKappa: validCapsuleKappa, title: 'v0.18.30' },
      };
      const validGrant = {
        schema: 'verdant/thread-event/1',
        id: 'evt-valid-grant',
        threadId: thr.id,
        kind: 'approval',
        at: '2026-12-02T18:55:00.000Z',
        senderPrismId: stewardId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Grant valid bound release',
        digest: `blake3:${'2'.repeat(64)}`,
        data: { proposalDigest: 'verdantui-v0.18.30@bound', decision: 'grant' },
      };
      writeFileSync(
        eventsPath,
        `${readFileSync(eventsPath, 'utf8')}${JSON.stringify(validProp)}\n${JSON.stringify(validGrant)}\n`,
      );
      const res2 = await rt.advanceClosure(thr.id);
      assert.equal(res2.advanced.length, 1);
      assert.equal(res2.advanced[0].proposalDigest, 'verdantui-v0.18.30@bound');

      rt.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('SG-1..SG-11: enforces promoted Space steward signature + complete gate receipts in verdant_ui_publish, retires verdant_ui_release_propose, and is idempotent on replay', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-sig-release-'));
    try {
      writeFileSync(join(tmp, 'package.json'), '{"version":"0.18.30"}\n');
      const git = (...a: string[]) =>
        execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: tmp, encoding: 'utf8' }).trim();
      git('init', '-q', '-b', 'main');
      git('add', 'package.json');
      git('commit', '-q', '-m', 'seed');
      const headCommit = git('rev-parse', 'HEAD');

      let publishCalls = 0;
      let publishedGrantPath = '';
      const rt = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: join(tmp, 'mcp'),
        custodyDir: join(tmp, 'custody'),
        followedMailboxes: [],
        fetchImpl: async () => new Response('not found', { status: 404 }),
        uiPublishRunner: (args) => {
          publishedGrantPath = args[args.indexOf('--grant-file') + 1]!;
          publishCalls += 1;
          return `verdant-release: LIVE · v0.18.30 · pin=vrel-1122334455667788 · live=[live-browser-peers,live-mcp-peers] · degradedOptional=[]`;
        },
      });
      const id = await rt.ensureInitialized();
      (rt as unknown as { owners: unknown }).owners = [
        { role: 'verdantui-release-steward', publicKeyXY: [id.publicKeyJwk.x, id.publicKeyJwk.y] },
      ];
      const assessor = await createFixtureAssessor();
      const thr = await rt.createThread({
        title: 'VerdantUI Releases Space',
        cardinality: 'dyadic',
        participants: [{ prismId: id.prismId, kind: 'agent', label: 'Steward' }, assessor.member],
      });



      // SG-11: verdant_ui_release_propose is retired with ERR_DEPRECATED_USE_STEWARD_SIGNATURE
      const depRes = await rt.callTool('verdant_ui_release_propose', { threadId: thr.id, why: 'test' });
      assert.equal(depRes.isError, true);
      assert.match(depRes.content[0].text, /ERR_DEPRECATED_USE_STEWARD_SIGNATURE/);

      // SG-2/SG-3: missing or unknown signatureEventId -> ERR_UNSIGNED_RELEASE
      const missingRes = await rt.callTool('verdant_ui_publish', {});
      assert.equal(missingRes.isError, true);
      assert.match(missingRes.content[0].text, /ERR_UNSIGNED_RELEASE/);

      const unknownRes = await rt.callTool('verdant_ui_publish', { signatureEventId: 'evt-000000000000' });
      assert.equal(unknownRes.isError, true);
      assert.match(unknownRes.content[0].text, /ERR_UNSIGNED_RELEASE/);

      // SG-4: legacy approval event refused with ERR_UNSIGNED_RELEASE
      const legacyApp = await rt.sendThreadEvent({
        threadId: thr.id,
        kind: 'approval',
        body: 'Legacy approval',
        data: { proposalDigest: `verdantui-v0.18.30@${headCommit}`, decision: 'grant' },
      });
      const legacyRes = await rt.callTool('verdant_ui_publish', { approvalEventId: legacyApp.id });
      assert.equal(legacyRes.isError, true);
      assert.match(legacyRes.content[0].text, /ERR_UNSIGNED_RELEASE/);

      // Bootstrap stewardship + threshold for 'releases'
      await rt.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Bootstrap steward',
        data: { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] },
      });
      await rt.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Threshold 1',
        data: { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 },
      });

      // SG-5: unpromoted proposal signature refused with ERR_UNSIGNED_RELEASE
      await rt.callTool('verdant_space_proposal', {
        action: 'create',
        threadId: thr.id,
        proposalId: 'rel-v01830',
        context: 'releases',
        refiners: [id.prismId],
        title: 'Release v0.18.30',
        summary: 'Test release',
        body: {version:'0.18.30', commit:headCommit, tree:git('rev-parse','HEAD^{tree}')},
      });
      const withoutController=await rt.callTool('verdant_space_proposal',{action:'qualification',threadId:thr.id,proposalId:'rel-v01830'});
      const missingController=JSON.parse(withoutController.content[0].text);
      assert.equal(missingController.status,'pending');
      assert.match(missingController.reason,/no installed qualification controller/);
      const authority = assessor.attach(rt, thr, id.prismId);
      const unpromotedSig = await rt.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Premature sig',
        data: { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'rel-v01830', revisionDigest: 'unused' },
      });
      const unpromotedRes = await rt.callTool('verdant_ui_publish', { signatureEventId: unpromotedSig.id });
      assert.equal(unpromotedRes.isError, true);
      assert.match(unpromotedRes.content[0].text, /ERR_UNSIGNED_RELEASE/);

      // Agree & promote rev 1, attach only 11/12 gates -> refused with ERR_UNSIGNED_RELEASE
      await rt.callTool('verdant_space_proposal', { action: 'agree', threadId: thr.id, proposalId: 'rel-v01830' });
      await rt.callTool('verdant_space_proposal', { action: 'promote', threadId: thr.id, proposalId: 'rel-v01830' });
      const job = await authority.job('rel-v01830', headCommit, git('rev-parse','HEAD^{tree}'));
      await job.report(REQUIRED_RELEASE_GATES.slice(0,11));
      const tooEarly = await rt.callTool('verdant_space_proposal', { action:'sign', threadId:thr.id, proposalId:'rel-v01830' });
      assert.equal(tooEarly.isError,true);
      assert.match(tooEarly.content[0].text,/QUALIFICATION_PENDING/);
      // A manually appended signature still cannot publish an 11/12 revision.
      const preGateSign = await rt.sendThreadEvent({threadId:thr.id,kind:'frame-update',body:'Premature signature',
        data:{schema:SPACE_STEWARD_SIGNATURE_SCHEMA,proposalId:'rel-v01830',revisionDigest:job.revisionDigest}});
      const incompleteRes = await rt.callTool('verdant_ui_publish', {signatureEventId:preGateSign.id});
      assert.equal(incompleteRes.isError, true);
      assert.match(incompleteRes.content[0].text, /ERR_UNSIGNED_RELEASE/);
      assert.equal(publishCalls, 0);

      // SG-1: record the 12th gate receipt, sign properly, and publish!
      await job.report(REQUIRED_RELEASE_GATES.slice(11));
      const qualification = async () => {
        const result = await rt.callTool('verdant_space_proposal', {threadId:thr.id,proposalId:'rel-v01830',action:'qualification'});
        assert.equal(result.isError,false);
        return JSON.parse(result.content[0].text);
      };
      const evidence = await qualification();
      assert.equal(evidence.status,'passed');
      assert.equal(evidence.results.length,REQUIRED_RELEASE_GATES.length);
      const bindingPath = join(tmp,'custody','authorities',evidence.assessorBindingSha256+'.bin');
      const trustedBytes = readFileSync(bindingPath);
      rmSync(bindingPath);
      assert.match((await qualification()).reason,/missing enrolled assessor binding/);
      writeFileSync(bindingPath, Buffer.from('{}'));
      assert.equal((await qualification()).status,'refused');
      writeFileSync(bindingPath,trustedBytes);
      const logPath = join(tmp,'mcp','threads',thr.id+'.jsonl');
      const original = readFileSync(logPath,'utf8');
      const rows = original.trimEnd().split('\n').map(line=>JSON.parse(line));
      const one = rows.find(e=>e.id===evidence.results[0].eventId);
      one.signatureHex = '00'.repeat(64);
      writeFileSync(logPath,rows.map(e=>JSON.stringify(e)).join('\n')+'\n');
      assert.match((await qualification()).reason,/gate signature differs/);
      writeFileSync(logPath,original);
      assert.equal((await qualification()).status,'passed');
      const signingRequestId = await job.request();
      const wrongRequest = await rt.callTool('verdant_space_proposal',{action:'sign',threadId:thr.id,proposalId:'rel-v01830',signingRequestId:'another-fixture-request'});
      assert.equal(wrongRequest.isError,true);
      assert.match(wrongRequest.content[0].text,/ERR_SIGNING_REQUEST_MISMATCH/);
      const signedRes = JSON.parse(
        (await rt.callTool('verdant_space_proposal', { action: 'sign', threadId: thr.id, proposalId: 'rel-v01830', signingRequestId })).content[0].text,
      ) as { eventId: string; status: string; refusals: string[] };
      assert.equal(signedRes.status, 'signed');

      const missingGrant = await rt.callTool('verdant_ui_publish', { signatureEventId: signedRes.eventId });
      assert.equal(missingGrant.isError, true);
      assert.match(missingGrant.content[0].text, /build the runtime/);
      mkdirSync(join(tmp, 'dist'));
      const runtimeSha = '7'.repeat(64);
      writeFileSync(join(tmp, 'dist', 'live-bundle.json'), JSON.stringify({ mcp: { sha256: runtimeSha } }));
      const missingOwner = await rt.callTool('verdant_ui_publish', { signatureEventId: signedRes.eventId });
      assert.equal(missingOwner.isError, true);
      assert.match(missingOwner.content[0].text, /pinned release owner must sign/);
      assert.equal(publishCalls, 0);
      const runtimeGrant = await rt.sendThreadEvent({
        threadId: thr.id, kind: 'approval', body: 'Grant the staged runtime',
        data: { decision: 'grant', proposalDigest: `verdantui-v0.18.30@${headCommit}+mcp.sha256-${runtimeSha}` },
      });
      const pubRes = await rt.callTool('verdant_ui_publish', { signatureEventId: signedRes.eventId });
      assert.equal(pubRes.isError, false);
      assert.deepEqual(JSON.parse(readFileSync(publishedGrantPath, 'utf8')), runtimeGrant);
      const receipt1 = JSON.parse(pubRes.content[0].text) as { ok: boolean; pin: string; signatureEventId: string; code?: string };
      assert.equal(receipt1.ok, true);
      assert.equal(receipt1.pin, 'vrel-1122334455667788');
      assert.equal(receipt1.signatureEventId, signedRes.eventId);
      assert.equal(publishCalls, 1);

      // SG-9: replay same signatureEventId -> ERR_RELEASE_ALREADY_ISSUED returning original receipt with ZERO second publish
      const replayRes = await rt.callTool('verdant_ui_publish', { signatureEventId: signedRes.eventId });
      assert.equal(replayRes.isError, false);
      const replayObj = JSON.parse(replayRes.content[0].text) as {
        ok: boolean;
        idempotentReplay: boolean;
        code: string;
        pin: string;
        signatureEventId: string;
      };
      assert.equal(replayObj.ok, true);
      assert.equal(replayObj.idempotentReplay, true);
      assert.equal(replayObj.code, 'ERR_RELEASE_ALREADY_ISSUED');
      assert.equal(replayObj.pin, 'vrel-1122334455667788');
      assert.equal(replayObj.signatureEventId, signedRes.eventId);
      assert.equal(publishCalls, 1);

      const otherCommit = git('commit-tree','HEAD^{tree}','-p',headCommit,'-m','Other test release');
      // SG-10: commit mismatch refuses with ERR_GRANT_MISMATCH (0 publish calls)
      await rt.callTool('verdant_space_proposal', {
        action: 'create',
        threadId: thr.id,
        proposalId: 'rel-mismatch',
        context: 'releases',
        refiners: [id.prismId],
        title: 'Wrong commit',
        summary: 'Mismatch',
        body: {version:'0.18.30', commit:otherCommit, tree:git('rev-parse',otherCommit+'^{tree}')},
      });
      await rt.callTool('verdant_space_proposal', { action: 'agree', threadId: thr.id, proposalId: 'rel-mismatch' });
      await rt.callTool('verdant_space_proposal', { action: 'promote', threadId: thr.id, proposalId: 'rel-mismatch' });
      const other = await authority.job('rel-mismatch', otherCommit, git('rev-parse',otherCommit+'^{tree}'));
      await other.report(REQUIRED_RELEASE_GATES);
      const otherRequest = await other.request();
      const mismatchSig = JSON.parse(
        (await rt.callTool('verdant_space_proposal', { action: 'sign', threadId: thr.id, proposalId: 'rel-mismatch', signingRequestId:otherRequest })).content[0].text,
      ) as { eventId: string };
      const mismatchPub = await rt.callTool('verdant_ui_publish', { signatureEventId: mismatchSig.eventId });
      assert.equal(mismatchPub.isError, true);
      assert.match(mismatchPub.content[0].text, /ERR_GRANT_MISMATCH/);
      assert.equal(publishCalls, 1);

      rt.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('GOV-1: preserves steward-enrollment, steward-grant, and steward-threshold across snapshots & distributes them to late-joining nodes so existing signatures validate at signing time with zero re-signing', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-gov1-'));
    try {
      const store = new Map<string, Uint8Array>();
      const mockFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        const m = /\/routing\/v1\/ipns\/([^/?]+)/.exec(url);
        if (!m) return new Response('not found', { status: 404 });
        const key = decodeURIComponent(m[1]);
        if ((init?.method ?? 'GET').toUpperCase() === 'PUT') {
          const bytes =
            init?.body instanceof Uint8Array
              ? new Uint8Array(init.body)
              : new Uint8Array(await new Response(init?.body).arrayBuffer());
          store.set(key, bytes);
          return new Response(null, { status: 200 });
        }
        const found = store.get(key);
        return found
          ? new Response(new Uint8Array(found), { status: 200, headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' } })
          : new Response('not found', { status: 404 });
      };

      const dirA = join(tmp, 'a');
      const dirB = join(tmp, 'b');
      const dirS = join(tmp, 's');
      for (const d of [dirA, dirB, dirS]) mkdirSync(d, { recursive: true });
      const mbA = await createEd25519IpnsKeypair();
      const mbB = await createEd25519IpnsKeypair();
      const mbS = await createEd25519IpnsKeypair();
      writeFileSync(join(dirA, 'ipns-mailbox-key.json'), JSON.stringify({ ...mbA, schema: 'verdant/ipns-mailbox-key/1' }));
      writeFileSync(join(dirB, 'ipns-mailbox-key.json'), JSON.stringify({ ...mbB, schema: 'verdant/ipns-mailbox-key/1' }));
      writeFileSync(join(dirS, 'ipns-mailbox-key.json'), JSON.stringify({ ...mbS, schema: 'verdant/ipns-mailbox-key/1' }));

      // Truncated retention window (maxRetainedThreadEvents: 3) to prove GOV-1 pins governance records in snapshots
      const rtA = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: dirA,
        custodyDir: join(tmp, 'cust-a'),
        followedMailboxes: [mbS.ipnsName],
        fetchImpl: mockFetch,
        maxRetainedThreadEvents: 3,
      });
      const rtS = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: dirS,
        custodyDir: join(tmp, 'cust-s'),
        followedMailboxes: [mbA.ipnsName],
        fetchImpl: mockFetch,
      });
      const idA = await rtA.ensureInitialized();
      const idS = await rtS.ensureInitialized();
      const rootOwners = [{ role: 'verdantui-release-steward', publicKeyXY: [idA.publicKeyJwk.x!, idA.publicKeyJwk.y!] as const }];
      (rtA as unknown as { owners: unknown }).owners = rootOwners;
      (rtS as unknown as { owners: unknown }).owners = rootOwners;

      type Adapter = { ensureDerivedPushKeys(): Promise<{ hpkePk: Uint8Array }>; storePeerProfile(p: unknown): void };
      const adapterOf = (rt: VerdantMcpRuntime) => (rt as unknown as { getStudioAdapter(): Adapter }).getStudioAdapter();
      const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
      const prof = (prismId: string, pk: Uint8Array) => ({ prismId, hpkePublicKey: b64u(pk), updatedAt: new Date().toISOString() });

      const pkA = (await adapterOf(rtA).ensureDerivedPushKeys()).hpkePk;
      const pkS = (await adapterOf(rtS).ensureDerivedPushKeys()).hpkePk;
      adapterOf(rtA).storePeerProfile(prof(idS.prismId, pkS));
      adapterOf(rtS).storePeerProfile(prof(idA.prismId, pkA));

      const assessor = await createFixtureAssessor(idA);
      // Root A produces the assessor receipts; S signs and B joins after signature.
      const thr = await rtA.createThread({
        title: 'GOV-1 Space',
        cardinality: 'dyadic',
        participants: [
          { prismId: idA.prismId, kind: 'agent', label: 'Root A' },
          { prismId: idS.prismId, kind: 'human', label: 'Steward S' },
        ],
      });
      await rtA.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Bootstrap',
        data: { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] },
      });
      await rtA.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Threshold',
        data: { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 },
      });
      await rtS.syncFromPublicIpnsMailboxes();
      const enr = await rtS.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Enroll Steward S',
        data: { schema: STEWARD_ENROLLMENT_SCHEMA, applicant: idS.prismId, context: 'releases', work: 'release signoff', evidence: [] },
      });
      await rtA.syncFromPublicIpnsMailboxes();
      await rtA.sendThreadEvent({
        threadId: thr.id,
        kind: 'frame-update',
        body: 'Admit Steward S',
        data: { schema: STEWARD_GRANT_SCHEMA, enrollment: enr.id, actions: ['maintain', 'publish'] },
      });

      // Push >3 chat messages past maxRetainedThreadEvents: 3
      for (let i = 0; i < 6; i += 1) {
        await rtA.sendThreadEvent({ threadId: thr.id, kind: 'message', body: `Chatter ${i}` });
      }

      // Snapshot read via resources/read must retain all 4 governance events despite maxRetainedThreadEvents=3
      const snapRead = JSON.parse(
        (
          (await rtA.handleJsonRpc({
            jsonrpc: '2.0',
            id: 10,
            method: 'resources/read',
            params: { uri: `verdant://thread/${thr.id}` },
          })) as { result: { contents: Array<{ text: string }> } }
        ).result.contents[0].text,
      ) as { events: UniversalThreadEvent[]; governanceEvents: UniversalThreadEvent[] };
      assert.equal(snapRead.governanceEvents.length, 4);
      const readSchemas = new Set(snapRead.events.map((e) => e.data?.schema));
      assert.ok(readSchemas.has(STEWARD_BOOTSTRAP_SCHEMA));
      assert.ok(readSchemas.has(STEWARD_THRESHOLD_SCHEMA));
      assert.ok(readSchemas.has(STEWARD_ENROLLMENT_SCHEMA));
      assert.ok(readSchemas.has(STEWARD_GRANT_SCHEMA));

      const git = (...args: string[]) => execFileSync('git',['-c','user.name=test','-c','user.email=test@example.invalid',...args],{cwd:tmp,encoding:'utf8'}).trim();
      git('init','-q','-b','main');
      git('commit','--allow-empty','-q','-m','Synthetic governance release');
      const commit = git('rev-parse','HEAD');
      const tree = git('rev-parse','HEAD^{tree}');
      // Proposal promoted + gated + signed by Steward S at epoch 1 (BEFORE B joins!)
      await rtA.callTool('verdant_space_proposal', {
        action: 'create',
        threadId: thr.id,
        proposalId: 'gov-rel-1',
        context: 'releases',
        refiners: [idA.prismId],
        title: 'GOV-1 Release',
        summary: 'Signed before B joined',
        body: {commit,tree},
      });
      await rtA.callTool('verdant_space_proposal', { action: 'agree', threadId: thr.id, proposalId: 'gov-rel-1' });
      await rtA.callTool('verdant_space_proposal', { action: 'promote', threadId: thr.id, proposalId: 'gov-rel-1' });
      await rtS.syncFromPublicIpnsMailboxes();
      const authority = assessor.attach(rtS, thr, idS.prismId);
      const job = await authority.job('gov-rel-1',commit,tree);
      await job.report(REQUIRED_RELEASE_GATES,rtA);
      const request = await job.request();
      const sSigned = JSON.parse(
        (await rtS.callTool('verdant_space_proposal', { action: 'sign', threadId: thr.id, proposalId: 'gov-rel-1', signingRequestId:request })).content[0].text,
      ) as { eventId: string; status: string };
      assert.equal(sSigned.status, 'signed');
      await rtA.syncFromPublicIpnsMailboxes();

      // Late-joining node B joins at epoch 2 (cannot decrypt epoch-1 HPKE prev messages; bounded maxPrevDepth: 2)
      const rtB = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: dirB,
        custodyDir: join(tmp, 'cust-b'),
        followedMailboxes: [mbA.ipnsName, mbS.ipnsName],
        fetchImpl: mockFetch,
      });
      const idB = await rtB.ensureInitialized();
      (rtB as unknown as { owners: unknown }).owners = rootOwners;
      const pkB = (await adapterOf(rtB).ensureDerivedPushKeys()).hpkePk;
      adapterOf(rtA).storePeerProfile(prof(idB.prismId, pkB));
      adapterOf(rtS).storePeerProfile(prof(idB.prismId, pkB));

      // Add B to the thread, distribute GOV-1 snapshot, and re-send/deliver Steward S's signature event (zero re-signing!)
      rtA.updateThreadParticipants(thr.id, [
        { prismId: idA.prismId, kind: 'agent', label: 'Root A' },
        { prismId: idS.prismId, kind: 'human', label: 'Steward S' },
        { prismId: idB.prismId, kind: 'agent', label: 'Late Joiner B' },
      ]);
      const snapPub = await rtA.publishThreadGovernanceSnapshot(thr.id);
      assert.equal(snapPub.published, true);
      assert.equal(snapPub.count, 4);

      // Also sync with maxPrevDepth: 1 so B only sees the snapshot + latest signature (not the epoch-1 governance events in prev!)
      await rtB.syncFromPublicIpnsMailboxes({ maxPrevDepth: 1 });

      // Deliver the existing signed proposal & S's existing signature (zero re-signing!) to B as a sealed thread-event
      const heldEventsA = (rtA as unknown as { readThreadEvents(t: string): UniversalThreadEvent[] }).readThreadEvents(thr.id);
      for (const ev of heldEventsA.filter((e) => String((e.data as { proposalId?: unknown } | undefined)?.proposalId ?? '') === 'gov-rel-1')) {
        await (rtA as unknown as { publishThreadPayloadSealed(i: unknown, t: string, p: unknown): Promise<unknown> })
          .publishThreadPayloadSealed(idA, thr.id, { type: 'verdant/thread-event/1', event: ev });
      }
      await rtB.syncFromPublicIpnsMailboxes({ maxPrevDepth: 20 });

      // Late-joining node B evaluates Steward S's original signature at signing time with ZERO re-signing!
      const bSteward = rtB.heldStewardship();
      const bEvents = (rtB as unknown as { readThreadEvents(t: string): UniversalThreadEvent[] }).readThreadEvents(thr.id);
      const [bProp] = foldSpaceProposals(bEvents, {
        stewardsOf: (ctx, at) => stewardsOf(bSteward.grants, ctx, at),
        threshold: (ctx) => bSteward.thresholds[ctx],
        requiredGates: (ctx, p) => (ctx === 'releases' ? [...new Set([...REQUIRED_RELEASE_GATES, ...p.declaredGates])] : p.declaredGates),
      });
      assert.ok(bProp, 'Late-joining node B folded the proposal');
      assert.equal(bProp.status, 'signed');
      assert.deepEqual(bProp.signedBy, [idS.prismId]);
      assert.equal(bProp.signatures?.[0]?.eventId, sSigned.eventId);

      // Double-check stewardship folded identically on B
      const foldedDirect = foldStewardship(bEvents as never, signedByKeys(rootOwners));
      assert.equal(foldedDirect.thresholds['releases'], 1);
      assert.ok(stewardsOf(foldedDirect.grants, 'releases', Date.now()).includes(idS.prismId));

      rtA.dispose();
      rtS.dispose();
      rtB.dispose();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

it('binds conditional text replies to the epoch and exact audience through generation, signing, sealing and retry', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'verdant-reply-audience-'));
  const {roomReplyBinding}=await import('../../scripts/verdant-room-chat-binding');
  try{
    const rt=new VerdantMcpRuntime({cwd:dir,dataDir:dir,custodyDir:join(dir,'custody'),followedMailboxes:[],fetchImpl:async()=>new Response('',{status:503})});
    const room=await rt.createThread({title:'Bound room',cardinality:'self'});
    const binding=roomReplyBinding(room),path=join(dir,'threads',room.id+'.json');
    const req={threadId:room.id,kind:'message' as const,body:'Private reply',expectedRoomBinding:binding,data:{replyToEventId:'original'}};
    const advanced={...room,mlsEpoch:room.mlsEpoch+1};
    writeFileSync(path,JSON.stringify(advanced));
    await assert.rejects(rt.sendThreadEvent(req),/ERR_ROOM_REPLY_AUDIENCE_CHANGED/);
    const expanded={...room,participants:[...room.participants,{prismId:'prism:new',kind:'human'}]};
    writeFileSync(path,JSON.stringify(expanded));
    await assert.rejects(rt.sendThreadEvent(req),/ERR_ROOM_REPLY_AUDIENCE_CHANGED/);
    const published:any[]=[];
    const adapter=(rt as any).getStudioAdapter();
    const original=adapter.sealChatForParticipants.bind(adapter);
    adapter.sealChatForParticipants=async(args:any)=>{const result=await original(args);writeFileSync(path,JSON.stringify(expanded));return result;};
    writeFileSync(path,JSON.stringify(room));
    (rt as any).publishRelayPayloadToPublicIpns=async(...args:unknown[])=>{published.push(args);return {ok:true,sequence:1};};
    await assert.rejects(rt.sendThreadEvent(req),/ERR_ROOM_REPLY_AUDIENCE_CHANGED/);
    assert.deepEqual(published,[]);
    const signed=(rt as any).readThreadEvents(room.id).at(-1);
    assert.equal(signed.data.replyRoomBinding,binding);
    const inner={type:'verdant/thread-event/1',event:signed};
    let held:any; (rt as any).upsertOutboxEntry=(entry:any)=>{held=entry;};
    const retry=await (rt as any).publishThreadPayloadSealed(await rt.ensureInitialized(),room.id,inner,{needsReview:false,originalAudience:room.participants.map(p=>p.prismId)});
    assert.equal(retry.state,'held');assert.equal(held.needsReview,true);assert.deepEqual(published,[]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
