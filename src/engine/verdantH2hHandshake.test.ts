// Regression cases T1..T5 for v0.18.29 human-to-human onboarding (#1 one-way handshake, #4 phantom participant).
// Source: Verdant thread thr-ea625339b348, evt-58ca259826ff (failures), evt-a96734b019b7 (constraints), evt-3c1fd23c0d68 (split).
// API these cases expect (to be added by the #1/#4 integration on top of 3433996):
//   verdantAccessControl: prismIdBindsKey(prismId, jwk) -> Promise<boolean>; createContactInviteCard option inReplyTo;
//     verifyContactInviteCard refuses a card whose uid does not bind cryptoKeys.p256.
//   VerdantMessagingStore: addContact accepts p256 and refuses a human contact with no Prism ID, an ID that does not bind
//     its key, or a second entry for a known handle or key; contacts carry handshake 'awaiting-return' | 'connected';
//     addParticipantToThread refuses a human contact without a bound key; createReturnInviteUrl() after accept.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import * as access from './verdantAccessControl';
import { VerdantMessagingStore } from './verdantMessagingStore';

const bindsKey = (access as unknown as { prismIdBindsKey?: (id: string, jwk: JsonWebKey) => Promise<boolean> }).prismIdBindsKey;
const store = () => new VerdantMessagingStore({ persist: false, attachStitch: false });
type AnyStore = VerdantMessagingStore & Record<string, any>;

describe('H2H onboarding T1..T5 (v0.18.29)', () => {
  it('T1 a Prism ID binds its key: suffix is the first 8 hex of sha256({x,y})', async () => {
    assert.equal(typeof bindsKey, 'function', 'prismIdBindsKey must be exported');
    const alex = await createPrismIdentity({ slug: 'afflom' });
    const other = await createPrismIdentity({ slug: 'afflom' });
    assert.equal(await bindsKey!(alex.prismId, alex.publicKeyJwk), true);
    assert.equal(await bindsKey!(other.prismId, alex.publicKeyJwk), false, 'another key under the same slug');
    assert.equal(await bindsKey!('prism:afflom-18e6bf', alex.publicKeyJwk), false, '6-hex phantom shape');
    assert.equal(await bindsKey!(alex.prismId.replace(/-[0-9a-f]{8}$/, '-00000000'), alex.publicKeyJwk), false);
  });

  it('T1 a contact card claiming a Prism ID that is not its key is refused (impersonation)', async () => {
    const alex = await createPrismIdentity({ slug: 'afflom' });
    const mallory = await createPrismIdentity({ slug: 'afflom' });
    const forged = await access.createContactInviteCard({ ...mallory, prismId: alex.prismId }, { displayName: 'Alex' });
    const res = await access.verifyContactInviteCard(forged);
    assert.equal(res.ok, false);
    const honest = await access.verifyContactInviteCard(await access.createContactInviteCard(alex, { displayName: 'Alex' }));
    assert.equal(honest.ok, true);
  });

  it('T1 a human contact is never given a made-up Prism ID', () => {
    const s = store();
    assert.throws(() => s.addContact({ name: 'afflom', kind: 'human', handle: 'afflom' }), /refused/);
    assert.equal(s.getSnapshot().contacts.some((c) => /^prism:afflom-[0-9a-f]{6}$/.test(c.prismId)), false);
  });

  it('T2 one Address Book entry per handle and per key', async () => {
    const s = store() as AnyStore;
    const alex = await createPrismIdentity({ slug: 'afflom' });
    const second = await createPrismIdentity({ slug: 'afflom' });
    s.addContact({ name: 'Alex', kind: 'human', handle: 'afflom', prismId: alex.prismId, p256: alex.publicKeyJwk });
    assert.throws(() => s.addContact({ name: 'Alex 2', kind: 'human', handle: 'afflom', prismId: second.prismId, p256: second.publicKeyJwk }), /refused/);
    assert.throws(() => s.addContact({ name: 'Alex', kind: 'human', prismId: alex.prismId.replace(/-[0-9a-f]{8}$/, '-ffffffff'), p256: alex.publicKeyJwk }), /refused/);
    const humans = s.getSnapshot().contacts.filter((c: { handle?: string }) => c.handle === 'afflom');
    assert.equal(humans.length, 1);
  });

  it('T3 a human participant without a bound key is never admitted to a thread', async () => {
    const s = store() as AnyStore;
    const threadId = s.getSnapshot().activeThread!.id;
    const phantom = { id: 'contact-prism:afflom-18e6bf', prismId: 'prism:afflom-18e6bf', name: 'afflom', kind: 'human' as const, tagline: '' };
    const res = await s.addParticipantToThread(threadId, phantom);
    assert.equal(res.ok, false);
    assert.equal(s.getSnapshot().activeThread!.participants.some((p: { prismId: string }) => p.prismId === phantom.prismId), false);
    const alex = await createPrismIdentity({ slug: 'afflom' });
    const real = s.addContact({ name: 'Alex', kind: 'human', handle: 'afflom', prismId: alex.prismId, p256: alex.publicKeyJwk });
    assert.equal((await s.addParticipantToThread(threadId, real)).ok, true);
  });

  it('T4 accepting an invite is not "connected" until the inviter holds the return card', async () => {
    const s = store() as AnyStore;
    const alex = await createPrismIdentity({ slug: 'afflom' });
    const card = await access.createContactInviteCard(alex, { displayName: 'Alex', handle: 'afflom' });
    assert.equal(await s.inspectIncomingContactInviteHash(access.encodeContactInviteUrl('verdant://invite', card).split('#')[1]), true);
    const contact = s.acceptPendingContactInvite();
    assert.ok(contact);
    assert.equal(contact!.handshake, 'awaiting-return');
    assert.notEqual(contact!.tagline, 'Encrypted messaging ready.');
    assert.equal(typeof s.createReturnInviteUrl, 'function', 'accepting must offer a return card');
  });

  it('T4 a return card names the invite it answers and carries no key material beyond the public key', async () => {
    const steward = await createPrismIdentity({ slug: 'steward' });
    const ret = await (access.createContactInviteCard as any)(steward, { displayName: 'Steward', inReplyTo: 'inv-0123456789abcdef' });
    assert.equal(ret.inReplyTo, 'inv-0123456789abcdef');
    assert.equal((await access.verifyContactInviteCard(ret)).ok, true);
    const json = JSON.stringify(ret);
    assert.equal(/"d"\s*:/.test(json), false, 'no private JWK member');
    assert.equal(/privateKey|syncTopic|auth"/.test(json), false);
  });

  it('T5 a remote Prism ID is never displayed as "You"', async () => {
    const s = store() as AnyStore;
    const alex = await createPrismIdentity({ slug: 'afflom' });
    const card = await access.createContactInviteCard(alex, { displayName: 'You' });
    await s.inspectIncomingContactInviteHash(access.encodeContactInviteUrl('verdant://invite', card).split('#')[1]);
    const contact = s.acceptPendingContactInvite();
    assert.ok(contact);
    assert.notEqual(contact!.name, 'You');
    assert.equal(s.getSnapshot().contacts.some((c: { prismId: string; name: string }) => c.prismId === alex.prismId && c.name === 'You'), false);
  });
});
