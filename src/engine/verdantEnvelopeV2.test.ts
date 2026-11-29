import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import { canonicalJson } from './studioGeneratorCatalog';
import {
  PersistentEnvelopeQueue,
  createSignedAckEnvelope,
  createSignedEnvelopeV2,
  createSignedRejectEnvelope,
  envelopeKeyThumbprint,
  verifyEnvelopeV2,
} from './verdantEnvelopeV2';

describe('Verdant Envelope v2 — carrier-agnostic routing, replay protection, typed refusals & ACK queue', () => {
  it('verifies signed envelopes, rejects replayed nonces, non-members, unknown keys, and tampered bodies with typed codes', async () => {
    const alex = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
    const claude = await createPrismIdentity({ slug: 'claude', carrier: 'local' });
    const stranger = await createPrismIdentity({ slug: 'stranger', carrier: 'browser' });

    const seenNonces = new Set<string>();
    const knownKeys = new Map<string, string>([
      [alex.prismId, envelopeKeyThumbprint(alex.publicKeyJwk)],
      [claude.prismId, envelopeKeyThumbprint(claude.publicKeyJwk)],
    ]);
    const members = new Set<string>([alex.prismId, claude.prismId]);

    // 1. Valid persistent envelope verifies cleanly
    const env = await createSignedEnvelopeV2(alex, {
      deliveryClass: 'persistent',
      payloadKind: 'mls-ciphertext',
      destinationKeyId: 'group:thr-ef2ca26ed759',
      payload: { epoch: 4, ciphertextBase64: 'YWJj' },
    });
    const okRes = await verifyEnvelopeV2(env, {
      allowedMembers: members,
      knownKeyThumbprints: knownKeys,
      requireKnownKey: true,
      seenNonces,
    });
    assert.equal(okRes.ok, true);

    // 2. Replaying the exact same envelope is refused with ERR_STALE_NONCE
    const replayRes = await verifyEnvelopeV2(env, {
      allowedMembers: members,
      knownKeyThumbprints: knownKeys,
      seenNonces,
    });
    assert.equal(replayRes.ok, false);
    if (!replayRes.ok) assert.equal(replayRes.code, 'ERR_STALE_NONCE');

    // 3. Non-member sender is refused with ERR_NON_MEMBER
    const strangerEnv = await createSignedEnvelopeV2(stranger, {
      deliveryClass: 'ephemeral',
      payloadKind: 'jsep-offer',
      destinationKeyId: alex.prismId,
      payload: { type: 'offer', sdp: 'v=0' },
    });
    const nonMemberRes = await verifyEnvelopeV2(strangerEnv, {
      allowedMembers: members,
      seenNonces: new Set(),
    });
    assert.equal(nonMemberRes.ok, false);
    if (!nonMemberRes.ok) assert.equal(nonMemberRes.code, 'ERR_NON_MEMBER');

    // 4. Unknown key is refused with ERR_UNKNOWN_KEY when requireKnownKey is enabled
    const unknownKeyRes = await verifyEnvelopeV2(strangerEnv, {
      knownKeyThumbprints: knownKeys,
      requireKnownKey: true,
      seenNonces: new Set(),
    });
    assert.equal(unknownKeyRes.ok, false);
    if (!unknownKeyRes.ok) assert.equal(unknownKeyRes.code, 'ERR_UNKNOWN_KEY');

    // 5. Tampered payload is refused with ERR_DIGEST_MISMATCH
    const tampered = { ...env, payload: { epoch: 4, ciphertextBase64: 'VEVNUA==' } };
    const tamperRes = await verifyEnvelopeV2(tampered, { seenNonces: new Set() });
    assert.equal(tamperRes.ok, false);
    if (!tamperRes.ok) assert.equal(tamperRes.code, 'ERR_DIGEST_MISMATCH');

    // 6. Expired ephemeral envelope is refused with ERR_EXPIRED
    const expiredRes = await verifyEnvelopeV2(strangerEnv, {
      nowMs: Date.now() + 20 * 60_000,
      seenNonces: new Set(),
    });
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) assert.equal(expiredRes.code, 'ERR_EXPIRED');

    // 7. Signed reject envelope correlates cleanly via inReplyTo
    const rejectEnv = await createSignedRejectEnvelope(claude, {
      destinationKeyId: stranger.prismId,
      rejectedEnvelopeId: strangerEnv.id,
      code: 'ERR_NON_MEMBER',
      reason: 'Sender is not in this MLS group',
    });
    assert.equal(rejectEnv.deliveryClass, 'ephemeral');
    assert.equal(rejectEnv.payloadKind, 'reject');
    assert.equal(rejectEnv.inReplyTo, strangerEnv.id);
    const verifyReject = await verifyEnvelopeV2(rejectEnv, { seenNonces: new Set() });
    assert.equal(verifyReject.ok, true);
  });

  it('queues persistent envelopes and clears them once matching signed ACKs arrive', async () => {
    const alex = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
    const phone = await createPrismIdentity({ slug: 'phone', carrier: 'phone' });
    const queue = new PersistentEnvelopeQueue();

    const persistentEnv = await createSignedEnvelopeV2(alex, {
      deliveryClass: 'persistent',
      payloadKind: 'thread-event',
      destinationKeyId: phone.prismId,
      payload: { body: 'Catch up after wake' },
    });
    const ephemeralEnv = await createSignedEnvelopeV2(alex, {
      deliveryClass: 'ephemeral',
      payloadKind: 'jsep-offer',
      destinationKeyId: phone.prismId,
      payload: { type: 'offer', sdp: 'v=0' },
    });

    assert.throws(() => queue.enqueue(ephemeralEnv), /only persistent/);
    queue.enqueue(persistentEnv);
    queue.recordAttempt(persistentEnv.id);
    assert.equal(queue.size(), 1);
    assert.equal(queue.listPending()[0].attempts, 1);

    const ack = await createSignedAckEnvelope(phone, persistentEnv);
    assert.equal(ack.inReplyTo, persistentEnv.id);
    assert.equal(ack.deliveryClass, 'ephemeral');
    assert.equal(queue.ingestAck(ack), true);
    assert.equal(queue.size(), 0);
  });

  it('sorts object keys in strict RFC 8785 UTF-16 code-unit order ("B" < "_x" < "a") regardless of locale', () => {
    const out = canonicalJson({ a: 3, _x: 2, B: 1 });
    assert.equal(out, '{"B":1,"_x":2,"a":3}');
  });
});
