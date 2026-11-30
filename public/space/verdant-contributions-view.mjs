// View #4 (Contributions) model + strict thread membership-change authorization.
// Designed for 1:1 GUI + MCP resource parity (`verdant://space/<spaceId>/contributions`).
// Zero external dependencies; WebCrypto ECDSA P-256 + SHA-256 only.

import { canRead, canonicalJson } from './verdant-visibility.mjs';

const utf8 = new TextEncoder();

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
// Allowed ONLY for: thread holder, verified parent of thread holder, or holder of an explicit
// verified `membership-authority` / `share-authority` edge granted by an authorized authority.
export function canManageMembership(graph, actorPrismId, thread) {
  if (!actorPrismId || !thread || !thread.id || !thread.holderPrismId) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }
  if (actorPrismId === thread.holderPrismId) {
    return { ok: true, basis: 'holder' };
  }
  if (isVerifiedAncestor(graph, actorPrismId, thread.holderPrismId)) {
    return { ok: true, basis: 'parent_chain' };
  }
  for (const e of graph?.edges ?? []) {
    if (!e || e.revoked === true || e.verified !== true) continue;
    if (e.kind !== 'membership-authority' && e.kind !== 'share-authority') continue;
    if (e.scopeId !== thread.id) continue;
    const grantorAuthorized =
      e.grantor === thread.holderPrismId || isVerifiedAncestor(graph, e.grantor, thread.holderPrismId);
    if (!grantorAuthorized) continue;
    if (e.grantee === actorPrismId || isVerifiedAncestor(graph, actorPrismId, e.grantee)) {
      return { ok: true, basis: 'membership_authority' };
    }
  }
  return { ok: false, code: 'ERR_INSUFFICIENT_MEMBERSHIP_AUTHORITY' };
}

// Verifies a signed membership change (and rejects spoofed thread-created/thread-updated records).
export async function verifyThreadMembershipChange({ graph, thread, event, resolveSenderKey }) {
  if (!event || typeof event.actorPrismId !== 'string' || !event.threadId) {
    return { accepted: false, code: 'ERR_INVALID_EVENT_SIGNATURE' };
  }
  if (!(event.signature instanceof Uint8Array) || event.signature.length !== 64) {
    return { accepted: false, code: 'ERR_INVALID_EVENT_SIGNATURE' };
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
    targetPrismId: event.targetPrismId ?? null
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
    // Visibility filter: public Space proposals are visible to all; private drafts require canRead.
    const visibilityItem = p.visibility === 'public-space-listing'
      ? { id: p.id, visibility: 'public-space-listing' }
      : { id: p.id, holderPrismId: p.authorPrismId };
    const readCheck = canRead(graph, readerPrismId, visibilityItem);
    if (!readCheck.ok) continue;

    const authorParentChain = findAncestorChainRootFirst(graph, p.authorPrismId);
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
        verified = {
          credentialId: entry.credentialId,
          signerPrismId: cred.subjectPrismId,
          signerLegalName: cred.legalName,
          issuerId: cred.issuerId
        };
        break;
      }
    }

    if (verified) {
      entries.push({
        id: p.id,
        title: p.title,
        digest: p.digest,
        authorPrismId: p.authorPrismId,
        authorParentChain,
        status: 'verified',
        humanSignature: verified,
        refusalCode: null
      });
    } else {
      const refusalCode =
        ['ERR_REVOKED_IDENTITY', 'ERR_UNVERIFIED_LEGAL_IDENTITY', 'ERR_INVALID_SIGNATURE']
          .find(code => failures.has(code)) ?? 'ERR_MISSING_HUMAN_SIGNATURE';
      entries.push({
        id: p.id,
        title: p.title,
        digest: p.digest,
        authorPrismId: p.authorPrismId,
        authorParentChain,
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
