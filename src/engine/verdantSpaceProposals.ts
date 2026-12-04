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
export const SPACE_GATE_RECEIPT_SCHEMA = 'verdant-ui/space-gate-receipt/1' as const;
export const SPACE_QUALIFICATION_STATUS_SCHEMA = 'verdant-ui/space-qualification-status/1' as const;
export const SPACE_STEWARD_SIGNATURE_SCHEMA = 'verdant-ui/space-proposal-signature/1' as const;
export const SPACE_WITHDRAWAL_SCHEMA = 'verdant-ui/space-proposal-withdrawal/1' as const;

/** Required local verification gates matching `MIRROR_LOCAL_GATES` for `releases` proposals. */
export const REQUIRED_RELEASE_GATES: readonly string[] = [
  'prism:build',
  'prism:check',
  'prism:vectors',
  'eval:surface',
  'eval:facets',
  'ratchet',
  'studio:check',
  'lint',
  'test',
  'send-receive-liveness',
  'test:bench',
  'build:pages',
] as const;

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

export type QualificationBindingName = 'executableRegistration' | 'executorGrant' | 'assessorAppointment';

export type QualificationRunState = 'pending' | 'running' | 'passed' | 'refused';

export interface QualificationRunStatus {
  readonly runId: string;
  readonly revisionDigest: string;
  readonly state: QualificationRunState;
  readonly eventId: string;
  readonly signer: string;
  readonly at: string;
  readonly candidateCommit?: string;
  readonly candidateTree?: string;
  readonly missingBindings: readonly QualificationBindingName[];
  readonly executableRegistrationId?: string;
  readonly executorGrantId?: string;
  readonly assessorBindingId?: string;
  readonly assessorBindingSha256?: string;
  readonly dispatchCount?: number;
  readonly reason?: string;
}

export interface GateReceipt {
  readonly gate: string;
  readonly revisionDigest: string;
  readonly ok: boolean;
  readonly eventId: string;
  readonly signer: string;
  readonly at: string;
  readonly ms?: number;
  readonly reason?: string;
  readonly runId?: string;
  readonly candidateCommit?: string;
  readonly candidateTree?: string;
  readonly assessorBindingId?: string;
  readonly assessorBindingSha256?: string;
  readonly executableRegistrationId?: string;
  readonly executorGrantId?: string;
  readonly chromiumCases?: readonly string[];
}

export type GateReceiptVerificationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly reason: string };

export type GateStatusState = 'passed' | 'failed' | 'missing';

export interface RequiredGateStatus {
  readonly gate: string;
  readonly state: GateStatusState;
  readonly receipt?: GateReceipt;
}

export interface AdmittedSignature {
  readonly signer: string;
  readonly eventId: string;
  readonly at: string;
  readonly revisionDigest: string;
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
  readonly signatures?: readonly AdmittedSignature[];
  readonly requiredGates: readonly string[];
  readonly gateReceipts: readonly GateReceipt[];
  readonly qualificationRun?: QualificationRunStatus;
  readonly refusals: readonly string[];
}

export interface ProposalSignState {
  readonly proposalId: string;
  readonly revisionNumber: number;
  readonly revisionDigest: string;
  readonly allRefinersAgreed: boolean;
  readonly missingRefiners: readonly string[];
  readonly gateStatuses: readonly RequiredGateStatus[];
  readonly allRequiredGatesPassed: boolean;
  readonly missingGates: readonly string[];
  readonly failedGates: readonly string[];
  readonly admittedSignatures: readonly AdmittedSignature[];
  readonly threshold: number | undefined;
  readonly thresholdMet: boolean;
  readonly canSign: boolean;
  readonly qualificationRun?: QualificationRunStatus;
  readonly refusalCode: string | null;
  readonly refusalReason: string | null;
}

