// Unified scoped thread-cleanup (Gemini evt-0ec647b5f5db; archive completeness, unresolved-audience
// and conflicting-record gates added after Codex evt-9ff966afa8f2), original-audience archive partitioning, independent
// readback/tombstone verification, and immediate P0 viewer containment (canRead-first).
// Composes directly with Codex's bootstrapHistory() (evt-8240ab54000d) and normalizes
// live MCP `{ prismId }` participant objects as well as string prismIds.
// Zero external dependencies; WebCrypto ECDSA P-256 + SHA-256 only.

import { canRead, canonicalJson } from './verdant-visibility.mjs';
import { bootstrapHistory } from './bootstrap-history.mjs';

const utf8 = new TextEncoder();
const hashPattern = /^[0-9a-f]{64}$/;

export async function sha256Hex(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
}

export function extractPrismId(entry) {
  if (typeof entry === 'string' && entry.trim().length > 0) return entry.trim();
  if (entry && typeof entry === 'object' && typeof entry.prismId === 'string' && entry.prismId.trim().length > 0) {
    return entry.prismId.trim();
  }
  return null;
}

export function normalizeAudience(entries) {
  if (!Array.isArray(entries)) return [];
  const set = new Set();
  for (const e of entries) {
    const id = extractPrismId(e);
    if (id) set.add(id);
  }
  return Array.from(set).sort();
}

export function canonicalAudienceKey(entries) {
  const norm = normalizeAudience(entries);
  return norm.length > 0 ? canonicalJson(norm) : null;
}

export function archiveReadbackSigningBytes(receipt) {
  return utf8.encode(canonicalJson({
    schema: 'verdant/archive-readback/1',
    id: receipt.id,
    threadId: receipt.threadId,
    archiveDigest: receipt.archiveDigest,
    originAudience: normalizeAudience(receipt.originAudience),
    archiveAudience: normalizeAudience(receipt.archiveAudience),
    readerPrismId: receipt.readerPrismId,
    verifiedEvents: (receipt.verifiedEvents ?? [])
      .map(e => ({ id: e.id, digest: e.digest }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0)),
    at: receipt.at
  }));
}

export function tombstoneSigningBytes(record) {
  return utf8.encode(canonicalJson({
    schema: 'verdant/thread-archive-tombstone/1',
    id: record.id,
    threadId: record.threadId,
    archiveDigest: record.archiveDigest,
    originAudience: normalizeAudience(record.originAudience),
    readbackReceiptId: record.readbackReceiptId,
    actorPrismId: record.actorPrismId,
    archivedEvents: (record.archivedEvents ?? [])
      .map(e => ({ id: e.id, digest: e.digest }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0)),
    at: record.at
  }));
}

