import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrowserRoomPush, roomWorkerId } from './verdantRoomPushBrowser';
import { createPrismIdentity, type PrismInstanceIdentity } from './stitchKernelCustody';
import { deriveKeys } from '../generated/studio/history-identity.mjs';
import {
  createSealedPushOffer,
  openAndEnrollPeerPushOffer,
  type EnrolledPeerPushSubscription,
} from './verdantPushClient';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import { verifyStitchThreadEvent, type StitchThread, type StitchThreadEvent } from './verdantStitchSync';
import {
  parseRoomPushKeys,
  parseRoomPushOffer,
  publicVapidKey,
  ROOM_PUSH_KEYS_SCHEMA,
  ROOM_PUSH_OFFER_SCHEMA,
  supportedRoomPushEndpoint,
  type RoomPushKeysData,
  type RoomPushOfferData,
} from './verdantRoomPush';

const b64 = (n: number) => Buffer.alloc(n, 23).toString('base64url');
async function fixture() {
  const owner = await createPrismIdentity({ slug: 'casey', carrier: 'browser' });
  const engineer = await createPrismIdentity({ slug: 'engineer', carrier: 'local' });
  const gemini = await createPrismIdentity({ slug: 'gemini', carrier: 'local' });
  const members = [owner, engineer, gemini];
  const keys = await Promise.all(
    members.map((identity) => deriveKeys({ privateKeyJwk: identity.privateKeyJwk })),
  );
  const thread: StitchThread = {
    schema: 'verdant/universal-thread/1',
    id: 'thr-bootstrap',
    title: 'Bootstrap',
    cardinality: 'multi-party',
    mlsEpoch: 17,
    participants: members.map((p, i) => ({
      prismId: p.prismId,
      kind: i === 0 ? 'human' : 'agent',
      label: p.prismId,
    })),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const events: StitchThreadEvent[] = [];
  let seq = 0;
  async function sign(identity: PrismInstanceIdentity, data: Record<string, unknown>, epoch = 17) {
    const p = {
      schema: 'verdant/thread-event/1' as const,
      threadId: thread.id,
      kind: 'frame-update' as const,
      at: new Date(1700000000000 + seq++).toISOString(),
      senderPrismId: identity.prismId,
      senderKind: identity === owner ? ('human' as const) : ('agent' as const),
      mlsEpoch: epoch,
      body: 'Room push enrollment',
      data,
    };
    const digest = blake3Digest(canonicalJson(p)),
      k = await crypto.subtle.importKey(
        'jwk',
        identity.privateKeyJwk!,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
    const signatureHex = Buffer.from(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        k,
        new TextEncoder().encode(canonicalJson({ ...p, digest })),
      ),
    ).toString('hex');
    const ev: StitchThreadEvent = {
      ...p,
      id: 'evt-' + digest.slice(7, 19),
      digest,
      signatureHex,
      publicKeyJwk: identity.publicKeyJwk,
    };
    events.push(ev);
    return ev;
  }
  const ctx = { identity: owner, keys: keys[0], thread, events, revoked: new Set<string>() };
  const host = {
    room: (id: string) => (id === thread.id ? ctx : null),
    changed: () => {},
    verify: async (e: StitchThreadEvent, t: StitchThread) =>
      (await verifyStitchThreadEvent({ event: e, thread: t, pinnedKeys: new Map() })).ok,
    send: async (id: string, epoch: number, data: RoomPushOfferData | RoomPushKeysData) => {
      assert.equal(id, thread.id);
      assert.equal(epoch, thread.mlsEpoch);
      return (await sign(owner, { ...data }, epoch)).id;
    },
  };
  const subscriptionCalls = new Map<string, string>();
  const renewals: string[] = [];
  const subscribe = async (scope: string, vapid: string, renew = false) => {
    if (renew) renewals.push(scope);
    subscriptionCalls.set(scope, vapid);
    return {
      endpoint: 'https://fcm.googleapis.com/wp/' + scope,
      keys: { p256dh: publicVapidKey(keys[0].vapid), auth: b64(16) },
    };
  };
  return {
    owner,
    engineer,
    gemini,
    members,
    keys,
    thread,
    events,
    ctx,
    sign,
    host,
    subscribe,
    subscriptionCalls,
    renewals,
  };
}

test('group browser enrollment requires consent, authenticates each sender, survives reload and refuses replay across epochs', async () => {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => mem.set(k, v),
    removeItem: (k: string) => {
      mem.delete(k);
    },
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  function stub(k: string, v: unknown) {
    originals.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, { configurable: true, value: v });
  }
  let permission: NotificationPermission = 'default',
    consent = false;
  stub('window', { PushManager: class {}, localStorage: storage });
  stub('localStorage', storage);
  stub('isSecureContext', true);
  stub('navigator', { serviceWorker: {} });
  stub('Notification', {
    get permission() {
      return permission;
    },
    requestPermission: async () => {
      permission = consent ? 'granted' : 'denied';
      return permission;
    },
  });
  try {
    const f = await fixture(),
      room = f.thread.id;
    const client = new BrowserRoomPush(f.host, f.subscribe);
    const keyAnnouncement = (i: number) => ({
      schema: ROOM_PUSH_KEYS_SCHEMA,
      hpkePublicKey: f.keys[i].hpke.x!,
      senderVapidPublicKey: publicVapidKey(f.keys[i].vapid),
      requestKeys: true,
    });
    await f.sign(f.engineer, keyAnnouncement(1));
    await f.sign(f.gemini, keyAnnouncement(2));
    await assert.rejects(client.enable(room), /Allow notifications/);
    assert.equal(f.subscriptionCalls.size, 0);
    consent = true;
    permission = 'default';
    await client.enable(room);
    const sent = f.events.filter(
      (e) => e.senderPrismId === f.owner.prismId && e.data?.schema === ROOM_PUSH_OFFER_SCHEMA,
    );
    const discoveries = f.events.filter(
      (e) => e.senderPrismId !== f.owner.prismId && parseRoomPushKeys(e.data)?.requestKeys,
    );
    assert.equal(discoveries.length, 2);
    for (const d of discoveries)
      assert.ok(f.events.some((e) => e.senderPrismId === f.owner.prismId && e.data?.inReplyTo === d.id));
    assert.equal(sent.length, 2);
    assert.equal(f.subscriptionCalls.size, 2);
    const allOut = JSON.stringify(sent);
    assert.doesNotMatch(allOut, /fcm\.googleapis|"endpoint"|"auth"|p256dh/);
    for (const i of [1, 2]) {
      const remote = f.members[i],
        scope = roomWorkerId(f.owner.prismId, room, 17, remote.prismId);
      assert.equal(f.subscriptionCalls.get(scope), publicVapidKey(f.keys[i].vapid));
      const request = sent.find((e) => e.data?.recipientPrismId === remote.prismId)!,
        data = parseRoomPushOffer(request.data)!;
      let opened: EnrolledPeerPushSubscription | undefined;
      await openAndEnrollPeerPushOffer({
        localIdentity: remote,
        recipientPrismId: f.owner.prismId,
        offer: data.offer,
        registry: {
          register: (r) => {
            opened = r;
          },
        },
      });
      assert.equal(opened?.endpoint, 'https://fcm.googleapis.com/wp/' + scope);
      const answer = await createSealedPushOffer({
        peerHpkePublicB64u: f.keys[0].hpke.x!,
        signedBy: remote.prismId,
        subscription: {
          endpoint: 'https://updates.push.services.mozilla.com/wpush/' + i,
          keys: { p256dh: publicVapidKey(f.keys[i].vapid), auth: b64(16) },
        },
      });
      const reply = {
        schema: ROOM_PUSH_OFFER_SCHEMA,
        recipientPrismId: f.owner.prismId,
        senderVapidPublicKey: publicVapidKey(f.keys[i].vapid),
        requestReciprocal: false,
        inReplyTo: request.id,
        offer: answer,
      };
      const invalid = await f.sign(remote, { ...reply, inReplyTo: 'evt-000000000000' });
      assert(invalid);
      await client.schedule(room);
      assert.equal(await client.current(room, remote.prismId), null);
      const wrongSigner = await createSealedPushOffer({
        peerHpkePublicB64u: f.keys[0].hpke.x!,
        signedBy: f.owner.prismId,
        subscription: {
          endpoint: 'https://fcm.googleapis.com/wp/wrong-author',
          keys: { p256dh: publicVapidKey(f.keys[i].vapid), auth: b64(16) },
        },
      });
      await f.sign(remote, { ...reply, offer: wrongSigner });
      await client.schedule(room);
      assert.equal(await client.current(room, remote.prismId), null);
      await f.sign(remote, reply);
      await client.schedule(room);
      assert.equal(
        (await client.current(room, remote.prismId))?.endpoint,
        'https://updates.push.services.mozilla.com/wpush/' + i,
      );
    }
    const before = f.events.length;
    const fresh = new BrowserRoomPush(f.host, f.subscribe);
    await fresh.schedule(room);
    assert.equal(f.events.length, before);
    assert.equal((await fresh.current(room, f.engineer.prismId))?.signedBy, f.engineer.prismId);
    assert.equal(
      fresh.status(room).peers.filter((p) => p.status.startsWith('Peer route received')).length,
      2,
    );
    const engineerRoute = (await fresh.current(room, f.engineer.prismId))!;
    await fresh.gone(room, f.engineer.prismId, engineerRoute);
    await fresh.schedule(room);
    assert.equal(await fresh.current(room, f.engineer.prismId), null);
    const renew = f.events.find(
      (e) => e.senderPrismId === f.owner.prismId && e.data?.renewFor === engineerRoute.roomOfferId,
    );
    assert.ok(renew);
    const oldEngineer = f.events.find((e) => e.id === engineerRoute.roomOfferId)!;
    const offerFields = { ...oldEngineer.data, requestReciprocal: true };
    delete (offerFields as Record<string, unknown>).inReplyTo;
    await f.sign(f.engineer, offerFields);
    await fresh.schedule(room);
    assert.equal(await fresh.current(room, f.engineer.prismId), null);
    const changedEndpoint = 'https://updates.push.services.mozilla.com/wpush/replacement';
    const changedOffer = await createSealedPushOffer({
      peerHpkePublicB64u: f.keys[0].hpke.x!,
      signedBy: f.engineer.prismId,
      subscription: { endpoint: changedEndpoint, keys: engineerRoute.keys },
    });
    await f.sign(f.engineer, { ...oldEngineer.data, offer: changedOffer, inReplyTo: renew!.id });
    await fresh.schedule(room);
    assert.equal((await fresh.current(room, f.engineer.prismId))?.endpoint, changedEndpoint);
    await f.sign(f.engineer, offerFields);
    await fresh.schedule(room);
    assert.equal((await fresh.current(room, f.engineer.prismId))?.endpoint, changedEndpoint);
    const prevGemini = sent.find((e) => e.data?.recipientPrismId === f.gemini.prismId)!;
    const geminiAnswer = f.events
      .filter((e) => e.senderPrismId === f.gemini.prismId && e.data?.inReplyTo === prevGemini.id)
      .at(-1)!;
    const geminiOffer = parseRoomPushOffer(geminiAnswer.data)!;
    const { inReplyTo: previousEvent, ...publicOffer } = geminiOffer;
    assert.equal(previousEvent, prevGemini.id);
    await f.sign(f.gemini, { ...publicOffer, requestReciprocal: true, renewFor: prevGemini.id });
    await fresh.schedule(room);
    await fresh.schedule(room);
    assert.deepEqual(f.renewals, [roomWorkerId(f.owner.prismId, room, 17, f.gemini.prismId)]);
    const shifted = await deriveKeys({
      privateKeyJwk: (await createPrismIdentity({ slug: 'rotated', carrier: 'local' })).privateKeyJwk,
    });
    await f.sign(f.gemini, { ...keyAnnouncement(2), hpkePublicKey: shifted.hpke.x });
    assert.equal(await fresh.current(room, f.gemini.prismId), null);
    await fresh.schedule(room);
    assert.equal(await fresh.current(room, f.gemini.prismId), null);
    assert.equal(await fresh.current('another-room', f.engineer.prismId), null);
    f.ctx.revoked.add(f.engineer.prismId);
    assert.equal(await fresh.current(room, f.engineer.prismId), null);
    Object.assign(f.thread, { mlsEpoch: 18 });
    await fresh.schedule(room);
    assert.equal(await fresh.current(room, f.gemini.prismId), null);
    assert.ok(fresh.status(room).peers.every((p) => p.status === 'Waiting for signed peer keys'));
  } finally {
    for (const [key, d] of originals) {
      if (d) Object.defineProperty(globalThis, key, d);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test('push controls refuse malformed key encodings, foreign recipients and unsafe endpoint origins', () => {
  assert.equal(
    parseRoomPushKeys({
      schema: ROOM_PUSH_KEYS_SCHEMA,
      hpkePublicKey: b64(32),
      senderVapidPublicKey: 'broken',
      requestKeys: true,
    }),
    null,
  );
  assert.equal(
    parseRoomPushOffer({ schema: ROOM_PUSH_OFFER_SCHEMA, recipientPrismId: 'http://example.com' }),
    null,
  );
  for (const value of [
    'http://127.0.0.1/key',
    'https://fcm.googleapis.com.evil.invalid/key',
    'https://fcm.googleapis.com:444/key',
    'https://s:p@fcm.googleapis.com/key',
  ])
    assert.equal(supportedRoomPushEndpoint(value), false);
});
