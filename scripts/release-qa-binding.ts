import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/engine/studioGeneratorCatalog';
import { verifyReleasePin } from '../src/engine/verdantReleaseDeployer';
import { uiReleaseDigestOf, verifyOwnerGrant, type GrantEvent, type OwnerKey } from './verdant-mcp-release';
import type { LedgerGate } from './release-ledger';

export interface ReleaseChecks {
  readonly schema: 'verdant-ui/release-checks/1';
  readonly approvedCommit: string;
  readonly builtCommit: string;
  readonly mcpSha256: string;
  readonly ownerGrantDigest: string;
  readonly gates: readonly LedgerGate[];
}

export function releaseChecksSha256(checks: ReleaseChecks): string {
  // The sidecar adds the pin ID after minting. Exclude it to avoid a hash cycle.
  const {schema, approvedCommit, builtCommit, mcpSha256, ownerGrantDigest, gates} = checks;
  return createHash('sha256').update(canonicalJson({ schema, approvedCommit, builtCommit, mcpSha256, ownerGrantDigest, gates })).digest('hex');
}

export function isGeneratedReleaseCommit(cwd: string, approved: string, built: string): boolean {
  if (![approved, built].every(s => /^[0-9a-f]{40}$/.test(s))) return false;
  const git = (...args: string[]) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }, stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (git('cat-file', '-t', approved).trim() !== 'commit') return false;
  if (approved === built) return true;
  if (git('show', '-s', '--format=%P', built).trim() !== approved) return false;
  const difference = git('diff-tree', '--no-renames', '--no-commit-id', '--no-abbrev', '-r', '--raw', '-z', approved, built);
  return /^:100644 100644 [0-9a-f]{40} [0-9a-f]{40} M\x00app\/session\.json\x00$/.test(difference);
}

// Only detailed local QA is returned. Missing proof leaves other ledger fields alone.
export async function verifiedGateRows(
  rawPin: unknown, expectedPinId: string, checks: (ReleaseChecks & {pin: string}) | null,
  grant: GrantEvent | null, owners: readonly OwnerKey[], repository: string,
): Promise<readonly LedgerGate[] | null> {
  if (!checks || !grant || checks.schema !== 'verdant-ui/release-checks/1' || !Array.isArray(checks.gates)) return null;
  try {
    const pin = await verifyReleasePin(rawPin);
    if (pin.pinId !== expectedPinId || checks.pin !== expectedPinId || checks.builtCommit !== pin.commit ||
        !/^[0-9a-f]{64}$/.test(checks.mcpSha256) || grant.digest !== checks.ownerGrantDigest ||
        pin.qa.checksSha256 !== releaseChecksSha256(checks)) return null;
    if (checks.gates.some(g => !g || typeof g.name !== 'string' || !g.name || typeof g.ok !== 'boolean' ||
        !Number.isFinite(g.ms) || g.ms < 0) || new Set(checks.gates.map(g => g.name)).size !== checks.gates.length ||
        checks.gates.filter(g => g.ok).length !== pin.qa.gatesPassed ||
        checks.gates.filter(g => !g.ok).length !== pin.qa.gatesFailed) return null;
    if (!isGeneratedReleaseCommit(repository, checks.approvedCommit, checks.builtCommit)) return null;
    const subject = uiReleaseDigestOf(pin.version, checks.approvedCommit, checks.mcpSha256);
    return (await verifyOwnerGrant(grant, owners, subject)).ok ? checks.gates : null;
  } catch {
    return null;
  }
}
