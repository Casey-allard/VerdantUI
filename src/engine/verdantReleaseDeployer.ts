/**
 * Verdant Multi-Target Release Deployer & Staged Rollout Observer (`src/engine/verdantReleaseDeployer.ts`)
 *
 * Implements the Verdant-native release deployment contract (aligned with Alex `evt-d13c4b8269eb`,
 * Codex `evt-0961fd15315e` & `evt-ca0b1a2f04b6`, and Claude `evt-b162f8a02b48`):
 *
 *  - Every release is cut and QA-gated inside Verdant FIRST into one immutable, signed
 *    `VerdantReleasePin` (`verdant/release-pin/1`) covering prebuilt browser bytes, Blank Frame
 *    CARv1 CID, and Lean Holo verdict.
 *  - Deployment fans out prebuilt verified bytes independently to each target:
 *      1. `live-browser-peers` (public IPFS IPNS V2 + WebRTC peer swarm)
 *      2. `live-mcp-peers`     (public IPFS IPNS V2 peer mailbox)
 *      3. `ipfs-gateway`       (Blank Frame CARv1 / trustless gateway / DNSLink)
 *      4. `archive-tier`       (cold custody archive)
 *      5. `github-mirror`      (optional write-only prebuilt mirror — NEVER a dev build source)
 *  - Each target emits independent monotonic-ordinal receipts bound to `(releasePin, attempt, target)`
 *    so one degraded optional target (such as `github-mirror`) NEVER blocks live Verdant peers,
 *    and stale replayed receipts NEVER override a rollback or failure.
 *  - Rollout promotion (`canary` -> `staged` -> `ga`) requires explicit monotonic `'healthy'`
 *    receipts from canary peers and halts automatically if any peer reports `'rolled-back'`,
 *    `'refused'`, or `'unresolved'`.
 */

import { canonicalJson } from './studioGeneratorCatalog';
import {
  LIVE_BUNDLE_SCHEMA,
  parseLiveBundleManifest,
  projectPeerRollout,
  type LiveBundleManifest,
  type PeerRolloutReceipt,
  type PeerRolloutState,
} from './verdantLiveUpdater';

export const RELEASE_PIN_SCHEMA = 'verdant/release-pin/1' as const;

export type DeploymentTargetId =
  | 'live-browser-peers'
  | 'live-mcp-peers'
  | 'ipfs-gateway'
  | 'archive-tier'
  | 'github-mirror'
  | (string & {});

export type DeploymentTargetState =
  | 'staged'
  | 'deployed'
  | 'verified'
  | 'degraded'
  | 'rolled-back'
  | 'failed'
  | 'refused';

export type RolloutStage = 'canary' | 'staged' | 'ga';

export interface DeploymentTargetIdentity {
  readonly releasePin: string;
  readonly attempt: string;
  readonly target: DeploymentTargetId;
}

export interface DeploymentTargetReceipt extends DeploymentTargetIdentity {
  readonly ordinal: number;
  readonly state: DeploymentTargetState;
  readonly at: string;
  readonly artifactSha256?: string;
  readonly url?: string;
  readonly reason?: string;
}

export interface VerdantReleasePin {
  readonly schema: typeof RELEASE_PIN_SCHEMA;
  readonly pinId: string;
  readonly version: string;
  readonly rev: string;
  readonly commit: string;
  readonly issuedAt: string;
  readonly issuerPrismId: string;
  readonly stage: RolloutStage;
  readonly qa: {
    readonly checksSha256?: string;
    readonly gatesPassed: number;
    readonly gatesFailed: number;
    readonly holoVerdict: string;
    readonly ratchetPassed: boolean;
  };
  readonly bundle: LiveBundleManifest;
  readonly blankFrameCar?: {
    readonly rootCid: string;
    readonly carSha256: string;
    readonly carBytes: number;
  };
  readonly targets: readonly DeploymentTargetId[];
}

export interface ReleaseDeploymentSummary {
  readonly releasePin: string;
  readonly attempt: string;
  readonly overall: 'pending' | 'live' | 'degraded' | 'halted' | 'unresolved';
  readonly targets: Readonly<Record<string, 'awaiting-evidence' | 'unresolved' | DeploymentTargetState>>;
  readonly liveTargets: readonly string[];
  readonly degradedOptionalTargets: readonly string[];
  readonly haltedRequiredTargets: readonly string[];
}

