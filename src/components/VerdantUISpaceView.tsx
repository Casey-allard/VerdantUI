/**
 * The VerdantUI Space (`src/components/VerdantUISpaceView.tsx`): where VerdantUI is managed and
 * published. Releases shows every release with its verified human-signed grant and where it went
 * live; Gates shows what each release gate said for each release. Proposals waiting for a decision
 * appear only from threads the viewer is a member of.
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type FC } from 'react';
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
import {
  VERDANT_UI_SPACE_ID,
  checkReleaseGrant,
  fetchReleaseLedger,
  getPinnedSpaces,
  setSpacePinned,
  subscribePinnedSpaces,
  summarizeTargets,
  type GrantCheck,
  type LedgerEntry,
  type ReleaseLedger,
} from '../engine/verdantUiProgram';

type SpaceTab = 'releases' | 'gates';

interface PendingProposal {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly eventId: string;
  readonly summary: string;
  readonly digest: string;
  readonly at: string;
}

function usePendingReleaseProposals(): readonly PendingProposal[] {
  const client = getVerdantStitchSyncClient();
  const snap = useSyncExternalStore(
    (cb) => client.subscribe(cb),
    () => client.getSnapshot(),
  );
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
        <CircleDashed className="h-3 w-3" /> No grant recorded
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
            {t.pending ? 'being published' : t.live.length ? t.live.join(', ') : 'nowhere yet'}
          </dd>
        </div>
        {t.degraded.map((d) => (
          <div key={d.target} className="flex gap-2 sm:col-span-2">
            <dt className="w-20 shrink-0 text-amber-700 dark:text-amber-300">Not live</dt>
            <dd className="text-amber-800 dark:text-amber-200">
              {d.target}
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

export interface VerdantUISpaceViewProps {
  readonly currentVersion: string;
  readonly onOpenThread: (threadId: string) => void;
}

export const VerdantUISpaceView: FC<VerdantUISpaceViewProps> = ({ currentVersion, onOpenThread }) => {
  const [tab, setTab] = useState<SpaceTab>('releases');
  const [ledger, setLedger] = useState<ReleaseLedger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, GrantCheck>>({});
  const pinned = useSyncExternalStore(subscribePinnedSpaces, getPinnedSpaces).has(VERDANT_UI_SPACE_ID);
  const pending = usePendingReleaseProposals();

  useEffect(() => {
    let cancelled = false;
    fetchReleaseLedger()
      .then((l) => {
        if (cancelled) return;
        setLedger(l);
        for (const entry of l.releases) {
          void checkReleaseGrant(entry).then((c) => {
            if (!cancelled) setChecks((prev) => ({ ...prev, [entry.pin]: c }));
          });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const tabs: readonly { readonly id: SpaceTab; readonly label: string }[] = [
    { id: 'releases', label: 'Releases' },
    { id: 'gates', label: 'Gates' },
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
          {pending.length > 0 && (
            <section aria-label="Waiting for a decision" className="space-y-2">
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
          ) : !ledger ? (
            <p className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading the release ledger…
            </p>
          ) : tab === 'releases' ? (
            <ul className="space-y-3">
              {ledger.releases.map((r) => (
                <ReleaseRow key={r.pin} entry={r} check={checks[r.pin]} current={r.version === currentVersion} />
              ))}
            </ul>
          ) : (
            <GatesMatrix releases={ledger.releases} />
          )}
        </div>
      </div>
    </div>
  );
};
