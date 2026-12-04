/**
 * Open-Internet Protocol Transport Substrate (`src/engine/verdantOpenTransport.ts`)
 *
 * Implements pure, zero-dependency open-internet protocol primitives for VerdantUI & MCP:
 *   1. CIDv1 (`raw` 0x55 + `sha2-256` 0x12, base32lower multibase `b...`) encoding, decoding,
 *      and strict cryptographic byte verification (`verifyCidV1RawBytes`).
 *   2. CARv1 (`application/vnd.ipld.car`) packing and verified unpacking so Trustless Gateways
 *      are treated strictly as untrusted byte carriers — every block proves its own CID.
 *   3. IPFS Trustless Gateway (`GET /ipfs/<cid>?format=raw|car`, `GET /ipns/<name>?format=ipns-record`)
 *      and Delegated Routing V1 (`IPIP-337`, `PUT /routing/v1/ipns/<name>`) HTTP wire clients.
 *   4. DNS-over-HTTPS (RFC 8484 `application/dns-json`) DNSLink discovery (`_dnslink.<domain>`)
 *      for advertising gateways and Verdant services on core internet infrastructure.
 *   5. Provable 4-state peer link upgrade machine (`none -> mailbox -> upgrading -> direct`)
 *      with only 6 legal transitions — failed direct WebRTC upgrades cleanly preserve mailbox
 *      continuity and ephemeral addresses are never written into any signed record.
 */

export type PeerLinkState = 'none' | 'mailbox' | 'upgrading' | 'direct';

export type PeerLinkEvent =
  | 'connect-mailbox'
  | 'begin-upgrade'
  | 'upgrade-confirmed'
  | 'upgrade-failed'
  | 'direct-lost'
  | 'disconnect';

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const BASE32_LOOKUP = new Map<string, number>(
  Array.from(BASE32_ALPHABET).map((ch, idx) => [ch, idx]),
);

const MULTICODEC_RAW = 0x55;
const MULTIHASH_SHA2_256 = 0x12;
const SHA256_LEN = 32;

async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('refused: SubtleCrypto unavailable for CIDv1 verification');
  }
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Uint8Array(await subtle.digest('SHA-256', buf));
}

function encodeVarint(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`refused: invalid unsigned varint ${n}`);
  }
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}

function decodeVarint(bytes: Uint8Array, offset: number): { readonly value: number; readonly nextOffset: number } {
  let value = 0;
  let shift = 1;
  let pos = offset;
  while (pos < bytes.byteLength) {
    const b = bytes[pos++];
    value += (b & 0x7f) * shift;
    if ((b & 0x80) === 0) {
      return { value, nextOffset: pos };
    }
    shift *= 128;
    if (shift > Number.MAX_SAFE_INTEGER) {
      throw new Error('refused: varint overflow');
    }
  }
  throw new Error('refused: truncated varint');
}

function base32EncodeLower(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    buffer = (buffer << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  }
  return out;
}

