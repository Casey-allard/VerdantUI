#!/usr/bin/env tsx
/**
 * Pure In-Page `verdant-vcs.wasm` Studio Queue Runner (`scripts/run-studio-queue-ipns.ts`)
 *
 * Executes a verified `verdant/forge-queue/1` bundle (fetched from public IPFS IPNS V2)
 * inside a SINGLE headless Chromium `verdant-vcs.wasm` + VE-97 Lean 4 `studioGate` session:
 *   - Zero `git` CLI anywhere.
 *   - Zero outside network requests during gating (`fetchBytes` resolves strictly from local
 *     custody: `stitch://verdant/register/<kappa>/<path>` and `.verdant/forge/authorities-custody/<sha256>`).
 *   - Opens `9d8df990…` ONCE and executes Jobs 1..3 (`main-2`, `main-3`, `main-4`) sequentially
 *     on the evolving `refs/heads/main` head, running `puts` -> post-put `studio-steps.mjs` ->
 *     sequential overlay `steps` -> `withConformance` -> `studioGate` -> `vcs_commit` -> `vcs_shard`
 *     (`42/42` STCH2_RS shards persisted to `.verdant/custody/<nextKappa>/`).
 *   - A refused job stops the write chain verbatim, and Job 4 reads the resulting head.
 */

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { computeCidV1Raw } from '../src/engine/verdantOpenTransport';
import { findHeadlessChromiumBinary } from './verdant-webrtc-seeder';

const ROOT = resolve(process.env.VERDANT_ROOT ?? process.cwd());
const argVal = (flag: string, fallback: string): string =>
  process.argv.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1) ?? fallback;
const QUEUE_DIR = resolve(ROOT, argVal('--queue-dir', '.verdant/forge/queue-seq3'));
const CUSTODY_DIR = join(ROOT, '.verdant/custody');
const AUTH_CUSTODY_DIR = join(ROOT, '.verdant/forge/authorities-custody');
const PROVER_DIR = join(ROOT, '.verdant/forge/prover');
const WASM_PATH = process.env.VERDANT_VCS_WASM ?? join(ROOT, '.verdant/forge/verdant-vcs.wasm');
const START_KAPPA = argVal('--start-kappa', '9d8df990ea2dbc4b7347f0d449c60b7017cdc081716f2fa31349383b79622ba2');
const JOB_LABELS = argVal('--jobs', 'main-2,main-3,main-4')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const EXTRA_READ_COMMIT = argVal('--read-commit', '');
const EXTRA_READ_PATHS = argVal('--read-paths', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const AUTHOR = (() => {
  const a = process.env.VERDANT_AUTHOR ?? '';
  if (!/^\S.* <prism:[a-z0-9-]+>$/.test(a)) throw new Error('set VERDANT_AUTHOR to "Name <prism:...>" (the signing helper\'s own identity)');
  return a;
})();

const STUDIO_LEXLEAN_PIN = 'blake3:4f302c18e02a46b0d015c57bd389a0754b301ec876aa7a637f786c4562274ecb';
const STUDIO_KERNEL_PINS = {
  loader: ['blake3:ec13d669b62c9a0223a937e04c3df18235fa67878ca53ba926f75904fe9c4610', 'identity'],
  kernel: ['blake3:2f254140590074724ca1a8033080e0ae0834a018e06481ad7ccf7de9b80f175a', 'gzip'],
  library: ['blake3:f5502e3d8e4fd563f8bd352b427883149abd5dca0e6c47002fe686a5ddeae995', 'gzip'],
} as const;

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function gitBlobSha1Hex(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex');
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((res, rej) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks)));
    req.on('error', rej);
  });
}

