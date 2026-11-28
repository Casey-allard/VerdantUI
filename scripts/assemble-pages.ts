#!/usr/bin/env node
/**
 * VerdantUI Static & Sharded Mirror Bundle Assembler (`scripts/assemble-pages.ts`)
 *
 * Finalizes `dist/` for deterministic offline-first PWA hosting, local Node 22 hosting
 * (`npm run host`), VE-84 Kernel + Service Prism STCH2_RS sharding, and write-only GitHub
 * Pages mirror publishing:
 *   1. Writes `dist/.nojekyll` and `dist/404.html` (SPA fallback).
 *   2. Writes `dist/manifest.webmanifest` (W3C Web App Manifest with standalone icon).
 *   3. Packs & shards independent VE-84 service parts (`holo`, `models`, `toolchain`) plus
 *      the core kernel capsule into 4-of-8 `STCH2_RS` shards under `dist/shards/<part>/`,
 *      writing `dist/generated/service-pins.json` and `dist/verdant-pin.json`
 *      (`verdant/git-history-pin/2`, named `stitch://verdant/verdant-ui`).
 *   4. Writes `dist/app.json` declaring mirror-only GitHub semantics (`githubRole: "mirror"`).
 *   5. Walks `dist/` to emit content-hashed `dist/precache-manifest.json` for 100% offline PWA boot.
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERDANT_TENSOR_VERSION } from '../src/engine/verdantKernels';
import { DISABLED_DEFAULT_GGML_PROVIDERS, VTENSOR_CONTRACT } from '../src/engine/vtensorProvider';
import {
  KERNEL_PIN_SPEC,
  shardStch2KofN,
  type ServicePrismPin,
  type VerdantHistoryPinV2,
} from '../src/engine/stitchKernelCustody';

function sha256File(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function collectFilesRecursive(rootDir: string, subDir = ''): string[] {
  const dir = subDir ? join(rootDir, subDir) : rootDir;
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const rel = subDir ? `${subDir}/${entry}` : entry;
    const full = join(rootDir, rel);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFilesRecursive(rootDir, rel));
    } else if (st.isFile()) {
      out.push(rel.split('\\').join('/'));
    }
  }
  return out;
}

/** Deterministic canonical capsule container packing text files ahead of binaries (`VE-82`). */
function packCanonicalCapsule(files: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>): Uint8Array {
  const sorted = [...files].sort((a, b) => {
    const aText = /\.(json|html|js|css|svg|txt|webmanifest|md)$/i.test(a.path) ? 0 : 1;
    const bText = /\.(json|html|js|css|svg|txt|webmanifest|md)$/i.test(b.path) ? 0 : 1;
    if (aText !== bText) return aText - bText;
    return a.path.localeCompare(b.path);
  });
  const header = {
    schema: 'verdant/prism-capsule/1',
    files: sorted.map((f) => ({
      path: f.path,
      bytes: f.bytes.byteLength,
      sha256: sha256File(f.bytes),
    })),
  };
  const headerBytes = new TextEncoder().encode(`${JSON.stringify(header)}\n`);
  const lenPrefix = new Uint8Array(4);
  new DataView(lenPrefix.buffer).setUint32(0, headerBytes.byteLength, true);
  let total = 4 + headerBytes.byteLength;
  for (const f of sorted) total += f.bytes.byteLength;
  const out = new Uint8Array(total);
  out.set(lenPrefix, 0);
  out.set(headerBytes, 4);
  let offset = 4 + headerBytes.byteLength;
  for (const f of sorted) {
    out.set(f.bytes, offset);
    offset += f.bytes.byteLength;
  }
  return out;
}

