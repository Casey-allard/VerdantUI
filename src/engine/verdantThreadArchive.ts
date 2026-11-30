/**
 * Archiving thread events that were published unencrypted during bootstrapping. A participant
 * signs a frame-update naming the event IDs; every member's view then leaves those events out by
 * default, including copies that arrive later, while the events stay in each member's own store.
 */
export const THREAD_ARCHIVE_SCHEMA = 'verdant/thread-archive/1';

export interface ArchivableEvent {
  readonly id: string;
  readonly kind: string;
  readonly senderPrismId: string;
  readonly data?: unknown;
}

export function isThreadArchiveEvent(ev: ArchivableEvent): boolean {
  return ev.kind === 'frame-update' && (ev.data as { schema?: unknown } | undefined)?.schema === THREAD_ARCHIVE_SCHEMA;
}

/** Event IDs archived by any current participant of the thread. Archive markers never archive each other. */
export function archivedEventIds(
  events: readonly ArchivableEvent[],
  participantPrismIds: readonly string[],
): ReadonlySet<string> {
  const members = new Set(participantPrismIds);
  const markers = new Set(events.filter(isThreadArchiveEvent).map((e) => e.id));
  const out = new Set<string>();
  for (const ev of events) {
    if (!isThreadArchiveEvent(ev) || !members.has(ev.senderPrismId)) continue;
    const ids = (ev.data as { eventIds?: unknown }).eventIds;
    if (!Array.isArray(ids)) continue;
    for (const id of ids) if (typeof id === 'string' && !markers.has(id)) out.add(id);
  }
  return out;
}
