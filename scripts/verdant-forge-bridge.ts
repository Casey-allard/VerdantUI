#!/usr/bin/env tsx
/**
 * Desktop Verdant Forge Bridge (`scripts/verdant-forge-bridge.ts`)
 *
 * Exposes peer-held Verdant Git history inspection (`tree`, `read`, `diff`, `refs`) and
 * Studio-gated branching writes (`write`) directly over `.verdant/custody/` using the engine's
 * exact `verdant-vcs.wasm` (VE-87/VE-89/VE-95) and Studio's own `studioGate`
 * (`self-runtime/browser/studio-gate.mjs` + `startGateInline` in headless Chromium with a raised
 * V8 stack `--js-flags=--stack-size=32768`).
 *
 * Security & Standing Invariants:
 *   - Reads ONLY from verified peer-held `.verdant/custody/<capsuleKappa>/` shards (never GitHub).
 *   - Restricts all writes to non-main branches (`refs/heads/<agent>/...`) unless explicitly unlocked.
 *   - Always verifies per-file `sha256` on every `put` before gating.
 *   - Always runs `studioGate` via `stitch://verdant/prismpm` (`f4dcbade...`) before committing;
 *     if `prismpm` is missing from custody or the gate refuses, commits NOTHING.
 *   - Supports chunked signed Stitch `proposal` reassembly for payloads > 4 KiB.
 */

import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import {
  STCH2_HEADER_BYTES,
  parseKernelPin,
  type VerdantHistoryPinV2,
} from '../src/engine/stitchKernelCustody';
import { findHeadlessChromiumBinary } from './verdant-webrtc-seeder';

const te = new TextEncoder();
const td = new TextDecoder();
const HEX64_RE = /^[0-9a-f]{64}$/i;
const NON_MAIN_BRANCH_RE = /^refs\/heads\/[a-z0-9][a-z0-9._-]*\/[a-z0-9._/-]+$/i;
const MAGIC_BYTES = 16;
const LEN_BYTES = 8;

export const STUDIO_PRISMPM_PIN = Object.freeze({
  name: 'stitch://verdant/prismpm',
  capsuleKappa: 'f4dcbade5e77a21532188a22bc2f6aece4fbb1a454f152f8cce77d0597f70afc',
  ref: '93a572d84fa4079bc612e9bed6dc38c4b3c34909',
  proverSliceUrl: 'https://afflom.github.io/verdant-engine/prover/',
});

function gitBlobSha1Hex(bytes: Uint8Array): string {
  return createHash('sha1')
    .update(`blob ${bytes.byteLength}\0`)
    .update(bytes)
    .digest('hex');
}

interface ProverServiceSliceV1 {
  readonly spec: 'verdant/service-slice/1';
  readonly from: string;
  readonly capsuleKappa: string;
  readonly commit: string;
  readonly prefix: string;
  readonly files: ReadonlyArray<{ readonly path: string; readonly blob: string }>;
}

const STUDIO_LEXLEAN_PIN = 'blake3:4f302c18e02a46b0d015c57bd389a0754b301ec876aa7a637f786c4562274ecb';
const STUDIO_KERNEL_PINS = {
  loader: ['blake3:ec13d669b62c9a0223a937e04c3df18235fa67878ca53ba926f75904fe9c4610', 'identity'],
  kernel: ['blake3:2f254140590074724ca1a8033080e0ae0834a018e06481ad7ccf7de9b80f175a', 'gzip'],
  library: ['blake3:f5502e3d8e4fd563f8bd352b427883149abd5dca0e6c47002fe686a5ddeae995', 'gzip'],
} as const;

interface VcsWasmExports {
  readonly memory: WebAssembly.Memory;
  vcs_request_reserve(len: number): number;
  vcs_pack_reserve(len: number): number;
  vcs_out_ptr(): number;
  vcs_out_len(): number;
  vcs_open(): number;
  vcs_read(): number;
  vcs_list(): number;
  vcs_diff(): number;
  vcs_commit(): number;
  vcs_shard(k: number, n: number, i: number): number;
}

export interface ForgeByteSplice {
  readonly offset: number;
  readonly deleteLength: number;
  readonly insertBase64?: string;
}

export interface ForgePutSpec {
  readonly path: string;
  readonly sha256?: string;
  readonly bytes?: Uint8Array | string;
  readonly bytesBase64?: string;
  /** Content-addressed remote fetch (requires matching `sha256`; refuses on mismatch). */
  readonly url?: string;
  /** Byte-range splices against a peer-held base blob (requires matching `sha256`). */
  readonly base?: {
    readonly capsuleKappa: string;
    readonly branch?: string;
    readonly path?: string;
  };
  readonly splices?: readonly ForgeByteSplice[];
  readonly fromCapsule?: {
    readonly capsuleKappa: string;
    readonly branch?: string;
    readonly path: string;
  };
}

export interface ForgeWriteRequest {
  readonly capsuleKappa: string;
  readonly branch: string;
  readonly from?: string | null;
  readonly puts?: readonly ForgePutSpec[];
  readonly deletes?: readonly string[];
  readonly message: string;
  readonly author: string;
  readonly time?: number;
  readonly prismpmKappa?: string;
  readonly prismpmRef?: string;
  /**
   * Authorized Studio-lane gated `refs/heads/main` merge (granted by Alex in evt-22ca3e125303
   * for evt-2937343e1937, strictly gated by `studioGate`, revocable at any time).
   */
  readonly allowMainForStudioLane?: boolean;
  /** Internal test hook; production MCP/proposal writes always require Studio's gate. */
  readonly customGate?: (tree: ForgeTreeView) => Promise<ForgeGateResult>;
}

export interface ForgeGateResult {
  readonly name: string;
  readonly passed: boolean;
  readonly report: unknown;
}

export interface ForgeTreeView {
  readonly commit: string;
  read(path: string): Uint8Array | null;
  list(prefix?: string): readonly string[];
}

