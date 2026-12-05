/**
 * Proposals and Stewards in the VerdantUI Space. A proposal is created in the Space, refined by
 * its named refiners, agreed on one exact revision, promoted, then signed by the stewards of its
 * context. Stewards are contextual: they come from signed Space events, starting from a bootstrap
 * declaration by a signer this build already trusts as a release root. Nothing here names a person.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FC } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  MessageSquare,
  PenLine,
  Send,
  ShieldCheck,
  ShieldX,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { VerdantReleaseSignatureAction } from './VerdantReleaseSignatureAction';
import type { HumanReleaseIssuerSession } from '../engine/verdantHumanReleaseSession';
import { getVerdantStitchSyncClient, verifyStitchEventSignature, type StitchThreadEvent } from '../engine/verdantStitchSync';
import { stewardBootstrapDeclarations, stewardEnrollmentRoute } from '../engine/verdantStewardEnrollmentRoute';
import { governanceRecords, reviewAdmission, reviewThreshold, STEWARD_ACTIONS, stewardReview } from '../engine/verdantStewardReview';
import type { StewardAction } from '../engine/verdantStewardship';
import { releaseGrantKeys } from '../engine/verdantUiProgram';
import {
  REQUIRED_RELEASE_GATES,
  SPACE_AGREEMENT_SCHEMA,
  SPACE_COMMENT_SCHEMA,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
  discussionOf,
  evaluateProposalSignState,
  foldSpaceProposals,
  type SpaceProposal,
} from '../engine/verdantSpaceProposals';
import {
  STEWARD_BOOTSTRAP_SCHEMA,
  STEWARD_ENROLLMENT_SCHEMA,
  foldStewardship,
  mayAct,
  signedByKeys,
  stewardsOf,
} from '../engine/verdantStewardship';

const requiresGateInventory = (context: string) => context === 'releases';

const STATUS_LABEL: Record<SpaceProposal['status'], string> = {
  refining: 'Being refined',
  promoted: 'Ready for steward signature',
  signed: 'Signed',
  withdrawn: 'Withdrawn',
};

/** A proposal's own discussion: comments and signed steps in order, with a reply box. */
type ProposalsPanelStitchClient = Pick<
  ReturnType<typeof getVerdantStitchSyncClient>,
  'subscribe' | 'getSnapshot' | 'sendEvent'
>;

