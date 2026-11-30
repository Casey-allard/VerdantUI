// Hardened CIA route-authorization & observation-scoping adapter for the Observer deployment loop.
// Enforces:
//   1. Self-healing Availability failover can NEVER downgrade Confidentiality or Integrity.
//   2. Both 'verified' AND 'failed' probes must be cryptographically authenticated; invalid probes
//      are quarantined into restricted diagnostics[] and never alter deploymentHealth().
//   3. Trusted release/route policy (not the probe itself) supplies authoritative expectedSha256 / senderKey.
//   4. Viewer-facing GUI/MCP receipt responses contain ONLY authorized records — ZERO inaccessible IDs or metadata.

import { canRead, canonicalJson } from './verdant-visibility.mjs';

const hashPattern = /^[0-9a-f]{64}$/;

export async function sha256Hex(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
}

export function probeStatementSigningBytes(p) {
  return new TextEncoder().encode(canonicalJson({
    schema: 'verdant/observer-probe/1',
    id: p.id,
    release: p.release,
    target: p.target,
    routeId: p.route?.id ?? p.routeId ?? null,
    at: p.at,
    outcome: p.outcome,
    reporterPrismId: p.reporterPrismId
  }));
}

// Authorize a primary or alternate/self-healing route for a specific recipient, content item, and bytes.
// Callers MUST obtain `expectedSha256` and `senderKey` from the trusted release/route policy.
export async function authorizeRouteTransfer({
  graph,
  recipientPrismId,
  item,
  route,
  payloadBytes,
  expectedSha256,
  signature,
  senderKey
}) {
  if (!route || typeof route.id !== 'string' || !route.id || !(payloadBytes instanceof Uint8Array)) {
    return { ok: false, code: 'ERR_INVALID_ROUTE_REQUEST' };
  }

  // 1. Confidentiality & Access Control: recipient must be authorized via canRead.
  const access = canRead(graph, recipientPrismId, item);
  if (!access.ok) {
    return { ok: false, code: access.code };
  }

  // Non-public content on any network/relay failover route MUST stay encrypted end-to-end.
  const isPublic = access.basis === 'public_listing';
  if (!isPublic && route.transport !== 'local' && route.encrypted !== true) {
    return { ok: false, code: 'ERR_ROUTE_CONFIDENTIALITY_DOWNGRADE', routeId: route.id };
  }

  // 2. Integrity: verify exact content digest or ECDSA P-256 signature by trusted policy senderKey.
  let integrityMode = null;
  if (expectedSha256 !== undefined) {
    if (typeof expectedSha256 !== 'string' || !hashPattern.test(expectedSha256)) {
      return { ok: false, code: 'ERR_ROUTE_INTEGRITY_FAILED', routeId: route.id };
    }
    const actual = await sha256Hex(payloadBytes);
    if (actual !== expectedSha256) {
      return { ok: false, code: 'ERR_ROUTE_INTEGRITY_FAILED', routeId: route.id };
    }
    integrityMode = 'sha256';
  }
  if (signature !== undefined || senderKey !== undefined) {
    if (!(signature instanceof Uint8Array) || signature.length !== 64 || !senderKey) {
      return { ok: false, code: 'ERR_ROUTE_INTEGRITY_FAILED', routeId: route.id };
    }
    const sigOk = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      senderKey,
      signature,
      payloadBytes
    );
    if (!sigOk) {
      return { ok: false, code: 'ERR_ROUTE_INTEGRITY_FAILED', routeId: route.id };
    }
    integrityMode = integrityMode ? 'sha256+signature' : 'signature';
  }
  if (!integrityMode) {
    return { ok: false, code: 'ERR_ROUTE_INTEGRITY_FAILED', routeId: route.id };
  }

  return {
    ok: true,
    basis: access.basis,
    routeId: route.id,
    integrityMode
  };
}

// Viewer-facing receipt projection: returns ONLY authorized records — zero IDs, counts,
// or metadata of inaccessible receipts ever cross into GUI/MCP responses!
// Optional `onRestrictedAudit(entry)` callback lets the host write refused events strictly
// into restricted local audit storage.
export function filterObserverReceipts({ graph, readerPrismId, receipts = [], onRestrictedAudit } = {}) {
  const records = [];
  for (const r of receipts) {
    const check = canRead(graph, readerPrismId, r);
    if (check.ok) {
      records.push({ ...r, accessBasis: check.basis });
    } else if (typeof onRestrictedAudit === 'function') {
      onRestrictedAudit({ receiptId: r?.id ?? null, readerPrismId, code: check.code });
    }
  }
  return {
    schema: 'verdant/observer-receipts-view/1',
    readerPrismId,
    records
  };
}

