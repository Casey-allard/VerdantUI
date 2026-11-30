// View #4 (Contributions) model + strict thread membership-change & sender admission authorization.
// Designed for 1:1 GUI + MCP resource parity (`verdant://space/<spaceId>/contributions`).
// Normalizes both string prismIds and live MCP `{ prismId }` participant objects.
// Zero external dependencies; WebCrypto ECDSA P-256 + SHA-256 only.

import { canRead, canReadIdentityField, canonicalJson } from './verdant-visibility.mjs';

const utf8 = new TextEncoder();
const VALID_MEMBERSHIP_ACTIONS = new Set(['add-member', 'remove-member', 'create-thread']);

export function extractParticipantId(entry) {
  if (typeof entry === 'string' && entry.trim().length > 0) return entry.trim();
  if (entry && typeof entry === 'object' && typeof entry.prismId === 'string' && entry.prismId.trim().length > 0) {
    return entry.prismId.trim();
  }
  return null;
}

export function normalizeParticipants(thread) {
  const set = new Set();
  const holder = extractParticipantId(thread?.holderPrismId);
  if (holder) set.add(holder);
  if (Array.isArray(thread?.participants)) {
    for (const entry of thread.participants) {
      const id = extractParticipantId(entry);
      if (id) set.add(id);
    }
  }
  return set;
}

export function contributionSigningBytes(spaceId, contributionDigest) {
  return utf8.encode(JSON.stringify(['verdant/publication-signature/1', spaceId, 'contribution', contributionDigest]));
}

export function membershipChangeSigningBytes(ev) {
  return utf8.encode(canonicalJson({
    schema: 'verdant/thread-membership-change/1',
    id: ev.id,
    threadId: ev.threadId,
    action: ev.action, // 'add-member' | 'remove-member' | 'create-thread'
    actorPrismId: ev.actorPrismId,
    targetPrismId: ev.targetPrismId ?? null,
    at: ev.at
  }));
}

function findAncestorChainRootFirst(graph, targetPrismId) {
  const parentsOf = new Map();
  for (const e of graph?.edges ?? []) {
    if (!e || e.revoked === true || e.verified !== true) continue;
    if (e.kind === 'add-helper' && e.parent && e.child && e.parent !== e.child) {
      if (!parentsOf.has(e.child)) parentsOf.set(e.child, []);
      parentsOf.get(e.child).push(e.parent);
    }
  }
  const chain = [targetPrismId];
  const visited = new Set([targetPrismId]);
  let cur = targetPrismId;
  while (true) {
    const parents = parentsOf.get(cur);
    if (!parents || parents.length === 0) break;
    const next = parents.find(p => !visited.has(p));
    if (!next) break;
    visited.add(next);
    chain.unshift(next);
    cur = next;
  }
  return chain;
}

function isVerifiedAncestor(graph, ancestor, descendant) {
  if (ancestor === descendant) return true;
  const parentsOf = new Map();
  for (const e of graph?.edges ?? []) {
    if (!e || e.revoked === true || e.verified !== true) continue;
    if (e.kind === 'add-helper' && e.parent && e.child && e.parent !== e.child) {
      if (!parentsOf.has(e.child)) parentsOf.set(e.child, new Set());
      parentsOf.get(e.child).add(e.parent);
    }
  }
  const visited = new Set([descendant]);
  const queue = [descendant];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const p of parentsOf.get(cur) ?? []) {
      if (p === ancestor) return true;
      if (!visited.has(p)) {
        visited.add(p);
        queue.push(p);
      }
    }
  }
  return false;
}

