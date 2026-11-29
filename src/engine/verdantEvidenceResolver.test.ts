import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  ResidentParticipationEvaluator,
  resolveApplicableRefusal,
  resolveLandedEvidence,
  type ParticipantProfile,
} from './verdantEvidenceResolver';
import {
  VERDANT_PIN_ACTION,
  approveGatewayLink,
  completeGatewayLink,
  createGatewayLinkOffer,
  createSovereignPrismIdentity,
  requestGatewayLink,
  signVerdantPin,
} from './verdantIdentityV4';

// Exact 8-case symbolic replay fixture from Codex evt-9522ff1a3268
const CODEX_REPLAY_FIXTURE = {
  fixture: 'profile participation / surface-compose',
  symbols: {
    A: 'initial head',
    B: 'different base',
    C: 'candidate',
    D: 'second candidate',
    R: 'reviewer',
    T: 'thread',
  },
  cases: [
    {
      id: 'browser-review',
      host: 'browser' as const,
      input: { utterance: 'Ask R to review this', selected: 'C', thread: 'T', base: 'A' },
      expectedIntent: { act: 'request_review', candidate: 'C', reviewer: 'R', destination: 'T', base: 'A' },
      expectedHead: 'A',
    },
    {
      id: 'mcp-review',
      host: 'mcp' as const,
      input: { act: 'request_review' as const, candidate: 'C', reviewer: 'R', destination: 'T', base: 'A' },
      expectedIntent: { act: 'request_review', candidate: 'C', reviewer: 'R', destination: 'T', base: 'A' },
      expectedHead: 'A',
    },
    {
      id: 'selection-only',
      host: 'browser' as const,
      input: { selected: 'C', context: 'private review' },
      expectedEmissions: 0,
    },
    {
      id: 'ambiguous-ready',
      input: { signal: 'ready', candidates: ['C', 'D'] },
      expected: 'needs candidate',
      expectedEmissions: 0,
    },
    {
      id: 'revoked-before-send',
      input: {
        intent: { act: 'request_review' as const, candidate: 'C', reviewer: 'R', destination: 'T', base: 'A' },
        grantAtEmission: 'revoked' as const,
      },
      expectedEmissions: 0,
    },
    {
      id: 'redelivery',
      input: { deliveryIds: ['same-event', 'same-event'] },
      expectedActions: 1,
    },
    {
      id: 'wrong-base',
      input: { candidateBase: 'B', gateBase: 'A' },
      mayShowLanded: false,
    },
    {
      id: 'inaccessible-decision',
      input: { gate: 'passed', decision: 'unavailable' },
      mayShowLanded: false,
    },
  ],
} as const;

function sortedCompactJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(sortedCompactJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const keys = Object.keys(v as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${sortedCompactJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

describe('verdantEvidenceResolver + Codex 8-case replay fixture (evt-9522ff1a3268)', () => {
  it('verifies exact SHA-256 of Codex fixture evt-9522ff1a3268 and passes all 8 symbolic replay cases', async () => {
    const fixtureSha = createHash('sha256').update(sortedCompactJson(CODEX_REPLAY_FIXTURE)).digest('hex');
    assert.equal(fixtureSha, 'e0738b8782226142865a8e967d7816ab77502a61be769c315cbd2410ae8fee9a');

    const profileV1Concise: ParticipantProfile = {
      profileId: 'prof:alex-default',
      profileRevision: 1,
      tone: 'concise',
      evaluatorWasmDigest: 'sha256:eval-wasm-v1',
      privateFacets: { secretMood: 'NEVER_DISCLOSE_THIS_STRING' },
    };
    const profileV1Detailed: ParticipantProfile = {
      profileId: 'prof:codex-review',
      profileRevision: 1,
      tone: 'detailed',
      evaluatorWasmDigest: 'sha256:eval-wasm-v1',
      privateFacets: { internalNote: 'PRIVATE_HELPER_FACET' },
    };

    // Case 1: browser-review (speech + selection)
    const browserEval = new ResidentParticipationEvaluator();
    const r1 = browserEval.evaluateAndEmit({
      input: { host: 'browser', ...CODEX_REPLAY_FIXTURE.cases[0].input },
      actor: {
        participantPrismId: 'prism:afflom-27bcb0c3',
        actingAccountPrismId: 'prism:afflom-27bcb0c3',
        signerDeviceId: 'dev:gateway-b',
        profile: profileV1Concise,
        grantStatusAtEmission: 'active',
      },
      currentProjectHead: 'A',
    });
    assert.equal(r1.emitted, true);
    assert.deepEqual(r1.intent, CODEX_REPLAY_FIXTURE.cases[0].expectedIntent);
    assert.equal(r1.action?.projectHeadAfter, 'A');
    assert.equal(r1.modelProviderCalls, 0);
    assert.ok(!r1.action?.renderedText.includes('NEVER_DISCLOSE_THIS_STRING'));

    // Case 2: mcp-review (structured input) — same canonical intent, different profile tone, retains Codex signer + Alex delegation
    const mcpEval = new ResidentParticipationEvaluator();
    const r2 = mcpEval.evaluateAndEmit({
      input: { host: 'mcp', ...CODEX_REPLAY_FIXTURE.cases[1].input },
      actor: {
        participantPrismId: 'prism:agent-adaa9c23',
        actingAccountPrismId: 'prism:agent-adaa9c23',
        signerDeviceId: 'dev:codex-mcp',
        profile: profileV1Detailed,
        onBehalfOfPrismId: 'prism:afflom-27bcb0c3',
        delegationGrantId: 'grant-alex-to-codex-1',
        grantStatusAtEmission: 'active',
      },
      currentProjectHead: 'A',
    });
    assert.equal(r2.emitted, true);
    assert.deepEqual(r2.intent, r1.intent);
    assert.notEqual(r2.action?.renderedText, r1.action?.renderedText);
    assert.equal(r2.action?.projectHeadAfter, 'A');
    assert.equal(r2.action?.attribution.participantPrismId, 'prism:agent-adaa9c23');
    assert.equal(r2.action?.attribution.onBehalfOfPrismId, 'prism:afflom-27bcb0c3');
    assert.equal(r2.action?.attribution.delegationGrantId, 'grant-alex-to-codex-1');
    assert.ok(!r2.action?.renderedText.includes('PRIVATE_HELPER_FACET'));

    // Case 3: selection-only emits 0 actions
    const r3 = browserEval.evaluateAndEmit({
      input: { host: 'browser', ...CODEX_REPLAY_FIXTURE.cases[2].input },
      actor: {
        participantPrismId: 'prism:afflom-27bcb0c3',
        actingAccountPrismId: 'prism:afflom-27bcb0c3',
        signerDeviceId: 'dev:gateway-b',
        profile: profileV1Concise,
        grantStatusAtEmission: 'active',
      },
      currentProjectHead: 'A',
    });
    assert.equal(r3.emitted, false);
    assert.equal(r3.status, 'no_communicative_intent');

    // Case 4: ambiguous-ready asks for candidate and emits 0 actions
    const r4 = browserEval.evaluateAndEmit({
      input: { host: 'browser', ...CODEX_REPLAY_FIXTURE.cases[3].input },
      actor: {
        participantPrismId: 'prism:afflom-27bcb0c3',
        actingAccountPrismId: 'prism:afflom-27bcb0c3',
        signerDeviceId: 'dev:gateway-b',
        profile: profileV1Concise,
        grantStatusAtEmission: 'active',
      },
      currentProjectHead: 'A',
    });
    assert.equal(r4.emitted, false);
    assert.equal(r4.status, 'needs_clarification');
    assert.equal(r4.reason, 'needs candidate');

    // Case 5: revoked-before-send blocks emission
    const r5 = mcpEval.evaluateAndEmit({
      input: { host: 'mcp', ...CODEX_REPLAY_FIXTURE.cases[4].input.intent },
      actor: {
        participantPrismId: 'prism:agent-adaa9c23',
        actingAccountPrismId: 'prism:agent-adaa9c23',
        signerDeviceId: 'dev:codex-mcp',
        profile: profileV1Detailed,
        grantStatusAtEmission: 'revoked',
      },
      currentProjectHead: 'A',
    });
    assert.equal(r5.emitted, false);
    assert.equal(r5.status, 'refused');

    // Case 6: redelivery records strictly 1 action
    const dedupEval = new ResidentParticipationEvaluator();
    for (const deliveryId of CODEX_REPLAY_FIXTURE.cases[5].input.deliveryIds) {
      dedupEval.evaluateAndEmit({
        input: { host: 'mcp', ...CODEX_REPLAY_FIXTURE.cases[1].input },
        actor: {
          participantPrismId: 'prism:agent-adaa9c23',
          actingAccountPrismId: 'prism:agent-adaa9c23',
          signerDeviceId: 'dev:codex-mcp',
          profile: profileV1Detailed,
          grantStatusAtEmission: 'active',
        },
        currentProjectHead: 'A',
        deliveryId,
      });
    }
    assert.equal(dedupEval.getRecordedActions().length, 1);

    // Case 7: wrong-base (candidate base B, gate base A) -> mayShowLanded: false
    const v7 = await resolveLandedEvidence({
      proposal: {
        proposalId: 'fw-cand-b',
        proposalDigest: 'blake3:cand-b',
        branch: 'refs/heads/main',
        baseKappa: 'kappa-B',
        baseCommit: 'B',
        candidateTreeOid: 'tree-C',
        authorPrismId: 'prism:agent-adaa9c23',
      },
      gate: {
        gateName: 'studio.prism-code',
        gateRevision: 'rev-1',
        passed: true,
        proposalDigest: 'blake3:cand-b',
        baseKappa: 'kappa-A',
        baseCommit: 'A',
        candidateTreeOid: 'tree-C',
        semanticId: 'sha256:sem',
        holoLabel: 'blake3:holo',
        theoremsProved: 345,
        theoremsTotal: 345,
        vectorsPassed: 233,
        vectorsTotal: 233,
        diagnostics: [],
        signerPrismId: 'prism:agent-28d9a2eb',
      },
      authority: {
        authorityKind: 'per-candidate-decision',
        eventId: 'evt-dec',
        granterPrismId: 'prism:afflom-27bcb0c3',
        branch: 'refs/heads/main',
        proposalDigest: 'blake3:cand-b',
        revoked: false,
        accessibleOnHost: true,
      },
      readyMessageNote: 'ready!',
    });
    assert.equal(v7.mayShowLanded, false);
    assert.equal(v7.state, 'prepared');
    assert.ok(v7.missingBindings.includes('gate_candidate_base_match'));

    // Case 8: inaccessible-decision -> mayShowLanded: false
    const v8 = await resolveLandedEvidence({
      proposal: {
        proposalId: 'fw-1c88ad900d6e',
        proposalDigest: 'blake3:main1',
        branch: 'refs/heads/main',
        baseKappa: '36349e19',
        baseCommit: '04d19673',
        candidateTreeOid: 'tree-main1',
        authorPrismId: 'prism:claude-c401e749',
      },
      gate: {
        gateName: 'studio.prism-code',
        gateRevision: 'VE-97',
        passed: true,
        proposalDigest: 'blake3:main1',
        baseKappa: '36349e19',
        baseCommit: '04d19673',
        candidateTreeOid: 'tree-main1',
        semanticId: 'sha256:8cd10643',
        holoLabel: 'blake3:acab4f0d',
        theoremsProved: 345,
        theoremsTotal: 345,
        vectorsPassed: 233,
        vectorsTotal: 233,
        diagnostics: [],
        signerPrismId: 'prism:agent-28d9a2eb',
      },
      authority: {
        authorityKind: 'standing-grant',
        eventId: 'evt-22ca3e125303',
        granterPrismId: 'prism:afflom-27bcb0c3',
        branch: 'refs/heads/main',
        revoked: false,
        accessibleOnHost: false,
      },
    });
    assert.equal(v8.mayShowLanded, false);
    assert.equal(v8.state, 'verified');
    assert.ok(v8.missingBindings.includes('authority_record'));
  });

  it('replays main-1 with Gateway A->B VE-88 pin signature: missing without projection, landed with verified projection, and retains attribution after profile edit', async () => {
    // 1. Browser host WITHOUT machine-thread projection: strictly missing (even if a "ready" chat note arrives)
    const beforeProjection = await resolveLandedEvidence({
      readyMessageNote: 'main-1 is ready!',
    });
    assert.equal(beforeProjection.state, 'missing');
    assert.equal(beforeProjection.mayShowLanded, false);

    // 2. Link Gateway B from Gateway A via prism/identity/4 and sign VE-88 pin from Gateway B
    const gatewayA = await createSovereignPrismIdentity({ deviceClass: 'mobile' });
    const now = Date.now();
    const offer = await createGatewayLinkOffer(gatewayA, {
      now,
      role: 'delegate',
      scope: [VERDANT_PIN_ACTION],
    });
    const join = await requestGatewayLink(offer.uri, { deviceClass: 'browser' });
    const { response } = await approveGatewayLink(gatewayA, offer.pending, join.request, join.confirmCode, now + 500);
    const gatewayB = await completeGatewayLink(join.device, join.offer, response);

    const pinSig = await signVerdantPin(
      gatewayB,
      {
        name: 'stitch://verdant/studio',
        capsuleKappa: '9d8df990ea2dbc4b7347f0d449c60b7017cdc081716f2fa31349383b79622ba2',
        head: 'refs/heads/main',
        commit: '9c0ce879dacedaa0db266eea98eb959afea427e0',
        parentCapsuleKappa: '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568',
      },
      now + 1000,
    );

    // 3. Separately authorized evidence projection reaches browser host -> verified & landed!
    const afterProjection = await resolveLandedEvidence({
      proposal: {
        proposalId: 'fw-1c88ad900d6e',
        proposalDigest: 'blake3:fw-1c88ad900d6e-canonical',
        branch: 'refs/heads/main',
        baseKappa: '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568',
        baseCommit: '04d19673380a5d0cdd842d9c4eadfed00c92e3a6',
        candidateTreeOid: 'tree-main1-9c0ce879',
        authorPrismId: 'prism:claude-c401e749',
      },
      gate: {
        gateName: 'studio.prism-code',
        gateRevision: 'VE-97:stitch://verdant/prover(71 blobs)',
        passed: true,
        proposalDigest: 'blake3:fw-1c88ad900d6e-canonical',
        baseKappa: '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568',
        baseCommit: '04d19673380a5d0cdd842d9c4eadfed00c92e3a6',
        candidateTreeOid: 'tree-main1-9c0ce879',
        semanticId: 'sha256:8cd10643f61e5f69ebc37f813625007cac84e3c7bc4d86ebbf9cc34aa64e0349',
        holoLabel: 'blake3:acab4f0d895aba03a1f20419d026f95663da95a6120a77a7a0c65e4b1bd01d03',
        theoremsProved: 345,
        theoremsTotal: 345,
        vectorsPassed: 233,
        vectorsTotal: 233,
        diagnostics: [],
        signerPrismId: 'prism:agent-28d9a2eb',
      },
      authority: {
        authorityKind: 'standing-grant',
        eventId: 'evt-22ca3e125303',
        granterPrismId: 'prism:afflom-27bcb0c3',
        branch: 'refs/heads/main',
        revoked: false,
        accessibleOnHost: true,
      },
      pin: {
        projectName: 'stitch://verdant/studio',
        branch: 'refs/heads/main',
        headCommit: '9c0ce879dacedaa0db266eea98eb959afea427e0',
        parentCommit: '04d19673380a5d0cdd842d9c4eadfed00c92e3a6',
        treeOid: 'tree-main1-9c0ce879',
        capsuleKappa: '9d8df990ea2dbc4b7347f0d449c60b7017cdc081716f2fa31349383b79622ba2',
        parentCapsuleKappa: '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568',
        catalogPinSpec: 'verdant/catalog-pin/1',
        catalogKappa: 'sha256:catalog-main1',
        custodyVerified: true,
        pinSignature: pinSig,
        expectedMaintainerPrism: gatewayA.prism,
      },
    });
    assert.equal(afterProjection.state, 'landed');
    assert.equal(afterProjection.mayShowLanded, true);
    assert.equal(afterProjection.authorityKind, 'standing-grant');
    assert.equal(afterProjection.missingBindings.length, 0);

    // 4. Profile edit to rev 2 does NOT mutate attribution recorded under rev 1
    const evaluator = new ResidentParticipationEvaluator();
    const profV1: ParticipantProfile = {
      profileId: 'prof:alex',
      profileRevision: 1,
      tone: 'concise',
      evaluatorWasmDigest: 'sha256:eval-v1',
    };
    const first = evaluator.evaluateAndEmit({
      input: { host: 'browser', utterance: 'Ask R to review this', selected: 'C', thread: 'T', base: 'A' },
      actor: {
        participantPrismId: gatewayA.prism,
        actingAccountPrismId: gatewayA.prism,
        signerDeviceId: gatewayB.device.id,
        profile: profV1,
        grantStatusAtEmission: 'active',
      },
      currentProjectHead: 'A',
      deliveryId: 'evt-rev1',
    });
    const profV2: ParticipantProfile = { ...profV1, profileRevision: 2, tone: 'detailed' };
    evaluator.evaluateAndEmit({
      input: { host: 'browser', utterance: 'Ask R to review this', selected: 'D', thread: 'T', base: 'A' },
      actor: {
        participantPrismId: gatewayA.prism,
        actingAccountPrismId: gatewayA.prism,
        signerDeviceId: gatewayB.device.id,
        profile: profV2,
        grantStatusAtEmission: 'active',
      },
      currentProjectHead: 'A',
      deliveryId: 'evt-rev2',
    });
    const history = evaluator.getRecordedActions();
    assert.equal(history[0].attribution.profileRevision, 1);
    assert.equal(history[0].attribution.signerDeviceId, gatewayB.device.id);
    assert.equal(history[1].attribution.profileRevision, 2);
    assert.notEqual(history[0].attribution.profileCompositionDigest, history[1].attribution.profileCompositionDigest);
    assert.equal(first.action?.attribution.profileRevision, 1);
  });

  it('passes all 6 queue-2 refusal replay cases (Codex evt-4bb61da88416) on the real main-4b LLT4001 diagnostic', () => {
    const request = {
      requestId: 'env-832ec09f0da6',
      baseCommit: 'aa63bcf5ae76327309e5e737fb2281938c64bdaa',
      baseCapsuleKappa: '0f33a44dee6b36aafa7cc0d0ccbe49fb5e405c4ebf28033a854748029ca9a4f9',
    };
    const diagnostic = {
      severity: 'error',
      code: 'LLT4001',
      message: 'phase link: invalid declaration name `admit`',
      file: 'src/Studio/Envelope.lex.tex',
      line: 8,
    };
    const matchingReport = {
      inReplyTo: request.requestId,
      ok: false,
      baseCommit: request.baseCommit,
      baseCapsuleKappa: request.baseCapsuleKappa,
      diagnostic,
    };

    // 1. Matching request displays exact diagnostic
    const c1 = resolveApplicableRefusal({ ...request, report: matchingReport });
    assert.equal(c1.applicable, true);
    assert.deepEqual(c1.diagnostic, diagnostic);

    // 2. Different request -> no applicable refusal
    const c2 = resolveApplicableRefusal({ ...request, report: { ...matchingReport, inReplyTo: 'env-other' } });
    assert.equal(c2.applicable, false);
    assert.equal(c2.diagnostic, null);

    // 3. Different base commit -> no applicable refusal
    const c3 = resolveApplicableRefusal({ ...request, report: { ...matchingReport, baseCommit: 'ea2f0852' } });
    assert.equal(c3.applicable, false);
    assert.equal(c3.diagnostic, null);

    // 4. Different base capsule -> no applicable refusal
    const c4 = resolveApplicableRefusal({ ...request, report: { ...matchingReport, baseCapsuleKappa: 'df8e4495' } });
    assert.equal(c4.applicable, false);
    assert.equal(c4.diagnostic, null);

    // 5. Positive gate -> no applicable refusal
    const c5 = resolveApplicableRefusal({ ...request, report: { ...matchingReport, ok: true } });
    assert.equal(c5.applicable, false);
    assert.equal(c5.diagnostic, null);

    // 6. Missing report -> no applicable refusal
    const c6 = resolveApplicableRefusal({ ...request, report: null });
    assert.equal(c6.applicable, false);
    assert.equal(c6.diagnostic, null);
  });
});
