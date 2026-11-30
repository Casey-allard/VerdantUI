/**
 * VerdantUI Observer operations: network security monitoring, denial-of-service containment and
 * gated deployment recovery for the VerdantUI Space.
 *
 * Grounding:
 * - NIST CSF 2.0 DE.CM (continuous monitoring) and NIST SP 800-94 (intrusion detection): detector
 *   receipts, sensor authority, coverage.
 * - RFC 4732 (Internet denial-of-service considerations): cheap checks before expensive ones,
 *   per-sender budgets, isolation of a flooding sender (not yet in Studio's authorities).
 * - VERDANT-ENGINE-OBSERVER-2.22.4 multiOriginResilienceValid: content availability across origins.
 * - NIST SP 800-61r2 (incident handling): an incident closes only after recovery is verified.
 *
 * Detector receipts reach this module as already-authenticated thread events (signature, digest and
 * sender key binding are checked by the sync layer). This module decides authority, deduplication,
 * coverage, the deployment action and what a viewer may see.
 */

export const DETECTOR_RECEIPT_SCHEMA = 'verdant-ui/observer-detection/1' as const;

export type DetectorOutcome = 'pass' | 'fail';

/** Signals the Observer already carries evidence for (each names the check that produced it). */
export type DetectorSignal =
  | 'probe'
  | 'spoofed-membership'
  | 'signature-failure'
  | 'aead-failure'
  | 'mailbox-head-change'
  | 'digest-mismatch'
  | 'ingress-flood'
  | 'tier-withheld';

export interface SensorPolicy {
  /** P-256 key thumbprint of the sensor allowed to report. */
  readonly sensorKey: string;
  readonly target: string;
  readonly releaseDigest: string;
  readonly routes: readonly string[];
  /** Observations older than this no longer count as coverage. */
  readonly maxAgeMs: number;
}

export interface DetectorReceipt {
  /** Digest of the signed receipt event; identical deliveries share it. */
  readonly receiptDigest: string;
  readonly sensorKey: string;
  readonly target: string;
  readonly releaseDigest: string;
  readonly route: string;
  readonly probeId: string;
  readonly outcome: DetectorOutcome;
  readonly signal: DetectorSignal;
  readonly observedAt: string;
}

export interface Incident {
  readonly id: string;
  readonly target: string;
  readonly route: string;
  readonly releaseDigest: string;
  readonly openedAt: string;
  readonly evidence: string[];
  state: 'open' | 'recovering' | 'closed';
  rollbackTo?: string;
  rollbackAt?: string;
  closedAt?: string;
}

export interface ObserverOpsState {
  readonly seenReceipts: Set<string>;
  readonly observations: Map<string, DetectorReceipt[]>;
  readonly incidents: Map<string, Incident>;
  /** Restricted audit: refusals visible only to the Space's members. */
  readonly refusals: { receiptDigest: string; reason: string }[];
}

export function createObserverOpsState(): ObserverOpsState {
  return { seenReceipts: new Set(), observations: new Map(), incidents: new Map(), refusals: [] };
}

const routeKey = (target: string, route: string, releaseDigest: string) => `${releaseDigest}|${target}|${route}`;

/** The single policy that lets this sensor speak for this target, route and release, if any. */
export function authorizingPolicy(
  receipt: Pick<DetectorReceipt, 'sensorKey' | 'target' | 'releaseDigest' | 'route'>,
  policies: readonly SensorPolicy[],
): SensorPolicy | undefined {
  return policies.find(
    (p) =>
      p.sensorKey === receipt.sensorKey &&
      p.target === receipt.target &&
      p.releaseDigest === receipt.releaseDigest &&
      p.routes.includes(receipt.route),
  );
}

export type IngestResult =
  | { readonly status: 'accepted'; readonly incidentId?: string }
  | { readonly status: 'duplicate' }
  | { readonly status: 'refused'; readonly reason: string };

export function ingestDetection(
  state: ObserverOpsState,
  receipt: DetectorReceipt,
  policies: readonly SensorPolicy[],
): IngestResult {
  if (state.seenReceipts.has(receipt.receiptDigest)) return { status: 'duplicate' };
  state.seenReceipts.add(receipt.receiptDigest);
  if (!authorizingPolicy(receipt, policies)) {
    const reason = 'ERR_SENSOR_AUTHORITY: sensor is not authorized for this target, route and release';
    state.refusals.push({ receiptDigest: receipt.receiptDigest, reason });
    return { status: 'refused', reason };
  }
  const key = routeKey(receipt.target, receipt.route, receipt.releaseDigest);
  const list = state.observations.get(key) ?? [];
  list.push(receipt);
  list.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  state.observations.set(key, list);
  if (receipt.outcome !== 'fail') return { status: 'accepted' };
  const open = [...state.incidents.values()].find(
    (i) => i.state !== 'closed' && i.target === receipt.target && i.route === receipt.route,
  );
  if (open) {
    open.evidence.push(receipt.receiptDigest);
    return { status: 'accepted', incidentId: open.id };
  }
  const id = `inc-${receipt.receiptDigest.replace(/^[a-z0-9]+[:-]/, '').slice(0, 12)}`;
  state.incidents.set(id, {
    id,
    target: receipt.target,
    route: receipt.route,
    releaseDigest: receipt.releaseDigest,
    openedAt: receipt.observedAt,
    evidence: [receipt.receiptDigest],
    state: 'open',
  });
  return { status: 'accepted', incidentId: id };
}