function base32DecodeLower(str: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < str.length; i++) {
    const val = BASE32_LOOKUP.get(str[i]);
    if (val === undefined) {
      throw new Error(`refused: invalid base32 character "${str[i]}"`);
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >>> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Computes the binary CIDv1 (`version=1, codec=raw(0x55), multihash=sha2-256(0x12, 32)`)
 * and its canonical multibase `b...` (base32lower) string for arbitrary raw bytes.
 */
export async function computeCidV1Raw(bytes: Uint8Array): Promise<{
  readonly cid: string;
  readonly cidBytes: Uint8Array;
  readonly digestBytes: Uint8Array;
}> {
  const digestBytes = await sha256Bytes(bytes);
  const cidBytes = new Uint8Array(4 + SHA256_LEN);
  cidBytes[0] = 0x01; // CIDv1
  cidBytes[1] = MULTICODEC_RAW;
  cidBytes[2] = MULTIHASH_SHA2_256;
  cidBytes[3] = SHA256_LEN;
  cidBytes.set(digestBytes, 4);
  return {
    cid: `b${base32EncodeLower(cidBytes)}`,
    cidBytes,
    digestBytes,
  };
}

export function decodeCidV1Raw(cid: string): {
  readonly cidBytes: Uint8Array;
  readonly digestBytes: Uint8Array;
} {
  const trimmed = cid.trim();
  if (!trimmed.startsWith('b')) {
    throw new Error(`refused: unsupported CID multibase prefix in "${cid}" (expected base32lower "b")`);
  }
  const cidBytes = base32DecodeLower(trimmed.slice(1));
  if (
    cidBytes.byteLength !== 4 + SHA256_LEN ||
    cidBytes[0] !== 0x01 ||
    cidBytes[1] !== MULTICODEC_RAW ||
    cidBytes[2] !== MULTIHASH_SHA2_256 ||
    cidBytes[3] !== SHA256_LEN
  ) {
    throw new Error(`refused: unsupported CIDv1 format in "${cid}" (expected raw + sha2-256)`);
  }
  return { cidBytes, digestBytes: cidBytes.subarray(4) };
}

export async function verifyCidV1RawBytes(expectedCid: string, bytes: Uint8Array): Promise<boolean> {
  try {
    const { digestBytes } = decodeCidV1Raw(expectedCid);
    const actual = await sha256Bytes(bytes);
    return bytesEqual(digestBytes, actual);
  } catch {
    return false;
  }
}

/**
 * Minimal deterministic DAG-CBOR encoder for CARv1 headers (`{ version: 1, roots: [Tag42(0x00 || cidBytes)] }`).
 */
function encodeCborUint(major: number, value: number): Uint8Array {
  const mt = major << 5;
  if (value < 24) return new Uint8Array([mt | value]);
  if (value < 0x100) return new Uint8Array([mt | 24, value]);
  if (value < 0x10000) return new Uint8Array([mt | 25, (value >>> 8) & 0xff, value & 0xff]);
  return new Uint8Array([
    mt | 26,
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function encodeCarV1Header(rootCidBytes: readonly Uint8Array[]): Uint8Array {
  const te = new TextEncoder();
  const rootsKey = te.encode('roots');
  const versionKey = te.encode('version');
  const parts: Uint8Array[] = [
    encodeCborUint(5, 2), // map(2): keys sorted by DAG-CBOR canonical order ("roots" len 5 < "version" len 7)
    encodeCborUint(3, rootsKey.byteLength),
    rootsKey,
    encodeCborUint(4, rootCidBytes.length),
  ];
  for (const cid of rootCidBytes) {
    parts.push(encodeCborUint(6, 42)); // CBOR Tag 42 (IPLD CID link)
    parts.push(encodeCborUint(2, cid.byteLength + 1)); // byte string: 0x00 multibase identity prefix + cid
    parts.push(new Uint8Array([0x00]));
    parts.push(cid);
  }
  parts.push(encodeCborUint(3, versionKey.byteLength));
  parts.push(versionKey);
  parts.push(encodeCborUint(0, 1)); // version: 1
  return concatBytes(parts);
}

/**
 * Packs one or more raw blocks into a standard CARv1 (`application/vnd.ipld.car`) byte stream.
 */
export async function packCarV1(
  blocks: readonly Uint8Array[],
): Promise<{ readonly carBytes: Uint8Array; readonly rootCids: readonly string[] }> {
  if (blocks.length === 0) {
    throw new Error('refused: packCarV1 requires at least one block');
  }
  const computed = await Promise.all(blocks.map((b) => computeCidV1Raw(b)));
  const header = encodeCarV1Header([computed[0].cidBytes]);
  const frames: Uint8Array[] = [encodeVarint(header.byteLength), header];
  for (let i = 0; i < blocks.length; i++) {
    const cidB = computed[i].cidBytes;
    const data = blocks[i];
    frames.push(encodeVarint(cidB.byteLength + data.byteLength), cidB, data);
  }
  return {
    carBytes: concatBytes(frames),
    rootCids: computed.map((c) => c.cid),
  };
}

/**
 * Unpacks a CARv1 byte stream and cryptographically verifies EVERY block's CIDv1 digest.
 * Explicitly refuses on any truncation, malformed section, or digest mismatch.
 */
export async function unpackAndVerifyCarV1(
  carBytes: Uint8Array,
): Promise<ReadonlyArray<{ readonly cid: string; readonly bytes: Uint8Array }>> {
  if (carBytes.byteLength < 4) {
    throw new Error('refused: CARv1 stream too short');
  }
  const hdrLen = decodeVarint(carBytes, 0);
  let pos = hdrLen.nextOffset + hdrLen.value;
  if (pos > carBytes.byteLength) {
    throw new Error('refused: CARv1 header truncated');
  }
  const out: Array<{ readonly cid: string; readonly bytes: Uint8Array }> = [];
  while (pos < carBytes.byteLength) {
    const secLen = decodeVarint(carBytes, pos);
    const secStart = secLen.nextOffset;
    const secEnd = secStart + secLen.value;
    if (secEnd > carBytes.byteLength || secLen.value < 4 + SHA256_LEN) {
      throw new Error('refused: CARv1 block section truncated');
    }
    const cidBytes = carBytes.subarray(secStart, secStart + 4 + SHA256_LEN);
    if (
      cidBytes[0] !== 0x01 ||
      cidBytes[1] !== MULTICODEC_RAW ||
      cidBytes[2] !== MULTIHASH_SHA2_256 ||
      cidBytes[3] !== SHA256_LEN
    ) {
      throw new Error('refused: CARv1 block uses unsupported CID format');
    }
    const cid = `b${base32EncodeLower(cidBytes)}`;
    const blockBytes = carBytes.slice(secStart + 4 + SHA256_LEN, secEnd);
    const actualDigest = await sha256Bytes(blockBytes);
    if (!bytesEqual(actualDigest, cidBytes.subarray(4))) {
      throw new Error(`refused: CARv1 block digest mismatch for ${cid}`);
    }
    out.push({ cid, bytes: blockBytes });
    pos = secEnd;
  }
  return out;
}

/**
 * Fetches a raw block from any Trustless IPFS HTTP Gateway (`GET /ipfs/<cid>?format=raw`)
 * and refuses unless the returned bytes cryptographically prove `expectedCid`.
 */
export async function fetchVerifiedCidBlock(
  gatewayBaseUrl: string,
  expectedCid: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<Uint8Array> {
  decodeCidV1Raw(expectedCid); // fail fast on malformed CID
  const base = gatewayBaseUrl.replace(/\/+$/, '');
  const url = `${base}/ipfs/${encodeURIComponent(expectedCid)}?format=raw`;
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/vnd.ipld.raw' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`refused: Trustless Gateway returned HTTP ${res.status} for ${expectedCid}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const ok = await verifyCidV1RawBytes(expectedCid, bytes);
  if (!ok) {
    throw new Error(`refused: Trustless Gateway bytes failed CIDv1 SHA-256 verification for ${expectedCid}`);
  }
  return bytes;
}

/**
 * Fetches and verifies an entire CARv1 archive from a Trustless Gateway (`application/vnd.ipld.car`).
 */
export async function fetchVerifiedCarFromGateway(
  gatewayBaseUrl: string,
  rootCid: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<ReadonlyArray<{ readonly cid: string; readonly bytes: Uint8Array }>> {
  decodeCidV1Raw(rootCid);
  const base = gatewayBaseUrl.replace(/\/+$/, '');
  const url = `${base}/ipfs/${encodeURIComponent(rootCid)}?format=car`;
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/vnd.ipld.car' },
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`refused: Trustless Gateway CAR fetch returned HTTP ${res.status} for ${rootCid}`);
  }
  const carBytes = new Uint8Array(await res.arrayBuffer());
  const blocks = await unpackAndVerifyCarV1(carBytes);
  if (!blocks.some((b) => b.cid === rootCid)) {
    throw new Error(`refused: CAR response did not contain requested root CID ${rootCid}`);
  }
  return blocks;
}

const DELEGATED_PUT_RETRYABLE_STATUSES = new Set([408, 425, 429, 502, 503, 504]);
const DELEGATED_PUT_DEFAULT_MAX_ATTEMPTS = 4;
const DELEGATED_PUT_DEFAULT_BASE_DELAY_MS = 350;
const DELEGATED_PUT_MAX_RETRY_AFTER_SECONDS = 15;
const DELEGATED_PUT_TYPE_ERROR_DEFAULT_MAX_ATTEMPTS = 2;

export const DEFAULT_GATEWAY_429_COOLDOWN_MS = 60_000;
export const MAX_GATEWAY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_OPAQUE_NETWORK_COOLDOWN_MS = 30_000;
export const MAX_OPAQUE_NETWORK_COOLDOWN_MS = 300_000;

export type TransportFailureStage =
  | 'preflight-or-network'
  | 'dependency-put'
  | 'head-put'
  | 'head-get'
  | 'direct-deliver';

export type TransportOperationName = 'ipns:write' | 'ipns:read' | 'providers:read' | 'direct:deliver';

export interface TransportFailureDetail {
  readonly stage: TransportFailureStage;
  readonly operation: TransportOperationName;
  readonly host: string;
  readonly status: number | null;
  readonly browserError?: string;
  readonly exposedRetryAfterSec: number | null;
  readonly opaqueNetworkError: boolean;
  readonly scopeDenied: boolean;
  readonly indeterminateOutcome: boolean;
}

export class TransportFailureError extends Error {
  readonly detail: TransportFailureDetail;
  constructor(message: string, detail: TransportFailureDetail) {
    super(message);
    this.name = 'TransportFailureError';
    this.detail = detail;
  }
}

const gatewayCooldownUntilMs = new Map<string, number>();
const routeFailureCount = new Map<string, number>();
const scopePolicyDenials = new Map<string, { readonly reason: string; readonly recordedAtMs: number }>();

function cooldownKeyForUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

function hostOnlyForUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    return new URL(trimmed).host.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').split('/')[0]?.toLowerCase() || trimmed;
  }
}

function scopeKeyForRoute(rawUrl: string, throttleScope?: string): string | null {
  const trimmed = throttleScope?.trim();
  if (trimmed) return `scope:${trimmed.toLowerCase()}`;
  const originKey = cooldownKeyForUrl(rawUrl);
  return originKey ? `scope:${originKey}` : null;
}

export function computeModeledBackoffWithJitterMs(
  failureCount: number,
  opts?: {
    readonly baseMs?: number;
    readonly maxMs?: number;
    readonly jitterRatio?: number;
    readonly randomFn?: () => number;
  },
): number {
  const baseMs = Math.max(0, opts?.baseMs ?? DEFAULT_OPAQUE_NETWORK_COOLDOWN_MS);
  const maxMs = Math.max(baseMs, opts?.maxMs ?? MAX_OPAQUE_NETWORK_COOLDOWN_MS);
  const count = Math.max(1, Math.floor(failureCount));
  const rawExp = Math.min(maxMs, baseMs * Math.pow(2, count - 1));
  const ratio = Math.max(0, opts?.jitterRatio ?? 0.15);
  const rand = opts?.randomFn ? opts.randomFn() : Math.random();
  const jitter = Math.round(rawExp * ratio * Math.min(1, Math.max(0, rand)));
  return Math.min(MAX_GATEWAY_COOLDOWN_MS, rawExp + jitter);
}

export function parseGatewayRetryAfterMs(
  headerOrSec: string | number | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (typeof headerOrSec === 'number') {
    return Number.isFinite(headerOrSec) && headerOrSec >= 0
      ? Math.min(Math.round(headerOrSec * 1000), MAX_GATEWAY_COOLDOWN_MS)
      : null;
  }
  if (typeof headerOrSec !== 'string') return null;
  const trimmed = headerOrSec.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0
      ? Math.min(Math.round(seconds * 1000), MAX_GATEWAY_COOLDOWN_MS)
      : null;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - nowMs), MAX_GATEWAY_COOLDOWN_MS);
  }
  return null;
}

