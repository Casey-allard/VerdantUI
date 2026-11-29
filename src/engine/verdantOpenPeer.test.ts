import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { startVerdantOpenPeerServer } from '../../scripts/verdant-open-peer';
import { createPrismIdentity } from './stitchKernelCustody';
import {
  PersistentEnvelopeQueue,
  createSignedEnvelopeV2,
  verifyEnvelopeV2,
  type VerdantEnvelopeV2,
} from './verdantEnvelopeV2';
import {
  appendIpnsMailboxItem,
  deriveIpnsMailboxName,
  fetchDelegatedProviders,
  fetchVerifiedCarFromGateway,
  fetchVerifiedCidBlock,
  publishIpnsRecordDelegated,
  readIpnsMailboxSince,
} from './verdantOpenTransport';

describe('Verdant Open-Protocol Peer Server — Trustless Gateway, Mailbox v2, IPIP-337 & Signed Refusals', () => {
  it('serves verified raw & CAR blocks, handles Envelope v2 ACKs & signed rejects, catches up via ?since=, and stores IPNS records', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-open-peer-test-'));
    const alex = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
    const codex = await createPrismIdentity({ slug: 'codex', carrier: 'local' });
    const outsider = await createPrismIdentity({ slug: 'outsider', carrier: 'browser' });

    const peer = await startVerdantOpenPeerServer({
      dataDir: tmp,
      host: '127.0.0.1',
      port: 0,
      allowedMembers: new Set([alex.prismId, codex.prismId]),
    });

    try {
      // 1. Challenge CID verifies identically over both raw and CARv1 Trustless Gateway endpoints
      const rawChallenge = await fetchVerifiedCidBlock(peer.url, peer.challengeCid);
      assert.equal(new TextDecoder().decode(rawChallenge), peer.challengeText);
      const carBlocks = await fetchVerifiedCarFromGateway(peer.url, peer.challengeCid);
      assert.equal(carBlocks.length, 1);
      assert.equal(new TextDecoder().decode(carBlocks[0].bytes), peer.challengeText);

      // 2. Authorized member posts a persistent Envelope v2 -> stored as CIDv1 block + returns signed ACK
      const queue = new PersistentEnvelopeQueue();
      const env = await createSignedEnvelopeV2(codex, {
        deliveryClass: 'persistent',
        payloadKind: 'mls-ciphertext',
        destinationKeyId: alex.prismId,
        payload: { epoch: 4, msg: 'round-trip-test' },
      });
      queue.enqueue(env);

      const postRes = await fetch(`${peer.url}/mailbox/envelope`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(env),
      });
      assert.equal(postRes.status, 200);
      const postBody = (await postRes.json()) as {
        ok: boolean;
        seq: number;
        cid: string;
        ack: VerdantEnvelopeV2;
      };
      assert.equal(postBody.ok, true);
      assert.equal(postBody.seq, 1);

      // Verify signed ACK & clear PersistentEnvelopeQueue
      const ackVerdict = await verifyEnvelopeV2(postBody.ack, { seenNonces: new Set() });
      assert.equal(ackVerdict.ok, true);
      assert.equal(queue.ingestAck(postBody.ack), true);
      assert.equal(queue.size(), 0);

      // Fetch stored envelope directly from Trustless Gateway by its CIDv1!
      const storedBytes = await fetchVerifiedCidBlock(peer.url, postBody.cid);
      const storedEnv = JSON.parse(new TextDecoder().decode(storedBytes)) as VerdantEnvelopeV2;
      assert.equal(storedEnv.id, env.id);

      // 3. Replaying the same envelope returns HTTP 400 + signed ERR_STALE_NONCE reject
      const replayRes = await fetch(`${peer.url}/mailbox/envelope`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(env),
      });
      assert.equal(replayRes.status, 400);
      const replayBody = (await replayRes.json()) as {
        ok: boolean;
        code: string;
        reject: VerdantEnvelopeV2;
      };
      assert.equal(replayBody.code, 'ERR_STALE_NONCE');
      assert.equal((await verifyEnvelopeV2(replayBody.reject, { seenNonces: new Set() })).ok, true);

      // 4. Non-member sender returns HTTP 403 + signed ERR_NON_MEMBER reject
      const outsiderEnv = await createSignedEnvelopeV2(outsider, {
        deliveryClass: 'ephemeral',
        payloadKind: 'jsep-offer',
        destinationKeyId: alex.prismId,
        payload: { type: 'offer', sdp: 'v=0' },
      });
      const deniedRes = await fetch(`${peer.url}/mailbox/envelope`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(outsiderEnv),
      });
      assert.equal(deniedRes.status, 403);
      const deniedBody = (await deniedRes.json()) as { code: string; reject: VerdantEnvelopeV2 };
      assert.equal(deniedBody.code, 'ERR_NON_MEMBER');
      assert.equal(deniedBody.reject.inReplyTo, outsiderEnv.id);

      // 5. Async catch-up via HTTP ?since=0 returns stored record, ?since=1 returns empty
      const catchUp0 = (await (await fetch(`${peer.url}/mailbox/${encodeURIComponent(alex.prismId)}?since=0`)).json()) as {
        records: Array<{ seq: number; cid: string }>;
      };
      assert.equal(catchUp0.records.length, 1);
      assert.equal(catchUp0.records[0].cid, postBody.cid);
      const catchUp1 = (await (await fetch(`${peer.url}/mailbox/${encodeURIComponent(alex.prismId)}?since=1`)).json()) as {
        records: unknown[];
      };
      assert.equal(catchUp1.records.length, 0);

      // 6. Delegated Routing V1 (IPIP-337) PUT & Trustless IPNS GET round-trip
      const ipnsName = 'k51qzi5uqu5dkkciu33khkzbcmxtyhn2hgdqyp6rv7s5egjlsdj6a20331234';
      const fakeRecord = new Uint8Array([0x0a, 0x05, 0x76, 0x61, 0x6c, 0x75, 0x65]);
      await publishIpnsRecordDelegated(peer.url, ipnsName, fakeRecord);
      const ipnsRes = await fetch(`${peer.url}/ipns/${ipnsName}?format=ipns-record`);
      assert.equal(ipnsRes.status, 200);
      assert.deepEqual(new Uint8Array(await ipnsRes.arrayBuffer()), fakeRecord);

      // 7. Delegated Routing V1 (IPIP-337) GET /routing/v1/providers/<cid>
      const providers = await fetchDelegatedProviders(peer.url, peer.challengeCid);
      assert.equal(providers.length, 1);
      assert.equal(providers[0].Schema, 'peer');
      assert.equal(providers[0].ID, peer.prismId);

      // 8. Pure IPFS/IPNS mailbox append + catch-up (zero bespoke topic route)
      const mailboxName = await deriveIpnsMailboxName(alex.prismId);
      const first = await appendIpnsMailboxItem({
        endpointUrl: peer.url,
        ipnsName: mailboxName,
        itemBytes: new TextEncoder().encode(JSON.stringify(env)),
      });
      const second = await appendIpnsMailboxItem({
        endpointUrl: peer.url,
        ipnsName: mailboxName,
        itemBytes: new TextEncoder().encode('signed-ack-payload'),
      });
      assert.equal(second.seq, 2);

      // Catch-up from scratch returns both items in order; since first.headCid returns only second
      const allItems = await readIpnsMailboxSince({ endpointUrl: peer.url, ipnsName: mailboxName });
      assert.equal(allItems.items.length, 2);
      assert.equal(allItems.items[0].itemCid, first.itemCid);
      const delta = await readIpnsMailboxSince({
        endpointUrl: peer.url,
        ipnsName: mailboxName,
        sinceHeadCid: first.headCid,
      });
      assert.equal(delta.items.length, 1);
      assert.equal(new TextDecoder().decode(delta.items[0].bytes), 'signed-ack-payload');
    } finally {
      await peer.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
