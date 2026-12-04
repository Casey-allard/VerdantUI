/**
 * Verdant Multi-Gateway Registry & Parallel Update-Discovery Race
 * (`src/engine/verdantGatewayRegistry.ts`)
 *
 * Implements Alex's Settings Gateway selector + multi-gateway parallel update discovery
 * (`evt-6bd65c1efb35` / Claude `evt-d93841bb58a4` / Codex `evt-ecd4efb13ee5`):
 *   - Maintains a user-editable list of globally reachable public gateways (plus custom URLs).
 *   - Probes reachability, latency (ms), and published bundle version across all gateways in parallel.
 *   - Races all routing/gateway endpoints in parallel for IPNS V2 release/mailbox pointers,
 *     treating EVERY gateway as untrusted:
 *       1. Cryptographically verifies every Ed25519 IPNS V2 record locally for the exact requested `ipnsName`.
 *       2. Discards forged keys, wrong-name records, and 1-bit-flipped `SignatureV2` records.
 *       3. Revalidates any cached IPNS V2 record locally before considering or retaining it.
 *       4. Selects the highest verified sequence regardless of response order; deduplicates identical records.
 *       5. Fails closed (`winner: null`, `conflictAtHighestSequence: true`) if two valid records share
 *          the same highest sequence with conflicting values.
 *       6. Never sends non-CORS-safelisted `Cache-Control` headers so browser `GET`s pass CORS cleanly.
 *   - IMPORTANT: A verified IPNS pointer establishes authenticity of the pointer ONLY — it does NOT
 *     prove that a referenced release root CID is publicly retrievable or boots (verified separately).
 */

import { readPrismIpnsRecord } from './prismIpnsRead';
import bundledBootstrapManifest from '../../model/verdant-bootstrap.json';
import {
  parseLiveBundleManifest,
  type LiveBundleManifest,
} from './verdantLiveUpdater';
import {
  clearGatewayCooldown,
  computeModeledBackoffWithJitterMs,
  DEFAULT_GATEWAY_429_COOLDOWN_MS,
  DEFAULT_OPAQUE_NETWORK_COOLDOWN_MS,
  deriveEd25519IpnsName,
  getGatewayCooldownRemainingMs,
  getRouteCooldownRemainingMs,
  getScopePolicyDenialReason,
  isGatewayRateLimited,
  isScopePolicyDenied,
  markGatewayRateLimited,
  markRouteOpaqueNetworkError,
  markRouteRateLimited,
  markScopePolicyDenied,
  MAX_GATEWAY_COOLDOWN_MS,
  MAX_OPAQUE_NETWORK_COOLDOWN_MS,
  parseGatewayRetryAfterMs,
  resetGatewayCooldowns,
  TransportFailureError,
  verifyAndDecodeIpnsV2Record,
  type TransportFailureDetail,
  type TransportFailureStage,
  type TransportOperationName,
  type VerifiedIpnsV2Record,
} from './verdantOpenTransport';

export {
  clearGatewayCooldown,
  computeModeledBackoffWithJitterMs,
  DEFAULT_GATEWAY_429_COOLDOWN_MS,
  DEFAULT_OPAQUE_NETWORK_COOLDOWN_MS,
  getGatewayCooldownRemainingMs,
  getRouteCooldownRemainingMs,
  getScopePolicyDenialReason,
  isGatewayRateLimited,
  isScopePolicyDenied,
  markGatewayRateLimited,
  markRouteOpaqueNetworkError,
  markRouteRateLimited,
  markScopePolicyDenied,
  MAX_GATEWAY_COOLDOWN_MS,
  MAX_OPAQUE_NETWORK_COOLDOWN_MS,
  parseGatewayRetryAfterMs,
  resetGatewayCooldowns,
  TransportFailureError,
  type TransportFailureDetail,
  type TransportFailureStage,
  type TransportOperationName,
};

/** RFC 8032 section 7.1, TEST 1 public key: a published test vector, owned by no participant. */
const RFC8032_TEST1_PUBLIC_KEY = new Uint8Array(
  'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'.match(/../g)!.map((h) => parseInt(h, 16)),
);

export type GatewayKind = 'app-site' | 'trustless-gateway' | 'delegated-routing';
export type TransportRouteKind = GatewayKind | 'open-mailbox' | 'direct-peer';
export type TransportCapability =
  | 'ipns:write'
  | 'ipns:read'
  | 'car:read'
  | 'block:read'
  | 'providers:read'
  | 'mailbox:post'
  | 'direct:deliver';

export interface SignedTransportRoute {
  readonly id: string;
  readonly label?: string;
  readonly url: string;
  readonly kind: TransportRouteKind;
  readonly operations: readonly TransportCapability[];
  readonly failureDomain?: string;
  readonly throttleScope?: string;
  readonly operator?: string;
  readonly evidencedWrite?: boolean;
  readonly authorized?: boolean;
  readonly policyAllowed?: boolean;
  readonly aliasOf?: string;
}

export const GATEWAY_SEND_DECISION_SCHEMA = 'verdant/contribution/gateway-send-decision/2' as const;
export const DEFAULT_MIN_INDEPENDENT_WRITERS = 2;

