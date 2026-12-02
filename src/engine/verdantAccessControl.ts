/**
 * Sovereign Contacts, Invites, Helper Delegation & Granular Permissions (`DEC-028`)
 *
 * Implements standards-grounded access separation for VerdantUI:
 *   1. One-time Contact Invites (JSContact RFC 9553 aligned) that ONLY exchange signed
 *      contact cards for the Address Book — ZERO sync-channel secrets, ZERO thread/Space
 *      membership grants.
 *   2. Strict separation between personal Device Sync (human's own devices) and external
 *      Contact Invites, with 1-click channel rotation to retire legacy links.
 *   3. Helper (agent) delegation under the human's Prism ID: every helper starts with
 *      ZERO access (default-deny) and receives explicit, revocable, per-resource signed
 *      capability grants (`read`, `write`, `share`, `approve`) aligned with VE-70.
 *   4. ActivityStreams 2.0 audience scoping (`to`, `cc`, `bto`, `bcc`) checked mechanically
 *      before admitting members or sharing threads/Spaces.
 */

import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import type { PrismInstanceIdentity } from './stitchKernelCustody';

export const CONTACT_INVITE_SCHEMA = 'verdant/contact-invite/1' as const;
export const CONTACT_RETURN_ACK_SCHEMA = 'verdant/contact-return-ack/1' as const;
export const PERMISSION_GRANT_SCHEMA = 'verdant/permission-grant/1' as const;

export type HelperCapability = 'read' | 'write' | 'share' | 'approve';
export type ProtectedResourceKind = 'thread' | 'space' | 'gallery' | 'sync' | 'studio';

/**
 * Signed JSContact (RFC 9553) aligned one-time Address Book invite card.
 * Intentionally carries ZERO syncTopic, relay credentials, or thread/Space access.
 */
export interface SignedContactInviteCard {
  readonly schema: typeof CONTACT_INVITE_SCHEMA;
  readonly '@type': 'Card';
  readonly version: '1.0';
  readonly uid: string;
  readonly inviteId: string;
  /** Optional `inviteId` from the peer's initial card when sending a mutual return card. */
  readonly inReplyTo?: string;
  readonly kind: 'human' | 'agent';
  readonly name: { readonly full: string };
  readonly handle?: string;
  readonly note?: string;
  /** The sender's public mailbox (`k51…`), so the recipient can follow them before sharing a thread. */
  readonly ipnsMailbox?: string;
  readonly onlineServices: {
    readonly verdant: {
      readonly service: 'verdant';
      readonly user: string;
    };
  };
  readonly cryptoKeys: {
    readonly p256: JsonWebKey;
  };
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly digest: string;
  readonly signatureHex: string;
}

export interface SignedContactReturnAck {
  readonly schema: typeof CONTACT_RETURN_ACK_SCHEMA;
  readonly issuerPrismId: string;
  readonly peerPrismId: string;
  readonly inviteId: string;
  readonly returnInviteId: string;
  readonly acknowledgedAt: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly digest: string;
  readonly signatureHex: string;
}

export interface SignedPermissionGrant {
  readonly schema: typeof PERMISSION_GRANT_SCHEMA;
  readonly grantId: string;
  readonly delegatorPrismId: string;
  readonly delegatePrismId: string;
  readonly resourceKind: ProtectedResourceKind;
  readonly resourceId: string;
  readonly capabilities: readonly HelperCapability[];
  readonly grantedAt: string;
  readonly expiresAt?: string;
  readonly revokedAt?: string;
  readonly digest: string;
  readonly signatureHex: string;
  readonly publicKeyJwk: JsonWebKey;
}

export interface ActivityStreamsAudience {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bto: readonly string[];
  readonly bcc: readonly string[];
}

export interface HelperAccessDecision {
  readonly allowed: boolean;
  readonly grantId?: string;
  readonly reason: string;
}

const VALID_CAPABILITIES: ReadonlySet<string> = new Set<HelperCapability>([
  'read',
  'write',
  'share',
  'approve',
]);

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('invalid hex encoding');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64u: string): string {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function signPayload(identity: PrismInstanceIdentity, payload: unknown): Promise<{
  readonly digest: string;
  readonly signatureHex: string;
}> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('refused: SubtleCrypto unavailable for signing');
  }
  const canonical = canonicalJson(payload);
  const digest = blake3Digest(canonical);
  const privateKey = await subtle.importKey(
    'jwk',
    identity.privateKeyJwk as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privateKey,
      new TextEncoder().encode(digest),
    ),
  );
  return { digest, signatureHex: bytesToHex(sig) };
}

