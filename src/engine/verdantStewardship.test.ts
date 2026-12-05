import assert from 'node:assert/strict';
import type { StitchThread, StitchThreadEvent } from './verdantStitchSync';
import { reviewAdmission, reviewThreshold, stewardReview } from './verdantStewardReview';
import { describe, it } from 'node:test';
import {
  STEWARD_ENROLLMENT_SCHEMA,
  admitEnrollment,
  bootstrapGrant,
  checkPartChange,
  mayAct,
  revokeGrant,
  sealPart,
  stewardsOf,
  foldStewardship,
  STEWARD_BOOTSTRAP_SCHEMA,
  STEWARD_GRANT_SCHEMA,
  STEWARD_THRESHOLD_SCHEMA,
  type EnrollmentRequest,
  type StewardGrant,
  type StewardshipPolicy,
} from './verdantStewardship';
import {
  SPACE_AGREEMENT_SCHEMA,
  SPACE_PROMOTION_SCHEMA,
  SPACE_PROPOSAL_SCHEMA,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
  foldSpaceProposals,
} from './verdantSpaceProposals';

const T = (m: number) => new Date(Date.parse('2026-11-30T19:00:00.000Z') + m * 60_000).toISOString();
const ms = (m: number) => Date.parse(T(m));
const LIFT = { unliftedUi: 0, unverifiedFrame: 0, externalAccounts: 0, unliftedWorkspace: 0, generatedByVerdant: true, sealBound: true, erasureVerified: true };
const POLICY: StewardshipPolicy = {
  bootstrapSigners: { releases: ['prism:first'], monitoring: ['prism:first'] },
  admissionQuorum: { releases: 1, monitoring: 1 },
};
const req = (applicant: string, context: string): EnrollmentRequest => ({
  schema: STEWARD_ENROLLMENT_SCHEMA,
  id: `enr-${applicant}-${context}`,
  applicant,
  context,
  work: 'review release gates',
  evidence: ['evt-x'],
  at: T(1),
});

describe('VerdantUI Stewards', () => {
  it('a bootstrap signer is a steward of its recorded context only, never a wildcard', () => {
    const g = bootstrapGrant(POLICY, 'releases', 'prism:first', ['publish', 'maintain'], T(0), 'g0');
    assert.ok(mayAct([g], 'prism:first', 'releases', 'publish', ms(1)).ok);
    assert.match(String((mayAct([g], 'prism:first', 'typeface', 'maintain', ms(1)) as { reason: string }).reason), /ERR_NOT_STEWARD/);
    assert.throws(() => bootstrapGrant(POLICY, 'typeface', 'prism:first', ['maintain'], T(0), 'gx'), /ERR_NOT_BOOTSTRAP_SIGNER/);
    assert.throws(() => bootstrapGrant({ ...POLICY, bootstrapSigners: { '*': ['prism:first'] } }, '*', 'prism:first', ['maintain'], T(0), 'gw'), /WILDCARD/);
  });

  it('enrolling for one context grants only that context and only the admitted actions', () => {
    const g0 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain', 'publish'], T(0), 'g0');
    const res = admitEnrollment({ request: req('prism:new', 'releases'), signers: ['prism:first'], actions: ['curate', 'maintain'], grants: [g0], policy: POLICY, at: T(2), id: 'g1' });
    assert.ok(res.ok);
    if (!res.ok) return;
    const grants: StewardGrant[] = [g0, res.grant];
    assert.ok(mayAct(grants, 'prism:new', 'releases', 'curate', ms(3)).ok);
    assert.match(String((mayAct(grants, 'prism:new', 'releases', 'publish', ms(3)) as { reason: string }).reason), /ERR_ACTION_SCOPE/);
    assert.match(String((mayAct(grants, 'prism:new', 'monitoring', 'curate', ms(3)) as { reason: string }).reason), /ERR_NOT_STEWARD/);
    assert.deepEqual(stewardsOf(grants, 'releases', ms(3)).sort(), ['prism:first', 'prism:new']);
  });

  it('refuses self-admission, out-of-context signers, missing quorum declarations and short quorums', () => {
    const g0 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain'], T(0), 'g0');
    const base = { actions: ['curate'] as const, grants: [g0], policy: POLICY, at: T(2), id: 'g1' };
    assert.match(String((admitEnrollment({ ...base, request: req('prism:first', 'releases'), signers: ['prism:first'] }) as { reason: string }).reason), /SELF_ADMISSION/);
    assert.match(String((admitEnrollment({ ...base, request: req('prism:new', 'releases'), signers: ['prism:other'] }) as { reason: string }).reason), /SIGNER_SCOPE/);
    assert.match(String((admitEnrollment({ ...base, request: req('prism:new', 'typeface'), signers: ['prism:first'] }) as { reason: string }).reason), /NO_DECLARED_QUORUM/);
    const two = { ...POLICY, admissionQuorum: { releases: 2 } };
    assert.match(String((admitEnrollment({ ...base, policy: two, request: req('prism:new', 'releases'), signers: ['prism:first'] }) as { reason: string }).reason), /ERR_QUORUM/);
  });

  it('a revoked steward can no longer act', () => {
    const g0 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain'], T(0), 'g0');
    const r = revokeGrant(g0, T(5));
    assert.ok(mayAct([r], 'prism:first', 'releases', 'maintain', ms(4)).ok);
    assert.equal(mayAct([r], 'prism:first', 'releases', 'maintain', ms(6)).ok, false);
  });

  it('a sealed part refuses any change that loosens a ceiling, whoever signs, and seals only tighten', () => {
    const g = bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain'], T(0), 'g0');
    const seal = sealPart({ part: 'releases', measured: { 'silent-fallback': 0, 'gate-failures': 0 }, seals: [], lift: LIFT, at: T(1) });
    const check = (measured: Record<string, number>, signer = 'prism:first') =>
      checkPartChange({ part: 'releases', measured, seals: [seal], grants: [g], signer, at: ms(2) });
    assert.ok(check({ 'silent-fallback': 0, 'gate-failures': 0 }).ok);
    assert.match(String((check({ 'silent-fallback': 1, 'gate-failures': 0 }) as { reason: string }).reason), /SEALED_CEILING/);
    assert.match(String((check({ 'gate-failures': 0 }) as { reason: string }).reason), /SEAL_UNMEASURED/);
    assert.match(String((check({ 'silent-fallback': 0, 'gate-failures': 0 }, 'prism:monitor-only') as { reason: string }).reason), /NOT_STEWARD/);
    const looser = sealPart({ part: 'releases', measured: { 'silent-fallback': 3, 'gate-failures': 0 }, seals: [seal], lift: LIFT, at: T(3) });
    assert.equal(looser.ceilings['silent-fallback'], 0);
    for (const bad of [{ unliftedUi: 1 }, { unverifiedFrame: 1 }, { externalAccounts: 1 }, { unliftedWorkspace: 1 }, { generatedByVerdant: false }, { sealBound: false }, { erasureVerified: false }]) {
      assert.throws(() => sealPart({ part: 'releases', measured: {}, seals: [], lift: { ...LIFT, ...bad }, at: T(4) }), /ERR_RATCHET_LIFT/);
    }
  });
});

