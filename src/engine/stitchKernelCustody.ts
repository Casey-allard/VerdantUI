/**
 * VerdantUI Stitch Kernel Custody, Byte-Exact STCH2_RS Codec, WebRTC Peer Exchange,
 * & Sovereign `prism:<id>` Signed Input Journals (`src/engine/stitchKernelCustody.ts`)
 *
 * Byte-for-byte wire compatibility with:
 *   - `afflom/verdant-engine` (`VE-82`, `VE-83`, `VE-84`):
 *       • `STCH2_RS` 80-byte binary header + GF(2^8) `0x11d` systematic Cauchy Reed-Solomon
 *       • `verdant/git-history-pin/2` named strictly `stitch://verdant/<name>` with write-only `mirrors`
 *       • OPFS custody under `verdant-kernel-v1/<capsuleKappa>/{pin.json, shard-<i>.stch}`
 *       • WebRTC DataChannel `verdant-kernel-v1` (<= 16 KiB RFC 8831 §6.6 chunks + `ResourceAdmission`)
 *   - `afflom/verdant-studio` (`Studio.Instance`, `Studio.Agent.Contributor`, `VE-24`):
 *       • Sovereign `prism:<id>` ECDSA P-256 keypair identity + `SignedJournalBatch`
 *       • Same-`prism:<id>` sync gated by Lean-proved `verdant-ui.holo` (`VerdantUI.Instance`)
 *
 * Zero external dependencies — built purely on WebCrypto (`crypto.subtle`), OPFS, and standard JS.
 */

import type { VerdantHoloHost } from '../host/verdantHoloHost';

const te = new TextEncoder();
const td = new TextDecoder();

export const KERNEL_PIN_SPEC = 'verdant/git-history-pin/2' as const;
export const KERNEL_CHANNEL_LABEL = 'verdant-kernel-v1' as const;
export const KERNEL_CHUNK_BYTES = 16 * 1024;
export const STCH2_MAGIC = 'STCH2_RS' as const;
export const STCH2_HEADER_BYTES = 80;
export const OPFS_KERNEL_ROOT = 'verdant-kernel-v1' as const;

const KERNEL_SEND_HIGH_BYTES = 1024 * 1024;
const KERNEL_SEND_LOW_BYTES = 256 * 1024;
const KERNEL_IDLE_MS = 60_000;
const GF256_POLY_LOW = 0x1d; // x^8 + x^4 + x^3 + x^2 + 1 (0x11d), exact match to verdant-engine
const HEX64_RE = /^[0-9a-f]{64}$/;
const VERDANT_PIN_NAME_RE = /^stitch:\/\/verdant\/[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/;
const SHARD_FILE_RE = /^shard-\d+\.stch$/;

export const STITCH_BUDGET_DEFAULTS = Object.freeze({
  requests: 4096,
  transferBytes: 16 * 1024 * 1024,
  storageBytes: 16 * 1024 * 1024,
  computeSteps: 1_000_000,
});

// ---------------------------------------------------------------------------
// Hex, Constant-Time Equality, and SHA-256 (Browser + Node 22 WebCrypto)
// ---------------------------------------------------------------------------

export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) {
    throw new Error('refused: invalid hex string');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesEq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('refused: WebCrypto SubtleCrypto unavailable for STCH2 verification');
  }
  // Zero-copy view when backed by a standard ArrayBuffer (avoids 45+ MiB copies per shard);
  // only copy when backed by a SharedArrayBuffer which SubtleCrypto rejects.
  if (bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Uint8Array(await subtle.digest('SHA-256', copy));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(await sha256Bytes(bytes));
}

// ---------------------------------------------------------------------------
// GF(2^8) Systematic k-of-n Cauchy Reed-Solomon Codec (`STCH2_RS`)
// Byte-identical to `afflom/verdant-engine/crates/verdant-core/src/network.rs`
// ---------------------------------------------------------------------------

export function gf256Mul(aIn: number, bIn: number): number {
  let a = aIn & 0xff;
  let b = bIn & 0xff;
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if ((b & 1) !== 0) p ^= a;
    const carry = (a & 0x80) !== 0;
    a = (a << 1) & 0xff;
    if (carry) a ^= GF256_POLY_LOW;
    b >>= 1;
  }
  return p;
}

function gf256Pow(baseIn: number, expIn: number): number {
  let base = baseIn & 0xff;
  let exp = expIn;
  let acc = 1;
  while (exp > 0) {
    if ((exp & 1) !== 0) acc = gf256Mul(acc, base);
    base = gf256Mul(base, base);
    exp >>= 1;
  }
  return acc;
}

export function gf256Inv(a: number): number {
  const v = a & 0xff;
  return v === 0 ? 0 : gf256Pow(v, 254);
}

export function cauchyParityCoeff(parityRow: number, dataCol: number, k: number): number {
  const x = (k + parityRow) & 0xff;
  return gf256Inv(x ^ (dataCol & 0xff));
}

function invertGf256Matrix(matIn: number[][]): number[][] {
  const k = matIn.length;
  const mat = matIn.map((row) => row.slice());
  const inv = Array.from({ length: k }, (_, i) => {
    const row = new Array<number>(k).fill(0);
    row[i] = 1;
    return row;
  });

  for (let col = 0; col < k; col++) {
    let pivot = col;
    while (pivot < k && mat[pivot][col] === 0) pivot++;
    if (pivot === k) {
      throw new Error('refused: singular GF(2^8) Reed-Solomon decoding matrix');
    }
    if (pivot !== col) {
      [mat[col], mat[pivot]] = [mat[pivot], mat[col]];
      [inv[col], inv[pivot]] = [inv[pivot], inv[col]];
    }
    const invDiag = gf256Inv(mat[col][col]);
    for (let j = 0; j < k; j++) {
      mat[col][j] = gf256Mul(mat[col][j], invDiag);
      inv[col][j] = gf256Mul(inv[col][j], invDiag);
    }
    for (let row = 0; row < k; row++) {
      if (row === col) continue;
      const factor = mat[row][col];
      if (factor !== 0) {
        for (let j = 0; j < k; j++) {
          mat[row][j] ^= gf256Mul(factor, mat[col][j]);
          inv[row][j] ^= gf256Mul(factor, inv[col][j]);
        }
      }
    }
  }
  return inv;
}

export interface Stch2Shard {
  readonly k: number;
  readonly n: number;
  readonly index: number;
  readonly originalByteLen: number;
  readonly manifestRootHex: string;
  readonly payloadRootHex: string;
  readonly rawBytes: Uint8Array;
}

export async function shardStch2KofN(
  capsuleBytes: Uint8Array,
  k = 4,
  n = 8,
): Promise<readonly Stch2Shard[]> {
  if (!Number.isInteger(k) || !Number.isInteger(n) || k < 1 || k > 32 || n < k || n > 64) {
    throw new Error(`refused: invalid STCH2 geometry k=${k} n=${n}`);
  }
  const originalByteLen = capsuleBytes.byteLength;
  if (originalByteLen < 1 || originalByteLen >= 2 ** 32) {
    throw new Error(`refused: STCH2 capsule length out of range (${originalByteLen})`);
  }

  const manifestRoot = await sha256Bytes(capsuleBytes);
  const manifestRootHex = toHex(manifestRoot);
  const shardPayloadLen = Math.ceil(originalByteLen / k);
  const magicBytes = te.encode(STCH2_MAGIC);

  // Build systematic data shard payloads 0..k-1 (zero-padded to shardPayloadLen).
  const dataPayloads: Uint8Array[] = [];
  for (let i = 0; i < k; i++) {
    const buf = new Uint8Array(shardPayloadLen);
    const start = i * shardPayloadLen;
    if (start < originalByteLen) {
      const end = Math.min(originalByteLen, start + shardPayloadLen);
      buf.set(capsuleBytes.subarray(start, end), 0);
    }
    dataPayloads.push(buf);
  }

  const shards: Stch2Shard[] = [];
  for (let index = 0; index < n; index++) {
    let payload: Uint8Array;
    if (index < k) {
      payload = dataPayloads[index];
    } else {
      const parityRow = index - k;
      payload = new Uint8Array(shardPayloadLen);
      for (let col = 0; col < k; col++) {
        const coeff = cauchyParityCoeff(parityRow, col, k);
        const src = dataPayloads[col];
        for (let b = 0; b < shardPayloadLen; b++) {
          payload[b] ^= gf256Mul(coeff, src[b]);
        }
      }
    }

    const payloadRoot = await sha256Bytes(payload);
    const rawBytes = new Uint8Array(STCH2_HEADER_BYTES + shardPayloadLen);
    rawBytes.set(magicBytes, 0);
    rawBytes[8] = k;
    rawBytes[9] = n;
    rawBytes[10] = index;
    rawBytes[11] = 0;
    new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength).setUint32(
      12,
      originalByteLen,
      true,
    );
    rawBytes.set(manifestRoot, 16);
    rawBytes.set(payloadRoot, 48);
    rawBytes.set(payload, STCH2_HEADER_BYTES);

    shards.push({
      k,
      n,
      index,
      originalByteLen,
      manifestRootHex,
      payloadRootHex: toHex(payloadRoot),
      rawBytes,
    });
  }

  return shards;
}

