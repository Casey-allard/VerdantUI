/**
 * Verdant 5-State Landed Evidence Resolver & Profile-Based Participation Engine
 * (`src/engine/verdantEvidenceResolver.ts`)
 *
 * Implements the shared two-host (browser host + MCP host) contract for:
 *   1. Distinguishing `prepared`, `verified`, `accepted`, `landed`, and `missing` evidence
 *      before any host tells a participant that a change has landed.
 *   2. Profile-based participation: canonical intent interpretation from both browser
 *      speech+selection and structured MCP input, keeping raw inputs and private facets
 *      local, enforcing live VE-70 authority checks right before signing, deduplicating
 *      redeliveries, separating device enrollment from helper delegation, and preserving
 *      original attribution across replay after profile edits.
 */

import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import {
  verifyVerdantPinSignature,
  type PrismLogEnvelope,
  type VerdantPinSignatureRecord,
} from './verdantIdentityV4';

export type EvidenceLifecycleState = 'missing' | 'prepared' | 'verified' | 'accepted' | 'landed';

export interface ProposalEvidenceRecord {
  readonly proposalId: string;
  readonly proposalDigest: string;
  readonly branch: string;
  readonly baseKappa: string;
  readonly baseCommit: string;
  readonly candidateTreeOid: string;
  readonly authorPrismId: string;
}

export interface GateEvidenceRecord {
  readonly gateName: string;
  readonly gateRevision: string;
  readonly passed: boolean;
  readonly proposalDigest: string;
  readonly baseKappa: string;
  readonly baseCommit: string;
  readonly candidateTreeOid: string;
  readonly semanticId: string;
  readonly holoLabel: string;
  readonly theoremsProved: number;
  readonly theoremsTotal: number;
  readonly vectorsPassed: number;
  readonly vectorsTotal: number;
  readonly diagnostics: readonly string[];
  readonly signerPrismId: string;
}

export interface AuthorityEvidenceRecord {
  readonly authorityKind: 'per-candidate-decision' | 'standing-grant';
  readonly eventId: string;
  readonly granterPrismId: string;
  readonly branch: string;
  readonly proposalDigest?: string;
  readonly revoked: boolean;
  readonly accessibleOnHost: boolean;
}

export interface AcceptedPinEvidenceRecord {
  readonly projectName: string;
  readonly branch: string;
  readonly headCommit: string;
  readonly parentCommit: string;
  readonly treeOid: string;
  readonly capsuleKappa: string;
  readonly parentCapsuleKappa: string;
  readonly catalogPinSpec: 'verdant/catalog-pin/1';
  readonly catalogKappa: string;
  readonly custodyVerified: boolean;
  readonly pinSignature?: VerdantPinSignatureRecord;
  readonly expectedMaintainerPrism?: string;
  readonly mergedIdentityRecords?: readonly PrismLogEnvelope[];
}

export interface LandedEvidenceBundle {
  readonly proposal?: ProposalEvidenceRecord | null;
  readonly gate?: GateEvidenceRecord | null;
  readonly authority?: AuthorityEvidenceRecord | null;
  readonly pin?: AcceptedPinEvidenceRecord | null;
  /** Optional signed chat message saying "ready" — strictly informational, NEVER upgrades state. */
  readonly readyMessageNote?: string;
}

export interface LandedEvidenceVerdict {
  readonly state: EvidenceLifecycleState;
  readonly mayShowLanded: boolean;
  readonly prepared: boolean;
  readonly verified: boolean;
  readonly accepted: boolean;
  readonly landed: boolean;
  readonly authorityKind: 'per-candidate-decision' | 'standing-grant' | 'none';
  readonly missingBindings: readonly string[];
  readonly reasons: readonly string[];
}

/**
 * Resolves the exact 5-state evidence verdict (`missing` | `prepared` | `verified` |
 * `accepted` | `landed`) on either the browser host or the MCP host.
 *
 * Guarantees:
 *   - A `"ready"` message alone NEVER advances state.
 *   - A delayed gate for base A / candidate X NEVER verifies base B / candidate Y.
 *   - An unavailable or revoked decision/grant refuses `accepted` and `landed`.
 *   - `landed` requires verified catalog-pin + history-pin (`parentCommit === baseCommit`,
 *     `treeOid === candidateTreeOid`, custody verified, and valid VE-88 pin signature when present).
 */