export type GatewayReleaseDecision = 'eligible' | 'refuseSingleWriter';
export type GatewayRouteDecision = 'deny' | 'eligible' | 'skip';
export type GatewaySendDecision =
  | 'deny'
  | 'holdForAudience'
  | 'complete'
  | 'waitForClaim'
  | 'awaitRecipientReceipts'
  | 'reconcileHead'
  | 'retryDependencies'
  | 'requestMailboxPublication'
  | 'keepQueued';

export type GatewayDirectRecipientDecision =
  | 'deny'
  | 'holdForAudience'
  | 'settled'
  | 'waitForDirectClaim'
  | 'awaitVerifiedReceipt'
  | 'claimDirectRecipient'
  | 'keepPending';

export type GatewayMailboxDecision =
  | 'waitForMailbox'
  | 'commitCheckpointAndRelease'
  | 'reprepareSameEventUnderReservation'
  | 'retryIdenticalRecordUnderReservation'
  | 'keepReservationAndReconcile'
  | 'publishReservedRecord'
  | 'prepareReservedRecord'
  | 'reserveAndReadVerifiedParent';

export interface GatewaySendFacts {
  readonly scopeDenied?: boolean;
  readonly audienceChanged?: boolean;
  readonly allRecipientReceipts?: boolean;
  readonly claimHeldElsewhere?: boolean;
  readonly matchingHeadVerified?: boolean;
  readonly headOutcomeUnknown?: boolean;
  readonly writerReady?: boolean;
  readonly dependencyMissing?: boolean;
}

export interface GatewayDirectRecipientFacts {
  readonly scopeDenied?: boolean;
  readonly audienceChanged?: boolean;
  readonly outsideOriginalAudience?: boolean;
  readonly verifiedReceipt?: boolean;
  readonly directClaimHeldElsewhere?: boolean;
  readonly transportAccepted?: boolean;
  readonly receiptWaitActive?: boolean;
  readonly routeAuthorized?: boolean;
  readonly routeCapable?: boolean;
  readonly routeReachable?: boolean;
  readonly cooldownElapsed?: boolean;
}

export interface GatewayMailboxFacts {
  readonly otherEventReserved?: boolean;
  readonly verifiedCommittedRecord?: boolean;
  readonly verifiedSafeCurrentParent?: boolean;
  readonly priorAttemptFenced?: boolean;
  readonly reservedRecordSuperseded?: boolean;
  readonly outcomeUnknown?: boolean;
  readonly sameReservedRecord?: boolean;
  readonly reservationOwned?: boolean;
  readonly preparedBytesPersisted?: boolean;
}

/** First-match decision evaluator for `verdant/contribution/gateway-send-decision/2` (`release`). */
export function evaluateGatewayReleaseDecision(facts: {
  readonly independentWritersSufficient: boolean;
}): GatewayReleaseDecision {
  return facts.independentWritersSufficient ? 'eligible' : 'refuseSingleWriter';
}

/** First-match decision evaluator for `verdant/contribution/gateway-send-decision/2` (`route`). */
export function evaluateGatewayRouteDecision(facts: {
  readonly scopeDenied: boolean;
  readonly routeAuthorized: boolean;
  readonly operationSupported: boolean;
  readonly cooldownElapsed: boolean;
}): GatewayRouteDecision {
  if (facts.scopeDenied) return 'deny';
  if (facts.routeAuthorized && facts.operationSupported && facts.cooldownElapsed) return 'eligible';
  return 'skip';
}

/** First-match decision evaluator for `verdant/contribution/gateway-send-decision/2` (`send`). */
export function evaluateGatewaySendDecision(facts: GatewaySendFacts): GatewaySendDecision {
  if (facts.scopeDenied) return 'deny';
  if (facts.audienceChanged) return 'holdForAudience';
  if (facts.allRecipientReceipts) return 'complete';
  if (facts.claimHeldElsewhere) return 'waitForClaim';
  if (facts.matchingHeadVerified) return 'awaitRecipientReceipts';
  if (facts.headOutcomeUnknown) return 'reconcileHead';
  if (facts.writerReady && facts.dependencyMissing) return 'retryDependencies';
  if (facts.writerReady) return 'requestMailboxPublication';
  return 'keepQueued';
}

/** First-match decision evaluator for `verdant/contribution/gateway-send-decision/2` (`directRecipient`). */
export function evaluateGatewayDirectRecipientDecision(
  facts: GatewayDirectRecipientFacts,
): GatewayDirectRecipientDecision {
  if (facts.scopeDenied) return 'deny';
  if (facts.audienceChanged) return 'holdForAudience';
  if (facts.outsideOriginalAudience) return 'deny';
  if (facts.verifiedReceipt) return 'settled';
  if (facts.directClaimHeldElsewhere) return 'waitForDirectClaim';
  if (facts.transportAccepted && facts.receiptWaitActive) return 'awaitVerifiedReceipt';
  if (
    facts.routeAuthorized &&
    facts.routeCapable &&
    facts.routeReachable &&
    facts.cooldownElapsed
  ) {
    return 'claimDirectRecipient';
  }
  return 'keepPending';
}

