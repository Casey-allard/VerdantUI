/**
 * VerdantUI Stewards: contextual maintainers of the VerdantUI Space.
 *
 * Grounding (Studio source at 439baf2168d7, as traced in Verdant evt-57b5ba91dc03):
 * - Studio.Delegation.grantKey binds subject, resource and action; its cases cover action scope and
 *   revocation. Here the resource is a stewardship context (one part or facet of VerdantUI).
 * - Studio.Agent.Interface.Transport.judge checks audience, replay, freshness and tool scope before
 *   an action counts.
 * - VERDANT-ENGINE-OBSERVER-2.22.4 autonomousRatchetLiftValid decides when the Observer may seal a
 *   part; a sealed part keeps permanent ceilings that no signature can loosen (as VerdantUI's
 *   scripts/ratchet-gate.ts zero ceilings).
 * - STITCH-PRISMID-68A9222 thresholdMet: 1 <= threshold <= collected.
 *
 * Nothing here names a person. Bootstrap signers come from the Space's own signed declaration and
 * are recorded per context; a bootstrap grant is never a wildcard. How many stewards must sign is a
 * caller input taken from a cited Studio declaration, never a constant in this module.
 */

export const STEWARD_ENROLLMENT_SCHEMA = 'verdant-ui/steward-enrollment/1' as const;
export const STEWARD_GRANT_SCHEMA = 'verdant-ui/steward-grant/1' as const;
export const PART_SEAL_SCHEMA = 'verdant-ui/part-seal/1' as const;

/** Studio.SharedCatalog scopes (VS-53/VS-54): a request names exactly one; wildcards are refused. */
export type StewardAction = 'maintain' | 'publish' | 'curate' | 'moderate';

/** Asking to serve in a context. It confers no authority. */
export interface EnrollmentRequest {
  readonly schema: typeof STEWARD_ENROLLMENT_SCHEMA;
  readonly id: string;
  readonly applicant: string;
  readonly context: string;
  /** The work the applicant can undertake there. */
  readonly work: string;
  readonly evidence: readonly string[];
  readonly at: string;
}

/** Authority to act in one context: subject x resource x actions (Studio.Delegation.grantKey). */
export interface StewardGrant {
  readonly schema: typeof STEWARD_GRANT_SCHEMA;
  readonly id: string;
  readonly subject: string;
  readonly context: string;
  readonly actions: readonly StewardAction[];
  readonly grantedBy: readonly string[];
  readonly enrollment: string | null;
  readonly at: string;
  readonly revokedAt?: string;
}

/** A sealed part's permanent ceilings: each measured count may never rise above its ceiling. */
export interface PartSeal {
  readonly schema: typeof PART_SEAL_SCHEMA;
  readonly part: string;
  readonly ceilings: Readonly<Record<string, number>>;
  readonly sealedAt: string;
}

export interface StewardshipPolicy {
  /** Per context, the signers recorded by the Space's signed bootstrap declaration. */
  readonly bootstrapSigners: Readonly<Record<string, readonly string[]>>;
  /** Per context, how many current stewards must sign an admission (from a cited declaration). */
  readonly admissionQuorum: Readonly<Record<string, number>>;
}

const live = (g: StewardGrant, at: number) => !g.revokedAt || Date.parse(g.revokedAt) > at;

/** The current stewards of a context: live grants whose effective time has begun. */
export function stewardsOf(grants: readonly StewardGrant[], context: string, at: number): string[] {
  return [...new Set(grants.filter((g) => g.context === context && Date.parse(g.at) <= at && live(g, at)).map((g) => g.subject))];
}

export type Decision = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Whether `subject` may perform `action` in `context` at time `at`. */
export function mayAct(grants: readonly StewardGrant[], subject: string, context: string, action: StewardAction, at: number): Decision {
  const held = grants.filter((g) => g.subject === subject && g.context === context && live(g, at) && Date.parse(g.at) <= at);
  if (held.length === 0) return { ok: false, reason: `ERR_NOT_STEWARD: ${subject} holds no grant for context ${context}` };
  if (!held.some((g) => g.actions.includes(action))) return { ok: false, reason: `ERR_ACTION_SCOPE: ${action} is outside ${subject}'s grant for ${context}` };
  return { ok: true };
}

