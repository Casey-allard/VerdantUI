import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  REQUIRED_RELEASE_GATES,
  SPACE_AGREEMENT_SCHEMA,
  SPACE_GATE_RECEIPT_SCHEMA,
  SPACE_QUALIFICATION_STATUS_SCHEMA,
  SPACE_PROMOTION_SCHEMA,
  SPACE_PROPOSAL_SCHEMA,
  SPACE_REVISION_SCHEMA,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
  SPACE_WITHDRAWAL_SCHEMA,
  actionableFor,
  evaluateProposalSignState,
  foldSpaceProposals,
  type SpaceEvent,
} from './verdantSpaceProposals';

const [C, G, X, S, M] = ['prism:c', 'prism:g', 'prism:x', 'prism:steward', 'prism:outsider'];
let n = 0;
const ev = (sender: string, data: Record<string, unknown>): SpaceEvent => {
  n += 1;
  return { id: `evt-${String(n).padStart(4, '0')}`, senderPrismId: sender, at: new Date(Date.UTC(2026, 10, 30, 20, 0, n)).toISOString(), data };
};
const OPTS = { stewardsOf: (ctx: string) => (ctx === 'releases' ? [S] : []), threshold: (ctx: string) => (ctx === 'releases' ? 1 : undefined) };
const create = (digest = 'd1') => ev(C, { schema: SPACE_PROPOSAL_SCHEMA, proposalId: 'p1', context: 'releases', refiners: [C, G, X], digest, title: 'Observer', summary: 's', body: {} });
const agree = (who: string, d: string) => ev(who, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'p1', revisionDigest: d });
const fold = (evs: SpaceEvent[]) => foldSpaceProposals(evs, OPTS)[0]!;