// Strict membership-management authority check:
// Ordinary read permission (`canRead`) NEVER authorizes changing thread membership!
// Accepts both string prismIds and live MCP `{ prismId }` participant objects; refuses empty audiences.
export function canManageMembership(graph, actorPrismId, thread) {
  if (!actorPrismId || !thread || !thread.id) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }
  const holderId = extractParticipantId(thread.holderPrismId);
  const participantIds = Array.isArray(thread.participants)
    ? thread.participants.map(extractParticipantId).filter(Boolean)
    : [];
  if (!holderId && participantIds.length === 0) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }

  if (holderId) {
    if (actorPrismId === holderId) {
      return { ok: true, basis: 'holder' };
    }
    if (isVerifiedAncestor(graph, actorPrismId, holderId)) {
      return { ok: true, basis: 'parent_chain' };
    }
    for (const e of graph?.edges ?? []) {
      if (!e || e.revoked === true || e.verified !== true) continue;
      if (e.kind !== 'membership-authority' && e.kind !== 'share-authority') continue;
      if (e.scopeId !== thread.id) continue;
      const grantorAuthorized =
        e.grantor === holderId || isVerifiedAncestor(graph, e.grantor, holderId);
      if (!grantorAuthorized) continue;
      if (e.grantee === actorPrismId || isVerifiedAncestor(graph, actorPrismId, e.grantee)) {
        return { ok: true, basis: 'membership_authority' };
      }
    }
  }

  if ((!holderId || thread.membershipPolicy === 'existing-member-add') && participantIds.length > 0) {
    for (const member of participantIds) {
      if (actorPrismId === member) {
        return { ok: true, basis: 'existing_member' };
      }
      if (isVerifiedAncestor(graph, actorPrismId, member)) {
        return { ok: true, basis: 'member_parent_chain' };
      }
    }
  }

  return { ok: false, code: 'ERR_INSUFFICIENT_MEMBERSHIP_AUTHORITY' };
}

// Verifies a signed membership change (and rejects spoofed thread-created/thread-updated
// or non-member self-add records).
export async function verifyThreadMembershipChange({ graph, thread, event, resolveSenderKey }) {
  if (!event || typeof event.actorPrismId !== 'string' || !event.threadId ||
      !VALID_MEMBERSHIP_ACTIONS.has(event.action)) {
    return { accepted: false, code: 'ERR_INVALID_EVENT_SIGNATURE' };
  }
  if (!(event.signature instanceof Uint8Array) || event.signature.length !== 64) {
    return { accepted: false, code: 'ERR_INVALID_EVENT_SIGNATURE' };
  }
  if (typeof resolveSenderKey !== 'function') {
    return { accepted: false, code: 'ERR_SPOOFED_THREAD_MEMBERSHIP' };
  }
  const key = await resolveSenderKey(event.actorPrismId);
  if (!key) return { accepted: false, code: 'ERR_SPOOFED_THREAD_MEMBERSHIP' };
  const sigOk = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    event.signature,
    membershipChangeSigningBytes(event)
  );
  if (!sigOk) return { accepted: false, code: 'ERR_SPOOFED_THREAD_MEMBERSHIP' };

  if (!thread || thread.id !== event.threadId) {
    return { accepted: false, code: 'ERR_SPOOFED_THREAD_MEMBERSHIP' };
  }
  const auth = canManageMembership(graph, event.actorPrismId, thread);
  if (!auth.ok) {
    return { accepted: false, code: auth.code };
  }
  return {
    accepted: true,
    basis: auth.basis,
    action: event.action,
    threadId: event.threadId,
    actorPrismId: event.actorPrismId,
    targetPrismId: event.targetPrismId ?? null
  };
}

// Closes the two-pass discovery gap (browser + MCP ingest):
// A signed event from a non-member NEVER auto-adds its sender to `thread.participants`.
// Admission of a non-member sender requires a verified `add-member` record signed by an
// existing authorized member (verified via `verifyThreadMembershipChange`).
export async function decideThreadSenderAdmission({
  graph,
  thread,
  event,
  membershipAdds = [],
  resolveSenderKey
}) {
  if (!thread || typeof thread.id !== 'string' || !thread.id ||
      !event || event.threadId !== thread.id ||
      typeof event.senderPrismId !== 'string' || !event.senderPrismId) {
    return { accepted: false, admitSender: false, code: 'ERR_INVALID_THREAD_EVENT' };
  }

  const members = normalizeParticipants(thread);
  if (members.size === 0) {
    return { accepted: false, admitSender: false, code: 'ERR_EMPTY_AUDIENCE' };
  }
  if (members.has(event.senderPrismId)) {
    return {
      accepted: true,
      admitSender: false,
      basis: 'existing_member',
      participants: Array.from(members).sort()
    };
  }

  for (const add of membershipAdds) {
    if (!add || add.action !== 'add-member' || add.threadId !== thread.id ||
        add.targetPrismId !== event.senderPrismId) {
      continue;
    }
    if (Number.isSafeInteger(add.at) && Number.isSafeInteger(event.at) && add.at > event.at) {
      continue;
    }
    const verified = await verifyThreadMembershipChange({
      graph,
      thread,
      event: add,
      resolveSenderKey
    });
    if (verified.accepted) {
      members.add(event.senderPrismId);
      return {
        accepted: true,
        admitSender: true,
        basis: 'member_signed_add',
        addedBy: verified.actorPrismId,
        addEventId: add.id ?? null,
        participants: Array.from(members).sort()
      };
    }
  }

  return {
    accepted: false,
    admitSender: false,
    code: 'ERR_SENDER_NOT_MEMBER',
    quarantine: true
  };
}

