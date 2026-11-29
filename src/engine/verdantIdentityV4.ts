/**
 * Verdant Sovereign Identity v4 (`prism/identity/4`, VE-88, VE-70)
 *
 * Bridges VerdantUI (browser host) and `verdant-mcp` (MCP host) directly onto
 * the engine's proven `Stitch.PrismId` (`prism/identity/4`) model:
 *
 *   1. **Arbitrary-Gateway Portable Identity (NEVER asking for root key on a gateway)**:
 *      - Every browser origin and every MCP host creates its own origin-bound device key
 *        (`createDevice`), which never leaves that host.
 *      - An already-linked trusted device creates a one-time link offer (`prism-link:` URI + QR).
 *      - The new gateway/host parses the URI, generates a 6-digit `linkCode(secret, device)`,
 *        and sends a signed `prism/link-request/1`.
 *      - The trusted device verifies the 6-digit code (`acceptLinkRequest`) and appends a
 *        signed `prism/bind/1` record to the `prism/identity/4` log (full `member` or scoped
 *        `delegate`), so the new gateway acts under the exact same sovereign Prism ID.
 *      - Removing a gateway/device (`revokeDevice`) appends `prism/revoke/1`, rotates the
 *        private boundary key, and makes future signatures from that device verify as refused.
 *
 *   2. **VE-88 Offline Pin Signatures (`verdant/pin-signature/1`, `verdant/pin/1`)**:
 *      - Signs `(name, capsuleKappa, head, commit, parentCapsuleKappa)` via `prism/identity/4`
 *        `signAction(..., 'verdant/pin/1', ..., { audience: name })` and carries the signer's
 *        identity log so any browser or MCP host checks it offline as of signing time with no relay.
 *
 *   3. **Open-Protocol Mailbox Bus (`createOpenMailboxPrismBus`) + Dual-Bus Bridge**:
 *      - Adapts our `verdant/envelope/2` + `verdant-open-peer` 443 HTTP mailbox directly to
 *        `prism/identity/4`'s 4-method `PrismBus` interface (`publish`, `subscribe`, `retained`, `close`),
 *        and provides `createDualPrismBus(primary, fallback)` so the mailbox can run beside
 *        `ntfy.sh` during zero-downtime cutover.
 */

import type {
  PrismBus,
  PrismDeviceHandle,
  PrismLinkOffer,
  PrismLinkRequest,
  PrismLinkResponse,
  PrismLogEnvelope,
  PrismPendingOffer,
  PrismResolvedState,
  PrismSession,
} from './vendor/prism-id';

export type {
  PrismBus,
  PrismDeviceHandle,
  PrismLinkOffer,
  PrismLinkRequest,
  PrismLinkResponse,
  PrismLogEnvelope,
  PrismPendingOffer,
  PrismResolvedState,
  PrismSession,
};

export const PRISM_IDENTITY_PROTOCOL = 'prism/identity/4' as const;
export const VERDANT_PIN_SIGNATURE_SPEC = 'verdant/pin-signature/1' as const;
export const VERDANT_PIN_ACTION = 'verdant/pin/1' as const;
export const PRISM_IDENTITY_LOCK_SHA256 =
  '68482230e97b35a042295ec003687e745b34ba92275f0fc6a671bc1510f6d0d0' as const;

type PrismIdModule = typeof import('./vendor/prism-id');

let cachedPrismIdModule: Promise<PrismIdModule> | null = null;

/**
 * Lazy-loads the pinned `prism/identity/4` module so initial bundle entry gzip stays minimal.
 */
export function loadPrismIdModule(): Promise<PrismIdModule> {
  if (!cachedPrismIdModule) {
    cachedPrismIdModule = import('./vendor/prism-id.mjs') as unknown as Promise<PrismIdModule>;
  }
  return cachedPrismIdModule;
}

export interface GatewayLinkOfferBundle {
  readonly offer: PrismLinkOffer;
  readonly uri: string;
  readonly qr: { readonly size: number; readonly modules: readonly (readonly boolean[])[] };
  readonly pending: PrismPendingOffer;
  readonly rendezvousTopic: string;
}

export interface GatewayLinkJoinBundle {
  readonly device: PrismDeviceHandle;
  readonly offer: PrismLinkOffer;
  readonly request: PrismLinkRequest;
  readonly confirmCode: string;
  readonly rendezvousTopic: string;
}

