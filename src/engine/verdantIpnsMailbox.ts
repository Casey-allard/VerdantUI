/**
 * Verdant Public-IPFS IPNS V2 Mailbox Client (`src/engine/verdantIpnsMailbox.ts`)
 *
 * Works identically in BOTH the browser host (VerdantUI — `delegated-ipfs.dev` serves
 * `Access-Control-Allow-Origin: *` on both GET and PUT!) and the MCP host (`verdant-mcp`),
 * requiring ZERO central servers, ZERO `ntfy.sh`, ZERO GitHub, and ZERO router changes:
 *
 *   - Persists an Ed25519 IPNS keypair (`k51…`) and monotonic `sequence` counter.
 *   - Publishes signed `verdant/envelope/2` records embedded inside `/ipfs/bafkq…`
 *     identity-hash CIDv1 values inside compact V2-only IPNS records (`PUT /routing/v1/ipns/<name>`).
 *   - Before overwriting `seq N` with `seq N+1`, archives `seq N` to an immutable V2-only
 *     IPNS part and includes `prev: { seq, id, digest, sha256, parts }` inside `seq N+1`
 *     so offline readers recover every missed envelope by walking `prev` links.
 *   - Polls any set of peer `k51…` mailboxes, walks `prev` links back to previously seen
 *     envelopes, verifies BOTH Ed25519 IPNS V2 and inner P-256/BLAKE3 `verdant/envelope/2`,
 *     and delivers verified envelopes chronologically.
 */

import { CHUNK, walkChunk } from '../generated/studio/history-walk.mjs';
import { verifyEnvelope as studioVerifyEnvelope } from '../generated/studio/history-envelope.mjs';
import type { PrismInstanceIdentity } from './stitchKernelCustody';
import {
  createSignedEnvelopeV2,
  verifyEnvelopeV2,
  type EnvelopePayloadKind,
  type VerdantEnvelopeV2,
} from './verdantEnvelopeV2';
import {
  createEd25519IpnsKeypair,
  createSignedIpnsV2Record,
  encodeIdentityCidV1,
  publishIpnsRecordDelegated,
  verifyAndDecodeIpnsV2Record,
  type Ed25519IpnsKeypair,
  type VerifiedIpnsV2Record,
} from './verdantOpenTransport';
import { IPNS_READ_VIA_BROWSER, ipnsHeadReadUrl, ipnsRecordReadUrl, raceGatewaysForNewestIpnsRecord } from './verdantGatewayRegistry';
import {
  bootBrowserRootIdentity,
  updateRootMailboxProgress,
} from './verdantRootIdentity';

export const DEFAULT_IPNS_ROUTING_URL = 'https://delegated-ipfs.dev';

/**
 * Release-verification material for the VerdantUI release steward role: public P-256 keys only.
 * No person's Prism ID, mailbox, label or discovery profile ships in any asset; peers are learned
 * only through shares, invites and the members of threads a node holds.
 */
export const RELEASE_STEWARD_KEYS: ReadonlyArray<{
  readonly role: 'verdantui-release-steward';
  readonly publicKeyXY: readonly [string, string];
}> = Object.freeze([
  {
    role: 'verdantui-release-steward',
    publicKeyXY: ['uBtD5UjZQyIbiVXBH0_qRVCDGnXhv6efSEo7okP67_I', 'yuIYL0qt0WCuwx7hO7zzKva2WUM-thtxaj8Lmm0WWV4'],
  },
]);