export async function verifyStch2Shard(
  rawBytesInput: Uint8Array,
  expectedManifestRootHex: string | null = null,
): Promise<Stch2Shard> {
  const u8 = rawBytesInput instanceof Uint8Array ? rawBytesInput : new Uint8Array(rawBytesInput);
  if (u8.byteLength <= STCH2_HEADER_BYTES || td.decode(u8.subarray(0, 8)) !== STCH2_MAGIC) {
    throw new Error('refused: invalid STCH2 shard header');
  }
  const k = u8[8];
  const n = u8[9];
  const index = u8[10];
  const originalByteLen = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(12, true);
  const manifestRoot = u8.subarray(16, 48);
  const payloadRoot = u8.subarray(48, 80);
  const payload = u8.subarray(STCH2_HEADER_BYTES);

  if (k < 1 || k > 32 || n < k || n > 64 || index >= n) {
    throw new Error(`refused: invalid STCH2 shard geometry k=${k} n=${n} index=${index}`);
  }
  const expectedPayloadLen = Math.ceil(originalByteLen / k);
  if (originalByteLen < 1 || payload.byteLength !== expectedPayloadLen) {
    throw new Error(`refused: STCH2 shard ${index} payload length mismatch`);
  }
  const digest = await sha256Bytes(payload);
  if (!bytesEq(digest, payloadRoot)) {
    throw new Error(`refused: STCH2 shard ${index} payload SHA-256 mismatch`);
  }
  const manifestRootHex = toHex(manifestRoot);
  if (expectedManifestRootHex && manifestRootHex !== expectedManifestRootHex.toLowerCase()) {
    throw new Error(`refused: STCH2 shard ${index} manifestRoot mismatch`);
  }
  return {
    k,
    n,
    index,
    originalByteLen,
    manifestRootHex,
    payloadRootHex: toHex(payloadRoot),
    rawBytes: u8,
  };
}

export async function recoverStch2KofN(
  rawShards: readonly Uint8Array[],
  expectedManifestRootHex: string | null = null,
): Promise<{
  readonly capsuleBytes: Uint8Array;
  readonly manifestRootHex: string;
  readonly k: number;
  readonly n: number;
}> {
  if (rawShards.length === 0) {
    throw new Error('refused: no STCH2 shards supplied for recovery');
  }
  // Verified-shard selection: each shard is checked on its own, and a shard that fails its integrity
  // check or disagrees with the expected capsule is skipped, never fatal, so any k verified shards
  // (data or parity, in any combination) rebuild the capsule.
  const expected = expectedManifestRootHex ? expectedManifestRootHex.toLowerCase() : null;
  const verified: Stch2Shard[] = [];
  const seenIndices = new Set<number>();
  const skipped: string[] = [];
  let first: Stch2Shard | null = null;

  for (const raw of rawShards) {
    let s: Stch2Shard;
    try {
      s = await verifyStch2Shard(raw, expected ?? first?.manifestRootHex ?? null);
    } catch (err) {
      skipped.push(err instanceof Error ? err.message : String(err));
      continue;
    }
    if (!first) {
      first = s;
    } else if (
      s.k !== first.k ||
      s.n !== first.n ||
      s.originalByteLen !== first.originalByteLen
    ) {
      skipped.push(`refused: incompatible STCH2 shard ${s.index}`);
      continue;
    }
    if (!seenIndices.has(s.index)) {
      seenIndices.add(s.index);
      verified.push(s);
    }
  }

  if (!first || verified.length < first.k) {
    throw new Error(
      `refused: insufficient STCH2 shards (${verified.length}/${first?.k ?? 1} required)` +
        (skipped.length ? `; skipped ${skipped.length}: ${skipped[0]}` : ''),
    );
  }

  const chosen = verified.slice(0, first.k);
  const k = first.k;
  const payloadLen = chosen[0].rawBytes.byteLength - STCH2_HEADER_BYTES;

  // Build k x k encoding submatrix for chosen shard indices.
  const encMatrix: number[][] = chosen.map((s) => {
    if (s.index < k) {
      const row = new Array<number>(k).fill(0);
      row[s.index] = 1;
      return row;
    }
    const parityRow = s.index - k;
    return Array.from({ length: k }, (_, col) => cauchyParityCoeff(parityRow, col, k));
  });

  const decMatrix = invertGf256Matrix(encMatrix);
  const recovered = new Uint8Array(k * payloadLen);

  for (let dataIdx = 0; dataIdx < k; dataIdx++) {
    const destOffset = dataIdx * payloadLen;
    const decRow = decMatrix[dataIdx];
    for (let srcIdx = 0; srcIdx < k; srcIdx++) {
      const coeff = decRow[srcIdx];
      if (coeff === 0) continue;
      const srcPayload = chosen[srcIdx].rawBytes.subarray(STCH2_HEADER_BYTES);
      for (let b = 0; b < payloadLen; b++) {
        recovered[destOffset + b] ^= gf256Mul(coeff, srcPayload[b]);
      }
    }
  }

  const capsuleBytes = recovered.subarray(0, first.originalByteLen);
  const actualHex = await sha256Hex(capsuleBytes);
  if (actualHex !== first.manifestRootHex) {
    throw new Error(
      `refused: recovered STCH2 capsule SHA-256 ${actualHex} != manifestRoot ${first.manifestRootHex}`,
    );
  }

  return {
    capsuleBytes: new Uint8Array(capsuleBytes),
    manifestRootHex: actualHex,
    k: first.k,
    n: first.n,
  };
}

// ---------------------------------------------------------------------------
// `verdant/git-history-pin/2` & Service Prism Pins (`VE-82` / `VE-84`)
// ---------------------------------------------------------------------------

export interface VerdantHistoryPinV2 {
  readonly spec: typeof KERNEL_PIN_SPEC;
  readonly name: string;
  readonly capsuleKappa: string;
  readonly capsuleByteLen: number;
  readonly dataShardsK: number;
  readonly totalShardsN: number;
  readonly mirrors?: readonly string[];
  readonly shardFiles?: readonly string[];
  readonly kernel?: KernelRecord;
  /** Forge branch metadata carried by the pin; preserved so a receiver can open refs/heads/main. */
  readonly head?: string;
  readonly refs?: Readonly<Record<string, string>>;
  readonly closure?: unknown;
}

// ---------------------------------------------------------------------------
// VE-85 Keyless Kernel Admission (`VS-279..VS-287`, `REQ-KERNEL-MAINTAINER`)
// Byte-exact semantic parity with `afflom/verdant-engine/crates/verdant-core/src/kernel.rs`
// ---------------------------------------------------------------------------

export const KERNEL_MAINTAINER = 'observer' as const;
export const KERNEL_VERDICT_PASSED = 'passed' as const;
const REQ_KERNEL_MAINTAINER = '(REQ-KERNEL-MAINTAINER)';

export interface KernelCheck {
  readonly name: string;
  readonly kappa: string;
  readonly verdict: string;
}

export interface KernelVerification {
  readonly verifier: string;
  readonly verdict: string;
  readonly checks: readonly KernelCheck[];
}

export interface KernelRecord {
  readonly kappa: string;
  readonly genesisKappa: string;
  readonly parent: string | null;
  readonly verification: KernelVerification;
  readonly maintainer: string;
  readonly signature?: string;
}

export function kernelVerificationPassed(v: KernelVerification | undefined | null): boolean {
  return Boolean(
    v &&
      v.verdict === KERNEL_VERDICT_PASSED &&
      Array.isArray(v.checks) &&
      v.checks.length > 0 &&
      v.checks.every((c) => c.verdict === KERNEL_VERDICT_PASSED),
  );
}

export function createSelfVerifiedKernelRecord(params: {
  readonly kappa: string;
  readonly genesisKappa?: string;
  readonly parent?: string | null;
  readonly verifier?: string;
  readonly checks: readonly KernelCheck[];
}): KernelRecord {
  const passed =
    params.checks.length > 0 && params.checks.every((c) => c.verdict === KERNEL_VERDICT_PASSED);
  return {
    kappa: params.kappa,
    genesisKappa: params.genesisKappa ?? params.kappa,
    parent: params.parent ?? null,
    verification: {
      verifier: params.verifier ?? params.kappa,
      verdict: passed ? KERNEL_VERDICT_PASSED : 'failed',
      checks: params.checks,
    },
    maintainer: KERNEL_MAINTAINER,
  };
}

