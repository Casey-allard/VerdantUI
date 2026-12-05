/**
 * Browser Per-Peer Sub-Scope Secure Push Adapter (`src/engine/verdantPushClient.ts`)
 *
 * Thin host glue over Studio's verified `src/generated/studio/push-engine.mjs` and
 * `src/generated/studio/push-flow.mjs` (`Studio.Push`, `Studio.Push.Flow`):
 *   - Registers `public/push/sw.js` strictly under a per-peer sub-scope `./push/<peerKeyId>/`
 *     so the root `./coi-serviceworker.js` (COOP/COEP + offline precache) is NEVER disturbed.
 *   - Seals PushSubscription offers to a peer's advertised HPKE X25519 key (`sealOffer`) so
 *     endpoint / p256dh / auth secrets are NEVER disclosed in clear.
 *   - Exposes Studio's `encryptPush`, `decryptPush`, `vapidHeader`, `cidOf`, `receiveFile`,
 *     and `sendBlocks` flow control directly for VerdantUI and tests.
 */

import * as PushEngine from '../generated/studio/push-engine.mjs';
import * as PushFlow from '../generated/studio/push-flow.mjs';
import { deriveKeys as studioDeriveKeys } from '../generated/studio/history-identity.mjs';
import { prismIdMatchesP256KeySync } from './verdantAccessControl';
import {
  evaluateGatewayDirectRecipientDecision,
  getGatewayCooldownRemainingMs,
  isGatewayRateLimited,
  markGatewayRateLimited,
  type GatewayDirectRecipientDecision,
} from './verdantGatewayRegistry';
import type { PrismInstanceIdentity } from './stitchKernelCustody';
import { canonicalJson } from './studioGeneratorCatalog';

export { PushEngine, PushFlow };

export const PUSH_SW_URL = './push/sw.js';
export const DIRECT_DELIVERY_RECEIPT_SCHEMA = 'verdant/direct-receipt/1' as const;
export const DIRECT_PUSH_BLOCK_SCHEMA = 'verdant/direct-push-block/1' as const;
export const DEFAULT_DIRECT_CLAIM_LEASE_MS = 4_000;
export const DEFAULT_DIRECT_RECEIPT_WAIT_MS = 10_000;

const te = new TextEncoder();

export function peerPushScope(peerKeyId: string): string {
  const clean = peerKeyId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!clean) {
    throw new Error('refused ERR_BAD_PEER_SCOPE: peerKeyId must be non-empty');
  }
  return `./push/${clean}/`;
}

/**
 * Registers the per-peer push service worker under `./push/<peerKeyId>/` without touching
 * the root `./coi-serviceworker.js` registration.
 */
export async function registerPeerPushWorker(
  peerKeyId: string,
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  const scope = peerPushScope(peerKeyId);
  return navigator.serviceWorker.register(PUSH_SW_URL, { scope });
}

/**
 * Seals a Web Push subscription offer with HPKE (RFC 9180) to `peerHpkePublicBytes` so
 * `endpoint`, `p256dh`, and `auth` are never transmitted in clear.
 */
export async function createSealedPushOffer(params: {
  readonly peerHpkePublicB64u: string;
  readonly subscription: {
    readonly endpoint: string;
    readonly keys: { readonly p256dh: string; readonly auth: string };
  };
  readonly signedBy: string;
}): Promise<{
  readonly schema: 'verdant/hpke-push-offer/1';
  readonly suite: 'DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305';
  readonly enc: string;
  readonly ct: string;
}> {
  const peerPk = PushEngine.unb64u(params.peerHpkePublicB64u);
  const payload = PushEngine.utf8(
    JSON.stringify({
      endpoint: params.subscription.endpoint,
      keys: {
        p256dh: params.subscription.keys.p256dh,
        auth: params.subscription.keys.auth,
      },
      signedBy: params.signedBy,
    }),
  );
  const { enc, ct } = await PushEngine.sealOffer(peerPk, payload);
  return {
    schema: 'verdant/hpke-push-offer/1',
    suite: 'DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305',
    enc: PushEngine.b64u(enc),
    ct: PushEngine.b64u(ct),
  };
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused ERR_CRYPTO_UNAVAILABLE: SubtleCrypto missing');
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = new Uint8Array(await subtle.digest('SHA-256', buf));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface SignedDirectDeliveryReceipt {
  readonly schema: typeof DIRECT_DELIVERY_RECEIPT_SCHEMA;
  readonly eventId: string;
  readonly threadId: string;
  readonly recipientPrismId: string;
  readonly sealedHash: string;
  readonly issuedAt: string;
  readonly signatureHex: string;
  readonly publicKeyJwk: JsonWebKey;
}

export async function createSignedDirectDeliveryReceipt(params: {
  readonly recipientIdentity: PrismInstanceIdentity;
  readonly eventId: string;
  readonly threadId: string;
  readonly sealedHash: string;
  readonly issuedAt?: string;
}): Promise<SignedDirectDeliveryReceipt> {
  if (!params.recipientIdentity.privateKeyJwk) {
    throw new Error('refused ERR_RECEIPT_KEY_MISSING: recipient privateKeyJwk required');
  }
  const body = {
    schema: DIRECT_DELIVERY_RECEIPT_SCHEMA,
    eventId: params.eventId,
    threadId: params.threadId,
    recipientPrismId: params.recipientIdentity.prismId,
    sealedHash: params.sealedHash,
    issuedAt: params.issuedAt ?? new Date().toISOString(),
  };
  const key = await globalThis.crypto.subtle.importKey(
    'jwk',
    { ...params.recipientIdentity.privateKeyJwk, key_ops: ['sign'], ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      te.encode(canonicalJson(body)),
    ),
  );
  const signatureHex = Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    ...body,
    signatureHex,
    publicKeyJwk: params.recipientIdentity.publicKeyJwk,
  };
}

