// Outgoing contact receipts are signed once and retried unchanged under the issuing profile.
export interface ContactReturnAckAddress {
  readonly digest: string;
  readonly inviterPrismId: string;
  readonly peerPrismId: string;
  readonly inviteId: string;
  readonly returnInviteId: string;
}

export interface ReturnAckStoreState {
  readonly customContacts: readonly {
    readonly prismId: string;
    readonly outgoingReturnAckDigests?: readonly string[];
  }[];
  readonly issuedContactInvites?: readonly { readonly inviteId: string }[];
}

const messagingStateKey = 'verdant_messaging_platform_v1';
function committed(state: ReturnAckStoreState | null, ack: ContactReturnAckAddress): boolean {
  return Boolean(state && !state.issuedContactInvites?.some(item => item.inviteId === ack.inviteId)
    && state.customContacts.some(contact => contact.prismId === ack.peerPrismId
      && contact.outgoingReturnAckDigests?.includes(ack.digest)));
}

type Kv = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
const prefix = (owner: string) => 'verdant.contact-return-ack.v1.' + encodeURIComponent(owner) + '/';
const keyFor = (ack: ContactReturnAckAddress) => prefix(ack.inviterPrismId) +
  [ack.peerPrismId, ack.inviteId, ack.returnInviteId].map(encodeURIComponent).join('/');

export class ContactReturnAckOutbox<T extends ContactReturnAckAddress> {
  private readonly transientConfirmed = new Set<string>();
  private readonly transient = new Map<string,string>();
  private readonly drains = new Map<string,Promise<void>>();
  private readonly storage: () => Kv | undefined;

  constructor(storage: () => Kv | undefined) { this.storage = storage; }

  stage(ack: T, persistent: boolean): T {
    const key = keyFor(ack);
    if (!persistent) {
      const prior = this.transient.get(key);
      if (prior != null) return JSON.parse(prior) as T;
      this.transient.set(key, JSON.stringify(ack));
      return ack;
    }
    const db = this.storage();
    if (!db) throw new Error('Contact receipt cannot be saved on this device.');
    const prior = db.getItem(key);
    if (prior != null) return JSON.parse(prior) as T;
    const bytes = JSON.stringify(ack);
    db.setItem(key, bytes);
    if (db.getItem(key) !== bytes) throw new Error('Contact receipt persistence failed.');
    return ack;
  }

  commit(ack: T, state: ReturnAckStoreState, persistent: boolean): void {
    if (!committed(state, ack)) throw new Error('Missing contact decision for this return receipt.');
    if (!persistent) {
      this.transientConfirmed.add(ack.digest);
      return;
    }
    const db = this.storage();
    if (!db || db.getItem(keyFor(ack)) !== JSON.stringify(ack)) throw new Error('Return receipt has not been staged.');
    // localStorage's single item replacement commits the contact, consumed invite and receipt together.
    db.setItem(messagingStateKey, JSON.stringify(state));
  }

  removePeer(owner: string, peer: string): void {
    const starts = prefix(owner) + encodeURIComponent(peer) + '/';
    const db = this.storage();
    for (const key of this.keys(db, starts)) {
      db?.removeItem(key);
      this.transient.delete(key);
    }
  }

  private keys(db: Kv | undefined, starts: string): string[] {
    const all = new Set(this.transient.keys());
    if (db) for (let i = 0; i < db.length; i++) {
      const key = db.key(i);
      if (key != null) all.add(key);
    }
    return [...all].filter(k => k.startsWith(starts));
  }

  flush(owner: string, publish: (ack: T) => Promise<boolean>): Promise<void> {
    const active = this.drains.get(owner);
    if (active) return active;
    const work = Promise.resolve().then(async () => {
      const db = this.storage();
      for (const key of this.keys(db, prefix(owner))) {
        const persistent = db?.getItem(key);
        const raw = persistent ?? this.transient.get(key);
        if (!raw) continue;
        let ack: T;
        try { ack = JSON.parse(raw) as T; } catch { continue; }
        if (persistent != null) {
          const current = db?.getItem(messagingStateKey);
          if (!current) continue;
          try { if (!committed(JSON.parse(current), ack)) continue; } catch { continue; }
        } else if (!this.transientConfirmed.has(ack.digest)) continue;
        if (ack.inviterPrismId !== owner || keyFor(ack) !== key) continue;
        let sent = false;
        try { sent = await publish(ack); } catch { /* Retry on the next normal poll. */ }
        if (!sent) continue;
        if (persistent != null && db?.getItem(key) === raw) db.removeItem(key);
        if (this.transient.get(key) === raw) this.transient.delete(key);
        this.transientConfirmed.delete(ack.digest);
      }
    }).finally(() => { this.drains.delete(owner); });
    this.drains.set(owner, work);
    return work;
  }
}
