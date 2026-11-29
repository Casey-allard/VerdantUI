/**
 * Modern Verdant Messaging Platform (`src/components/MessagingWorkspace.tsx`)
 *
 * Replaces the single-bot chat interface (`DEC-025`) with a universal messaging
 * platform supporting:
 *   - 1-way (Notes to Self), 2-way (1:1), and N-way (Group) threads
 *   - Human-to-Human (H2H), Human-to-Helper (H2M), and Helper-to-Helper (M2M)
 *   - First-class Contacts directory where VerdantUI Assistant (on-device AI)
 *     and synced Verdant Agent contacts can be added to or removed from any thread
 *   - Live synced threads (messages, decisions, proposals with inline Approve/Decline,
 *     approvals, and live updates) directly in the main workspace
 *
 * Strictly plain-language (`VUI-UX-JARGON-01`).
 */

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FC,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { ThreadMessage } from '@assistant-ui/react';
import {
  Bot,
  CheckCircle2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Square,
  User,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  formatMessagesForLlama,
  parseAssistantStreamParts,
  shouldPrefillOpenThink,
} from '../engine/assistantAdapter';
import { UNIFIED_VERDANT_SYSTEM_PROMPT } from '../engine/cognitiveObserver';
import {
  getVerdantMessagingStore,
  VERDANT_LOCAL_ASSISTANT_PRISM_ID,
  type ActorMatrix,
  type ContactKind,
  type MessagingContact,
  type MessagingEvent,
  type MessagingParticipant,
  type MessagingThread,
} from '../engine/verdantMessagingStore';
import type { LlamaVTensorWorkerClient } from '../engine/workerClient';

export interface MessagingWorkspaceProps {
  readonly workerClient: LlamaVTensorWorkerClient;
  readonly onOpenSettings: () => void;
  readonly newThreadModalOpen: boolean;
  readonly onCloseNewThreadModal: () => void;
  readonly contactsModalOpen: boolean;
  readonly onCloseContactsModal: () => void;
  readonly onOpenNewThreadModal: () => void;
  readonly onOpenContactsModal: () => void;
}

