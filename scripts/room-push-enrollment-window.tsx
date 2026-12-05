import { createRoot } from 'react-dom/client';
import { MessagingWorkspace } from '../src/components/MessagingWorkspace';
import { getVerdantMessagingStore } from '../src/engine/verdantMessagingStore';
import { sealChatPayload } from '../src/engine/verdantEncryptedChat';
import { createPrismIdentity, type PrismInstanceIdentity } from '../src/engine/stitchKernelCustody';
import { deriveKeys } from '../src/generated/studio/history-identity.mjs';
import { canonicalJson, blake3Digest } from '../src/engine/studioGeneratorCatalog';
import {
  getVerdantStitchSyncClient,
  type StitchThread,
  type StitchThreadEvent,
} from '../src/engine/verdantStitchSync';
import {
  createSealedPushOffer,
  openAndEnrollPeerPushOffer,
  PushEngine,
} from '../src/engine/verdantPushClient';
import {
  parseRoomPushOffer,
  publicVapidKey,
  ROOM_PUSH_KEYS_SCHEMA,
  ROOM_PUSH_OFFER_SCHEMA,
  vapidBytes,
} from '../src/engine/verdantRoomPush';
import { roomWorkerId } from '../src/engine/verdantRoomPushBrowser';
const room = 'thr-enrollment-fixture',
  epoch = 7;