type Data = Record<string, unknown>;
const data = (e: SpaceEvent): Data => (e.data && typeof e.data === 'object' ? (e.data as Data) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function extractRequiredGates(d: Data): string[] | null {
  const fromData = Array.isArray(d.requiredGates) ? d.requiredGates.map(str).filter(Boolean) : null;
  if (fromData) return [...new Set(fromData)];
  const bodyObj = d.body && typeof d.body === 'object' ? (d.body as Data) : null;
  if (bodyObj && Array.isArray(bodyObj.requiredGates)) {
    return [...new Set(bodyObj.requiredGates.map(str).filter(Boolean))];
  }
  return null;
}

const VALID_MISSING_BINDINGS = new Set<QualificationBindingName>(['executableRegistration', 'executorGrant', 'assessorAppointment']);

function parseChromiumCases(v: unknown): readonly string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = [...new Set(v.map(str).filter(Boolean))];
  return list.length > 0 ? list : undefined;
}

function parseGateEntries(
  d: Data,
): Array<{ readonly gate: string; readonly ok: boolean; readonly ms?: number; readonly reason?: string; readonly chromiumCases?: readonly string[] }> {
  const out: Array<{ readonly gate: string; readonly ok: boolean; readonly ms?: number; readonly reason?: string; readonly chromiumCases?: readonly string[] }> = [];
  const topChromium = parseChromiumCases(d.chromiumCases);
  if (Array.isArray(d.gates)) {
    for (const item of d.gates) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Data;
      const gate = str(rec.gate) || str(rec.name);
      if (!gate) continue;
      const ok = rec.ok === true || rec.passed === true || rec.state === 'passed';
      const ms = typeof rec.ms === 'number' && Number.isFinite(rec.ms) ? rec.ms : undefined;
      const reason = str(rec.reason) || undefined;
      const chromiumCases = parseChromiumCases(rec.chromiumCases) ?? (gate === 'test' ? topChromium : undefined);
      out.push({ gate, ok, ...(ms !== undefined ? { ms } : {}), ...(reason ? { reason } : {}), ...(chromiumCases ? { chromiumCases } : {}) });
    }
    return out;
  }
  const gate = str(d.gate) || str(d.name);
  if (!gate) return out;
  const ok = d.ok === true || d.passed === true || d.state === 'passed';
  const ms = typeof d.ms === 'number' && Number.isFinite(d.ms) ? d.ms : undefined;
  const reason = str(d.reason) || undefined;
  out.push({ gate, ok, ...(ms !== undefined ? { ms } : {}), ...(reason ? { reason } : {}), ...(topChromium ? { chromiumCases: topChromium } : {}) });
  return out;
}

/**
 * Fold Space events into proposals. `stewardsOf(context, at)` names who may sign for a context;
 * `threshold(context)` is the declared count (PrismId.thresholdMet), undefined when not declared.
 */
