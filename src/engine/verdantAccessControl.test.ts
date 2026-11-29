import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import {
  buildActivityStreamsAudience,
  createContactInviteCard,
  createSignedPermissionGrant,
  encodeContactInviteUrl,
  evaluateHelperAccess,
  generateFreshDeviceSyncTopic,
  isActorInAudience,
  parseContactInviteFromHash,
  verifyContactInviteCard,
} from './verdantAccessControl';

describe('Verdant Access Control — Contact Invites, Helper Delegation & AS2 Audiences (DEC-028)', () => {
  it('issues and verifies signed JSContact Address Book invites with zero sync-channel leakage', async () => {
    const alex = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
    const card = await createContactInviteCard(alex, {
      displayName: 'Alex Flom',
      handle: 'afflom',
      note: 'Connect on Verdant',
    });

    assert.equal(card['@type'], 'Card');
    assert.equal(card.uid, alex.prismId);
    assert.equal('syncTopic' in (card as unknown as Record<string, unknown>), false);

    const url = encodeContactInviteUrl('https://afflom.github.io/VerdantUI/', card);
    assert.ok(url.includes('#contact-invite='));
    assert.equal(url.includes('sync='), false);

    const parsed = await parseContactInviteFromHash(new URL(url).hash);
    assert.ok(parsed && parsed.ok);
    assert.equal(parsed.card.uid, alex.prismId);
    assert.equal(parsed.card.name.full, 'Alex Flom');

    // Refuses tampered card or smuggled syncTopic
    const tampered = { ...card, name: { full: 'Impostor' } };
    const tamperRes = await verifyContactInviteCard(tampered);
    assert.equal(tamperRes.ok, false);

    const smuggled = { ...card, syncTopic: 'prism-sync-leaked000000' };
    const smuggleRes = await verifyContactInviteCard(smuggled);
    assert.equal(smuggleRes.ok, false);
    if (!smuggleRes.ok) assert.match(smuggleRes.reason, /Address Book card/);
  });

  it('enforces default-deny helper permissions with revocable per-resource signed grants', async () => {
    const alex = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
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
    const grant = await createSignedPermissionGrant(alex, {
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
