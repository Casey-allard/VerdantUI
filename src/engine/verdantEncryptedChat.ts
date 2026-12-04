/**
 * End-to-End Encrypted Chat & Custody Archive (`src/engine/verdantEncryptedChat.ts`)
 *
 * Thin host glue over Studio's verified `src/generated/studio/push-engine.mjs`
 * (RFC 9180 HPKE `DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305`):
 *   - Seals chat events and thread updates per-recipient so NO plaintext message
 *     bodies, titles, or attachments ever appear on public IPNS or wire logs.
 *   - Persists encrypted chat history in IndexedDB (`verdant-encrypted-archive-v1`)
 *     sealed to the browser profile's own HKDF-derived HPKE key so migrated history
 *     survives reloads and unlinking of legacy plaintext IPNS heads.
 */

import * as PushEngine from '../generated/studio/push-engine.mjs';

export const ENCRYPTED_CHAT_SCHEMA = 'verdant/encrypted-chat/1' as const;
export const SUBSTRATE_PROFILE_SCHEMA = 'verdant/substrate-profile/1' as const;
export const HPKE_SUITE_ID =
  'DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305' as const;

export interface SubstrateProfileRecord {
  readonly schema: typeof SUBSTRATE_PROFILE_SCHEMA;
  readonly prismId: string;
  readonly peerId?: string;
  readonly label?: string;
  readonly kind?: 'human' | 'agent';
  readonly substrates?: readonly string[];
  readonly transports?: readonly string[];
  readonly inboundReach?: string;
  readonly hpkePublicKey: string;
  readonly vapidPublicKey?: string;
  readonly ipnsMailbox?: string;
  readonly publicKeyJwk?: JsonWebKey;
  readonly updatedAt: string;
}

export interface SealedRecipientBox {
  readonly enc: string;
  readonly ct: string;
}

export interface SealedChatEnvelopePayload {
  readonly type: typeof ENCRYPTED_CHAT_SCHEMA;
  readonly schema: typeof ENCRYPTED_CHAT_SCHEMA;
  readonly suite: typeof HPKE_SUITE_ID;
  readonly threadId: string;
  readonly senderPrismId: string;
  readonly at: string;
  readonly recipients: Readonly<Record<string, SealedRecipientBox>>;
}

const te = new TextEncoder();
const td = new TextDecoder();

/**
 * Seals an inner thread payload (create, update, or signed thread-event) to each
 * participant's advertised X25519 HPKE public key via Studio's `sealOffer`.
 */
export async function sealChatPayload(params: {
  readonly threadId: string;
  readonly senderPrismId: string;
  readonly innerPayload: Readonly<Record<string, unknown>>;
  readonly recipientHpkeKeys: Readonly<Record<string, string>>;
  readonly at?: string;
}): Promise<SealedChatEnvelopePayload> {
  const entries = Object.entries(params.recipientHpkeKeys).filter(
    ([id, pk]) => id.startsWith('prism:') && typeof pk === 'string' && pk.length > 0,
  );
  if (entries.length === 0) {
    throw new Error('refused ERR_NO_RECIPIENT_KEYS: at least one recipient HPKE public key is required');
  }
  const plaintext = te.encode(JSON.stringify(params.innerPayload));
  const recipients: Record<string, SealedRecipientBox> = {};
  for (const [prismId, pkB64u] of entries) {
    const pkBytes = PushEngine.unb64u(pkB64u);
    const { enc, ct } = await PushEngine.sealOffer(pkBytes, plaintext);
    recipients[prismId] = {
      enc: PushEngine.b64u(enc),
      ct: PushEngine.b64u(ct),
    };
  }
  return {
    type: ENCRYPTED_CHAT_SCHEMA,
    schema: ENCRYPTED_CHAT_SCHEMA,
    suite: HPKE_SUITE_ID,
    threadId: params.threadId,
    senderPrismId: params.senderPrismId,
    at: params.at ?? new Date().toISOString(),
    recipients,
  };
}

/**
 * Opens a `verdant/encrypted-chat/1` payload for any matching Prism ID in `recipientPrismIds`
 * using the profile's HKDF-derived X25519 HPKE private JWK. Returns `null` if not addressed to us.
 */