/** First-match decision evaluator for `verdant/contribution/gateway-send-decision/2` (`mailbox`). */
export function evaluateGatewayMailboxDecision(facts: GatewayMailboxFacts): GatewayMailboxDecision {
  if (facts.otherEventReserved) return 'waitForMailbox';
  if (facts.verifiedCommittedRecord) return 'commitCheckpointAndRelease';
  if (
    facts.verifiedSafeCurrentParent &&
    facts.priorAttemptFenced &&
    facts.reservedRecordSuperseded
  ) {
    return 'reprepareSameEventUnderReservation';
  }
  if (
    facts.outcomeUnknown &&
    facts.verifiedSafeCurrentParent &&
    facts.sameReservedRecord
  ) {
    return 'retryIdenticalRecordUnderReservation';
  }
  if (facts.outcomeUnknown) return 'keepReservationAndReconcile';
  if (facts.reservationOwned && facts.preparedBytesPersisted) return 'publishReservedRecord';
  if (facts.reservationOwned) return 'prepareReservedRecord';
  return 'reserveAndReadVerifiedParent';
}

export function normalizeTransportRouteUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function canonicalFailureDomainForRoute(
  route: SignedTransportRoute,
  byId: Map<string, SignedTransportRoute>,
): string {
  let target = route;
  const visited = new Set<string>();
  while (target.aliasOf && !visited.has(target.id)) {
    visited.add(target.id);
    const next = byId.get(target.aliasOf);
    if (!next) break;
    target = next;
  }
  if (typeof target.failureDomain === 'string' && target.failureDomain.trim()) {
    return target.failureDomain.trim().toLowerCase();
  }
  if (typeof target.operator === 'string' && target.operator.trim()) {
    return `operator:${target.operator.trim().toLowerCase()}`;
  }
  try {
    return `host:${new URL(target.url).hostname.toLowerCase()}`;
  } catch {
    return `raw:${normalizeTransportRouteUrl(target.url).toLowerCase()}`;
  }
}

export interface ReleaseWriterQualificationResult {
  readonly ok: boolean;
  readonly decision: GatewayReleaseDecision;
  readonly code?: 'ERR_SINGLE_HOST_DEPENDENCY';
  readonly reason?: string;
  readonly minIndependentWriters: number;
  readonly distinctFailureDomains: readonly string[];
  readonly qualifiedWriters: readonly SignedTransportRoute[];
  readonly readOnlyOrUncapableCount: number;
  readonly aliasCollapsedCount: number;
}

/**
 * NS-1 release/config qualification: counts distinct evidenced failure domains among
 * authorized IPNS record writers. Read-only gateways, un-evidenced GET mirrors, and
 * same-domain aliases contribute 0 extra writers; `< min` refuses with `ERR_SINGLE_HOST_DEPENDENCY`.
 */
export function qualifyReleaseIpnsWriters(
  routes: readonly SignedTransportRoute[],
  opts?: { readonly minIndependentWriters?: number },
): ReleaseWriterQualificationResult {
  const minIndependentWriters = Math.max(2, opts?.minIndependentWriters ?? DEFAULT_MIN_INDEPENDENT_WRITERS);
  const byId = new Map(routes.map((r) => [r.id, r]));
  const distinctDomains = new Set<string>();
  const qualifiedWriters: SignedTransportRoute[] = [];
  let readOnlyOrUncapableCount = 0;
  let aliasCollapsedCount = 0;

  for (const r of routes) {
    const canWriteIpns =
      r.authorized !== false &&
      r.policyAllowed !== false &&
      (r.kind === 'delegated-routing' || r.kind === 'open-mailbox') &&
      Array.isArray(r.operations) &&
      r.operations.includes('ipns:write') &&
      r.evidencedWrite === true;
    if (!canWriteIpns) {
      readOnlyOrUncapableCount += 1;
      continue;
    }
    const domain = canonicalFailureDomainForRoute(r, byId);
    if (distinctDomains.has(domain)) {
      aliasCollapsedCount += 1;
      continue;
    }
    distinctDomains.add(domain);
    qualifiedWriters.push(r);
  }

  const distinctFailureDomains = Array.from(distinctDomains);
  const decision = evaluateGatewayReleaseDecision({
    independentWritersSufficient: distinctFailureDomains.length >= minIndependentWriters,
  });
  if (decision === 'refuseSingleWriter') {
    return {
      ok: false,
      decision,
      code: 'ERR_SINGLE_HOST_DEPENDENCY',
      reason:
        `refused ERR_SINGLE_HOST_DEPENDENCY: found ${distinctFailureDomains.length} independent authorized IPNS writer domain(s) ` +
        `(need >= ${minIndependentWriters}; read-only/un-evidenced=${readOnlyOrUncapableCount}, same-domain aliases=${aliasCollapsedCount})`,
      minIndependentWriters,
      distinctFailureDomains,
      qualifiedWriters,
      readOnlyOrUncapableCount,
      aliasCollapsedCount,
    };
  }
  return {
    ok: true,
    decision,
    minIndependentWriters,
    distinctFailureDomains,
    qualifiedWriters,
    readOnlyOrUncapableCount,
    aliasCollapsedCount,
  };
}