export async function resolveLandedEvidence(
  bundle: LandedEvidenceBundle,
): Promise<LandedEvidenceVerdict> {
  const missing: string[] = [];
  const reasons: string[] = [];

  // 1. Prepared: signed proposal bound to base + candidate tree
  const p = bundle.proposal ?? null;
  const prepared = Boolean(
    p &&
      p.proposalId &&
      p.proposalDigest &&
      p.branch &&
      p.baseKappa &&
      p.baseCommit &&
      p.candidateTreeOid,
  );
  if (!prepared) {
    missing.push('proposal_binding');
    reasons.push('Proposal lacks required (proposalDigest, baseKappa, baseCommit, candidateTreeOid, branch).');
  }

  // 2. Verified: signed gate report bound to exact proposal + base + candidate tree
  const g = bundle.gate ?? null;
  let verified = false;
  if (!g) {
    missing.push('gate_evidence');
    reasons.push('Signed gate evidence is unavailable on this host.');
  } else if (!g.passed || g.diagnostics.length > 0 || g.theoremsProved < g.theoremsTotal || g.vectorsPassed < g.vectorsTotal) {
    missing.push('gate_passed');
    reasons.push('Gate report did not pass cleanly with zero diagnostics.');
  } else if (
    !p ||
    g.proposalDigest !== p.proposalDigest ||
    g.baseCommit !== p.baseCommit ||
    g.baseKappa !== p.baseKappa ||
    g.candidateTreeOid !== p.candidateTreeOid
  ) {
    missing.push('gate_candidate_base_match');
    reasons.push('Gate evidence does not match this candidate tree and base commit/kappa.');
  } else {
    verified = true;
  }

  // 3. Accepted: non-revoked authority accessible on this host covering branch/proposal
  const a = bundle.authority ?? null;
  let accepted = false;
  let authorityKind: 'per-candidate-decision' | 'standing-grant' | 'none' = 'none';
  if (!a || !a.accessibleOnHost) {
    missing.push('authority_record');
    reasons.push('Applicable owner decision or standing grant is unavailable on this host.');
  } else if (a.revoked) {
    missing.push('authority_active');
    reasons.push('Grant or authority was revoked before landing.');
  } else if (p && a.branch !== p.branch) {
    missing.push('authority_branch_scope');
    reasons.push(`Authority covers ${a.branch}, not target branch ${p.branch}.`);
  } else if (a.authorityKind === 'per-candidate-decision' && p && a.proposalDigest !== p.proposalDigest) {
    missing.push('decision_proposal_match');
    reasons.push('Owner decision cites a different proposal digest.');
  } else if (prepared && verified) {
    accepted = true;
    authorityKind = a.authorityKind;
  }

  // 4. Landed: verified VE-86 catalog-pin + git-history-pin + optional VE-88 offline pin signature
  const pin = bundle.pin ?? null;
  let landed = false;
  if (!pin) {
    missing.push('catalog_pin');
    reasons.push('Accepted verdant/catalog-pin/1 revision is not yet observed on this host.');
  } else if (pin.catalogPinSpec !== 'verdant/catalog-pin/1' || !pin.catalogKappa) {
    missing.push('catalog_pin_spec');
    reasons.push('Missing signed verdant/catalog-pin/1 reference.');
  } else if (!pin.custodyVerified) {
    missing.push('custody_verification');
    reasons.push('Pinned capsule custody has not been verified by CID/kappa.');
  } else if (
    !p ||
    pin.branch !== p.branch ||
    pin.parentCommit !== p.baseCommit ||
    pin.parentCapsuleKappa !== p.baseKappa ||
    pin.treeOid !== p.candidateTreeOid
  ) {
    missing.push('pin_candidate_base_match');
    reasons.push('Accepted pin head commit does not match proposal parent commit and candidate tree.');
  } else if (pin.pinSignature) {
    const sigCheck = await verifyVerdantPinSignature(
      pin.pinSignature,
      {
        name: pin.projectName,
        capsuleKappa: pin.capsuleKappa,
        head: pin.branch,
        commit: pin.headCommit,
        parentCapsuleKappa: pin.parentCapsuleKappa,
        expectedPrism: pin.expectedMaintainerPrism,
      },
      { mergedRecords: pin.mergedIdentityRecords },
    );
    if (!sigCheck.ok) {
      missing.push('ve88_pin_signature');
      reasons.push(`VE-88 pin signature refused: ${sigCheck.reason}`);
    } else if (prepared && verified && accepted) {
      landed = true;
    }
  } else if (prepared && verified && accepted) {
    landed = true;
  }

  let state: EvidenceLifecycleState = 'missing';
  if (landed) state = 'landed';
  else if (accepted) state = 'accepted';
  else if (verified) state = 'verified';
  else if (prepared) state = 'prepared';

  return {
    state,
    mayShowLanded: landed,
    prepared,
    verified,
    accepted,
    landed,
    authorityKind,
    missingBindings: missing,
    reasons,
  };
}