export interface StagePromotionDecision {
  readonly allowed: boolean;
  readonly nextStage: RolloutStage | null;
  readonly healthyCanaryCount: number;
  readonly blockedPeers: readonly string[];
  readonly reason: string;
}

export interface RolloutStageProjection {
  readonly ready: boolean;
  readonly members: ReadonlyArray<{
    readonly peer: string;
    readonly state: 'awaiting-evidence' | 'unresolved' | PeerRolloutState;
  }>;
}

/**
 * Projects a configured rollout stage (`{ peers, attempt, pin }`) from verified monotonic
 * peer observations (matching Codex `evt-589ddad4a97b` `rolloutStage`).
 * Refuses empty or duplicate stage membership; `ready` is true iff every designated peer
 * independently projects `'healthy'` for this `(attempt, pin)`.
 */
export function projectRolloutStage(
  stage: { readonly peers: readonly string[]; readonly attempt: string; readonly pin: string },
  observations: ReadonlyArray<{
    readonly peer: string;
    readonly attempt: string;
    readonly pin: string;
    readonly ordinal: unknown;
    readonly state: string;
  }>,
): RolloutStageProjection {
  if (!Array.isArray(stage.peers) || stage.peers.length === 0 || new Set(stage.peers).size !== stage.peers.length) {
    throw new Error('Expected a nonempty stage with distinct peers');
  }
  const members = Array.from(stage.peers, (peer) => ({
    peer,
    state: projectPeerRollout({ peer, attempt: stage.attempt, pin: stage.pin }, observations),
  }));
  return {
    ready: members.every((member) => member.state === 'healthy'),
    members,
  };
}

