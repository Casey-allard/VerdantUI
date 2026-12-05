import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import { VerdantStitchSyncClient } from './verdantStitchSync';
import { MemoryMailboxReservationStore, VerdantIpnsMailboxClient } from './verdantIpnsMailbox';
import { createEd25519IpnsKeypair, createSignedIpnsV2Record, encodeIdentityCidV1 } from './verdantOpenTransport';
import { SUBSTRATE_PROFILE_SCHEMA, type SubstrateProfileRecord } from './verdantEncryptedChat';
import { clearGatewayCooldown } from './verdantGatewayRegistry';

async function fixture() {
  const identity = await createPrismIdentity({ slug: 'profile-fixture', carrier: 'browser' });
  const keypair = await createEd25519IpnsKeypair();
  const hpkeKey = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
  const hpke = await crypto.subtle.exportKey('jwk', hpkeKey.publicKey);
  const profile: SubstrateProfileRecord = {
    schema: SUBSTRATE_PROFILE_SCHEMA,
    prismId: identity.prismId,
    peerId: identity.serviceInstanceId,
    kind: 'human',
    substrates: ['web-push', 'ipns-v2'],
    transports: ['https-443'],
    inboundReach: 'push',
    hpkePublicKey: hpke.x!,
    ipnsMailbox: keypair.ipnsName,
    publicKeyJwk: identity.publicKeyJwk,
    updatedAt: new Date(0).toISOString(),
  };
  const prefix = 'recovery-' + keypair.ipnsName.slice(-10);
  const read = ['https://read-a-' + prefix + '.test', 'https://read-b-' + prefix + '.test'];
  const write = 'https://write-' + prefix + '.test';
  const network = new Map<string, Uint8Array>(),
    views = new Map<string, Uint8Array | number>();
  const puts: { name: string; bytes: Uint8Array }[] = [];
  let deny = true;
  let now = Date.now();
  let beforeRead: (() => Promise<void>) | undefined;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)),
      name = url.pathname.split('/').at(-1)!;
    if (init?.method === 'PUT') {
      const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
      puts.push({ name, bytes });
      if (deny) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
      network.set(name, bytes);
      return new Response(null, { status: 200 });
    }
    if (beforeRead) {
      const cb = beforeRead;
      beforeRead = undefined;
      await cb();
    }
    const data = views.get(url.origin) ?? network.get(name) ?? 404;
    return typeof data === 'number'
      ? new Response(null, { status: data })
      : new Response(data.slice(), { headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' } });
  };
  const store = new MemoryMailboxReservationStore(prefix);
  function mailbox(reservations = store) {
    return new VerdantIpnsMailboxClient({
      initialState: { schema: 'verdant/ipns-mailbox-state/1', sequence: 0, keypair },
      routingUrl: write,
      readGateways: read.map((url) => ({ url, kind: 'delegated-routing' })),
      writeRoutes: [write],
      reservationStore: reservations,
      nowMsFn: () => now,
      putMaxAttempts: 1,
      fetchImpl,
    });
  }
  function app(label?: string, storeOverride = store) {
    const client = new VerdantStitchSyncClient({ reservationStore: storeOverride, fetchImpl });
    Object.assign(client, {
      identity,
      bootedRoot: {
        prismId: identity.prismId,
        keys: { hpke },
        mailboxKeypair: keypair,
        linked: [identity.prismId],
      },
      ipnsMailbox: mailbox(storeOverride),
      activeConfig: label ? { handle: label } : null,
    });
    return client;
  }
  const payload = (p = profile) => ({
    destinationKeyId: identity.prismId,
    payloadKind: 'catalog-pin' as const,
    payload: { relayPayload: { type: SUBSTRATE_PROFILE_SCHEMA, profile: p } },
  });
  const failedLegacy = async (extra: Record<string, unknown> = {}) => {
    const result = await mailbox().publishWithMailboxReservation(identity, { ...payload(), ...extra });
    assert.equal(result.ok, false);
    const res = (await store.loadReservation(keypair.ipnsName))!;
    assert.equal(res.state, 'prepared');
    assert.ok(res.candidateRecordBase64);
    return res;
  };
  return {
    identity,
    keypair,
    profile,
    read,
    write,
    network,
    views,
    puts,
    store,
    prefix,
    app,
    mailbox,
    payload,
    failedLegacy,
    permit: () => {
      deny = false;
      now += 300000;
      clearGatewayCooldown(write);
    },
    beforeRead: (fn: () => Promise<void>) => {
      beforeRead = fn;
    },
  };
}
test('ordinary browser profile adopts an externally published legacy 429 and a fresh browser recognizes it without a duplicate PUT', async () => {
  const f = await fixture(),
    r = await f.failedLegacy(),
    before = f.puts.length,
    raw = Buffer.from(r.candidateRecordBase64!, 'base64');
  assert.ok(r.eventId.startsWith('evt-'));
  assert.equal(r.outcomeUnknown, false);
  f.network.set(f.keypair.ipnsName, raw);
  assert.equal(await f.app().publishOwnProfile(), true);
  assert.equal(await f.store.loadReservation(r.mailboxId), null);
  const cp = (await f.store.loadCheckpoint(r.mailboxId))!;
  assert.deepEqual(
    [cp.sequence, cp.envelopeId, cp.digest, cp.fenceToken],
    [1, r.envelopeId, r.envelopeDigest, r.fenceToken],
  );
  assert.equal(await f.app().publishOwnProfile(), true);
  assert.equal(f.puts.length, before);
  f.permit();
  assert.equal(await f.app('renamed').publishOwnProfile(), true);
  const updated = (await f.store.loadCheckpoint(r.mailboxId))!;
  assert.equal(updated.sequence, 2);
  assert.equal(JSON.parse(updated.envelopeJson).payload.relayPayload.profile.label, 'renamed');
});
test('a new-format retry with a changed profile finishes the original exact bytes before publishing changed fields', async () => {
  const f = await fixture();
  assert.equal(await f.app().publishOwnProfile(), false);
  const original = (await f.store.loadReservation(f.keypair.ipnsName))!;
  assert.ok(original.eventId.startsWith('profile-'));
  f.permit();
  assert.equal(await f.app('new-name').publishOwnProfile(), true);
  const heads = f.puts.filter((row) => row.name === f.keypair.ipnsName);
  assert.equal(heads.length, 3);
  assert.deepEqual(heads[0].bytes, heads[1].bytes);
  assert.notDeepEqual(heads[1].bytes, heads[2].bytes);
  assert.equal((await f.store.loadCheckpoint(f.keypair.ipnsName))?.sequence, 2);
});
test('wrong record bytes, an incompatible live value, a foreign signer, a fork and incomplete evidence preserve the old reservation', async () => {
  const f = await fixture(),
    r = await f.failedLegacy(),
    original = Buffer.from(r.candidateRecordBase64!, 'base64');
  const other = await f
    .mailbox()
    .prepareEnvelopeBundle(f.identity, f.payload({ ...f.profile, label: 'different' }));
  const foreignIdentity = await createPrismIdentity({ slug: 'foreign', carrier: 'browser' });
  const foreign = await f.mailbox().prepareEnvelopeBundle(foreignIdentity, f.payload());
  const sameBody = await createSignedIpnsV2Record({
    privateKeyJwk: f.keypair.privateKeyJwk,
    value: '/ipfs/' + encodeIdentityCidV1(new TextEncoder().encode(r.envelopeJson!)),
    sequence: 1,
    validityMs: 7200000,
    v2Only: true,
  });
  for (const [a, b] of [
    [original, sameBody],
    [other.recordBytes, other.recordBytes],
    [foreign.recordBytes, foreign.recordBytes],
    [original, other.recordBytes],
    [new Uint8Array([0, 1]), new Uint8Array([0, 1])],
    [503, 404],
  ] as const) {
    // A same-value, same-sequence but differently signed record on every reader is not the prepared byte string.
    const first = a === original && b === sameBody ? sameBody : a;
    f.views.set(f.read[0], first);
    f.views.set(f.read[1], b);
    const count = f.puts.length;
    assert.equal(await f.app().publishOwnProfile(), false);
    assert.equal(f.puts.length, count);
    assert.deepEqual(await f.store.loadReservation(r.mailboxId), r);
    assert.equal(await f.store.loadCheckpoint(r.mailboxId), null);
  }
});
test('an unrelated reserved audience is retained even if the two gateways report its exact original record', async () => {
  const f = await fixture(),
    r = await f.failedLegacy({ threadId: 'thr-fixture', originalAudience: [f.identity.prismId, 'prism:peer'] });
  f.network.set(f.keypair.ipnsName, Buffer.from(r.candidateRecordBase64!, 'base64'));
  const count = f.puts.length;
  assert.equal(await f.app().publishOwnProfile(), false);
  assert.deepEqual(await f.store.loadReservation(r.mailboxId), r);
  assert.equal(f.puts.length, count);
});
test('a second browser store changing the fence during signed public read prevents a stale commit', async () => {
  const values = new Map<string, string>(),
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => values.set(k, v),
        removeItem: (k: string) => values.delete(k),
      },
    },
  });
  try {
    const f = await fixture(),
      r = await f.failedLegacy(),
      second = new MemoryMailboxReservationStore(f.prefix);
    f.network.set(f.keypair.ipnsName, Buffer.from(r.candidateRecordBase64!, 'base64'));
    f.beforeRead(async () => {
      await second.fenceReservation({
        mailboxId: r.mailboxId,
        eventId: r.eventId,
        writerId: 'another-tab',
        expectedFenceToken: r.fenceToken,
      });
    });
    assert.equal(await f.app().publishOwnProfile(), false);
    assert.equal(await second.loadCheckpoint(r.mailboxId), null);
    assert.ok((await second.loadReservation(r.mailboxId))!.fenceToken > r.fenceToken);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('a newly reserved typed profile interrupted before signing resumes, while a random legacy intent stays owned', async () => {
  const f = await fixture();
  const { updatedAt: _at, ...fields } = f.profile;
  const { blake3Digest, canonicalJson } = await import('./studioGeneratorCatalog');
  const key = 'profile-' + blake3Digest(canonicalJson({ fields, unlinkPrev: false }));
  const r = (
    await f.store.acquireReservation({
      mailboxId: f.keypair.ipnsName,
      eventId: key,
      writerId: 'old-tab',
      destinationKeyId: f.identity.prismId,
    })
  ).reservation;
  f.permit();
  assert.equal(await f.app().publishOwnProfile(), true);
  assert.equal((await f.store.loadCheckpoint(r.mailboxId))?.fenceToken, r.fenceToken);
  const foreign = (
    await f.store.acquireReservation({
      mailboxId: f.keypair.ipnsName,
      eventId: 'evt-random',
      writerId: 'other-operation',
      destinationKeyId: f.identity.prismId,
    })
  ).reservation;
  const count = f.puts.length;
  assert.equal(await f.app().publishOwnProfile(), false);
  assert.equal(f.puts.length, count);
  assert.deepEqual(await f.store.loadReservation(r.mailboxId), foreign);
});
test('a genuine profile change refuses an equal-sequence public fork and retains the prior checkpoint', async () => {
  const f = await fixture();
  f.permit();
  assert.equal(await f.app().publishOwnProfile(), true);
  const cp = await f.store.loadCheckpoint(f.keypair.ipnsName);
  const fork = await f
    .mailbox(new MemoryMailboxReservationStore())
    .prepareEnvelopeBundle(f.identity, f.payload({ ...f.profile, label: 'other' }));
  f.views.set(f.read[1], fork.recordBytes);
  const count = f.puts.length;
  assert.equal(await f.app('renamed').publishOwnProfile(), false);
  assert.equal(f.puts.length, count);
  assert.deepEqual(await f.store.loadCheckpoint(f.keypair.ipnsName), cp);
});
test('normal profile polling avoids a repeat on an unchanged tab and schedules a new label', async () => {
  const f = await fixture();
  f.permit();
  const client = f.app('before');
  assert.equal(await client.publishOwnProfile(), true);
  const roomUser = await createEd25519IpnsKeypair();
  const state = client as unknown as {
    activeConfig: { ipnsPeerMailboxes: string[]; handle: string };
    ipnsMailbox: VerdantIpnsMailboxClient;
    publishingProfile: Promise<boolean> | null;
  };
  state.activeConfig.ipnsPeerMailboxes = [roomUser.ipnsName];
  // Only peer discovery and polling are supplied; normal publication uses the genuine signed mailbox.
  state.ipnsMailbox.pollPeerMailbox = async () => ({
    ipnsName: roomUser.ipnsName,
    headSeq: 1,
    envelopes: [],
    recoveredFromPrev: 0,
    refused: [],
  });
  state.ipnsMailbox.setReadGateways = () => {};
  state.ipnsMailbox.setRoutingUrl = () => {};
  state.ipnsMailbox.setWriteRoutes = () => {};
  const count = f.puts.length;
  await client.pollIpnsMailboxesNow();
  await state.publishingProfile;
  assert.equal(f.puts.length, count);
  state.activeConfig.handle = 'after';
  await client.pollIpnsMailboxesNow();
  await state.publishingProfile;
  const cp = await f.store.loadCheckpoint(f.keypair.ipnsName);
  assert.ok(cp);
  assert.equal(JSON.parse(cp.envelopeJson).payload.relayPayload.profile.label, 'after');
  assert.equal(cp.sequence, 2);
});
