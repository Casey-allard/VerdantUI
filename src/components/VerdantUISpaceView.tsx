import type { HumanReleaseIssuerSession } from '../engine/verdantHumanReleaseSession';
/**
 * The VerdantUI Space (`src/components/VerdantUISpaceView.tsx`): where VerdantUI is managed and
 * published. Releases shows every release with its verified human-signed grant and where it went
 * live; Gates shows what each release gate said for each release. Proposals waiting for a decision
 * appear only from threads the viewer is a member of.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FC } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Layers,
  Loader2,
  Pin,
  PinOff,
  ShieldCheck,
  ShieldX,
  XCircle,
} from 'lucide-react';
import { getVerdantStitchSyncClient } from '../engine/verdantStitchSync';
import { VerdantSpaceProposalsPanel } from './VerdantSpaceProposalsPanel';
import { VerdantSpaceDiscussionPanel } from './VerdantSpaceDiscussionPanel';
import {
  REQUIRED_RELEASE_GATES,
  evaluateProposalSignState,
  foldSpaceProposals,
  type ProposalSignState,
  type SpaceProposal,
} from '../engine/verdantSpaceProposals';
import { foldStewardship, mayAct, signedByKeys, stewardsOf } from '../engine/verdantStewardship';
import {
  VERDANT_UI_SPACE_ID,
  attachReleaseReceipts,
  checkReleaseGrant,
  loadSpacePanel,
  releaseFeatures,
  fetchSpacePanelText,
  fetchReleaseLedger,
  getPinnedSpaces,
  releaseGrantKeys,
  setSpacePinned,
  subscribePinnedSpaces,
  summarizeTargets,
  type GrantCheck,
  type LedgerEntry,
  type ReleaseFeature,
  type ReleaseLedger,
} from '../engine/verdantUiProgram';

type SpaceTab = 'releases' | 'gates' | 'features' | 'contributions' | 'proposals' | 'discussion';

function useStitchSnapshot() {
  const client = getVerdantStitchSyncClient();
  return useSyncExternalStore(
    (cb) => client.subscribe(cb),
    () => client.getSnapshot(),
  );
}

interface PendingProposal {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly eventId: string;
  readonly summary: string;
  readonly digest: string;
  readonly at: string;
}

function usePendingReleaseProposals(): readonly PendingProposal[] {
  const snap = useStitchSnapshot();
  return useMemo(() => {
    const out: PendingProposal[] = [];
    for (const thread of snap.threads) {
      const events = snap.eventsByThread[thread.id] ?? [];
      const decided = new Set(
        events
          .filter((e) => e.kind === 'approval' || e.kind === 'decision')
          .map((e) => String((e.data as { proposalDigest?: unknown } | undefined)?.proposalDigest ?? '')),
      );
      for (const e of events) {
        const data = e.data as { proposalDigest?: unknown; operation?: unknown; summary?: unknown } | undefined;
        const digest = String(data?.proposalDigest ?? '');
        if (e.kind !== 'proposal' || data?.operation !== 'verdant_ui_publish' || decided.has(digest)) continue;
        out.push({
          threadId: thread.id,
          threadTitle: thread.title,
          eventId: e.id,
          summary: String(data?.summary ?? e.body),
          digest,
          at: e.at,
        });
      }
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [snap]);
}

const GrantBadge: FC<{ readonly check: GrantCheck | undefined }> = ({ check }) => {
  if (!check) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
        <Loader2 className="h-3 w-3 animate-spin" /> checking grant
      </span>
    );
  }
  if (check.state === 'verified') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
        title={`Signed by ${check.signer} (${check.eventId}); signature, digest and key verified in this browser`}
      >
        <ShieldCheck className="h-3 w-3" /> Grant verified
      </span>
    );
  }
  if (check.state === 'absent') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
        <CircleDashed className="h-3 w-3" /> Approval shown to its thread's members
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
      title={check.reason}
    >
      <ShieldX className="h-3 w-3" /> Grant refused
    </span>
  );
};

const ReleaseRow: FC<{ readonly entry: LedgerEntry; readonly check: GrantCheck | undefined; readonly current: boolean }> = ({
  entry,
  check,
  current,
}) => {
  const t = summarizeTargets(entry);
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F141C]" data-testid="release-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">v{entry.version}</span>
          {current && (
            <span className="rounded-full bg-[#0F5132] px-2 py-0.5 text-[10px] font-semibold text-white">Running here</span>
          )}
          <span className="font-mono text-[11px] text-slate-500">{entry.pin}</span>
        </div>
        <GrantBadge check={check} />
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-slate-500">Published</dt>
          <dd className="text-slate-800 dark:text-slate-200">{new Date(entry.issuedAt).toLocaleString()}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-slate-500">Gates</dt>
          <dd className={entry.gatesFailed ? 'text-rose-700 dark:text-rose-300' : 'text-slate-800 dark:text-slate-200'}>
            {entry.gatesPassed} passed{entry.gatesFailed ? `, ${entry.gatesFailed} failed` : ''}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-slate-500">Commit</dt>
          <dd className="font-mono text-slate-800 dark:text-slate-200">{entry.commit.slice(0, 12)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-slate-500">MCP runtime</dt>
          <dd className="font-mono text-slate-800 dark:text-slate-200">
            {entry.mcpSha256 ? `sha256 ${entry.mcpSha256.slice(0, 12)}…` : 'not part of this release'}
          </dd>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <dt className="w-20 shrink-0 text-slate-500">Live on</dt>
          <dd className="text-slate-800 dark:text-slate-200">
            {t.pending ? 'awaiting target receipts' : t.live.length ? t.live.join(', ') : 'nowhere yet'}
          </dd>
        </div>
        {t.degraded.map((d) => (
          <div key={d.target} className="flex gap-2 sm:col-span-2">
            <dt className="w-20 shrink-0 text-amber-700 dark:text-amber-300">Not live</dt>
            <dd className="text-amber-800 dark:text-amber-200">
              {d.target}
              {d.required === false ? ' (optional)' : d.required ? ' (required)' : ''}
              {d.reason ? `: ${d.reason}` : ''}
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
};

const GatesMatrix: FC<{ readonly releases: readonly LedgerEntry[] }> = ({ releases }) => {
  const recent = releases.slice(0, 8);
  const names = useMemo(() => {
    const seen: string[] = [];
    for (const r of recent) for (const g of r.gates ?? []) if (!seen.includes(g.name)) seen.push(g.name);
    return seen;
  }, [recent]);
  if (names.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600 dark:border-slate-800 dark:bg-[#0F141C] dark:text-slate-300">
        Per-gate results are recorded from the next release on. Earlier releases list only how many gates passed, on the
        Releases view.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F141C]">
      <table className="w-full text-left text-xs" data-testid="gates-matrix">
        <thead>
          <tr className="border-b border-slate-200 dark:border-slate-800">
            <th className="px-3 py-2 font-medium text-slate-500">Gate</th>
            {recent.map((r) => (
              <th key={r.pin} className="px-3 py-2 font-medium whitespace-nowrap text-slate-500">
                v{r.version}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {names.map((name) => (
            <tr key={name} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
              <td className="px-3 py-2 font-mono text-slate-800 dark:text-slate-200">{name}</td>
              {recent.map((r) => {
                const g = r.gates?.find((x) => x.name === name);
                return (
                  <td key={r.pin} className="px-3 py-2">
                    {!g ? (
                      <span className="text-slate-400" title={r.gates ? 'did not run' : 'not recorded for this release'}>
                        –
                      </span>
                    ) : g.ok ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300" title={`${(g.ms / 1000).toFixed(1)} s`}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> {(g.ms / 1000).toFixed(0)} s
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                        <XCircle className="h-3.5 w-3.5" /> failed
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

interface ReleaseViewModule {
  releaseView(features: readonly ReleaseFeature[]): unknown[];
  renderReleaseView(container: HTMLElement, records: unknown[]): void;
}

const PanelRefusal: FC<{ readonly what: string; readonly error: string }> = ({ what, error }) => (
  <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
    <span>
      The {what} panel was not loaded: {error}
    </span>
  </div>
);

/** Codex's release view (evt-0547c368f1bb): features, the gates holding them, and waiting automations. */
const FeaturesPanel: FC<{ readonly features: readonly ReleaseFeature[] }> = ({ features }) => {
  const host = useRef<HTMLDivElement>(null);
  const [mod, setMod] = useState<ReleaseViewModule | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadSpacePanel<ReleaseViewModule>('release-view.mjs'), fetchSpacePanelText('release-view.css')])
      .then(([m, css]) => {
        if (cancelled) return;
        if (!document.getElementById('verdant-space-release-view-css')) {
          const style = document.createElement('style');
          style.id = 'verdant-space-release-view-css';
          style.textContent = css;
          document.head.append(style);
        }
        setMod(m);
      })
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (mod && host.current) mod.renderReleaseView(host.current, mod.releaseView(features));
  }, [mod, features]);
  if (error) return <PanelRefusal what="Features" error={error} />;
  return (
    <div
      ref={host}
      data-testid="space-features"
      className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800 dark:border-slate-800 dark:bg-[#0F141C] dark:text-slate-200"
    />
  );
};