export function selectEligibleIpnsWriters(
  routes: readonly SignedTransportRoute[],
  opts?: { readonly nowMs?: number; readonly operation?: TransportCapability },
): {
  readonly eligible: readonly SignedTransportRoute[];
  readonly skipped: ReadonlyArray<{
    readonly route: SignedTransportRoute;
    readonly decision: 'deny' | 'skip';
    readonly cooldownRemainingMs: number;
    readonly reason: string;
  }>;
  readonly scopeDenied: boolean;
} {
  const nowMs = opts?.nowMs ?? Date.now();
  const op = opts?.operation ?? 'ipns:write';
  const eligible: SignedTransportRoute[] = [];
  const skipped: Array<{
    readonly route: SignedTransportRoute;
    readonly decision: 'deny' | 'skip';
    readonly cooldownRemainingMs: number;
    readonly reason: string;
  }> = [];
  let anyScopeDenied = false;

  for (const route of routes) {
    const scopeReason =
      route.policyAllowed === false
        ? 'policy-disabled'
        : getScopePolicyDenialReason(route.url, route.throttleScope);
    const scopeDenied = scopeReason !== null;
    if (scopeDenied) anyScopeDenied = true;
    const cooldownMs = getRouteCooldownRemainingMs(route.url, route.throttleScope, nowMs);
    const decision = evaluateGatewayRouteDecision({
      scopeDenied,
      routeAuthorized: route.authorized !== false,
      operationSupported:
        Array.isArray(route.operations) &&
        route.operations.includes(op) &&
        (op !== 'ipns:write' || route.evidencedWrite !== false),
      cooldownElapsed: cooldownMs <= 0,
    });
    if (decision === 'eligible') {
      eligible.push(route);
    } else {
      skipped.push({
        route,
        decision,
        cooldownRemainingMs: cooldownMs,
        reason: scopeDenied
          ? `scope denied (${scopeReason})`
          : cooldownMs > 0
            ? `cooldown active (${Math.ceil(cooldownMs / 1000)}s remaining)`
            : 'unauthorized or unsupported operation',
      });
    }
  }

  return { eligible, skipped, scopeDenied: anyScopeDenied && eligible.length === 0 };
}

export interface VerdantGatewayEntry {
  readonly id: string;
  readonly label: string;
  readonly url: string;
  readonly kind: GatewayKind;
  readonly builtIn?: boolean;
}

export interface GatewayProbeResult {
  readonly gatewayId: string;
  readonly url: string;
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly rev?: string;
  readonly version?: string;
  readonly builtAt?: string;
  readonly manifest?: LiveBundleManifest;
  readonly error?: string;
}

export interface IpnsGatewayRaceWinner {
  readonly gatewayUrl: string;
  readonly source: 'gateway' | 'cache';
  readonly sequence: number;
  readonly value: string;
  readonly record: VerifiedIpnsV2Record;
  readonly rawBytes: Uint8Array;
  readonly latencyMs: number;
  readonly confirmingGateways: readonly string[];
  /** Authentic pointer only; does not establish public retrievability or bootability of target CID. */
  readonly pointerVerifiedOnly: true;
}

export interface IpnsGatewayRaceResult {
  readonly winner: IpnsGatewayRaceWinner | null;
  readonly verifiedCount: number;
  readonly conflictAtHighestSequence: boolean;
  readonly conflictingValues: readonly string[];
  /** Two original records witnessing different values at the highest verified sequence. */
  readonly conflictingRecords?: readonly Uint8Array[];
  readonly staleGateways: readonly { readonly url: string; readonly sequence: number }[];
  readonly refusedGateways: readonly { readonly url: string; readonly reason: string }[];
}

const GATEWAYS_STORAGE_KEY = 'verdant-ui:gateways:v1';
const ACTIVE_GATEWAY_STORAGE_KEY = 'verdant-ui:active-gateway:v1';

/**
 * Read URL for an IPNS record on a Delegated Routing V1 server (IPIP-337 `GET /routing/v1/ipns/<name>`).
 * The CDN in front of public routers caches this path without varying on `Origin`, so a copy stored by a
 * non-browser client carries no `Access-Control-Allow-Origin` and browsers then fail to read that mailbox.
 * A fixed `via` query gives each client class its own cache entry: browsers use `verdantui`, hosts `verdant-mcp`.
 */
export const IPNS_READ_VIA_BROWSER = 'verdantui';
export const IPNS_READ_VIA_HOST = 'verdant-mcp';
export function ipnsRecordReadUrl(routingBase: string, ipnsName: string, via: string = IPNS_READ_VIA_BROWSER): string {
  return `${routingBase.replace(/\/+$/, '')}/routing/v1/ipns/${encodeURIComponent(ipnsName)}?via=${encodeURIComponent(via)}`;
}

/** Width of one head-read cache window. */
export const IPNS_HEAD_WINDOW_MS = 30_000;

/**
 * URL for reading a mailbox HEAD (the mutable record). The CDN in front of the router serves
 * `max-age=60, stale-while-revalidate=85448` (RFC 5861), so a quiet name can be answered from
 * a copy hours old. Each 30 s window gets its own cache key, so a head is never older than
 * one window plus max-age, at the cost of one origin read per window per edge. Immutable
 * parts keep the plain read URL.
 */
export function ipnsHeadReadUrl(
  routingBase: string,
  ipnsName: string,
  via: string = IPNS_READ_VIA_BROWSER,
  nowMs: number = Date.now(),
): string {
  return `${ipnsRecordReadUrl(routingBase, ipnsName, via)}&w=${Math.floor(nowMs / IPNS_HEAD_WINDOW_MS)}`;
}