// Plans single-thread, original-epoch-audience-partitioned archives:
//   - Normalizes `{ prismId }` participant objects and string prismIds; refuses empty audiences.
//   - Uses EACH event's `originAudience` at its original epoch (NOT today's expanded thread membership).
//   - Partitions events into separate archives per distinct original audience.
//   - Leaves ambiguous events (missing/empty originAudience, missing digest, or non-bootstrap-plaintext)
//     untouched in `skippedAmbiguous[]`.
//   - Refuses cross-thread events (ERR_CROSS_THREAD_ARCHIVE) and missing recipient keys (ERR_MISSING_RECIPIENT_KEY).
export async function planScopedThreadArchives({
  thread,
  events = [],
  eventIds = [],
  recipientEncryptionKeys = new Map()
}) {
  if (!thread || typeof thread.id !== 'string' || !thread.id) {
    return { ok: false, code: 'ERR_INVALID_THREAD' };
  }
  const currentParticipants = normalizeAudience(thread.participants);
  if (currentParticipants.length === 0) {
    return { ok: false, code: 'ERR_EMPTY_AUDIENCE' };
  }

  const targetIds = Array.from(new Set(eventIds.filter(id => typeof id === 'string' && id))).sort();
  if (targetIds.length === 0) {
    return { ok: false, code: 'ERR_EMPTY_ARCHIVE_SELECTION' };
  }

  // Order-independent: two different records under one event id are a conflict, never "last wins".
  const byId = new Map();
  const conflicting = new Set();
  for (const ev of events) {
    if (!ev || typeof ev.id !== 'string' || !ev.id) continue;
    const prior = byId.get(ev.id);
    if (prior && canonicalJson(prior) !== canonicalJson(ev)) conflicting.add(ev.id);
    else byId.set(ev.id, ev);
  }

  const keyLookup = recipientEncryptionKeys instanceof Map
    ? (id => recipientEncryptionKeys.get(id))
    : (id => recipientEncryptionKeys?.[id]);

  const groups = new Map(); // canonicalAudienceKey -> { audience, events }
  const skippedAmbiguous = [];

  for (const id of targetIds) {
    const ev = byId.get(id);
    if (!ev) {
      return { ok: false, code: 'ERR_UNKNOWN_ARCHIVE_EVENT', eventId: id };
    }
    if (ev.threadId !== thread.id) {
      return { ok: false, code: 'ERR_CROSS_THREAD_ARCHIVE', eventId: id, foundThreadId: ev.threadId ?? null };
    }
    if (conflicting.has(id)) {
      skippedAmbiguous.push({ id, reason: 'conflicting_records' });
      continue;
    }
    if (ev.originClass !== 'bootstrap-plaintext') {
      skippedAmbiguous.push({ id: ev.id, reason: 'not_bootstrap_plaintext' });
      continue;
    }
    const originAudience = normalizeAudience(ev.originAudience);
    const declared = Array.isArray(ev.originAudience) ? ev.originAudience : [];
    const unresolved = declared.some(entry => extractPrismId(entry) === null);
    if (unresolved || originAudience.length === 0 || typeof ev.digest !== 'string' || !ev.digest) {
      skippedAmbiguous.push({ id: ev.id, reason: 'ambiguous_origin_binding' });
      continue;
    }
    const key = canonicalJson(originAudience);
    if (!groups.has(key)) groups.set(key, { audienceKey: key, audience: originAudience, events: [] });
    groups.get(key).events.push(ev);
  }

  const partitions = [];
  for (const group of groups.values()) {
    const sealedRecipients = [];
    const missingKeys = [];
    for (const prismId of group.audience) {
      const pubKey = keyLookup(prismId);
      if (typeof pubKey === 'string' && pubKey.length > 0) {
        sealedRecipients.push({ prismId, publicKey: pubKey });
      } else {
        missingKeys.push(prismId);
      }
    }
    if (missingKeys.length > 0) {
      return { ok: false, code: 'ERR_MISSING_RECIPIENT_KEY', audience: group.audience, missingKeys };
    }

    const payload = {
      schema: 'verdant/scoped-thread-archive/2',
      threadId: thread.id,
      originAudience: group.audience,
      // The whole signed event: data (including files), signature and key, so a reader can
      // re-verify what was archived. A lossy subset would archive text without its proof.
      events: group.events.map(e => e)
    };
    const canonicalBytes = utf8.encode(canonicalJson(payload));
    const archiveDigest = await sha256Hex(canonicalBytes);
    partitions.push({
      threadId: thread.id,
      archiveDigest,
      originAudience: group.audience,
      audienceKey: group.audienceKey,
      sealedRecipients,
      verifiedEvents: group.events.map(e => ({ id: e.id, digest: e.digest })),
      canonicalBytes
    });
  }

  return {
    ok: true,
    threadId: thread.id,
    partitions,
    skippedAmbiguous
  };
}

