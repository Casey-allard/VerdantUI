import assert from 'node:assert/strict';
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
  type EnrollmentRequest,
  type StewardGrant,
  type StewardshipPolicy,
} from './verdantStewardship';

const T = (m: number) => new Date(Date.parse('2026-11-30T19:00:00.000Z') + m * 60_000).toISOString();
const ms = (m: number) => Date.parse(T(m));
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
    const g = bootstrapGrant(POLICY, 'releases', 'prism:first', ['grant-release', 'admit-steward', 'propose'], T(0), 'g0');
    assert.ok(mayAct([g], 'prism:first', 'releases', 'grant-release', ms(1)).ok);
    assert.match(String((mayAct([g], 'prism:first', 'typeface', 'propose', ms(1)) as { reason: string }).reason), /ERR_NOT_STEWARD/);
    assert.throws(() => bootstrapGrant(POLICY, 'typeface', 'prism:first', ['propose'], T(0), 'gx'), /ERR_NOT_BOOTSTRAP_SIGNER/);
    assert.throws(() => bootstrapGrant({ ...POLICY, bootstrapSigners: { '*': ['prism:first'] } }, '*', 'prism:first', ['propose'], T(0), 'gw'), /WILDCARD/);
  });

  it('enrolling for one context grants only that context and only the admitted actions', () => {
    const g0 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['admit-steward', 'grant-release', 'propose'], T(0), 'g0');
    const res = admitEnrollment({ request: req('prism:new', 'releases'), signers: ['prism:first'], actions: ['review', 'propose'], grants: [g0], policy: POLICY, at: T(2), id: 'g1' });
    assert.ok(res.ok);
    if (!res.ok) return;
    const grants: StewardGrant[] = [g0, res.grant];
    assert.ok(mayAct(grants, 'prism:new', 'releases', 'review', ms(3)).ok);
    assert.match(String((mayAct(grants, 'prism:new', 'releases', 'grant-release', ms(3)) as { reason: string }).reason), /ERR_ACTION_SCOPE/);
    assert.match(String((mayAct(grants, 'prism:new', 'monitoring', 'review', ms(3)) as { reason: string }).reason), /ERR_NOT_STEWARD/);
    assert.deepEqual(stewardsOf(grants, 'releases', ms(3)).sort(), ['prism:first', 'prism:new']);
  });

  it('refuses self-admission, out-of-context signers, missing quorum declarations and short quorums', () => {
    const g0 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['admit-steward'], T(0), 'g0');
    const base = { actions: ['review'] as const, grants: [g0], policy: POLICY, at: T(2), id: 'g1' };
    assert.match(String((admitEnrollment({ ...base, request: req('prism:first', 'releases'), signers: ['prism:first'] }) as { reason: string }).reason), /SELF_ADMISSION/);
    assert.match(String((admitEnrollment({ ...base, request: req('prism:new', 'releases'), signers: ['prism:other'] }) as { reason: string }).reason), /SIGNER_SCOPE/);
    assert.match(String((admitEnrollment({ ...base, request: req('prism:new', 'typeface'), signers: ['prism:first'] }) as { reason: string }).reason), /NO_DECLARED_QUORUM/);
    const two = { ...POLICY, admissionQuorum: { releases: 2 } };
    assert.match(String((admitEnrollment({ ...base, policy: two, request: req('prism:new', 'releases'), signers: ['prism:first'] }) as { reason: string }).reason), /ERR_QUORUM/);
  });

  it('a revoked steward can no longer act', () => {
    const g0 = bootstrapGrant(POLICY, 'releases', 'prism:first', ['propose'], T(0), 'g0');
    const r = revokeGrant(g0, T(5));
    assert.ok(mayAct([r], 'prism:first', 'releases', 'propose', ms(4)).ok);
    assert.equal(mayAct([r], 'prism:first', 'releases', 'propose', ms(6)).ok, false);
  });

  it('a sealed part refuses any change that loosens a ceiling, whoever signs, and seals only tighten', () => {
    const g = bootstrapGrant(POLICY, 'releases', 'prism:first', ['propose'], T(0), 'g0');
    const seal = sealPart({ part: 'releases', measured: { 'silent-fallback': 0, 'gate-failures': 0 }, seals: [], at: T(1) });
    const check = (measured: Record<string, number>, signer = 'prism:first') =>
      checkPartChange({ part: 'releases', measured, seals: [seal], grants: [g], signer, at: ms(2) });
    assert.ok(check({ 'silent-fallback': 0, 'gate-failures': 0 }).ok);
    assert.match(String((check({ 'silent-fallback': 1, 'gate-failures': 0 }) as { reason: string }).reason), /SEALED_CEILING/);
    assert.match(String((check({ 'gate-failures': 0 }) as { reason: string }).reason), /SEAL_UNMEASURED/);
    assert.match(String((check({ 'silent-fallback': 0, 'gate-failures': 0 }, 'prism:monitor-only') as { reason: string }).reason), /NOT_STEWARD/);
    const looser = sealPart({ part: 'releases', measured: { 'silent-fallback': 3, 'gate-failures': 0 }, seals: [seal], at: T(3) });
    assert.equal(looser.ceilings['silent-fallback'], 0);
  });
});
