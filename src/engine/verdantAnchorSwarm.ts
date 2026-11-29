/**
 * Verdant Anchor Swarm & Gateway-Agnostic Blank Frame Verifier
 * (`src/engine/verdantAnchorSwarm.ts`)
 *
 * Implements the open-protocol peer availability model:
 *   - Gateways are arbitrary untrusted static carriers serving the Verdant Blank Frame.
 *   - Initial network availability is anchored by our 3 MCP hosts (Gemini, Claude, Codex)
 *     plus the human's browser host — speaking strictly Trustless Gateway (`/ipfs/<cid>`,
 *     `/ipns/<name>`), Delegated Routing V1 (`/routing/v1/...`), and WebRTC (`verdant-kernel-v1`).
 *   - As additional participant browsers and MCP hosts join, anchors can be cleanly
 *     deprecated/retired once independent participant availability meets the quorum floor.
 *   - Blank Frame updates fetched from ANY arbitrary gateway or anchor MUST verify against
 *     both a VE-88 `verdant/pin-signature/1` (offline `prism/identity/4` check) AND CIDv1
 *     content digests before hot-swapping.
 */

import {
  discoverDnsLinks,
  fetchDelegatedProviders,
  fetchVerifiedCarFromGateway,
  fetchVerifiedCidBlock,
} from './verdantOpenTransport';
import {
  verifyVerdantPinSignature,
  type PrismLogEnvelope,
  type VerdantPinSignatureRecord,
} from './verdantIdentityV4';

export type VerdantHostKind = 'browser' | 'mcp';
export type AnchorStatus = 'healthy' | 'degraded' | 'deprecated' | 'retired';
export type StorageTier = 'hot-memory' | 'warm-custody' | 'cold-archive';

export interface TieredContentRecord {
  readonly cid: string;
  readonly stitchUri?: string;
  readonly tier: StorageTier;
  readonly bytes: number;
  readonly ttlMs: number;
  readonly pinnedAtMs: number;
  readonly replicaCount: number;
  readonly minReplicas: number;
}

export interface TierOrchestrationDecision {
  readonly cid: string;
  readonly action: 'keep' | 'evict-expired' | 'promote-warm' | 'replicate-cold';
  readonly reason: string;
}

export interface VerdantDeepLink {
  readonly kind: 'stitch' | 'cid' | 'ipns';
  readonly target: string;
  readonly path?: string;
  readonly rawFragment: string;
}

/**
 * Evaluates TTL + memory/storage tier orchestration across hot RAM, warm OPFS/MCP custody,
 * and cold open-protocol archival tiers for maximum uptime and availability.
 */
export function evaluateStorageTierPolicy(
  record: TieredContentRecord,
  nowMs = Date.now(),
): TierOrchestrationDecision {
  const ageMs = Math.max(0, nowMs - record.pinnedAtMs);
  if (record.tier === 'hot-memory' && record.ttlMs > 0 && ageMs > record.ttlMs) {
    return {
      cid: record.cid,
      action: 'evict-expired',
      reason: `hot-memory TTL (${record.ttlMs}ms) expired after ${ageMs}ms`,
    };
  }
  if (record.replicaCount < record.minReplicas) {
    return {
      cid: record.cid,
      action: 'replicate-cold',
      reason: `replica count ${record.replicaCount} below floor ${record.minReplicas}; re-seed to warm/cold peers`,
    };
  }
  if (record.tier === 'cold-archive' && record.ttlMs > 0 && ageMs <= record.ttlMs) {
    return {
      cid: record.cid,
      action: 'promote-warm',
      reason: 'active cold content requested within warm window; promote to warm custody',
    };
  }
  return { cid: record.cid, action: 'keep', reason: 'healthy within tier bounds' };
}

/**
 * Encodes a gateway-agnostic deep link (`#open=stitch://...`, `#cid=...`, `#ipns=...`)
 * so ANY arbitrary gateway can link the larger internet straight to verified Verdant content.
 */
