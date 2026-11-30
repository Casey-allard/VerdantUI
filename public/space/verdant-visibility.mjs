// Zero-owner, share-or-inherit visibility (direct shares, shared catalogs, author-authorized
// 2nd-degree catalog delegation, revocation, private-by-default identity fields, zero personal
// shipped defaults), verified human legal-name credential lookup, and signed mailbox ingress.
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

// Release-gate check for shipped product defaults ("I AM NOT VerdantUI, so don't make me a default"):
// Refuses any personal Prism ID, human display label, personal mailbox anchor, or personal grant
// embedded in shipped browser/MCP defaults or public Space publication records.
export function validateShippedDefaults({
  anchors = [],
  defaultLocalHandle = null,
  publicReleaseRecord = null
} = {}) {
  const violations = [];
  if (typeof defaultLocalHandle === 'string' && defaultLocalHandle.trim().length > 0) {
    violations.push({ field: 'defaultLocalHandle', code: 'ERR_PERSONAL_DEFAULT_EMBEDDED' });
  }
  for (const a of anchors) {
    if (!a || typeof a !== 'object') continue;
    if (a.kind !== 'space-release-channel') {
      violations.push({ anchor: a.id ?? a.prismId ?? null, code: 'ERR_PERSONAL_DEFAULT_EMBEDDED' });
    }
    if (typeof a.prismId === 'string' && a.prismId.length > 0) {
      violations.push({ anchor: a.prismId, code: 'ERR_PERSONAL_DEFAULT_EMBEDDED' });
    }
    if (a.followsPersonalMailbox === true) {
      violations.push({ anchor: a.id ?? null, code: 'ERR_PERSONAL_DEFAULT_EMBEDDED' });
    }
  }
  if (publicReleaseRecord && typeof publicReleaseRecord === 'object') {
    if (Array.isArray(publicReleaseRecord.activationBackLinks) && publicReleaseRecord.activationBackLinks.length > 0) {
      violations.push({ field: 'activationBackLinks', code: 'ERR_PUBLICATION_LEAKS_ACTIVATION' });
    }
    if ((Array.isArray(publicReleaseRecord.personalGrants) && publicReleaseRecord.personalGrants.length > 0) ||
        (Array.isArray(publicReleaseRecord.approverPrismIds) && publicReleaseRecord.approverPrismIds.length > 0) ||
        typeof publicReleaseRecord.approverPrismId === 'string' && publicReleaseRecord.approverPrismId.length > 0) {
      violations.push({ field: 'personalGrants', code: 'ERR_PUBLICATION_LEAKS_PERSONAL_IDENTITY' });
    }
  }
  return violations.length === 0 ? { ok: true, violations: [] } : { ok: false, code: violations[0].code, violations };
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

function isCatalogMember(edges, parentsOf, catalogId, readerPrismId) {
  for (const e of edges) {
    if (!e || e.revoked === true || e.verified !== true) continue;
    if (e.kind !== 'catalog-member' || e.catalogId !== catalogId) continue;
    if (e.grantee === readerPrismId) {
      return { ok: true, grantee: e.grantee, viaParent: false };
    }
    if (findAncestorPath(parentsOf, e.grantee, readerPrismId)) {
      return { ok: true, grantee: e.grantee, viaParent: true };
    }
  }
  return { ok: false };
}

// Pure zero-owner, share-or-inherit read predicate.
// Supports:
//   1. Holder (origin profile)
//   2. Transitive parent inheritance (`add-helper` chain)
//   3. Direct share (`direct-share`) + parent visibility over grantee
//   4. Delegated subtree inheritance (`delegate-inheritance`, strictly scoped to `subtreeRoot`)
//   5. Shared catalog (1st-degree: author places item into catalog C + reader is member of C)
//   6. Author-authorized 2nd-degree catalog delegation (`second-degree-catalog-grant` by original
//      author naming exact itemId, intermediary, sourceCatalogId, and targetCatalogId; NO 3rd degree!)
// Note: owner/admin/anchor flags or possessing a CID/ciphertext confer ZERO read privilege.
export function canRead(graph, readerPrismId, item) {
  if (typeof readerPrismId !== 'string' || !readerPrismId || !item || typeof item.id !== 'string' || !item.id) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }

  // Public Space listing or public Space publication receipt (must never leak activation back-links
  // or private personal contributor/approver Prism IDs).
  if (item.visibility === 'public-space-listing' || item.visibility === 'public-publication-receipt') {
    if (Array.isArray(item.activationBackLinks) && item.activationBackLinks.length > 0) {
      return { ok: false, code: 'ERR_PUBLICATION_LEAKS_ACTIVATION' };
    }
    if ((Array.isArray(item.personalGrants) && item.personalGrants.length > 0) ||
        (Array.isArray(item.approverPrismIds) && item.approverPrismIds.length > 0) ||
        (typeof item.approverPrismId === 'string' && item.approverPrismId.length > 0)) {
      return { ok: false, code: 'ERR_PUBLICATION_LEAKS_PERSONAL_IDENTITY' };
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

  const isOriginalAuthority = (actor) =>
    actor === item.holderPrismId || Boolean(findAncestorPath(parentsOf, item.holderPrismId, actor));

  // Helper: can `actor` legitimately grant a direct share of `item`?
  const canGrantItem = (actor) => {
    if (isOriginalAuthority(actor)) return true;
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
    if (!findAncestorPath(parentsOf, e.subtreeRoot, e.parent)) continue;
    const readerMatchesDelegate =
      e.delegate === readerPrismId || Boolean(findAncestorPath(parentsOf, e.delegate, readerPrismId));
    if (!readerMatchesDelegate) continue;

    const inSubtree = findAncestorPath(parentsOf, item.holderPrismId, e.subtreeRoot);
    if (inSubtree) {
      return {
        ok: true,
        basis: 'delegated_chain',
        witnessPath: [e.parent, `delegate:${e.delegate}`, ...inSubtree.reverse()]
      };
    }
    if (findAncestorPath(parentsOf, item.holderPrismId, e.parent) || item.holderPrismId === e.parent) {
      sawOutOfScopeDelegation = true;
    }
  }

  // 5. Shared catalog (1st-degree): original authority placed `item.id` in catalog C,
  //    and reader (or reader's descendant helper) holds a verified, non-revoked membership in C.
  const firstDegreeCatalogs = new Set();
  for (const entry of edges) {
    if (!entry || entry.revoked === true || entry.verified !== true) continue;
    if (entry.kind !== 'catalog-entry' || entry.itemId !== item.id || !entry.catalogId) continue;
    if (!isOriginalAuthority(entry.grantor)) continue;
    firstDegreeCatalogs.add(entry.catalogId);
    const mem = isCatalogMember(edges, parentsOf, entry.catalogId, readerPrismId);
    if (mem.ok) {
      return {
        ok: true,
        basis: 'shared_catalog',
        catalogId: entry.catalogId,
        witnessPath: [entry.grantor, `catalog:${entry.catalogId}`, readerPrismId]
      };
    }
  }

  // 6. Author-authorized 2nd-degree catalog delegation (strictly max 1 additional hop; NO 3rd degree!):
  //    Intermediary B holds valid 1st-degree membership in an author-populated sourceCatalogId (C),
  //    B places `item.id` in targetCatalogId (C2), original author has a verified non-revoked
  //    `second-degree-catalog-grant` authorizing (itemId, intermediary=B, sourceCatalogId=C, targetCatalogId=C2),
  //    and reader (or reader's descendant helper) is a verified member of C2.
  for (const entry of edges) {
    if (!entry || entry.revoked === true || entry.verified !== true) continue;
    if (entry.kind !== 'catalog-entry' || entry.itemId !== item.id || !entry.catalogId) continue;
    if (isOriginalAuthority(entry.grantor)) continue; // handled as 1st-degree above
    const intermediary = entry.grantor;
    const sourceCatalogId = entry.viaCatalogId;
    const targetCatalogId = entry.catalogId;
    if (!sourceCatalogId || !firstDegreeCatalogs.has(sourceCatalogId)) continue;
    // Intermediary MUST currently hold valid 1st-degree membership in sourceCatalogId (prevents 3rd-degree chaining!).
    if (!isCatalogMember(edges, parentsOf, sourceCatalogId, intermediary).ok) continue;

    // Require explicit, verified, non-revoked 2nd-degree delegation from original author.
    const grant = edges.find(g =>
      g && g.revoked !== true && g.verified === true &&
      g.kind === 'second-degree-catalog-grant' &&
      isOriginalAuthority(g.grantor) &&
      g.itemId === item.id &&
      g.intermediary === intermediary &&
      g.sourceCatalogId === sourceCatalogId &&
      g.targetCatalogId === targetCatalogId
    );
    if (!grant) continue;

    const mem = isCatalogMember(edges, parentsOf, targetCatalogId, readerPrismId);
    if (mem.ok) {
      return {
        ok: true,
        basis: 'second_degree_catalog',
        sourceCatalogId,
        targetCatalogId,
        intermediary,
        witnessPath: [grant.grantor, `catalog:${sourceCatalogId}`, intermediary, `catalog:${targetCatalogId}`, readerPrismId]
      };
    }
  }

  if (sawOutOfScopeDelegation) {
    return { ok: false, code: 'ERR_DELEGATION_OUT_OF_SCOPE' };
  }
  if (sawUnverified) {
    const relaxedEdges = edges.map(e => (e && e.revoked !== true ? { ...e, verified: true } : e));
    const relaxed = canRead({ edges: relaxedEdges }, readerPrismId, item);
    if (relaxed.ok) return { ok: false, code: 'ERR_UNVERIFIED_EDGE' };
  }
  return { ok: false, code: 'ERR_NO_ACCESS_PATH' };
}

// Private-by-default identity field access check:
// A person's Prism ID, display label, handle, and mailbox anchor are private by default and
// visible to another user ONLY through self, parent chain, direct identity share, shared catalog,
// or author-authorized 2nd-degree catalog delegation for that exact identity field item.
export function canReadIdentityField(graph, viewerPrismId, subjectPrismId, field = 'prismId') {
  if (typeof viewerPrismId !== 'string' || !viewerPrismId ||
      typeof subjectPrismId !== 'string' || !subjectPrismId ||
      typeof field !== 'string' || !field) {
    return { ok: false, code: 'ERR_INVALID_REQUEST' };
  }
  return canRead(graph, viewerPrismId, {
    id: `identity:${subjectPrismId}:${field}`,
    holderPrismId: subjectPrismId
  });
}

// Pluggable verified human legal-name credential lookup compatible with Codex's verifyPublication().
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

  if (!thread || ev.threadId !== thread.id) {
    return { accepted: false, code: 'ERR_NOT_A_MEMBER' };
  }
  const rawMembers = Array.isArray(thread.participants)
    ? thread.participants
    : Array.isArray(thread.members)
      ? thread.members
      : [];
  const members = rawMembers
    .map(m => (typeof m === 'string' ? m : m && typeof m.prismId === 'string' ? m.prismId : null))
    .filter(Boolean);
  const access = members.includes(ev.senderPrismId)
    ? { ok: true, basis: 'direct_member' }
    : canRead(graph, ev.senderPrismId, { id: thread.id, holderPrismId: thread.holderPrismId, members });
  if (!access.ok) {
    return { accepted: false, code: 'ERR_NOT_A_MEMBER' };
  }

  if (seenEventIds && seenEventIds.has(ev.id)) {
    return { accepted: false, duplicate: true, code: 'ERR_DUPLICATE_EVENT' };
  }
  if (seenEventIds) seenEventIds.add(ev.id);
  return { accepted: true, eventId: ev.id, senderPrismId: ev.senderPrismId, basis: access.basis };
}