export function checkKeylessKernelRecord(
  record: KernelRecord | undefined | null,
  expectedCapsuleKappa: string,
): { readonly ok: boolean; readonly refused: boolean; readonly reason: string } {
  if (!record) {
    return { ok: false, refused: true, reason: 'refused: keyless release pin carries no kernel record' };
  }
  if (record.signature !== undefined && record.signature !== null) {
    return {
      ok: false,
      refused: true,
      reason: `refused: kernel ${record.kappa} carries a key signature, but the kernel is keyless ${REQ_KERNEL_MAINTAINER}`,
    };
  }
  if (record.maintainer !== KERNEL_MAINTAINER) {
    return {
      ok: false,
      refused: true,
      reason: `refused: kernel ${record.kappa} names the maintainer ${record.maintainer}, but the kernel's only maintainer is the Verdant Observer ${REQ_KERNEL_MAINTAINER}`,
    };
  }
  if (record.kappa !== expectedCapsuleKappa) {
    return {
      ok: false,
      refused: true,
      reason: `refused: kernel record ${record.kappa} does not match pinned capsule ${expectedCapsuleKappa}`,
    };
  }
  if (!kernelVerificationPassed(record.verification)) {
    return {
      ok: false,
      refused: true,
      reason: `refused: the Observer's checks did not pass on kernel ${record.kappa}`,
    };
  }
  return { ok: true, refused: false, reason: 'ok\tkernel' };
}

export interface KernelCatalog {
  genesis(): string | null;
  head(): string | null;
  lineage(): readonly string[];
  admit(record: KernelRecord): { readonly ok: boolean; readonly refused: boolean; readonly message: string };
}

export function createKernelCatalog(initialLineage: readonly string[] = []): KernelCatalog {
  const chain = [...initialLineage];
  return {
    genesis: () => (chain.length > 0 ? chain[0] : null),
    head: () => (chain.length > 0 ? chain[chain.length - 1] : null),
    lineage: () => [...chain],
    admit(r: KernelRecord) {
      const c = r.kappa;
      if (r.signature !== undefined && r.signature !== null) {
        return {
          ok: false,
          refused: true,
          message: `refused: kernel ${c} carries a key signature, but the kernel is keyless: no key can sign for it, and only the Observer's own verification admits it ${REQ_KERNEL_MAINTAINER}`,
        };
      }
      if (r.maintainer !== KERNEL_MAINTAINER) {
        return {
          ok: false,
          refused: true,
          message: `refused: kernel ${c} names the maintainer ${r.maintainer}, but the kernel's only maintainer is the Verdant Observer ${REQ_KERNEL_MAINTAINER}`,
        };
      }
      if (!kernelVerificationPassed(r.verification)) {
        return {
          ok: false,
          refused: true,
          message: `refused: the Observer's checks did not pass on kernel ${c}, so it is not admitted`,
        };
      }
      const v = r.verification.verifier;
      if (r.parent === null || r.parent === undefined) {
        if (chain.length > 0) {
          const head = chain[chain.length - 1];
          return {
            ok: false,
            refused: true,
            message: `refused: kernel ${c} names no parent, but the kernel's genesis is already made and the current kernel is ${head}`,
          };
        }
        if (v !== c || r.genesisKappa !== c) {
          return {
            ok: false,
            refused: true,
            message: `refused: the genesis kernel ${c} was verified by ${v}, not by its own Observer`,
          };
        }
        chain.push(c);
        return {
          ok: true,
          refused: false,
          message: `admitted: kernel ${c} is the kernel's genesis, verified by its own Observer with no key ${REQ_KERNEL_MAINTAINER}`,
        };
      }
      const genesis = chain.length > 0 ? chain[0] : null;
      if (!chain.includes(r.parent) || genesis !== r.genesisKappa) {
        return {
          ok: false,
          refused: true,
          message: `refused: the lineage of kernel ${c} does not reach the kernel's genesis (W3C PROV-O wasDerivedFrom)`,
        };
      }
      const head = chain[chain.length - 1];
      if (r.parent !== head) {
        return {
          ok: false,
          refused: true,
          message: `refused: kernel ${c} derives from ${r.parent}, not from the current kernel ${head}`,
        };
      }
      if (v !== head) {
        return {
          ok: false,
          refused: true,
          message: `refused: kernel ${c} was verified by ${v}, not by the Observer of the current kernel ${head}, and no verifier outside the kernel admits a kernel`,
        };
      }
      chain.push(c);
      return {
        ok: true,
        refused: false,
        message: `admitted: kernel ${c} follows ${head}, verified by the Observer of ${head} with no key ${REQ_KERNEL_MAINTAINER}`,
      };
    },
  };
}

export interface ServicePrismPin {
  readonly name: string;
  readonly capsuleKappa: string;
  readonly capsuleByteLen: number;
  readonly dataShardsK: number;
  readonly totalShardsN: number;
  readonly shardFiles: readonly string[];
}

export function parseKernelPin(input: string | Record<string, unknown>): VerdantHistoryPinV2 {
  const pin = (typeof input === 'string' ? JSON.parse(input) : input) as Record<string, unknown>;
  if (pin?.spec !== KERNEL_PIN_SPEC) {
    throw new Error(`refused: expected ${KERNEL_PIN_SPEC} pin document`);
  }
  const name = String(pin.name ?? '');
  if (!VERDANT_PIN_NAME_RE.test(name)) {
    throw new Error('refused: pin name must be stitch://verdant/<name>');
  }
  const capsuleKappa = String(pin.capsuleKappa ?? '').toLowerCase();
  if (!HEX64_RE.test(capsuleKappa)) {
    throw new Error('refused: pin capsuleKappa must be a 64-char SHA-256 hex digest');
  }
  const dataShardsK = Number(pin.dataShardsK);
  const totalShardsN = Number(pin.totalShardsN);
  const capsuleByteLen = Number(pin.capsuleByteLen);
  if (
    !Number.isInteger(dataShardsK) ||
    !Number.isInteger(totalShardsN) ||
    dataShardsK < 1 ||
    dataShardsK > 32 ||
    totalShardsN < dataShardsK ||
    totalShardsN > 64
  ) {
    throw new Error(`refused: invalid pin geometry k=${dataShardsK} n=${totalShardsN}`);
  }
  if (!Number.isInteger(capsuleByteLen) || capsuleByteLen < 1 || capsuleByteLen >= 2 ** 32) {
    throw new Error('refused: pin capsuleByteLen must be in [1, 2^32 - 1]');
  }
  const mirrors = Array.isArray(pin.mirrors) ? pin.mirrors.map(String) : undefined;
  const shardFiles = Array.isArray(pin.shardFiles) ? pin.shardFiles.map(String) : undefined;
  const kernel =
    pin.kernel && typeof pin.kernel === 'object' ? (pin.kernel as KernelRecord) : undefined;
  // Branch metadata is kept, never silently dropped (Codex evt-b4833cf86fd5); malformed is refused.
  let head: string | undefined;
  if (pin.head !== undefined) {
    if (typeof pin.head !== 'string' || !pin.head.startsWith('refs/')) throw new Error('refused: pin head must be a refs/ name');
    head = pin.head;
  }
  let refs: Record<string, string> | undefined;
  if (pin.refs !== undefined) {
    if (!pin.refs || typeof pin.refs !== 'object' || Array.isArray(pin.refs)) throw new Error('refused: pin refs must be an object');
    refs = {};
    for (const [ref, oid] of Object.entries(pin.refs as Record<string, unknown>)) {
      if (!ref.startsWith('refs/') || typeof oid !== 'string' || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(oid)) {
        throw new Error(`refused: pin ref ${ref} is malformed`);
      }
      refs[ref] = oid;
    }
  }
  const closure = pin.closure;
  return {
    spec: KERNEL_PIN_SPEC,
    name,
    capsuleKappa,
    capsuleByteLen,
    dataShardsK,
    totalShardsN,
    ...(mirrors ? { mirrors } : {}),
    ...(shardFiles ? { shardFiles } : {}),
    ...(kernel ? { kernel } : {}),
    ...(head ? { head } : {}),
    ...(refs ? { refs } : {}),
    ...(closure !== undefined ? { closure } : {}),
  };
}

export function kernelShardByteLen(pin: Pick<VerdantHistoryPinV2, 'capsuleByteLen' | 'dataShardsK'>): number {
  return STCH2_HEADER_BYTES + Math.ceil(pin.capsuleByteLen / pin.dataShardsK);
}

export async function verifyKernelShard(
  pin: VerdantHistoryPinV2,
  rawBytes: Uint8Array,
): Promise<Stch2Shard> {
  const s = await verifyStch2Shard(rawBytes, pin.capsuleKappa);
  if (
    s.k !== pin.dataShardsK ||
    s.n !== pin.totalShardsN ||
    s.originalByteLen !== pin.capsuleByteLen ||
    s.rawBytes.byteLength !== kernelShardByteLen(pin)
  ) {
    throw new Error(`refused: shard ${s.index} geometry or length differs from pin`);
  }
  return s;
}