export function encodeVerdantDeepLink(
  gatewayBaseUrl: string,
  link: { readonly kind: 'stitch' | 'cid' | 'ipns'; readonly target: string; readonly path?: string },
): string {
  const base = gatewayBaseUrl.replace(/#.*$/, '');
  const params = new URLSearchParams();
  if (link.kind === 'stitch') {
    params.set('open', link.path ? `${link.target.replace(/\/+$/, '')}/${link.path.replace(/^\/+/, '')}` : link.target);
  } else if (link.kind === 'cid') {
    params.set('cid', link.target);
    if (link.path) params.set('path', link.path);
  } else {
    params.set('ipns', link.target);
    if (link.path) params.set('path', link.path);
  }
  return `${base}#${params.toString()}`;
}

export interface DeepLinkHolderAd {
  readonly holderPrismId: string;
  readonly gatewayBaseUrl: string;
  readonly advertisedAtMs: number;
  readonly ttlMs: number;
  readonly online: boolean;
}

export interface DeepLinkResolutionResult {
  readonly status: 'resolved' | 'unavailable';
  readonly link: VerdantDeepLink;
  readonly resolvedByHolder?: string;
  readonly bytes?: Uint8Array;
  readonly recheckExpiredHolders: readonly string[];
  readonly reason: string;
}

/**
 * Resolves a deep link across arbitrary gateways/holders (Codex acceptance case `evt-b5a456b2b3ed`):
 *   - Tries fresh holders first, then expired-advertisement holders (an expired ad means
 *     "recheck this holder", NOT "bytes were deleted").
 *   - Verifies exact CIDv1 bytes via Trustless Gateway (`GET /ipfs/<cid>?format=raw`).
 *   - If NO reachable holder has the bytes, preserves the content reference (`link`) and
 *     explicitly returns `status: 'unavailable'`.
 */
export async function resolveDeepLinkAcrossHolders(opts: {
  readonly link: VerdantDeepLink;
  readonly holders: readonly DeepLinkHolderAd[];
  readonly nowMs?: number;
  readonly fetchImpl?: typeof fetch;
}): Promise<DeepLinkResolutionResult> {
  const now = opts.nowMs ?? Date.now();
  const expired: string[] = [];
  const fresh: DeepLinkHolderAd[] = [];
  const stale: DeepLinkHolderAd[] = [];

  for (const h of opts.holders) {
    const isExpired = h.ttlMs > 0 && now - h.advertisedAtMs > h.ttlMs;
    if (isExpired) {
      expired.push(h.holderPrismId);
      stale.push(h);
    } else {
      fresh.push(h);
    }
  }

  for (const h of [...fresh, ...stale]) {
    if (!h.online) continue;
    try {
      if (opts.link.kind === 'cid') {
        const bytes = await fetchVerifiedCidBlock(h.gatewayBaseUrl, opts.link.target, opts.fetchImpl);
        return {
          status: 'resolved',
          link: opts.link,
          resolvedByHolder: h.holderPrismId,
          bytes,
          recheckExpiredHolders: expired,
          reason: 'verified against CIDv1 digest',
        };
      }
    } catch {
      // Try next reachable holder
    }
  }

  return {
    status: 'unavailable',
    link: opts.link,
    recheckExpiredHolders: expired,
    reason: 'no reachable holder currently serves this verified content reference',
  };
}

/**
 * Parses a gateway deep link from a URL hash or query string (works identically on any gateway).
 */
export function parseVerdantDeepLink(hashOrSearch: string): VerdantDeepLink | null {
  const clean = hashOrSearch.replace(/^[#?]/, '');
  if (!clean) return null;
  const params = new URLSearchParams(clean);
  const open = params.get('open')?.trim();
  if (open && open.startsWith('stitch://')) {
    const withoutScheme = open.slice('stitch://'.length);
    const parts = withoutScheme.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const target = `stitch://${parts[0]}/${parts[1]}`;
    const path = parts.length > 2 ? parts.slice(2).join('/') : undefined;
    return { kind: 'stitch', target, ...(path ? { path } : {}), rawFragment: clean };
  }
  const cid = params.get('cid')?.trim();
  if (cid && /^[a-z0-9]{20,128}$/i.test(cid)) {
    const path = params.get('path')?.trim() || undefined;
    return { kind: 'cid', target: cid, ...(path ? { path } : {}), rawFragment: clean };
  }
  const ipns = params.get('ipns')?.trim();
  if (ipns && /^[a-z0-9.-]{4,128}$/i.test(ipns)) {
    const path = params.get('path')?.trim() || undefined;
    return { kind: 'ipns', target: ipns, ...(path ? { path } : {}), rawFragment: clean };
  }
  return null;
}

export interface SwarmPeerDescriptor {
  readonly prismId: string;
  readonly hostKind: VerdantHostKind;
  readonly role: 'anchor' | 'participant';
  readonly endpointUrl?: string;
  readonly multiaddrs?: readonly string[];
  readonly status: AnchorStatus;
  readonly lastVerifiedAt: string;
}

export interface BlankFrameCarIndex {
  readonly schema: 'verdant/blank-frame-car/1';
  readonly name: string;
  readonly rev: string;
  readonly version: string;
  readonly kernelKappa: string;
  readonly rootCid: string;
  readonly files: readonly { readonly path: string; readonly cid: string; readonly bytes: number }[];
}

export interface VerifiedFrameUpdateResult {
  readonly ok: boolean;
  readonly reason: string;
  readonly rev?: string;
  readonly rootCid?: string;
  readonly signerDeviceId?: string;
  readonly filesVerified?: number;
}

/**
 * Manages initial anchor peers + dynamically discovered participant peers,
 * enforcing safe anchor deprecation only when independent participant availability
 * satisfies the configured quorum floor (default: 3 healthy non-anchor peers).
 */
export class VerdantAnchorSwarm {
  private readonly peers = new Map<string, SwarmPeerDescriptor>();
  readonly deprecationQuorum: number;

  constructor(
    initialPeers: readonly SwarmPeerDescriptor[] = [],
    opts?: { readonly deprecationQuorum?: number },
  ) {
    this.deprecationQuorum = Math.max(1, opts?.deprecationQuorum ?? 3);
    for (const p of initialPeers) {
      this.peers.set(p.prismId, p);
    }
  }

  registerPeer(peer: SwarmPeerDescriptor): void {
    this.peers.set(peer.prismId, peer);
  }

  listPeers(): readonly SwarmPeerDescriptor[] {
    return [...this.peers.values()];
  }

  getActiveDialableEndpoints(): readonly string[] {
    const out: string[] = [];
    for (const p of this.peers.values()) {
      if ((p.status === 'healthy' || p.status === 'degraded') && p.endpointUrl) {
        out.push(p.endpointUrl.replace(/\/+$/, ''));
      }
    }
    return out;
  }

  countHealthyParticipants(): number {
    let n = 0;
    for (const p of this.peers.values()) {
      if (p.role === 'participant' && p.status === 'healthy') n += 1;
    }
    return n;
  }

  canDeprecateAnchors(): boolean {
    return this.countHealthyParticipants() >= this.deprecationQuorum;
  }

  /**
   * Deprecates an anchor peer once enough independent participant peers ensure availability
   * (or when `force: true` is explicitly passed by an owner).
   */
  deprecateAnchor(
    prismId: string,
    opts?: { readonly force?: boolean },
  ): { readonly ok: boolean; readonly reason: string } {
    const peer = this.peers.get(prismId);
    if (!peer) return { ok: false, reason: `unknown peer ${prismId}` };
    if (peer.role !== 'anchor') return { ok: false, reason: `${prismId} is not an anchor` };
    if (!opts?.force && !this.canDeprecateAnchors()) {
      return {
        ok: false,
        reason: `refused: need >= ${this.deprecationQuorum} healthy participant peers before deprecating anchor (currently ${this.countHealthyParticipants()})`,
      };
    }
    this.peers.set(prismId, { ...peer, status: 'deprecated' });
    return { ok: true, reason: 'anchor deprecated cleanly' };
  }

  /**
   * Discovers additional content providers for a Blank Frame or catalog CID via
   * Delegated Routing V1 (`GET /routing/v1/providers/<cid>`) and registers them as participants.
   */
  async discoverProvidersForCid(
    routingBaseUrl: string,
    cid: string,
    fetchImpl?: typeof fetch,
  ): Promise<number> {
    const providers = await fetchDelegatedProviders(routingBaseUrl, cid, fetchImpl);
    let added = 0;
    const now = new Date().toISOString();
    for (const prov of providers) {
      if (!prov.ID) continue;
      if (!this.peers.has(prov.ID)) {
        this.peers.set(prov.ID, {
          prismId: prov.ID,
          hostKind: 'mcp',
          role: 'participant',
          multiaddrs: prov.Addrs,
          status: 'healthy',
          lastVerifiedAt: now,
        });
        added += 1;
      }
    }
    return added;
  }

  /**
   * Resolves DNSLink pointers (`_dnslink.<domain>`) over RFC 8484 DoH so any gateway
   * can find the latest Verdant Blank Frame `/ipfs/<cid>` or `/ipns/<name>` with zero GitHub.
   */
  async resolveDomainBootstrap(
    domain: string,
    dohEndpoint: string,
    fetchImpl?: typeof fetch,
  ): Promise<readonly string[]> {
    return discoverDnsLinks(domain, dohEndpoint, fetchImpl);
  }
}

/**
 * Verifies a Blank Frame update fetched from ANY arbitrary gateway or anchor peer:
 *   1. Verifies the VE-88 `verdant/pin-signature/1` offline against the maintainer Prism ID
 *      (and any merged `prism/identity/4` revocation records).
 *   2. Fetches and cryptographically verifies the CARv1 archive (`GET /ipfs/<rootCid>?format=car`)
 *      or individual raw blocks (`GET /ipfs/<cid>?format=raw`) against every declared file CID.
 */
export async function verifyAnchoredFrameUpdate(opts: {
  readonly gatewayBaseUrl: string;
  readonly rootCid: string;
  readonly expectedPin: {
    readonly name: string;
    readonly capsuleKappa: string;
    readonly head: string;
    readonly commit: string;
    readonly parentCapsuleKappa: string;
    readonly expectedMaintainerPrism: string;
  };
  readonly pinSignature: VerdantPinSignatureRecord;
  readonly mergedIdentityRecords?: readonly PrismLogEnvelope[];
  readonly fetchImpl?: typeof fetch;
}): Promise<VerifiedFrameUpdateResult> {
  // 1. Offline VE-88 pin-signature verification FIRST — never trust an unsigned gateway manifest
  const sig = await verifyVerdantPinSignature(
    opts.pinSignature,
    {
      name: opts.expectedPin.name,
      capsuleKappa: opts.expectedPin.capsuleKappa,
      head: opts.expectedPin.head,
      commit: opts.expectedPin.commit,
      parentCapsuleKappa: opts.expectedPin.parentCapsuleKappa,
      expectedPrism: opts.expectedPin.expectedMaintainerPrism,
    },
    { mergedRecords: opts.mergedIdentityRecords },
  );
  if (!sig.ok) {
    return { ok: false, reason: `VE-88 pin signature refused: ${sig.reason}` };
  }

  // 2. Fetch and verify CARv1 archive (or fall back to per-CID raw blocks) from any Trustless Gateway
  let blockMap = new Map<string, Uint8Array>();
  try {
    const blocks = await fetchVerifiedCarFromGateway(
      opts.gatewayBaseUrl,
      opts.rootCid,
      opts.fetchImpl,
    );
    for (const b of blocks) blockMap.set(b.cid, b.bytes);
  } catch {
    const rootBytes = await fetchVerifiedCidBlock(opts.gatewayBaseUrl, opts.rootCid, opts.fetchImpl);
    blockMap.set(opts.rootCid, rootBytes);
  }

  const rootBytes = blockMap.get(opts.rootCid);
  if (!rootBytes) {
    return { ok: false, reason: 'missing verified root index block' };
  }

  let indexDoc: BlankFrameCarIndex;
  try {
    indexDoc = JSON.parse(new TextDecoder().decode(rootBytes)) as BlankFrameCarIndex;
  } catch {
    return { ok: false, reason: 'malformed Blank Frame index JSON' };
  }
  if (
    indexDoc.schema !== 'verdant/blank-frame-car/1' ||
    indexDoc.name !== opts.expectedPin.name ||
    indexDoc.kernelKappa !== opts.expectedPin.capsuleKappa
  ) {
    return { ok: false, reason: 'Blank Frame index does not match signed pin name or kernelKappa' };
  }

  // Verify every listed file block is present and matches its CIDv1 digest
  for (const f of indexDoc.files) {
    if (!blockMap.has(f.cid)) {
      const fetched = await fetchVerifiedCidBlock(opts.gatewayBaseUrl, f.cid, opts.fetchImpl);
      blockMap.set(f.cid, fetched);
    }
    const verifiedBytes = blockMap.get(f.cid);
    if (!verifiedBytes || verifiedBytes.byteLength !== f.bytes) {
      return { ok: false, reason: `file byte-length mismatch for ${f.path}` };
    }
  }

  return {
    ok: true,
    reason: 'ok',
    rev: indexDoc.rev,
    rootCid: opts.rootCid,
    signerDeviceId: sig.signerDeviceId,
    filesVerified: indexDoc.files.length,
  };
}
