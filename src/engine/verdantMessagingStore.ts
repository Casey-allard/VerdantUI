/**
 * Unified Verdant Messaging Store (`src/engine/verdantMessagingStore.ts`)
 *
 * Implements VerdantUI's primary modern messaging platform (`DEC-025`):
 *   - Supports every party topology:
 *       * `1-way` (single participant — private notes to self)
 *       * `2-way` (dyadic 1:1 — human-to-human, human-to-machine, machine-to-machine)
 *       * `n-way` (multi-party 3+ — RFC 9420 MLS epoch group threads)
 *   - Supports every actor matrix: Human-to-Human (`H2H`), Machine-to-Human (`H2M`),
 *     and Machine-to-Machine (`M2M`).
 *   - Treats the VerdantUI local AI assistant AND linked Stitch/MCP agents as first-class
 *     **Contacts** that can be added to or removed from any thread at any time.
 *   - Unifies local persistent threads with real-time Stitch Identity Stream threads
 *     (`verdantStitchSync.ts`) so all parts update live with zero reloads.
 */

import {
  getVerdantStitchSyncClient,
  type StitchEventKind,
  type StitchSyncSnapshot,
  type StitchThread,
  type StitchThreadEvent,
} from './verdantStitchSync';

export type MessagingTopology = '1-way' | '2-way' | 'n-way';
export type ActorMatrix = 'Self' | 'H2H' | 'H2M' | 'M2M';
export type ContactKind = 'human' | 'agent';

export interface MessagingContact {
  readonly id: string;
  readonly prismId: string;
  readonly name: string;
  readonly kind: ContactKind;
  readonly handle?: string;
  readonly tagline: string;
  readonly builtIn?: boolean;
  readonly online?: boolean;
}

export interface MessagingParticipant {
  readonly prismId: string;
  readonly name: string;
  readonly kind: ContactKind;
  readonly handle?: string;
}

export interface MessagingEvent {
  readonly id: string;
  readonly threadId: string;
  readonly kind: StitchEventKind;
  readonly at: string;
  readonly senderPrismId: string;
  readonly senderName: string;
  readonly senderKind: ContactKind;
  readonly body: string;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly pending?: boolean;
}

export interface MessagingThread {
  readonly id: string;
  readonly title: string;
  readonly source: 'local' | 'stitch';
  readonly topology: MessagingTopology;
  readonly actorMatrix: ActorMatrix;
  readonly mlsEpoch: number;
  readonly participants: readonly MessagingParticipant[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly unreadPendingApprovals: number;
  readonly lastPreview: string;
}

export interface MessagingSnapshot {
  readonly localUser: MessagingParticipant;
  readonly contacts: readonly MessagingContact[];
  readonly threads: readonly MessagingThread[];
  readonly activeThreadId: string;
  readonly activeThread: MessagingThread | null;
  readonly activeEvents: readonly MessagingEvent[];
  readonly stitchConnected: boolean;
  readonly stitchHandle: string | null;
  readonly totalPendingApprovals: number;
}

export const VERDANT_LOCAL_ASSISTANT_PRISM_ID = 'prism:verdant-assistant';

export const BUILTIN_CONTACTS: readonly MessagingContact[] = [
  {
    id: 'contact-verdant-assistant',
    prismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
    name: 'VerdantUI Assistant',
    kind: 'agent',
    tagline: 'Private on-device helper — add to any thread for replies and creation.',
    builtIn: true,
    online: true,
  },
];

const STORAGE_KEY = 'verdant_messaging_platform_v1';

interface PersistedState {
  readonly customContacts: readonly MessagingContact[];
  readonly localThreads: readonly {
    readonly id: string;
    readonly title: string;
    readonly mlsEpoch: number;
    readonly participants: readonly MessagingParticipant[];
    readonly createdAt: string;
    readonly updatedAt: string;
  }[];
  readonly localEvents: Readonly<Record<string, readonly MessagingEvent[]>>;
  readonly activeThreadId: string | null;
}

export function deriveTopology(participantCount: number): MessagingTopology {
  if (participantCount <= 1) return '1-way';
  if (participantCount === 2) return '2-way';
  return 'n-way';
}

export function deriveActorMatrix(participants: readonly MessagingParticipant[]): ActorMatrix {
  if (participants.length <= 1) return 'Self';
  const hasHuman = participants.some((p) => p.kind === 'human');
  const hasAgent = participants.some((p) => p.kind === 'agent');
  if (hasHuman && hasAgent) return 'H2M';
  if (hasAgent) return 'M2M';
  return 'H2H';
}

function defaultPersistedState(localUser: MessagingParticipant): PersistedState {
  const now = new Date().toISOString();
  const selfId = 'local-notes-self';
  return {
    customContacts: [],
    localThreads: [
      {
        id: selfId,
        title: 'Notes to Self',
        mlsEpoch: 1,
        participants: [localUser],
        createdAt: now,
        updatedAt: now,
      },
    ],
    localEvents: {
      [selfId]: [
        {
          id: 'welcome-self-note',
          threadId: selfId,
          kind: 'message',
          at: now,
          senderPrismId: localUser.prismId,
          senderName: localUser.name,
          senderKind: 'human',
          body: 'Private 1-way space for notes to yourself. Use "+ Add contact" above to invite people or VerdantUI Assistant into any thread.',
        },
      ],
    },
    activeThreadId: selfId,
  };
}

export class VerdantMessagingStore {
  private listeners = new Set<() => void>();
  private state: PersistedState;
  private stitchUnsub: (() => void) | null = null;
  private stitchSnap: StitchSyncSnapshot | null = null;
  private snapshot: MessagingSnapshot;
  private usePersistence: boolean;