export interface GateDiagnosticEntry {
  readonly severity: string;
  readonly code: string;
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
}

export interface GateRefusalReport {
  readonly inReplyTo: string;
  readonly ok: boolean;
  readonly baseCommit: string;
  readonly baseCapsuleKappa: string;
  readonly diagnostic?: GateDiagnosticEntry | null;
}

export interface RefusalMatchResult {
  readonly applicable: boolean;
  readonly diagnostic: GateDiagnosticEntry | null;
  readonly reason: string;
}

/**
 * Browser & MCP refusal-display matcher (Codex 6-case `queue-2` refusal replay `evt-4bb61da88416`):
 * Displays a gate refusal diagnostic ONLY when the report is present, negative (`ok === false`),
 * and matches the exact `(requestId, baseCommit, baseCapsuleKappa)`.
 */
export function resolveApplicableRefusal(params: {
  readonly requestId: string;
  readonly baseCommit: string;
  readonly baseCapsuleKappa: string;
  readonly report?: GateRefusalReport | null;
}): RefusalMatchResult {
  const r = params.report;
  if (!r) {
    return { applicable: false, diagnostic: null, reason: 'missing report' };
  }
  if (r.ok) {
    return { applicable: false, diagnostic: null, reason: 'positive gate' };
  }
  if (r.inReplyTo !== params.requestId) {
    return { applicable: false, diagnostic: null, reason: 'different request' };
  }
  if (r.baseCommit !== params.baseCommit) {
    return { applicable: false, diagnostic: null, reason: 'different base commit' };
  }
  if (r.baseCapsuleKappa !== params.baseCapsuleKappa) {
    return { applicable: false, diagnostic: null, reason: 'different base capsule' };
  }
  if (!r.diagnostic) {
    return { applicable: false, diagnostic: null, reason: 'missing diagnostic' };
  }
  return { applicable: true, diagnostic: r.diagnostic, reason: 'matched' };
}

// ---------------------------------------------------------------------------
// Profile-Based Participation & Canonical Intent Engine
// ---------------------------------------------------------------------------

export interface ParticipantProfile {
  readonly profileId: string;
  readonly profileRevision: number;
  readonly tone: 'concise' | 'detailed';
  readonly evaluatorWasmDigest: string;
  /** Strictly local facets that shape expression but are NEVER disclosed in emitted actions or grants. */
  readonly privateFacets?: Readonly<Record<string, string>>;
}

export interface CanonicalReviewIntent {
  readonly act: 'request_review';
  readonly candidate: string;
  readonly reviewer: string;
  readonly destination: string;
  readonly base: string;
}

export interface BrowserReviewInput {
  readonly host: 'browser';
  readonly utterance?: string;
  readonly selected?: string;
  readonly thread?: string;
  readonly base?: string;
  readonly context?: string;
  readonly signal?: string;
  readonly candidates?: readonly string[];
}

export interface McpReviewInput {
  readonly host: 'mcp';
  readonly act?: 'request_review';
  readonly candidate?: string;
  readonly reviewer?: string;
  readonly destination?: string;
  readonly base?: string;
  readonly signal?: string;
  readonly candidates?: readonly string[];
}

