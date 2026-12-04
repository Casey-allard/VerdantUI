import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';
import { cidOf, unb64u } from '../generated/studio/push-engine.mjs';

interface Manifest {
  readonly wrapsManifest?: boolean;
  readonly sha256: string;
  readonly cid: string;
  readonly chunks: readonly string[];
}

describe('verdant_push_send for files of any size', () => {
  it('sends every chunk and a manifest that reassembles to the exact bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pushfile-'));
    try {
      const rt = new VerdantMcpRuntime({ cwd: dir, dataDir: join(dir, 'data') } as never);
      const adapter = (rt as unknown as { getStudioAdapter(): Record<string, unknown> }).getStudioAdapter();
      const sent = new Map<string, Uint8Array>();
      // Every block goes through the generated single-block send; here it lands in a map.
      adapter.handlePushTool = async (_name: string, a: Record<string, unknown>) => {
        const block = unb64u(String(a.blockBase64url));
        const cid = await cidOf(block);
        sent.set(cid, block);
        return { cid, transport: 'accepted', status: 201 };
      };
      const file = new Uint8Array(randomBytes(380_000));
      const res = (await (adapter.sendPushFile as (p: unknown) => Promise<Record<string, unknown>>)({
        peer: 'prism:peer-test',
        bytes: file,
        label: 'forge-service/verdant-vcs.wasm',
      })) as { manifestCid: string; sha256: string; accepted: number; blocks: number; failed: unknown[] };
      assert.equal(res.sha256, createHash('sha256').update(file).digest('hex'));
      assert.equal(res.accepted, res.blocks);
      assert.deepEqual(res.failed, []);

      // Reassemble the way a receiving peer does: follow manifests down to the file's chunks.
      const read = (cid: string): Uint8Array => {
        const b = sent.get(cid);
        assert.ok(b, `block ${cid} was never sent`);
        return b!;
      };
      const join_ = (cids: readonly string[]) => Buffer.concat(cids.map(read));
      let m = JSON.parse(new TextDecoder().decode(read(res.manifestCid))) as Manifest;
      while (m.wrapsManifest) m = JSON.parse(new TextDecoder().decode(join_(m.chunks))) as Manifest;
      const back = join_(m.chunks);
      assert.equal(createHash('sha256').update(back).digest('hex'), m.sha256);
      assert.equal(await cidOf(new Uint8Array(back)), m.cid);
      assert.equal(back.length, file.length);
      for (const block of sent.values()) assert.ok(block.length <= 3993, 'every block fits one push record');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { b64u, encryptPush } from '../generated/studio/push-engine.mjs';
import { ENCRYPTED_CHAT_SCHEMA, sealChatPayload } from './verdantEncryptedChat';
import { DIRECT_PUSH_BLOCK_SCHEMA } from './verdantPushClient';
import { canonicalJson } from './studioGeneratorCatalog';

class FixtureSocket extends EventTarget {
  static created = 0;
  static channels = new Map<string, FixtureSocket>();
  static latest: FixtureSocket;
  readyState = 1;
  onopen?: () => void;
  onmessage?: (ev: MessageEvent) => Promise<void>;
  constructor() { super(); FixtureSocket.created++; FixtureSocket.latest = this; queueMicrotask(() => this.onopen?.()); }
  send(frame: string) {
    const data = JSON.parse(frame);
    if (data.messageType === 'hello') queueMicrotask(() => void this.deliver({messageType: 'hello', uaid: 'test-ua'}));
    if (data.messageType === 'register') {
      FixtureSocket.channels.set(data.channelID, this);
      queueMicrotask(() => void this.deliver({...data, status: 200, pushEndpoint: 'https://example.invalid/push/' + data.channelID}));
    }
  }
  async deliver(frame: object) {
    const ev = new MessageEvent('message', {data: JSON.stringify(frame)});
    this.dispatchEvent(ev);
    await this.onmessage?.(ev);
  }
  close() {}
}

describe('ordinary native peer push reaches the signed room event store', () => {
  for (const mode of ['single', 'chunked', 'reordered-restarted', 'tampered signature', 'wrong room', 'former recipient', 'already archived', 'legacy'] as const) {
    it(mode, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'peer-admission-test-'));
      const originalWs = globalThis.WebSocket;
      Object.defineProperty(globalThis, 'WebSocket', {configurable: true, writable: true, value: FixtureSocket});
      const make = (name: string) => new VerdantMcpRuntime({
        cwd: join(dir, name), dataDir: join(dir, name, 'data'), followedMailboxes: [],
        fetchImpl: async () => { throw Error('no network in fixture'); },
      });
      const sender = make('a');
      let receiver = make('b');
      t.after(() => {
        receiver.getStudioAdapter().stopAutopushListener(); sender.dispose(); receiver.dispose();
        Object.defineProperty(globalThis, 'WebSocket', {configurable: true, writable: true, value: originalWs});
        rmSync(dir, {recursive: true, force: true});
      });
      const [a, b] = await Promise.all([sender.ensureInitialized(), receiver.ensureInitialized()]);
      const threadId = 'thr-0123456789ab';
      const thread = {schema: 'verdant/universal-thread/1', id: threadId, title: 'test', mlsEpoch: 1,
        participants: [a, b].map(id => ({prismId: id.prismId, kind: 'agent'}))};
      for (const n of ['a', 'b']) {
        const folder = join(dir, n, 'data/threads');
        mkdirSync(folder, {recursive: true});
        const membership = n === 'b' && mode === 'former recipient' ? {...thread, participants: thread.participants.slice(0, 1)} : thread;
        writeFileSync(join(folder, threadId + '.json'), JSON.stringify(membership));
      }
      const long = mode === 'chunked' || mode === 'reordered-restarted';
      const ev = await sender.sendThreadEvent({threadId, kind: 'message', body: long ? 'round trip '.repeat(900) : 'round trip'});
      const sealed = await sealChatPayload({threadId, senderPrismId: a.prismId,
        innerPayload: {type: 'verdant/thread-event/1', event: mode === 'tampered signature' ? {...ev, body: ev.body + '!'} : ev},
        recipientHpkeKeys: {[b.prismId]: b64u((await receiver.getStudioAdapter().ensureDerivedPushKeys()).hpkePk)}});
      const envelope = {type: ENCRYPTED_CHAT_SCHEMA, sealedChat: sealed};
      const wire = new TextEncoder().encode(canonicalJson(mode === 'legacy' ? envelope : {
        schema: DIRECT_PUSH_BLOCK_SCHEMA, eventId: 'test-delivery-key', threadId: mode === 'wrong room' ? 'thr-other' : threadId,
        originalAudience: thread.participants.map(p => p.prismId), sealedEnvelope: envelope,
      }));
      const blocks: Uint8Array[] = [];
      sender.getStudioAdapter().handlePushTool = async (_tool: string, args: Record<string, unknown>) => {
        const bytes = unb64u(String(args.blockBase64url)); blocks.push(bytes);
        return {transport: 'accepted', status: 201, cid: await cidOf(bytes)};
      };
      await sender.getStudioAdapter().sendPushFile({peer: b.prismId, bytes: wire});
      assert.equal(blocks.length > 1, long);
      if (mode === 'already archived') {
        for (const block of blocks.splice(0)) await receiver.getStudioAdapter().acceptInboxBlock(block);
      }
      assert.equal((await receiver.getStudioAdapter().startAutopushListener()).connected, true);
      const state = JSON.parse(readFileSync(join(dir, 'b/data/push/autopush-state.json'), 'utf8'));
      let version = 0;
      async function deliver(bytes: Uint8Array) {
        const ciphertext = await encryptPush(unb64u(state.uaPkB64u), unb64u(state.authB64u), bytes);
        await FixtureSocket.latest.deliver({messageType: 'notification', channelID: state.channelId, version: String(++version), data: b64u(ciphertext)});
      }
      if (mode === 'reordered-restarted') {
        await deliver(blocks.pop()!);
        receiver.getStudioAdapter().stopAutopushListener(); receiver.dispose();
        receiver = make('b');
        assert.equal((await receiver.getStudioAdapter().startAutopushListener()).connected, true);
        blocks.reverse();
      }
      for (const block of blocks) await deliver(block);
      for (const block of blocks) await deliver(block);
      const readback = receiver.getStudioAdapter().handleThreadEvent({threadId, eventId: ev.id});
      if (mode === 'tampered signature' || mode === 'wrong room' || mode === 'former recipient') await assert.rejects(readback, /ERR_UNKNOWN_EVENT/);
      else { const result = await readback as { event: { id: string } }; assert.equal(result.event.id, ev.id); }
    });
  }
  it('requires all chunks to be accepted before starting the receipt wait', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'partial-direct-'));
    const runtime = new VerdantMcpRuntime({cwd: dir, dataDir: join(dir, 'data')});
    t.after(() => { runtime.dispose(); rmSync(dir, {recursive: true, force: true}); });
    const peer = 'prism:test-abcdef12';
    const adapter = runtime.getStudioAdapter();
    writeFileSync(join(dir, 'data/push/bindings.json'), JSON.stringify({[peer]: {}}));
    const invoke = (runtime as unknown as {directPeerDeliver(req: object): Promise<{transportAccepted: boolean}>});
    const request = {recipientPrismId: peer, threadId: 'thr-test', idempotencyKey: 'test', originalAudience: [peer], sealedEnvelope: {}};
    adapter.sendPushFile = async () => ({accepted: 2, blocks: 3});
    assert.equal((await invoke.directPeerDeliver(request)).transportAccepted, false);
    adapter.sendPushFile = async () => ({accepted: 3, blocks: 3});
    assert.equal((await invoke.directPeerDeliver(request)).transportAccepted, true);
  });
});

