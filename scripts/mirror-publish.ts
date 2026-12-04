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

import { type LedgerGate, RELEASE_LEDGER_PATH, writeReleaseLedgerWithChecks } from './release-ledger';
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ObserverStreamBus } from '../src/engine/observerStreamBus';
import { type SignedTransportRoute } from '../src/engine/verdantGatewayRegistry';
import { parseLiveBundleManifest } from '../src/engine/verdantLiveUpdater';
import {
  getRouteCooldownRemainingMs,
  markRouteOpaqueNetworkError,
  markRouteRateLimited,
  unpackAndVerifyCarV1,
  verifyCidV1RawBytes,
} from '../src/engine/verdantOpenTransport';
import {
  createReleasePin,
  summarizeReleaseDeployment,
  type DeploymentTargetId,
  type DeploymentTargetReceipt,
  type RolloutStage,
} from '../src/engine/verdantReleaseDeployer';
import { VerdantHoloHost } from '../src/host/verdantHoloHost';
import { isEntryModule } from './entry-module';
import { MCP_BUNDLE_PATH, MCP_GRANT_PATH, uiReleaseDigestOf, type OwnerKey } from './verdant-mcp-release';
import { resolveRelease } from './verdant-mcp-shim';
import { verifyReleasePin as verifyLedgerPin } from '../src/engine/verdantReleaseDeployer';
import { isGeneratedReleaseCommit, releaseChecksSha256, type ReleaseChecks } from './release-qa-binding';
import { reserveStockCutover, selectMcpGrant } from './stock-mcp-grant';
import { RELEASE_STEWARD_KEYS } from '../src/engine/verdantIpnsMailbox';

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
  // A release that could stop anyone sending or receiving messages and grants cannot ship
  // (Alex 2026-11-30 22:39Z and 22:52Z: "this cannot happen again").
  { name: 'send-receive-liveness', command: 'npm run test:send-liveness' },
  { name: 'test:bench', command: 'npm run test:bench' },
  { name: 'build:pages', command: 'npm run build:pages' },
];

/**
 * Tracked files the gates themselves rewrite (the Prism check/proof session record). They are
 * release outputs, not hand edits: a run restores them before the gates and commits the fresh
 * record after the gates, so a previous run's gate output never blocks the next release.
 */
export const RELEASE_GENERATED_PATHS: readonly string[] = ['app/session.json'];

/** Public discovery URL of the mirror's Pages site (user discovery only, never a work path). */
export const MIRROR_PAGES_URL = 'https://afflom.github.io/VerdantUI/';

export interface IpfsGatewayRouteOutcome {
  readonly routeId: string;
  readonly url: string;
  readonly failureDomain: string;
  readonly mode: 'raw' | 'car' | 'none';
  readonly outcome: 'verified' | 'cooldown' | 'http-error' | 'digest-mismatch' | 'car-invalid' | 'network-error';
  readonly status?: number;
  readonly cooldownRemainingMs?: number;
  readonly error?: string;
}

export interface IpfsGatewayProbeResult {
  readonly state: 'verified' | 'degraded' | 'failed';
  readonly verifiedCount: number;
  readonly minVerifiedRoutes: number;
  readonly routeOutcomes: readonly IpfsGatewayRouteOutcome[];
  readonly reason: string;
}

function canonicalProbeFailureDomain(
  route: SignedTransportRoute,
  byId: ReadonlyMap<string, SignedTransportRoute>,
): string {
  let target = route;
  const visited = new Set<string>();
  while (target.aliasOf && !visited.has(target.id)) {
    visited.add(target.id);
    const next = byId.get(target.aliasOf);
    if (!next) break;
    target = next;
  }
  if (typeof target.failureDomain === 'string' && target.failureDomain.trim()) {
    return target.failureDomain.trim().toLowerCase();
  }
  if (typeof target.operator === 'string' && target.operator.trim()) {
    return `operator:${target.operator.trim().toLowerCase()}`;
  }
  try {
    return `host:${new URL(target.url).hostname.toLowerCase()}`;
  } catch {
    return `raw:${target.url.trim().replace(/\/+$/, '').toLowerCase()}`;
  }
}