describe('VerdantUI Space proposals', () => {
  it('runs create, refine, agree, promote, then steward signature', () => {
    const evs = [
      create(),
      agree(G, 'd1'),
      ev(X, { schema: SPACE_REVISION_SCHEMA, proposalId: 'p1', revision: 2, parent: 'd1', digest: 'd2', summary: 'tightened' }),
      agree(C, 'd2'), agree(G, 'd2'), agree(X, 'd2'),
      ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'p1', revisionDigest: 'd2' }),
    ];
    let p = fold(evs);
    assert.equal(p.status, 'promoted');
    assert.equal(p.revisions.length, 2);
    assert.deepEqual(actionableFor([p], S, OPTS.stewardsOf).map((q) => q.id), ['p1']);
    evs.push(ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd2' }));
    p = fold(evs);
    assert.equal(p.status, 'signed');
    assert.deepEqual(p.signedBy, [S]);
  });

  it('a new revision clears agreements, so promotion needs fresh agreement on the latest digest', () => {
    const evs = [create(), agree(C, 'd1'), agree(G, 'd1'), agree(X, 'd1'),
      ev(G, { schema: SPACE_REVISION_SCHEMA, proposalId: 'p1', revision: 2, parent: 'd1', digest: 'd2' }),
      ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'p1', revisionDigest: 'd2' })];
    const p = fold(evs);
    assert.equal(p.status, 'refining');
    assert.deepEqual(p.agreedOnLatest, []);
    assert.ok(p.refusals.some((r) => /before every refiner agreed/.test(r)));
    const stale = fold([...evs, agree(X, 'd1')]);
    assert.ok(stale.refusals.some((r) => /superseded/.test(r)));
  });

  it('refuses outsiders, forked revisions, signatures before promotion, and non-steward signers', () => {
    const evs = [create(),
      ev(M, { schema: SPACE_REVISION_SCHEMA, proposalId: 'p1', revision: 2, parent: 'd1', digest: 'dm' }),
      ev(G, { schema: SPACE_REVISION_SCHEMA, proposalId: 'p1', revision: 3, parent: 'd1', digest: 'dx' }),
      agree(M, 'd1'),
      ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
      agree(C, 'd1'), agree(G, 'd1'), agree(X, 'd1'),
      ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
      ev(M, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
      ev(X, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' })];
    const p = fold(evs);
    assert.equal(p.status, 'promoted');
    assert.equal(p.revisions.length, 1);
    assert.equal(p.refusals.length, 6);
  });

  it('a creator must be one of the named refiners, and an undeclared threshold never completes signing', () => {
    assert.equal(foldSpaceProposals([ev(M, { schema: SPACE_PROPOSAL_SCHEMA, proposalId: 'p9', context: 'releases', refiners: [C], digest: 'd' })], OPTS).length, 0);
    const evs = [ev(C, { schema: SPACE_PROPOSAL_SCHEMA, proposalId: 'p1', context: 'typeface', refiners: [C], digest: 'd1' }), agree(C, 'd1'),
      ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' })];
    const opts = { stewardsOf: () => [S], threshold: () => undefined };
    const p = foldSpaceProposals([...evs, ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' })], opts)[0]!;
    assert.equal(p.status, 'promoted');
    assert.deepEqual(p.signedBy, [S]);
  });

  it('only the proposer withdraws, and not after signing', () => {
    assert.equal(fold([create(), ev(G, { schema: SPACE_WITHDRAWAL_SCHEMA, proposalId: 'p1' })]).status, 'refining');
    assert.equal(fold([create(), ev(C, { schema: SPACE_WITHDRAWAL_SCHEMA, proposalId: 'p1' })]).status, 'withdrawn');
  });
});

describe('Space thread placement', () => {
  const e = (id: string, at: string, sender: string, schema?: string, kind?: string) => ({
    id,
    senderPrismId: sender,
    at: `2026-11-30T${at}Z`,
    ...(kind ? { kind } : {}),
    ...(schema ? { data: { schema } } : {}),
  });

  it('a thread founded with a Space event is a VerdantUI Space thread; plain chat is not', async () => {
    const { spaceOfThreadEvents, VERDANT_UI_SPACE } = await import('./verdantSpaceProposals');
    assert.equal(spaceOfThreadEvents([e('a', '20:00:00', C, SPACE_PROPOSAL_SCHEMA)], [C, G]), VERDANT_UI_SPACE);
    assert.equal(spaceOfThreadEvents([e('a', '20:00:00', C, 'verdant-ui/steward-bootstrap/1')], [C]), VERDANT_UI_SPACE);
    assert.equal(spaceOfThreadEvents([e('a', '20:00:00', C)], [C]), undefined);
    assert.equal(spaceOfThreadEvents([], [C]), undefined);
  });

  it('a Space proposal posted later into an existing conversation does not move it out of the thread list', async () => {
    // Regression: claude-2 posted sp-declarative-admission-v3 into "Provisioning and Bootstrapping",
    // and the whole thread vanished from Alex's Messages list into the VerdantUI Space.
    const { spaceOfThreadEvents } = await import('./verdantSpaceProposals');
    const chat = [
      e('m1', '11:55:30', C, undefined, 'message'),
      e('m2', '12:00:00', G, undefined, 'message'),
      e('sp', '23:03:07', G, SPACE_PROPOSAL_SCHEMA, 'frame-update'),
    ];
    assert.equal(spaceOfThreadEvents(chat, [C, G]), undefined);
    // Order of arrival must not matter: placement is by signed time.
    assert.equal(spaceOfThreadEvents([...chat].reverse(), [C, G]), undefined);
  });

  it('roster notices before the first content event are skipped', async () => {
    const { spaceOfThreadEvents, VERDANT_UI_SPACE } = await import('./verdantSpaceProposals');
    const founded = [
      e('j', '19:44:59', C, undefined, 'frame-update'),
      e('sp', '19:45:18', C, SPACE_PROPOSAL_SCHEMA, 'frame-update'),
      e('m', '20:09:21', G, undefined, 'message'),
    ];
    assert.equal(spaceOfThreadEvents(founded, [C, G]), VERDANT_UI_SPACE);
  });

  it('the Space thread stays in the Space after its founder is removed from the roster', async () => {
    const { spaceOfThreadEvents, VERDANT_UI_SPACE } = await import('./verdantSpaceProposals');
    const founded = [e('sp', '19:45:18', C, SPACE_PROPOSAL_SCHEMA, 'frame-update'), e('m', '20:09:21', G, undefined, 'message')];
    assert.equal(spaceOfThreadEvents(founded, [G, X]), VERDANT_UI_SPACE);
  });
});

describe('VerdantUI Space visibility', () => {
  it('shows the Space to a member of its threads even when it is not pinned', async () => {
    const { showsVerdantUiSpace, VERDANT_UI_SPACE } = await import('./verdantSpaceProposals');
    assert.equal(showsVerdantUiSpace(false, [{ spaceId: VERDANT_UI_SPACE }]), true);
    assert.equal(showsVerdantUiSpace(true, []), true);
    assert.equal(showsVerdantUiSpace(false, [{ spaceId: null }, {}]), false);
  });
});

describe('Proposal discussion', () => {
  it('keeps comments and signed steps with their proposal, in order, from members only', async () => {
    const { discussionOf, SPACE_COMMENT_SCHEMA } = await import('./verdantSpaceProposals');
    const say = (who: string, body: string, proposalId = 'p1') => ({ ...ev(who, { schema: SPACE_COMMENT_SCHEMA, proposalId }), body });
    const evs = [create(), say(G, 'why this digest?'), agree(G, 'd1'), say(M, 'outsider'), say(C, 'other', 'p2')];
    const d = discussionOf(evs, 'p1', [C, G, X]);
    assert.deepEqual(d.map((x) => [x.kind, x.author, x.text]), [
      ['step', C, 'proposed revision 1'],
      ['comment', G, 'why this digest?'],
      ['step', G, 'agreed'],
    ]);
  });
});

describe('SG-11..SG-16 & UX-4: gate receipts, exact-revision Sign gating, and in-card state', () => {
  const gate = (who: string, revDigest: string, gateName: string, ok: boolean, reason?: string) =>
    ev(who, {
      schema: SPACE_GATE_RECEIPT_SCHEMA,
      proposalId: 'rel-1',
      revisionDigest: revDigest,
      gate: gateName,
      ok,
      ...(reason ? { reason } : {}),
    });

  const makeReleaseProposal = (digest = 'd1', requiredGates: readonly string[] = ['lint', 'test']) =>
    ev(C, {
      schema: SPACE_PROPOSAL_SCHEMA,
      proposalId: 'rel-1',
      context: 'releases',
      refiners: [C, G],
      requiredGates,
      digest,
      title: 'Release v0.18.30',
      summary: 'Ship signature-triggered release',
      body: { requiredGates },
    });

  it('SG-12/SG-13: disables Sign until all refiner agreements, promotion, and required in-Verdant gate receipts pass', () => {
    const evs: SpaceEvent[] = [
      makeReleaseProposal('d1', ['lint', 'test']),
      ev(C, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }),
    ];
    let prop = foldSpaceProposals(evs, OPTS)[0]!;
    let state = evaluateProposalSignState(prop, { viewerPrismId: S, isSteward: true, mayPublish: true, threshold: 1 });
    assert.equal(state.canSign, false);
    assert.equal(state.refusalCode, 'ERR_REFINER_AGREEMENT_REQUIRED');
    assert.deepEqual(state.missingRefiners, [G]);

    // Second refiner agrees + promote, but gates are missing -> still cannot sign
    evs.push(ev(G, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }));
    evs.push(ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }));
    prop = foldSpaceProposals(evs, OPTS)[0]!;
    state = evaluateProposalSignState(prop, { viewerPrismId: S, isSteward: true, mayPublish: true, threshold: 1 });
    assert.equal(state.canSign, false);
    assert.equal(state.refusalCode, 'ERR_MISSING_GATE_RECEIPTS');
    assert.deepEqual(state.missingGates, ['lint', 'test']);
    assert.deepEqual(state.gateStatuses.map((g) => [g.gate, g.state]), [['lint', 'missing'], ['test', 'missing']]);

    // One gate fails -> ERR_GATE_FAILED and Sign stays disabled
    evs.push(gate(C, 'd1', 'lint', true));
    evs.push(gate(C, 'd1', 'test', false, '1 failing assertion'));
    prop = foldSpaceProposals(evs, OPTS)[0]!;
    state = evaluateProposalSignState(prop, { viewerPrismId: S, isSteward: true, mayPublish: true, threshold: 1 });
    assert.equal(state.canSign, false);
    assert.equal(state.refusalCode, 'ERR_GATE_FAILED');
    assert.deepEqual(state.failedGates, ['test']);
    assert.equal(state.gateStatuses[0]?.state, 'passed');
    assert.equal(state.gateStatuses[1]?.state, 'failed');
    assert.equal(state.gateStatuses[1]?.receipt?.reason, '1 failing assertion');

    // Also: a steward signature posted before all required gates pass is refused in foldSpaceProposals!
    const prematureSig = foldSpaceProposals(
      [...evs, ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' })],
      OPTS,
    )[0]!;
    assert.equal(prematureSig.status, 'promoted');
    assert.deepEqual(prematureSig.signedBy ?? [], []);
    assert.ok(prematureSig.refusals.some((r) => /ERR_UNSIGNED_RELEASE/.test(r)));

    // Fix failing gate -> Sign becomes enabled!
    evs.push(gate(C, 'd1', 'test', true));
    prop = foldSpaceProposals(evs, OPTS)[0]!;
    state = evaluateProposalSignState(prop, { viewerPrismId: S, isSteward: true, mayPublish: true, threshold: 1 });
    assert.equal(state.canSign, true);
    assert.equal(state.refusalCode, null);
    assert.equal(state.allRequiredGatesPassed, true);
  });

  it('SG-14: revising a proposal invalidates prior refiner agreements and prior revision gate receipts', () => {
    const evs: SpaceEvent[] = [
      makeReleaseProposal('d1', ['lint', 'test']),
      ev(C, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }),
      ev(G, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }),
      gate(C, 'd1', 'lint', true),
      gate(C, 'd1', 'test', true),
      ev(C, { schema: SPACE_REVISION_SCHEMA, proposalId: 'rel-1', revision: 2, parent: 'd1', digest: 'd2', summary: 'rev 2' }),
    ];
    let prop = foldSpaceProposals(evs, OPTS)[0]!;
    let state = evaluateProposalSignState(prop, { viewerPrismId: S, isSteward: true, mayPublish: true, threshold: 1 });
    assert.equal(state.revisionNumber, 2);
    assert.equal(state.allRefinersAgreed, false);
    assert.equal(state.allRequiredGatesPassed, false);
    assert.deepEqual(state.missingGates, ['lint', 'test']);
    assert.equal(state.canSign, false);

    // Replaying an old-revision gate receipt onto revision 2 is refused
    evs.push(gate(C, 'd1', 'lint', true));
    prop = foldSpaceProposals(evs, OPTS)[0]!;
    assert.ok(prop.refusals.some((r) => /superseded revision/.test(r)));
  });

  it('SG-15/SG-16/UX-4: admits valid signature, exposes receiver-admitted signature metadata, enforces action scope, and defaults releases to all 12 REQUIRED_RELEASE_GATES', () => {
    assert.equal(REQUIRED_RELEASE_GATES.length, 12);
    const evs: SpaceEvent[] = [
      makeReleaseProposal('d1', ['lint', 'test']),
      ev(C, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }),
      ev(G, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }),
      ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' }),
      ev(C, {
        schema: SPACE_GATE_RECEIPT_SCHEMA,
        proposalId: 'rel-1',
        revisionDigest: 'd1',
        gates: [
          { gate: 'lint', ok: true, ms: 120 },
          { gate: 'test', ok: true, ms: 450 },
        ],
      }),
    ];
    let prop = foldSpaceProposals(evs, OPTS)[0]!;
    // Steward without publish scope gets ERR_ACTION_SCOPE and cannot sign
    const noPublish = evaluateProposalSignState(prop, {
      viewerPrismId: S,
      isSteward: true,
      mayPublish: false,
      threshold: 1,
    });
    assert.equal(noPublish.canSign, false);
    assert.equal(noPublish.refusalCode, 'ERR_ACTION_SCOPE');

    // Authorized steward signs
    const sigEv = ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'rel-1', revisionDigest: 'd1' });
    evs.push(sigEv);
    prop = foldSpaceProposals(evs, OPTS)[0]!;
    assert.equal(prop.status, 'signed');
    const signedState = evaluateProposalSignState(prop, {
      viewerPrismId: S,
      isSteward: true,
      mayPublish: true,
      threshold: 1,
    });
    assert.equal(signedState.canSign, false);
    assert.equal(signedState.thresholdMet, true);
    assert.equal(signedState.admittedSignatures.length, 1);
    assert.equal(signedState.admittedSignatures[0]!.signer, S);
    assert.equal(signedState.admittedSignatures[0]!.eventId, sigEv.id);
    assert.equal(signedState.admittedSignatures[0]!.revisionDigest, 'd1');
  });
});