async function verifySignature(
  publicKeyJwk: JsonWebKey,
  digest: string,
  signatureHex: string,
): Promise<boolean> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return false;
  try {
    const verifyKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const sigBytes = hexToBytes(signatureHex);
    const sigBuf = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer;
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      sigBuf,
      new TextEncoder().encode(digest),
    );
  } catch {
    return false;
  }
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure-JS FIPS 180-4 SHA-256 hex digest for synchronous key-to-Prism-ID binding. */
export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * Synchronous P-256 key-to-Prism-ID binding check (`T1`/`T3`): verifies the 8-hex suffix
 * equals the first 8 hex chars of `SHA-256(JSON.stringify({ x, y }))`.
 */
export function prismIdMatchesP256KeySync(prismId: string, jwk: JsonWebKey): boolean {
  if (typeof jwk?.x !== 'string' || !jwk.x.length || typeof jwk?.y !== 'string' || !jwk.y.length) {
    return false;
  }
  const match = /^prism:(?:[a-z0-9-]+-)?([0-9a-f]{8})$/i.exec(prismId.trim());
  if (!match) return false;
  const fp = sha256HexSync(JSON.stringify({ x: jwk.x, y: jwk.y })).slice(0, 8);
  return match[1].toLowerCase() === fp;
}

/**
 * Verifies that a Prism ID's 8-hex fingerprint suffix matches the SHA-256 of the
 * canonical ECDSA P-256 public key coordinates `{ x, y }` (`T1`).
 */
export async function prismIdMatchesP256Key(prismId: string, jwk: JsonWebKey): Promise<boolean> {
  return prismIdMatchesP256KeySync(prismId, jwk);
}

export const prismIdBindsKey = prismIdMatchesP256Key;

/**
 * Generates a signed, one-time JSContact (RFC 9553) Address Book invite card.
 * Never embeds sync topics, relay tokens, or thread/Space access.
 */
export async function createContactInviteCard(
  identity: PrismInstanceIdentity,
  options: {
    readonly displayName: string;
    readonly kind?: 'human' | 'agent';
    readonly handle?: string;
    readonly note?: string;
    readonly ttlHours?: number;
    readonly ipnsMailbox?: string;
    readonly inReplyTo?: string;
  },
): Promise<SignedContactInviteCard> {
  const now = Date.now();
  const ttlMs = Math.max(1, options.ttlHours ?? 72) * 3_600_000;
  const randBytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(randBytes);
  const inviteId = `inv-${bytesToHex(randBytes)}`;
  const unsigned = {
    schema: CONTACT_INVITE_SCHEMA,
    '@type': 'Card' as const,
    version: '1.0' as const,
    uid: identity.prismId,
    inviteId,
    ...(options.inReplyTo?.trim() ? { inReplyTo: options.inReplyTo.trim() } : {}),
    kind: options.kind ?? 'human',
    name: { full: options.displayName.trim() || identity.prismId },
    ...(options.handle?.trim() ? { handle: options.handle.trim() } : {}),
    ...(options.note?.trim() ? { note: options.note.trim().slice(0, 160) } : {}),
    ...(options.ipnsMailbox && /^k51[0-9a-z]{50,70}$/.test(options.ipnsMailbox) ? { ipnsMailbox: options.ipnsMailbox } : {}),
    onlineServices: {
      verdant: {
        service: 'verdant' as const,
        user: identity.prismId,
      },
    },
    cryptoKeys: {
      p256: identity.publicKeyJwk,
    },
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  };
  const { digest, signatureHex } = await signPayload(identity, unsigned);
  return {
    ...unsigned,
    digest,
    signatureHex,
  };
}

export function encodeContactInviteUrl(baseUrl: string, card: SignedContactInviteCard): string {
  const cleanBase = baseUrl.split('#')[0];
  const encoded = toBase64Url(JSON.stringify(card));
  return `${cleanBase}#contact-invite=${encoded}`;
}