/**
 * Admit an enrollment request as a grant. Signers must be current stewards of that same context
 * holding `maintain` (or, while the context has no steward, its recorded bootstrap signers),
 * and there must be at least the context's threshold of distinct signers (PrismId thresholdMet:
 * 1 <= threshold <= collected).
 */
export function admitEnrollment(params: {
  readonly request: EnrollmentRequest;
  readonly signers: readonly string[];
  readonly actions: readonly StewardAction[];
  readonly grants: readonly StewardGrant[];
  readonly policy: StewardshipPolicy;
  readonly at: string;
  readonly id: string;
}): { readonly ok: true; readonly grant: StewardGrant } | { readonly ok: false; readonly reason: string } {
  const { request, policy } = params;
  const now = Date.parse(params.at);
  const ctx = request.context;
  const quorum = policy.admissionQuorum[ctx];
  if (!Number.isInteger(quorum) || quorum! < 1) return { ok: false, reason: `ERR_NO_DECLARED_QUORUM: context ${ctx} has no declared admission quorum` };
  const signers = [...new Set(params.signers)];
  if (signers.includes(request.applicant)) return { ok: false, reason: 'ERR_SELF_ADMISSION: an applicant cannot sign their own admission' };
  const current = stewardsOf(params.grants, ctx, now);
  const authorized =
    current.length > 0
      ? signers.filter((s) => mayAct(params.grants, s, ctx, 'maintain', now).ok)
      : signers.filter((s) => (policy.bootstrapSigners[ctx] ?? []).includes(s));
  if (authorized.length < signers.length) {
    return { ok: false, reason: `ERR_SIGNER_SCOPE: a signer is not authorized to admit stewards for ${ctx}` };
  }
  if (authorized.length < quorum!) return { ok: false, reason: `ERR_QUORUM: ${authorized.length} of ${quorum} required signers for ${ctx}` };
  return {
    ok: true,
    grant: {
      schema: STEWARD_GRANT_SCHEMA,
      id: params.id,
      subject: request.applicant,
      context: ctx,
      actions: [...new Set(params.actions)],
      grantedBy: authorized,
      enrollment: request.id,
      at: params.at,
    },
  };
}

/** Record a bootstrap signer as a steward of exactly one context (never a wildcard). */
export function bootstrapGrant(policy: StewardshipPolicy, context: string, subject: string, actions: readonly StewardAction[], at: string, id: string): StewardGrant {
  if (!(policy.bootstrapSigners[context] ?? []).includes(subject)) {
    throw new Error(`ERR_NOT_BOOTSTRAP_SIGNER: ${subject} is not a recorded bootstrap signer for ${context}`);
  }
  if (context === '*' || context.includes('*')) throw new Error('ERR_WILDCARD_CONTEXT');
  return { schema: STEWARD_GRANT_SCHEMA, id, subject, context, actions: [...new Set(actions)], grantedBy: [subject], enrollment: null, at };
}

export function revokeGrant(grant: StewardGrant, at: string): StewardGrant {
  return { ...grant, revokedAt: at };
}

/**
 * The ratchet check for a change to a part: once sealed, every measured count must stay at or
 * below its ceiling, whoever signs. Unsealed parts only need a steward of their context.
 */
export function checkPartChange(params: {
  readonly part: string;
  readonly measured: Readonly<Record<string, number>>;
  readonly seals: readonly PartSeal[];
  readonly grants: readonly StewardGrant[];
  readonly signer: string;
  readonly at: number;
}): Decision {
  const scope = mayAct(params.grants, params.signer, params.part, 'maintain', params.at);
  if (!scope.ok) return scope;
  for (const seal of params.seals.filter((s) => s.part === params.part)) {
    for (const [metric, ceiling] of Object.entries(seal.ceilings)) {
      const got = params.measured[metric];
      if (got === undefined) return { ok: false, reason: `ERR_SEAL_UNMEASURED: ${metric} on sealed part ${params.part} was not measured` };
      if (got > ceiling) return { ok: false, reason: `ERR_SEALED_CEILING: ${metric} ${got} exceeds sealed ceiling ${ceiling} on ${params.part}` };
    }
  }
  return { ok: true };
}