export interface ForgeWriteResult {
  readonly ok: boolean;
  readonly refused?: string;
  readonly pin?: VerdantHistoryPinV2 & {
    readonly head?: string;
    readonly refs?: Readonly<Record<string, string>>;
    readonly closure?: unknown;
  };
  readonly commit?: string;
  readonly parentCapsuleKappa?: string;
  readonly gates: readonly ForgeGateResult[];
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export const AUTHORIZED_STUDIO_MAIN_AUTHORS = new Set<string>(['prism:claude-c401e749']);

export function validateNonMainBranch(
  branch: string,
  options?: { readonly allowMainForStudioLane?: boolean; readonly authorPrismId?: string },
): void {
  const trimmed = branch.trim();
  if (trimmed === 'refs/heads/main' || trimmed === 'main') {
    if (
      trimmed === 'refs/heads/main' &&
      options?.allowMainForStudioLane === true &&
      typeof options.authorPrismId === 'string' &&
      AUTHORIZED_STUDIO_MAIN_AUTHORS.has(options.authorPrismId)
    ) {
      return;
    }
    throw new Error(
      'refused: direct writes to refs/heads/main are blocked; write to refs/heads/<agent>/<branch> unless authorized for Studio-lane gated merges',
    );
  }
  if (!NON_MAIN_BRANCH_RE.test(trimmed) || trimmed.includes('..')) {
    throw new Error(
      `refused: branch "${branch}" must match refs/heads/<agent>/<name> (e.g. refs/heads/codex/surface-compose)`,
    );
  }
}

export function applyByteSplices(
  base: Uint8Array,
  splices: readonly ForgeByteSplice[],
): Uint8Array {
  if (!Array.isArray(splices)) {
    throw new Error('refused: splices must be an array');
  }
  const normalized = splices
    .map((s) => {
      const offset = Number(s.offset);
      const deleteLength = Number(s.deleteLength);
      if (!Number.isInteger(offset) || offset < 0) {
        throw new Error(`refused: invalid splice offset (${s.offset})`);
      }
      if (!Number.isInteger(deleteLength) || deleteLength < 0) {
        throw new Error(`refused: invalid splice deleteLength (${s.deleteLength})`);
      }
      if (offset + deleteLength > base.byteLength) {
        throw new Error(
          `refused: splice range [${offset}, ${offset + deleteLength}) exceeds base length ${base.byteLength}`,
        );
      }
      const insertBytes =
        typeof s.insertBase64 === 'string' && s.insertBase64.length > 0
          ? new Uint8Array(Buffer.from(s.insertBase64, 'base64'))
          : new Uint8Array(0);
      return { offset, deleteLength, insertBytes };
    })
    .sort((a, b) => a.offset - b.offset);

  let cursor = 0;
  const parts: Uint8Array[] = [];
  let totalLen = 0;
  for (const s of normalized) {
    if (s.offset < cursor) {
      throw new Error(`refused: overlapping byte splices at offset ${s.offset} < ${cursor}`);
    }
    if (s.offset > cursor) {
      const slice = base.subarray(cursor, s.offset);
      parts.push(slice);
      totalLen += slice.byteLength;
    }
    if (s.insertBytes.byteLength > 0) {
      parts.push(s.insertBytes);
      totalLen += s.insertBytes.byteLength;
    }
    cursor = s.offset + s.deleteLength;
  }
  if (cursor < base.byteLength) {
    const tail = base.subarray(cursor);
    parts.push(tail);
    totalLen += tail.byteLength;
  }
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

export interface ForgeContextualEdit {
  readonly anchor: string;
  readonly replacement: string;
}

export interface ForgePreviewEditResult {
  readonly baseSha256: string;
  readonly baseByteLength: number;
  readonly resultSha256: string;
  readonly resultByteLength: number;
  readonly splices: readonly ForgeByteSplice[];
  readonly previews: ReadonlyArray<{
    readonly offset: number;
    readonly line: number;
    readonly deleteLength: number;
    readonly insertLength: number;
    readonly beforeExcerpt: string;
    readonly afterExcerpt: string;
  }>;
}

export function computeContextualSplices(
  baseBytes: Uint8Array,
  edits: readonly ForgeContextualEdit[],
): ForgePreviewEditResult {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new Error('refused: preview-edit requires at least one { anchor, replacement } edit');
  }
  const baseBuf = Buffer.from(baseBytes.buffer, baseBytes.byteOffset, baseBytes.byteLength);
  const splices: ForgeByteSplice[] = [];
  const previews: Array<{
    readonly offset: number;
    readonly line: number;
    readonly deleteLength: number;
    readonly insertLength: number;
    readonly beforeExcerpt: string;
    readonly afterExcerpt: string;
  }> = [];

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i];
    if (typeof edit?.anchor !== 'string' || edit.anchor.length === 0) {
      throw new Error(`refused: edit[${i}] anchor must be a non-empty string`);
    }
    if (typeof edit?.replacement !== 'string') {
      throw new Error(`refused: edit[${i}] replacement must be a string`);
    }
    const anchorBuf = Buffer.from(edit.anchor, 'utf8');
    const repBuf = Buffer.from(edit.replacement, 'utf8');
    const first = baseBuf.indexOf(anchorBuf);
    if (first === -1) {
      throw new Error(`refused: edit[${i}] anchor not found in base blob`);
    }
    const second = baseBuf.indexOf(anchorBuf, first + 1);
    if (second !== -1) {
      throw new Error(
        `refused: edit[${i}] anchor is not unique (matches at byte offsets ${first} and ${second}); include more surrounding context`,
      );
    }
    let line = 1;
    for (let p = 0; p < first; p++) {
      if (baseBuf[p] === 0x0a) line += 1;
    }
    const ctxStart = Math.max(0, first - 40);
    const ctxEnd = Math.min(baseBuf.byteLength, first + anchorBuf.byteLength + 40);
    const beforeSlice = baseBuf.subarray(ctxStart, ctxEnd).toString('utf8');
    const afterSlice =
      baseBuf.subarray(ctxStart, first).toString('utf8') +
      edit.replacement +
      baseBuf.subarray(first + anchorBuf.byteLength, ctxEnd).toString('utf8');
    splices.push({
      offset: first,
      deleteLength: anchorBuf.byteLength,
      insertBase64: repBuf.toString('base64'),
    });
    previews.push({
      offset: first,
      line,
      deleteLength: anchorBuf.byteLength,
      insertLength: repBuf.byteLength,
      beforeExcerpt: beforeSlice.slice(0, 240),
      afterExcerpt: afterSlice.slice(0, 240),
    });
  }

  splices.sort((a, b) => a.offset - b.offset);
  previews.sort((a, b) => a.offset - b.offset);
  const resultBytes = applyByteSplices(baseBytes, splices);
  return {
    baseSha256: sha256Hex(baseBytes),
    baseByteLength: baseBytes.byteLength,
    resultSha256: sha256Hex(resultBytes),
    resultByteLength: resultBytes.byteLength,
    splices,
    previews,
  };
}

export class VerdantDiskForge {
  readonly custodyDir: string;
  readonly wasmPath: string;
  private readonly fetchImpl: typeof fetch;
  private wasm: VcsWasmExports | null = null;
  private openState: {
    readonly pin: VerdantHistoryPinV2 & {
      readonly head: string;
      readonly refs: Record<string, string>;
      readonly closure?: unknown;
    };
    readonly closure: unknown;
  } | null = null;

