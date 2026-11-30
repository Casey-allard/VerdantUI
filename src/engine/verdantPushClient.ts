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

export { PushEngine, PushFlow };

export const PUSH_SW_URL = './push/sw.js';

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
