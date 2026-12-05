import { useState, useSyncExternalStore } from 'react';
import { getVerdantStitchSyncClient, type StitchHeldDraft } from '../engine/verdantStitchSync';

export function heldDraftDeliveryStatus(draft: StitchHeldDraft, nameOf: (prismId: string) => string): string {
  if (draft.needsReview) {
    return 'The members changed after you pressed Send. Review who will receive it before it goes out.';
  }
  if (draft.waitingFor.length > 0) {
    return `Waiting for a current key from ${draft.waitingFor.map(nameOf).join(', ')}. ${draft.sentToOthers ? 'They' : 'It'} will be reached on their own once the key arrives.`;
  }
  if (draft.publicationState === 'unknown') return 'Checking whether the mailbox update was published.';
  if (draft.publicationState === 'committed') return 'Published. Waiting for delivery confirmation.';
  if (draft.threadAvailable === false) return 'Waiting for this device to receive the conversation.';
  return 'Queued for delivery.';
}

/**
 * Drafts held on this device for one conversation: what is waiting, for whom, and the audience
 * frozen when Send was pressed. Nothing is sent to a changed roster without review.
 */
export function HeldDraftsNotice(props: {
  readonly threadId: string;
  readonly nameOf: (prismId: string) => string;
  readonly onRemoveMember?: (prismId: string) => void;
}) {
  const client = getVerdantStitchSyncClient();
  const snap = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [busy, setBusy] = useState<string | null>(null);
  const drafts: readonly StitchHeldDraft[] = (snap.heldDrafts ?? []).filter((d) => d.threadId === props.threadId);
  if (drafts.length === 0) return null;
  return (
    <div className="mb-2 space-y-2" data-testid="held-drafts">
      {drafts.map((d) => (
        <div
          key={d.heldId}
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <div className="font-semibold">
            {d.sentToOthers
              ? d.kind === 'message'
                ? 'Sent to everyone else; one or more members still to reach'
                : 'Membership change sent; one or more members still to reach'
              : d.kind === 'message'
                ? 'Message held on this device'
                : 'Membership change held on this device'}
          </div>
          {d.preview && <div className="mt-0.5 line-clamp-2 italic">“{d.preview}”</div>}
          <div className="mt-1">{heldDraftDeliveryStatus(d, props.nameOf)}</div>
          <div className="mt-1 text-[11px] opacity-80">For: {d.audience.map(props.nameOf).join(', ')}</div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {d.needsReview && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy(d.heldId);
                  try {
                    await client.approveHeldDraft(d.heldId);
                  } finally {
                    setBusy(null);
                  }
                }}
                className="rounded border border-amber-400 bg-white px-2 py-0.5 font-medium hover:bg-amber-100 dark:bg-transparent"
              >
                Send to current members
              </button>
            )}
            {!d.needsReview &&
              props.onRemoveMember &&
              d.waitingFor.map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => props.onRemoveMember?.(pid)}
                  className="rounded border border-amber-400 bg-white px-2 py-0.5 font-medium hover:bg-amber-100 dark:bg-transparent"
                  title="Use this if their key will never arrive, for example a retired identity"
                >
                  Remove {props.nameOf(pid)} from conversation
                </button>
              ))}
            <button
              type="button"
              disabled={d.deliveryInProgress}
              onClick={() => client.cancelHeldDraft(d.heldId)}
              className="rounded border border-amber-400 px-2 py-0.5 font-medium hover:bg-amber-100"
            >
              {d.sentToOthers ? 'Stop waiting' : 'Cancel draft'}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