export async function verifyCapsuleFromDataShards(
  pin: VerdantHistoryPinV2,
  shardsByIndex: ReadonlyMap<number, Uint8Array>,
): Promise<{ readonly checked: boolean; readonly capsuleKappa?: string; readonly reason?: string }> {
  const capsule = new Uint8Array(pin.capsuleByteLen);
  for (let i = 0, at = 0; at < capsule.byteLength; i++) {
    const raw = i < pin.dataShardsK ? shardsByIndex.get(i) : undefined;
    if (!raw) return { checked: false, reason: `data shard ${i} not held` };
    const part = raw.subarray(STCH2_HEADER_BYTES, STCH2_HEADER_BYTES + capsule.byteLength - at);
    capsule.set(part, at);
    at += part.byteLength;
  }
  const digest = await sha256Hex(capsule);
  if (digest !== pin.capsuleKappa) {
    throw new Error(`refused: capsule SHA-256 ${digest} != pinned ${pin.capsuleKappa}`);
  }
  return { checked: true, capsuleKappa: digest };
}

// ---------------------------------------------------------------------------
// ResourceAdmission Budget Ledger & OPFS Custody Store (`VE-83`)
// ---------------------------------------------------------------------------

export interface ResourceAdmissionBudget {
  readonly limits: {
    readonly requests: number;
    readonly transferBytes: number;
    readonly storageBytes: number;
    readonly computeSteps: number;
  };
  setLimits(
    overrides: Partial<{
      requests: number;
      transferBytes: number;
      storageBytes: number;
      computeSteps: number;
    }>,
  ): void;
  reserve(cost: {
    readonly requests?: number;
    readonly transferBytes?: number;
    readonly storageBytes?: number;
    readonly computeSteps?: number;
  }): { requests: number; transferBytes: number; storageBytes: number; computeSteps: number };
  stats(): {
    readonly limits: { requests: number; transferBytes: number; storageBytes: number; computeSteps: number };
    readonly used: { requests: number; transferBytes: number; storageBytes: number; computeSteps: number };
    readonly refusedCount: number;
  };
}

export function createResourceAdmissionLedger(
  overrides: Partial<{
    requests: number;
    transferBytes: number;
    storageBytes: number;
    computeSteps: number;
  }> = {},
): ResourceAdmissionBudget {
  const limits = {
    requests: overrides.requests ?? STITCH_BUDGET_DEFAULTS.requests,
    transferBytes: overrides.transferBytes ?? STITCH_BUDGET_DEFAULTS.transferBytes,
    storageBytes: overrides.storageBytes ?? STITCH_BUDGET_DEFAULTS.storageBytes,
    computeSteps: overrides.computeSteps ?? STITCH_BUDGET_DEFAULTS.computeSteps,
  };
  const used = { requests: 0, transferBytes: 0, storageBytes: 0, computeSteps: 0 };
  let refusedCount = 0;

  return {
    limits,
    setLimits(next) {
      if (typeof next.requests === 'number' && Number.isFinite(next.requests) && next.requests > 0) {
        limits.requests = Math.floor(next.requests);
      }
      if (
        typeof next.transferBytes === 'number' &&
        Number.isFinite(next.transferBytes) &&
        next.transferBytes > 0
      ) {
        limits.transferBytes = Math.floor(next.transferBytes);
      }
      if (
        typeof next.storageBytes === 'number' &&
        Number.isFinite(next.storageBytes) &&
        next.storageBytes > 0
      ) {
        limits.storageBytes = Math.floor(next.storageBytes);
      }
      if (
        typeof next.computeSteps === 'number' &&
        Number.isFinite(next.computeSteps) &&
        next.computeSteps > 0
      ) {
        limits.computeSteps = Math.floor(next.computeSteps);
      }
    },
    reserve(cost = {}) {
      const req = Math.max(0, Number(cost.requests ?? 0));
      const tx = Math.max(0, Number(cost.transferBytes ?? 0));
      const st = Math.max(0, Number(cost.storageBytes ?? 0));
      const cp = Math.max(0, Number(cost.computeSteps ?? 0));
      if (
        used.requests + req > limits.requests ||
        used.transferBytes + tx > limits.transferBytes ||
        used.storageBytes + st > limits.storageBytes ||
        used.computeSteps + cp > limits.computeSteps
      ) {
        refusedCount++;
        throw new Error('refused: ResourceAdmission ceiling exceeded');
      }
      used.requests += req;
      used.transferBytes += tx;
      used.storageBytes += st;
      used.computeSteps += cp;
      return { ...used };
    },
    stats() {
      return { limits: { ...limits }, used: { ...used }, refusedCount };
    },
  };
}

export interface KernelShardStore {
  write(kappa: string, name: string, bytes: Uint8Array): Promise<void>;
  read(kappa: string, name: string): Promise<Uint8Array | null>;
  list(): Promise<readonly { readonly kappa: string; readonly names: readonly string[] }[]>;
}

export function createMemoryKernelStore(): KernelShardStore {
  const memory = new Map<string, Uint8Array>();
  return {
    async write(kappa, name, bytes) {
      memory.set(`${kappa}/${name}`, new Uint8Array(bytes));
    },
    async read(kappa, name) {
      const found = memory.get(`${kappa}/${name}`);
      return found ? new Uint8Array(found) : null;
    },
    async list() {
      const byKappa = new Map<string, string[]>();
      for (const key of memory.keys()) {
        const slash = key.indexOf('/');
        const kappa = key.slice(0, slash);
        const name = key.slice(slash + 1);
        const arr = byKappa.get(kappa) ?? [];
        arr.push(name);
        byKappa.set(kappa, arr);
      }
      return Array.from(byKappa.entries()).map(([kappa, names]) => ({ kappa, names }));
    },
  };
}