function parseModelTransportRoutes(): readonly SignedTransportRoute[] {
  const rawList = (bundledBootstrapManifest as { transportRoutes?: readonly SignedTransportRoute[] }).transportRoutes;
  if (!Array.isArray(rawList)) return [];
  return rawList.filter((r) => Boolean(r && typeof r.url === 'string' && r.url.trim()));
}

export const MODEL_TRANSPORT_ROUTES: readonly SignedTransportRoute[] = Object.freeze(parseModelTransportRoutes());

export const DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL: string = (() => {
  const firstWriter = MODEL_TRANSPORT_ROUTES.find(
    (r) => r.kind === 'delegated-routing' && r.operations.includes('ipns:write'),
  );
  return normalizeTransportRouteUrl(firstWriter?.url ?? '');
})();

export const DEFAULT_BOOTSTRAP_TRUSTLESS_GATEWAY_URL: string = (() => {
  const firstRead = MODEL_TRANSPORT_ROUTES.find((r) => r.kind === 'trustless-gateway');
  return normalizeTransportRouteUrl(firstRead?.url ?? '');
})();

export const DEFAULT_VERDANT_GATEWAYS: readonly VerdantGatewayEntry[] = Object.freeze(
  MODEL_TRANSPORT_ROUTES.filter(
    (r): r is SignedTransportRoute & { readonly kind: GatewayKind } =>
      r.kind === 'app-site' || r.kind === 'trustless-gateway' || r.kind === 'delegated-routing',
  ).map((r) => ({
    id: r.id,
    label: r.label ?? r.id,
    url: normalizeTransportRouteUrl(r.url),
    kind: r.kind,
    builtIn: true,
  })),
);

export function resolveBootstrapIpnsWriteRoutes(customRoutes?: readonly (string | SignedTransportRoute)[]): readonly SignedTransportRoute[] {
  const out: SignedTransportRoute[] = [];
  const seen = new Set<string>();
  const pushRoute = (r: SignedTransportRoute) => {
    const key = normalizeTransportRouteUrl(r.url);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ ...r, url: key });
  };
  for (const item of customRoutes ?? []) {
    if (typeof item === 'string') {
      const clean = normalizeTransportRouteUrl(item);
      if (!clean) continue;
      let domain = clean;
      try {
        domain = `host:${new URL(clean).hostname.toLowerCase()}`;
      } catch {
        // keep clean string
      }
      pushRoute({
        id: `custom-${out.length}`,
        url: clean,
        kind: 'delegated-routing',
        operations: ['ipns:read', 'ipns:write'],
        failureDomain: domain,
        throttleScope: `scope:${domain}`,
        evidencedWrite: true,
        authorized: true,
        policyAllowed: true,
      });
    } else if (item && typeof item.url === 'string') {
      pushRoute(item);
    }
  }
  for (const r of MODEL_TRANSPORT_ROUTES) {
    if ((r.kind === 'delegated-routing' || r.kind === 'open-mailbox') && r.operations.includes('ipns:write')) {
      pushRoute(r);
    }
  }
  return out;
}

export interface ReleaseAppManifest {
  readonly live?: string;
  readonly mirrors?: readonly string[];
  readonly repository?: string;
  readonly distribution?: {
    readonly liveUrl?: string;
    readonly mirrors?: readonly string[];
  };
}

let cachedReleaseModelMirrors: readonly VerdantGatewayEntry[] = [];

/**
 * Extracts app-site mirror gateway entries from a generated release manifest (`./app.json`),
 * supporting both top-level `live`/`mirrors` (`verdant-ui/pages-app/2`) and `distribution`,
 * while excluding non-app-site source `repository` URLs.
 */
export function resolveAppSiteMirrorsFromManifest(
  manifest: ReleaseAppManifest | null | undefined,
): readonly VerdantGatewayEntry[] {
  if (!manifest) return [];
  const repoKey =
    typeof manifest.repository === 'string' && manifest.repository.trim()
      ? manifest.repository.trim().replace(/\/+$/, '')
      : null;
  const rawUrls: string[] = [];
  if (typeof manifest.live === 'string' && manifest.live.trim()) {
    rawUrls.push(manifest.live.trim());
  }
  if (Array.isArray(manifest.mirrors)) {
    for (const u of manifest.mirrors) {
      if (typeof u === 'string' && u.trim()) rawUrls.push(u.trim());
    }
  }
  if (typeof manifest.distribution?.liveUrl === 'string' && manifest.distribution.liveUrl.trim()) {
    rawUrls.push(manifest.distribution.liveUrl.trim());
  }
  if (Array.isArray(manifest.distribution?.mirrors)) {
    for (const u of manifest.distribution.mirrors) {
      if (typeof u === 'string' && u.trim()) rawUrls.push(u.trim());
    }
  }
  const seen = new Set<string>();
  const entries: VerdantGatewayEntry[] = [];
  for (const raw of rawUrls) {
    try {
      const normalized = normalizeGatewayUrl(raw);
      const key = normalized.replace(/\/+$/, '');
      if (repoKey && key === repoKey) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        id: `release-mirror-${entries.length}`,
        label: entries.length === 0 ? 'Public Static Mirror' : `Public Static Mirror (${entries.length + 1})`,
        url: normalized,
        kind: 'app-site',
        builtIn: true,
      });
    } catch {
      // Skip invalid URLs in manifest
    }
  }
  return entries;
}

