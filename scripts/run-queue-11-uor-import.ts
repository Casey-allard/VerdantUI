#!/usr/bin/env tsx
/**
 * Queue-11 Executor (`scripts/run-queue-11-uor-import.ts`)
 *
 * Pure local Verdant custody execution of Claude `queue-11` (`seq=15`, `env-5228425df3a3`):
 *   1. Opens Studio custody capsule `96321ad0…` (`d40ec9dc`) ONCE via `verdant-vcs.wasm`.
 *   2. Exports `app/` from `d40ec9dc` and builds Studio's `.holo` locally via `prism-code`.
 *   3. Verifies all 40 UOR-Foundation repos' byte-exact `records.jsonl` & `requests.tsv` digests,
 *      replays all 28,112 lines of `requests.tsv` through Studio's `.holo`, verifies every
 *      answer prefix (`imported:|recorded as history:|recorded as a comment:|annotated:|posted:`)
 *      and every repo's `answers` SHA-256 digest against `import-index.json`.
 *   4. Commits ONLY passing repos (`forge/import/<repo>/{records.jsonl,requests.tsv,summary.json}`)
 *      onto `refs/heads/claude/import-uor-foundation` branched from `d40ec9dc` (NEVER touching `main`!),
 *      shards `21/42` STCH2_RS shards into `.verdant/custody/<nextKappa>/`, and writes
 *      `.verdant/forge/queue-11/result.json`.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(process.env.VERDANT_ROOT ?? process.cwd());
const CUSTODY_DIR = join(ROOT, '.verdant/custody');
const WASM_PATH = join(ROOT, '.verdant/forge/verdant-vcs.wasm');
const Q11_DIR = join(ROOT, '.verdant/forge/queue-11');
const START_KAPPA = '96321ad019dc6c6e3311b3a6b9d9bdbf5fc9027c1524fed33366937f79acb882';
const BASE_COMMIT = 'd40ec9dc40255cdf5c253f9e167930ef286188c4';
const TARGET_BRANCH = 'refs/heads/claude/import-uor-foundation';
const AUTHOR = (() => {
  const a = process.env.VERDANT_AUTHOR ?? '';
  if (!/^\S.* <prism:[a-z0-9-]+>$/.test(a)) throw new Error('set VERDANT_AUTHOR to "Name <prism:...>" (the signing helper\'s own identity)');
  return a;
})();

const STCH2_HEADER = 80;
const MAGIC_BYTES = 16;
const LEN_BYTES = 8;
const ALLOWED_ANSWER_PREFIX = /^(imported:|recorded as history:|recorded as a comment:|annotated:|posted:)/;

const te = new TextEncoder();
const td = new TextDecoder();

function sha256Hex(bytes: Uint8Array | Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

interface IndexRepo {
  readonly repo: string;
  readonly pin: string;
  readonly capsuleKappa: string;
  readonly requests: number;
  readonly digests: {
    readonly 'records.jsonl': string;
    readonly 'requests.tsv': string;
    readonly answers: string;
  };
}

interface VcsExports {
  memory: WebAssembly.Memory;
  vcs_pack_reserve(len: number): number;
  vcs_request_reserve(len: number): number;
  vcs_out_ptr(): number;
  vcs_out_len(): number;
  vcs_open(): number;
  vcs_list(): number;
  vcs_read(): number;
  vcs_commit(): number;
  vcs_shard(k: number, n: number, i: number): number;
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const log = (msg: string) => console.log(`[queue-11 +${Math.round((Date.now() - t0) / 1000)}s] ${msg}`);

  const indexDoc = JSON.parse(readFileSync(join(Q11_DIR, 'import-index.json'), 'utf8')) as {
    repos: IndexRepo[];
  };
  const pin = JSON.parse(readFileSync(join(CUSTODY_DIR, START_KAPPA, 'pin.json'), 'utf8')) as {
    spec: string;
    name: string;
    capsuleKappa: string;
    capsuleByteLen: number;
    dataShardsK: number;
    totalShardsN: number;
    refs: Record<string, string>;
    head?: string;
    mirrors?: string[];
  };

  log('Instantiating verdant-vcs.wasm...');
  const wasmBytes = readFileSync(WASM_PATH);
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const wasm = instance.exports as unknown as VcsExports;
  const mem = (ptr: number, len: number) => new Uint8Array(wasm.memory.buffer, ptr, len);

  function callVcs(
    name: 'vcs_open' | 'vcs_list' | 'vcs_read' | 'vcs_commit' | 'vcs_shard',
    json: Record<string, unknown>,
    payloads: readonly Uint8Array[] = [],
    args: readonly number[] = [],
  ): { reply: Record<string, unknown>; bytes: Uint8Array } {
    const head = te.encode(JSON.stringify(json));
    const total = 4 + head.length + payloads.reduce((n, b) => n + b.byteLength, 0);
    const view = mem(wasm.vcs_request_reserve(total), total);
    new DataView(view.buffer, view.byteOffset, 4).setUint32(0, head.length, true);
    view.set(head, 4);
    let at = 4 + head.length;
    for (const b of payloads) {
      view.set(b, at);
      at += b.byteLength;
    }
    const ok = (wasm[name] as (...a: number[]) => number)(...args);
    const out = mem(wasm.vcs_out_ptr(), wasm.vcs_out_len());
    const jlen = new DataView(out.buffer, out.byteOffset, 4).getUint32(0, true);
    const reply = JSON.parse(td.decode(out.subarray(4, 4 + jlen))) as Record<string, unknown>;
    if (!ok) throw new Error(`Refused: ${String(reply.refusal ?? `${name} failed`)}`);
    return { reply, bytes: out.slice(4 + jlen) };
  }

  log(`Loading ${pin.dataShardsK} data shards of ${START_KAPPA.slice(0, 8)}...`);
  const shardLen = Math.ceil(pin.capsuleByteLen / pin.dataShardsK);
  const shards: Buffer[] = [];
  for (let i = 0; i < pin.dataShardsK; i++) {
    shards.push(readFileSync(join(CUSTODY_DIR, START_KAPPA, `shard-${i}.stch`)));
  }
  const sliceAt = (offset: number, len: number): Uint8Array => {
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
  if (td.decode(sliceAt(0, MAGIC_BYTES)) !== 'VDNT_GIT_HIST_V1') {
    throw new Error('Not a Verdant Git history capsule');
  }
  const metaLen = Number(new DataView(sliceAt(MAGIC_BYTES, LEN_BYTES).buffer).getBigUint64(0));
  const packStart = MAGIC_BYTES + LEN_BYTES + metaLen;
  const packLen = pin.capsuleByteLen - packStart;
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

  log('Opening 967 MB Studio pack in verdant-vcs.wasm...');
  const openRes = callVcs('vcs_open', { refs: pin.refs, head: pin.head });
  if (String(openRes.reply.capsuleKappa ?? '').toLowerCase() !== START_KAPPA) {
    throw new Error('Capsule kappa mismatch on open');
  }
  if (pin.refs['refs/heads/main'] !== BASE_COMMIT) {
    throw new Error(`Expected main=${BASE_COMMIT}, got ${pin.refs['refs/heads/main']}`);
  }
  log(`Opened ${START_KAPPA.slice(0, 8)} @ ${BASE_COMMIT.slice(0, 8)}`);

  // 2. Export app/ from d40ec9dc and build Studio holo locally via prism-code
  const studioAppDir = join(Q11_DIR, 'studio-app');
  const cachedHoloPath = join(Q11_DIR, 'studio-d40ec9dc.holo');
  let holoBytes: Uint8Array;

  if (existsSync(cachedHoloPath)) {
    holoBytes = new Uint8Array(readFileSync(cachedHoloPath));
    log(`Loaded cached Studio holo (${holoBytes.byteLength} B)`);
  } else {
    log('Exporting app/ from d40ec9dc to build Studio holo...');
    const appPaths = (callVcs('vcs_list', { commit: BASE_COMMIT, prefix: 'app' }).reply.paths ?? []) as string[];
    for (const p of appPaths) {
      const r = callVcs('vcs_read', { commit: BASE_COMMIT, path: p });
      if (r.reply.missing) continue;
      const rel = p.slice('app/'.length);
      const full = join(studioAppDir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, r.bytes);
    }
    log(`Exported ${appPaths.length} files under app/; running prism-code build...`);
    execFileSync(join(ROOT, 'node_modules/.bin/prism-code'), ['build', studioAppDir], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    const buildDir = join(studioAppDir, '.prism/build');
    const holoFile = readdirSync(buildDir).find((f) => f.endsWith('.holo'));
    if (!holoFile) throw new Error(`No .holo emitted in ${buildDir}`);
    holoBytes = new Uint8Array(readFileSync(join(buildDir, holoFile)));
    writeFileSync(cachedHoloPath, holoBytes);
    log(`Built Studio holo ${holoFile} (${holoBytes.byteLength} B)`);
  }

  // 3. Load and verify Studio holo via prism-code Core-Wasm (loaded dynamically from local .verdant prover)
  const archiveMod = (await import(
    pathToFileURL(join(ROOT, '.verdant/forge/prover/src/archive.mjs')).href
  )) as {
    asBytes: (b: Uint8Array) => Uint8Array;
    parseArchive: (b: Uint8Array) => { kappa?: string; fingerprint?: string };
    resolveArchive: (p: unknown) => { guest: { content: Uint8Array } };
  };
  const coreMod = (await import(
    pathToFileURL(join(ROOT, '.verdant/forge/prover/src/core.mjs')).href
  )) as {
    CORE_CONTRACT: unknown;
    compileGuest: (w: Uint8Array, opts: unknown, contract: unknown) => Promise<unknown>;
    instantiateGuest: (m: unknown, imports: Record<string, unknown>) => unknown;
    runInstance: (inst: unknown, input: Uint8Array) => Uint8Array;
  };
  const { asBytes, parseArchive, resolveArchive } = archiveMod;
  const { CORE_CONTRACT, compileGuest, instantiateGuest, runInstance } = coreMod;
  const parsedArchive = parseArchive(asBytes(holoBytes));
  const resolved = resolveArchive(parsedArchive);
  const compiledModule = await compileGuest(resolved.guest.content, undefined, CORE_CONTRACT);
  const holoAddress = String(parsedArchive.kappa ?? parsedArchive.fingerprint ?? 'verified');
  log(`Studio holo ready: address=${holoAddress} guestBytes=${resolved.guest.content.byteLength}`);

  // 4. Replay all 40 repos and gate strictly on all 3 SHA-256 digests + answer prefixes
  const splitBase = join(Q11_DIR, 'split');
  const perRepo: Array<{
    repo: string;
    shortName: string;
    ok: boolean;
    requests: number;
    digests: { 'records.jsonl': string; 'requests.tsv': string; answers: string };
    reason?: string;
    firstDiffLine?: number;
    firstDiffAnswer?: string;
  }> = [];
  const commitChanges: Array<{ path: string; bytes: Uint8Array }> = [];

  for (const entry of indexDoc.repos) {
    const shortName = entry.repo.replace(/^UOR-Foundation\//, '');
    const recBytes = readFileSync(join(splitBase, shortName, 'records.jsonl'));
    const reqBytes = readFileSync(join(splitBase, shortName, 'requests.tsv'));
    const actualRecSha = sha256Hex(recBytes);
    const actualReqSha = sha256Hex(reqBytes);

    if (actualRecSha !== entry.digests['records.jsonl'] || actualReqSha !== entry.digests['requests.tsv']) {
      perRepo.push({
        repo: entry.repo,
        shortName,
        ok: false,
        requests: entry.requests,
        digests: { 'records.jsonl': actualRecSha, 'requests.tsv': actualReqSha, answers: '' },
        reason: 'records.jsonl or requests.tsv sha256 mismatch',
      });
      continue;
    }

    const reqLines = reqBytes.toString('utf8').split('\n');
    if (reqLines.length > 0 && reqLines[reqLines.length - 1] === '') reqLines.pop();
    const answers: string[] = [];
    let badLine: number | undefined;
    let badAnswer: string | undefined;

    for (let i = 0; i < reqLines.length; i++) {
      const respBytes = runInstance(instantiateGuest(compiledModule, {}), te.encode(reqLines[i]));
      const ans = td.decode(respBytes);
      if (!ALLOWED_ANSWER_PREFIX.test(ans) && badLine === undefined) {
        badLine = i + 1;
        badAnswer = ans;
      }
      answers.push(ans);
    }

    const answersJoined = answers.join('\n');
    const actualAnsSha = sha256Hex(te.encode(answersJoined));
    const ok = badLine === undefined && actualAnsSha === entry.digests.answers;

    if (!ok) {
      log(`REFUSED ${entry.repo}: ansSha=${actualAnsSha.slice(0, 12)} expected=${entry.digests.answers.slice(0, 12)} badLine=${badLine ?? 'digest-only'}`);
      perRepo.push({
        repo: entry.repo,
        shortName,
        ok: false,
        requests: reqLines.length,
        digests: {
          'records.jsonl': actualRecSha,
          'requests.tsv': actualReqSha,
          answers: actualAnsSha,
        },
        reason:
          badLine !== undefined
            ? `invalid answer prefix at line ${badLine}`
            : 'answers sha256 mismatch',
        ...(badLine !== undefined ? { firstDiffLine: badLine, firstDiffAnswer: badAnswer } : {}),
      });
      continue;
    }

    perRepo.push({
      repo: entry.repo,
      shortName,
      ok: true,
      requests: reqLines.length,
      digests: {
        'records.jsonl': actualRecSha,
        'requests.tsv': actualReqSha,
        answers: actualAnsSha,
      },
    });

    const summaryBytes = te.encode(`${JSON.stringify(entry, null, 2)}\n`);
    commitChanges.push(
      { path: `forge/import/${shortName}/records.jsonl`, bytes: new Uint8Array(recBytes) },
      { path: `forge/import/${shortName}/requests.tsv`, bytes: new Uint8Array(reqBytes) },
      { path: `forge/import/${shortName}/summary.json`, bytes: summaryBytes },
    );
  }

  const passedCount = perRepo.filter((r) => r.ok).length;
  const refusedCount = perRepo.length - passedCount;
  log(`REPLAY COMPLETE: passed=${passedCount}/${perRepo.length} refused=${refusedCount} filesToCommit=${commitChanges.length}`);

  let branchCommit: string | null = null;
  let nextKappa: string | null = null;
  let nextCapsuleByteLen = 0;

  if (commitChanges.length > 0) {
    log(`Committing ${commitChanges.length} files onto ${TARGET_BRANCH} from refs/heads/main (${BASE_COMMIT.slice(0, 8)})...`);
    const commitRes = callVcs(
      'vcs_commit',
      {
        branch: TARGET_BRANCH,
        from: 'refs/heads/main',
        message: `import(uor-foundation): admit ${passedCount}/${perRepo.length} verified UOR-Foundation repositories via Studio holo replay`,
        identity: AUTHOR,
        seconds: Math.floor(Date.now() / 1000),
        changes: commitChanges.map((c) => ({ path: c.path, len: c.bytes.byteLength })),
      },
      commitChanges.map((c) => c.bytes),
    );
    branchCommit = String(commitRes.reply.commit);
    nextKappa = String(commitRes.reply.capsuleKappa).toLowerCase();
    nextCapsuleByteLen = Number(commitRes.reply.capsuleByteLen);
    const nextPin = {
      ...pin,
      capsuleKappa: nextKappa,
      capsuleByteLen: nextCapsuleByteLen,
      refs: commitRes.reply.refs,
      closure: commitRes.reply.closure,
    };

    // Double check main was NEVER modified!
    const mainAfter = (commitRes.reply.refs as Record<string, string>)['refs/heads/main'];
    if (mainAfter !== BASE_COMMIT) {
      throw new Error(`SAFETY VIOLATION: refs/heads/main moved to ${mainAfter}!`);
    }

    log(`Sharding ${pin.totalShardsN} STCH2_RS shards for ${nextKappa.slice(0, 8)} (${nextCapsuleByteLen} B)...`);
    const outCustody = join(CUSTODY_DIR, nextKappa);
    mkdirSync(outCustody, { recursive: true });
    for (let i = 0; i < pin.totalShardsN; i++) {
      const sh = callVcs('vcs_shard', {}, [], [pin.dataShardsK, pin.totalShardsN, i]);
      writeFileSync(join(outCustody, `shard-${i}.stch`), sh.bytes);
    }
    writeFileSync(join(outCustody, 'pin.json'), `${JSON.stringify(nextPin, null, 2)}\n`);
    log(`Persisted ${pin.totalShardsN}/${pin.totalShardsN} shards to .verdant/custody/${nextKappa}/`);
  }

  const finalResult = {
    schema: 'verdant/forge-import-result/1',
    queueLabel: 'queue-11',
    baseCapsuleKappa: START_KAPPA,
    baseCommit: BASE_COMMIT,
    holoAddress,
    branch: TARGET_BRANCH,
    branchCommit,
    capsuleKappa: nextKappa,
    capsuleByteLen: nextCapsuleByteLen,
    mainUnchanged: true,
    passed: passedCount,
    refused: refusedCount,
    totalRepos: perRepo.length,
    repos: perRepo,
  };
  writeFileSync(join(Q11_DIR, 'result.json'), `${JSON.stringify(finalResult, null, 2)}\n`);
  log(`DONE! branch=${TARGET_BRANCH} commit=${branchCommit} kappa=${nextKappa} passed=${passedCount}/${perRepo.length}`);
}

main().catch((err) => {
  console.error('[queue-11 FATAL]', err);
  process.exit(1);
});
