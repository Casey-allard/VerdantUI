import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IngressBudget,
  multiOriginResilienceValid,
  closeIncident,
  coverage,
  createObserverOpsState,
  decideDeployment,
  ingestDetection,
  projectOpsForViewer,
  releaseAvailability,
  type DetectorReceipt,
  type SensorPolicy,
} from './verdantObserverOps';

const REL = 'verdantui-v0.18.10@aaa';
const PREV = 'verdantui-v0.18.9@bbb';
const T0 = Date.parse('2026-11-30T19:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const policy = (sensorKey: string, releaseDigest = REL): SensorPolicy => ({
  sensorKey,
  target: 'live-browser-peers',
  releaseDigest,
  routes: ['/'],
  maxAgeMs: 60_000,
});
const POLICIES = [policy('s1'), policy('s2'), policy('s1', PREV), policy('s2', PREV)];
let n = 0;
const receipt = (over: Partial<DetectorReceipt> = {}): DetectorReceipt => ({
  receiptDigest: `blake3:${(++n).toString(16).padStart(12, '0')}`,
  sensorKey: 's1',
  target: 'live-browser-peers',
  releaseDigest: REL,
  route: '/',
  probeId: 'probe-root',
  outcome: 'fail',
  signal: 'probe',
  observedAt: at(0),
  ...over,
});

describe('Observer operations: network monitoring acceptance cases', () => {
  it('1. duplicate delivery makes one incident and one evidence reference', () => {
    const st = createObserverOpsState();
    const r = receipt();
    assert.equal(ingestDetection(st, r, POLICIES).status, 'accepted');
    assert.equal(ingestDetection(st, r, POLICIES).status, 'duplicate');
    assert.equal(st.incidents.size, 1);
    assert.deepEqual([...st.incidents.values()][0]!.evidence, [r.receiptDigest]);
  });

  it('2. a sensor outside its target or release is excluded from health and kept in restricted audit', () => {
    const st = createObserverOpsState();
    const wrongTarget = receipt({ target: 'live-mcp-peers' });
    const wrongRelease = receipt({ releaseDigest: 'verdantui-v0.0.1@zzz' });
    const unknownSensor = receipt({ sensorKey: 'intruder' });
    for (const r of [wrongTarget, wrongRelease, unknownSensor]) {
      const res = ingestDetection(st, r, POLICIES);
      assert.equal(res.status, 'refused');
    }
    assert.equal(st.incidents.size, 0);
    assert.equal(st.refusals.length, 3);
    assert.ok(coverage(st, POLICIES, REL, T0).every((c) => c.status === 'unknown'));
  });

  it('3. an authorized sensor with no fresh observation shows unknown coverage and its last verified time', () => {
    const st = createObserverOpsState();
    ingestDetection(st, receipt({ outcome: 'pass' }), POLICIES);
    assert.equal(coverage(st, POLICIES, REL, T0 + 1000)[0]!.status, 'healthy');
    const stale = coverage(st, POLICIES, REL, T0 + 120_000)[0]!;
    assert.equal(stale.status, 'unknown');
    assert.equal(stale.lastVerifiedAt, at(0));
    assert.equal(coverage(createObserverOpsState(), POLICIES, REL, T0)[0]!.lastVerifiedAt, null);
  });

  it('4. an unrelated viewer gets no incident id, total, identity or preview', () => {
    const st = createObserverOpsState();
    ingestDetection(st, receipt(), POLICIES);
    const members = ['prism:member-1'];
    for (const viewer of ['prism:stranger', null]) {
      const view = projectOpsForViewer({ state: st, policies: POLICIES, releaseDigest: REL, viewerPrismId: viewer, spaceMembers: members, now: T0 });
      assert.deepEqual(view, { visible: false });
      assert.doesNotMatch(JSON.stringify(view), /inc-|blake3|live-browser/);
    }
    const member = projectOpsForViewer({ state: st, policies: POLICIES, releaseDigest: REL, viewerPrismId: 'prism:member-1', spaceMembers: members, now: T0 });
    assert.equal(member.visible && member.incidents.length, 1);
  });

  it('5. unverified ingress or one stale failure preserves the running deployment digest', () => {
    const st = createObserverOpsState();
    ingestDetection(st, receipt({ sensorKey: 'intruder' }), POLICIES);
    ingestDetection(st, receipt({ sensorKey: 'intruder-2' }), POLICIES);
    let d = decideDeployment({ state: st, policies: POLICIES, runningDigest: REL, lastGrantedDigest: PREV, quorum: 2, now: T0 });
    assert.deepEqual(d.action, 'preserve');
    ingestDetection(st, receipt({ sensorKey: 's1' }), POLICIES);
    d = decideDeployment({ state: st, policies: POLICIES, runningDigest: REL, lastGrantedDigest: PREV, quorum: 2, now: T0 + 120_000 });
    assert.equal(d.action, 'preserve', 'one stale failure');
    ingestDetection(st, receipt({ sensorKey: 's2', observedAt: at(119_000) }), POLICIES);
    d = decideDeployment({ state: st, policies: POLICIES, runningDigest: REL, lastGrantedDigest: PREV, quorum: 2, now: T0 + 120_000 });
    assert.equal(d.action, 'preserve', 'one fresh plus one stale failure is not corroborated');
  });

  it('6. a gated rollback closes only after the restored digest and a passing probe are read back', () => {
    const st = createObserverOpsState();
    ingestDetection(st, receipt({ sensorKey: 's1', observedAt: at(0) }), POLICIES);
    ingestDetection(st, receipt({ sensorKey: 's2', observedAt: at(1000) }), POLICIES);
    const d = decideDeployment({ state: st, policies: POLICIES, runningDigest: REL, lastGrantedDigest: PREV, quorum: 2, now: T0 + 2000 });
    assert.equal(d.action, 'rollback');
    if (d.action !== 'rollback') return;
    assert.equal(d.to, PREV);
    assert.equal(closeIncident({ state: st, incidentId: d.incidentId, runningDigestReadback: REL, policies: POLICIES }).closed, false);
    assert.equal(closeIncident({ state: st, incidentId: d.incidentId, runningDigestReadback: PREV, policies: POLICIES }).closed, false);
    ingestDetection(st, receipt({ sensorKey: 'intruder', releaseDigest: PREV, outcome: 'pass', observedAt: at(5000) }), POLICIES);
    assert.equal(closeIncident({ state: st, incidentId: d.incidentId, runningDigestReadback: PREV, policies: POLICIES }).closed, false);
    ingestDetection(st, receipt({ sensorKey: 's1', releaseDigest: PREV, outcome: 'pass', observedAt: at(6000) }), POLICIES);
    assert.deepEqual(closeIncident({ state: st, incidentId: d.incidentId, runningDigestReadback: PREV, policies: POLICIES }), { closed: true });
  });
});