/** VERDANT-ENGINE-OBSERVER-2.22.4 Observer.autonomousRatchetLiftValid, verbatim. */
export interface RatchetLiftEvidence {
  readonly unliftedUi: number;
  readonly unverifiedFrame: number;
  readonly externalAccounts: number;
  readonly unliftedWorkspace: number;
  readonly generatedByVerdant: boolean;
  readonly sealBound: boolean;
  readonly erasureVerified: boolean;
}

export function autonomousRatchetLiftValid(e: RatchetLiftEvidence): boolean {
  return (
    e.unliftedUi === 0 &&
    e.unverifiedFrame === 0 &&
    e.externalAccounts === 0 &&
    e.unliftedWorkspace === 0 &&
    e.generatedByVerdant &&
    e.sealBound &&
    e.erasureVerified
  );
}

/**
 * The Observer seals a part only when its ratchet lift is valid; a later seal may only tighten.
 */
export function sealPart(params: {
  readonly part: string;
  readonly measured: Readonly<Record<string, number>>;
  readonly seals: readonly PartSeal[];
  readonly lift: RatchetLiftEvidence;
  readonly at: string;
}): PartSeal {
  if (!autonomousRatchetLiftValid(params.lift)) throw new Error(`ERR_RATCHET_LIFT: ${params.part} does not meet autonomousRatchetLiftValid`);
  const prior = params.seals.filter((s) => s.part === params.part);
  const ceilings: Record<string, number> = { ...params.measured };
  for (const s of prior) {
    for (const [m, c] of Object.entries(s.ceilings)) {
      ceilings[m] = Math.min(c, ceilings[m] ?? c);
    }
  }
  return { schema: PART_SEAL_SCHEMA, part: params.part, ceilings, sealedAt: params.at };
}

export const STEWARD_THRESHOLD_SCHEMA = 'verdant-ui/steward-threshold/1' as const;
export const STEWARD_BOOTSTRAP_SCHEMA = 'verdant-ui/steward-bootstrap/1' as const;

const GOVERNANCE_EVENT_SCHEMAS = new Set<string>([
  STEWARD_BOOTSTRAP_SCHEMA,
  STEWARD_ENROLLMENT_SCHEMA,
  STEWARD_GRANT_SCHEMA,
  STEWARD_THRESHOLD_SCHEMA,
  PART_SEAL_SCHEMA,
]);

export function isStewardGovernanceEvent(ev: { readonly data?: Readonly<Record<string, unknown>> }): boolean {
  const schema = ev.data?.schema;
  return typeof schema === 'string' && GOVERNANCE_EVENT_SCHEMAS.has(schema);
}

export interface StewardshipEvent {
  readonly id: string;
  readonly senderPrismId: string;
  readonly at: string;
  readonly data?: unknown;
  readonly publicKeyJwk?: { readonly x?: string; readonly y?: string };
}

/** A trusted root is recognised by the key that signed the event, never by a Prism ID. */
export function signedByKeys(keys: ReadonlyArray<{ readonly publicKeyXY: readonly [string, string] }>): (e: StewardshipEvent) => boolean {
  return (e) => keys.some((k) => k.publicKeyXY[0] === e.publicKeyJwk?.x && k.publicKeyXY[1] === e.publicKeyJwk?.y);
}

export interface StewardshipState {
  readonly grants: readonly StewardGrant[];
  readonly thresholds: Readonly<Record<string, number>>;
  readonly enrollments: readonly EnrollmentRequest[];
  readonly pendingAdmissions: ReadonlyMap<string, { readonly signers: readonly string[]; readonly actions: readonly StewardAction[] }>;
  readonly refusals: readonly string[];
}

/**
 * Fold signed Space events into stewardship. A bootstrap declaration counts only from a signer
 * the build already trusts as a release root (by signing key: `isTrustedRoot`); it names
 * explicit contexts, never a wildcard. Thresholds are declared per context by its stewards.
 * Admissions go through admitEnrollment with the declared threshold.
 */