const ProposalDiscussion: FC<{ readonly proposalId: string; readonly threadId: string | undefined; readonly revisions: readonly { readonly number: number; readonly digest: string }[]; readonly stitchClient?: ProposalsPanelStitchClient }> = ({ proposalId, threadId, revisions, stitchClient }) => {
  const client = stitchClient ?? getVerdantStitchSyncClient();
  const snap = useSyncExternalStore((cb) => client.subscribe(cb), () => client.getSnapshot(), () => client.getSnapshot());
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  // The revision the author is reading, fixed when the draft starts so a newer revision never
  // captures a comment written about text the author has not read.
  const [seenDigest, setSeenDigest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const thread = snap.threads.find((t) => t.id === threadId);
  const members = thread ? thread.participants.map((p) => p.prismId) : [];
  const entries = threadId ? discussionOf(snap.eventsByThread[threadId] ?? [], proposalId, members) : [];
  const comments = entries.filter((e) => e.kind === 'comment').length;
  const name = (id: string) => (id === snap.localPrismId ? 'You' : id);
  const latestRev = revisions[revisions.length - 1];
  const revNumber = (digest?: string) => revisions.find((r) => r.digest === digest)?.number;
  return (
    <div className="mt-3 border-t border-slate-100 pt-2 dark:border-slate-800">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
        <MessageSquare className="h-3.5 w-3.5" /> Discussion ({comments})
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <ol className="space-y-1.5" aria-label={`Discussion of ${proposalId}`}>
            {entries.map((e) => (
              <li key={e.id} className={e.kind === 'step' ? 'text-[11px] text-slate-500' : 'text-xs text-slate-800 dark:text-slate-100'}>
                <span className="font-semibold">{name(e.author)}</span> {e.kind === 'step' ? e.text : null}
                <span className="ml-1 text-slate-400">{new Date(e.at).toLocaleString()}</span>
                {e.kind === 'comment' && (
                  <span className="ml-1 text-slate-400">
                    {revNumber(e.revisionDigest) !== undefined ? `on revision ${revNumber(e.revisionDigest)}` : 'revision unspecified'}
                  </span>
                )}
                {e.kind === 'comment' && <p className="mt-0.5 whitespace-pre-wrap">{e.text}</p>}
              </li>
            ))}
          </ol>
          {thread && (
            <form
              className="flex gap-2"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!text.trim() || !threadId) return;
                setBusy(true);
                void client
                  .sendEvent({ threadId, kind: 'message', body: text, data: { schema: SPACE_COMMENT_SCHEMA, proposalId, ...((seenDigest ?? latestRev?.digest) ? { revisionDigest: seenDigest ?? latestRev!.digest } : {}) } })
                  .then((res) => {
                    setBusy(false);
                    if (res.ok) {
                      setText('');
                      setSeenDigest(null);
                    }
                    setNote(res.ok ? null : `Not sent: ${res.error ?? 'unknown error'}`);
                  });
              }}
            >
              <input aria-label={`Comment on ${proposalId}`} value={text} onChange={(ev) => {
                  if (seenDigest === null && latestRev) setSeenDigest(latestRev.digest);
                  setText(ev.target.value);
                }} placeholder="Comment on this proposal" className="h-8 flex-1 rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-slate-600 dark:bg-[#141B26]" />
              <button type="submit" disabled={busy || !text.trim()} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0F5132] px-3 text-xs font-semibold text-white disabled:opacity-50">
                <Send className="h-3.5 w-3.5" /> Send
              </button>
            </form>
          )}
          {seenDigest && latestRev && seenDigest !== latestRev.digest && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              Revision {latestRev.number} was published while you wrote. Your comment stays on revision {revNumber(seenDigest)}, the one you read.{' '}
              <button type="button" className="underline" onClick={() => setSeenDigest(latestRev.digest)}>
                I've reviewed revision {latestRev.number}
              </button>
            </p>
          )}
          {note && <p className="text-[11px] text-rose-700">{note}</p>}
        </div>
      )}
    </div>
  );
};

export interface InCardSignFeedback {
  readonly state: 'sending' | 'admitted' | 'refused';
  readonly message: string;
  readonly code?: string;
  readonly eventId?: string;
}

export interface VerdantSpaceProposalsPanelProps {
  /** Supplied only by an installed host authenticated as the human steward to the release issuer. */
  readonly humanReleaseSession?: HumanReleaseIssuerSession;
  readonly selectedProposalId?: string | null;
  readonly onSelectProposal?: (proposalId: string | null) => void;
  readonly stitchClient?: ProposalsPanelStitchClient;
  readonly rootGrantKeys?: ReadonlyArray<{ readonly publicKeyXY: readonly [string, string] }>;
}