async function emitServiceAndKernelShards(
  distDir: string,
  repoUrl: string,
  liveUrl: string,
): Promise<{
  readonly kernelPin: VerdantHistoryPinV2;
  readonly servicePins: Readonly<Record<string, ServicePrismPin>>;
}> {
  const shardsRoot = join(distDir, 'shards');
  mkdirSync(shardsRoot, { recursive: true });
  mkdirSync(join(distDir, 'generated'), { recursive: true });

  const serviceDirs: ReadonlyArray<{ readonly part: string; readonly prefix: string }> = [
    { part: 'holo', prefix: 'holos' },
    { part: 'models', prefix: 'models' },
    { part: 'toolchain', prefix: 'prism-toolchain' },
  ];

  const servicePins: Record<string, ServicePrismPin> = {};
  for (const { part, prefix } of serviceDirs) {
    const relPaths = collectFilesRecursive(distDir, prefix);
    if (relPaths.length === 0) continue;
    const entries = relPaths.map((p) => ({
      path: p,
      bytes: new Uint8Array(readFileSync(join(distDir, p))),
    }));
    const capsule = packCanonicalCapsule(entries);
    const shards = await shardStch2KofN(capsule, 4, 8);
    const partDir = join(shardsRoot, part);
    mkdirSync(partDir, { recursive: true });
    const shardFiles: string[] = [];
    for (const s of shards) {
      const fileName = `shard-${s.index}.stch`;
      writeFileSync(join(partDir, fileName), s.rawBytes);
      shardFiles.push(`${part}/${fileName}`);
    }
    servicePins[part] = {
      name: `stitch://verdant/verdant-ui/${part}`,
      capsuleKappa: shards[0].manifestRootHex,
      capsuleByteLen: capsule.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
      shardFiles,
    };
  }

  const servicePinsBytes = new TextEncoder().encode(`${JSON.stringify(servicePins, null, 2)}\n`);
  writeFileSync(join(distDir, 'generated/service-pins.json'), servicePinsBytes);

  // Pack the slim kernel capsule (index.html + coi-serviceworker.js + manifest + generated/service-pins.json)
  const kernelPaths = [
    'index.html',
    'coi-serviceworker.js',
    'manifest.webmanifest',
    'generated/service-pins.json',
  ].filter((p) => existsSync(join(distDir, p)));
  const kernelCapsule = packCanonicalCapsule(
    kernelPaths.map((p) => ({ path: p, bytes: new Uint8Array(readFileSync(join(distDir, p))) })),
  );
  const kernelShards = await shardStch2KofN(kernelCapsule, 4, 8);
  const kernelShardDir = join(shardsRoot, 'kernel');
  mkdirSync(kernelShardDir, { recursive: true });
  const kernelShardFiles: string[] = [];
  for (const s of kernelShards) {
    const fileName = `shard-${s.index}.stch`;
    writeFileSync(join(kernelShardDir, fileName), s.rawBytes);
    kernelShardFiles.push(`kernel/${fileName}`);
  }

  const kernelPin: VerdantHistoryPinV2 = {
    spec: KERNEL_PIN_SPEC,
    name: 'stitch://verdant/verdant-ui',
    capsuleKappa: kernelShards[0].manifestRootHex,
    capsuleByteLen: kernelCapsule.byteLength,
    dataShardsK: 4,
    totalShardsN: 8,
    mirrors: [repoUrl, liveUrl],
    shardFiles: kernelShardFiles,
  };
  writeFileSync(join(distDir, 'verdant-pin.json'), `${JSON.stringify(kernelPin, null, 2)}\n`);

  return { kernelPin, servicePins };
}

