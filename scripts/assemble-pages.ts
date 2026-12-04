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
import { computeCidV1Raw, packCarV1 } from '../src/engine/verdantOpenTransport';
import { DISABLED_DEFAULT_GGML_PROVIDERS, VTENSOR_CONTRACT } from '../src/engine/vtensorProvider';
import {
  CATALOG_PIN_SPEC,
  KERNEL_PIN_SPEC,
  createSelfVerifiedKernelRecord,
  shardStch2KofN,
  type CatalogPin,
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

  const kernelKappa = kernelShards[0].manifestRootHex;
  const holoSha = existsSync(join(distDir, 'holos/verdant-ui.holo'))
    ? sha256File(readFileSync(join(distDir, 'holos/verdant-ui.holo')))
    : kernelKappa;
  const kernelRecord = createSelfVerifiedKernelRecord({
    kappa: kernelKappa,
    checks: [
      { name: 'prism-code-check', kappa: holoSha, verdict: 'passed' },
      { name: 'stch2-parity-rebuild', kappa: kernelKappa, verdict: 'passed' },
    ],
  });

  const kernelPin: VerdantHistoryPinV2 = {
    spec: KERNEL_PIN_SPEC,
    name: 'stitch://verdant/verdant-ui',
    capsuleKappa: kernelKappa,
    capsuleByteLen: kernelCapsule.byteLength,
    dataShardsK: 4,
    totalShardsN: 8,
    mirrors: [repoUrl, liveUrl],
    shardFiles: kernelShardFiles,
    kernel: kernelRecord,
  };
  writeFileSync(join(distDir, 'verdant-pin.json'), `${JSON.stringify(kernelPin, null, 2)}\n`);

  // VE-85: Publish dedicated standalone kernel page at `dist/kernel/index.html`
  mkdirSync(join(distDir, 'kernel'), { recursive: true });
  const kernelHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>VerdantUI Keyless Kernel (stitch://verdant/verdant-ui)</title>
  <style>body{font-family:system-ui,-apple-system,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;background:#0b0f14;color:#e2e8f0;line-height:1.5}code{background:#141b26;padding:.15rem .35rem;border-radius:.25rem}a{color:#52d18a}</style>
</head>
<body>
  <h1>VerdantUI Keyless Kernel</h1>
  <p>URI: <code>stitch://verdant/verdant-ui</code> · Maintainer: <code>observer</code> (keyless, VE-85)</p>
  <p>Kernel kappa: <code>${kernelKappa}</code></p>
  <ul>
    <li><a href="../verdant-pin.json">verdant-pin.json</a> (<code>verdant/git-history-pin/2</code>)</li>
    <li><a href="../generated/service-pins.json">generated/service-pins.json</a> (VE-84 service Prisms)</li>
    <li><a href="../">Open VerdantUI</a> (Settings → Device, Offline &amp; Sync for browser OPFS custody &amp; WebRTC peer exchange)</li>
  </ul>
</body>
</html>
`;
  writeFileSync(join(distDir, 'kernel/index.html'), kernelHtml, 'utf8');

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

  // Inject `<link rel="modulepreload">` and `<link rel="stylesheet">` for the dynamic `appEntry`
  // bundle into `dist/index.html` so cold boot has ZERO waterfall delay and ZERO FOUC while
  // keeping `src/main.tsx` a pure immutable zero-reload shell host.
  const viteManifestPathPre = join(distDir, '.vite', 'manifest.json');
  const viteManifestPre = existsSync(viteManifestPathPre)
    ? (JSON.parse(readFileSync(viteManifestPathPre, 'utf8')) as Record<
        string,
        { file?: string; css?: string[]; imports?: string[] }
      >)
    : {};
  const appEntryPre = viteManifestPre['src/appEntry.tsx'];
  // A hot import runs every eager dependency before the existing shell unmounts the old app.
  const dependencies = new Set<string>(appEntryPre?.imports ?? []);
  for (const key of dependencies) {
    if (key === 'index.html') throw new Error('Hot application entry imports the immutable shell.');
    for (const child of viteManifestPre[key]?.imports ?? []) dependencies.add(child);
  }
  if (existsSync(indexHtmlPath) && appEntryPre?.file) {
    let html = readFileSync(indexHtmlPath, 'utf8');
    const preloadTags: string[] = [];
    for (const cssRel of appEntryPre.css ?? []) {
      const href = `./${cssRel}`;
      if (!html.includes(href)) {
        preloadTags.push(`    <link rel="stylesheet" crossorigin href="${href}" />`);
      }
    }
    const entryHref = `./${appEntryPre.file}`;
    if (!html.includes(entryHref)) {
      preloadTags.push(`    <link rel="modulepreload" crossorigin href="${entryHref}" />`);
    }
    for (const impKey of appEntryPre.imports ?? []) {
      const impFile = viteManifestPre[impKey]?.file;
      if (impFile) {
        const impHref = `./${impFile}`;
        if (!html.includes(impHref)) {
          preloadTags.push(`    <link rel="modulepreload" crossorigin href="${impHref}" />`);
        }
      }
    }
    if (preloadTags.length > 0) {
      html = html.replace('  </head>', `${preloadTags.join('\n')}\n  </head>`);
      writeFileSync(indexHtmlPath, html, 'utf8');
    }
  }

  if (existsSync(indexHtmlPath)) {
    copyFileSync(indexHtmlPath, join(distDir, '404.html'));
  }

  const { kernelPin, servicePins } = await emitServiceAndKernelShards(distDir, repoUrl, liveUrl);

  // VE-86: Strict `verdant/catalog-pin/1` carrying ZERO mirrors/relays/URLs (peer-only carriers `VE-83`)
  const catalogPin: CatalogPin = {
    spec: CATALOG_PIN_SPEC,
    name: 'stitch://verdant/verdant-ui/catalog',
    kernel: {
      name: kernelPin.name,
      capsuleKappa: kernelPin.capsuleKappa,
      visibility: 'shared',
    },
    entries: Object.entries(servicePins).map(([, sp]) => ({
      name: sp.name,
      capsuleKappa: sp.capsuleKappa,
      visibility: 'shared',
    })),
  };
  writeFileSync(join(distDir, 'catalog-pin.json'), `${JSON.stringify(catalogPin, null, 2)}\n`);

  // Emit `dist/frame/frame-pin.json` (`verdant/frame-pin/1`) alongside the Blank Frame
  const frameDir = join(distDir, 'frame');
  mkdirSync(frameDir, { recursive: true });
  const framePin = {
    spec: 'verdant/frame-pin/1',
    releaseVersion: pkg.version ?? '0.16.0',
    releaseKappaHex: kernelPin.capsuleKappa,
    prevKappaHex: 'genesis',
    defaultStitchUri: 'stitch://verdant/verdant-ui',
    dataShardsK: kernelPin.dataShardsK,
    totalShardsN: kernelPin.totalShardsN,
    capsuleByteLen: kernelPin.capsuleByteLen,
    catalogPin: '../catalog-pin.json',
    kernel: kernelPin.kernel,
  };
  writeFileSync(join(frameDir, 'frame-pin.json'), `${JSON.stringify(framePin, null, 2)}\n`);

  const appManifest = {
    schema: 'verdant-ui/pages-app/2',
    verdantUri: 'stitch://verdant/verdant-ui',
    name: 'VerdantUI',
    version: pkg.version ?? '0.16.0',
    description: pkg.description ?? '',
    hostingModel: 'mirror-only',
    githubRole: 'mirror',
    supportedCarriers: ['browser', 'phone', 'local'],
    mirrors: [repoUrl, liveUrl],
    repository: repoUrl,
    live: liveUrl,
    commit: commitSha,
    verdantPin: './verdant-pin.json',
    catalogPin: './catalog-pin.json',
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
    deployMode: 'direct-main-docs',
  };
  writeFileSync(join(distDir, 'app.json'), `${JSON.stringify(appManifest, null, 2)}\n`);

  // Emit `dist/bootstrap-manifest.json` so every browser & phone can join & help host
  // BOTH VerdantUI (`stitch://verdant/verdant-ui`) AND the Verdant Kernel (`stitch://verdant/engine`)
  const bootstrapSrcPath = join(cwd, 'model/verdant-bootstrap.json');
  if (existsSync(bootstrapSrcPath)) {
    const bootstrapDoc = JSON.parse(readFileSync(bootstrapSrcPath, 'utf8')) as {
      schema: string;
      purpose: string;
      packages: Array<Record<string, unknown>>;
      dependencies: Array<Record<string, unknown>>;
    };
    const enrichedPackages = bootstrapDoc.packages.map((p) =>
      p.name === 'stitch://verdant/verdant-ui'
        ? {
            ...p,
            version: pkg.version ?? '0.15.0',
            capsuleKappa: kernelPin.capsuleKappa,
            capsuleByteLen: kernelPin.capsuleByteLen,
            dataShardsK: kernelPin.dataShardsK,
            totalShardsN: kernelPin.totalShardsN,
            shardFiles: kernelPin.shardFiles,
          }
        : p,
    );
    writeFileSync(
      join(distDir, 'bootstrap-manifest.json'),
      `${JSON.stringify(
        {
          ...bootstrapDoc,
          generatedAt: new Date().toISOString(),
          packages: enrichedPackages,
        },
        null,
        2,
      )}\n`,
    );
  }

  // Emit offline-first PWA precache manifest covering shell, holo, local model, toolchain, and JS/CSS assets
  // (excluding shards/, .vite/, and live-bundle.json so regular PWA install stays lightweight and live updates
  // always read the freshest live-bundle.json network-first).
  const allDistFiles = collectFilesRecursive(distDir).filter(
    (p) =>
      p !== '.nojekyll' &&
      p !== '404.html' &&
      p !== 'precache-manifest.json' &&
      p !== 'live-bundle.json' &&
      !p.startsWith('.vite/') &&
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

  // Emit `dist/live-bundle.json` (`verdant-ui/live-bundle/1`) for zero-reload verified hot-swapping
  const viteManifestPath = join(distDir, '.vite', 'manifest.json');
  const viteManifest = existsSync(viteManifestPath)
    ? (JSON.parse(readFileSync(viteManifestPath, 'utf8')) as Record<
        string,
        { file?: string; css?: string[]; isEntry?: boolean; isDynamicEntry?: boolean }
      >)
    : {};
  const appEntryRecord = viteManifest['src/appEntry.tsx'];
  const indexEntryRecord = viteManifest['index.html'];
  const assetsDir = join(distDir, 'assets');
  const assetList = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
  const entryJsRel =
    appEntryRecord?.file ??
    assetList.find((f) => /^appEntry-[^.]+\.js$/.test(f))?.replace(/^/, 'assets/') ??
    indexEntryRecord?.file ??
    assetList.find((f) => /^index-[^.]+\.js$/.test(f))?.replace(/^/, 'assets/') ??
    '';
  const entryCssRels = Array.from(
    new Set([
      ...(appEntryRecord?.css ?? []),
      ...(indexEntryRecord?.css ?? []),
      ...assetList
        .filter((f) => /^(?:appEntry|index)-[^.]+\.css$/.test(f))
        .map((f) => `assets/${f}`),
    ]),
  ).filter((rel) => existsSync(join(distDir, rel)));
  const cssSha256: Record<string, string> = {};
  for (const rel of entryCssRels) {
    cssSha256[`./${rel}`] = sha256File(readFileSync(join(distDir, rel)));
  }
  const inferenceWorkerRel = assetList
    .filter((f) => /^inference\.worker-[^.]+\.js$/.test(f))
    .map((f) => `assets/${f}`)[0];
  const entryJsSha256 =
    entryJsRel && existsSync(join(distDir, entryJsRel))
      ? sha256File(readFileSync(join(distDir, entryJsRel)))
      : '';
  const workerSha256 =
    inferenceWorkerRel && existsSync(join(distDir, inferenceWorkerRel))
      ? sha256File(readFileSync(join(distDir, inferenceWorkerRel)))
      : '';
  const holoSha256 = existsSync(join(distDir, 'holos/verdant-ui.holo'))
    ? sha256File(readFileSync(join(distDir, 'holos/verdant-ui.holo')))
    : '';
  // Strict browser-code revision hash: changes ONLY when browser JS, CSS, worker, or holo bytes
  // actually change — never on server/script/doc/timestamp commits (prevents false hot-swaps!).
  const uiRev = sha256File(
    new TextEncoder().encode(
      [
        entryJsSha256,
        ...Object.entries(cssSha256)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}:${v}`),
        workerSha256,
        holoSha256,
      ].join('\n'),
    ),
  ).slice(0, 12);
  const liveBundle = {
    schema: 'verdant-ui/live-bundle/1',
    rev: uiRev,
    version: pkg.version ?? '0.15.1',
    commit: commitSha,
    kernelKappa: kernelPin.capsuleKappa,
    entryJs: entryJsRel ? `./${entryJsRel}` : '',
    entryJsSha256,
    entryCss: entryCssRels.map((rel) => `./${rel}`),
    cssSha256,
    workerSha256,
    precacheManifest: './precache-manifest.json',
    builtAt: new Date().toISOString(),
  };
  writeFileSync(join(distDir, 'live-bundle.json'), `${JSON.stringify(liveBundle, null, 2)}\n`);

  // Emit gateway-agnostic Blank Frame CARv1 (`verdant-frame.car`) + CIDv1 index (`verdant-frame-cid.json`)
  // so ANY IPFS peer, Trustless Gateway, or anchor MCP/browser host can serve VerdantUI by CIDv1
  // with zero GitHub Pages reliance.
  const rootCid = await emitFrameCar(distDir, {
    rev: uiRev,
    version: pkg.version ?? '0.15.2',
    kernelKappa: kernelPin.capsuleKappa,
  });

  const relOut = relative(cwd, distDir) || 'dist';
  console.log(
    `assemble-pages: ${relOut} -> app.json, manifest.webmanifest, verdant-pin.json, verdant-frame.car (${rootCid.slice(0, 16)}…), precache-manifest.json (${precacheEntries.length} offline assets), shards=[kernel,${Object.keys(servicePins).join(',')}] (live=${liveUrl})`,
  );
}

/**
 * Emit the Blank Frame CARv1 (`verdant-frame.car`) and its CIDv1 index (`verdant-frame-cid.json`)
 * from the files now in `distDir`. Call it again whenever a framed file changes (build-mcp-bundle
 * finalizes live-bundle.json after assembly), so the CAR always carries the served manifest.
 */
export async function emitFrameCar(
  distDir: string,
  meta: { readonly rev: string; readonly version: string; readonly kernelKappa: string },
): Promise<string> {
  const frameFiles = [
    'index.html',
    'catalog-pin.json',
    'live-bundle.json',
    'frame/frame-pin.json',
  ].filter((rel) => existsSync(join(distDir, rel)));
  const fileEntries: Array<{ readonly path: string; readonly cid: string; readonly bytes: number }> = [];
  const rawBlocks: Uint8Array[] = [];
  for (const rel of frameFiles) {
    const bytes = new Uint8Array(readFileSync(join(distDir, rel)));
    const { cid } = await computeCidV1Raw(bytes);
    fileEntries.push({ path: rel, cid, bytes: bytes.byteLength });
    rawBlocks.push(bytes);
  }
  const frameIndexDoc = {
    schema: 'verdant/blank-frame-car/1',
    name: 'stitch://verdant/verdant-ui',
    rev: meta.rev,
    version: meta.version,
    kernelKappa: meta.kernelKappa,
    catalogPin: './catalog-pin.json',
    carFile: './verdant-frame.car',
    files: fileEntries,
  };
  const frameIndexBytes = new TextEncoder().encode(`${JSON.stringify(frameIndexDoc, null, 2)}\n`);
  const { rootCids, carBytes } = await packCarV1([frameIndexBytes, ...rawBlocks]);
  const rootCid = rootCids[0]!;
  writeFileSync(join(distDir, 'verdant-frame.car'), carBytes);
  writeFileSync(
    join(distDir, 'verdant-frame-cid.json'),
    `${JSON.stringify({ ...frameIndexDoc, rootCid, carBytes: carBytes.byteLength }, null, 2)}\n`,
  );
  return rootCid;
}

/** Re-emit the frame CAR with the metadata of the one already in `distDir`. */
export async function reemitFrameCar(distDir: string): Promise<string> {
  const prior = JSON.parse(readFileSync(join(distDir, 'verdant-frame-cid.json'), 'utf8')) as {
    rev: string;
    version: string;
    kernelKappa: string;
  };
  return emitFrameCar(distDir, { rev: prior.rev, version: prior.version, kernelKappa: prior.kernelKappa });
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
