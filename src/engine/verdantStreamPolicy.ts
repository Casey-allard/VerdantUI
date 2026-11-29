/**
 * Verdant Stream Policy & Open-Contribution Governance (`src/engine/verdantStreamPolicy.ts`)
 *
 * Implements Alex's 5-point open-contribution stream governance contract (`evt-dec24110ac50` /
 * `evt-2385f53f823d`, aligning with `Studio.Stream` `VS-170..199`, `VE-70`, TUF thresholds,
 * RFC 5280/6960 revocation, IPIP-383 denylists, W3C VC 2.0, and NIST SP 800-63 IAL2+):
 *   1. Quorum-gated mutations: every stream mutation requires an announce signature plus at least
 *      one distinct co-signature from another authorized stream member (configurable VE-70 / TUF threshold).
 *   2. Revocation & cross-stream pin refcounting: revoking a pin in stream A unpins it from A;
 *      content ages out iff no active stream pins it (refcount === 0).
 *   3. Cross-stream pinning: stream B pinning a CID retains it independently of stream A's revocation.
 *   4. Pre-emptive signed denylist (`IPIP-383`): any CID present in an active signed denylist is
 *      refused prior to resolution across all streams that enforce that denylist.
 *   5. Per-project identity policy: W3C VC 2.0 legal-name credential bound to Prism ID at
 *      NIST 800-63 IAL2+ with selective disclosure (zero raw ID document stored); required for
 *      `critical-infrastructure` class projects (Verdant, Prism, LexLean, UOR).
 */

export type ProjectClass = 'standard' | 'critical-infrastructure';

export interface IdentityCredentialAssertion {
  readonly schema: 'w3c/vc/2.0';
  readonly subjectPrismId: string;
  readonly issuerDid: string;
  readonly assuranceLevel: 'IAL1' | 'IAL2' | 'IAL3';
  readonly legalNameBound: boolean;
  readonly selectiveDisclosure: boolean;
  readonly rawDocumentStored: boolean;
  readonly status: 'active' | 'revoked' | 'expired';
  readonly signatureHex: string;
}

export interface StreamGovernancePolicy {
  readonly streamId: string;
  readonly projectClass: ProjectClass;
  readonly authorizedMembers: readonly string[];
  /** Minimum distinct valid member signatures required (must be >= 2 for co-signed open streams). */
  readonly quorumThreshold: number;
  readonly requireLegalNameCredential: boolean;
  readonly minAssuranceLevel: 'IAL1' | 'IAL2' | 'IAL3';
  readonly denylistIds: readonly string[];
}

export interface StreamSignature {
  readonly signerPrismId: string;
  readonly role: 'announcer' | 'co-signer';
  readonly signatureValid: boolean;
  readonly credential?: IdentityCredentialAssertion;
}

export interface StreamMutationProposal {
  readonly streamId: string;
  readonly targetCid: string;
  readonly action: 'pin' | 'unpin' | 'revoke';
  readonly announcerPrismId: string;
  readonly signatures: readonly StreamSignature[];
}

export interface SignedDenylistRecord {
  readonly schema: 'verdant/denylist/ipip-383/1';
  readonly denylistId: string;
  readonly issuerPrismId: string;
  readonly signatureValid: boolean;
  readonly blockedCids: readonly string[];
}

export interface StreamPinEntry {
  readonly streamId: string;
  readonly cid: string;
  readonly status: 'pinned' | 'revoked';
}

export interface PolicyVerdict {
  readonly allowed: boolean;
  readonly code:
    | 'OK'
    | 'ERR_DENYLISTED'
    | 'ERR_UNSIGNED'
    | 'ERR_SINGLE_PARTY'
    | 'ERR_QUORUM_UNMET'
    | 'ERR_UNAUTHORIZED_SIGNER'
    | 'ERR_MISSING_CREDENTIAL'
    | 'ERR_LOW_ASSURANCE'
    | 'ERR_RAW_ID_STORED'
    | 'ERR_CREDENTIAL_REVOKED'
    | 'ERR_REVOKED_UNPINNED';
  readonly reason: string;
  readonly validSigners?: readonly string[];
}

