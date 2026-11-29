/**
 * Verdant Bulk Tier — Arbitrarily-Sized Content-Addressed Block Chunking & Multi-Gateway Verification
 * (`src/engine/verdantBulkTier.ts`)
 *
 * Bridges the 10 KiB IPNS V2 control-plane cap and arbitrarily large payloads (STCH2 shards,
 * 65 MB+ import archives, Blank Frame CARv1 releases, model weights):
 *   - Splits any payload into <= 1 MiB IPFS CIDv1 raw (`bafkrei...`) blocks (standard Bitswap &
 *     Trustless Gateway block size).
 *   - Encodes a deterministic `verdant/bulk-manifest/1` block (`manifestCid`) small enough to
 *     travel inside any `verdant/envelope/2` / IPNS V2 record.
 *   - Reassembles payloads from any list of standard IPFS Trustless Gateways (`GET /ipfs/<cid>?format=raw`),
 *     with optional Delegated Routing V1 (`GET /routing/v1/providers/<cid>`) discovery, verifying
 *     EVERY chunk's CIDv1 SHA-256 and the final reassembled SHA-256 (automatic failover on tampered
 *     or 404 responses, explicit refusal if any chunk cannot be verified).
 */

import { canonicalJson } from './studioGeneratorCatalog';
import {
  computeCidV1Raw,
  packCarV1,
  verifyCidV1RawBytes,
} from './verdantOpenTransport';

export const BULK_MANIFEST_SCHEMA = 'verdant/bulk-manifest/1' as const;
export const DEFAULT_BULK_CHUNK_BYTES = 1024 * 1024; // 1 MiB standard IPFS block cap