describe('stewardship from signed Space events', () => {
  const e = (id: string, sender: string, m: number, data: Record<string, unknown>) => ({ id, senderPrismId: sender, at: T(m), data });
  const ROOT = (ev: { senderPrismId: string }) => ev.senderPrismId === 'prism:root';

  it('bootstraps only from a trusted root, per named context, never a wildcard', () => {
    const st = foldStewardship([
      e('e1', 'prism:intruder', 0, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] }),
      e('e2', 'prism:root', 1, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases', '*'] }),
    ], ROOT);
    assert.deepEqual(stewardsOf(st.grants, 'releases', ms(2)), ['prism:root']);
    assert.deepEqual(stewardsOf(st.grants, 'monitoring', ms(2)), []);
    assert.equal(st.grants.length, 1);
    assert.ok(st.refusals.some((r) => /untrusted/.test(r)));
  });

  it('admits an enrollment only after the declared threshold of distinct stewards sign it', () => {
    const base = [
      e('b', 'prism:root', 0, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] }),
      e('n', 'prism:new', 2, { schema: STEWARD_ENROLLMENT_SCHEMA, applicant: 'prism:new', context: 'releases', work: 'gates' }),
    ];
    const grant = (id: string, by: string, m: number) => e(id, by, m, { schema: STEWARD_GRANT_SCHEMA, enrollment: 'n', actions: ['curate'] });
    let st = foldStewardship([...base, grant('g1', 'prism:root', 3)], ROOT);
    assert.ok(st.refusals.some((r) => /NO_DECLARED_QUORUM/.test(r)), 'no threshold declared');
    st = foldStewardship([...base, e('t', 'prism:root', 1, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 }), grant('g1', 'prism:root', 3)], ROOT);
    assert.ok(mayAct(st.grants, 'prism:new', 'releases', 'curate', ms(4)).ok);
    assert.equal(mayAct(st.grants, 'prism:new', 'releases', 'publish', ms(4)).ok, false);
    st = foldStewardship([...base, e('t', 'prism:root', 1, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 2 }), grant('g1', 'prism:root', 3), grant('g2', 'prism:root', 4)], ROOT);
    assert.equal(mayAct(st.grants, 'prism:new', 'releases', 'curate', ms(5)).ok, false, 'one steward signing twice is still one');
    const forged = foldStewardship([...base, e('t', 'prism:root', 1, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 }), e('x', 'prism:new', 3, { schema: STEWARD_GRANT_SCHEMA, enrollment: 'n', actions: ['curate'], cosigners: ['prism:root'] })], ROOT);
    assert.equal(mayAct(forged.grants, 'prism:new', 'releases', 'curate', ms(4)).ok, false, 'a claimed cosigner is not a signature');
  });

  it('stewardsOf evaluates membership at the signed time: effective start, revocation cutover, reissue, invalid timestamps, and matches mayAct', () => {
    const g1 = revokeGrant(bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain'], T(10), 'g1'), T(20));
    const g2 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain'], T(30), 'g2');
    const badAt = bootstrapGrant(POLICY, 'releases', 'prism:first', ['maintain'], 'not-a-timestamp', 'g3');
    const grants: StewardGrant[] = [g1, g2, badAt];

    for (const m of [0, 9, 10, 11, 19, 20, 25, 30, 31]) {
      const at = ms(m);
      const present = stewardsOf(grants, 'releases', at).includes('prism:first');
      const expected = m >= 10 && m < 20 || m >= 30;
      assert.equal(present, expected, `minute ${m}: stewardsOf mismatch`);
      assert.equal(present, mayAct(grants, 'prism:first', 'releases', 'maintain', at).ok, `minute ${m}: stewardsOf disagrees with mayAct`);
    }
    assert.deepEqual(stewardsOf([badAt], 'releases', ms(100)), []);
  });

  it('foldSpaceProposals refuses a steward signature signed before the steward grant effective time and accepts at/after', () => {
    const boot = e('b', 'prism:root', 10, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] });
    const st = foldStewardship([
      boot,
      e('t', 'prism:root', 10, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 }),
    ], ROOT);
    const opts = {
      stewardsOf: (ctx: string, at: number) => stewardsOf(st.grants, ctx, at),
      threshold: (ctx: string) => st.thresholds[ctx],
    };
    const base = [
      e('p', 'prism:r', 1, { schema: SPACE_PROPOSAL_SCHEMA, proposalId: 'p1', context: 'releases', refiners: ['prism:r'], digest: 'd1', title: 'T', summary: 'S', body: {} }),
      e('a', 'prism:r', 2, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
      e('m', 'prism:r', 3, { schema: SPACE_PROMOTION_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
    ];
    const early = foldSpaceProposals([
      ...base,
      e('s1', 'prism:root', 9, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
    ], opts)[0]!;
    assert.equal(early.status, 'promoted');
    assert.deepEqual(early.signedBy ?? [], []);
    assert.ok(early.refusals.some((r) => /not a steward of releases/.test(r)));

    const timely = foldSpaceProposals([
      ...base,
      e('s2', 'prism:root', 10, { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: 'p1', revisionDigest: 'd1' }),
    ], opts)[0]!;
    assert.equal(timely.status, 'signed');
    assert.deepEqual(timely.signedBy, ['prism:root']);
  });
});