  constructor(options: { readonly persist?: boolean; readonly attachStitch?: boolean } = {}) {
    this.usePersistence = options.persist !== false && typeof localStorage !== 'undefined';
    const initialUser: MessagingParticipant = {
      prismId: 'prism:you',
      name: 'You',
      kind: 'human',
    };
    this.state = this.loadPersisted(initialUser);
    if (options.attachStitch !== false && typeof window !== 'undefined') {
      const client = getVerdantStitchSyncClient();
      this.stitchSnap = client.getSnapshot();
      this.stitchUnsub = client.subscribe(() => {
        const prevThreads = this.stitchSnap?.threads.length ?? 0;
        this.stitchSnap = client.getSnapshot();
        // If a live Stitch thread just arrived and user is still on default empty notes, focus it
        if (
          prevThreads === 0 &&
          this.stitchSnap.threads.length > 0 &&
          this.state.activeThreadId === 'local-notes-self'
        ) {
          this.state = { ...this.state, activeThreadId: this.stitchSnap.threads[0].id };
          this.savePersisted();
        }
        this.recompute();
      });
    }
    this.snapshot = this.buildSnapshot();
  }

  private loadPersisted(fallbackUser: MessagingParticipant): PersistedState {
    if (!this.usePersistence) return defaultPersistedState(fallbackUser);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultPersistedState(fallbackUser);
      const parsed = JSON.parse(raw) as PersistedState;
      if (Array.isArray(parsed?.localThreads) && parsed.localThreads.length > 0) {
        return parsed;
      }
    } catch {
      // Fall back cleanly
    }
    return defaultPersistedState(fallbackUser);
  }

