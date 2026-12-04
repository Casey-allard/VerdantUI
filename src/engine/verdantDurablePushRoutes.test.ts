import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DurableBrowserPushRoutes } from './verdantDurablePushRoutes';
import type { EnrolledPeerPushSubscription } from './verdantPushClient';

const makeKey = async () =>
  crypto.subtle.exportKey(
    'jwk',
    (await crypto.subtle.generateKey('X25519', true, ['deriveBits'])).privateKey,
  );
const route = (key: string): EnrolledPeerPushSubscription => ({
  recipientPrismId: 'prism:peer',
  endpoint: 'https://push.invalid/' + key,
  signedBy: 'prism:peer',
  authorized: true,
  keys: { p256dh: 'pub-' + key, auth: 'auth-' + key },
  updatedAt: '2026-06-01T00:00:00Z',
});

test('enrollment survives a fresh registry and remains bound to its local HPKE key', async () => {
  const owner = await makeKey(),
    other = await makeKey(),
    peer = route('original');
  const sender = new DurableBrowserPushRoutes();
  await sender.bind('prism:a', owner);
  await sender.register(peer);
  const resumed = new DurableBrowserPushRoutes();
  await resumed.bind('prism:a', owner);
  assert.deepEqual(resumed.get(peer.recipientPrismId), peer);
  await resumed.bind('prism:b', other);
  assert.equal(await resumed.current(peer.recipientPrismId), null);
});

test('an old route cannot revoke a rotation and deletion persists across a second registry', async () => {
  const owner = await makeKey(),
    a = new DurableBrowserPushRoutes(),
    b = new DurableBrowserPushRoutes(),
    old = route('old'),
    next = route('rotated'),
    peer = old.recipientPrismId;
  await a.bind('prism:a', owner);
  await a.register(old);
  await b.bind('prism:a', owner);
  await b.register(next);
  await a.revoke(peer, old);
  assert.deepEqual(await a.current(peer), next);
  await b.remove(peer);
  assert.equal(await a.current(peer), null);
  const resumed = new DurableBrowserPushRoutes();
  await resumed.bind('prism:a', owner);
  assert.equal(resumed.get(peer), null);
});

test('an unbound legacy map cannot select a new local owner; re-enrolling only removes that proven matching route', async () => {
  const routes = new DurableBrowserPushRoutes(),
    owner = await makeKey(),
    r = route('existing');
  const other = { ...route('other'), recipientPrismId: 'prism:sibling', signedBy: 'prism:sibling' };
  const legacyKey = 'verdant:enrolled-push-subs:v1',
    values = new Map<string, string>([
      [legacyKey, JSON.stringify({ [r.recipientPrismId]: r, [other.recipientPrismId]: other })],
    ]);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => values.set(k, v),
        removeItem: (k: string) => values.delete(k),
      },
    },
  });
  try {
    await routes.bind('prism:case', owner);
    assert.equal(await routes.current(r.recipientPrismId), null);
    assert.ok(values.has(legacyKey));
    await routes.register(r);
    assert.deepEqual(await routes.current(r.recipientPrismId), r);
    assert.deepEqual(Object.keys(JSON.parse(values.get(legacyKey)!)), [other.recipientPrismId]);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
