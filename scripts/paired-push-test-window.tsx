// Disposable browser acceptance fixture. The publisher's normal workspace renders each bubble.
import { createRoot } from 'react-dom/client';
import { MessagingWorkspace } from '../src/components/MessagingWorkspace';
import { getVerdantStitchSyncClient } from '../src/engine/verdantStitchSync';
import { getVerdantMessagingStore } from '../src/engine/verdantMessagingStore';

async function run() {
  const fixture = await (await fetch('./pair.json')).json();
  const sync = getVerdantStitchSyncClient();
  Object.assign(sync, {
    started: true,
    identity: fixture.owner,
    bootedRoot: { keys: { hpke: fixture.hpke }, linked: [fixture.owner.prismId] },
    archiveLoaded: true,
    ipnsMailbox: {
      publishEnvelope: async () => {
        throw new Error('IPNS deliberately offline');
      },
    },
  });
  const seed = sync as unknown as {
    threadsMap: Map<string, unknown>;
    peerProfilesMap: Map<string, unknown>;
    helperAuthorizationsMap: Map<string, unknown>;
    emit(value: unknown): void;
  };
  seed.threadsMap.set(fixture.thread.id, fixture.thread);
  seed.peerProfilesMap.set(fixture.grant.helperPrismId, {
    hpkePublicKey: fixture.grant.helperHpkePublicKey,
  });
  seed.helperAuthorizationsMap.set(fixture.grant.helperPrismId, fixture.grant);
  if (fixture.guestProfile) seed.peerProfilesMap.set(fixture.guestProfile.prismId, fixture.guestProfile);
  seed.emit({ localPrismId: fixture.owner.prismId, linkedPrismIds: [fixture.owner.prismId] });
  const store = getVerdantMessagingStore();
  store.selectThread(fixture.thread.id);
  await sync.connectPairedChatPush(fixture.thread.id, fixture.port, fixture.guestProfile ? [fixture.guestProfile.prismId] : []);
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
  await new Promise<void>((ready) => {
    const check = () => {
      if (
        document.querySelector('[data-testid="thread-sync-status"]')?.textContent === 'Helper connected'
      ) {
        observer.disconnect();
        ready();
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    check();
  });
  const result = await sync.sendEvent({
    threadId: fixture.thread.id,
    kind: 'message',
    body: 'fixture from Chromium',
  });
  if (!result.ok) throw new Error(result.error);
}
function report(error: unknown) {
  void fetch('./failure', { method: 'POST', body: String(error) });
}
window.addEventListener('error', (ev) => report(ev.error ?? ev.message));
window.addEventListener('unhandledrejection', (ev) => report(ev.reason));
void run().catch(report);
