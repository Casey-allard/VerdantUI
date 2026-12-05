import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import type { VerdantStitchSyncClient } from '../engine/verdantStitchSync';

export function RoomPushControl({
  client,
  threadId,
  members,
}: {
  client: VerdantStitchSyncClient;
  threadId: string;
  members: readonly { prismId: string; name: string }[];
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const status = client.roomPushStatus(threadId);
  useEffect(() => {
    void client.resumeRoomPush(threadId);
  }, [client, threadId]);
  const change = async (disable: boolean) => {
    setBusy(true);
    setError('');
    try {
      if (disable) await client.disableRoomPush(threadId);
      else await client.enableRoomPush(threadId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update room push');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Room push delivery"
        onClick={() => setOpen(!open)}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2 text-xs dark:border-slate-700"
      >
        <Bell className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Room push</span>
      </button>
      {open && (
        <section
          aria-label="Room push delivery settings"
          className="absolute right-0 z-30 mt-2 max-h-80 w-72 overflow-auto rounded-lg border bg-white p-3 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          <p>
            {status.enabled
              ? 'Room push is enabled on this browser.'
              : 'Receive room messages through this browser’s push service.'}
          </p>
          {status.error || error ? (
            <p role="alert" className="mt-2 text-red-700">
              {error || status.error}
            </p>
          ) : null}
          {status.peers.length > 0 && (
            <ul className="my-2 space-y-1">
              {status.peers.map((p) => (
                <li key={p.member}>
                  <strong>{members.find((m) => m.prismId === p.member)?.name ?? p.member}</strong> ·{' '}
                  {p.status}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex gap-3">
            <button
              type="button"
              disabled={busy || status.pending}
              onClick={() => void change(false)}
              className="rounded bg-emerald-700 px-2 py-1 text-white disabled:opacity-60"
            >
              {busy || status.pending
                ? 'Checking…'
                : status.enabled
                  ? 'Check connections'
                  : 'Enable room push'}
            </button>
            {status.enabled && (
              <button type="button" disabled={busy} onClick={() => void change(true)}>
                Turn off
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
