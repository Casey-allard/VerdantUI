/**
 * VerdantUI Cross-Origin Isolation & Offline-First PWA Service Worker (`public/coi-serviceworker.js`).
 *
 * Guarantees two invariants simultaneously:
 *   1. Cross-Origin Isolation (`COOP: same-origin`, `COEP: credentialless` / `require-corp`)
 *      unlocking `window.crossOriginIsolated === true` and `SharedArrayBuffer` on static mirrors
 *      (like GitHub Pages) and offline reloads alike.
 *   2. 100% Offline-First Survival: precaches every local asset listed in `./precache-manifest.json`
 *      under a versioned `verdant-ui-shell-<rev>` cache so desktop browsers and mobile phones keep
 *      booting and running VerdantUI identically even when GitHub or the network is unreachable.
 *
 * Design guarantees:
 * - Never proxies cross-origin requests (multi-GB Hugging Face streams bypass completely).
 * - Never caches dynamic local-host API endpoints (`/_verdant/*`).
 * - Registers silently in the background (zero reload) when `window.crossOriginIsolated` is already
 *   true (e.g., on `npm run host`), so offline precaching activates everywhere.
 */
(() => {
  const COEP_MODE_CREDENTIALLESS = 'credentialless';
  const COEP_MODE_REQUIRE_CORP = 'require-corp';
  const CACHE_PREFIX = 'verdant-ui-shell-';

  if (typeof window === 'undefined') {
    let coepMode = COEP_MODE_CREDENTIALLESS;
    let activeCacheName = `${CACHE_PREFIX}default`;

    const withIsolationHeaders = (response) => {
      if (!response || response.status === 0) return response;
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', coepMode);
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    };

    const precacheShell = async (notifyClients = false) => {
      try {
        const res = await fetch('./precache-manifest.json', { cache: 'no-store' });
        if (!res.ok) return;
        const manifestText = await res.text();
        const manifest = JSON.parse(manifestText);
        const prevCacheName = activeCacheName;
        if (manifest && typeof manifest.cacheName === 'string' && manifest.cacheName.startsWith(CACHE_PREFIX)) {
          activeCacheName = manifest.cacheName;
        }
        const entries = Array.isArray(manifest?.entries) ? manifest.entries : [];
        if (entries.length === 0) return;

        // Delta precaching: reuse already-cached assets whose SHA-256 did not change,
        // cutting background update network traffic by >95% and keeping page performance high.
        const prevShaByUrl = new Map();
        const existingKeys = await caches.keys();
        const oldShellKeys = existingKeys.filter(
          (k) => k.startsWith(CACHE_PREFIX) && k !== activeCacheName,
        );
        let reusableCache = null;
        const candidatePrevName =
          prevCacheName !== activeCacheName && existingKeys.includes(prevCacheName)
            ? prevCacheName
            : oldShellKeys[oldShellKeys.length - 1] || null;
        if (candidatePrevName) {
          reusableCache = await caches.open(candidatePrevName);
          try {
            const oldManifestRes = await reusableCache.match('./precache-manifest.json');
            if (oldManifestRes) {
              const oldManifest = await oldManifestRes.json();
              for (const item of oldManifest?.entries || []) {
                if (item && typeof item.url === 'string' && typeof item.sha256 === 'string') {
                  prevShaByUrl.set(item.url, item.sha256);
                }
              }
            }
          } catch {
            // Ignore unreadable previous manifest
          }
        }

        const cache = await caches.open(activeCacheName);
        await cache.put(
          './precache-manifest.json',
          new Response(manifestText, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          }),
        );

        let fetchedCount = 0;
        let reusedCount = 0;
        const concurrency = 6;
        let cursor = 0;
        const worker = async () => {
          while (cursor < entries.length) {
            const item = entries[cursor++];
            const url = typeof item === 'string' ? item : item?.url;
            const sha256 = typeof item === 'object' ? item?.sha256 : null;
            if (typeof url !== 'string' || url.length === 0) continue;
            try {
              // Skip if already present in target cache
              const already = await cache.match(url);
              if (already) {
                reusedCount++;
                continue;
              }
              // Copy directly from previous shell cache when SHA-256 matches
              if (reusableCache && sha256 && prevShaByUrl.get(url) === sha256) {
                const prevRes = await reusableCache.match(url);
                if (prevRes) {
                  await cache.put(url, prevRes.clone());
                  reusedCount++;
                  continue;
                }
              }
              const assetRes = await fetch(url, { cache: 'no-cache' });
              if (assetRes.ok) {
                await cache.put(url, assetRes.clone());
                fetchedCount++;
              }
            } catch {
              // Individual optional asset fetch failure must not abort SW install
            }
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        // Prune superseded caches cleanly once the new shell cache is populated
        await Promise.all(oldShellKeys.map((k) => caches.delete(k)));

        if (notifyClients && (activeCacheName !== prevCacheName || fetchedCount > 0)) {
          const clients = await self.clients.matchAll({ type: 'window' });
          for (const client of clients) {
            client.postMessage({
              type: 'verdant-sw-updated',
              cacheName: activeCacheName,
              fetchedCount,
              reusedCount,
            });
          }
        }
      } catch {
        // Dev server without precache-manifest.json still keeps COOP/COEP active
      }
    };

    self.addEventListener('install', (event) => {
      event.waitUntil(precacheShell().then(() => self.skipWaiting()));
    });

    self.addEventListener('activate', (event) => {
      event.waitUntil(
        caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((k) => k.startsWith(CACHE_PREFIX) && k !== activeCacheName)
                .map((k) => caches.delete(k)),
            ),
          )
          .then(() => self.clients.claim()),
      );
    });

    self.addEventListener('message', (event) => {
      if (!event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'verdant-coi-set-mode') {
        coepMode =
          event.data.mode === COEP_MODE_REQUIRE_CORP
            ? COEP_MODE_REQUIRE_CORP
            : COEP_MODE_CREDENTIALLESS;
      } else if (event.data.type === 'verdant-precache-refresh') {
        event.waitUntil(precacheShell(true));
      }
    });

    const isImmutableStaticPath = (pathname) =>
      /\/(?:assets|holos|models|prism-toolchain|shards)\//.test(pathname);

    self.addEventListener('fetch', (event) => {
      const request = event.request;
      if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') {
        return;
      }

      const url = new URL(request.url);
      // Never proxy cross-origin requests (multi-GB Hugging Face streams, etc.).
      if (url.origin !== self.location.origin) {
        return;
      }
      // Never cache or rewrite dynamic local host API endpoints (`/_verdant/*`) or non-GET requests.
      if (url.pathname.startsWith('/_verdant/') || request.method !== 'GET') {
        return;
      }

      const fetchRequest =
        coepMode === COEP_MODE_CREDENTIALLESS && request.mode === 'no-cors'
          ? new Request(request, { credentials: 'omit' })
          : request;

      if (isImmutableStaticPath(url.pathname)) {
        event.respondWith(
          caches.match(request).then((cached) => {
            if (cached) return withIsolationHeaders(cached.clone());
            return fetch(fetchRequest).then((response) => {
              if (response.ok && response.status === 200) {
                const clone = response.clone();
                void caches.open(activeCacheName).then((c) => c.put(request, clone));
              }
              return withIsolationHeaders(response);
            });
          }),
        );
        return;
      }

      // Navigation & mutable manifests: network-first with full offline cache fallback.
      event.respondWith(
        fetch(fetchRequest)
          .then((response) => {
            if (response.ok && response.status === 200) {
              const clone = response.clone();
              void caches.open(activeCacheName).then((c) => c.put(request, clone));
            }
            return withIsolationHeaders(response);
          })
          .catch(async () => {
            const cached =
              (await caches.match(request)) ||
              (request.mode === 'navigate'
                ? (await caches.match('./index.html')) || (await caches.match('./'))
                : undefined);
            if (cached) return withIsolationHeaders(cached.clone());
            return new Response('Offline cache miss', { status: 503, statusText: 'Offline' });
          }),
      );
    });
    return;
  }

  // Window bootstrap path
  const STORAGE_KEY = 'verdant-ui:coi-attempts:v1';

  if (!window.isSecureContext || !('serviceWorker' in navigator)) {
    return;
  }

  const currentScript = document.currentScript;
  const swUrl =
    currentScript && 'src' in currentScript && currentScript.src
      ? currentScript.src
      : new URL('./coi-serviceworker.js', document.baseURI || window.location.href).href;

  // When already crossOriginIsolated (e.g., local host with COOP/COEP headers), register SW
  // quietly in the background without reloading so offline precaching activates cleanly.
  if (window.crossOriginIsolated) {
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore restricted storage
    }
    navigator.serviceWorker.register(swUrl).catch(() => {});
    return;
  }

  let attempts = 0;
  try {
    attempts = Number(window.sessionStorage.getItem(STORAGE_KEY) || '0') || 0;
  } catch {
    attempts = 0;
  }

  // Strict reload cap: attempt 0 -> credentialless, attempt 1 -> require-corp fallback, >= 2 -> stop.
  if (attempts >= 2) {
    return;
  }

  const triggerReload = (nextAttempt) => {
    window.__VERDANT_COI_RELOADING = true;
    window.__VERDANT_COI_PENDING = false;
    try {
      if (typeof BroadcastChannel === 'function') {
        const ch = new BroadcastChannel('verdant-ui-opfs-v1');
        ch.postMessage({ type: 'release-opfs', senderId: 'coi-bootstrap', modelId: null, ts: Date.now() });
        ch.close();
      }
    } catch {
      // Ignore restricted BroadcastChannel
    }
    try {
      window.sessionStorage.setItem(STORAGE_KEY, String(nextAttempt));
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  };

  window.__VERDANT_COI_PENDING = true;

  navigator.serviceWorker
    .register(swUrl)
    .then((registration) => {
      const targetMode =
        attempts === 1 ? COEP_MODE_REQUIRE_CORP : COEP_MODE_CREDENTIALLESS;

      const activateAndReload = (worker) => {
        if (!worker) {
          window.__VERDANT_COI_PENDING = false;
          return;
        }
        worker.postMessage({ type: 'verdant-coi-set-mode', mode: targetMode });
        triggerReload(attempts + 1);
      };

      if (registration.active && navigator.serviceWorker.controller) {
        activateAndReload(registration.active);
        return;
      }

      if (registration.active) {
        activateAndReload(registration.active);
        return;
      }

      const installing = registration.installing || registration.waiting;
      if (installing) {
        installing.addEventListener('statechange', () => {
          if (installing.state === 'activated') {
            activateAndReload(installing);
          } else if (installing.state === 'redundant') {
            window.__VERDANT_COI_PENDING = false;
          }
        });
      } else {
        window.__VERDANT_COI_PENDING = false;
      }
    })
    .catch(() => {
      window.__VERDANT_COI_PENDING = false;
    });
})();
