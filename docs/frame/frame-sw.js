/* VerdantUI Stitch Blank Frame Virtual File System Service Worker */
const CACHE_NAME = 'verdant-ui-stitch-vfs-v1';
const vfsMap = new Map();

function withIsolationHeaders(mime) {
  return {
    'Content-Type': mime || 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Verdant-Stitch-Vfs': 'verified',
    'Cache-Control': 'no-store',
  };
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  const reply = (payload) => {
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(payload);
    }
  };

  if (data.type === 'MOUNT_CAPSULE_VFS' && Array.isArray(data.files)) {
    event.waitUntil(
      (async () => {
        vfsMap.clear();
        const cache = await caches.open(CACHE_NAME);
        const existingKeys = await cache.keys();
        await Promise.all(existingKeys.map((k) => cache.delete(k)));
        const appBase = new URL('app/', self.registration.scope).href;
        for (const f of data.files) {
          const clean = String(f.path || '').replace(/^\/+/, '');
          if (!clean || clean.includes('..')) continue;
          const bytes = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes);
          const mime = f.mimeType || 'application/octet-stream';
          const targetUrl = new URL(clean, appBase).href;
          vfsMap.set(targetUrl, { bytes, mime });
          await cache.put(targetUrl, new Response(bytes, { status: 200, headers: withIsolationHeaders(mime) }));
        }
        reply({ ok: true, mountedFiles: vfsMap.size, scope: self.registration.scope });
      })().catch((err) => reply({ ok: false, error: String(err) })),
    );
    return;
  }

  if (data.type === 'VFS_STATUS') {
    reply({ ok: true, mountedFiles: vfsMap.size, scope: self.registration.scope });
  }
});

self.addEventListener('fetch', (event) => {
  const reqUrl = new URL(event.request.url);
  const appBase = new URL('app/', self.registration.scope);
  if (reqUrl.origin !== appBase.origin || !reqUrl.pathname.startsWith(appBase.pathname)) {
    return;
  }
  event.respondWith(
    (async () => {
      let lookup = `${reqUrl.origin}${reqUrl.pathname}`;
      if (lookup.endsWith('/')) lookup += 'index.html';
      const mem = vfsMap.get(lookup);
      if (mem) {
        return new Response(mem.bytes, { status: 200, headers: withIsolationHeaders(mem.mime) });
      }
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(lookup);
      if (cached) return cached;
      return new Response(`VerdantUI Frame VFS: path not mounted (${reqUrl.pathname})`, {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    })(),
  );
});