it('restores one enrolled sender-bound listener and hands it to a waiting MCP client', {timeout: 10_000}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'enrolled-native-startup-'));
  const original = globalThis.WebSocket;
  Object.defineProperty(globalThis, 'WebSocket', {configurable: true, writable: true, value: FixtureSocket});
  const make = (name: string) => new VerdantMcpRuntime({cwd: join(dir, name), dataDir: join(dir, name, 'data'), followedMailboxes: []});
  const setup = make('saved'), fresh = make('fresh'), peer = make('peer');
  const owner = make('saved'), follower = make('saved');
  t.after(() => {
    for (const r of [follower, owner, peer, fresh, setup]) r.dispose();
    Object.defineProperty(globalThis, 'WebSocket', {configurable: true, writable: true, value: original});
    rmSync(dir, {recursive: true, force: true});
  });
  const initialize = (r: VerdantMcpRuntime) => r.handleJsonRpc({jsonrpc: '2.0', id: 1, method: 'initialize'});
  const connected = async (r: VerdantMcpRuntime) => {
    const limit = Date.now() + 2500;
    while (!r.getStudioAdapter().getAutopushStatus().connected && Date.now() < limit)
      await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(r.getStudioAdapter().getAutopushStatus().connected, true);
  };
  const before = FixtureSocket.created;
  await initialize(fresh);
  assert.equal(FixtureSocket.created, before, 'fresh initialization starts zero external sockets');
  const p = await peer.getStudioAdapter().handlePushTool('verdant_push_profile', {}) as {prismId:string; hpkePublicKey: string; vapidPublicKey:string};
  await setup.getStudioAdapter().startAutopushListener();
  await setup.getStudioAdapter().createSealedOfferForPeer({peer:p.prismId,peerHpkePublicKey:p.hpkePublicKey,senderVapidPublicKey:p.vapidPublicKey});
  setup.dispose();
  const enrolledAt = FixtureSocket.created;
  await initialize(owner); await connected(owner);
  await initialize(follower);
  const second = await follower.getStudioAdapter().startAutopushListener();
  assert.equal('otherLocalOwner' in second && second.otherLocalOwner, true);
  assert.equal(FixtureSocket.created, enrolledAt + 1);
  owner.dispose();
  await connected(follower);
  assert.equal(FixtureSocket.created, enrolledAt + 2, 'one waiting process takes ownership after EOF');
});

