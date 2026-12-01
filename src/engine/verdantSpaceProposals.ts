/**
 * VerdantUI Space proposals: created in the Space, refined as revisions by the proposal's named
 * refiners, agreed by each refiner's signature over one exact revision digest, promoted once every
 * refiner agrees on the latest revision, and only then put before the context's stewards to sign.
 *
 * Every step is a signed thread event in the Space (signature, digest and member checks happen in
 * the sync layer). This module folds those events into proposal state; it never trusts a body.
 * Requested by the first steward in Verdant evt-2a84af9f9c8a.
 */

export const SPACE_PROPOSAL_SCHEMA = 'verdant-ui/space-proposal/1' as const;
export const SPACE_REVISION_SCHEMA = 'verdant-ui/space-proposal-revision/1' as const;
export const SPACE_AGREEMENT_SCHEMA = 'verdant-ui/space-proposal-agreement/1' as const;
export const SPACE_PROMOTION_SCHEMA = 'verdant-ui/space-proposal-promotion/1' as const;
export const SPACE_STEWARD_SIGNATURE_SCHEMA = 'verdant-ui/space-proposal-signature/1' as const;
export const SPACE_WITHDRAWAL_SCHEMA = 'verdant-ui/space-proposal-withdrawal/1' as const;

/** The subset of a verified thread event this module reads. */
export interface SpaceEvent {
  readonly id: string;
  readonly senderPrismId: string;
  readonly at: string;
  readonly data?: unknown;
}

export interface Revision {
  readonly number: number;
  readonly digest: string;
  readonly author: string;
  readonly eventId: string;
  readonly at: string;
  readonly title: string;
  readonly summary: string;
  readonly body: unknown;
}

export type ProposalStatus = 'refining' | 'promoted' | 'signed' | 'withdrawn';

export interface SpaceProposal {
  readonly id: string;
  readonly context: string;
  readonly proposer: string;
  readonly refiners: readonly string[];
  readonly revisions: readonly Revision[];
  /** Refiners whose agreement names the latest revision's digest. */
  readonly agreedOnLatest: readonly string[];
  readonly status: ProposalStatus;
  readonly promotedAt?: string;
  readonly signedBy?: readonly string[];
  readonly refusals: readonly string[];
}

