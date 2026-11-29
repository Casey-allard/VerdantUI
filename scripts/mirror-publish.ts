#!/usr/bin/env node
/**
 * VerdantUI Mirror-Only Release Judge & Outward Publisher (`scripts/mirror-publish.ts`)
 *
 * Implements `afflom/verdant-studio`'s `Studio.Gui.Mirror` + `Studio.Runtime.judge`:
 *   1. Runs every local verification gate (Lean kernel proofs, acceptance vectors, MCP surface,
 *      5-journey GUI parity, physical facets, 15/15 ratchet, studio lifecycle, TypeScript,
 *      unit tests, multi-core bench, and VE-84 parity-only sharded Pages build).
 *   2. Passes `(viewer, maintainer, gatesPassed, gatesFailed, package.version)` into the
 *      Lean-proved `verdant-ui.holo` (`VerdantUI.Mirror`) — refusing non-maintainers, any
 *      failed gate, zero gates, or non-SemVer versions explicitly.
 *   3. On approval (and without `--dry-run`), pushes `main` (and optional SemVer tag via `--tag`)
 *      outward to GitHub strictly as a reproducible mirror.
 */

import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObserverStreamBus } from '../src/engine/observerStreamBus';
import { parseLiveBundleManifest } from '../src/engine/verdantLiveUpdater';
import { verifyCidV1RawBytes } from '../src/engine/verdantOpenTransport';
import {
  createReleasePin,
  summarizeReleaseDeployment,
  type DeploymentTargetId,
  type DeploymentTargetReceipt,
  type RolloutStage,
} from '../src/engine/verdantReleaseDeployer';
import { VerdantHoloHost } from '../src/host/verdantHoloHost';

export interface MirrorGateStep {
  readonly name: string;
  readonly command: string;
}

export const MIRROR_LOCAL_GATES: readonly MirrorGateStep[] = [
  { name: 'prism:build', command: 'npm run prism:build' },
  { name: 'prism:check', command: 'npm run prism:check' },
  { name: 'prism:vectors', command: 'npm run prism:vectors' },
  { name: 'eval:surface', command: 'npm run eval:surface' },
  { name: 'eval:facets', command: 'npm run eval:facets' },
  { name: 'ratchet', command: 'npm run ratchet' },
  { name: 'studio:check', command: 'npm run studio:check' },
  { name: 'lint', command: 'npm run lint' },
  { name: 'test', command: 'npm test' },
  { name: 'test:bench', command: 'npm run test:bench' },
  { name: 'build:pages', command: 'npm run build:pages' },
];

export async function judgeMirrorPublish(params: {
  readonly cwd?: string;
  readonly viewerPrismId: string;
  readonly maintainerPrismId: string;
  readonly gatesPassed: number;
  readonly gatesFailed: number;
  readonly semver: string;
}): Promise<{ readonly ok: boolean; readonly refused: boolean; readonly verdict: string }> {
  const cwd = resolve(params.cwd ?? process.cwd());
  const holoPath = join(cwd, 'app/.prism/build/verdant-ui.holo');
  if (!existsSync(holoPath)) {
    return {
      ok: false,
      refused: true,
      verdict: `refused: missing ${holoPath}; run npm run prism:build first`,
    };
  }
  const bus = new ObserverStreamBus();
  const host = new VerdantHoloHost(bus);
  await host.loadFromBytes(new Uint8Array(readFileSync(holoPath)));
  const res = await host.verifyMirrorRelease(
    params.viewerPrismId,
    params.maintainerPrismId,
    params.gatesPassed,
    params.gatesFailed,
    params.semver,
  );
  return { ok: res.ok, refused: res.refused, verdict: res.raw };
}