describe('UI-CTRL-01..05: pre-sign controller provenance, assessor verification, 0/0 hard lock, and reconnect parity', () => {
  const ASSESSOR = 'prism:studio-assessor';
  const TREE = '8bb8886ef2c7fe992e8805b163ee165b3503bab2';
  const COMMIT = 'c4f89e6cb2b11dfee52045f518314ef6418795cc';
  const BINDING_ID = 'binding:verdant-ui-normative-v1';
  const BINDING_SHA = '9bbe71f00c82f1a94e562bb9da8a578d4a0c0f9022fed94ee7463006839b5eb2';
  const RUN_ID = 'run-8bb8886e-001';
  const REV = 'blake3:cand-8bb8886e-rev1';

  const strictOpts = {
    ...OPTS,
    requireNonEmptyGates: true,
    requiredGates: (ctx: string, prop: { readonly declaredGates: readonly string[] }) =>
      ctx === 'releases' ? [...new Set([...REQUIRED_RELEASE_GATES, ...prop.declaredGates])] : prop.declaredGates,
    verifyGateReceipt: (r: {
      readonly signer: string;
      readonly candidateTree?: string;
      readonly assessorBindingId?: string;
      readonly assessorBindingSha256?: string;
      readonly executableRegistrationId?: string;
      readonly executorGrantId?: string;
    }) => {
      if (r.signer !== ASSESSOR) return { ok: false as const, code: 'ERR_UNAUTHENTICATED_ASSESSOR', reason: `signer ${r.signer} is not appointed assessor` };
      if (r.assessorBindingId !== BINDING_ID || r.assessorBindingSha256 !== BINDING_SHA) {
        return { ok: false as const, code: 'ERR_ASSESSOR_BINDING_MISMATCH', reason: 'assessor binding does not match installed policy' };
      }
      if (r.candidateTree !== TREE) return { ok: false as const, code: 'ERR_CANDIDATE_MISMATCH', reason: 'receipt tree differs from candidate' };
      if (!r.executableRegistrationId || !r.executorGrantId) {
        return { ok: false as const, code: 'ERR_MISSING_BINDINGS', reason: 'receipt lacks registration or executor grant' };
      }
      return { ok: true as const };
    },
  };

  const basePromotedRelease = (): SpaceEvent[] => [
    ev(C, {
      schema: SPACE_PROPOSAL_SCHEMA,
      proposalId: 'rel-8bb8',
      context: 'releases',
      refiners: [C, G],
      digest: REV,
      title: 'Release candidate 8bb8886e',
      summary: 'Pre-sign qualified release',
      body: { candidateTree: TREE, candidateCommit: COMMIT },
    }),
    ev(C, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-8bb8', revisionDigest: REV }),
    ev(G, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'rel-8bb8', revisionDigest: REV }),
    ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'rel-8bb8', revisionDigest: REV }),
  ];

  it('UI-CTRL-01: pending bindings keep Sign disabled with durable runId and missing-bindings list', () => {
    const evs: SpaceEvent[] = [
      ...basePromotedRelease(),
      ev(C, {
        schema: SPACE_QUALIFICATION_STATUS_SCHEMA,
        proposalId: 'rel-8bb8',
        revisionDigest: REV,
        runId: RUN_ID,
        state: 'pending',
        candidateCommit: COMMIT,
        candidateTree: TREE,
        missingBindings: ['executableRegistration', 'executorGrant', 'assessorAppointment'],
        dispatchCount: 0,
      }),
    ];
    const prop = foldSpaceProposals(evs, strictOpts)[0]!;
    const state = evaluateProposalSignState(prop, {
      viewerPrismId: S,
      isSteward: true,
      mayPublish: true,
      threshold: 1,
      requireNonEmptyGates: true,
      requiredGates: REQUIRED_RELEASE_GATES,
    });
    assert.equal(state.canSign, false);
    assert.equal(state.refusalCode, 'ERR_MISSING_BINDINGS');
    assert.equal(state.qualificationRun?.runId, RUN_ID);
    assert.deepEqual(state.qualificationRun?.missingBindings, ['executableRegistration', 'executorGrant', 'assessorAppointment']);
    assert.equal(state.gateStatuses.length, 12);
    assert.ok(state.gateStatuses.every((g) => g.state === 'missing'));
  });

  it('UI-CTRL-02: rejects historical v0.18.31 receipt and unauthenticated non-assessor receipt', () => {
    const evs: SpaceEvent[] = [
      ...basePromotedRelease(),
      // Historical v0.18.31 gate list bound to old revision digest 02198285...2394
      ev(ASSESSOR, {
        schema: SPACE_GATE_RECEIPT_SCHEMA,
        proposalId: 'rel-8bb8',
        revisionDigest: 'blake3:021982856a98ab272bc0d175db719d4373a9a193c761aa44961670897fbe2394',
        gates: REQUIRED_RELEASE_GATES.map((gate) => ({ gate, ok: true })),
      }),
      // Unauthenticated member self-attestation against current digest
      ev(C, {
        schema: SPACE_GATE_RECEIPT_SCHEMA,
        proposalId: 'rel-8bb8',
        revisionDigest: REV,
        gates: REQUIRED_RELEASE_GATES.map((gate) => ({ gate, ok: true })),
      }),
    ];
    const prop = foldSpaceProposals(evs, strictOpts)[0]!;
    assert.equal(prop.gateReceipts.length, 0);
    assert.ok(prop.refusals.some((r) => /superseded revision/.test(r)));
    assert.ok(prop.refusals.some((r) => /ERR_UNAUTHENTICATED_ASSESSOR/.test(r)));
    const state = evaluateProposalSignState(prop, {
      viewerPrismId: S,
      isSteward: true,
      mayPublish: true,
      threshold: 1,
      requireNonEmptyGates: true,
      requiredGates: REQUIRED_RELEASE_GATES,
    });
    assert.equal(state.canSign, false);
    assert.equal(state.refusalCode, 'ERR_MISSING_GATE_RECEIPTS');
    assert.equal(state.missingGates.length, 12);
  });

  it('applies the release gate inventory rule per card when folding a mixed-context history', () => {
    const needsGates = (ctx: string) => ctx === 'releases';
    const options = { stewardsOf: () => [S], threshold: () => 1, requireNonEmptyGates: needsGates };
    const events = ['engineering', 'releases'].flatMap((context) => {
      const proposalId = context;
      return [
        ev(C, { schema: SPACE_PROPOSAL_SCHEMA, proposalId, context, refiners: [C], digest: 'd1', title: context }),
        ev(C, { schema: SPACE_AGREEMENT_SCHEMA, proposalId, revisionDigest: 'd1' }),
        ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId, revisionDigest: 'd1' }),
        ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId, revisionDigest: 'd1' }),
      ];
    });
    const proposals = foldSpaceProposals(events, options);
    const engineering = proposals.find(p => p.id === 'engineering')!;
    const release = proposals.find(p => p.id === 'releases')!;
    assert.equal(engineering.status, 'signed');
    assert.deepEqual(engineering.signedBy, [S]);
    assert.equal(release.status, 'promoted');
    assert.deepEqual(release.signedBy ?? [], []);
    assert.ok(release.refusals.some(r => r.includes('ERR_NO_REQUIRED_GATES')));
    const signState = evaluateProposalSignState(release, {
      viewerPrismId: S, isSteward: true, mayPublish: true, threshold: 1, requireNonEmptyGates: needsGates(release.context),
    });
    assert.equal(signState.canSign, false);
    assert.equal(signState.refusalCode, 'ERR_NO_REQUIRED_GATES');
  });

  it('UI-CTRL-03: refuses 0/0 gate lists in both foldSpaceProposals and evaluateProposalSignState', () => {
    const evs: SpaceEvent[] = [
      ev(C, {
        schema: SPACE_PROPOSAL_SCHEMA,
        proposalId: 'zero-gate-card',
        context: 'design',
        refiners: [C, G],
        digest: 'd-zero',
        title: 'Card with zero gates',
        summary: 'Must never unlock Sign on 0/0',
        body: {},
      }),
      ev(C, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'zero-gate-card', revisionDigest: 'd-zero' }),
      ev(G, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'zero-gate-card', revisionDigest: 'd-zero' }),
      ev(C, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'zero-gate-card', revisionDigest: 'd-zero' }),
      ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'zero-gate-card', revisionDigest: 'd-zero' }),
    ];
    const prop = foldSpaceProposals(evs, {
      stewardsOf: () => [S],
      threshold: () => 1,
      requireNonEmptyGates: true,
    })[0]!;
    assert.equal(prop.status, 'promoted');
    assert.deepEqual(prop.signedBy ?? [], []);
    assert.ok(prop.refusals.some((r) => /ERR_NO_REQUIRED_GATES/.test(r)));
    const state = evaluateProposalSignState(prop, {
      viewerPrismId: S,
      isSteward: true,
      mayPublish: true,
      threshold: 1,
      requireNonEmptyGates: true,
    });
    assert.equal(state.canSign, false);
    assert.equal(state.allRequiredGatesPassed, false);
    assert.equal(state.refusalCode, 'ERR_NO_REQUIRED_GATES');
  });

  it('UI-CTRL-04 & UI-CTRL-05: 12/12 assessor-verified receipts with Chromium cases unlock Sign once and converge across shuffled reconnect replay', () => {
    const base = basePromotedRelease();
    const qualPassed = ev(ASSESSOR, {
      schema: SPACE_QUALIFICATION_STATUS_SCHEMA,
      proposalId: 'rel-8bb8',
      revisionDigest: REV,
      runId: RUN_ID,
      state: 'passed',
      candidateCommit: COMMIT,
      candidateTree: TREE,
      missingBindings: [],
      executableRegistrationId: 'reg-node-chromium-1',
      executorGrantId: 'grant-8bb8-1',
      assessorBindingId: BINDING_ID,
      assessorBindingSha256: BINDING_SHA,
      dispatchCount: 1,
    });
    const gatePass = ev(ASSESSOR, {
      schema: SPACE_GATE_RECEIPT_SCHEMA,
      proposalId: 'rel-8bb8',
      revisionDigest: REV,
      runId: RUN_ID,
      candidateCommit: COMMIT,
      candidateTree: TREE,
      executableRegistrationId: 'reg-node-chromium-1',
      executorGrantId: 'grant-8bb8-1',
      assessorBindingId: BINDING_ID,
      assessorBindingSha256: BINDING_SHA,
      chromiumCases: [
        'verdantLiveSwapContinuity.test.ts',
        'stock-0.18.31-to-8bb8886e-idle-typing',
        '14-profile-reopen-and-20-backlog-with-4-stalled-reads',
      ],
      gates: REQUIRED_RELEASE_GATES.map((gate) => ({ gate, ok: true, ms: 250 })),
    });
    const evs = [...base, qualPassed, gatePass];
    const prop = foldSpaceProposals(evs, strictOpts)[0]!;
    const state = evaluateProposalSignState(prop, {
      viewerPrismId: S,
      isSteward: true,
      mayPublish: true,
      threshold: 1,
      requireNonEmptyGates: true,
      requiredGates: REQUIRED_RELEASE_GATES,
    });
    assert.equal(state.canSign, true);
    assert.equal(state.refusalCode, null);
    assert.equal(state.gateStatuses.filter((g) => g.state === 'passed').length, 12);
    const testGate = state.gateStatuses.find((g) => g.gate === 'test');
    assert.equal(testGate?.receipt?.assessorBindingId, BINDING_ID);
    assert.equal(testGate?.receipt?.candidateTree, TREE);
    assert.equal(testGate?.receipt?.chromiumCases?.length, 3);

    // Shuffled reconnect replay converges identically and admits a single steward signature
    const sigEv = ev(S, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'rel-8bb8', revisionDigest: REV });
    const replayed = foldSpaceProposals([...evs, sigEv].reverse(), strictOpts)[0]!;
    assert.equal(replayed.status, 'signed');
    assert.equal(replayed.qualificationRun?.runId, RUN_ID);
    assert.equal(replayed.signatures?.length, 1);
    assert.equal(replayed.signatures?.[0]?.eventId, sigEv.id);
  });
});
