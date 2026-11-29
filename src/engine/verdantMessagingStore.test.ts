import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BUILTIN_CONTACTS,
  VERDANT_LOCAL_ASSISTANT_PRISM_ID,
  VerdantMessagingStore,
  deriveActorMatrix,
  deriveTopology,
} from './verdantMessagingStore';

describe('VerdantMessagingStore (1-way / 2-way / N-way across H2H / H2M / M2M)', () => {
  it('derives exact topologies (1-way, 2-way, n-way) and actor matrices (Self, H2H, H2M, M2M)', () => {
    assert.equal(deriveTopology(1), '1-way');
    assert.equal(deriveTopology(2), '2-way');
    assert.equal(deriveTopology(3), 'n-way');

    assert.equal(deriveActorMatrix([{ prismId: 'prism:alex', name: 'Alex', kind: 'human' }]), 'Self');
    assert.equal(
      deriveActorMatrix([
        { prismId: 'prism:alex', name: 'Alex', kind: 'human' },
        { prismId: 'prism:sam', name: 'Sam', kind: 'human' },
      ]),
      'H2H',
    );
    assert.equal(
      deriveActorMatrix([
        { prismId: 'prism:alex', name: 'Alex', kind: 'human' },
        { prismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID, name: 'VerdantUI Assistant', kind: 'agent' },
      ]),
      'H2M',
    );
    assert.equal(
      deriveActorMatrix([
        { prismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID, name: 'VerdantUI Assistant', kind: 'agent' },
        { prismId: 'prism:studio-agent', name: 'Studio Agent', kind: 'agent' },
      ]),
      'M2M',
    );
  });

  it('starts with a 1-way self thread and lets VerdantUI Assistant or any human/agent contact be added or removed dynamically', async () => {
    const store = new VerdantMessagingStore({ persist: false, attachStitch: false });
    const snap0 = store.getSnapshot();
    assert.equal(snap0.threads.length, 1);
    assert.equal(snap0.threads[0].topology, '1-way');
    assert.equal(snap0.threads[0].actorMatrix, 'Self');
    assert.ok(snap0.contacts.some((c) => c.prismId === VERDANT_LOCAL_ASSISTANT_PRISM_ID));

    // Add VerdantUI Assistant contact to the 1-way note thread -> upgrades cleanly to 2-way H2M & bumps MLS epoch
    const assistant = BUILTIN_CONTACTS[0];
    store.addParticipantToThread(snap0.threads[0].id, assistant);
    const afterAdd1 = store.getSnapshot().threads.find((t) => t.id === snap0.threads[0].id)!;
    assert.equal(afterAdd1.topology, '2-way');
    assert.equal(afterAdd1.actorMatrix, 'H2M');
    assert.equal(afterAdd1.mlsEpoch, 2);

    // Add a human contact -> upgrades cleanly to N-way H2M & bumps MLS epoch again
    const sam = store.addContact({ name: 'Sam', kind: 'human', handle: 'sam-dev' });
    store.addParticipantToThread(snap0.threads[0].id, sam);
    const afterAdd2 = store.getSnapshot().threads.find((t) => t.id === snap0.threads[0].id)!;
    assert.equal(afterAdd2.topology, 'n-way');
    assert.equal(afterAdd2.actorMatrix, 'H2M');
    assert.equal(afterAdd2.mlsEpoch, 3);

    // Create a pure M2M 2-way thread (includeSelf: false)
    const studioBot = store.addContact({ name: 'Verdant Studio Agent', kind: 'agent' });
    const m2m = store.createThread({
      title: 'Studio ↔ UI Agent Sync',
      includeSelf: false,
      participants: [
        { prismId: assistant.prismId, name: assistant.name, kind: 'agent' },
        { prismId: studioBot.prismId, name: studioBot.name, kind: 'agent' },
      ],
    });
    assert.equal(m2m.topology, '2-way');
    assert.equal(m2m.actorMatrix, 'M2M');

    // Create a pure H2H 2-way thread
    const h2h = store.createThread({
      title: 'Alex & Sam',
      participants: [{ prismId: sam.prismId, name: sam.name, kind: 'human', handle: sam.handle }],
    });
    assert.equal(h2h.topology, '2-way');
    assert.equal(h2h.actorMatrix, 'H2H');

    // Send message in H2H thread
    const sent = await store.sendMessage(h2h.id, 'Hey Sam, ready to review?');
    assert.equal(sent.ok, true);
    assert.equal(store.getSnapshot().activeEvents.length, 1);

    // Remove assistant from first thread -> downgrades back to 2-way H2H
    store.removeParticipantFromThread(snap0.threads[0].id, assistant.prismId);
    const afterRemove = store.getSnapshot().threads.find((t) => t.id === snap0.threads[0].id)!;
    assert.equal(afterRemove.topology, '2-way');
    assert.equal(afterRemove.actorMatrix, 'H2H');
    assert.equal(afterRemove.mlsEpoch, 4);
  });
});
