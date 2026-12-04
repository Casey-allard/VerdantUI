import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { blake3Digest, canonicalJson } from '../src/engine/studioGeneratorCatalog';
import { foldSpaceProposals, REQUIRED_RELEASE_GATES, SPACE_STEWARD_SIGNATURE_SCHEMA } from '../src/engine/verdantSpaceProposals';
import { foldStewardship, mayAct, signedByKeys, stewardsOf, PART_SEAL_SCHEMA,
  STEWARD_BOOTSTRAP_SCHEMA, STEWARD_ENROLLMENT_SCHEMA, STEWARD_GRANT_SCHEMA, STEWARD_THRESHOLD_SCHEMA } from '../src/engine/verdantStewardship';
import { buildReleaseLedger } from './release-ledger';
import { verifyStitchEventSignature, verifyStitchThreadEvent } from '../src/engine/verdantStitchSync';
import { MCP_BUNDLE_PATH, uiReleaseDigestOf, verifyOwnerGrant, type OwnerKey } from './verdant-mcp-release';

type ThreadEvent = Parameters<typeof verifyStitchThreadEvent>[0]['event'] & Parameters<typeof foldSpaceProposals>[0][number] & Parameters<typeof foldStewardship>[0][number];
type GrantEvent = Parameters<typeof verifyOwnerGrant>[0];

type HeldThread = NonNullable<Parameters<typeof verifyStitchThreadEvent>[0]['thread']>;
type Claim = { readonly directory: string; readonly release: string; readonly revision: string };
type Selection = { readonly bytes: Buffer; readonly claim?: Claim };
const cutoverRoom = 'thr-72ebd27b00db';
const cutoverCard = 'sp-release-v0-18-32';

// The stock archive contains signed events, but does not keep historical rosters.
async function verifyAdmittedEvent(event: ThreadEvent, thread: HeldThread) {
  const verdict = await verifyStitchThreadEvent({event, thread, pinnedKeys: new Map()});
  if (verdict.ok || thread.participants.some(p => p.prismId === event.senderPrismId)) return verdict;
  const content = await verifyStitchEventSignature(event);
  if (!content.ok) return content;
  throw new Error('pending ERR_ADMISSION_HISTORY: need authenticated roster or original admission for ' +
    event.id + ' in ' + event.threadId + ' at epoch ' + event.mlsEpoch);
}

function safeThread(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9._-]+$/.test(id) &&
    !id.startsWith('.') && !id.includes('..');
}

function readEvents(directory: string, id: string) {
  return readFileSync(join(directory, id + '.jsonl'), 'utf8')
    .split('\n').filter(line => line.trim()).map(line => ({ line, event: JSON.parse(line) as ThreadEvent }));
}