export interface IpnsPartRef {
  readonly ipns: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface IpnsPrevLocator {
  readonly seq: number;
  readonly id: string;
  readonly digest: string;
  readonly sha256: string;
  readonly parts: readonly IpnsPartRef[];
}

export interface PersistedIpnsMailboxState {
  readonly schema: 'verdant/ipns-mailbox-state/1';
  readonly keypair: Ed25519IpnsKeypair;
  readonly sequence: number;
  readonly lastEnvelopeJson?: string;
  readonly lastEnvelopeId?: string;
  readonly lastEnvelopeDigest?: string;
}

export interface IpnsMailboxPollResult {
  readonly ipnsName: string;
  readonly headSeq: number;
  readonly envelopes: readonly VerdantEnvelopeV2[];
  readonly recoveredFromPrev: number;
  readonly refused: readonly string[];
}

const CHUNK_BYTES = 4800;
const te = new TextEncoder();
const td = new TextDecoder();

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused: WebCrypto SubtleCrypto unavailable');
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = new Uint8Array(await subtle.digest('SHA-256', buf));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function publishV2OnlyParts(
  routingUrl: string,
  bytes: Uint8Array,
  fetchImpl: typeof fetch,
): Promise<{ readonly sha256: string; readonly parts: readonly IpnsPartRef[] }> {
  const parts: IpnsPartRef[] = [];
  for (let off = 0; off < bytes.byteLength; off += CHUNK_BYTES) {
    const slice = bytes.subarray(off, Math.min(bytes.byteLength, off + CHUNK_BYTES));
    const kp = await createEd25519IpnsKeypair();
    const cid = encodeIdentityCidV1(slice);
    const rec = await createSignedIpnsV2Record({
      privateKeyJwk: kp.privateKeyJwk,
      value: `/ipfs/${cid}`,
      sequence: 1,
      ttlMs: 300_000,
      validityMs: 48 * 3600_000,
      v2Only: true,
    });
    await publishIpnsRecordDelegated(routingUrl, kp.ipnsName, rec, fetchImpl);
    parts.push({
      ipns: kp.ipnsName,
      bytes: slice.byteLength,
      sha256: await sha256HexBytes(slice),
    });
  }
  return { sha256: await sha256HexBytes(bytes), parts };
}

/**
 * Largest envelope carried inline in a mailbox head. A larger payload (for example a chat
 * event HPKE-sealed to every member) is addressed by its sha256 instead: its bytes go to
 * immutable V2-only parts and the head carries only `relayPayloadRef`, so the head always
 * fits the IPNS record limit (IPNS spec: records over 10 KiB are invalid; the delegated
 * router refuses well below that once the value is embedded).
 */
export const MAX_INLINE_ENVELOPE_BYTES = 3000;

export interface RelayPayloadRef {
  readonly sha256: string;
  readonly bytes: number;
  readonly parts: readonly IpnsPartRef[];
}

/**
 * Reads one immutable part record. A shared cache can hold a copy of the read URL that was stored without
 * Access-Control-Allow-Origin (a read made without an Origin header), which a browser cannot read. The part is
 * immutable and verified by its own key, so a failed read is retried once under a fresh cache key.
 */
export async function fetchPartRecord(
  routingBase: string,
  ipnsName: string,
  fetchImpl: typeof fetch,
  via: string = IPNS_READ_VIA_BROWSER,
  nowMs: number = Date.now(),
): Promise<Uint8Array | null> {
  const plain = ipnsRecordReadUrl(routingBase, ipnsName, via);
  for (const url of [plain, `${plain}&r=${nowMs.toString(36)}`]) {
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: 'application/vnd.ipfs.ipns-record' },
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const dec = await verifyAndDecodeIpnsV2Record(ipnsName, new Uint8Array(await res.arrayBuffer()));
      if (dec.ok && dec.embeddedBytes) return dec.embeddedBytes;
    } catch {
      // network or CORS failure: try the fresh cache key
    }
  }
  return null;
}

/** Reads and verifies kappa-addressed parts (each part's size and sha256, then the whole). */
export async function readVerifiedParts(
  routingUrl: string,
  ref: { readonly sha256: string; readonly parts: readonly IpnsPartRef[] },
  fetchImpl: typeof fetch,
  via: string = IPNS_READ_VIA_BROWSER,
): Promise<Uint8Array | null> {
  const base = routingUrl.replace(/\/+$/, '');
  const chunks: Uint8Array[] = [];
  for (const part of ref.parts) {
    const bytes = await fetchPartRecord(base, part.ipns, fetchImpl, via);
    if (!bytes) return null;
    if (bytes.byteLength !== part.bytes) return null;
    if ((await sha256HexBytes(bytes)) !== part.sha256) return null;
    chunks.push(bytes);
  }
  const whole = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) {
    whole.set(c, off);
    off += c.byteLength;
  }
  return (await sha256HexBytes(whole)) === ref.sha256 ? whole : null;
}