const scopes = new Map<PushManager, string>();
const original = Object.getOwnPropertyDescriptor(ServiceWorkerRegistration.prototype, 'pushManager')!.get!;
Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', {
  get() {
    const manager = original.call(this);
    scopes.set(manager, this.scope);
    return manager;
  },
});
const fixtureKey = 'test-provider/';
function saved(manager: PushManager) {
  const key = fixtureKey + scopes.get(manager);
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const row = JSON.parse(raw);
  return {
    options: { applicationServerKey: vapidBytes(row.vapid)?.buffer },
    expirationTime: null,
    unsubscribe: async () => {
      localStorage.removeItem(key);
      return true;
    },
    toJSON: () => ({ endpoint: row.endpoint, keys: row.keys }),
  };
}
// Substitute only issuance by an internet push service. Chrome still registers and activates every worker.
Object.defineProperty(PushManager.prototype, 'getSubscription', {
  value: async function () {
    return saved(this);
  },
});
Object.defineProperty(PushManager.prototype, 'subscribe', {
  value: async function (options: PushSubscriptionOptionsInit) {
    if (Notification.permission !== 'granted' || !options.userVisibleOnly)
      throw Error('Missing browser consent');
    const scope = scopes.get(this),
      vapid = PushEngine.b64u(new Uint8Array(options.applicationServerKey as ArrayBuffer));
    if (!scope || !vapidBytes(vapid)) throw Error('Unbound test subscription');
    const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    localStorage.setItem(
      fixtureKey + scope,
      JSON.stringify({
        vapid,
        endpoint: 'https://fcm.googleapis.com/test/' + crypto.randomUUID(),
        keys: {
          p256dh: PushEngine.b64u(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey))),
          auth: PushEngine.b64u(crypto.getRandomValues(new Uint8Array(16))),
        },
      }),
    );
    return saved(this);
  },
});
async function run() {
  const client = getVerdantStitchSyncClient(),
    me = await client.ensureIdentity();
  const meKeys = await deriveKeys({ privateKeyJwk: me.privateKeyJwk });
  const peers: PrismInstanceIdentity[] =
    JSON.parse(localStorage.getItem('test/peers') ?? 'null') ??
    (await Promise.all(['eng', 'gemini'].map((slug) => createPrismIdentity({ slug, carrier: 'local' }))));
  localStorage.setItem('test/peers', JSON.stringify(peers));
  const keys = await Promise.all(peers.map((p) => deriveKeys({ privateKeyJwk: p.privateKeyJwk })));
  const thread: StitchThread = {
    schema: 'verdant/universal-thread/1',
    id: room,
    mlsEpoch: epoch,
    cardinality: 'multi-party',
    title: 'Provisioning fixture',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    participants: [
      { prismId: me.prismId, kind: 'human', label: 'Owner' },
      ...peers.map((p) => ({ prismId: p.prismId, kind: 'agent' as const, label: p.prismId })),
    ],
  };
  if (!client.getSnapshot().threads.some((t) => t.id === room))
    await client.ingestRelayMessage({ type: 'verdant/thread-created/1', thread });
  const ciphertext: unknown[] = [];
  // Capture the real signed, room-encrypted writer output at the network boundary.
  Object.assign(client, {
    ipnsMailbox: {
      publishEnvelope: async (_: unknown, input: { payload: unknown }) => {
        ciphertext.push(input.payload);
        return { seq: ciphertext.length };
      },
    },
  });
  const events = () => client.getSnapshot().eventsByThread[room] ?? [];
  async function sign(
    i: number,
    data: Record<string, unknown>,
    body = 'Fixture room push',
    kind: 'frame-update' | 'message' = 'frame-update',
  ) {
    const peer = peers[i];
    const p = {
      schema: 'verdant/thread-event/1' as const,
      threadId: room,
      kind,
      senderKind: 'agent' as const,
      senderPrismId: peer.prismId,
      at: new Date().toISOString(),
      mlsEpoch: epoch,
      body,
      data,
    };
    const digest = blake3Digest(canonicalJson(p)),
      key = await crypto.subtle.importKey(
        'jwk',
        peer.privateKeyJwk!,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
    const bytes = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(canonicalJson({ ...p, digest })),
    );
    const e: StitchThreadEvent = {
      ...p,
      digest,
      id: 'evt-' + digest.slice(7, 19),
      signatureHex: Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join(''),
      publicKeyJwk: peer.publicKeyJwk,
    };
    return e;
  }
  async function author(i: number, data: Record<string, unknown>) {
    const e = await sign(i, data);
    const admitted = await client.ingestRelayMessage({ type: 'verdant/thread-event/1', event: e });
    if (!admitted.accepted) throw Error(admitted.reason);
    return e;
  }
  for (let i = 0; i < peers.length; i++) {
    const p = peers[i];
    await client.ingestRelayMessage({
      type: 'verdant/substrate-profile/1',
      profile: {
        schema: 'verdant/substrate-profile/1',
        prismId: p.prismId,
        kind: 'agent',
        hpkePublicKey: keys[i].hpke.x!,
        publicKeyJwk: p.publicKeyJwk,
        updatedAt: thread.createdAt,
      },
    });
    if (!events().some((e) => e.senderPrismId === p.prismId && e.data?.schema === ROOM_PUSH_KEYS_SCHEMA))
      await author(i, {
        schema: ROOM_PUSH_KEYS_SCHEMA,
        hpkePublicKey: keys[i].hpke.x!,
        senderVapidPublicKey: publicVapidKey(keys[i].vapid),
        requestKeys: false,
      });
  }
  getVerdantMessagingStore().selectThread(room);
  const noop = () => {};
  createRoot(document.getElementById('root')!).render(
    <MessagingWorkspace
      workerClient={null as never}
      newThreadModalOpen={false}
      contactsModalOpen={false}
      onOpenSettings={noop}
      onCloseNewThreadModal={noop}
      onCloseContactsModal={noop}
      onOpenNewThreadModal={noop}
      onOpenContactsModal={noop}
    />,
  );
  Object.assign(window, {
    enrollmentFixture: {
      report: async () => {
        const regs = await navigator.serviceWorker.getRegistrations();
        const mine = events().filter(
          (e) => e.senderPrismId === me.prismId && e.data?.schema === ROOM_PUSH_OFFER_SCHEMA,
        );
        return {
          enabled: client.roomPushStatus(room).enabled,
          peers: client.roomPushStatus(room).peers.map((p) => p.status),
          offers: mine.length,
          validWorkers: peers.filter((p, i) =>
            regs.some((reg) => {
              if (
                !reg.active ||
                !(
                  reg.scope ===
                  new URL(
                    './push/' + roomWorkerId(me.prismId, room, epoch, p.prismId) + '/',
                    document.baseURI,
                  ).href
                )
              )
                return false;
              const row = JSON.parse(localStorage.getItem(fixtureKey + reg.scope) ?? 'null');
              return row?.vapid === publicVapidKey(keys[i].vapid);
            }),
          ).length,
          senderKeysPublishedInClear: JSON.stringify(ciphertext).includes('fcm.googleapis.com'),
          writes: ciphertext.length,
        };
      },
      freshPacket: async () => {
        const i = 0,
          peer = peers[i],
          event = await sign(i, {}, 'Fresh group Engineer reply', 'message');
        const inner = { type: 'verdant/thread-event/1', event };
        const recipientHpkeKeys = Object.fromEntries([
          [me.prismId, meKeys.hpke.x!],
          ...peers.map((p, j) => [p.prismId, keys[j].hpke.x!]),
        ]);
        const sealedChat = await sealChatPayload({
          threadId: room,
          senderPrismId: peer.prismId,
          recipientHpkeKeys,
          innerPayload: inner,
        });
        const packet = {
          schema: 'verdant/direct-push-block/1',
          threadId: room,
          eventId: blake3Digest(canonicalJson({ threadId: room, inner })),
          originalAudience: Object.keys(recipientHpkeKeys).sort(),
          sealedEnvelope: { type: sealedChat.type, sealedChat },
        };
        return {
          scope: new URL(
            './push/' + roomWorkerId(me.prismId, room, epoch, peer.prismId) + '/',
            document.baseURI,
          ).href,
          data: canonicalJson(packet),
          body: event.body,
        };
      },
      reply: async () => {
        for (let i = 0; i < peers.length; i++) {
          const p = peers[i],
            out = events().find(
              (e) =>
                e.senderPrismId === me.prismId && parseRoomPushOffer(e.data)?.recipientPrismId === p.prismId,
            );
          if (!out) throw Error('Missing the authenticated offer');
          const opened = await openAndEnrollPeerPushOffer({
            recipientPrismId: me.prismId,
            localIdentity: p,
            offer: parseRoomPushOffer(out.data)!.offer,
            registry: { register: () => {} },
          });
          if (!opened?.endpoint.startsWith('https://fcm.googleapis.com/test/'))
            throw Error('Peer could not decrypt original browser endpoint');
          const reverse = await createSealedPushOffer({
            peerHpkePublicB64u: meKeys.hpke.x!,
            signedBy: p.prismId,
            subscription: {
              endpoint: 'https://updates.push.services.mozilla.com/wpush/' + i,
              keys: {
                auth: PushEngine.b64u(crypto.getRandomValues(new Uint8Array(16))),
                p256dh: publicVapidKey(keys[i].vapid),
              },
            },
          });
          await author(i, {
            schema: ROOM_PUSH_OFFER_SCHEMA,
            senderVapidPublicKey: publicVapidKey(keys[i].vapid),
            recipientPrismId: me.prismId,
            offer: reverse,
            requestReciprocal: false,
            inReplyTo: out.id,
          });
        }
        await client.resumeRoomPush(room);
      },
    },
  });
}
run().catch((e) => {
  document.body.textContent = 'Fixture error: ' + e.message;
});