export async function openChatPayload<T = Record<string, unknown>>(params: {
  readonly sealed: SealedChatEnvelopePayload;
  readonly recipientPrismIds: readonly string[];
  readonly hpkePrivateJwk: JsonWebKey;
}): Promise<T | null> {
  if (!params.sealed || params.sealed.schema !== ENCRYPTED_CHAT_SCHEMA || !params.sealed.recipients) {
    return null;
  }
  const matchId = params.recipientPrismIds.find((id) =>
    Object.prototype.hasOwnProperty.call(params.sealed.recipients, id),
  );
  if (!matchId) return null;
  const box = params.sealed.recipients[matchId];
  if (!box?.enc || !box?.ct || !params.hpkePrivateJwk?.d) return null;
  const sk = await PushEngine.x25519Private(PushEngine.unb64u(params.hpkePrivateJwk.d));
  const pt = await PushEngine.openOffer(sk, PushEngine.unb64u(box.enc), PushEngine.unb64u(box.ct));
  return JSON.parse(td.decode(pt)) as T;
}

const ARCHIVE_DB_NAME = 'verdant-encrypted-archive-v1';
const ARCHIVE_STORE_NAME = 'sealed';
const memoryArchive = new Map<string, SealedRecipientBox>();

export class EncryptedArchiveConflict extends Error {}

function openArchiveDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ARCHIVE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ARCHIVE_STORE_NAME)) {
        db.createObjectStore(ARCHIVE_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB archive open failed'));
  });
}

function admissionMarkerKey(key: string): string {
  return 'stitch-ipns-admitted-v1/' + key;
}

/** Markers are scoped to the identity, recipient key and signed outer digest in the pending key. */
export async function hasArchivedIpnsPacket(key: string, hpke: JsonWebKey): Promise<boolean> {
  const marker = await loadEncryptedChatArchive<{ admitted: string }>(admissionMarkerKey(key), hpke, true);
  if (marker === null) return false;
  if (marker.admitted !== key) throw new Error('Invalid encrypted mailbox admission marker.');
  return true;
}

async function sealArchiveValue(data: unknown, pk: Uint8Array): Promise<SealedRecipientBox> {
  const { enc, ct } = await PushEngine.sealOffer(pk, te.encode(JSON.stringify(data)));
  return { enc: PushEngine.b64u(enc), ct: PushEngine.b64u(ct) };
}

/**
 * Persists encrypted chat history in IndexedDB sealed to the profile's own HPKE key.
 */
export async function saveEncryptedChatArchive(
  key: string,
  data: unknown,
  hpkePublicB64u: string,
  options: {
    readonly retireKeys?: readonly string[];
    readonly admittedKeys?: readonly string[];
    readonly guardAdmissionWith?: JsonWebKey;
    readonly durability?: IDBTransactionDurability;
    readonly expectedVersion?: string | null;
    readonly committed?: (version: string) => void;
  } = {},
): Promise<void> {
  const pk = PushEngine.unb64u(hpkePublicB64u);
  const box = await sealArchiveValue(data, pk);
  const markers = await Promise.all((options.admittedKeys ?? []).map(async admitted =>
    [admissionMarkerKey(admitted), await sealArchiveValue({ admitted }, pk)] as const));
  const guard = options.guardAdmissionWith;
  const verifyGuard = async () => {
    if (!guard || !await hasArchivedIpnsPacket(key, guard)) throw new Error('Missing encrypted mailbox admission marker.');
  };
  if (typeof indexedDB === 'undefined') {
    if (guard && memoryArchive.has(admissionMarkerKey(key))) return verifyGuard();
    if (options.expectedVersion !== undefined && options.expectedVersion !== (memoryArchive.get(key)?.enc ?? null)) {
      throw new EncryptedArchiveConflict('Encrypted archive changed before commit.');
    }
    memoryArchive.set(key, box);
    for (const [key, marker] of markers) memoryArchive.set(key, marker);
    for (const old of options.retireKeys ?? []) memoryArchive.delete(old);
    options.committed?.(box.enc);
    return;
  }
  const db = await openArchiveDb();
  let alreadyAdmitted = false;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARCHIVE_STORE_NAME, 'readwrite', { durability: options.durability ?? 'default' });
    const store = tx.objectStore(ARCHIVE_STORE_NAME);
    let conflict = false;
    const commit = () => {
      store.put(box, key);
      for (const [key, marker] of markers) store.put(marker, key);
      for (const old of options.retireKeys ?? []) store.delete(old);
    };
    const checkVersion = () => {
      if (options.expectedVersion === undefined) { commit(); return; }
      const prior = store.get(key);
      prior.onsuccess = () => {
        if ((prior.result?.enc ?? null) === options.expectedVersion) commit();
        else { conflict = true; tx.abort(); }
      };
    };
    if (guard) {
      const marker = store.getKey(admissionMarkerKey(key));
      marker.onsuccess = () => {
        if (marker.result !== undefined) alreadyAdmitted = true;
        else checkVersion();
      };
    } else checkVersion();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(conflict ? new EncryptedArchiveConflict('Encrypted archive changed before commit.')
        : tx.error ?? new Error('IndexedDB archive put failed'));
    };
  });
  if (alreadyAdmitted) return verifyGuard();
  options.committed?.(box.enc);
}

