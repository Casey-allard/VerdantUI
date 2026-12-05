// Room control events use the same signing, archive and sealed mailbox as ordinary messages.
import { parseRoomPushKeys, parseRoomPushOffer, ROOM_PUSH_KEYS_SCHEMA, ROOM_PUSH_OFFER_SCHEMA,
  type RoomPushKeysData, type RoomPushOfferData } from '../src/engine/verdantRoomPush';
import { blake3Digest, canonicalJson } from '../src/engine/studioGeneratorCatalog';
import type { UniversalThreadEvent } from './verdant-mcp-server';

type Data = Record<string, unknown>;
export type RoomControl = {event: UniversalThreadEvent; keys: RoomPushKeysData | null; offer: RoomPushOfferData | null};
export function roomControl(event: UniversalThreadEvent): RoomControl | null {
  if (event.kind !== 'frame-update' || typeof event.at !== 'string' || !Number.isFinite(Date.parse(event.at))) return null;
  const keys = parseRoomPushKeys(event.data);
  const offer = parseRoomPushOffer(event.data);
  return keys || offer ? {event, keys, offer} : null;
}
export interface NativeRoomPushExchange {
  self: string;
  localKeys(): Promise<{hpkePublicKey: string; vapidPublicKey: string}>;
  offer(peer: string, keys: RoomPushKeysData, renewFor?: string): Promise<RoomPushOfferData['offer']>;
  expired(peer: string, sourceId: string): boolean;
  rememberKeys(peer: string, keyDigest: string, signed: UniversalThreadEvent): void;
  register(peer: string, incoming: RoomControl, keyDigest: string): Promise<void>;
  // Recheck the supplied predicate against the durable archive under a short room-specific lock.
  emit(data: Data, alreadySent: (item: RoomControl) => boolean): Promise<void>;
  refused(peer: string, error: unknown): void;
}

const order = (a: RoomControl, b: RoomControl) => a.event.at.localeCompare(b.event.at) || a.event.id.localeCompare(b.event.id);
export function roomPushKeyDigest(keys: RoomPushKeysData) {
  return blake3Digest(canonicalJson([keys.hpkePublicKey, keys.senderVapidPublicKey]));
}

// The caller supplies only signed, verified controls from the active roster/epoch.
// Re-scan on initialization and ingress. Local replies are their own durable deduplication records.
export async function exchangeRoomPush(verified: RoomControl[], host: NativeRoomPushExchange): Promise<void> {
  const controls = verified.slice().sort(order);
  const self = controls.filter(c => c.event.senderPrismId === host.self);
  const keys = await host.localKeys();
  const advertised = {schema: ROOM_PUSH_KEYS_SCHEMA, hpkePublicKey: keys.hpkePublicKey, senderVapidPublicKey: keys.vapidPublicKey};
  const sameKeys = (c: RoomControl) => c.keys?.hpkePublicKey === keys.hpkePublicKey && c.keys?.senderVapidPublicKey === keys.vapidPublicKey;
  if (!self.some(sameKeys)) await host.emit({...advertised, requestKeys: true}, sameKeys);

  const peers = new Set(controls.map(c => c.event.senderPrismId));
  peers.delete(host.self);
  // An unavailable or invalid peer cannot starve another room member's enrollment.
  for (const peer of peers) {
    const fromPeer = controls.filter(c => c.event.senderPrismId === peer);
    const signedKeys = fromPeer.filter(c => c.keys).at(-1);
    if (!signedKeys?.keys) continue;
    const peerKeys = signedKeys.keys;
    const keyDigest = roomPushKeyDigest(peerKeys);
    const previousKeys = fromPeer.filter(c => c.keys && roomPushKeyDigest(c.keys) !== keyDigest).at(-1);
    const firstCurrent = previousKeys && fromPeer.find(c => c.keys && order(c, previousKeys) > 0);
    const fresh = (c: RoomControl) => !firstCurrent || order(c, firstCurrent) >= 0;
    const forCurrentPeer = (c: RoomControl) => c.offer?.recipientPrismId === peer &&
      c.offer.senderVapidPublicKey === keys.vapidPublicKey && c.event.data?.peerKeyDigest === keyDigest;
    try {
      host.rememberKeys(peer, keyDigest, signedKeys.event);
      const requestedKeys = fromPeer.filter(c => c.keys?.requestKeys).at(-1);
      if (requestedKeys) {
        const answered = (c: RoomControl) => sameKeys(c) && c.event.data?.inReplyTo === requestedKeys.event.id;
        if (!self.some(answered)) await host.emit({...advertised, requestKeys: false, inReplyTo: requestedKeys.event.id}, answered);
      }
      const outbound = self.filter(forCurrentPeer);
      const sentRequest = outbound.filter(c => c.offer?.requestReciprocal).at(-1);
      const incoming = fromPeer.filter(c => fresh(c) && c.offer?.recipientPrismId === host.self && c.offer.senderVapidPublicKey === peerKeys.senderVapidPublicKey);
      const request = incoming.filter(c => c.offer?.requestReciprocal).at(-1);
      const reply = sentRequest && incoming.filter(c => c.offer?.inReplyTo === sentRequest.event.id).at(-1);
      // While awaiting a renewal, an old incoming request must not replace the rejected subscription.
      const renewing = sentRequest?.event.data?.renewFor;
      const previous = typeof renewing === 'string' ? incoming.find(c => c.event.id === renewing) : undefined;
      const eligibleRequest = request && (!previous || order(request, previous) > 0) ? request : undefined;
      const latest = [eligibleRequest, reply].filter((c): c is RoomControl => !!c).sort(order).at(-1);
      if (latest && !host.expired(peer, latest.event.id)) await host.register(peer, latest, keyDigest);
      if (latest && host.expired(peer, latest.event.id)) {
        const asked = (c: RoomControl) => c.offer?.recipientPrismId === peer && c.offer.requestReciprocal && c.event.data?.renewFor === latest.event.id;
        if (!self.some(asked)) {
          const offer = await host.offer(peer, peerKeys);
          await host.emit({schema: ROOM_PUSH_OFFER_SCHEMA, peerKeyDigest: keyDigest, recipientPrismId: peer, senderVapidPublicKey: keys.vapidPublicKey,
            offer, requestReciprocal: true, renewFor: latest.event.id}, asked);
        }
      }
      if (request) {
        const answered = (c: RoomControl) => forCurrentPeer(c) && c.offer?.inReplyTo === request.event.id;
        if (self.some(answered)) continue;
        const renewal = outbound.some(c => c.event.id === request.event.data?.renewFor) ? request.event.id : undefined;
        const offer = await host.offer(peer, peerKeys, renewal);
        await host.emit({schema: ROOM_PUSH_OFFER_SCHEMA, peerKeyDigest: keyDigest, recipientPrismId: peer, senderVapidPublicKey: keys.vapidPublicKey,
          offer, requestReciprocal: false, inReplyTo: request.event.id}, answered);
      } else if (!sentRequest) {
        const offer = await host.offer(peer, peerKeys);
        await host.emit({schema: ROOM_PUSH_OFFER_SCHEMA, peerKeyDigest: keyDigest, recipientPrismId: peer, senderVapidPublicKey: keys.vapidPublicKey,
          offer, requestReciprocal: true}, c => forCurrentPeer(c) && c.offer?.requestReciprocal === true);
      }
    } catch (error) { host.refused(peer, error); }
  }
}