const CRITICAL_INFRA_PROJECTS = new Set(['verdant', 'prism', 'lexlean', 'uor']);
const ASSURANCE_RANK: Readonly<Record<'IAL1' | 'IAL2' | 'IAL3', number>> = {
  IAL1: 1,
  IAL2: 2,
  IAL3: 3,
};

export function createDefaultStreamPolicy(params: {
  readonly streamId: string;
  readonly projectName: string;
  readonly authorizedMembers: readonly string[];
  readonly quorumThreshold?: number;
  readonly denylistIds?: readonly string[];
}): StreamGovernancePolicy {
  const norm = params.projectName.trim().toLowerCase();
  const isCritical = CRITICAL_INFRA_PROJECTS.has(norm);
  return {
    streamId: params.streamId,
    projectClass: isCritical ? 'critical-infrastructure' : 'standard',
    authorizedMembers: Array.from(new Set(params.authorizedMembers)),
    quorumThreshold: Math.max(2, params.quorumThreshold ?? 2),
    requireLegalNameCredential: isCritical,
    minAssuranceLevel: isCritical ? 'IAL2' : 'IAL1',
    denylistIds: params.denylistIds ?? [],
  };
}

/**
 * Verifies a W3C VC 2.0 legal-name credential against per-project identity policy:
 * bound to Prism ID, selective disclosure, zero raw ID document stored, active status,
 * and meeting minimum NIST 800-63 IAL level.
 */
export function evaluateIdentityCredential(
  policy: StreamGovernancePolicy,
  signerPrismId: string,
  credential?: IdentityCredentialAssertion,
): PolicyVerdict {
  const required = policy.requireLegalNameCredential || policy.projectClass === 'critical-infrastructure';
  if (!required) {
    return { allowed: true, code: 'OK', reason: 'Standard project class allows pseudonymous Prism ID' };
  }
  if (!credential || credential.schema !== 'w3c/vc/2.0' || !credential.signatureHex) {
    return {
      allowed: false,
      code: 'ERR_MISSING_CREDENTIAL',
      reason: `refused: ${policy.streamId} (${policy.projectClass}) requires a signed W3C VC 2.0 legal-name credential`,
    };
  }
  if (credential.rawDocumentStored) {
    return {
      allowed: false,
      code: 'ERR_RAW_ID_STORED',
      reason: 'refused: credential must use selective disclosure with zero raw ID document stored',
    };
  }
  if (!credential.selectiveDisclosure || !credential.legalNameBound || credential.subjectPrismId !== signerPrismId) {
    return {
      allowed: false,
      code: 'ERR_MISSING_CREDENTIAL',
      reason: `refused: W3C VC 2.0 credential is not selectively bound to ${signerPrismId}`,
    };
  }
  if (credential.status !== 'active') {
    return {
      allowed: false,
      code: 'ERR_CREDENTIAL_REVOKED',
      reason: `refused: credential for ${signerPrismId} is ${credential.status}`,
    };
  }
  if (ASSURANCE_RANK[credential.assuranceLevel] < ASSURANCE_RANK[policy.minAssuranceLevel]) {
    return {
      allowed: false,
      code: 'ERR_LOW_ASSURANCE',
      reason: `refused: credential assurance ${credential.assuranceLevel} below required ${policy.minAssuranceLevel}`,
    };
  }
  return { allowed: true, code: 'OK', reason: `Verified ${credential.assuranceLevel} VC 2.0 credential` };
}

/**
 * Evaluates pre-emptive signed denylists (`IPIP-383`) before a stream may pin or resolve a CID.
 */
export function evaluateDenylistGate(
  policy: StreamGovernancePolicy,
  cid: string,
  denylists: readonly SignedDenylistRecord[],
): PolicyVerdict {
  const enforced = new Set(policy.denylistIds);
  for (const dl of denylists) {
    if (!enforced.has(dl.denylistId)) continue;
    if (!dl.signatureValid) continue; // Ignore unsigned/forged denylist claims
    if (dl.blockedCids.includes(cid)) {
      return {
        allowed: false,
        code: 'ERR_DENYLISTED',
        reason: `refused: CID ${cid} is pre-emptively blocked by signed denylist ${dl.denylistId} (IPIP-383)`,
      };
    }
  }
  return { allowed: true, code: 'OK', reason: 'CID not blocked by enforced denylists' };
}

