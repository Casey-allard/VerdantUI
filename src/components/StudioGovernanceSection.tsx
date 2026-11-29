/**
 * Identity Streams & Studio Configuration (`src/components/StudioGovernanceSection.tsx`)
 *
 * Strictly configuration-only (`DEC-025`): all threads, messages, and inline
 * approvals live in the primary Messaging Platform (`MessagingWorkspace.tsx`).
 * Settings holds only Identity Stream pairing (e.g. GitHub) and local Studio
 * connection controls.
 *
 * Strictly plain-language (`VUI-UX-JARGON-01`).
 */

import { useState, useSyncExternalStore, type FC, type FormEvent } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { getVerdantLiveChannel } from '../engine/verdantLiveChannel';
import { getVerdantStitchSyncClient } from '../engine/verdantStitchSync';

interface StudioGovernanceSectionProps {
  readonly onOpenMessages?: () => void;
}

export const StudioGovernanceSection: FC<StudioGovernanceSectionProps> = ({
  onOpenMessages,
}) => {
  const liveChannel = getVerdantLiveChannel();
  const snap = useSyncExternalStore(liveChannel.subscribe, liveChannel.getSnapshot);
  const stitchClient = getVerdantStitchSyncClient();
  const stitchSnap = useSyncExternalStore(stitchClient.subscribe, stitchClient.getSnapshot);
  const state = snap.state;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [streamHandle, setStreamHandle] = useState(stitchSnap.config?.handle ?? 'afflom');
  const [streamTopic, setStreamTopic] = useState(stitchSnap.config?.syncTopic ?? '');

  const handleConnectStream = async (e: FormEvent) => {
    e.preventDefault();
    const raw = streamTopic.trim();
    if (!raw) return;
    let syncTopic = raw;
    let handle = streamHandle.trim() || 'afflom';
    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as { syncTopic?: string; handle?: string };
        if (parsed.syncTopic) syncTopic = parsed.syncTopic;
        if (parsed.handle) handle = parsed.handle;
      } catch {
        // Use raw value
      }
    }
    await stitchClient.connect({
      provider: 'github',
      handle,
      syncTopic,
      relayUrl: 'https://ntfy.sh',
    });
  };

  const identityStreamCard = (
    <div
      data-testid="identity-stream-settings-card"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            GitHub Identity Stream
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {stitchSnap.connected && stitchSnap.config
              ? `Synced as ${stitchSnap.config.handle} · ${stitchSnap.peers.length} linked device(s) · ${stitchSnap.threads.length} synced thread(s) in Messages`
              : 'Connect your GitHub identity stream to sync contacts and threads across your devices.'}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {stitchSnap.connected && onOpenMessages && (
            <button
              type="button"
              onClick={onOpenMessages}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0F5132] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0B3D25]"
            >
              <MessageSquare className="h-3 w-3" />
              <span>Open Messages</span>
            </button>
          )}
          {stitchSnap.connected && (
            <button
              type="button"
              onClick={() => stitchClient.disconnect()}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Disconnect
            </button>
          )}
        </div>
      </div>

      {!stitchSnap.connected && (
        <form onSubmit={(e) => void handleConnectStream(e)} className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <input
              id="identity-stream-handle"
              name="identity-stream-handle"
              type="text"
              value={streamHandle}
              onChange={(e) => setStreamHandle(e.target.value)}
              placeholder="GitHub handle (e.g. afflom)"
              aria-label="GitHub handle"
              className="w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-100"
            />
            <input
              id="identity-stream-topic"
              name="identity-stream-topic"
              type="text"
              value={streamTopic}
              onChange={(e) => setStreamTopic(e.target.value)}
              placeholder="Paste sync code or discovery JSON"
              aria-label="Sync code or discovery JSON"
              className="min-w-48 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Connect Stream</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );

  const handleDecision = async (proposalId: string, decision: 'grant' | 'reject') => {
    setBusyId(proposalId);
    setStatusMessage(null);
    const res = await liveChannel.decideProposal(proposalId, decision);
    if (!res.ok) {
      setStatusMessage(res.error || 'Could not update this proposal.');
    } else {
      setStatusMessage(decision === 'grant' ? 'Update approved and applied.' : 'Update declined.');
    }
    setBusyId(null);
  };

  if (!state) {
    return (
      <section className="space-y-2.5" data-testid="studio-governance-section">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Identity Streams
        </h3>
        {identityStreamCard}
      </section>
    );
  }

  const isLive = snap.connection === 'live' || snap.connection === 'frame';

  return (
    <section className="space-y-3" data-testid="studio-governance-section">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Identity Streams &amp; Studio
          </h3>
          <span
            data-testid="studio-live-status"
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              isLive
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${isLive ? 'bg-emerald-500' : 'bg-slate-400'}`}
              aria-hidden="true"
            />
            {snap.frameHosted && isLive ? 'Frame Live' : isLive ? 'Live' : 'Reconnecting'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {!snap.frameHosted && (
            <a
              href="./frame/"
              className="rounded-lg px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            >
              Open Live Frame
            </a>
          )}
          <button
            type="button"
            onClick={() => void liveChannel.refresh()}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {identityStreamCard}

      {/* Local Studio Connection */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Local Studio Host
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

      {/* Local Host Pending Approvals (when connected to local studio host) */}
      {state.pendingProposals.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Local Host Approvals ({state.pendingProposals.length})
          </div>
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
        </div>
      )}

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
    </section>
  );
};