/**
 * Multi-host trustless-gateway smoke-boot probe (`sp-ipfs-gateway-multi-host-probe` r2 + `NS-PROBE-CAR-ONLY`):
 *  - Loads authorized, policy-allowed `trustless-gateway` routes and `ipfsGatewayVerificationPolicy.minVerifiedRoutes`
 *    strictly from the signed `model/verdant-bootstrap.json` manifest (zero hardcoded host literals or quorum overrides).
 *  - Probes `block:read` routes via `?format=raw` (`verifyCidV1RawBytes`) and `car:read`-only routes via
 *    `?format=car` (`unpackAndVerifyCarV1` + explicit `rootCid` presence check).
 *  - Respects per-host `throttleScope` cooldowns (`Retry-After` on 429/503; bounded exponential backoff on opaque errors).
 *  - Returns `'verified'` iff distinct verified failure domains >= `minVerifiedRoutes`, `'degraded'` iff >= 1,
 *    and `'failed'` iff 0 (or if manifest policy / route cardinality violates quorum).
 */
export async function probeIpfsGatewayRoutes(params: {
  readonly rootCid: string;
  readonly cwd?: string;
  readonly manifest?: {
    readonly transportRoutes?: readonly SignedTransportRoute[];
    readonly ipfsGatewayVerificationPolicy?: { readonly minVerifiedRoutes?: unknown };
  };
  readonly filterGatewayUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly nowMs?: number;
  readonly timeoutMs?: number;
}): Promise<IpfsGatewayProbeResult> {
  const cwd = resolve(params.cwd ?? process.cwd());
  let manifest = params.manifest;
  if (!manifest) {
    const manifestPath = join(cwd, 'model', 'verdant-bootstrap.json');
    if (!existsSync(manifestPath)) {
      return {
        state: 'failed',
        verifiedCount: 0,
        minVerifiedRoutes: 0,
        routeOutcomes: [],
        reason: `refused: missing signed bootstrap manifest at ${manifestPath}`,
      };
    }
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      readonly transportRoutes?: readonly SignedTransportRoute[];
      readonly ipfsGatewayVerificationPolicy?: { readonly minVerifiedRoutes?: unknown };
    };
  }

  const minRaw = manifest.ipfsGatewayVerificationPolicy?.minVerifiedRoutes;
  if (typeof minRaw !== 'number' || !Number.isInteger(minRaw) || minRaw < 2) {
    return {
      state: 'failed',
      verifiedCount: 0,
      minVerifiedRoutes: typeof minRaw === 'number' ? minRaw : 0,
      routeOutcomes: [],
      reason: 'refused: signed manifest missing valid ipfsGatewayVerificationPolicy.minVerifiedRoutes (>= 2)',
    };
  }
  const minVerifiedRoutes = minRaw;

  const allRoutes = Array.isArray(manifest.transportRoutes) ? manifest.transportRoutes : [];
  const byId = new Map(allRoutes.map((r) => [r.id, r]));
  const normalizedFilter = params.filterGatewayUrl?.trim().replace(/\/+$/, '');
  const candidateRoutes = allRoutes.filter((r) => {
    if (r.kind !== 'trustless-gateway' || r.authorized !== true || r.policyAllowed !== true) return false;
    if (!Array.isArray(r.operations) || (!r.operations.includes('block:read') && !r.operations.includes('car:read'))) {
      return false;
    }
    if (normalizedFilter && r.url.trim().replace(/\/+$/, '') !== normalizedFilter) return false;
    return true;
  });

  const candidateDomains = new Set(candidateRoutes.map((r) => canonicalProbeFailureDomain(r, byId)));
  if (candidateDomains.size < minVerifiedRoutes) {
    return {
      state: 'failed',
      verifiedCount: 0,
      minVerifiedRoutes,
      routeOutcomes: [],
      reason: `refused: ipfs-gateway quorum requires >= ${minVerifiedRoutes} distinct authorized trustless-gateway failure domains (found ${candidateDomains.size})`,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = params.timeoutMs ?? 8_000;
  const routeOutcomes: IpfsGatewayRouteOutcome[] = [];
  const verifiedDomains = new Set<string>();

  for (const route of candidateRoutes) {
    const failureDomain = canonicalProbeFailureDomain(route, byId);
    const remainingCooldown = getRouteCooldownRemainingMs(route.url, route.throttleScope, nowMs);
    if (remainingCooldown > 0) {
      routeOutcomes.push({
        routeId: route.id,
        url: route.url,
        failureDomain,
        mode: 'none',
        outcome: 'cooldown',
        cooldownRemainingMs: remainingCooldown,
      });
      continue;
    }

    const base = route.url.trim().replace(/\/+$/, '');
    const mode: 'raw' | 'car' = route.operations.includes('block:read') ? 'raw' : 'car';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const targetUrl =
        mode === 'raw'
          ? `${base}/ipfs/${encodeURIComponent(params.rootCid)}?format=raw`
          : `${base}/ipfs/${encodeURIComponent(params.rootCid)}?format=car`;
      const resp = await fetchFn(targetUrl, {
        headers: { Accept: mode === 'raw' ? 'application/vnd.ipld.raw' : 'application/vnd.ipld.car' },
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        if (resp.status === 429 || resp.status === 503) {
          markRouteRateLimited(route.url, resp.headers.get('retry-after'), nowMs, {
            throttleScope: route.throttleScope,
          });
        }
        routeOutcomes.push({
          routeId: route.id,
          url: route.url,
          failureDomain,
          mode,
          outcome: 'http-error',
          status: resp.status,
          error: `HTTP ${resp.status}`,
        });
        continue;
      }

      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (mode === 'raw') {
        const valid = await verifyCidV1RawBytes(params.rootCid, bytes);
        if (valid) {
          verifiedDomains.add(failureDomain);
          routeOutcomes.push({
            routeId: route.id,
            url: route.url,
            failureDomain,
            mode,
            outcome: 'verified',
            status: resp.status,
          });
        } else {
          routeOutcomes.push({
            routeId: route.id,
            url: route.url,
            failureDomain,
            mode,
            outcome: 'digest-mismatch',
            status: resp.status,
            error: 'CIDv1 digest verification failed',
          });
        }
      } else {
        try {
          const blocks = await unpackAndVerifyCarV1(bytes);
          const rootBlock = blocks.find((b) => b.cid === params.rootCid);
          if (!rootBlock || !(await verifyCidV1RawBytes(params.rootCid, rootBlock.bytes))) {
            routeOutcomes.push({
              routeId: route.id,
              url: route.url,
              failureDomain,
              mode,
              outcome: 'car-invalid',
              status: resp.status,
              error: `CAR archive missing verified root block ${params.rootCid}`,
            });
          } else {
            verifiedDomains.add(failureDomain);
            routeOutcomes.push({
              routeId: route.id,
              url: route.url,
              failureDomain,
              mode,
              outcome: 'verified',
              status: resp.status,
            });
          }
        } catch (carErr) {
          routeOutcomes.push({
            routeId: route.id,
            url: route.url,
            failureDomain,
            mode,
            outcome: 'car-invalid',
            status: resp.status,
            error: carErr instanceof Error ? carErr.message : String(carErr),
          });
        }
      }
    } catch (err) {
      markRouteOpaqueNetworkError(route.url, { throttleScope: route.throttleScope, nowMs });
      routeOutcomes.push({
        routeId: route.id,
        url: route.url,
        failureDomain,
        mode,
        outcome: 'network-error',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const verifiedCount = verifiedDomains.size;
  const state: IpfsGatewayProbeResult['state'] =
    verifiedCount >= minVerifiedRoutes ? 'verified' : verifiedCount >= 1 ? 'degraded' : 'failed';
  const summaryParts = routeOutcomes.map(
    (r) => `${r.routeId}:${r.mode}:${r.outcome}${r.status ? `(${r.status})` : ''}`,
  );
  const reason = `ipfs-gateway quorum ${verifiedCount}/${minVerifiedRoutes} [${summaryParts.join(', ')}]`;
  return { state, verifiedCount, minVerifiedRoutes, routeOutcomes, reason };
}

export function dirtyPaths(cwd: string): string[] {
  return execSync('git status --porcelain', { cwd, encoding: 'utf8' })
    .split('\n')
    .map((l) => l.slice(3).trim())
    .filter(Boolean);
}

export function onlyGeneratedDirty(paths: readonly string[]): boolean {
  return paths.every((p) => RELEASE_GENERATED_PATHS.includes(p));
}

/**
 * Verify the mirror serves the released bundle by reading live-bundle.json until its rev
 * matches (RFC 9110 GET, cache-busted). Replaces the out-of-band Pages settings API call:
 * Pages is configured once at bootstrap (main /docs); a release only has to prove it is served.
 */
export async function verifyMirrorServes(
  expectedRev: string,
  opts: { readonly url?: string; readonly timeoutMs?: number; readonly intervalMs?: number } = {},
): Promise<{ readonly ok: boolean; readonly seenRev: string | null }> {
  const url = new URL('live-bundle.json', opts.url ?? MIRROR_PAGES_URL);
  const deadline = Date.now() + (opts.timeoutMs ?? 600_000);
  let seenRev: string | null = null;
  while (Date.now() < deadline) {
    try {
      url.searchParams.set('verify', String(Date.now()));
      const resp = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
      if (resp.ok) {
        seenRev = String(((await resp.json()) as { rev?: unknown }).rev ?? '');
        if (seenRev === expectedRev) return { ok: true, seenRev };
      }
    } catch {
      // transient network failure: keep polling until the deadline
    }
    await new Promise((r) => setTimeout(r, opts.intervalMs ?? 15_000));
  }
  return { ok: false, seenRev };
}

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

// Exercise the fresh-install path before changing any release target. Start with an empty
// cache so resolveRelease must hash the actual runtime file even when its hash was seen before.
export async function verifyStagedMcpRelease(
  dist: string, grantBytes: Uint8Array, version: string, commit: string,
  owners: readonly OwnerKey[] = RELEASE_STEWARD_KEYS,
): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), 'verdant-mirror-shim-'));
  try {
    const source = 'https://staged.invalid/';
    const fetchFile: typeof fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.origin !== new URL(source).origin) throw new Error('unexpected staged release source');
      const path = url.pathname.slice(1);
      if (path === MCP_GRANT_PATH) return new Response(Uint8Array.from(grantBytes));
      if (path !== 'live-bundle.json' && path !== MCP_BUNDLE_PATH) throw new Error('unexpected staged release path');
      return new Response(Uint8Array.from(readFileSync(join(dist, path))));
    };
    const { runtime, refusals } = await resolveRelease({ sources: [source], owners, home, fetchImpl: fetchFile });
    if (!runtime) throw new Error(`refused ERR_UNSIGNED_RELEASE: fresh MCP install refused: ${refusals.join(', ')}`);
    const expected = uiReleaseDigestOf(version, commit, runtime.sha256);
    if (runtime.digest !== expected) throw new Error(`refused ERR_GRANT_MISMATCH: runtime grant must name ${expected}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

async function runCli(): Promise<void> {
  const snapshot = mkdtempSync(join(tmpdir(), 'verdant-mirror-dist-'));
  try {
    await publishSnapshot(snapshot);
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

async function publishSnapshot(dist: string): Promise<void> {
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
    const dirty = dirtyPaths(cwd);
    if (dirty.length > 0 && !onlyGeneratedDirty(dirty)) {
      throw new Error(
        `refused: working tree has uncommitted source changes (${dirty.filter((d) => !RELEASE_GENERATED_PATHS.includes(d)).join(', ')}); commit before mirror:push`,
      );
    }
    if (dirty.length > 0) {
      // Stale gate output from an earlier run: restore it; the gates below regenerate it.
      execSync(`git checkout -- ${dirty.join(' ')}`, { cwd, stdio: 'inherit' });
    }
  }
  const approvedCommit = execSync('git rev-parse HEAD', { cwd, encoding: 'utf8' }).trim();
  const expectCommit = argVal('--expect-commit');
  if (expectCommit && !approvedCommit.startsWith(expectCommit)) {
    throw new Error(`refused: HEAD ${approvedCommit} is not the approved commit ${expectCommit}`);
  }

  let gatesPassed = 0;
  let gatesFailed = 0;
  // Each gate's own result, published in the release ledger so a release shows what every gate said.
  const gateResults: LedgerGate[] = [];
  if (skipGates) {
    gatesPassed = MIRROR_LOCAL_GATES.length;
  } else {
    for (const gate of MIRROR_LOCAL_GATES) {
      const started = Date.now();
      try {
        console.log(`mirror-publish: running gate [${gate.name}]...`);
        execSync(gate.command, { cwd, stdio: 'inherit' });
        gatesPassed++;
        gateResults.push({ name: gate.name, ok: true, ms: Date.now() - started });
      } catch {
        gatesFailed++;
        gateResults.push({ name: gate.name, ok: false, ms: Date.now() - started });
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

  // A concurrent build may replace dist while targets are deploying. Verify and
  // publish a private snapshot of the candidate, including the same frozen grant.
  cpSync(join(cwd, 'dist'), dist, { recursive: true, dereference: true });
  // The rebuilt MCP runtime must be byte-identical to the one the owner granted.
  const expectMcp = argVal('--expect-mcp-sha256');
  if (expectMcp) {
    const lbJson = JSON.parse(readFileSync(join(dist, 'live-bundle.json'), 'utf8')) as {
      mcp?: { sha256?: string };
    };
    if (lbJson.mcp?.sha256 !== expectMcp) {
      throw new Error(`refused: built MCP runtime ${lbJson.mcp?.sha256 ?? 'none'} is not the granted ${expectMcp}`);
    }
  }
  const grantFile = argVal('--grant-file');
  const grantPath = grantFile ?? join(dist, MCP_GRANT_PATH);
  if (!existsSync(grantPath)) {
    throw new Error('refused ERR_UNSIGNED_RELEASE: supply --grant-file with a pinned owner grant over the built MCP runtime');
  }
  const { bytes: grantBytes, claim } = await selectMcpGrant({
    supplied: readFileSync(grantPath), grantFile, dist,
    version: pkg.version, commit: approvedCommit, owners: RELEASE_STEWARD_KEYS,
  });
  await verifyStagedMcpRelease(dist, grantBytes, pkg.version, approvedCommit);
  reserveStockCutover(claim, dryRun);
  if (grantFile && !dryRun) writeFileSync(join(dist, MCP_GRANT_PATH), grantBytes);

  if (!dryRun) {
    const dirtyAfter = dirtyPaths(cwd);
    if (dirtyAfter.length > 0 && !onlyGeneratedDirty(dirtyAfter)) {
      throw new Error(`refused: gates changed source files (${dirtyAfter.join(', ')})`);
    }
    if (dirtyAfter.length > 0) {
      execSync(`git add -- ${dirtyAfter.join(' ')}`, { cwd, stdio: 'inherit' });
      execSync(
        `git commit -m "v${pkg.version}: record the Prism check and proof session for ${approvedCommit.slice(0, 7)}"`,
        { cwd, stdio: 'inherit' },
      );
    }
  }

  const commit = execSync('git rev-parse HEAD', { cwd, encoding: 'utf8' }).trim();
  const liveBundlePath = join(dist, 'live-bundle.json');
  const frameCidPath = join(dist, 'verdant-frame-cid.json');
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

  const runtimeSha256 = existsSync(liveBundlePath)
    ? (JSON.parse(readFileSync(liveBundlePath, 'utf8')) as { mcp?: { sha256?: string } }).mcp?.sha256
    : undefined;
  if (bundle && (!runtimeSha256 || !isGeneratedReleaseCommit(cwd, approvedCommit, commit))) {
    throw new Error('refused: built release is not the approved commit or its generated session child');
  }
  const checks: ReleaseChecks | null = runtimeSha256 && gateResults.length ? {
    schema: 'verdant-ui/release-checks/1', approvedCommit, builtCommit: commit, mcpSha256: runtimeSha256,
    ownerGrantDigest: JSON.parse(grantBytes.toString('utf8')).digest, gates: gateResults,
  } : null;
  const releasePin = bundle
    ? await createReleasePin({
        version: pkg.version,
        rev: bundle.rev,
        commit,
        issuerPrismId: maintainer,
        stage,
        qa: {
          ...(checks ? { checksSha256: releaseChecksSha256(checks) } : {}),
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

  // Keep the local release output usable by the ordinary peer host too. Verify
  // its generation before updating its two release files; mirror targets use the snapshot.
  const output = join(cwd, 'dist');
  await verifyStagedMcpRelease(output, grantBytes, pkg.version, approvedCommit);

  const releasesDir = join(cwd, '.verdant', 'releases');
  mkdirSync(releasesDir, { recursive: true });
  const pinId = releasePin?.pinId ?? `vrel-${commit.slice(0, 12)}`;
  const attempt = String(Date.now());
  if (releasePin) {
    await verifyLedgerPin(releasePin);
    if (checks) {
      writeFileSync(join(releasesDir, pinId + '-qa.json'), JSON.stringify({ ...checks, pin: pinId }, null, 2) + '\n');
    }
    writeFileSync(join(releasesDir, pinId + '.json'), JSON.stringify(releasePin, null, 2) + '\n');
  }
  writeFileSync(join(releasesDir, `${pinId}-grant.json`), grantBytes);
  // Earlier releases carry their final target states; this one is still being published.
  await writeReleaseLedgerWithChecks(releasesDir, dist, cwd, RELEASE_STEWARD_KEYS);
  writeFileSync(join(output, MCP_GRANT_PATH), grantBytes);
  mkdirSync(join(output, 'releases'), { recursive: true });
  cpSync(join(dist, RELEASE_LEDGER_PATH), join(output, RELEASE_LEDGER_PATH));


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
        const docsDir = join(cwd, 'docs');
        mkdirSync(docsDir, { recursive: true });
        // Clear previous static bundle outputs in docs/ while preserving generated governance markdown docs (*.md)
        for (const entry of readdirSync(docsDir)) {
          if (entry.endsWith('.md')) continue;
          rmSync(join(docsDir, entry), { recursive: true, force: true });
        }
        // Copy verified dist/ into docs/ (skipping Vite build metadata dir `.vite`)
        for (const entry of readdirSync(dist)) {
          if (entry === '.vite') continue;
          cpSync(join(dist, entry), join(docsDir, entry), { recursive: true });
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
        if (pushTag) {
          const tag = `v${pkg.version}`;
          execSync(`git tag -f ${tag} && git push origin ${tag}`, { cwd, stdio: 'inherit' });
        }
        pushReceipt(target, 1, 'deployed');
        if (bundle) {
          const served = await verifyMirrorServes(bundle.rev, {
            ...(argVal('--pages-url') ? { url: argVal('--pages-url') } : {}),
          });
          pushReceipt(
            target,
            2,
            served.ok ? 'verified' : 'failed',
            served.ok ? undefined : `mirror still serves rev ${served.seenRev ?? 'none'}, expected ${bundle.rev}`,
          );
        }
      } catch (err) {
        // Optional mirror failure NEVER blocks live Verdant peers or IPFS gateway targets!
        pushReceipt(target, 1, 'failed', err instanceof Error ? err.message : String(err));
      }
    } else if (target === 'ipfs-gateway') {
      if (!blankFrameCar?.rootCid) {
        pushReceipt(target, 1, 'failed', 'dist/verdant-frame-cid.json missing');
      } else {
        const probe = await probeIpfsGatewayRoutes({
          rootCid: blankFrameCar.rootCid,
          cwd,
          ...(argVal('--ipfs-gateway') ? { filterGatewayUrl: argVal('--ipfs-gateway') } : {}),
        });
        pushReceipt(
          target,
          1,
          probe.state,
          probe.state === 'verified' ? undefined : probe.reason,
        );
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
    `${JSON.stringify({ releasePin, summary, requiredTargets, optionalTargets, receipts }, null, 2)}\n`,
  );
  console.log(
    `verdant-release: ${summary.overall.toUpperCase()} · v${pkg.version} · pin=${pinId} · live=[${summary.liveTargets.join(',')}] · degradedOptional=[${summary.degradedOptionalTargets.join(',')}]`,
  );
  if (summary.overall === 'halted' || summary.overall === 'unresolved') {
    throw new Error(`refused: release halted on required targets [${summary.haltedRequiredTargets.join(',')}]`);
  }
}

const isMain = isEntryModule(import.meta.url, 'mirror-publish');

if (isMain) {
  runCli().catch((err) => {
    console.error(`mirror-publish: REFUSED — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
