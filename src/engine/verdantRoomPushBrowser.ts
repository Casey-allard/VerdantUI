import type { StitchThread, StitchThreadEvent } from './verdantStitchSync';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import {
  createSealedPushOffer,
  openAndEnrollPeerPushOffer,
  registerPeerPushWorker,
  type EnrolledPeerPushSubscription,
} from './verdantPushClient';
import type { PrismInstanceIdentity } from './stitchKernelCustody';
import { DurableBrowserPushRoutes } from './verdantDurablePushRoutes';
import {
  parseRoomPushKeys,
  parseRoomPushOffer,
  publicVapidKey,
  ROOM_PUSH_KEYS_SCHEMA,
  ROOM_PUSH_OFFER_SCHEMA,
  supportedRoomPushEndpoint,
  vapidBytes,
  type RoomPushKeysData,
  type RoomPushOfferData,
} from './verdantRoomPush';

type Keys = { hpke: JsonWebKey; vapid: JsonWebKey };
type Control = RoomPushOfferData | RoomPushKeysData;
interface RoomContext {
  identity: PrismInstanceIdentity;
  keys: Keys;
  thread: StitchThread;
  events: readonly StitchThreadEvent[];
  revoked: ReadonlySet<string>;
}
interface RoomPushHost {
  room: (threadId: string) => RoomContext | null;
  verify: (event: StitchThreadEvent, thread: StitchThread) => Promise<boolean>;
  send: (threadId: string, epoch: number, data: Control) => Promise<string>;
  changed: () => void;
}
export interface RoomPushStatus {
  enabled: boolean;
  pending: boolean;
  peers: readonly { member: string; status: string }[];
  error?: string;
}
interface Published {
  hash: string;
  eventId: string;
}
const namespace = (room: string, epoch: number) => encodeURIComponent(room) + '/' + epoch;
const workerPrefix = (owner: string, room: string) =>
  'room-' + blake3Digest(canonicalJson([owner, room])).slice(7) + '-';
export const roomWorkerId = (owner: string, room: string, epoch: number, sender: string) =>
  workerPrefix(owner, room) + blake3Digest(canonicalJson([epoch, sender])).slice(7);
const setting = (owner: string, room: string) =>
  'verdant-room-push/v1/' + encodeURIComponent(owner) + '/' + encodeURIComponent(room);
const peerSetting = (c: RoomContext, peer: string) =>
  setting(c.identity.prismId, c.thread.id) + '/' + c.thread.mlsEpoch + '/' + encodeURIComponent(peer);
const expiredEndpoint = (scope: string, endpoint: string) =>
  scope + '/expired/' + blake3Digest(new URL(endpoint).href);
const describe = (e: unknown) => (e instanceof Error ? e.message : 'Push setup failed');
const order = (a: StitchThreadEvent, b: StitchThreadEvent) =>
  a.at.localeCompare(b.at) || a.id.localeCompare(b.id);

export async function subscribeRoomPeer(
  scope: string,
  vapid: string,
  renew = false,
): Promise<{ endpoint: string; keys: { auth: string; p256dh: string } }> {
  const bytes = vapidBytes(vapid);
  if (!bytes) throw Error('Invalid signed sender key');
  const reg = await registerPeerPushWorker(scope);
  if (!reg?.pushManager) throw Error('This browser cannot receive Web Push');
  if (!reg.active || reg.active.state !== 'activated') {
    const sw = reg.installing ?? reg.waiting ?? reg.active;
    if (!sw) throw Error('Push worker unavailable');
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: string) => {
        clearTimeout(timer);
        sw.removeEventListener('statechange', check);
        if (error) reject(Error(error));
        else resolve();
      };
      const check = () => {
        if (sw.state === 'activated') finish();
        else if (sw.state === 'redundant') finish('Push worker installation failed');
      };
      const timer = setTimeout(() => finish('Push worker activation timed out'), 15000);
      sw.addEventListener('statechange', check);
      check();
    });
  }
  let sub = await reg.pushManager.getSubscription();
  if (
    (sub && renew) ||
    (sub?.expirationTime && sub.expirationTime <= Date.now()) ||
    (sub &&
      (!sub.options.applicationServerKey ||
        !new Uint8Array(sub.options.applicationServerKey).every((v, i) => v === bytes[i]) ||
        sub.options.applicationServerKey.byteLength !== bytes.byteLength))
  ) {
    if (!(await sub.unsubscribe())) throw Error('Could not replace the expired or rotated peer subscription');
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  const json = sub.toJSON();
  if (!json.endpoint || !supportedRoomPushEndpoint(json.endpoint) || !json.keys?.auth || !json.keys?.p256dh)
    throw Error('Browser returned an unsupported push service or incomplete subscription');
  return { endpoint: json.endpoint, keys: { auth: json.keys.auth, p256dh: json.keys.p256dh } };
}