export async function verifyContactInviteCard(
  raw: unknown,
  nowMs = Date.now(),
): Promise<{ readonly ok: true; readonly card: SignedContactInviteCard } | { readonly ok: false; readonly reason: string }> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'refused: contact invite must be a JSON object' };
  }
  const obj = raw as Record<string, unknown>;
  // Strictly refuse any invite attempting to smuggle personal sync-channel credentials or grants
  if ('syncTopic' in obj || 'relayUrl' in obj || 'threadId' in obj || 'spaceId' in obj) {
    return {
      ok: false,
      reason: 'refused: contact invite must carry only an Address Book card (no sync channel or resource grants)',
    };
  }
  if (obj.schema !== CONTACT_INVITE_SCHEMA || obj['@type'] !== 'Card' || obj.version !== '1.0') {
    return { ok: false, reason: 'refused: unsupported contact invite card schema' };
  }
  const card = raw as SignedContactInviteCard;
  if (!card.uid?.startsWith('prism:') || !card.inviteId || !card.cryptoKeys?.p256) {
    return { ok: false, reason: 'refused: contact invite missing Prism ID or public key' };
  }
  if (card.inReplyTo !== undefined && !(typeof card.inReplyTo === 'string' && /^inv-[0-9a-f]{8,32}$/.test(card.inReplyTo))) {
    return { ok: false, reason: 'refused: contact invite inReplyTo must be a valid inviteId' };
  }
  const keyBound = await prismIdMatchesP256Key(card.uid, card.cryptoKeys.p256);
  if (!keyBound) {
    return {
      ok: false,
      reason: 'refused ERR_CONTACT_KEY_MISMATCH: contact invite Prism ID does not match its P-256 public key',
    };
  }
  if (card.ipnsMailbox !== undefined && !(typeof card.ipnsMailbox === 'string' && /^k51[0-9a-z]{50,70}$/.test(card.ipnsMailbox))) {
    return { ok: false, reason: 'refused: contact invite mailbox must be a k51 IPNS name' };
  }
  const expMs = Date.parse(card.expiresAt);
  if (!Number.isFinite(expMs) || expMs < nowMs) {
    return { ok: false, reason: 'refused: contact invite has expired' };
  }
  const { digest, signatureHex, ...unsigned } = card;
  const expectedDigest = blake3Digest(canonicalJson(unsigned));
  if (digest !== expectedDigest) {
    return { ok: false, reason: 'refused: contact invite digest mismatch' };
  }
  const sigOk = await verifySignature(card.cryptoKeys.p256, digest, signatureHex);
  if (!sigOk) {
    return { ok: false, reason: 'refused: contact invite signature failed verification' };
  }
  return { ok: true, card };
}