export const VerdantSpaceProposalsPanel: FC<VerdantSpaceProposalsPanelProps> = ({
  selectedProposalId,
  onSelectProposal,
  stitchClient,
  rootGrantKeys,
  humanReleaseSession,
}) => {
  const client = stitchClient ?? getVerdantStitchSyncClient();
  const snap = useSyncExternalStore((cb) => client.subscribe(cb), () => client.getSnapshot(), () => client.getSnapshot());
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const [signFeedback, setSignFeedback] = useState<Record<string, InCardSignFeedback>>({});
  const [context, setContext] = useState('');
  const [work, setWork] = useState('');
  const reviewSending = useRef(false);
  const [actionDrafts, setActionDrafts] = useState<Record<string, readonly StewardAction[]>>({});
  const [thresholdDraft, setThresholdDraft] = useState<Record<string, string>>({});

  const activeSelectedId = selectedProposalId !== undefined ? selectedProposalId : localSelectedId;
  const selectProposal = (id: string | null) => {
    setLocalSelectedId(id);
    onSelectProposal?.(id);
  };

  const isRootKey = useMemo(() => signedByKeys(rootGrantKeys ?? releaseGrantKeys()), [rootGrantKeys]);
  const { allEvents, proposals, stewardship, threadOf, roots, spaceThread } = useMemo(() => {
    const threadOf = new Map<string, string>();
    const events = Object.entries(snap.eventsByThread).flatMap(([threadId, evs]) =>
      evs.map((e) => {
        threadOf.set(e.id, threadId);
        return e;
      }),
    );
    const stewardship = foldStewardship(events, isRootKey);
    // Prism IDs seen signing with a release steward key (the viewer included, once it has signed).
    const roots = new Set(events.filter((e) => isRootKey(e)).map((e) => e.senderPrismId));
    const proposals = foldSpaceProposals(events, {
      stewardsOf: (ctx, at) => stewardsOf(stewardship.grants, ctx, at),
      threshold: (ctx) => stewardship.thresholds[ctx],
      maySign: (signer, ctx, at) => mayAct(stewardship.grants, signer, ctx, 'publish', at).ok,
      requireNonEmptyGates: requiresGateInventory,
      requiredGates: (ctx, p) =>
        ctx === 'releases'
          ? [...new Set([...REQUIRED_RELEASE_GATES, ...p.declaredGates])]
          : p.declaredGates,
    });
    const boot = events.find(
      (e) => (e.data as { schema?: unknown } | undefined)?.schema === STEWARD_BOOTSTRAP_SCHEMA && roots.has(e.senderPrismId),
    );
    const firstProposalThread = proposals.length ? threadOf.get(proposals[0]!.revisions[0]!.eventId) ?? null : null;
    return { allEvents: events, proposals, stewardship, threadOf, roots, spaceThread: boot ? threadOf.get(boot.id) ?? null : firstProposalThread };
  }, [snap, isRootKey]);

  const declarations = useMemo(() => stewardBootstrapDeclarations(snap, isRootKey), [snap, isRootKey]);
  const governance = useMemo(() => governanceRecords(snap), [snap]);
  const [signatures, setSignatures] = useState<ReadonlyMap<StitchThreadEvent, boolean>>(new Map());
  useEffect(() => {
    const unchecked = governance.filter(event => !signatures.has(event));
    if (!unchecked.length) return;
    let current = true;
    void Promise.all(unchecked.map(async event => [event, await verifyStitchEventSignature(event).then(v => v.ok, () => false)] as const))
      .then(results => { if (current) setSignatures(previous => new Map([...previous, ...results])); });
    return () => { current = false; };
  }, [governance, signatures]);
  const enrollmentRoute = stewardEnrollmentRoute(snap, context, declarations, signatures);

  const review = useMemo(() => stewardReview(snap, signatures, isRootKey, Date.now()), [snap, signatures, isRootKey]);
  const me = snap.localPrismId;
  const contexts = [...new Set(stewardship.grants.filter((g) => !g.revokedAt).map((g) => g.context))].sort();
  // Contexts that proposals name but nobody stewards yet: a trusted release root may bootstrap them.
  const unstewarded = [...new Set(proposals.map((p) => p.context).filter((c) => c && !contexts.includes(c)))].sort();
  const isRoot = !!me && roots.has(me);

  const send = async (key: string, threadId: string | null | undefined, body: string, data: Record<string, unknown>) => {
    if (!threadId) {
      setNote('This Space has no thread you are a member of yet.');
      return;
    }
    setBusy(key);
    setNote(null);
    const res = await client.sendEvent({ threadId, kind: 'frame-update', body, data });
    setBusy(null);
    setNote(res.ok ? 'Signed and sent.' : `Not sent: ${res.error ?? 'unknown error'}`);
  };

  const submitReview = async (key: string, reviewContext: string, decide: (current: ReturnType<typeof stewardReview>) => ReturnType<typeof reviewAdmission>) => {
    if (reviewSending.current) return;
    const latest = client.getSnapshot();
    if (!me || latest.localPrismId !== me) {
      setNote('Your signing identity changed. Review the application again.');
      return;
    }
    const expected = decide(review);
    const current = stewardReview(latest, signatures, isRootKey, Date.now());
    const decision = decide(current);
    if (!decision.ok) {
      setNote(decision.message);
      return;
    }
    if (!expected.ok || expected.threadId !== decision.threadId ||
        review.state.thresholds[reviewContext] !== current.state.thresholds[reviewContext]) {
      setNote('The governance records changed. Review the updated signing conditions.');
      return;
    }
    reviewSending.current = true;
    try {
      await send(key, decision.threadId, decision.body, decision.data);
    } catch (error) {
      setBusy(null);
      setNote(error instanceof Error ? error.message : 'The signature could not be sent.');
    } finally {
      reviewSending.current = false;
    }
  };

  const signProposal = async (p: SpaceProposal, threadId: string | undefined, revisionNumber: number, revisionDigest: string) => {
    if (p.context === 'releases') return; // Release signatures are submitted to the authenticated human issuer.
    selectProposal(p.id);
    if (!threadId) {
      setSignFeedback((prev) => ({
        ...prev,
        [p.id]: {
          state: 'refused',
          code: 'ERR_UNKNOWN_THREAD',
          message: 'This Space has no thread you are a member of yet.',
        },
      }));
      return;
    }
    const key = `s:${p.id}`;
    setBusy(key);
    setSignFeedback((prev) => ({
      ...prev,
      [p.id]: { state: 'sending', message: `Signing revision ${revisionNumber} and sending to thread…` },
    }));
    const res = await client.sendEvent({
      threadId,
      kind: 'frame-update',
      body: `Steward signature on ${p.id} revision ${revisionNumber}`,
      data: { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: p.id, revisionDigest },
    });
    setBusy(null);
    if (!res.ok) {
      setSignFeedback((prev) => ({
        ...prev,
        [p.id]: {
          state: 'refused',
          code: 'ERR_UNSIGNED_RELEASE',
          message: res.error ?? 'Signature could not be sent.',
        },
      }));
      return;
    }
    const postEvents = res.event ? [...allEvents, res.event] : allEvents;
    const isRootKey = signedByKeys(rootGrantKeys ?? releaseGrantKeys());
    const postStewardship = foldStewardship(postEvents, isRootKey);
    const [after] = foldSpaceProposals(
      postEvents.filter((e) => (e.data as { proposalId?: unknown } | undefined)?.proposalId === p.id),
      {
        stewardsOf: (ctx, at) => stewardsOf(postStewardship.grants, ctx, at),
        threshold: (ctx) => postStewardship.thresholds[ctx],
        maySign: (signer, ctx, at) => mayAct(postStewardship.grants, signer, ctx, 'publish', at).ok,
        requireNonEmptyGates: requiresGateInventory,
        requiredGates: (ctx, prop) =>
          ctx === 'releases'
            ? [...new Set([...REQUIRED_RELEASE_GATES, ...prop.declaredGates])]
            : prop.declaredGates,
      },
    );
    const admitted = res.event && after?.signatures?.find((s) => s.eventId === res.event!.id);
    if (admitted) {
      setSignFeedback((prev) => ({
        ...prev,
        [p.id]: {
          state: 'admitted',
          eventId: admitted.eventId,
          message: `Signature admitted (${admitted.eventId}) on revision ${revisionNumber}.`,
        },
      }));
    } else {
      const latestRefusal = after?.refusals[after.refusals.length - 1] ?? 'Signature was not admitted.';
      setSignFeedback((prev) => ({
        ...prev,
        [p.id]: {
          state: 'refused',
          code: 'ERR_UNSIGNED_RELEASE',
          message: latestRefusal,
        },
      }));
    }
  };

  return (
    <div className="space-y-6">
      <section aria-label="Proposals" className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Proposals</h2>
        {proposals.length === 0 ? (
          <p className="text-sm text-slate-500">No proposals in this Space that you can see.</p>
        ) : (
          <ul className="space-y-3">
            {proposals.map((p) => {
              const latest = p.revisions[p.revisions.length - 1]!;
              const threadId = threadOf.get(p.revisions[0]!.eventId);
              const isRefiner = !!me && p.refiners.includes(me);
              const now = Date.now();
              const isSteward = !!me && stewardsOf(stewardship.grants, p.context, now).includes(me);
              const mayPublish = !!me && mayAct(stewardship.grants, me, p.context, 'publish', now).ok;
              const signState = evaluateProposalSignState(p, {
                viewerPrismId: me,
                isSteward,
                mayPublish,
                threshold: stewardship.thresholds[p.context],
                requireNonEmptyGates: requiresGateInventory(p.context),
                requiredGates: p.context === 'releases' ? [...new Set([...REQUIRED_RELEASE_GATES, ...p.requiredGates])] : undefined,
              });
              const isSelected = activeSelectedId === p.id;
              const feedback = signFeedback[p.id];
              const passedGates = signState.gateStatuses.filter((g) => g.state === 'passed').length;
              const signedByList = p.signedBy ?? [];
              const isRelease = p.context === 'releases';
              const signedByMe = !isRelease && Boolean(me && signedByList.includes(me));
              return (
                <li
                  key={p.id}
                  data-testid={`proposal-card-${p.id}`}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => selectProposal(isSelected ? null : p.id)}
                  className={`cursor-pointer rounded-xl border bg-white p-4 transition-colors dark:bg-[#0F141C] ${
                    isSelected
                      ? 'border-[#0F5132] ring-1 ring-[#0F5132]/30 dark:border-emerald-500'
                      : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {isSelected ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        )}
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{latest.title || p.id}</p>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{latest.summary}</p>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Context {p.context} · revision {latest.number} · <span className="font-mono">{latest.digest.slice(0, 24)}</span>
                        {signState.gateStatuses.length > 0 && (
                          <span>
                            {' '}
                            · {passedGates}/{signState.gateStatuses.length} gates passed
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {signedByMe && (
                        <span
                          data-testid={`proposal-signed-by-you-${p.id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                        >
                          <ShieldCheck className="h-3 w-3" /> Signed by you
                        </span>
                      )}
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {isRelease && p.status === 'promoted' ? 'Promoted' : isRelease && p.status === 'signed' ? 'Signature recorded in room' : STATUS_LABEL[p.status]}
                      </span>
                    </div>
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Agreement on the latest revision">
                    {p.refiners.map((r) => (
                      <li key={r} className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2 py-0.5 text-[11px] dark:border-slate-700">
                        {p.agreedOnLatest.includes(r) ? <CheckCircle2 className="h-3 w-3 text-emerald-600" /> : <CircleDashed className="h-3 w-3 text-slate-400" />}
                        {r}
                      </li>
                    ))}
                  </ul>

                  {isSelected && (
                    <div
                      className="mt-3 space-y-3 rounded-lg border border-slate-200/80 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-[#141B26]/70"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {signState.qualificationRun && (
                        <div
                          data-testid={`proposal-qualification-${p.id}`}
                          className="rounded-md border border-slate-200 bg-white p-2 text-[11px] dark:border-slate-700 dark:bg-[#0F141C]"
                        >
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            Studio qualification run <span className="font-mono">{signState.qualificationRun.runId}</span> ({signState.qualificationRun.state})
                          </p>
                          {(signState.qualificationRun.candidateTree || signState.qualificationRun.candidateCommit) && (
                            <p className="mt-0.5 font-mono text-slate-600 dark:text-slate-300">
                              {signState.qualificationRun.candidateCommit ? `commit ${signState.qualificationRun.candidateCommit.slice(0, 12)}` : ''}
                              {signState.qualificationRun.candidateCommit && signState.qualificationRun.candidateTree ? ' · ' : ''}
                              {signState.qualificationRun.candidateTree ? `tree ${signState.qualificationRun.candidateTree.slice(0, 12)}` : ''}
                            </p>
                          )}
                          {signState.qualificationRun.assessorBindingId && (
                            <p className="mt-0.5 font-mono text-slate-600 dark:text-slate-300">
                              assessor {signState.qualificationRun.assessorBindingId}
                              {signState.qualificationRun.assessorBindingSha256 ? ` (${signState.qualificationRun.assessorBindingSha256.slice(0, 12)}…)` : ''}
                            </p>
                          )}
                          {signState.qualificationRun.missingBindings.length > 0 && (
                            <p className="mt-1 font-medium text-amber-800 dark:text-amber-200">
                              Missing Studio bindings: {signState.qualificationRun.missingBindings.join(', ')}
                            </p>
                          )}
                        </div>
                      )}
                      {(signState.gateStatuses.length > 0 || requiresGateInventory(p.context)) && <div data-testid={`proposal-gates-${p.id}`}>
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          Required gates for revision {latest.number} ({passedGates}/{signState.gateStatuses.length} passed)
                        </p>
                        {signState.gateStatuses.length === 0 ? (
                          <p className="mt-1 text-[11px] font-medium text-rose-800 dark:text-rose-200">
                            ERR_NO_REQUIRED_GATES: Signing is locked until at least one required verification gate is declared and attested.
                          </p>
                        ) : (
                          <ul className="mt-1.5 grid grid-cols-1 gap-1 sm:grid-cols-2">
                            {signState.gateStatuses.map((g) => (
                              <li
                                key={g.gate}
                                data-testid={`proposal-gate-${p.id}-${g.gate}`}
                                className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-[#0F141C]"
                              >
                                <span className="font-mono text-slate-800 dark:text-slate-200">{g.gate}</span>
                                {g.state === 'passed' ? (
                                  <span
                                    className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"
                                    title={[
                                      g.receipt?.signer ? `assessor ${g.receipt.signer}` : null,
                                      g.receipt?.assessorBindingId ? `binding ${g.receipt.assessorBindingId}` : null,
                                      g.receipt?.candidateTree ? `tree ${g.receipt.candidateTree.slice(0, 12)}` : null,
                                      g.receipt?.chromiumCases?.length ? `chromium: ${g.receipt.chromiumCases.join(', ')}` : null,
                                    ].filter(Boolean).join(' · ') || undefined}
                                  >
                                    <CheckCircle2 className="h-3 w-3" /> passed ({g.receipt?.eventId})
                                    {g.receipt?.chromiumCases?.length ? ` · chromium(${g.receipt.chromiumCases.length})` : ''}
                                  </span>
                                ) : g.state === 'failed' ? (
                                  <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300" title={g.receipt?.reason ?? 'gate failed'}>
                                    <XCircle className="h-3 w-3" /> failed{g.receipt?.reason ? `: ${g.receipt.reason}` : ''}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                                    <CircleDashed className="h-3 w-3" /> missing
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>}

                      <div data-testid={`proposal-signatures-${p.id}`}>
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {isRelease ? 'Steward signatures recorded in room' : 'Admitted steward signatures'} (
                          {signState.threshold !== undefined
                            ? `${signState.admittedSignatures.length} of ${signState.threshold} required`
                            : `${signState.admittedSignatures.length}; threshold not recorded`}
                          )
                        </p>
                        {signState.admittedSignatures.length === 0 ? (
                          <p className="mt-1 text-[11px] text-slate-500">No admitted steward signatures on revision {latest.number} yet.</p>
                        ) : (
                          <ul className="mt-1 space-y-1">
                            {signState.admittedSignatures.map((sig) => (
                              <li key={sig.eventId} className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-800 dark:text-emerald-300">
                                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                                <span className="font-mono">{sig.signer}</span>
                                <span className="font-mono text-slate-500">({sig.eventId})</span>
                                <span className="text-slate-500">{new Date(sig.at).toLocaleString()}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {(signState.refusalCode || p.refusals.length > 0) && (
                        <div
                          data-testid={`proposal-refusals-${p.id}`}
                          className="space-y-1 rounded-md border border-rose-200 bg-rose-50/80 p-2 text-[11px] text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200"
                        >
                          {signState.refusalCode && (
                            <p className="flex items-start gap-1.5 font-medium">
                              <ShieldX className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                <span className="font-mono">{signState.refusalCode}</span>: {signState.refusalReason}
                              </span>
                            </p>
                          )}
                          {p.refusals.map((ref, idx) => (
                            <p key={idx} className="flex items-start gap-1.5">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{ref}</span>
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    {p.status === 'refining' && isRefiner && !p.agreedOnLatest.includes(me!) && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void send(`a:${p.id}`, threadId, `Agree to ${p.id} revision ${latest.number}`, { schema: SPACE_AGREEMENT_SCHEMA, proposalId: p.id, revisionDigest: latest.digest })}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:text-slate-100"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Agree to revision {latest.number}
                      </button>
                    )}
                    {isRelease && isSteward && p.status !== 'withdrawn' && (
                      <VerdantReleaseSignatureAction key={JSON.stringify([threadId, me, latest.digest])}
                        session={humanReleaseSession} eligible={signState.canSign && busy === null} refusal={signState.refusalReason}
                        scope={{threadId: threadId ?? '', viewerPrismId: me ?? '', proposalId: p.id, revisionDigest: latest.digest}} />
                    )}
                    {!isRelease && isSteward && !signedByMe && p.status !== 'withdrawn' && (
                      <button
                        type="button"
                        data-testid={`proposal-sign-${p.id}`}
                        disabled={busy !== null || !signState.canSign}
                        aria-disabled={busy !== null || !signState.canSign}
                        title={signState.canSign ? `Sign revision ${latest.number} as steward` : signState.refusalReason ?? 'Cannot sign yet'}
                        onClick={() => void signProposal(p, threadId, latest.number, latest.digest)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 text-xs font-semibold text-white hover:bg-[#0B3D25] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <PenLine className="h-3.5 w-3.5" /> Sign as steward of {p.context}
                      </button>
                    )}
                    {signedByMe && (
                      <span
                        data-testid={`proposal-signer-summary-${p.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        Signed by you ({signedByList.length}: {signedByList.join(', ')})
                      </span>
                    )}
                    {p.status === 'promoted' && stewardship.thresholds[p.context] === undefined && (
                      <span className="text-[11px] text-amber-700 dark:text-amber-300">
                        {signedByMe
                          ? `Go to Stewards → Record threshold for ${p.context} to finalize.`
                          : `No signing threshold is recorded for ${p.context} yet.`}
                      </span>
                    )}
                  </div>
                  {feedback && (
                    <p
                      data-testid={`proposal-sign-feedback-${p.id}`}
                      role="status"
                      aria-live="polite"
                      onClick={(e) => e.stopPropagation()}
                      className={`mt-2 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                        feedback.state === 'admitted'
                          ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                          : feedback.state === 'refused'
                            ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {feedback.code ? `${feedback.code}: ` : ''}
                      {feedback.message}
                    </p>
                  )}
                  <div onClick={(e) => e.stopPropagation()}>
                    <ProposalDiscussion proposalId={p.id} threadId={threadId} revisions={p.revisions} stitchClient={stitchClient} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label="Stewards" className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Stewards</h2>
        {isRoot && unstewarded.length > 0 && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
            <p>No one stewards {unstewarded.join(', ')} yet. As a signer this build trusts for releases, you can declare yourself their first steward. It covers only these contexts.</p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void send('boot', spaceThread, `Bootstrap steward declaration for ${unstewarded.join(', ')}`, { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: unstewarded })}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              <PenLine className="h-3.5 w-3.5" /> Declare myself first steward of {unstewarded.join(', ')}
            </button>
          </div>
        )}
        {contexts.length === 0 ? (
          <p className="text-sm text-slate-500">No stewards are recorded in a thread you are a member of.</p>
        ) : (
          <ul className="space-y-1.5">
            {contexts.map((c) => (
              <li key={c} className="text-xs text-slate-700 dark:text-slate-200">
                <span className="font-semibold">{c}</span>: {stewardsOf(stewardship.grants, c, Date.now()).join(', ')}
                {stewardship.thresholds[c] !== undefined ? ` · ${stewardship.thresholds[c]} to sign` : ' · threshold not recorded'}
                {me && mayAct(review.state.grants, me, c, 'maintain', review.at).ok && (
                  <span className="ml-2 inline-flex items-center gap-1">
                    <input
                      aria-label={`Signatures required for ${c}`}
                      inputMode="numeric"
                      value={thresholdDraft[c] ?? ''}
                      onChange={(e) => setThresholdDraft((d) => ({ ...d, [c]: e.target.value }))}
                      placeholder="signers"
                      className="h-6 w-16 rounded border border-slate-300 bg-white px-1 text-[11px] dark:border-slate-600 dark:bg-[#141B26]"
                    />
                    <button
                      type="button"
                      disabled={busy !== null || !reviewThreshold(review, c, thresholdDraft[c] ?? '').ok}
                      onClick={() => void submitReview(`t:${c}`, c, current => reviewThreshold(current, c, thresholdDraft[c] ?? ''))}
                      className="h-6 rounded border border-slate-300 px-2 text-[11px] font-semibold disabled:opacity-50 dark:border-slate-600"
                    >
                      Record threshold
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {review.state.enrollments.map(application => {
          const canReview = !!me && me !== application.applicant && mayAct(review.state.grants, me, application.context, 'maintain', review.at).ok;
          if (!canReview && application.applicant !== me) return null;
          const grant = review.state.grants.find(entry => entry.enrollment === application.id);
          const pending = review.state.pendingAdmissions.get(application.id);
          const selected = pending?.actions ?? actionDrafts[application.id] ?? [];
          const threshold = review.state.thresholds[application.context];
          const decision = reviewAdmission(review, application.id, selected);
          const room = review.verified.find(event => event.id === application.id)?.threadId;
          return (
            <article key={application.id} aria-label={`Steward application from ${application.applicant} for ${application.context}`} className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <h3 className="font-semibold">{application.applicant} requested stewardship of {application.context}</h3>
              <p>{application.work}</p>
              {application.evidence.map((item, index) => <p key={index}>{item}</p>)}
              <p>{application.id} · {room} · <time dateTime={application.at}>{new Date(application.at).toLocaleString()}</time></p>
              {grant ? <p>Granted {grant.actions.join(', ')} by {grant.grantedBy.join(', ')}.</p> : (
                <>
                  <p>{pending?.signers.length ?? 0} signatures{threshold ? ` of ${threshold} required` : ' · threshold not recorded'}{pending?.signers.length ? ` · ${pending.signers.join(', ')}` : ''}</p>
                  {canReview && (
                    <>
                      <fieldset disabled={busy !== null || !!pending} className="flex flex-wrap gap-3">
                        <legend>Permissions to grant</legend>
                        {STEWARD_ACTIONS.map(action => (
                          <label key={action} className="inline-flex items-center gap-1">
                            <input type="checkbox" checked={selected.includes(action)} onChange={event => {
                              const checked = event.target.checked;
                              setActionDrafts(previous => {
                                const values = previous[application.id] ?? [];
                                return { ...previous, [application.id]: checked ? [...values, action] : values.filter(item => item !== action) };
                              });
                            }} />
                            {action}
                          </label>
                        ))}
                      </fieldset>
                      <button type="button" disabled={busy !== null || !decision.ok} className="rounded border px-2 py-1 font-semibold disabled:opacity-50"
                        onClick={() => void submitReview(`grant:${application.id}`, application.context, current => reviewAdmission(current, application.id, selected))}>
                        Sign admission
                      </button>
                      {!decision.ok && <p>{decision.message}</p>}
                    </>
                  )}
                </>
              )}
            </article>
          );
        })}
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
          onSubmit={(e) => {
            e.preventDefault();
            if (!me || !context.trim() || !work.trim()) return;
            const latest = client.getSnapshot();
            const destination = stewardEnrollmentRoute(latest, context, stewardBootstrapDeclarations(latest, isRootKey), signatures);
            if (!destination.threadId || destination.threadId !== enrollmentRoute.threadId || latest.localPrismId !== me) {
              setNote(destination.threadId ? 'The enrollment destination changed. Review it and submit again.' : destination.message);
              return;
            }
            void send('enroll', destination.threadId, `Steward enrollment request for ${context.trim()}`, {
              schema: STEWARD_ENROLLMENT_SCHEMA,
              applicant: me,
              context: context.trim(),
              work: work.trim(),
              evidence: [],
            });
          }}
        >
          <label className="flex flex-col text-[11px] text-slate-600 dark:text-slate-300">
            Context
            <input value={context} onChange={(e) => setContext(e.target.value)} placeholder="e.g. releases" className="mt-0.5 h-8 rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-slate-600 dark:bg-[#141B26]" />
          </label>
          <label className="flex min-w-[12rem] flex-1 flex-col text-[11px] text-slate-600 dark:text-slate-300">
            Work you can take on there
            <input value={work} onChange={(e) => setWork(e.target.value)} className="mt-0.5 h-8 rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-slate-600 dark:bg-[#141B26]" />
          </label>
          <button type="submit" disabled={busy !== null || !enrollmentRoute.threadId || !work.trim()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 disabled:opacity-50 dark:border-slate-600 dark:text-slate-100">
            <UserPlus className="h-3.5 w-3.5" /> Ask to be a steward
          </button>
          <p role="status" className="w-full text-xs text-slate-600 dark:text-slate-300">{enrollmentRoute.message}</p>
        </form>
        {note && <p className="text-xs text-slate-600 dark:text-slate-300">{note}</p>}
      </section>
    </div>
  );
};