type Data = Record<string, unknown>;
const data = (e: SpaceEvent): Data => (e.data && typeof e.data === 'object' ? (e.data as Data) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Fold Space events into proposals. `stewardsOf(context, at)` names who may sign for a context;
 * `threshold(context)` is the declared count (PrismId.thresholdMet), undefined when not declared.
 */
export function foldSpaceProposals(
  events: readonly SpaceEvent[],
  opts: {
    readonly stewardsOf: (context: string, at: number) => readonly string[];
    readonly threshold: (context: string) => number | undefined;
  },
): SpaceProposal[] {
  const ordered = [...events].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1));
  const byId = new Map<string, {
    id: string; context: string; proposer: string; refiners: string[]; revisions: Revision[];
    agreements: Map<string, string>; status: ProposalStatus; promotedAt?: string; signatures: Set<string>; refusals: string[];
  }>();
  for (const e of ordered) {
    const d = data(e);
    const schema = str(d.schema);
    if (schema === SPACE_PROPOSAL_SCHEMA) {
      const id = str(d.proposalId);
      const refiners = Array.isArray(d.refiners) ? [...new Set(d.refiners.map(str).filter(Boolean))] : [];
      if (!id || byId.has(id) || refiners.length === 0 || !refiners.includes(e.senderPrismId) || !str(d.digest)) continue;
      byId.set(id, {
        id, context: str(d.context), proposer: e.senderPrismId, refiners, agreements: new Map(), status: 'refining', signatures: new Set(), refusals: [],
        revisions: [{ number: 1, digest: str(d.digest), author: e.senderPrismId, eventId: e.id, at: e.at, title: str(d.title), summary: str(d.summary), body: d.body }],
      });
      continue;
    }
    const p = byId.get(str(d.proposalId));
    if (!p) continue;
    const latest = p.revisions[p.revisions.length - 1]!;
    const refuse = (why: string) => p.refusals.push(`${e.id}: ${why}`);
    if (schema === SPACE_REVISION_SCHEMA) {
      if (p.status !== 'refining') { refuse('revision after promotion'); continue; }
      if (!p.refiners.includes(e.senderPrismId)) { refuse('revision by a non-refiner'); continue; }
      if (Number(d.revision) !== latest.number + 1 || str(d.parent) !== latest.digest || !str(d.digest)) { refuse('revision does not extend the latest revision'); continue; }
      p.revisions.push({ number: latest.number + 1, digest: str(d.digest), author: e.senderPrismId, eventId: e.id, at: e.at, title: str(d.title) || latest.title, summary: str(d.summary) || latest.summary, body: d.body });
      p.agreements.clear();
    } else if (schema === SPACE_AGREEMENT_SCHEMA) {
      if (p.status !== 'refining') continue;
      if (!p.refiners.includes(e.senderPrismId)) { refuse('agreement by a non-refiner'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('agreement names a superseded revision'); continue; }
      p.agreements.set(e.senderPrismId, latest.digest);
    } else if (schema === SPACE_PROMOTION_SCHEMA) {
      if (p.status !== 'refining') continue;
      if (!p.refiners.includes(e.senderPrismId)) { refuse('promotion by a non-refiner'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('promotion names a superseded revision'); continue; }
      if (!p.refiners.every((r) => p.agreements.get(r) === latest.digest)) { refuse('promotion before every refiner agreed'); continue; }
      p.status = 'promoted';
      p.promotedAt = e.at;
    } else if (schema === SPACE_STEWARD_SIGNATURE_SCHEMA) {
      if (p.status !== 'promoted') { refuse('steward signature before promotion'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('signature names another revision'); continue; }
      if (!opts.stewardsOf(p.context, Date.parse(e.at)).includes(e.senderPrismId)) { refuse(`signer is not a steward of ${p.context}`); continue; }
      p.signatures.add(e.senderPrismId);
      const t = opts.threshold(p.context);
      if (t !== undefined && t >= 1 && p.signatures.size >= t) p.status = 'signed';
    } else if (schema === SPACE_WITHDRAWAL_SCHEMA) {
      if (e.senderPrismId !== p.proposer || p.status === 'signed') { refuse('withdrawal not allowed'); continue; }
      p.status = 'withdrawn';
    }
  }
  return [...byId.values()].map((p) => {
    const latest = p.revisions[p.revisions.length - 1]!;
    return {
      id: p.id,
      context: p.context,
      proposer: p.proposer,
      refiners: p.refiners,
      revisions: p.revisions,
      agreedOnLatest: p.refiners.filter((r) => p.agreements.get(r) === latest.digest || (p.status !== 'refining' && p.status !== 'withdrawn')),
      status: p.status,
      ...(p.promotedAt ? { promotedAt: p.promotedAt } : {}),
      ...(p.signatures.size ? { signedBy: [...p.signatures] } : {}),
      refusals: p.refusals,
    };
  });
}

/** Proposals a viewer should act on: refiners see refining ones, stewards see promoted ones. */
export function actionableFor(proposals: readonly SpaceProposal[], viewer: string, stewardsOf: (context: string) => readonly string[]): SpaceProposal[] {
  return proposals.filter((p) =>
    (p.status === 'refining' && p.refiners.includes(viewer) && !p.agreedOnLatest.includes(viewer)) ||
    (p.status === 'promoted' && stewardsOf(p.context).includes(viewer) && !(p.signedBy ?? []).includes(viewer)),
  );
}

/** The Space a thread belongs to, from its own signed events: a thread is a VerdantUI Space thread
 * when it was founded as one, i.e. its first content event is a Space proposal or stewardship event.
 *
 * A Space event posted later into an existing conversation never moves that conversation out of
 * the thread list: only the owner places an existing thread in a Space (explicit `threadSpaceMap`).
 * Roster notices (frame-updates without a Space schema) are not content and are skipped. The
 * founding event needs no current-membership check: ingest already refused events from non-members,
 * and a founder later removed from the roster must not drop the Space's own thread out of the Space. */
export const VERDANT_UI_SPACE = 'verdant-space:verdantui' as const;
const SPACE_SCHEMA_PREFIXES = ['verdant-ui/space-proposal', 'verdant-ui/steward-'];
const spaceSchemaOf = (e: SpaceEvent): string | undefined => {
  const schema = (e.data as { schema?: unknown } | undefined)?.schema;
  return typeof schema === 'string' && SPACE_SCHEMA_PREFIXES.some((p) => schema.startsWith(p)) ? schema : undefined;
};
export function spaceOfThreadEvents(
  events: readonly (SpaceEvent & { readonly kind?: string })[],
  _members?: readonly string[],
): string | undefined {
  const founding = [...events]
    .filter((e) => e.kind !== 'frame-update' || spaceSchemaOf(e) !== undefined)
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1))[0];
  return founding && spaceSchemaOf(founding) ? VERDANT_UI_SPACE : undefined;
}

