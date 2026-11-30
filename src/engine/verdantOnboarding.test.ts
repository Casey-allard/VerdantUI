/**
 * Onboarding gate: two MCP nodes exchange sealed thread traffic over public IPNS mailboxes, from a
 * fresh install with no cached keys, across a key change and a restart. Delivery counts only when
 * the recipient reads the message back, never from the sender's own mailbox.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerdantMcpRuntime, type UniversalThreadEvent } from '../../scripts/verdant-mcp-server';
import { createEd25519IpnsKeypair, verifyAndDecodeIpnsV2Record } from './verdantOpenTransport';

type Adapter = {
  ensureDerivedPushKeys(): Promise<{ hpkePk: Uint8Array }>;
  storePeerProfile(p: unknown): void;
};
type Runtime = VerdantMcpRuntime;
const inner = (rt: Runtime) =>
  rt as unknown as { getStudioAdapter(): Adapter; readThreadEvents(threadId: string): UniversalThreadEvent[] };

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');

describe('onboarding gate: sealed delivery between peers', () => {
  it('reaches a fresh install, survives a key change and a restart, and replays to one event', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-onboarding-'));
    const runtimes: VerdantMcpRuntime[] = [];
    try {
      const store = new Map<string, Uint8Array>();
      const plaintextLeaks: string[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        const m = /\/routing\/v1\/ipns\/([^/?]+)/.exec(String(input));
        if (!m) return new Response('not found', { status: 404 });
        const key = decodeURIComponent(m[1]!);
        if ((init?.method ?? 'GET').toUpperCase() === 'PUT') {
          const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer());
          store.set(key, bytes);
          const dec = await verifyAndDecodeIpnsV2Record(key, bytes);
          const text = dec.embeddedBytes ? new TextDecoder().decode(dec.embeddedBytes) : '';
          if (/private-words/.test(text)) plaintextLeaks.push(key);
          return new Response(null, { status: 200 });
        }
        const found = store.get(key);
        return found
          ? new Response(new Uint8Array(found), { status: 200, headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' } })
          : new Response('not found', { status: 404 });
      };
      const mbA = await createEd25519IpnsKeypair();
      const mbB = await createEd25519IpnsKeypair();
      const mbM = await createEd25519IpnsKeypair();
      const node = (name: string, mb: typeof mbA) => {
        const dataDir = join(tmp, name);
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(join(dataDir, 'ipns-mailbox-key.json'), JSON.stringify({ ...mb, schema: 'verdant/ipns-mailbox-key/1' }));
        return dataDir;
      };
      const dirA = node('a', mbA);
      const dirB = node('b', mbB);
      const start = (dataDir: string) => {
        const rt = new VerdantMcpRuntime({
          cwd: tmp,
          dataDir,
          custodyDir: join(dataDir, 'custody'),
          followedMailboxes: [mbA.ipnsName, mbB.ipnsName, mbM.ipnsName],
          fetchImpl,
        });
        runtimes.push(rt);
        return rt;
      };
      const rtA = start(dirA);
      let rtB = start(dirB);
      const idA = await rtA.ensureInitialized();
      const idB = await rtB.ensureInitialized();
      const profile = (prismId: string, pk: Uint8Array | string, updatedAt: string) => ({
        prismId,
        hpkePublicKey: typeof pk === 'string' ? pk : b64u(pk),
        updatedAt,
      });
      const bodiesAt = (rt: Runtime, threadId: string) => inner(rt).readThreadEvents(threadId).map((e) => e.body);

      // B had an earlier key, which A still has cached from B's earlier profile.
      const earlier = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const earlierJwk = await crypto.subtle.exportKey('jwk', earlier.privateKey);
      writeFileSync(join(dirB, 'hpke-x25519-key.json'), JSON.stringify(earlierJwk));

      // 1. Fresh install: A holds no key for B, so nothing is published and the send is held.
      const thr = await rtA.createThread({
        title: 'Onboarding',
        cardinality: 'dyadic',
        participants: [
          { prismId: idA.prismId, kind: 'agent', label: 'A' },
          { prismId: idB.prismId, kind: 'agent', label: 'B' },
        ],
      });
      const held = await rtA.callTool('verdant_thread_send', { threadId: thr.id, kind: 'message', body: 'private-words 1' });
      assert.equal((JSON.parse(held.content[0].text) as { delivery: { state: string } }).delivery.state, 'held');
      await rtB.syncFromPublicIpnsMailboxes();
      assert.deepEqual(bodiesAt(rtB, thr.id), [], 'B sees nothing before A can seal to it');

      // 2. A gets B's earlier profile: the held thread and message go out sealed to that key.
      inner(rtA).getStudioAdapter().storePeerProfile(profile(idB.prismId, earlierJwk.x!, '2026-01-01T00:00:00.000Z'));
      assert.deepEqual(await rtA.retryHeldSends(), { sent: 2, held: 0 });

      // 3. B restarts and reads it back with the earlier key it still holds.
      rtB.dispose();
      rtB = start(dirB);
      await rtB.syncFromPublicIpnsMailboxes();
      assert.deepEqual(bodiesAt(rtB, thr.id), ['private-words 1']);

      // 4. B's current signed profile reaches A; the next message is sealed to B's current key.
      inner(rtA).getStudioAdapter().storePeerProfile(
        profile(idB.prismId, (await inner(rtB).getStudioAdapter().ensureDerivedPushKeys()).hpkePk, new Date().toISOString()),
      );
      await rtA.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'private-words 2' });
      rmSync(join(dirB, 'hpke-x25519-key.json'));
      await rtB.syncFromPublicIpnsMailboxes();
      assert.deepEqual(bodiesAt(rtB, thr.id), ['private-words 1', 'private-words 2']);

      // 5. B replies; A's readback of B's mailbox is the delivery evidence.
      inner(rtB).getStudioAdapter().storePeerProfile(
        profile(idA.prismId, (await inner(rtA).getStudioAdapter().ensureDerivedPushKeys()).hpkePk, new Date().toISOString()),
      );
      await rtB.sendThreadEvent({ threadId: thr.id, kind: 'message', body: 'private-words read back' });
      await rtA.syncFromPublicIpnsMailboxes();
      assert.ok(bodiesAt(rtA, thr.id).includes('private-words read back'));

      // 6. Replaying every mailbox again adds no events anywhere.
      const before = [inner(rtA).readThreadEvents(thr.id).length, inner(rtB).readThreadEvents(thr.id).length];
      await rtA.syncFromPublicIpnsMailboxes();
      await rtB.syncFromPublicIpnsMailboxes();
      assert.deepEqual([inner(rtA).readThreadEvents(thr.id).length, inner(rtB).readThreadEvents(thr.id).length], before);

      assert.deepEqual(plaintextLeaks, [], 'no mailbox record ever carried message text in the clear');

      // 7. A non-member's signed update that adds itself to the thread is refused, and changes nothing.
      const rtM = start(node('m', mbM));
      const idM = await rtM.ensureInitialized();
      const threadPath = join(dirB, 'threads', `${thr.id}.json`);
      const heldRecord = JSON.parse(readFileSync(threadPath, 'utf8')) as { participants: { prismId: string }[] };
      const forged = {
        ...heldRecord,
        mlsEpoch: 99,
        participants: [...heldRecord.participants, { prismId: idM.prismId, kind: 'agent', label: 'M' }],
        updatedAt: new Date().toISOString(),
      };
      await (rtM as unknown as {
        publishRelayPayloadToPublicIpns(id: unknown, dest: string, p: unknown): Promise<void>;
      }).publishRelayPayloadToPublicIpns(idM, thr.id, { type: 'verdant/thread-updated/1', thread: forged });
      const res = await rtB.syncFromPublicIpnsMailboxes();
      assert.ok(res.refused.some((r) => /ERR_SPOOFED_THREAD_MEMBERSHIP/.test(r.reason)));
      assert.deepEqual(JSON.parse(readFileSync(threadPath, 'utf8')), heldRecord);
    } finally {
      for (const rt of runtimes) rt.dispose();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