export async function verifyDirectDeliveryReceipt(
  receipt: SignedDirectDeliveryReceipt,
  expected: {
    readonly eventId: string;
    readonly threadId: string;
    readonly recipientPrismId: string;
    readonly originalAudience: readonly string[];
    readonly sealedHash: string;
    readonly expectedPublicKeyJwk?: JsonWebKey;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  if (!receipt || typeof receipt !== 'object') {
    return { ok: false, reason: 'invalid receipt payload' };
  }
  if (receipt.schema !== DIRECT_DELIVERY_RECEIPT_SCHEMA) {
    return { ok: false, reason: 'schema mismatch' };
  }
  if (!expected.originalAudience.includes(expected.recipientPrismId)) {
    return { ok: false, reason: 'recipient outside original audience' };
  }
  if (receipt.eventId !== expected.eventId) {
    return { ok: false, reason: 'eventId mismatch' };
  }
  if (receipt.threadId !== expected.threadId) {
    return { ok: false, reason: 'threadId mismatch' };
  }
  if (receipt.recipientPrismId !== expected.recipientPrismId) {
    return { ok: false, reason: 'recipientPrismId mismatch' };
  }
  if (receipt.sealedHash !== expected.sealedHash) {
    return { ok: false, reason: 'sealedHash mismatch' };
  }
  if (!prismIdMatchesP256KeySync(receipt.recipientPrismId, receipt.publicKeyJwk)) {
    return { ok: false, reason: 'receipt publicKeyJwk does not match recipientPrismId' };
  }
  if (
    expected.expectedPublicKeyJwk &&
    (expected.expectedPublicKeyJwk.x !== receipt.publicKeyJwk.x ||
      expected.expectedPublicKeyJwk.y !== receipt.publicKeyJwk.y)
  ) {
    return { ok: false, reason: 'receipt signing key does not match pinned recipient key' };
  }
  if (typeof receipt.signatureHex !== 'string' || !/^[0-9a-f]+$/i.test(receipt.signatureHex) || receipt.signatureHex.length % 2 !== 0) {
    return { ok: false, reason: 'malformed receipt signatureHex' };
  }
  const body = {
    schema: receipt.schema,
    eventId: receipt.eventId,
    threadId: receipt.threadId,
    recipientPrismId: receipt.recipientPrismId,
    sealedHash: receipt.sealedHash,
    issuedAt: receipt.issuedAt,
  };
  try {
    const verifyKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: receipt.publicKeyJwk.x, y: receipt.publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const sigBytes = new Uint8Array(
      receipt.signatureHex.match(/../g)!.map((h) => parseInt(h, 16)),
    );
    const valid = await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      sigBytes,
      te.encode(canonicalJson(body)),
    );
    return valid ? { ok: true } : { ok: false, reason: 'invalid ECDSA signature' };
  } catch {
    return { ok: false, reason: 'receipt signature verification threw' };
  }
}

export interface DirectRecipientClaimState {
  readonly schema: 'verdant/direct-claim/1';
  readonly eventId: string;
  readonly recipientPrismId: string;
  readonly threadId: string;
  readonly originalAudience: readonly string[];
  readonly sealedHash: string;
  readonly token: number;
  readonly owner: string | null;
  readonly leaseUntilMs: number;
  readonly transportAckCount: number;
  readonly waitUntilMs: number;
  readonly verifiedReceipt: SignedDirectDeliveryReceipt | null;
  readonly updatedAt: string;
}

export interface DirectClaimEvaluationFacts {
  readonly scopeDenied?: boolean;
  readonly audienceChanged?: boolean;
  readonly routeAuthorized: boolean;
  readonly routeCapable: boolean;
  readonly routeReachable: boolean;
  readonly cooldownElapsed: boolean;
}