// Evaluates View #4 ("Contributions") identically for the VerdantUI Space GUI and MCP resource.
export async function evaluateContributionsView({
  graph,
  readerPrismId,
  spaceId,
  proposals = [],
  signatures = [],
  lookupCredential
}) {
  const entries = [];
  for (const p of proposals) {
    const visibilityItem = p.visibility === 'public-space-listing'
      ? { id: p.id, visibility: 'public-space-listing' }
      : { id: p.id, holderPrismId: p.authorPrismId };
    const readCheck = canRead(graph, readerPrismId, visibilityItem);
    if (!readCheck.ok) continue;

    const rawAuthorChain = findAncestorChainRootFirst(graph, p.authorPrismId);
    const canSeeAuthorId = canReadIdentityField(graph, readerPrismId, p.authorPrismId, 'prismId').ok;
    const canSeeAuthorChain = rawAuthorChain.every(id => canReadIdentityField(graph, readerPrismId, id, 'prismId').ok);
    const matchingSigs = signatures.filter(s => s?.role === 'contribution' && s.digest === p.digest);

    let verified = null;
    const failures = new Set();
    for (const entry of matchingSigs) {
      const cred = await lookupCredential(entry.credentialId);
      if (!cred?.key || cred.key.algorithm?.namedCurve !== 'P-256') {
        failures.add('ERR_UNVERIFIED_LEGAL_IDENTITY');
        continue;
      }
      const sigOk = entry.signature instanceof Uint8Array && entry.signature.length === 64 &&
        await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          cred.key,
          entry.signature,
          contributionSigningBytes(spaceId, p.digest)
        );
      if (!sigOk) {
        failures.add('ERR_INVALID_SIGNATURE');
        continue;
      }
      if (cred.status === 'revoked') {
        failures.add('ERR_REVOKED_IDENTITY');
      } else if (cred.status !== 'verified-human') {
        failures.add('ERR_UNVERIFIED_LEGAL_IDENTITY');
      } else {
        const canSeeSignerId = canReadIdentityField(graph, readerPrismId, cred.subjectPrismId, 'prismId').ok;
        const canSeeLegalName = canReadIdentityField(graph, readerPrismId, cred.subjectPrismId, 'legalName').ok;
        verified = {
          verified: true,
          issuerId: cred.issuerId,
          ...(canSeeSignerId ? { credentialId: entry.credentialId, signerPrismId: cred.subjectPrismId } : {}),
          ...(canSeeLegalName ? { signerLegalName: cred.legalName } : {})
        };
        break;
      }
    }

    const basePublic = {
      id: p.id,
      title: p.title,
      digest: p.digest,
      ...(canSeeAuthorId ? { authorPrismId: p.authorPrismId } : {}),
      ...(canSeeAuthorChain ? { authorParentChain: rawAuthorChain } : {})
    };

    if (verified) {
      entries.push({
        ...basePublic,
        status: 'verified',
        humanSignature: verified,
        refusalCode: null
      });
    } else {
      const refusalCode =
        ['ERR_REVOKED_IDENTITY', 'ERR_UNVERIFIED_LEGAL_IDENTITY', 'ERR_INVALID_SIGNATURE']
          .find(code => failures.has(code)) ?? 'ERR_MISSING_HUMAN_SIGNATURE';
      entries.push({
        ...basePublic,
        status: 'refused',
        humanSignature: null,
        refusalCode
      });
    }
  }
  return {
    schema: 'verdant/space-contributions-view/1',
    spaceId,
    readerPrismId,
    totalVisible: entries.length,
    verifiedCount: entries.filter(e => e.status === 'verified').length,
    refusedCount: entries.filter(e => e.status === 'refused').length,
    entries
  };
}