export type ParticipationInput = BrowserReviewInput | McpReviewInput;

export interface ParticipationActor {
  /** Participant Prism owning the account (e.g. Alex when acting from Gateway B, or Codex when acting as a helper). */
  readonly participantPrismId: string;
  readonly actingAccountPrismId: string;
  /** Concrete signing device ID (e.g. linked Gateway B device ID or MCP host device ID). */
  readonly signerDeviceId: string;
  readonly profile: ParticipantProfile;
  /** Present ONLY when a distinct participant (e.g. Codex) acts on behalf of another participant (e.g. Alex). */
  readonly onBehalfOfPrismId?: string;
  readonly delegationGrantId?: string;
  readonly grantStatusAtEmission: 'active' | 'revoked' | 'missing';
}

export interface EmittedParticipationAction {
  readonly schema: 'verdant/participation-action/1';
  readonly deliveryId: string;
  readonly intent: CanonicalReviewIntent;
  readonly renderedText: string;
  readonly attribution: {
    readonly participantPrismId: string;
    readonly actingAccountPrismId: string;
    readonly signerDeviceId: string;
    readonly profileId: string;
    readonly profileRevision: number;
    readonly profileCompositionDigest: string;
    readonly evaluatorWasmDigest: string;
    readonly onBehalfOfPrismId?: string;
    readonly delegationGrantId?: string;
  };
  /** Project head before and after action (review requests NEVER move head). */
  readonly projectHeadAfter: string;
}

export interface ParticipationEvaluationResult {
  readonly status: 'emitted' | 'no_communicative_intent' | 'needs_clarification' | 'refused' | 'duplicate';
  readonly emitted: boolean;
  readonly reason?: string;
  readonly intent?: CanonicalReviewIntent;
  readonly action?: EmittedParticipationAction;
  readonly localEvaluatorCalls: number;
  readonly modelProviderCalls: number;
}

export function computeProfileCompositionDigest(profile: ParticipantProfile): string {
  // Publicly committed profile composition excludes raw inputs and private facet secrets,
  // committing only to (profileId, profileRevision, tone, evaluatorWasmDigest).
  return blake3Digest(
    canonicalJson({
      profileId: profile.profileId,
      profileRevision: profile.profileRevision,
      tone: profile.tone,
      evaluatorWasmDigest: profile.evaluatorWasmDigest,
    }),
  );
}

/**
 * Local WASM-style deterministic profile evaluator (runs with 0 model-provider calls,
 * even when an originating interactive session is closed).
 */
export function interpretParticipationInput(
  input: ParticipationInput,
): {
  readonly status: 'intent' | 'no_communicative_intent' | 'needs_clarification';
  readonly intent?: CanonicalReviewIntent;
  readonly reason?: string;
} {
  // Ambiguous candidate signal (e.g. "ready" with multiple candidates C and D)
  if (input.signal === 'ready' && Array.isArray(input.candidates) && input.candidates.length !== 1) {
    return {
      status: 'needs_clarification',
      reason: 'needs candidate',
    };
  }

  if (input.host === 'mcp') {
    if (
      input.act === 'request_review' &&
      input.candidate &&
      input.reviewer &&
      input.destination &&
      input.base
    ) {
      return {
        status: 'intent',
        intent: {
          act: 'request_review',
          candidate: input.candidate,
          reviewer: input.reviewer,
          destination: input.destination,
          base: input.base,
        },
      };
    }
    return { status: 'no_communicative_intent', reason: 'incomplete structured intent' };
  }

  // Browser host: selection alone in private review emits NOTHING
  const utterance = (input.utterance ?? '').trim();
  if (!utterance) {
    return {
      status: 'no_communicative_intent',
      reason: 'selection alone identifies a target without communicative intent',
    };
  }

  const reviewMatch = /^ask\s+([A-Za-z0-9:_-]+)\s+to\s+review\s+(.+)$/i.exec(utterance);
  if (!reviewMatch) {
    return { status: 'no_communicative_intent', reason: 'no recognized communicative review act' };
  }
  const reviewer = reviewMatch[1];
  const candidate = input.selected?.trim();
  if (!candidate) {
    return { status: 'needs_clarification', reason: 'needs candidate' };
  }
  if (!input.thread || !input.base) {
    return { status: 'needs_clarification', reason: 'needs destination and base' };
  }
  return {
    status: 'intent',
    intent: {
      act: 'request_review',
      candidate,
      reviewer,
      destination: input.thread,
      base: input.base,
    },
  };
}

