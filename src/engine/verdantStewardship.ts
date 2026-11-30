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

/** The current stewards of a context: live grants for that context only. */
export function stewardsOf(grants: readonly StewardGrant[], context: string, at: number): string[] {
  return [...new Set(grants.filter((g) => g.context === context && live(g, at)).map((g) => g.subject))];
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