/**
 * Records a per-origin HTTP 429 cooldown from `Retry-After` (up to 24h) or a bounded 60s fallback.
 * Returns the recorded cooldown duration in ms.
 */
export function markGatewayRateLimited(
  url: string,
  retryAfterHeaderOrSec?: string | number | null,
  nowMs: number = Date.now(),
  opts?: { readonly throttleScope?: string },
): number {
  const key = cooldownKeyForUrl(url);
  if (!key) return 0;
  const parsedMs = parseGatewayRetryAfterMs(retryAfterHeaderOrSec, nowMs);
  const cooldownMs = parsedMs !== null ? parsedMs : DEFAULT_GATEWAY_429_COOLDOWN_MS;
  const until = nowMs + cooldownMs;
  const prev = gatewayCooldownUntilMs.get(key) ?? 0;
  if (until > prev) {
    gatewayCooldownUntilMs.set(key, until);
  }
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  if (sKey) {
    const prevScope = gatewayCooldownUntilMs.get(sKey) ?? 0;
    if (until > prevScope) {
      gatewayCooldownUntilMs.set(sKey, until);
    }
  }
  return cooldownMs;
}

/**
 * Scoped 429 cooldown for NS-2/NS-5: suppresses all routes sharing the same origin or throttle scope
 * through `max(Retry-After, modeledBackoffWithJitter)`, clamped to 24h.
 */
export function markRouteRateLimited(
  url: string,
  retryAfterHeaderOrSec?: string | number | null,
  nowMs: number = Date.now(),
  opts?: { readonly throttleScope?: string; readonly randomFn?: () => number },
): number {
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  if (!originKey && !sKey) return 0;
  const countKey = sKey ?? originKey;
  const failures = (routeFailureCount.get(countKey) ?? 0) + 1;
  routeFailureCount.set(countKey, failures);
  const parsedMs = parseGatewayRetryAfterMs(retryAfterHeaderOrSec, nowMs);
  const modeledMs = computeModeledBackoffWithJitterMs(failures, { randomFn: opts?.randomFn });
  const cooldownMs = Math.min(
    MAX_GATEWAY_COOLDOWN_MS,
    Math.max(parsedMs !== null ? parsedMs : DEFAULT_GATEWAY_429_COOLDOWN_MS, modeledMs),
  );
  const until = nowMs + cooldownMs;
  for (const k of [originKey, sKey]) {
    if (!k) continue;
    const prev = gatewayCooldownUntilMs.get(k) ?? 0;
    if (until > prev) gatewayCooldownUntilMs.set(k, until);
  }
  return cooldownMs;
}

/**
 * NS-2 browser opaque CORS / network error cooldown branch:
 * When JS cannot read HTTP status or `Retry-After` (e.g. Cloudflare 429 blocking CORS preflight),
 * applies bounded exponential cooldown across the origin + throttle scope so repeated sends fail over
 * cleanly instead of re-hitting the blocked gateway.
 */
export function markRouteOpaqueNetworkError(
  url: string,
  opts?: { readonly throttleScope?: string; readonly nowMs?: number; readonly randomFn?: () => number },
): number {
  const nowMs = opts?.nowMs ?? Date.now();
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  if (!originKey && !sKey) return 0;
  const countKey = sKey ?? originKey;
  const failures = (routeFailureCount.get(countKey) ?? 0) + 1;
  routeFailureCount.set(countKey, failures);
  const cooldownMs = computeModeledBackoffWithJitterMs(failures, { randomFn: opts?.randomFn });
  const until = nowMs + cooldownMs;
  for (const k of [originKey, sKey]) {
    if (!k) continue;
    const prev = gatewayCooldownUntilMs.get(k) ?? 0;
    if (until > prev) gatewayCooldownUntilMs.set(k, until);
  }
  return cooldownMs;
}

export function markScopePolicyDenied(
  url: string,
  reason: string,
  opts?: { readonly throttleScope?: string; readonly nowMs?: number },
): void {
  const nowMs = opts?.nowMs ?? Date.now();
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  for (const k of [originKey, sKey]) {
    if (k) scopePolicyDenials.set(k, { reason, recordedAtMs: nowMs });
  }
}

export function getScopePolicyDenialReason(url: string, throttleScope?: string): string | null {
  const sKey = scopeKeyForRoute(url, throttleScope);
  if (sKey && scopePolicyDenials.has(sKey)) {
    return scopePolicyDenials.get(sKey)!.reason;
  }
  const originKey = cooldownKeyForUrl(url);
  if (originKey && scopePolicyDenials.has(originKey)) {
    return scopePolicyDenials.get(originKey)!.reason;
  }
  return null;
}

export function isScopePolicyDenied(url: string, throttleScope?: string): boolean {
  return getScopePolicyDenialReason(url, throttleScope) !== null;
}

export function getRouteCooldownRemainingMs(
  url: string,
  throttleScope?: string,
  nowMs: number = Date.now(),
): number {
  let maxRemaining = 0;
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, throttleScope);
  for (const key of [originKey, sKey]) {
    if (!key) continue;
    const until = gatewayCooldownUntilMs.get(key);
    if (until === undefined) continue;
    const remaining = until - nowMs;
    if (remaining <= 0) {
      gatewayCooldownUntilMs.delete(key);
      continue;
    }
    if (remaining > maxRemaining) maxRemaining = remaining;
  }
  return maxRemaining;
}

export function getGatewayCooldownRemainingMs(url: string, nowMs: number = Date.now()): number {
  const key = cooldownKeyForUrl(url);
  if (!key) return 0;
  const until = gatewayCooldownUntilMs.get(key);
  if (until === undefined) return 0;
  const remaining = until - nowMs;
  if (remaining <= 0) {
    gatewayCooldownUntilMs.delete(key);
    return 0;
  }
  return remaining;
}

export function isGatewayRateLimited(url: string, nowMs: number = Date.now()): boolean {
  return getGatewayCooldownRemainingMs(url, nowMs) > 0;
}

export function clearGatewayCooldown(url: string, throttleScope?: string): void {
  const key = cooldownKeyForUrl(url);
  if (key) {
    gatewayCooldownUntilMs.delete(key);
    routeFailureCount.delete(key);
    scopePolicyDenials.delete(key);
  }
  const sKey = scopeKeyForRoute(url, throttleScope);
  if (sKey) {
    gatewayCooldownUntilMs.delete(sKey);
    routeFailureCount.delete(sKey);
    scopePolicyDenials.delete(sKey);
  }
}

export function resetGatewayCooldowns(): void {
  gatewayCooldownUntilMs.clear();
  routeFailureCount.clear();
  scopePolicyDenials.clear();
}

function parseRetryAfterSeconds(headerVal: string | null): number | null {
  const ms = parseGatewayRetryAfterMs(headerVal);
  return ms !== null ? ms / 1000 : null;
}