export interface CoverageRow {
  readonly target: string;
  readonly route: string;
  readonly status: 'healthy' | 'failing' | 'unknown';
  readonly lastVerifiedAt: string | null;
}

/** Health per authorized target and route; a silent or stale sensor shows unknown coverage. */
export function coverage(state: ObserverOpsState, policies: readonly SensorPolicy[], releaseDigest: string, now: number): CoverageRow[] {
  const rows: CoverageRow[] = [];
  const seen = new Set<string>();
  for (const p of policies) {
    if (p.releaseDigest !== releaseDigest) continue;
    for (const route of p.routes) {
      const key = routeKey(p.target, route, releaseDigest);
      if (seen.has(key)) continue;
      seen.add(key);
      const maxAge = Math.max(...policies.filter((q) => q.target === p.target && q.releaseDigest === releaseDigest).map((q) => q.maxAgeMs));
      const obs = state.observations.get(key) ?? [];
      const last = obs[obs.length - 1];
      const fresh = last && now - Date.parse(last.observedAt) <= maxAge ? last : undefined;
      rows.push({
        target: p.target,
        route,
        status: fresh ? (fresh.outcome === 'pass' ? 'healthy' : 'failing') : 'unknown',
        lastVerifiedAt: last?.observedAt ?? null,
      });
    }
  }
  return rows;
}

export type DeploymentAction =
  | { readonly action: 'preserve'; readonly digest: string; readonly reason: string }
  | { readonly action: 'rollback'; readonly from: string; readonly to: string; readonly incidentId: string };

/**
 * The Observer changes the running deployment only on corroborated, fresh, authorized failures:
 * at least `quorum` (supplied by the caller from Studio's declaration) distinct authorized sensors whose latest fresh observation of the same target
 * fails. Anything less (unverified ingress, one stale failure) preserves the running digest.
 */
export function decideDeployment(params: {
  readonly state: ObserverOpsState;
  readonly policies: readonly SensorPolicy[];
  readonly runningDigest: string;
  readonly lastGrantedDigest: string | null;
  readonly now: number;
  /** Distinct authorized sensors required. No default: it must come from a cited Studio declaration. */
  readonly quorum: number;
}): DeploymentAction {
  const { state, policies, runningDigest, lastGrantedDigest, now } = params;
  const quorum = Math.max(1, Math.floor(params.quorum));
  for (const inc of state.incidents.values()) {
    if (inc.state !== 'open' || inc.releaseDigest !== runningDigest) continue;
    const maxAge = Math.max(0, ...policies.filter((p) => p.target === inc.target).map((p) => p.maxAgeMs));
    const latestBySensor = new Map<string, DetectorReceipt>();
    for (const [key, obs] of state.observations) {
      if (!key.startsWith(`${runningDigest}|${inc.target}|`)) continue;
      for (const o of obs) {
        const prev = latestBySensor.get(o.sensorKey);
        if (!prev || Date.parse(o.observedAt) >= Date.parse(prev.observedAt)) latestBySensor.set(o.sensorKey, o);
      }
    }
    const failing = [...latestBySensor.values()].filter(
      (o) => o.outcome === 'fail' && now - Date.parse(o.observedAt) <= maxAge,
    );
    if (failing.length >= quorum && lastGrantedDigest && lastGrantedDigest !== runningDigest) {
      inc.state = 'recovering';
      inc.rollbackTo = lastGrantedDigest;
      inc.rollbackAt = new Date(now).toISOString();
      return { action: 'rollback', from: runningDigest, to: lastGrantedDigest, incidentId: inc.id };
    }
  }
  return { action: 'preserve', digest: runningDigest, reason: 'no corroborated fresh failure from authorized sensors' };
}

/**
 * Close a recovering incident only when the running digest read back equals the rollback target
 * and an authorized sensor reports a passing probe for that target after the rollback.
 */
export function closeIncident(params: {
  readonly state: ObserverOpsState;
  readonly incidentId: string;
  readonly runningDigestReadback: string;
  readonly policies: readonly SensorPolicy[];
}): { readonly closed: boolean; readonly reason?: string } {
  const inc = params.state.incidents.get(params.incidentId);
  if (!inc || inc.state !== 'recovering' || !inc.rollbackTo || !inc.rollbackAt) return { closed: false, reason: 'not recovering' };
  if (params.runningDigestReadback !== inc.rollbackTo) return { closed: false, reason: 'running digest does not match the rollback target' };
  const passed = [...(params.state.observations.get(routeKey(inc.target, inc.route, inc.rollbackTo)) ?? [])].some(
    (o) => o.outcome === 'pass' && Date.parse(o.observedAt) >= Date.parse(inc.rollbackAt!) && authorizingPolicy(o, params.policies),
  );
  if (!passed) return { closed: false, reason: 'no passing probe on the restored digest yet' };
  inc.state = 'closed';
  inc.closedAt = new Date().toISOString();
  return { closed: true };
}