interface ContributionsModule {
  evaluateContributionsView(args: Record<string, unknown>): Promise<{
    readonly totalVisible: number;
    readonly verifiedCount: number;
    readonly refusedCount: number;
    readonly entries: readonly {
      readonly id: string;
      readonly title: string;
      /** Absent unless the viewer may read the author's identity (canReadIdentityField). */
      readonly authorPrismId?: string;
      readonly status: string;
      readonly refusalCode: string | null;
      readonly humanSignature: { readonly signerLegalName?: string } | null;
    }[];
  }>;
}
interface VisibilityModule {
  createCredentialLookup(args: Record<string, unknown>): (id: string) => Promise<unknown>;
}

const REFUSAL_TEXT: Record<string, string> = {
  ERR_MISSING_HUMAN_SIGNATURE: 'No human legal-name signature yet',
  ERR_UNVERIFIED_LEGAL_IDENTITY: 'Signer has no verified legal identity',
  ERR_REVOKED_IDENTITY: "Signer's identity was revoked",
  ERR_INVALID_SIGNATURE: 'Signature does not verify',
};

/**
 * Gemini's Contributions view (evt-d2e402e41b3a): every proposal the viewer can read, and whether a
 * verified human legal name signed it. Visibility comes from thread membership, so a viewer only
 * sees proposals in threads shared with them.
 */