/**
 * Normal gateway discovery entry point that loads `./app.json` (including offline-cached copies)
 * and merges its declared app-site mirrors with the current page and built-in public gateways.
 */
export async function discoverGatewayEntriesFromAppManifest(options?: {
  readonly fetchImpl?: typeof fetch;
  readonly appManifestUrl?: string;
  readonly pageHref?: string;
}): Promise<readonly VerdantGatewayEntry[]> {
  const fetchImpl = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  const pageHref =
    options?.pageHref ??
    (typeof window !== 'undefined' && window.location?.href ? window.location.href : undefined);
  const manifestUrl =
    options?.appManifestUrl ?? (pageHref ? new URL('./app.json', pageHref).href : './app.json');
  let manifest: ReleaseAppManifest | null = null;
  if (fetchImpl) {
    try {
      const res = await fetchImpl(manifestUrl);
      if (res.ok) {
        manifest = (await res.json()) as ReleaseAppManifest;
        cachedReleaseModelMirrors = resolveAppSiteMirrorsFromManifest(manifest);
      }
    } catch {
      // Offline or unavailable manifest — preserve previously cached mirrors if any
    }
  }
  return loadGatewayEntries({ releaseManifest: manifest, pageHref });
}

export function normalizeGatewayUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Please enter a gateway address.');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Gateway address must start with https:// or http://.');
  }
  return parsed.href;
}

export function loadGatewayEntries(options?: {
  readonly releaseManifest?: ReleaseAppManifest | null;
  readonly pageHref?: string;
}): readonly VerdantGatewayEntry[] {
  const releaseMirrors = options?.releaseManifest
    ? resolveAppSiteMirrorsFromManifest(options.releaseManifest)
    : cachedReleaseModelMirrors;
  const base: VerdantGatewayEntry[] = [...releaseMirrors, ...DEFAULT_VERDANT_GATEWAYS];
  const effectiveHref =
    options?.pageHref ??
    (typeof window !== 'undefined' && window.location?.href?.startsWith('http')
      ? window.location.href
      : undefined);
  if (effectiveHref && effectiveHref.startsWith('http')) {
    try {
      const parsed = new URL(effectiveHref);
      const host = parsed.hostname;
      const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
      if (!isLoopback) {
        const curUrl = new URL('./', parsed.href).href;
        if (!base.some((g) => g.url.replace(/\/+$/, '') === curUrl.replace(/\/+$/, ''))) {
          base.unshift({
            id: 'current-site',
            label: 'Current Site',
            url: curUrl,
            kind: 'app-site',
            builtIn: true,
          });
        }
      }
    } catch {
      // Ignore malformed pageHref
    }
  }
  if (typeof localStorage === 'undefined') return base;
  try {
    const raw = localStorage.getItem(GATEWAYS_STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as VerdantGatewayEntry[];
    if (!Array.isArray(saved)) return base;
    const seen = new Set(base.map((g) => g.url.replace(/\/+$/, '')));
    for (const item of saved) {
      if (item?.url && !seen.has(item.url.replace(/\/+$/, ''))) {
        seen.add(item.url.replace(/\/+$/, ''));
        base.push(item);
      }
    }
  } catch {
    // Ignore malformed saved list
  }
  return base;
}

export function saveCustomGatewayEntries(entries: readonly VerdantGatewayEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const customOnly = entries.filter((e) => !e.builtIn);
    localStorage.setItem(GATEWAYS_STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // Restricted storage mode
  }
}

export function loadActiveGatewayUrl(): string {
  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(ACTIVE_GATEWAY_STORAGE_KEY);
      if (saved) return saved;
    } catch {
      // Ignore
    }
  }
  if (typeof window !== 'undefined' && window.location?.href?.startsWith('http')) {
    const host = window.location.hostname;
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
      return new URL('./', window.location.href).href;
    }
  }
  return DEFAULT_VERDANT_GATEWAYS[0].url;
}

export function saveActiveGatewayUrl(url: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ACTIVE_GATEWAY_STORAGE_KEY, url);
  } catch {
    // Ignore
  }
}

/**
 * Returns all configured routing & trustless gateways eligible for concurrent signed pointer discovery.
 */
export function getDiscoveryIpnsGateways(
  entries: readonly VerdantGatewayEntry[] = loadGatewayEntries(),
): ReadonlyArray<{ readonly url: string; readonly kind: 'delegated-routing' | 'trustless-gateway' }> {
  return entries
    .filter(
      (g): g is VerdantGatewayEntry & { readonly kind: 'delegated-routing' | 'trustless-gateway' } =>
        g.kind === 'delegated-routing' || g.kind === 'trustless-gateway',
    )
    .map((g) => ({ url: g.url, kind: g.kind }));
}

/**
 * Probes one gateway's live reachability, latency, and (for app sites) verified `live-bundle.json`.
 */