export interface VerdantPinPayload {
  readonly name: string;
  readonly capsuleKappa: string;
  readonly head: string;
  readonly commit: string;
  readonly parentCapsuleKappa: string;
}

export interface VerdantPinSignatureRecord {
  readonly schema: typeof VERDANT_PIN_SIGNATURE_SPEC;
  readonly protocol: typeof PRISM_IDENTITY_PROTOCOL;
  readonly action: typeof VERDANT_PIN_ACTION;
  readonly prism: string;
  readonly envelope: PrismLogEnvelope;
  readonly records: readonly PrismLogEnvelope[];
}

export interface VerdantPinVerificationResult {
  readonly ok: boolean;
  readonly reason: string;
  readonly prism?: string;
  readonly signerDeviceId?: string;
  readonly role?: 'member' | 'delegate' | 'recovery';
  readonly signedAt?: number;
}

export interface DeviceGrantSummary {
  readonly deviceId: string;
  readonly role: 'member' | 'delegate' | 'recovery';
  readonly scope: readonly string[];
  readonly deviceClass: string;
  readonly protection: string;
  readonly active: boolean;
}

/**
 * Creates a brand-new sovereign `prism/identity/4` identity with its initial
 * origin/host-bound device key.
 */
export async function createSovereignPrismIdentity(opts?: {
  deviceClass?: 'browser' | 'native' | 'mobile' | 'embedded';
  protection?: 'software' | 'platform' | 'secure-element';
}): Promise<PrismSession> {
  const mod = await loadPrismIdModule();
  return mod.createPrism({
    deviceClass: opts?.deviceClass ?? 'browser',
    protection: opts?.protection ?? 'software',
  });
}

/**
 * Step 1 (Already-linked trusted device): create a one-time `prism-link:` offer + QR
 * to link a new arbitrary gateway or scoped helper device without ever exposing a root key.
 */
export async function createGatewayLinkOffer(
  session: PrismSession,
  opts?: {
    now?: number;
    ttlMs?: number;
    role?: 'member' | 'delegate';
    scope?: readonly string[];
  },
): Promise<GatewayLinkOfferBundle> {
  const mod = await loadPrismIdModule();
  const now = opts?.now ?? Date.now();
  const role = opts?.role ?? 'member';
  const scope = role === 'delegate' ? [...(opts?.scope ?? [VERDANT_PIN_ACTION])] : [];
  const { offer, uri, pending } = await mod.createLinkOffer(session, {
    now,
    ttl: opts?.ttlMs ?? 5 * 60 * 1000,
    role,
    scope,
  });
  const qr = mod.linkQr(uri);
  const topic = await mod.rendezvousTopic(offer.secret);
  return { offer, uri, qr, pending, rendezvousTopic: topic };
}

/**
 * Step 2 (New arbitrary gateway or MCP host): mint a fresh origin-bound device key,
 * parse the `prism-link:` offer URI, compute the 6-digit confirmation code bound to
 * both the offer secret and this new device, and produce a signed `prism/link-request/1`.
 */
export async function requestGatewayLink(
  offerUri: string,
  opts?: {
    deviceClass?: 'browser' | 'native' | 'mobile' | 'embedded';
    protection?: 'software' | 'platform' | 'secure-element';
  },
): Promise<GatewayLinkJoinBundle> {
  const mod = await loadPrismIdModule();
  const offer = mod.parseLinkUri(offerUri.trim());
  const device = await mod.createDevice({
    deviceClass: opts?.deviceClass ?? 'browser',
    protection: opts?.protection ?? 'software',
  });
  const request = await mod.requestLink(device, offer);
  const confirmCode = await mod.linkCode(offer.secret, device.record);
  const topic = await mod.rendezvousTopic(offer.secret);
  return { device, offer, request, confirmCode, rendezvousTopic: topic };
}

/**
 * Step 3 (Already-linked trusted device): verify the human-confirmed 6-digit code
 * and HMAC proof, append `prism/bind/1` to the `prism/identity/4` log, and return
 * the `prism/link-response/1` for the new gateway.
 */