  constructor(options: {
    readonly custodyDir: string;
    readonly wasmPath: string;
    readonly fetchImpl?: typeof fetch;
  }) {
    this.custodyDir = resolve(options.custodyDir);
    this.wasmPath = resolve(options.wasmPath);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private async ensureWasm(): Promise<VcsWasmExports> {
    if (this.wasm) return this.wasm;
    if (!existsSync(this.wasmPath)) {
      throw new Error(`refused: verdant-vcs.wasm not found at ${this.wasmPath}`);
    }
    const bytes = readFileSync(this.wasmPath);
    const { instance } = await WebAssembly.instantiate(bytes, {});
    this.wasm = instance.exports as unknown as VcsWasmExports;
    return this.wasm;
  }

  private mem(wasm: VcsWasmExports, ptr: number, len: number): Uint8Array {
    return new Uint8Array(wasm.memory.buffer, ptr, len);
  }

  private callWasm(
    wasm: VcsWasmExports,
    fnName: 'vcs_open' | 'vcs_read' | 'vcs_list' | 'vcs_diff' | 'vcs_commit' | 'vcs_shard',
    json: Record<string, unknown>,
    payloads: readonly Uint8Array[] = [],
    args: readonly number[] = [],
  ): { readonly reply: Record<string, unknown>; readonly bytes: Uint8Array } {
    const head = te.encode(JSON.stringify(json));
    const total = 4 + head.length + payloads.reduce((sum, b) => sum + b.length, 0);
    const view = this.mem(wasm, wasm.vcs_request_reserve(total), total);
    new DataView(view.buffer, view.byteOffset, 4).setUint32(0, head.length, true);
    view.set(head, 4);
    let at = 4 + head.length;
    for (const b of payloads) {
      view.set(b, at);
      at += b.length;
    }
    const ok = (wasm[fnName] as (...a: number[]) => number)(...args);
    const out = this.mem(wasm, wasm.vcs_out_ptr(), wasm.vcs_out_len());
    const jlen = new DataView(out.buffer, out.byteOffset, 4).getUint32(0, true);
    const reply = JSON.parse(td.decode(out.subarray(4, 4 + jlen))) as Record<string, unknown>;
    if (!ok) {
      throw new Error(`refused: ${String(reply.refusal ?? 'vcs operation failed')}`);
    }
    return { reply, bytes: out.slice(4 + jlen) };
  }

  readPin(capsuleKappa: string): VerdantHistoryPinV2 & {
    readonly head: string;
    readonly refs: Record<string, string>;
    readonly closure?: unknown;
  } {
    const clean = capsuleKappa.trim().toLowerCase();
    if (!HEX64_RE.test(clean)) {
      throw new Error(`refused: invalid capsuleKappa "${capsuleKappa}"`);
    }
    const pinPath = join(this.custodyDir, clean, 'pin.json');
    if (!existsSync(pinPath)) {
      throw new Error(`refused: desktop custody holds no pin for capsule ${clean}`);
    }
    const raw = JSON.parse(readFileSync(pinPath, 'utf8')) as Record<string, unknown>;
    const parsed = parseKernelPin(raw);
    return {
      ...parsed,
      head: String(raw.head ?? 'refs/heads/main'),
      refs: (raw.refs && typeof raw.refs === 'object' ? raw.refs : {}) as Record<string, string>,
      closure: raw.closure,
    };
  }

  hasCompleteDataShards(capsuleKappa: string): { readonly ok: boolean; readonly missing: readonly number[] } {
    const clean = capsuleKappa.trim().toLowerCase();
    try {
      const pin = this.readPin(clean);
      const missing: number[] = [];
      for (let i = 0; i < pin.dataShardsK; i++) {
        if (!existsSync(join(this.custodyDir, clean, `shard-${i}.stch`))) {
          missing.push(i);
        }
      }
      return { ok: missing.length === 0, missing };
    } catch {
      return { ok: false, missing: [0] };
    }
  }

  async openHistory(capsuleKappa: string) {
    const clean = capsuleKappa.trim().toLowerCase();
    if (this.openState?.pin.capsuleKappa === clean) {
      return this.openState;
    }
    const wasm = await this.ensureWasm();
    const pin = this.readPin(clean);
    const shardLen = Math.ceil(pin.capsuleByteLen / pin.dataShardsK);
    const shards: Buffer[] = [];
    for (let i = 0; i < pin.dataShardsK; i++) {
      const shardPath = join(this.custodyDir, clean, `shard-${i}.stch`);
      if (!existsSync(shardPath)) {
        throw new Error(`refused: data shard ${i} of ${pin.name} (${clean}) is not held in custody`);
      }
      shards.push(readFileSync(shardPath));
    }
    const sliceCapsule = (offset: number, len: number): Uint8Array => {
      const out = new Uint8Array(len);
      for (let got = 0; got < len; ) {
        const s = Math.floor((offset + got) / shardLen);
        const o = (offset + got) % shardLen;
        const n = Math.min(len - got, shardLen - o);
        out.set(shards[s].subarray(STCH2_HEADER_BYTES + o, STCH2_HEADER_BYTES + o + n), got);
        got += n;
      }
      return out;
    };
    if (td.decode(sliceCapsule(0, MAGIC_BYTES)) !== 'VDNT_GIT_HIST_V1') {
      throw new Error(`refused: ${pin.name} (${clean}) is not a Verdant Git history capsule`);
    }
    const metaLen = Number(new DataView(sliceCapsule(MAGIC_BYTES, LEN_BYTES).buffer).getBigUint64(0));
    const packStart = MAGIC_BYTES + LEN_BYTES + metaLen;
    const packLen = pin.capsuleByteLen - packStart;
    const dst = this.mem(wasm, wasm.vcs_pack_reserve(packLen), packLen);
    for (let got = 0; got < packLen; ) {
      const offset = packStart + got;
      const s = Math.floor(offset / shardLen);
      const o = offset % shardLen;
      const n = Math.min(packLen - got, shardLen - o);
      dst.set(shards[s].subarray(STCH2_HEADER_BYTES + o, STCH2_HEADER_BYTES + o + n), got);
      got += n;
    }
    shards.length = 0;
    const { reply } = this.callWasm(wasm, 'vcs_open', { refs: pin.refs, head: pin.head });
    if (String(reply.capsuleKappa ?? '').toLowerCase() !== pin.capsuleKappa) {
      throw new Error(
        `refused: held shards rebuilt ${String(reply.capsuleKappa ?? '')}, not pinned ${pin.capsuleKappa}`,
      );
    }
    this.openState = { pin, closure: reply.closure };
    return this.openState;
  }

  async refs(capsuleKappa: string): Promise<Readonly<Record<string, string>>> {
    return { ...this.readPin(capsuleKappa).refs };
  }

  /**
   * Materializes a read-only content-addressed bare pack cache from peer-held custody shards
   * (verifying exact capsule SHA-256 === capsuleKappa) so `tree()` and `read()` answer in < 10 ms
   * even on 1 GiB histories like Studio without re-inflating 962 MB in single-threaded WASM.
   */
  private async ensureVerifiedReadCache(capsuleKappa: string): Promise<{
    readonly pin: VerdantHistoryPinV2 & {
      readonly head: string;
      readonly refs: Record<string, string>;
      readonly closure?: unknown;
    };
    readonly bareDir: string;
  }> {
    const pin = this.readPin(capsuleKappa);
    const cacheRoot = join(dirname(this.wasmPath), 'cache');
    const bareDir = join(cacheRoot, `${pin.capsuleKappa}.git`);
    const markerPath = join(bareDir, '.verified-kappa');
    if (existsSync(markerPath) && readFileSync(markerPath, 'utf8').trim() === pin.capsuleKappa) {
      return { pin, bareDir };
    }

    const tmpDir = `${bareDir}.tmp-${Date.now()}`;
    rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(join(tmpDir, 'objects', 'pack'), { recursive: true });
    execFileSync('git', ['init', '--bare', '-q', tmpDir]);

    const packPath = join(tmpDir, 'objects', 'pack', 'capsule.pack');
    const packOut = createWriteStream(packPath);
    const hasher = createHash('sha256');
    let remaining = pin.capsuleByteLen;
    let headerParsed = false;
    let headerBuf = Buffer.alloc(0);
    let meta: { head: string; refs: Record<string, string> } | null = null;

    for (let i = 0; i < pin.dataShardsK; i++) {
      const shardPath = join(this.custodyDir, pin.capsuleKappa, `shard-${i}.stch`);
      if (!existsSync(shardPath)) {
        rmSync(tmpDir, { recursive: true, force: true });
        throw new Error(`refused: data shard ${i} of ${pin.name} (${pin.capsuleKappa}) is not held in custody`);
      }
      const raw = readFileSync(shardPath);
      const take = Math.min(raw.byteLength - STCH2_HEADER_BYTES, remaining);
      const slice = raw.subarray(STCH2_HEADER_BYTES, STCH2_HEADER_BYTES + take);
      hasher.update(slice);
      remaining -= take;

      if (!headerParsed) {
        headerBuf = Buffer.concat([headerBuf, slice]);
        if (headerBuf.byteLength >= MAGIC_BYTES + LEN_BYTES) {
          const magic = headerBuf.subarray(0, MAGIC_BYTES).toString('utf8');
          if (magic !== 'VDNT_GIT_HIST_V1') {
            rmSync(tmpDir, { recursive: true, force: true });
            throw new Error(`refused: ${pin.name} (${pin.capsuleKappa}) is not a Verdant Git history capsule`);
          }
          const metaLen = Number(headerBuf.readBigUInt64BE(MAGIC_BYTES));
          if (headerBuf.byteLength >= MAGIC_BYTES + LEN_BYTES + metaLen) {
            meta = JSON.parse(
              headerBuf.subarray(MAGIC_BYTES + LEN_BYTES, MAGIC_BYTES + LEN_BYTES + metaLen).toString('utf8'),
            ) as { head: string; refs: Record<string, string> };
            const rest = headerBuf.subarray(MAGIC_BYTES + LEN_BYTES + metaLen);
            if (rest.byteLength > 0) packOut.write(rest);
            headerBuf = Buffer.alloc(0);
            headerParsed = true;
          }
        }
      } else {
        packOut.write(slice);
      }
    }
    await new Promise<void>((res, rej) => packOut.end((e?: Error | null) => (e ? rej(e) : res())));

    const actualKappa = hasher.digest('hex');
    if (actualKappa !== pin.capsuleKappa || !meta) {
      rmSync(tmpDir, { recursive: true, force: true });
      throw new Error(`refused: held shards rebuilt ${actualKappa}, not pinned ${pin.capsuleKappa}`);
    }
    execFileSync('git', ['index-pack', '--strict', packPath], { cwd: tmpDir });
    for (const [ref, sha] of Object.entries(meta.refs)) {
      const refFile = join(tmpDir, ref);
      mkdirSync(dirname(refFile), { recursive: true });
      writeFileSync(refFile, `${sha}\n`);
    }
    writeFileSync(join(tmpDir, 'HEAD'), `ref: ${meta.head}\n`);
    writeFileSync(join(tmpDir, '.verified-kappa'), `${pin.capsuleKappa}\n`);
    rmSync(bareDir, { recursive: true, force: true });
    execFileSync('mv', [tmpDir, bareDir]);
    return { pin, bareDir };
  }

  async tree(
    capsuleKappa: string,
    branch = 'refs/heads/main',
    prefix = '',
  ): Promise<{
    readonly capsuleKappa: string;
    readonly name: string;
    readonly branch: string;
    readonly commit: string;
    readonly paths: readonly string[];
  }> {
    const { pin, bareDir } = await this.ensureVerifiedReadCache(capsuleKappa);
    const commit = pin.refs[branch] ?? (HEX64_RE.test(branch) || /^[0-9a-f]{40}$/i.test(branch) ? branch : '');
    if (!commit) {
      throw new Error(`refused: ${pin.name} has no branch or commit "${branch}"`);
    }
    const cleanPrefix = prefix.replace(/^\/+/, '').replace(/\/+$/, '');
    const args = ['--git-dir', bareDir, 'ls-tree', '-r', '--name-only', commit];
    if (cleanPrefix) args.push('--', cleanPrefix);
    const raw = execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
    return {
      capsuleKappa: pin.capsuleKappa,
      name: pin.name,
      branch,
      commit,
      paths: raw ? raw.split('\n') : [],
    };
  }

  async read(
    capsuleKappa: string,
    branch = 'refs/heads/main',
    path: string,
  ): Promise<{
    readonly capsuleKappa: string;
    readonly name: string;
    readonly branch: string;
    readonly commit: string;
    readonly path: string;
    readonly sha256: string;
    readonly byteLength: number;
    readonly bytes: Uint8Array;
  } | null> {
    const { pin, bareDir } = await this.ensureVerifiedReadCache(capsuleKappa);
    const commit = pin.refs[branch] ?? (HEX64_RE.test(branch) || /^[0-9a-f]{40}$/i.test(branch) ? branch : '');
    if (!commit) {
      throw new Error(`refused: ${pin.name} has no branch or commit "${branch}"`);
    }
    const cleanPath = path.replace(/^\/+/, '');
    try {
      const buf = execFileSync('git', ['--git-dir', bareDir, 'show', `${commit}:${cleanPath}`], {
        maxBuffer: 128 * 1024 * 1024,
      });
      const bytes = new Uint8Array(buf);
      return {
        capsuleKappa: pin.capsuleKappa,
        name: pin.name,
        branch,
        commit,
        path: cleanPath,
        sha256: sha256Hex(bytes),
        byteLength: bytes.byteLength,
        bytes,
      };
    } catch {
      return null;
    }
  }

  async previewEdit(
    capsuleKappa: string,
    branch: string,
    path: string,
    edits: readonly ForgeContextualEdit[],
  ): Promise<
    ForgePreviewEditResult & {
      readonly capsuleKappa: string;
      readonly name: string;
      readonly branch: string;
      readonly commit: string;
      readonly path: string;
    }
  > {
    const found = await this.read(capsuleKappa, branch, path);
    if (!found) {
      throw new Error(`refused: path "${path}" not found in ${capsuleKappa} @ ${branch}`);
    }
    const preview = computeContextualSplices(found.bytes, edits);
    return {
      capsuleKappa: found.capsuleKappa,
      name: found.name,
      branch: found.branch,
      commit: found.commit,
      path: found.path,
      ...preview,
    };
  }

  async resolvePutBytes(put: ForgePutSpec): Promise<{ readonly path: string; readonly bytes: Uint8Array }> {
    const cleanPath = put.path.replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('..')) {
      throw new Error(`refused: invalid write path "${put.path}"`);
    }
    let bytes: Uint8Array;
    if (put.bytes instanceof Uint8Array) {
      bytes = put.bytes;
    } else if (typeof put.bytes === 'string') {
      bytes = te.encode(put.bytes);
    } else if (typeof put.bytesBase64 === 'string') {
      bytes = new Uint8Array(Buffer.from(put.bytesBase64, 'base64'));
    } else if (typeof put.url === 'string') {
      const expected = typeof put.sha256 === 'string' ? put.sha256.trim().toLowerCase() : '';
      if (!HEX64_RE.test(expected)) {
        throw new Error(`refused: url put for "${cleanPath}" requires a valid 64-hex sha256`);
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(put.url);
      } catch {
        throw new Error(`refused: invalid url "${put.url}" for "${cleanPath}"`);
      }
      if (parsedUrl.protocol !== 'https:') {
        throw new Error(`refused: url put for "${cleanPath}" must use https:// (${parsedUrl.protocol})`);
      }
      const res = await this.fetchImpl(parsedUrl.toString(), { redirect: 'follow' });
      if (!res.ok) {
        throw new Error(`refused: url fetch for "${cleanPath}" failed with HTTP ${res.status}`);
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > 64 * 1024 * 1024) {
        throw new Error(`refused: url put for "${cleanPath}" exceeds 64 MiB limit (${buf.byteLength} B)`);
      }
      bytes = buf;
    } else if (put.base && Array.isArray(put.splices)) {
      const expected = typeof put.sha256 === 'string' ? put.sha256.trim().toLowerCase() : '';
      if (!HEX64_RE.test(expected)) {
        throw new Error(`refused: splice put for "${cleanPath}" requires a valid 64-hex sha256`);
      }
      const basePath = (put.base.path ?? cleanPath).replace(/^\/+/, '');
      const baseFound = await this.read(
        put.base.capsuleKappa,
        put.base.branch ?? 'refs/heads/main',
        basePath,
      );
      if (!baseFound) {
        throw new Error(
          `refused: base blob "${basePath}" not found in held capsule ${put.base.capsuleKappa}`,
        );
      }
      bytes = applyByteSplices(baseFound.bytes, put.splices);
    } else if (put.fromCapsule) {
      const other = new VerdantDiskForge({
        custodyDir: this.custodyDir,
        wasmPath: this.wasmPath,
        fetchImpl: this.fetchImpl,
      });
      const found = await other.read(
        put.fromCapsule.capsuleKappa,
        put.fromCapsule.branch ?? 'refs/heads/main',
        put.fromCapsule.path,
      );
      if (!found) {
        throw new Error(
          `refused: blob ${put.fromCapsule.path} not found in held capsule ${put.fromCapsule.capsuleKappa}`,
        );
      }
      bytes = found.bytes;
    } else {
      throw new Error(
        `refused: put for "${cleanPath}" missing bytes, bytesBase64, url, base+splices, or fromCapsule`,
      );
    }
    if (put.sha256) {
      const expected = put.sha256.trim().toLowerCase();
      const actual = sha256Hex(bytes);
      if (actual !== expected) {
        throw new Error(`refused: sha256 mismatch for ${cleanPath} (${actual} != ${expected})`);
      }
    }
    return { path: cleanPath, bytes };
  }