it('returns the exact signed admission receipt over an enrolled reverse route', {timeout: 10_000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'peer-signed-receipt-'));
  const saved = globalThis.WebSocket;
  Object.defineProperty(globalThis, 'WebSocket', {configurable: true, writable: true, value: FixtureSocket});
  type Frame = {messageType: string; channelID: string; version: string; data: string};
  const held: Frame[] = [];
  let delayReverse = true;
  let postings = 0;
  const make = (name: string) => new VerdantMcpRuntime({
    cwd: join(dir, name), dataDir: join(dir, name, 'data'), followedMailboxes: [], putMaxAttempts: 1,
    delegatedRoutingUrl: 'https://mailbox.invalid/routing',
    fetchImpl: async (url, options) => {
      const u = new URL(String(url));
      if (u.origin !== 'https://example.invalid') return new Response('offline', {status: 503});
      assert.match(new Headers(options?.headers).get('authorization') ?? '', /^vapid /);
      const channelID = u.pathname.split('/').pop()!;
      const frame = {messageType: 'notification', channelID, version: String(++postings),
        data: b64u(new Uint8Array(await new Response(options!.body).arrayBuffer()))};
      if (name === 'b' && delayReverse) held.push(frame);
      else await FixtureSocket.channels.get(channelID)!.deliver(frame);
      return new Response('', {status: 201});
    },
  });
  const A = make('a'), B = make('b');
  t.after(() => {
    for (const runtime of [A,B]) runtime.dispose();
    Object.defineProperty(globalThis, 'WebSocket', {configurable: true, writable: true, value: saved});
    rmSync(dir, {force: true, recursive: true});
  });
  const profiles = await Promise.all([A,B].map(async runtime => {
    const adapter = runtime.getStudioAdapter();
    await adapter.startAutopushListener();
    return await adapter.handlePushTool('verdant_push_profile', {}) as import('./verdantEncryptedChat').SubstrateProfileRecord;
  }));
  const threadId = 'thr-ab0123456789';
  const room = {id: threadId, schema: 'verdant/universal-thread/1', title: 'fixture', mlsEpoch: 1,
    participants: profiles.map(p => ({prismId: p.prismId, kind: 'agent'}))};
  for (const [index, sender, receiver] of [[0,A,B],[1,B,A]] as const) {
    const path = join(dir,index ? 'b':'a','data','threads');
    mkdirSync(path, {recursive:true}); writeFileSync(join(path,threadId+'.json'), JSON.stringify(room));
    const dest = profiles[1-index]!, from = profiles[index]!;
    sender.getStudioAdapter().storePeerProfile(dest);
    receiver.getStudioAdapter().storePeerProfile(from);
    const offer = await receiver.getStudioAdapter().createSealedOfferForPeer({peer:from.prismId,senderVapidPublicKey:from.vapidPublicKey});
    await sender.getStudioAdapter().handlePushTool('verdant_push_register',{peer:dest.prismId, enc:offer.enc, ct:offer.ct});
  }
  const ev = await A.sendThreadEvent({threadId, kind: 'message', body: 'withhold my receipt'});
  const [entry] = A.getOutboxEntries();
  assert(entry && entry.pendingRecipients.includes(profiles[1]!.prismId));
  assert.equal(held.length, 1, 'carrier HTTP 201 without delivering receipt keeps the original sender pending');
  await B.getStudioAdapter().handleThreadEvent({threadId,eventId:ev.id});
  const {readdirSync} = await import('node:fs');
  const issuedDir = join(dir,'b/data/push/direct-receipts');
  const issued = JSON.parse(readFileSync(join(issuedDir, readdirSync(issuedDir)[0]!), 'utf8')).receipt;
  assert.equal(issued.eventId,entry.idempotencyKey);
  assert.equal(issued.sealedHash, createHash('sha256').update(canonicalJson({type: ENCRYPTED_CHAT_SCHEMA, sealedChat:entry.sealedChat})).digest('hex'));
  delayReverse = false;
  for (const altered of [{...issued,sealedHash:'f'.repeat(64)}, {...issued,signatureHex:'0'.repeat(128)},
                          {...issued,publicKeyJwk:profiles[0]!.publicKeyJwk}, {...issued,eventId:ev.id}]) {
    await B.getStudioAdapter().sendPushFile({peer:profiles[0]!.prismId,bytes:new TextEncoder().encode(JSON.stringify(altered))});
    assert(A.getOutboxEntries()[0]!.pendingRecipients.includes(profiles[1]!.prismId));
  }
  const frame = held[0]!;
  await FixtureSocket.channels.get(frame.channelID)!.deliver(frame);
  await FixtureSocket.channels.get(frame.channelID)!.deliver(frame);
  const claim = await A.getDirectClaimStore().loadClaim(entry.idempotencyKey, profiles[1]!.prismId);
  assert.deepEqual(claim?.verifiedReceipt, issued);
  // Restore an in-flight writer's stale snapshot from before the receipt was admitted.
  writeFileSync(join(dir,'a/data/durable-outbox.json'), JSON.stringify([entry]));
  assert.deepEqual(A.getOutboxEntries()[0]?.pendingRecipients ?? [], []);
  const reply = await B.sendThreadEvent({threadId,kind:'message',body:'multi-block reply '.repeat(500)});
  await A.getStudioAdapter().handleThreadEvent({threadId,eventId:reply.id});
  const issuedB = join(dir,'a/data/push/direct-receipts');
  const reverse = JSON.parse(readFileSync(join(issuedB, readdirSync(issuedB)[0]!), 'utf8')).receipt;
  assert.deepEqual((await B.getDirectClaimStore().loadClaim(reverse.eventId,profiles[0]!.prismId))?.verifiedReceipt, reverse);
});