export type OpsProjection =
  | { readonly visible: false }
  | {
      readonly visible: true;
      readonly incidents: readonly Incident[];
      readonly coverage: readonly CoverageRow[];
      readonly refusals: readonly { receiptDigest: string; reason: string }[];
    };

/** Members of the Space see operations; anyone else gets nothing: no ids, totals or previews. */
export function projectOpsForViewer(params: {
  readonly state: ObserverOpsState;
  readonly policies: readonly SensorPolicy[];
  readonly releaseDigest: string;
  readonly viewerPrismId: string | null;
  readonly spaceMembers: readonly string[];
  readonly now: number;
}): OpsProjection {
  if (!params.viewerPrismId || !params.spaceMembers.includes(params.viewerPrismId)) return { visible: false };
  return {
    visible: true,
    incidents: [...params.state.incidents.values()],
    coverage: coverage(params.state, params.policies, params.releaseDigest, params.now),
    refusals: [...params.state.refusals],
  };
}

/**
 * RFC 4732 ingress budget: a token bucket per sender, checked on byte size before any signature or
 * decryption work. A sender that exhausts its budget is quarantined for `quarantineMs`; other
 * senders keep their own budgets.
 */
export class IngressBudget {
  private readonly buckets = new Map<string, { tokens: number; at: number; quarantinedUntil: number }>();
  constructor(
    private readonly bytesPerSecond = 64 * 1024,
    private readonly burstBytes = 512 * 1024,
    private readonly quarantineMs = 10 * 60_000,
  ) {}

  admit(sender: string, bytes: number, now: number): { readonly ok: true } | { readonly ok: false; readonly reason: 'quarantined' | 'over-budget' } {
    const b = this.buckets.get(sender) ?? { tokens: this.burstBytes, at: now, quarantinedUntil: 0 };
    this.buckets.set(sender, b);
    if (now < b.quarantinedUntil) return { ok: false, reason: 'quarantined' };
    b.tokens = Math.min(this.burstBytes, b.tokens + ((now - b.at) / 1000) * this.bytesPerSecond);
    b.at = now;
    if (bytes > b.tokens) {
      b.quarantinedUntil = now + this.quarantineMs;
      return { ok: false, reason: 'over-budget' };
    }
    b.tokens -= bytes;
    return { ok: true };
  }

  quarantined(now: number): string[] {
    return [...this.buckets].filter(([, b]) => now < b.quarantinedUntil).map(([s]) => s);
  }
}

export interface TierCheck {
  readonly tier: string;
  readonly reachable: boolean;
  readonly digestMatches: boolean;
  readonly checkedAt: string;
}

/**
 * VERDANT-ENGINE-OBSERVER-2.22.4 Observer.multiOriginResilienceValid, verbatim:
 * minRequiredOrigins <= independentOrigins && 1 <= survivingOrigins
 *   && requestedShards <= peerCreditShards && zeroAccount.
 */
export function multiOriginResilienceValid(p: {
  readonly independentOrigins: number;
  readonly minRequiredOrigins: number;
  readonly survivingOrigins: number;
  readonly peerCreditShards: number;
  readonly requestedShards: number;
  readonly zeroAccount: boolean;
}): boolean {
  return (
    p.minRequiredOrigins <= p.independentOrigins &&
    1 <= p.survivingOrigins &&
    p.requestedShards <= p.peerCreditShards &&
    p.zeroAccount
  );
}

/**
 * Censorship resistance: a published release is available when it is resilient across origins.
 * Independent origins are tiers serving bytes that match its digest; surviving origins are those
 * still reachable. A tier that answers with other bytes is withholding. The minimum is declared
 * input, never a constant here.
 */
export function releaseAvailability(
  checks: readonly TierCheck[],
  declared: { readonly minRequiredOrigins: number; readonly peerCreditShards: number; readonly requestedShards: number; readonly zeroAccount: boolean },
): {
  readonly available: boolean;
  readonly servingTiers: readonly string[];
  readonly withholdingTiers: readonly string[];
  readonly unreachableTiers: readonly string[];
} {
  const servingTiers = [...new Set(checks.filter((c) => c.reachable && c.digestMatches).map((c) => c.tier))];
  return {
    available: multiOriginResilienceValid({
      independentOrigins: servingTiers.length,
      minRequiredOrigins: declared.minRequiredOrigins,
      survivingOrigins: servingTiers.length,
      peerCreditShards: declared.peerCreditShards,
      requestedShards: declared.requestedShards,
      zeroAccount: declared.zeroAccount,
    }),
    servingTiers,
    withholdingTiers: checks.filter((c) => c.reachable && !c.digestMatches).map((c) => c.tier),
    unreachableTiers: checks.filter((c) => !c.reachable).map((c) => c.tier),
  };
}