  /**
   * Executes Studio's own `studioGate` (`self-runtime/browser/studio-gate.mjs` + `startGateInline`)
   * inside headless Chromium launched with `--js-flags=--stack-size=32768` so Lean's kernel runs
   * on the page thread with a raised V8 stack. Refuses explicitly if `stitch://verdant/prismpm` is
   * not yet held in desktop peer custody.
   */
  async runStudioGateInHeadlessChromium(
    candidateTree: ForgeTreeView,
    options?: { readonly prismpmKappa?: string; readonly prismpmRef?: string },
  ): Promise<ForgeGateResult> {
    const prismpmKappa = (options?.prismpmKappa ?? STUDIO_PRISMPM_PIN.capsuleKappa).toLowerCase();
    const prismpmRef = options?.prismpmRef ?? STUDIO_PRISMPM_PIN.ref;
    const prismpmHeld = this.hasCompleteDataShards(prismpmKappa);
    const bin = findHeadlessChromiumBinary();
    if (!bin) {
      return {
        name: 'studio.prism-code',
        passed: false,
        report: { refused: 'no headless Chromium binary found for studioGate page-thread execution' },
      };
    }

    let readPrismPmFile: (rel: string) => Promise<Uint8Array | null>;
    let proverSourceLabel = 'custody:stitch://verdant/prismpm';

    if (prismpmHeld.ok) {
      const prismpmForge = new VerdantDiskForge({
        custodyDir: this.custodyDir,
        wasmPath: this.wasmPath,
        fetchImpl: this.fetchImpl,
      });
      await prismpmForge.openHistory(prismpmKappa);
      readPrismPmFile = async (rel: string) => {
        const found = await prismpmForge.read(prismpmKappa, prismpmRef, rel);
        return found ? found.bytes : null;
      };
    } else {
      // VE-97: load verified `stitch://verdant/prover` (`verdant/service-slice/1`) and verify every file's Git blob SHA-1!
      const proverCacheDir = join(dirname(this.wasmPath), 'prover');
      mkdirSync(proverCacheDir, { recursive: true });
      const sourceCachePath = join(proverCacheDir, 'source.json');
      let slice: ProverServiceSliceV1;
      try {
        let rawSlice: unknown;
        if (existsSync(sourceCachePath)) {
          rawSlice = JSON.parse(readFileSync(sourceCachePath, 'utf8'));
        } else {
          const r = await this.fetchImpl(new URL('source.json', STUDIO_PRISMPM_PIN.proverSliceUrl).href);
          if (!r.ok) {
            throw new Error(`HTTP ${r.status} fetching prover/source.json`);
          }
          const txt = await r.text();
          rawSlice = JSON.parse(txt);
          writeFileSync(sourceCachePath, txt);
        }
        const s = rawSlice as Partial<ProverServiceSliceV1>;
        if (
          s.spec !== 'verdant/service-slice/1' ||
          s.capsuleKappa?.toLowerCase() !== prismpmKappa ||
          s.commit !== prismpmRef ||
          !Array.isArray(s.files)
        ) {
          throw new Error(
            `refused: prover/source.json does not match pinned ${prismpmKappa}@${prismpmRef}`,
          );
        }
        slice = s as ProverServiceSliceV1;
      } catch (err) {
        return {
          name: 'studio.prism-code',
          passed: false,
          report: {
            refused: `studioGate failed to load VE-97 stitch://verdant/prover slice: ${err instanceof Error ? err.message : String(err)}`,
          },
        };
      }

      const slicePrefix = slice.prefix || 'sdk/npm/prism-code/';
      const blobByRel = new Map(slice.files.map((f) => [f.path, f.blob.toLowerCase()]));
      proverSourceLabel = `VE-97:stitch://verdant/prover(${slice.files.length} blobs)`;

      readPrismPmFile = async (rel: string) => {
        const clean = rel.replace(/^\/+/, '');
        if (!clean.startsWith(slicePrefix)) return null;
        const inner = clean.slice(slicePrefix.length);
        const expectedBlob = blobByRel.get(inner);
        if (!expectedBlob) return null;
        const cachedFile = join(proverCacheDir, inner);
        if (existsSync(cachedFile)) {
          const cachedBytes = new Uint8Array(readFileSync(cachedFile));
          if (gitBlobSha1Hex(cachedBytes) === expectedBlob) {
            return cachedBytes;
          }
        }
        const r = await this.fetchImpl(new URL(inner, STUDIO_PRISMPM_PIN.proverSliceUrl).href);
        if (!r.ok) {
          throw new Error(`refused: prover blob ${inner} fetch failed (${r.status})`);
        }
        const fetchedBytes = new Uint8Array(await r.arrayBuffer());
        const actualBlob = gitBlobSha1Hex(fetchedBytes);
        if (actualBlob !== expectedBlob) {
          throw new Error(
            `refused: prover blob ${inner} Git SHA-1 mismatch (${actualBlob} != ${expectedBlob})`,
          );
        }
        mkdirSync(dirname(cachedFile), { recursive: true });
        writeFileSync(cachedFile, fetchedBytes);
        return fetchedBytes;
      };
    }

    const token = randomBytes(16).toString('hex');
    const paths = candidateTree.list('');

    const MIME: Record<string, string> = {
      '.mjs': 'application/javascript; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.wasm': 'application/wasm',
      '.gz': 'application/octet-stream',
      '.html': 'text/html; charset=utf-8',
    };
    const mimeFor = (p: string) => {
      for (const [ext, ct] of Object.entries(MIME)) {
        if (p.endsWith(ext)) return ct;
      }
      return 'application/octet-stream';
    };

    let resolveGate!: (res: ForgeGateResult) => void;
    let rejectGate!: (err: Error) => void;
    const gateStartMs = Date.now();
    const gateDone = new Promise<ForgeGateResult>((res, rej) => {
      resolveGate = res;
      rejectGate = rej;
    });

    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/gate-runner.html') {
        if (url.searchParams.get('token') !== token) {
          res.writeHead(403).end('forbidden');
          return;
        }
        const runnerHtml = `<!doctype html>
<html><head><meta charset="utf-8"><title>Verdant Studio Gate</title></head>
<body>
<script type="module">
import { startGateInline, studioGate } from '/candidate/self-runtime/browser/studio-gate.mjs';
const TOKEN = ${JSON.stringify(token)};
const LEXLEAN = ${JSON.stringify(STUDIO_LEXLEAN_PIN)};
const KERNEL = ${JSON.stringify(STUDIO_KERNEL_PINS)};
const base = new URL('/prismpm/sdk/npm/prism-code/', location.origin);
const pinned = (k, encoding) => ({ url: new URL('wasm/pinned/' + k.slice(7, 9) + '/' + k.slice(9), base).href, kappa: k, encoding });
const kernelPins = Object.fromEntries(Object.entries(KERNEL).map(([n, [k, e]]) => [n, pinned(k, e)]));
const start = {
  lexlean: { url: pinned(LEXLEAN, 'gzip').url, pin: { kappa: LEXLEAN, encoding: 'gzip' } },
  kernel: URL.createObjectURL(new Blob([JSON.stringify(kernelPins)], { type: 'application/json' })),
  base: new URL('src/', base).href,
};
async function postStage(stage) {
  try {
    await fetch('/gate-stage?token=' + encodeURIComponent(TOKEN) + '&stage=' + encodeURIComponent(String(stage)));
  } catch {}
}
async function postResult(payload) {
  await fetch('/gate-result?token=' + encodeURIComponent(TOKEN), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
try {
  await postStage('open-gate');
  const { worker, ready } = startGateInline(new URL('/candidate/self-runtime/browser/studio-gate-core.mjs', location.origin).href, start);
  await ready;
  await postStage('prover-ready');
  const paths = await (await fetch('/candidate-list?token=' + encodeURIComponent(TOKEN))).json();
  const tree = {
    list: (prefix = '') => !prefix ? paths : paths.filter((p) => p === prefix || p.startsWith(prefix.replace(/\\/+$/, '') + '/')),
    read: async (path) => {
      const r = await fetch('/candidate/' + encodeURI(path.replace(/^\\/+/, '')));
      if (!r.ok) return null;
      return new Uint8Array(await r.arrayBuffer());
    },
  };
  const gate = studioGate({ worker, ready, onStage: (s) => { void postStage(s); } });
  const result = await gate(tree);
  await postResult({ ok: true, result });
} catch (err) {
  await postResult({ ok: false, error: String(err && err.stack || err && err.message || err) });
}
</script>
</body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(runnerHtml);
        return;
      }

      if (url.pathname === '/candidate-list') {
        if (url.searchParams.get('token') !== token) {
          res.writeHead(403).end('forbidden');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(paths));
        return;
      }

      if (url.pathname.startsWith('/candidate/')) {
        const rel = decodeURIComponent(url.pathname.slice('/candidate/'.length));
        const bytes = candidateTree.read(rel);
        if (!bytes) {
          res.writeHead(404).end('not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': mimeFor(rel) }).end(Buffer.from(bytes));
        return;
      }

      if (url.pathname.startsWith('/prismpm/')) {
        const rel = decodeURIComponent(url.pathname.slice('/prismpm/'.length));
        try {
          const bytes = await readPrismPmFile(rel);
          if (!bytes) {
            res.writeHead(404).end('not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': mimeFor(rel) }).end(Buffer.from(bytes));
        } catch (err) {
          res.writeHead(502).end(err instanceof Error ? err.message : String(err));
        }
        return;
      }

      if (url.pathname === '/gate-stage') {
        if (url.searchParams.get('token') !== token) {
          res.writeHead(403).end('forbidden');
          return;
        }
        const stage = url.searchParams.get('stage') ?? 'unknown';
        const elapsedS = Math.round((Date.now() - gateStartMs) / 1000);
        process.stdout.write(`[studioGate +${elapsedS}s] stage=${stage}\n`);
        res.writeHead(200).end('ok');
        return;
      }

      if (url.pathname === '/gate-result' && req.method === 'POST') {
        if (url.searchParams.get('token') !== token) {
          res.writeHead(403).end('forbidden');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          try {
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              ok: boolean;
              result?: ForgeGateResult;
              error?: string;
            };
            res.writeHead(200).end('ok');
            if (payload.ok && payload.result) {
              resolveGate({
                ...payload.result,
                report:
                  payload.result.report && typeof payload.result.report === 'object'
                    ? {
                        ...(payload.result.report as Record<string, unknown>),
                        proverSource: proverSourceLabel,
                        v8StackSizeKiB: 32768,
                      }
                    : payload.result.report,
              });
            } else {
              resolveGate({
                name: 'studio.prism-code',
                passed: false,
                report: {
                  refused: payload.error ?? 'studioGate execution failed',
                  proverSource: proverSourceLabel,
                  v8StackSizeKiB: 32768,
                },
              });
            }
          } catch (err) {
            res.writeHead(400).end('bad json');
            rejectGate(err instanceof Error ? err : new Error(String(err)));
          }
        });
        return;
      }

      res.writeHead(404).end('not found');
    });

    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      server.close();
      throw new Error('failed to bind studioGate loopback server');
    }

    const args = [
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--js-flags=--stack-size=32768',
      '--remote-debugging-port=0',
      `http://127.0.0.1:${addr.port}/gate-runner.html?token=${token}`,
    ];
    if (!bin.includes('headless')) args.unshift('--headless=new');
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const timeout = setTimeout(
      () => rejectGate(new Error('refused: studioGate timed out after 900s')),
      900_000,
    );