/**
 * Loads and decrypts archived chat history from IndexedDB using the profile's own HPKE key.
 */
export async function loadEncryptedChatArchive<T = unknown>(
  key: string,
  hpkePrivateJwk: JsonWebKey,
  strict = false,
  observedVersion?: (version: string | null) => void,
): Promise<T | null> {
  if (!hpkePrivateJwk?.d) return null;
  let box: SealedRecipientBox | null = null;
  if (typeof indexedDB === 'undefined') {
    box = memoryArchive.get(key) ?? null;
  } else {
    try {
      const db = await openArchiveDb();
      box = await new Promise<SealedRecipientBox | null>((resolve, reject) => {
        const tx = db.transaction(ARCHIVE_STORE_NAME, 'readonly');
        const req = tx.objectStore(ARCHIVE_STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as SealedRecipientBox | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB archive get failed'));
        tx.oncomplete = () => db.close();
      });
    } catch (error) {
      if (strict) throw error;
      return null;
    }
  }
  if (!box) { observedVersion?.(null); return null; }
  if (!box.enc || !box.ct) {
    if (strict) throw new Error('Malformed encrypted chat archive.');
    return null;
  }
  try {
    const sk = await PushEngine.x25519Private(PushEngine.unb64u(hpkePrivateJwk.d));
    const pt = await PushEngine.openOffer(sk, PushEngine.unb64u(box.enc), PushEngine.unb64u(box.ct));
    const decoded = JSON.parse(td.decode(pt)) as T;
    observedVersion?.(box.enc);
    return decoded;
  } catch (error) {
    if (strict) throw error;
    return null;
  }
}

/** Capture a finite upper bound for a recovery scan even when another tab keeps appending. */
export async function lastEncryptedArchiveKey(prefix: string): Promise<string | undefined> {
  if (typeof indexedDB === 'undefined') {
    let last: string | undefined;
    for (const key of memoryArchive.keys()) if (key.startsWith(prefix) && (!last || key > last)) last = key;
    return last;
  }
  const db = await openArchiveDb();
  try {
    const range = IDBKeyRange.bound(prefix, prefix + '\uffff', true, true);
    return await new Promise<string | undefined>((resolve, reject) => {
      const request = db.transaction(ARCHIVE_STORE_NAME).objectStore(ARCHIVE_STORE_NAME).openKeyCursor(range, 'prev');
      request.onsuccess = () => resolve(request.result ? String(request.result.key) : undefined);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

/** Enumerate one bounded page of local encrypted records without decrypting the other rooms. */
export async function listEncryptedArchiveKeys(prefix: string, after = '', limit = 16): Promise<string[]> {
  const lower = after.startsWith(prefix) ? after : prefix;
  if (typeof indexedDB === 'undefined') {
    return [...memoryArchive.keys()].filter(key => key.startsWith(prefix) && key > lower).sort().slice(0, limit);
  }
  const db = await openArchiveDb();
  try {
    const range = IDBKeyRange.bound(lower, prefix + '\uffff', true, true);
    return await new Promise<string[]>((resolve, reject) => {
      const read = db.transaction(ARCHIVE_STORE_NAME).objectStore(ARCHIVE_STORE_NAME).getAllKeys(range, limit);
      read.onsuccess = () => resolve(read.result.map(String));
      read.onerror = () => reject(read.error);
    });
  } finally { db.close(); }
}