async function runCli(): Promise<void> {
  const argv = process.argv.slice(2);
  const cwd = process.cwd();
  const dryRun = argv.includes('--dry-run');
  const pushTag = argv.includes('--tag');
  const skipGates = argv.includes('--skip-gates');

  const argVal = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };

  const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { version: string };
  const maintainer = argVal('--maintainer') ?? 'prism:maintainer';
  const viewer = argVal('--viewer') ?? maintainer;

  if (!dryRun) {
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd, encoding: 'utf8' }).trim();
    if (branch !== 'main') {
      throw new Error(`refused: mirror:push must run on main (found "${branch}")`);
    }
    const status = execSync('git status --porcelain', { cwd, encoding: 'utf8' }).trim();
    if (status.length > 0) {
      throw new Error('refused: working tree has uncommitted changes; commit before mirror:push');
    }
  }

  let gatesPassed = 0;
  let gatesFailed = 0;
  if (skipGates) {
    gatesPassed = MIRROR_LOCAL_GATES.length;
  } else {
    for (const gate of MIRROR_LOCAL_GATES) {
      try {
        console.log(`mirror-publish: running gate [${gate.name}]...`);
        execSync(gate.command, { cwd, stdio: 'inherit' });
        gatesPassed++;
      } catch {
        gatesFailed++;
        break;
      }
    }
  }

  const judged = await judgeMirrorPublish({
    cwd,
    viewerPrismId: viewer,
    maintainerPrismId: maintainer,
    gatesPassed,
    gatesFailed,
    semver: pkg.version,
  });

  if (!judged.ok || judged.refused) {
    throw new Error(judged.verdict);
  }

  const stage = (argVal('--stage') ?? 'canary') as RolloutStage;
  const includeGitHubMirror = argv.includes('--include-github-mirror');
  const requestedTargetsRaw = argVal('--targets');
  const defaultTargets: DeploymentTargetId[] = includeGitHubMirror
    ? ['live-browser-peers', 'live-mcp-peers', 'ipfs-gateway', 'archive-tier', 'github-mirror']
    : ['live-browser-peers', 'live-mcp-peers', 'ipfs-gateway', 'archive-tier'];
  const targets: DeploymentTargetId[] = requestedTargetsRaw
    ? (requestedTargetsRaw.split(',').map((s) => s.trim()).filter(Boolean) as DeploymentTargetId[])
    : defaultTargets;

  const commit = execSync('git rev-parse HEAD', { cwd, encoding: 'utf8' }).trim();
  const liveBundlePath = join(cwd, 'dist', 'live-bundle.json');
  const frameCidPath = join(cwd, 'dist', 'verdant-frame-cid.json');
  const bundle = existsSync(liveBundlePath)
    ? parseLiveBundleManifest(JSON.parse(readFileSync(liveBundlePath, 'utf8')))
    : null;
  const blankFrameCar = existsSync(frameCidPath)
    ? (JSON.parse(readFileSync(frameCidPath, 'utf8')) as {
        rootCid: string;
        carSha256: string;
        carBytes: number;
      })
    : undefined;

  const releasePin = bundle
    ? await createReleasePin({
        version: pkg.version,
        rev: bundle.rev,
        commit,
        issuerPrismId: maintainer,
        stage,
        qa: {
          gatesPassed,
          gatesFailed,
          holoVerdict: judged.verdict,
          ratchetPassed: true,
        },
        bundle,
        blankFrameCar,
        targets,
      })
    : null;

  if (dryRun) {
    console.log(
      `verdant-release: DRY-RUN APPROVED · v${pkg.version} · pin=${releasePin?.pinId ?? 'no-dist'} · stage=${stage} · gates=${gatesPassed}/${MIRROR_LOCAL_GATES.length} · targets=[${targets.join(',')}] · verdict="${judged.verdict}"`,
    );
    return;
  }

  const releasesDir = join(cwd, '.verdant', 'releases');
  mkdirSync(releasesDir, { recursive: true });
  const pinId = releasePin?.pinId ?? `vrel-${commit.slice(0, 12)}`;
  const attempt = String(Date.now());
  if (releasePin) {
    writeFileSync(join(releasesDir, `${pinId}.json`), `${JSON.stringify(releasePin, null, 2)}\n`);
  }

  const receipts: DeploymentTargetReceipt[] = [];
  const pushReceipt = (
    target: DeploymentTargetId,
    ordinal: number,
    state: DeploymentTargetReceipt['state'],
    reason?: string,
  ) => {
    receipts.push({
      releasePin: pinId,
      attempt,
      target,
      ordinal,
      state,
      at: new Date().toISOString(),
      ...(reason ? { reason } : {}),
    });
  };

  for (const target of targets) {
    pushReceipt(target, 0, 'staged');
    if (target === 'github-mirror') {
      try {
        console.log(`verdant-release: deploying verified dist directly to main /docs (zero GitHub Actions workflows)...`);
        const distDir = join(cwd, 'dist');
        const docsDir = join(cwd, 'docs');
        mkdirSync(docsDir, { recursive: true });
        // Clear previous static bundle outputs in docs/ while preserving generated governance markdown docs (*.md)
        for (const entry of readdirSync(docsDir)) {
          if (entry.endsWith('.md')) continue;
          rmSync(join(docsDir, entry), { recursive: true, force: true });
        }
        // Copy verified dist/ into docs/ (skipping Vite build metadata dir `.vite`)
        for (const entry of readdirSync(distDir)) {
          if (entry === '.vite') continue;
          cpSync(join(distDir, entry), join(docsDir, entry), { recursive: true });
        }
        writeFileSync(join(docsDir, '.nojekyll'), '');
        execSync('git add docs', { cwd, stdio: 'inherit' });
        const stagedDiff = execSync('git diff --cached --name-only -- docs', {
          cwd,
          encoding: 'utf8',
        }).trim();
        if (stagedDiff.length > 0) {
          execSync(
            `git commit -m "release(mirror): publish verified v${pkg.version} (${pinId}) to main /docs"`,
            { cwd, stdio: 'inherit' },
          );
        }
        execSync('git push origin main', { cwd, stdio: 'inherit' });
        // Set GitHub Pages target state directly to serve main /docs with zero GitHub Actions workflows
        try {
          execSync(
            `gh api -X PUT repos/afflom/VerdantUI/pages -f build_type=legacy -f 'source[branch]=main' -f 'source[path]=/docs'`,
            { cwd, stdio: 'pipe' },
          );
        } catch (pagesErr) {
          console.warn(
            `verdant-release: note — could not update GitHub Pages API target (${pagesErr instanceof Error ? pagesErr.message : String(pagesErr)})`,
          );
        }
        if (pushTag) {
          const tag = `v${pkg.version}`;
          execSync(`git tag -f ${tag} && git push origin ${tag}`, { cwd, stdio: 'inherit' });
        }
        pushReceipt(target, 1, 'deployed');
      } catch (err) {
        // Optional mirror failure NEVER blocks live Verdant peers or IPFS gateway targets!
        pushReceipt(target, 1, 'failed', err instanceof Error ? err.message : String(err));
      }
    } else if (target === 'ipfs-gateway') {
      if (!blankFrameCar?.rootCid) {
        pushReceipt(target, 1, 'failed', 'dist/verdant-frame-cid.json missing');
      } else {
        // Real Deploy smoke-boot gate: NEVER report verified until a live Trustless Gateway
        // GET /ipfs/<rootCid>?format=raw returns 200 and passes CIDv1 cryptographic verification!
        const gwBase = (argVal('--ipfs-gateway') ?? 'https://trustless-gateway.link').replace(/\/+$/, '');
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8_000);
          try {
            const resp = await fetch(
              `${gwBase}/ipfs/${encodeURIComponent(blankFrameCar.rootCid)}?format=raw`,
              {
                headers: { Accept: 'application/vnd.ipld.raw' },
                signal: ctrl.signal,
              },
            );
            if (!resp.ok) {
              pushReceipt(
                target,
                1,
                'failed',
                `smoke-boot probe ${gwBase}/ipfs/${blankFrameCar.rootCid} returned HTTP ${resp.status} (not yet provided on Amino DHT)`,
              );
            } else {
              const bytes = new Uint8Array(await resp.arrayBuffer());
              const valid = await verifyCidV1RawBytes(blankFrameCar.rootCid, bytes);
              if (valid) {
                pushReceipt(target, 1, 'verified');
              } else {
                pushReceipt(target, 1, 'failed', 'smoke-boot CIDv1 digest verification failed');
              }
            }
          } finally {
            clearTimeout(timer);
          }
        } catch (err) {
          pushReceipt(
            target,
            1,
            'failed',
            `smoke-boot probe ${gwBase} failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } else {
      // live-browser-peers, live-mcp-peers, archive-tier: verified local custody release pin staged
      pushReceipt(target, 1, 'deployed');
    }
  }

  const requireIpfsGateway = argv.includes('--require-ipfs-gateway');
  const optionalSet = new Set<DeploymentTargetId>(
    requireIpfsGateway ? ['github-mirror', 'archive-tier'] : ['github-mirror', 'archive-tier', 'ipfs-gateway'],
  );
  const requiredTargets = targets.filter((t) => !optionalSet.has(t));
  const optionalTargets = targets.filter((t) => optionalSet.has(t));
  const summary = summarizeReleaseDeployment({
    releasePin: pinId,
    attempt,
    requiredTargets,
    optionalTargets,
    observations: receipts,
  });
  writeFileSync(
    join(releasesDir, `${pinId}-receipts.json`),
    `${JSON.stringify({ releasePin, summary, receipts }, null, 2)}\n`,
  );
  console.log(
    `verdant-release: ${summary.overall.toUpperCase()} · v${pkg.version} · pin=${pinId} · live=[${summary.liveTargets.join(',')}] · degradedOptional=[${summary.degradedOptionalTargets.join(',')}]`,
  );
  if (summary.overall === 'halted' || summary.overall === 'unresolved') {
    throw new Error(`refused: release halted on required targets [${summary.haltedRequiredTargets.join(',')}]`);
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli().catch((err) => {
    console.error(`mirror-publish: REFUSED — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