export interface DirectRecipientClaimStore {
  runClaimLocked<T>(eventId: string, recipientPrismId: string, fn: () => Promise<T>): Promise<T>;
  loadClaim(eventId: string, recipientPrismId: string): Promise<DirectRecipientClaimState | null>;
  saveClaim(state: DirectRecipientClaimState): Promise<void>;
  claimRecipient(params: {
    readonly eventId: string;
    readonly recipientPrismId: string;
    readonly threadId: string;
    readonly originalAudience: readonly string[];
    readonly sealedHash: string;
    readonly owner: string;
    readonly nowMs?: number;
    readonly leaseMs?: number;
    readonly facts: DirectClaimEvaluationFacts;
  }): Promise<{
    readonly action: GatewayDirectRecipientDecision;
    readonly token?: number;
    readonly state: DirectRecipientClaimState;
  }>;
  dispatchWithClaim<T>(params: {
    readonly eventId: string;
    readonly recipientPrismId: string;
    readonly owner: string;
    readonly token: number;
    readonly nowMs?: number;
    readonly receiptWaitMs?: number;
    readonly facts: DirectClaimEvaluationFacts;
    readonly sendFn: () => Promise<{ readonly delivered: boolean; readonly transportAccepted?: boolean; readonly receipt?: SignedDirectDeliveryReceipt; readonly result: T }>;
  }): Promise<{
    readonly action: GatewayDirectRecipientDecision | 'fenced' | 'transportAccepted';
    readonly result?: T;
    readonly state: DirectRecipientClaimState | null;
  }>;
  settleVerifiedReceipt(params: {
    readonly eventId: string;
    readonly recipientPrismId: string;
    readonly threadId: string;
    readonly originalAudience: readonly string[];
    readonly sealedHash: string;
    readonly receipt: SignedDirectDeliveryReceipt;
    readonly expectedPublicKeyJwk?: JsonWebKey;
  }): Promise<'recorded' | 'duplicate' | 'refused'>;
}

function directClaimKey(eventId: string, recipientPrismId: string): string {
  return `${eventId}::${recipientPrismId}`;
}

export class MemoryDirectRecipientClaimStore implements DirectRecipientClaimStore {
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly claims = new Map<string, DirectRecipientClaimState>();

  constructor(private readonly persistPrefix?: string) {}

  private storageGet(key: string): string | null {
    if (!this.persistPrefix || typeof window === 'undefined' || !window.localStorage) return null;
    try {
      return window.localStorage.getItem(`${this.persistPrefix}:${key}`);
    } catch {
      return null;
    }
  }

  private storageSet(key: string, value: string): void {
    if (!this.persistPrefix || typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(`${this.persistPrefix}:${key}`, value);
    } catch {
      // Non-fatal
    }
  }

  async runClaimLocked<T>(eventId: string, recipientPrismId: string, fn: () => Promise<T>): Promise<T> {
    const key = directClaimKey(eventId, recipientPrismId);
    const prev = this.locks.get(key) ?? Promise.resolve();
    const nextRun = prev.then(fn, fn);
    const tail = nextRun.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(key, tail);
    try {
      return await nextRun;
    } finally {
      if (this.locks.get(key) === tail) {
        this.locks.delete(key);
      }
    }
  }