  private savePersisted(): void {
    if (!this.usePersistence) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Storage quota ignored
    }
  }

  private resolveLocalUser(): MessagingParticipant {
    const stitchId = this.stitchSnap?.localPrismId;
    const handle = this.stitchSnap?.config?.handle;
    return {
      prismId: stitchId || 'prism:you',
      name: handle ? `${handle} (You)` : 'You',
      kind: 'human',
      ...(handle ? { handle } : {}),
    };
  }

  private buildContacts(localUser: MessagingParticipant): MessagingContact[] {
    const byPrismId = new Map<string, MessagingContact>();
    for (const c of BUILTIN_CONTACTS) byPrismId.set(c.prismId, c);
    for (const peer of this.stitchSnap?.peers ?? []) {
      if (peer.prismId === localUser.prismId) continue;
      byPrismId.set(peer.prismId, {
        id: `peer-${peer.prismId}`,
        prismId: peer.prismId,
        name: peer.label || (peer.role === 'agent' ? 'Verdant Agent' : peer.prismId),
        kind: peer.role === 'agent' ? 'agent' : 'human',
        tagline:
          peer.role === 'agent'
            ? 'Connected live agent on your identity stream.'
            : 'Synced person on your identity stream.',
        online: this.stitchSnap?.connected ?? false,
      });
    }
    // Also surface any participants from synced Stitch threads as discoverable contacts
    for (const t of this.stitchSnap?.threads ?? []) {
      for (const p of t.participants) {
        if (p.prismId === localUser.prismId || byPrismId.has(p.prismId)) continue;
        byPrismId.set(p.prismId, {
          id: `thread-peer-${p.prismId}`,
          prismId: p.prismId,
          name: p.label || (p.kind === 'agent' ? 'Verdant Agent' : p.prismId),
          kind: p.kind,
          ...(p.githubHandle ? { handle: p.githubHandle } : {}),
          tagline:
            p.kind === 'agent'
              ? 'Linked studio helper connected over your identity stream.'
              : 'Synced contact.',
          online: this.stitchSnap?.connected ?? false,
        });
      }
    }
    for (const custom of this.state.customContacts) {
      byPrismId.set(custom.prismId, custom);
    }
    return Array.from(byPrismId.values());
  }

  private mapStitchEvents(
    thread: StitchThread,
    rawEvents: readonly StitchThreadEvent[],
    localUser: MessagingParticipant,
  ): MessagingEvent[] {
    const nameMap = new Map<string, string>();
    nameMap.set(localUser.prismId, localUser.name);
    for (const p of thread.participants) {
      nameMap.set(p.prismId, p.label || (p.kind === 'agent' ? 'Verdant Agent' : p.prismId));
    }
    return rawEvents.map((ev) => ({
      id: ev.id,
      threadId: ev.threadId,
      kind: ev.kind,
      at: ev.at,
      senderPrismId: ev.senderPrismId,
      senderName:
        ev.senderPrismId === localUser.prismId
          ? 'You'
          : nameMap.get(ev.senderPrismId) ?? (ev.senderKind === 'human' ? 'You' : 'Verdant Agent'),
      senderKind: ev.senderKind,
      body: ev.body,
      data: ev.data,
    }));
  }

  private countPendingApprovals(events: readonly MessagingEvent[]): number {
    const decided = new Set<string>();
    for (const ev of events) {
      if ((ev.kind === 'approval' || ev.kind === 'frame-update') && typeof ev.data?.proposalDigest === 'string') {
        decided.add(ev.data.proposalDigest);
      }
    }
    let pending = 0;
    for (const ev of events) {
      if (ev.kind === 'proposal') {
        const d = typeof ev.data?.proposalDigest === 'string' ? ev.data.proposalDigest : ev.id;
        if (!decided.has(d)) pending += 1;
      }
    }
    return pending;
  }

  private buildSnapshot(): MessagingSnapshot {
    const localUser = this.resolveLocalUser();
    const contacts = this.buildContacts(localUser);
    const eventsLookup = new Map<string, readonly MessagingEvent[]>();
    const threads: MessagingThread[] = [];

    // 1. Live Stitch threads first
    for (const st of this.stitchSnap?.threads ?? []) {
      const participants: MessagingParticipant[] = st.participants.map((p) => ({
        prismId: p.prismId,
        name: p.label || (p.kind === 'agent' ? 'Verdant Agent' : p.prismId),
        kind: p.kind,
        ...(p.githubHandle ? { handle: p.githubHandle } : {}),
      }));
      const evs = this.mapStitchEvents(st, this.stitchSnap?.eventsByThread[st.id] ?? [], localUser);
      eventsLookup.set(st.id, evs);
      const last = evs[evs.length - 1];
      threads.push({
        id: st.id,
        title: st.title,
        source: 'stitch',
        topology: deriveTopology(participants.length),
        actorMatrix: deriveActorMatrix(participants),
        mlsEpoch: st.mlsEpoch,
        participants,
        createdAt: st.createdAt,
        updatedAt: st.updatedAt,
        unreadPendingApprovals: this.countPendingApprovals(evs),
        lastPreview: last ? last.body.slice(0, 80) : 'Connected live thread',
      });
    }

    // 2. Local threads (1-way, 2-way, N-way across H2H/H2M/M2M)
    for (const lt of this.state.localThreads) {
      const evs = this.state.localEvents[lt.id] ?? [];
      eventsLookup.set(lt.id, evs);
      const last = evs[evs.length - 1];
      threads.push({
        id: lt.id,
        title: lt.title,
        source: 'local',
        topology: deriveTopology(lt.participants.length),
        actorMatrix: deriveActorMatrix(lt.participants),
        mlsEpoch: lt.mlsEpoch,
        participants: lt.participants,
        createdAt: lt.createdAt,
        updatedAt: lt.updatedAt,
        unreadPendingApprovals: this.countPendingApprovals(evs),
        lastPreview: last ? last.body.slice(0, 80) : 'Empty thread',
      });
    }

    threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const activeId =
      (this.state.activeThreadId && threads.some((t) => t.id === this.state.activeThreadId)
        ? this.state.activeThreadId
        : threads[0]?.id) ?? '';
    const activeThread = threads.find((t) => t.id === activeId) ?? null;
    const activeEvents = activeThread ? eventsLookup.get(activeThread.id) ?? [] : [];
    const totalPendingApprovals = threads.reduce((sum, t) => sum + t.unreadPendingApprovals, 0);

    return {
      localUser,
      contacts,
      threads,
      activeThreadId: activeId,
      activeThread,
      activeEvents,
      stitchConnected: this.stitchSnap?.connected ?? false,
      stitchHandle: this.stitchSnap?.config?.handle ?? null,
      totalPendingApprovals,
    };
  }

  private recompute(): void {
    this.snapshot = this.buildSnapshot();
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // Ignore listener error
      }
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MessagingSnapshot => this.snapshot;

  selectThread(threadId: string): void {
    if (this.state.activeThreadId === threadId) return;
    this.state = { ...this.state, activeThreadId: threadId };
    this.savePersisted();
    this.recompute();
  }

  addContact(params: {
    readonly name: string;
    readonly kind: ContactKind;
    readonly handle?: string;
    readonly prismId?: string;
    readonly tagline?: string;
  }): MessagingContact {
    const cleanName = params.name.trim();
    if (!cleanName) throw new Error('refused: contact name cannot be empty');
    const slug = (params.handle || cleanName)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'contact';
    const prismId =
      params.prismId?.trim().startsWith('prism:')
        ? params.prismId.trim()
        : `prism:${slug}-${Math.random().toString(16).slice(2, 8)}`;
    const contact: MessagingContact = {
      id: `contact-${prismId}`,
      prismId,
      name: cleanName,
      kind: params.kind,
      ...(params.handle?.trim() ? { handle: params.handle.trim() } : {}),
      tagline:
        params.tagline?.trim() ||
        (params.kind === 'agent' ? 'Helper contact you can add to any thread.' : 'Person contact.'),
      online: true,
    };
    this.state = {
      ...this.state,
      customContacts: [
        ...this.state.customContacts.filter((c) => c.prismId !== contact.prismId),
        contact,
      ],
    };
    this.savePersisted();
    this.recompute();
    return contact;
  }

  createThread(params: {
    readonly title?: string;
    readonly participants: readonly MessagingParticipant[];
    readonly includeSelf?: boolean;
  }): MessagingThread {
    const localUser = this.resolveLocalUser();
    const list: MessagingParticipant[] = [];
    if (params.includeSelf !== false) {
      list.push(localUser);
    }
    for (const p of params.participants) {
      if (!list.some((x) => x.prismId === p.prismId)) {
        list.push(p);
      }
    }
    if (list.length === 0) {
      list.push(localUser);
    }

    const topology = deriveTopology(list.length);
    const defaultTitle =
      topology === '1-way'
        ? 'Notes to Self'
        : topology === '2-way'
          ? list.find((p) => p.prismId !== localUser.prismId)?.name ?? list.map((p) => p.name).join(' & ')
          : list.map((p) => p.name.replace(/ \(You\)$/, '')).slice(0, 3).join(', ');
    const title = params.title?.trim() || defaultTitle;
    const now = new Date().toISOString();
    const id = `thread-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

    this.state = {
      ...this.state,
      localThreads: [
        {
          id,
          title,
          mlsEpoch: 1,
          participants: list,
          createdAt: now,
          updatedAt: now,
        },
        ...this.state.localThreads,
      ],
      localEvents: { ...this.state.localEvents, [id]: [] },
      activeThreadId: id,
    };
    this.savePersisted();
    this.recompute();
    return this.snapshot.threads.find((t) => t.id === id)!;
  }

  addParticipantToThread(threadId: string, contact: MessagingContact): void {
    const idx = this.state.localThreads.findIndex((t) => t.id === threadId);
    if (idx === -1) return;
    const target = this.state.localThreads[idx];
    if (target.participants.some((p) => p.prismId === contact.prismId)) return;
    const now = new Date().toISOString();
    const nextParticipants: MessagingParticipant[] = [
      ...target.participants,
      {
        prismId: contact.prismId,
        name: contact.name,
        kind: contact.kind,
        ...(contact.handle ? { handle: contact.handle } : {}),
      },
    ];
    const nextThreads = [...this.state.localThreads];
    nextThreads[idx] = {
      ...target,
      participants: nextParticipants,
      mlsEpoch: target.mlsEpoch + 1,
      updatedAt: now,
    };
    const joinNote: MessagingEvent = {
      id: `evt-join-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      threadId,
      kind: 'frame-update',
      at: now,
      senderPrismId: contact.prismId,
      senderName: contact.name,
      senderKind: contact.kind,
      body: `${contact.name} joined the thread (${deriveTopology(nextParticipants.length)} · ${deriveActorMatrix(nextParticipants)}).`,
    };
    this.state = {
      ...this.state,
      localThreads: nextThreads,
      localEvents: {
        ...this.state.localEvents,
        [threadId]: [...(this.state.localEvents[threadId] ?? []), joinNote],
      },
    };
    this.savePersisted();
    this.recompute();
  }

  removeParticipantFromThread(threadId: string, prismId: string): void {
    const idx = this.state.localThreads.findIndex((t) => t.id === threadId);
    if (idx === -1) return;
    const target = this.state.localThreads[idx];
    if (target.participants.length <= 1) return;
    const removed = target.participants.find((p) => p.prismId === prismId);
    if (!removed) return;
    const now = new Date().toISOString();
    const nextParticipants = target.participants.filter((p) => p.prismId !== prismId);
    const nextThreads = [...this.state.localThreads];
    nextThreads[idx] = {
      ...target,
      participants: nextParticipants,
      mlsEpoch: target.mlsEpoch + 1,
      updatedAt: now,
    };
    const leaveNote: MessagingEvent = {
      id: `evt-leave-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      threadId,
      kind: 'frame-update',
      at: now,
      senderPrismId: removed.prismId,
      senderName: removed.name,
      senderKind: removed.kind,
      body: `${removed.name} left the thread (${deriveTopology(nextParticipants.length)}).`,
    };
    this.state = {
      ...this.state,
      localThreads: nextThreads,
      localEvents: {
        ...this.state.localEvents,
        [threadId]: [...(this.state.localEvents[threadId] ?? []), leaveNote],
      },
    };
    this.savePersisted();
    this.recompute();
  }

  deleteThread(threadId: string): void {
    const remaining = this.state.localThreads.filter((t) => t.id !== threadId);
    if (remaining.length === this.state.localThreads.length) return;
    const nextEvents = { ...this.state.localEvents };
    delete nextEvents[threadId];
    this.state = {
      ...this.state,
      localThreads: remaining,
      localEvents: nextEvents,
      activeThreadId: this.state.activeThreadId === threadId ? remaining[0]?.id ?? null : this.state.activeThreadId,
    };
    this.savePersisted();
    this.recompute();
  }

  appendLocalEvent(
    threadId: string,
    event: Omit<MessagingEvent, 'id' | 'threadId' | 'at'> & { readonly id?: string; readonly at?: string },
  ): MessagingEvent {
    const now = event.at ?? new Date().toISOString();
    const full: MessagingEvent = {
      ...event,
      id: event.id ?? `msg-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      threadId,
      at: now,
    };
    const nextThreads = this.state.localThreads.map((t) =>
      t.id === threadId ? { ...t, updatedAt: now } : t,
    );
    const existing = this.state.localEvents[threadId] ?? [];
    const nextList = existing.some((e) => e.id === full.id)
      ? existing.map((e) => (e.id === full.id ? full : e))
      : [...existing, full];
    this.state = {
      ...this.state,
      localThreads: nextThreads,
      localEvents: { ...this.state.localEvents, [threadId]: nextList },
    };
    this.savePersisted();
    this.recompute();
    return full;
  }

  async sendMessage(
    threadId: string,
    body: string,
    kind: StitchEventKind = 'message',
    data?: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly ok: boolean; readonly error?: string; readonly event?: MessagingEvent }> {
    const trimmed = body.trim();
    if (!trimmed) return { ok: false, error: 'Message cannot be empty.' };
    const thread = this.snapshot.threads.find((t) => t.id === threadId);
    if (!thread) return { ok: false, error: 'Thread not found.' };

    if (thread.source === 'stitch') {
      const res = await getVerdantStitchSyncClient().sendEvent({
        threadId,
        kind,
        body: trimmed,
        data,
      });
      return res;
    }

    const localUser = this.resolveLocalUser();
    const ev = this.appendLocalEvent(threadId, {
      kind,
      senderPrismId: localUser.prismId,
      senderName: 'You',
      senderKind: 'human',
      body: trimmed,
      data,
    });
    return { ok: true, event: ev };
  }

  dispose(): void {
    this.stitchUnsub?.();
    this.stitchUnsub = null;
  }
}

let messagingSingleton: VerdantMessagingStore | null = null;

export function getVerdantMessagingStore(): VerdantMessagingStore {
  if (!messagingSingleton) {
    messagingSingleton = new VerdantMessagingStore();
  }
  return messagingSingleton;
}