export function foldSpaceProposals(
  events: readonly SpaceEvent[],
  opts: {
    readonly stewardsOf: (context: string, at: number) => readonly string[];
    readonly threshold: (context: string) => number | undefined;
    readonly requiredGates?: (context: string, proposal: { readonly id: string; readonly declaredGates: readonly string[]; readonly body: unknown }) => readonly string[];
    readonly maySign?: (signer: string, context: string, at: number) => boolean;
    /** Require a gate inventory for every context (true) or for selected contexts. */
    readonly requireNonEmptyGates?: boolean | ((context: string) => boolean);
    /** Optional verifier hooking installed assessor binding & candidate provenance into gate-receipt admission. */
    readonly verifyGateReceipt?: (receipt: {
      readonly proposalId: string;
      readonly context: string;
      readonly revisionDigest: string;
      readonly signer: string;
      readonly eventId: string;
      readonly at: string;
      readonly runId?: string;
      readonly candidateCommit?: string;
      readonly candidateTree?: string;
      readonly assessorBindingId?: string;
      readonly assessorBindingSha256?: string;
      readonly executableRegistrationId?: string;
      readonly executorGrantId?: string;
    }) => GateReceiptVerificationResult;
  },
): SpaceProposal[] {
  const ordered = [...events].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1));
  const byId = new Map<string, {
    id: string; context: string; proposer: string; refiners: string[]; revisions: Revision[];
    agreements: Map<string, string>; status: ProposalStatus; promotedAt?: string;
    signatures: Map<string, AdmittedSignature>;
    requiredGates: string[];
    gateReceiptsByRev: Map<string, Map<string, GateReceipt>>;
    qualificationRunByRev: Map<string, QualificationRunStatus>;
    refusals: string[];
  }>();
  for (const e of ordered) {
    const d = data(e);
    const schema = str(d.schema);
    if (schema === SPACE_PROPOSAL_SCHEMA) {
      const id = str(d.proposalId);
      const refiners = Array.isArray(d.refiners) ? [...new Set(d.refiners.map(str).filter(Boolean))] : [];
      if (!id || byId.has(id) || refiners.length === 0 || !refiners.includes(e.senderPrismId) || !str(d.digest)) continue;
      const context = str(d.context);
      const declaredGates = extractRequiredGates(d) ?? [];
      const requiredGates = opts.requiredGates
        ? [...new Set(opts.requiredGates(context, { id, declaredGates, body: d.body }).filter(Boolean))]
        : declaredGates;
      byId.set(id, {
        id, context, proposer: e.senderPrismId, refiners, agreements: new Map(), status: 'refining',
        signatures: new Map(), requiredGates, gateReceiptsByRev: new Map(), qualificationRunByRev: new Map(), refusals: [],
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
      const revBody = d.body;
      p.revisions.push({ number: latest.number + 1, digest: str(d.digest), author: e.senderPrismId, eventId: e.id, at: e.at, title: str(d.title) || latest.title, summary: str(d.summary) || latest.summary, body: revBody });
      p.agreements.clear();
      const updatedGates = extractRequiredGates(d);
      if (updatedGates) {
        p.requiredGates = opts.requiredGates
          ? [...new Set(opts.requiredGates(p.context, { id: p.id, declaredGates: updatedGates, body: revBody }).filter(Boolean))]
          : updatedGates;
      }
    } else if (schema === SPACE_AGREEMENT_SCHEMA) {
      if (p.status !== 'refining') continue;
      if (!p.refiners.includes(e.senderPrismId)) { refuse('agreement by a non-refiner'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('agreement names a superseded revision'); continue; }
      p.agreements.set(e.senderPrismId, latest.digest);
    } else if (schema === SPACE_QUALIFICATION_STATUS_SCHEMA) {
      if (p.status === 'withdrawn') { refuse('qualification status after withdrawal'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('qualification status names a superseded revision'); continue; }
      const runId = str(d.runId);
      const st = str(d.state) as QualificationRunState;
      if (!runId || !['pending', 'running', 'passed', 'refused'].includes(st)) {
        refuse('malformed qualification status');
        continue;
      }
      const missingBindings = Array.isArray(d.missingBindings)
        ? [...new Set(d.missingBindings.map(str).filter((b): b is QualificationBindingName => VALID_MISSING_BINDINGS.has(b as QualificationBindingName)))]
        : [];
      const dispatchCount = typeof d.dispatchCount === 'number' && Number.isFinite(d.dispatchCount) ? d.dispatchCount : undefined;
      p.qualificationRunByRev.set(latest.digest, {
        runId,
        revisionDigest: latest.digest,
        state: st,
        eventId: e.id,
        signer: e.senderPrismId,
        at: e.at,
        ...(str(d.candidateCommit) ? { candidateCommit: str(d.candidateCommit) } : {}),
        ...(str(d.candidateTree) ? { candidateTree: str(d.candidateTree) } : {}),
        missingBindings,
        ...(str(d.executableRegistrationId) ? { executableRegistrationId: str(d.executableRegistrationId) } : {}),
        ...(str(d.executorGrantId) ? { executorGrantId: str(d.executorGrantId) } : {}),
        ...(str(d.assessorBindingId) ? { assessorBindingId: str(d.assessorBindingId) } : {}),
        ...(str(d.assessorBindingSha256) ? { assessorBindingSha256: str(d.assessorBindingSha256) } : {}),
        ...(dispatchCount !== undefined ? { dispatchCount } : {}),
        ...(str(d.reason) ? { reason: str(d.reason) } : {}),
      });
    } else if (schema === SPACE_GATE_RECEIPT_SCHEMA) {
      if (p.status === 'withdrawn') { refuse('gate receipt after withdrawal'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('gate receipt names a superseded revision'); continue; }
      const entries = parseGateEntries(d);
      if (entries.length === 0) { refuse('gate receipt names no gate'); continue; }
      const runId = str(d.runId) || undefined;
      const candidateCommit = str(d.candidateCommit) || undefined;
      const candidateTree = str(d.candidateTree) || undefined;
      const assessorBindingId = str(d.assessorBindingId) || undefined;
      const assessorBindingSha256 = str(d.assessorBindingSha256) || undefined;
      const executableRegistrationId = str(d.executableRegistrationId) || undefined;
      const executorGrantId = str(d.executorGrantId) || undefined;
      if (opts.verifyGateReceipt) {
        const verified = opts.verifyGateReceipt({
          proposalId: p.id,
          context: p.context,
          revisionDigest: latest.digest,
          signer: e.senderPrismId,
          eventId: e.id,
          at: e.at,
          ...(runId ? { runId } : {}),
          ...(candidateCommit ? { candidateCommit } : {}),
          ...(candidateTree ? { candidateTree } : {}),
          ...(assessorBindingId ? { assessorBindingId } : {}),
          ...(assessorBindingSha256 ? { assessorBindingSha256 } : {}),
          ...(executableRegistrationId ? { executableRegistrationId } : {}),
          ...(executorGrantId ? { executorGrantId } : {}),
        });
        if (!verified.ok) {
          refuse(`${verified.code}: ${verified.reason}`);
          continue;
        }
      }
      let map = p.gateReceiptsByRev.get(latest.digest);
      if (!map) {
        map = new Map<string, GateReceipt>();
        p.gateReceiptsByRev.set(latest.digest, map);
      }
      for (const entry of entries) {
        map.set(entry.gate, {
          gate: entry.gate,
          revisionDigest: latest.digest,
          ok: entry.ok,
          eventId: e.id,
          signer: e.senderPrismId,
          at: e.at,
          ...(entry.ms !== undefined ? { ms: entry.ms } : {}),
          ...(entry.reason ? { reason: entry.reason } : {}),
          ...(runId ? { runId } : {}),
          ...(candidateCommit ? { candidateCommit } : {}),
          ...(candidateTree ? { candidateTree } : {}),
          ...(assessorBindingId ? { assessorBindingId } : {}),
          ...(assessorBindingSha256 ? { assessorBindingSha256 } : {}),
          ...(executableRegistrationId ? { executableRegistrationId } : {}),
          ...(executorGrantId ? { executorGrantId } : {}),
          ...(entry.chromiumCases ? { chromiumCases: entry.chromiumCases } : {}),
        });
      }
    } else if (schema === SPACE_PROMOTION_SCHEMA) {
      if (p.status !== 'refining') continue;
      if (!p.refiners.includes(e.senderPrismId)) { refuse('promotion by a non-refiner'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('promotion names a superseded revision'); continue; }
      if (!p.refiners.every((r) => p.agreements.get(r) === latest.digest)) { refuse('promotion before every refiner agreed'); continue; }
      p.status = 'promoted';
      p.promotedAt = e.at;
    } else if (schema === SPACE_STEWARD_SIGNATURE_SCHEMA) {
      if (p.status !== 'promoted' && p.status !== 'signed') { refuse('steward signature before promotion'); continue; }
      if (str(d.revisionDigest) !== latest.digest) { refuse('signature names another revision'); continue; }
      const signedAtMs = Date.parse(e.at);
      if (!opts.stewardsOf(p.context, signedAtMs).includes(e.senderPrismId) || (opts.maySign && !opts.maySign(e.senderPrismId, p.context, signedAtMs))) {
        refuse(`signer is not a steward of ${p.context}`);
        continue;
      }
      const requiresGates = typeof opts.requireNonEmptyGates === 'function'
        ? opts.requireNonEmptyGates(p.context) : opts.requireNonEmptyGates;
      if (requiresGates && p.requiredGates.length === 0) {
        refuse(`ERR_NO_REQUIRED_GATES: cannot admit steward signature with 0/0 required gates for ${latest.digest}`);
        continue;
      }
      if (p.requiredGates.length > 0) {
        const receipts = p.gateReceiptsByRev.get(latest.digest);
        const unpassed = p.requiredGates.filter((g) => receipts?.get(g)?.ok !== true);
        if (unpassed.length > 0) {
          refuse(`ERR_UNSIGNED_RELEASE: gate receipts incomplete or failed for ${latest.digest} (${unpassed.join(', ')})`);
          continue;
        }
      }
      if (!p.signatures.has(e.senderPrismId)) {
        p.signatures.set(e.senderPrismId, {
          signer: e.senderPrismId,
          eventId: e.id,
          at: e.at,
          revisionDigest: latest.digest,
        });
      }
      const t = opts.threshold(p.context);
      if (t !== undefined && t >= 1 && p.signatures.size >= t) p.status = 'signed';
    } else if (schema === SPACE_WITHDRAWAL_SCHEMA) {
      if (e.senderPrismId !== p.proposer || p.status === 'signed') { refuse('withdrawal not allowed'); continue; }
      p.status = 'withdrawn';
    }
  }
  return [...byId.values()].map((p) => {
    const latest = p.revisions[p.revisions.length - 1]!;
    const latestReceipts = p.gateReceiptsByRev.get(latest.digest);
    const gateReceipts = latestReceipts ? [...latestReceipts.values()] : [];
    const signatureList = [...p.signatures.values()];
    return {
      id: p.id,
      context: p.context,
      proposer: p.proposer,
      refiners: p.refiners,
      revisions: p.revisions,
      agreedOnLatest: p.refiners.filter((r) => p.agreements.get(r) === latest.digest || (p.status !== 'refining' && p.status !== 'withdrawn')),
      status: p.status,
      ...(p.promotedAt ? { promotedAt: p.promotedAt } : {}),
      ...(signatureList.length ? { signedBy: signatureList.map((s) => s.signer), signatures: signatureList } : {}),
      requiredGates: p.requiredGates,
      gateReceipts,
      ...(p.qualificationRunByRev.get(latest.digest) ? { qualificationRun: p.qualificationRunByRev.get(latest.digest) } : {}),
      refusals: p.refusals,
    };
  });
}

/**
 * Evaluate per-gate status, receiver-admitted signatures, typed refusals, and whether `Sign`
 * may be enabled for the viewer on the proposal's exact latest revision (`UX-4` / `SG-11..SG-16`).
 */
export function evaluateProposalSignState(
  proposal: SpaceProposal,
  opts: {
    readonly viewerPrismId: string | null | undefined;
    readonly isSteward: boolean;
    readonly mayPublish?: boolean;
    readonly threshold: number | undefined;
    readonly requiredGates?: readonly string[];
    /** When true, 0/0 gate lists are refused with ERR_NO_REQUIRED_GATES (FG-SIGN-01..05). */
    readonly requireNonEmptyGates?: boolean;
  },
): ProposalSignState {
  const latest = proposal.revisions[proposal.revisions.length - 1]!;
  const missingRefiners = proposal.refiners.filter((r) => !proposal.agreedOnLatest.includes(r));
  const allRefinersAgreed = missingRefiners.length === 0;
  const gateList = [...new Set([...(proposal.requiredGates ?? []), ...(opts.requiredGates ?? [])])];
  const receiptsByGate = new Map(
    proposal.gateReceipts.filter((r) => r.revisionDigest === latest.digest).map((r) => [r.gate, r]),
  );
  const gateStatuses: RequiredGateStatus[] = gateList.map((gate) => {
    const receipt = receiptsByGate.get(gate);
    if (!receipt) return { gate, state: 'missing' };
    return { gate, state: receipt.ok ? 'passed' : 'failed', receipt };
  });
  const missingGates = gateStatuses.filter((g) => g.state === 'missing').map((g) => g.gate);
  const failedGates = gateStatuses.filter((g) => g.state === 'failed').map((g) => g.gate);
  const hasZeroGatesRefusal = opts.requireNonEmptyGates === true && gateList.length === 0;
  const qualRun = proposal.qualificationRun?.revisionDigest === latest.digest ? proposal.qualificationRun : undefined;
  const hasMissingBindings = Boolean(qualRun && qualRun.state === 'pending' && qualRun.missingBindings.length > 0);
  const allRequiredGatesPassed = !hasZeroGatesRefusal && !hasMissingBindings && missingGates.length === 0 && failedGates.length === 0;
  const admittedSignatures = proposal.signatures ?? [];
  const alreadySignedByViewer =
    !!opts.viewerPrismId && admittedSignatures.some((s) => s.signer === opts.viewerPrismId);
  const thresholdMet =
    opts.threshold !== undefined && opts.threshold >= 1 && admittedSignatures.length >= opts.threshold;

  let refusalCode: string | null = null;
  let refusalReason: string | null = null;
  if (proposal.status === 'withdrawn') {
    refusalCode = 'ERR_PROPOSAL_WITHDRAWN';
    refusalReason = 'Proposal was withdrawn by its proposer.';
  } else if (!allRefinersAgreed) {
    refusalCode = 'ERR_REFINER_AGREEMENT_REQUIRED';
    refusalReason = `Waiting for refiner agreement on revision ${latest.number} from ${missingRefiners.join(', ')}.`;
  } else if (proposal.status === 'refining') {
    refusalCode = 'ERR_NOT_PROMOTED';
    refusalReason = `All refiners agreed on revision ${latest.number}; waiting for promotion before steward signature.`;
  } else if (hasZeroGatesRefusal) {
    refusalCode = 'ERR_NO_REQUIRED_GATES';
    refusalReason = `Signing requires at least one verified gate receipt for revision ${latest.number}; 0/0 gate lists are refused.`;
  } else if (hasMissingBindings && qualRun) {
    refusalCode = 'ERR_MISSING_BINDINGS';
    refusalReason = `Qualification run ${qualRun.runId} is pending missing Studio bindings: ${qualRun.missingBindings.join(', ')}.`;
  } else if (failedGates.length > 0) {
    refusalCode = 'ERR_GATE_FAILED';
    refusalReason = `Required gate(s) failed for revision ${latest.number}: ${failedGates.join(', ')}.`;
  } else if (missingGates.length > 0) {
    refusalCode = 'ERR_MISSING_GATE_RECEIPTS';
    refusalReason = `Missing required gate receipts for revision ${latest.number}: ${missingGates.join(', ')}.`;
  } else if (opts.threshold === undefined || opts.threshold < 1) {
    refusalCode = 'ERR_NO_DECLARED_QUORUM';
    refusalReason = `No signing threshold is recorded for ${proposal.context} yet.`;
  } else if (!opts.isSteward) {
    refusalCode = 'ERR_NOT_STEWARD';
    refusalReason = `Viewer is not a steward of ${proposal.context}.`;
  } else if (opts.mayPublish === false) {
    refusalCode = 'ERR_ACTION_SCOPE';
    refusalReason = `Steward grant for ${proposal.context} does not include publish scope.`;
  }

  const canSign =
    proposal.status === 'promoted' &&
    allRefinersAgreed &&
    allRequiredGatesPassed &&
    opts.isSteward &&
    opts.mayPublish !== false &&
    !alreadySignedByViewer &&
    opts.threshold !== undefined &&
    opts.threshold >= 1;

  return {
    proposalId: proposal.id,
    revisionNumber: latest.number,
    revisionDigest: latest.digest,
    allRefinersAgreed,
    missingRefiners,
    gateStatuses,
    allRequiredGatesPassed,
    missingGates,
    failedGates,
    admittedSignatures,
    threshold: opts.threshold,
    thresholdMet,
    canSign,
    ...(qualRun ? { qualificationRun: qualRun } : {}),
    refusalCode,
    refusalReason,
  };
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
  [SPACE_GATE_RECEIPT_SCHEMA]: (d) => {
    const entries = parseGateEntries(d);
    if (entries.length === 0) return 'recorded gate receipt';
    if (entries.length === 1) return `recorded gate ${entries[0]!.gate}: ${entries[0]!.ok ? 'passed' : 'failed'}`;
    const passed = entries.filter((g) => g.ok).length;
    return `recorded ${passed}/${entries.length} gate receipts`;
  },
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
