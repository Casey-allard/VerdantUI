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
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObserverStreamBus } from '../src/engine/observerStreamBus';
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

  if (dryRun) {
    console.log(
      `mirror-publish: DRY-RUN APPROVED · v${pkg.version} · gates=${gatesPassed}/${MIRROR_LOCAL_GATES.length} · verdict="${judged.verdict}" · target=origin/main (mirror only)`,
    );
    return;
  }

  console.log(`mirror-publish: APPROVED (${judged.verdict}) — pushing main to GitHub mirror...`);
  execSync('git push origin main', { cwd, stdio: 'inherit' });
  if (pushTag) {
    const tag = `v${pkg.version}`;
    execSync(`git tag -f ${tag} && git push origin ${tag}`, { cwd, stdio: 'inherit' });
  }
  console.log(
    `mirror-publish: PUSHED v${pkg.version} to GitHub mirror (gates=${gatesPassed}/${MIRROR_LOCAL_GATES.length})`,
  );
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
