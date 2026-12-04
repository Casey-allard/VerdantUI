// The service worker persists encrypted bytes before signalling. Window messages are wakeups only.
import { PushEngine, PUSH_SW_URL } from './verdantPushClient';
import type { SignedDirectDeliveryReceipt } from './verdantPushClient';

type Admit = (
  scope: string,
  packet: Record<string, unknown>,
) => Promise<SignedDirectDeliveryReceipt | 'settled' | 'refused' | null>;
type Block = {
  scope: string;
  cid: string;
  bytes: Uint8Array;
  state: 'chunk' | 'pending' | 'admitted' | 'ack-owed' | 'settled' | 'refused';
  receipt?: SignedDirectDeliveryReceipt;
};
type RelayReceipt = (scope: string, receipt: SignedDirectDeliveryReceipt) => Promise<boolean>;
type Frame = { id: number; scope: string; bytes: number[] };

function open(name: string, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => upgrade(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Push inbox transaction failed'));
  });
}
function parse(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function isChat(value: Record<string, unknown> | null): boolean {
  return (
    !!value &&
    (value.schema === 'verdant/direct-push-block/1' ||
      value.schema === 'verdant/direct-receipt/1' ||
      value.type === 'verdant/encrypted-chat/1')
  );
}

// This is the flat uncompressed manifest emitted by createVerdantPushDirectDeliverer.
// Other artifact shapes remain in ciphertext custody for their respective consumers.
function isChatManifest(value: Record<string, unknown> | null): boolean {
  return (
    !!value &&
    value.schema === 'verdant/file-manifest/1' &&
    typeof value.label === 'string' &&
    value.label.startsWith('direct-') &&
    !value.wrapsManifest &&
    !value.contentEncoding &&
    Number.isSafeInteger(value.size) &&
    Number(value.size) > 0 &&
    Array.isArray(value.chunks) &&
    value.chunks.length > 0 &&
    value.chunks.length <= 64 &&
    Number(value.size) <= value.chunks.length * PushEngine.MAX_PLAINTEXT
  );
}
async function drain(admit: Admit, relay: RelayReceipt): Promise<void> {
  const raw = await open('verdant-push-inbox-v1', (db) =>
    db.createObjectStore('incoming', { keyPath: 'id', autoIncrement: true }),
  );
  try {
    const journal = await open('verdant-browser-chat-push-v1', (db) => {
      const blocks = db.createObjectStore('blocks', { keyPath: ['scope', 'cid'] });
      blocks.createIndex('state', 'state');
      db.createObjectStore('progress');
    });
    try {
      // This origin-wide inbox also belongs to other artifact consumers. A per-consumer
      // cursor leaves their source bytes intact and reuses content-addressed chunks.
      let after: number =
        (await result(journal.transaction('progress').objectStore('progress').get('raw'))) ?? 0;
      for (;;) {
        const frames: Frame[] = await result(
          raw
            .transaction('incoming')
            .objectStore('incoming')
            .getAll(IDBKeyRange.lowerBound(after, true), 32),
        );
        if (!frames.length) break;
        for (const frame of frames) {
          after = frame.id;
          const base = new URL('./push/', document.baseURI).href;
          if (
            typeof frame.scope !== 'string' ||
            !frame.scope.startsWith(base) ||
            !/^[a-z0-9_-]+\/$/.test(frame.scope.slice(base.length)) ||
            !Array.isArray(frame.bytes) ||
            frame.bytes.length === 0 ||
            frame.bytes.length > PushEngine.MAX_PLAINTEXT
          )
            continue;
          const bytes = Uint8Array.from(frame.bytes);
          const cid = await PushEngine.cidOf(bytes);
          const value = parse(bytes);
          const tx = journal.transaction(['blocks', 'progress'], 'readwrite');
          const done = committed(tx);
          const store = tx.objectStore('blocks');
          const seen = store.get([frame.scope, cid]);
          seen.onsuccess = () => {
            if (seen.result?.state === 'admitted' && seen.result.receipt)
              store.put({ ...seen.result, state: 'ack-owed' });
            if (!seen.result)
              store.add({
                scope: frame.scope,
                cid,
                bytes,
                state: isChat(value) || isChatManifest(value) ? 'pending' : 'chunk',
              } satisfies Block);
          };
          tx.objectStore('progress').put(after, 'raw');
          await done;
        }
      }
      const blocks = () => journal.transaction('blocks').objectStore('blocks');
      const keys = await result(blocks().index('state').getAllKeys('pending'));
      for (const key of keys) {
        const root: Block | undefined = await result(blocks().get(key));
        if (!root || root.state !== 'pending') continue;
        let bytes = root.bytes;
        if (isChatManifest(parse(bytes))) {
          try {
            bytes = await PushEngine.receiveFile(
              root.cid,
              async (cid: string) =>
                (await result<Block | undefined>(blocks().get([root.scope, cid])))?.bytes,
            );
          } catch {
            continue;
          } // Arrival order and missing chunks are recoverable.
        }
        const packet = parse(bytes);
        if (!packet || !isChat(packet)) continue;
        const receipt = await admit(root.scope, packet);
        if (!receipt) continue;
        const tx = journal.transaction('blocks', 'readwrite');
        const done = committed(tx);
        tx.objectStore('blocks').put(
          typeof receipt === 'string'
            ? { ...root, state: receipt }
            : ({ ...root, state: 'ack-owed', receipt } satisfies Block),
        );
        await done;
      }
      const owed = await result(blocks().index('state').getAllKeys('ack-owed'));
      for (const key of owed) {
        const record: Block | undefined = await result(blocks().get(key));
        if (!record?.receipt || record.state !== 'ack-owed') continue;
        if (!(await relay(record.scope, record.receipt).catch(() => false))) continue;
        const tx = journal.transaction('blocks', 'readwrite');
        const done = committed(tx);
        tx.objectStore('blocks').put({ ...record, state: 'admitted' });
        await done;
      }
    } finally {
      journal.close();
    }
  } finally {
    raw.close();
  }
}
export function startBrowserPushInbox(
  admit: Admit,
  relay: RelayReceipt,
  failed: (error: unknown) => void,
): () => void {
  let busy = false;
  let dirty = false;
  const wake = () => {
    dirty = true;
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        while (dirty) {
          dirty = false;
          await drain(admit, relay);
        }
      } catch (error) {
        failed(error);
      } finally {
        busy = false;
        if (dirty) wake();
      }
    })();
  };
  const workerScript = new URL(PUSH_SW_URL, document.baseURI).href;
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (
      event.origin === location.origin &&
      event.source instanceof ServiceWorker &&
      event.source.scriptURL === workerScript &&
      event.data?.type === 'verdant/push-frame/1'
    )
      wake();
  });
  window.addEventListener('pageshow', wake);
  window.addEventListener('online', wake);
  wake();
  return wake;
}
