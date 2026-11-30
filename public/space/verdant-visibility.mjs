// Zero-owner, share-or-inherit visibility, verified human legal-name credential lookup,
// and signed public-mailbox ingress verification.
// Zero external dependencies; WebCrypto ECDSA P-256 + SHA-256 only.

const utf8 = new TextEncoder();

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

export function attestationSigningBytes(att) {
  return utf8.encode(canonicalJson({
    schema: 'verdant/legal-name-attestation/1',
    credentialId: att.credentialId,
    subjectPrismId: att.subjectPrismId,
    subjectKind: att.subjectKind,
    legalName: att.legalName,
    issuerId: att.issuerId,
    subjectPublicKeyJwk: att.subjectPublicKeyJwk,
    issuedAt: att.issuedAt,
    expiresAt: att.expiresAt ?? null
  }));
}

export function mailboxEnvelopeSigningBytes(env) {
  return utf8.encode(canonicalJson({
    schema: 'verdant/mailbox-envelope/1',
    mailboxId: env.mailboxId,
    seq: env.seq,
    eventId: env.event?.id ?? null,
    eventDigest: env.eventDigest
  }));
}

export function threadEventSigningBytes(ev) {
  return utf8.encode(canonicalJson({
    schema: 'verdant/thread-event/1',
    id: ev.id,
    threadId: ev.threadId,
    senderPrismId: ev.senderPrismId,
    kind: ev.kind,
    at: ev.at,
    body: ev.body
  }));
}

export function canRemoveSpace(spaceRecord) {
  if (!spaceRecord || typeof spaceRecord.spaceId !== 'string' || !spaceRecord.spaceId) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }
  if (spaceRecord.systemSpace === true) {
    return { ok: false, code: 'ERR_SYSTEM_SPACE_UNREMOVABLE', spaceId: spaceRecord.spaceId };
  }
  return { ok: true };
}

function buildParentMaps(edges) {
  const parentsOf = new Map(); // child -> Set<parent>
  const verifiedAddHelper = [];
  let sawUnverified = false;
  for (const e of edges ?? []) {
    if (!e || e.revoked === true) continue;
    if (e.verified !== true) {
      sawUnverified = true;
      continue;
    }
    if (e.kind === 'add-helper' && e.parent && e.child && e.parent !== e.child) {
      verifiedAddHelper.push(e);
      if (!parentsOf.has(e.child)) parentsOf.set(e.child, new Set());
      parentsOf.get(e.child).add(e.parent);
    }
  }
  return { parentsOf, verifiedAddHelper, sawUnverified };
}

// Find shortest verified ancestor chain from `start` upward to `target` (cycle-safe BFS).
function findAncestorPath(parentsOf, start, target) {
  if (start === target) return [start];
  const visited = new Set([start]);
  const queue = [[start]];
  while (queue.length > 0) {
    const path = queue.shift();
    const cur = path[path.length - 1];
    const parents = parentsOf.get(cur);
    if (!parents) continue;
    for (const p of parents) {
      if (p === target) return [...path, p];
      if (!visited.has(p)) {
        visited.add(p);
        queue.push([...path, p]);
      }
    }
  }
  return null;
}

