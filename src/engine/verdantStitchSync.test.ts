import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity, type PrismInstanceIdentity } from './stitchKernelCustody';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import {
  VerdantStitchSyncClient,
  type StitchThread,
  type StitchThreadEvent,
} from './verdantStitchSync';

const te = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function signTestEvent(
  identity: PrismInstanceIdentity,
  params: {
    readonly threadId: string;
    readonly body: string;
    readonly senderPrismId?: string;
    readonly senderKind?: 'human' | 'agent';
    readonly mlsEpoch?: number;
  },
): Promise<StitchThreadEvent> {
  const unsigned = {
    schema: 'verdant/thread-event/1' as const,
    threadId: params.threadId,
    kind: 'message' as const,
    at: new Date().toISOString(),
    senderPrismId: params.senderPrismId ?? identity.prismId,
    senderKind: params.senderKind ?? 'human',
    mlsEpoch: params.mlsEpoch ?? 1,
    body: params.body,
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const key = await crypto.subtle.importKey(
    'jwk',
    identity.privateKeyJwk!,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    te.encode(canonicalJson({ ...unsigned, digest })),
  );
  return {
    ...unsigned,
    id: `evt-${digest.slice(7, 19)}`,
    digest,
    signatureHex: toHex(new Uint8Array(sig)),
    publicKeyJwk: identity.publicKeyJwk,
  };
}

describe('VerdantStitchSyncClient cryptographic & membership verification', () => {
  it('accepts validly signed member events and explicitly refuses tampered, forged, spoofed-key, and non-member events', async () => {
    const alice = await createPrismIdentity({ slug: 'alice', carrier: 'browser' });
    const claude = await createPrismIdentity({ slug: 'claude', carrier: 'browser' });
    const mallory = await createPrismIdentity({ slug: 'mallory', carrier: 'browser' });

    const client = new VerdantStitchSyncClient();

    // Register presence to pin Alice's P-256 key
    await client.ingestRelayMessage({
      type: 'verdant/identity-presence/1',
      handle: 'alice',
      device: {
        prismId: alice.prismId,
        role: 'human',
        label: 'Alice',
        publicKeyJwk: alice.publicKeyJwk,
      },
    });

    const thread: StitchThread = {
      schema: 'verdant/universal-thread/1',
      id: 'thr-security-test',
      title: 'Security Audit Thread',
      cardinality: 'dyadic',
      mlsEpoch: 1,
      participants: [
        { prismId: alice.prismId, kind: 'human', label: 'Alice' },
        { prismId: claude.prismId, kind: 'agent', label: 'Claude' },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await client.ingestRelayMessage({ type: 'verdant/thread-created/1', thread });

    // 1. Valid signed event from Alice -> ACCEPTED
    const validEv = await signTestEvent(alice, {
      threadId: thread.id,
      body: 'Legitimate signed message',
    });
    const resValid = await client.ingestRelayMessage({
      type: 'verdant/thread-event/1',
      event: validEv,
    });
    assert.equal(resValid.accepted, true);
    assert.equal(client.getSnapshot().eventsByThread[thread.id]?.length, 1);

    // 2. Tampered body (BLAKE3 digest mismatch) -> REFUSED
    const tampered: StitchThreadEvent = { ...validEv, body: 'Tampered body!' };
    const resTampered = await client.ingestRelayMessage({
      type: 'verdant/thread-event/1',
      event: tampered,
    });
    assert.equal(resTampered.accepted, false);
    assert.match(resTampered.reason ?? '', /digest mismatch/i);

    // 3. Forged / corrupted ECDSA P-256 signature -> REFUSED
    const forgedSig: StitchThreadEvent = {
      ...validEv,
      signatureHex: 'ff'.repeat(64),
    };
    const resForged = await client.ingestRelayMessage({
      type: 'verdant/thread-event/1',
      event: forgedSig,
    });
    assert.equal(resForged.accepted, false);
    assert.match(resForged.reason ?? '', /invalid ECDSA P-256 signature/i);

    // 4. Key impersonation: Mallory signs validly with HER key while claiming Alice's pinned prismId -> REFUSED
    const impersonated = await signTestEvent(mallory, {
      threadId: thread.id,
      senderPrismId: alice.prismId,
      body: 'Pretending to be Alice',
    });
    const resImpersonated = await client.ingestRelayMessage({
      type: 'verdant/thread-event/1',
      event: impersonated,
    });
    assert.equal(resImpersonated.accepted, false);
    assert.match(resImpersonated.reason ?? '', /public key mismatch/i);

    // 5. Non-member: Mallory signs validly as herself, but she is NOT in thread.participants -> REFUSED
    const outsider = await signTestEvent(mallory, {
      threadId: thread.id,
      body: 'Uninvited outsider message',
    });
    const resOutsider = await client.ingestRelayMessage({
      type: 'verdant/thread-event/1',
      event: outsider,
    });
    assert.equal(resOutsider.accepted, false);
    assert.match(resOutsider.reason ?? '', /not a member/i);

    // Still only the 1 legitimate message in the thread, and all 4 attacks recorded in refusedCount!
    assert.equal(client.getSnapshot().eventsByThread[thread.id]?.length, 1);
    assert.equal(client.getSnapshot().refusedCount, 4);

    // 6. Membership upgrade (epoch 2): adding Mallory allows her validly signed message; removing revokes it
    await client.ingestRelayMessage({
      type: 'verdant/thread-updated/1',
      thread: {
        ...thread,
        cardinality: 'multi-party',
        mlsEpoch: 2,
        participants: [
          ...thread.participants,
          { prismId: mallory.prismId, kind: 'human', label: 'Mallory' },
        ],
        updatedAt: new Date(Date.now() + 1000).toISOString(),
      },
    });
    const invitedEv = await signTestEvent(mallory, {
      threadId: thread.id,
      mlsEpoch: 2,
      body: 'Now an invited member',
    });
    const resInvited = await client.ingestRelayMessage({
      type: 'verdant/thread-event/1',
      event: invitedEv,
    });
    assert.equal(resInvited.accepted, true);
    assert.equal(client.getSnapshot().eventsByThread[thread.id]?.length, 2);
  });
});

describe('VerdantStitchSyncClient live updates', () => {
  it('reopening the relay event stream never stops the IPNS mailbox poll', async () => {
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, EventSource: g.EventSource, fetch: g.fetch };
    g.window = { location: { hash: '' }, addEventListener: () => {} };
    g.EventSource = class {
      static CLOSED = 2;
      readyState = 0;
      addEventListener(): void {}
      close(): void {}
    };
    g.fetch = async () => new Response('offline', { status: 503 });
    const client = new VerdantStitchSyncClient();
    try {
      const c = client as unknown as {
        startIpnsPolling(): void;
        openEventStream(cfg: unknown, id: unknown, full: boolean): void;
      };
      c.startIpnsPolling();
      assert.equal(client.isIpnsPolling(), true);
      c.openEventStream({ relayUrl: 'https://relay.invalid', syncTopic: 't' }, {}, true);
      assert.equal(client.isIpnsPolling(), true);
      client.disconnect();
      assert.equal(client.isIpnsPolling(), false);
    } finally {
      client.disconnect();
      g.window = saved.window;
      g.EventSource = saved.EventSource;
      g.fetch = saved.fetch;
    }
  });
});