describe('Observer operations: denial of service (RFC 4732)', () => {
  it('quarantines a flooding sender without affecting others', () => {
    const b = new IngressBudget(1000, 4000, 60_000);
    assert.equal(b.admit('flood', 3000, T0).ok, true);
    assert.equal(b.admit('flood', 3000, T0).ok, false);
    assert.deepEqual(b.admit('flood', 10, T0 + 30_000), { ok: false, reason: 'quarantined' });
    assert.equal(b.admit('honest', 3000, T0).ok, true);
    assert.deepEqual(b.quarantined(T0 + 1), ['flood']);
    assert.equal(b.admit('flood', 10, T0 + 61_000).ok, true);
  });

  it('availability follows Observer.multiOriginResilienceValid with the declared minimum', () => {
    const c = (tier: string, reachable: boolean, digestMatches: boolean) => ({ tier, reachable, digestMatches, checkedAt: at(0) });
    const declared = { minRequiredOrigins: 2, peerCreditShards: 4, requestedShards: 4, zeroAccount: true };
    assert.equal(releaseAvailability([c('peers', true, true), c('ipfs', true, true)], declared).available, true);
    const r = releaseAvailability([c('peers', true, true), c('ipfs', true, false), c('opfs', false, false)], declared);
    assert.equal(r.available, false);
    assert.deepEqual(r.withholdingTiers, ['ipfs']);
    assert.deepEqual(r.unreachableTiers, ['opfs']);
    assert.equal(releaseAvailability([c('peers', true, true), c('ipfs', true, true)], { ...declared, zeroAccount: false }).available, false);
    assert.equal(releaseAvailability([c('peers', true, true), c('ipfs', true, true)], { ...declared, requestedShards: 5 }).available, false);
    // The Engine's own witnesses.
    assert.equal(multiOriginResilienceValid({ independentOrigins: 2, minRequiredOrigins: 2, survivingOrigins: 1, peerCreditShards: 4, requestedShards: 4, zeroAccount: true }), true);
    assert.equal(multiOriginResilienceValid({ independentOrigins: 1, minRequiredOrigins: 2, survivingOrigins: 1, peerCreditShards: 4, requestedShards: 4, zeroAccount: true }), false);
    assert.equal(multiOriginResilienceValid({ independentOrigins: 2, minRequiredOrigins: 2, survivingOrigins: 0, peerCreditShards: 4, requestedShards: 4, zeroAccount: true }), false);
    assert.equal(multiOriginResilienceValid({ independentOrigins: 2, minRequiredOrigins: 2, survivingOrigins: 1, peerCreditShards: 3, requestedShards: 4, zeroAccount: true }), false);
    assert.equal(multiOriginResilienceValid({ independentOrigins: 2, minRequiredOrigins: 2, survivingOrigins: 1, peerCreditShards: 4, requestedShards: 4, zeroAccount: false }), false);
  });
});