export function createOpfsKernelStore(storage = globalThis.navigator?.storage): KernelShardStore {
  if (!storage || typeof storage.getDirectory !== 'function') {
    return createMemoryKernelStore();
  }
  const dirFor = async (kappa: string, create: boolean) => {
    const root = await storage.getDirectory();
    const base = await root.getDirectoryHandle(OPFS_KERNEL_ROOT, { create });
    return base.getDirectoryHandle(kappa, { create });
  };
  return {
    async write(kappa, name, bytes) {
      const dir = await dirFor(kappa, true);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      if (bytes.buffer instanceof ArrayBuffer) {
        await w.write(bytes as Uint8Array<ArrayBuffer>);
      } else {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        await w.write(copy);
      }
      await w.close();
    },
    async read(kappa, name) {
      try {
        const dir = await dirFor(kappa, false);
        const fh = await dir.getFileHandle(name, { create: false });
        const f = await fh.getFile();
        return new Uint8Array(await f.arrayBuffer());
      } catch {
        return null;
      }
    },
    async list() {
      try {
        const root = await storage.getDirectory();
        const base = await root.getDirectoryHandle(OPFS_KERNEL_ROOT, { create: false });
        const out: Array<{ kappa: string; names: string[] }> = [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for await (const [kappa, handle] of (base as any).entries()) {
          if (handle.kind !== 'directory') continue;
          const names: string[] = [];
          for await (const [name, child] of handle.entries()) {
            if (child.kind === 'file') names.push(String(name));
          }
          out.push({ kappa: String(kappa), names });
        }
        return out;
      } catch {
        return [];
      }
    },
  };
}

export interface KernelInventoryEntry {
  readonly name: string;
  readonly capsuleKappa: string;
  readonly dataShardsK: number;
  readonly totalShardsN: number;
  readonly held: readonly number[];
}

export interface KernelCustody {
  readonly budget: ResourceAdmissionBudget;
  addPin(pinInput: string | VerdantHistoryPinV2): Promise<VerdantHistoryPinV2>;
  addShard(rawBytes: Uint8Array): Promise<Stch2Shard>;
  importFiles(files: readonly { readonly name: string; readonly bytes: Uint8Array }[]): Promise<{
    readonly pin: VerdantHistoryPinV2;
    readonly held: readonly number[];
    readonly refusedFiles: readonly string[];
  }>;
  restore(): Promise<readonly KernelInventoryEntry[]>;
  pinOf(capsuleKappa: string): VerdantHistoryPinV2 | null;
  pinText(capsuleKappa: string): string | null;
  readShardBytes(capsuleKappa: string, index: number): Promise<Uint8Array | null>;
  inventory(): readonly KernelInventoryEntry[];
  subscribe(catalogPinInput: string | CatalogPin): CatalogPin;
  subscribeCapsule(capsuleKappa: string): void;
  unsubscribeCapsule(capsuleKappa: string): void;
  wants(capsuleKappa: string): boolean;
  subscribedCatalogs(): readonly CatalogPin[];
  subscribedKappas(): readonly string[];
  rebuildCapsule(capsuleKappa: string): Promise<Uint8Array>;
}

export function createKernelCustody(options?: {
  readonly store?: KernelShardStore;
  readonly budgetOverrides?: Parameters<typeof createResourceAdmissionLedger>[0];
  readonly onEvent?: (evt: { readonly kind: string; readonly detail: Record<string, unknown>; readonly ts: number }) => void;
}): KernelCustody {
  const store = options?.store ?? createOpfsKernelStore();
  const budget = createResourceAdmissionLedger(options?.budgetOverrides);
  const pins = new Map<string, VerdantHistoryPinV2>();
  // Track held shard indices only; full shard bytes live strictly in OPFS/store
  // and are loaded lazily on demand so multi-hundred-MB capsules never OOM the browser tab.
  const heldIndices = new Map<string, Set<number>>();
  const catalogs = new Map<string, CatalogPin>();
  const explicitSubscribed = new Set<string>();
  const subscribed = new Set<string>();

  const recomputeSubscribed = () => {
    subscribed.clear();
    for (const k of explicitSubscribed) subscribed.add(k);
    for (const c of catalogs.values()) {
      subscribed.add(c.kernel.capsuleKappa.toLowerCase());
      for (const entry of c.entries) {
        subscribed.add(entry.capsuleKappa.toLowerCase());
      }
    }
  };

  const emit = (kind: string, detail: Record<string, unknown>) => {
    try {
      options?.onEvent?.({ kind, detail, ts: Date.now() });
    } catch {
      // Telemetry callbacks must never abort custody operations
    }
  };

  async function addPin(pinInput: string | VerdantHistoryPinV2): Promise<VerdantHistoryPinV2> {
    const pin = parseKernelPin(pinInput as string | Record<string, unknown>);
    pins.set(pin.capsuleKappa, pin);
    if (!heldIndices.has(pin.capsuleKappa)) heldIndices.set(pin.capsuleKappa, new Set());
    const serialized = te.encode(`${JSON.stringify(pin, null, 2)}\n`);
    await store.write(pin.capsuleKappa, 'pin.json', serialized);
    emit('pin-added', { name: pin.name, capsuleKappa: pin.capsuleKappa });
    return pin;
  }

  async function addShard(rawBytes: Uint8Array): Promise<Stch2Shard> {
    if (rawBytes.byteLength <= STCH2_HEADER_BYTES) {
      throw new Error('refused: invalid STCH2 shard');
    }
    const kappa = toHex(rawBytes.subarray(16, 48));
    const pin = pins.get(kappa);
    if (!pin) {
      throw new Error(`refused: no pin held for capsule ${kappa}`);
    }
    const verified = await verifyKernelShard(pin, rawBytes);
    const heldSet = heldIndices.get(kappa)!;
    if (!heldSet.has(verified.index)) {
      budget.reserve({ storageBytes: verified.rawBytes.byteLength, computeSteps: 1 });
      await store.write(kappa, `shard-${verified.index}.stch`, verified.rawBytes);
      heldSet.add(verified.index);
      emit('shard-stored', { capsuleKappa: kappa, index: verified.index, bytes: verified.rawBytes.byteLength });
    }
    return verified;
  }

  function inventory(): readonly KernelInventoryEntry[] {
    return Array.from(pins.values()).map((pin) => {
      const held = Array.from(heldIndices.get(pin.capsuleKappa) ?? []).sort((a, b) => a - b);
      return {
        name: pin.name,
        capsuleKappa: pin.capsuleKappa,
        dataShardsK: pin.dataShardsK,
        totalShardsN: pin.totalShardsN,
        held,
      };
    });
  }

  async function importFiles(
    files: readonly { readonly name: string; readonly bytes: Uint8Array }[],
  ): Promise<{
    readonly pin: VerdantHistoryPinV2;
    readonly held: readonly number[];
    readonly refusedFiles: readonly string[];
  }> {
    const pinFile = files.find((f) => f.name.endsWith('.json'));
    if (!pinFile) {
      throw new Error('refused: import requires a verdant/git-history-pin/2 JSON pin file');
    }
    const pin = await addPin(td.decode(pinFile.bytes));
    const refusedFiles: string[] = [];
    for (const f of files) {
      if (f === pinFile) continue;
      if (!SHARD_FILE_RE.test(f.name) && !f.name.endsWith('.stch')) {
        refusedFiles.push(f.name);
        continue;
      }
      try {
        await addShard(f.bytes);
      } catch {
        refusedFiles.push(f.name);
      }
    }
    const held = Array.from(heldIndices.get(pin.capsuleKappa) ?? []).sort((a, b) => a - b);
    return { pin, held, refusedFiles };
  }

  async function restore(): Promise<readonly KernelInventoryEntry[]> {
    const dirs = await store.list();
    for (const { kappa, names } of dirs) {
      if (!names.includes('pin.json')) continue;
      const pinBytes = await store.read(kappa, 'pin.json');
      if (!pinBytes) continue;
      let pin: VerdantHistoryPinV2;
      try {
        pin = parseKernelPin(td.decode(pinBytes));
      } catch {
        continue;
      }
      pins.set(pin.capsuleKappa, pin);
      const heldSet = new Set<number>();
      heldIndices.set(pin.capsuleKappa, heldSet);
      for (const name of names) {
        if (!SHARD_FILE_RE.test(name)) continue;
        const raw = await store.read(kappa, name);
        if (!raw) continue;
        try {
          const verified = await verifyKernelShard(pin, raw);
          budget.reserve({ storageBytes: verified.rawBytes.byteLength, computeSteps: 1 });
          heldSet.add(verified.index);
        } catch {
          emit('shard-corrupt-dropped', { capsuleKappa: pin.capsuleKappa, name });
        }
      }
    }
    return inventory();
  }

  async function readShardBytes(capsuleKappa: string, index: number): Promise<Uint8Array | null> {
    const kappa = capsuleKappa.toLowerCase();
    if (!heldIndices.get(kappa)?.has(index)) return null;
    return store.read(kappa, `shard-${index}.stch`);
  }

  async function rebuildCapsule(capsuleKappa: string): Promise<Uint8Array> {
    const kappa = capsuleKappa.toLowerCase();
    const pin = pins.get(kappa);
    if (!pin) throw new Error(`refused: no pin held for capsule ${kappa}`);
    const heldSet = heldIndices.get(kappa);
    if (!heldSet || heldSet.size < pin.dataShardsK) {
      throw new Error(`refused: insufficient shards (${heldSet?.size ?? 0}/${pin.dataShardsK})`);
    }
    // Offer every held shard: recovery verifies each against the pinned kappa and skips bad ones.
    const sortedIndices = Array.from(heldSet).sort((a, b) => a - b);
    const loaded: Uint8Array[] = [];
    for (const idx of sortedIndices) {
      const bytes = await store.read(kappa, `shard-${idx}.stch`);
      if (bytes) loaded.push(bytes);
    }
    const recovered = await recoverStch2KofN(loaded, pin.capsuleKappa);
    if (recovered.manifestRootHex !== pin.capsuleKappa) {
      throw new Error('refused: rebuilt capsule kappa mismatch');
    }
    return recovered.capsuleBytes;
  }

  function subscribe(catalogPinInput: string | CatalogPin): CatalogPin {
    const c = parseCatalogPin(catalogPinInput as string | Record<string, unknown>);
    const prev = catalogs.get(c.name);
    if (prev) {
      // Remove any stale kappas that were previously pinned by this catalog from explicitSubscribed too
      explicitSubscribed.delete(prev.kernel.capsuleKappa.toLowerCase());
      for (const entry of prev.entries) {
        explicitSubscribed.delete(entry.capsuleKappa.toLowerCase());
      }
    }
    catalogs.set(c.name, c);
    recomputeSubscribed();
    emit('catalog-subscribed', {
      name: c.name,
      kernelKappa: c.kernel.capsuleKappa,
      entryCount: c.entries.length,
    });
    return c;
  }

  function subscribeCapsule(capsuleKappa: string): void {
    const clean = capsuleKappa.trim().toLowerCase();
    if (!HEX64_RE.test(clean)) {
      throw new Error(`refused: invalid capsule kappa ${capsuleKappa}`);
    }
    explicitSubscribed.add(clean);
    recomputeSubscribed();
    emit('capsule-subscribed', { capsuleKappa: clean });
  }

  function unsubscribeCapsule(capsuleKappa: string): void {
    const clean = capsuleKappa.trim().toLowerCase();
    explicitSubscribed.delete(clean);
    recomputeSubscribed();
  }

  return {
    budget,
    addPin,
    addShard,
    importFiles,
    restore,
    pinOf: (kappa) => pins.get(kappa.toLowerCase()) ?? null,
    pinText: (kappa) => {
      const p = pins.get(kappa.toLowerCase());
      return p ? JSON.stringify(p) : null;
    },
    readShardBytes,
    inventory,
    subscribe,
    subscribeCapsule,
    unsubscribeCapsule,
    wants: (kappa) => subscribed.has(kappa.toLowerCase()),
    subscribedCatalogs: () => Array.from(catalogs.values()),
    subscribedKappas: () => Array.from(subscribed),
    rebuildCapsule,
  };
}

// ---------------------------------------------------------------------------
// WebRTC DataChannel `verdant-kernel-v1` Peer Exchange (RFC 8831 §6.6)
// Exact protocol match to `afflom/verdant-engine/site/stitch-kernel.mjs`
// ---------------------------------------------------------------------------

export interface KernelDataChannelLike {
  readonly bufferedAmount?: number;
  bufferedAmountLowThreshold?: number;
  send(data: string | Uint8Array): void;
  addEventListener(type: string, listener: (evt: { data: unknown }) => void, opts?: { once?: boolean }): void;
}

export interface AttachedKernelChannel {
  announce(): void;
  want(capsuleKappa: string, index: number): Promise<Stch2Shard>;
  wantPin(capsuleKappa: string): Promise<VerdantHistoryPinV2>;
  fillFromPeer(): Promise<readonly Stch2Shard[]>;
  receive(data: unknown): void;
  remoteInventory(): readonly KernelInventoryEntry[];
}

export function attachKernelChannel(
  channel: KernelDataChannelLike,
  custody: KernelCustody,
  options?: {
    readonly peerPrismId?: string;
    readonly idleMs?: number;
    readonly listen?: boolean;
    readonly onEvent?: (evt: { readonly kind: string; readonly detail: Record<string, unknown>; readonly ts: number }) => void;
  },
): AttachedKernelChannel {
  const peerPrismId = options?.peerPrismId ?? 'prism:peer';
  const idleMs = options?.idleMs ?? KERNEL_IDLE_MS;
  const listen = options?.listen ?? true;
  const emit = (kind: string, detail: Record<string, unknown>) => {
    try {
      options?.onEvent?.({ kind, detail, ts: Date.now() });
    } catch {
      // Ignore event callback errors
    }
  };

  const waiting = new Map<
    string,
    {
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout> | null;
    }
  >();
  let incoming: { key: string; capsuleKappa: string; index: number; buf: Uint8Array; at: number } | null = null;
  let remoteInv: KernelInventoryEntry[] = [];
  let sending = Promise.resolve();

  if ('bufferedAmountLowThreshold' in channel) {
    try {
      channel.bufferedAmountLowThreshold = KERNEL_SEND_LOW_BYTES;
    } catch {
      // Read-only mock channel
    }
  }
  const sendJson = (obj: Record<string, unknown>) => channel.send(JSON.stringify(obj));
  const drained = async () => {
    while ((channel.bufferedAmount ?? 0) > KERNEL_SEND_HIGH_BYTES) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 25);
        channel.addEventListener('bufferedamountlow', finish, { once: true });
      });
    }
  };

  const settle = (key: string, err: Error | null, value?: unknown) => {
    const w = waiting.get(key);
    if (!w) return;
    waiting.delete(key);
    if (w.timer) clearTimeout(w.timer);
    if (incoming?.key === key) incoming = null;
    if (err) w.reject(err);
    else w.resolve(value);
  };

  const touch = (key: string) => {
    const w = waiting.get(key);
    if (!w) return;
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(
      () => settle(key, new Error(`refused: peer sent nothing for ${idleMs} ms`)),
      idleMs,
    );
  };

  async function serve(kappa: string, index: number): Promise<void> {
    try {
      const raw = await custody.readShardBytes(kappa, index);
      if (!raw) throw new Error('not held');
      custody.budget.reserve({ requests: 1, transferBytes: raw.byteLength, computeSteps: 1 });
      sendJson({ t: 'shard', capsuleKappa: kappa, index, bytes: raw.byteLength });
      for (let at = 0; at < raw.byteLength; at += KERNEL_CHUNK_BYTES) {
        await drained();
        channel.send(raw.subarray(at, at + KERNEL_CHUNK_BYTES));
      }
      emit('shard-served', { peerPrismId, capsuleKappa: kappa, index, bytes: raw.byteLength });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      try {
        sendJson({ t: 'refuse', capsuleKappa: kappa, index, reason });
      } catch {
        // Channel closed
      }
    }
  }

  async function finish(transfer: { key: string; capsuleKappa: string; index: number; buf: Uint8Array }): Promise<void> {
    incoming = null;
    try {
      if (toHex(transfer.buf.subarray(16, 48)) !== transfer.capsuleKappa || transfer.buf[10] !== transfer.index) {
        throw new Error(`refused: peer sent a different shard than ${transfer.key}`);
      }
      settle(transfer.key, null, await custody.addShard(transfer.buf));
    } catch (err) {
      settle(transfer.key, err instanceof Error ? err : new Error(String(err)));
    }
  }

  function receive(data: unknown): void {
    if (typeof data === 'string') {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return;
      }
      const kappa = String(msg.capsuleKappa ?? '').toLowerCase();
      const rawIndex = msg.index;
      const key = `${kappa}/${String(rawIndex)}`;
      if (msg.t === 'have' && Array.isArray(msg.inventory)) {
        remoteInv = msg.inventory as KernelInventoryEntry[];
        emit('peer-inventory', { peerPrismId, inventory: remoteInv });
      } else if (msg.t === 'want' && rawIndex === 'pin' && HEX64_RE.test(kappa)) {
        const pin = custody.pinText(kappa);
        sendJson(
          pin
            ? { t: 'pin', capsuleKappa: kappa, index: 'pin', pin }
            : { t: 'refuse', capsuleKappa: kappa, index: 'pin', reason: 'not held' },
        );
      } else if (msg.t === 'pin' && waiting.has(key) && typeof msg.pin === 'string') {
        void (async () => {
          try {
            const parsed = parseKernelPin(msg.pin as string);
            if (parsed.capsuleKappa !== kappa) {
              throw new Error(`refused: peer sent pin for ${parsed.capsuleKappa} instead of ${kappa}`);
            }
            const added = await custody.addPin(parsed);
            settle(key, null, added);
          } catch (err) {
            settle(key, err instanceof Error ? err : new Error(String(err)));
          }
        })();
      } else if (msg.t === 'want' && HEX64_RE.test(kappa) && Number.isInteger(Number(rawIndex))) {
        const idx = Number(rawIndex);
        sending = sending.then(() => serve(kappa, idx));
      } else if (msg.t === 'shard' && waiting.has(key) && !incoming) {
        const idx = Number(rawIndex);
        const pin = custody.pinOf(kappa);
        if (!pin) return settle(key, new Error(`refused: no pin held for ${kappa}`));
        const wantLen = kernelShardByteLen(pin);
        if (Number(msg.bytes) !== wantLen) {
          return settle(key, new Error(`refused: peer announced ${msg.bytes} bytes, expected ${wantLen}`));
        }
        incoming = { key, capsuleKappa: kappa, index: idx, buf: new Uint8Array(wantLen), at: 0 };
        touch(key);
      } else if (msg.t === 'refuse') {
        settle(key, new Error(`refused: peer refused ${String(rawIndex)}: ${String(msg.reason ?? 'unknown')}`));
      }
      return;
    }

    if (!incoming) return;
    const chunk =
      data instanceof Uint8Array
        ? data
        : data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : null;
    if (!chunk) return;
    if (incoming.at + chunk.byteLength > incoming.buf.byteLength) {
      return settle(incoming.key, new Error('refused: peer sent more bytes than announced'));
    }
    incoming.buf.set(chunk, incoming.at);
    incoming.at += chunk.byteLength;
    touch(incoming.key);
    if (incoming.at === incoming.buf.byteLength) {
      void finish(incoming);
    }
  }

  if (listen) {
    channel.addEventListener('message', ({ data }) => receive(data));
  }

  const announce = () => sendJson({ t: 'have', inventory: custody.inventory() });

  function wantPin(capsuleKappa: string): Promise<VerdantHistoryPinV2> {
    const kappa = capsuleKappa.toLowerCase();
    const key = `${kappa}/pin`;
    if (waiting.has(key)) {
      return Promise.reject(new Error(`refused: already waiting for ${key}`));
    }
    return new Promise<VerdantHistoryPinV2>((resolve, reject) => {
      waiting.set(key, {
        resolve: (v) => resolve(v as VerdantHistoryPinV2),
        reject,
        timer: null,
      });
      touch(key);
      sendJson({ t: 'want', capsuleKappa: kappa, index: 'pin' });
    });
  }

  function want(capsuleKappa: string, index: number): Promise<Stch2Shard> {
    const kappa = capsuleKappa.toLowerCase();
    if (!custody.pinOf(kappa)) {
      return Promise.reject(new Error(`refused: no pin held for capsule ${kappa}`));
    }
    const key = `${kappa}/${index}`;
    if (waiting.has(key)) {
      return Promise.reject(new Error(`refused: already waiting for ${key}`));
    }
    return new Promise<Stch2Shard>((resolve, reject) => {
      waiting.set(key, {
        resolve: (v) => resolve(v as Stch2Shard),
        reject,
        timer: null,
      });
      touch(key);
      sendJson({ t: 'want', capsuleKappa: kappa, index });
    });
  }

  async function fillFromPeer(): Promise<readonly Stch2Shard[]> {
    const got: Stch2Shard[] = [];
    for (const entry of remoteInv) {
      const kappa = entry.capsuleKappa.toLowerCase();
      if (!custody.pinOf(kappa) && custody.wants(kappa)) {
        await wantPin(kappa);
      }
      const pin = custody.pinOf(kappa);
      if (!pin || !Array.isArray(entry.held)) continue;
      const mine = new Set(
        custody.inventory().find((e) => e.capsuleKappa === pin.capsuleKappa)?.held ?? [],
      );
      // Prefer systematic data shards 0..k-1 first, then parity shards if still < k held
      for (let index = 0; index < pin.dataShardsK; index++) {
        if (!mine.has(index) && entry.held.includes(index)) {
          got.push(await want(pin.capsuleKappa, index));
          mine.add(index);
        }
      }
      if (mine.size < pin.dataShardsK) {
        for (const index of entry.held) {
          if (mine.size >= pin.dataShardsK) break;
          if (!mine.has(index) && index >= pin.dataShardsK && index < pin.totalShardsN) {
            got.push(await want(pin.capsuleKappa, index));
            mine.add(index);
          }
        }
      }
    }
    return got;
  }

  return {
    announce,
    want,
    wantPin,
    fillFromPeer,
    receive,
    remoteInventory: () => remoteInv,
  };
}

