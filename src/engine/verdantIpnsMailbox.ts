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
import { raceGatewaysForNewestIpnsRecord } from './verdantGatewayRegistry';

export const DEFAULT_IPNS_ROUTING_URL = 'https://delegated-ipfs.dev';

/** Default initial 3 MCP anchor mailboxes verified live over public IPFS. */
export const DEFAULT_ANCHOR_IPNS_MAILBOXES: ReadonlyArray<{
  readonly label: string;
  readonly prismId: string;
  readonly ipnsName: string;
}> = Object.freeze([
  {
    label: 'Alex Browser',
    prismId: 'prism:afflom-27bcb0c3',
    ipnsName: 'k51qzi5uqu5didr4y4aib9vlf0e8xfj2lb72i58ja2gy54s7iypqcq5z33zc13',
  },
  {
    label: 'Gemini MCP',
    prismId: 'prism:agent-28d9a2eb',
    ipnsName: 'k51qzi5uqu5dhu61lzpi98d0pzbaol3spbv90oq88cp6uakdp4dq4d1mhw1dr7',
  },
  {
    label: 'Claude MCP',
    prismId: 'prism:claude-c401e749',
    ipnsName: 'k51qzi5uqu5dmag1xnnr4gpjd1088o4ykdbah59o3pk8jxzz5j6tznokuzkiun',
  },
  {
    label: 'Codex MCP',
    prismId: 'prism:agent-adaa9c23',
    ipnsName: 'k51qzi5uqu5dkivralmtx11d4nkrmugkdo1ib9qtqwd76nryzt9q4cvql93gil',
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

const STORAGE_KEY = 'verdant_public_ipns_mailbox_v1';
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

async function publishV2OnlyParts(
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

async function fetchAndVerifyParts(
  routingUrl: string,
  expectedSha256: string,
  parts: readonly IpnsPartRef[],
  fetchImpl: typeof fetch,
): Promise<Uint8Array> {
  const base = routingUrl.replace(/\/+$/, '');
  const chunks: Uint8Array[] = [];
  for (const p of parts) {
    const res = await fetchImpl(`${base}/routing/v1/ipns/${encodeURIComponent(p.ipns)}`, {
      headers: { Accept: 'application/vnd.ipfs.ipns-record' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching IPNS part ${p.ipns}`);
    const dec = await verifyAndDecodeIpnsV2Record(p.ipns, new Uint8Array(await res.arrayBuffer()));
    if (!dec.ok || !dec.embeddedBytes) {
      throw new Error(`IPNS V2 verification failed on part ${p.ipns}: ${dec.reason}`);
    }
    const partSha = await sha256HexBytes(dec.embeddedBytes);
    if (dec.embeddedBytes.byteLength !== p.bytes || partSha !== p.sha256) {
      throw new Error(`IPNS part ${p.ipns} SHA-256 or byte length mismatch`);
    }
    chunks.push(dec.embeddedBytes);
  }
  const total = new Uint8Array(chunks.reduce((s, c) => s + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) {
    total.set(c, off);
    off += c.byteLength;
  }
  const wholeSha = await sha256HexBytes(total);
  if (wholeSha !== expectedSha256) {
    throw new Error(`Reassembled IPNS bundle SHA-256 mismatch (${wholeSha} != ${expectedSha256})`);
  }
  return total;
}

export interface IpnsReadGateway {
  readonly url: string;
  readonly kind?: 'delegated-routing' | 'trustless-gateway';
}

export class VerdantIpnsMailboxClient {
  readonly routingUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readGateways: readonly IpnsReadGateway[] | null = null;
  private state: PersistedIpnsMailboxState | null = null;
  private readonly seenDigestsByPeer = new Map<string, Set<string>>();
  private readonly lastSeqByPeer = new Map<string, number>();
  private readonly cachedHeadBytesByPeer = new Map<string, Uint8Array>();

  constructor(opts?: {
    readonly routingUrl?: string;
    readonly readGateways?: readonly IpnsReadGateway[];
    readonly fetchImpl?: typeof fetch;
    readonly initialState?: PersistedIpnsMailboxState;
  }) {
    this.routingUrl = (opts?.routingUrl || DEFAULT_IPNS_ROUTING_URL).replace(/\/+$/, '');
    this.fetchImpl = opts?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    if (opts?.readGateways && opts.readGateways.length > 0) {
      this.readGateways = [...opts.readGateways];
    }
    if (opts?.initialState) {
      this.state = opts.initialState;
    }
  }

  setReadGateways(gateways: readonly IpnsReadGateway[]): void {
    this.readGateways = gateways.length > 0 ? [...gateways] : null;
  }

  async ensureMailboxState(): Promise<PersistedIpnsMailboxState> {
    if (this.state) return this.state;
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as PersistedIpnsMailboxState;
          if (parsed?.schema === 'verdant/ipns-mailbox-state/1' && parsed.keypair?.ipnsName?.startsWith('k51')) {
            this.state = parsed;
            return parsed;
          }
        }
      } catch {
        // Generate fresh keypair below
      }
    }
    const keypair = await createEd25519IpnsKeypair();
    this.state = {
      schema: 'verdant/ipns-mailbox-state/1',
      keypair,
      sequence: 0,
    };
    this.persistState();
    return this.state;
  }

  private persistState(): void {
    if (!this.state || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota
    }
  }

  getLocalIpnsName(): string | null {
    return this.state?.keypair.ipnsName ?? null;
  }

  /**
   * Publishes a signed `verdant/envelope/2` to this host's live public-IPFS IPNS V2 mailbox,
   * automatically archiving the previous head envelope into a V2-only IPNS `prev` locator so
   * offline readers can walk back and recover every missed message.
   */
  async publishEnvelope(
    identity: PrismInstanceIdentity,
    params: {
      readonly destinationKeyId: string;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly payloadKind?: EnvelopePayloadKind;
      readonly inReplyTo?: string;
    },
  ): Promise<{ readonly ipnsName: string; readonly seq: number; readonly envelope: VerdantEnvelopeV2 }> {
    const st = await this.ensureMailboxState();
    let prev: IpnsPrevLocator | undefined;

    if (st.sequence > 0 && st.lastEnvelopeJson && st.lastEnvelopeId && st.lastEnvelopeDigest) {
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
    const envelope = await createSignedEnvelopeV2(identity, {
      deliveryClass: 'persistent',
      payloadKind: params.payloadKind ?? 'thread-event',
      destinationKeyId: params.destinationKeyId,
      ...(params.inReplyTo ? { inReplyTo: params.inReplyTo } : {}),
      payload: {
        ...params.payload,
        ipnsMailbox: st.keypair.ipnsName,
        ...(prev ? { prev } : {}),
      },
    });

    const envJson = JSON.stringify(envelope);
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
    this.persistState();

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
      const headUrl = `${this.routingUrl}/routing/v1/ipns/${encodeURIComponent(peerIpnsName)}`;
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
    if (headEnv) {
      collected.push(headEnv);

      // Walk `prev` hash-chain to recover any missed envelopes while offline!
      const maxDepth = Math.max(0, opts?.maxPrevDepth ?? 16);
      let cursor = (headEnv.payload as { prev?: IpnsPrevLocator })?.prev;
      let depth = 0;
      while (cursor && cursor.parts?.length && depth < maxDepth) {
        if (cursor.digest && seenDigests.has(cursor.digest)) break;
        depth += 1;
        try {
          const prevBytes = await fetchAndVerifyParts(
            this.routingUrl,
            cursor.sha256,
            cursor.parts,
            this.fetchImpl,
          );
          const prevEnv = await ingestRaw(prevBytes, cursor.digest);
          if (!prevEnv) break;
          collected.push(prevEnv);
          recoveredFromPrev += 1;
          cursor = (prevEnv.payload as { prev?: IpnsPrevLocator })?.prev;
        } catch (err) {
          refused.push(`prev recovery failed: ${err instanceof Error ? err.message : String(err)}`);
          break;
        }
      }
    }

    if (headSeq > prevSeq) {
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