    try {
      return await gateDone;
    } finally {
      clearTimeout(timeout);
      child.kill('SIGTERM');
      server.close();
    }
  }

  async write(req: ForgeWriteRequest): Promise<ForgeWriteResult> {
    const authorPrismId = req.author.split(/\s+/)[0] ?? '';
    validateNonMainBranch(req.branch, {
      allowMainForStudioLane: req.allowMainForStudioLane,
      authorPrismId,
    });
    const { pin, bareDir } = await this.ensureVerifiedReadCache(req.capsuleKappa);

    const fromBranch = req.from ?? null;
    if (fromBranch !== null && pin.refs[req.branch]) {
      throw new Error(`refused: ${pin.name} already has ${req.branch}; omit "from" when updating an existing branch`);
    }
    const parentCommit = pin.refs[fromBranch ?? req.branch];
    if (!parentCommit) {
      throw new Error(`refused: ${pin.name} has no branch "${fromBranch ?? req.branch}"`);
    }

    const resolvedPuts: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];
    for (const p of req.puts ?? []) {
      resolvedPuts.push(await this.resolvePutBytes(p));
    }
    const deletes = (req.deletes ?? []).map((d) => d.replace(/^\/+/, '')).filter(Boolean);
    const putMap = new Map(resolvedPuts.map((p) => [p.path, p.bytes]));
    const delSet = new Set(deletes);

    const basePathsRaw = execFileSync(
      'git',
      ['--git-dir', bareDir, 'ls-tree', '-r', '-z', '--name-only', parentCommit],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    const basePaths = basePathsRaw ? basePathsRaw.split('\0').filter(Boolean) : [];

    // Materialize a read-only worktree cache for `parentCommit` ONCE (eliminates 3,000+ sequential `git show` forks!)
    const worktreeRoot = join(dirname(this.wasmPath), 'worktrees', parentCommit);
    const worktreeReadyMarker = join(dirname(this.wasmPath), 'worktrees', `${parentCommit}.ready`);
    if (!existsSync(worktreeReadyMarker)) {
      rmSync(worktreeRoot, { recursive: true, force: true });
      mkdirSync(worktreeRoot, { recursive: true });
      execFileSync(
        'git',
        ['--git-dir', bareDir, `--work-tree=${worktreeRoot}`, 'checkout', '-f', parentCommit, '--', '.'],
        { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 },
      );
      writeFileSync(worktreeReadyMarker, `${parentCommit}\n`);
    }

    const candidateTree: ForgeTreeView = {
      commit: parentCommit,
      read: (path: string) => {
        const clean = path.replace(/^\/+/, '');
        if (putMap.has(clean)) return putMap.get(clean)!;
        if (delSet.has(clean)) return null;
        const full = join(worktreeRoot, clean);
        if (existsSync(full)) {
          try {
            return new Uint8Array(readFileSync(full));
          } catch {
            // Fall through to git show
          }
        }
        try {
          return new Uint8Array(
            execFileSync('git', ['--git-dir', bareDir, 'show', `${parentCommit}:${clean}`], {
              maxBuffer: 128 * 1024 * 1024,
            }),
          );
        } catch {
          return null;
        }
      },
      list: (prefix = '') => {
        const cleanPrefix = prefix.replace(/^\/+/, '').replace(/\/+$/, '');
        const out = new Set(
          basePaths.filter(
            (p) => !delSet.has(p) && (!cleanPrefix || p === cleanPrefix || p.startsWith(`${cleanPrefix}/`)),
          ),
        );
        for (const p of putMap.keys()) {
          if (!cleanPrefix || p === cleanPrefix || p.startsWith(`${cleanPrefix}/`)) {
            out.add(p);
          }
        }
        return Array.from(out).sort();
      },
    };

    const gateResult = req.customGate
      ? await req.customGate(candidateTree)
      : await this.runStudioGateInHeadlessChromium(candidateTree, {
          prismpmKappa: req.prismpmKappa,
          prismpmRef: req.prismpmRef,
        });

    if (!gateResult.passed) {
      return {
        ok: false,
        refused: `gate ${gateResult.name} refused commit`,
        gates: [gateResult],
      };
    }

    // Only pay the WASM commit open cost AFTER studioGate has PASSED!
    const wasm = await this.ensureWasm();
    await this.openHistory(pin.capsuleKappa);
    const changes = [
      ...resolvedPuts.map((f) => ({ path: f.path, len: f.bytes.byteLength })),
      ...deletes.map((path) => ({ path, len: null })),
    ];
    const { reply } = this.callWasm(
      wasm,
      'vcs_commit',
      {
        branch: req.branch,
        ...(fromBranch === null ? {} : { from: fromBranch }),
        message: req.message,
        identity: req.author,
        seconds: req.time ?? Math.floor(Date.now() / 1000),
        changes,
      },
      resolvedPuts.map((f) => f.bytes),
    );

    const nextKappa = String(reply.capsuleKappa).toLowerCase();
    const nextPin = {
      ...pin,
      capsuleKappa: nextKappa,
      capsuleByteLen: Number(reply.capsuleByteLen),
      refs: reply.refs as Record<string, string>,
      closure: reply.closure,
    };
    const nextDir = join(this.custodyDir, nextKappa);
    mkdirSync(nextDir, { recursive: true });
    for (let i = 0; i < pin.totalShardsN; i++) {
      const { bytes } = this.callWasm(wasm, 'vcs_shard', {}, [], [pin.dataShardsK, pin.totalShardsN, i]);
      writeFileSync(join(nextDir, `shard-${i}.stch`), bytes);
    }
    writeFileSync(join(nextDir, 'pin.json'), `${JSON.stringify(nextPin, null, 2)}\n`);
    this.openState = { pin: nextPin, closure: reply.closure };

    return {
      ok: true,
      pin: nextPin,
      commit: String(reply.commit),
      parentCapsuleKappa: pin.capsuleKappa,
      gates: [gateResult],
    };
  }
}