function formatDelegatedGatewayRecoveryHint(baseUrl: string, detail: string): string {
  return (
    `refused: Delegated Routing V1 PUT ${detail} on ${hostOnlyForUrl(baseUrl)}. ` +
    `Configure a custom Delegated Routing URL (ipnsRoutingUrl) or Open Mailbox URL (openMailboxUrl) in Settings, or switch egress IP.`
  );
}

/**
 * Publishes an IPNS Record via Delegated Routing V1 HTTP (`IPIP-337`: `PUT /routing/v1/ipns/<name>`).
 * Outbound-only HTTP — requires zero home port forwarding.
 * Retries transient HTTP failures (`408/425/429/502/503/504`), fails fast on active, scope-denied,
 * or long `429` cooldowns (`Retry-After > 15s`), marks opaque CORS/network failures for cooldown failover,
 * and surfaces sanitized failure telemetry.
 */
export async function publishIpnsRecordDelegated(
  routingBaseUrl: string,
  ipnsName: string,
  signedRecordBytes: Uint8Array,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  opts?: {
    readonly maxAttempts?: number;
    readonly baseDelayMs?: number;
    readonly sleepImpl?: (ms: number) => Promise<void>;
    readonly throttleScope?: string;
    readonly stage?: TransportFailureStage;
    readonly nowMs?: number;
    readonly randomFn?: () => number;
  },
): Promise<void> {
  const base = routingBaseUrl.replace(/\/+$/, '');
  const host = hostOnlyForUrl(base);
  const stage: TransportFailureStage = opts?.stage ?? 'head-put';
  const nowMs = opts?.nowMs ?? Date.now();
  const denialReason = getScopePolicyDenialReason(base, opts?.throttleScope);
  if (denialReason) {
    throw new TransportFailureError(
      formatDelegatedGatewayRecoveryHint(base, `scope policy denied (${denialReason})`),
      {
        stage,
        operation: 'ipns:write',
        host,
        status: 403,
        exposedRetryAfterSec: null,
        opaqueNetworkError: false,
        scopeDenied: true,
        indeterminateOutcome: false,
      },
    );
  }
  const activeCooldownMs = getRouteCooldownRemainingMs(base, opts?.throttleScope, nowMs);
  if (activeCooldownMs > 0) {
    throw new TransportFailureError(
      formatDelegatedGatewayRecoveryHint(
        base,
        `rate-limited with HTTP 429 cooldown active (Retry-After: ${Math.ceil(activeCooldownMs / 1000)}s)`,
      ),
      {
        stage,
        operation: 'ipns:write',
        host,
        status: 429,
        exposedRetryAfterSec: Math.ceil(activeCooldownMs / 1000),
        opaqueNetworkError: false,
        scopeDenied: false,
        indeterminateOutcome: false,
      },
    );
  }
  const url = `${base}/routing/v1/ipns/${encodeURIComponent(ipnsName)}`;
  const bodyBuf = signedRecordBytes.buffer.slice(
    signedRecordBytes.byteOffset,
    signedRecordBytes.byteOffset + signedRecordBytes.byteLength,
  ) as ArrayBuffer;

  const maxAttempts = Math.max(1, opts?.maxAttempts ?? DELEGATED_PUT_DEFAULT_MAX_ATTEMPTS);
  const netMaxAttempts =
    opts?.maxAttempts !== undefined
      ? Math.min(maxAttempts, 3)
      : Math.min(maxAttempts, DELEGATED_PUT_TYPE_ERROR_DEFAULT_MAX_ATTEMPTS);
  const baseDelayMs = Math.max(0, opts?.baseDelayMs ?? DELEGATED_PUT_DEFAULT_BASE_DELAY_MS);
  const sleepImpl =
    opts?.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
        body: bodyBuf,
      });
    } catch (err) {
      if (err instanceof TypeError) {
        const netMsg = err.message || 'Failed to fetch';
        const netErr = new TransportFailureError(
          formatDelegatedGatewayRecoveryHint(
            base,
            `network/CORS failure (${netMsg} — possible browser CORS block on HTTP 429 rate-limit or unreachable gateway)`,
          ),
          {
            stage: stage === 'head-put' ? 'preflight-or-network' : stage,
            operation: 'ipns:write',
            host,
            status: null,
            browserError: netMsg,
            exposedRetryAfterSec: null,
            opaqueNetworkError: true,
            scopeDenied: false,
            indeterminateOutcome: false,
          },
        );
        if (attempt + 1 < netMaxAttempts) {
          lastError = netErr;
          const shortDelay = Math.min(baseDelayMs, 250);
          const jitter = shortDelay > 0 ? Math.floor(Math.random() * Math.min(75, shortDelay)) : 0;
          await sleepImpl(shortDelay + jitter);
          continue;
        }
        markRouteOpaqueNetworkError(base, {
          throttleScope: opts?.throttleScope,
          nowMs: opts?.nowMs,
          randomFn: opts?.randomFn,
        });
        throw netErr;
      }
      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : String(err);
      if (errName === 'AbortError' || /timeout|timed out|abort/i.test(errMsg)) {
        throw new TransportFailureError(
          formatDelegatedGatewayRecoveryHint(base, `timed out (${errMsg || 'timeout'})`),
          {
            stage,
            operation: 'ipns:write',
            host,
            status: null,
            browserError: errMsg || 'timeout',
            exposedRetryAfterSec: null,
            opaqueNetworkError: false,
            scopeDenied: false,
            indeterminateOutcome: true,
          },
        );
      }
      throw err;
    }

    if (res.ok) {
      clearGatewayCooldown(base, opts?.throttleScope);
      return;
    }

    if (res.status === 403 || res.status === 451) {
      const reason = `HTTP ${res.status} policy denial`;
      markScopePolicyDenied(base, reason, { throttleScope: opts?.throttleScope, nowMs: opts?.nowMs });
      throw new TransportFailureError(formatDelegatedGatewayRecoveryHint(base, reason), {
        stage,
        operation: 'ipns:write',
        host,
        status: res.status,
        exposedRetryAfterSec: null,
        opaqueNetworkError: false,
        scopeDenied: true,
        indeterminateOutcome: false,
      });
    }

    const retryAfterHeader = res.headers?.get?.('Retry-After') ?? null;
    const retryAfterSec = parseRetryAfterSeconds(retryAfterHeader);
    if (res.status === 429 && retryAfterSec !== null && retryAfterSec > DELEGATED_PUT_MAX_RETRY_AFTER_SECONDS) {
      markRouteRateLimited(base, retryAfterHeader, opts?.nowMs, {
        throttleScope: opts?.throttleScope,
        randomFn: opts?.randomFn,
      });
      throw new TransportFailureError(
        formatDelegatedGatewayRecoveryHint(
          base,
          `rate-limited with HTTP 429 (Retry-After: ${Math.ceil(retryAfterSec)}s; Cloudflare/gateway cooldown active)`,
        ),
        {
          stage,
          operation: 'ipns:write',
          host,
          status: 429,
          exposedRetryAfterSec: Math.ceil(retryAfterSec),
          opaqueNetworkError: false,
          scopeDenied: false,
          indeterminateOutcome: false,
        },
      );
    }

    const statusErr =
      res.status === 429
        ? new TransportFailureError(formatDelegatedGatewayRecoveryHint(base, 'rate-limited with HTTP 429'), {
            stage,
            operation: 'ipns:write',
            host,
            status: 429,
            exposedRetryAfterSec: retryAfterSec !== null ? Math.ceil(retryAfterSec) : null,
            opaqueNetworkError: false,
            scopeDenied: false,
            indeterminateOutcome: false,
          })
        : new TransportFailureError(`refused: Delegated Routing V1 PUT failed with HTTP ${res.status}`, {
            stage,
            operation: 'ipns:write',
            host,
            status: res.status,
            exposedRetryAfterSec: retryAfterSec !== null ? Math.ceil(retryAfterSec) : null,
            opaqueNetworkError: false,
            scopeDenied: false,
            indeterminateOutcome: res.status === 504 || res.status === 408,
          });

    if (DELEGATED_PUT_RETRYABLE_STATUSES.has(res.status) && attempt + 1 < maxAttempts) {
      lastError = statusErr;
      const retryAfterMs = retryAfterSec !== null ? Math.round(retryAfterSec * 1000) : null;
      const jitter = baseDelayMs > 0 ? Math.floor(Math.random() * Math.min(100, baseDelayMs)) : 0;
      const delayMs = retryAfterMs ?? baseDelayMs * 2 ** attempt + jitter;
      await sleepImpl(delayMs);
      continue;
    }
    if (res.status === 429) {
      markRouteRateLimited(base, retryAfterHeader, opts?.nowMs, {
        throttleScope: opts?.throttleScope,
        randomFn: opts?.randomFn,
      });
    }
    throw statusErr;
  }

  throw lastError ?? new Error('refused: Delegated Routing V1 PUT failed');
}