export async function assemblePagesSite(distArg = 'dist', cwd = process.cwd()): Promise<void> {
  const distDir = resolve(cwd, distArg);
  mkdirSync(distDir, { recursive: true });

  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as {
    name?: string;
    version?: string;
    description?: string;
  };
  const enginePin = JSON.parse(readFileSync(join(cwd, 'model/engine-pin.json'), 'utf8')) as {
    repository: string;
    tag: string;
    version: string;
    commit: string;
    registers: ReadonlyArray<{ idPrefix: string; path: string; sha256: string }>;
  };

  const studioPinPath = join(cwd, 'model/studio-pin.json');
  const studioPin = existsSync(studioPinPath)
    ? (JSON.parse(readFileSync(studioPinPath, 'utf8')) as {
        repository: string;
        commit: string;
      })
    : null;

  const ghRepo = process.env.GITHUB_REPOSITORY || 'afflom/VerdantUI';
  const [owner, repo] = ghRepo.split('/');
  const repoUrl = `https://github.com/${ghRepo}`;
  const liveUrl =
    process.env.PAGES_BASE_URL ||
    `https://${(owner || 'afflom').toLowerCase()}.github.io/${repo || 'VerdantUI'}/`;
  const commitSha = process.env.GITHUB_SHA || 'local';

  const webManifest = {
    id: './',
    name: 'VerdantUI',
    short_name: 'VerdantUI',
    description: pkg.description ?? 'Client-side local AI workbench powered by Verdant Tensor.',
    start_url: './',
    scope: './',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0B0F14',
    theme_color: '#0F5132',
    icons: [
      {
        src: './icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any maskable',
      },
    ],
  };
  writeFileSync(
    join(distDir, 'manifest.webmanifest'),
    `${JSON.stringify(webManifest, null, 2)}\n`,
  );

  writeFileSync(join(distDir, '.nojekyll'), '');
  const indexHtmlPath = join(distDir, 'index.html');
  if (existsSync(indexHtmlPath)) {
    copyFileSync(indexHtmlPath, join(distDir, '404.html'));
  }

  const { kernelPin, servicePins } = await emitServiceAndKernelShards(distDir, repoUrl, liveUrl);

  const appManifest = {
    schema: 'verdant-ui/pages-app/2',
    verdantUri: 'stitch://verdant/verdant-ui',
    name: 'VerdantUI',
    version: pkg.version ?? '0.15.0',
    description: pkg.description ?? '',
    hostingModel: 'mirror-only',
    githubRole: 'mirror',
    supportedCarriers: ['browser', 'phone', 'local'],
    mirrors: [repoUrl, liveUrl],
    repository: repoUrl,
    live: liveUrl,
    commit: commitSha,
    verdantPin: './verdant-pin.json',
    servicePins: './generated/service-pins.json',
    precacheManifest: './precache-manifest.json',
    kernelKappa: kernelPin.capsuleKappa,
    publicBenefit: {
      freePublicBenefitService: true,
      license: 'Apache-2.0',
      zeroTracking: true,
      zeroPaywalls: true,
      zeroServers: true,
    },
    ...(studioPin
      ? {
          studioPin: {
            repository: studioPin.repository,
            commit: studioPin.commit,
          },
        }
      : {}),
    enginePin: {
      repository: enginePin.repository,
      tag: enginePin.tag,
      commit: enginePin.commit,
      registers: enginePin.registers.map((r) => ({
        idPrefix: r.idPrefix,
        path: r.path,
        sha256: r.sha256,
      })),
    },
    runtime: {
      deploymentModel: 'client-only',
      serverRuntime: false,
      computeSubstrate: 'verdant-engine/vTensor WASM SIMD (multi-threaded SharedArrayBuffer)',
      verdantTensorVersion: VERDANT_TENSOR_VERSION,
      verdantTensorCommit: enginePin.commit,
      providerName: VTENSOR_CONTRACT.providerName,
      ggmlAbiVersion: VTENSOR_CONTRACT.ggmlAbiVersion,
      webgpuAllowed: false,
      disabledProviders: [...DISABLED_DEFAULT_GGML_PROVIDERS],
      crossOriginIsolationWorker: './coi-serviceworker.js',
    },
    workflow: `${repoUrl}/actions/workflows/pages.yml`,
  };
  writeFileSync(join(distDir, 'app.json'), `${JSON.stringify(appManifest, null, 2)}\n`);

  // Emit offline-first PWA precache manifest covering shell, holo, local model, toolchain, and JS/CSS assets
  // (excluding shards/ so regular PWA install stays lightweight while shards remain pullable on demand).
  const allDistFiles = collectFilesRecursive(distDir).filter(
    (p) =>
      p !== '.nojekyll' &&
      p !== '404.html' &&
      p !== 'precache-manifest.json' &&
      !p.startsWith('shards/'),
  );
  const precacheEntries = [
    {
      url: './',
      sha256: existsSync(indexHtmlPath) ? sha256File(readFileSync(indexHtmlPath)) : '',
      bytes: existsSync(indexHtmlPath) ? statSync(indexHtmlPath).size : 0,
    },
    ...allDistFiles.map((relPath) => {
      const buf = readFileSync(join(distDir, relPath));
      return {
        url: `./${relPath}`,
        sha256: sha256File(buf),
        bytes: buf.byteLength,
      };
    }),
  ];
  const revHash = sha256File(
    new TextEncoder().encode(precacheEntries.map((e) => `${e.url}:${e.sha256}`).join('\n')),
  ).slice(0, 12);
  const precacheManifest = {
    schema: 'verdant-ui/precache-manifest/1',
    cacheName: `verdant-ui-shell-${revHash}`,
    version: pkg.version ?? '0.15.0',
    verdantUri: 'stitch://verdant/verdant-ui',
    entries: precacheEntries,
  };
  writeFileSync(
    join(distDir, 'precache-manifest.json'),
    `${JSON.stringify(precacheManifest, null, 2)}\n`,
  );

  const relOut = relative(cwd, distDir) || 'dist';
  console.log(
    `assemble-pages: ${relOut} -> app.json, manifest.webmanifest, verdant-pin.json, precache-manifest.json (${precacheEntries.length} offline assets), shards=[kernel,${Object.keys(servicePins).join(',')}] (live=${liveUrl})`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  assemblePagesSite(process.argv[2] ?? 'dist').catch((err) => {
    console.error(`assemble-pages: FAILED — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