describe('steward application review against the native governance fold', () => {
  const room = (id: string): StitchThread => ({
    schema: 'verdant/universal-thread/1', id, title: 'Same name', cardinality: 'multi-party', mlsEpoch: 4,
    participants: ['root', 'second', 'applicant', 'outside'].map(prismId => ({ prismId, kind: 'human', label: prismId })),
    createdAt: T(0), updatedAt: T(0),
  });
  const event = (id: string, senderPrismId: string, time: number, data: Record<string, unknown>, threadId = 'releases-room'): StitchThreadEvent =>
    ({ schema: 'verdant/thread-event/1', id, threadId, senderPrismId, senderKind: 'human', at: T(time), kind: 'frame-update',
      mlsEpoch: 4, body: '', data, digest: '', signatureHex: '', publicKeyJwk: {} });
  const bootstrap = event('b', 'root', 0, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] });
  const observer = event('bo', 'root', 0, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['observer'] }, 'observer-room');
  const threshold = event('t', 'root', 1, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 });
  const app = (id: string, actor: string) => event(id, actor, 2, { schema: STEWARD_ENROLLMENT_SCHEMA, applicant: actor, context: 'releases', work: 'Review releases' });
  const application = app('a', 'applicant');
  const base = [bootstrap, observer, threshold, application];
  const review = (records = base, me = 'root', signatures = new Map(records.map(e => [e, true])), now = ms(24)) => stewardReview({
    localPrismId: me, linkedPrismIds: [], threads: [room('releases-room'), room('observer-room')],
    eventsByThread: { 'releases-room': records.filter(e => e.threadId === 'releases-room'), 'observer-room': records.filter(e => e.threadId === 'observer-room') },
  }, signatures, e => e === bootstrap || e === observer, now);

  it('addresses the exact original request and context, permitting only an eligible maintainer to offer explicit actions', () => {
    assert.equal(reviewAdmission(review(), 'a', []).ok, false);
    assert.equal(reviewAdmission(review(), 'missing', ['publish']).ok, false);
    assert.equal(reviewAdmission(review(base, 'applicant'), 'a', ['publish']).ok, false);
    assert.equal(reviewAdmission(review(base, 'outside'), 'a', ['publish']).ok, false);
    assert.equal(reviewAdmission(review(base, 'root', new Map(base.map(e => [e, e !== application]))), 'a', ['publish']).ok, false);
    assert.equal(reviewAdmission(review(base, 'root', new Map([[bootstrap, true]])), 'a', ['publish']).ok, false);
    const misplaced = { ...application, threadId: observer.threadId };
    assert.equal(reviewAdmission(review([bootstrap, observer, threshold, misplaced]), 'a', ['publish']).ok, false);
    assert.equal(reviewAdmission(review([bootstrap, observer, application]), 'a', ['publish']).ok, false);
    assert.equal(reviewAdmission(review(base, 'root', undefined, ms(1)), 'a', ['publish']).ok, false);
    const permitted = reviewAdmission(review(), 'a', ['publish', 'publish']);
    assert.ok(permitted.ok);
    assert.equal(permitted.threadId, application.threadId);
    assert.deepEqual(permitted.data, { schema: STEWARD_GRANT_SCHEMA, enrollment: application.id, actions: ['publish'] });
    const admitted = review([...base, event('g', 'root', 3, permitted.data)]);
    assert.equal(mayAct(admitted.state.grants, 'applicant', 'releases', 'publish', ms(3)).ok, true);
    assert.equal(mayAct(admitted.state.grants, 'applicant', 'releases', 'maintain', ms(3)).ok, false);
    assert.equal(mayAct(admitted.state.grants, 'applicant', 'observer', 'publish', ms(3)).ok, false);
    assert.equal(reviewAdmission(admitted, 'a', ['publish']).ok, false);
    assert.equal(reviewThreshold(review([...base, event('g', 'root', 3, permitted.data)], 'applicant'), 'releases', '2').ok, false);
  });

  it('requires a current maintainer to record the threshold in its declared room even when titles match', () => {
    const initial = reviewThreshold(review(), 'observer', '1');
    assert.ok(initial.ok);
    assert.equal(initial.threadId, observer.threadId);
    assert.deepEqual(initial.data, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'observer', threshold: 1 });
    const updated = review([...base, event('t2', 'root', 3, initial.data, initial.threadId)]);
    assert.equal(updated.state.thresholds.observer, 1);
    for (const value of ['', '-1', '0', '1', '1.5', '1e2', '9007199254740993']) assert.equal(reviewThreshold(updated, 'observer', value).ok, false);
    assert.equal(reviewThreshold(review(base, 'outside'), 'observer', '1').ok, false);
    assert.equal(reviewThreshold(review(base, 'root', undefined, ms(-1)), 'observer', '1').ok, false);
  });

  it('keeps partial signatures and permissions bound to one enrollment until distinct maintainers approve', () => {
    const second = app('a2', 'second');
    const firstAdmission = reviewAdmission(review([...base, second]), second.id, ['maintain']);
    assert.ok(firstAdmission.ok);
    const quorumTwo = [...base, second, event('g2', 'root', 3, firstAdmission.data),
      event('q2', 'root', 4, { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 2 })];
    const firstVote = reviewAdmission(review(quorumTwo), application.id, ['publish', 'curate']);
    assert.ok(firstVote.ok);
    const approvals = [...quorumTwo, event('s1', 'root', 5, firstVote.data), event('replay', 'root', 6, firstVote.data)];
    const pending = review(approvals);
    assert.deepEqual(pending.state.pendingAdmissions.get(application.id), { signers: ['root'], actions: ['curate', 'publish'] });
    assert.equal(mayAct(pending.state.grants, 'applicant', 'releases', 'publish', ms(7)).ok, false);
    assert.equal(reviewAdmission(pending, application.id, ['curate', 'publish']).ok, false);
    assert.equal(reviewAdmission(review(approvals, 'second'), application.id, ['maintain']).ok, false);
    const secondVote = reviewAdmission(review(approvals, 'second'), application.id, ['publish', 'curate']);
    assert.ok(secondVote.ok);
    const complete = review([...approvals, event('s2', 'second', 7, secondVote.data)]);
    const grant = complete.state.grants.find(g => g.enrollment === application.id)!;
    assert.deepEqual(grant.grantedBy, ['root', 'second']);
    assert.deepEqual(grant.actions, ['curate', 'publish']);
    assert.equal(complete.state.pendingAdmissions.has(application.id), false);
    assert.equal(reviewAdmission(complete, application.id, ['curate', 'publish']).ok, false);
    assert.equal(complete.state.refusals.length, 0);
  });
});