/** The VerdantUI Space appears in a viewer's Spaces list when they pinned it or belong to any of
 * its threads: its threads leave the thread list, so membership alone must still lead to it. */
export function showsVerdantUiSpace(pinned: boolean, threads: readonly { readonly spaceId?: string | null }[]): boolean {
  return pinned || threads.some((t) => t.spaceId === VERDANT_UI_SPACE);
}

/** A member's message about one proposal: discussion lives with the proposal it is about. */
export const SPACE_COMMENT_SCHEMA = 'verdant-ui/space-proposal-comment/1' as const;

export interface DiscussionEntry {
  readonly id: string;
  readonly at: string;
  readonly author: string;
  readonly kind: 'comment' | 'step';
  readonly text: string;
  /** For a comment: the revision digest it was written about. */
  readonly revisionDigest?: string;
}

const STEP_TEXT: Record<string, (d: Data) => string> = {
  [SPACE_PROPOSAL_SCHEMA]: () => 'proposed revision 1',
  [SPACE_REVISION_SCHEMA]: (d) => `revised to revision ${Number(d.revision)}${str(d.summary) ? `: ${str(d.summary)}` : ''}`,
  [SPACE_AGREEMENT_SCHEMA]: () => 'agreed',
  [SPACE_PROMOTION_SCHEMA]: () => 'promoted it for steward signature',
  [SPACE_STEWARD_SIGNATURE_SCHEMA]: () => 'signed as steward',
  [SPACE_WITHDRAWAL_SCHEMA]: () => 'withdrew it',
};

/** One proposal's discussion: its comments and its signed steps, in order, from members only. */
export function discussionOf(
  events: readonly (SpaceEvent & { readonly body?: string })[],
  proposalId: string,
  members: readonly string[],
): DiscussionEntry[] {
  return [...events]
    .filter((e) => str(data(e).proposalId) === proposalId && members.includes(e.senderPrismId))
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1))
    .flatMap((e): DiscussionEntry[] => {
      const d = data(e);
      const schema = str(d.schema);
      if (schema === SPACE_COMMENT_SCHEMA) {
        const rev = str(d.revisionDigest);
        return [{ id: e.id, at: e.at, author: e.senderPrismId, kind: 'comment', text: str(e.body), ...(rev ? { revisionDigest: rev } : {}) }];
      }
      const step = STEP_TEXT[schema];
      return step ? [{ id: e.id, at: e.at, author: e.senderPrismId, kind: 'step', text: step(d) }] : [];
    });
}
