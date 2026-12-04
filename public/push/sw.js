/**
 * Per-Peer Sub-Scope Web Push Service Worker (`public/push/sw.js`)
 *
 * Registered under `./push/<peerKeyId>/` so the root `./coi-serviceworker.js`
 * (COOP/COEP + offline shell precache) remains completely untouched.
 *
 * Strictly zero hand-written crypto: forwards received push payloads to active
 * VerdantUI window clients and persists undelivered raw push frames in an
 * IndexedDB queue (`verdant-push-inbox-v1`) for immediate verification by
 * Studio's generated `push-engine.mjs`.
 */

const PUSH_DB_NAME = 'verdant-push-inbox-v1';
const PUSH_STORE = 'incoming';

function openPushDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PUSH_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PUSH_STORE)) {
        db.createObjectStore(PUSH_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function persistIncomingFrame(frame) {
  const db = await openPushDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(PUSH_STORE, 'readwrite');
      tx.objectStore(PUSH_STORE).add(frame);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  const bytes = event.data ? new Uint8Array(event.data.arrayBuffer()) : new Uint8Array(0);
  const frame = {
    scope: self.registration.scope,
    receivedAt: new Date().toISOString(),
    bytes: Array.from(bytes),
  };

  event.waitUntil(
    (async () => {
      await persistIncomingFrame(frame);
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const app = new URL('../', self.location.href).href;
      for (const client of clientList) {
        if (!client.url.startsWith(app)) continue;
        client.postMessage({ type: 'verdant/push-frame/1', frame });
      }
    })(),
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        client.postMessage({
          type: 'verdant/push-subscription-changed/1',
          scope: self.registration.scope,
        });
      }
    })(),
  );
});