// ---------------------------------------------------------------------------
// Sovereign `prism:<id>` Identity & Signed Input Journal Batches (`VE-24`)
// ---------------------------------------------------------------------------

export type HostCarrierKind = 'browser' | 'phone' | 'local';

export interface PrismInstanceIdentity {
  readonly schema: 'verdant/prism-identity/1';
  readonly prismId: string;
  readonly serviceInstanceId: string;
  readonly carrier: HostCarrierKind;
  readonly publicKeyJwk: JsonWebKey;
  readonly privateKeyJwk?: JsonWebKey;
  readonly createdAt: string;
}

export interface JournalEntryRecord {
  readonly seq: number;
  readonly at: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
}

export interface SignedJournalBatch {
  readonly schema: 'verdant/signed-journal-batch/1';
  readonly prismId: string;
  readonly serviceInstanceId: string;
  readonly issuedAt: string;
  readonly entries: readonly JournalEntryRecord[];
  readonly payloadSha256: string;
  readonly signatureHex: string;
  readonly publicKeyJwk: JsonWebKey;
}

export async function createPrismIdentity(options?: {
  readonly slug?: string;
  readonly carrier?: HostCarrierKind;
}): Promise<PrismInstanceIdentity> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('refused: WebCrypto SubtleCrypto unavailable for Prism identity generation');
  }
  const carrier: HostCarrierKind = options?.carrier ?? 'browser';
  const cleanSlug = (options?.slug ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const keyPair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await subtle.exportKey('jwk', keyPair.publicKey);
  const privateKeyJwk = await subtle.exportKey('jwk', keyPair.privateKey);
  const fp = (await sha256Hex(te.encode(JSON.stringify({ x: publicKeyJwk.x, y: publicKeyJwk.y })))).slice(0, 8);

  return {
    schema: 'verdant/prism-identity/1',
    prismId: cleanSlug ? `prism:${cleanSlug}-${fp}` : `prism:${fp}`,
    serviceInstanceId: `${carrier}-${fp}`,
    carrier,
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
  };
}