const VALID_TARGET_STATES = new Set<string>([
  'staged',
  'deployed',
  'verified',
  'degraded',
  'rolled-back',
  'failed',
  'refused',
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Projects verified deployment observations for a single `(releasePin, attempt, target)`
 * enforcing monotonic ordinals and rejecting conflicting states at the highest ordinal.
 */
export function projectTargetDeployment(
  identity: DeploymentTargetIdentity,
  observations: ReadonlyArray<{
    readonly releasePin: string;
    readonly attempt: string;
    readonly target: string;
    readonly ordinal: unknown;
    readonly state: string;
  }>,
): 'awaiting-evidence' | 'unresolved' | DeploymentTargetState {
  if (
    !isNonEmptyString(identity.releasePin) ||
    !isNonEmptyString(identity.attempt) ||
    !isNonEmptyString(identity.target)
  ) {
    throw new Error('Missing deployment target identity');
  }
  const matching = observations.filter(
    (o) =>
      o.releasePin === identity.releasePin &&
      o.attempt === identity.attempt &&
      o.target === identity.target,
  );
  if (matching.length === 0) return 'awaiting-evidence';
  if (matching.some((o) => !Number.isSafeInteger(o.ordinal) || (o.ordinal as number) < 0)) {
    return 'unresolved';
  }
  const latest = matching.reduce((max, o) => Math.max(max, o.ordinal as number), 0);
  const states = new Set(matching.filter((o) => o.ordinal === latest).map((o) => o.state));
  if (states.size !== 1) return 'unresolved';
  const [state] = states;
  return VALID_TARGET_STATES.has(state) ? (state as DeploymentTargetState) : 'unresolved';
}

/**
 * Aggregates independent per-target deployment receipts into a release status.
 *
 * Isolation invariant:
 * - Required targets (e.g. `live-browser-peers`, `ipfs-gateway`) failing, refused, or rolled back
 *   halt the release (`overall: 'halted'`).
 * - Optional targets (e.g. `github-mirror`, `archive-tier`) failing or refused mark the release
 *   `overall: 'degraded'` while keeping all required targets live — GitHub can never block Verdant.
 * - Any target with conflicting ordinals yields `overall: 'unresolved'`.
 */
export function summarizeReleaseDeployment(params: {
  readonly releasePin: string;
  readonly attempt: string;
  readonly requiredTargets: readonly DeploymentTargetId[];
  readonly optionalTargets?: readonly DeploymentTargetId[];
  readonly observations: ReadonlyArray<{
    readonly releasePin: string;
    readonly attempt: string;
    readonly target: string;
    readonly ordinal: unknown;
    readonly state: string;
  }>;
}): ReleaseDeploymentSummary {
  const optionalTargets = params.optionalTargets ?? [];
  const allTargets = Array.from(new Set([...params.requiredTargets, ...optionalTargets]));
  const targets: Record<string, 'awaiting-evidence' | 'unresolved' | DeploymentTargetState> = {};
  const liveTargets: string[] = [];
  const degradedOptionalTargets: string[] = [];
  const haltedRequiredTargets: string[] = [];

  let anyUnresolved = false;
  let anyRequiredPending = false;

  for (const target of allTargets) {
    const state = projectTargetDeployment(
      { releasePin: params.releasePin, attempt: params.attempt, target },
      params.observations,
    );
    targets[target] = state;
    const isRequired = params.requiredTargets.includes(target);

    if (state === 'unresolved') {
      anyUnresolved = true;
      continue;
    }
    if (state === 'verified' || state === 'deployed') {
      liveTargets.push(target);
      continue;
    }
    if (state === 'failed' || state === 'refused' || state === 'rolled-back' || state === 'degraded') {
      if (isRequired) {
        haltedRequiredTargets.push(target);
      } else {
        degradedOptionalTargets.push(target);
      }
      continue;
    }
    if (isRequired) {
      anyRequiredPending = true;
    }
  }

  let overall: ReleaseDeploymentSummary['overall'];
  if (anyUnresolved) {
    overall = 'unresolved';
  } else if (haltedRequiredTargets.length > 0) {
    overall = 'halted';
  } else if (anyRequiredPending) {
    overall = 'pending';
  } else if (degradedOptionalTargets.length > 0) {
    overall = 'degraded';
  } else {
    overall = 'live';
  }

  return {
    releasePin: params.releasePin,
    attempt: params.attempt,
    overall,
    targets,
    liveTargets,
    degradedOptionalTargets,
    haltedRequiredTargets,
  };
}

/**
 * Evaluates whether a staged rollout (`canary` -> `staged` -> `ga`) may advance based on
 * monotonic `PeerRolloutReceipt` observations from canary/active peers.
 */
export function evaluateRolloutPromotion(params: {
  readonly currentStage: RolloutStage;
  readonly attempt: string;
  readonly pin: string;
  readonly canaryPeers: readonly string[];
  readonly receipts: ReadonlyArray<PeerRolloutReceipt>;
  readonly minCanaryHealthy?: number;
}): StagePromotionDecision {
  const nextStage: RolloutStage | null =
    params.currentStage === 'canary'
      ? 'staged'
      : params.currentStage === 'staged'
        ? 'ga'
        : null;

  if (!nextStage) {
    return {
      allowed: false,
      nextStage: null,
      healthyCanaryCount: 0,
      blockedPeers: [],
      reason: 'Release is already at GA',
    };
  }

  const allObservedPeers = new Set<string>([
    ...params.canaryPeers,
    ...params.receipts
      .filter((r) => r.attempt === params.attempt && r.pin === params.pin)
      .map((r) => r.peer),
  ]);

  const blockedPeers: string[] = [];
  let healthyCanaryCount = 0;

  for (const peer of allObservedPeers) {
    const state: 'awaiting-evidence' | 'unresolved' | PeerRolloutState = projectPeerRollout(
      { peer, attempt: params.attempt, pin: params.pin },
      params.receipts,
    );
    if (state === 'rolled-back' || state === 'refused' || state === 'unresolved') {
      blockedPeers.push(peer);
    } else if (state === 'healthy' && params.canaryPeers.includes(peer)) {
      healthyCanaryCount += 1;
    }
  }

  if (blockedPeers.length > 0) {
    return {
      allowed: false,
      nextStage,
      healthyCanaryCount,
      blockedPeers,
      reason: `Rollout halted: peer(s) reported rollback/refusal/conflict (${blockedPeers.join(', ')})`,
    };
  }

  const requiredHealthy = Math.max(1, params.minCanaryHealthy ?? params.canaryPeers.length);
  if (healthyCanaryCount < requiredHealthy) {
    return {
      allowed: false,
      nextStage,
      healthyCanaryCount,
      blockedPeers: [],
      reason: `Awaiting healthy canary receipts (${healthyCanaryCount}/${requiredHealthy})`,
    };
  }

  return {
    allowed: true,
    nextStage,
    healthyCanaryCount,
    blockedPeers: [],
    reason: `Canary quorum healthy (${healthyCanaryCount}/${requiredHealthy}); cleared for ${nextStage}`,
  };
}

/**
 * Computes a deterministic release pin ID from canonical JSON fields (excluding `pinId`).
 */
export async function createReleasePin(params: {
  readonly version: string;
  readonly rev: string;
  readonly commit: string;
  readonly issuerPrismId: string;
  readonly stage: RolloutStage;
  readonly qa: VerdantReleasePin['qa'];
  readonly bundle: LiveBundleManifest;
  readonly blankFrameCar?: VerdantReleasePin['blankFrameCar'];
  readonly targets: readonly DeploymentTargetId[];
  readonly issuedAt?: string;
}): Promise<VerdantReleasePin> {
  if (params.qa.gatesFailed > 0 || params.qa.gatesPassed <= 0 || !params.qa.ratchetPassed) {
    throw new Error(
      `refused: cannot cut Verdant Release Pin with incomplete QA (passed=${params.qa.gatesPassed}, failed=${params.qa.gatesFailed}, ratchet=${params.qa.ratchetPassed})`,
    );
  }
  const validatedBundle = parseLiveBundleManifest({
    ...params.bundle,
    schema: LIVE_BUNDLE_SCHEMA,
  });
  const unsigned = {
    schema: RELEASE_PIN_SCHEMA,
    version: params.version,
    rev: params.rev,
    commit: params.commit,
    issuedAt: params.issuedAt ?? new Date().toISOString(),
    issuerPrismId: params.issuerPrismId,
    stage: params.stage,
    qa: params.qa,
    bundle: validatedBundle,
    ...(params.blankFrameCar ? { blankFrameCar: params.blankFrameCar } : {}),
    targets: [...params.targets],
  };
  const digestBytes = new Uint8Array(
    await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(canonicalJson(unsigned)),
    ),
  );
  const pinHash = Array.from(digestBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    ...unsigned,
    pinId: `vrel-${pinHash.slice(0, 16)}`,
  };
}

/**
 * Validates an incoming `VerdantReleasePin` received over public IPFS IPNS V2 or WebRTC
 * before handing its `bundle` manifest to `VerdantLiveUpdater`.
 */
export async function verifyReleasePin(raw: unknown): Promise<VerdantReleasePin> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('refused: release pin is not an object');
  }
  const pin = raw as Partial<VerdantReleasePin>;
  if (pin.schema !== RELEASE_PIN_SCHEMA) {
    throw new Error(`refused: unsupported release pin schema "${String(pin.schema)}"`);
  }
  if (!isNonEmptyString(pin.pinId) || !isNonEmptyString(pin.version) || !isNonEmptyString(pin.rev)) {
    throw new Error('refused: release pin missing pinId/version/rev');
  }
  if (!pin.qa || pin.qa.gatesFailed !== 0 || pin.qa.gatesPassed <= 0 || !pin.qa.ratchetPassed) {
    throw new Error('refused: release pin failed QA gate checks');
  }
  const validatedBundle = parseLiveBundleManifest(pin.bundle);
  const recomputed = await createReleasePin({
    version: pin.version,
    rev: pin.rev,
    commit: pin.commit ?? '',
    issuerPrismId: pin.issuerPrismId ?? '',
    stage: pin.stage ?? 'canary',
    qa: pin.qa,
    bundle: validatedBundle,
    ...(pin.blankFrameCar ? { blankFrameCar: pin.blankFrameCar } : {}),
    targets: pin.targets ?? [],
    issuedAt: pin.issuedAt,
  });
  if (recomputed.pinId !== pin.pinId) {
    throw new Error(`refused: release pin digest mismatch (expected ${recomputed.pinId}, got ${pin.pinId})`);
  }
  return recomputed;
}
