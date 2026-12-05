import {
  EncryptedArchiveConflict,
  listEncryptedArchiveKeys,
  loadEncryptedChatArchive,
  saveEncryptedChatArchive,
} from './verdantEncryptedChat';
import type { EnrolledPeerPushSubscription as Route } from './verdantPushClient';

interface Binding {
  owner: string;
  key: JsonWebKey;
  prefix: string;
}
interface RouteRecord {
  owner: string;
  peer: string;
  route: Route | null;
}
const LEGACY = 'verdant:enrolled-push-subs:v1';
function active(route: Route | null | undefined): Route | null {
  return route && !route.revoked && route.authorized !== false ? route : null;
}
function sameOffer(a: Route | null | undefined, b: Route): boolean {
  return a?.endpoint === b.endpoint && a.keys.p256dh === b.keys.p256dh && a.keys.auth === b.keys.auth;
}

/** Browser-owned subscriptions. A null entry permanently shadows the corresponding legacy route. */
export class DurableBrowserPushRoutes {
  constructor(private readonly roomNamespace?: string) {}

  private unbound = new Map<string, Route>();
  private binding?: Binding;
  private failed = false;
  private ready: Promise<void> = Promise.resolve();
  private cache = new Map<string, Route | null>();
  private writes = new Map<string, Promise<void>>();

  bind(owner: string, key: JsonWebKey): Promise<void> {
    if (typeof document !== 'undefined' && typeof indexedDB === 'undefined')
      return Promise.reject(new Error('Durable browser enrollment requires IndexedDB'));
    if (!key.x || !key.d)
      return Promise.reject(new Error('Push route storage requires the active local HPKE key'));
    if (!this.failed && this.binding?.owner === owner && this.binding.key.x === key.x) return this.ready;
    const b: Binding = { owner, key, prefix: this.roomNamespace
      ? 'stitch-room-push-routes-v1/' + owner + '/' + key.x + '/' + this.roomNamespace + '/'
      : 'stitch-enrolled-push-v1/' + owner + '/' + key.x + '/' };
    this.binding = b;
    this.failed = false;
    this.cache.clear();
    this.writes.clear();
    this.ready = this.restore(b).catch((e) => {
      if (this.binding === b) this.failed = true;
      throw e;
    });
    return this.ready;
  }
  private async restore(b: Binding) {
    let after = '';
    do {
      const keys = await listEncryptedArchiveKeys(b.prefix, after, 32);
      for (const k of keys) await this.read(b, k.slice(b.prefix.length));
      if (keys.length < 32) break;
      after = keys[keys.length - 1]!;
    } while (this.binding === b);
  }
  private async read(
    b: Binding,
    peer: string,
    observed?: (version: string | null) => void,
  ): Promise<Route | null> {
    const row = await loadEncryptedChatArchive<RouteRecord>(b.prefix + peer, b.key, true, observed);
    if (
      row &&
      (row.owner !== b.owner || row.peer !== peer || (row.route && row.route.recipientPrismId !== peer))
    )
      throw Error('Push route identity mismatch');
    const route = active(row?.route);
    if (this.binding === b) this.cache.set(peer, route);
    return route;
  }
  private async write(b: Binding, peer: string, route: Route | null, onlyIf?: Route): Promise<void> {
    let version: string | null | undefined;
    if (onlyIf) {
      const current = await this.read(b, peer, (v) => {
        version = v;
      });
      if (!sameOffer(current, onlyIf) || (onlyIf.roomOfferId && current?.roomOfferId !== onlyIf.roomOfferId)) return;
    }
    try {
      await saveEncryptedChatArchive(
        b.prefix + peer,
        { owner: b.owner, peer, route } satisfies RouteRecord,
        b.key.x!,
        { expectedVersion: version, durability: 'strict' },
      );
    } catch (e) {
      if (e instanceof EncryptedArchiveConflict && onlyIf) {
        await this.read(b, peer);
        return;
      }
      throw e;
    }
    if (this.binding === b) this.cache.set(peer, route);
  }
  private enqueue(b: Binding, peer: string, run: () => Promise<void>): Promise<void> {
    const previous = this.writes.get(peer) ?? Promise.resolve();
    const ready = this.ready;
    const done = previous
      .catch(() => {})
      .then(async () => {
        await ready;
        if (this.binding !== b) throw Error('Active push route identity changed');
        await run();
        if (this.binding !== b) throw Error('Active push route identity changed');
      });
    this.writes.set(peer, done);
    const clear = () => {
      if (this.writes.get(peer) === done) this.writes.delete(peer);
    };
    void done.then(clear, clear);
    return done;
  }
  register(sub: Route): Promise<void> {
    const b = this.binding;
    if (!b) {
      if (typeof window !== 'undefined')
        return Promise.reject(Error('An active browser identity is required for enrollment'));
      this.unbound.set(sub.recipientPrismId, sub);
      return Promise.resolve();
    }
    if (!sub.recipientPrismId || !sub.endpoint || !sub.keys?.p256dh || !sub.keys.auth)
      return Promise.reject(Error('Incomplete enrollment'));
    return this.enqueue(b, sub.recipientPrismId, async () => {
      await this.write(b, sub.recipientPrismId, active(sub));
      if (this.roomNamespace) return;
      // Old releases persisted routes without an owning identity. A newly enrolled matching
      // destination proves this route can be moved. Never import the rest by association.
      try {
        const storage = typeof window === 'undefined' ? undefined : window.localStorage;
        const raw = storage?.getItem(LEGACY);
        if (!raw) return;
        const prior = JSON.parse(raw);
        if (
          prior?.[sub.recipientPrismId]?.signedBy !== sub.signedBy ||
          !sameOffer(prior[sub.recipientPrismId], sub)
        )
          return;
        delete prior[sub.recipientPrismId];
        if (storage?.getItem(LEGACY) !== raw) return;
        if (Object.keys(prior).length) storage.setItem(LEGACY, JSON.stringify(prior));
        else storage.removeItem(LEGACY);
      } catch {
        /* the authoritative encrypted record already committed */
      }
    });
  }
  get(peer: string): Route | null {
    return this.binding ? active(this.cache.get(peer)) : active(this.unbound.get(peer));
  }
  async current(peer: string): Promise<Route | null> {
    const b = this.binding;
    if (!b) return active(this.unbound.get(peer));
    await this.ready;
    await this.writes.get(peer);
    const route = await this.read(b, peer);
    return this.binding === b ? route : null;
  }
  revoke(peer: string, original?: Route): Promise<void> {
    const b = this.binding;
    if (!b) {
      if (!original || sameOffer(active(this.unbound.get(peer)), original)) this.unbound.delete(peer);
      return Promise.resolve();
    }
    return this.enqueue(b, peer, () => this.write(b, peer, null, original));
  }
  remove(peer: string): Promise<void> {
    if (!this.binding) {
      this.unbound.delete(peer);
      return Promise.resolve();
    }
    return this.revoke(peer);
  }
}
