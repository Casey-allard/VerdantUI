import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SPACE_AGREEMENT_SCHEMA,
  SPACE_PROMOTION_SCHEMA,
  SPACE_PROPOSAL_SCHEMA,
  SPACE_REVISION_SCHEMA,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
  SPACE_WITHDRAWAL_SCHEMA,
  actionableFor,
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