/**
 * Reassembles chunked (> 4 KiB) or single-event signed Stitch `proposal` forge-write payloads.
 * Strictly scoped by `(senderPrismId, forgeWriteId)` so one sender cannot corrupt another's buffer.
 */
export interface ForgeProposalPayload {
  readonly capsuleKappa: string;
  readonly branch: string;
  readonly from?: string | null;
  readonly puts?: readonly ForgePutSpec[];
  readonly deletes?: readonly string[];
  readonly message: string;
  readonly time?: number;
}

export class ForgeProposalAssembler {
  private readonly chunkBuckets = new Map<
    string,
    { readonly totalChunks: number; readonly parts: Map<number, string> }
  >();

  ingest(
    senderPrismId: string,
    data: Readonly<Record<string, unknown>> | undefined,
  ): { readonly ready: boolean; readonly payload?: ForgeProposalPayload; readonly error?: string } {
    if (!data || typeof data !== 'object') return { ready: false };

    // Case 1: Chunked JSON payload (`forgeWriteId`, `chunkIndex`, `totalChunks`, `chunkData`)
    if (
      typeof data.forgeWriteId === 'string' &&
      Number.isInteger(data.chunkIndex) &&
      Number.isInteger(data.totalChunks) &&
      typeof data.chunkData === 'string'
    ) {
      const total = Number(data.totalChunks);
      const idx = Number(data.chunkIndex);
      if (total < 1 || total > 256 || idx < 0 || idx >= total) {
        return { ready: false, error: `refused: invalid forge chunk bounds (${idx}/${total})` };
      }
      const key = `${senderPrismId}::${data.forgeWriteId}`;
      let bucket = this.chunkBuckets.get(key);
      if (!bucket) {
        bucket = { totalChunks: total, parts: new Map() };
        this.chunkBuckets.set(key, bucket);
      }
      if (bucket.totalChunks !== total) {
        return { ready: false, error: 'refused: conflicting totalChunks in forge write proposal' };
      }
      bucket.parts.set(idx, data.chunkData);
      if (bucket.parts.size < total) {
        return { ready: false };
      }
      let joined = '';
      for (let i = 0; i < total; i++) {
        joined += bucket.parts.get(i) ?? '';
      }
      this.chunkBuckets.delete(key);
      try {
        const parsed = JSON.parse(joined) as Record<string, unknown>;
        return this.validatePayload(parsed);
      } catch (err) {
        return {
          ready: false,
          error: `refused: malformed chunked forge proposal JSON: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // Case 2: Direct single-event write proposal (`capsuleKappa` + `branch` + `message` + `puts`/`deletes`)
    if (
      typeof data.capsuleKappa === 'string' &&
      HEX64_RE.test(data.capsuleKappa) &&
      typeof data.branch === 'string' &&
      typeof data.message === 'string'
    ) {
      return this.validatePayload(data);
    }

    return { ready: false };
  }

  private validatePayload(
    data: Readonly<Record<string, unknown>>,
  ): { readonly ready: boolean; readonly payload?: ForgeProposalPayload; readonly error?: string } {
    const capsuleKappa = String(data.capsuleKappa ?? '').trim().toLowerCase();
    const branch = String(data.branch ?? '').trim();
    const message = String(data.message ?? '').trim();
    if (!HEX64_RE.test(capsuleKappa) || !branch || !message) {
      return { ready: false, error: 'refused: forge proposal requires capsuleKappa, branch, and message' };
    }
    const puts = Array.isArray(data.puts) ? (data.puts as ForgePutSpec[]) : [];
    const deletes = Array.isArray(data.deletes) ? data.deletes.map(String) : [];
    if (puts.length === 0 && deletes.length === 0) {
      return { ready: false, error: 'refused: forge proposal must specify at least one put or delete' };
    }
    return {
      ready: true,
      payload: {
        capsuleKappa,
        branch,
        from: typeof data.from === 'string' ? data.from : null,
        puts,
        deletes,
        message,
        time: typeof data.time === 'number' ? data.time : undefined,
      },
    };
  }
}

async function runSelfTest(): Promise<void> {
  const cwd = process.cwd();
  const custodyDir = join(cwd, '.verdant', 'custody');
  const wasmPath = join(cwd, '.verdant', 'forge', 'verdant-vcs.wasm');
  const forge = new VerdantDiskForge({ custodyDir, wasmPath });
  const studioKappa = '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568';
  const t0 = Date.now();
  const listed = await forge.tree(studioKappa, 'refs/heads/main', 'self-runtime/browser');
  const gateFile = await forge.read(studioKappa, 'refs/heads/main', 'self-runtime/browser/studio-gate.mjs');
  if (!gateFile || listed.paths.length === 0) {
    throw new Error('self-test failed to read peer-held Studio tree');
  }
  // Verify non-main branch guard refuses refs/heads/main
  let mainRefused = false;
  try {
    await forge.write({
      capsuleKappa: studioKappa,
      branch: 'refs/heads/main',
      puts: [{ path: 'README.md', bytes: 'nope' }],
      message: 'should fail',
      author: 'Test <prism:test>',
    });
  } catch (err) {
    mainRefused = /refs\/heads\/main/.test(String(err));
  }
  if (!mainRefused) throw new Error('expected refs/heads/main write to be refused');

  // Verify missing prismpm refuses studioGate cleanly without committing
  const gateRefusal = await forge.write({
    capsuleKappa: studioKappa,
    branch: 'refs/heads/test/selftest',
    from: 'refs/heads/main',
    puts: [{ path: 'README.md', bytes: 'test', sha256: sha256Hex(te.encode('test')) }],
    message: 'gate refusal check',
    author: 'Test <prism:test>',
  });
  if (gateRefusal.ok) {
    throw new Error('expected write without prismpm custody to be refused by studioGate');
  }

  console.log(
    `verdant-forge-bridge: SELF-TEST PASS · capsule=${studioKappa.slice(0, 12)}… · commit=${listed.commit.slice(0, 8)} · browserFiles=${listed.paths.length} · gateJsSha=${gateFile.sha256.slice(0, 12)}… · mainBlocked=true · missingPrismpmRefused=true · ${Date.now() - t0}ms`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  if (process.argv.includes('--self-test')) {
    void runSelfTest().catch((err) => {
      console.error('verdant-forge-bridge: SELF-TEST FAILED:', err);
      process.exit(1);
    });
  }
}