export interface DelegatedProviderRecord {
  readonly Schema: 'peer';
  readonly ID: string;
  readonly Addrs: readonly string[];
  readonly Protocols: readonly string[];
}

/**
 * Queries Delegated Routing V1 (`IPIP-337`: `GET /routing/v1/providers/<cid>`).
 */
export async function fetchDelegatedProviders(
  routingBaseUrl: string,
  cid: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<readonly DelegatedProviderRecord[]> {
  decodeCidV1Raw(cid);
  const base = routingBaseUrl.replace(/\/+$/, '');
  const cooldownMs = getGatewayCooldownRemainingMs(base);
  if (cooldownMs > 0) {
    throw new Error(
      `refused: Delegated Routing V1 providers query skipped during HTTP 429 cooldown (${Math.ceil(cooldownMs / 1000)}s remaining) on ${base}`,
    );
  }
  const res = await fetchImpl(`${base}/routing/v1/providers/${encodeURIComponent(cid)}`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (res.status === 429) {
    markGatewayRateLimited(base, res.headers?.get?.('Retry-After') ?? null);
  }
  if (!res.ok) {
    throw new Error(`refused: Delegated Routing V1 providers query HTTP ${res.status}`);
  }
  const data = (await res.json()) as { Providers?: DelegatedProviderRecord[] };
  return Array.isArray(data.Providers) ? data.Providers : [];
}

/**
 * Fetches an IPNS record from a Trustless Gateway (`GET /ipns/<name>?format=ipns-record`)
 * or Delegated Routing V1 (`GET /routing/v1/ipns/<name>`). Returns `null` on 404.
 */
export async function fetchIpnsRecord(
  gatewayBaseUrl: string,
  ipnsName: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<Uint8Array | null> {
  const base = gatewayBaseUrl.replace(/\/+$/, '');
  const cooldownMs = getGatewayCooldownRemainingMs(base);
  if (cooldownMs > 0) {
    throw new Error(
      `refused: Trustless IPNS fetch skipped during HTTP 429 cooldown (${Math.ceil(cooldownMs / 1000)}s remaining) on ${base}`,
    );
  }
  const res = await fetchImpl(
    `${base}/ipns/${encodeURIComponent(ipnsName)}?format=ipns-record`,
    { headers: { Accept: 'application/vnd.ipfs.ipns-record' }, cache: 'no-store' },
  );
  if (res.status === 404) return null;
  if (res.status === 429) {
    markGatewayRateLimited(base, res.headers?.get?.('Retry-After') ?? null);
  }
  if (!res.ok) {
    throw new Error(`refused: Trustless IPNS fetch HTTP ${res.status} for ${ipnsName}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

const textEncoder = new TextEncoder();

/**
 * Derives a deterministic base32/alphanumeric IPNS mailbox name from a topic or Prism ID.
 */
export async function deriveIpnsMailboxName(topic: string): Promise<string> {
  const digest = await sha256Bytes(textEncoder.encode(`verdant/ipns-mailbox/1:${topic}`));
  return `k${base32EncodeLower(digest)}`;
}

export interface IpnsMailboxHead {
  readonly schema: 'verdant/ipns-mailbox-head/1';
  readonly seq: number;
  readonly prevCid: string | null;
  readonly itemCid: string;
  readonly at: string;
}

/**
 * Standard open-protocol mailbox append:
 *   1. Put raw item block at `PUT /ipfs/<itemCid>` (verified by CIDv1 SHA-256).
 *   2. Put linked `verdant/ipns-mailbox-head/1` block at `PUT /ipfs/<headCid>`.
 *   3. Update IPNS pointer via Delegated Routing V1 (`PUT /routing/v1/ipns/<name>`).
 */
export async function appendIpnsMailboxItem(opts: {
  readonly endpointUrl: string;
  readonly ipnsName: string;
  readonly itemBytes: Uint8Array;
  readonly fetchImpl?: typeof fetch;
}): Promise<{ readonly headCid: string; readonly itemCid: string; readonly seq: number }> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const base = opts.endpointUrl.replace(/\/+$/, '');

  const putVerifiedBlock = async (bytes: Uint8Array): Promise<string> => {
    const cooldownMs = getGatewayCooldownRemainingMs(base);
    if (cooldownMs > 0) {
      throw new Error(
        `refused: block PUT skipped during HTTP 429 cooldown (${Math.ceil(cooldownMs / 1000)}s remaining) on ${base}`,
      );
    }
    const { cid } = await computeCidV1Raw(bytes);
    const bodyBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const res = await fetchFn(`${base}/ipfs/${encodeURIComponent(cid)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/vnd.ipld.raw' },
      body: bodyBuf,
    });
    if (res.status === 429) {
      markGatewayRateLimited(base, res.headers?.get?.('Retry-After') ?? null);
    }
    if (!res.ok) {
      throw new Error(`refused: block PUT HTTP ${res.status} for ${cid}`);
    }
    return cid;
  };

  // Resolve current IPNS head if any
  let prevCid: string | null = null;
  let prevSeq = 0;
  const existingRec = await fetchIpnsRecord(base, opts.ipnsName, fetchFn);
  if (existingRec && existingRec.byteLength > 0) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(existingRec)) as { value?: string };
      if (typeof parsed.value === 'string' && parsed.value.startsWith('/ipfs/')) {
        const curHeadCid = parsed.value.slice('/ipfs/'.length);
        const curHeadBytes = await fetchVerifiedCidBlock(base, curHeadCid, fetchFn);
        const curHead = JSON.parse(new TextDecoder().decode(curHeadBytes)) as IpnsMailboxHead;
        if (curHead.schema === 'verdant/ipns-mailbox-head/1') {
          prevCid = curHeadCid;
          prevSeq = curHead.seq;
        }
      }
    } catch {
      // Start fresh chain if prior pointer was unreadable
    }
  }

  const itemCid = await putVerifiedBlock(opts.itemBytes);
  const head: IpnsMailboxHead = {
    schema: 'verdant/ipns-mailbox-head/1',
    seq: prevSeq + 1,
    prevCid,
    itemCid,
    at: new Date().toISOString(),
  };
  const headCid = await putVerifiedBlock(textEncoder.encode(JSON.stringify(head)));

  const ipnsPayload = textEncoder.encode(
    JSON.stringify({
      schema: 'verdant/ipns-pointer/1',
      value: `/ipfs/${headCid}`,
      sequence: head.seq,
      at: head.at,
    }),
  );
  await publishIpnsRecordDelegated(base, opts.ipnsName, ipnsPayload, fetchFn);
  return { headCid, itemCid, seq: head.seq };
}