export class BrowserRoomPush {
  private stores = new Map<string, DurableBrowserPushRoutes>();
  private states = new Map<string, RoomPushStatus>();
  private running = new Map<string, Promise<void>>();
  private dirty = new Set<string>();
  private refresh = new Set<string>();
  constructor(
    private host: RoomPushHost,
    private subscribe = subscribeRoomPeer,
  ) {}

  private allowed(c: RoomContext) {
    return (
      c.thread.participants.some((p) => p.prismId === c.identity.prismId) &&
      !c.revoked.has(c.identity.prismId)
    );
  }
  private enabled(c: RoomContext) {
    try {
      return (
        typeof window !== 'undefined' &&
        localStorage.getItem(setting(c.identity.prismId, c.thread.id)) === '1'
      );
    } catch {
      return false;
    }
  }
  status(id: string): RoomPushStatus {
    const c = this.host.room(id);
    if (!c || !this.allowed(c) || !this.enabled(c)) return { enabled: false, pending: false, peers: [] };
    return this.states.get(setting(c.identity.prismId, id)) ?? { enabled: true, pending: false, peers: [] };
  }
  async enable(id: string) {
    const c = this.host.room(id);
    if (!c || !this.allowed(c)) throw Error('Current room membership is required');
    if (
      !globalThis.isSecureContext ||
      typeof Notification === 'undefined' ||
      !navigator.serviceWorker ||
      !('PushManager' in window)
    )
      throw Error('This browser does not support room push here');
    // The browser permission prompt is reached directly from the user's click.
    const permission =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission !== 'granted')
      throw Error('Allow notifications for this site in your browser to enable room push');
    this.assertCurrent(c, false);
    const key = setting(c.identity.prismId, id);
    if (this.enabled(c)) this.refresh.add(key);
    localStorage.setItem(key, '1');
    await this.schedule(id);
  }
  async disable(id: string) {
    const c = this.host.room(id);
    if (!c) throw Error('Active room identity is unavailable');
    const key = setting(c.identity.prismId, id);
    localStorage.removeItem(key);
    this.dirty.delete(key);
    this.host.changed();
    await this.running.get(key);
    const prefix = new URL('./push/' + workerPrefix(c.identity.prismId, id), document.baseURI).href;
    for (const registration of await navigator.serviceWorker.getRegistrations()) {
      if (!registration.scope.startsWith(prefix)) continue;
      const sub = await registration.pushManager.getSubscription();
      if (sub && !(await sub.unsubscribe())) throw Error('Browser could not remove a room subscription');
      await registration.unregister();
    }
    this.states.delete(key);
    this.host.changed();
  }
  private assertCurrent(c: RoomContext, requireEnabled = true) {
    const now = this.host.room(c.thread.id);
    if (
      !now ||
      now.identity.prismId !== c.identity.prismId ||
      now.thread.mlsEpoch !== c.thread.mlsEpoch ||
      !this.allowed(now) ||
      (requireEnabled && !this.enabled(now))
    )
      throw Error('Room membership or identity changed during setup');
  }
  private assertPeer(c: RoomContext, peer: string) {
    this.assertCurrent(c);
    const current = this.host.room(c.thread.id)!;
    if (current.revoked.has(peer) || !current.thread.participants.some((p) => p.prismId === peer))
      throw Error('Peer is no longer a current member');
  }
  private async store(c: RoomContext) {
    const ns = namespace(c.thread.id, c.thread.mlsEpoch),
      key = setting(c.identity.prismId, ns);
    let store = this.stores.get(key);
    if (!store) {
      store = new DurableBrowserPushRoutes(ns);
      this.stores.set(key, store);
    }
    await store.bind(c.identity.prismId, c.keys.hpke);
    return store;
  }
  async current(id: string, peer: string) {
    const c = this.host.room(id);
    if (
      !c ||
      !this.allowed(c) ||
      !this.enabled(c) ||
      c.revoked.has(peer) ||
      !c.thread.participants.some((p) => p.prismId === peer)
    )
      return null;
    const route = await (await this.store(c)).current(peer);
    if (!route || localStorage.getItem(expiredEndpoint(peerSetting(c, peer), route.endpoint))) return null;
    // A newly signed key rotation invalidates the old route even during reconciliation.
    const events = c.events
      .filter(
        (e) =>
          e.threadId === id &&
          e.mlsEpoch === c.thread.mlsEpoch &&
          e.kind === 'frame-update' &&
          e.senderPrismId === peer &&
          parseRoomPushKeys(e.data),
      )
      .sort(order)
      .reverse();
    for (const event of events) {
      if (!(await this.host.verify(event, c.thread))) continue;
      const keys = parseRoomPushKeys(event.data)!;
      this.assertPeer(c, peer);
      return route.roomPeerKeysDigest ===
        blake3Digest(canonicalJson([keys.hpkePublicKey, keys.senderVapidPublicKey]))
        ? route
        : null;
    }
    return null;
  }
  acceptsScope(c: RoomContext, peer: string, scope: string): boolean {
    return (
      this.enabled(c) &&
      this.allowed(c) &&
      !c.revoked.has(peer) &&
      c.thread.participants.some((p) => p.prismId === peer) &&
      scope ===
        new URL(
          './push/' + roomWorkerId(c.identity.prismId, c.thread.id, c.thread.mlsEpoch, peer) + '/',
          document.baseURI,
        ).href
    );
  }
  async gone(id: string, peer: string, original: EnrolledPeerPushSubscription) {
    const c = this.host.room(id);
    if (!c || !this.enabled(c) || !original.roomOfferId) return;
    const store = await this.store(c);
    const key = peerSetting(c, peer);
    const current = await store.current(peer);
    localStorage.setItem(expiredEndpoint(key, original.endpoint), '1');
    if (!current || current.endpoint !== original.endpoint || !current.roomOfferId) return;
    localStorage.setItem(key + '/gone', current.roomOfferId);
    await store.revoke(peer, current);
    void this.schedule(id);
  }
  schedule(id: string): Promise<void> {
    const c = this.host.room(id);
    if (!c || !this.allowed(c) || !this.enabled(c)) return Promise.resolve();
    const key = setting(c.identity.prismId, id);
    this.dirty.add(key);
    const inFlight = this.running.get(key);
    if (inFlight) return inFlight;
    const task = Promise.resolve()
      .then(async () => {
        while (this.dirty.delete(key)) {
          const next = this.host.room(id);
          if (!next || next.identity.prismId !== c.identity.prismId || !this.allowed(next)) break;
          try {
            await this.reconcile(next, key);
          } catch (e) {
            this.states.set(key, {
              enabled: true,
              pending: false,
              peers: this.states.get(key)?.peers ?? [],
              error: describe(e),
            });
            this.host.changed();
          }
        }
      })
      .finally(() => this.running.delete(key));
    this.running.set(key, task);
    return task;
  }
  private async reconcile(c: RoomContext, key: string) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted')
      throw Error('Browser notification permission is required');
    if (!c.keys.hpke.x) throw Error('Local push keys are unavailable');
    const { thread, identity } = c,
      mine = identity.prismId,
      room = thread.id,
      epoch = thread.mlsEpoch;
    const publish = (data: Control) => {
      this.assertCurrent(c);
      if (data.schema === ROOM_PUSH_OFFER_SCHEMA) this.assertPeer(c, data.recipientPrismId);
      return this.host.send(room, epoch, data);
    };
    const keys: RoomPushKeysData = {
      schema: ROOM_PUSH_KEYS_SCHEMA,
      hpkePublicKey: c.keys.hpke.x,
      senderVapidPublicKey: publicVapidKey(c.keys.vapid),
      requestKeys: true,
    };
    const members = thread.participants.map((p) => p.prismId).filter((pid) => !c.revoked.has(pid));
    const observations: {
      event: StitchThreadEvent;
      keys: RoomPushKeysData | null;
      offer: RoomPushOfferData | null;
    }[] = [];
    for (const event of c.events) {
      if (
        event.threadId !== room ||
        event.mlsEpoch !== epoch ||
        event.kind !== 'frame-update' ||
        !members.includes(event.senderPrismId)
      )
        continue;
      const k = parseRoomPushKeys(event.data),
        o = parseRoomPushOffer(event.data);
      if ((k || o) && (await this.host.verify(event, thread)))
        observations.push({ event, keys: k, offer: o });
    }
    observations.sort((a, b) => order(a.event, b.event));
    const ownKeys = observations
      .slice()
      .reverse()
      .find(
        (o) =>
          o.event.senderPrismId === mine &&
          o.keys?.requestKeys &&
          o.keys.hpkePublicKey === keys.hpkePublicKey &&
          o.keys.senderVapidPublicKey === keys.senderVapidPublicKey,
      );
    const refresh = this.refresh.delete(key);
    if (!ownKeys || refresh) await publish(keys);
    const peers: { member: string; status: string }[] = [];
    this.states.set(key, { enabled: true, pending: true, peers });
    this.host.changed();
    const routes = await this.store(c);
    for (const peer of members.filter((pid) => pid !== mine)) {
      try {
        const claims = observations.filter((o) => o.event.senderPrismId === peer && o.keys);
        // Two peers can discover the browser at the same time. Answer each challenge
        // once so either peer can recover an announcement that left its mailbox.
        const discovery = claims.filter((o) => o.keys?.requestKeys).at(-1);
        if (
          discovery &&
          !observations.some(
            (o) => o.event.senderPrismId === mine && o.keys?.inReplyTo === discovery.event.id,
          )
        )
          await publish({ ...keys, requestKeys: false, inReplyTo: discovery.event.id });
        const claimed = claims.at(-1)?.keys;
        if (!claimed) {
          peers.push({ member: peer, status: 'Waiting for signed peer keys' });
          continue;
        }
        const lastDifferent = claims
          .slice()
          .reverse()
          .find(
            (o) =>
              o.keys!.hpkePublicKey !== claimed.hpkePublicKey ||
              o.keys!.senderVapidPublicKey !== claimed.senderVapidPublicKey,
          );
        const firstCurrent = lastDifferent
          ? claims.find((o) => order(o.event, lastDifferent.event) > 0)?.event
          : undefined;
        const mineForPeer = observations.filter(
          (o) => o.event.senderPrismId === mine && o.offer?.recipientPrismId === peer,
        );
        const myLast = mineForPeer
          .slice()
          .reverse()
          .find((o) => o.offer?.requestReciprocal);
        const theirs = observations.filter(
          (o) =>
            o.event.senderPrismId === peer &&
            o.offer?.recipientPrismId === mine &&
            (!firstCurrent || order(o.event, firstCurrent) >= 0) &&
            o.offer.senderVapidPublicKey === claimed.senderVapidPublicKey &&
            (o.offer.requestReciprocal || (myLast && o.offer.inReplyTo === myLast.event.id)),
        );
        const recordKey = peerSetting(c, peer);
        const gone = localStorage.getItem(recordKey + '/gone');
        const last = theirs.at(-1);
        let stored = await routes.current(peer);
        const peerKeysDigest = blake3Digest(
          canonicalJson([claimed.hpkePublicKey, claimed.senderVapidPublicKey]),
        );
        if (
          stored &&
          (stored.roomPeerKeysDigest !== peerKeysDigest ||
            localStorage.getItem(expiredEndpoint(recordKey, stored.endpoint)))
        ) {
          await routes.revoke(peer, stored);
          stored = null;
        }
        let expired = Boolean(last && gone === last.event.id);
        if (!expired && last?.offer && stored?.roomOfferId !== last.event.id) {
          const route = await openAndEnrollPeerPushOffer({
            recipientPrismId: peer,
            offer: last.offer.offer,
            localIdentity: identity,
            isAuthorizedKey: (pid, signer) => pid === peer && signer === peer,
            registry: {
              register: async (sub) => {
                this.assertPeer(c, peer);
                if (
                  !supportedRoomPushEndpoint(sub.endpoint) ||
                  !vapidBytes(sub.keys.p256dh) ||
                  !/^[A-Za-z0-9_-]{22}$/.test(sub.keys.auth)
                )
                  throw Error('Invalid peer Web Push subscription');
                if (localStorage.getItem(expiredEndpoint(recordKey, sub.endpoint))) {
                  expired = true;
                  return;
                }
                const accepted = {
                  ...sub,
                  roomOfferId: last.event.id,
                  roomPeerKeysDigest: peerKeysDigest,
                };
                await routes.register(accepted);
                stored = accepted;
              },
            },
          }).catch(() => {
            throw Error('Peer subscription could not be authenticated or stored');
          });
          if (!route) throw Error('Could not authenticate the peer subscription');
        }
        this.assertPeer(c, peer);
        const stale = Boolean(gone && !stored);
        const request = theirs
          .slice()
          .reverse()
          .find(
            (o) =>
              o.offer?.requestReciprocal &&
              !(expired && o.event.id === last?.event.id) &&
              (!myLast?.offer?.renewFor || order(o.event, myLast.event) > 0),
          );
        const prevRenewal = localStorage.getItem(recordKey + '/renewed');
        const renew =
          !!request?.offer?.renewFor &&
          request.event.id !== prevRenewal &&
          mineForPeer.some((o) => o.event.id === request.offer?.renewFor) &&
          !mineForPeer.some((o) => o.offer?.inReplyTo === request.event.id);
        const subscription = await this.subscribe(
          roomWorkerId(mine, room, epoch, peer),
          claimed.senderVapidPublicKey,
          renew,
        );
        if (renew) localStorage.setItem(recordKey + '/renewed', request!.event.id);
        const fingerprint = blake3Digest(
          canonicalJson([subscription, claimed.hpkePublicKey, claimed.senderVapidPublicKey]),
        );
        const record: Published | null = JSON.parse(localStorage.getItem(recordKey) ?? 'null');
        const prev = record && mineForPeer.find((o) => o.event.id === record.eventId);
        const replyOwed = request && !mineForPeer.some((o) => o.offer?.inReplyTo === request.event.id);
        const needFresh = stale && localStorage.getItem(recordKey + '/retried') !== gone;
        if (
          record?.hash !== fingerprint ||
          !prev ||
          (replyOwed && !stale) ||
          needFresh ||
          (refresh && (!last || stale))
        ) {
          const replyTo = replyOwed && !stale ? request!.event.id : undefined;
          const sealed = await createSealedPushOffer({
            peerHpkePublicB64u: claimed.hpkePublicKey,
            subscription,
            signedBy: mine,
          });
          const eventId = await publish({
            schema: ROOM_PUSH_OFFER_SCHEMA,
            recipientPrismId: peer,
            offer: sealed,
            senderVapidPublicKey: keys.senderVapidPublicKey,
            requestReciprocal: !replyTo,
            ...(replyTo ? { inReplyTo: replyTo } : stale && gone ? { renewFor: gone } : {}),
          });
          if (stale && gone) localStorage.setItem(recordKey + '/retried', gone);
          localStorage.setItem(recordKey, JSON.stringify({ eventId, hash: fingerprint } satisfies Published));
        }
        peers.push({
          member: peer,
          status: stale
            ? 'Expired peer route · renewal requested'
            : stored
              ? 'Peer route received · browser offer recorded'
              : 'Browser offer recorded · waiting for peer',
        });
      } catch (e) {
        peers.push({ member: peer, status: describe(e) });
      }
    }
    this.states.set(key, { enabled: true, pending: false, peers });
    this.host.changed();
  }
}