/**
 * Evaluates a stream mutation proposal under VE-70 / TUF co-signature quorum,
 * per-project W3C VC 2.0 identity policy, and IPIP-383 denylist rules.
 */
export function evaluateStreamMutation(
  policy: StreamGovernancePolicy,
  proposal: StreamMutationProposal,
  denylists: readonly SignedDenylistRecord[] = [],
): PolicyVerdict {
  if (proposal.action === 'pin') {
    const dlVerdict = evaluateDenylistGate(policy, proposal.targetCid, denylists);
    if (!dlVerdict.allowed) return dlVerdict;
  }

  const validRaw = proposal.signatures.filter((s) => s.signatureValid);
  if (validRaw.length === 0) {
    return {
      allowed: false,
      code: 'ERR_UNSIGNED',
      reason: 'refused: stream mutation carries zero valid signatures',
    };
  }

  const members = new Set(policy.authorizedMembers);
  const distinctAuthorized = new Map<string, StreamSignature>();
  for (const sig of validRaw) {
    if (!members.has(sig.signerPrismId)) {
      return {
        allowed: false,
        code: 'ERR_UNAUTHORIZED_SIGNER',
        reason: `refused: signer ${sig.signerPrismId} is not an authorized member of ${policy.streamId}`,
      };
    }
    const credVerdict = evaluateIdentityCredential(policy, sig.signerPrismId, sig.credential);
    if (!credVerdict.allowed) return credVerdict;
    distinctAuthorized.set(sig.signerPrismId, sig);
  }

  if (!distinctAuthorized.has(proposal.announcerPrismId)) {
    return {
      allowed: false,
      code: 'ERR_UNSIGNED',
      reason: `refused: announcer ${proposal.announcerPrismId} did not sign the mutation`,
    };
  }

  const coSigners = Array.from(distinctAuthorized.keys()).filter(
    (id) => id !== proposal.announcerPrismId,
  );
  if (coSigners.length === 0) {
    return {
      allowed: false,
      code: 'ERR_SINGLE_PARTY',
      reason: 'refused: stream mutation requires at least one distinct co-signer beyond the announcer',
    };
  }

  const effectiveQuorum = Math.max(2, policy.quorumThreshold);
  if (distinctAuthorized.size < effectiveQuorum) {
    return {
      allowed: false,
      code: 'ERR_QUORUM_UNMET',
      reason: `refused: quorum unmet (${distinctAuthorized.size}/${effectiveQuorum} distinct valid member signatures)`,
    };
  }

  return {
    allowed: true,
    code: 'OK',
    reason: `Approved by ${distinctAuthorized.size}/${effectiveQuorum} authorized members`,
    validSigners: Array.from(distinctAuthorized.keys()),
  };
}

/**
 * Projects content retention & resolvability across streams after revocations,
 * cross-stream pins, and signed IPIP-383 denylists.
 */
export function resolveContentAcrossStreams(params: {
  readonly cid: string;
  readonly pins: readonly StreamPinEntry[];
  readonly policies: ReadonlyMap<string, StreamGovernancePolicy>;
  readonly denylists: readonly SignedDenylistRecord[];
}): {
  readonly cid: string;
  readonly activeStreams: readonly string[];
  readonly revokedStreams: readonly string[];
  readonly blockedByStreams: readonly string[];
  readonly refcount: number;
  readonly agesOut: boolean;
  readonly resolvable: boolean;
} {
  const activeStreams: string[] = [];
  const revokedStreams: string[] = [];
  const blockedByStreams: string[] = [];

  for (const entry of params.pins) {
    if (entry.cid !== params.cid) continue;
    const pol = params.policies.get(entry.streamId);
    if (pol) {
      const dl = evaluateDenylistGate(pol, params.cid, params.denylists);
      if (!dl.allowed) {
        blockedByStreams.push(entry.streamId);
        continue;
      }
    }
    if (entry.status === 'pinned') {
      activeStreams.push(entry.streamId);
    } else {
      revokedStreams.push(entry.streamId);
    }
  }

  const refcount = activeStreams.length;
  return {
    cid: params.cid,
    activeStreams,
    revokedStreams,
    blockedByStreams,
    refcount,
    agesOut: refcount === 0,
    resolvable: refcount > 0,
  };
}