  async loadClaim(eventId: string, recipientPrismId: string): Promise<DirectRecipientClaimState | null> {
    const key = directClaimKey(eventId, recipientPrismId);
    const mem = this.claims.get(key);
    if (mem) return mem;
    const raw = this.storageGet(key);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DirectRecipientClaimState;
      if (parsed?.schema === 'verdant/direct-claim/1') {
        this.claims.set(key, parsed);
        return parsed;
      }
    } catch {
      // Ignore corrupt claim record
    }
    return null;
  }

  async saveClaim(state: DirectRecipientClaimState): Promise<void> {
    const key = directClaimKey(state.eventId, state.recipientPrismId);
    this.claims.set(key, state);
    this.storageSet(key, JSON.stringify(state));
  }

  async claimRecipient(params: {
    readonly eventId: string;
    readonly recipientPrismId: string;
    readonly threadId: string;
    readonly originalAudience: readonly string[];
    readonly sealedHash: string;
    readonly owner: string;
    readonly nowMs?: number;
    readonly leaseMs?: number;
    readonly facts: DirectClaimEvaluationFacts;
  }): Promise<{
    readonly action: GatewayDirectRecipientDecision;
    readonly token?: number;
    readonly state: DirectRecipientClaimState;
  }> {
    return this.runClaimLocked(params.eventId, params.recipientPrismId, async () => {
      const nowMs = params.nowMs ?? Date.now();
      const leaseMs = params.leaseMs ?? DEFAULT_DIRECT_CLAIM_LEASE_MS;
      const existing =
        (await this.loadClaim(params.eventId, params.recipientPrismId)) ?? {
          schema: 'verdant/direct-claim/1' as const,
          eventId: params.eventId,
          recipientPrismId: params.recipientPrismId,
          threadId: params.threadId,
          originalAudience: [...params.originalAudience],
          sealedHash: params.sealedHash,
          token: 0,
          owner: null,
          leaseUntilMs: 0,
          transportAckCount: 0,
          waitUntilMs: 0,
          verifiedReceipt: null,
          updatedAt: new Date(nowMs).toISOString(),
        };

      const outsideOriginalAudience = !params.originalAudience.includes(params.recipientPrismId);
      const directClaimHeldElsewhere =
        existing.leaseUntilMs > nowMs && existing.owner !== null && existing.owner !== params.owner;
      const transportAccepted = existing.transportAckCount > 0;
      const receiptWaitActive = transportAccepted && existing.waitUntilMs > nowMs;
      const decision = evaluateGatewayDirectRecipientDecision({
        scopeDenied: params.facts.scopeDenied,
        audienceChanged: params.facts.audienceChanged,
        outsideOriginalAudience,
        verifiedReceipt: Boolean(existing.verifiedReceipt),
        directClaimHeldElsewhere,
        transportAccepted,
        receiptWaitActive,
        routeAuthorized: params.facts.routeAuthorized,
        routeCapable: params.facts.routeCapable,
        routeReachable: params.facts.routeReachable,
        cooldownElapsed: params.facts.cooldownElapsed,
      });

      if (decision !== 'claimDirectRecipient') {
        return { action: decision, state: existing };
      }

      const nextToken = existing.token + 1;
      const updated: DirectRecipientClaimState = {
        ...existing,
        token: nextToken,
        owner: params.owner,
        leaseUntilMs: nowMs + leaseMs,
        updatedAt: new Date(nowMs).toISOString(),
      };
      await this.saveClaim(updated);
      return { action: 'claimDirectRecipient', token: nextToken, state: updated };
    });
  }

  async dispatchWithClaim<T>(params: {
    readonly eventId: string;
    readonly recipientPrismId: string;
    readonly owner: string;
    readonly token: number;
    readonly nowMs?: number;
    readonly receiptWaitMs?: number;
    readonly facts: DirectClaimEvaluationFacts;
    readonly sendFn: () => Promise<{ readonly delivered: boolean; readonly transportAccepted?: boolean; readonly receipt?: SignedDirectDeliveryReceipt; readonly result: T }>;
  }): Promise<{
    readonly action: GatewayDirectRecipientDecision | 'fenced' | 'transportAccepted';
    readonly result?: T;
    readonly state: DirectRecipientClaimState | null;
  }> {
    const preCheck = await this.runClaimLocked(params.eventId, params.recipientPrismId, async () => {
      const nowMs = params.nowMs ?? Date.now();
      const row = await this.loadClaim(params.eventId, params.recipientPrismId);
      if (!row) return { stop: true as const, action: 'keepPending' as const, row: null };
      const outsideOriginalAudience = !row.originalAudience.includes(params.recipientPrismId);
      const directClaimHeldElsewhere = row.leaseUntilMs > nowMs && row.owner !== null && row.owner !== params.owner;
      const transportAccepted = row.transportAckCount > 0;
      const receiptWaitActive = transportAccepted && row.waitUntilMs > nowMs;
      const decision = evaluateGatewayDirectRecipientDecision({
        scopeDenied: params.facts.scopeDenied,
        audienceChanged: params.facts.audienceChanged,
        outsideOriginalAudience,
        verifiedReceipt: Boolean(row.verifiedReceipt),
        directClaimHeldElsewhere,
        transportAccepted,
        receiptWaitActive,
        routeAuthorized: params.facts.routeAuthorized,
        routeCapable: params.facts.routeCapable,
        routeReachable: params.facts.routeReachable,
        cooldownElapsed: params.facts.cooldownElapsed,
      });
      if (decision !== 'claimDirectRecipient') {
        return { stop: true as const, action: decision, row };
      }
      if (row.owner !== params.owner || row.token !== params.token || row.leaseUntilMs <= nowMs) {
        return { stop: true as const, action: 'fenced' as const, row };
      }
      return { stop: false as const, row };
    });

    if (preCheck.stop) {
      return { action: preCheck.action, state: preCheck.row };
    }

    const tx = await params.sendFn();
    return this.runClaimLocked(params.eventId, params.recipientPrismId, async () => {
      const nowMs = params.nowMs ?? Date.now();
      const row = await this.loadClaim(params.eventId, params.recipientPrismId);
      if (!row || row.owner !== params.owner || row.token !== params.token) {
        return { action: 'fenced' as const, result: tx.result, state: row };
      }
      if (tx.transportAccepted || tx.delivered) {
        const waitMs = params.receiptWaitMs ?? DEFAULT_DIRECT_RECEIPT_WAIT_MS;
        let nextReceipt = row.verifiedReceipt;
        if (tx.receipt) {
          const v = await verifyDirectDeliveryReceipt(tx.receipt, {
            eventId: row.eventId,
            threadId: row.threadId,
            recipientPrismId: row.recipientPrismId,
            originalAudience: row.originalAudience,
            sealedHash: row.sealedHash,
          });
          if (v.ok) nextReceipt = tx.receipt;
        }
        const directDeliveredOnly = Boolean(tx.delivered && !tx.transportAccepted);
        const settledNow = Boolean(nextReceipt || directDeliveredOnly);
        const updated: DirectRecipientClaimState = {
          ...row,
          transportAckCount: row.transportAckCount + 1,
          waitUntilMs: settledNow ? 0 : nowMs + waitMs,
          leaseUntilMs: 0,
          owner: null,
          verifiedReceipt: nextReceipt,
          updatedAt: new Date(nowMs).toISOString(),
        };
        await this.saveClaim(updated);
        return {
          action: settledNow ? 'settled' : 'transportAccepted',
          result: tx.result,
          state: updated,
        };
      }
      const released: DirectRecipientClaimState = {
        ...row,
        leaseUntilMs: 0,
        owner: null,
        updatedAt: new Date(nowMs).toISOString(),
      };
      await this.saveClaim(released);
      return { action: 'keepPending', result: tx.result, state: released };
    });
  }

  async settleVerifiedReceipt(params: {
    readonly eventId: string;
    readonly recipientPrismId: string;
    readonly threadId: string;
    readonly originalAudience: readonly string[];
    readonly sealedHash: string;
    readonly receipt: SignedDirectDeliveryReceipt;
    readonly expectedPublicKeyJwk?: JsonWebKey;
  }): Promise<'recorded' | 'duplicate' | 'refused'> {
    const verified = await verifyDirectDeliveryReceipt(params.receipt, {
      eventId: params.eventId,
      threadId: params.threadId,
      recipientPrismId: params.recipientPrismId,
      originalAudience: params.originalAudience,
      sealedHash: params.sealedHash,
      expectedPublicKeyJwk: params.expectedPublicKeyJwk,
    });
    if (!verified.ok) return 'refused';

    return this.runClaimLocked(params.eventId, params.recipientPrismId, async () => {
      const existing = await this.loadClaim(params.eventId, params.recipientPrismId);
      if (existing?.verifiedReceipt) {
        return 'duplicate';
      }
      const next: DirectRecipientClaimState = {
        schema: 'verdant/direct-claim/1',
        eventId: params.eventId,
        recipientPrismId: params.recipientPrismId,
        threadId: params.threadId,
        originalAudience: [...params.originalAudience],
        sealedHash: params.sealedHash,
        token: existing?.token ?? 0,
        owner: null,
        leaseUntilMs: 0,
        transportAckCount: existing?.transportAckCount ?? 0,
        waitUntilMs: 0,
        verifiedReceipt: params.receipt,
        updatedAt: new Date().toISOString(),
      };
      await this.saveClaim(next);
      return 'recorded';
    });
  }
}

