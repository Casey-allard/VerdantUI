/**
 * In-App Real-Time Studio Conversation, Approvals, and Creators Panel
 * (`src/components/StudioGovernanceSection.tsx`)
 *
 * Strictly plain-language (`VUI-UX-JARGON-01`): subscribes to `VerdantLiveChannel`
 * (`DEC-024`) so approvals, creators, themes, and two-way messages update in real time
 * across all parts of VerdantUI without reloading.
 */

import { useState, useSyncExternalStore, type FC, type FormEvent } from 'react';
import { CheckCircle2, ExternalLink, Link2, RefreshCw, Send, Sparkles, XCircle } from 'lucide-react';
import { getVerdantLiveChannel } from '../engine/verdantLiveChannel';
import { getVerdantStitchSyncClient } from '../engine/verdantStitchSync';

export const StudioGovernanceSection: FC = () => {
  const liveChannel = getVerdantLiveChannel();
  const snap = useSyncExternalStore(liveChannel.subscribe, liveChannel.getSnapshot);
  const stitchClient = getVerdantStitchSyncClient();
  const stitchSnap = useSyncExternalStore(stitchClient.subscribe, stitchClient.getSnapshot);
  const state = snap.state;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [draftMessage, setDraftMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [streamHandle, setStreamHandle] = useState(stitchSnap.config?.handle ?? 'afflom');
  const [streamTopic, setStreamTopic] = useState(stitchSnap.config?.syncTopic ?? '');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [stitchDraft, setStitchDraft] = useState('');

  const handleConnectStream = async (e: FormEvent) => {
    e.preventDefault();
    const raw = streamTopic.trim();
    if (!raw) return;
    let syncTopic = raw;
    let handle = streamHandle.trim() || 'afflom';
    // Accept either a raw sync code or pasted discovery JSON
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

  const selectedThread =
    stitchSnap.threads.find((t) => t.id === activeThreadId) ?? stitchSnap.threads[0] ?? null;
  const selectedEvents = selectedThread ? stitchSnap.eventsByThread[selectedThread.id] ?? [] : [];

  const handleSendStitchMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedThread || !stitchDraft.trim()) return;
    const res = await stitchClient.sendEvent({
      threadId: selectedThread.id,
      kind: 'message',
      body: stitchDraft.trim(),
    });
    if (res.ok) setStitchDraft('');
    else setStatusMessage(res.error ?? 'Could not send message.');
  };

  const handleApproveStitchProposal = async (threadId: string, proposalDigest: string, decision: 'grant' | 'reject') => {
    await stitchClient.sendEvent({
      threadId,
      kind: 'approval',
      body: decision === 'grant' ? 'Approved in browser' : 'Declined in browser',
      data: { proposalDigest, decision },
    });
  };

  const identityStreamCard = (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            Identity Stream &amp; Live Threads
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {stitchSnap.connected && stitchSnap.config
              ? `Synced on GitHub (${stitchSnap.config.handle}) · ${stitchSnap.peers.length} linked device(s) · ${stitchSnap.threads.length} thread(s)`
              : 'Connect your GitHub identity stream to sync threads and approve updates live from any browser.'}
          </div>
        </div>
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

      {!stitchSnap.connected ? (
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
      ) : (
        <div className="mt-3 space-y-2.5">
          {stitchSnap.threads.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {stitchSnap.threads.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveThreadId(t.id)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    selectedThread?.id === t.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  {t.title} ({t.cardinality})
                </button>
              ))}
            </div>
          )}

          {selectedThread && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-[#141B26]">
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {selectedEvents.map((ev) => {
                  const isHuman = ev.senderKind === 'human';
                  const propDigest = typeof ev.data?.proposalDigest === 'string' ? ev.data.proposalDigest : null;
                  const alreadyDecided =
                    propDigest !== null &&
                    selectedEvents.some(
                      (other) =>
                        (other.kind === 'approval' || other.kind === 'frame-update') &&
                        other.data?.proposalDigest === propDigest,
                    );
                  return (
                    <div
                      key={ev.id}
                      className={`rounded-lg px-2.5 py-2 text-xs ${
                        isHuman
                          ? 'ml-6 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100'
                          : 'mr-6 bg-white text-slate-800 dark:bg-[#0F141C] dark:text-slate-200'
                      }`}
                    >
                      <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-60">
                        {isHuman ? 'You' : 'Helper'} · {ev.kind}
                      </div>
                      <div>{ev.body}</div>
                      {ev.kind === 'proposal' && propDigest && !alreadyDecided && (
                        <div className="mt-2 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleApproveStitchProposal(selectedThread.id, propDigest, 'grant')}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleApproveStitchProposal(selectedThread.id, propDigest, 'reject')}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-[#0F141C] dark:text-slate-200"
                          >
                            <XCircle className="h-3 w-3" />
                            <span>Decline</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <form onSubmit={(e) => void handleSendStitchMessage(e)} className="flex items-center gap-2">
                <input
                  id="stitch-thread-reply"
                  name="stitch-thread-reply"
                  type="text"
                  value={stitchDraft}
                  onChange={(e) => setStitchDraft(e.target.value)}
                  placeholder="Reply in live thread…"
                  aria-label="Reply in live thread"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#0F141C] dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={!stitchDraft.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className="h-3 w-3" />
                  <span>Send</span>
                </button>
              </form>
            </div>
          )}
        </div>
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

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    const text = draftMessage.trim();
    if (!text || sending) return;
    setSending(true);
    setStatusMessage(null);
    const res = await liveChannel.sendMessage(text);
    if (!res.ok) {
      setStatusMessage(res.error || 'Could not send message.');
    } else {
      setDraftMessage('');
    }
    setSending(false);
  };

  if (!state) {
    return (
      <section className="space-y-2.5" data-testid="studio-governance-section">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Studio &amp; Approvals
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
            Studio &amp; Approvals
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

      {/* Identity Stream & Live Threads */}
      {identityStreamCard}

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

      {/* Real-Time Conversation Inside Verdant */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Live Conversation ({state.coordination.length})
        </div>
        <div
          data-testid="studio-live-messages"
          className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1"
        >
          {state.coordination.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Send a message below to communicate directly inside Verdant in real time.
            </p>
          ) : (
            state.coordination.slice(-15).map((note) => {
              const isYou = note.from === state.maintainerPrismId;
              return (
                <div
                  key={note.id}
                  className={`rounded-xl px-3 py-2 text-xs ${
                    isYou
                      ? 'ml-6 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100'
                      : 'mr-6 bg-slate-50 text-slate-700 dark:bg-[#141B26] dark:text-slate-200'
                  }`}
                >
                  <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-65">
                    {isYou ? 'You' : 'Studio Helper'}
                  </div>
                  <div>{note.body}</div>
                </div>
              );
            })
          )}
        </div>
        <form onSubmit={(e) => void handleSendMessage(e)} className="mt-2.5 flex items-center gap-2">
          <input
            id="verdant-live-chat-input"
            name="verdant-live-chat"
            type="text"
            value={draftMessage}
            onChange={(e) => setDraftMessage(e.target.value)}
            placeholder="Message your Studio helper in real time…"
            aria-label="Message your Studio helper in real time"
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={sending || !draftMessage.trim()}
            data-testid="studio-send-message-btn"
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Send</span>
          </button>
        </form>
      </div>

      {/* Pending Approvals */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Pending Approvals ({state.pendingProposals.length})
        </div>
        {state.pendingProposals.length === 0 ? (
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Everything is up to date. New creator and design updates appear here automatically in real time.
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
    </section>
  );
};