export async function approveGatewayLink(
  session: PrismSession,
  pending: PrismPendingOffer,
  request: PrismLinkRequest,
  confirmCode: string,
  now = Date.now(),
): Promise<{ readonly session: PrismSession; readonly response: PrismLinkResponse }> {
  const mod = await loadPrismIdModule();
  return mod.acceptLinkRequest(session, pending, request, {
    now,
    confirmCode: confirmCode.trim(),
  });
}

/**
 * Step 4 (New arbitrary gateway or MCP host): verify that the resolved `prism/identity/4`
 * log binds this device with the offered role and switch this host to the sovereign Prism ID.
 */
export async function completeGatewayLink(
  device: PrismDeviceHandle,
  offer: PrismLinkOffer,
  response: PrismLinkResponse,
): Promise<PrismSession> {
  const mod = await loadPrismIdModule();
  return mod.completeLink(device, offer, response);
}

/**
 * Revokes a linked gateway/device (`prism/revoke/1`) and rotates the private boundary key.
 * Any subsequent pin or action signed by the removed device is refused offline.
 */
export async function revokeLinkedDevice(
  session: PrismSession,
  deviceId: string,
  opts?: { rotate?: boolean },
): Promise<PrismSession> {
  const mod = await loadPrismIdModule();
  return mod.revokeDevice(session, deviceId, { rotate: opts?.rotate ?? true });
}

/**
 * Lists all active and revoked devices resolved from a `prism/identity/4` log.
 */
export async function listIdentityDevices(
  prism: string,
  log: Map<string, PrismLogEnvelope>,
): Promise<{
  readonly state: PrismResolvedState;
  readonly devices: readonly DeviceGrantSummary[];
}> {
  const mod = await loadPrismIdModule();
  const state = await mod.resolvePrism(prism, log);
  const devices: DeviceGrantSummary[] = [];
  for (const id of state.active) {
    const rec = state.devices[id];
    devices.push({
      deviceId: id,
      role: state.roles[id] ?? 'delegate',
      scope: [...(state.scopes[id] ?? [])],
      deviceClass: rec?.class ?? 'browser',
      protection: rec?.protection ?? 'software',
      active: true,
    });
  }
  for (const id of state.revoked) {
    devices.push({
      deviceId: id,
      role: state.roles[id] ?? 'delegate',
      scope: [],
      deviceClass: state.devices[id]?.class ?? 'unknown',
      protection: state.devices[id]?.protection ?? 'unknown',
      active: false,
    });
  }
  return { state, devices };
}

/**
 * VE-88 (`verdant/pin-signature/1`): signs a new pin of a Verdant-hosted history
 * (`name`, `capsuleKappa`, `head`, `commit`, `parentCapsuleKappa`) as a `prism/identity/4`
 * `verdant/pin/1` action addressed to `name`, carrying the signer's full identity log so
 * any browser or MCP host can verify it offline with zero relay.
 */
export async function signVerdantPin(
  session: PrismSession,
  pin: VerdantPinPayload,
  now = Date.now(),
): Promise<VerdantPinSignatureRecord> {
  if (!pin.name || !pin.capsuleKappa || !pin.head || !pin.commit || !pin.parentCapsuleKappa) {
    throw new Error(
      'refused: VE-88 pin signature requires name, capsuleKappa, head, commit, and parentCapsuleKappa',
    );
  }
  const mod = await loadPrismIdModule();
  const active = await mod.canSign(session.prism, session.log, session.device.id);
  if (!active) {
    throw new Error('refused: signing device is revoked or inactive in prism/identity/4 log');
  }
  const payload: Record<string, unknown> = {
    name: pin.name,
    capsuleKappa: pin.capsuleKappa,
    head: pin.head,
    commit: pin.commit,
    parentCapsuleKappa: pin.parentCapsuleKappa,
  };
  const envelope = await mod.signAction(session, VERDANT_PIN_ACTION, payload, {
    now,
    audience: pin.name,
  });
  return {
    schema: VERDANT_PIN_SIGNATURE_SPEC,
    protocol: PRISM_IDENTITY_PROTOCOL,
    action: VERDANT_PIN_ACTION,
    prism: session.prism,
    envelope,
    records: [...session.log.values()],
  };
}