// Pure zero-owner, share-or-inherit read predicate.
// Note: owner/admin/anchor flags or possessing a CID/ciphertext confer ZERO read privilege.
export function canRead(graph, readerPrismId, item) {
  if (typeof readerPrismId !== 'string' || !readerPrismId || !item || typeof item.id !== 'string' || !item.id) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }

  // Public Space listing or public Space publication receipt (must never leak activation back-links).
  if (item.visibility === 'public-space-listing' || item.visibility === 'public-publication-receipt') {
    if (Array.isArray(item.activationBackLinks) && item.activationBackLinks.length > 0) {
      return { ok: false, code: 'ERR_PUBLICATION_LEAKS_ACTIVATION' };
    }
    return { ok: true, basis: 'public_listing', witnessPath: [item.id] };
  }

  if (typeof item.holderPrismId !== 'string' || !item.holderPrismId) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }

  // 1. Holder: strictly the profile the item belongs to (origin record), never CID/cache possession.
  if (item.holderPrismId === readerPrismId) {
    return { ok: true, basis: 'holder', witnessPath: [readerPrismId] };
  }

  const edges = Array.isArray(graph?.edges) ? graph.edges : [];
  const { parentsOf, sawUnverified } = buildParentMaps(edges);

  // 2. Transitive parent inheritance: reader is an ancestor of item.holderPrismId.
  const parentPath = findAncestorPath(parentsOf, item.holderPrismId, readerPrismId);
  if (parentPath) {
    return { ok: true, basis: 'parent_chain', witnessPath: parentPath.reverse() };
  }

  // Helper: can `actor` legitimately grant a direct share of `item`?
  // Only holder, a verified ancestor of holder, or an existing explicit member of the item.
  const canGrantItem = (actor) => {
    if (actor === item.holderPrismId) return true;
    if (findAncestorPath(parentsOf, item.holderPrismId, actor)) return true;
    if (Array.isArray(item.members) && item.members.includes(actor)) return true;
    return false;
  };

  // 3. Direct share (and transitive parent visibility over a direct-share grantee).
  for (const e of edges) {
    if (!e || e.revoked === true || e.verified !== true) continue;
    if (e.kind !== 'direct-share' || e.itemId !== item.id) continue;
    if (!canGrantItem(e.grantor)) continue;
    if (e.grantee === readerPrismId) {
      return { ok: true, basis: 'direct_share', witnessPath: [e.grantor, e.grantee] };
    }
    const granteeAncestor = findAncestorPath(parentsOf, e.grantee, readerPrismId);
    if (granteeAncestor) {
      return { ok: true, basis: 'parent_chain', witnessPath: [...granteeAncestor.reverse(), `share:${item.id}`] };
    }
  }

  // 4. Delegated inheritance: a verified ancestor of item.holderPrismId explicitly delegates
  //    visibility of a subtreeRoot (which is item.holderPrismId or an ancestor of it) to reader
  //    (or to a descendant of reader).
  let sawOutOfScopeDelegation = false;
  for (const e of edges) {
    if (!e || e.revoked === true || e.verified !== true) continue;
    if (e.kind !== 'delegate-inheritance' || !e.parent || !e.delegate || !e.subtreeRoot) continue;
    // Grantor `e.parent` must actually control `e.subtreeRoot` via parent chain.
    if (!findAncestorPath(parentsOf, e.subtreeRoot, e.parent)) continue;
    const readerMatchesDelegate =
      e.delegate === readerPrismId || Boolean(findAncestorPath(parentsOf, e.delegate, readerPrismId));
    if (!readerMatchesDelegate) continue;

    // Does `item.holderPrismId` lie inside `e.subtreeRoot`?
    const inSubtree = findAncestorPath(parentsOf, item.holderPrismId, e.subtreeRoot);
    if (inSubtree) {
      return {
        ok: true,
        basis: 'delegated_chain',
        witnessPath: [e.parent, `delegate:${e.delegate}`, ...inSubtree.reverse()]
      };
    }
    // Reader has a delegation from an ancestor of the item, but for a different subtree.
    if (findAncestorPath(parentsOf, item.holderPrismId, e.parent) || item.holderPrismId === e.parent) {
      sawOutOfScopeDelegation = true;
    }
  }

  if (sawOutOfScopeDelegation) {
    return { ok: false, code: 'ERR_DELEGATION_OUT_OF_SCOPE' };
  }
  if (sawUnverified) {
    // Check if an unverified edge would have granted access so callers get the exact diagnostic.
    const relaxedEdges = edges.map(e => (e && e.revoked !== true ? { ...e, verified: true } : e));
    const relaxed = canRead({ edges: relaxedEdges }, readerPrismId, item);
    if (relaxed.ok) return { ok: false, code: 'ERR_UNVERIFIED_EDGE' };
  }
  return { ok: false, code: 'ERR_NO_ACCESS_PATH' };
}