// Verifies an authorized independent recipient's signed readback receipt.
// Requires:
//   - readerPrismId is a member of the archive's exact originAudience.
//   - archiveAudience === originAudience (no audience expansion).
//   - if retiringActorPrismId is supplied, readerPrismId MUST be distinct from retiringActorPrismId.
export async function verifyArchiveReadback({
  threadId,
  archiveDigest,
  originAudience,
  expectedEvents = [],
  receipt,
  retiringActorPrismId = null,
  resolveReaderKey
}) {
  const normOrigin = normalizeAudience(originAudience);
  if (!threadId || !hashPattern.test(String(archiveDigest ?? '')) || normOrigin.length === 0 || !receipt) {
    return { ok: false, code: 'ERR_UNAUTHORIZED_ARCHIVE_READBACK' };
  }
  const rOrigin = normalizeAudience(receipt.originAudience);
  const rArchive = normalizeAudience(receipt.archiveAudience);
  if (receipt.threadId !== threadId || receipt.archiveDigest !== archiveDigest ||
      canonicalJson(rOrigin) !== canonicalJson(normOrigin) ||
      canonicalJson(rArchive) !== canonicalJson(normOrigin) ||
      typeof receipt.readerPrismId !== 'string' || !normOrigin.includes(receipt.readerPrismId)) {
    return { ok: false, code: 'ERR_UNAUTHORIZED_ARCHIVE_READBACK' };
  }
  if (retiringActorPrismId && receipt.readerPrismId === retiringActorPrismId) {
    return { ok: false, code: 'ERR_READER_NOT_INDEPENDENT' };
  }
  if (!(receipt.signature instanceof Uint8Array) || receipt.signature.length !== 64 ||
      typeof resolveReaderKey !== 'function') {
    return { ok: false, code: 'ERR_INVALID_READBACK_SIGNATURE' };
  }

  const normPairs = list =>
    Array.from(new Set((list ?? []).map(e => JSON.stringify([e?.id, e?.digest])))).sort();
  const expectedPairs = normPairs(expectedEvents);
  const actualPairs = normPairs(receipt.verifiedEvents);
  if (expectedPairs.length === 0 || expectedPairs.length !== actualPairs.length ||
      expectedPairs.some((v, i) => v !== actualPairs[i])) {
    return { ok: false, code: 'ERR_INCOMPLETE_ARCHIVE_READBACK' };
  }

  const key = await resolveReaderKey(receipt.readerPrismId);
  if (!key) return { ok: false, code: 'ERR_INVALID_READBACK_SIGNATURE' };
  const sigOk = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    receipt.signature,
    archiveReadbackSigningBytes(receipt)
  );
  if (!sigOk) return { ok: false, code: 'ERR_INVALID_READBACK_SIGNATURE' };

  return {
    ok: true,
    receiptId: receipt.id,
    threadId,
    archiveDigest,
    originAudience: normOrigin,
    readerPrismId: receipt.readerPrismId,
    verifiedEvents: expectedEvents.map(e => ({ id: e.id, digest: e.digest }))
  };
}