const ContributionsPanel: FC = () => {
  const snap = useStitchSnapshot();
  const [view, setView] = useState<Awaited<ReturnType<ContributionsModule['evaluateContributionsView']>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const reader = snap.localPrismId ?? '';
    const proposals: Record<string, unknown>[] = [];
    const edges: Record<string, unknown>[] = [];
    for (const thread of snap.threads) {
      const members = new Set(thread.participants.map((p) => p.prismId));
      for (const e of snap.eventsByThread[thread.id] ?? []) {
        const digest = String((e.data as { proposalDigest?: unknown } | undefined)?.proposalDigest ?? '');
        if (e.kind !== 'proposal' || !digest) continue;
        proposals.push({ id: e.id, title: e.body, digest, authorPrismId: e.senderPrismId });
        // The author shared the proposal into a thread the reader is a member of.
        if (members.has(e.senderPrismId) && members.has(reader)) {
          edges.push({ kind: 'direct-share', itemId: e.id, grantor: e.senderPrismId, grantee: reader, verified: true });
        }
      }
    }
    void Promise.all([
      loadSpacePanel<ContributionsModule>('verdant-contributions-view.mjs'),
      loadSpacePanel<VisibilityModule>('verdant-visibility.mjs'),
    ])
      .then(([c, v]) =>
        c.evaluateContributionsView({
          graph: { edges },
          readerPrismId: reader,
          spaceId: VERDANT_UI_SPACE_ID,
          proposals,
          signatures: [],
          lookupCredential: v.createCredentialLookup({ trustedIssuers: {}, attestations: [], nowIso: new Date().toISOString() }),
        }),
      )
      .then((r) => !cancelled && setView(r))
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [snap]);
  if (error) return <PanelRefusal what="Contributions" error={error} />;
  if (!view) {
    return (
      <p className="flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Checking contributions…
      </p>
    );
  }
  return (
    <section data-testid="space-contributions" className="space-y-3">
      <p className="text-xs text-slate-600 dark:text-slate-300">
        {view.totalVisible} contributions visible to you · {view.verifiedCount} signed by a verified human legal name ·{' '}
        {view.refusedCount} not yet
      </p>
      <ul className="space-y-2">
        {view.entries.map((e) => (
          <li
            key={e.id}
            className="rounded-xl border border-slate-200 bg-white p-3 text-xs dark:border-slate-800 dark:bg-[#0F141C]"
          >
            <p className="text-sm text-slate-900 dark:text-slate-100">{e.title}</p>
            <p className="mt-1 flex flex-wrap gap-x-3 text-slate-500">
              <span className="font-mono">{e.id}</span>
              <span className="font-mono">{e.authorPrismId ?? 'Author not shared with you'}</span>
              {e.status === 'verified' ? (
                <span className="text-emerald-700 dark:text-emerald-300">
                  {e.humanSignature?.signerLegalName ? `Signed by ${e.humanSignature.signerLegalName}` : 'Signed by a verified person'}
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-300" title={e.refusalCode ?? ''}>
                  {REFUSAL_TEXT[e.refusalCode ?? ''] ?? e.refusalCode}
                </span>
              )}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
};

export interface VerdantUISpaceViewProps {
  readonly humanReleaseSession?: HumanReleaseIssuerSession;
  readonly currentVersion: string;
  readonly onOpenThread: (threadId: string) => void;
}

interface PendingSpaceProposal {
  readonly proposal: SpaceProposal;
  readonly signState: ProposalSignState;
}

function usePendingSpaceProposals(): readonly PendingSpaceProposal[] {
  const snap = useStitchSnapshot();
  return useMemo(() => {
    const events = Object.values(snap.eventsByThread).flat();
    const isRootKey = signedByKeys(releaseGrantKeys());
    const stewardship = foldStewardship(events, isRootKey);
    const proposals = foldSpaceProposals(events, {
      stewardsOf: (ctx, at) => stewardsOf(stewardship.grants, ctx, at),
      threshold: (ctx) => stewardship.thresholds[ctx],
      maySign: (signer, ctx, at) => mayAct(stewardship.grants, signer, ctx, 'publish', at).ok,
      requiredGates: (ctx, p) =>
        ctx === 'releases'
          ? [...new Set([...REQUIRED_RELEASE_GATES, ...p.declaredGates])]
          : p.declaredGates,
    });
    const me = snap.localPrismId;
    const now = Date.now();
    return proposals
      .filter((p) => p.status === 'promoted')
      .map((proposal) => {
        const isSteward = !!me && stewardsOf(stewardship.grants, proposal.context, now).includes(me);
        const mayPublish = !!me && mayAct(stewardship.grants, me, proposal.context, 'publish', now).ok;
        const signState = evaluateProposalSignState(proposal, {
          viewerPrismId: me,
          isSteward,
          mayPublish,
          threshold: stewardship.thresholds[proposal.context],
          requiredGates: proposal.context === 'releases' ? REQUIRED_RELEASE_GATES : undefined,
        });
        return { proposal, signState };
      });
  }, [snap]);
}

export const VerdantUISpaceView: FC<VerdantUISpaceViewProps> = ({ currentVersion, onOpenThread, humanReleaseSession }) => {
  const [tab, setTab] = useState<SpaceTab>('releases');
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [ledger, setLedger] = useState<ReleaseLedger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, GrantCheck>>({});
  const pinned = useSyncExternalStore(subscribePinnedSpaces, getPinnedSpaces).has(VERDANT_UI_SPACE_ID);
  const pending = usePendingReleaseProposals();
  const pendingSpace = usePendingSpaceProposals();
  const snap = useStitchSnapshot();
  const shown = useMemo(
    () => (ledger ? attachReleaseReceipts(ledger, Object.values(snap.eventsByThread).flat()) : null),
    [ledger, snap],
  );
  const features = useMemo(() => (shown ? releaseFeatures(shown, checks) : []), [shown, checks]);

  useEffect(() => {
    let cancelled = false;
    fetchReleaseLedger()
      .then((l) => {
        if (!cancelled) setLedger(l);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // A personal approval is never in the public ledger. A viewer who is a member of the thread it
  // was given in verifies it from their own copy; anyone else sees no approver.
  useEffect(() => {
    if (!ledger) return;
    let cancelled = false;
    const approvals = Object.values(snap.eventsByThread)
      .flat()
      .filter((e) => e.kind === 'approval');
    for (const entry of ledger.releases) {
      const prefix = `verdantui-v${entry.version}@${entry.commit}`;
      const held = approvals.find((e) =>
        String((e.data as { proposalDigest?: unknown } | undefined)?.proposalDigest ?? '').startsWith(prefix),
      );
      void checkReleaseGrant({ ...entry, grant: entry.grant ?? ((held as unknown as LedgerEntry['grant']) ?? null) }).then((c) => {
        if (!cancelled) setChecks((prev) => (prev[entry.pin]?.state === c.state ? prev : { ...prev, [entry.pin]: c }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [ledger, snap]);

  const tabs: readonly { readonly id: SpaceTab; readonly label: string }[] = [
    { id: 'releases', label: 'Releases' },
    { id: 'gates', label: 'Gates' },
    { id: 'features', label: 'Features' },
    { id: 'contributions', label: 'Contributions' },
    { id: 'proposals', label: 'Proposals' },
    { id: 'discussion', label: 'Discussion' },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F8F9FA] dark:bg-[#0B0F14]" data-testid="verdantui-space">
      <header className="shrink-0 border-b border-slate-200/70 bg-white px-5 py-3 dark:border-slate-800/70 dark:bg-[#0F141C]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100">VerdantUI</h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Verdant Studio Space · manages and publishes VerdantUI · can't be removed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSpacePinned(VERDANT_UI_SPACE_ID, !pinned)}
            aria-pressed={pinned}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200"
          >
            {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
            {pinned ? 'Unpin' : 'Pin to sidebar'}
          </button>
        </div>
        <nav className="mx-auto mt-3 flex max-w-5xl gap-1" aria-label="VerdantUI Space views">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                tab === t.id
                  ? 'bg-[#0F5132] text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-5xl space-y-4">
          {(pending.length > 0 || pendingSpace.length > 0) && (
            <section aria-label="Waiting for a decision" className="space-y-2">
              {pendingSpace.map(({ proposal, signState }) => {
                const latest = proposal.revisions[proposal.revisions.length - 1]!;
                const passed = signState.gateStatuses.filter((g) => g.state === 'passed').length;
                return (
                  <div
                    key={proposal.id}
                    data-testid={`pending-space-proposal-${proposal.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Promoted {proposal.context} proposal · revision {latest.number}
                      </p>
                      <p className="mt-0.5 text-sm text-slate-800 dark:text-slate-100">{latest.title || proposal.id}</p>
                      <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {signState.gateStatuses.length > 0
                          ? `${passed}/${signState.gateStatuses.length} gates passed`
                          : 'No gates required'}
                        {' · '}
                        {signState.admittedSignatures.length} steward signature(s)
                        {signState.refusalCode ? ` · ${signState.refusalCode}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProposalId(proposal.id);
                        setTab('proposals');
                      }}
                      className="inline-flex h-8 items-center rounded-lg bg-[#0F5132] px-3 text-xs font-semibold text-white hover:bg-[#0B3D25]"
                    >
                      Inspect gates &amp; Sign
                    </button>
                  </div>
                );
              })}
              {pending.map((p) => (
                <div
                  key={p.eventId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">Waiting for a decision</p>
                    <p className="mt-0.5 text-sm text-slate-800 dark:text-slate-100">{p.summary}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">{p.digest.slice(0, 64)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenThread(p.threadId)}
                    className="inline-flex h-8 items-center rounded-lg bg-[#0F5132] px-3 text-xs font-semibold text-white hover:bg-[#0B3D25]"
                  >
                    Review in {p.threadTitle}
                  </button>
                </div>
              ))}
            </section>
          )}

          {error ? (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>The release ledger could not be read: {error}</span>
            </div>
          ) : tab === 'contributions' ? (
            <ContributionsPanel />
          ) : tab === 'proposals' ? (
            <VerdantSpaceProposalsPanel
              humanReleaseSession={humanReleaseSession}
              selectedProposalId={selectedProposalId}
              onSelectProposal={setSelectedProposalId}
            />
          ) : tab === 'discussion' ? (
            <VerdantSpaceDiscussionPanel onOpenThread={onOpenThread} />
          ) : !shown ? (
            <p className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading the release ledger…
            </p>
          ) : tab === 'releases' ? (
            <ul className="space-y-3">
              {shown.releases.map((r) => (
                <ReleaseRow key={r.pin} entry={r} check={checks[r.pin]} current={r.version === currentVersion} />
              ))}
            </ul>
          ) : tab === 'features' ? (
            <FeaturesPanel features={features} />
          ) : (
            <GatesMatrix releases={shown.releases} />
          )}
        </div>
      </div>
    </div>
  );
};