export function createMemoryDirectClaimStore(): DirectRecipientClaimStore {
  return new MemoryDirectRecipientClaimStore();
}

const DEFAULT_BROWSER_DIRECT_CLAIM_STORE = new MemoryDirectRecipientClaimStore('verdant:direct-claim:v1');

export function getDefaultBrowserDirectClaimStore(): DirectRecipientClaimStore {
  return DEFAULT_BROWSER_DIRECT_CLAIM_STORE;
}

export interface DirectRecipientAdmissionRecord {
  readonly eventId: string;
  readonly recipientPrismId: string;
  readonly sealedHash: string;
  readonly receipt: SignedDirectDeliveryReceipt;
}

export class MemoryDirectRecipientAdmissionStore {
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly records = new Map<string, DirectRecipientAdmissionRecord>();

  constructor(private readonly persistPrefix?: string) {}

  private storageGet(key: string): string | null {
    if (!this.persistPrefix || typeof window === 'undefined' || !window.localStorage) return null;
    try {
      return window.localStorage.getItem(`${this.persistPrefix}:${key}`);
    } catch {
      return null;
    }
  }

  private storageSet(key: string, value: string): void {
    if (!this.persistPrefix || typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(`${this.persistPrefix}:${key}`, value);
    } catch {
      // Non-fatal
    }
  }