// Immediate P0 containment + unified catch-up view for browser and MCP:
//   1. Checks `canRead(graph, viewerPrismId, item)` BEFORE returning ANY event, archive count,
//      preview, author label, or notification! An unauthorized viewer sees ZERO private state
//      even while legacy plaintext envelopes still exist on an old mailbox chain.
//   2. For authorized viewers, verifies signed tombstones + independent receiver readbacks
//      (`readerPrismId !== actorPrismId`, exact `originAudience`, exact `archiveDigest`) and
//      feeds them into Codex's `bootstrapHistory()` projection.
export async function projectThreadForViewer({
  graph,
  viewerPrismId,
  thread,
  events = [],
  tombstones = [],
  readbackReceipts = [],
  resolveKey,
  includeArchived = false,
  onRestrictedAudit
}) {
  if (!thread || typeof thread.id !== 'string' || !thread.id) {
    throw new Error('Invalid thread');
  }
  const currentParticipants = normalizeAudience(thread.participants);
  const deniedView = () => ({
    schema: 'verdant/thread-viewer-projection/1',
    visible: false,
    events: [],
    archivedCount: 0,
    unreadCount: 0,
    preview: null,
    authorLabels: []
  });

  if (currentParticipants.length === 0) {
    return deniedView();
  }

  // 1. Viewer authorization FIRST (immediate P0 containment):
  // Viewer must be a participant or hold a verified canRead path to at least one thread participant/item.
  const viewerAuthorizedForThread =
    currentParticipants.includes(viewerPrismId) ||
    currentParticipants.some(holderPrismId => canRead(graph, viewerPrismId, { id: thread.id, holderPrismId }).ok);

  if (!viewerAuthorizedForThread) {
    if (typeof onRestrictedAudit === 'function') {
      onRestrictedAudit({ threadId: thread.id, viewerPrismId, code: 'ERR_NO_ACCESS_PATH' });
    }
    // Zero leakage: no threadId, no events, no counts, no previews, no sender labels, no notifications!
    return deniedView();
  }

  // Filter individual events strictly by verified original-epoch audience OR an explicit per-item
  // canRead grant — NEVER substitute today's expanded `currentParticipants` when originAudience is missing!
  const authorizedEvents = [];
  for (const ev of events) {
    if (!ev || ev.threadId !== thread.id) continue;
    const evAudience = normalizeAudience(ev.originAudience);
    let evReadable = false;
    let audienceKey = null;
    if (evAudience.length > 0) {
      evReadable =
        evAudience.includes(viewerPrismId) ||
        evAudience.some(holderPrismId => canRead(graph, viewerPrismId, { id: ev.id, holderPrismId }).ok);
      audienceKey = canonicalAudienceKey(evAudience);
    } else if (typeof ev.senderPrismId === 'string' && ev.senderPrismId) {
      // Missing originAudience: withhold unless viewer holds explicit item-level canRead (self, parent, direct/catalog share).
      evReadable = canRead(graph, viewerPrismId, { id: ev.id, holderPrismId: ev.senderPrismId }).ok;
    }
    if (!evReadable) {
      if (typeof onRestrictedAudit === 'function') {
        onRestrictedAudit({ threadId: thread.id, eventId: ev.id ?? null, viewerPrismId, code: 'ERR_NO_ACCESS_PATH' });
      }
      continue;
    }
    authorizedEvents.push({
      ...ev,
      originAudience: audienceKey
    });
  }

  // 2. Verify signed tombstones + independent readbacks and translate into bootstrapHistory() records.
  const receiptById = new Map();
  for (const r of readbackReceipts) {
    if (r && typeof r.id === 'string') receiptById.set(r.id, r);
  }

  const verifiedBootstrapReadbacks = [];
  for (const t of tombstones) {
    if (!t || t.threadId !== thread.id || typeof t.actorPrismId !== 'string' ||
        !(t.signature instanceof Uint8Array) || t.signature.length !== 64 ||
        typeof resolveKey !== 'function') {
      continue;
    }
    const tAudience = normalizeAudience(t.originAudience);
    if (tAudience.length === 0 || !tAudience.includes(t.actorPrismId)) continue;
    const actorKey = await resolveKey(t.actorPrismId);
    if (!actorKey) continue;
    const tSigOk = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      actorKey,
      t.signature,
      tombstoneSigningBytes(t)
    );
    if (!tSigOk) continue;

    const receipt = receiptById.get(t.readbackReceiptId);
    const rb = await verifyArchiveReadback({
      threadId: thread.id,
      archiveDigest: t.archiveDigest,
      originAudience: tAudience,
      expectedEvents: t.archivedEvents,
      receipt,
      retiringActorPrismId: t.actorPrismId,
      resolveReaderKey: resolveKey
    });
    if (!rb.ok) continue;

    const audienceKey = canonicalJson(tAudience);
    for (const pair of rb.verifiedEvents) {
      verifiedBootstrapReadbacks.push({
        threadId: thread.id,
        kind: 'verified-bootstrap-archive-readback',
        archiveDigest: rb.archiveDigest,
        originAudience: audienceKey,
        archiveAudience: audienceKey,
        archiveSignerAuthorized: true,
        independentReaderAuthorized: true,
        eventId: pair.id,
        eventDigest: pair.digest
      });
    }
  }

  const projected = bootstrapHistory(thread.id, authorizedEvents, verifiedBootstrapReadbacks);
  const visibleEvents = includeArchived
    ? [...projected.archived.map(a => a.event), ...projected.active]
    : projected.active;

  const authorLabels = Array.from(new Set(
    visibleEvents.map(e => e.senderLabel ?? e.senderPrismId).filter(Boolean)
  )).sort();
  const last = visibleEvents[visibleEvents.length - 1] ?? null;

  return {
    schema: 'verdant/thread-viewer-projection/1',
    threadId: thread.id,
    visible: true,
    events: visibleEvents,
    archivedCount: projected.archived.length,
    unreadCount: projected.active.length,
    preview: last ? String(last.body ?? '').slice(0, 120) : null,
    authorLabels
  };
}