// Pluggable verified human legal-name credential lookup compatible with Codex's verifyPublication().
// Returns { key: CryptoKey, status: 'verified-human' | 'revoked' | 'unverified', ... }.
export function createCredentialLookup({ trustedIssuers, attestations, revocations = [], nowIso } = {}) {
  const issuerMap = new Map(Object.entries(trustedIssuers ?? {}));
  const attMap = new Map();
  for (const att of attestations ?? []) {
    if (att?.credentialId) attMap.set(att.credentialId, att);
  }
  const revokedIds = new Set(revocations);
  const nowMs = nowIso ? Date.parse(nowIso) : Date.now();

  return async function lookupCredential(credentialId) {
    const att = attMap.get(credentialId);
    if (!att) return null;
    const issuerKey = issuerMap.get(att.issuerId);
    if (!issuerKey) return { status: 'unverified', reason: 'untrusted-issuer' };
    if (!(att.issuerSignature instanceof Uint8Array) || att.issuerSignature.length !== 64) {
      return { status: 'unverified', reason: 'malformed-issuer-signature' };
    }
    const issuerOk = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      issuerKey,
      att.issuerSignature,
      attestationSigningBytes(att)
    );
    if (!issuerOk) return { status: 'unverified', reason: 'invalid-issuer-signature' };

    let subjectKey;
    try {
      subjectKey = await crypto.subtle.importKey(
        'jwk',
        att.subjectPublicKeyJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['verify']
      );
    } catch {
      return { status: 'unverified', reason: 'invalid-subject-key' };
    }

    if (revokedIds.has(credentialId) || att.revoked === true) {
      return { key: subjectKey, status: 'revoked', legalName: att.legalName, subjectPrismId: att.subjectPrismId };
    }
    if (att.subjectKind !== 'human' || typeof att.legalName !== 'string' || att.legalName.trim().length < 2) {
      return { key: subjectKey, status: 'unverified', reason: 'non-human-or-missing-legal-name' };
    }
    if (att.expiresAt && Date.parse(att.expiresAt) <= nowMs) {
      return { key: subjectKey, status: 'revoked', reason: 'expired', legalName: att.legalName };
    }
    return {
      key: subjectKey,
      status: 'verified-human',
      legalName: att.legalName,
      subjectPrismId: att.subjectPrismId,
      issuerId: att.issuerId
    };
  };
}

// Signed public-mailbox ingress verification (anti-spoofing + permission + idempotent dedup).
export async function verifyMailboxIngress({
  mailboxKey,
  envelope,
  resolveSenderKey,
  thread,
  graph,
  seenEventIds
}) {
  if (!mailboxKey || !envelope || !envelope.event || typeof envelope.event.id !== 'string') {
    return { accepted: false, code: 'ERR_UNSIGNED_MAILBOX' };
  }
  if (!(envelope.mailboxSignature instanceof Uint8Array) || envelope.mailboxSignature.length !== 64) {
    return { accepted: false, code: 'ERR_UNSIGNED_MAILBOX' };
  }
  const evBytes = threadEventSigningBytes(envelope.event);
  const evDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', evBytes)),
    n => n.toString(16).padStart(2, '0')).join('');
  if (envelope.eventDigest !== evDigest) {
    return { accepted: false, code: 'ERR_INVALID_MAILBOX_SIGNATURE' };
  }
  const mbOk = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    mailboxKey,
    envelope.mailboxSignature,
    mailboxEnvelopeSigningBytes(envelope)
  );
  if (!mbOk) return { accepted: false, code: 'ERR_INVALID_MAILBOX_SIGNATURE' };

  // Inner authorship check: mailbox signature NEVER proves inner authorship of forwarded content.
  const ev = envelope.event;
  if (!(ev.signature instanceof Uint8Array) || ev.signature.length !== 64) {
    return { accepted: false, code: 'ERR_INVALID_EVENT_SIGNATURE' };
  }
  const senderKey = await resolveSenderKey(ev.senderPrismId);
  if (!senderKey) return { accepted: false, code: 'ERR_SPOOFED_SENDER' };
  const evOk = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    senderKey,
    ev.signature,
    evBytes
  );
  if (!evOk) return { accepted: false, code: 'ERR_SPOOFED_SENDER' };

  // Membership / permission check (NO anchor auto-join, NO owner bypass).
  if (!thread || ev.threadId !== thread.id) {
    return { accepted: false, code: 'ERR_NOT_A_MEMBER' };
  }
  const members = Array.isArray(thread.members) ? thread.members : [];
  const access = members.includes(ev.senderPrismId)
    ? { ok: true, basis: 'direct_member' }
    : canRead(graph, ev.senderPrismId, { id: thread.id, holderPrismId: thread.holderPrismId, members });
  if (!access.ok) {
    return { accepted: false, code: 'ERR_NOT_A_MEMBER' };
  }

  // Idempotent deduplication: duplicate delivery yields one observation only.
  if (seenEventIds && seenEventIds.has(ev.id)) {
    return { accepted: false, duplicate: true, code: 'ERR_DUPLICATE_EVENT' };
  }
  if (seenEventIds) seenEventIds.add(ev.id);
  return { accepted: true, eventId: ev.id, senderPrismId: ev.senderPrismId, basis: access.basis };
}
