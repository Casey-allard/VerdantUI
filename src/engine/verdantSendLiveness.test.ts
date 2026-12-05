/**
 * Release gate `send-liveness` (Alex, 2026-11-30 22:39Z: "this cant happen again").
 *
 * A person's messages and grants must always leave their device, sealed, whatever the key state of
 * the other members: retired identities, members who never answer, missing profiles, or a missing
 * key of this device itself. Nothing may leave in the clear. A release that fails this cannot ship
 * (scripts/mirror-publish.ts MIRROR_LOCAL_GATES).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { VerdantStitchSyncClient } from './verdantStitchSync';
import { heldDraftDeliveryStatus } from '../components/HeldDraftsNotice';

const kp = async () => {
  const k = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
  return Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64url');
};

async function rig(opts: { ownKey: boolean; members: readonly string[]; keyed: readonly string[] }) {
  const client = new VerdantStitchSyncClient();
  const published: Array<{ payloadKind: string; payload: unknown }> = [];
  const c = client as unknown as {
    bootedRoot: unknown;
    ipnsMailbox: unknown;
    threadsMap: Map<string, unknown>;
    peerProfilesMap: Map<string, unknown>;
    publishToTransports(cfg: unknown, id: unknown, payload: unknown): Promise<{ ok: boolean; error?: string }>;
  };
  c.bootedRoot = { keys: opts.ownKey ? { hpke: { x: await kp() } } : {} };
  c.ipnsMailbox = { publishEnvelope: async (_id: unknown, env: { payloadKind: string; payload: unknown }) => void published.push(env) };
  c.threadsMap.set('thr-live', { id: 'thr-live', participants: [{ prismId: 'prism:owner' }, ...opts.members.map((prismId) => ({ prismId }))] });
  for (const pid of opts.keyed) c.peerProfilesMap.set(pid, { prismId: pid, hpkePublicKey: await kp() });
  const send = (payload: unknown) => c.publishToTransports(null, { prismId: 'prism:owner' }, payload);
  return { client, c, published, send };
}

const message = { type: 'verdant/thread-event/1', event: { threadId: 'thr-live', kind: 'message', body: 'secret words' } };
const grant = {
  type: 'verdant/thread-event/1',
  event: { threadId: 'thr-live', kind: 'approval', body: 'Approved', data: { proposalDigest: 'verdantui-vX@abc', decision: 'grant' } },
};

function assertSentSealed(res: { ok: boolean; error?: string }, published: ReadonlyArray<{ payloadKind: string; payload: unknown }>, n: number) {
  assert.equal(res.ok, true, res.error);
  assert.equal(published.length, n);
  for (const p of published) {
    assert.equal(p.payloadKind, 'mls-ciphertext');
    assert.doesNotMatch(JSON.stringify(p.payload), /secret words|proposalDigest/);
  }
}

describe('send-liveness gate: no member or key state can hold a message or a grant', () => {
  it('keeps an admitted send with every key queued while publication is pending', async () => {
    const r = await rig({ ownKey: true, members: ['prism:peer'], keyed: ['prism:peer'] });
    r.c.ipnsMailbox = { publishEnvelope: async () => { throw new Error('gateway unavailable'); } };
    await r.send(message);
    const draft = r.client.getSnapshot().heldDrafts[0]!;
    const nameOf = () => 'Peer';
    assert.equal(draft.threadAvailable, true);
    assert.deepEqual(draft.waitingFor, []);
    assert.equal(draft.needsReview, false);
    assert.equal(heldDraftDeliveryStatus(draft, nameOf), 'Queued for delivery.');
    assert.match(heldDraftDeliveryStatus({ ...draft, publicationState: 'unknown' }, nameOf), /Checking whether/);
    assert.match(heldDraftDeliveryStatus({ ...draft, publicationState: 'committed' }, nameOf), /Published/);
    assert.match(heldDraftDeliveryStatus({ ...draft, waitingFor: ['prism:peer'] }, nameOf), /current key from Peer/);
    assert.match(heldDraftDeliveryStatus({ ...draft, needsReview: true, waitingFor: ['prism:peer'] }, nameOf), /members changed/);
    assert.match(heldDraftDeliveryStatus({ ...draft, threadAvailable: false }, nameOf), /receive the conversation/);
    assert.equal(heldDraftDeliveryStatus({ ...draft, threadAvailable: undefined }, nameOf), 'Queued for delivery.');
  });

  it('a retired identity and a member who never answers do not hold a message or a grant', async () => {
    const r = await rig({ ownKey: true, members: ['prism:agent-retired', 'prism:never-answers', 'prism:current'], keyed: ['prism:current'] });
    assertSentSealed(await r.send(message), r.published, 1);
    assertSentSealed(await r.send(grant), r.published, 2);
  });

  it('no other member has a key: still sent, sealed to this device', async () => {
    const r = await rig({ ownKey: true, members: ['prism:a', 'prism:b'], keyed: [] });
    assertSentSealed(await r.send(grant), r.published, 1);
  });

  it("this device's own key is missing: still sent, sealed to the members it has keys for", async () => {
    const r = await rig({ ownKey: false, members: ['prism:current', 'prism:retired'], keyed: ['prism:current'] });
    assertSentSealed(await r.send(grant), r.published, 1);
  });

  it('fifty unreachable members do not hold a grant', async () => {
    const many = Array.from({ length: 50 }, (_, i) => `prism:gone-${i}`);
    const r = await rig({ ownKey: true, members: [...many, 'prism:current'], keyed: ['prism:current'] });
    assertSentSealed(await r.send(grant), r.published, 1);
  });

  it('a membership change that adds or removes an unreachable member is not held', async () => {
    const r = await rig({ ownKey: true, members: ['prism:current'], keyed: ['prism:current'] });
    const add = { type: 'verdant/thread-updated/1', thread: { id: 'thr-live', participants: [{ prismId: 'prism:owner' }, { prismId: 'prism:current' }, { prismId: 'prism:no-key' }] } };
    assert.equal((await r.send(add)).ok, true);
    const remove = { type: 'verdant/thread-updated/1', thread: { id: 'thr-live', participants: [{ prismId: 'prism:owner' }, { prismId: 'prism:current' }] } };
    assert.equal((await r.send(remove)).ok, true);
    for (const p of r.published) assert.equal(p.payloadKind, 'mls-ciphertext');
  });

  it('members without keys are reached later, sealed, once their key arrives', async () => {
    const r = await rig({ ownKey: true, members: ['prism:late'], keyed: [] });
    assertSentSealed(await r.send(grant), r.published, 1);
    assert.equal(r.client.getSnapshot().heldDrafts[0]?.sentToOthers, true);
    r.c.peerProfilesMap.set('prism:late', { prismId: 'prism:late', hpkePublicKey: await kp() });
    await (r.client as unknown as { retryHeldThreadPayloads(): Promise<void> }).retryHeldThreadPayloads();
    assertSentSealed({ ok: true }, r.published, 2);
    assert.equal(r.client.getSnapshot().heldDrafts.length, 0);
  });
});

describe('send-liveness gate: a lost profile never stops following a member', () => {
  it('follows a member from the roster mailbox hint when their profile is missing', () => {
    const client = new VerdantStitchSyncClient();
    const c = client as unknown as {
      identity: { prismId: string };
      threadsMap: Map<string, unknown>;
      memberMailboxes(): string[];
    };
    const hint = 'k51qzi5uqu5dmag1xnnr4gpjd1088o4ykdbah59o3pk8jxzz5j6tznokuzkiun';
    c.identity = { prismId: 'prism:owner' };
    c.threadsMap.set('thr-live', {
      id: 'thr-live',
      participants: [{ prismId: 'prism:owner' }, { prismId: 'prism:helper', ipnsMailbox: hint }, { prismId: 'prism:bad', ipnsMailbox: 'https://evil' }],
    });
    assert.deepEqual(c.memberMailboxes(), [hint]);
  });

  it('roster records it sends carry the mailbox hints it knows', () => {
    const client = new VerdantStitchSyncClient();
    const c = client as unknown as {
      peerProfilesMap: Map<string, unknown>;
      withMailboxHints(p: readonly { prismId: string; kind: string }[]): Array<{ prismId: string; ipnsMailbox?: string }>;
    };
    const mb = 'k51qzi5uqu5dj3cf3co8cndiq8mokhff75wxchazj12i98vlqt0rpn7tifkhho';
    c.peerProfilesMap.set('prism:helper', { prismId: 'prism:helper', ipnsMailbox: mb });
    const out = c.withMailboxHints([{ prismId: 'prism:owner', kind: 'human' }, { prismId: 'prism:helper', kind: 'agent' }]);
    assert.equal(out[1]!.ipnsMailbox, mb);
    assert.equal(out[0]!.ipnsMailbox, undefined);
  });
});

describe('receive-liveness gate: a person keeps seeing every member after a lost profile or a reload', () => {
  const mb = 'k51qzi5uqu5dmag1xnnr4gpjd1088o4ykdbah59o3pk8jxzz5j6tznokuzkiun';
  async function withStorage<T>(fn: () => Promise<T>): Promise<T> {
    const store = new Map<string, string>();
    const g = globalThis as { localStorage?: unknown };
    const prev = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      return await fn();
    } finally {
      g.localStorage = prev;
    }
  }

  it('a member followed once is still followed after their profile is lost and the tab reloads', async () => {
    await withStorage(async () => {
      const first = new VerdantStitchSyncClient();
      await first.ingestRelayMessage({
        type: 'verdant/substrate-profile/1',
        profile: { prismId: 'prism:helper', ipnsMailbox: mb, hpkePublicKey: await kp(), updatedAt: '2026-11-30T00:00:00Z' },
      } as never);
      // A new client (a reload) whose profile store is empty: it still follows the helper.
      const reloaded = new VerdantStitchSyncClient();
      const c = reloaded as unknown as { identity: { prismId: string }; threadsMap: Map<string, unknown>; memberMailboxes(): string[] };
      c.identity = { prismId: 'prism:owner' };
      c.threadsMap.set('thr-live', { id: 'thr-live', participants: [{ prismId: 'prism:owner' }, { prismId: 'prism:helper' }] });
      assert.deepEqual(c.memberMailboxes(), [mb]);
    });
  });

  it('a signed contact invite carries the mailbox, so a lost member can be followed again', async () => {
    const { createPrismIdentity } = await import('./stitchKernelCustody');
    const { createContactInviteCard, verifyContactInviteCard } = await import('./verdantAccessControl');
    const identity = await createPrismIdentity({ slug: 'helper', carrier: 'local' });
    const card = await createContactInviteCard(identity, { displayName: 'Helper', kind: 'agent', ipnsMailbox: mb });
    const v = await verifyContactInviteCard(JSON.parse(JSON.stringify(card)));
    assert.equal(v.ok, true);
    assert.equal(v.ok && v.card.ipnsMailbox, mb);
    const forged = await verifyContactInviteCard({ ...card, ipnsMailbox: 'k51qzi5uqu5dj3cf3co8cndiq8mokhff75wxchazj12i98vlqt0rpn7tifkhho' });
    assert.equal(forged.ok, false, 'a changed mailbox breaks the signature');
  });
});

describe('receive-liveness gate: a payload part that cannot be read yet is never lost', () => {
  async function partRig() {
    const store = new Map<string, Uint8Array>();
    const failing = new Set<string>();
    let corsPoisoned = false;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const name = decodeURIComponent(url.pathname.slice('/routing/v1/ipns/'.length));
      if (init?.method === 'PUT') {
        store.set(name, new Uint8Array(init.body as ArrayBuffer));
        return new Response(null, { status: 200 });
      }
      if (failing.has(name)) return new Response('not found', { status: 404 });
      // A shared cache holding the plain read URL without Access-Control-Allow-Origin: the browser sees a TypeError.
      if (corsPoisoned && !url.searchParams.has('r') && !url.searchParams.has('w')) throw new TypeError('Failed to fetch');
      const rec = store.get(name);
      return rec ? new Response(rec.slice(), { status: 200 }) : new Response('not found', { status: 404 });
    };
    const { createPrismIdentity } = await import('./stitchKernelCustody');
    const { VerdantIpnsMailboxClient } = await import('./verdantIpnsMailbox');
    const id = await createPrismIdentity({ slug: 'codex', carrier: 'browser' });
    const routingUrl = 'https://delegated-ipfs.dev';
    const writer = new VerdantIpnsMailboxClient({ routingUrl, fetchImpl });
    const publish = async (n: number) => {
      const pub = await writer.publishEnvelope(id, {
        destinationKeyId: 'thr-live',
        payload: { relayPayload: { type: 'verdant/encrypted-chat/1', n, sealedChat: String(n).repeat(9_000) } },
      });
      const ref = (pub.envelope.payload as { relayPayloadRef?: { parts: Array<{ ipns: string }> } }).relayPayloadRef;
      return { pub, parts: ref ? ref.parts.map((p) => p.ipns) : [] };
    };
    const newReader = () => new VerdantIpnsMailboxClient({ routingUrl, fetchImpl });
    const pollOnce = async (reader: InstanceType<typeof VerdantIpnsMailboxClient>, mailbox: string) => {
      const got: number[] = [];
      const res = await reader.pollPeerMailbox(mailbox);
      for (const env of res.envelopes) {
        const rp = await reader.resolveRelayPayloadOrKeep<{ n: number }>(env);
        if (rp) got.push(rp.n);
      }
      for (const r of await reader.retryUnresolvedRelayPayloads<{ n: number }>()) got.push(r.relayPayload.n);
      return got;
    };
    return { failing, setCors: (v: boolean) => (corsPoisoned = v), publish, newReader, pollOnce };
  }

  it('a transient part failure at an unchanged head is delivered once the part reads, exactly once', async () => {
    const r = await partRig();
    const a = await r.publish(1);
    assert.ok(a.parts.length > 0);
    r.failing.add(a.parts[0]);
    const reader = r.newReader();
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), []);
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), []);
    r.failing.clear();
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), [1]);
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), []);
  });

  it('a newer head does not bury an unreadable predecessor; each is ingested exactly once', async () => {
    const r = await partRig();
    const a = await r.publish(1);
    r.failing.add(a.parts[0]);
    const reader = r.newReader();
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), []);
    await r.publish(2);
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), [2]);
    r.failing.clear();
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), [1]);
    assert.deepEqual(await r.pollOnce(reader, a.pub.ipnsName), []);
  });

  it('after a reload the whole mailbox is read again, so an envelope unread before the reload arrives', async () => {
    const r = await partRig();
    const a = await r.publish(1);
    r.failing.add(a.parts[0]);
    assert.deepEqual(await r.pollOnce(r.newReader(), a.pub.ipnsName), []);
    await r.publish(2);
    r.failing.clear();
    const reloaded = r.newReader();
    assert.deepEqual((await r.pollOnce(reloaded, a.pub.ipnsName)).sort(), [1, 2]);
  });

  it('a part cached without Access-Control-Allow-Origin is read under a fresh cache key', async () => {
    const r = await partRig();
    const a = await r.publish(7);
    r.setCors(true);
    assert.deepEqual(await r.pollOnce(r.newReader(), a.pub.ipnsName), [7]);
  });
});

describe('receive-liveness gate: host readers never share a browser cache key', () => {
  it('a host mailbox reader reads heads and parts under the host key', async () => {
    const { VerdantIpnsMailboxClient, resolveRelayPayload } = await import('./verdantIpnsMailbox');
    const { IPNS_READ_VIA_HOST } = await import('./verdantGatewayRegistry');
    const { createPrismIdentity } = await import('./stitchKernelCustody');
    const store = new Map<string, Uint8Array>();
    const reads: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const name = decodeURIComponent(url.pathname.slice('/routing/v1/ipns/'.length));
      if (init?.method === 'PUT') {
        store.set(name, new Uint8Array(init.body as ArrayBuffer));
        return new Response(null, { status: 200 });
      }
      reads.push(url.searchParams.get('via') ?? '');
      const rec = store.get(name);
      return rec ? new Response(rec.slice(), { status: 200 }) : new Response('not found', { status: 404 });
    };
    const id = await createPrismIdentity({ slug: 'codex', carrier: 'browser' });
    const routingUrl = 'https://delegated-ipfs.dev';
    const writer = new VerdantIpnsMailboxClient({ routingUrl, fetchImpl });
    const pub = await writer.publishEnvelope(id, {
      destinationKeyId: 'thr-live',
      payload: { relayPayload: { type: 'verdant/encrypted-chat/1', sealedChat: 'z'.repeat(9_000) } },
    });
    reads.length = 0;
    const host = new VerdantIpnsMailboxClient({ routingUrl, fetchImpl, via: IPNS_READ_VIA_HOST });
    const res = await host.pollPeerMailbox(pub.ipnsName);
    const head = res.envelopes.find((e) => e.digest === pub.envelope.digest);
    assert.ok(head, JSON.stringify(res.refused));
    assert.ok(await host.resolveRelayPayload(head));
    assert.ok(await resolveRelayPayload(pub.envelope, routingUrl, fetchImpl, IPNS_READ_VIA_HOST));
    assert.ok(reads.length > 1);
    assert.deepEqual([...new Set(reads)], [IPNS_READ_VIA_HOST]);
  });

  it('pollIpnsMailboxesNow polls non-revoked remembered contact mailboxes even before a thread exists', async () => {
    const store = new Map<string, string>();
    const g = globalThis as { localStorage?: unknown };
    const prevStorage = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      const contactMb = 'k51qzi5uqu5dk7fqek9yfx6uwbrlq7tklzzy44gi7e1mcj8407cvevogujgunl';
      const revokedMb = 'k51qzi5uqu5dm3jzoyidm4pzoxn3y3qprn57bpd5z42lcfy4gkw6dp9ynkmwjz';
      const { rememberMailbox } = await import('./verdantStitchSync');
      rememberMailbox('prism:owner-5e211a40', contactMb);
      rememberMailbox('prism:revoked-helper', revokedMb);

      const client = new VerdantStitchSyncClient();
      const c = client as unknown as {
        identity: { prismId: string };
        revokedHelpersMap: Map<string, { targetPrismId: string; targetIpnsMailbox?: string }>;
        ipnsMailbox: {
          setReadGateways: () => void;
          getLocalIpnsName: () => string | null;
          pollPeerMailbox: (peer: string) => Promise<{ headSeq: number; envelopes: unknown[] }>;
          retryUnresolvedRelayPayloads: () => Promise<unknown[]>;
        };
      };
      c.identity = { prismId: 'prism:owner-self' };
      c.revokedHelpersMap.set('prism:revoked-helper', {
        targetPrismId: 'prism:revoked-helper',
        targetIpnsMailbox: revokedMb,
      });

      const polledPeers: string[] = [];
      c.ipnsMailbox = {
        setReadGateways: () => {},
        getLocalIpnsName: () => null,
        pollPeerMailbox: async (peer: string) => {
          polledPeers.push(peer);
          return { headSeq: 0, envelopes: [] };
        },
        retryUnresolvedRelayPayloads: async () => [],
      };

      await client.pollIpnsMailboxesNow();
      assert.equal(polledPeers.includes(contactMb), true, 'remembered human contact mailbox must be polled');
      assert.equal(polledPeers.includes(revokedMb), false, 'revoked helper mailbox must remain excluded');
    } finally {
      g.localStorage = prevStorage;
    }
  });
});

describe('composer local commit before publication', () => {
  it('retains two signed originals through a slow publish, restart and an overlapping retry', {timeout:8000}, async () => {
    const {createPrismIdentity} = await import('./stitchKernelCustody');
    const who = await createPrismIdentity({slug:'composer-proof', carrier:'browser'});
    const peer = 'prism:peer';
    const hpke = await kp(), peerKey = await kp();
    const threadId = 'thr-0123456789ab';
    const room = {id:threadId, mlsEpoch:1, participants:[{prismId:who.prismId,kind:'human'},{prismId:peer,kind:'agent'}]};
    let saved: readonly import('./verdantStitchSync').StitchOutboxEntry[] = [];
    const store = {
      load: async () => structuredClone(saved),
      save: async (entries: typeof saved) => { saved=structuredClone(entries); },
    };
    const ready = () => {
      let signal!: () => void;
      const wait = new Promise<void>(r => { signal = r; });
      return {wait, signal};
    };
    const blocked = ready();
    let writes = 0;
    const setup = () => {
      const client = new VerdantStitchSyncClient({outboxStore:store});
      const state = client as unknown as {
        identity:typeof who; bootedRoot:unknown; threadsMap:Map<string,unknown>;
        peerProfilesMap:Map<string,unknown>; ipnsMailbox:unknown;
      };
      state.identity=who; state.bootedRoot={keys:{hpke:{x:hpke}},linked:[who.prismId]};
      state.threadsMap.set(threadId,room); state.peerProfilesMap.set(peer,{hpkePublicKey:peerKey});
      state.ipnsMailbox={publishEnvelope:async () => { writes++; await blocked.wait; throw Error('offline fixture'); }};
      return client;
    };
    const client = setup(), first = ready(), second = ready();
    const send = (text:string, done:() => void) => client.sendEvent({
      threadId, kind:'message', body:text, onDurablyQueued:done,
    });
    const firstSend = send('first',first.signal);
    await first.wait;
    const secondSend = send('second',second.signal);
    await second.wait;
    assert.equal(client.getSnapshot().heldDrafts.length,2);
    assert.deepEqual(saved.map(e=>e.preview),['first','second']);
    for (const e of saved) {
      assert.equal(e.publicationState,'pending');
      assert.equal(e.payload.event?.digest,e.idempotencyKey);
      assert(e.payload.event?.signatureHex);
      assert.deepEqual(Object.keys(e.sealedEnvelope!.sealedChat.recipients).sort(),[who.prismId,peer].sort());
    }
    for (const draft of client.getSnapshot().heldDrafts) {
      assert.equal(draft.deliveryInProgress, true);
      assert.equal(client.cancelHeldDraft(draft.heldId), false);
    }
    const original = saved.map(e=>[e.idempotencyKey, e.payload.event?.signatureHex, JSON.stringify(e.sealedEnvelope)]);
    const recovered = setup();
    assert.equal(await recovered.restoreDurableOutbox(),2);
    assert.deepEqual(recovered.getOutboxEntries().map(e=>[e.idempotencyKey,e.payload.event?.signatureHex,JSON.stringify(e.sealedEnvelope)]),original);
    const retry = client.retryPendingOutbox();
    await retry;
    assert.deepEqual(saved.map(e=>e.preview),['first','second']);
    assert.equal(writes,2);
    blocked.signal();
    assert.equal((await firstSend).ok,false);
    assert.equal((await secondSend).ok,false);
    assert.deepEqual(saved.map(e=>e.idempotencyKey),original.map(row=>row[0]));
    const draft = client.getSnapshot().heldDrafts[0];
    assert.equal(draft.deliveryInProgress, false);
    assert.equal(client.cancelHeldDraft(draft.heldId), true);
  });

  it('retains the draft for the composer when storage refuses or silently drops the new original', async () => {
    const {createPrismIdentity} = await import('./stitchKernelCustody');
    const who = await createPrismIdentity({slug:'storage-proof',carrier:'browser'});
    for (const failure of ['throw','drop','loading']) {
      let writes=0, notified=0;
      const client=new VerdantStitchSyncClient({outboxStore:{
        load:async()=>{ if(failure==='loading')throw Error('unavailable'); return []; },
        save:async()=>{ if(failure==='throw')throw Error('quota'); },
      }});
      const threadId='thr-abcdef123456';
      const state=client as unknown as {identity:typeof who;bootedRoot:unknown;threadsMap:Map<string,unknown>;ipnsMailbox:unknown};
      state.identity=who; state.bootedRoot={keys:{hpke:{x:await kp()}},linked:[who.prismId]};
      state.threadsMap.set(threadId,{id:threadId,mlsEpoch:1,participants:[{prismId:who.prismId,kind:'human'}]});
      state.ipnsMailbox={publishEnvelope:async()=>{writes++;}};
      const result=await client.sendEvent({threadId,kind:'message',body:'unsaved',onDurablyQueued:()=>{notified++;}});
      assert.equal(result.ok,false); assert.equal(writes,0); assert.equal(notified,0);
      assert.equal(client.getOutboxEntries().length,0);
    }
  });
});
