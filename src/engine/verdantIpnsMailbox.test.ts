import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import { VerdantIpnsMailboxClient } from './verdantIpnsMailbox';

describe('VerdantIpnsMailboxClient (browser + MCP public-IPFS IPNS V2 + prev catch-up)', () => {
  it('publishes seq 1 -> seq 2 with automatic V2-only prev archiving, and lets an offline reader recover both messages chronologically', async () => {
    const store = new Map<string, Uint8Array>();
    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (!url.pathname.startsWith('/routing/v1/ipns/')) {
        return new Response('not found', { status: 404 });
      }
      const name = decodeURIComponent(url.pathname.slice('/routing/v1/ipns/'.length));
      if (init?.method !== 'PUT') {
        const headerKeys = Object.keys((init?.headers ?? {}) as Record<string, string>).map((k) =>
          k.toLowerCase(),
        );
        // Regression guard: delegated-ipfs.dev rejects Cache-Control in CORS preflight!
        assert.equal(headerKeys.includes('cache-control'), false);
      }
      if (init?.method === 'PUT') {
        const bytes = new Uint8Array(init.body as ArrayBuffer);
        // Enforce real delegated-ipfs.dev 10 KiB IPNS record cap!
        if (bytes.byteLength > 10 * 1024) {
          return new Response('record too large', { status: 400 });
        }
        store.set(name, bytes);
        return new Response(null, { status: 200 });
      }
      const rec = store.get(name);
      if (!rec) return new Response('not found', { status: 404 });
      return new Response(rec.slice(), {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
      });
    };

    const alexId = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
    const writer = new VerdantIpnsMailboxClient({
      routingUrl: 'https://delegated-ipfs.dev',
      fetchImpl: mockFetch,
    });

    const pub1 = await writer.publishEnvelope(alexId, {
      destinationKeyId: 'k51qzi5uqu5dpeer',
      payload: { body: 'first browser message over public IPFS' },
    });
    assert.equal(pub1.seq, 1);
    assert.ok(pub1.ipnsName.startsWith('k51'));

    // Writer advances head to seq 2 — seq 1 is automatically archived into a V2-only prev locator!
    const pub2 = await writer.publishEnvelope(alexId, {
      destinationKeyId: 'k51qzi5uqu5dpeer',
      payload: { body: 'second browser message with prev link' },
    });
    assert.equal(pub2.seq, 2);

    // Offline reader starts from fresh custody (only sees seq 2 at head!)
    const reader = new VerdantIpnsMailboxClient({
      routingUrl: 'https://delegated-ipfs.dev',
      fetchImpl: mockFetch,
    });
    const poll1 = await reader.pollPeerMailbox(pub2.ipnsName);
    assert.equal(poll1.headSeq, 2);
    assert.equal(poll1.recoveredFromPrev, 1);
    assert.equal(poll1.refused.length, 0);
    assert.equal(poll1.envelopes.length, 2);
    assert.equal(poll1.envelopes[0].id, pub1.envelope.id);
    assert.equal((poll1.envelopes[0].payload as { body: string }).body, 'first browser message over public IPFS');
    assert.equal(poll1.envelopes[1].id, pub2.envelope.id);
    assert.equal((poll1.envelopes[1].payload as { body: string }).body, 'second browser message with prev link');

    // Second poll with no new sequence returns empty idempotently
    const poll2 = await reader.pollPeerMailbox(pub2.ipnsName);
    assert.equal(poll2.envelopes.length, 0);
  });
});