async function main(): Promise<void> {
  const bin = findHeadlessChromiumBinary();
  if (!bin) throw new Error('refused: headless Chromium binary not found');

  const startPinPath = join(CUSTODY_DIR, START_KAPPA, 'pin.json');
  const startPin = JSON.parse(readFileSync(startPinPath, 'utf8'));

  const jobs = JOB_LABELS.map((label) => ({
    label,
    spec: JSON.parse(readFileSync(join(QUEUE_DIR, `${label}.json`), 'utf8')),
  }));

  // Build strict local-custody URL -> sha256 map (ZERO network fetches during gate!)
  const urlToSha = new Map<string, string>();
  for (const j of jobs) {
    for (const c of (j.spec.custody ?? []) as Array<{ url: string; sha256: string }>) {
      urlToSha.set(c.url, c.sha256.toLowerCase());
    }
  }

  // Load local verified VE-97 prover slice
  const proverSlice = JSON.parse(readFileSync(join(PROVER_DIR, 'source.json'), 'utf8')) as {
    prefix: string;
    files: Array<{ path: string; blob: string }>;
  };
  const slicePrefix = proverSlice.prefix || 'sdk/npm/prism-code/';
  const proverBlobByRel = new Map(proverSlice.files.map((f) => [f.path, f.blob.toLowerCase()]));

  const token = randomBytes(16).toString('hex');
  const treeMods = new Map<string, Uint8Array>();
  const job4ExportDir = join(QUEUE_DIR, 'job4-export');
  mkdirSync(job4ExportDir, { recursive: true });
  const job4Manifest: Array<{ path: string; bytes: number; sha256: string; blob: string; cid: string }> = [];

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

  let resolveDone!: (payload: unknown) => void;
  let rejectDone!: (err: Error) => void;
  const donePromise = new Promise<unknown>((res, rej) => {
    resolveDone = res;
    rejectDone = rej;
  });
  const startMs = Date.now();

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (url.pathname === '/runner.html') {
      if (url.searchParams.get('token') !== token) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Verdant Studio Queue Runner</title></head>
<body>
<script type="module">
const TOKEN = ${JSON.stringify(token)};
const START_PIN = ${JSON.stringify(startPin)};
const JOBS = ${JSON.stringify(jobs)};
const AUTHOR = ${JSON.stringify(AUTHOR)};
const LEXLEAN = ${JSON.stringify(STUDIO_LEXLEAN_PIN)};
const KERNEL = ${JSON.stringify(STUDIO_KERNEL_PINS)};
const STCH2_HEADER = 80;
const MAGIC_BYTES = 16;
const LEN_BYTES = 8;
const te = new TextEncoder();
const td = new TextDecoder();

async function logStage(stage) {
  try {
    await fetch('/stage?token=' + encodeURIComponent(TOKEN) + '&s=' + encodeURIComponent(String(stage)));
  } catch {}
}
async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}
function b64ToBytes(b64) {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function applySplices(base, splices) {
  const norm = splices.map((s) => ({
    offset: Number(s.offset),
    deleteLength: Number(s.deleteLength),
    insertBytes: b64ToBytes(s.insertBase64 || ''),
  })).sort((a, b) => a.offset - b.offset);
  let cursor = 0;
  const parts = [];
  let total = 0;
  for (const s of norm) {
    if (s.offset < cursor || s.offset + s.deleteLength > base.byteLength) {
      throw new Error('refused: invalid splice bounds at ' + s.offset);
    }
    if (s.offset > cursor) { const sl = base.subarray(cursor, s.offset); parts.push(sl); total += sl.byteLength; }
    if (s.insertBytes.byteLength > 0) { parts.push(s.insertBytes); total += s.insertBytes.byteLength; }
    cursor = s.offset + s.deleteLength;
  }
  if (cursor < base.byteLength) { const tail = base.subarray(cursor); parts.push(tail); total += tail.byteLength; }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.byteLength; }
  return out;
}

const results = [];
try {
  await logStage('wasm-instantiate');
  const wasmBytes = new Uint8Array(await (await fetch('/verdant-vcs.wasm?token=' + encodeURIComponent(TOKEN))).arrayBuffer());
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const wasm = instance.exports;
  const mem = (ptr, len) => new Uint8Array(wasm.memory.buffer, ptr, len);
  function callVcs(name, json, payloads = [], args = []) {
    const head = te.encode(JSON.stringify(json));
    const total = 4 + head.length + payloads.reduce((n, b) => n + b.length, 0);
    const view = mem(wasm.vcs_request_reserve(total), total);
    new DataView(view.buffer, view.byteOffset, 4).setUint32(0, head.length, true);
    view.set(head, 4);
    let at = 4 + head.length;
    for (const b of payloads) { view.set(b, at); at += b.length; }
    const ok = wasm[name](...args);
    const out = mem(wasm.vcs_out_ptr(), wasm.vcs_out_len());
    const jlen = new DataView(out.buffer, out.byteOffset, 4).getUint32(0, true);
    const reply = JSON.parse(td.decode(out.subarray(4, 4 + jlen)));
    if (!ok) throw new Error('Refused: ' + (reply.refusal || name + ' failed'));
    return { reply, bytes: out.slice(4 + jlen) };
  }

  await logStage('vcs-open-9d8df990');
  let curPin = START_PIN;
  const shardLen = Math.ceil(curPin.capsuleByteLen / curPin.dataShardsK);
  const shards = [];
  for (let i = 0; i < curPin.dataShardsK; i++) {
    const r = await fetch('/custody/' + curPin.capsuleKappa + '/shard-' + i + '.stch?token=' + encodeURIComponent(TOKEN));
    if (!r.ok) throw new Error('Failed to fetch shard ' + i + ' (' + r.status + ')');
    shards.push(new Uint8Array(await r.arrayBuffer()));
  }
  const at = (offset, len) => {
    const out = new Uint8Array(len);
    for (let got = 0; got < len; ) {
      const s = Math.floor((offset + got) / shardLen);
      const o = (offset + got) % shardLen;
      const n = Math.min(len - got, shardLen - o);
      out.set(shards[s].subarray(STCH2_HEADER + o, STCH2_HEADER + o + n), got);
      got += n;
    }
    return out;
  };
  if (td.decode(at(0, MAGIC_BYTES)) !== 'VDNT_GIT_HIST_V1') throw new Error('Not a Verdant Git history capsule');
  const metaLen = Number(new DataView(at(MAGIC_BYTES, LEN_BYTES).buffer).getBigUint64(0));
  const packStart = MAGIC_BYTES + LEN_BYTES + metaLen;
  const packLen = curPin.capsuleByteLen - packStart;
  const dst = mem(wasm.vcs_pack_reserve(packLen), packLen);
  for (let got = 0; got < packLen; ) {
    const offset = packStart + got;
    const s = Math.floor(offset / shardLen);
    const o = offset % shardLen;
    const n = Math.min(packLen - got, shardLen - o);
    dst.set(shards[s].subarray(STCH2_HEADER + o, STCH2_HEADER + o + n), got);
    got += n;
  }
  shards.length = 0;
  const openRes = callVcs('vcs_open', { refs: curPin.refs, head: curPin.head });
  if (String(openRes.reply.capsuleKappa || '').toLowerCase() !== curPin.capsuleKappa) {
    throw new Error('Capsule kappa mismatch on open');
  }
  let curCommit = curPin.refs['refs/heads/main'];
  await logStage('vcs-opened:' + curCommit.slice(0, 8));

  const vcsRead = (commit, path) => {
    const r = callVcs('vcs_read', { commit, path });
    return r.reply.missing ? null : r.bytes;
  };
  const vcsList = (commit, prefix = '') => callVcs('vcs_list', { commit, prefix }).reply.paths || [];

  // Open prover worker ONCE for all jobs!
  const gateBytes = vcsRead(curCommit, 'self-runtime/browser/studio-gate.mjs');
  const coreBytes = vcsRead(curCommit, 'self-runtime/browser/studio-gate-core.mjs');
  const gateModUrl = URL.createObjectURL(new Blob([gateBytes], { type: 'application/javascript' }));
  const coreModUrl = URL.createObjectURL(new Blob([coreBytes], { type: 'application/javascript' }));
  const { startGateInline, studioGate } = await import(gateModUrl);
  const { conformanceDocumentOf } = await import('/prismpm/sdk/npm/prism-code/src/contract-rules.mjs');

  const base = new URL('/prismpm/sdk/npm/prism-code/', location.origin);
  const pinned = (k, encoding) => ({ url: new URL('wasm/pinned/' + k.slice(7, 9) + '/' + k.slice(9), base).href, kappa: k, encoding });
  const kernelPins = Object.fromEntries(Object.entries(KERNEL).map(([n, [k, e]]) => [n, pinned(k, e)]));
  const start = {
    lexlean: { url: pinned(LEXLEAN, 'gzip').url, pin: { kappa: LEXLEAN, encoding: 'gzip' } },
    kernel: URL.createObjectURL(new Blob([JSON.stringify(kernelPins)], { type: 'application/json' })),
    base: new URL('src/', base).href,
  };
  await logStage('prover-starting');
  const { worker, ready } = startGateInline(coreModUrl, start);
  await ready;
  await logStage('prover-ready');

  const fetchCustodyBytes = async (sourceUrl) => {
    const r = await fetch('/custody-fetch?token=' + encodeURIComponent(TOKEN) + '&url=' + encodeURIComponent(sourceUrl));
    if (!r.ok) {
      const txt = await r.text();
      throw new Error('refused custody fetch for ' + sourceUrl + ': ' + txt);
    }
    return new Uint8Array(await r.arrayBuffer());
  };

  for (let ji = 0; ji < JOBS.length; ji++) {
    const { label, spec } = JOBS[ji];
    const jobStart = Date.now();
    await logStage('job-start:' + label + '@base=' + curCommit.slice(0, 8));
    try {
      const putMap = new Map();
      // 1. Apply pre-step puts (splices or raw bytes)
      for (const p of spec.puts || []) {
        if (Array.isArray(p.splices)) {
          const baseBytes = vcsRead(curCommit, p.path);
          if (!baseBytes) throw new Error('Missing base blob for splice: ' + p.path);
          const spliced = applySplices(baseBytes, p.splices);
          const actualSha = await sha256Hex(spliced);
          if (p.sha256 && actualSha !== p.sha256) {
            throw new Error('Splice sha256 mismatch for ' + p.path + ': ' + actualSha + ' != ' + p.sha256);
          }
          putMap.set(p.path, spliced);
        } else if (typeof p.bytesBase64 === 'string') {
          const b = b64ToBytes(p.bytesBase64);
          putMap.set(p.path, b);
        }
      }

      const makeTree = (commit, overlayMap) => ({
        read: (path) => {
          const clean = path.replace(/^\\/+/, '');
          if (overlayMap.has(clean)) return overlayMap.get(clean);
          return vcsRead(commit, clean);
        },
        list: (prefix = '') => {
          const cleanPrefix = prefix.replace(/^\\/+/, '').replace(/\\/+$/, '');
          const set = new Set(vcsList(commit, cleanPrefix));
          for (const k of overlayMap.keys()) {
            if (!cleanPrefix || k === cleanPrefix || k.startsWith(cleanPrefix + '/')) set.add(k);
          }
          return Array.from(set).sort();
        },
      });

      const postPutTree = makeTree(curCommit, putMap);

      // 2. Stage post-put self-runtime/browser/*.mjs modules so relative imports resolve natively
      for (const modPath of vcsList(curCommit, 'self-runtime/browser')) {
        if (!modPath.endsWith('.mjs')) continue;
        const b = postPutTree.read(modPath);
        if (!b) continue;
        await fetch('/tree-mod/' + ji + '/' + modPath + '?token=' + encodeURIComponent(TOKEN), {
          method: 'POST',
          body: b,
        });
      }
      const stepsMod = await import('/tree-mod/' + ji + '/' + spec.module + '?token=' + encodeURIComponent(TOKEN));

      // 3. Run steps sequentially on an overlay, wrapped with withConformance!
      const combinedStep = async (startTree) => {
        let t = startTree;
        const stepPuts = new Map();
        for (let si = 0; si < (spec.steps || []).length; si++) {
          const s = spec.steps[si];
          const fn = stepsMod[s.fn];
          if (typeof fn !== 'function') throw new Error('Module missing step fn: ' + s.fn);
          const args = Array.isArray(s.args) ? [...s.args] : [];
          if (s.fn === 'bindingStep') {
            const opts = args[1] && typeof args[1] === 'object' ? { ...args[1] } : {};
            opts.fetchBytes = fetchCustodyBytes;
            args[1] = opts;
          }
          const runner = fn(...args);
          const out = await runner(t);
          for (const put of out.puts || []) {
            stepPuts.set(put.path, put.bytes);
          }
          t = stepsMod.overlay(t, out.puts || []);
        }
        return {
          message: spec.message,
          puts: Array.from(stepPuts.entries()).map(([path, bytes]) => ({ path, bytes })),
        };
      };

      const wrapped =
        spec.conformance === 'withConformance'
          ? stepsMod.withConformance(combinedStep, conformanceDocumentOf)
          : combinedStep;

      const produced = await wrapped(postPutTree);
      for (const p of produced.puts || []) {
        putMap.set(p.path, p.bytes);
      }

      const finalPuts = Array.from(putMap.entries()).map(([path, bytes]) => ({ path, bytes }));
      const candidateTree = makeTree(curCommit, putMap);

      await logStage('job-gate:' + label + ':files=' + finalPuts.length);
      const gate = studioGate({ worker, ready, onStage: (s) => { void logStage(label + ':' + s); } });
      const gateResult = await gate(candidateTree);
      await logStage('job-gate-done:' + label + ':passed=' + String(gateResult.passed));

      if (!gateResult.passed) {
        results.push({
          label,
          ok: false,
          refused: 'studioGate refused',
          baseCommit: curCommit,
          baseCapsuleKappa: curPin.capsuleKappa,
          gateResult,
          ms: Date.now() - jobStart,
        });
        break; // Claude's rule: a refused job stops the chain!
      }

      await logStage('job-commit:' + label);
      const commitRes = callVcs(
        'vcs_commit',
        {
          branch: spec.branch || 'refs/heads/main',
          message: spec.message,
          identity: AUTHOR,
          seconds: Math.floor(Date.now() / 1000),
          changes: finalPuts.map((f) => ({ path: f.path, len: f.bytes.byteLength })),
        },
        finalPuts.map((f) => f.bytes),
      );
      const nextCommit = String(commitRes.reply.commit);
      const nextKappa = String(commitRes.reply.capsuleKappa).toLowerCase();
      const nextPin = {
        ...curPin,
        capsuleKappa: nextKappa,
        capsuleByteLen: Number(commitRes.reply.capsuleByteLen),
        refs: commitRes.reply.refs,
        closure: commitRes.reply.closure,
      };

      await logStage('job-shard:' + label + ':' + nextKappa.slice(0, 8));
      for (let i = 0; i < curPin.totalShardsN; i++) {
        const sh = callVcs('vcs_shard', {}, [], [curPin.dataShardsK, curPin.totalShardsN, i]);
        const up = await fetch('/custody-out/' + nextKappa + '/shard-' + i + '.stch?token=' + encodeURIComponent(TOKEN), {
          method: 'POST',
          body: sh.bytes,
        });
        if (!up.ok) throw new Error('Failed to store shard ' + i);
      }
      const pinUp = await fetch('/custody-out/' + nextKappa + '/pin.json?token=' + encodeURIComponent(TOKEN), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextPin, null, 2) + '\\n',
      });
      if (!pinUp.ok) throw new Error('Failed to store pin.json');

      const parentCommit = curCommit;
      const parentKappa = curPin.capsuleKappa;
      curCommit = nextCommit;
      curPin = nextPin;

      results.push({
        label,
        ok: true,
        parentCommit,
        parentCapsuleKappa: parentKappa,
        commit: nextCommit,
        capsuleKappa: nextKappa,
        capsuleByteLen: nextPin.capsuleByteLen,
        changedFiles: finalPuts.map((f) => f.path),
        gateResult,
        ms: Date.now() - jobStart,
      });
      await logStage('job-committed:' + label + ':' + nextCommit.slice(0, 8));
    } catch (jobErr) {
      results.push({
        label,
        ok: false,
        refused: String(jobErr && jobErr.stack || jobErr && jobErr.message || jobErr),
        baseCommit: curCommit,
        baseCapsuleKappa: curPin.capsuleKappa,
        ms: Date.now() - jobStart,
      });
      break;
    }
  }

  // Job 4 / extra reads
  const EXTRA_READ_COMMIT = ${JSON.stringify(EXTRA_READ_COMMIT)};
  const EXTRA_READ_PATHS = ${JSON.stringify(EXTRA_READ_PATHS)};
  const readCommit = EXTRA_READ_COMMIT || curCommit;
  await logStage('job4-read:' + readCommit.slice(0, 8));
  const wantedPaths = EXTRA_READ_PATHS.length > 0
    ? EXTRA_READ_PATHS
    : (() => {
        const allPaths = vcsList(readCommit, '');
        void fetch('/job4-put?token=' + encodeURIComponent(TOKEN) + '&path=' + encodeURIComponent('list.json'), {
          method: 'POST',
          body: te.encode(JSON.stringify(allPaths, null, 2) + '\\n'),
        });
        return [
          'app/src/Studio/PrismGeneration.lex.tex',
          'app/src/Studio/Gui/Brand.lex.tex',
          'model/ids.toml',
          ...allPaths.filter((p) => p.startsWith('app/src/Studio/Generator/Typeface/')),
        ];
      })();
  for (const wp of wantedPaths) {
    const b = vcsRead(readCommit, wp);
    if (!b) continue;
    await fetch('/job4-put?token=' + encodeURIComponent(TOKEN) + '&path=' + encodeURIComponent(wp), {
      method: 'POST',
      body: b,
    });
  }

  await logStage('all-done');
  await fetch('/done?token=' + encodeURIComponent(TOKEN), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ok: true,
      finalCommit: curCommit,
      finalCapsuleKappa: curPin.capsuleKappa,
      jobs: results,
    }),
  });
} catch (fatal) {
  await fetch('/done?token=' + encodeURIComponent(TOKEN), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ok: false,
      error: String(fatal && fatal.stack || fatal && fatal.message || fatal),
      jobs: results,
    }),
  });
}
</script>
</body></html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }

    if (url.pathname === '/verdant-vcs.wasm') {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/wasm' }).end(readFileSync(WASM_PATH));
      return;
    }

    if (url.pathname.startsWith('/custody/')) {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      const rel = url.pathname.slice('/custody/'.length);
      const full = join(CUSTODY_DIR, rel);
      if (!existsSync(full)) { res.writeHead(404).end('missing shard'); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(readFileSync(full));
      return;
    }

    if (url.pathname.startsWith('/custody-out/') && req.method === 'POST') {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      const rel = url.pathname.slice('/custody-out/'.length);
      const full = join(CUSTODY_DIR, rel);
      mkdirSync(dirname(full), { recursive: true });
      const body = await readBody(req);
      writeFileSync(full, body);
      res.writeHead(200).end('ok');
      return;
    }

    if (url.pathname === '/custody-fetch') {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      const srcUrl = url.searchParams.get('url') ?? '';
      // 1. stitch://verdant/register/<kappa>/<path> — STRICT local custody ONLY!
      const regMatch = /^stitch:\/\/verdant\/register\/([0-9a-f]{64})\/(.+)$/i.exec(srcUrl);
      if (regMatch) {
        const kappa = regMatch[1].toLowerCase();
        const relPath = regMatch[2].replace(/^\/+/, '');
        if (relPath.includes('..')) { res.writeHead(403).end('unsafe path'); return; }
        const full = join(CUSTODY_DIR, kappa, 'files', relPath);
        if (!existsSync(full)) {
          res.writeHead(404).end(`refused: register ${kappa}/${relPath} not in local custody`);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(readFileSync(full));
        return;
      }
      // 2. Pre-fetched official RFC/NIST custody sources by verified SHA-256!
      const expectedSha = urlToSha.get(srcUrl);
      if (!expectedSha) {
        res.writeHead(403).end(`refused: URL not in local custody (${srcUrl})`);
        return;
      }
      const authPath = join(AUTH_CUSTODY_DIR, expectedSha);
      if (!existsSync(authPath)) {
        res.writeHead(404).end(`refused: custody file ${expectedSha} missing`);
        return;
      }
      const buf = readFileSync(authPath);
      if (sha256Hex(buf) !== expectedSha) {
        res.writeHead(500).end(`refused: custody sha256 corrupted for ${expectedSha}`);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(buf);
      return;
    }

    if (url.pathname.startsWith('/tree-mod/')) {
      const key = url.pathname.slice('/tree-mod/'.length);
      if (req.method === 'POST') {
        if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
        treeMods.set(key, new Uint8Array(await readBody(req)));
        res.writeHead(200).end('ok');
        return;
      }
      const mod = treeMods.get(key);
      if (!mod) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' }).end(Buffer.from(mod));
      return;
    }

    if (url.pathname.startsWith('/prismpm/')) {
      const rel = decodeURIComponent(url.pathname.slice('/prismpm/'.length));
      if (!rel.startsWith(slicePrefix)) { res.writeHead(404).end('not found'); return; }
      const inner = rel.slice(slicePrefix.length);
      const expectedBlob = proverBlobByRel.get(inner);
      if (!expectedBlob) { res.writeHead(404).end('not found'); return; }
      const cachedFile = join(PROVER_DIR, inner);
      if (!existsSync(cachedFile)) { res.writeHead(404).end('missing cached prover blob'); return; }
      const bytes = new Uint8Array(readFileSync(cachedFile));
      if (gitBlobSha1Hex(bytes) !== expectedBlob) {
        res.writeHead(500).end('prover blob sha1 mismatch');
        return;
      }
      res.writeHead(200, { 'Content-Type': mimeFor(rel) }).end(Buffer.from(bytes));
      return;
    }

    if (url.pathname === '/job4-put' && req.method === 'POST') {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      const relPath = (url.searchParams.get('path') ?? '').replace(/^\/+/, '');
      const buf = await readBody(req);
      const bytes = new Uint8Array(buf);
      const outPath = join(job4ExportDir, relPath);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, bytes);
      const { cid } = await computeCidV1Raw(bytes);
      job4Manifest.push({
        path: relPath,
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        blob: gitBlobSha1Hex(bytes),
        cid,
      });
      res.writeHead(200).end('ok');
      return;
    }

    if (url.pathname === '/stage') {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      const s = url.searchParams.get('s') ?? '';
      const elapsed = Math.round((Date.now() - startMs) / 1000);
      process.stdout.write(`[queue-1 +${elapsed}s] ${s}\n`);
      res.writeHead(200).end('ok');
      return;
    }

    if (url.pathname === '/done' && req.method === 'POST') {
      if (url.searchParams.get('token') !== token) { res.writeHead(403).end(); return; }
      const body = await readBody(req);
      res.writeHead(200).end('ok');
      resolveDone(JSON.parse(body.toString('utf8')));
      return;
    }

    res.writeHead(404).end('not found');
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind local server');

  const args = [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--js-flags=--stack-size=32768',
    '--remote-debugging-port=0',
    `http://127.0.0.1:${addr.port}/runner.html?token=${token}`,
  ];
  if (!bin.includes('headless')) args.unshift('--headless=new');
  const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const timeout = setTimeout(() => rejectDone(new Error('queue-1 timed out after 3600s')), 3_600_000);

  try {
    const out = (await donePromise) as Record<string, unknown>;
    const blobsPath = join(QUEUE_DIR, 'job5-blobs-9c0ce879.json');
    const fullReport = {
      ...out,
      job4Manifest,
      ...(existsSync(blobsPath) ? { job5BlobsAt9c0ce879: JSON.parse(readFileSync(blobsPath, 'utf8')) } : {}),
      totalSeconds: Math.round((Date.now() - startMs) / 1000),
    };
    writeFileSync(join(QUEUE_DIR, 'queue-1-results.json'), `${JSON.stringify(fullReport, null, 2)}\n`);
    process.stdout.write(`\n=== QUEUE-1 COMPLETE in ${fullReport.totalSeconds}s ===\n`);
    for (const j of (out.jobs as Array<Record<string, unknown>>) ?? []) {
      process.stdout.write(
        `- ${j.label}: ok=${j.ok} commit=${j.commit ?? 'none'} kappa=${String(j.capsuleKappa ?? 'none').slice(0, 12)} refused=${j.refused ?? 'none'}\n`,
      );
    }
    process.stdout.write(`- job4 files exported: ${job4Manifest.length}\n`);
  } finally {
    clearTimeout(timeout);
    try { child.kill('SIGKILL'); } catch {}
    server.close();
  }
}

main().catch((err) => {
  console.error('run-studio-queue-ipns FAILED:', err);
  process.exit(1);
});