function actorMatrixLabel(matrix: ActorMatrix): string {
  switch (matrix) {
    case 'Self':
      return 'Self';
    case 'H2H':
      return 'Human ↔ Human';
    case 'H2M':
      return 'Human ↔ Helper';
    case 'M2M':
      return 'Helper ↔ Helper';
  }
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function toAssistantThreadMessages(events: readonly MessagingEvent[]): ThreadMessage[] {
  const out: ThreadMessage[] = [];
  for (const ev of events) {
    if (ev.kind !== 'message' && ev.kind !== 'decision') continue;
    const isLocalAssistant = ev.senderPrismId === VERDANT_LOCAL_ASSISTANT_PRISM_ID;
    const role: 'user' | 'assistant' = isLocalAssistant ? 'assistant' : 'user';
    const text =
      role === 'user' && ev.senderName !== 'You' ? `${ev.senderName}: ${ev.body}` : ev.body;
    out.push({
      id: ev.id,
      role,
      createdAt: new Date(ev.at),
      content: [{ type: 'text', text }],
      ...(role === 'assistant'
        ? {
            status: { type: 'complete', reason: 'stop' },
            metadata: { unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [], custom: {} },
          }
        : {
            attachments: [],
            metadata: { custom: {} },
          }),
    } as ThreadMessage);
  }
  return out;
}

export const MessagingWorkspace: FC<MessagingWorkspaceProps> = ({
  workerClient,
  onOpenSettings,
  newThreadModalOpen,
  onCloseNewThreadModal,
  contactsModalOpen,
  onCloseContactsModal,
  onOpenNewThreadModal,
  onOpenContactsModal,
}) => {
  const store = getVerdantMessagingStore();
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const engineState = useSyncExternalStore(
    (cb) => workerClient.subscribeStore(cb),
    () => workerClient.getState(),
  );

  const [draft, setDraft] = useState('');
  const [composerKind, setComposerKind] = useState<'message' | 'decision'>('message');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [addContactOpen, setAddContactOpen] = useState(false);
  const [streamingThreadId, setStreamingThreadId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // New Thread modal state
  const [newTitle, setNewTitle] = useState('');
  const [selectedPrismIds, setSelectedPrismIds] = useState<string[]>([]);
  const [excludeSelf, setExcludeSelf] = useState(false);

  // Add Contact form state (shared by Contacts modal and quick add)
  const [contactName, setContactName] = useState('');
  const [contactKind, setContactKind] = useState<ContactKind>('human');
  const [contactHandle, setContactHandle] = useState('');

  const activeThread: MessagingThread | null = snap.activeThread;
  const activeEvents = snap.activeEvents;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeThread?.id, activeEvents.length]);

  const hasLocalAssistant = Boolean(
    activeThread?.participants.some((p) => p.prismId === VERDANT_LOCAL_ASSISTANT_PRISM_ID),
  );

  const availableContactsToAdd = activeThread
    ? snap.contacts.filter((c) => !activeThread.participants.some((p) => p.prismId === c.prismId))
    : [];

  const runLocalAssistantReply = async (thread: MessagingThread) => {
    const replyId = `assistant-reply-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const model = workerClient.getState().model;
    if (!model) {
      const consent = workerClient.getState().streamingConsent;
      store.appendLocalEvent(thread.id, {
        id: replyId,
        kind: 'message',
        senderPrismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
        senderName: 'VerdantUI Assistant',
        senderKind: 'agent',
        body:
          consent === 'paused'
            ? 'On-device replies are currently paused in Offline-only mode. Open Settings → Content Streams to turn on streaming whenever you want replies.'
            : 'VerdantUI Assistant is still warming up on your device. Please try again in a moment, or check Streams in the top bar.',
      });
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setStreamingThreadId(thread.id);

    store.appendLocalEvent(thread.id, {
      id: replyId,
      kind: 'message',
      senderPrismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
      senderName: 'VerdantUI Assistant',
      senderKind: 'agent',
      body: '…',
      pending: true,
    });

    try {
      const latestEvents = store.getSnapshot().activeEvents.filter((e) => e.id !== replyId);
      const history = toAssistantThreadMessages(latestEvents);
      const participantSummary = thread.participants.map((p) => `${p.name} (${p.kind})`).join(', ');
      const systemPrompt = `${UNIFIED_VERDANT_SYSTEM_PROMPT}\nYou are participating as the contact "VerdantUI Assistant" inside a ${thread.topology} messaging thread titled "${thread.title}" with participants: ${participantSummary}. Be concise, helpful, and conversational.`;
      const promptMode = workerClient.getState().promptMode;
      const prompt = formatMessagesForLlama(history, model, promptMode, systemPrompt, {
        thinkingMode: 'off',
      });
      const startsInReasoning = shouldPrefillOpenThink(model, promptMode, 'off');

      let raw = '';
      for await (const chunk of workerClient.streamGenerate(
        prompt,
        controller.signal,
        undefined,
        thread.id,
        undefined,
        { partId: thread.id },
      )) {
        raw = chunk.accumulatedText;
        const parts = parseAssistantStreamParts(raw, false, { startsInReasoning });
        const visible = parts
          .filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('')
          .trim();
        if (visible) {
          store.appendLocalEvent(thread.id, {
            id: replyId,
            kind: 'message',
            senderPrismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
            senderName: 'VerdantUI Assistant',
            senderKind: 'agent',
            body: visible,
            pending: true,
          });
        }
      }

      const finalParts = parseAssistantStreamParts(raw, true, { startsInReasoning });
      const finalText =
        finalParts
          .filter((p) => p.type === 'text')
          .map((p) => p.text)
          .join('')
          .trim() || '(No response generated.)';

      store.appendLocalEvent(thread.id, {
        id: replyId,
        kind: 'message',
        senderPrismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
        senderName: 'VerdantUI Assistant',
        senderKind: 'agent',
        body: finalText,
        pending: false,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        store.appendLocalEvent(thread.id, {
          id: replyId,
          kind: 'message',
          senderPrismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
          senderName: 'VerdantUI Assistant',
          senderKind: 'agent',
          body: 'Reply stopped.',
          pending: false,
        });
      } else {
        store.appendLocalEvent(thread.id, {
          id: replyId,
          kind: 'message',
          senderPrismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
          senderName: 'VerdantUI Assistant',
          senderKind: 'agent',
          body: `Could not finish reply: ${err instanceof Error ? err.message : String(err)}`,
          pending: false,
        });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setStreamingThreadId((cur) => (cur === thread.id ? null : cur));
    }
  };

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeThread || !draft.trim() || sending) return;
    setSending(true);
    setErrorBanner(null);
    const body = draft.trim();
    const kind = composerKind;
    setDraft('');
    setComposerKind('message');
    const res = await store.sendMessage(activeThread.id, body, kind);
    setSending(false);
    if (!res.ok) {
      setErrorBanner(res.error ?? 'Could not send message.');
      setDraft(body);
      return;
    }

    // Only invoke the local on-device AI when VerdantUI Assistant is a member of this thread
    if (
      activeThread.source === 'local' &&
      kind === 'message' &&
      activeThread.participants.some((p) => p.prismId === VERDANT_LOCAL_ASSISTANT_PRISM_ID)
    ) {
      void runLocalAssistantReply(activeThread);
    }
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleApproval = async (
    threadId: string,
    proposalDigest: string,
    decision: 'grant' | 'reject',
  ) => {
    setErrorBanner(null);
    const res = await store.sendMessage(
      threadId,
      decision === 'grant' ? 'Approved' : 'Declined',
      'approval',
      { proposalDigest, decision },
    );
    if (!res.ok) {
      setErrorBanner(res.error ?? 'Could not record decision.');
    }
  };

  const handleCreateThread = (e: FormEvent) => {
    e.preventDefault();
    const picked: MessagingParticipant[] = snap.contacts
      .filter((c) => selectedPrismIds.includes(c.prismId))
      .map((c) => ({
        prismId: c.prismId,
        name: c.name,
        kind: c.kind,
        ...(c.handle ? { handle: c.handle } : {}),
      }));
    const includeSelf = !(excludeSelf && picked.length >= 2);
    store.createThread({
      title: newTitle.trim() || undefined,
      participants: picked,
      includeSelf,
    });
    setNewTitle('');
    setSelectedPrismIds([]);
    setExcludeSelf(false);
    onCloseNewThreadModal();
  };

  const handleCreateContact = (e: FormEvent, alsoAddToActive = false) => {
    e.preventDefault();
    if (!contactName.trim()) return;
    const created = store.addContact({
      name: contactName.trim(),
      kind: contactKind,
      handle: contactHandle.trim() || undefined,
    });
    setContactName('');
    setContactHandle('');
    if (alsoAddToActive && activeThread && activeThread.source === 'local') {
      store.addParticipantToThread(activeThread.id, created);
      setAddContactOpen(false);
    }
  };

  const handleStartDirectMessage = (contact: MessagingContact) => {
    // Reuse an existing 2-way thread with this contact if one exists
    const existing = snap.threads.find(
      (t) =>
        t.topology === '2-way' &&
        t.participants.some((p) => p.prismId === contact.prismId) &&
        t.participants.some((p) => p.prismId === snap.localUser.prismId),
    );
    if (existing) {
      store.selectThread(existing.id);
    } else {
      store.createThread({
        title: contact.name,
        participants: [
          {
            prismId: contact.prismId,
            name: contact.name,
            kind: contact.kind,
            ...(contact.handle ? { handle: contact.handle } : {}),
          },
        ],
      });
    }
    onCloseContactsModal();
  };

  const composerPlaceholder = !activeThread
    ? 'Select or create a thread…'
    : activeThread.topology === '1-way'
      ? 'Write a private note to yourself…'
      : activeThread.topology === '2-way'
        ? `Message ${
            activeThread.participants.find((p) => p.prismId !== snap.localUser.prismId)?.name ??
            activeThread.title
          }…`
        : `Message ${activeThread.title}…`;

  const selectedContactsCount = selectedPrismIds.length;
  const previewParticipantCount =
    excludeSelf && selectedContactsCount >= 2 ? selectedContactsCount : selectedContactsCount + 1;
  const previewTopology =
    previewParticipantCount <= 1
      ? '1-way · Notes to Self'
      : previewParticipantCount === 2
        ? '2-way · 1:1'
        : `N-way · ${previewParticipantCount} participants`;

  return (
    <div
      data-testid="messaging-workspace"
      className="flex h-full w-full flex-col bg-[#F8F9FA] dark:bg-[#0B0F14]"
    >
      {/* Active Thread Header */}
      {activeThread ? (
        <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-slate-800 dark:bg-[#0F141C]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  data-testid="active-thread-title"
                  className="truncate text-sm font-semibold text-slate-950 sm:text-[15px] dark:text-white"
                >
                  {activeThread.title}
                </h1>
                <span
                  data-testid="active-thread-topology"
                  className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {activeThread.topology}
                </span>
                <span
                  data-testid="active-thread-matrix"
                  className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                >
                  {actorMatrixLabel(activeThread.actorMatrix)}
                </span>
                {activeThread.source === 'stitch' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Live Sync
                  </span>
                )}
              </div>

              {/* Participant chips */}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {activeThread.participants.map((p) => {
                  const isSelf = p.prismId === snap.localUser.prismId;
                  const canRemove =
                    activeThread.source === 'local' && activeThread.participants.length > 1;
                  return (
                    <span
                      key={p.prismId}
                      data-testid={`participant-chip-${p.prismId}`}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        p.kind === 'agent'
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200'
                      }`}
                    >
                      {p.kind === 'agent' ? (
                        <Sparkles className="h-3 w-3 shrink-0" />
                      ) : (
                        <User className="h-3 w-3 shrink-0" />
                      )}
                      <span>{isSelf ? 'You' : p.name}</span>
                      {canRemove && (
                        <button
                          type="button"
                          aria-label={`Remove ${p.name} from thread`}
                          onClick={() => store.removeParticipantFromThread(activeThread.id, p.prismId)}
                          className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </span>
                  );
                })}

                {activeThread.source === 'local' && (
                  <div className="relative">
                    <button
                      type="button"
                      data-testid="add-contact-to-thread-btn"
                      onClick={() => setAddContactOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-emerald-500 dark:hover:text-emerald-300"
                    >
                      <UserPlus className="h-3 w-3" />
                      <span>Add contact</span>
                    </button>

                    {addContactOpen && (
                      <div className="absolute left-0 top-7 z-30 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-[#141B26]">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            Add to thread
                          </span>
                          <button
                            type="button"
                            onClick={() => setAddContactOpen(false)}
                            aria-label="Close add contact menu"
                            className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {availableContactsToAdd.length === 0 ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            All saved contacts are already in this thread. Create a new contact below.
                          </p>
                        ) : (
                          <div className="max-h-40 space-y-1 overflow-y-auto">
                            {availableContactsToAdd.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                data-testid={`add-contact-option-${c.prismId}`}
                                onClick={() => {
                                  store.addParticipantToThread(activeThread.id, c);
                                  setAddContactOpen(false);
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  {c.kind === 'agent' ? (
                                    <Bot className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <User className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                                  )}
                                  <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                                    {c.name}
                                  </span>
                                </span>
                                <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                  {c.kind === 'agent' ? 'Helper' : 'Human'}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        <form
                          onSubmit={(e) => handleCreateContact(e, true)}
                          className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800"
                        >
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            New contact
                          </div>
                          <input
                            type="text"
                            value={contactName}
                            onChange={(e) => setContactName(e.target.value)}
                            placeholder="Name (e.g. Maya or Build Helper)"
                            aria-label="New contact name"
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#0F141C] dark:text-slate-100"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setContactKind('human')}
                              className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-medium ${
                                contactKind === 'human'
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              Human
                            </button>
                            <button
                              type="button"
                              onClick={() => setContactKind('agent')}
                              className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-medium ${
                                contactKind === 'agent'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              Helper
                            </button>
                            <button
                              type="submit"
                              disabled={!contactName.trim()}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
                            >
                              Add
                            </button>
                          </div>
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="header-contacts-btn"
                onClick={onOpenContactsModal}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Users className="h-3.5 w-3.5" />
                <span>Contacts ({snap.contacts.length})</span>
              </button>
              <button
                type="button"
                data-testid="header-new-thread-btn"
                onClick={onOpenNewThreadModal}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F5132] px-2.5 text-xs font-medium text-white hover:bg-[#0B3D25]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>New Thread</span>
              </button>
            </div>
          </div>
        </header>
      ) : null}

      {/* Message Timeline */}
      <div
        ref={scrollRef}
        data-testid="messaging-timeline"
        className="flex-1 overflow-y-auto px-4 py-5 sm:px-6"
      >
        <div className="mx-auto max-w-3xl space-y-3">
          {!activeThread ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-[#0F141C]">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                Start a conversation
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Create a 1-way note, a 2-way direct message, or an N-way group with people and helpers.
              </p>
              <button
                type="button"
                onClick={onOpenNewThreadModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0B3D25]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>New Thread</span>
              </button>
            </div>
          ) : activeEvents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white/60 p-6 text-center dark:border-slate-800 dark:bg-[#0F141C]/60">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                {activeThread.title}
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {activeThread.topology === '1-way'
                  ? 'Private 1-way space. Add VerdantUI Assistant or any contact above whenever you want collaborators.'
                  : activeThread.actorMatrix === 'M2M'
                    ? 'Helper-to-Helper thread ready for automated messages and approvals.'
                    : hasLocalAssistant
                      ? 'VerdantUI Assistant is in this thread and will reply on your device when you send a message.'
                      : 'Send the first message below.'}
              </p>
            </div>
          ) : (
            activeEvents.map((ev) => {
              const isYou =
                ev.senderPrismId === snap.localUser.prismId || ev.senderName === 'You';
              const propDigest =
                typeof ev.data?.proposalDigest === 'string' ? ev.data.proposalDigest : null;
              const decidedEvent =
                propDigest !== null
                  ? activeEvents.find(
                      (other) =>
                        (other.kind === 'approval' || other.kind === 'frame-update') &&
                        other.data?.proposalDigest === propDigest,
                    )
                  : undefined;

              if (ev.kind === 'frame-update') {
                return (
                  <div key={ev.id} className="flex justify-center py-1">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-[#0F141C] dark:text-slate-300">
                      <Sparkles className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      <span>{ev.body}</span>
                    </span>
                  </div>
                );
              }

              if (ev.kind === 'approval') {
                const granted = ev.data?.decision !== 'reject';
                return (
                  <div key={ev.id} className="flex justify-center py-1">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium ${
                        granted
                          ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {granted ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      <span>
                        {ev.senderName}: {ev.body}
                      </span>
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={ev.id}
                  data-testid={`message-item-${ev.kind}`}
                  className={`flex flex-col ${isYou ? 'items-end' : 'items-start'}`}
                >
                  <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {isYou ? 'You' : ev.senderName}
                    </span>
                    {ev.senderKind === 'agent' && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.2 text-[10px] font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        Helper
                      </span>
                    )}
                    {ev.kind === 'decision' && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.2 text-[10px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                        Decision
                      </span>
                    )}
                    {ev.kind === 'proposal' && (
                      <span className="rounded bg-sky-100 px-1.5 py-0.2 text-[10px] font-medium text-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
                        Proposal
                      </span>
                    )}
                    <span className="opacity-70">{formatTime(ev.at)}</span>
                  </div>

                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap shadow-xs ${
                      ev.kind === 'proposal'
                        ? 'border border-emerald-200 bg-white text-slate-900 dark:border-emerald-800/60 dark:bg-[#0F141C] dark:text-slate-100'
                        : ev.kind === 'decision'
                          ? 'border border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100'
                          : isYou
                            ? 'bg-[#0F5132] text-white'
                            : 'border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-[#0F141C] dark:text-slate-100'
                    }`}
                  >
                    <div>{ev.body}</div>

                    {ev.kind === 'proposal' && propDigest && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                        {decidedEvent ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>
                              {decidedEvent.data?.decision === 'reject' ? 'Declined' : 'Approved'}
                            </span>
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              data-testid={`approve-stitch-${propDigest.slice(0, 12)}`}
                              onClick={() =>
                                void handleApproval(activeThread.id, propDigest, 'grant')
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`decline-stitch-${propDigest.slice(0, 12)}`}
                              onClick={() =>
                                void handleApproval(activeThread.id, propDigest, 'reject')
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-[#141B26] dark:text-slate-200"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>Decline</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom Composer */}
      {activeThread && (
        <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-slate-800 dark:bg-[#0F141C]">
          <div className="mx-auto max-w-3xl">
            {errorBanner && (
              <div className="mb-2 flex items-center justify-between rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-200">
                <span>{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="text-red-500 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            {hasLocalAssistant && !engineState.model && (
              <div className="mb-2 flex items-center justify-between rounded-lg bg-emerald-50/80 px-3 py-1.5 text-[11px] text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                <span>
                  VerdantUI Assistant is in this thread.{' '}
                  {engineState.streamingConsent === 'paused'
                    ? 'On-device streaming is paused.'
                    : 'Warming up on your device…'}
                </span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="font-semibold underline hover:no-underline"
                >
                  Streams Settings
                </button>
              </div>
            )}

            <form onSubmit={(e) => void handleSend(e)} className="flex items-end gap-2">
              <div className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-[#F8F9FA] px-3 py-2 focus-within:border-emerald-600 focus-within:bg-white dark:border-slate-700 dark:bg-[#141B26] dark:focus-within:bg-[#0F141C]">
                <textarea
                  id="verdant-messaging-composer"
                  name="message"
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={composerPlaceholder}
                  aria-label="Message composer"
                  className="max-h-36 w-full resize-none bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setComposerKind((k) => (k === 'message' ? 'decision' : 'message'))
                      }
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                        composerKind === 'decision'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                          : 'hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {composerKind === 'decision' ? 'Decision note' : 'Message'}
                    </button>
                  </div>
                  <span>
                    {activeThread.topology} · {actorMatrixLabel(activeThread.actorMatrix)}
                  </span>
                </div>
              </div>

              {streamingThreadId === activeThread.id ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  aria-label="Stop reply"
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim() || sending}
                  data-testid="messaging-send-btn"
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[#0F5132] px-4 text-xs font-medium text-white hover:bg-[#0B3D25] disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send</span>
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* New Thread Modal (1-way, 2-way, N-way across H2H, H2M, M2M) */}
      {newThreadModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="New thread"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-[#0F141C]">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-950 dark:text-white">New Thread</h2>
              <button
                type="button"
                onClick={onCloseNewThreadModal}
                aria-label="Close new thread dialog"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateThread} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="new-thread-title"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Thread name (optional)
                </label>
                <input
                  id="new-thread-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Leave blank for automatic name"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-100"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Choose contacts (0 for 1-way, 1 for 2-way, 2+ for N-way)
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
                    {previewTopology}
                  </span>
                </div>

                <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                  {snap.contacts.map((c) => {
                    const checked = selectedPrismIds.includes(c.prismId);
                    return (
                      <label
                        key={c.id}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition-colors ${
                          checked
                            ? 'border-emerald-500 bg-emerald-50/60 dark:border-emerald-600 dark:bg-emerald-950/30'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-[#141B26]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedPrismIds((prev) =>
                                prev.includes(c.prismId)
                                  ? prev.filter((id) => id !== c.prismId)
                                  : [...prev, c.prismId],
                              )
                            }
                            className="rounded border-slate-300 text-emerald-600"
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-slate-900 dark:text-slate-100">
                              {c.name}
                            </span>
                            <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {c.tagline}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {c.kind === 'agent' ? 'Helper' : 'Human'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {selectedContactsCount >= 2 && (
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={excludeSelf}
                    onChange={(e) => setExcludeSelf(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Exclude myself (connect only the selected contacts)</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onCloseNewThreadModal}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="confirm-create-thread-btn"
                  className="rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-medium text-white hover:bg-[#0B3D25]"
                >
                  Create Thread
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Contacts Directory Modal */}
      {contactsModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Contacts"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-[#0F141C]">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-950 dark:text-white">Contacts</h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  People and helpers you can message directly or invite into any thread.
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseContactsModal}
                aria-label="Close contacts dialog"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 max-h-64 space-y-2 overflow-y-auto">
              {snap.contacts.map((c) => (
                <div
                  key={c.id}
                  data-testid={`contact-row-${c.prismId}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 dark:border-slate-800 dark:bg-[#141B26]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                        c.kind === 'agent'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {c.kind === 'agent' ? (
                        <Sparkles className="h-4 w-4" />
                      ) : (
                        <User className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {c.name}
                        </span>
                        <span className="rounded-full bg-white px-1.5 py-0.2 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-300">
                          {c.kind === 'agent' ? 'Helper' : 'Human'}
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {c.tagline}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {activeThread &&
                      activeThread.source === 'local' &&
                      !activeThread.participants.some((p) => p.prismId === c.prismId) && (
                        <button
                          type="button"
                          onClick={() => {
                            store.addParticipantToThread(activeThread.id, c);
                            onCloseContactsModal();
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0F141C] dark:text-slate-200"
                        >
                          Add to thread
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => handleStartDirectMessage(c)}
                      className="rounded-lg bg-[#0F5132] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0B3D25]"
                    >
                      Message
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => handleCreateContact(e, false)}
              className="mt-4 space-y-2 border-t border-slate-200 pt-3.5 dark:border-slate-800"
            >
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Add new contact
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Display name"
                  aria-label="Contact display name"
                  className="min-w-36 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-100"
                />
                <input
                  type="text"
                  value={contactHandle}
                  onChange={(e) => setContactHandle(e.target.value)}
                  placeholder="Handle (optional)"
                  aria-label="Contact handle"
                  className="w-32 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setContactKind('human')}
                    className={`rounded-lg px-3 py-1 text-xs font-medium ${
                      contactKind === 'human'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    Human
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactKind('agent')}
                    className={`rounded-lg px-3 py-1 text-xs font-medium ${
                      contactKind === 'agent'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    Helper
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={!contactName.trim()}
                  data-testid="save-new-contact-btn"
                  className="rounded-xl bg-[#0F5132] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0B3D25] disabled:opacity-40"
                >
                  Save Contact
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