// Gate candidate probe observations before feeding Codex's deploymentHealth():
//   - Authenticates the signed probe statement (release, target, route, at, outcome) for BOTH
//     'verified' AND 'failed' observations against `resolveReporterKey(reporterPrismId)`.
//   - Looks up authoritative expectedSha256 / senderKey / item strictly from `resolveRoutePolicy`
//     (never trusting hash/key bindings supplied inside the probe itself).
//   - Quarantines invalid/unauthenticated/policy-missing probes into `restrictedDiagnostics[]`;
//     ONLY authenticated probes enter `probes[]` for deploymentHealth().
export async function gateProbesForHealth({
  graph,
  recipientPrismId,
  candidateProbes = [],
  resolveReporterKey,
  resolveRoutePolicy
}) {
  const probes = [];
  const restrictedDiagnostics = [];

  for (const p of candidateProbes) {
    const routeId = p?.route?.id ?? p?.routeId ?? null;
    if (!p || typeof p.id !== 'string' || !p.id || typeof p.release !== 'string' ||
        typeof p.target !== 'string' || !routeId || !Number.isSafeInteger(p.at) ||
        !['verified', 'failed'].includes(p.outcome) || typeof p.reporterPrismId !== 'string') {
      restrictedDiagnostics.push({ id: p?.id ?? null, code: 'ERR_MALFORMED_PROBE' });
      continue;
    }

    // 1. Authenticate probe statement origin for BOTH 'verified' and 'failed' outcomes.
    if (!(p.probeSignature instanceof Uint8Array) || p.probeSignature.length !== 64 ||
        typeof resolveReporterKey !== 'function') {
      restrictedDiagnostics.push({ id: p.id, target: p.target, routeId, code: 'ERR_UNAUTHENTICATED_PROBE' });
      continue;
    }
    const reporterKey = await resolveReporterKey(p.reporterPrismId, p.target, routeId);
    if (!reporterKey) {
      restrictedDiagnostics.push({ id: p.id, target: p.target, routeId, code: 'ERR_UNTRUSTED_REPORTER' });
      continue;
    }
    const probeSigOk = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      reporterKey,
      p.probeSignature,
      probeStatementSigningBytes(p)
    );
    if (!probeSigOk) {
      restrictedDiagnostics.push({ id: p.id, target: p.target, routeId, code: 'ERR_INVALID_PROBE_SIGNATURE' });
      continue;
    }

    // 2. Bind route & content verification strictly to trusted release/route policy.
    const policy = typeof resolveRoutePolicy === 'function'
      ? await resolveRoutePolicy(p.release, p.target, routeId)
      : null;
    if (!policy) {
      restrictedDiagnostics.push({ id: p.id, target: p.target, routeId, code: 'ERR_UNTRUSTED_ROUTE_POLICY' });
      continue;
    }

    if (p.outcome === 'failed') {
      probes.push({ release: p.release, target: p.target, id: p.id, route: routeId, at: p.at, outcome: 'failed' });
      continue;
    }

    // 3. For 'verified' observations, enforce CIA route transfer against trusted policy bindings.
    const check = await authorizeRouteTransfer({
      graph,
      recipientPrismId,
      item: policy.item,
      route: { id: routeId, transport: policy.transport, encrypted: policy.encrypted === true },
      payloadBytes: p.payloadBytes,
      expectedSha256: policy.expectedSha256,
      signature: p.payloadSignature,
      senderKey: policy.senderKey
    });
    if (check.ok) {
      probes.push({ release: p.release, target: p.target, id: p.id, route: routeId, at: p.at, outcome: 'verified' });
    } else {
      restrictedDiagnostics.push({ id: p.id, target: p.target, routeId, code: check.code });
      probes.push({ release: p.release, target: p.target, id: p.id, route: routeId, at: p.at, outcome: 'failed' });
    }
  }

  return { probes, restrictedDiagnostics };
}