export interface BulkBlockRef {
  readonly index: number;
  readonly cid: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface BulkPayloadManifest {
  readonly schema: typeof BULK_MANIFEST_SCHEMA;
  readonly label?: string;
  readonly mediaType?: string;
  readonly chunkSizeBytes: number;
  readonly totalBytes: number;
  readonly totalSha256: string;
  readonly blocks: readonly BulkBlockRef[];
}

export interface ChunkedBulkPayload {
  readonly manifest: BulkPayloadManifest;
  readonly manifestCid: string;
  readonly manifestBytes: Uint8Array;
  readonly blocks: ReadonlyArray<{ readonly cid: string; readonly bytes: Uint8Array }>;
}

const te = new TextEncoder();
const td = new TextDecoder();

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused: WebCrypto SubtleCrypto unavailable');
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = new Uint8Array(await subtle.digest('SHA-256', buf));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Splits arbitrarily sized bytes into <= `chunkSizeBytes` CIDv1 raw (`bafkrei...`) blocks
 * plus one deterministic `verdant/bulk-manifest/1` root block (`manifestCid`).
 */
export async function chunkPayloadToBulkBlocks(
  bytes: Uint8Array,
  options?: {
    readonly chunkSizeBytes?: number;
    readonly label?: string;
    readonly mediaType?: string;
  },
): Promise<ChunkedBulkPayload> {
  const chunkSizeBytes = Math.max(256, Math.min(2 * 1024 * 1024, options?.chunkSizeBytes ?? DEFAULT_BULK_CHUNK_BYTES));
  const totalSha256 = await sha256Hex(bytes);
  const blockRefs: BulkBlockRef[] = [];
  const blocks: Array<{ readonly cid: string; readonly bytes: Uint8Array }> = [];

  if (bytes.byteLength === 0) {
    const empty = new Uint8Array(0);
    const { cid } = await computeCidV1Raw(empty);
    const sha = await sha256Hex(empty);
    blockRefs.push({ index: 0, cid, bytes: 0, sha256: sha });
    blocks.push({ cid, bytes: empty });
  } else {
    let idx = 0;
    for (let off = 0; off < bytes.byteLength; off += chunkSizeBytes) {
      const slice = bytes.slice(off, Math.min(bytes.byteLength, off + chunkSizeBytes));
      const { cid } = await computeCidV1Raw(slice);
      const sha = await sha256Hex(slice);
      blockRefs.push({ index: idx, cid, bytes: slice.byteLength, sha256: sha });
      blocks.push({ cid, bytes: slice });
      idx += 1;
    }
  }

  const manifest: BulkPayloadManifest = {
    schema: BULK_MANIFEST_SCHEMA,
    ...(options?.label ? { label: options.label } : {}),
    ...(options?.mediaType ? { mediaType: options.mediaType } : {}),
    chunkSizeBytes,
    totalBytes: bytes.byteLength,
    totalSha256,
    blocks: blockRefs,
  };
  const manifestBytes = te.encode(canonicalJson(manifest));
  const { cid: manifestCid } = await computeCidV1Raw(manifestBytes);

  return {
    manifest,
    manifestCid,
    manifestBytes,
    blocks,
  };
}

/**
 * Packs a chunked bulk payload (manifest root block + all chunk blocks) into one
 * self-contained CARv1 archive suitable for offline transfer or IPFS gateway import.
 */
export async function packBulkPayloadCarV1(chunked: ChunkedBulkPayload): Promise<{
  readonly rootCid: string;
  readonly carBytes: Uint8Array;
  readonly carSha256: string;
}> {
  const allBlocks = [chunked.manifestBytes, ...chunked.blocks.map((b) => b.bytes)];
  const { rootCids, carBytes } = await packCarV1(allBlocks);
  const carSha256 = await sha256Hex(carBytes);
  return { rootCid: rootCids[0], carBytes, carSha256 };
}

/**
 * Uploads all blocks + manifest block of a `ChunkedBulkPayload` to an open peer's
 * Trustless Gateway (`PUT /ipfs/<cid>`).
 */
export async function publishBulkBlocksToPeer(
  peerBaseUrl: string,
  chunked: ChunkedBulkPayload,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<{ readonly manifestCid: string; readonly uploadedBlocks: number }> {
  const base = peerBaseUrl.replace(/\/+$/, '');
  const toUpload = [...chunked.blocks, { cid: chunked.manifestCid, bytes: chunked.manifestBytes }];
  for (const item of toUpload) {
    const resp = await fetchImpl(`${base}/ipfs/${encodeURIComponent(item.cid)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/vnd.ipld.raw' },
      body: new Uint8Array(item.bytes),
    });
    if (!resp.ok) {
      throw new Error(`refused: peer ${base} rejected block ${item.cid} (HTTP ${resp.status})`);
    }
  }
  return { manifestCid: chunked.manifestCid, uploadedBlocks: toUpload.length };
}

/**
 * Fetches one raw CIDv1 block from a ranked list of standard IPFS Trustless Gateways
 * (`GET /ipfs/<cid>?format=raw`), refusing any gateway that returns corrupted or tampered bytes
 * and failing over automatically to the next gateway.
 */
export async function fetchVerifiedRawBlock(
  cid: string,
  gateways: readonly string[],
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<{ readonly bytes: Uint8Array; readonly servedBy: string; readonly refusedGateways: readonly string[] }> {
  if (gateways.length === 0) {
    throw new Error(`refused: no Trustless Gateways configured for block ${cid}`);
  }
  const refusedGateways: string[] = [];
  for (const gw of gateways) {
    const base = gw.replace(/\/+$/, '');
    try {
      const resp = await fetchImpl(`${base}/ipfs/${encodeURIComponent(cid)}?format=raw`, {
        headers: { Accept: 'application/vnd.ipld.raw' },
      });
      if (!resp.ok) {
        refusedGateways.push(`${base}:HTTP-${resp.status}`);
        continue;
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const valid = await verifyCidV1RawBytes(cid, bytes);
      if (!valid) {
        refusedGateways.push(`${base}:CID-MISMATCH`);
        continue;
      }
      return { bytes, servedBy: base, refusedGateways };
    } catch (err) {
      refusedGateways.push(`${base}:${err instanceof Error ? err.message : 'network-error'}`);
    }
  }
  throw new Error(
    `refused: could not verify block ${cid} from any gateway (${refusedGateways.join(', ')})`,
  );
}

/**
 * Queries Delegated Routing V1 (`GET /routing/v1/providers/<cid>`) on a routing endpoint
 * and extracts any HTTP/HTTPS gateway URLs advertised by providers.
 */
export async function discoverBulkProviders(
  routingBaseUrl: string,
  cid: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<readonly string[]> {
  const base = routingBaseUrl.replace(/\/+$/, '');
  const resp = await fetchImpl(`${base}/routing/v1/providers/${encodeURIComponent(cid)}`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) return [];
  const doc = (await resp.json()) as {
    Providers?: Array<{ Addrs?: string[]; Protocols?: string[] }>;
  };
  const urls: string[] = [];
  for (const p of doc.Providers ?? []) {
    for (const addr of p.Addrs ?? []) {
      const dnsMatch = /^\/dns4\/([^/]+)\/tcp\/(\d+)\/(https?)$/.exec(addr);
      if (dnsMatch) {
        const [, host, port, proto] = dnsMatch;
        const defaultPort = (proto === 'https' && port === '443') || (proto === 'http' && port === '80');
        urls.push(`${proto}://${host}${defaultPort ? '' : `:${port}`}`);
        continue;
      }
      const ipMatch = /^\/ip4\/([^/]+)\/tcp\/(\d+)\/(https?)$/.exec(addr);
      if (ipMatch) {
        const [, ip, port, proto] = ipMatch;
        urls.push(`${proto}://${ip}:${port}`);
      }
    }
  }
  return Array.from(new Set(urls));
}

/**
 * Downloads, cryptographically verifies every chunk, and reassembles an arbitrarily sized
 * bulk payload addressed by `manifestCid` across one or more Trustless Gateways.
 */
export async function fetchAndVerifyBulkPayload(params: {
  readonly manifestCid: string;
  readonly gateways: readonly string[];
  readonly expectedTotalSha256?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<{
  readonly manifest: BulkPayloadManifest;
  readonly bytes: Uint8Array;
  readonly blocksVerified: number;
  readonly gatewaysUsed: readonly string[];
  readonly refusedAttempts: readonly string[];
}> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const refusedAttempts: string[] = [];
  const gatewaysUsed = new Set<string>();

  const manRes = await fetchVerifiedRawBlock(params.manifestCid, params.gateways, fetchImpl);
  gatewaysUsed.add(manRes.servedBy);
  refusedAttempts.push(...manRes.refusedGateways);

  const manifest = JSON.parse(td.decode(manRes.bytes)) as BulkPayloadManifest;
  if (manifest.schema !== BULK_MANIFEST_SCHEMA || !Array.isArray(manifest.blocks)) {
    throw new Error(`refused: invalid bulk manifest schema "${String(manifest.schema)}"`);
  }
  if (params.expectedTotalSha256 && manifest.totalSha256 !== params.expectedTotalSha256) {
    throw new Error(
      `refused: manifest totalSha256 mismatch (${manifest.totalSha256} != ${params.expectedTotalSha256})`,
    );
  }

  const out = new Uint8Array(manifest.totalBytes);
  let cursor = 0;
  for (const ref of manifest.blocks) {
    const blkRes = await fetchVerifiedRawBlock(ref.cid, params.gateways, fetchImpl);
    gatewaysUsed.add(blkRes.servedBy);
    refusedAttempts.push(...blkRes.refusedGateways);
    if (blkRes.bytes.byteLength !== ref.bytes) {
      throw new Error(`refused: chunk ${ref.index} length mismatch (${blkRes.bytes.byteLength} != ${ref.bytes})`);
    }
    if (cursor + blkRes.bytes.byteLength > out.byteLength) {
      throw new Error('refused: chunk stream exceeds manifest totalBytes');
    }
    out.set(blkRes.bytes, cursor);
    cursor += blkRes.bytes.byteLength;
  }

  if (cursor !== manifest.totalBytes) {
    throw new Error(`refused: truncated bulk payload (${cursor} != ${manifest.totalBytes})`);
  }
  const actualTotalSha = await sha256Hex(out);
  if (actualTotalSha !== manifest.totalSha256) {
    throw new Error(`refused: reassembled bulk payload SHA-256 mismatch (${actualTotalSha} != ${manifest.totalSha256})`);
  }

  return {
    manifest,
    bytes: out,
    blocksVerified: manifest.blocks.length,
    gatewaysUsed: Array.from(gatewaysUsed),
    refusedAttempts,
  };
}
