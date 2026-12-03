/**
 * Browser-Side Identity Stream & Real-Time Stitch Thread Client
 * (`src/engine/verdantStitchSync.ts`)
 *
 * Connects the user's browser directly to `verdant-mcp` and peer browsers over the
 * synced Stitch relay (`https://ntfy.sh`) — requiring ZERO local Node server and working
 * directly on static published gateways (e.g. GitHub Pages Blank Frame).
 *
 * Supports:
 *   - Sovereign browser P-256 Prism ID + opt-in GitHub Identity Stream (`github:<handle>`)
 *   - Universal Threads (`self` / `dyadic` 1:1 / `multi-party` 3+ RFC 9420 MLS) across H2H, H2M, M2M
 *   - 5 typed thread events (`message`, `decision`, `proposal`, `approval`, `frame-update`)
 *   - Zero-reload live `EventSource` updates pushed from `verdant-mcp`'s mechanical `advance` closure.
 */

import { blake3 as studioBlake3, jcs as studioJcs, keyOrderConflict } from '../generated/studio/history-envelope.mjs';
import type { PrismInstanceIdentity } from './stitchKernelCustody';
import {
  createVerdantPushDirectDeliverer,
  EnrolledPushSubscriptionRegistry,
  getDefaultBrowserDirectClaimStore,
  openAndEnrollPeerPushOffer,
  sha256HexBytes,
  type DirectClaimEvaluationFacts,
  type DirectRecipientClaimStore,
  type EnrolledPeerPushSubscription,
  type SignedDirectDeliveryReceipt,
} from './verdantPushClient';
import { canonicalJson, blake3Digest } from './studioGeneratorCatalog';
import { createSignedEnvelopeV2, verifyEnvelopeV2, type VerdantEnvelopeV2 } from './verdantEnvelopeV2';
import {
  DEFAULT_IPNS_ROUTING_URL,
  getDefaultBrowserMailboxReservationStore,
  VerdantIpnsMailboxClient,
  type MailboxReservationStore,
  type PreparedIpnsEnvelopeBundle,
} from './verdantIpnsMailbox';
import {
  evaluateGatewaySendDecision,
  getDiscoveryIpnsGateways,
  getGatewayCooldownRemainingMs,
  isGatewayRateLimited,
  resolveBootstrapIpnsWriteRoutes,
  TransportFailureError,
  type SignedTransportRoute,
  type TransportFailureDetail,
} from './verdantGatewayRegistry';
import { ContactReturnAckOutbox, type ReturnAckStoreState } from './contactReturnAckOutbox';
import type { LiveBundleManifest } from './verdantLiveUpdater';
import {
  CONTACT_RETURN_ACK_SCHEMA,
  createContactReturnAck,
  prismIdMatchesP256KeySync,
  verifyContactReturnAck,
  type SignedContactReturnAck,
} from './verdantAccessControl';
import { verifyReleasePin } from './verdantReleaseDeployer';
import {
  bootBrowserRootIdentity,
  Refusal as IdentityRefusal,
  type BootedRootIdentity,
} from './verdantRootIdentity';
import {
  ENCRYPTED_CHAT_SCHEMA,
  SUBSTRATE_PROFILE_SCHEMA,
  loadEncryptedChatArchive,
  openChatPayload,
  saveEncryptedChatArchive,
  sealChatPayload,
  type SealedChatEnvelopePayload,
  type SubstrateProfileRecord,
} from './verdantEncryptedChat';
import {
  loadMintedAgentRecords,
  saveMintedAgentRecords,
  type AgentGrantScope,
} from './verdantAgentIdentity';
import {
  HELPER_AUTHORIZATION_SCHEMA,
  HELPER_JOIN_REQUEST_SCHEMA,
  HELPER_REVOCATION_SCHEMA,
  createHelperInviteLink,
  createSignedHelperAuthorization,
  createSignedHelperRevocation,
  loadHelperAuthorizations,
  loadHelperRevocations,
  loadPendingHelperInvites,
  loadPendingJoinRequests,
  saveHelperAuthorizations,
  saveHelperRevocations,
  savePendingHelperInvites,
  savePendingJoinRequests,
  verifyHelperAuthorization,
  verifyHelperJoinRequest,
  verifyHelperRevocation,
  type PendingHelperInviteRecord,
  type SignedHelperAuthorization,
  type SignedHelperJoinRequest,
  type SignedHelperRevocation,
} from './verdantHelperOnboarding';

export type StitchThreadCardinality = 'self' | 'dyadic' | 'multi-party';
export type StitchEventKind = 'message' | 'decision' | 'proposal' | 'approval' | 'frame-update';

export interface StitchParticipant {
  readonly prismId: string;
  readonly kind: 'human' | 'agent';
  readonly label?: string;
  readonly githubHandle?: string;
  /**
   * Where this member publishes (a `k51…` IPNS name). Only a hint for whom to follow: what is read
   * there is still accepted only when signed by that member, so a wrong hint costs one poll.
   */
  readonly ipnsMailbox?: string;
}

export interface StitchThread {
  readonly schema: 'verdant/universal-thread/1';
  readonly id: string;
  readonly title: string;
  readonly cardinality: StitchThreadCardinality;
  readonly mlsEpoch: number;
  readonly participants: readonly StitchParticipant[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StitchThreadEvent {
  readonly schema: 'verdant/thread-event/1';
  readonly id: string;
  readonly threadId: string;
  readonly kind: StitchEventKind;
  readonly at: string;
  readonly senderPrismId: string;
  readonly senderKind: 'human' | 'agent';
  readonly mlsEpoch: number;
  readonly body: string;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly digest: string;
  readonly signatureHex: string;
  readonly publicKeyJwk: JsonWebKey;
}

export interface StitchStreamConfig {
  readonly provider: 'github' | 'google' | 'direct';
  readonly handle: string;
  readonly syncTopic: string;
  readonly relayUrl: string;
  /** Optional open-protocol 443 mailbox (`verdant-open-peer` / `verdant/envelope/2`) running beside `relayUrl`. */
  readonly openMailboxUrl?: string;
  /** Public-IPFS Delegated Routing V1 endpoint. */
  readonly ipnsRoutingUrl?: string;
  /** Authorized independent Delegated Routing / Open Mailbox IPNS writers (`NS-1`/`NS-2`). */
  readonly ipnsRoutingUrls?: readonly string[];
  readonly writeRoutes?: readonly SignedTransportRoute[];
  /** Peer `k51…` public-IPFS IPNS V2 mailboxes to poll & catch up via `prev` chains. */
  readonly ipnsPeerMailboxes?: readonly string[];
}

export interface StitchSpacePolicy {
  readonly spaceId: string;
  readonly scope: 'private' | 'first-degree' | 'second-degree';
  readonly memberPrismIds: readonly string[];
  /** W3C ActivityStreams 2.0 audience targeting (`to` = direct 1° members, `cc` = 2° circle, `audience` = scope collection). */
  readonly to?: readonly string[];
  readonly cc?: readonly string[];
  readonly audience?: string;
  readonly updatedAt: string;
}

export interface StitchKernelSignal {
  readonly from: string;
  readonly to?: string;
  readonly description: RTCSessionDescriptionInit;
}

export interface StitchRelayPayload {
  readonly type?: string;
  readonly handle?: string;
  readonly device?: {
    readonly prismId: string;
    readonly role: string;
    readonly label: string;
    readonly publicKeyJwk?: JsonWebKey;
  };
  readonly profile?: SubstrateProfileRecord;
  readonly sealedChat?: SealedChatEnvelopePayload;
  readonly thread?: StitchThread;
  readonly event?: StitchThreadEvent;
  readonly governanceEvents?: readonly StitchThreadEvent[];
  readonly spacePolicy?: StitchSpacePolicy;
  readonly threadId?: string;
  readonly spaceId?: string | null;
  readonly signal?: StitchKernelSignal;
  readonly helperRevocation?: SignedHelperRevocation;
  readonly helperAuthorization?: SignedHelperAuthorization;
  readonly helperJoinRequest?: SignedHelperJoinRequest;
  readonly contactReturnAck?: SignedContactReturnAck;
}

/**
 * A thread payload held on this device because a participant's key is not held yet. Its audience is
 * frozen when it is held; if the roster changes before it can be sealed, it waits for review instead
 * of going to a different audience (Codex evt-ec3f08173d29).
 */
export interface StitchHeldDraft {
  readonly heldId: string;
  readonly threadId: string;
  readonly kind: 'message' | 'roster-update' | 'thread-create';
  readonly preview: string;
  readonly audience: readonly string[];
  readonly waitingFor: readonly string[];
  readonly heldAt: string;
  readonly needsReview: boolean;
  /** Already delivered, sealed, to every member whose key was held; waiting only for the rest. */
  readonly sentToOthers: boolean;
  /** Publication state of the mailbox head for this draft (`pending`, `unknown` on timeout, `committed`). */
  readonly publicationState?: 'pending' | 'unknown' | 'committed';
  /** Sanitized latest transport failure telemetry (no keys or full URLs with identifiers). */
  readonly lastFailure?: TransportFailureDetail;
}

export interface StitchOutboxReceipt {
  readonly at: string;
  readonly via: string;
}

export interface StitchOutboxEntry {
  readonly heldId: string;
  readonly idempotencyKey: string;
  readonly threadId: string;
  readonly kind: 'message' | 'roster-update' | 'thread-create';
  readonly preview: string;
  readonly payload: StitchRelayPayload;
  readonly deliveryClass: 'ephemeral' | 'persistent';
  readonly senderPrismId: string;
  readonly audience: readonly string[];
  readonly intendedRecipients: readonly string[];
  readonly receipts: Readonly<Record<string, StitchOutboxReceipt>>;
  readonly pendingRecipients: readonly string[];
  readonly waitingFor: readonly string[];
  readonly heldAt: string;
  readonly needsReview: boolean;
  readonly sentToOthers: boolean;
  readonly sealedEnvelope: { readonly type: typeof ENCRYPTED_CHAT_SCHEMA; readonly sealedChat: SealedChatEnvelopePayload } | null;
  readonly publicationState: 'pending' | 'unknown' | 'committed';
  readonly committedSeq?: number;
  readonly committedWriterUrl?: string;
  readonly envelopeId?: string;
  readonly envelopeDigest?: string;
  readonly lastFailure?: TransportFailureDetail;
}

export interface StitchOutboxStore {
  load(): Promise<readonly StitchOutboxEntry[]>;
  save(entries: readonly StitchOutboxEntry[]): Promise<void>;
}

export type DirectPeerDeliverer = (params: {
  readonly recipientPrismId: string;
  readonly threadId: string;
  readonly idempotencyKey: string;
  readonly sealedEnvelope: { readonly type: typeof ENCRYPTED_CHAT_SCHEMA; readonly sealedChat: SealedChatEnvelopePayload };
  readonly originalAudience: readonly string[];
}) => Promise<{
  readonly delivered: boolean;
  readonly transportAccepted?: boolean;
  readonly status?: number;
  readonly via?: string;
  readonly receiptAt?: string;
  readonly reason?: string;
  readonly signedReceipt?: SignedDirectDeliveryReceipt;
  readonly sealedBytesSha256?: string;
}>;

export interface StitchSyncSnapshot {
  readonly connected: boolean;
  readonly connecting: boolean;
  readonly config: StitchStreamConfig | null;
  readonly localPrismId: string | null;
  readonly linkedPrismIds: readonly string[];
  readonly identityRefusal: string | null;
  readonly localIpnsName: string | null;
  readonly ipnsConnected: boolean;
  readonly ipnsPeerMailboxes: readonly string[];
  readonly peers: readonly {
    readonly prismId: string;
    readonly role: string;
    readonly label: string;
    readonly hpkePublicKey?: string;
  }[];
  readonly peerProfiles: Readonly<Record<string, SubstrateProfileRecord>>;
  readonly threads: readonly StitchThread[];
  readonly eventsByThread: Readonly<Record<string, readonly StitchThreadEvent[]>>;
  readonly spacePolicies: Readonly<Record<string, StitchSpacePolicy>>;
  readonly threadSpaceMap: Readonly<Record<string, string>>;
  readonly lastFrameUpdate: StitchThreadEvent | null;
  readonly heldDrafts: readonly StitchHeldDraft[];
  readonly pendingJoinRequests: readonly SignedHelperJoinRequest[];
  readonly helperAuthorizations: readonly SignedHelperAuthorization[];
  readonly revokedHelpers: readonly SignedHelperRevocation[];
  readonly contactReturnAcks?: readonly SignedContactReturnAck[];
  readonly openTransportPrefs?: {
    readonly ipnsRoutingUrl?: string;
    readonly openMailboxUrl?: string;
  };
  readonly refusedCount: number;
  readonly lastRefusal: string | null;
  readonly error: string | null;
}

interface HeldEntry {
  readonly heldId: string;
  readonly idempotencyKey?: string;
  readonly threadId: string;
  readonly cfg: StitchStreamConfig | null;
  readonly id: PrismInstanceIdentity;
  readonly payload: StitchRelayPayload;
  readonly deliveryClass: 'ephemeral' | 'persistent';
  audience: readonly string[];
  waitingFor: readonly string[];
  readonly heldAt: string;
  needsReview: boolean;
  sentToOthers: boolean;
  sealedEnvelope?: { readonly type: typeof ENCRYPTED_CHAT_SCHEMA; readonly sealedChat: SealedChatEnvelopePayload } | null;
  receipts?: Record<string, StitchOutboxReceipt>;
  publicationState?: 'pending' | 'unknown' | 'committed';
  committedSeq?: number;
  committedWriterUrl?: string;
  envelopeId?: string;
  envelopeDigest?: string;
  preparedBundle?: PreparedIpnsEnvelopeBundle;
  lastFailure?: TransportFailureDetail;
}

const STITCH_OUTBOX_STORAGE_KEY = 'verdant-ui:stitch-outbox:v1';

function createDefaultOutboxStore(): StitchOutboxStore {
  return {
    async load(): Promise<readonly StitchOutboxEntry[]> {
      if (typeof localStorage === 'undefined') return [];
      try {
        const raw = localStorage.getItem(STITCH_OUTBOX_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as StitchOutboxEntry[];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
    async save(entries: readonly StitchOutboxEntry[]): Promise<void> {
      if (typeof localStorage === 'undefined') return;
      try {
        if (entries.length === 0) {
          localStorage.removeItem(STITCH_OUTBOX_STORAGE_KEY);
        } else {
          localStorage.setItem(STITCH_OUTBOX_STORAGE_KEY, JSON.stringify(entries));
        }
      } catch {
        // Non-fatal storage error
      }
    },
  };
}

function audienceOf(thread: { readonly participants: readonly { readonly prismId: string }[] } | undefined | null): string[] {
  return thread ? Array.from(new Set(thread.participants.map((p) => p.prismId))).sort() : [];
}

function sameAudience(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const IPNS_NAME_RE = /^k51[0-9a-z]{50,70}$/;
const PUBLISHED_HELPER_REVOCATIONS_KEY = 'verdant-ui:published-helper-revocations:v1';
const REMEMBERED_MAILBOXES_KEY = 'verdant_member_mailboxes_v1';

/** Mailboxes this device has followed, by Prism ID. Kept apart from profiles so they survive a lost profile. */
function rememberedMailboxes(): Map<string, string> {
  try {
    if (typeof localStorage === 'undefined') return new Map();
    const raw = JSON.parse(localStorage.getItem(REMEMBERED_MAILBOXES_KEY) || '{}') as Record<string, unknown>;
    return new Map(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && IPNS_NAME_RE.test(e[1])));
  } catch {
    return new Map();
  }
}

export function rememberMailbox(prismId: string, mailbox: string): void {
  try {
    if (typeof localStorage === 'undefined' || !IPNS_NAME_RE.test(mailbox)) return;
    const m = rememberedMailboxes();
    if (m.get(prismId) === mailbox) return;
    m.set(prismId, mailbox);
    localStorage.setItem(REMEMBERED_MAILBOXES_KEY, JSON.stringify(Object.fromEntries(m)));
  } catch {
    // storage unavailable: profiles and roster hints still apply
  }
}

export function forgetMailbox(prismId: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const m = rememberedMailboxes();
    if (!m.delete(prismId)) return;
    localStorage.setItem(REMEMBERED_MAILBOXES_KEY, JSON.stringify(Object.fromEntries(m)));
  } catch {
    // storage unavailable
  }
}

const STORAGE_CONFIG_KEY = 'verdant_identity_stream_config_v1';
const OPEN_TRANSPORT_PREFS_KEY = 'verdant_open_transport_prefs_v1';
const DEFAULT_RELAY = 'https://ntfy.sh';

export const DEFAULT_IPNS_POLL_INTERVAL_MS = 30_000;
export const MAX_IPNS_POLL_BACKOFF_MS = 300_000;
export const MAX_IPNS_PEERS_PER_POLL_CYCLE = 8;
const IPNS_POLL_BACKOFF_STEPS_MS = [30_000, 60_000, 120_000, 300_000] as const;

export interface OpenTransportPrefs {
  readonly ipnsRoutingUrl?: string;
  readonly ipnsRoutingUrls?: readonly string[];
  readonly openMailboxUrl?: string;
}

function normalizeOptionalEndpointUrl(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Gateway or mailbox URL must start with https:// or http://.');
  }
  return parsed.href.replace(/\/+$/, '');
}

function loadOpenTransportPrefs(): OpenTransportPrefs {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(OPEN_TRANSPORT_PREFS_KEY) || '{}') as Record<string, unknown>;
    const ipnsRoutingUrl =
      typeof raw?.ipnsRoutingUrl === 'string' ? normalizeOptionalEndpointUrl(raw.ipnsRoutingUrl) : undefined;
    const openMailboxUrl =
      typeof raw?.openMailboxUrl === 'string' ? normalizeOptionalEndpointUrl(raw.openMailboxUrl) : undefined;
    return {
      ...(ipnsRoutingUrl ? { ipnsRoutingUrl } : {}),
      ...(openMailboxUrl ? { openMailboxUrl } : {}),
    };
  } catch {
    return {};
  }
}

function saveOpenTransportPrefs(prefs: OpenTransportPrefs): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!prefs.ipnsRoutingUrl && !prefs.openMailboxUrl) {
      localStorage.removeItem(OPEN_TRANSPORT_PREFS_KEY);
    } else {
      localStorage.setItem(OPEN_TRANSPORT_PREFS_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Non-fatal
  }
}

const te = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function p256KeyThumbprint(jwk: JsonWebKey | undefined | null): string | null {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') return null;
  if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string' || !jwk.x || !jwk.y) return null;
  return `${jwk.x}.${jwk.y}`;
}

export interface VerifyStitchEventResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly keyThumbprint?: string;
}

/**
 * Cryptographically verifies an incoming `verdant/thread-event/1`:
 *   1. Schema & deterministic event ID check (`evt-<12-hex-of-blake3>`)
 *   2. Exact BLAKE3 digest over canonical unsigned payload
 *   3. WebCrypto ECDSA P-256 signature verification over `{ ...unsigned, digest }`
 *   4. Pinned `senderPrismId -> publicKeyJwk` binding (blocks impersonation with another key)
 *   5. Active thread membership check (blocks non-members from posting into a thread)
 */