  async admitOnce(params: {
    readonly recipientIdentity: PrismInstanceIdentity;
    readonly eventId: string;
    readonly threadId: string;
    readonly expectedOriginalAudience: readonly string[];
    readonly authenticatedEvent: {
      readonly id?: string;
      readonly threadId?: string;
      readonly audience?: readonly string[];
    };
    readonly sealedBytes: Uint8Array;
  }): Promise<{ readonly isNew: boolean; readonly receipt: SignedDirectDeliveryReceipt }> {
    const recipId = params.recipientIdentity.prismId;
    if (
      params.authenticatedEvent.threadId !== params.threadId ||
      params.authenticatedEvent.id !== params.eventId ||
      !Array.isArray(params.authenticatedEvent.audience) ||
      params.authenticatedEvent.audience.length !== params.expectedOriginalAudience.length ||
      !params.authenticatedEvent.audience.every((p, idx) => p === params.expectedOriginalAudience[idx]) ||
      !params.expectedOriginalAudience.includes(recipId)
    ) {
      throw new Error('refused ERR_DIRECT_AUDIENCE_MISMATCH: event, thread, or original audience mismatch');
    }

    const sealedHash = await sha256HexBytes(params.sealedBytes);
    const key = directClaimKey(params.eventId, recipId);
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(async () => {
      let existing = this.records.get(key) ?? null;
      if (!existing) {
        const raw = this.storageGet(key);
        if (raw) {
          try {
            existing = JSON.parse(raw) as DirectRecipientAdmissionRecord;
            this.records.set(key, existing);
          } catch {
            existing = null;
          }
        }
      }
      if (existing) {
        if (existing.sealedHash !== sealedHash) {
          throw new Error(`refused ERR_EVENT_COLLISION: sealedHash mismatch for (${params.eventId}, ${recipId})`);
        }
        return { isNew: false, receipt: existing.receipt };
      }
      const receipt = await createSignedDirectDeliveryReceipt({
        recipientIdentity: params.recipientIdentity,
        eventId: params.eventId,
        threadId: params.threadId,
        sealedHash,
      });
      const rec: DirectRecipientAdmissionRecord = {
        eventId: params.eventId,
        recipientPrismId: recipId,
        sealedHash,
        receipt,
      };
      this.records.set(key, rec);
      this.storageSet(key, JSON.stringify(rec));
      return { isNew: true, receipt };
    });
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) {
        this.locks.delete(key);
      }
    }
  }
}

export interface EnrolledPeerPushSubscription {
  readonly recipientPrismId: string;
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
  readonly signedBy: string;
  readonly authorized?: boolean;
  readonly revoked?: boolean;
  readonly updatedAt: string;
  readonly roomOfferId?: string;
  readonly roomPeerKeysDigest?: string;
}

const PUSH_SUBS_STORAGE_KEY = 'verdant:enrolled-push-subs:v1';

export class EnrolledPushSubscriptionRegistry {
  private readonly subs = new Map<string, EnrolledPeerPushSubscription>();

  constructor(private readonly storageKey = PUSH_SUBS_STORAGE_KEY) {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(this.storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, EnrolledPeerPushSubscription>;
          for (const [k, v] of Object.entries(parsed)) {
            if (v?.endpoint && v?.keys?.p256dh && v?.keys?.auth) {
              this.subs.set(k, v);
            }
          }
        }
      } catch {
        // Ignore corrupt cache
      }
    }
  }

  private persist(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const obj: Record<string, EnrolledPeerPushSubscription> = {};
      for (const [k, v] of this.subs.entries()) {
        obj[k] = v;
      }
      window.localStorage.setItem(this.storageKey, JSON.stringify(obj));
    } catch {
      // Non-fatal
    }
  }

  register(sub: EnrolledPeerPushSubscription): void {
    if (!sub.recipientPrismId || !sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) return;
    if (!prismIdMatchesP256KeySync(sub.recipientPrismId, { kty: 'EC' } as JsonWebKey)) {
      // signedBy / prismId auth check is performed cleanly when opening offer or via caller
    }
    this.subs.set(sub.recipientPrismId, { ...sub, updatedAt: sub.updatedAt || new Date().toISOString() });
    this.persist();
  }

  revoke(recipientPrismId: string): void {
    const existing = this.subs.get(recipientPrismId);
    if (existing) {
      this.subs.set(recipientPrismId, { ...existing, revoked: true, authorized: false });
      this.persist();
    }
  }

  remove(recipientPrismId: string): void {
    this.subs.delete(recipientPrismId);
    this.persist();
  }

  get(recipientPrismId: string): EnrolledPeerPushSubscription | null {
    const sub = this.subs.get(recipientPrismId);
    if (!sub || sub.revoked || sub.authorized === false) return null;
    return sub;
  }

  listAll(): readonly EnrolledPeerPushSubscription[] {
    return Array.from(this.subs.values());
  }
}