/**
 * The relay payload of a verified envelope: inline `relayPayload`, or the bytes named by
 * `relayPayloadRef` (signed inside the envelope, so the reference fixes the content).
 */
export async function resolveRelayPayload<T = unknown>(
  envelope: VerdantEnvelopeV2,
  routingUrl: string,
  fetchImpl: typeof fetch,
  via: string = IPNS_READ_VIA_BROWSER,
): Promise<T | undefined> {
  const p = envelope.payload as { relayPayload?: T; relayPayloadRef?: RelayPayloadRef } | undefined;
  if (p?.relayPayload !== undefined) return p.relayPayload;
  const ref = p?.relayPayloadRef;
  if (!ref || typeof ref.sha256 !== 'string' || !Array.isArray(ref.parts) || ref.parts.length === 0) {
    return undefined;
  }
  const bytes = await readVerifiedParts(routingUrl, ref, fetchImpl, via);
  if (!bytes) return undefined;
  try {
    return JSON.parse(td.decode(bytes)) as T;
  } catch {
    return undefined;
  }
}

/** Bound on kept unresolved envelopes per tab (far above one poll's traffic). */
const MAX_UNRESOLVED_RELAY = 4096;

export interface IpnsReadGateway {
  readonly url: string;
  readonly kind?: 'delegated-routing' | 'trustless-gateway';
}

export class VerdantIpnsMailboxClient {
  readonly routingUrl: string;
  private readonly via: string;
  private readonly fetchImpl: typeof fetch;
  private readGateways: readonly IpnsReadGateway[] | null = null;
  private state: PersistedIpnsMailboxState | null = null;
  private readonly usesInjectedState: boolean;
  private readonly seenDigestsByPeer = new Map<string, Set<string>>();
  private readonly lastSeqByPeer = new Map<string, number>();
  /** Where an unfinished `prev` walk stopped, per peer mailbox, so the next poll resumes it. */
  private readonly resumePrevByPeer = new Map<string, IpnsPrevLocator>();
  private readonly cachedHeadBytesByPeer = new Map<string, Uint8Array>();
  /** Verified envelopes whose referenced payload parts could not be read yet, by digest. */
  private readonly unresolvedRelay = new Map<string, VerdantEnvelopeV2>();
  private publishQueue: Promise<unknown> = Promise.resolve();

  constructor(opts?: {
    readonly routingUrl?: string;
    readonly readGateways?: readonly IpnsReadGateway[];
    readonly fetchImpl?: typeof fetch;
    readonly initialState?: PersistedIpnsMailboxState;
    /** Read cache key: browsers use the default; a host reader passes IPNS_READ_VIA_HOST. */
    readonly via?: string;
  }) {
    this.via = opts?.via ?? IPNS_READ_VIA_BROWSER;
    this.routingUrl = (opts?.routingUrl || DEFAULT_IPNS_ROUTING_URL).replace(/\/+$/, '');
    this.fetchImpl = opts?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.usesInjectedState = Boolean(opts?.initialState);
    if (opts?.readGateways && opts.readGateways.length > 0) {
      this.readGateways = [...opts.readGateways];
    }
    if (opts?.initialState) {
      this.state = opts.initialState;
    }
  }

  /** See `resolveRelayPayload`: inline payload, or the kappa-addressed parts it names. */
  async resolveRelayPayload<T = unknown>(envelope: VerdantEnvelopeV2): Promise<T | undefined> {
    return resolveRelayPayload<T>(envelope, this.routingUrl, this.fetchImpl, this.via);
  }