export async function parseContactInviteFromHash(
  hash: string,
  nowMs = Date.now(),
): Promise<{ readonly ok: true; readonly card: SignedContactInviteCard } | { readonly ok: false; readonly reason: string } | null> {
  const clean = hash.replace(/^#/, '');
  const params = new URLSearchParams(clean);
  const encoded = params.get('contact-invite');
  if (!encoded) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(encoded)) as unknown;
    return await verifyContactInviteCard(parsed, nowMs);
  } catch (err) {
    return {
      ok: false,
      reason: `refused: malformed contact invite link (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

/**
 * Creates a signed, revocable per-resource permission grant delegating explicit capabilities
 * from a human Prism ID to a linked helper Prism ID (default-deny for anything not granted).
 */
export async function createSignedPermissionGrant(
  humanIdentity: PrismInstanceIdentity,
  params: {
    readonly delegatePrismId: string;
    readonly resourceKind: ProtectedResourceKind;
    readonly resourceId: string;
    readonly capabilities: readonly HelperCapability[];
    readonly expiresAt?: string;
  },
): Promise<SignedPermissionGrant> {
  const delegate = params.delegatePrismId.trim();
  if (!delegate.startsWith('prism:') || delegate === humanIdentity.prismId) {
    throw new Error('refused: delegatePrismId must be a distinct Prism ID');
  }
  const caps = Array.from(
    new Set(params.capabilities.filter((c): c is HelperCapability => VALID_CAPABILITIES.has(c))),
  ).sort() as HelperCapability[];
  const rand = new Uint8Array(6);
  globalThis.crypto.getRandomValues(rand);
  const unsigned = {
    schema: PERMISSION_GRANT_SCHEMA,
    grantId: `grt-${bytesToHex(rand)}`,
    delegatorPrismId: humanIdentity.prismId,
    delegatePrismId: delegate,
    resourceKind: params.resourceKind,
    resourceId: params.resourceId.trim(),
    capabilities: caps,
    grantedAt: new Date().toISOString(),
    ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
    publicKeyJwk: humanIdentity.publicKeyJwk,
  };
  const { digest, signatureHex } = await signPayload(humanIdentity, unsigned);
  return {
    ...unsigned,
    digest,
    signatureHex,
  };
}

/**
 * Default-deny mechanical access check for a linked helper on a specific resource.
 */
export function evaluateHelperAccess(
  grants: readonly SignedPermissionGrant[],
  query: {
    readonly delegatePrismId: string;
    readonly resourceKind: ProtectedResourceKind;
    readonly resourceId: string;
    readonly capability: HelperCapability;
    readonly nowMs?: number;
  },
): HelperAccessDecision {
  const now = query.nowMs ?? Date.now();
  for (const g of grants) {
    if (g.revokedAt) continue;
    if (g.expiresAt && Date.parse(g.expiresAt) < now) continue;
    if (g.delegatePrismId !== query.delegatePrismId) continue;
    if (g.resourceKind !== query.resourceKind) continue;
    if (g.resourceId !== query.resourceId) continue;
    if (g.capabilities.includes(query.capability)) {
      return {
        allowed: true,
        grantId: g.grantId,
        reason: `granted by ${g.grantId}`,
      };
    }
  }
  return {
    allowed: false,
    reason: `refused: helper ${query.delegatePrismId} lacks "${query.capability}" grant on ${query.resourceKind}:${query.resourceId}`,
  };
}

/**
 * Builds canonical ActivityStreams 2.0 audience fields (`to`, `cc`, `bto`, `bcc`) for a Space
 * or Thread so sharing boundaries (private, 1st-degree, 2nd-degree) are mechanically checkable.
 */
export function buildActivityStreamsAudience(params: {
  readonly ownerPrismId: string;
  readonly scope: 'private' | 'first-degree' | 'second-degree';
  readonly firstDegreeMembers?: readonly string[];
  readonly secondDegreeMembers?: readonly string[];
}): ActivityStreamsAudience {
  const owner = params.ownerPrismId;
  if (params.scope === 'private') {
    return { to: [owner], cc: [], bto: [], bcc: [] };
  }
  const direct = Array.from(new Set([owner, ...(params.firstDegreeMembers ?? [])]));
  if (params.scope === 'first-degree') {
    return { to: direct, cc: [], bto: [], bcc: [] };
  }
  const indirect = Array.from(
    new Set((params.secondDegreeMembers ?? []).filter((id) => !direct.includes(id))),
  );
  return { to: direct, cc: indirect, bto: [], bcc: [] };
}

export function isActorInAudience(actorPrismId: string, audience: ActivityStreamsAudience): boolean {
  return (
    audience.to.includes(actorPrismId) ||
    audience.cc.includes(actorPrismId) ||
    audience.bto.includes(actorPrismId) ||
    audience.bcc.includes(actorPrismId)
  );
}

/**
 * Creates a signed acknowledgment published to the inviter's IPNS mailbox when the inviter
 * accepts a peer's matching return card (`inReplyTo`). The acceptor promotes `awaiting-return`
 * to `connected` only upon verifying this signed ack (`T4`).
 */
export async function createContactReturnAck(
  inviterIdentity: PrismInstanceIdentity,
  params: {
    readonly peerPrismId: string;
    readonly inviteId: string;
    readonly returnInviteId: string;
  },
): Promise<SignedContactReturnAck> {
  const unsigned = {
    schema: CONTACT_RETURN_ACK_SCHEMA,
    issuerPrismId: inviterIdentity.prismId,
    peerPrismId: params.peerPrismId.trim(),
    inviteId: params.inviteId.trim(),
    returnInviteId: params.returnInviteId.trim(),
    acknowledgedAt: new Date().toISOString(),
    publicKeyJwk: inviterIdentity.publicKeyJwk,
  };
  const { digest, signatureHex } = await signPayload(inviterIdentity, unsigned);
  return {
    ...unsigned,
    digest,
    signatureHex,
  };
}

export async function verifyContactReturnAck(
  raw: unknown,
): Promise<{ readonly ok: true; readonly ack: SignedContactReturnAck } | { readonly ok: false; readonly reason: string }> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'refused: contact return ack must be a JSON object' };
  }
  const ack = raw as SignedContactReturnAck;
  if (ack.schema !== CONTACT_RETURN_ACK_SCHEMA) {
    return { ok: false, reason: 'refused: unsupported contact return ack schema' };
  }
  if (
    !ack.issuerPrismId?.startsWith('prism:') ||
    !ack.peerPrismId?.startsWith('prism:') ||
    !/^inv-[0-9a-f]{8,32}$/.test(ack.inviteId || '') ||
    !/^inv-[0-9a-f]{8,32}$/.test(ack.returnInviteId || '') ||
    !ack.publicKeyJwk
  ) {
    return { ok: false, reason: 'refused: contact return ack missing required fields' };
  }
  if (!prismIdMatchesP256KeySync(ack.issuerPrismId, ack.publicKeyJwk)) {
    return {
      ok: false,
      reason: 'refused ERR_CONTACT_KEY_MISMATCH: contact return ack issuerPrismId does not match public key',
    };
  }
  const { digest, signatureHex, ...unsigned } = ack;
  const expectedDigest = blake3Digest(canonicalJson(unsigned));
  if (digest !== expectedDigest) {
    return { ok: false, reason: 'refused: contact return ack digest mismatch' };
  }
  const sigOk = await verifySignature(ack.publicKeyJwk, digest, signatureHex);
  if (!sigOk) {
    return { ok: false, reason: 'refused: contact return ack signature failed verification' };
  }
  return { ok: true, ack };
}

/**
 * Generates a fresh private 256-bit Device Sync topic code for rotating away from legacy links.
 */
export function generateFreshDeviceSyncTopic(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `prism-sync-${bytesToHex(bytes)}`;
}