function readIssuerHistory(directory: string, releaseThread: string, releaseEvents: ReturnType<typeof readEvents>) {
  const history = new Map<string, ReturnType<typeof readEvents>>();
  for (const name of readdirSync(directory).sort()) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!safeThread(id)) continue;
    if (id === releaseThread) { history.set(id, releaseEvents); continue; }
    try { history.set(id, readEvents(directory, id)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return history;
}

// The installed publisher has already checked promotion, gate receipts and stewardship.
// Match its signed revision to the exact artifact before selecting an independent runtime grant.
export async function selectMcpGrant(input: {
  supplied: Buffer; grantFile?: string; dist: string; issuerDataDir?: string;
  version: string; commit: string; owners: readonly OwnerKey[];
}): Promise<Selection> {
  const { supplied, grantFile, dist, version, commit, owners } = input;
  let signature: ThreadEvent;
  try { signature = JSON.parse(supplied.toString('utf8')) as ThreadEvent; }
  catch { return { bytes: supplied }; }
  if (signature?.data?.schema !== SPACE_STEWARD_SIGNATURE_SCHEMA) return { bytes: supplied };
  const issuerDataDir = input.issuerDataDir ?? resolve(process.env.VERDANT_CWD || process.cwd(),
    process.env.VERDANT_DATA_DIR || '.verdant/mcp');
  if (!grantFile || resolve(grantFile) !== resolve(issuerDataDir, 'release-grant.json')) {
    throw new Error('refused ERR_UNSIGNED_RELEASE: stock signature requires the configured issuer handoff');
  }
  const threadId = signature.threadId;
  const proposalId = signature.data.proposalId;
  const revision = signature.data.revisionDigest;
  if (!safeThread(threadId) || typeof proposalId !== 'string' || typeof revision !== 'string') {
    throw new Error('refused ERR_UNSIGNED_RELEASE: incomplete Space signature');
  }
  if (version !== '0.18.32' || threadId !== cutoverRoom || proposalId !== cutoverCard) {
    throw new Error('refused ERR_UNSIGNED_RELEASE: the stock handoff is limited to the approved v0.18.32 release card');
  }
  const directory = join(issuerDataDir, 'threads');
  const thread = JSON.parse(readFileSync(join(directory, threadId + '.json'), 'utf8'));
  const events = readEvents(directory, threadId);
  const held = events.find(({event}) => event.id === signature.id && canonicalJson(event) === canonicalJson(signature));
  if (thread.id !== threadId || !held || !(await verifyAdmittedEvent(held.event, thread)).ok) {
    throw new Error('refused ERR_UNSIGNED_RELEASE: Space signature is not authenticated in issuer custody');
  }
  const bundle = readFileSync(join(dist, MCP_BUNDLE_PATH));
  const expected = uiReleaseDigestOf(version, commit, createHash('sha256').update(bundle).digest('hex'));
  const history = readIssuerHistory(directory, threadId, events);
  const governanceSchemas = new Set<unknown>([STEWARD_BOOTSTRAP_SCHEMA, STEWARD_ENROLLMENT_SCHEMA,
    STEWARD_GRANT_SCHEMA, STEWARD_THRESHOLD_SCHEMA, PART_SEAL_SCHEMA]);
  const governance: Parameters<typeof foldStewardship>[0][number][] = [];
  for (const [id, rows] of history) {
    const relevant = rows.filter(({ event }) => governanceSchemas.has(event.data?.schema) ||
      (id === threadId && event.data?.proposalId === proposalId));
    if (!relevant.length) continue;
    const record = id === threadId ? thread : JSON.parse(readFileSync(join(directory, id + '.json'), 'utf8'));
    for (const { event } of relevant) {
      if (record.id !== id || event.threadId !== id ||
          !(await verifyAdmittedEvent(event, record)).ok) {
        throw new Error('refused ERR_UNSIGNED_RELEASE: unauthenticated issuer governance or proposal record');
      }
      if (governanceSchemas.has(event.data?.schema)) governance.push(event);
    }
  }
  const stewardship = foldStewardship(governance, signedByKeys(owners));
  const [proposal] = foldSpaceProposals(events.map(row => row.event).filter(e => e.data?.proposalId === proposalId), {
    stewardsOf: (ctx, at) => stewardsOf(stewardship.grants, ctx, at),
    threshold: ctx => stewardship.thresholds[ctx],
    maySign: (signer, ctx, at) => mayAct(stewardship.grants, signer, ctx, 'publish', at).ok,
    requiredGates: (ctx, p) => ctx === 'releases'
      ? [...new Set([...REQUIRED_RELEASE_GATES, ...p.declaredGates])] : p.declaredGates,
  });
  const latest = proposal?.revisions.at(-1);
  if (!proposal || proposal.context !== 'releases' || proposal.status !== 'signed' || !proposal.promotedAt ||
      !latest || latest.digest !== revision || !proposal.signatures?.some(s => s.eventId === signature.id)) {
    throw new Error('refused ERR_UNSIGNED_RELEASE: stock signature is not admitted on the latest promoted revision');
  }
  const byId = new Map(events.map(({event}) => [event.id, event] as const));
  const revisionEvent = byId.get(latest.eventId);
  const d = revisionEvent?.data;
  const body = latest.body as { releaseDigest?: string; proposalDigest?: string } | undefined;
  if (!revisionEvent || !d || (body?.releaseDigest ?? body?.proposalDigest) !== expected ||
      blake3Digest(canonicalJson({ proposalId, title: d.title, summary: d.summary,
        body: d.body ?? {}, parent: d.parent ?? null })) !== revision ||
      !(await verifyAdmittedEvent(revisionEvent, thread)).ok) {
    throw new Error('refused ERR_GRANT_MISMATCH: signed revision does not bind the staged runtime');
  }
  const receipts = new Map(proposal.gateReceipts.filter(r => r.revisionDigest === revision).map(r => [r.gate, r]));
  const checked = new Set<string>();
  for (const gate of new Set([...REQUIRED_RELEASE_GATES, ...proposal.requiredGates])) {
    const receipt = receipts.get(gate);
    const event = receipt && byId.get(receipt.eventId);
    if (!receipt?.ok || !event) throw new Error('refused ERR_UNSIGNED_RELEASE: missing gate ' + gate);
    if (!checked.has(event.id)) {
      if (!(await verifyAdmittedEvent(event, thread)).ok) {
        throw new Error('refused ERR_UNSIGNED_RELEASE: unauthenticated gate ' + gate);
      }
      checked.add(event.id);
    }
  }

  for (const rows of history.values()) {
    for (const { line, event } of rows) {
      if (event.data?.decision !== 'grant' || event.data.proposalDigest !== expected) continue;
      if ((await verifyOwnerGrant(event as GrantEvent, owners, expected)).ok) {
        return { bytes: Buffer.from(line), claim: { directory: issuerDataDir, release: expected, revision } };
      }
    }
  }
  throw new Error('refused ERR_UNSIGNED_RELEASE: configured issuer has no pinned owner grant for ' + expected);
}

// The verified owner grant and signed Space revision select one subject. Reserve
// that subject before side effects. Retrying the same subject can resume the
// normal release ledger. A different subject requires a new steward decision.
export function reserveStockCutover(claim: Claim | undefined, dryRun: boolean): void {
  if (!claim) return;
  const path = join(claim.directory, 'stock-handoff-v0.18.32.json');
  const expected = canonicalJson({ threadId: cutoverRoom, proposalId: cutoverCard,
    releaseDigest: claim.release, revisionDigest: claim.revision }) + '\n';
  const matchesLedger = buildReleaseLedger(join(process.cwd(), '.verdant', 'releases')).releases
    .filter(r => r.version === '0.18.32');
  for (const r of matchesLedger) {
    if (!r.commit || !r.mcpSha256 || uiReleaseDigestOf(r.version, r.commit, r.mcpSha256) !== claim.release) {
      throw new Error('refused ERR_GRANT_MISMATCH: reconcile the existing v0.18.32 release ledger entry');
    }
    if (!dryRun) throw new Error('pending ERR_STOCK_HANDOFF_RECONCILE: read the release pin and target receipts for ' + r.pin);
  }
  const existingMatches = () => {
    let value: string;
    try { value = readFileSync(path, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
    if (value !== expected) throw new Error('refused ERR_GRANT_MISMATCH: stock handoff already reserved for another subject');
    if (!dryRun) throw new Error('pending ERR_STOCK_HANDOFF_RECONCILE: a previous attempt may have published; read its issuance and target receipts');
    return true;
  };
  if (existingMatches() || dryRun) return;
  const temp = mkdtempSync(join(claim.directory, '.stock-handoff-'));
  try {
    const candidate = join(temp, 'claim.json');
    const fd = openSync(candidate, 'wx', 0o600);
    try { writeFileSync(fd, expected); fsyncSync(fd); } finally { closeSync(fd); }
    try { linkSync(candidate, path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !existingMatches()) throw error;
    }
    const dir = openSync(claim.directory, 'r');
    try { fsyncSync(dir); } finally { closeSync(dir); }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