  /**
   * Resolves a polled envelope's payload. An envelope whose referenced parts cannot be read yet is kept, so
   * the poll cursor moving past it never loses it: `retryUnresolvedRelayPayloads` returns it once its parts
   * read, exactly once.
   */
  async resolveRelayPayloadOrKeep<T = unknown>(envelope: VerdantEnvelopeV2): Promise<T | undefined> {
    this.unresolvedRelay.delete(envelope.digest);
    const resolved = await this.resolveRelayPayload<T>(envelope);
    const p = envelope.payload as { relayPayloadRef?: unknown } | undefined;
    if (resolved === undefined && p?.relayPayloadRef) {
      if (this.unresolvedRelay.size >= MAX_UNRESOLVED_RELAY) {
        const oldest = this.unresolvedRelay.keys().next().value;
        if (oldest !== undefined) this.unresolvedRelay.delete(oldest);
      }
      this.unresolvedRelay.set(envelope.digest, envelope);
    }
    return resolved;
  }

  /** Envelopes whose payload parts could not be read yet, oldest first. */
  unresolvedRelayEnvelopes(): readonly VerdantEnvelopeV2[] {
    return [...this.unresolvedRelay.values()];
  }

  /** Retries every kept envelope; returns those that now resolve (each once) and keeps the rest. */
  async retryUnresolvedRelayPayloads<T = unknown>(): Promise<Array<{ envelope: VerdantEnvelopeV2; relayPayload: T }>> {
    const out: Array<{ envelope: VerdantEnvelopeV2; relayPayload: T }> = [];
    for (const [digest, envelope] of [...this.unresolvedRelay]) {
      const relayPayload = await this.resolveRelayPayload<T>(envelope);
      if (relayPayload !== undefined) {
        this.unresolvedRelay.delete(digest);
        out.push({ envelope, relayPayload });
      }
    }
    return out;
  }

  setReadGateways(gateways: readonly IpnsReadGateway[]): void {
    this.readGateways = gateways.length > 0 ? [...gateways] : null;
  }

  async ensureMailboxState(): Promise<PersistedIpnsMailboxState> {
    if (this.state) return this.state;
    const booted = await bootBrowserRootIdentity({
      routingUrl: this.routingUrl,
      fetchImpl: this.fetchImpl,
    });
    this.state = {
      schema: 'verdant/ipns-mailbox-state/1',
      keypair: booted.mailboxKeypair,
      sequence: booted.mailboxSequence,
      ...(booted.mailboxLastEnvelopeJson ? { lastEnvelopeJson: booted.mailboxLastEnvelopeJson } : {}),
      ...(booted.mailboxLastEnvelopeId ? { lastEnvelopeId: booted.mailboxLastEnvelopeId } : {}),
      ...(booted.mailboxLastEnvelopeDigest
        ? { lastEnvelopeDigest: booted.mailboxLastEnvelopeDigest }
        : {}),
    };
    return this.state;
  }

  private async persistState(): Promise<void> {
    if (!this.state || this.usesInjectedState) return;
    await updateRootMailboxProgress({
      keypair: this.state.keypair,
      sequence: this.state.sequence,
      lastEnvelopeJson: this.state.lastEnvelopeJson,
      lastEnvelopeId: this.state.lastEnvelopeId,
      lastEnvelopeDigest: this.state.lastEnvelopeDigest,
    });
  }

  getLocalIpnsName(): string | null {
    return this.state?.keypair.ipnsName ?? null;
  }

