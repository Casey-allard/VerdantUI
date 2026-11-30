/**
 * Discussion inside the VerdantUI Space: the Space's own threads (placed here by their signed
 * Space events) are read and answered in the Space, not in the general thread list.
 */
import { useMemo, useState, useSyncExternalStore, type FC } from 'react';
import { Send } from 'lucide-react';
import { getVerdantStitchSyncClient } from '../engine/verdantStitchSync';
import { VERDANT_UI_SPACE, spaceOfThreadEvents } from '../engine/verdantSpaceProposals';

export const VerdantSpaceDiscussionPanel: FC<{ readonly onOpenThread: (threadId: string) => void }> = ({ onOpenThread }) => {
  const client = getVerdantStitchSyncClient();
  const snap = useSyncExternalStore((cb) => client.subscribe(cb), () => client.getSnapshot());
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const spaceThreads = useMemo(
    () =>
      snap.threads.filter(
        (t) =>
          (snap.threadSpaceMap[t.id] ?? spaceOfThreadEvents(snap.eventsByThread[t.id] ?? [], t.participants.map((p) => p.prismId))) ===
          VERDANT_UI_SPACE,
      ),
    [snap],
  );

  if (spaceThreads.length === 0) {
    return <p className="text-sm text-slate-500">This Space has no discussion you are a member of yet.</p>;
  }

  return (
    <div className="space-y-4">
      {spaceThreads.map((t) => {
        const messages = (snap.eventsByThread[t.id] ?? []).filter((e) => e.kind === 'message').slice(-30);
        const text = draft[t.id] ?? '';
        return (
          <section key={t.id} aria-label={t.title} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F141C]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.title}</h2>
              <button type="button" onClick={() => onOpenThread(t.id)} className="text-[11px] text-slate-500 underline">
                Open full conversation
              </button>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">{t.participants.length} members · visible only to them</p>
            <ol className="mt-3 space-y-2">
              {messages.length === 0 ? (
                <li className="text-xs text-slate-500">No messages yet. Each proposal also has its own discussion under Proposals.</li>
              ) : (
                messages.map((m) => (
                  <li key={m.id} className="text-xs text-slate-800 dark:text-slate-100">
                    <span className="font-semibold">{m.senderPrismId === snap.localPrismId ? 'You' : m.senderPrismId}</span>{' '}
                    <span className="text-slate-500">{new Date(m.at).toLocaleString()}</span>
                    {typeof (m.data as { proposalId?: unknown } | undefined)?.proposalId === 'string' && (
                      <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        on {(m.data as { proposalId: string }).proposalId}
                      </span>
                    )}
                    <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>
                  </li>
                ))
              )}
            </ol>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!text.trim()) return;
                setBusy(true);
                void client.sendEvent({ threadId: t.id, kind: 'message', body: text }).then((res) => {
                  setBusy(false);
                  if (res.ok) setDraft((d) => ({ ...d, [t.id]: '' }));
                  setNote(res.ok ? null : `Not sent: ${res.error ?? 'unknown error'}`);
                });
              }}
            >
              <input
                aria-label={`Message ${t.title}`}
                value={text}
                onChange={(e) => setDraft((d) => ({ ...d, [t.id]: e.target.value }))}
                className="h-8 flex-1 rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-slate-600 dark:bg-[#141B26]"
              />
              <button type="submit" disabled={busy || !text.trim()} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0F5132] px-3 text-xs font-semibold text-white disabled:opacity-50">
                <Send className="h-3.5 w-3.5" /> Send
              </button>
            </form>
          </section>
        );
      })}
      {note && <p className="text-xs text-rose-700">{note}</p>}
    </div>
  );
};
