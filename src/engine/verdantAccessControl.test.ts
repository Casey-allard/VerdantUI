import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import {
  buildActivityStreamsAudience,
  createContactInviteCard,
  createContactReturnAck,
  createSignedPermissionGrant,
  encodeContactInviteUrl,
  evaluateHelperAccess,
  generateFreshDeviceSyncTopic,
  isActorInAudience,
  parseContactInviteFromHash,
  prismIdMatchesP256Key,
  sha256HexSync,
  verifyContactInviteCard,
  verifyContactReturnAck,
} from './verdantAccessControl';

describe('Verdant Access Control — Contact Invites, Helper Delegation & AS2 Audiences (DEC-028)', () => {
  it('issues and verifies signed JSContact Address Book invites with zero sync-channel leakage', async () => {
    const inviter = await createPrismIdentity({ slug: 'inviter', carrier: 'browser' });
    const card = await createContactInviteCard(inviter, {
      displayName: 'Inviter One',
      handle: 'inviter',
      note: 'Connect on Verdant',
    });

    assert.equal(card['@type'], 'Card');
    assert.equal(card.uid, inviter.prismId);
    assert.equal('syncTopic' in (card as unknown as Record<string, unknown>), false);

    const url = encodeContactInviteUrl('https://example.invalid/verdant/', card);
    assert.ok(url.includes('#contact-invite='));
    assert.equal(url.includes('sync='), false);

    const parsed = await parseContactInviteFromHash(new URL(url).hash);
    assert.ok(parsed && parsed.ok);
    assert.equal(parsed.card.uid, inviter.prismId);
    assert.equal(parsed.card.name.full, 'Inviter One');

    // Refuses tampered card or smuggled syncTopic
    const tampered = { ...card, name: { full: 'Impostor' } };
    const tamperRes = await verifyContactInviteCard(tampered);
    assert.equal(tamperRes.ok, false);

    const smuggled = { ...card, syncTopic: 'prism-sync-leaked000000' };
    const smuggleRes = await verifyContactInviteCard(smuggled);
    assert.equal(smuggleRes.ok, false);
    if (!smuggleRes.ok) assert.match(smuggleRes.reason, /Address Book card/);

    // FIPS 180-4 SHA-256 known-answer tests for sha256HexSync
    assert.equal(
      sha256HexSync(''),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    assert.equal(
      sha256HexSync('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    // T1: Prism ID suffix binds cryptographically to P-256 public key
    assert.equal(await prismIdMatchesP256Key(inviter.prismId, inviter.publicKeyJwk), true);
    const peer = await createPrismIdentity({ slug: 'inviter', carrier: 'browser' });
    assert.equal(await prismIdMatchesP256Key(inviter.prismId, peer.publicKeyJwk), false);

    // Even a re-signed card whose uid carries a mismatched suffix is refused with ERR_CONTACT_KEY_MISMATCH
    const mismatchedIdentity = { ...inviter, prismId: peer.prismId };
    const mismatchedCard = await createContactInviteCard(mismatchedIdentity, {
      displayName: 'Impostor One',
      handle: 'inviter',
    });
    const mismatchRes = await verifyContactInviteCard(mismatchedCard);
    assert.equal(mismatchRes.ok, false);
    if (!mismatchRes.ok) assert.match(mismatchRes.reason, /ERR_CONTACT_KEY_MISMATCH/);

    // Mutual return card preserves valid inReplyTo and rejects malformed inReplyTo
    const replyCard = await createContactInviteCard(peer, {
      displayName: 'Peer One',
      inReplyTo: card.inviteId,
    });
    const replyRes = await verifyContactInviteCard(replyCard);
    assert.ok(replyRes.ok);
    assert.equal(replyRes.card.inReplyTo, card.inviteId);

    const badReplyCard = { ...replyCard, inReplyTo: 'bad-id' };
    const badReplyRes = await verifyContactInviteCard(badReplyCard);
    assert.equal(badReplyRes.ok, false);

    // Signed return-ack verifies cleanly, passes verdant/envelope/2 JCS key-order verification,
    // and refuses forged/mismatched issuerPrismId
    const ack = await createContactReturnAck(inviter, {
      peerPrismId: peer.prismId,
      inviteId: card.inviteId,
      returnInviteId: replyCard.inviteId,
    });
    const ackOk = await verifyContactReturnAck(ack);
    assert.equal(ackOk.ok, true);
    const { createSignedEnvelopeV2, verifyEnvelopeV2 } = await import('./verdantEnvelopeV2');
    const { createEd25519IpnsKeypair } = await import('./verdantOpenTransport');
    const testMailbox = await createEd25519IpnsKeypair();
    const ackEnv = await createSignedEnvelopeV2(inviter, {
      deliveryClass: 'persistent',
      payloadKind: 'ack',
      destinationKeyId: inviter.prismId,
      payload: {
        ipnsMailbox: testMailbox.ipnsName,
        relayPayload: {
          type: 'verdant/contact-return-ack/1',
          contactReturnAck: ack,
        },
      },
    });
    const envOk = await verifyEnvelopeV2(ackEnv, { seenNonces: new Set() });
    assert.equal(envOk.ok, true, `contact-return-ack/1 inside verdant/envelope/2 must pass verifyEnvelopeV2 (got: ${envOk.ok ? 'ok' : `${envOk.code}: ${envOk.reason}`})`);
    const forgedAck = await createContactReturnAck({ ...peer, prismId: inviter.prismId }, {
      peerPrismId: peer.prismId,
      inviteId: card.inviteId,
      returnInviteId: replyCard.inviteId,
    });
    const ackBad = await verifyContactReturnAck(forgedAck);
    assert.equal(ackBad.ok, false);
    if (!ackBad.ok) assert.match(ackBad.reason, /ERR_CONTACT_KEY_MISMATCH/);
  });

  it('enforces default-deny helper permissions with revocable per-resource signed grants', async () => {
    const inviter = await createPrismIdentity({ slug: 'inviter', carrier: 'browser' });
    const helper = await createPrismIdentity({ slug: 'agent', carrier: 'local' });

    // Default-deny: zero access before any grant
    const initial = evaluateHelperAccess([], {
      delegatePrismId: helper.prismId,
      resourceKind: 'thread',
      resourceId: 'thr-private-1',
      capability: 'read',
    });
    assert.equal(initial.allowed, false);
    assert.match(initial.reason, /refused:/);

    // Grant read + write on thr-private-1 ONLY (still denied share, approve, and other threads)
    const grant = await createSignedPermissionGrant(inviter, {
      delegatePrismId: helper.prismId,
      resourceKind: 'thread',
      resourceId: 'thr-private-1',
      capabilities: ['read', 'write'],
    });
    assert.equal(
      evaluateHelperAccess([grant], {
        delegatePrismId: helper.prismId,
        resourceKind: 'thread',
        resourceId: 'thr-private-1',
        capability: 'read',
      }).allowed,
      true,
    );
    assert.equal(
      evaluateHelperAccess([grant], {
        delegatePrismId: helper.prismId,
        resourceKind: 'thread',
        resourceId: 'thr-private-1',
        capability: 'approve',
      }).allowed,
      false,
    );
    assert.equal(
      evaluateHelperAccess([grant], {
        delegatePrismId: helper.prismId,
        resourceKind: 'thread',
        resourceId: 'thr-other-2',
        capability: 'read',
      }).allowed,
      false,
    );

    // Revoking immediately removes access
    const revoked = { ...grant, revokedAt: new Date().toISOString() };
    assert.equal(
      evaluateHelperAccess([revoked], {
        delegatePrismId: helper.prismId,
        resourceKind: 'thread',
        resourceId: 'thr-private-1',
        capability: 'read',
      }).allowed,
      false,
    );
  });

  it('enforces ActivityStreams 2.0 audience scoping and generates valid fresh device sync codes', () => {
    const priv = buildActivityStreamsAudience({
      ownerPrismId: 'prism:alex',
      scope: 'private',
      firstDegreeMembers: ['prism:maya'],
    });
    assert.equal(isActorInAudience('prism:alex', priv), true);
    assert.equal(isActorInAudience('prism:maya', priv), false);

    const deg1 = buildActivityStreamsAudience({
      ownerPrismId: 'prism:alex',
      scope: 'first-degree',
      firstDegreeMembers: ['prism:maya'],
      secondDegreeMembers: ['prism:liam'],
    });
    assert.equal(isActorInAudience('prism:maya', deg1), true);
    assert.equal(isActorInAudience('prism:liam', deg1), false);

    const deg2 = buildActivityStreamsAudience({
      ownerPrismId: 'prism:alex',
      scope: 'second-degree',
      firstDegreeMembers: ['prism:maya'],
      secondDegreeMembers: ['prism:liam'],
    });
    assert.equal(isActorInAudience('prism:liam', deg2), true);

    const topic = generateFreshDeviceSyncTopic();
    assert.match(topic, /^prism-sync-[0-9a-f]{24}$/);
  });
});