/**
 * VE-88 offline verification of a `verdant/pin-signature/1` record against an expected pin
 * and maintainer Prism ID (and optional external merged log / bus to hear later revocations).
 *
 * Refuses:
 * - Wrong schema/protocol/action
 * - Signature by another Prism ID
 * - Mismatched name, capsuleKappa, head, commit, or parentCapsuleKappa
 * - Tampered payload or signature
 * - Signature made by a device removed in the carried or merged identity log
 */
export async function verifyVerdantPinSignature(
  record: VerdantPinSignatureRecord,
  expected: VerdantPinPayload & { readonly expectedPrism?: string },
  opts?: {
    readonly mergedRecords?: readonly PrismLogEnvelope[];
    readonly bus?: PrismBus;
    readonly now?: number;
    readonly windowMs?: number;
  },
): Promise<VerdantPinVerificationResult> {
  if (
    !record ||
    record.schema !== VERDANT_PIN_SIGNATURE_SPEC ||
    record.protocol !== PRISM_IDENTITY_PROTOCOL ||
    record.action !== VERDANT_PIN_ACTION
  ) {
    return { ok: false, reason: 'invalid pin-signature schema or action' };
  }
  if (expected.expectedPrism && record.prism !== expected.expectedPrism) {
    return { ok: false, reason: `signer prism mismatch: expected ${expected.expectedPrism}` };
  }

  const body = record.envelope?.body as
    | {
        readonly action?: unknown;
        readonly audience?: unknown;
        readonly at?: unknown;
        readonly payload?: Record<string, unknown>;
      }
    | undefined;
  if (!body || body.action !== VERDANT_PIN_ACTION || body.audience !== expected.name) {
    return { ok: false, reason: 'envelope action or audience does not match history name' };
  }
  const payload = body.payload;
  if (
    !payload ||
    payload.name !== expected.name ||
    payload.capsuleKappa !== expected.capsuleKappa ||
    payload.head !== expected.head ||
    payload.commit !== expected.commit ||
    payload.parentCapsuleKappa !== expected.parentCapsuleKappa
  ) {
    return { ok: false, reason: 'signed payload does not match expected pin fields' };
  }

  const mod = await loadPrismIdModule();
  let log = await mod.logFromRecords(record.records);
  if (opts?.mergedRecords && opts.mergedRecords.length > 0) {
    const extra = await mod.logFromRecords(opts.mergedRecords);
    log = mod.mergeLogs(log, extra);
  }

  // Offline verification checks the signature as of its signing time (`body.at`) unless overridden.
  const signedAt = typeof body.at === 'number' ? body.at : 0;
  const checkNow = opts?.now ?? signedAt;
  const windowMs = opts?.windowMs ?? 60_000;

  const res = await mod.verifyAction(record.prism, log, record.envelope, {
    audience: expected.name,
    now: checkNow,
    window: windowMs,
    bus: opts?.bus,
  });

  if (!res.allowed) {
    return {
      ok: false,
      reason: res.reason,
      prism: record.prism,
      signerDeviceId: record.envelope.signer,
    };
  }
  return {
    ok: true,
    reason: 'ok',
    prism: record.prism,
    signerDeviceId: record.envelope.signer,
    role: res.role,
    signedAt,
  };
}

/**
 * Adapts a `verdant-open-peer` 443 HTTP mailbox (`POST /verdant/v2/mailbox` & `GET /verdant/v2/mailbox`)
 * into `prism/identity/4`'s 4-method `PrismBus` interface so link offers, rendezvous handoffs,
 * and identity logs travel over open HTTPS 443 without relying on `ntfy.sh`.
 */