/**
 * Standard open-protocol mailbox catch-up:
 *   1. `GET /ipns/<name>?format=ipns-record` to read current `/ipfs/<headCid>`.
 *   2. Walk verified `/ipfs/<cid>?format=raw` head blocks back to `sinceHeadCid` (or maxItems).
 *   3. Return verified item bytes in chronological order (oldest -> newest).
 */
export async function readIpnsMailboxSince(opts: {
  readonly endpointUrl: string;
  readonly ipnsName: string;
  readonly sinceHeadCid?: string | null;
  readonly maxItems?: number;
  readonly fetchImpl?: typeof fetch;
}): Promise<{
  readonly headCid: string | null;
  readonly items: readonly { readonly headCid: string; readonly itemCid: string; readonly seq: number; readonly bytes: Uint8Array }[];
}> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const base = opts.endpointUrl.replace(/\/+$/, '');
  const limit = Math.max(1, opts.maxItems ?? 128);

  const rec = await fetchIpnsRecord(base, opts.ipnsName, fetchFn);
  if (!rec || rec.byteLength === 0) {
    return { headCid: null, items: [] };
  }
  let topHeadCid: string | null = null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rec)) as { value?: string };
    if (typeof parsed.value === 'string' && parsed.value.startsWith('/ipfs/')) {
      topHeadCid = parsed.value.slice('/ipfs/'.length);
    }
  } catch {
    return { headCid: null, items: [] };
  }
  if (!topHeadCid) return { headCid: null, items: [] };

  const collected: Array<{ headCid: string; itemCid: string; seq: number; bytes: Uint8Array }> = [];
  let cursor: string | null = topHeadCid;
  const visited = new Set<string>();
  while (cursor && cursor !== opts.sinceHeadCid && collected.length < limit && !visited.has(cursor)) {
    visited.add(cursor);
    const headBytes = await fetchVerifiedCidBlock(base, cursor, fetchFn);
    const head = JSON.parse(new TextDecoder().decode(headBytes)) as IpnsMailboxHead;
    if (head.schema !== 'verdant/ipns-mailbox-head/1' || !head.itemCid) break;
    const itemBytes = await fetchVerifiedCidBlock(base, head.itemCid, fetchFn);
    collected.push({ headCid: cursor, itemCid: head.itemCid, seq: head.seq, bytes: itemBytes });
    cursor = head.prevCid;
  }
  collected.reverse();
  return { headCid: topHeadCid, items: collected };
}

// ---------------------------------------------------------------------------
// Spec-Compliant Ed25519 IPNS V2 Records & Identity-Hash CIDv1 (`bafkq...`)
// ---------------------------------------------------------------------------

const MULTICODEC_LIBP2P_KEY = 0x72;
const MULTIHASH_IDENTITY = 0x00;

function pbVarintField(fieldNumber: number, value: bigint | number): Uint8Array {
  const tag = encodeVarint((fieldNumber << 3) | 0);
  const v = typeof value === 'bigint' ? encodeBigVarint(value) : encodeVarint(value);
  return concatBytes([tag, v]);
}

function pbBytesField(fieldNumber: number, payload: Uint8Array): Uint8Array {
  return concatBytes([encodeVarint((fieldNumber << 3) | 2), encodeVarint(payload.byteLength), payload]);
}

function encodeBigVarint(value: bigint): Uint8Array {
  if (value < 0n) throw new Error('refused: negative bigint varint');
  const out: number[] = [];
  let v = value;
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return new Uint8Array(out);
}

function encodeCborBigUint(major: number, value: bigint | number): Uint8Array {
  const v = typeof value === 'bigint' ? value : BigInt(value);
  if (v < 24n) return new Uint8Array([(major << 5) | Number(v)]);
  if (v < 256n) return new Uint8Array([(major << 5) | 24, Number(v)]);
  if (v < 65536n) {
    const b = new Uint8Array(3);
    b[0] = (major << 5) | 25;
    new DataView(b.buffer).setUint16(1, Number(v), false);
    return b;
  }
  if (v < 0x100000000n) {
    const b = new Uint8Array(5);
    b[0] = (major << 5) | 26;
    new DataView(b.buffer).setUint32(1, Number(v), false);
    return b;
  }
  const b = new Uint8Array(9);
  b[0] = (major << 5) | 27;
  new DataView(b.buffer).setBigUint64(1, v, false);
  return b;
}

function encodeCborText(s: string): Uint8Array {
  const b = textEncoder.encode(s);
  return concatBytes([encodeCborBigUint(3, b.byteLength), b]);
}

function encodeCborBytes(b: Uint8Array): Uint8Array {
  return concatBytes([encodeCborBigUint(2, b.byteLength), b]);
}

/**
 * Encodes small bytes directly inside an identity-hash CIDv1 (`raw` + `identity`, `bafkq...`).
 * Allows HTTP-only hosts to embed signed envelopes (<= 8 KiB) inside IPNS V2 records
 * without needing any external block server.
 */
export function encodeIdentityCidV1(bytes: Uint8Array): string {
  if (bytes.byteLength > 8192) {
    throw new Error(`refused: identity CID payload ${bytes.byteLength} exceeds 8192-byte limit`);
  }
  const cidBytes = concatBytes([
    new Uint8Array([0x01, MULTICODEC_RAW, MULTIHASH_IDENTITY]),
    encodeVarint(bytes.byteLength),
    bytes,
  ]);
  return `b${base32EncodeLower(cidBytes)}`;
}

/**
 * Decodes an identity-hash CIDv1 (`raw` + `identity`, `bafkq...`) back to exact bytes.
 */
export function decodeIdentityCidV1(cid: string): Uint8Array {
  const clean = cid.trim();
  if (!clean.startsWith('b')) throw new Error('refused: identity CID must be base32lower');
  const raw = base32DecodeLower(clean.slice(1));
  if (raw.byteLength < 4 || raw[0] !== 0x01 || raw[1] !== MULTICODEC_RAW || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error('refused: not a CIDv1 raw+identity CID');
  }
  const len = decodeVarint(raw, 3);
  const start = len.nextOffset;
  if (start + len.value !== raw.byteLength) {
    throw new Error('refused: identity CID length mismatch');
  }
  return raw.slice(start);
}

export interface Ed25519IpnsKeypair {
  readonly schema: 'verdant/ipns-ed25519-key/1';
  readonly ipnsName: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly privateKeyJwk: JsonWebKey;
}

function base36DecodeLower(str: string): Uint8Array {
  const clean = str.toLowerCase();
  let val = 0n;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    let digit = -1;
    if (ch >= 48 && ch <= 57) digit = ch - 48;
    else if (ch >= 97 && ch <= 122) digit = ch - 87;
    if (digit < 0 || digit >= 36) throw new Error('refused: invalid base36 character');
    val = val * 36n + BigInt(digit);
  }
  const hex = val === 0n ? '00' : val.toString(16);
  const padded = hex.length % 2 === 1 ? `0${hex}` : hex;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base36EncodeLower(bytes: Uint8Array): string {
  let val = 0n;
  for (let i = 0; i < bytes.length; i++) {
    val = (val << 8n) | BigInt(bytes[i]);
  }
  return val.toString(36);
}