export function foldStewardship(events: readonly StewardshipEvent[], isTrustedRoot: (e: StewardshipEvent) => boolean): StewardshipState {
  const ordered = [...events].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1));
  const grants: StewardGrant[] = [];
  const thresholds: Record<string, number> = {};
  const bootstrapSigners: Record<string, string[]> = {};
  const enrollments = new Map<string, EnrollmentRequest>();
  const pending = new Map<string, { signers: string[]; actions: StewardAction[] }>();
  const refusals: string[] = [];
  for (const e of ordered) {
    const d = (e.data && typeof e.data === 'object' ? e.data : {}) as Record<string, unknown>;
    const at = Date.parse(e.at);
    if (d.schema === STEWARD_BOOTSTRAP_SCHEMA) {
      const contexts = Array.isArray(d.contexts) ? d.contexts.filter((c): c is string => typeof c === 'string' && !!c && !c.includes('*')) : [];
      if (!isTrustedRoot(e)) { refusals.push(`${e.id}: bootstrap by an untrusted signer`); continue; }
      for (const ctx of contexts) {
        if (stewardsOf(grants, ctx, at).length > 0) { refusals.push(`${e.id}: ${ctx} already has stewards`); continue; }
        (bootstrapSigners[ctx] ??= []).push(e.senderPrismId);
        grants.push(bootstrapGrant({ bootstrapSigners, admissionQuorum: {} }, ctx, e.senderPrismId, ['maintain', 'publish', 'curate', 'moderate'], e.at, `${e.id}:${ctx}`));
      }
    } else if (d.schema === STEWARD_THRESHOLD_SCHEMA) {
      const ctx = typeof d.context === 'string' ? d.context : '';
      const t = Number(d.threshold);
      if (!mayAct(grants, e.senderPrismId, ctx, 'maintain', at).ok) { refusals.push(`${e.id}: threshold by a non-steward of ${ctx}`); continue; }
      if (!Number.isInteger(t) || t < 1) { refusals.push(`${e.id}: threshold must be a whole number of at least 1`); continue; }
      thresholds[ctx] = t;
    } else if (d.schema === STEWARD_ENROLLMENT_SCHEMA) {
      if (d.applicant !== e.senderPrismId) { refusals.push(`${e.id}: enrollment for someone else`); continue; }
      enrollments.set(e.id, { schema: STEWARD_ENROLLMENT_SCHEMA, id: e.id, applicant: e.senderPrismId, context: String(d.context ?? ''), work: String(d.work ?? ''), evidence: Array.isArray(d.evidence) ? d.evidence.map(String) : [], at: e.at });
    } else if (d.schema === STEWARD_GRANT_SCHEMA) {
      // Each admission event carries exactly one signature: its sender. Signers accumulate per
      // enrollment until the declared threshold is met; every signer must name the same actions.
      const req = enrollments.get(String(d.enrollment ?? ''));
      if (!req) { refusals.push(`${e.id}: admission names no enrollment`); continue; }
      if (grants.some((g) => g.enrollment === req.id)) continue;
      const actions = (Array.isArray(d.actions) ? d.actions : [])
        .filter((a): a is StewardAction => ['maintain', 'publish', 'curate', 'moderate'].includes(String(a)))
        .sort();
      const pend = pending.get(req.id) ?? { signers: [] as string[], actions };
      if (pend.actions.join(',') !== actions.join(',')) { refusals.push(`${e.id}: admission names different actions`); continue; }
      if (!mayAct(grants, e.senderPrismId, req.context, 'maintain', at).ok) { refusals.push(`${e.id}: admission by a non-steward of ${req.context}`); continue; }
      if (!pend.signers.includes(e.senderPrismId)) pend.signers.push(e.senderPrismId);
      pending.set(req.id, pend);
      const res = admitEnrollment({ request: req, signers: pend.signers, actions, grants, policy: { bootstrapSigners, admissionQuorum: thresholds }, at: e.at, id: e.id });
      if (res.ok) { grants.push(res.grant); pending.delete(req.id); }
      else if (!/ERR_QUORUM/.test(res.reason)) refusals.push(`${e.id}: ${res.reason}`);
    }
  }
  return { grants, thresholds, enrollments: [...enrollments.values()], pendingAdmissions: pending, refusals };
}
