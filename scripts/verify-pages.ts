#!/usr/bin/env node
/**
 * VerdantUI Mirror & VE-84 Sharded Bundle Integrity Verifier (`scripts/verify-pages.ts`)
 *
 * Verifies the assembled `dist/` bundle before local hosting or mirror publishing:
 *   1. Confirms all required static outputs exist (`index.html`, `404.html`, `.nojekyll`,
 *      `coi-serviceworker.js`, `app.json`, `manifest.webmanifest`, `precache-manifest.json`,
 *      `verdant-pin.json`, `generated/service-pins.json`, `models/stories260K.gguf`,
 *      `holos/verdant-ui.holo`, `prism-toolchain/*`).
 *   2. Verifies `index.html` uses relative paths (`./`) safe for subpath mirrors and local hosts.
 *   3. Verifies `coi-serviceworker.js` sets COOP/COEP headers AND offline precaching.
 *   4. Verifies every entry in `dist/precache-manifest.json` exists on disk with matching SHA-256.
 *   5. VE-84 Parity-Only Rebuild Gate: parses `dist/verdant-pin.json` (`verdant/git-history-pin/2`)
 *      and `dist/generated/service-pins.json` and rebuilds the kernel capsule AND every service Prism
 *      (`holo`, `models`, `toolchain`) from its 4 parity shards (`shard-4..7.stch`) ALONE, verifying
 *      exact SHA-256 match against each pin.
 *   6. Enforces zero `navigator.gpu`, zero server capability refs, and ISO-25010 JS bundle budgets.
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  checkCatalogPin,
  checkKeylessKernelRecord,
  createKernelCatalog,
  parseCatalogPin,
  parseKernelPin,
  recoverStch2KofN,
  type ServicePrismPin,
} from '../src/engine/stitchKernelCustody';

/** CIDv1, raw codec, sha2-256, base32 lower (multibase "b"), computed with node:crypto only. */
function cidV1RawOf(bytes: Uint8Array): string {
  const digest = createHash('sha256').update(bytes).digest();
  const raw = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of raw) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return `b${out}`;
}

function fail(message: string): never {
  console.error(`verify-pages: REFUSED — ${message}`);
  process.exit(1);
}