export async function verifyStitchThreadEvent(params: {
  readonly event: StitchThreadEvent;
  readonly thread: StitchThread | undefined;
  readonly pinnedKeys: ReadonlyMap<string, string>;
  readonly humanHandleAliases?: ReadonlyMap<string, ReadonlySet<string>>;
}): Promise<VerifyStitchEventResult> {
  const { event: ev, thread, pinnedKeys, humanHandleAliases } = params;
  if (!ev || ev.schema !== 'verdant/thread-event/1') {
    return { ok: false, reason: 'refused: unsupported thread event schema' };
  }
  if (!thread) {
    return { ok: false, reason: `refused: unknown thread ${ev.threadId}` };
  }
  const thumb = p256KeyThumbprint(ev.publicKeyJwk);
  if (!thumb) {
    return { ok: false, reason: 'refused: missing or non-P-256 publicKeyJwk' };
  }
  const sigBytes = fromHex(ev.signatureHex);
  if (!sigBytes || sigBytes.length < 64) {
    return { ok: false, reason: 'refused: missing or malformed ECDSA signatureHex' };
  }

  // 1. Active thread membership check
  const isMember = thread.participants.some((p) => {
    if (p.prismId === ev.senderPrismId) return true;
    if (
      p.kind === 'human' &&
      p.githubHandle &&
      p.prismId === `prism:${p.githubHandle}` &&
      humanHandleAliases?.get(p.githubHandle)?.has(ev.senderPrismId)
    ) {
      return true;
    }
    return false;
  });
  if (!isMember) {
    return {
      ok: false,
      reason: `refused: sender ${ev.senderPrismId} is not a member of thread ${thread.id}`,
    };
  }

  // 2. Pinned key binding check (prevents spoofing a known Prism ID with another P-256 key)
  const pinned = pinnedKeys.get(ev.senderPrismId);
  if (pinned && pinned !== thumb) {
    return {
      ok: false,
      reason: `refused: public key mismatch for ${ev.senderPrismId} (possible impersonation)`,
    };
  }
  if (
    !pinned &&
    /^prism:(?:[a-z0-9-]+-)?([0-9a-f]{8})$/i.test(ev.senderPrismId) &&
    !prismIdMatchesP256KeySync(ev.senderPrismId, ev.publicKeyJwk)
  ) {
    return {
      ok: false,
      reason: `refused ERR_KEY_BINDING: publicKeyJwk does not derive ${ev.senderPrismId}`,
    };
  }

  // 3. BLAKE3 digest & deterministic ID verification (Studio RFC 8785 JCS)
  const unsigned = {
    schema: 'verdant/thread-event/1' as const,
    threadId: ev.threadId,
    kind: ev.kind,
    at: ev.at,
    senderPrismId: ev.senderPrismId,
    senderKind: ev.senderKind,
    mlsEpoch: ev.mlsEpoch,
    body: ev.body,
    ...(ev.data !== undefined ? { data: ev.data } : {}),
  };
  const orderConflict = keyOrderConflict(unsigned);
  if (orderConflict) {
    return {
      ok: false,
      reason: `refused ERR_KEY_ORDER: locale-ambiguous key pair (${orderConflict[0]}, ${orderConflict[1]})`,
    };
  }
  const expectedDigest = `blake3:${studioBlake3(te.encode(studioJcs(unsigned)))}`;
  if (ev.digest !== expectedDigest) {
    return { ok: false, reason: `refused: BLAKE3 digest mismatch on ${ev.id}` };
  }
  const expectedId = `evt-${expectedDigest.slice(7, 19)}`;
  if (ev.id !== expectedId) {
    return { ok: false, reason: `refused: event id mismatch (${ev.id} != ${expectedId})` };
  }

  // 4. WebCrypto ECDSA P-256 signature verification
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { ok: false, reason: 'refused: WebCrypto SubtleCrypto unavailable for verification' };
  }
  try {
    const verifyKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: ev.publicKeyJwk.x, y: ev.publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const valid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      new Uint8Array(sigBytes),
      te.encode(studioJcs({ ...unsigned, digest: ev.digest })),
    );
    if (!valid) {
      return { ok: false, reason: `refused: invalid ECDSA P-256 signature on ${ev.id}` };
    }
  } catch (err) {
    return {
      ok: false,
      reason: `refused: signature verification error (${err instanceof Error ? err.message : String(err)})`,
    };
  }

  return { ok: true, keyThumbprint: thumb };
}

async function signPayload(identity: PrismInstanceIdentity, payload: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || !identity.privateKeyJwk) return '00';
  const key = await subtle.importKey(
    'jwk',
    identity.privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new Uint8Array(payload));
  return toHex(new Uint8Array(sig));
}

/**
 * Membership changes only from an authorized owner/member, and never involving a revoked helper
 * (LexLean: `non_owner_cannot_mutate_roster`, `revoked_target_never_readmitted`):
 *   - A revoked Prism ID can never sign a thread record or be present/re-admitted in its roster.
 *   - A thread record must be signed by a participant of the held record (or of the new record).
 *   - On any thread with a human participant, an agent helper cannot unilaterally add or remove
 *     members — only a human owner/member can mutate membership.
 */
export function threadRecordRefusal(
  held: { readonly participants: readonly { readonly prismId: string; readonly kind?: string }[] } | undefined,
  incoming: { readonly id: string; readonly participants: readonly { readonly prismId: string; readonly kind?: string }[] },
  envelopeSender: string,
  revokedPrismIds?: ReadonlySet<string>,
): string | null {
  if (revokedPrismIds && revokedPrismIds.size > 0) {
    if (revokedPrismIds.has(envelopeSender)) {
      return `refused ERR_HELPER_REVOKED: ${envelopeSender} is revoked and cannot update ${incoming.id}`;
    }
    const revokedMember = incoming.participants.find((p) => revokedPrismIds.has(p.prismId));
    if (revokedMember) {
      return `refused ERR_REVOKED_MEMBER_READMISSION: ${revokedMember.prismId} is revoked and cannot be admitted to ${incoming.id}`;
    }
  }
  const authorizedBy = held ?? incoming;
  const senderEntry = authorizedBy.participants.find((p) => p.prismId === envelopeSender);
  if (!senderEntry) {
    return `refused ERR_SPOOFED_THREAD_MEMBERSHIP: ${envelopeSender} is not a participant of ${incoming.id}`;
  }
  if (held) {
    const heldIds = new Set(held.participants.map((p) => p.prismId));
    const incomingIds = new Set(incoming.participants.map((p) => p.prismId));
    const membershipChanged =
      heldIds.size !== incomingIds.size ||
      [...incomingIds].some((id) => !heldIds.has(id));
    const heldHasHuman = held.participants.some((p) => p.kind === 'human');
    if (membershipChanged && heldHasHuman && senderEntry.kind === 'agent') {
      return `refused ERR_UNAUTHORIZED_ROSTER_MUTATION: agent ${envelopeSender} cannot mutate membership of human-owned thread ${incoming.id}`;
    }
  }
  return null;
}

export class VerdantStitchSyncClient {
  private listeners = new Set<() => void>();
  private kernelSignalListeners = new Set<(sig: StitchKernelSignal) => void>();
  private es: EventSource | null = null;
  private openEs: EventSource | null = null;
  private ipnsMailbox: VerdantIpnsMailboxClient | null = null;
  private ipnsPollTimer: ReturnType<typeof setTimeout> | null = null;
  private ipnsConsecutiveFailures = 0;
  private ipnsNextAllowedPollAtMs = 0;
  private ipnsPollCursor = 0;
  private activeThreadId: string | null = null;
  private retryingHeldPayloads = false;
  private outboxLoaded = false;
  private outboxStore: StitchOutboxStore;
  private fetchImpl?: typeof fetch;
  private explicitWriteRoutes: readonly SignedTransportRoute[] | null = null;
  private directPeerDeliverer: DirectPeerDeliverer | null = null;
  private reservationStore: MailboxReservationStore = getDefaultBrowserMailboxReservationStore();
  private directClaimStore: DirectRecipientClaimStore = getDefaultBrowserDirectClaimStore();
  private readonly pushSubscriptions = new EnrolledPushSubscriptionRegistry();
  private readonly requireSignedDirectReceipts: boolean;
  private readonly nowMsFn: () => number;
  private writerId?: string;
  private activeOutboxClaims = new Set<string>();
  private awaitingReceiptsOutbox = new Map<string, StitchOutboxEntry>();
  private openTransportPrefs: OpenTransportPrefs = loadOpenTransportPrefs();

  constructor(opts?: {
    readonly outboxStore?: StitchOutboxStore;
    readonly fetchImpl?: typeof fetch;
    readonly writeRoutes?: readonly SignedTransportRoute[];
    readonly directPeerDeliverer?: DirectPeerDeliverer;
    readonly reservationStore?: MailboxReservationStore;
    readonly directClaimStore?: DirectRecipientClaimStore;
    readonly requireSignedDirectReceipts?: boolean;
    readonly nowMsFn?: () => number;
    readonly writerId?: string;
  }) {
    this.outboxStore = opts?.outboxStore ?? createDefaultOutboxStore();
    this.fetchImpl = opts?.fetchImpl;
    if (opts?.writeRoutes && opts.writeRoutes.length > 0) {
      this.explicitWriteRoutes = [...opts.writeRoutes];
    }
    if (opts?.directPeerDeliverer) {
      this.directPeerDeliverer = opts.directPeerDeliverer;
    }
    if (opts?.reservationStore) {
      this.reservationStore = opts.reservationStore;
    }
    if (opts?.directClaimStore) {
      this.directClaimStore = opts.directClaimStore;
    }
    this.requireSignedDirectReceipts = Boolean(opts?.requireSignedDirectReceipts);
    this.nowMsFn = opts?.nowMsFn ?? (() => Date.now());
    if (opts?.writerId) {
      this.writerId = opts.writerId;
    }
    for (const authz of this.helperAuthorizationsMap.values()) {
      this.registerAuthorizedHelperPeer(authz);
    }
  }
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private lastNtfyId: string | null = null;
  private lastOpenMailboxSeq = 0;
  private openMailboxSeenNonces = new Set<string>();
  private lastSseActivityMs = 0;
  private activeConfig: StitchStreamConfig | null = null;
  private activeIdentity: PrismInstanceIdentity | null = null;
  private lifecycleBound = false;
  private identity: PrismInstanceIdentity | null = null;
  private bootedRoot: BootedRootIdentity | null = null;
  private peersMap = new Map<
    string,
    { prismId: string; role: string; label: string; hpkePublicKey?: string }
  >();
  private peerProfilesMap = new Map<string, SubstrateProfileRecord>();
  private archiveLoaded = false;
  private profilePublished = false;
  private helperGrantsFlushed = false;
  private helperRevocationsFlushed = false;
  private pinnedKeys = new Map<string, string>();
  private humanHandleAliases = new Map<string, Set<string>>();
  private threadsMap = new Map<string, StitchThread>();
  private eventsMap = new Map<string, StitchThreadEvent[]>();
  private spacePoliciesMap = new Map<string, StitchSpacePolicy>();
  private threadSpaceMap = new Map<string, string>();
  private revokedHelpersMap = new Map<string, SignedHelperRevocation>(
    loadHelperRevocations().map((r) => [r.targetPrismId, r]),
  );
  private pendingJoinRequestsMap = new Map<string, SignedHelperJoinRequest>(
    loadPendingJoinRequests().map((r) => [r.requestId, r]),
  );
  private helperAuthorizationsMap = new Map<string, SignedHelperAuthorization>(
    loadHelperAuthorizations().map((a) => [a.helperPrismId, a]),
  );
  private contactReturnAcksMap = new Map<string, SignedContactReturnAck>();
  private returnAckOutbox = new ContactReturnAckOutbox<SignedContactReturnAck>(() =>
    typeof window !== 'undefined' ? window.localStorage : undefined,
  );
  private ingestQueue: Promise<void> = Promise.resolve();
  private started = false;