export function deriveEd25519IpnsName(rawPublicKey32: Uint8Array, encoding: 'base36' | 'base32' = 'base36'): string {
  if (rawPublicKey32.byteLength !== 32) {
    throw new Error('refused: Ed25519 raw public key must be 32 bytes');
  }
  // libp2p PublicKey protobuf: Type=Ed25519 (field 1 = 1), Data=rawPub (field 2 = 32 bytes)
  const pbPub = concatBytes([pbVarintField(1, 1), pbBytesField(2, rawPublicKey32)]);
  const cidBytes = concatBytes([
    new Uint8Array([0x01, MULTICODEC_LIBP2P_KEY, MULTIHASH_IDENTITY]),
    encodeVarint(pbPub.byteLength),
    pbPub,
  ]);
  return encoding === 'base36' ? `k${base36EncodeLower(cidBytes)}` : `b${base32EncodeLower(cidBytes)}`;
}

export function extractEd25519PubKeyFromIpnsName(ipnsName: string): Uint8Array {
  const clean = ipnsName.trim();
  let raw: Uint8Array;
  if (clean.startsWith('k')) {
    raw = base36DecodeLower(clean.slice(1));
  } else if (clean.startsWith('b')) {
    raw = base32DecodeLower(clean.slice(1));
  } else {
    throw new Error('refused: IPNS CIDv1 name must start with k (base36) or b (base32lower)');
  }
  if (raw.byteLength < 40 || raw[0] !== 0x01 || raw[1] !== MULTICODEC_LIBP2P_KEY || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error('refused: IPNS name is not an Ed25519 identity libp2p-key CIDv1');
  }
  const len = decodeVarint(raw, 3);
  const pb = raw.subarray(len.nextOffset, len.nextOffset + len.value);
  // Expect 0x08 0x01 0x12 0x20 <32 bytes>
  if (pb.byteLength !== 36 || pb[0] !== 0x08 || pb[1] !== 0x01 || pb[2] !== 0x12 || pb[3] !== 0x20) {
    throw new Error('refused: unexpected libp2p Ed25519 PublicKey protobuf layout');
  }
  return pb.slice(4, 36);
}

/**
 * Generates an Ed25519 keypair and its canonical CIDv1 `libp2p-key` IPNS name (`bafzaaj...`).
 */
export async function createEd25519IpnsKeypair(): Promise<Ed25519IpnsKeypair> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused: WebCrypto SubtleCrypto unavailable');
  const kp = (await subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const rawPub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const publicKeyJwk = await subtle.exportKey('jwk', kp.publicKey);
  const privateKeyJwk = await subtle.exportKey('jwk', kp.privateKey);
  return {
    schema: 'verdant/ipns-ed25519-key/1',
    ipnsName: deriveEd25519IpnsName(rawPub),
    publicKeyJwk,
    privateKeyJwk,
  };
}

/**
 * Creates a spec-compliant Ed25519-signed IPNS V2 protobuf record (`signatureV2` + DAG-CBOR `data`),
 * accepted directly by public IPFS Delegated Routing V1 (`PUT /routing/v1/ipns/<name>`).
 */
export async function createSignedIpnsV2Record(opts: {
  readonly privateKeyJwk: JsonWebKey;
  readonly value: string;
  readonly sequence: number | bigint;
  readonly ttlMs?: number;
  readonly validityMs?: number;
  readonly nowMs?: number;
  /** Emit a compact V2-only IPNS record (fields 8 & 9 only) so embedded identity-CIDs up to 4.8 KiB stay under the 10 KiB IPNS cap. */
  readonly v2Only?: boolean;
}): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused: WebCrypto SubtleCrypto unavailable');
  const key = await subtle.importKey('jwk', opts.privateKeyJwk, 'Ed25519', false, ['sign']);
  const now = opts.nowMs ?? Date.now();
  const validityIso = new Date(now + (opts.validityMs ?? 24 * 3600_000))
    .toISOString()
    .replace('Z', '000000Z');
  const valueBuf = textEncoder.encode(opts.value);
  const validityBuf = textEncoder.encode(validityIso);
  const seq = BigInt(opts.sequence);
  const ttlNs = BigInt(Math.max(1000, opts.ttlMs ?? 300_000)) * 1_000_000n;

  // RFC 7049 / DAG-CBOR canonical key order (by byte length, then lex):
  // TTL(3), Value(5), Sequence(8), Validity(8), ValidityType(12)
  const cborData = concatBytes([
    encodeCborBigUint(5, 5),
    encodeCborText('TTL'),
    encodeCborBigUint(0, ttlNs),
    encodeCborText('Value'),
    encodeCborBytes(valueBuf),
    encodeCborText('Sequence'),
    encodeCborBigUint(0, seq),
    encodeCborText('Validity'),
    encodeCborBytes(validityBuf),
    encodeCborText('ValidityType'),
    encodeCborBigUint(0, 0),
  ]);

  const sigInput = concatBytes([textEncoder.encode('ipns-signature:'), cborData]);
  const sigBuf = new Uint8Array(
    await subtle.sign(
      'Ed25519',
      key,
      sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength) as ArrayBuffer,
    ),
  );

  if (opts.v2Only) {
    return concatBytes([pbBytesField(8, sigBuf), pbBytesField(9, cborData)]);
  }
  return concatBytes([
    pbBytesField(1, valueBuf),
    pbVarintField(3, 0),
    pbBytesField(4, validityBuf),
    pbVarintField(5, seq),
    pbVarintField(6, ttlNs),
    pbBytesField(8, sigBuf),
    pbBytesField(9, cborData),
  ]);
}

export interface VerifiedIpnsV2Record {
  readonly ok: boolean;
  readonly reason: string;
  readonly ipnsName: string;
  readonly value?: string;
  readonly sequence?: number;
  readonly validity?: string;
  readonly embeddedBytes?: Uint8Array;
}

function decodeCborMap(bytes: Uint8Array): Record<string, unknown> {
  let pos = 0;
  const readLen = (additional: number): number => {
    if (additional < 24) return additional;
    if (additional === 24) return bytes[pos++];
    if (additional === 25) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 2).getUint16(0, false);
      pos += 2;
      return v;
    }
    if (additional === 26) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getUint32(0, false);
      pos += 4;
      return v;
    }
    if (additional === 27) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getBigUint64(0, false);
      pos += 8;
      return Number(v);
    }
    throw new Error(`refused: unsupported CBOR length info ${additional}`);
  };
  const readVal = (): unknown => {
    const hdr = bytes[pos++];
    const major = hdr >>> 5;
    const info = hdr & 0x1f;
    if (major === 0) return readLen(info);
    if (major === 1) return -1 - readLen(info);
    if (major === 2) {
      const len = readLen(info);
      const slice = bytes.slice(pos, pos + len);
      pos += len;
      return slice;
    }
    if (major === 3) {
      const len = readLen(info);
      const text = new TextDecoder().decode(bytes.subarray(pos, pos + len));
      pos += len;
      return text;
    }
    if (major === 4) {
      const len = readLen(info);
      const arr: unknown[] = [];
      for (let i = 0; i < len; i++) arr.push(readVal());
      return arr;
    }
    if (major === 5) {
      const len = readLen(info);
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < len; i++) {
        const k = String(readVal());
        obj[k] = readVal();
      }
      return obj;
    }
    throw new Error(`refused: unsupported CBOR major type ${major}`);
  };
  const parsed = readVal();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('refused: IPNS V2 CBOR data must be a map');
  }
  return parsed as Record<string, unknown>;
}

/**
 * Cryptographically verifies an IPNS V2 protobuf record (including V2-only records where
 * `Value`, `Sequence`, and `Validity` live solely inside CBOR `data` field 9) against its
 * `k51...` / `bafzaaj...` Ed25519 IPNS name, and decodes any embedded `/ipfs/bafkq...`
 * identity-CIDv1 bytes.
 */