export async function probeGatewayHealth(
  gateway: VerdantGatewayEntry,
  options?: { readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number },
): Promise<GatewayProbeResult> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? 4_000;
  const t0 = performance.now();
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;

  try {
    if (gateway.kind === 'app-site') {
      const manifestUrl = new URL('live-bundle.json', gateway.url.endsWith('/') ? gateway.url : `${gateway.url}/`).href;
      const res = await fetchImpl(manifestUrl, {
        cache: 'no-store',
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      if (!res.ok) {
        return { gatewayId: gateway.id, url: gateway.url, ok: false, latencyMs, error: `HTTP ${res.status}` };
      }
      const manifest = parseLiveBundleManifest(await res.json());
      return {
        gatewayId: gateway.id,
        url: gateway.url,
        ok: true,
        latencyMs,
        rev: manifest.rev,
        version: manifest.version,
        builtAt: manifest.builtAt,
        manifest,
      };
    }

    // Trustless / delegated routing endpoint health probe (CORS-safe, zero Cache-Control header)
    // The probe names nobody: the IPNS name of RFC 8032 test vector 1's public key. A router that
    // answers 404 for it is up; only a transport failure or a 5xx counts as down.
    const probeUrl =
      gateway.kind === 'delegated-routing'
        ? ipnsRecordReadUrl(gateway.url, deriveEd25519IpnsName(RFC8032_TEST1_PUBLIC_KEY))
        : `${gateway.url.replace(/\/+$/, '')}/ipfs/bafkqaaa?format=raw`;
    const res = await fetchImpl(probeUrl, {
      headers: {
        Accept:
          gateway.kind === 'delegated-routing'
            ? 'application/vnd.ipfs.ipns-record'
            : 'application/vnd.ipld.raw',
      },
      cache: 'no-store',
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    return {
      gatewayId: gateway.id,
      url: gateway.url,
      ok: res.ok || (gateway.kind === 'delegated-routing' && res.status === 404),
      latencyMs,
      ...(res.ok || (gateway.kind === 'delegated-routing' && res.status === 404) ? {} : { error: `HTTP ${res.status}` }),
    };
  } catch (err) {
    return {
      gatewayId: gateway.id,
      url: gateway.url,
      ok: false,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
      error: err instanceof Error ? err.message : 'Unreachable',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Races ALL available app-site gateways in parallel to discover the newest verified release manifest.
 */
export async function raceGatewaysForLatestBundle(
  gateways: readonly VerdantGatewayEntry[],
  options?: { readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number },
): Promise<{
  readonly probes: readonly GatewayProbeResult[];
  readonly freshest: GatewayProbeResult | null;
}> {
  const appGateways = gateways.filter((g) => g.kind === 'app-site');
  const probes = await Promise.all(appGateways.map((g) => probeGatewayHealth(g, options)));
  const healthy = probes.filter((p) => p.ok && p.manifest);
  healthy.sort((a, b) => {
    const ta = a.builtAt ? Date.parse(a.builtAt) : 0;
    const tb = b.builtAt ? Date.parse(b.builtAt) : 0;
    if (tb !== ta) return tb - ta;
    return a.latencyMs - b.latencyMs;
  });
  return { probes, freshest: healthy[0] ?? null };
}

interface VerifiedCandidate {
  readonly gatewayUrl: string;
  readonly source: 'gateway' | 'cache';
  readonly sequence: number;
  readonly value: string;
  readonly record: VerifiedIpnsV2Record;
  readonly rawBytes: Uint8Array;
  readonly latencyMs: number;
}

/**
 * Queries ALL provided Trustless Gateways and Delegated Routing V1 endpoints concurrently
 * for an IPNS V2 pointer (`ipnsName`), treating EVERY gateway and any cached record as untrusted:
 *   - Revalidates any cached record locally for `ipnsName` before considering it.
 *   - Cryptographically verifies every Ed25519 IPNS V2 record locally for the exact requested `ipnsName`.
 *   - Discards forged keys, wrong-name records, 1-bit-flipped `SignatureV2` records, and HTTP errors.
 *   - Selects the highest verified sequence regardless of response order.
 *   - Deduplicates identical `(sequence, value)` records across gateways.
 *   - Fails closed (`winner: null`, `conflictAtHighestSequence: true`) when two cryptographically valid
 *     records share the same highest sequence but carry different values.
 *   - Retains a newer valid cached record if all responding gateways are stale or offline.
 */
export async function raceGatewaysForNewestIpnsRecord(
  ipnsName: string,
  gateways: readonly { readonly url: string; readonly kind?: 'delegated-routing' | 'trustless-gateway' }[],
  options?: {
    readonly fetchImpl?: typeof fetch;
    readonly timeoutMs?: number;
    readonly cached?: { readonly recordBytes: Uint8Array; readonly gatewayUrl?: string };
  },
): Promise<IpnsGatewayRaceResult> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? 5_000;

  const refusedGateways: Array<{ readonly url: string; readonly reason: string }> = [];
  const validCandidates: VerifiedCandidate[] = [];

  // 1. Revalidate cached record locally before ever supplying or comparing it
  if (options?.cached?.recordBytes) {
    const cacheLabel = options.cached.gatewayUrl ?? 'cache';
    const cachedDec = await verifyAndDecodeIpnsV2Record(ipnsName, options.cached.recordBytes);
    if (cachedDec.ok && cachedDec.value && Number.isFinite(cachedDec.sequence)) {
      validCandidates.push({
        gatewayUrl: cacheLabel,
        source: 'cache',
        sequence: Number(cachedDec.sequence),
        value: cachedDec.value,
        record: cachedDec,
        rawBytes: options.cached.recordBytes,
        latencyMs: 0,
      });
    } else {
      refusedGateways.push({
        url: cacheLabel,
        reason: `cached record failed revalidation: ${cachedDec.reason ?? 'invalid IPNS V2 record'}`,
      });
    }
  }

  // 2. Query all non-cooled-down gateways concurrently (CORS-safe: Accept only, zero Cache-Control header)
  await Promise.all(
    gateways.map(async (gw) => {
      const base = gw.url.replace(/\/+$/, '');
      const cooldownMs = getGatewayCooldownRemainingMs(base);
      if (cooldownMs > 0) {
        refusedGateways.push({
          url: base,
          reason: `HTTP 429 cooldown active (${Math.ceil(cooldownMs / 1000)}s remaining)`,
        });
        return;
      }
      const endpoint =
        gw.kind === 'trustless-gateway'
          ? `${base}/ipns/${encodeURIComponent(ipnsName)}?format=ipns-record`
          : ipnsHeadReadUrl(base, ipnsName);
      const t0 = performance.now();
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const builtIn = DEFAULT_VERDANT_GATEWAYS.find(entry => entry.url === base && entry.kind === gw.kind);
        let res = builtIn
          ? await readPrismIpnsRecord(new URL(base).hostname, ipnsName, options?.timeoutMs)
          : null;
        if (res === null) {
          if (ctrl) timer = setTimeout(() => ctrl.abort(), timeoutMs);
          res = await fetchImpl(endpoint, {
            headers: { Accept: 'application/vnd.ipfs.ipns-record' },
            cache: 'no-store',
            ...(ctrl ? { signal: ctrl.signal } : {}),
          });
        }
        const latencyMs = Math.max(1, Math.round(performance.now() - t0));
        if (res.status === 429) {
          const recordedMs = markGatewayRateLimited(base, res.headers?.get?.('Retry-After') ?? null);
          refusedGateways.push({
            url: base,
            reason: `HTTP 429 (cooldown ${Math.ceil(recordedMs / 1000)}s)`,
          });
          return;
        }
        if (!res.ok) {
          refusedGateways.push({ url: base, reason: `HTTP ${res.status}` });
          return;
        }
        clearGatewayCooldown(base);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const decoded = await verifyAndDecodeIpnsV2Record(ipnsName, bytes);
        if (!decoded.ok || !decoded.value || !Number.isFinite(decoded.sequence)) {
          refusedGateways.push({
            url: base,
            reason: decoded.reason ?? 'IPNS V2 Ed25519 verification failed',
          });
          return;
        }
        validCandidates.push({
          gatewayUrl: base,
          source: 'gateway',
          sequence: Number(decoded.sequence),
          value: decoded.value,
          record: decoded,
          rawBytes: bytes,
          latencyMs,
        });
      } catch (err) {
        refusedGateways.push({
          url: base,
          reason: err instanceof Error ? err.message : 'fetch failed',
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    }),
  );

  if (validCandidates.length === 0) {
    return {
      winner: null,
      verifiedCount: 0,
      conflictAtHighestSequence: false,
      conflictingValues: [],
      staleGateways: [],
      refusedGateways,
    };
  }

  const maxSeq = validCandidates.reduce((m, c) => Math.max(m, c.sequence), -1);
  const atMaxSeq = validCandidates.filter((c) => c.sequence === maxSeq);
  const distinctValues = Array.from(new Set(atMaxSeq.map((c) => c.value)));

  // 3. Fail closed if two cryptographically valid records share the same highest sequence with conflicting values
  if (distinctValues.length > 1) {
    return {
      winner: null,
      verifiedCount: validCandidates.length,
      conflictAtHighestSequence: true,
      conflictingValues: distinctValues,
      conflictingRecords: distinctValues.slice(0, 2).map(value => atMaxSeq.find(c => c.value === value)!.rawBytes),
      staleGateways: validCandidates
        .filter((c) => c.sequence < maxSeq && c.source === 'gateway')
        .map((c) => ({ url: c.gatewayUrl, sequence: c.sequence })),
      refusedGateways,
    };
  }

  // 4. Deduplicate confirming gateways & pick fastest live gateway (or retained cache if only cache had maxSeq)
  atMaxSeq.sort((a, b) => {
    if (a.source !== b.source) return a.source === 'gateway' ? -1 : 1;
    return a.latencyMs - b.latencyMs;
  });
  const chosen = atMaxSeq[0];
  const confirmingGateways = Array.from(
    new Set(atMaxSeq.filter((c) => c.source === 'gateway').map((c) => c.gatewayUrl)),
  );
  const staleGateways = validCandidates
    .filter((c) => c.sequence < maxSeq && c.source === 'gateway')
    .map((c) => ({ url: c.gatewayUrl, sequence: c.sequence }));

  return {
    winner: {
      gatewayUrl: chosen.gatewayUrl,
      source: chosen.source,
      sequence: chosen.sequence,
      value: chosen.value,
      record: chosen.record,
      rawBytes: chosen.rawBytes,
      latencyMs: chosen.latencyMs,
      confirmingGateways,
      pointerVerifiedOnly: true,
    },
    verifiedCount: validCandidates.length,
    conflictAtHighestSequence: false,
    conflictingValues: [],
    staleGateways,
    refusedGateways,
  };
}