export async function verifyPagesBundle(distArg = 'dist', cwd = process.cwd()): Promise<void> {
  const distDir = resolve(cwd, distArg);
  if (!existsSync(distDir)) {
    fail(`Build directory not found: ${distDir}`);
  }

  const requiredFiles = [
    'index.html',
    '404.html',
    '.nojekyll',
    'coi-serviceworker.js',
    'icon.svg',
    'app.json',
    'manifest.webmanifest',
    'precache-manifest.json',
    'live-bundle.json',
    'bootstrap-manifest.json',
    'verdant-pin.json',
    'catalog-pin.json',
    'frame/index.html',
    'frame/frame-sw.js',
    'frame/frame-boot.mjs',
    'frame/frame-pin.json',
    'kernel/index.html',
    'generated/service-pins.json',
    'models/stories260K.gguf',
    'holos/verdant-ui.holo',
    'prism-toolchain/evaluator.wasm',
    'prism-toolchain/template-foundation.json',
  ];
  for (const rel of requiredFiles) {
    const full = join(distDir, rel);
    if (!existsSync(full)) {
      fail(`Missing required Pages output: ${rel}`);
    }
    if (rel !== '.nojekyll' && statSync(full).size === 0) {
      fail(`Required Pages output is empty: ${rel}`);
    }
  }

  const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
  if (!/src=["']\.\/coi-serviceworker\.js["']/.test(indexHtml)) {
    fail('dist/index.html does not load ./coi-serviceworker.js');
  }

  // Ensure no broken root-absolute asset URLs sneak into index.html
  const attrRegex = /(?:src|href)=["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  let checkedRefs = 0;
  while ((match = attrRegex.exec(indexHtml)) !== null) {
    const ref = match[1];
    if (/^https?:\/\//i.test(ref) || ref.startsWith('data:') || ref.startsWith('#')) {
      continue;
    }
    if (ref.startsWith('/')) {
      fail(`Root-absolute reference "${ref}" in dist/index.html breaks subpath mirror hosting`);
    }
    const cleanRel = ref.replace(/^\.\//, '').split(/[?#]/)[0];
    if (!existsSync(join(distDir, cleanRel))) {
      fail(`Referenced asset "${ref}" does not exist in dist/`);
    }
    checkedRefs += 1;
  }

  const coiSw = readFileSync(join(distDir, 'coi-serviceworker.js'), 'utf8');
  if (
    !coiSw.includes('Cross-Origin-Opener-Policy') ||
    !coiSw.includes('Cross-Origin-Embedder-Policy') ||
    !coiSw.includes('precache-manifest.json')
  ) {
    fail('dist/coi-serviceworker.js is missing COOP/COEP headers or offline precaching');
  }

  // Verify offline PWA precache manifest integrity
  const precache = JSON.parse(readFileSync(join(distDir, 'precache-manifest.json'), 'utf8')) as {
    cacheName?: string;
    entries?: Array<{ url: string; sha256: string; bytes: number }>;
  };
  if (!precache.cacheName?.startsWith('verdant-ui-shell-') || !Array.isArray(precache.entries) || precache.entries.length === 0) {
    fail('dist/precache-manifest.json is malformed');
  }
  const precacheUrls = new Set<string>();
  for (const entry of precache.entries) {
    precacheUrls.add(entry.url);
    const rel = entry.url === './' ? 'index.html' : entry.url.replace(/^\.\//, '');
    const full = join(distDir, rel);
    if (!existsSync(full)) {
      fail(`Precache entry missing on disk: ${entry.url}`);
    }
    const actualSha = createHash('sha256').update(readFileSync(full)).digest('hex');
    if (actualSha !== entry.sha256) {
      fail(`Precache SHA-256 mismatch for ${entry.url}`);
    }
  }
  if (!precacheUrls.has('./holos/verdant-ui.holo') || !precacheUrls.has('./models/stories260K.gguf')) {
    fail('precache-manifest.json must include ./holos/verdant-ui.holo and ./models/stories260K.gguf for offline boot');
  }

  // Verify zero-reload `live-bundle.json` SHA-256 integrity
  const liveBundle = JSON.parse(readFileSync(join(distDir, 'live-bundle.json'), 'utf8')) as {
    schema?: string;
    rev?: string;
    entryJs?: string;
    entryJsSha256?: string;
    entryCss?: string[];
    cssSha256?: Record<string, string>;
  };
  if (
    liveBundle.schema !== 'verdant-ui/live-bundle/1' ||
    !liveBundle.rev ||
    !liveBundle.entryJs ||
    !liveBundle.entryJsSha256
  ) {
    fail('dist/live-bundle.json is missing required zero-reload manifest fields');
  }
  const entryJsFull = join(distDir, liveBundle.entryJs.replace(/^\.\//, ''));
  if (!existsSync(entryJsFull)) {
    fail(`live-bundle.json entryJs missing on disk: ${liveBundle.entryJs}`);
  }
  const actualEntrySha = createHash('sha256').update(readFileSync(entryJsFull)).digest('hex');
  if (actualEntrySha !== liveBundle.entryJsSha256) {
    fail('live-bundle.json entryJs SHA-256 mismatch');
  }
  for (const cssUrl of liveBundle.entryCss ?? []) {
    const cssFull = join(distDir, cssUrl.replace(/^\.\//, ''));
    if (!existsSync(cssFull)) {
      fail(`live-bundle.json entryCss missing on disk: ${cssUrl}`);
    }
    const actualCssSha = createHash('sha256').update(readFileSync(cssFull)).digest('hex');
    if (actualCssSha !== liveBundle.cssSha256?.[cssUrl]) {
      fail(`live-bundle.json CSS SHA-256 mismatch for ${cssUrl}`);
    }
  }

  // The frame CAR must carry the served bytes of every framed file, including the finalized
  // live-bundle.json (Codex evt-31e0360d0707): an archived manifest that differs from the served
  // one would recover a different release.
  const frameIndexPath = join(distDir, 'verdant-frame-cid.json');
  if (existsSync(frameIndexPath)) {
    const frameIndex = JSON.parse(readFileSync(frameIndexPath, 'utf8')) as {
      files?: { path: string; cid: string }[];
    };
    for (const f of frameIndex.files ?? []) {
      const full = join(distDir, f.path);
      if (!existsSync(full)) fail(`Frame CAR names ${f.path}, which is missing from dist/`);
      if (cidV1RawOf(readFileSync(full)) !== f.cid) {
        fail(`Frame CAR carries different bytes for ${f.path} than dist/ serves`);
      }
    }
  }

  // VE-82 / VE-84 / VE-85: Verify keyless verdant-pin.json + rebuild kernel & every service Prism from parity shards ALONE!
  const kernelPin = parseKernelPin(readFileSync(join(distDir, 'verdant-pin.json'), 'utf8'));
  const keylessCheck = checkKeylessKernelRecord(kernelPin.kernel, kernelPin.capsuleKappa);
  if (!keylessCheck.ok) {
    fail(`VE-85 keyless kernel record check failed: ${keylessCheck.reason}`);
  }
  const catalog = createKernelCatalog();
  const admitted = catalog.admit(kernelPin.kernel!);
  if (!admitted.ok) {
    fail(`VE-85 KernelCatalog refused kernel record: ${admitted.message}`);
  }
  const kernelParityShards = (kernelPin.shardFiles ?? [])
    .slice(kernelPin.dataShardsK)
    .map((f) => new Uint8Array(readFileSync(join(distDir, 'shards', f))));
  const rebuiltKernel = await recoverStch2KofN(kernelParityShards);
  if (rebuiltKernel.manifestRootHex !== kernelPin.capsuleKappa) {
    fail('VE-84 kernel parity-only rebuild kappa mismatch');
  }

  const servicePins = JSON.parse(
    readFileSync(join(distDir, 'generated/service-pins.json'), 'utf8'),
  ) as Record<string, ServicePrismPin>;
  const serviceNames = Object.keys(servicePins);
  if (serviceNames.length === 0) {
    fail('generated/service-pins.json carries zero service Prisms');
  }
  for (const [part, sp] of Object.entries(servicePins)) {
    const parityShards = sp.shardFiles
      .slice(sp.dataShardsK)
      .map((f) => new Uint8Array(readFileSync(join(distDir, 'shards', f))));
    const rebuilt = await recoverStch2KofN(parityShards);
    if (rebuilt.manifestRootHex !== sp.capsuleKappa) {
      fail(`VE-84 service Prism "${part}" parity-only rebuild kappa mismatch`);
    }
  }

  // VE-86: Strict verdant/catalog-pin/1 check (zero unknown/relay/mirror/URL fields, matches current shared kernel)
  const catalogPin = parseCatalogPin(readFileSync(join(distDir, 'catalog-pin.json'), 'utf8'));
  const catalogCheck = await checkCatalogPin(catalogPin, kernelPin.capsuleKappa);
  if (!catalogCheck.ok || catalogCheck.catalogKappa.length !== 64) {
    fail('VE-86 catalog-pin.json check failed');
  }

  const assetsDir = join(distDir, 'assets');
  if (!existsSync(assetsDir)) {
    fail('Missing dist/assets directory');
  }
  const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  if (jsFiles.length === 0) {
    fail('No bundled JavaScript assets found in dist/assets');
  }

  let hasComputeWorker = false;
  let hasInferenceWorker = false;
  let totalJsBytes = 0;
  for (const file of jsFiles) {
    const full = join(assetsDir, file);
    totalJsBytes += statSync(full).size;
    if (/vtensorCompute\.worker/i.test(file)) hasComputeWorker = true;
    if (/inference\.worker/i.test(file)) hasInferenceWorker = true;
    const body = readFileSync(full, 'utf8');
    if (/\bnavigator\.gpu\b/.test(body)) {
      fail(`Built asset ${file} contains forbidden navigator.gpu reference`);
    }
    if (/MAJOR_CAPABILITY_SERVER_SIDE/.test(body)) {
      fail(`Built asset ${file} contains forbidden server capability reference`);
    }
  }

  if (!hasInferenceWorker || !hasComputeWorker) {
    fail(
      `Expected both inference.worker and vtensorCompute.worker bundles in dist/assets (found: ${jsFiles.join(', ')})`,
    );
  }

  // Enforce ISO-25010 bundle performance budgets from model/performance-budgets.json
  const budgetsPath = join(resolve(cwd), 'model/performance-budgets.json');
  if (existsSync(budgetsPath)) {
    const budgetsFile = JSON.parse(readFileSync(budgetsPath, 'utf8')) as {
      budgets?: { totalDistJsKiBMax?: number; mainIndexChunkGzipKiBMax?: number };
    };
    const totalKiB = totalJsBytes / 1024;
    const maxTotalKiB = budgetsFile.budgets?.totalDistJsKiBMax ?? 3600;
    if (totalKiB > maxTotalKiB) {
      fail(`Total JS bundle (${totalKiB.toFixed(1)} KiB) exceeds performance budget (${maxTotalKiB} KiB)`);
    }
    const mainChunks = jsFiles.filter((f) => /^(?:index|appEntry)-[^.]+\.js$/.test(f));
    const maxMainGzipKiB = budgetsFile.budgets?.mainIndexChunkGzipKiBMax ?? 160;
    for (const chunk of mainChunks) {
      const gzKiB = gzipSync(readFileSync(join(assetsDir, chunk))).byteLength / 1024;
      if (gzKiB > maxMainGzipKiB) {
        fail(`Entry chunk ${chunk} gzip (${gzKiB.toFixed(1)} KiB) exceeds performance budget (${maxMainGzipKiB} KiB)`);
      }
    }
  }

  console.log(
    `verify-pages: PASS · refs=${checkedRefs} · js_chunks=${jsFiles.length} (${(totalJsBytes / 1024).toFixed(1)} KiB) · offline=${precache.entries.length} · parity_rebuilt=[kernel,${serviceNames.join(',')}] · coi=COOP/COEP`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  verifyPagesBundle(process.argv[2] ?? 'dist').catch((err) => {
    fail(err instanceof Error ? err.message : String(err));
  });
}