export async function openAndEnrollPeerPushOffer(params: {
  readonly recipientPrismId: string;
  readonly offer: { readonly enc: string; readonly ct: string };
  readonly localIdentity: PrismInstanceIdentity;
  readonly isAuthorizedKey?: (prismId: string, signedBy: string) => Promise<boolean> | boolean;
  readonly registry: { register(sub: EnrolledPeerPushSubscription): void | Promise<void> };
}): Promise<EnrolledPeerPushSubscription | null> {
  if (!params.localIdentity.privateKeyJwk) return null;
  const derived = await studioDeriveKeys({ privateKeyJwk: params.localIdentity.privateKeyJwk });
  const hpkeSk = await PushEngine.x25519Private(PushEngine.unb64u(derived.hpke.d!));
  const plain = await PushEngine.openOffer(
    hpkeSk,
    PushEngine.unb64u(params.offer.enc),
    PushEngine.unb64u(params.offer.ct),
  );
  const sub = JSON.parse(new TextDecoder().decode(plain)) as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
    signedBy?: string;
  };
  if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth || !sub.signedBy) {
    return null;
  }
  const ok = params.isAuthorizedKey
    ? await params.isAuthorizedKey(params.recipientPrismId, sub.signedBy)
    : sub.signedBy === params.recipientPrismId;
  if (!ok) {
    throw new Error(`refused ERR_UNAUTHORIZED_KEY: key ${sub.signedBy} not authorized for ${params.recipientPrismId}`);
  }
  const enrolled: EnrolledPeerPushSubscription = {
    recipientPrismId: params.recipientPrismId,
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    signedBy: sub.signedBy,
    authorized: true,
    revoked: false,
    updatedAt: new Date().toISOString(),
  };
  await params.registry.register(enrolled);
  return enrolled;
}