function canonicalBatchPreimage(
  prismId: string,
  serviceInstanceId: string,
  issuedAt: string,
  payloadSha256: string,
): Uint8Array {
  return te.encode(`verdant/ve-24:${prismId}|${serviceInstanceId}|${issuedAt}|${payloadSha256}`);
}

export async function signJournalBatch(
  identity: PrismInstanceIdentity,
  entries: readonly JournalEntryRecord[],
): Promise<SignedJournalBatch> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || !identity.privateKeyJwk) {
    throw new Error('refused: private key unavailable to sign VE-24 journal batch');
  }
  const issuedAt = new Date().toISOString();
  const payloadSha256 = await sha256Hex(te.encode(JSON.stringify(entries)));
  const privKey = await subtle.importKey(
    'jwk',
    identity.privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const preimage = canonicalBatchPreimage(
    identity.prismId,
    identity.serviceInstanceId,
    issuedAt,
    payloadSha256,
  );
  const sigBuf = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privKey,
    new Uint8Array(preimage),
  );
  return {
    schema: 'verdant/signed-journal-batch/1',
    prismId: identity.prismId,
    serviceInstanceId: identity.serviceInstanceId,
    issuedAt,
    entries,
    payloadSha256,
    signatureHex: toHex(new Uint8Array(sigBuf)),
    publicKeyJwk: identity.publicKeyJwk,
  };
}

export async function verifyJournalBatch(
  batch: SignedJournalBatch,
  localPrismId: string,
  holoHost?: VerdantHoloHost | null,
): Promise<{ readonly ok: boolean; readonly refused: boolean; readonly reason: string }> {
  if (batch.schema !== 'verdant/signed-journal-batch/1') {
    return { ok: false, refused: true, reason: 'refused: unsupported journal batch schema' };
  }
  if (holoHost && holoHost.isVerified()) {
    const gate = await holoHost.verifyInstanceSync(localPrismId, batch.prismId);
    if (!gate.ok || gate.refused) {
      return { ok: false, refused: true, reason: gate.raw };
    }
  } else if (batch.prismId !== localPrismId) {
    return { ok: false, refused: true, reason: 'refused: cross prism-id sync forbidden' };
  }

  const computedPayload = await sha256Hex(te.encode(JSON.stringify(batch.entries)));
  if (computedPayload !== batch.payloadSha256) {
    return { ok: false, refused: true, reason: 'refused: journal payload SHA-256 mismatch' };
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { ok: false, refused: true, reason: 'refused: WebCrypto SubtleCrypto unavailable' };
  }
  try {
    const pubKey = await subtle.importKey(
      'jwk',
      batch.publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const preimage = canonicalBatchPreimage(
      batch.prismId,
      batch.serviceInstanceId,
      batch.issuedAt,
      batch.payloadSha256,
    );
    const sigBytes = fromHex(batch.signatureHex);
    const valid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      new Uint8Array(sigBytes),
      new Uint8Array(preimage),
    );
    if (!valid) {
      return { ok: false, refused: true, reason: 'refused: invalid journal batch signature' };
    }
    return { ok: true, refused: false, reason: 'ok\tsync' };
  } catch (err) {
    return {
      ok: false,
      refused: true,
      reason: `refused: journal signature verification failed (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

// ---------------------------------------------------------------------------
// VE-86 Strict Catalog Pin (`verdant/catalog-pin/1` — zero carrier/relay/URL fields)
// ---------------------------------------------------------------------------

export const CATALOG_PIN_SPEC = 'verdant/catalog-pin/1';
export const CATALOG_VISIBILITY_SHARED = 'shared';
export const CATALOG_VISIBILITY_PRIVATE = 'private';

const CATALOG_NAME_RE = /^stitch:\/\/verdant\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;
const CATALOG_REF_KEYS = new Set(['name', 'capsuleKappa', 'visibility']);
const CATALOG_PIN_KEYS = new Set(['spec', 'name', 'kernel', 'entries']);

export type CatalogVisibility = 'shared' | 'private';

export interface CatalogReference {
  readonly name: string;
  readonly capsuleKappa: string;
  readonly visibility: CatalogVisibility;
}

export interface CatalogPin {
  readonly spec: typeof CATALOG_PIN_SPEC;
  readonly name: string;
  readonly kernel: CatalogReference;
  readonly entries: readonly CatalogReference[];
}

function assertStrictKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(
        `refused: ${label} forbids unknown or carrier field "${key}" (${CATALOG_PIN_SPEC})`,
      );
    }
  }
}

function parseCatalogReference(raw: unknown, label: string): CatalogReference {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`refused: ${label} must be an object`);
  }
  const rec = raw as Record<string, unknown>;
  assertStrictKeys(rec, CATALOG_REF_KEYS, label);
  const name = typeof rec.name === 'string' ? rec.name : '';
  if (!CATALOG_NAME_RE.test(name)) {
    throw new Error(`refused: ${label}.name must match stitch://verdant/<seg>(/<seg>)*`);
  }
  const capsuleKappa = typeof rec.capsuleKappa === 'string' ? rec.capsuleKappa : '';
  if (!HEX64_RE.test(capsuleKappa) || capsuleKappa !== capsuleKappa.toLowerCase()) {
    throw new Error(`refused: ${label}.capsuleKappa must be 64 lowercase hex characters`);
  }
  const visibility = rec.visibility;
  if (visibility !== CATALOG_VISIBILITY_SHARED && visibility !== CATALOG_VISIBILITY_PRIVATE) {
    throw new Error(`refused: ${label}.visibility must be "shared" or "private"`);
  }
  return { name, capsuleKappa, visibility };
}

/**
 * Strict VE-86 parser for `verdant/catalog-pin/1` (`crates/verdant-core/src/catalog_pin.rs`).
 * Enforces `deny_unknown_fields`: any relay, mirror, URL, or extra field is explicitly refused.
 */
export function parseCatalogPin(input: string | Record<string, unknown>): CatalogPin {
  const parsed = (typeof input === 'string' ? JSON.parse(input) : input) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`refused: ${CATALOG_PIN_SPEC} document must be a JSON object`);
  }
  const rec = parsed as Record<string, unknown>;
  assertStrictKeys(rec, CATALOG_PIN_KEYS, 'catalog pin');
  if (rec.spec !== CATALOG_PIN_SPEC) {
    throw new Error(`refused: expected spec "${CATALOG_PIN_SPEC}"`);
  }
  const name = typeof rec.name === 'string' ? rec.name : '';
  if (!CATALOG_NAME_RE.test(name)) {
    throw new Error('refused: catalog pin name must match stitch://verdant/<seg>(/<seg>)*');
  }
  const kernel = parseCatalogReference(rec.kernel, 'catalog pin kernel');
  if (!Array.isArray(rec.entries)) {
    throw new Error('refused: catalog pin entries must be an array');
  }
  const entries = rec.entries.map((entry, idx) =>
    parseCatalogReference(entry, `catalog pin entries[${idx}]`),
  );
  return {
    spec: CATALOG_PIN_SPEC,
    name,
    kernel,
    entries,
  };
}

