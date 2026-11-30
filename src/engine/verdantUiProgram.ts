/**
 * The VerdantUI Space: the built-in Verdant Studio Space that manages and publishes VerdantUI.
 * It cannot be removed. Every participant can find it and pin it. Its views read only public
 * release records (`releases/ledger.json` and `live-bundle.json`, served with every release)
 * and the viewer's own threads, so it never shows anyone content that was not shared with them.
 */
import {
  verifyOwnerGrant,
  type GrantEvent,
  type OwnerKey,
} from '../../scripts/verdant-mcp-release';
import { DEFAULT_ANCHOR_IPNS_MAILBOXES } from './verdantIpnsMailbox';

export const VERDANT_UI_SPACE_ID = 'verdant-space:verdantui';
export const VERDANT_UI_SPACE_NAME = 'VerdantUI';
export const RELEASE_LEDGER_SCHEMA = 'verdant-ui/release-ledger/1';
const PIN_STORAGE_KEY = 'verdant-ui:pinned-spaces:v1';

export interface LedgerGate {
  readonly name: string;
  readonly ok: boolean;
  readonly ms: number;
}

export interface LedgerTarget {
  readonly target: string;
  readonly state: string;
  readonly reason?: string;
}

export interface LedgerEntry {
  readonly version: string;
  readonly pin: string;
  readonly rev: string;
  readonly commit: string;
  readonly issuedAt: string;
  readonly stage: string;
  readonly gatesPassed: number;
  readonly gatesFailed: number;
  readonly gates: readonly LedgerGate[] | null;
  readonly mcpSha256: string | null;
  readonly grant: GrantEvent | null;
  readonly targets: readonly LedgerTarget[] | null;
  readonly overall: string | null;
}

export interface ReleaseLedger {
  readonly schema: typeof RELEASE_LEDGER_SCHEMA;
  readonly releases: readonly LedgerEntry[];
}

/** Refuses anything that is not a well-formed ledger, so a bad file renders as a refusal. */
export function parseReleaseLedger(raw: unknown): ReleaseLedger {
  const r = raw as { schema?: unknown; releases?: unknown };
  if (!r || r.schema !== RELEASE_LEDGER_SCHEMA || !Array.isArray(r.releases)) {
    throw new Error('refused ERR_LEDGER_SCHEMA: not a verdant-ui/release-ledger/1 document');
  }
  for (const e of r.releases as LedgerEntry[]) {
    if (typeof e?.version !== 'string' || !/^vrel-[0-9a-f]+$/.test(String(e?.pin))) {
      throw new Error('refused ERR_LEDGER_ENTRY: a release entry has no version or pin');
    }
  }
  return r as ReleaseLedger;
}

export async function fetchReleaseLedger(
  base: string = './',
  fetchImpl: typeof fetch = fetch,
): Promise<ReleaseLedger> {
  const res = await fetchImpl(new URL('releases/ledger.json', new URL(base, globalThis.location?.href ?? 'http://localhost/')).href, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`refused ERR_LEDGER_UNAVAILABLE: HTTP ${res.status}`);
  return parseReleaseLedger(await res.json());
}

/** The release grant keys this build trusts, from the anchors (a signed grant names one of them). */
export function releaseGrantKeys(): readonly OwnerKey[] {
  return DEFAULT_ANCHOR_IPNS_MAILBOXES.flatMap((a) =>
    a.owner && a.publicKeyXY ? [{ prismId: a.prismId, publicKeyXY: a.publicKeyXY }] : [],
  );
}

export type GrantCheck =
  | { readonly state: 'verified'; readonly signer: string; readonly eventId: string }
  | { readonly state: 'refused'; readonly reason: string }
  | { readonly state: 'absent' };

/** Verifies a release's grant: signature, digest, signer key, and that it names this release. */
export async function checkReleaseGrant(
  entry: LedgerEntry,
  keys: readonly OwnerKey[] = releaseGrantKeys(),
): Promise<GrantCheck> {
  if (!entry.grant) return { state: 'absent' };
  const digest = String((entry.grant.data as { proposalDigest?: unknown } | undefined)?.proposalDigest ?? '');
  if (!digest.startsWith(`verdantui-v${entry.version}@`)) {
    return { state: 'refused', reason: `the grant names ${digest || 'nothing'}, not v${entry.version}` };
  }
  const res = await verifyOwnerGrant(entry.grant, keys, digest);
  return res.ok
    ? { state: 'verified', signer: entry.grant.senderPrismId, eventId: entry.grant.id }
    : { state: 'refused', reason: res.reason };
}

// Pinning is the viewer's own choice, kept on their device.
const pinListeners = new Set<() => void>();
let pinnedCache: ReadonlySet<string> | null = null;

function readPinned(): ReadonlySet<string> {
  if (pinnedCache) return pinnedCache;
  let ids: string[] = [];
  try {
    const raw = globalThis.localStorage?.getItem(PIN_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    ids = [];
  }
  pinnedCache = new Set(ids);
  return pinnedCache;
}

export function getPinnedSpaces(): ReadonlySet<string> {
  return readPinned();
}

export function subscribePinnedSpaces(cb: () => void): () => void {
  pinListeners.add(cb);
  return () => pinListeners.delete(cb);
}

export function setSpacePinned(spaceId: string, pinned: boolean): void {
  const next = new Set(readPinned());
  if (pinned) next.add(spaceId);
  else next.delete(spaceId);
  pinnedCache = next;
  try {
    globalThis.localStorage?.setItem(PIN_STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // Pin still holds for this session
  }
  for (const l of pinListeners) l();
}

/** Every target's last state, summarized for the release row. */
export function summarizeTargets(entry: LedgerEntry): {
  readonly live: readonly string[];
  readonly degraded: readonly LedgerTarget[];
  readonly pending: boolean;
} {
  if (!entry.targets) return { live: [], degraded: [], pending: true };
  const live = entry.targets.filter((t) => t.state === 'verified' || t.state === 'deployed').map((t) => t.target);
  const degraded = entry.targets.filter((t) => t.state === 'failed' || t.state === 'halted');
  return { live, degraded, pending: false };
}
