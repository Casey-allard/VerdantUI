import { createRoot } from 'react-dom/client';
import { MessagingWorkspace } from '../src/components/MessagingWorkspace';
import { bootBrowserRootIdentity } from '../src/engine/verdantRootIdentity';
import { getVerdantStitchSyncClient, type StitchThread } from '../src/engine/verdantStitchSync';
import { getVerdantMessagingStore } from '../src/engine/verdantMessagingStore';
import { registerPeerPushWorker } from '../src/engine/verdantPushClient';

async function run() {
  const client = getVerdantStitchSyncClient();
  const local = await client.ensureIdentity();
  const root = await bootBrowserRootIdentity();
  const peer = await (await fetch('/fixture/peer')).json();
  const room: StitchThread = {
    schema: 'verdant/universal-thread/1',
    id: 'thr-push-inbox-fixture',
    title: 'Scoped acceptance',
    cardinality: 'dyadic',
    mlsEpoch: 1,
    participants: [
      { prismId: local.prismId, kind: 'human', label: 'Receiver' },
      { prismId: peer.prismId, kind: 'agent', label: 'Sender' },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  // Only the room fixture is seeded. pushEvent, app activation, verify, encrypted storage and timeline are production paths.
  if (!client.getSnapshot().threads.some((t) => t.id === room.id)) {
    await client.ingestRelayMessage({ type: 'verdant/thread-created/1', thread: room });
  }
  await client.ingestRelayMessage({
    type: 'verdant/substrate-profile/1',
    profile: {
      schema: 'verdant/substrate-profile/1',
      prismId: peer.prismId,
      kind: 'agent',
      hpkePublicKey: peer.hpke,
      publicKeyJwk: peer.publicKeyJwk,
      updatedAt: room.createdAt,
    },
  });
  client.registerEnrolledPeerPushSubscription({
    recipientPrismId: peer.prismId,
    endpoint: location.origin + '/fixture/reverse',
    keys: peer.keys,
    signedBy: peer.prismId,
    authorized: true,
    updatedAt: new Date().toISOString(),
  });
  // Capture the normal composer's already-HPKE-sealed outbound payload at the writer boundary.
  Object.assign(client, {
    ipnsMailbox: {
      publishEnvelope: async (_identity: unknown, req: { payload: unknown }) => {
        const res = await fetch('/fixture/writer', { method: 'POST', body: JSON.stringify(req.payload) });
        if (!res.ok) throw new Error('Fixture writer refused ciphertext');
        return { seq: 1 };
      },
    },
  });
  for (const name of [peer.prismId, 'wrong-scope']) await registerPeerPushWorker(name);
  getVerdantMessagingStore().selectThread(room.id);
  const noop = () => {};
  createRoot(document.getElementById('root')!).render(
    <MessagingWorkspace
      workerClient={null as never}
      newThreadModalOpen={false}
      contactsModalOpen={false}
      onOpenSettings={noop}
      onCloseNewThreadModal={noop}
      onCloseContactsModal={noop}
      onOpenNewThreadModal={noop}
      onOpenContactsModal={noop}
    />,
  );
  await fetch('/fixture/ready', {
    method: 'POST',
    body: JSON.stringify({
      prismId: local.prismId,
      publicKeyJwk: local.publicKeyJwk,
      hpke: root.keys.hpke.x,
      room,
    }),
  });
}
run().catch((e) => {
  document.body.textContent = 'Failed fixture: ' + String(e);
});