/**
 * Stateful resident host evaluator handling emission checks, live VE-70 grant enforcement,
 * idempotent redelivery deduplication, and immutable replay attribution across profile edits.
 */
export class ResidentParticipationEvaluator {
  private readonly recordedActions: EmittedParticipationAction[] = [];
  private readonly seenDeliveryIds = new Set<string>();
  localEvaluatorCalls = 0;
  modelProviderCalls = 0;

  evaluateAndEmit(params: {
    readonly input: ParticipationInput;
    readonly actor: ParticipationActor;
    readonly currentProjectHead: string;
    readonly deliveryId?: string;
  }): ParticipationEvaluationResult {
    this.localEvaluatorCalls += 1;

    const interpreted = interpretParticipationInput(params.input);
    if (interpreted.status !== 'intent' || !interpreted.intent) {
      return {
        status:
          interpreted.status === 'needs_clarification'
            ? 'needs_clarification'
            : 'no_communicative_intent',
        emitted: false,
        reason: interpreted.reason,
        localEvaluatorCalls: this.localEvaluatorCalls,
        modelProviderCalls: this.modelProviderCalls,
      };
    }

    // Host checks current authority right before signing/emission
    if (params.actor.grantStatusAtEmission !== 'active') {
      return {
        status: 'refused',
        emitted: false,
        reason: `grant_${params.actor.grantStatusAtEmission}`,
        intent: interpreted.intent,
        localEvaluatorCalls: this.localEvaluatorCalls,
        modelProviderCalls: this.modelProviderCalls,
      };
    }

    const deliveryId =
      params.deliveryId ??
      `act-${blake3Digest(canonicalJson({ actor: params.actor.signerDeviceId, intent: interpreted.intent })).slice(7, 19)}`;

    if (this.seenDeliveryIds.has(deliveryId)) {
      return {
        status: 'duplicate',
        emitted: false,
        reason: 'duplicate delivery ignored idempotently',
        intent: interpreted.intent,
        localEvaluatorCalls: this.localEvaluatorCalls,
        modelProviderCalls: this.modelProviderCalls,
      };
    }

    const { intent } = interpreted;
    const renderedText =
      params.actor.profile.tone === 'concise'
        ? `${intent.reviewer}: review ${intent.candidate} (base ${intent.base}).`
        : `Requesting review from ${intent.reviewer} for candidate ${intent.candidate} against base ${intent.base} in ${intent.destination}.`;

    const action: EmittedParticipationAction = {
      schema: 'verdant/participation-action/1',
      deliveryId,
      intent,
      renderedText,
      attribution: {
        participantPrismId: params.actor.participantPrismId,
        actingAccountPrismId: params.actor.actingAccountPrismId,
        signerDeviceId: params.actor.signerDeviceId,
        profileId: params.actor.profile.profileId,
        profileRevision: params.actor.profile.profileRevision,
        profileCompositionDigest: computeProfileCompositionDigest(params.actor.profile),
        evaluatorWasmDigest: params.actor.profile.evaluatorWasmDigest,
        ...(params.actor.onBehalfOfPrismId ? { onBehalfOfPrismId: params.actor.onBehalfOfPrismId } : {}),
        ...(params.actor.delegationGrantId ? { delegationGrantId: params.actor.delegationGrantId } : {}),
      },
      // Review requests NEVER mutate the project head
      projectHeadAfter: params.currentProjectHead,
    };

    this.seenDeliveryIds.add(deliveryId);
    this.recordedActions.push(action);

    return {
      status: 'emitted',
      emitted: true,
      intent,
      action,
      localEvaluatorCalls: this.localEvaluatorCalls,
      modelProviderCalls: this.modelProviderCalls,
    };
  }

  getRecordedActions(): readonly EmittedParticipationAction[] {
    return [...this.recordedActions];
  }
}