export async function verifyAndDecodeIpnsV2Record(
  ipnsName: string,
  recordBytes: Uint8Array,
  options?: { readonly requireSignedFields?: boolean },
): Promise<VerifiedIpnsV2Record> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return { ok: false, reason: 'WebCrypto unavailable', ipnsName };

  let rawPub: Uint8Array;
  try {
    rawPub = extractEd25519PubKeyFromIpnsName(ipnsName);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'invalid IPNS name', ipnsName };
  }

  // Minimal protobuf wire parser for IPNS V2 fields
  let pos = 0;
  let valueBytes: Uint8Array | null = null;
  let validityBytes: Uint8Array | null = null;
  let seq = 0;
  let sigV2: Uint8Array | null = null;
  let cborData: Uint8Array | null = null;

  try {
    while (pos < recordBytes.byteLength) {
      const tag = decodeVarint(recordBytes, pos);
      pos = tag.nextOffset;
      const fieldNum = tag.value >>> 3;
      const wireType = tag.value & 0x07;
      if (wireType === 0) {
        let val = 0n;
        let shift = 0n;
        while (pos < recordBytes.byteLength) {
          const b = recordBytes[pos++];
          val |= BigInt(b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7n;
        }
        if (fieldNum === 5) seq = Number(val);
      } else if (wireType === 2) {
        const len = decodeVarint(recordBytes, pos);
        pos = len.nextOffset;
        if (pos + len.value > recordBytes.byteLength) {
          return { ok: false, reason: 'truncated protobuf field', ipnsName };
        }
        const slice = recordBytes.subarray(pos, pos + len.value);
        pos += len.value;
        if (fieldNum === 1) valueBytes = slice;
        else if (fieldNum === 4) validityBytes = slice;
        else if (fieldNum === 8) sigV2 = slice;
        else if (fieldNum === 9) cborData = slice;
      } else {
        return { ok: false, reason: `unsupported protobuf wire type ${wireType}`, ipnsName };
      }
    }
  } catch {
    return { ok: false, reason: 'malformed IPNS protobuf', ipnsName };
  }

  if (!sigV2 || !cborData) {
    return { ok: false, reason: 'missing required IPNS V2 fields (signatureV2, data)', ipnsName };
  }

  const pubKey = await subtle.importKey(
    'raw',
    rawPub.buffer.slice(rawPub.byteOffset, rawPub.byteOffset + rawPub.byteLength) as ArrayBuffer,
    'Ed25519',
    false,
    ['verify'],
  );
  const sigInput = concatBytes([textEncoder.encode('ipns-signature:'), cborData]);
  const valid = await subtle.verify(
    'Ed25519',
    pubKey,
    sigV2.buffer.slice(sigV2.byteOffset, sigV2.byteOffset + sigV2.byteLength) as ArrayBuffer,
    sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength) as ArrayBuffer,
  );
  if (!valid) {
    return { ok: false, reason: 'IPNS V2 Ed25519 signature invalid', ipnsName };
  }

  // Decode CBOR `data` map (authoritative in V2 and required for V2-only records!)
  let cborMap: Record<string, unknown>;
  try {
    cborMap = decodeCborMap(cborData);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'malformed IPNS V2 CBOR data', ipnsName };
  }

  if (options?.requireSignedFields &&
      (!(cborMap.Value instanceof Uint8Array) || !(cborMap.Validity instanceof Uint8Array) ||
       cborMap.ValidityType !== 0 || !Number.isSafeInteger(cborMap.Sequence) || Number(cborMap.Sequence) < 0)) {
    return {ok: false, reason: 'missing or invalid signed IPNS value, sequence or end of life', ipnsName};
  }
  const cborVal = cborMap.Value;
  const effectiveValueBytes =
    cborVal instanceof Uint8Array
      ? cborVal
      : typeof cborVal === 'string'
        ? textEncoder.encode(cborVal)
        : valueBytes;
  if (!effectiveValueBytes) {
    return { ok: false, reason: 'missing Value in IPNS V2 record', ipnsName };
  }

  const cborSeq = typeof cborMap.Sequence === 'number' ? cborMap.Sequence : seq;
  const cborValidity = cborMap.Validity;
  const validity =
    cborValidity instanceof Uint8Array
      ? new TextDecoder().decode(cborValidity)
      : typeof cborValidity === 'string'
        ? cborValidity
        : validityBytes
          ? new TextDecoder().decode(validityBytes)
          : undefined;

  const value = new TextDecoder().decode(effectiveValueBytes);
  let embeddedBytes: Uint8Array | undefined;
  if (value.startsWith('/ipfs/bafkq')) {
    try {
      embeddedBytes = decodeIdentityCidV1(value.slice('/ipfs/'.length));
    } catch {
      return { ok: false, reason: 'malformed embedded identity-CIDv1 in IPNS value', ipnsName };
    }
  }

  return {
    ok: true,
    reason: 'ok',
    ipnsName,
    value,
    sequence: cborSeq,
    validity,
    embeddedBytes,
  };
}

/**
 * Discovers DNSLink records (`_dnslink.<domain>`, TXT `dnslink=/ipfs/...` or `/ipns/...`)
 * over standard DNS-over-HTTPS (RFC 8484 JSON API).
 */
export async function discoverDnsLinks(
  domain: string,
  dohEndpoint: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<readonly string[]> {
  const cleanDomain = domain.trim().replace(/^\.+|\.+$/g, '');
  if (!cleanDomain || /[^a-z0-9.-]/i.test(cleanDomain)) {
    throw new Error(`refused: invalid DNSLink domain "${domain}"`);
  }
  const qname = cleanDomain.startsWith('_dnslink.') ? cleanDomain : `_dnslink.${cleanDomain}`;
  const url = `${dohEndpoint.replace(/\?.*$/, '')}?name=${encodeURIComponent(qname)}&type=TXT`;
  const res = await fetchImpl(url, { headers: { Accept: 'application/dns-json' } });
  if (!res.ok) {
    throw new Error(`refused: DoH query failed with HTTP ${res.status}`);
  }
  const parsed = (await res.json()) as { Answer?: Array<{ data?: string }> };
  const links: string[] = [];
  for (const ans of parsed.Answer ?? []) {
    const raw = String(ans.data ?? '').replace(/^"|"$/g, '').trim();
    if (raw.startsWith('dnslink=/ipfs/') || raw.startsWith('dnslink=/ipns/')) {
      links.push(raw.slice('dnslink='.length));
    }
  }
  return links;
}

/**
 * Provable 4-state peer link upgrade machine (`none -> mailbox -> upgrading -> direct`).
 * Enforces the exact 6 legal transitions so a failed direct WebRTC upgrade never disrupts
 * the mailbox fallback and ephemeral addresses are never written into signed records.
 */
const LEGAL_TRANSITIONS: Readonly<Record<PeerLinkState, Readonly<Partial<Record<PeerLinkEvent, PeerLinkState>>>>> = {
  none: {
    'connect-mailbox': 'mailbox',
  },
  mailbox: {
    'begin-upgrade': 'upgrading',
    disconnect: 'none',
  },
  upgrading: {
    'upgrade-confirmed': 'direct',
    'upgrade-failed': 'mailbox',
    disconnect: 'none',
  },
  direct: {
    'direct-lost': 'mailbox',
    disconnect: 'none',
  },
};

export class PeerLinkStateMachine {
  private state: PeerLinkState = 'none';

  getState(): PeerLinkState {
    return this.state;
  }

  transition(event: PeerLinkEvent): PeerLinkState {
    const next = LEGAL_TRANSITIONS[this.state]?.[event];
    if (!next) {
      throw new Error(`refused: illegal peer link transition (${this.state} --${event}--> ?)`);
    }
    this.state = next;
    return this.state;
  }
}