export function createOpenMailboxPrismBus(opts: {
  readonly endpointUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly pollIntervalMs?: number;
}): PrismBus {
  const base = opts.endpointUrl.replace(/\/+$/, '');
  const fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const pollMs = Math.max(500, opts.pollIntervalMs ?? 2500);
  const timers = new Set<ReturnType<typeof setInterval>>();
  const localListeners = new Map<string, Set<(bytes: Uint8Array) => void>>();

  const toB64 = (bytes: Uint8Array): string => {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };
  const fromB64 = (b64: string): Uint8Array => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  async function publish(topic: string, bytes: Uint8Array): Promise<void> {
    const payload = {
      schema: 'verdant/prism-bus-frame/1',
      topic,
      bytesBase64: toB64(bytes),
      at: Date.now(),
    };
    const res = await fetchFn(`${base}/verdant/v2/mailbox/topic/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`refused: open mailbox publish HTTP ${res.status} on topic ${topic}`);
    }
    const listeners = localListeners.get(topic);
    if (listeners) {
      for (const fn of listeners) {
        Promise.resolve().then(() => fn(bytes)).catch(() => {});
      }
    }
  }

  async function retained(topic: string): Promise<Uint8Array[]> {
    const res = await fetchFn(`${base}/verdant/v2/mailbox/topic/${encodeURIComponent(topic)}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { frames?: Array<{ bytesBase64?: string }> };
    const out: Uint8Array[] = [];
    for (const f of data.frames ?? []) {
      if (typeof f.bytesBase64 === 'string') {
        try {
          out.push(fromB64(f.bytesBase64));
        } catch {
          // Ignore malformed frame
        }
      }
    }
    return out;
  }

  function subscribe(topic: string, fn: (bytes: Uint8Array) => void): () => void {
    let open = true;
    const seen = new Set<string>();
    const set = localListeners.get(topic) ?? new Set<(bytes: Uint8Array) => void>();
    set.add(fn);
    localListeners.set(topic, set);

    const poll = async (): Promise<void> => {
      if (!open) return;
      try {
        const res = await fetchFn(`${base}/verdant/v2/mailbox/topic/${encodeURIComponent(topic)}`, {
          method: 'GET',
          headers: { accept: 'application/json' },
        });
        if (!res.ok || !open) return;
        const data = (await res.json()) as { frames?: Array<{ id?: string; bytesBase64?: string }> };
        for (const f of data.frames ?? []) {
          const key = f.id || f.bytesBase64 || '';
          if (!key || seen.has(key) || typeof f.bytesBase64 !== 'string') continue;
          seen.add(key);
          try {
            fn(fromB64(f.bytesBase64));
          } catch {
            // Skip malformed frame
          }
        }
      } catch {
        // Retry on next poll interval
      }
    };

    void poll();
    const timer = setInterval(() => {
      void poll();
    }, pollMs);
    timers.add(timer);

    return () => {
      open = false;
      clearInterval(timer);
      timers.delete(timer);
      set.delete(fn);
      if (set.size === 0) localListeners.delete(topic);
    };
  }

  function close(): void {
    for (const t of timers) clearInterval(t);
    timers.clear();
    localListeners.clear();
  }

  return { publish, subscribe, retained, close };
}

/**
 * Dual-bus bridge so our open-protocol 443 mailbox runs alongside a fallback bus (e.g. ntfy)
 * during zero-downtime cutover: publishes to all buses (succeeding if at least one accepts),
 * merges retained frames, and deduplicates subscriptions.
 */
export function createDualPrismBus(buses: readonly PrismBus[]): PrismBus {
  if (buses.length === 0) {
    throw new Error('refused: createDualPrismBus requires at least one bus');
  }
  const keyOf = (bytes: Uint8Array): string => {
    let h = 2166136261;
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 16777619);
    }
    return `${bytes.length}:${(h >>> 0).toString(16)}`;
  };

  return {
    async publish(topic, bytes) {
      const results = await Promise.allSettled(buses.map((b) => b.publish(topic, bytes)));
      const anyOk = results.some((r) => r.status === 'fulfilled');
      if (!anyOk) {
        const firstErr = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
        throw firstErr?.reason ?? new Error('refused: all buses failed to publish');
      }
    },
    subscribe(topic, fn) {
      const seen = new Set<string>();
      const unsubs = buses.map((b) =>
        b.subscribe(topic, (bytes) => {
          const k = keyOf(bytes);
          if (seen.has(k)) return;
          seen.add(k);
          fn(bytes);
        }),
      );
      return () => {
        for (const u of unsubs) u();
      };
    },
    async retained(topic) {
      const all = await Promise.all(buses.map((b) => b.retained(topic).catch(() => [] as Uint8Array[])));
      const seen = new Set<string>();
      const out: Uint8Array[] = [];
      for (const list of all) {
        for (const bytes of list) {
          const k = keyOf(bytes);
          if (seen.has(k)) continue;
          seen.add(k);
          out.push(bytes);
        }
      }
      return out;
    },
    close() {
      for (const b of buses) b.close?.();
    },
  };
}
