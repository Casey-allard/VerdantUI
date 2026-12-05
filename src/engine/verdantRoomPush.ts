/** Public fields of a signed room control. Subscription endpoints and keys stay inside the HPKE offer. */
export const ROOM_PUSH_OFFER_SCHEMA = 'verdant/room-push-offer/1' as const;
export interface RoomPushOfferData {
  readonly schema: typeof ROOM_PUSH_OFFER_SCHEMA;
  readonly recipientPrismId: string;
  readonly senderVapidPublicKey: string;
  readonly offer: { readonly schema: 'verdant/hpke-push-offer/1'; readonly enc: string; readonly ct: string };
  readonly requestReciprocal: boolean;
  readonly inReplyTo?: string;
  readonly renewFor?: string;
}
const binary = /^[A-Za-z0-9_-]+$/;
export function vapidBytes(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof value !== 'string' || value.length !== 87 || !binary.test(value)) return null;
  const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return bytes.length === 65 && bytes[0] === 4 ? bytes : null;
}
export function publicVapidKey(jwk: JsonWebKey): string {
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y)
    throw Error('Missing sender VAPID public key');
  const decode = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const key = btoa('\x04' + decode(jwk.x) + decode(jwk.y))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  if (!vapidBytes(key)) throw Error('Invalid sender VAPID public key');
  return key;
}
export function parseRoomPushOffer(value: unknown): RoomPushOfferData | null {
  if (!value || typeof value !== 'object') return null;
  const d = value as Partial<RoomPushOfferData>;
  if (
    d.schema !== ROOM_PUSH_OFFER_SCHEMA ||
    typeof d.recipientPrismId !== 'string' ||
    !/^prism:[A-Za-z0-9_-]{1,128}$/.test(d.recipientPrismId) ||
    !vapidBytes(d.senderVapidPublicKey) ||
    typeof d.requestReciprocal !== 'boolean' ||
    (d.requestReciprocal
      ? d.inReplyTo !== undefined
      : typeof d.inReplyTo !== 'string' || !/^evt-[a-f0-9]{12}$/.test(d.inReplyTo)) ||
    (d.renewFor !== undefined &&
      (!d.requestReciprocal || typeof d.renewFor !== 'string' || !/^evt-[a-f0-9]{12}$/.test(d.renewFor))) ||
    d.offer?.schema !== 'verdant/hpke-push-offer/1' ||
    typeof d.offer.enc !== 'string' ||
    d.offer.enc.length !== 43 ||
    !binary.test(d.offer.enc) ||
    typeof d.offer.ct !== 'string' ||
    d.offer.ct.length < 22 ||
    d.offer.ct.length > 16384 ||
    !binary.test(d.offer.ct)
  )
    return null;
  return d as RoomPushOfferData;
}

/** The authenticated offer can only name a Web Push service, never an arbitrary fetch destination. */
export function supportedRoomPushEndpoint(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || u.pathname === '/')
      return false;
    return (
      u.hostname === 'fcm.googleapis.com' ||
      u.hostname === 'web.push.apple.com' ||
      u.hostname.endsWith('.push.apple.com') ||
      u.hostname === 'updates.push.services.mozilla.com' ||
      u.hostname.endsWith('.push.services.mozilla.com') ||
      u.hostname.endsWith('.notify.windows.com')
    );
  } catch {
    return false;
  }
}

export const ROOM_PUSH_KEYS_SCHEMA = 'verdant/room-push-keys/1' as const;
export interface RoomPushKeysData {
  readonly schema: typeof ROOM_PUSH_KEYS_SCHEMA;
  readonly hpkePublicKey: string;
  readonly senderVapidPublicKey: string;
  readonly requestKeys: boolean;
  readonly inReplyTo?: string;
}
export function parseRoomPushKeys(value: unknown): RoomPushKeysData | null {
  const d = value as Partial<RoomPushKeysData> | null;
  return d?.schema === ROOM_PUSH_KEYS_SCHEMA &&
    typeof d.hpkePublicKey === 'string' &&
    d.hpkePublicKey.length === 43 &&
    binary.test(d.hpkePublicKey) &&
    vapidBytes(d.senderVapidPublicKey) &&
    typeof d.requestKeys === 'boolean' &&
    (d.inReplyTo === undefined ||
      (!d.requestKeys && typeof d.inReplyTo === 'string' && /^evt-[a-f0-9]{12}$/.test(d.inReplyTo)))
    ? (d as RoomPushKeysData)
    : null;
}

export function isRoomPushControl(event: {
  kind?: string;
  data?: Readonly<Record<string, unknown>>;
}): boolean {
  return (
    event.kind === 'frame-update' &&
    (event.data?.schema === ROOM_PUSH_KEYS_SCHEMA || event.data?.schema === ROOM_PUSH_OFFER_SCHEMA)
  );
}
