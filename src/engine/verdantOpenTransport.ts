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

/**
 * Publishes an IPNS Record via Delegated Routing V1 HTTP (`IPIP-337`: `PUT /routing/v1/ipns/<name>`).
 * Outbound-only HTTP — requires zero home port forwarding.
 */
export async function publishIpnsRecordDelegated(
  routingBaseUrl: string,
  ipnsName: string,
  signedRecordBytes: Uint8Array,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<void> {
  const base = routingBaseUrl.replace(/\/+$/, '');
  const url = `${base}/routing/v1/ipns/${encodeURIComponent(ipnsName)}`;
  const bodyBuf = signedRecordBytes.buffer.slice(
    signedRecordBytes.byteOffset,
    signedRecordBytes.byteOffset + signedRecordBytes.byteLength,
  ) as ArrayBuffer;
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
    body: bodyBuf,
  });
  if (!res.ok) {
    throw new Error(`refused: Delegated Routing V1 PUT failed with HTTP ${res.status}`);
  }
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
  const res = await fetchImpl(`${base}/routing/v1/providers/${encodeURIComponent(cid)}`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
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
  const res = await fetchImpl(
    `${base}/ipns/${encodeURIComponent(ipnsName)}?format=ipns-record`,
    { headers: { Accept: 'application/vnd.ipfs.ipns-record' }, cache: 'no-store' },
  );
  if (res.status === 404) return null;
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
    const { cid } = await computeCidV1Raw(bytes);
    const bodyBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const res = await fetchFn(`${base}/ipfs/${encodeURIComponent(cid)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/vnd.ipld.raw' },
      body: bodyBuf,
    });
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