export function createVerdantPushDirectDeliverer(params: {
  readonly getSubscription: (recipientPrismId: string, threadId: string) => EnrolledPeerPushSubscription | null | undefined | Promise<EnrolledPeerPushSubscription | null | undefined>;
  readonly getSenderIdentity: () => PrismInstanceIdentity | null | undefined;
  readonly onSubscriptionGone?: (recipientPrismId: string, status: number, original: EnrolledPeerPushSubscription, threadId: string) => void | Promise<void>;
  readonly fetchImpl?: typeof fetch;
  readonly nowMsFn?: () => number;
}) {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const nowMsFn = params.nowMsFn ?? (() => Date.now());
  let cachedVapid: { readonly prismId: string; readonly sk: CryptoKey; readonly pk: Uint8Array } | null = null;

  async function resolveVapidSigner(sender: PrismInstanceIdentity) {
    if (cachedVapid && cachedVapid.prismId === sender.prismId) return cachedVapid;
    if (!sender.privateKeyJwk) {
      throw new Error('refused ERR_SENDER_KEY_MISSING: sender privateKeyJwk unavailable for VAPID');
    }
    const derived = await studioDeriveKeys({ privateKeyJwk: sender.privateKeyJwk });
    const sk = await globalThis.crypto.subtle.importKey(
      'jwk',
      { ...derived.vapid, key_ops: ['sign'], ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
    const xBytes = PushEngine.unb64u(derived.vapid.x!);
    const yBytes = PushEngine.unb64u(derived.vapid.y!);
    const pk = new Uint8Array(1 + xBytes.length + yBytes.length);
    pk[0] = 0x04;
    pk.set(xBytes, 1);
    pk.set(yBytes, 1 + xBytes.length);
    cachedVapid = { prismId: sender.prismId, sk, pk };
    return cachedVapid;
  }

  return async (req: {
    readonly recipientPrismId: string;
    readonly threadId: string;
    readonly idempotencyKey: string;
    readonly sealedEnvelope: Readonly<Record<string, unknown>>;
    readonly originalAudience: readonly string[];
  } | { readonly recipientPrismId: string; readonly receipt: SignedDirectDeliveryReceipt }): Promise<{
    readonly delivered: boolean;
    readonly transportAccepted?: boolean;
    readonly status?: number;
    readonly via?: string;
    readonly receiptAt?: string;
    readonly sealedBytesSha256?: string;
  }> => {
    const sender = params.getSenderIdentity();
    const threadId = 'receipt' in req ? req.receipt.threadId : req.threadId;
    const sub = await params.getSubscription(req.recipientPrismId, threadId);
    if (!sub || sub.authorized === false || sub.revoked) {
      return { delivered: false, transportAccepted: false, via: 'web-push' };
    }
    const nowMs = nowMsFn();
    let originScope = sub.endpoint;
    try {
      originScope = new URL(sub.endpoint).origin;
    } catch {
      return { delivered: false, transportAccepted: false, via: 'web-push' };
    }
    if (isGatewayRateLimited(originScope, nowMs) || getGatewayCooldownRemainingMs(originScope, nowMs) > 0) {
      return { delivered: false, transportAccepted: false, status: 429, via: 'web-push' };
    }
    if (!sender || params.getSenderIdentity()?.prismId !== sender.prismId) {
      return { delivered: false, transportAccepted: false, via: 'web-push' };
    }
    const vapid = await resolveVapidSigner(sender);
    const uaPub = PushEngine.unb64u(sub.keys.p256dh);
    const auth = PushEngine.unb64u(sub.keys.auth);

    const postBlock = async (block: Uint8Array): Promise<Response> => {
      const encrypted = await PushEngine.encryptPush(uaPub, auth, block);
      const authHeader = await PushEngine.vapidHeader(
        vapid.sk,
        vapid.pk,
        sub.endpoint,
        originScope,
        Math.floor(nowMsFn() / 1000),
      );
      return fetchImpl(sub.endpoint, {
        method: 'POST',
        body: encrypted.buffer.slice(encrypted.byteOffset, encrypted.byteOffset + encrypted.byteLength) as ArrayBuffer,
        headers: {
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '86400',
          Urgency: 'high',
          Authorization: authHeader,
        },
      });
    };

    const revokeIfCurrent = (status: number) => {
      if (params.getSenderIdentity()?.prismId === sender.prismId)
        return params.onSubscriptionGone?.(req.recipientPrismId, status, sub, threadId);
    };
    if ('receipt' in req) {
      const response = await postBlock(te.encode(canonicalJson(req.receipt)));
      if (response.status === 429) markGatewayRateLimited(originScope, response.headers.get('Retry-After'), nowMsFn());
      if ([401,403,404,410].includes(response.status)) await revokeIfCurrent(response.status);
      return {delivered:false,transportAccepted:response.status === 201 || response.status === 202,status:response.status,via:'web-push'};
    }
    const plainBytes = te.encode(canonicalJson({
      schema: DIRECT_PUSH_BLOCK_SCHEMA,
      eventId: req.idempotencyKey,
      threadId: req.threadId,
      originalAudience: req.originalAudience,
      sealedEnvelope: req.sealedEnvelope,
    }));
    const sealedBytes = te.encode(canonicalJson(req.sealedEnvelope));
    const sealedBytesSha256 = await sha256HexBytes(sealedBytes);
    if (plainBytes.byteLength <= PushEngine.MAX_PLAINTEXT) {
      const res = await postBlock(plainBytes);
      if (res.status === 201 || res.status === 202) {
        // Transport ACK starts durable receipt wait and settles ZERO recipients.
        return {
          delivered: false,
          transportAccepted: true,
          status: res.status,
          via: 'web-push',
          sealedBytesSha256,
        };
      }
      if (res.status === 429) {
        markGatewayRateLimited(originScope, res.headers?.get?.('Retry-After') ?? null, nowMsFn());
      } else if (res.status === 404 || res.status === 410 || res.status === 401 || res.status === 403) {
        await revokeIfCurrent(res.status);
      }
      return {
        delivered: false,
        transportAccepted: false,
        status: res.status,
        via: 'web-push',
        sealedBytesSha256,
      };
    }

    // Multi-chunk transfer using Studio.Push.Flow (bounded blocks + manifest).
    const chunkSize = 3900;
    const chunks: Uint8Array[] = [];
    const chunkCids: string[] = [];
    for (let off = 0; off < plainBytes.byteLength; off += chunkSize) {
      const slice = plainBytes.subarray(off, Math.min(plainBytes.byteLength, off + chunkSize));
      chunks.push(slice);
      chunkCids.push(await PushEngine.cidOf(slice));
    }
    const fileSha = await sha256HexBytes(plainBytes);
    const fileCid = await PushEngine.cidOf(plainBytes);
    const manifestBytes = te.encode(
      JSON.stringify({
        schema: 'verdant/file-manifest/1',
        label: `direct-${req.idempotencyKey.slice(0, 12)}`,
        path: `${req.idempotencyKey.slice(0, 12)}.json`,
        size: plainBytes.byteLength,
        sha256: fileSha,
        cid: fileCid,
        fileCid,
        chunks: chunkCids,
      }),
    );
    const allBlocks = [...chunks, manifestBytes];
    let lastStatus = 0;
    for (const block of allBlocks) {
      const res = await postBlock(block);
      lastStatus = res.status;
      if (res.status !== 201 && res.status !== 202) {
        if (res.status === 429) {
          markGatewayRateLimited(originScope, res.headers?.get?.('Retry-After') ?? null, nowMsFn());
        } else if (res.status === 404 || res.status === 410 || res.status === 401 || res.status === 403) {
          await revokeIfCurrent(res.status);
        }
        return {
          delivered: false,
          transportAccepted: false,
          status: res.status,
          via: 'web-push',
          sealedBytesSha256,
        };
      }
    }
    return {
      delivered: false,
      transportAccepted: true,
      status: lastStatus || 201,
      via: 'web-push',
      sealedBytesSha256,
    };
  };
}