  /**
   * Publishes a signed `verdant/envelope/2` to this host's live public-IPFS IPNS V2 mailbox,
   * automatically archiving the previous head envelope into a V2-only IPNS `prev` locator so
   * offline readers can walk back and recover every missed message.
   */
  publishEnvelope(
    identity: PrismInstanceIdentity,
    params: {
      readonly destinationKeyId: string;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly payloadKind?: EnvelopePayloadKind;
      readonly inReplyTo?: string;
      /** When true, omits `prev` so legacy plaintext chains are unlinked while keeping monotonic sequence. */
      readonly unlinkPrev?: boolean;
    },
  ): Promise<{ readonly ipnsName: string; readonly seq: number; readonly envelope: VerdantEnvelopeV2 }> {
    const run = this.publishQueue.then(() => this.publishEnvelopeSerialized(identity, params));
    this.publishQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async publishEnvelopeSerialized(
    identity: PrismInstanceIdentity,
    params: {
      readonly destinationKeyId: string;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly payloadKind?: EnvelopePayloadKind;
      readonly inReplyTo?: string;
      readonly unlinkPrev?: boolean;
    },
  ): Promise<{ readonly ipnsName: string; readonly seq: number; readonly envelope: VerdantEnvelopeV2 }> {
    const st = await this.ensureMailboxState();
    let prev: IpnsPrevLocator | undefined;

    if (
      !params.unlinkPrev &&
      st.sequence > 0 &&
      st.lastEnvelopeJson &&
      st.lastEnvelopeId &&
      st.lastEnvelopeDigest
    ) {
      const archived = await publishV2OnlyParts(
        this.routingUrl,
        te.encode(st.lastEnvelopeJson),
        this.fetchImpl,
      );
      prev = {
        seq: st.sequence,
        id: st.lastEnvelopeId,
        digest: st.lastEnvelopeDigest,
        sha256: archived.sha256,
        parts: archived.parts,
      };
    }

    const nextSeq = st.sequence + 1;
    const sign = (payload: Readonly<Record<string, unknown>>) =>
      createSignedEnvelopeV2(identity, {
        deliveryClass: 'persistent',
        payloadKind: params.payloadKind ?? 'thread-event',
        destinationKeyId: params.destinationKeyId,
        ...(params.inReplyTo ? { inReplyTo: params.inReplyTo } : {}),
        payload: {
          ...payload,
          ipnsMailbox: st.keypair.ipnsName,
          ...(prev ? { prev } : {}),
        },
      });
    let envelope = await sign(params.payload);
    let envJson = JSON.stringify(envelope);
    const { relayPayload, ...rest } = params.payload as { relayPayload?: unknown } & Record<string, unknown>;
    if (te.encode(envJson).byteLength > MAX_INLINE_ENVELOPE_BYTES && relayPayload !== undefined) {
      // Address the payload by sha256 in immutable parts; the head carries only the reference.
      const payloadBytes = te.encode(JSON.stringify(relayPayload));
      const stored = await publishV2OnlyParts(this.routingUrl, payloadBytes, this.fetchImpl);
      envelope = await sign({
        ...rest,
        relayPayloadRef: { sha256: stored.sha256, bytes: payloadBytes.byteLength, parts: stored.parts },
      });
      envJson = JSON.stringify(envelope);
    }
    const envBytes = te.encode(envJson);
    const valueCid = encodeIdentityCidV1(envBytes);
    const record = await createSignedIpnsV2Record({
      privateKeyJwk: st.keypair.privateKeyJwk,
      value: `/ipfs/${valueCid}`,
      sequence: nextSeq,
      ttlMs: 60_000,
      validityMs: 48 * 3600_000,
      v2Only: true,
    });
    await publishIpnsRecordDelegated(this.routingUrl, st.keypair.ipnsName, record, this.fetchImpl);

    this.state = {
      ...st,
      sequence: nextSeq,
      lastEnvelopeJson: envJson,
      lastEnvelopeId: envelope.id,
      lastEnvelopeDigest: envelope.digest,
    };
    await this.persistState();

    return { ipnsName: st.keypair.ipnsName, seq: nextSeq, envelope };
  }

  /**
   * Polls a peer's public-IPFS `k51…` IPNS V2 mailbox, walks `prev` locators back to any
   * previously seen digest (offline catch-up!), cryptographically verifies every Ed25519
   * IPNS V2 record AND inner P-256/BLAKE3 `verdant/envelope/2`, and returns new verified
   * envelopes in chronological order (oldest -> newest).
   */
  async pollPeerMailbox(
    peerIpnsName: string,
    opts?: { readonly maxPrevDepth?: number },
  ): Promise<IpnsMailboxPollResult> {
    const seenDigests = this.seenDigestsByPeer.get(peerIpnsName) ?? new Set<string>();
    this.seenDigestsByPeer.set(peerIpnsName, seenDigests);
    const refused: string[] = [];

    let headDec: VerifiedIpnsV2Record | null = null;
    let headEmbeddedBytes: Uint8Array | null = null;

    if (this.readGateways && this.readGateways.length > 0) {
      const cachedBytes = this.cachedHeadBytesByPeer.get(peerIpnsName);
      const race = await raceGatewaysForNewestIpnsRecord(peerIpnsName, this.readGateways, {
        fetchImpl: this.fetchImpl,
        ...(cachedBytes ? { cached: { recordBytes: cachedBytes } } : {}),
      });
      for (const r of race.refusedGateways) {
        refused.push(`${r.url}: ${r.reason}`);
      }
      if (race.conflictAtHighestSequence) {
        refused.push(`conflict at highest sequence (${race.conflictingValues.length} distinct values)`);
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused,
        };
      }
      if (!race.winner || !race.winner.record.embeddedBytes) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: refused.length > 0 ? refused : ['no valid IPNS V2 record across gateways'],
        };
      }
      this.cachedHeadBytesByPeer.set(peerIpnsName, race.winner.rawBytes);
      headDec = race.winner.record;
      headEmbeddedBytes = race.winner.record.embeddedBytes;
    } else {
      const headUrl = ipnsHeadReadUrl(this.routingUrl, peerIpnsName, this.via);
      // IMPORTANT: Do NOT send a `Cache-Control` request header! `delegated-ipfs.dev` rejects
      // `cache-control` in CORS preflight (204 without Access-Control-Allow-Origin), blocking
      // browser GETs. `Accept` alone is CORS-safelisted (zero preflight) and `cache: 'no-store'`
      // bypasses local browser HTTP cache without triggering CORS preflight.
      let res = await this.fetchImpl(headUrl, {
        headers: { Accept: 'application/vnd.ipfs.ipns-record' },
        cache: 'no-store',
      });
      if (res.ok) {
        const ageSec = Number(res.headers?.get?.('age') ?? '0');
        const cc = res.headers?.get?.('cache-control') ?? '';
        const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
        const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 60;
        if (Number.isFinite(ageSec) && ageSec >= maxAgeSec) {
          await new Promise((resolve) => setTimeout(resolve, 900));
          const refreshed = await this.fetchImpl(headUrl, {
            headers: { Accept: 'application/vnd.ipfs.ipns-record' },
            cache: 'no-store',
          });
          if (refreshed.ok) res = refreshed;
        }
      }
      if (!res.ok) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: [`HTTP ${res.status}`],
        };
      }

      const rawBytes = new Uint8Array(await res.arrayBuffer());
      const decoded = await verifyAndDecodeIpnsV2Record(peerIpnsName, rawBytes);
      if (!decoded.ok || !decoded.embeddedBytes) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: [`IPNS V2 refused: ${decoded.reason}`],
        };
      }
      this.cachedHeadBytesByPeer.set(peerIpnsName, rawBytes);
      headDec = decoded;
      headEmbeddedBytes = decoded.embeddedBytes;
    }

    const headSeq = headDec.sequence ?? 0;
    const prevSeq = this.lastSeqByPeer.get(peerIpnsName) ?? 0;
    if (headSeq > 0 && headSeq <= prevSeq) {
      return { ipnsName: peerIpnsName, headSeq: prevSeq, envelopes: [], recoveredFromPrev: 0, refused };
    }

    const collected: VerdantEnvelopeV2[] = [];
    let recoveredFromPrev = 0;
    // The head sequence is only recorded as seen once the head and its whole `prev` chain were read without a
    // refusal; otherwise the next poll walks again (already-held digests stop the walk) instead of skipping the gap.
    let walkComplete = true;
    const refusedBefore = refused.length;

    const ingestRaw = async (rawBytes: Uint8Array, expectedDigest?: string): Promise<VerdantEnvelopeV2 | null> => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(td.decode(rawBytes));
      } catch {
        refused.push('malformed envelope JSON');
        return null;
      }
      const v = await verifyEnvelopeV2(parsed, { seenNonces: new Set() });
      if (!v.ok) {
        refused.push(`${v.code}: ${v.reason}`);
        return null;
      }
      if (expectedDigest && v.envelope.digest !== expectedDigest) {
        refused.push(`prev digest mismatch (${v.envelope.digest} != ${expectedDigest})`);
        return null;
      }
      if (seenDigests.has(v.envelope.digest)) {
        return null;
      }
      seenDigests.add(v.envelope.digest);
      return v.envelope;
    };

    const headEnv = await ingestRaw(headEmbeddedBytes);
    // Unbounded `prev` hash-chain walk via Studio's `walkChunk` (chunks of CHUNK=16, no 16-item cap!)
    const maxDepth =
      typeof opts?.maxPrevDepth === 'number' && Number.isFinite(opts.maxPrevDepth)
        ? Math.max(0, Math.floor(opts.maxPrevDepth))
        : Number.POSITIVE_INFINITY;
    const base = this.routingUrl.replace(/\/+$/, '');
    const fetchPart = (part: IpnsPartRef): Promise<Uint8Array | null> => fetchPartRecord(base, part.ipns, this.fetchImpl, this.via);
    let remaining = maxDepth;
    /** Walks `prev` from `start` until a held digest, the chain's end, or a refusal (returns the refused locator). */
    const walkFrom = async (start: IpnsPrevLocator): Promise<IpnsPrevLocator | null> => {
      let cursor: IpnsPrevLocator | null | undefined = start;
      const walkStore = {
        has: async (digest: string) => seenDigests.has(digest),
        cursor: async () => cursor,
        commit: async (
          _id: string,
          events: Array<{ digest: string; envelope: VerdantEnvelopeV2 }>,
          nextAt: IpnsPrevLocator | null,
        ) => {
          for (const item of events) {
            if (!seenDigests.has(item.digest)) {
              seenDigests.add(item.digest);
              collected.push(item.envelope);
              recoveredFromPrev += 1;
            }
          }
          cursor = nextAt;
        },
      };
      while (cursor && remaining > 0) {
        const stepChunk = Number.isFinite(remaining) ? Math.min(CHUNK, remaining) : CHUNK;
        const res = (await walkChunk({
          mailbox: { id: peerIpnsName, resolveHead: async () => cursor },
          store: walkStore,
          fetchPart,
          verifyEnvelope: studioVerifyEnvelope,
          chunk: stepChunk,
        })) as { state: 'continue' | 'stop' | 'refused'; code?: string; why?: string; kept: number };
        if (Number.isFinite(remaining)) remaining -= res.kept;
        if (res.state === 'refused') {
          refused.push(`prev recovery refused (${res.code ?? 'ERR_PREV_MISMATCH'}): ${res.why ?? 'verification failed'}`);
          walkComplete = false;
          return cursor ?? null;
        }
        if (res.state === 'stop') break;
      }
      return null;
    };

    if (headEnv) {
      collected.push(headEnv);
      const startPrev = (headEnv.payload as { prev?: IpnsPrevLocator })?.prev;
      if (startPrev && startPrev.parts?.length && maxDepth > 0) {
        const failedAt = await walkFrom(startPrev);
        if (failedAt) this.resumePrevByPeer.set(peerIpnsName, failedAt);
      }
    }
    // Resume a walk an earlier poll could not finish (a part was unreadable), so a gap behind an already-held
    // newer event is still filled instead of being skipped for the life of the tab.
    const resume = this.resumePrevByPeer.get(peerIpnsName);
    if (resume && walkComplete && maxDepth > 0) {
      const failedAgain = await walkFrom(resume);
      if (failedAgain) this.resumePrevByPeer.set(peerIpnsName, failedAgain);
      else this.resumePrevByPeer.delete(peerIpnsName);
    }

    if (refused.length > refusedBefore) walkComplete = false;
    if (headSeq > prevSeq && walkComplete) {
      this.lastSeqByPeer.set(peerIpnsName, headSeq);
    }

    // Deliver oldest -> newest
    collected.reverse();
    return {
      ipnsName: peerIpnsName,
      headSeq: Math.max(headSeq, prevSeq),
      envelopes: collected,
      recoveredFromPrev,
      refused,
    };
  }
}
