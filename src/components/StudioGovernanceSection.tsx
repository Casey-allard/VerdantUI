/**
 * In-App Studio Approval, Creators, and Coordination Panel (`src/components/StudioGovernanceSection.tsx`)
 *
 * Strictly plain-language (`VUI-UX-JARGON-01`): lets the maintainer review and approve/decline
 * pending Studio updates (new MediaType creators or app compositions), inspect active themes
 * and revisions, read helper coordination notes, and open the locally hosted Verdant Studio
 * unpacked from local custody shards.
 */

import { useCallback, useEffect, useState, type FC } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, Sparkles, XCircle } from 'lucide-react';

interface StudioGeneratorSummary {
  readonly mediaType: string;
  readonly version: string;
  readonly title: string;
  readonly description: string;
  readonly builtIn: boolean;
}

interface StudioProposalSummary {
  readonly id: string;
  readonly digest: string;
  readonly kind: 'generator' | 'composition';
  readonly title: string;
  readonly summary: string;
  readonly proposer: string;
  readonly status: 'pending' | 'granted' | 'rejected';
  readonly createdAt: string;
  readonly decidedAt?: string;
}

interface StudioCoordinationSummary {
  readonly id: string;
  readonly at: string;
  readonly from: string;
  readonly body: string;
}

export interface StudioComposedPayload {
  readonly version: number;
  readonly updatedAt: string;
  readonly kernelKappa: string;
  readonly designTokens: {
    readonly themeName: string;
    readonly cssVars: Readonly<Record<string, string>>;
  } | null;
  readonly surface: {
    readonly title: string;
    readonly subtitle: string;
    readonly actions: readonly string[];
  } | null;
}

interface StudioStateResponse {
  readonly ok: boolean;
  readonly maintainerPrismId: string;
  readonly generators: readonly StudioGeneratorSummary[];
  readonly proposals: readonly StudioProposalSummary[];
  readonly pendingProposals: readonly StudioProposalSummary[];
  readonly prismsCount: number;
  readonly composition: StudioComposedPayload | null;
  readonly kernelCatalog: {
    readonly genesis: string | null;
    readonly head: string | null;
    readonly depth: number;
  };
  readonly coordination: readonly StudioCoordinationSummary[];
  readonly engineMount?: {
    readonly mounted: boolean;
    readonly version?: string;
    readonly defaultUrl?: string;
    readonly fileCount?: number;
  };
}

export function applyComposedDesignTokens(composition: StudioComposedPayload | null): void {
  if (!composition?.designTokens?.cssVars || typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(composition.designTokens.cssVars)) {
    if (name.startsWith('--') && typeof value === 'string') {
      root.style.setProperty(name, value);
    }
  }
  root.dataset.verdantTheme = composition.designTokens.themeName;
  root.dataset.verdantRevision = String(composition.version);
}

export const StudioGovernanceSection: FC = () => {
  const [state, setState] = useState<StudioStateResponse | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    try {
      const res = await fetch('/_verdant/studio/state', { cache: 'no-store' });
      if (!res.ok) {
        setUnavailable(true);
        return;
      }
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('application/json')) {
        setUnavailable(true);
        return;
      }
      const data = (await res.json()) as StudioStateResponse;
      if (!data.ok) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      setState(data);
      applyComposedDesignTokens(data.composition);
    } catch {
      setUnavailable(true);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleDecision = async (proposalId: string, decision: 'grant' | 'reject') => {
    if (!state) return;
    setBusyId(proposalId);
    setStatusMessage(null);
    try {
      const nonce = `ui-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
      const res = await fetch('/_verdant/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'studio_decide_proposal',
          agent: state.maintainerPrismId,
          maintainer: state.maintainerPrismId,
          audience: 'verdant-ui',
          nonce,
          issuedMs: Date.now(),
          arguments: {
            proposalId,
            decision,
            note: decision === 'grant' ? 'Approved in VerdantUI' : 'Declined in VerdantUI',
          },
        }),
      });
      const result = (await res.json()) as {
        content?: Array<{ text?: string }>;
        isError?: boolean;
      };
      const text = result.content?.[0]?.text ?? '';
      if (result.isError) {
        setStatusMessage(text || 'Could not update this proposal.');
      } else {
        setStatusMessage(decision === 'grant' ? 'Update approved and applied.' : 'Update declined.');
        await loadState();
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setBusyId(null);
    }
  };

  if (unavailable || !state) {
    return (
      <section className="space-y-2.5" data-testid="studio-governance-section">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Studio &amp; Approvals
        </h3>
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-xs text-slate-600 shadow-xs dark:border-slate-800 dark:bg-[#0F141C] dark:text-slate-300">
          Start your local Verdant host to review updates, approve new creators, and open the local Studio.
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-3" data-testid="studio-governance-section">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Studio &amp; Approvals
        </h3>
        <button
          type="button"
          onClick={() => void loadState()}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          <RefreshCw className="h-3 w-3" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Overview & Local Studio Link */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Verdant Studio Connection
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {state.generators.length} creators ready · {state.pendingProposals.length} pending approval
              {state.composition
                ? ` · Revision ${state.composition.version}${state.composition.designTokens ? ` (${state.composition.designTokens.themeName})` : ''}`
                : ''}
            </div>
          </div>
          {state.engineMount?.mounted && state.engineMount.defaultUrl && (
            <a
              href={state.engineMount.defaultUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="open-local-studio-link"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Open local Studio</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {statusMessage && (
          <div
            role="status"
            data-testid="studio-approval-status"
            className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
          >
            {statusMessage}
          </div>
        )}
      </div>

      {/* Pending Approvals */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Pending Approvals ({state.pendingProposals.length})
        </div>
        {state.pendingProposals.length === 0 ? (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Everything is up to date. New creator and design updates will appear here for your approval.
          </p>
        ) : (
          <div className="mt-2.5 space-y-2.5">
            {state.pendingProposals.map((proposal) => (
              <div
                key={proposal.id}
                data-testid={`proposal-card-${proposal.id}`}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700/80 dark:bg-[#141B26]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {proposal.title}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                      {proposal.summary}
                    </p>
                    <div className="mt-1 font-mono text-[11px] text-slate-400">
                      {proposal.kind === 'generator' ? 'New creator' : 'App update'} · {proposal.digest.slice(0, 20)}…
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === proposal.id}
                      data-testid={`approve-proposal-${proposal.id}`}
                      onClick={() => void handleDecision(proposal.id, 'grant')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === proposal.id}
                      data-testid={`decline-proposal-${proposal.id}`}
                      onClick={() => void handleDecision(proposal.id, 'reject')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-[#0F141C] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Available Creators */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Available Creators ({state.generators.length})
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {state.generators.map((g) => (
            <span
              key={g.mediaType}
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                g.builtIn
                  ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
              }`}
            >
              {g.title}
            </span>
          ))}
        </div>
      </div>

      {/* Recent Coordination Notes */}
      {state.coordination.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Recent Notes ({state.coordination.length})
          </div>
          <ul className="mt-2 space-y-1.5">
            {state.coordination.slice(-5).map((note) => (
              <li
                key={note.id}
                className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:bg-[#141B26] dark:text-slate-200"
              >
                {note.body}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