export async function checkCatalogPin(
  pin: CatalogPin,
  expectedKernelKappa: string,
  holoHost?: VerdantHoloHost | null,
): Promise<{ readonly ok: true; readonly catalogKappa: string }> {
  const kernelMatches = pin.kernel.capsuleKappa === expectedKernelKappa;
  const kernelIsShared = pin.kernel.visibility === CATALOG_VISIBILITY_SHARED;
  const seen = new Set<string>();
  let hasDupOrKernelEntry = false;
  for (const entry of pin.entries) {
    if (entry.name === pin.kernel.name || seen.has(entry.name)) {
      hasDupOrKernelEntry = true;
      break;
    }
    seen.add(entry.name);
  }

  if (holoHost && holoHost.isVerified()) {
    const gate = await holoHost.verifyCatalogPin({
      hasUnknownOrCarrier: false,
      kernelMatchesCurrent: kernelMatches,
      kernelIsShared,
      hasDupOrKernelEntry,
    });
    if (!gate.ok || gate.refused) {
      throw new Error(gate.raw);
    }
  }

  if (!kernelMatches) {
    throw new Error(
      `refused: catalog pin kernel kappa ${pin.kernel.capsuleKappa} != current kernel ${expectedKernelKappa}`,
    );
  }
  if (!kernelIsShared) {
    throw new Error('refused: catalog pin kernel visibility must be "shared"');
  }
  if (hasDupOrKernelEntry) {
    throw new Error('refused: catalog pin contains duplicate entry or repeats kernel name');
  }
  const canonical: CatalogPin = {
    spec: CATALOG_PIN_SPEC,
    name: pin.name,
    kernel: {
      name: pin.kernel.name,
      capsuleKappa: pin.kernel.capsuleKappa,
      visibility: pin.kernel.visibility,
    },
    entries: pin.entries.map((e) => ({
      name: e.name,
      capsuleKappa: e.capsuleKappa,
      visibility: e.visibility,
    })),
  };
  const catalogKappa = await sha256Hex(te.encode(JSON.stringify(canonical)));
  return { ok: true, catalogKappa };
}

// ---------------------------------------------------------------------------
// VE-88 Maintainer-Signed Hosted History Pin (`verdant/pin-signature/1`)
// ---------------------------------------------------------------------------

export const PIN_SIGNATURE_SPEC = 'verdant/pin-signature/1';

export interface SignedPinRecord {
  readonly spec: typeof PIN_SIGNATURE_SPEC;
  readonly action: 'verdant/pin/1';
  readonly name: string;
  readonly capsuleKappa: string;
  readonly headRef: string;
  readonly headCommit: string;
  readonly parentKappa: string | null;
  readonly signerPrismId: string;
  readonly signedAt: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly signatureHex: string;
}

function pinSignaturePreimage(params: {
  readonly name: string;
  readonly capsuleKappa: string;
  readonly headRef: string;
  readonly headCommit: string;
  readonly parentKappa: string | null;
  readonly signerPrismId: string;
  readonly signedAt: string;
}): Uint8Array {
  return te.encode(
    [
      PIN_SIGNATURE_SPEC,
      'verdant/pin/1',
      params.name,
      params.capsuleKappa,
      params.headRef,
      params.headCommit,
      params.parentKappa ?? 'genesis',
      params.signerPrismId,
      params.signedAt,
    ].join('\n'),
  );
}

/**
 * Signs a hosted history pin with the maintainer's Prism ID (`VE-88`).
 */
export async function signHostedPin(
  identity: PrismInstanceIdentity,
  params: {
    readonly name: string;
    readonly capsuleKappa: string;
    readonly headRef: string;
    readonly headCommit: string;
    readonly parentKappa: string | null;
  },
): Promise<SignedPinRecord> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || !identity.privateKeyJwk) {
    throw new Error('refused: maintainer private key unavailable to sign VE-88 pin');
  }
  if (!CATALOG_NAME_RE.test(params.name)) {
    throw new Error('refused: VE-88 pin name must match stitch://verdant/<seg>(/<seg>)*');
  }
  const signedAt = new Date().toISOString();
  const privKey = await subtle.importKey(
    'jwk',
    identity.privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const preimage = pinSignaturePreimage({
    ...params,
    signerPrismId: identity.prismId,
    signedAt,
  });
  const sigBuf = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, new Uint8Array(preimage));
  return {
    spec: PIN_SIGNATURE_SPEC,
    action: 'verdant/pin/1',
    name: params.name,
    capsuleKappa: params.capsuleKappa,
    headRef: params.headRef,
    headCommit: params.headCommit,
    parentKappa: params.parentKappa,
    signerPrismId: identity.prismId,
    signedAt,
    publicKeyJwk: identity.publicKeyJwk,
    signatureHex: toHex(new Uint8Array(sigBuf)),
  };
}

/**
 * Verifies a `verdant/pin-signature/1` record (`VE-88`).
 * The expected maintainer comes from the project record, never from the signature alone.
 */
export async function verifyHostedPinSignature(
  record: SignedPinRecord,
  expected: {
    readonly maintainerPrismId: string;
    readonly name: string;
    readonly capsuleKappa: string;
    readonly parentKappa: string | null;
  },
): Promise<{ readonly ok: boolean; readonly refused: boolean; readonly reason: string }> {
  if (record?.spec !== PIN_SIGNATURE_SPEC || record.action !== 'verdant/pin/1') {
    return { ok: false, refused: true, reason: 'refused: unsupported VE-88 pin signature spec' };
  }
  if (record.signerPrismId !== expected.maintainerPrismId) {
    return { ok: false, refused: true, reason: 'refused: VE-88 pin signed by non-maintainer Prism ID' };
  }
  if (record.name !== expected.name || record.capsuleKappa !== expected.capsuleKappa) {
    return { ok: false, refused: true, reason: 'refused: VE-88 pin signature name or capsule kappa mismatch' };
  }
  if ((record.parentKappa ?? null) !== (expected.parentKappa ?? null)) {
    return { ok: false, refused: true, reason: 'refused: VE-88 pin signature parent kappa mismatch' };
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { ok: false, refused: true, reason: 'refused: WebCrypto SubtleCrypto unavailable' };
  }
  try {
    const pubKey = await subtle.importKey(
      'jwk',
      record.publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const preimage = pinSignaturePreimage(record);
    const valid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      new Uint8Array(fromHex(record.signatureHex)),
      new Uint8Array(preimage),
    );
    if (!valid) {
      return { ok: false, refused: true, reason: 'refused: VE-88 pin signature cryptographically invalid' };
    }
    return { ok: true, refused: false, reason: 'ok\tpin-signature' };
  } catch (err) {
    return {
      ok: false,
      refused: true,
      reason: `refused: VE-88 pin signature verification failed (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}