  private snapshot: StitchSyncSnapshot = {
    connected: false,
    connecting: false,
    config: null,
    localPrismId: null,
    linkedPrismIds: [],
    identityRefusal: null,
    localIpnsName: null,
    ipnsConnected: false,
    ipnsPeerMailboxes: [],
    peers: Array.from(this.peersMap.values()),
    peerProfiles: Object.fromEntries(this.peerProfilesMap.entries()),
    threads: [],
    eventsByThread: {},
    spacePolicies: {},
    threadSpaceMap: {},
    lastFrameUpdate: null,
    heldDrafts: [],
    pendingJoinRequests: loadPendingJoinRequests(),
    helperAuthorizations: loadHelperAuthorizations(),
    revokedHelpers: loadHelperRevocations(),
    contactReturnAcks: [],
    openTransportPrefs: this.openTransportPrefs,
    refusedCount: 0,
    lastRefusal: null,
    error: null,
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.started) void this.autoRestore();
    return () => {
      this.listeners.delete(listener);
    };
  };

  onKernelSignal = (listener: (sig: StitchKernelSignal) => void): (() => void) => {
    this.kernelSignalListeners.add(listener);
    return () => {
      this.kernelSignalListeners.delete(listener);
    };
  };

  async sendKernelSignal(params: {
    readonly to?: string;
    readonly description: RTCSessionDescriptionInit;
  }): Promise<void> {
    const cfg = this.snapshot.config;
    if (!cfg) return;
    const id = await this.ensureIdentity(cfg.handle);
    const signal: StitchKernelSignal = {
      from: id.prismId,
      ...(params.to ? { to: params.to } : {}),
      description: params.description,
    };
    try {
      await fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ type: 'verdant/kernel-signal/1', signal }),
      });
    } catch {
      // Offline tolerance
    }
  }

  getSnapshot = (): StitchSyncSnapshot => this.snapshot;

  private emit(patch: Partial<StitchSyncSnapshot> = {}): void {
    const eventsObj: Record<string, readonly StitchThreadEvent[]> = {};
    for (const [k, v] of this.eventsMap.entries()) {
      eventsObj[k] = [...v];
    }
    const spacePoliciesObj: Record<string, StitchSpacePolicy> = {};
    for (const [k, v] of this.spacePoliciesMap.entries()) {
      spacePoliciesObj[k] = v;
    }
    const threadSpaceObj: Record<string, string> = {};
    for (const [k, v] of this.threadSpaceMap.entries()) {
      threadSpaceObj[k] = v;
    }
    const peerProfilesObj: Record<string, SubstrateProfileRecord> = {};
    for (const [k, v] of this.peerProfilesMap.entries()) {
      peerProfilesObj[k] = v;
    }
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      peers: Array.from(this.peersMap.values()),
      peerProfiles: peerProfilesObj,
      threads: Array.from(this.threadsMap.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
      eventsByThread: eventsObj,
      spacePolicies: spacePoliciesObj,
      threadSpaceMap: threadSpaceObj,
      pendingJoinRequests: Array.from(this.pendingJoinRequestsMap.values()),
      helperAuthorizations: Array.from(this.helperAuthorizationsMap.values()),
      revokedHelpers: Array.from(this.revokedHelpersMap.values()),
      contactReturnAcks: Array.from(this.contactReturnAcksMap.values()),
    };
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // Ignore subscriber error
      }
    }
  }

  /** Set of all revoked helper Prism IDs (verified signed revocations + legacy Settings revocations). */
  getRevokedPrismIds(): Set<string> {
    const out = new Set<string>(this.revokedHelpersMap.keys());
    for (const rec of loadMintedAgentRecords()) {
      if (rec.revokedAt) out.add(rec.prismId);
    }
    return out;
  }

  isHelperRevoked(prismId: string): boolean {
    return this.getRevokedPrismIds().has(prismId);
  }

  /** Mailboxes of active one-time helper invites awaiting a join request (Step 6). */
  private pendingInviteDropMailboxes(): string[] {
    const now = Date.now();
    const out: string[] = [];
    for (const inv of loadPendingHelperInvites()) {
      if (inv.status !== 'pending') continue;
      if (Date.parse(inv.expiresAt) <= now) continue;
      if (IPNS_NAME_RE.test(inv.joinDropIpnsName)) out.push(inv.joinDropIpnsName);
    }
    return out;
  }

  /** Mailboxes of the other (non-revoked) participants in threads this browser is a member of. */
  private memberMailboxes(): string[] {
    const me = new Set([this.identity?.prismId, ...(this.bootedRoot?.linked ?? [])].filter(Boolean) as string[]);
    const revoked = this.getRevokedPrismIds();
    const out: string[] = [];
    for (const t of this.threadsMap.values()) {
      if (!t.participants.some((p) => me.has(p.prismId))) continue;
      for (const p of t.participants) {
        if (me.has(p.prismId)) continue;
        if (revoked.has(p.prismId)) continue;
        // A member's mailbox comes from their profile, else from the mailbox this device followed
        // for them before, else from the roster's hint: losing a profile never stops following them.
        const fromProfile = this.peerProfilesMap.get(p.prismId)?.ipnsMailbox;
        if (fromProfile) {
          out.push(fromProfile);
          continue;
        }
        const hinted = rememberedMailboxes().get(p.prismId) ?? (p as StitchParticipant).ipnsMailbox;
        if (hinted && IPNS_NAME_RE.test(hinted)) out.push(hinted);
      }
    }
    return out;
  }

  /** Roster participants carry each member's mailbox hint, so other members can always find them. */
  private withMailboxHints(participants: readonly StitchParticipant[]): StitchParticipant[] {
    return participants.map((p) => {
      const mb = this.peerProfilesMap.get(p.prismId)?.ipnsMailbox ?? rememberedMailboxes().get(p.prismId) ?? p.ipnsMailbox;
      return mb && IPNS_NAME_RE.test(mb) ? { ...p, ipnsMailbox: mb } : p;
    });
  }

  private async persistEncryptedArchive(): Promise<void> {
    const hpkePub = this.bootedRoot?.keys.hpke?.x;
    if (!hpkePub) return;
    try {
      const threads = Array.from(this.threadsMap.values());
      const eventsByThread: Record<string, StitchThreadEvent[]> = {};
      for (const [tid, list] of this.eventsMap.entries()) {
        eventsByThread[tid] = [...list];
      }
      const peerProfiles = Array.from(this.peerProfilesMap.values());
      await saveEncryptedChatArchive(
        'stitch-history-v1',
        { threads, eventsByThread, peerProfiles, savedAt: new Date().toISOString() },
        hpkePub,
      );
    } catch {
      // Non-fatal archive persistence
    }
  }

  private async restoreEncryptedArchive(): Promise<void> {
    if (this.archiveLoaded || !this.bootedRoot?.keys.hpke?.d) return;
    this.archiveLoaded = true;
    const archived = await loadEncryptedChatArchive<{
      threads?: StitchThread[];
      eventsByThread?: Record<string, StitchThreadEvent[]>;
      peerProfiles?: SubstrateProfileRecord[];
    }>('stitch-history-v1', this.bootedRoot.keys.hpke);
    if (!archived) return;
    let changed = false;
    for (const prof of archived.peerProfiles ?? []) {
      if (prof?.prismId && prof.hpkePublicKey && !this.peerProfilesMap.has(prof.prismId)) {
        this.peerProfilesMap.set(prof.prismId, prof);
        void this.retryHeldThreadPayloads();
        this.peersMap.set(prof.prismId, {
          prismId: prof.prismId,
          role: prof.kind ?? 'agent',
          label: prof.label || prof.prismId,
          hpkePublicKey: prof.hpkePublicKey,
        });
        changed = true;
      }
    }
    for (const t of archived.threads ?? []) {
      if (t?.id && !this.threadsMap.has(t.id)) {
        this.threadsMap.set(t.id, t);
        changed = true;
      }
    }
    for (const [tid, evs] of Object.entries(archived.eventsByThread ?? {})) {
      const list = this.eventsMap.get(tid) ?? [];
      for (const ev of evs) {
        if (!list.some((x) => x.id === ev.id)) {
          list.push(ev);
          changed = true;
        }
      }
      list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      this.eventsMap.set(tid, list);
    }
    if (changed) this.emit();
  }

  async ensureIdentity(handle = ''): Promise<PrismInstanceIdentity> {
    if (this.identity && this.bootedRoot) return this.identity;
    const slug = handle.replace(/[^a-z0-9-]/gi, '').toLowerCase();
    try {
      const booted = await bootBrowserRootIdentity({
        ...(slug ? { slug } : {}),
        routingUrl: this.activeConfig?.ipnsRoutingUrl || DEFAULT_IPNS_ROUTING_URL,
      });
      this.bootedRoot = booted;
      this.identity = booted.instanceIdentity;
      await this.restoreEncryptedArchive();
      if (
        this.snapshot.localPrismId !== booted.prismId ||
        this.snapshot.linkedPrismIds.length !== booted.linked.length ||
        this.snapshot.identityRefusal !== null
      ) {
        this.emit({
          localPrismId: booted.prismId,
          linkedPrismIds: booted.linked,
          localIpnsName: booted.mailboxKeypair.ipnsName,
          identityRefusal: null,
        });
      }
      return booted.instanceIdentity;
    } catch (err) {
      const msg =
        err instanceof IdentityRefusal || err instanceof Error ? err.message : String(err);
      this.emit({ identityRefusal: msg, error: msg });
      throw err;
    }
  }

  /**
   * Publishes this browser profile's signed `verdant/substrate-profile/1` (public Prism ID +
   * HKDF-derived HPKE X25519 key — zero plaintext chat, zero push secrets) to its IPNS mailbox.
   */
  async publishOwnProfile(opts?: { readonly unlinkPrev?: boolean }): Promise<boolean> {
    const id = await this.ensureIdentity();
    const root = this.bootedRoot;
    if (!root?.keys.hpke?.x) return false;
    if (!this.ipnsMailbox) {
      this.ipnsMailbox = new VerdantIpnsMailboxClient({
        routingUrl: this.activeConfig?.ipnsRoutingUrl || DEFAULT_IPNS_ROUTING_URL,
        readGateways: getDiscoveryIpnsGateways(),
      });
    }
    const profile: SubstrateProfileRecord = {
      schema: SUBSTRATE_PROFILE_SCHEMA,
      prismId: root.prismId,
      peerId: id.serviceInstanceId,
      ...(this.activeConfig?.handle ? { label: this.activeConfig.handle } : {}),
      kind: 'human',
      substrates: ['web-push', 'ipns-v2'],
      transports: ['https-443'],
      inboundReach: 'push',
      hpkePublicKey: root.keys.hpke.x,
      ipnsMailbox: root.mailboxKeypair.ipnsName,
      publicKeyJwk: id.publicKeyJwk,
      updatedAt: new Date().toISOString(),
    };
    try {
      await this.ipnsMailbox.publishEnvelope(id, {
        destinationKeyId: root.prismId,
        payloadKind: 'catalog-pin',
        unlinkPrev: opts?.unlinkPrev,
        payload: {
          relayPayload: {
            type: SUBSTRATE_PROFILE_SCHEMA,
            profile,
          },
        },
      });
      this.profilePublished = true;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Publishes a signed `verdant/contact-return-ack/1` record to this user's own IPNS mailbox
   * when accepting a peer's matching return card (`inReplyTo`). The peer polls this mailbox
   * and promotes `awaiting-return` to `connected` only after verifying this signed ack (`T4`).
   */
  async queueContactReturnAck(
    params: { readonly peerPrismId: string; readonly inviteId: string; readonly returnInviteId: string },
    persistent: boolean,
    owner?: string,
  ): Promise<SignedContactReturnAck> {
    const id = this.identity ?? (await this.ensureIdentity(this.activeConfig?.handle || ''));
    if (owner && id.prismId !== owner) throw new Error('Contact invite belongs to another profile.');
    const ack = await createContactReturnAck(id, params);
    return this.returnAckOutbox.stage(ack, persistent);
  }

  commitContactReturnAck(ack: SignedContactReturnAck, state: ReturnAckStoreState, persistent: boolean): void {
    this.returnAckOutbox.commit(ack, state, persistent);
  }

  forgetPendingContactReturnAcks(owner: string, peer: string): void {
    this.returnAckOutbox.removePeer(owner, peer);
  }

  async publishContactReturnAck(params: {
    readonly peerPrismId: string;
    readonly inviteId: string;
    readonly returnInviteId: string;
  }): Promise<boolean> {
    const id = this.identity ?? (await this.ensureIdentity(this.activeConfig?.handle || ''));
    return this.sendSignedContactReturnAck(await createContactReturnAck(id, params));
  }

  async flushContactReturnAcks(): Promise<void> {
    const id = this.identity ?? (await this.ensureIdentity(this.activeConfig?.handle || ''));
    await this.returnAckOutbox.flush(id.prismId, ack => this.sendSignedContactReturnAck(ack));
  }

  private async sendSignedContactReturnAck(ack: SignedContactReturnAck): Promise<boolean> {
    const id = this.identity ?? (await this.ensureIdentity(this.activeConfig?.handle || ''));
    if (ack.issuerPrismId !== id.prismId || this.isHelperRevoked(ack.peerPrismId)) return false;
    const checked = await verifyContactReturnAck(ack);
    if (!checked.ok) return false;
    try {
      if (!this.ipnsMailbox) {
        this.ipnsMailbox = new VerdantIpnsMailboxClient({
          routingUrl: this.activeConfig?.ipnsRoutingUrl || DEFAULT_IPNS_ROUTING_URL,
          readGateways: getDiscoveryIpnsGateways(),
        });
      }
      await this.ipnsMailbox.publishEnvelope(id, {
        destinationKeyId: id.prismId,
        payloadKind: 'ack',
        payload: {
          relayPayload: {
            type: CONTACT_RETURN_ACK_SCHEMA,
            contactReturnAck: ack,
          },
        },
      });
      this.contactReturnAcksMap.set(`${ack.issuerPrismId}::${ack.inviteId}::${ack.returnInviteId}`, ack);
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  setOutboxStore(store: StitchOutboxStore): void {
    this.outboxStore = store;
    this.outboxLoaded = false;
  }

  setFetchImpl(fetchImpl: typeof fetch | undefined): void {
    this.fetchImpl = fetchImpl;
    this.ipnsMailbox = null;
  }

  setWriteRoutes(routes: readonly (string | SignedTransportRoute)[] | null): void {
    if (!routes || routes.length === 0) {
      this.explicitWriteRoutes = null;
    } else {
      this.explicitWriteRoutes = resolveBootstrapIpnsWriteRoutes(routes).slice(
        0,
        routes.length,
      );
    }
    if (this.ipnsMailbox) {
      this.ipnsMailbox.setWriteRoutes?.(this.effectiveIpnsWriteRoutes());
    }
  }

  setDirectPeerDeliverer(fn: DirectPeerDeliverer | null): void {
    this.directPeerDeliverer = fn;
    if (fn) {
      void this.scheduleDirectDeliveryForPendingEntries();
    }
  }

  /** Wires production encrypted Web Push direct delivery (`verdantPushClient`) for enrolled peer subscriptions. */
  enableBrowserDirectPush(): void {
    if (this.directPeerDeliverer) return;
    this.directPeerDeliverer = createVerdantPushDirectDeliverer({
      getSubscription: (pid) => this.pushSubscriptions.get(pid),
      getSenderIdentity: () => this.identity,
      onSubscriptionGone: (pid) => this.pushSubscriptions.revoke(pid),
      fetchImpl: this.fetchImpl,
      nowMsFn: this.nowMsFn,
    });
  }

  registerEnrolledPeerPushSubscription(sub: EnrolledPeerPushSubscription): void {
    this.pushSubscriptions.register(sub);
    void this.scheduleDirectDeliveryForPendingEntries();
  }

  async ingestPeerPushOffer(params: {
    readonly recipientPrismId: string;
    readonly offer: { readonly enc: string; readonly ct: string };
  }): Promise<EnrolledPeerPushSubscription | null> {
    if (!this.identity) return null;
    const enrolled = await openAndEnrollPeerPushOffer({
      recipientPrismId: params.recipientPrismId,
      offer: params.offer,
      localIdentity: this.identity,
      isAuthorizedKey: (pid, signedBy) => !this.getRevokedPrismIds().has(pid) && signedBy === pid,
      registry: this.pushSubscriptions,
    });
    if (enrolled) {
      void this.scheduleDirectDeliveryForPendingEntries();
    }
    return enrolled;
  }

  getEnrolledPeerPushSubscription(recipientPrismId: string): EnrolledPeerPushSubscription | null {
    return this.pushSubscriptions.get(recipientPrismId);
  }

  setDirectClaimStore(store: DirectRecipientClaimStore): void {
    this.directClaimStore = store;
  }

  getDirectClaimStore(): DirectRecipientClaimStore {
    return this.directClaimStore;
  }

  private async sealedHashForOutboxEntry(entry: HeldEntry): Promise<string> {
    if (!entry.sealedEnvelope) return '';
    return sha256HexBytes(new TextEncoder().encode(canonicalJson(entry.sealedEnvelope)));
  }

  /**
   * Independently evaluates `evaluateGatewayDirectRecipientDecision` and dispatches encrypted
   * direct-peer deliveries across every original audience member in parallel with mailbox work.
   */
  async dispatchDirectRecipientsParallel(
    entry: HeldEntry,
    opts?: {
      readonly nowMs?: number;
      readonly owner?: string;
      readonly scopeDenied?: boolean;
      readonly isRouteReachable?: (recipientPrismId: string) => boolean;
      readonly isCooldownElapsed?: (recipientPrismId: string) => boolean;
    },
  ): Promise<void> {
    if (!entry.sealedEnvelope || !this.directPeerDeliverer) return;
    const eventId = entry.idempotencyKey ?? entry.heldId;
    const intended = entry.audience.filter((pid) => pid !== entry.id.prismId);
    if (intended.length === 0) return;

    const nowMs = opts?.nowMs ?? this.nowMsFn();
    const owner = opts?.owner ?? this.writerId ?? `browser-direct-${entry.id.prismId}`;
    const sealedHash = await this.sealedHashForOutboxEntry(entry);
    const revoked = this.getRevokedPrismIds();
    const targetThread = entry.payload.thread ?? (entry.threadId ? this.threadsMap.get(entry.threadId) : undefined);
    const audienceChanged =
      entry.needsReview ||
      (targetThread ? !sameAudience(entry.audience, audienceOf(targetThread)) : false);

    entry.receipts = entry.receipts ?? {};

    await Promise.all(
      intended.map(async (recipientPrismId) => {
        if (entry.receipts![recipientPrismId]) return;
        const facts: DirectClaimEvaluationFacts = {
          scopeDenied: Boolean(opts?.scopeDenied || revoked.has(recipientPrismId)),
          audienceChanged,
          routeAuthorized: !revoked.has(recipientPrismId),
          routeCapable: Boolean(this.directPeerDeliverer),
          routeReachable: opts?.isRouteReachable ? opts.isRouteReachable(recipientPrismId) : true,
          cooldownElapsed: opts?.isCooldownElapsed ? opts.isCooldownElapsed(recipientPrismId) : true,
        };
        const claim = await this.directClaimStore.claimRecipient({
          eventId,
          recipientPrismId,
          threadId: entry.threadId,
          originalAudience: entry.audience,
          sealedHash,
          owner,
          nowMs,
          facts,
        });
        if (claim.action !== 'claimDirectRecipient' || claim.token === undefined) {
          return;
        }
        try {
          const dRes = await this.directClaimStore.dispatchWithClaim({
            eventId,
            recipientPrismId,
            owner,
            token: claim.token,
            nowMs: opts?.nowMs ?? this.nowMsFn(),
            facts,
            sendFn: async () => {
              const res = await this.directPeerDeliverer!({
                recipientPrismId,
                threadId: entry.threadId,
                idempotencyKey: eventId,
                sealedEnvelope: entry.sealedEnvelope!,
                originalAudience: entry.audience,
              });
              const legacyAccepted =
                !this.requireSignedDirectReceipts && res.delivered === true && !res.transportAccepted;
              return {
                delivered: Boolean(res.signedReceipt || legacyAccepted),
                transportAccepted: Boolean(res.transportAccepted),
                receipt: res.signedReceipt,
                result: res,
              };
            },
          });
          if (dRes.action === 'settled' && dRes.result?.delivered) {
            entry.receipts![recipientPrismId] = {
              at: dRes.result.receiptAt ?? dRes.result.signedReceipt?.issuedAt ?? new Date().toISOString(),
              via: dRes.result.via ?? 'direct',
            };
          }
        } catch {
          // Transient peer/direct failure leaves recipient claim & pending state durable.
        }
      }),
    );
    entry.sentToOthers = Object.keys(entry.receipts).length > 0;
  }

  private async dispatchAwaitingDirectEntries(): Promise<void> {
    if (!this.directPeerDeliverer || this.awaitingReceiptsOutbox.size === 0) return;
    const id = this.identity ?? (await this.ensureIdentity().catch(() => null));
    if (!id) return;
    for (const [key, entry] of [...this.awaitingReceiptsOutbox.entries()]) {
      if (entry.needsReview || !entry.sealedEnvelope || entry.pendingRecipients.length === 0) continue;
      const heldView: HeldEntry = {
        heldId: entry.heldId,
        idempotencyKey: entry.idempotencyKey,
        threadId: entry.threadId,
        cfg: this.activeConfig,
        id,
        payload: entry.payload,
        deliveryClass: entry.deliveryClass,
        audience: [...entry.audience],
        waitingFor: [...entry.waitingFor],
        heldAt: entry.heldAt,
        needsReview: entry.needsReview,
        sentToOthers: entry.sentToOthers,
        sealedEnvelope: entry.sealedEnvelope,
        receipts: { ...entry.receipts },
        publicationState: entry.publicationState,
      };
      await this.dispatchDirectRecipientsParallel(heldView);
      const nextReceipts = heldView.receipts ?? {};
      const remaining = entry.intendedRecipients.filter((pid) => !nextReceipts[pid]);
      if (remaining.length === 0) {
        this.awaitingReceiptsOutbox.delete(key);
      } else {
        this.awaitingReceiptsOutbox.set(key, {
          ...entry,
          receipts: nextReceipts,
          pendingRecipients: remaining,
        });
      }
    }
  }

  private async scheduleDirectDeliveryForPendingEntries(): Promise<void> {
    if (!this.directPeerDeliverer) return;
    for (const h of [...this.heldThreadPayloads]) {
      if (h.needsReview || !h.sealedEnvelope) continue;
      await this.dispatchDirectRecipientsParallel(h);
    }
    await this.dispatchAwaitingDirectEntries();
    await this.persistDurableOutbox();
    this.emitHeld();
  }

  /**
   * Verifies and records an authentic recipient-signed direct delivery receipt once per
   * `(eventId, recipientPrismId)`, keeping any unresolved mailbox reservation intact.
   */
  async settleDirectDeliveryReceipt(params: {
    readonly idempotencyKeyOrEventId: string;
    readonly recipientPrismId: string;
    readonly receipt: SignedDirectDeliveryReceipt;
    readonly via?: string;
  }): Promise<'recorded' | 'duplicate' | 'refused'> {
    if (!this.outboxLoaded) await this.restoreDurableOutbox().catch(() => 0);
    const heldEntry = this.heldThreadPayloads.find((h) => {
      const evId = h.payload.type === 'verdant/thread-event/1' ? h.payload.event?.id : undefined;
      return (
        h.idempotencyKey === params.idempotencyKeyOrEventId ||
        h.heldId === params.idempotencyKeyOrEventId ||
        evId === params.idempotencyKeyOrEventId
      );
    });
    const waitingEntry = Array.from(this.awaitingReceiptsOutbox.values()).find((e) => {
      const evId = e.payload.type === 'verdant/thread-event/1' ? e.payload.event?.id : undefined;
      return (
        e.idempotencyKey === params.idempotencyKeyOrEventId ||
        e.heldId === params.idempotencyKeyOrEventId ||
        evId === params.idempotencyKeyOrEventId
      );
    });
    const targetSealed = heldEntry?.sealedEnvelope ?? waitingEntry?.sealedEnvelope;
    const threadId = heldEntry?.threadId ?? waitingEntry?.threadId ?? '';
    const originalAudience = heldEntry?.audience ?? waitingEntry?.audience ?? [];
    const eventId = heldEntry?.idempotencyKey ?? waitingEntry?.idempotencyKey ?? params.idempotencyKeyOrEventId;
    if (!targetSealed) return 'refused';

    const sealedHash = await sha256HexBytes(new TextEncoder().encode(canonicalJson(targetSealed)));
    const expectedPubJwk = this.peerProfilesMap.get(params.recipientPrismId)?.publicKeyJwk;
    const outcome = await this.directClaimStore.settleVerifiedReceipt({
      eventId,
      recipientPrismId: params.recipientPrismId,
      threadId,
      originalAudience,
      sealedHash,
      receipt: params.receipt,
      expectedPublicKeyJwk: expectedPubJwk,
    });
    if (outcome === 'refused') return 'refused';
    this.recordRecipientReceipt({
      idempotencyKeyOrEventId: eventId,
      recipientPrismId: params.recipientPrismId,
      via: params.via ?? 'direct-receipt',
      at: params.receipt.issuedAt,
    });
    await this.persistDurableOutbox();
    return outcome;
  }

  private effectiveIpnsWriteRoutes(cfg?: StitchStreamConfig | null): readonly SignedTransportRoute[] {
    if (this.explicitWriteRoutes && this.explicitWriteRoutes.length > 0) {
      return this.explicitWriteRoutes;
    }
    if (cfg?.writeRoutes && cfg.writeRoutes.length > 0) {
      return cfg.writeRoutes;
    }
    const custom = [
      ...(cfg?.ipnsRoutingUrls ?? []),
      ...(this.openTransportPrefs.ipnsRoutingUrls ?? []),
      ...(cfg?.ipnsRoutingUrl ? [cfg.ipnsRoutingUrl] : []),
      ...(this.openTransportPrefs.ipnsRoutingUrl ? [this.openTransportPrefs.ipnsRoutingUrl] : []),
    ];
    return resolveBootstrapIpnsWriteRoutes(custom);
  }

  setMailboxReservationStore(store: MailboxReservationStore): void {
    this.reservationStore = store;
    this.ipnsMailbox?.setReservationStore?.(store);
  }

  getMailboxReservationStore(): MailboxReservationStore {
    return this.reservationStore;
  }

  private ensureMailboxClient(routingUrl: string): VerdantIpnsMailboxClient {
    const readGateways = this.effectiveReadGateways(routingUrl);
    const writeRoutes = this.effectiveIpnsWriteRoutes();
    if (!this.ipnsMailbox) {
      this.ipnsMailbox = new VerdantIpnsMailboxClient({
        routingUrl,
        readGateways,
        writeRoutes,
        reservationStore: this.reservationStore,
        ...(this.writerId ? { writerId: this.writerId } : {}),
        ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      });
    } else {
      this.ipnsMailbox.setRoutingUrl?.(routingUrl);
      this.ipnsMailbox.setReadGateways?.(readGateways);
      this.ipnsMailbox.setWriteRoutes?.(writeRoutes);
      this.ipnsMailbox.setReservationStore?.(this.reservationStore);
    }
    return this.ipnsMailbox;
  }

  private toOutboxEntry(h: HeldEntry): StitchOutboxEntry {
    const p = h.payload;
    const kind: StitchOutboxEntry['kind'] =
      p.type === 'verdant/thread-event/1' ? 'message' : p.type === 'verdant/thread-updated/1' ? 'roster-update' : 'thread-create';
    const preview =
      p.type === 'verdant/thread-event/1'
        ? String(p.event?.body ?? '').slice(0, 140)
        : `Members: ${(p.thread?.participants ?? []).map((x) => x.label || x.prismId).join(', ')}`;
    const senderPrismId = h.id.prismId;
    const intendedRecipients = (h.audience ?? []).filter((pid) => pid !== senderPrismId);
    const receipts = h.receipts ?? {};
    const pendingRecipients = intendedRecipients.filter((pid) => !receipts[pid]);
    return {
      heldId: h.heldId,
      idempotencyKey: h.idempotencyKey ?? h.heldId,
      threadId: h.threadId,
      kind,
      preview,
      payload: h.payload,
      deliveryClass: h.deliveryClass,
      senderPrismId,
      audience: [...(h.audience ?? [])],
      intendedRecipients,
      receipts: { ...receipts },
      pendingRecipients,
      waitingFor: [...(h.waitingFor ?? [])],
      heldAt: h.heldAt,
      needsReview: h.needsReview,
      sentToOthers: h.sentToOthers,
      sealedEnvelope: h.sealedEnvelope ?? null,
      publicationState: h.publicationState ?? 'pending',
      ...(h.committedSeq !== undefined ? { committedSeq: h.committedSeq } : {}),
      ...(h.committedWriterUrl ? { committedWriterUrl: h.committedWriterUrl } : {}),
      ...(h.envelopeId ? { envelopeId: h.envelopeId } : {}),
      ...(h.envelopeDigest ? { envelopeDigest: h.envelopeDigest } : {}),
      ...(h.lastFailure ? { lastFailure: h.lastFailure } : {}),
    };
  }

  private async persistDurableOutbox(): Promise<void> {
    const map = new Map<string, StitchOutboxEntry>();
    for (const h of this.heldThreadPayloads) {
      const entry = this.toOutboxEntry(h);
      map.set(entry.idempotencyKey, entry);
    }
    for (const entry of this.awaitingReceiptsOutbox.values()) {
      if (!map.has(entry.idempotencyKey)) {
        map.set(entry.idempotencyKey, entry);
      }
    }
    await this.outboxStore.save(Array.from(map.values())).catch(() => {});
  }

  async restoreDurableOutbox(): Promise<number> {
    if (this.outboxLoaded) return this.heldThreadPayloads.length + this.awaitingReceiptsOutbox.size;
    this.outboxLoaded = true;
    const entries = await this.outboxStore.load().catch(() => [] as readonly StitchOutboxEntry[]);
    if (!entries.length) return 0;
    const id = this.identity ?? (await this.ensureIdentity().catch(() => null));
    let restored = 0;
    for (const entry of entries) {
      const pendingRecipients = entry.intendedRecipients.filter((pid) => !entry.receipts[pid]);
      if (entry.publicationState === 'committed' && entry.waitingFor.length === 0 && !entry.needsReview) {
        if (pendingRecipients.length > 0) {
          this.awaitingReceiptsOutbox.set(entry.idempotencyKey, { ...entry, pendingRecipients });
          restored += 1;
        }
        continue;
      }
      if (!this.heldThreadPayloads.some((h) => (h.idempotencyKey ?? h.heldId) === entry.idempotencyKey) && id) {
        this.heldThreadPayloads.push({
          heldId: entry.heldId,
          idempotencyKey: entry.idempotencyKey,
          threadId: entry.threadId,
          cfg: this.activeConfig,
          id,
          payload: entry.payload,
          deliveryClass: entry.deliveryClass,
          audience: [...entry.audience],
          waitingFor: [...entry.waitingFor],
          heldAt: entry.heldAt,
          needsReview: entry.needsReview,
          sentToOthers: entry.sentToOthers,
          sealedEnvelope: entry.sealedEnvelope,
          receipts: { ...entry.receipts },
          publicationState: entry.publicationState,
          ...(entry.committedSeq !== undefined ? { committedSeq: entry.committedSeq } : {}),
          ...(entry.committedWriterUrl ? { committedWriterUrl: entry.committedWriterUrl } : {}),
          ...(entry.envelopeId ? { envelopeId: entry.envelopeId } : {}),
          ...(entry.envelopeDigest ? { envelopeDigest: entry.envelopeDigest } : {}),
          ...(entry.lastFailure ? { lastFailure: entry.lastFailure } : {}),
        });
        restored += 1;
      }
    }
    if (restored > 0) this.emitHeld();
    return restored;
  }

  getOutboxEntries(): readonly StitchOutboxEntry[] {
    const out = new Map<string, StitchOutboxEntry>();
    for (const h of this.heldThreadPayloads) {
      const entry = this.toOutboxEntry(h);
      out.set(entry.idempotencyKey, entry);
    }
    for (const entry of this.awaitingReceiptsOutbox.values()) {
      if (!out.has(entry.idempotencyKey)) {
        out.set(entry.idempotencyKey, entry);
      }
    }
    return Array.from(out.values());
  }

  recordRecipientReceipt(params: {
    readonly idempotencyKeyOrEventId: string;
    readonly recipientPrismId: string;
    readonly via: string;
    readonly at?: string;
  }): boolean {
    const at = params.at ?? new Date().toISOString();
    let updated = false;
    for (const h of this.heldThreadPayloads) {
      const evId = h.payload.type === 'verdant/thread-event/1' ? h.payload.event?.id : undefined;
      if (
        h.idempotencyKey === params.idempotencyKeyOrEventId ||
        h.heldId === params.idempotencyKeyOrEventId ||
        evId === params.idempotencyKeyOrEventId
      ) {
        if (!h.audience.includes(params.recipientPrismId)) continue;
        h.receipts = h.receipts ?? {};
        if (!h.receipts[params.recipientPrismId]) {
          h.receipts[params.recipientPrismId] = { at, via: params.via };
          updated = true;
        }
        h.sentToOthers = Object.keys(h.receipts).length > 0;
      }
    }
    const waitingEntry = Array.from(this.awaitingReceiptsOutbox.values()).find((e) => {
      const evId = e.payload.type === 'verdant/thread-event/1' ? e.payload.event?.id : undefined;
      return (
        e.idempotencyKey === params.idempotencyKeyOrEventId ||
        e.heldId === params.idempotencyKeyOrEventId ||
        evId === params.idempotencyKeyOrEventId
      );
    });
    if (waitingEntry && waitingEntry.intendedRecipients.includes(params.recipientPrismId)) {
      if (!waitingEntry.receipts[params.recipientPrismId]) {
        const nextReceipts = {
          ...waitingEntry.receipts,
          [params.recipientPrismId]: { at, via: params.via },
        };
        const pendingRecipients = waitingEntry.intendedRecipients.filter((pid) => !nextReceipts[pid]);
        if (pendingRecipients.length === 0) {
          this.awaitingReceiptsOutbox.delete(waitingEntry.idempotencyKey);
        } else {
          this.awaitingReceiptsOutbox.set(waitingEntry.idempotencyKey, {
            ...waitingEntry,
            receipts: nextReceipts,
            pendingRecipients,
          });
        }
        updated = true;
      }
    }
    if (updated) {
      void this.persistDurableOutbox();
      this.emitHeld();
    }
    return updated;
  }

  async ensureLocalIpnsName(routingUrl = DEFAULT_IPNS_ROUTING_URL): Promise<string> {
    const mb = this.ensureMailboxClient(routingUrl);
    const st = await mb.ensureMailboxState();
    if (this.snapshot.localIpnsName !== st.keypair.ipnsName) {
      this.emit({ localIpnsName: st.keypair.ipnsName });
    }
    return st.keypair.ipnsName;
  }

  private effectiveIpnsRoutingUrl(cfg?: StitchStreamConfig | null): string {
    return (
      cfg?.ipnsRoutingUrl ||
      this.activeConfig?.ipnsRoutingUrl ||
      this.openTransportPrefs.ipnsRoutingUrl ||
      DEFAULT_IPNS_ROUTING_URL
    );
  }

  private effectiveOpenMailboxUrl(cfg?: StitchStreamConfig | null): string | undefined {
    return (
      cfg?.openMailboxUrl ||
      this.activeConfig?.openMailboxUrl ||
      this.openTransportPrefs.openMailboxUrl ||
      undefined
    );
  }

  private effectiveReadGateways(routingUrl: string) {
    const explicit = this.effectiveIpnsWriteRoutes()
      .filter((r) => r.operations.includes('ipns:read'))
      .map((r) => ({
        url: r.url,
        kind: (r.kind === 'trustless-gateway' ? 'trustless-gateway' : 'delegated-routing') as
          | 'delegated-routing'
          | 'trustless-gateway',
      }));
    if (
      this.explicitWriteRoutes &&
      this.explicitWriteRoutes.length > 0 &&
      explicit.length > 0 &&
      !this.explicitWriteRoutes.some((r) => r.url.replace(/\/+$/, '') === DEFAULT_IPNS_ROUTING_URL)
    ) {
      return explicit;
    }
    const base = getDiscoveryIpnsGateways();
    const clean = routingUrl.replace(/\/+$/, '');
    const merged = [...explicit];
    const seen = new Set(merged.map((g) => g.url.replace(/\/+$/, '')));
    if (clean && clean !== DEFAULT_IPNS_ROUTING_URL && !seen.has(clean)) {
      seen.add(clean);
      merged.unshift({ url: clean, kind: 'delegated-routing' as const });
    }
    for (const g of base) {
      const k = g.url.replace(/\/+$/, '');
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(g);
      }
    }
    return merged;
  }

  setActiveThreadId(threadId: string | null): void {
    this.activeThreadId = threadId;
  }

  getOpenTransportConfig(): { readonly ipnsRoutingUrl: string; readonly openMailboxUrl: string } {
    return {
      ipnsRoutingUrl: this.openTransportPrefs.ipnsRoutingUrl ?? this.activeConfig?.ipnsRoutingUrl ?? '',
      openMailboxUrl: this.openTransportPrefs.openMailboxUrl ?? this.activeConfig?.openMailboxUrl ?? '',
    };
  }

  async setOpenTransportConfig(prefs: {
    readonly ipnsRoutingUrl?: string;
    readonly openMailboxUrl?: string;
  }): Promise<{ readonly ok: boolean; readonly error?: string }> {
    let normalizedRouting: string | undefined;
    let normalizedMailbox: string | undefined;
    try {
      normalizedRouting = normalizeOptionalEndpointUrl(prefs.ipnsRoutingUrl);
      normalizedMailbox = normalizeOptionalEndpointUrl(prefs.openMailboxUrl);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Invalid transport URL.' };
    }

    const nextPrefs: OpenTransportPrefs = {
      ...(normalizedRouting ? { ipnsRoutingUrl: normalizedRouting } : {}),
      ...(normalizedMailbox ? { openMailboxUrl: normalizedMailbox } : {}),
    };
    this.openTransportPrefs = nextPrefs;
    saveOpenTransportPrefs(nextPrefs);

    const routingUrl = normalizedRouting || DEFAULT_IPNS_ROUTING_URL;
    const readGateways = this.effectiveReadGateways(routingUrl);
    if (this.ipnsMailbox) {
      this.ipnsMailbox.setRoutingUrl?.(routingUrl);
      this.ipnsMailbox.setReadGateways?.(readGateways);
    }
    this.ipnsConsecutiveFailures = 0;
    this.ipnsNextAllowedPollAtMs = 0;

    if (this.activeConfig) {
      const updatedConfig: StitchStreamConfig = {
        ...this.activeConfig,
        ...(normalizedRouting ? { ipnsRoutingUrl: normalizedRouting } : {}),
        ...(normalizedMailbox ? { openMailboxUrl: normalizedMailbox } : {}),
      };
      if (!normalizedRouting) {
        delete (updatedConfig as { ipnsRoutingUrl?: string }).ipnsRoutingUrl;
      }
      if (!normalizedMailbox) {
        delete (updatedConfig as { openMailboxUrl?: string }).openMailboxUrl;
      }
      this.activeConfig = updatedConfig;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(updatedConfig));
        } catch {
          // Non-fatal
        }
      }
      if (this.activeIdentity) {
        this.openEventStream(updatedConfig, this.activeIdentity, false);
      }
      this.emit({ config: updatedConfig, openTransportPrefs: nextPrefs, error: null });
    } else {
      this.emit({ openTransportPrefs: nextPrefs, error: null });
    }
    return { ok: true };
  }

  getIpnsPollDelayMs(): number {
    return IPNS_POLL_BACKOFF_STEPS_MS[
      Math.min(this.ipnsConsecutiveFailures, IPNS_POLL_BACKOFF_STEPS_MS.length - 1)
    ];
  }

  getIpnsPollState(): {
    readonly polling: boolean;
    readonly consecutiveFailures: number;
    readonly nextDelayMs: number;
  } {
    return {
      polling: this.isIpnsPolling(),
      consecutiveFailures: this.ipnsConsecutiveFailures,
      nextDelayMs: this.getIpnsPollDelayMs(),
    };
  }

  refreshGatewayDiscovery(): void {
    const routingUrl = this.effectiveIpnsRoutingUrl();
    const readGateways = this.effectiveReadGateways(routingUrl);
    if (this.ipnsMailbox) {
      this.ipnsMailbox.setRoutingUrl?.(routingUrl);
      this.ipnsMailbox.setReadGateways?.(readGateways);
    }
    this.ipnsNextAllowedPollAtMs = 0;
    void this.pollIpnsMailboxesNow({ respectCooldown: true });
  }

  async pollIpnsMailboxesNow(opts?: {
    readonly maxPeersPerCycle?: number;
    readonly activeThreadId?: string | null;
    readonly respectCooldown?: boolean;
  }): Promise<number> {
    const routingUrl = this.effectiveIpnsRoutingUrl();
    const readGateways = this.effectiveReadGateways(routingUrl);
    const nowMs = Date.now();
    const allGatewaysCooled =
      readGateways.length > 0
        ? readGateways.every((g) => isGatewayRateLimited(g.url, nowMs))
        : isGatewayRateLimited(routingUrl, nowMs);
    if (opts?.respectCooldown && (nowMs < this.ipnsNextAllowedPollAtMs || allGatewaysCooled)) {
      return 0;
    }
    if (!this.outboxLoaded) {
      await this.restoreDurableOutbox().catch(() => 0);
    }
    const mbClient = this.ensureMailboxClient(routingUrl);
    this.ipnsMailbox = mbClient;
    // A browser follows only mailboxes it was given (an invite or share), active invite drop
    // mailboxes awaiting a helper join request, and the mailboxes of non-revoked thread peers.
    const revokedMailboxes = new Set<string>(
      Array.from(this.revokedHelpersMap.values())
        .map((r) => r.targetIpnsMailbox)
        .filter((x): x is string => Boolean(x)),
    );
    for (const rec of loadMintedAgentRecords()) {
      if (rec.revokedAt && rec.ipnsName) revokedMailboxes.add(rec.ipnsName);
    }
    const revokedIds = this.getRevokedPrismIds();
    const authorizedHelperMailboxes = Array.from(this.helperAuthorizationsMap.values())
      .filter((a) => !revokedIds.has(a.helperPrismId))
      .map((a) => a.helperIpnsMailbox)
      .filter((mb) => IPNS_NAME_RE.test(mb));
    const rememberedContactMailboxes = Array.from(rememberedMailboxes().entries())
      .filter(([pid, mb]) => !revokedIds.has(pid) && IPNS_NAME_RE.test(mb))
      .map(([, mb]) => mb);
    const configuredPeers = [
      ...new Set([
        ...(this.activeConfig?.ipnsPeerMailboxes ?? []),
        ...this.memberMailboxes(),
        ...this.pendingInviteDropMailboxes(),
        ...authorizedHelperMailboxes,
        ...rememberedContactMailboxes,
      ]),
    ].filter((mb) => !revokedMailboxes.has(mb));

    // Active-first priority ordering (`CR-7`):
    //   1) own local mailbox
    //   2) participants in the currently active thread + un-keyed peers awaiting HPKE discovery
    //   3) inactive/non-thread contacts (round-robin bounded to avoid bursting Cloudflare 429)
    const selfIpns = this.ipnsMailbox.getLocalIpnsName() ?? this.snapshot.localIpnsName;
    const priorityMailboxSet = new Set<string>();
    const activeTid = opts?.activeThreadId !== undefined ? opts.activeThreadId : this.activeThreadId;
    const activeThread = activeTid ? this.threadsMap.get(activeTid) : undefined;
    const mailboxForParticipant = (prismId: string, hinted?: string): string | undefined => {
      const mb =
        this.peerProfilesMap.get(prismId)?.ipnsMailbox ??
        rememberedMailboxes().get(prismId) ??
        hinted;
      return mb && IPNS_NAME_RE.test(mb) ? mb : undefined;
    };
    if (activeThread) {
      for (const p of activeThread.participants) {
        if (revokedIds.has(p.prismId)) continue;
        const mb = mailboxForParticipant(p.prismId, p.ipnsMailbox);
        if (mb && !revokedMailboxes.has(mb)) priorityMailboxSet.add(mb);
      }
    }
    for (const [pid, mb] of rememberedMailboxes().entries()) {
      if (revokedIds.has(pid) || revokedMailboxes.has(mb) || !IPNS_NAME_RE.test(mb)) continue;
      if (!this.peerProfilesMap.get(pid)?.hpkePublicKey) priorityMailboxSet.add(mb);
    }
    for (const t of this.threadsMap.values()) {
      for (const p of t.participants) {
        if (revokedIds.has(p.prismId) || this.peerProfilesMap.get(p.prismId)?.hpkePublicKey) continue;
        const mb = mailboxForParticipant(p.prismId, p.ipnsMailbox);
        if (mb && !revokedMailboxes.has(mb)) priorityMailboxSet.add(mb);
      }
    }

    const allKnownPeers =
      selfIpns && !configuredPeers.includes(selfIpns)
        ? [selfIpns, ...configuredPeers]
        : [...configuredPeers];
    const tierPrimary: string[] = [];
    if (selfIpns && allKnownPeers.includes(selfIpns)) tierPrimary.push(selfIpns);
    for (const mb of allKnownPeers) {
      if (mb !== selfIpns && priorityMailboxSet.has(mb)) tierPrimary.push(mb);
    }
    const tierSecondary = allKnownPeers.filter((mb) => mb !== selfIpns && !priorityMailboxSet.has(mb));

    const maxPeers = Math.max(1, opts?.maxPeersPerCycle ?? MAX_IPNS_PEERS_PER_POLL_CYCLE);
    const peersToPoll: string[] = tierPrimary.slice(0, maxPeers);
    const remainingSlots = maxPeers - peersToPoll.length;
    if (remainingSlots > 0 && tierSecondary.length > 0) {
      const start = this.ipnsPollCursor % tierSecondary.length;
      const take = Math.min(remainingSlots, tierSecondary.length);
      for (let i = 0; i < take; i++) {
        peersToPoll.push(tierSecondary[(start + i) % tierSecondary.length]!);
      }
      this.ipnsPollCursor = (start + take) % tierSecondary.length;
    }

    const collected: Array<{ readonly envelope: VerdantEnvelopeV2; readonly relayPayload?: StitchRelayPayload; readonly releasePin?: unknown }> = [];
    let anyOk = false;
    let sawGatewayFailure = false;
    let sawRateLimit = false;
    for (const peerName of peersToPoll) {
      try {
        const res = await this.ipnsMailbox.pollPeerMailbox(peerName);
        const refusedList = Array.isArray(res.refused) ? res.refused : [];
        if (res.headSeq > 0 || res.envelopes.length > 0 || refusedList.length === 0) anyOk = true;
        if (refusedList.some((r) => /\b429\b|rate[- ]?limit|Failed to fetch|TypeError|timeout|abort|HTTP 5\d\d/i.test(r))) {
          sawGatewayFailure = true;
          if (refusedList.some((r) => /\b429\b|rate[- ]?limit/i.test(r))) sawRateLimit = true;
        }
        for (const env of res.envelopes) {
          const payloadObj = env.payload as {
            relayPayload?: StitchRelayPayload;
            releasePin?: unknown;
          };
          collected.push({
            envelope: env,
            relayPayload:
              payloadObj?.relayPayload ??
              (await this.ipnsMailbox.resolveRelayPayloadOrKeep<StitchRelayPayload>(env)),
            releasePin: payloadObj?.releasePin,
          });
        }
      } catch (err) {
        sawGatewayFailure = true;
        if (err instanceof Error && /\b429\b|rate[- ]?limit/i.test(err.message)) {
          sawRateLimit = true;
        }
      }
    }
    const peers = allKnownPeers;
    if (anyOk || peersToPoll.length === 0) {
      this.ipnsConsecutiveFailures = 0;
      this.ipnsNextAllowedPollAtMs = 0;
    } else if (sawGatewayFailure) {
      this.ipnsConsecutiveFailures += 1;
      const delay = this.getIpnsPollDelayMs();
      const gwCooldown = getGatewayCooldownRemainingMs(routingUrl);
      this.ipnsNextAllowedPollAtMs = Date.now() + Math.max(delay, gwCooldown);
      if (sawRateLimit) {
        this.emit({
          error:
            'IPNS gateway rate-limited (HTTP 429). Backing off polling automatically; configure a custom Delegated Routing URL or Open Mailbox URL in Settings.',
        });
      }
    }
    // Envelopes an earlier poll verified but could not read the payload parts of: delivered once they read.
    try {
      for (const r of await this.ipnsMailbox.retryUnresolvedRelayPayloads<StitchRelayPayload>()) {
        collected.push({ envelope: r.envelope, relayPayload: r.relayPayload });
      }
    } catch {
      // Offline tolerance: kept for the next poll
    }

    // Two-pass IPNS ingestion:
    //   Pass 1: decrypt sealed encrypted-chat payloads addressed to us + ingest ALL profiles,
    //           thread-created/updated manifests, presence, space policies, and release pins FIRST!
    //   Pass 2: chronologically sort & verify all thread-event payloads across all mailboxes.
    const deferredEvents: Array<{ readonly envelope: VerdantEnvelopeV2; readonly payload: StitchRelayPayload }> = [];
    let ingested = 0;

    const handleUnwrapped = async (envelope: VerdantEnvelopeV2, rp: StitchRelayPayload) => {
      if (rp.type === ENCRYPTED_CHAT_SCHEMA || rp.sealedChat?.schema === ENCRYPTED_CHAT_SCHEMA) {
        const sealed = (rp.sealedChat ?? rp) as SealedChatEnvelopePayload;
        const hpkeJwk = this.bootedRoot?.keys.hpke;
        const myIds = this.bootedRoot?.linked ?? (this.identity ? [this.identity.prismId] : []);
        if (hpkeJwk?.d && myIds.length > 0) {
          try {
            const opened = await openChatPayload<StitchRelayPayload>({
              sealed,
              recipientPrismIds: myIds,
              hpkePrivateJwk: hpkeJwk,
            });
            if (opened && typeof opened === 'object') {
              await handleUnwrapped(envelope, opened);
            }
          } catch {
            // Ciphertext not addressed to us or tampered
          }
        }
        return;
      }
      if (rp.type === SUBSTRATE_PROFILE_SCHEMA && rp.profile?.prismId) {
        // Cryptographic sender binding: profile.prismId MUST match outer signed envelope senderPrismId
        if (envelope.senderPrismId === rp.profile.prismId) {
          await this.ingestRelayMessage(rp);
          ingested += 1;
        }
        return;
      }
      if (rp.type === 'verdant/thread-event/1' && rp.event?.threadId) {
        deferredEvents.push({ envelope, payload: rp });
        return;
      }
      if (
        (rp.type === 'verdant/thread-created/1' ||
          rp.type === 'verdant/thread-updated/1' ||
          rp.type === 'verdant/thread-snapshot/1') &&
        rp.thread?.id
      ) {
        const reason = threadRecordRefusal(
          this.threadsMap.get(rp.thread.id),
          rp.thread,
          envelope.senderPrismId,
          this.getRevokedPrismIds(),
        );
        if (reason) {
          this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
          return;
        }
        await this.ingestRelayMessage({ type: rp.type, thread: rp.thread });
        ingested += 1;
        for (const govEv of rp.governanceEvents ?? []) {
          if (govEv?.threadId === rp.thread.id) {
            deferredEvents.push({ envelope, payload: { type: 'verdant/thread-event/1', event: govEv } });
          }
        }
        return;
      }
      await this.ingestRelayMessage(rp);
      ingested += 1;
    };

    for (const item of collected) {
      if (item.relayPayload && typeof item.relayPayload === 'object') {
        await handleUnwrapped(item.envelope, item.relayPayload);
      }
      if (item.releasePin && typeof item.releasePin === 'object') {
        try {
          const verifiedPin = await verifyReleasePin(item.releasePin);
          const updater = (
            globalThis as {
              __VERDANT_UPDATER__?: {
                applyVerifiedManifest?: (manifest: LiveBundleManifest) => Promise<boolean>;
              };
            }
          ).__VERDANT_UPDATER__;
          if (updater?.applyVerifiedManifest) {
            await updater.applyVerifiedManifest(verifiedPin.bundle);
            ingested += 1;
          }
        } catch {
          // Refused tampered or QA-incomplete Release Pin
        }
      }
    }

    // Pass 2: sort deferred thread events chronologically across all mailboxes
    deferredEvents.sort((a, b) => {
      const ta = a.payload.event?.at ?? '';
      const tb = b.payload.event?.at ?? '';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    for (const item of deferredEvents) {
      const ev = item.payload.event;
      if (ev && !this.threadsMap.has(ev.threadId) && !this.getRevokedPrismIds().has(ev.senderPrismId)) {
        // Materialize thread metadata for cryptographically verified legacy IPNS events
        // whose original thread-created predated IPNS retention (strict signature verified right after!)
        const senderParticipants: StitchParticipant[] = [
          { prismId: ev.senderPrismId, kind: ev.senderKind, label: this.peersMap.get(ev.senderPrismId)?.label ?? ev.senderPrismId },
        ];
        // Reading a public event never makes this browser a member: membership comes only from a
        // thread record signed by a member that names this browser's Prism ID.
        const synthetic: StitchThread = {
          schema: 'verdant/universal-thread/1',
          id: ev.threadId,
          title:
            ev.threadId,
          cardinality: 'multi-party',
          mlsEpoch: Math.max(1, Number(ev.mlsEpoch) || 1),
          participants: senderParticipants,
          createdAt: ev.at,
          updatedAt: ev.at,
        };
        const preCheck = await verifyStitchThreadEvent({
          event: ev,
          thread: synthetic,
          pinnedKeys: this.pinnedKeys,
          humanHandleAliases: this.humanHandleAliases,
        });
        if (preCheck.ok) {
          this.threadsMap.set(ev.threadId, synthetic);
        }
      }
      // Never auto-admit a non-member or revoked sender into an existing thread just because
      // they posted an event: membership changes come solely from authorized thread records.
      await this.ingestRelayMessage(item.payload);
      ingested += 1;
    }

    if (ingested > 0) {
      void this.persistEncryptedArchive();
    }
    if (anyOk && !this.snapshot.ipnsConnected) {
      this.emit({ ipnsConnected: true, ipnsPeerMailboxes: peers });
    }
    // Publish our own signed substrate profile (public HPKE key only, zero plaintext chat) once online,
    // then flush any locally signed helper authorizations sequentially on the IPNS mailbox queue.
    const shouldPublishProfile = !this.profilePublished && Boolean(this.bootedRoot?.keys.hpke?.x) && anyOk;
    const shouldFlushGrants = !this.helperGrantsFlushed && anyOk && this.helperAuthorizationsMap.size > 0;
    if (shouldFlushGrants) this.helperGrantsFlushed = true;
    const shouldFlushRevocations = !this.helperRevocationsFlushed && anyOk && this.revokedHelpersMap.size > 0;
    if (shouldFlushRevocations) this.helperRevocationsFlushed = true;
    if (shouldPublishProfile || shouldFlushGrants || shouldFlushRevocations || anyOk) {
      void (async () => {
        if (shouldPublishProfile) await this.publishOwnProfile().catch(() => {});
        if (shouldFlushGrants) await this.flushUnpublishedHelperGrants().catch(() => {});
        if (shouldFlushRevocations) await this.flushUnpublishedHelperRevocations().catch(() => {});
        if (anyOk) await this.flushContactReturnAcks().catch(() => undefined);
        if (this.heldThreadPayloads.length > 0) await this.retryHeldThreadPayloads().catch(() => {});
      })();
    }
    return ingested;
  }

  private scheduleNextIpnsPoll(): void {
    if (typeof window === 'undefined') return;
    if (this.ipnsPollTimer) clearTimeout(this.ipnsPollTimer);
    const cooldownDelay = Math.max(
      this.getIpnsPollDelayMs(),
      getGatewayCooldownRemainingMs(this.effectiveIpnsRoutingUrl()),
      Math.max(0, this.ipnsNextAllowedPollAtMs - Date.now()),
    );
    this.ipnsPollTimer = setTimeout(() => {
      if (!this.ipnsPollTimer) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        this.scheduleNextIpnsPoll();
        return;
      }
      void this.pollIpnsMailboxesNow({ respectCooldown: true })
        .catch(() => 0)
        .finally(() => {
          if (this.ipnsPollTimer) this.scheduleNextIpnsPoll();
        });
    }, cooldownDelay);
  }

  private startIpnsPolling(): void {
    if (this.ipnsPollTimer || typeof window === 'undefined') return;
    this.scheduleNextIpnsPoll();
    void this.ensureLocalIpnsName(this.effectiveIpnsRoutingUrl())
      .then(() => this.pollIpnsMailboxesNow({ respectCooldown: true }))
      .catch(() => {});
  }

  async autoRestore(): Promise<void> {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    // Boot single durable root identity first (migrating legacy split localStorage keys cleanly)
    await this.ensureIdentity().catch(() => {});
    await this.restoreDurableOutbox().catch(() => 0);
    this.startIpnsPolling();

    // 1. Check URL hash params (`#sync=prism-sync-...&handle=...&mailbox=https://...`) for 1-click pairing
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const hashTopic = hashParams.get('sync');
    const hashHandle = hashParams.get('handle') || '';
    const hashMailbox = hashParams.get('mailbox') || undefined;
    if (hashTopic && /^prism-sync-[0-9a-f]{12,64}$/.test(hashTopic)) {
      await this.connect({
        provider: hashMailbox ? 'direct' : 'github',
        handle: hashHandle,
        syncTopic: hashTopic,
        relayUrl: DEFAULT_RELAY,
        ...(hashMailbox ? { openMailboxUrl: hashMailbox } : {}),
      });
      return;
    }

    // 2. Restore saved Identity Stream config from localStorage
    if (typeof localStorage !== 'undefined') {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_CONFIG_KEY) || 'null') as StitchStreamConfig | null;
        if (saved?.syncTopic) {
          await this.connect(saved);
        }
      } catch {
        // Ignore corrupt config
      }
    }
  }

  async connect(config: StitchStreamConfig): Promise<void> {
    const cleanTopic = config.syncTopic.trim();
    if (!cleanTopic) {
      this.emit({ error: 'Sync channel code is required.' });
      return;
    }
    const normalizedRoutingUrl =
      config.ipnsRoutingUrl?.trim().replace(/\/+$/, '') || this.openTransportPrefs.ipnsRoutingUrl;
    const normalizedMailboxUrl =
      config.openMailboxUrl?.trim().replace(/\/+$/, '') || this.openTransportPrefs.openMailboxUrl;
    const normalized: StitchStreamConfig = {
      provider: config.provider,
      handle: config.handle.trim(),
      syncTopic: cleanTopic,
      relayUrl: (config.relayUrl || DEFAULT_RELAY).replace(/\/+$/, ''),
      ...(normalizedMailboxUrl ? { openMailboxUrl: normalizedMailboxUrl } : {}),
      ...(normalizedRoutingUrl ? { ipnsRoutingUrl: normalizedRoutingUrl } : {}),
      ...(config.ipnsPeerMailboxes && config.ipnsPeerMailboxes.length > 0
        ? { ipnsPeerMailboxes: config.ipnsPeerMailboxes }
        : {}),
    };
    const id = await this.ensureIdentity(normalized.handle);
    const localThumb = p256KeyThumbprint(id.publicKeyJwk);
    if (localThumb) {
      this.pinnedKeys.set(id.prismId, localThumb);
    }
    this.registerHumanHandleAlias(normalized.handle, id.prismId);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(normalized));
      } catch {
        // Ignore
      }
    }

    this.activeConfig = normalized;
    this.activeIdentity = id;
    this.reconnectAttempt = 0;
    this.clearTimers();
    this.es?.close();
    this.es = null;
    this.openEs?.close();
    this.openEs = null;
    this.emit({
      connecting: true,
      connected: false,
      config: normalized,
      localPrismId: id.prismId,
      error: null,
    });

    this.bindLifecycleListeners();
    this.startIpnsPolling();
    this.openEventStream(normalized, id, true);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    // The IPNS mailbox poll is the live-update path; (re)opening a relay stream must never stop
    // it. Only disconnect() stops polling.
  }

  private stopIpnsPolling(): void {
    if (this.ipnsPollTimer) {
      clearTimeout(this.ipnsPollTimer);
      this.ipnsPollTimer = null;
    }
  }

  /** True while the IPNS live-update poll is scheduled (for tests and diagnostics). */
  isIpnsPolling(): boolean {
    return this.ipnsPollTimer !== null;
  }

  private bindLifecycleListeners(): void {
    if (this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = true;
    const onResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (!this.activeConfig || !this.activeIdentity) return;
      void this.pollCatchUp();
      void this.pollIpnsMailboxesNow({ respectCooldown: true });
      const stale = this.lastSseActivityMs > 0 && Date.now() - this.lastSseActivityMs > 50_000;
      if (!this.es || this.es.readyState === EventSource.CLOSED || stale) {
        this.openEventStream(this.activeConfig, this.activeIdentity, false);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onResume);
    }
    window.addEventListener('online', onResume);
  }

  private async pollCatchUp(): Promise<void> {
    const cfg = this.activeConfig;
    if (!cfg || typeof fetch === 'undefined') return;
    const since = this.lastNtfyId || '15m';
    try {
      const url = `${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}/json?poll=1&since=${encodeURIComponent(since)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const text = (await res.text()).trim();
      if (!text) return;
      for (const line of text.split('\n')) {
        try {
          const envelope = JSON.parse(line) as { id?: string; event?: string; message?: string };
          if (envelope.id) this.lastNtfyId = envelope.id;
          if (envelope.event !== 'message' || !envelope.message) continue;
          const payload = JSON.parse(envelope.message) as StitchRelayPayload;
          this.ingestQueue = this.ingestQueue
            .then(async () => {
              // An unsigned relay frame can never change thread membership.
              if (payload.type === 'verdant/thread-created/1' || payload.type === 'verdant/thread-updated/1') return;
              await this.ingestRelayMessage(payload);
            })
            .catch(() => {});
        } catch {
          // Ignore malformed line
        }
      }
    } catch {
      // Offline tolerance
    }

    // Dual-transport catch-up: also poll open-protocol verdant/envelope/2 mailbox if configured
    if (cfg.openMailboxUrl) {
      try {
        const mUrl = `${cfg.openMailboxUrl}/mailbox/${encodeURIComponent(cfg.syncTopic)}?since=${this.lastOpenMailboxSeq}`;
        const mRes = await fetch(mUrl, { cache: 'no-store' });
        if (mRes.ok) {
          const data = (await mRes.json()) as {
            records?: Array<{ seq?: number; envelope?: VerdantEnvelopeV2 }>;
          };
          for (const rec of data.records ?? []) {
            if (typeof rec.seq === 'number' && rec.seq > this.lastOpenMailboxSeq) {
              this.lastOpenMailboxSeq = rec.seq;
            }
            if (!rec.envelope) continue;
            const env = rec.envelope;
            this.ingestQueue = this.ingestQueue
              .then(async () => {
                await this.ingestOpenMailboxEnvelope(env);
              })
              .catch(() => {});
          }
        }
      } catch {
        // Offline tolerance
      }
    }
  }

  private async ingestOpenMailboxEnvelope(rawEnvelope: unknown): Promise<void> {
    const verdict = await verifyEnvelopeV2(rawEnvelope, {
      seenNonces: this.openMailboxSeenNonces,
    });
    if (!verdict.ok) {
      this.emit({
        refusedCount: this.snapshot.refusedCount + 1,
        lastRefusal: `open-mailbox(${verdict.code}): ${verdict.reason}`,
      });
      return;
    }
    const relayPayload = (verdict.envelope.payload as { relayPayload?: StitchRelayPayload })
      ?.relayPayload;
    if (relayPayload && typeof relayPayload === 'object') {
      if ((relayPayload.type === 'verdant/thread-created/1' || relayPayload.type === 'verdant/thread-updated/1') && relayPayload.thread?.id) {
        const reason = threadRecordRefusal(
          this.threadsMap.get(relayPayload.thread.id),
          relayPayload.thread,
          verdict.envelope.senderPrismId,
        );
        if (reason) {
          this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
          return;
        }
      }
      await this.ingestRelayMessage(relayPayload);
    }
  }

  private heldThreadPayloads: HeldEntry[] = [];

  private emitHeld(): void {
    this.emit({
      heldDrafts: this.heldThreadPayloads.map((h) => {
        const p = h.payload;
        const kind: StitchHeldDraft['kind'] =
          p.type === 'verdant/thread-event/1' ? 'message' : p.type === 'verdant/thread-updated/1' ? 'roster-update' : 'thread-create';
        const preview =
          p.type === 'verdant/thread-event/1'
            ? String(p.event?.body ?? '').slice(0, 140)
            : `Members: ${(p.thread?.participants ?? []).map((x) => x.label || x.prismId).join(', ')}`;
        return {
          heldId: h.heldId,
          threadId: h.threadId,
          kind,
          preview,
          audience: h.audience,
          waitingFor: h.waitingFor,
          heldAt: h.heldAt,
          needsReview: h.needsReview,
          sentToOthers: h.sentToOthers,
          ...(h.publicationState ? { publicationState: h.publicationState } : {}),
          ...(h.lastFailure ? { lastFailure: h.lastFailure } : {}),
        };
      }),
    });
  }

  /** Sends held thread payloads and queued durable outbox sends; survives restarts and cools down cleanly. */
  async retryPendingOutbox(): Promise<{ readonly committed: number; readonly pending: number }> {
    await this.restoreDurableOutbox();
    await this.retryHeldThreadPayloads();
    const pending = this.heldThreadPayloads.length;
    const committed = Array.from(this.awaitingReceiptsOutbox.values()).filter(
      (e) => e.publicationState === 'committed',
    ).length;
    return { committed, pending };
  }

  private async retryHeldThreadPayloads(): Promise<void> {
    if (!this.outboxLoaded) await this.restoreDurableOutbox().catch(() => 0);
    if (this.retryingHeldPayloads || (this.heldThreadPayloads.length === 0 && this.awaitingReceiptsOutbox.size === 0)) return;
    this.retryingHeldPayloads = true;
    try {
      const activeMbId = this.ipnsMailbox?.getLocalIpnsName?.() ?? null;
      const activeRes = activeMbId ? await this.reservationStore.loadReservation(activeMbId) : null;
      const snapshotRaw = [...this.heldThreadPayloads];
      const snapshot = activeRes
        ? [
            ...snapshotRaw.filter((h) => (h.idempotencyKey ?? h.heldId) === activeRes.eventId),
            ...snapshotRaw.filter((h) => (h.idempotencyKey ?? h.heldId) !== activeRes.eventId),
          ]
        : snapshotRaw;
      const snapshotIds = new Set(snapshot.map((h) => h.heldId));
      this.heldThreadPayloads = this.heldThreadPayloads.filter((h) => !snapshotIds.has(h.heldId));
      for (const h of snapshot) {
        if (h.needsReview) {
          this.heldThreadPayloads.push(h);
          continue;
        }
        const pub = await this.publishToTransports(h.cfg, h.id, h.payload, h.deliveryClass, h);
        if (
          pub.ok &&
          (h.payload.type === 'verdant/thread-event/1' ||
            h.payload.type === 'verdant/thread-created/1' ||
            h.payload.type === 'verdant/thread-updated/1')
        ) {
          await this.ingestRelayMessage(h.payload).catch(() => undefined);
        }
      }
      await this.dispatchAwaitingDirectEntries();
      this.emitHeld();
      await this.persistDurableOutbox();
    } finally {
      this.retryingHeldPayloads = false;
    }
  }

  /** Discards a held draft: it is never sent. */
  cancelHeldDraft(heldId: string): boolean {
    const before = this.heldThreadPayloads.length;
    this.heldThreadPayloads = this.heldThreadPayloads.filter((h) => h.heldId !== heldId);
    this.emitHeld();
    void this.persistDurableOutbox();
    return this.heldThreadPayloads.length < before;
  }

  /** The person reviewed a held draft against the current roster: it may now go to that roster. */
  async approveHeldDraft(heldId: string): Promise<boolean> {
    const h = this.heldThreadPayloads.find((x) => x.heldId === heldId);
    if (!h) return false;
    const t = this.threadsMap.get(h.threadId);
    h.audience = audienceOf(h.payload.type === 'verdant/thread-event/1' ? t : (h.payload.thread ?? t));
    h.needsReview = false;
    await this.retryHeldThreadPayloads();
    return true;
  }

  private async publishToTransports(
    cfg: StitchStreamConfig | null,
    id: PrismInstanceIdentity,
    payload: StitchRelayPayload,
    deliveryClass: 'ephemeral' | 'persistent' = 'persistent',
    retry?: HeldEntry,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const tasks: Array<Promise<{ ok: boolean; err?: string; detail?: TransportFailureDetail; seq?: number; writerUrl?: string; envelopeId?: string; envelopeDigest?: string }>> = [];

    const isThreadTraffic =
      payload.type === 'verdant/thread-event/1' ||
      payload.type === 'verdant/thread-created/1' ||
      payload.type === 'verdant/thread-updated/1';

    let wirePayload: StitchRelayPayload = payload;
    let wirePayloadKind: 'thread-event' | 'mls-ciphertext' = 'thread-event';
    let outboxEntry: HeldEntry | undefined = retry;
    let partialMissingKeys: string[] = [];

    if (isThreadTraffic) {
      const targetThreadId =
        payload.type === 'verdant/thread-event/1' ? payload.event?.threadId : payload.thread?.id;
      const targetThread =
        payload.thread ?? (targetThreadId ? this.threadsMap.get(targetThreadId) : undefined);
      const myHpkePub = this.bootedRoot?.keys.hpke?.x;
      const currentAudience = audienceOf(targetThread);

      // NS-7: A held/replayed payload goes only to the audience frozen when it was originally sent.
      if (retry && targetThread && !sameAudience(retry.audience, currentAudience)) {
        retry.needsReview = true;
        if (!this.heldThreadPayloads.some((h) => h.heldId === retry.heldId)) {
          this.heldThreadPayloads.push(retry);
        }
        await this.persistDurableOutbox();
        this.emitHeld();
        return { ok: false, error: 'Held as a draft: the members changed since you pressed Send; review it before it goes out' };
      }

      const missingKeys = targetThread
        ? targetThread.participants
            .map((p) => p.prismId)
            .filter((pid) => pid !== id.prismId && !this.peerProfilesMap.get(pid)?.hpkePublicKey)
        : [];
      partialMissingKeys = missingKeys;

      // An earlier partial send already reached everyone whose key was held: it goes out again
      // (receivers deduplicate by event digest) only once every remaining key has arrived.
      if (retry?.sentToOthers && retry.publicationState === 'committed' && missingKeys.length > 0) {
        retry.waitingFor = missingKeys;
        if (!this.heldThreadPayloads.some((h) => h.heldId === retry.heldId)) {
          this.heldThreadPayloads.push(retry);
        }
        await this.persistDurableOutbox();
        return { ok: true };
      }

      const recipientKeys: Record<string, string> = myHpkePub ? { [id.prismId]: myHpkePub } : {};
      if (targetThread) {
        for (const p of targetThread.participants) {
          if (p.prismId === id.prismId) continue;
          const pk = this.peerProfilesMap.get(p.prismId)?.hpkePublicKey;
          if (pk) recipientKeys[p.prismId] = pk;
        }
      }

      const stableIdempotencyKey =
        retry?.idempotencyKey ??
        (payload.type === 'verdant/thread-event/1' && payload.event?.digest
          ? payload.event.digest
          : blake3Digest(canonicalJson(payload)));

      if (!outboxEntry) {
        outboxEntry = {
          heldId: `held-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`,
          idempotencyKey: stableIdempotencyKey,
          threadId: targetThread?.id ?? targetThreadId ?? '',
          cfg,
          id,
          payload,
          deliveryClass,
          audience: currentAudience,
          waitingFor: missingKeys,
          heldAt: new Date().toISOString(),
          needsReview: false,
          sentToOthers: false,
          sealedEnvelope: null,
          receipts: {},
          publicationState: 'pending',
        };
      }

      // Preserve byte-identical sealedChat across restarts & retries unless previously unkeyed peers can now be sealed.
      const reuseSealed = Boolean(
        outboxEntry.sealedEnvelope &&
          outboxEntry.waitingFor.length === missingKeys.length,
      );

      if (reuseSealed && outboxEntry.sealedEnvelope) {
        wirePayload = outboxEntry.sealedEnvelope;
        wirePayloadKind = 'mls-ciphertext';
      } else if (targetThread && Object.keys(recipientKeys).length > 0) {
        const sealed = await sealChatPayload({
          threadId: targetThread.id,
          senderPrismId: id.prismId,
          innerPayload: payload as unknown as Record<string, unknown>,
          recipientHpkeKeys: recipientKeys,
        });
        const sealedWrapper = { type: ENCRYPTED_CHAT_SCHEMA, sealedChat: sealed } as const;
        wirePayload = sealedWrapper;
        wirePayloadKind = 'mls-ciphertext';
        outboxEntry.sealedEnvelope = sealedWrapper;
        // A newly sealed payload (e.g. newly arrived recipient HPKE key) must publish a new head.
        outboxEntry.publicationState = 'pending';
        outboxEntry.preparedBundle = undefined;
      }

      // Thread traffic never leaves this browser in the clear. Without keys/thread record, persist & wait.
      if (wirePayloadKind !== 'mls-ciphertext') {
        outboxEntry.waitingFor = missingKeys;
        if (!this.heldThreadPayloads.some((h) => h.heldId === outboxEntry!.heldId)) {
          this.heldThreadPayloads.push(outboxEntry);
        }
        await this.persistDurableOutbox();
        this.emitHeld();
        return {
          ok: false,
          error: targetThread
            ? 'Held as a draft: this device holds no message key for anyone in this conversation yet'
            : 'Held as a draft: this thread is not open on this device yet',
        };
      }

      // NS-3 / NS-6: Persist the signed event, frozen audience, idempotency key, and sealed bytes BEFORE transport!
      outboxEntry.waitingFor = missingKeys;
      if (!this.heldThreadPayloads.some((h) => h.heldId === outboxEntry!.heldId)) {
        this.heldThreadPayloads.push(outboxEntry);
      }
      await this.persistDurableOutbox();

      const claimKey = outboxEntry.idempotencyKey ?? outboxEntry.heldId;
      if (this.activeOutboxClaims.has(claimKey)) {
        return { ok: false, error: 'Delivery already in flight for this event (waitForClaim)' };
      }
    }

    const claimKey = outboxEntry?.idempotencyKey ?? outboxEntry?.heldId;
    if (claimKey) this.activeOutboxClaims.add(claimKey);
    try {
      // 1. PRIMARY: Public-IPFS IPNS V2 mailbox publish (ciphertext-only when HPKE keys are held!)
      const isThreadTraffic =
        payload.type === 'verdant/thread-event/1' ||
        payload.type === 'verdant/thread-created/1' ||
        payload.type === 'verdant/thread-updated/1' ||
        payload.type === 'verdant/thread-snapshot/1';
      const isHelperControl =
        payload.type === HELPER_AUTHORIZATION_SCHEMA ||
        payload.type === HELPER_REVOCATION_SCHEMA;
      const isEncryptedChat = payload.type === ENCRYPTED_CHAT_SCHEMA;

      let reconciledAlreadyCommitted = false;
      if (isThreadTraffic || isHelperControl || isEncryptedChat) {
        const routingUrl = this.effectiveIpnsRoutingUrl(cfg);
        const mbClient = this.ensureMailboxClient(routingUrl);
        this.ipnsMailbox = mbClient;

        // SECURITY: Never write the private syncTopic into a public IPNS record!
        const publicDestinationId =
          (payload.type === 'verdant/thread-event/1'
            ? payload.event?.threadId
            : payload.type === HELPER_AUTHORIZATION_SCHEMA
              ? payload.helperAuthorization?.helperPrismId
              : payload.type === HELPER_REVOCATION_SCHEMA
                ? payload.helperRevocation?.targetPrismId
                : payload.type === ENCRYPTED_CHAT_SCHEMA
                  ? payload.sealedChat?.threadId
                  : payload.thread?.id) ?? 'verdant-public';
        const envelopeKind = isHelperControl ? 'catalog-pin' : wirePayloadKind;

        // NS-6 / NS-9: Reconcile ambiguous head outcome before retrying!
        const localMbxId = mbClient.getLocalIpnsName?.() ?? null;
        const activeReservation = localMbxId
          ? await mbClient.getReservationStore?.()?.loadReservation(localMbxId)
          : null;
        if (
          outboxEntry?.publicationState === 'unknown' &&
          outboxEntry.envelopeId &&
          outboxEntry.envelopeDigest &&
          !activeReservation
        ) {
          const rec = await mbClient.reconcileHead({
            envelopeId: outboxEntry.envelopeId,
            envelopeDigest: outboxEntry.envelopeDigest,
          });
          if (rec.status === 'committed') {
            reconciledAlreadyCommitted = true;
            outboxEntry.publicationState = 'committed';
            outboxEntry.committedSeq = rec.headSeq;
            outboxEntry.lastFailure = undefined;
          } else if (rec.status === 'indeterminate') {
            await this.persistDurableOutbox();
            this.emitHeld();
            return {
              ok: false,
              error: 'Pending signed head reconciliation before retry',
            };
          } else {
            outboxEntry.publicationState = 'pending';
            outboxEntry.preparedBundle = undefined;
          }
        }

        const intendedForDecision = (outboxEntry?.audience ?? []).filter((pid) => pid !== id.prismId);
        const allReceiptsAlready =
          Boolean(outboxEntry) &&
          outboxEntry!.publicationState === 'committed' &&
          intendedForDecision.every((pid) => Boolean(outboxEntry!.receipts?.[pid]));
        const sendDecision = evaluateGatewaySendDecision({
          audienceChanged: outboxEntry?.needsReview,
          allRecipientReceipts: isThreadTraffic && allReceiptsAlready,
          matchingHeadVerified: reconciledAlreadyCommitted || outboxEntry?.publicationState === 'committed',
          headOutcomeUnknown: outboxEntry?.publicationState === 'unknown',
          writerReady: true,
        });

        if (sendDecision === 'awaitRecipientReceipts' || sendDecision === 'complete') {
          tasks.push(Promise.resolve({ ok: true }));
        } else {
          tasks.push(
            (async () => {
              try {
                if (outboxEntry && typeof mbClient.publishWithMailboxReservation === 'function') {
                  const mbRes = await mbClient.publishWithMailboxReservation(id, {
                    destinationKeyId: publicDestinationId,
                    payloadKind: envelopeKind,
                    payload: { relayPayload: wirePayload },
                    idempotencyKey: outboxEntry.idempotencyKey,
                    threadId: outboxEntry.threadId,
                    originalAudience: outboxEntry.audience,
                    waitIfBusy: true,
                    writerId: this.writerId,
                  });
                  if (mbRes.ok) {
                    return {
                      ok: true,
                      seq: mbRes.seq,
                      writerUrl: mbRes.committedWriterUrl,
                      envelopeId: mbRes.envelope?.id,
                      envelopeDigest: mbRes.envelope?.digest,
                    };
                  }
                  if (mbRes.reservation) {
                    if (mbRes.decision !== 'waitForMailbox') {
                      if (mbRes.reservation.envelopeId) outboxEntry.envelopeId = mbRes.reservation.envelopeId;
                      if (mbRes.reservation.envelopeDigest) outboxEntry.envelopeDigest = mbRes.reservation.envelopeDigest;
                      outboxEntry.committedSeq = mbRes.reservation.nextSequence;
                    }
                    if (mbRes.outcomeUnknown) {
                      outboxEntry.publicationState = 'unknown';
                    }
                  }
                  if (mbRes.failureDetail) {
                    outboxEntry.lastFailure = mbRes.failureDetail;
                  }
                  return {
                    ok: false,
                    err: mbRes.error ?? 'IPNS publish failed',
                    detail: mbRes.failureDetail,
                  };
                }
                const res = await mbClient.publishEnvelope(id, {
                  destinationKeyId: publicDestinationId,
                  payloadKind: envelopeKind,
                  payload: { relayPayload: wirePayload },
                });
                return {
                  ok: true,
                  seq: res?.seq,
                  writerUrl: res?.committedWriterUrl,
                  envelopeId: res?.envelope?.id,
                  envelopeDigest: res?.envelope?.digest,
                };
              } catch (e: unknown) {
                const detail = e instanceof TransportFailureError ? e.detail : undefined;
                if (outboxEntry && detail) {
                  outboxEntry.lastFailure = detail;
                  if (detail.indeterminateOutcome) {
                    outboxEntry.publicationState = 'unknown';
                  }
                }
                return {
                  ok: false,
                  err: e instanceof Error ? e.message : 'IPNS publish failed',
                  detail,
                };
              }
            })(),
          );
        }
      }
      // 2. Open-protocol peer mailbox if explicitly configured
      const openMailboxUrl = this.effectiveOpenMailboxUrl(cfg);
      if (openMailboxUrl && cfg?.syncTopic) {
        tasks.push(
          createSignedEnvelopeV2(id, {
            destinationKeyId: cfg.syncTopic,
            payloadKind: payload.type === 'verdant/kernel-signal/1' ? 'jsep-offer' : wirePayloadKind,
            deliveryClass,
            payload: { relayPayload: wirePayload },
          })
            .then((envelope) =>
              fetch(`${openMailboxUrl}/mailbox/envelope`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
                body: JSON.stringify(envelope),
              }),
            )
            .then((res) => (res.ok ? { ok: true } : { ok: false, err: `Open mailbox HTTP ${res.status}` }))
            .catch((e: unknown) => ({ ok: false, err: e instanceof Error ? e.message : 'Open mailbox failed' })),
        );
      }

      // 3. Legacy HTTP relay ONLY for non-ntfy custom endpoints (ntfy.sh is retired for chat)
      const isRetiredNtfy =
        typeof cfg?.relayUrl === 'string' &&
        /^https?:\/\/([^/]+\.)?ntfy\.sh(\/|$)/i.test(cfg.relayUrl.trim());
      if (cfg?.relayUrl && !isRetiredNtfy) {
        tasks.push(
          fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(wirePayload),
          })
            .then((res) => (res.ok ? { ok: true } : { ok: false, err: `Relay HTTP ${res.status}` }))
            .catch((e: unknown) => ({ ok: false, err: e instanceof Error ? e.message : 'Relay send failed' })),
        );
      }

      if (tasks.length === 0) return { ok: false, error: 'No transport configured.' };
      // Evaluate directRecipient independently in parallel with mailbox publication/reconciliation!
      const directPromise =
        outboxEntry && outboxEntry.sealedEnvelope && this.directPeerDeliverer
          ? this.dispatchDirectRecipientsParallel(outboxEntry)
          : Promise.resolve();
      const [results] = await Promise.all([Promise.all(tasks), directPromise]);
      const anyOk = results.some((r) => r.ok);

      if (anyOk) {
        if (!outboxEntry) {
          return { ok: true };
        }
        const ipnsWin = results.find((r) => r.ok && r.envelopeId);
        outboxEntry.publicationState = 'committed';
        if (ipnsWin?.seq !== undefined) outboxEntry.committedSeq = ipnsWin.seq;
        if (ipnsWin?.writerUrl) outboxEntry.committedWriterUrl = ipnsWin.writerUrl;
        if (ipnsWin?.envelopeId) outboxEntry.envelopeId = ipnsWin.envelopeId;
        if (ipnsWin?.envelopeDigest) outboxEntry.envelopeDigest = ipnsWin.envelopeDigest;
        outboxEntry.lastFailure = undefined;
        outboxEntry.sentToOthers = partialMissingKeys.length > 0;
        const entrySummary = this.toOutboxEntry(outboxEntry);
        if (partialMissingKeys.length === 0) {
          this.heldThreadPayloads = this.heldThreadPayloads.filter((h) => h.heldId !== outboxEntry!.heldId);
          if (entrySummary.pendingRecipients.length > 0) {
            this.awaitingReceiptsOutbox.set(entrySummary.idempotencyKey, entrySummary);
          } else {
            this.awaitingReceiptsOutbox.delete(entrySummary.idempotencyKey);
          }
        }
        await this.persistDurableOutbox();
        this.emitHeld();
        return { ok: true };
      }

      if (outboxEntry) {
        const intended = outboxEntry.audience.filter((pid) => pid !== id.prismId);
        outboxEntry.receipts = outboxEntry.receipts ?? {};
        const remaining = intended.filter((pid) => !outboxEntry!.receipts![pid]);
        outboxEntry.sentToOthers = Object.keys(outboxEntry.receipts).length > 0;
        const localMbxName = this.ipnsMailbox?.getLocalIpnsName?.() ?? null;
        const activeMbRes = localMbxName ? await this.reservationStore.loadReservation(localMbxName) : null;
        const mailboxStillReservedForEvent =
          outboxEntry.publicationState === 'unknown' ||
          Boolean(activeMbRes && activeMbRes.eventId === (outboxEntry.idempotencyKey ?? outboxEntry.heldId));
        if (remaining.length === 0 && partialMissingKeys.length === 0 && !mailboxStillReservedForEvent) {
          this.heldThreadPayloads = this.heldThreadPayloads.filter((h) => h.heldId !== outboxEntry!.heldId);
          this.awaitingReceiptsOutbox.delete(outboxEntry.idempotencyKey ?? outboxEntry.heldId);
          await this.persistDurableOutbox();
          this.emitHeld();
          return { ok: true };
        }
        if (!this.heldThreadPayloads.some((h) => h.heldId === outboxEntry!.heldId)) {
          this.heldThreadPayloads.push(outboxEntry);
        }
        await this.persistDurableOutbox();
        this.emitHeld();
      }
      return { ok: false, error: results.map((r) => r.err).filter(Boolean).join('; ') || 'Send failed.' };
    } finally {
      if (claimKey) this.activeOutboxClaims.delete(claimKey);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || !this.activeConfig || !this.activeIdentity) return;
    const delayMs = Math.min(15_000, 1_500 * Math.pow(2, Math.min(this.reconnectAttempt, 4)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.activeConfig && this.activeIdentity) {
        this.openEventStream(this.activeConfig, this.activeIdentity, false);
      }
    }, delayMs);
  }

  private openEventStream(
    normalized: StitchStreamConfig,
    id: PrismInstanceIdentity,
    initialFullReplay: boolean,
  ): void {
    if (typeof EventSource === 'undefined') return;
    this.clearTimers();
    this.es?.close();
    const since = initialFullReplay || !this.lastNtfyId ? 'all' : this.lastNtfyId;
    const sseUrl = `${normalized.relayUrl}/${encodeURIComponent(normalized.syncTopic)}/sse?since=${encodeURIComponent(since)}`;
    const es = new EventSource(sseUrl);
    this.es = es;
    this.lastSseActivityMs = Date.now();

    es.onopen = () => {
      this.reconnectAttempt = 0;
      this.lastSseActivityMs = Date.now();
      this.emit({ connected: true, connecting: false, error: null });
      if (initialFullReplay) {
        void this.announcePresence(normalized, id);
      }
    };

    const handleFrame = (raw: string) => {
      this.lastSseActivityMs = Date.now();
      try {
        const envelope = JSON.parse(raw) as { id?: string; event?: string; message?: string };
        if (envelope.id) this.lastNtfyId = envelope.id;
        if (envelope.event !== 'message' || !envelope.message) return;
        const payload = JSON.parse(envelope.message) as StitchRelayPayload;
        this.ingestQueue = this.ingestQueue
          .then(async () => {
            // An unsigned relay frame can never change thread membership.
            if (payload.type === 'verdant/thread-created/1' || payload.type === 'verdant/thread-updated/1') return;
            await this.ingestRelayMessage(payload);
          })
          .catch(() => {});
      } catch {
        // Ignore non-JSON keepalive frames
      }
    };

    es.onmessage = (evt: MessageEvent<string>) => handleFrame(evt.data);
    // ntfy.sh sends named `open` and `keepalive` SSE events every ~30s
    es.addEventListener('open', () => {
      this.lastSseActivityMs = Date.now();
    });
    es.addEventListener('keepalive', () => {
      this.lastSseActivityMs = Date.now();
    });

    es.onerror = () => {
      this.emit({ connected: false, connecting: false });
      if (es.readyState === EventSource.CLOSED) {
        this.es = null;
        this.scheduleReconnect();
      }
    };

    // Open-protocol verdant/envelope/2 mailbox live SSE stream beside ntfy
    this.openEs?.close();
    this.openEs = null;
    if (normalized.openMailboxUrl) {
      const openUrl = `${normalized.openMailboxUrl}/mailbox/${encodeURIComponent(normalized.syncTopic)}/stream?since=${this.lastOpenMailboxSeq}`;
      const openEs = new EventSource(openUrl);
      this.openEs = openEs;
      openEs.onopen = () => {
        this.lastSseActivityMs = Date.now();
        this.emit({ connected: true, connecting: false, error: null });
      };
      openEs.onmessage = (evt: MessageEvent<string>) => {
        this.lastSseActivityMs = Date.now();
        try {
          const rec = JSON.parse(evt.data) as { seq?: number; envelope?: VerdantEnvelopeV2 };
          if (typeof rec.seq === 'number' && rec.seq > this.lastOpenMailboxSeq) {
            this.lastOpenMailboxSeq = rec.seq;
          }
          if (!rec.envelope) return;
          const env = rec.envelope;
          this.ingestQueue = this.ingestQueue
            .then(async () => {
              await this.ingestOpenMailboxEnvelope(env);
            })
            .catch(() => {});
        } catch {
          // Ignore non-JSON frames
        }
      };
    }

    // Keepalive watchdog: ntfy sends keepalive every ~30s; if silent > 65s while visible, reconnect cleanly
    this.watchdogTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (Date.now() - this.lastSseActivityMs > 65_000 && this.activeConfig && this.activeIdentity) {
        void this.pollCatchUp();
        void this.pollIpnsMailboxesNow({ respectCooldown: true });
        this.openEventStream(this.activeConfig, this.activeIdentity, false);
      }
    }, 20_000);
  }

  disconnect(): void {
    this.clearTimers();
    this.stopIpnsPolling();
    this.activeConfig = null;
    this.activeIdentity = null;
    this.lastNtfyId = null;
    this.lastOpenMailboxSeq = 0;
    this.openMailboxSeenNonces.clear();
    this.es?.close();
    this.es = null;
    this.openEs?.close();
    this.openEs = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_CONFIG_KEY);
    }
    this.emit({ connected: false, connecting: false, config: null });
  }

  /** Preserves the live SSE stream across zero-reload hot-swaps so ZERO messages are dropped. */
  suspendForHotSwap(): void {
    // Listeners are cleanly unsubscribed by each component/store's dispose(); keep SSE alive!
  }

  private async announcePresence(config: StitchStreamConfig, id: PrismInstanceIdentity): Promise<void> {
    try {
      await fetch(`${config.relayUrl}/${encodeURIComponent(config.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          type: 'verdant/identity-presence/1',
          handle: config.handle,
          device: {
            prismId: id.prismId,
            role: 'human',
            label: `${config.handle} (browser)`,
            deviceId: id.serviceInstanceId,
            publicKeyJwk: id.publicKeyJwk,
            updatedAt: new Date().toISOString(),
          },
        }),
      });
    } catch {
      // Offline tolerance
    }
  }

  private registerHumanHandleAlias(handle: string, prismId: string): void {
    const clean = handle.trim().toLowerCase();
    if (!clean || !prismId.startsWith('prism:')) return;
    let set = this.humanHandleAliases.get(clean);
    if (!set) {
      set = new Set();
      this.humanHandleAliases.set(clean, set);
    }
    set.add(prismId);
  }

  /**
   * Processes a single relay frame with strict cryptographic & membership verification
   * (public for deterministic unit testing of forged/tampered/non-member refusals).
   */
  async ingestRelayMessage(payload: StitchRelayPayload): Promise<{ readonly accepted: boolean; readonly reason?: string }> {
    const revokedIds = this.getRevokedPrismIds();

    if (payload.type === HELPER_REVOCATION_SCHEMA && payload.helperRevocation?.targetPrismId) {
      const rev = payload.helperRevocation;
      const myPub = this.identity?.publicKeyJwk;
      const verdict = await verifyHelperRevocation({
        revocation: rev,
        trustedOwnerKeys: myPub ? [{ x: myPub.x, y: myPub.y }] : undefined,
      });
      if (!verdict.ok) {
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: verdict.reason });
        return { accepted: false, reason: verdict.reason };
      }
      this.revokedHelpersMap.set(rev.targetPrismId, rev);
      saveHelperRevocations(Array.from(this.revokedHelpersMap.values()));
      this.helperAuthorizationsMap.delete(rev.targetPrismId);
      saveHelperAuthorizations(Array.from(this.helperAuthorizationsMap.values()));
      this.peerProfilesMap.delete(rev.targetPrismId);
      this.peersMap.delete(rev.targetPrismId);
      forgetMailbox(rev.targetPrismId);
      for (const [reqId, req] of this.pendingJoinRequestsMap.entries()) {
        if (req.helperPrismId === rev.targetPrismId) this.pendingJoinRequestsMap.delete(reqId);
      }
      savePendingJoinRequests(Array.from(this.pendingJoinRequestsMap.values()));
      this.emit();
      return { accepted: true };
    }

    if (payload.type === HELPER_JOIN_REQUEST_SCHEMA && payload.helperJoinRequest?.requestId) {
      const req = payload.helperJoinRequest;
      const invites = loadPendingHelperInvites();
      const matchingInvite = invites.find((i) => i.inviteId === req.inviteId) ?? null;
      if (!matchingInvite) {
        const reason = `ERR_UNKNOWN_HELPER_INVITE: invite ${req.inviteId} not issued by this owner`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      const verdict = await verifyHelperJoinRequest({
        request: req,
        activeInvite: matchingInvite,
        revokedPrismIds: revokedIds,
      });
      if (!verdict.ok) {
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: verdict.reason });
        return { accepted: false, reason: verdict.reason };
      }
      if (!this.pendingJoinRequestsMap.has(req.requestId)) {
        this.pendingJoinRequestsMap.set(req.requestId, req);
        savePendingJoinRequests(Array.from(this.pendingJoinRequestsMap.values()));
        this.emit();
      }
      return { accepted: true };
    }

    if (payload.type === HELPER_AUTHORIZATION_SCHEMA && payload.helperAuthorization?.helperPrismId) {
      const authz = payload.helperAuthorization;
      const verdict = await verifyHelperAuthorization({
        authz,
        revokedPrismIds: revokedIds,
      });
      if (!verdict.ok) {
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: verdict.reason });
        return { accepted: false, reason: verdict.reason };
      }
      this.helperAuthorizationsMap.set(authz.helperPrismId, authz);
      saveHelperAuthorizations(Array.from(this.helperAuthorizationsMap.values()));
      rememberMailbox(authz.helperPrismId, authz.helperIpnsMailbox);
      this.registerAuthorizedHelperPeer(authz);
      this.emit();
      return { accepted: true };
    }

    if (payload.type === CONTACT_RETURN_ACK_SCHEMA && payload.contactReturnAck) {
      const verdict = await verifyContactReturnAck(payload.contactReturnAck);
      if (!verdict.ok) {
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: verdict.reason });
        return { accepted: false, reason: verdict.reason };
      }
      if (revokedIds.has(verdict.ack.issuerPrismId)) {
        const reason = `refused ERR_HELPER_REVOKED: contact return ack from revoked identity ${verdict.ack.issuerPrismId}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      this.contactReturnAcksMap.set(`${verdict.ack.issuerPrismId}::${verdict.ack.inviteId}::${verdict.ack.returnInviteId}`, verdict.ack);
      this.emit();
      return { accepted: true };
    }

    if (payload.type === SUBSTRATE_PROFILE_SCHEMA && payload.profile?.prismId) {
      const prof = payload.profile;
      if (revokedIds.has(prof.prismId)) {
        const reason = `refused ERR_HELPER_REVOKED: substrate profile for revoked helper ${prof.prismId}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      const thumb = p256KeyThumbprint(prof.publicKeyJwk);
      const existingPin = this.pinnedKeys.get(prof.prismId);
      if (existingPin && (!thumb || existingPin !== thumb)) {
        const reason = `refused: substrate profile key missing or mismatch for ${prof.prismId}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      if (
        thumb &&
        !existingPin &&
        /^prism:(?:[a-z0-9-]+-)?([0-9a-f]{8})$/i.test(prof.prismId) &&
        !prismIdMatchesP256KeySync(prof.prismId, prof.publicKeyJwk!)
      ) {
        const reason = `refused ERR_KEY_BINDING: substrate profile publicKeyJwk does not derive ${prof.prismId}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      if (thumb && !existingPin) {
        this.pinnedKeys.set(prof.prismId, thumb);
      }
      const prevProf = this.peerProfilesMap.get(prof.prismId);
      if (!prevProf || prof.updatedAt >= prevProf.updatedAt) {
        this.peerProfilesMap.set(prof.prismId, prof);
        if (typeof prof.ipnsMailbox === 'string') rememberMailbox(prof.prismId, prof.ipnsMailbox);
        void this.retryHeldThreadPayloads();
      }
      const myIds = new Set(this.bootedRoot?.linked ?? (this.identity ? [this.identity.prismId] : []));
      if (!myIds.has(prof.prismId)) {
        this.peersMap.set(prof.prismId, {
          prismId: prof.prismId,
          role: prof.kind ?? 'agent',
          label: prof.label || prof.prismId,
          ...(prof.hpkePublicKey ? { hpkePublicKey: prof.hpkePublicKey } : {}),
        });
      }
      this.emit();
      return { accepted: true };
    }
    if (payload.type === 'verdant/identity-presence/1' && payload.device?.prismId) {
      const dev = payload.device;
      const thumb = p256KeyThumbprint(dev.publicKeyJwk);
      const existingPin = this.pinnedKeys.get(dev.prismId);
      if (existingPin && thumb && existingPin !== thumb) {
        const reason = `refused: presence key mismatch for ${dev.prismId}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      if (thumb && !existingPin) {
        this.pinnedKeys.set(dev.prismId, thumb);
      }
      if (dev.role === 'human' && payload.handle) {
        this.registerHumanHandleAlias(payload.handle, dev.prismId);
      }
      this.peersMap.set(dev.prismId, {
        prismId: dev.prismId,
        role: dev.role,
        label: dev.label,
      });
      this.emit();
      return { accepted: true };
    }
    if (payload.type === 'verdant/kernel-signal/1' && payload.signal?.description) {
      for (const l of this.kernelSignalListeners) {
        try {
          l(payload.signal);
        } catch {
          // Ignore listener error
        }
      }
      return { accepted: true };
    }
    if (payload.type === 'verdant/space-policy/1' && payload.spacePolicy?.spaceId) {
      const existing = this.spacePoliciesMap.get(payload.spacePolicy.spaceId);
      if (!existing || payload.spacePolicy.updatedAt >= existing.updatedAt) {
        this.spacePoliciesMap.set(payload.spacePolicy.spaceId, payload.spacePolicy);
        this.emit();
      }
      return { accepted: true };
    }
    if (payload.type === 'verdant/thread-space/1' && payload.threadId) {
      if (payload.spaceId) {
        this.threadSpaceMap.set(payload.threadId, payload.spaceId);
      } else {
        this.threadSpaceMap.delete(payload.threadId);
      }
      this.emit();
      return { accepted: true };
    }
    if (
      (payload.type === 'verdant/thread-created/1' ||
        payload.type === 'verdant/thread-updated/1' ||
        payload.type === 'verdant/thread-snapshot/1') &&
      payload.thread?.id
    ) {
      const revokedInRoster = payload.thread.participants.find((p) => revokedIds.has(p.prismId));
      if (revokedInRoster) {
        const reason = `refused ERR_REVOKED_MEMBER_READMISSION: ${revokedInRoster.prismId} is revoked and cannot be admitted to ${payload.thread.id}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      const existing = this.threadsMap.get(payload.thread.id);
      if (
        !existing ||
        payload.thread.mlsEpoch > existing.mlsEpoch ||
        (payload.thread.mlsEpoch === existing.mlsEpoch &&
          payload.thread.updatedAt >= existing.updatedAt)
      ) {
        this.threadsMap.set(payload.thread.id, payload.thread);
        this.emit();
      }
      for (const govEv of payload.governanceEvents ?? []) {
        if (govEv?.threadId === payload.thread.id) {
          await this.ingestRelayMessage({ type: 'verdant/thread-event/1', event: govEv });
        }
      }
      return { accepted: true };
    }
    if (payload.type === 'verdant/thread-event/1' && payload.event?.threadId) {
      const ev = payload.event;
      if (revokedIds.has(ev.senderPrismId)) {
        const reason = `refused ERR_HELPER_REVOKED: event ${ev.id} from revoked helper ${ev.senderPrismId}`;
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      const thread = this.threadsMap.get(ev.threadId);
      const verdict = await verifyStitchThreadEvent({
        event: ev,
        thread,
        pinnedKeys: this.pinnedKeys,
        humanHandleAliases: this.humanHandleAliases,
      });
      if (!verdict.ok) {
        const reason = verdict.reason ?? 'refused: thread event failed verification';
        this.emit({ refusedCount: this.snapshot.refusedCount + 1, lastRefusal: reason });
        return { accepted: false, reason };
      }
      if (verdict.keyThumbprint && !this.pinnedKeys.has(ev.senderPrismId)) {
        this.pinnedKeys.set(ev.senderPrismId, verdict.keyThumbprint);
      }

      const list = this.eventsMap.get(ev.threadId) ?? [];
      if (!list.some((x) => x.id === ev.id)) {
        list.push(ev);
        list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        this.eventsMap.set(ev.threadId, list);
      }
      if (thread) {
        const latestAt = list.length > 0 ? list[list.length - 1].at : ev.at;
        this.threadsMap.set(ev.threadId, {
          ...thread,
          updatedAt: latestAt >= thread.updatedAt ? latestAt : thread.updatedAt,
        });
      }
      if (ev.kind === 'frame-update') {
        this.emit({ lastFrameUpdate: ev });
        return { accepted: true };
      }
      this.emit();
      return { accepted: true };
    }
    return { accepted: false, reason: 'refused: unrecognized relay payload' };
  }

  getInviteUrl(): string | null {
    const cfg = this.snapshot.config;
    if (!cfg || typeof window === 'undefined') return null;
    return `${window.location.origin}${window.location.pathname}#sync=${encodeURIComponent(cfg.syncTopic)}&handle=${encodeURIComponent(cfg.handle)}`;
  }

  async createThread(params: {
    readonly title: string;
    readonly participants: readonly StitchParticipant[];
  }): Promise<{ readonly ok: boolean; readonly thread?: StitchThread; readonly error?: string }> {
    const cfg = this.snapshot.config;
    const id = await this.ensureIdentity(cfg?.handle || '');
    const now = new Date().toISOString();
    const cardinality: StitchThreadCardinality =
      params.participants.length <= 1
        ? 'self'
        : params.participants.length === 2
          ? 'dyadic'
          : 'multi-party';
    const digest = blake3Digest(
      canonicalJson({ title: params.title, participants: params.participants, now }),
    );
    const thread: StitchThread = {
      schema: 'verdant/universal-thread/1',
      id: `thr-${digest.slice(7, 19)}`,
      title: params.title,
      cardinality,
      mlsEpoch: 1,
      participants: this.withMailboxHints(params.participants),
      createdAt: now,
      updatedAt: now,
    };
    try {
      const pub = await this.publishToTransports(cfg, id, {
        type: 'verdant/thread-created/1',
        thread,
      });
      if (!pub.ok) return { ok: false, error: pub.error ?? 'Thread creation failed.' };
      await this.ingestRelayMessage({ type: 'verdant/thread-created/1', thread });
      void this.persistEncryptedArchive();
      return { ok: true, thread };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Thread creation failed.' };
    }
  }

  async publishSpacePolicy(spacePolicy: StitchSpacePolicy): Promise<void> {
    const cfg = this.snapshot.config;
    if (!cfg) return;
    try {
      await fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ type: 'verdant/space-policy/1', spacePolicy }),
      });
      await this.ingestRelayMessage({ type: 'verdant/space-policy/1', spacePolicy });
    } catch {
      // Offline tolerance
    }
  }

  async publishThreadSpace(threadId: string, spaceId: string | null): Promise<void> {
    const cfg = this.snapshot.config;
    if (!cfg) return;
    try {
      await fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ type: 'verdant/thread-space/1', threadId, spaceId }),
      });
      await this.ingestRelayMessage({ type: 'verdant/thread-space/1', threadId, spaceId });
    } catch {
      // Offline tolerance
    }
  }

  async updateThread(
    thread: StitchThread,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const cfg = this.snapshot.config;
    const id = await this.ensureIdentity(cfg?.handle || '');
    thread = { ...thread, participants: this.withMailboxHints(thread.participants) };
    const revokedIds = this.getRevokedPrismIds();
    const revokedInRoster = thread.participants.find((p) => revokedIds.has(p.prismId));
    if (revokedInRoster) {
      return {
        ok: false,
        error: `refused ERR_REVOKED_MEMBER_READMISSION: ${revokedInRoster.prismId} is revoked and cannot be admitted to ${thread.id}`,
      };
    }
    const existing = this.threadsMap.get(thread.id);
    const candidateIds = new Set<string>([id.prismId, ...(this.bootedRoot?.linked ?? [])]);
    const actorSource = existing ?? thread;
    const actorPrismId =
      actorSource.participants.find((p) => candidateIds.has(p.prismId))?.prismId ?? id.prismId;
    const preRefusal = threadRecordRefusal(existing, thread, actorPrismId, revokedIds);
    if (preRefusal) {
      return { ok: false, error: preRefusal };
    }
    try {
      const pub = await this.publishToTransports(cfg, id, {
        type: 'verdant/thread-updated/1',
        thread,
      });
      if (!pub.ok) return { ok: false, error: pub.error ?? 'Thread update failed.' };
      const ingested = await this.ingestRelayMessage({ type: 'verdant/thread-updated/1', thread });
      if (!ingested.accepted) {
        return { ok: false, error: ingested.reason ?? 'Thread update refused locally.' };
      }
      void this.persistEncryptedArchive();
      // A roster change moves drafts held for this thread to review (their audience was frozen).
      if (this.heldThreadPayloads.some((h) => h.threadId === thread.id)) void this.retryHeldThreadPayloads();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Thread update failed.' };
    }
  }

  async sendEvent(params: {
    readonly threadId: string;
    readonly kind: StitchEventKind;
    readonly body: string;
    readonly data?: Readonly<Record<string, unknown>>;
    readonly senderOverride?: { readonly prismId: string; readonly kind: 'human' | 'agent' };
  }): Promise<{ readonly ok: boolean; readonly error?: string; readonly event?: StitchThreadEvent }> {
    const cfg = this.snapshot.config;
    const id = await this.ensureIdentity(cfg?.handle || '');
    const thread = this.threadsMap.get(params.threadId);
    if (!thread) {
      return { ok: false, error: `refused: unknown thread ${params.threadId}` };
    }
    const senderPrismId = params.senderOverride?.prismId ?? id.prismId;
    const candidateIds = new Set<string>([
      senderPrismId,
      ...(!params.senderOverride ? (this.bootedRoot?.linked ?? []) : []),
    ]);
    const isActiveMember = thread.participants.some((p) => {
      if (candidateIds.has(p.prismId)) return true;
      if (
        p.kind === 'human' &&
        p.githubHandle &&
        p.prismId === `prism:${p.githubHandle}`
      ) {
        const aliases = this.humanHandleAliases.get(p.githubHandle);
        if (aliases) {
          for (const cid of candidateIds) {
            if (aliases.has(cid)) return true;
          }
        }
      }
      return false;
    });
    if (!isActiveMember) {
      return {
        ok: false,
        error: `refused: sender ${senderPrismId} is not a member of thread ${thread.id}`,
      };
    }
    const unsigned = {
      schema: 'verdant/thread-event/1' as const,
      threadId: params.threadId,
      kind: params.kind,
      at: new Date().toISOString(),
      senderPrismId,
      senderKind: params.senderOverride?.kind ?? ('human' as const),
      mlsEpoch: thread.mlsEpoch,
      body: params.body.trim(),
      ...(params.data ? { data: params.data } : {}),
    };
    const digest = blake3Digest(canonicalJson(unsigned));
    const signatureHex = await signPayload(id, te.encode(canonicalJson({ ...unsigned, digest })));
    const event: StitchThreadEvent = {
      ...unsigned,
      id: `evt-${digest.slice(7, 19)}`,
      digest,
      signatureHex,
      publicKeyJwk: id.publicKeyJwk,
    };

    try {
      const pub = await this.publishToTransports(cfg, id, { type: 'verdant/thread-event/1', event });
      if (!pub.ok) return { ok: false, error: pub.error ?? 'Message send failed.' };
      const ingested = await this.ingestRelayMessage({ type: 'verdant/thread-event/1', event });
      if (!ingested.accepted) {
        return { ok: false, error: ingested.reason ?? 'Message send refused locally.' };
      }
      void this.persistEncryptedArchive();
      return { ok: true, event };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Send failed.' };
    }
  }

  /** Step 1: Owner generates a one-time signed helper invite link (zero owner private keys). */
  async createHelperInvite(params: {
    readonly label: string;
    readonly scopes?: readonly AgentGrantScope[];
    readonly releaseSourceUrl?: string;
    readonly expectedMcpSha256?: string;
    readonly baseUrl?: string;
  }): Promise<{ readonly url: string; readonly record: PendingHelperInviteRecord }> {
    const cfg = this.snapshot.config;
    const ownerIdentity = await this.ensureIdentity(cfg?.handle || '');
    const ownerIpnsMailbox = this.ipnsMailbox?.getLocalIpnsName() ?? this.snapshot.localIpnsName;
    if (!ownerIpnsMailbox) {
      throw new Error('Local IPNS mailbox is not initialized yet.');
    }
    const baseUrl =
      params.baseUrl ??
      (typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : 'https://afflom.github.io/VerdantUI/');
    const releaseSourceUrl = params.releaseSourceUrl ?? baseUrl;
    const { url, record } = await createHelperInviteLink({
      ownerIdentity,
      ownerIpnsMailbox,
      ownerHpkePublicKey: this.bootedRoot?.keys.hpke?.x,
      label: params.label,
      scopes: params.scopes,
      releaseSourceUrl,
      expectedMcpSha256: params.expectedMcpSha256,
      baseUrl,
    });
    const existing = loadPendingHelperInvites().filter((i) => i.inviteId !== record.inviteId);
    savePendingHelperInvites([record, ...existing]);
    this.emit();
    void this.pollIpnsMailboxesNow({ respectCooldown: true }).catch(() => {});
    return { url, record };
  }

  /** Step 7: Owner explicitly approves a pending helper join request and publishes authorization. */
  async approveHelperJoinRequest(
    requestId: string,
    scopes?: readonly AgentGrantScope[],
  ): Promise<{ readonly ok: boolean; readonly authorization?: SignedHelperAuthorization; readonly error?: string }> {
    const req = this.pendingJoinRequestsMap.get(requestId);
    if (!req) return { ok: false, error: 'Join request not found.' };
    const revokedIds = this.getRevokedPrismIds();
    if (revokedIds.has(req.helperPrismId)) {
      return { ok: false, error: `ERR_HELPER_REVOKED: ${req.helperPrismId} is revoked.` };
    }
    const invites = loadPendingHelperInvites();
    const inv = invites.find((i) => i.inviteId === req.inviteId);
    if (!inv || inv.status !== 'pending') {
      return { ok: false, error: 'Invite is no longer pending (already used, rejected, or revoked).' };
    }
    const cfg = this.snapshot.config;
    const ownerIdentity = await this.ensureIdentity(cfg?.handle || '');
    const authorization = await createSignedHelperAuthorization({
      ownerIdentity,
      joinRequest: req,
      scopes: scopes ?? req.scopes,
      revokedPrismIds: revokedIds,
    });
    const now = new Date().toISOString();
    savePendingHelperInvites(
      invites.map((i) =>
        i.inviteId === req.inviteId
          ? { ...i, status: 'approved', consumedAt: now, helperPrismId: req.helperPrismId }
          : i,
      ),
    );
    this.pendingJoinRequestsMap.delete(requestId);
    savePendingJoinRequests(Array.from(this.pendingJoinRequestsMap.values()));
    this.helperAuthorizationsMap.set(authorization.helperPrismId, authorization);
    saveHelperAuthorizations(Array.from(this.helperAuthorizationsMap.values()));
    rememberMailbox(authorization.helperPrismId, authorization.helperIpnsMailbox);
    this.registerAuthorizedHelperPeer(authorization);
    // Immediately update UI so the Join banner dismisses and Authorized Helpers + Contacts update right away.
    this.emit();
    const pub = await this.publishToTransports(cfg, ownerIdentity, {
      type: HELPER_AUTHORIZATION_SCHEMA,
      helperAuthorization: authorization,
    });
    if (!pub.ok) {
      return { ok: false, error: pub.error ?? 'Could not publish helper authorization.' };
    }
    this.markHelperGrantPublished(authorization.grantId);
    void this.pollIpnsMailboxesNow({ respectCooldown: true }).catch(() => {});
    return { ok: true, authorization };
  }

  private registerAuthorizedHelperPeer(authz: SignedHelperAuthorization): void {
    if (this.revokedHelpersMap.has(authz.helperPrismId)) return;
    const rec = loadMintedAgentRecords().find((a) => a.prismId === authz.helperPrismId);
    if (rec?.revokedAt) return;
    this.peersMap.set(authz.helperPrismId, {
      prismId: authz.helperPrismId,
      role: 'agent',
      label: authz.label,
      hpkePublicKey: authz.helperHpkePublicKey,
    });
    if (!this.peerProfilesMap.has(authz.helperPrismId)) {
      this.peerProfilesMap.set(authz.helperPrismId, {
        schema: SUBSTRATE_PROFILE_SCHEMA,
        prismId: authz.helperPrismId,
        peerId: authz.helperPrismId,
        label: authz.label,
        kind: 'agent',
        substrates: ['ipns-v2'],
        transports: ['https-443'],
        inboundReach: 'direct',
        hpkePublicKey: authz.helperHpkePublicKey,
        ipnsMailbox: authz.helperIpnsMailbox,
        publicKeyJwk: authz.helperPublicKeyJwk,
        updatedAt: authz.issuedAt,
      });
    }
    const thumb = p256KeyThumbprint(authz.helperPublicKeyJwk);
    if (thumb && !this.pinnedKeys.has(authz.helperPrismId)) {
      this.pinnedKeys.set(authz.helperPrismId, thumb);
    }
  }

  private publishedHelperGrants(): Set<string> {
    if (typeof window === 'undefined' || !window.localStorage) return new Set();
    try {
      const raw = JSON.parse(window.localStorage.getItem('verdant-ui:published-helper-grants:v2') || '[]');
      return Array.isArray(raw) ? new Set(raw.filter((x): x is string => typeof x === 'string')) : new Set();
    } catch {
      return new Set();
    }
  }

  private markHelperGrantPublished(grantId: string): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const s = this.publishedHelperGrants();
      s.add(grantId);
      window.localStorage.setItem('verdant-ui:published-helper-grants:v2', JSON.stringify([...s]));
    } catch {
      // Non-fatal
    }
  }

  private async flushUnpublishedHelperGrants(): Promise<void> {
    const cfg = this.snapshot.config;
    const ownerIdentity = await this.ensureIdentity(cfg?.handle || '');
    const published = this.publishedHelperGrants();
    const revoked = this.getRevokedPrismIds();
    for (const authz of this.helperAuthorizationsMap.values()) {
      if (revoked.has(authz.helperPrismId)) continue;
      if (published.has(authz.grantId)) continue;
      const pub = await this.publishToTransports(cfg, ownerIdentity, {
        type: HELPER_AUTHORIZATION_SCHEMA,
        helperAuthorization: authz,
      });
      if (pub.ok) {
        this.markHelperGrantPublished(authz.grantId);
      }
    }
  }

  private publishedHelperRevocations(): Set<string> {
    if (typeof window === 'undefined' || !window.localStorage) return new Set();
    try {
      const raw = JSON.parse(window.localStorage.getItem(PUBLISHED_HELPER_REVOCATIONS_KEY) || '[]');
      return Array.isArray(raw) ? new Set(raw.filter((x): x is string => typeof x === 'string')) : new Set();
    } catch {
      return new Set();
    }
  }

  private markHelperRevocationPublished(revocationId: string): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const s = this.publishedHelperRevocations();
      s.add(revocationId);
      window.localStorage.setItem(PUBLISHED_HELPER_REVOCATIONS_KEY, JSON.stringify([...s]));
    } catch {
      // Non-fatal
    }
  }

  /**
   * Re-publish owner-signed revocations that never reached the owner's mailbox (e.g. signed while
   * v0.18.26 dropped `verdant/helper-revocation/1` from IPNS). Only revocations this owner signed
   * are re-published; ones merely received from another owner are never re-broadcast as ours.
   */
  private async flushUnpublishedHelperRevocations(): Promise<void> {
    const cfg = this.snapshot.config;
    const ownerIdentity = await this.ensureIdentity(cfg?.handle || '');
    const me = new Set([ownerIdentity.prismId, ...(this.bootedRoot?.linked ?? [])]);
    const published = this.publishedHelperRevocations();
    for (const rev of this.revokedHelpersMap.values()) {
      if (!me.has(rev.ownerPrismId)) continue;
      if (published.has(rev.revocationId)) continue;
      const pub = await this.publishToTransports(cfg, ownerIdentity, {
        type: HELPER_REVOCATION_SCHEMA,
        helperRevocation: rev,
      });
      if (pub.ok) this.markHelperRevocationPublished(rev.revocationId);
    }
  }

  /** Reject a pending helper join request and consume its invite so it cannot be replayed. */
  rejectHelperJoinRequest(requestId: string): void {
    const req = this.pendingJoinRequestsMap.get(requestId);
    if (!req) return;
    const now = new Date().toISOString();
    const invites = loadPendingHelperInvites();
    savePendingHelperInvites(
      invites.map((i) =>
        i.inviteId === req.inviteId ? { ...i, status: 'rejected', consumedAt: now } : i,
      ),
    );
    this.pendingJoinRequestsMap.delete(requestId);
    savePendingJoinRequests(Array.from(this.pendingJoinRequestsMap.values()));
    this.emit();
  }

  /**
   * Cryptographic helper revocation:
   *   1. Signs & publishes `verdant/helper-revocation/1` on the owner's IPNS mailbox.
   *   2. Persists revocation locally & marks any legacy minted record revoked.
   *   3. Purges profile, authorization, pending join requests, and mailbox follow.
   *   4. Evicts the revoked helper from every active thread (bumping `mlsEpoch`).
   */
  async revokeHelper(params: {
    readonly targetPrismId: string;
    readonly targetIpnsMailbox?: string;
    readonly reason?: string;
  }): Promise<{ readonly ok: boolean; readonly revocation?: SignedHelperRevocation; readonly evictedThreads: number; readonly error?: string }> {
    const cfg = this.snapshot.config;
    const ownerIdentity = await this.ensureIdentity(cfg?.handle || '');
    const resolvedMailbox =
      params.targetIpnsMailbox ??
      this.peerProfilesMap.get(params.targetPrismId)?.ipnsMailbox ??
      this.helperAuthorizationsMap.get(params.targetPrismId)?.helperIpnsMailbox ??
      rememberedMailboxes().get(params.targetPrismId);

    const revocation = await createSignedHelperRevocation({
      ownerIdentity,
      targetPrismId: params.targetPrismId,
      targetIpnsMailbox: resolvedMailbox,
      reason: params.reason ?? 'Revoked by owner',
    });

    this.revokedHelpersMap.set(revocation.targetPrismId, revocation);
    saveHelperRevocations(Array.from(this.revokedHelpersMap.values()));
    this.helperAuthorizationsMap.delete(revocation.targetPrismId);
    saveHelperAuthorizations(Array.from(this.helperAuthorizationsMap.values()));
    this.peerProfilesMap.delete(revocation.targetPrismId);
    this.peersMap.delete(revocation.targetPrismId);
    forgetMailbox(revocation.targetPrismId);

    // Sync legacy minted-agent records and pending invites
    const legacy = loadMintedAgentRecords();
    if (legacy.some((a) => a.prismId === revocation.targetPrismId && !a.revokedAt)) {
      saveMintedAgentRecords(
        legacy.map((a) =>
          a.prismId === revocation.targetPrismId ? { ...a, revokedAt: revocation.revokedAt } : a,
        ),
      );
    }
    const invites = loadPendingHelperInvites();
    if (invites.some((i) => i.helperPrismId === revocation.targetPrismId && i.status !== 'revoked')) {
      savePendingHelperInvites(
        invites.map((i) =>
          i.helperPrismId === revocation.targetPrismId ? { ...i, status: 'revoked' } : i,
        ),
      );
    }
    for (const [reqId, req] of this.pendingJoinRequestsMap.entries()) {
      if (req.helperPrismId === revocation.targetPrismId) this.pendingJoinRequestsMap.delete(reqId);
    }
    savePendingJoinRequests(Array.from(this.pendingJoinRequestsMap.values()));

    // Publish signed revocation to Owner's IPNS mailbox so every peer & MCP enforces it
    const revPub = await this.publishToTransports(cfg, ownerIdentity, {
      type: HELPER_REVOCATION_SCHEMA,
      helperRevocation: revocation,
    });
    if (revPub.ok) this.markHelperRevocationPublished(revocation.revocationId);

    // Evict revoked helper from every thread where owner is a participant (MLS epoch++ for forward secrecy)
    const me = new Set([ownerIdentity.prismId, ...(this.bootedRoot?.linked ?? [])]);
    let evictedThreads = 0;
    const now = new Date().toISOString();
    for (const thread of Array.from(this.threadsMap.values())) {
      if (!thread.participants.some((p) => me.has(p.prismId))) continue;
      if (!thread.participants.some((p) => p.prismId === revocation.targetPrismId)) continue;
      const remaining = thread.participants.filter((p) => p.prismId !== revocation.targetPrismId);
      const nextThread: StitchThread = {
        ...thread,
        cardinality: remaining.length <= 1 ? 'self' : remaining.length === 2 ? 'dyadic' : 'multi-party',
        mlsEpoch: thread.mlsEpoch + 1,
        participants: this.withMailboxHints(remaining),
        updatedAt: now,
      };
      const res = await this.updateThread(nextThread);
      if (res.ok) evictedThreads += 1;
    }

    this.emit();
    return { ok: true, revocation, evictedThreads };
  }
}

let stitchSingleton: VerdantStitchSyncClient | null = null;

export function getVerdantStitchSyncClient(): VerdantStitchSyncClient {
  if (typeof window !== 'undefined') {
    const win = window as unknown as { __VERDANT_STITCH_CLIENT__?: VerdantStitchSyncClient };
    if (win.__VERDANT_STITCH_CLIENT__) {
      stitchSingleton = win.__VERDANT_STITCH_CLIENT__;
      stitchSingleton.enableBrowserDirectPush();
      return stitchSingleton;
    }
    if (!stitchSingleton) {
      stitchSingleton = new VerdantStitchSyncClient();
    }
    stitchSingleton.enableBrowserDirectPush();
    win.__VERDANT_STITCH_CLIENT__ = stitchSingleton;
    return stitchSingleton;
  }
  if (!stitchSingleton) {
    stitchSingleton = new VerdantStitchSyncClient();
  }
  return stitchSingleton;
}

export function suspendVerdantStitchSyncForHotSwap(): void {
  // Keep the live Stitch SSE connection and in-memory event cache intact across zero-reload
  // UI hot-swaps so incoming messages are never dropped or stalled.
}
