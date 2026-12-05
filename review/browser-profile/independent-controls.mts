import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrismIdentity } from '/Users/casey.allard/verdantmcp/publisher-push/browser-profile-recovery/source/src/engine/stitchKernelCustody.ts';
import { VerdantStitchSyncClient } from '/Users/casey.allard/verdantmcp/publisher-push/browser-profile-recovery/source/src/engine/verdantStitchSync.ts';
import { MemoryMailboxReservationStore, VerdantIpnsMailboxClient } from '/Users/casey.allard/verdantmcp/publisher-push/browser-profile-recovery/source/src/engine/verdantIpnsMailbox.ts';
import { createEd25519IpnsKeypair, createSignedIpnsV2Record, encodeIdentityCidV1 } from '/Users/casey.allard/verdantmcp/publisher-push/browser-profile-recovery/source/src/engine/verdantOpenTransport.ts';
import { SUBSTRATE_PROFILE_SCHEMA, type SubstrateProfileRecord } from '/Users/casey.allard/verdantmcp/publisher-push/browser-profile-recovery/source/src/engine/verdantEncryptedChat.ts';
import { clearGatewayCooldown } from '/Users/casey.allard/verdantmcp/publisher-push/browser-profile-recovery/source/src/engine/verdantGatewayRegistry.ts';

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

test('a matching verified original settles even when a different reader is temporarily unavailable',async()=>{
 const f=await fixture(); const r=await f.failedLegacy(); const before=f.puts.length;
 f.views.set(f.read[0],Buffer.from(r.candidateRecordBase64!,'base64')); f.views.set(f.read[1],503);
 assert.equal(await f.app().publishOwnProfile(),true);
 assert.equal(f.puts.length,before);assert.equal((await f.store.loadCheckpoint(r.mailboxId))?.digest,r.envelopeDigest);
});
test('a competing checkpoint installed during the network read survives and preserves its original reservation',async()=>{
 const f=await fixture();const r=await f.failedLegacy();const before=f.puts.length;
 const competing=await f.mailbox(new MemoryMailboxReservationStore()).prepareEnvelopeBundle(f.identity,f.payload({...f.profile,label:'concurrent'}));
 f.network.set(r.mailboxId,Buffer.from(r.candidateRecordBase64!,'base64'));
 const originalCheckpoint={schema:'verdant/mailbox-checkpoint/1' as const,mailboxId:r.mailboxId,sequence:1,
      fenceToken:r.fenceToken,envelopeId:competing.envelope.id,digest:competing.envelope.digest,envelopeJson:competing.envJson,updatedAt:new Date().toISOString()};
 f.beforeRead(async()=>{await f.store.saveCheckpoint(originalCheckpoint);});
 assert.equal(await f.app().publishOwnProfile(),false);assert.equal(f.puts.length,before);
 assert.deepEqual(await f.store.loadCheckpoint(r.mailboxId),originalCheckpoint);assert.deepEqual(await f.store.loadReservation(r.mailboxId),r);
});
test('a genuine rotated X25519 public key is published after settling the original signed incarnation',async()=>{
 const f=await fixture();const held=await f.failedLegacy();
 f.network.set(held.mailboxId,Buffer.from(held.candidateRecordBase64!,'base64'));
 const rotated=await crypto.subtle.generateKey({name:'X25519'},true,['deriveBits']) as CryptoKeyPair;
 const publicKey=await crypto.subtle.exportKey('jwk',rotated.publicKey);
 const client=f.app();(client as any).bootedRoot.keys.hpke=publicKey;f.permit();
 assert.equal(await client.publishOwnProfile(),true);
 const cp=(await f.store.loadCheckpoint(held.mailboxId))!;assert.equal(cp.sequence,2);
 const profile=JSON.parse(cp.envelopeJson).payload.relayPayload.profile;
 assert.equal(profile.hpkePublicKey,publicKey.x);assert.notEqual(profile.hpkePublicKey,f.profile.hpkePublicKey);
});
