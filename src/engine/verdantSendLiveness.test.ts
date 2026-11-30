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
