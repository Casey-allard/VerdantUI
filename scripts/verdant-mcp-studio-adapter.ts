/**
 * Verdant MCP Studio Cutover & Secure Push Adapter (`scripts/verdant-mcp-studio-adapter.ts`)
 *
 * Thin host glue wiring Studio's verified generated modules directly into `verdant-mcp`:
 *   - `src/generated/studio/push-mcp-tools.json` + `push-mcp-handlers.mjs` + `push-engine.mjs` + `push-flow.mjs`
 *   - `src/generated/studio/forge-has-commits.mjs`
 *   - `src/generated/studio/cutover-tools.mjs`
 *   - `src/generated/studio/history-identity.mjs` (`deriveKeys`)
 *   - `src/generated/studio/history-kappa.mjs` (`historyKappa`, `checkAgainstPin`)
 *
 * Strictly ZERO hand-written transport crypto, VAPID/HPKE/RFC8291 math, or reassembly logic:
 * every cryptographic operation, refusal code, manifest walk, and byte budget delegates directly
 * to the Studio-generated modules from commit `347b245c…` (630/630 LexLean theorems).
 */

import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

/** An Autopush channel registered with one sending peer's VAPID public key (RFC 8292 sender binding). */
interface PeerPushChannel {
  peerPrismId?: string;
  room?: RoomPushScope;
  renewal?: string;
  channelId: string;
  senderVapidPublicKey: string;
  endpoint?: string;
  uaJwk: JsonWebKey;
  uaPkB64u: string;
  authB64u: string;
}
import { join } from 'node:path';
import { VerdantNativePushOwner } from './verdant-native-push-owner';
import { VERDANT_VCS_WASM_SHA256 } from './verdant-forge-bridge';
import * as pushEngine from '../src/generated/studio/push-engine.mjs';
import { handlers as createPushHandlers } from '../src/generated/studio/push-mcp-handlers.mjs';
import {
  hasCommits as studioHasCommits,
  tool as forgeHasCommitsTool,
} from '../src/generated/studio/forge-has-commits.mjs';
import {
  capsuleSummary as studioCapsuleSummary,
  compactReceipt as studioCompactReceipt,
  jobStatus as studioJobStatus,
  putAuthority as studioPutAuthority,
  receipt as studioReceipt,
  runQueue as studioRunQueue,
  threadEvent as studioThreadEvent,
  threadPoll as studioThreadPoll,
  tools as studioCutoverTools,
} from '../src/generated/studio/cutover-tools.mjs';
import { resolvePinnedAssessorKey } from './pinned-assessor-key.mjs';
import { deriveKeys as studioDeriveKeys } from '../src/generated/studio/history-identity.mjs';
import * as studioHistoryKappa from '../src/generated/studio/history-kappa.mjs';
import {
  parseKernelPin,
  recoverStch2KofN,
  shardStch2KofN,
  type PrismInstanceIdentity,
} from '../src/engine/stitchKernelCustody';
import {
  ENCRYPTED_CHAT_SCHEMA,
  openChatPayload,
  sealChatPayload,
  type SealedChatEnvelopePayload,
  type SubstrateProfileRecord,
} from '../src/engine/verdantEncryptedChat';
import { blake3Digest, canonicalJson } from '../src/engine/studioGeneratorCatalog';
import { DIRECT_PUSH_BLOCK_SCHEMA, DIRECT_DELIVERY_RECEIPT_SCHEMA, createSignedDirectDeliveryReceipt, type SignedDirectDeliveryReceipt } from '../src/engine/verdantPushClient';
import { supportedRoomPushEndpoint, vapidBytes } from '../src/engine/verdantRoomPush';
import pushToolsManifest from '../src/generated/studio/push-mcp-tools.json' with { type: 'json' };

export { pushEngine, studioHistoryKappa, studioCompactReceipt };

const pushToolsJson = pushToolsManifest as { readonly tools: ReadonlyArray<{ readonly name: string; readonly description: string; readonly inputSchema: Record<string, unknown> }> };

/**
 * The generated push tools, with verdant_push_send extended by this host: a `source` read from the
 * host's own custody (a forge path, or its forge service), and delivery of any size as
 * CID-addressed chunks plus a verdant/file-manifest/1 block. Registered as a requirement on
 * Studio's push generator, which takes it over once Studio is writable from every host.
 */
export const STUDIO_PUSH_TOOLS = pushToolsJson.tools.map((t) =>
  t.name !== 'verdant_push_send'
    ? t
    : {
        ...t,
        description: `${t.description} This host sends any size: bytes over one record go as CID-addressed chunks and a verdant/file-manifest/1 block, and the answer names the manifest CID and sha256. Give the bytes as blockBase64url, or name a source in this host's custody (capsuleKappa + path, or hostAsset "forge-service").`,
        inputSchema: {
          type: 'object',
          required: ['peer'],
          properties: {
            ...((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}),
            source: {
              type: 'object',
              properties: {
                capsuleKappa: { type: 'string', pattern: '^[0-9a-f]{64}$' },
                branch: { type: 'string' },
                path: { type: 'string' },
                hostAsset: { enum: ['forge-service'] },
              },
              additionalProperties: false,
            },
            label: { type: 'string' },
          },
          additionalProperties: false,
        },
      },
);

/** Raw block size for chunks: under the 3993 B plaintext limit of one push record. */
export const PUSH_CHUNK_BYTES = 3900;
export const STUDIO_FORGE_HAS_COMMITS_TOOL = forgeHasCommitsTool;
export const STUDIO_CUTOVER_TOOLS = studioCutoverTools.filter(
  (t) => t.name !== 'verdant_thread_poll',
);
export const STUDIO_THREAD_POLL_TOOL = studioCutoverTools.find(
  (t) => t.name === 'verdant_thread_poll',
)!;

export interface PushAcceptedEntry {
  readonly cid: string;
  readonly bytes: number;
  readonly acceptedAt: string;
  readonly label?: string;
}

export interface StoredPushBinding {
  readonly peer: string;
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
  readonly signedBy: string;
  readonly expired?: boolean;
  readonly boundAt: string;
  readonly controlId?: string;
  readonly peerKeyDigest?: string;
}

export interface RoomPushScope {
  readonly threadId: string;
  readonly epoch: number;
  readonly controlId?: string;
  readonly peerKeyDigest?: string;
}

export interface StudioAdapterHost {
  readonly cwd: string;
  readonly dataDir: string;
  readonly custodyDir: string;
  readonly fetchImpl: typeof fetch;
  withPushOwnerLock<T>(fn: () => Promise<T>): Promise<T>;
  getIdentity(): Promise<PrismInstanceIdentity>;
  getLocalIpnsName(): Promise<string | null>;
  publishProfileToIpns?(profile: Record<string, unknown>, opts?: { readonly unlinkPrev?: boolean }): Promise<void>;
  isAuthorizedPeerKey?(peer: string, signedBy: string): Promise<boolean>;
  onRoomRouteExpired?(threadId: string): void;
  roomPushScope?(threadId: string, epoch?: number): RoomPushScope | undefined;
  getThreadAudience(threadId: string): readonly string[] | undefined;
  onDirectReceipt(receipt: SignedDirectDeliveryReceipt): Promise<unknown>;
  getThreadEvents(threadId: string): readonly Record<string, unknown>[] | null;
  hasHeldGrantEvent(eventId: string): boolean;
  onForgeJobEnqueued?(job: EnqueuedForgeJob): Promise<void> | void;
  onEncryptedChatReceived?(innerPayload: Record<string, unknown>, direct?: boolean): Promise<boolean | void> | void;
}

export interface EnqueuedForgeJob {
  readonly jobId: string;
  readonly startCapsuleKappa: string;
  readonly baseCommit: string;
  readonly jobLabel: string;
  readonly stepsPath: string;
  readonly stepsSha256: string;
  readonly branch: string;
  readonly grantEventIds: readonly string[];
  readonly pushReceiptToPeer?: string;
  readonly createdAt: string;
  readonly status: 'queued' | 'running' | 'passed' | 'refused';
  readonly stage: string;
}

export function writeJsonAtomic(filePath: string, value: unknown, mode?: number): void {
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, mode ? { mode } : undefined);
  renameSync(tmp, filePath);
}

function writeBytesAtomic(filePath: string, bytes: Uint8Array, mode?: number): void {
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, bytes, mode ? { mode } : undefined);
  renameSync(tmp, filePath);
}

function sha256HexNode(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function uncompressedP256PublicBytes(jwk: JsonWebKey): Uint8Array {
  if (!jwk.x || !jwk.y) throw new Error('refused: invalid P-256 public JWK');
  const x = pushEngine.unb64u(jwk.x);
  const y = pushEngine.unb64u(jwk.y);
  const out = new Uint8Array(65);
  out[0] = 0x04;
  out.set(x, 1);
  out.set(y, 33);
  return out;
}

export class VerdantMcpStudioAdapter {
  private readonly host: StudioAdapterHost;
  private readonly pushDir: string;
  private readonly pushInboxDir: string;
  private readonly pushBindingsPath: string;
  private readonly pushIndexPath: string;
  private readonly peerProfilesPath: string;
  private readonly autopushStatePath: string;
  private readonly authoritiesDir: string;
  private readonly forgeJobsDir: string;
  private readonly forgeReceiptsDir: string;
  private readonly pushOwner: VerdantNativePushOwner;
  private startPending?: Promise<{ connected: boolean; channelReady: boolean; uaid?: string; otherLocalOwner?: boolean }>;
  private generation = 0;
  private disposed = false;
  private autopushStop: (() => void) | null = null;
  private autopushConnected = false;
  /** Live listener socket and channel table, so per-peer channels can be registered while connected. */
  private autopushWs: WebSocket | null = null;
  private autopushLiveChannels: Record<string, { id: string; ua: { sk: CryptoKey; pk: Uint8Array }; auth: Uint8Array }> | null = null;
  private readonly autopushEndpointWaiters = new Map<string, Set<(endpoint: string) => void>>();
  private derivedKeyCache: {
    readonly prismId: string;
    readonly vapidJwk: JsonWebKey;
    readonly vapidSk: CryptoKey;
    readonly vapidPk: Uint8Array;
    readonly hpkeJwk: JsonWebKey;
    readonly hpkeSk: CryptoKey;
    readonly hpkePk: Uint8Array;
  } | null = null;

  constructor(host: StudioAdapterHost) {
    this.host = host;
    this.pushOwner = new VerdantNativePushOwner(host.dataDir, fn => host.withPushOwnerLock(fn), () => {
      this.resolveRegisteredPeerChannels();
      void this.registerMissingPeerChannels().catch(() => undefined);
    });
    this.pushDir = join(host.dataDir, 'push');
    this.pushInboxDir = join(this.pushDir, 'inbox');
    this.pushBindingsPath = join(this.pushDir, 'bindings.json');
    this.pushIndexPath = join(this.pushDir, 'inbox-index.json');
    this.peerProfilesPath = join(this.pushDir, 'peer-profiles.json');
    this.autopushStatePath = join(this.pushDir, 'autopush-state.json');
    this.authoritiesDir = join(host.custodyDir, 'authorities');
    this.forgeJobsDir = join(host.cwd, '.verdant', 'forge', 'jobs');
    this.forgeReceiptsDir = join(host.cwd, '.verdant', 'forge', 'receipts');
    mkdirSync(this.pushInboxDir, { recursive: true });
    mkdirSync(this.authoritiesDir, { recursive: true });
    mkdirSync(this.forgeJobsDir, { recursive: true });
    mkdirSync(this.forgeReceiptsDir, { recursive: true });
  }

  async ensureDerivedPushKeys() {
    const id = await this.host.getIdentity();
    if (this.derivedKeyCache && this.derivedKeyCache.prismId === id.prismId) {
      return this.derivedKeyCache;
    }
    if (!id.privateKeyJwk) {
      throw new Error('refused ERR_ROOT_IDENTITY_UNAVAILABLE: MCP node lacks root privateKeyJwk');
    }
    const derived = (await studioDeriveKeys({ privateKeyJwk: id.privateKeyJwk })) as {
      vapid: JsonWebKey;
      hpke: JsonWebKey;
      ipns: JsonWebKey;
    };
    const vapidSk = await globalThis.crypto.subtle.importKey(
      'jwk',
      derived.vapid,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
    const vapidPk = uncompressedP256PublicBytes(derived.vapid);
    const hpkeSk = await pushEngine.x25519Private(pushEngine.unb64u(derived.hpke.d!));
    const hpkePk = pushEngine.unb64u(derived.hpke.x!);

    this.derivedKeyCache = {
      prismId: id.prismId,
      vapidJwk: derived.vapid,
      vapidSk,
      vapidPk,
      hpkeJwk: derived.hpke,
      hpkeSk,
      hpkePk,
    };
    return this.derivedKeyCache;
  }

  private readBindings(): Record<string, StoredPushBinding> {
    if (!existsSync(this.pushBindingsPath)) return {};
    try {
      return JSON.parse(readFileSync(this.pushBindingsPath, 'utf8')) as Record<
        string,
        StoredPushBinding
      >;
    } catch {
      return {};
    }
  }

  private scopedPath(scope: RoomPushScope, peer: string): string {
    const key = createHash('sha256').update(JSON.stringify([scope.threadId, scope.epoch, peer])).digest('hex');
    return join(this.pushDir, 'room-routes', key + '.json');
  }

  rememberRoomKeys(peer: string, scope: RoomPushScope, digest: string, at: string, eventId: string) {
    const path = this.scopedPath(scope, peer) + '.keys';
    const current = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
    if (current && (current.at > at || (current.at === at && current.eventId >= eventId))) return;
    mkdirSync(join(this.pushDir, 'room-routes'), {recursive:true, mode:0o700});
    writeJsonAtomic(path, {digest, at, eventId}, 0o600);
  }

  private retiredEndpointPath(peer: string, scope: RoomPushScope, endpoint: string) {
    const digest = createHash('sha256').update(endpoint).digest('hex');
    return this.scopedPath(scope, peer) + '.retired-' + digest;
  }

  private markRetired(peer: string, scope: RoomPushScope, binding: StoredPushBinding) {
    const path = this.scopedPath(scope, peer);
    // A provider retires the subscription, independently of how many signed offers contained it.
    writeJsonAtomic(this.retiredEndpointPath(peer, scope, binding.endpoint), {}, 0o600);
    if (binding.controlId) writeJsonAtomic(path + '.gone-' + binding.controlId, {}, 0o600);
  }

  roomBindingExpired(peer: string, scope: RoomPushScope, id: string) {
    const path = this.scopedPath(scope, peer);
    if (existsSync(path + '.gone-' + id)) return true;
    if (!existsSync(path)) return false;
    const binding = JSON.parse(readFileSync(path, 'utf8')) as StoredPushBinding;
    return binding.controlId === id && (binding.expired === true || existsSync(this.retiredEndpointPath(peer,scope,binding.endpoint)));
  }

  hasRoomBinding(peer: string, scope: RoomPushScope, controlId?: string): boolean {
    if (!existsSync(this.scopedPath(scope, peer))) return false;
    const binding = this.bindingFor(peer, scope);
    return Boolean(binding?.controlId && (!controlId || binding.controlId === controlId));
  }

  bindingFor(peer: string, scope?: RoomPushScope): StoredPushBinding | undefined {
    if (scope && this.host.roomPushScope?.(scope.threadId, scope.epoch)) {
      const path = this.scopedPath(scope, peer);
      if (existsSync(path)) {
        const sub = JSON.parse(readFileSync(path, 'utf8')) as StoredPushBinding;
        const keyPath = path + '.keys';
        const digest = existsSync(keyPath) ? JSON.parse(readFileSync(keyPath, 'utf8')).digest : undefined;
        if (digest && sub.peerKeyDigest === digest && !sub.expired && sub.signedBy === peer &&
            supportedRoomPushEndpoint(sub.endpoint) && !existsSync(this.retiredEndpointPath(peer,scope,sub.endpoint))) return sub;
      }
    }
    return this.readBindings()[peer];
  }

  private readInboxIndex(): PushAcceptedEntry[] {
    if (!existsSync(this.pushIndexPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.pushIndexPath, 'utf8'));
      return Array.isArray(parsed) ? (parsed as PushAcceptedEntry[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * Verifies and accepts a raw block into the push inbox by CIDv1 (`raw` + `sha2-256`).
   * Idempotent: duplicate blocks return the original acceptance without rewriting.
   */
  async acceptInboxBlock(bytes: Uint8Array, label?: string): Promise<PushAcceptedEntry> {
    const cid = await pushEngine.cidOf(bytes);
    const index = this.readInboxIndex();
    const existing = index.find((e) => e.cid === cid);
    if (existing) return existing;

    const blockPath = join(this.pushInboxDir, `${cid}.bin`);
    writeBytesAtomic(blockPath, bytes);
    const entry: PushAcceptedEntry = {
      cid,
      bytes: bytes.byteLength,
      acceptedAt: new Date().toISOString(),
      ...(label ? { label } : {}),
    };
    index.push(entry);
    writeJsonAtomic(this.pushIndexPath, index);
    return entry;
  }

  readInboxBlock(cid: string): Uint8Array | null {
    if (!cid || cid.includes('/') || cid.includes('\\') || cid.includes('..')) return null;
    const p = join(this.pushInboxDir, `${cid}.bin`);
    if (existsSync(p)) return new Uint8Array(readFileSync(p));
    // Also check legacy autopush-inbox folder under .verdant/forge/autopush-inbox/ if present
    const legacy = join(this.host.cwd, '.verdant', 'forge', 'autopush-inbox', `${cid}.bin`);
    if (existsSync(legacy)) return new Uint8Array(readFileSync(legacy));
    return null;
  }

  /** Full direct envelopes and small legacy messages use the same signature verifier in the host. */
  private async openPushMessage(block: Uint8Array, directOnly = false, replay = false): Promise<void> {
    const parsed = JSON.parse(new TextDecoder().decode(block)) as {
      schema?: string; threadId?: string; sealedChat?: SealedChatEnvelopePayload; eventId?: string; originalAudience?: string[];
      sealedEnvelope?: { type?: string; sealedChat?: SealedChatEnvelopePayload };
    };
    if (parsed?.schema === DIRECT_DELIVERY_RECEIPT_SCHEMA) {
      await this.host.onDirectReceipt(parsed as SignedDirectDeliveryReceipt);
      return;
    }
    const direct = parsed?.schema === DIRECT_PUSH_BLOCK_SCHEMA;
    if (directOnly && !direct) return;
    const sealed = direct
      ? parsed.sealedEnvelope?.type === ENCRYPTED_CHAT_SCHEMA && parsed.sealedEnvelope.sealedChat
      : parsed?.schema === ENCRYPTED_CHAT_SCHEMA ? parsed as SealedChatEnvelopePayload : parsed?.sealedChat;
    if (!sealed || sealed.schema !== ENCRYPTED_CHAT_SCHEMA || !this.host.onEncryptedChatReceived) return;
    const inner = await this.tryOpenEncryptedChat(sealed);
    if (!inner) return;
    if (direct) {
      // Roster updates use their authenticated owner path. Only dispatch signed room events here.
      const ev = inner.event as {threadId?: string; senderPrismId?: string} | undefined;
      if (inner.type !== 'verdant/thread-event/1' || !ev ||
          parsed.threadId !== sealed.threadId || ev.threadId !== sealed.threadId ||
          ev.senderPrismId !== sealed.senderPrismId) return;
    }
    const admitted = await this.host.onEncryptedChatReceived(inner, direct);
    if (!admitted || !direct || !parsed.sealedEnvelope || typeof parsed.eventId !== 'string') return;
    const sender = sealed.senderPrismId;
    const epoch = (inner.event as {mlsEpoch?: number}).mlsEpoch;
    const scope = this.host.roomPushScope?.(sealed.threadId, epoch);
    if (this.bindingFor(sender, scope)?.signedBy !== sender || !await this.host.isAuthorizedPeerKey?.(sender, sender)) return;
    const expectedAudience = this.host.getThreadAudience(sealed.threadId);
    if (!expectedAudience || !Array.isArray(parsed.originalAudience) ||
        canonicalJson([...expectedAudience].sort()) !== canonicalJson([...parsed.originalAudience].sort()) ||
        canonicalJson(Object.keys(sealed.recipients).sort()) !== canonicalJson([...expectedAudience].sort())) return;
    // Browser writers key this transfer by the verified event digest, native writers by the signed payload.
    const event = inner.event as {digest?: string};
    if (parsed.eventId !== event.digest &&
        parsed.eventId !== blake3Digest(canonicalJson({threadId: sealed.threadId, inner}))) return;
    const sealedHash = sha256HexNode(new TextEncoder().encode(canonicalJson(parsed.sealedEnvelope)));
    const dir = join(this.pushDir, 'direct-receipts');
    mkdirSync(dir, {recursive: true, mode: 0o700});
    const name = sha256HexNode(new TextEncoder().encode(canonicalJson([sender, sealed.threadId, parsed.eventId, sealedHash])));
    const path = join(dir, name + '.json');
    const eventId = parsed.eventId;
    // Persist the exact signature before any post. Replaying a failed transfer returns the same receipt.
    const issued = await this.host.withPushOwnerLock(async () => {
      if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as {receipt: SignedDirectDeliveryReceipt; accepted: boolean};
      const receipt = await createSignedDirectDeliveryReceipt({
        recipientIdentity: await this.host.getIdentity(), eventId, threadId: sealed.threadId, sealedHash,
      });
      const record = {receipt, accepted: false};
      writeJsonAtomic(path, record, 0o600);
      return record;
    });
    if (replay && issued.accepted) return;
    const res = await this.sendPushFile({peer: sender, bytes: new TextEncoder().encode(JSON.stringify(issued.receipt)), urgency: 'high'}, scope) as {transport?: string};
    if (res.transport === 'accepted') writeJsonAtomic(path, {...issued, accepted: true}, 0o600);
  }

  private async tryDirectManifest(manifestCid: string, block: Uint8Array, replay = false): Promise<void> {
    let manifest: { schema?: string; chunks?: unknown; label?: string; contentEncoding?: unknown; wrapsManifest?: unknown };
    try { manifest = JSON.parse(new TextDecoder().decode(block)); } catch { return; }
    if (manifest?.schema !== 'verdant/file-manifest/1' ||
        !Array.isArray(manifest.chunks) || !manifest.chunks.length ||
        !manifest.chunks.every((cid) => typeof cid === 'string' && /^bafkrei[a-z2-7]{52}$/.test(cid)) ||
        manifest.contentEncoding !== undefined || manifest.wrapsManifest ||
        typeof manifest.label !== 'string' || !/^(?:direct-|file-[0-9a-f]{12}$)/.test(manifest.label)) return;
    // Only regular, single-level chat manifests are dispatched automatically. Arbitrary files stay in custody.
    const first = this.readInboxBlock(manifest.chunks[0]);
    if (first && !new TextDecoder().decode(first.subarray(0, 100)).startsWith('{"eventId":')) return;
    for (const cid of manifest.chunks) {
      if (this.readInboxBlock(cid)) continue;
      const pending = join(this.pushDir, 'direct-awaiting', cid);
      mkdirSync(pending, {recursive: true});
      writeFileSync(join(pending, manifestCid), '', {mode: 0o600});
      return;
    }
    const bytes = await pushEngine.receiveFile(manifestCid, (cid: string) => this.readInboxBlock(cid));
    await this.openPushMessage(bytes, true, replay);
  }

  private async replayStoredDirectMessages(): Promise<void> {
    for (const { cid } of this.readInboxIndex()) {
      const block = this.readInboxBlock(cid);
      if (!block) continue;
      try { await this.openPushMessage(block, true, true); } catch { /* Binary block or unrelated file. */ }
      try { await this.tryDirectManifest(cid, block, true); } catch { /* Keep invalid transfers in raw custody. */ }
    }
  }

  private async receivePushBlock(block: Uint8Array): Promise<void> {
    const { cid } = await this.acceptInboxBlock(block);
    try { await this.openPushMessage(block); } catch { /* Binary chunks do not contain a message. */ }
    try { await this.tryDirectManifest(cid, block); } catch { /* Keep malformed transfers in the raw inbox. */ }
    const pending = join(this.pushDir, 'direct-awaiting', cid);
    if (!existsSync(pending)) return;
    for (const manifestCid of readdirSync(pending)) {
      const bytes = this.readInboxBlock(manifestCid);
      if (bytes) {
        try { await this.tryDirectManifest(manifestCid, bytes); } catch { /* Invalid transfer. */ }
      }
      rmSync(join(pending, manifestCid), {force: true});
    }
  }

  private async buildPushNode(scope?: RoomPushScope) {
    const id = await this.host.getIdentity();
    const keys = await this.ensureDerivedPushKeys();
    const ipnsMailbox = await this.host.getLocalIpnsName();
    return {
      hpke: { sk: keys.hpkeSk, pk: keys.hpkePk },
      vapid: { sk: keys.vapidSk, pk: keys.vapidPk },
      subject: `https://verdant.local/peers/${encodeURIComponent(id.prismId)}`,
      fetch: scope ? (url: string, init: RequestInit) => this.host.fetchImpl(url, {...init, redirect: 'error'}) : this.host.fetchImpl,
      profile: async () => ({
        schema: 'verdant/substrate-profile/1',
        prismId: id.prismId,
        peerId: id.serviceInstanceId,
        label: this.agentLabel(),
        kind: 'agent',
        substrates: ['web-push', 'ipns-v2'],
        transports: ['https-443'],
        inboundReach: 'push',
        hpkePublicKey: pushEngine.b64u(keys.hpkePk),
        vapidPublicKey: pushEngine.b64u(keys.vapidPk),
        ...(ipnsMailbox ? { ipnsMailbox } : {}),
        publicKeyJwk: id.publicKeyJwk,
        updatedAt: new Date().toISOString(),
      }),
      publishProfile: async (p: Record<string, unknown>) => {
        if (this.host.publishProfileToIpns) {
          await this.host.publishProfileToIpns(p);
        }
      },
      authorized: async (peer: string, signedBy: string) => {
        if (!signedBy || typeof signedBy !== 'string') return false;
        if (this.host.isAuthorizedPeerKey) {
          return this.host.isAuthorizedPeerKey(peer, signedBy);
        }
        return signedBy === peer || signedBy.startsWith('prism:');
      },
      store: {
        bind: async (peer: string, sub: { endpoint: string; keys: { p256dh: string; auth: string }; signedBy: string }) => {
          const binding = {
            peer,
            endpoint: sub.endpoint,
            keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
            signedBy: sub.signedBy,
            boundAt: new Date().toISOString(),
          };
          if (scope) {
            if (!this.host.roomPushScope?.(scope.threadId, scope.epoch) || sub.signedBy !== peer ||
                !supportedRoomPushEndpoint(sub.endpoint) || !vapidBytes(sub.keys?.p256dh) ||
                !/^[A-Za-z0-9_-]{22}$/.test(sub.keys?.auth ?? '')) throw Error('refused: invalid room push subscription');
            mkdirSync(join(this.pushDir, 'room-routes'), {recursive: true, mode: 0o700});
            const candidate = {...binding, controlId: scope.controlId, peerKeyDigest: scope.peerKeyDigest};
            if (existsSync(this.retiredEndpointPath(peer, scope, candidate.endpoint))) {
              this.markRetired(peer, scope, candidate);
            } else {
              writeJsonAtomic(this.scopedPath(scope, peer), candidate, 0o600);
            }
          } else {
            writeJsonAtomic(this.pushBindingsPath, {...this.readBindings(), [peer]: binding}, 0o600);
          }
        },
        binding: async (peer: string) => this.bindingFor(peer, scope) ?? null,
        accepted: async (since?: string) => {
          const index = this.readInboxIndex();
          if (!since) return index;
          const idx = index.findIndex((e) => e.cid === since);
          if (idx >= 0) return index.slice(idx + 1);
          const sinceMs = Date.parse(since);
          if (Number.isFinite(sinceMs)) {
            return index.filter((e) => Date.parse(e.acceptedAt) > sinceMs);
          }
          return index;
        },
      },
    };
  }

  /**
   * Display label this agent publishes in its substrate profile: VERDANT_AGENT_LABEL (set per
   * agent in its environment, like VERDANT_AGENT_IDENTITY), else the generic label. The
   * verdant_push_profile input schema is generated by Studio, so a `label` argument is added
   * there, not here.
   */
  agentLabel(): string {
    const env = (process.env.VERDANT_AGENT_LABEL ?? '').trim().slice(0, 64);
    return env || 'Verdant Agent';
  }

  /**
   * Sends a file of any size to `peer` through the generated single-block send. Each chunk is a raw
   * block named by its CIDv1; the manifest lists them in order with the file's sha256 and CID, and
   * nests itself the same way when it is too large for one block.
   */
  async sendPushFile(params: {
    readonly peer: string;
    readonly bytes?: Uint8Array;
    readonly blockBase64url?: string;
    readonly label?: string;
    readonly path?: string;
    readonly urgency?: unknown;
    readonly ttl?: unknown;
  }, scope?: RoomPushScope): Promise<unknown> {
    const E = (await import('../src/generated/studio/push-engine.mjs')) as {
      b64u: (b: Uint8Array) => string;
      unb64u: (s: string) => Uint8Array;
      cidOf: (b: Uint8Array) => Promise<string>;
      MAX_PLAINTEXT: number;
    };
    const bytes = params.bytes ?? (params.blockBase64url ? E.unb64u(params.blockBase64url) : null);
    if (!bytes || bytes.length === 0) throw new Error('refused ERR_NO_BYTES: give blockBase64url or a source');
    const extra = {
      ...(params.urgency !== undefined ? { urgency: params.urgency } : {}),
      ...(params.ttl !== undefined ? { ttl: params.ttl } : {}),
    };
    const sendBlock = (block: Uint8Array) =>
      this.handlePushTool('verdant_push_send', { peer: params.peer, blockBase64url: E.b64u(block), ...extra }, scope) as Promise<{
        cid: string;
        transport?: string;
        status?: number;
      }>;
    if (bytes.length <= E.MAX_PLAINTEXT && !params.label) return sendBlock(bytes);

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const blocks: Uint8Array[] = [];
    const chunkCids: string[] = [];
    for (let o = 0; o < bytes.length; o += PUSH_CHUNK_BYTES) {
      const chunk = bytes.subarray(o, o + PUSH_CHUNK_BYTES);
      blocks.push(chunk);
      chunkCids.push(await E.cidOf(chunk));
    }
    const fileCid = await E.cidOf(bytes);
    const label = params.label || `file-${sha256.slice(0, 12)}`;
    const path = (params.path || label).split('/').pop() || label;
    let manifest = new TextEncoder().encode(
      JSON.stringify({ schema: 'verdant/file-manifest/1', label, path, size: bytes.length, sha256, cid: fileCid, fileCid, chunks: chunkCids }),
    );
    for (let depth = 0; manifest.length > PUSH_CHUNK_BYTES; depth++) {
      if (depth > 2) throw new Error('refused ERR_MANIFEST_DEPTH: file too large for three manifest levels');
      const inner: string[] = [];
      for (let o = 0; o < manifest.length; o += PUSH_CHUNK_BYTES) {
        const chunk = manifest.subarray(o, o + PUSH_CHUNK_BYTES);
        blocks.push(chunk);
        inner.push(await E.cidOf(chunk));
      }
      const mSha = createHash('sha256').update(manifest).digest('hex');
      const mCid = await E.cidOf(manifest);
      manifest = new TextEncoder().encode(
        JSON.stringify({
          schema: 'verdant/file-manifest/1',
          wrapsManifest: true,
          label: `${label} (manifest)`,
          path: `${path}.manifest.json`,
          size: manifest.length,
          sha256: mSha,
          cid: mCid,
          fileCid: mCid,
          chunks: inner,
        }),
      );
    }
    blocks.push(manifest);
    let accepted = 0;
    const failed: { cid: string; status?: number }[] = [];
    for (const block of blocks) {
      const r = await sendBlock(block);
      if (r.transport === 'accepted') accepted += 1;
      else failed.push({ cid: r.cid, ...(r.status !== undefined ? { status: r.status } : {}) });
    }
    return {
      manifestCid: await E.cidOf(manifest),
      label,
      sha256,
      fileCid,
      size: bytes.length,
      blocks: blocks.length,
      accepted,
      failed,
      custody: 'none',
    };
  }

  async handlePushTool(name: string, args: Record<string, unknown>, scope?: RoomPushScope): Promise<unknown> {
    const node = await this.buildPushNode(scope);
    const h = createPushHandlers(node) as unknown as Record<
      string,
      (a: Record<string, unknown>) => Promise<unknown>
    >;
    const fn = h[name];
    if (!fn) throw new Error(`refused ERR_UNKNOWN_TOOL: ${name}`);
    const peer = typeof args.peer === 'string' ? args.peer : undefined;
    const target = scope && peer && name === 'verdant_push_send' ? this.bindingFor(peer, scope) : undefined;
    const result = await fn(args);
    if (scope && peer && target?.controlId && [404, 410].includes((result as {status?:number})?.status ?? 0)) {
      this.markRetired(peer, scope, target);
      this.host.onRoomRouteExpired?.(scope.threadId);
    }
    if (name === 'verdant_push_register' && !scope) await this.replayStoredDirectMessages();
    return result;
  }

  /**
   * Returns the Set of all Git commit OIDs held inside `<custodyDir>/<kappa>/`, caching
   * the extracted index in `commits.json` for O(1) subsequent ancestry checks.
   */
  async getCapsuleCommits(capsuleKappa: string): Promise<Set<string> | null> {
    const kappa = capsuleKappa.trim().toLowerCase();
    const pkgDir = join(this.host.custodyDir, kappa);
    const pinPath = join(pkgDir, 'pin.json');
    if (!existsSync(pinPath)) return null;

    const cachePath = join(pkgDir, 'commits.json');
    if (existsSync(cachePath)) {
      try {
        const cached = JSON.parse(readFileSync(cachePath, 'utf8')) as { commits?: string[] };
        if (Array.isArray(cached.commits)) return new Set(cached.commits);
      } catch {
        // Recompute below
      }
    }

    const pin = parseKernelPin(readFileSync(pinPath, 'utf8'));
    const commits = new Set<string>();
    const rawPin = JSON.parse(readFileSync(pinPath, 'utf8')) as {
      head?: string;
      refs?: Record<string, string>;
      commits?: string[];
    };
    if (Array.isArray(rawPin.commits)) {
      for (const c of rawPin.commits) commits.add(c.toLowerCase());
    }
    if (rawPin.refs && typeof rawPin.refs === 'object') {
      for (const val of Object.values(rawPin.refs)) {
        if (typeof val === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(val)) {
          commits.add(val.toLowerCase());
        }
      }
    }

    // Reconstruct capsule from k shards and inspect embedded VDNT_GIT_HIST_V1 packfile if present
    const shardFiles = readdirSync(pkgDir)
      .filter((f) => /^shard-\d+\.stch$/.test(f))
      .sort();
    if (shardFiles.length >= pin.dataShardsK) {
      try {
        const recovered = await recoverStch2KofN(
          shardFiles.map((f) => new Uint8Array(readFileSync(join(pkgDir, f)))),
          pin.capsuleKappa,
        );
        const cap = recovered.capsuleBytes;
        if (cap.byteLength > 24 && Buffer.from(cap.subarray(0, 16)).toString('utf8') === 'VDNT_GIT_HIST_V1') {
          const metaLen = Number(new DataView(cap.buffer, cap.byteOffset + 16, 8).getBigUint64(0, true));
          const packBytes = cap.subarray(24 + metaLen);
          if (packBytes.byteLength >= 12 && Buffer.from(packBytes.subarray(0, 4)).toString('ascii') === 'PACK') {
            const tmpDir = mkdtempSync(join(tmpdir(), 'verdant-commits-'));
            try {
              const packFile = join(tmpDir, 'capsule.pack');
              const idxFile = join(tmpDir, 'capsule.idx');
              writeFileSync(packFile, packBytes);
              execFileSync('git', ['index-pack', '-o', idxFile, packFile], {
                stdio: ['ignore', 'ignore', 'pipe'],
                timeout: 120_000,
              });
              const out = execFileSync('git', ['verify-pack', '-v', idxFile], {
                encoding: 'utf8',
                maxBuffer: 64 * 1024 * 1024,
                timeout: 120_000,
              });
              for (const line of out.split('\n')) {
                const m = /^([0-9a-f]{40}|[0-9a-f]{64})\s+commit\s+/i.exec(line);
                if (m) commits.add(m[1].toLowerCase());
              }
            } finally {
              rmSync(tmpDir, { recursive: true, force: true });
            }
          }
        }
      } catch {
        // Non-git capsule or git unavailable: fall back to pin refs/commits
      }
    }

    if (commits.size > 0) {
      try {
        writeJsonAtomic(cachePath, { capsuleKappa: kappa, commits: [...commits].sort() });
      } catch {
        // Non-fatal cache write
      }
    }
    return commits;
  }

  async handleForgeHasCommits(args: Record<string, unknown>): Promise<unknown> {
    const node = {
      capsuleCommits: (kappa: string) => this.getCapsuleCommits(kappa),
      inboxBlock: async (cid: string) => this.readInboxBlock(cid),
    };
    return studioHasCommits(
      node,
      args as unknown as { capsuleKappa: string; commits: string[] | undefined; cid: string | undefined },
      pushEngine.cidOf,
    );
  }

  /**
   * Persists a compact `verdant/forge-receipt/1` (strictly `<= 4,096 B`) indexed by
   * `jobId`, `commit`, and `capsuleKappa`.
   */
  saveForgeReceipt(rawReceipt: Record<string, unknown>): Record<string, unknown> {
    const compact = studioCompactReceipt(rawReceipt) as Record<string, unknown>;
    const keys: string[] = [];
    if (typeof compact.jobId === 'string' && compact.jobId) keys.push(`job-${compact.jobId}`);
    if (typeof compact.commit === 'string' && compact.commit) keys.push(`commit-${compact.commit.toLowerCase()}`);
    if (typeof compact.capsuleKappa === 'string' && compact.capsuleKappa) {
      keys.push(`kappa-${compact.capsuleKappa.toLowerCase()}`);
    }
    for (const k of keys) {
      writeJsonAtomic(join(this.forgeReceiptsDir, `${k}.json`), compact);
    }
    return compact;
  }

  private async readAuthorityBytes(sha256: string): Promise<Uint8Array | null> {
    if (sha256.length !== 64 || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
    try {
      return new Uint8Array(await readFile(join(this.authoritiesDir, `${sha256.toLowerCase()}.bin`)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  // Only the installed policy adapter supplies the pin. This is not an MCP tool.
  private async readAssessorBindingBytes(sha256: string): Promise<Uint8Array | null | { state: 'temporarily-unavailable' }> {
    try {
      return await this.readAuthorityBytes(sha256);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code && ['EAGAIN', 'EBUSY', 'EINTR', 'EMFILE', 'ENFILE', 'ESTALE', 'ETIMEDOUT'].includes(code)) {
        return { state: 'temporarily-unavailable' };
      }
      throw error;
    }
  }

  // Called inside the controller with pins read from the installed predecessor policy.
  // The resolver checks the binding ID in the signed-policy-pinned bytes.
  resolveAssessorKeyFromPolicy(pins: unknown) {
    return resolvePinnedAssessorKey(pins, (_id, digest) => this.readAssessorBindingBytes(digest));
  }

  private buildCutoverNode() {
    return {
      inboxBlock: async (cid: string) => this.readInboxBlock(cid),
      custodyHas: async (sha256: string) => {
        const clean = sha256.toLowerCase();
        const metaPath = join(this.authoritiesDir, `${clean}.meta.json`);
        const bin = await this.readAuthorityBytes(clean);
        if (!bin) return null;
        let cid: string;
        if (existsSync(metaPath)) {
          try {
            const m = JSON.parse(readFileSync(metaPath, 'utf8')) as { cid?: string };
            cid = m.cid ?? (await pushEngine.cidOf(bin));
          } catch {
            cid = await pushEngine.cidOf(bin);
          }
        } else {
          cid = await pushEngine.cidOf(bin);
        }
        return { cid, bytes: bin.byteLength };
      },
      custodyPut: async (sha256: string, bytes: Uint8Array, meta: Record<string, unknown>) => {
        const clean = sha256.toLowerCase();
        writeBytesAtomic(join(this.authoritiesDir, `${clean}.bin`), bytes);
        writeJsonAtomic(join(this.authoritiesDir, `${clean}.meta.json`), {
          sha256: clean,
          bytes: bytes.byteLength,
          storedAt: new Date().toISOString(),
          ...meta,
        });
      },
      capsuleHead: async (kappa: string) => {
        const pinPath = join(this.host.custodyDir, kappa.toLowerCase(), 'pin.json');
        if (!existsSync(pinPath)) return null;
        const raw = JSON.parse(readFileSync(pinPath, 'utf8')) as {
          head?: string;
          refs?: Record<string, string>;
        };
        if (raw.refs?.['refs/heads/main']) return raw.refs['refs/heads/main'];
        if (raw.head && raw.refs?.[raw.head]) return raw.refs[raw.head];
        if (raw.head && /^[0-9a-f]{40,64}$/i.test(raw.head)) return raw.head;
        const firstRef = raw.refs ? Object.values(raw.refs).find((v) => /^[0-9a-f]{40,64}$/i.test(v)) : null;
        return firstRef ?? null;
      },
      grantHeld: async (eventId: string) => this.host.hasHeldGrantEvent(eventId),
      forgeEnqueue: async (job: {
        startCapsuleKappa: string;
        baseCommit: string;
        jobLabel: string;
        steps: Uint8Array;
        branch: string;
        grantEventIds: string[];
        pushReceiptToPeer?: string;
      }) => {
        const stepsSha256 = sha256HexNode(job.steps);
        const jobId = `job-${stepsSha256.slice(0, 12)}-${Date.now().toString(36)}`;
        const stepsPath = join(this.forgeJobsDir, `${jobId}.steps.json`);
        writeBytesAtomic(stepsPath, job.steps);
        const record: EnqueuedForgeJob = {
          jobId,
          startCapsuleKappa: job.startCapsuleKappa,
          baseCommit: job.baseCommit,
          jobLabel: job.jobLabel,
          stepsPath,
          stepsSha256,
          branch: job.branch,
          grantEventIds: [...job.grantEventIds],
          ...(job.pushReceiptToPeer ? { pushReceiptToPeer: job.pushReceiptToPeer } : {}),
          createdAt: new Date().toISOString(),
          status: 'queued',
          stage: 'reassemble',
        };
        writeJsonAtomic(join(this.forgeJobsDir, `${jobId}.json`), record);
        if (this.host.onForgeJobEnqueued) {
          await this.host.onForgeJobEnqueued(record);
        }
        return jobId;
      },
      forgeJob: async (jobId: string) => {
        const p = join(this.forgeJobsDir, `${jobId}.json`);
        if (!existsSync(p)) return null;
        return JSON.parse(readFileSync(p, 'utf8'));
      },
      receiptFor: async (key: { jobId?: string; commit?: string; capsuleKappa?: string }) => {
        const candidates: string[] = [];
        if (key.jobId) candidates.push(`job-${key.jobId}.json`);
        if (key.commit) candidates.push(`commit-${key.commit.toLowerCase()}.json`);
        if (key.capsuleKappa) candidates.push(`kappa-${key.capsuleKappa.toLowerCase()}.json`);
        for (const f of candidates) {
          const p = join(this.forgeReceiptsDir, f);
          if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'));
        }
        return null;
      },
      capsuleInfo: async (kappa: string) => {
        const clean = kappa.toLowerCase();
        const pkgDir = join(this.host.custodyDir, clean);
        const pinPath = join(pkgDir, 'pin.json');
        if (!existsSync(pinPath)) return null;
        const raw = JSON.parse(readFileSync(pinPath, 'utf8')) as Record<string, unknown>;
        const pin = parseKernelPin(readFileSync(pinPath, 'utf8'));
        const shardsHeld = readdirSync(pkgDir).filter((f) => /^shard-\d+\.stch$/.test(f)).length;
        const refs = raw.refs as Record<string, string> | undefined;
        const headCommit =
          refs?.['refs/heads/main'] ??
          (typeof raw.head === 'string' && refs?.[raw.head] ? refs[raw.head] : undefined) ??
          (typeof raw.commit === 'string' ? raw.commit : undefined);
        return {
          name: pin.name,
          capsuleKappa: clean,
          capsuleByteLen: pin.capsuleByteLen,
          shardsHeld,
          totalShardsN: pin.totalShardsN,
          k: pin.dataShardsK,
          n: pin.totalShardsN,
          ...(headCommit ? { headCommit } : {}),
          ...(typeof raw.parentCapsuleKappa === 'string'
            ? { parentCapsuleKappa: raw.parentCapsuleKappa }
            : {}),
          ...(typeof raw.pinDigest === 'string' ? { pinDigest: raw.pinDigest } : {}),
          ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
          shards: raw.shards,
        };
      },
      threadEvents: async (threadId: string) => this.host.getThreadEvents(threadId),
    };
  }

  async handlePutAuthority(args: Record<string, unknown>): Promise<unknown> {
    return studioPutAuthority(this.buildCutoverNode(), args, pushEngine);
  }

  async handleRunQueue(args: Record<string, unknown>): Promise<unknown> {
    return studioRunQueue(this.buildCutoverNode(), args, pushEngine);
  }

  async handleJobStatus(jobId: string): Promise<unknown> {
    return studioJobStatus(this.buildCutoverNode(), jobId);
  }

  async handleForgeReceipt(args: Record<string, unknown>): Promise<unknown> {
    return studioReceipt(this.buildCutoverNode(), args);
  }

  async handleCapsuleSummary(kappa: string, includeShards = false): Promise<unknown> {
    return studioCapsuleSummary(this.buildCutoverNode(), kappa, includeShards);
  }

  async handleThreadPoll(args: Record<string, unknown>): Promise<unknown> {
    return studioThreadPoll(this.buildCutoverNode(), args);
  }

  async handleThreadEvent(args: Record<string, unknown>): Promise<unknown> {
    return studioThreadEvent(this.buildCutoverNode(), args);
  }

  // -------------------------------------------------------------------------
  // Peer Profile Registry & End-to-End Encrypted Chat (RFC 9180 HPKE)
  // -------------------------------------------------------------------------

  readPeerProfiles(): Record<string, SubstrateProfileRecord> {
    if (!existsSync(this.peerProfilesPath)) return {};
    try {
      return JSON.parse(readFileSync(this.peerProfilesPath, 'utf8')) as Record<
        string,
        SubstrateProfileRecord
      >;
    } catch {
      return {};
    }
  }

  readPeerProfilesForFollow(): Readonly<Record<string, { readonly ipnsMailbox?: string }>> {
    return this.readPeerProfiles();
  }

  storePeerProfile(profile: SubstrateProfileRecord): void {
    if (!profile?.prismId || !profile.hpkePublicKey) return;
    const all = this.readPeerProfiles();
    const cur = all[profile.prismId];
    if (!cur || profile.updatedAt >= cur.updatedAt) {
      all[profile.prismId] = profile;
      writeJsonAtomic(this.peerProfilesPath, all);
    }
  }

  async tryOpenEncryptedChat(
    sealed: SealedChatEnvelopePayload,
  ): Promise<Record<string, unknown> | null> {
    const id = await this.host.getIdentity();
    const keys = await this.ensureDerivedPushKeys();
    try {
      return await openChatPayload({
        sealed,
        recipientPrismIds: [id.prismId],
        hpkePrivateJwk: keys.hpkeJwk,
      });
    } catch (err) {
      // A peer still holding this node's earlier profile seals to the earlier HPKE key; this node
      // keeps that private key, so it still opens what was sealed to it.
      const earlier = this.readEarlierHpkeJwk();
      if (!earlier) throw err;
      return openChatPayload({ sealed, recipientPrismIds: [id.prismId], hpkePrivateJwk: earlier });
    }
  }

  private readEarlierHpkeJwk(): JsonWebKey | null {
    try {
      const jwk = JSON.parse(readFileSync(join(this.host.dataDir, 'hpke-x25519-key.json'), 'utf8')) as JsonWebKey;
      return jwk.kty === 'OKP' && typeof jwk.d === 'string' ? jwk : null;
    } catch {
      return null;
    }
  }

  /** Participants this node holds no HPKE public key for, so nothing can be sealed to them yet. */
  missingRecipientKeys(participantPrismIds: readonly string[], selfPrismId: string): string[] {
    const profiles = this.readPeerProfiles();
    return participantPrismIds.filter(
      (pid) => pid !== selfPrismId && pid !== 'prism:verdant-assistant' && !profiles[pid]?.hpkePublicKey,
    );
  }

  async sealChatForParticipants(params: {
    readonly threadId: string;
    readonly participantPrismIds: readonly string[];
    readonly innerPayload: Readonly<Record<string, unknown>>;
  }): Promise<SealedChatEnvelopePayload | null> {
    const id = await this.host.getIdentity();
    const keys = await this.ensureDerivedPushKeys();
    const profiles = this.readPeerProfiles();
    const recipientHpkeKeys: Record<string, string> = {
      [id.prismId]: pushEngine.b64u(keys.hpkePk),
    };
    let allResolved = true;
    for (const pid of params.participantPrismIds) {
      if (pid === id.prismId || pid === 'prism:verdant-assistant') continue;
      const pk = profiles[pid]?.hpkePublicKey;
      if (pk) {
        recipientHpkeKeys[pid] = pk;
      } else {
        allResolved = false;
      }
    }
    if (!allResolved) return null;
    return sealChatPayload({
      threadId: params.threadId,
      senderPrismId: id.prismId,
      innerPayload: params.innerPayload,
      recipientHpkeKeys,
    });
  }

  /**
   * Archives verified plaintext bootstrapping threads/events into an encrypted STCH2_RS-sharded
   * custody package sealed via Studio HPKE (`sealOffer`) so public IPNS heads can be unlinked safely.
   */
  async archivePlaintextHistoryEncrypted(params: {
    readonly threads: readonly Record<string, unknown>[];
    readonly eventsByThread: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  }): Promise<{
    readonly archiveKappa: string;
    readonly threadCount: number;
    readonly eventCount: number;
    readonly sealedFor: readonly string[];
  }> {
    const id = await this.host.getIdentity();
    const keys = await this.ensureDerivedPushKeys();
    const profiles = this.readPeerProfiles();
    const recipientHpkeKeys: Record<string, string> = {
      [id.prismId]: pushEngine.b64u(keys.hpkePk),
    };
    for (const [pid, prof] of Object.entries(profiles)) {
      if (prof?.hpkePublicKey) recipientHpkeKeys[pid] = prof.hpkePublicKey;
    }
    const eventCount = Object.values(params.eventsByThread).reduce((sum, l) => sum + l.length, 0);
    const sealed = await sealChatPayload({
      threadId: 'migrated-bootstrap-history',
      senderPrismId: id.prismId,
      innerPayload: {
        schema: 'verdant/migrated-history-archive/1',
        migratedAt: new Date().toISOString(),
        threads: params.threads,
        eventsByThread: params.eventsByThread,
      },
      recipientHpkeKeys,
    });
    const archiveBytes = new TextEncoder().encode(`${JSON.stringify(sealed, null, 2)}\n`);
    const archiveKappa = sha256HexNode(archiveBytes);
    const shards = await shardStch2KofN(archiveBytes, 4, 8);
    const pkgDir = join(this.host.custodyDir, archiveKappa);
    mkdirSync(pkgDir, { recursive: true });
    for (const s of shards) {
      writeBytesAtomic(join(pkgDir, `shard-${s.index}.stch`), s.rawBytes);
    }
    writeJsonAtomic(join(pkgDir, 'pin.json'), {
      spec: 'verdant/git-history-pin/2',
      name: 'stitch://verdant/migrated-bootstrap-history',
      capsuleKappa: archiveKappa,
      capsuleByteLen: archiveBytes.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
      createdAt: new Date().toISOString(),
      sealedFor: Object.keys(recipientHpkeKeys),
      threadCount: params.threads.length,
      eventCount,
    });
    return {
      archiveKappa,
      threadCount: params.threads.length,
      eventCount,
      sealedFor: Object.keys(recipientHpkeKeys),
    };
  }

  // -------------------------------------------------------------------------
  // In-Process Autopush WebSocket Listener (Studio push-engine.mjs `listen`)
  // -------------------------------------------------------------------------

  private loadOrCreateAutopushState(rotate = false): Promise<{
    uaid?: string;
    channelId: string;
    endpoint?: string;
    uaJwk: JsonWebKey;
    uaPkB64u: string;
    authB64u: string;
  }> {
    return (async () => {
      if (!rotate && existsSync(this.autopushStatePath)) {
        try {
          const parsed = JSON.parse(readFileSync(this.autopushStatePath, 'utf8')) as {
            uaid?: string;
            channelId?: string;
            endpoint?: string;
            uaJwk?: JsonWebKey;
            uaPkB64u?: string;
            authB64u?: string;
          };
          if (parsed.channelId && parsed.uaJwk && parsed.uaPkB64u && parsed.authB64u) {
            return {
              uaid: parsed.uaid,
              channelId: parsed.channelId,
              endpoint: parsed.endpoint,
              uaJwk: parsed.uaJwk,
              uaPkB64u: parsed.uaPkB64u,
              authB64u: parsed.authB64u,
            };
          }
        } catch {
          // Recreate below
        }
      }
      const pair = await globalThis.crypto.subtle.generateKey(
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveBits'],
      );
      const uaJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey);
      const uaPk = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', pair.publicKey));
      const auth = randomBytes(16);
      const fresh = {
        channelId: randomUUID(),
        uaJwk,
        uaPkB64u: pushEngine.b64u(uaPk),
        authB64u: pushEngine.b64u(auth),
      };
      writeJsonAtomic(this.autopushStatePath, fresh, 0o600);
      return fresh;
    })();
  }

  /**
   * Per-peer Autopush channels (RFC 8292): a channel registered with a sender's VAPID public key accepts pushes only
   * from that sender, so each sending peer gets its own channel keyed by `senderVapidPublicKey`.
   */
  private get autopushPeersPath(): string {
    return join(this.pushDir, 'autopush-peer-channels.json');
  }

  private readPeerChannels(): Record<string, PeerPushChannel> {
    if (!existsSync(this.autopushPeersPath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.autopushPeersPath, 'utf8')) as Record<string, PeerPushChannel>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writePeerChannels(channels: Record<string, PeerPushChannel>): void {
    writeJsonAtomic(this.autopushPeersPath, channels, 0o600);
  }

  private async liveChannelFor(ch: PeerPushChannel): Promise<{ id: string; ua: { sk: CryptoKey; pk: Uint8Array }; auth: Uint8Array }> {
    return {
      id: ch.channelId,
      ua: { sk: await pushEngine.p256Private(ch.uaJwk), pk: pushEngine.unb64u(ch.uaPkB64u) },
      auth: pushEngine.unb64u(ch.authB64u),
    };
  }

  private sendAutopushRegister(channelId: string, vapidPublicKey: string): boolean {
    const ws = this.autopushWs;
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify({ messageType: 'register', channelID: channelId, key: vapidPublicKey }));
      return true;
    } catch {
      return false;
    }
  }

  /** Returns (creating and registering when needed) the channel bound to `peer`'s sender VAPID key. */
  private async ensurePeerChannel(peer: string, senderVapidPublicKey: string, scope?: RoomPushScope, renewal?: string): Promise<PeerPushChannel> {
    const slot = scope ? createHash('sha256').update(JSON.stringify([scope.threadId, scope.epoch, peer])).digest('hex') : peer;
    const ch = await this.host.withPushOwnerLock(async () => {
      const old = this.readPeerChannels()[slot];
      if (old?.senderVapidPublicKey === senderVapidPublicKey && (!renewal || old.renewal === renewal)) return old;
      const pair = await globalThis.crypto.subtle.generateKey({name:'ECDH', namedCurve:'P-256'}, true, ['deriveBits']);
      const fresh: PeerPushChannel = {
        peerPrismId: peer, ...(scope ? {room: scope} : {}), ...(renewal ? {renewal} : {}),
        channelId: randomUUID(), senderVapidPublicKey, uaJwk: await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey),
        uaPkB64u: pushEngine.b64u(new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', pair.publicKey))),
        authB64u: pushEngine.b64u(randomBytes(16)),
      };
      this.writePeerChannels({...this.readPeerChannels(), [slot]:fresh});
      return fresh;
    });
    if (ch.endpoint) return ch;
    if (!this.autopushStop) await this.startAutopushListener();
    const channelId = ch.channelId;
    const endpoint = await new Promise<string | null>((resolve) => {
      const waiters = this.autopushEndpointWaiters.get(channelId) ?? new Set();
      const finish = (result: string | null) => {
        clearTimeout(timer);
        waiters.delete(finish);
        if (!waiters.size) this.autopushEndpointWaiters.delete(channelId);
        resolve(result);
      };
      const timer = setTimeout(() => {
        this.resolveRegisteredPeerChannels();
        finish(null);
      }, 8_000);
      waiters.add(finish);
      this.autopushEndpointWaiters.set(channelId, waiters);
      this.resolveRegisteredPeerChannels();
      this.pushOwner.wakeOwner();
      void this.registerMissingPeerChannels().catch(() => undefined);
    });
    if (!endpoint) throw Error('refused ERR_NO_PUSH_CHANNEL: Autopush did not register the peer channel');
    return {...ch, endpoint};
  }

  private resolveRegisteredPeerChannels() {
    if (!this.autopushEndpointWaiters.size) return;
    for (const channel of Object.values(this.readPeerChannels())) {
      if (!channel.endpoint) continue;
      for (const done of this.autopushEndpointWaiters.get(channel.channelId) ?? []) done(channel.endpoint);
    }
  }

  private async registerMissingPeerChannels() {
    if (!this.autopushConnected || !this.autopushLiveChannels) return;
    for (const [slot, ch] of Object.entries(this.readPeerChannels())) {
      if (ch.endpoint) continue;
      const peer = ch.peerPrismId ?? slot;
      if (!await this.host.isAuthorizedPeerKey?.(peer, peer) || (ch.room && !this.host.roomPushScope?.(ch.room.threadId, ch.room.epoch))) continue;
      this.autopushLiveChannels['peer:' + slot] = await this.liveChannelFor(ch);
      this.sendAutopushRegister(ch.channelId, ch.senderVapidPublicKey);
    }
  }

  getAutopushStatus(): { readonly connected: boolean; readonly hasChannel: boolean } {
    return {
      connected: this.autopushConnected,
      hasChannel: existsSync(this.autopushStatePath),
    };
  }

  async restoreEnrolledListener(): Promise<void> {
    if (this.disposed || !existsSync(this.autopushStatePath)) return;
    const channels = this.readPeerChannels();
    for (const [slot, channel] of Object.entries(channels)) {
      const peer = channel.peerPrismId ?? slot;
      if (channel.room && !this.host.roomPushScope?.(channel.room.threadId, channel.room.epoch)) continue;
      if (!channel.channelId || !channel.senderVapidPublicKey || !channel.uaJwk) continue;
      if (!await this.host.isAuthorizedPeerKey?.(peer, peer)) continue;
      if (!this.disposed) await this.startAutopushListener();
      return;
    }
  }

  async startAutopushListener(opts?: { readonly wsUrl?: string; readonly rotate?: boolean }) {
    if (this.disposed) return { connected: false, channelReady: false };
    if (this.startPending) return this.startPending;
    const generation = this.generation;
    const start = async () => {
      const owned = await this.pushOwner.acquire(() => {
        void this.restoreEnrolledListener().catch(e => console.error('Verdant push restore:', String(e)));
      });
      if (!owned || generation !== this.generation) {
        return { connected: false, channelReady: false, otherLocalOwner: !owned };
      }
      return this.connectOwnedAutopush(opts, generation);
    };
    const attempt = start();
    this.startPending = attempt;
    try { return await attempt; }
    finally { if (this.startPending === attempt) this.startPending = undefined; }
  }

  /**
   * Starts the in-process Mozilla Autopush WebSocket listener using Studio's `pushEngine.listen`
   * (45s `{}` keepalive pings, RFC 8291 decryption, idempotent CIDv1 inbox acceptance).
   */
  private async connectOwnedAutopush(opts: {
    readonly wsUrl?: string;
    readonly rotate?: boolean;
  } | undefined, generation: number): Promise<{ readonly connected: boolean; readonly channelReady: boolean; readonly uaid?: string }> {
    const wsUrl = opts?.wsUrl ?? 'wss://push.services.mozilla.com/';
    if (this.autopushStop && !opts?.rotate) {
      const st = await this.loadOrCreateAutopushState(false);
      return { connected: this.autopushConnected, channelReady: Boolean(st.endpoint), uaid: st.uaid };
    }
    this.stopOwnedConnection();

    await this.replayStoredDirectMessages();
    const stored = await this.loadOrCreateAutopushState(Boolean(opts?.rotate));
    const uaSk = await pushEngine.p256Private(stored.uaJwk);
    const uaPk = pushEngine.unb64u(stored.uaPkB64u);
    const auth = pushEngine.unb64u(stored.authB64u);
    const liveState: {
      uaid?: string;
      channels: Record<string, { id: string; ua: { sk: CryptoKey; pk: Uint8Array }; auth: Uint8Array }>;
    } = {
      ...(stored.uaid ? { uaid: stored.uaid } : {}),
      channels: {
        primary: { id: stored.channelId, ua: { sk: uaSk, pk: uaPk }, auth },
      },
    };
    const peerChannels = this.readPeerChannels();
    if (opts?.rotate && Object.keys(peerChannels).length > 0) {
      // A fresh UAID drops every channel: peer channels must be registered again and re-offered.
      for (const ch of Object.values(peerChannels)) delete ch.endpoint;
      this.writePeerChannels(peerChannels);
    }
    for (const [peer, ch] of Object.entries(peerChannels)) {
      liveState.channels[`peer:${peer}`] = await this.liveChannelFor(ch);
    }
    this.autopushLiveChannels = liveState.channels;

    const keys = await this.ensureDerivedPushKeys();
    const vapidPubB64u = pushEngine.b64u(keys.vapidPk);
    if (generation !== this.generation) return { connected: false, channelReady: false };

    return new Promise((resolve) => {
      let settled = false;
      const done = (res: { connected: boolean; channelReady: boolean; uaid?: string }) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };
      const timer = setTimeout(() => {
        done({ connected: this.autopushConnected, channelReady: Boolean(stored.endpoint), uaid: liveState.uaid });
      }, 6_000);

      let activeWs: WebSocket | null = null;
      const handle = pushEngine.listen({
        url: wsUrl,
        state: liveState,
        connect: (u: string) => {
          const ws = new WebSocket(u);
          activeWs = ws;
          this.autopushWs = ws;
          ws.addEventListener('message', (ev: MessageEvent) => {
            try {
              const j = JSON.parse(String(ev.data)) as {
                messageType?: string;
                channelID?: string;
                pushEndpoint?: string;
                status?: number;
              };
              if (j.messageType === 'register' && j.status === 200 && j.pushEndpoint && j.channelID !== stored.channelId) {
                const peers = this.readPeerChannels();
                const hit = Object.entries(peers).find(([, ch]) => ch.channelId === j.channelID);
                if (hit) {
                  hit[1].endpoint = j.pushEndpoint;
                  this.writePeerChannels(peers);
                }
                this.resolveRegisteredPeerChannels();
                this.pushOwner.wakeClients();
                return;
              }
              if (j.messageType === 'register' && j.status === 200 && j.pushEndpoint) {
                stored.endpoint = j.pushEndpoint;
                writeJsonAtomic(this.autopushStatePath, stored, 0o600);
                clearTimeout(timer);
                done({ connected: true, channelReady: true, uaid: stored.uaid });
              }
            } catch {
              // Ignore non-JSON frames
            }
          });
          return ws;
        },
        onHello: (msg: { uaid?: string }) => {
          this.autopushConnected = true;
          if (stored.uaid && msg.uaid && msg.uaid !== stored.uaid) {
            // The service issued a new UAID: every channel, peer channels included, must register again.
            stored.endpoint = undefined;
            const peers = this.readPeerChannels();
            for (const ch of Object.values(peers)) delete ch.endpoint;
            this.writePeerChannels(peers);
          }
          liveState.channels = this.autopushLiveChannels ?? liveState.channels;
          for (const ch of Object.values(this.readPeerChannels())) {
            if (!ch.endpoint && activeWs && activeWs.readyState === 1) {
              try {
                activeWs.send(JSON.stringify({ messageType: 'register', channelID: ch.channelId, key: ch.senderVapidPublicKey }));
              } catch {
                // Non-fatal: registered again on the next hello
              }
            }
          }
          if (msg.uaid) {
            stored.uaid = msg.uaid;
            writeJsonAtomic(this.autopushStatePath, stored, 0o600);
          }
          if (!stored.endpoint && activeWs && activeWs.readyState === 1) {
            try {
              activeWs.send(
                JSON.stringify({
                  messageType: 'register',
                  channelID: stored.channelId,
                  key: vapidPubB64u,
                }),
              );
            } catch {
              // Non-fatal
            }
          } else {
            clearTimeout(timer);
            done({ connected: true, channelReady: Boolean(stored.endpoint), uaid: stored.uaid });
          }
        },
        onBlock: async ({block, channel}: {block: Uint8Array; channel: string}) => {
          const entry = Object.values(this.readPeerChannels()).find(ch => ch.channelId === channel);
          if (!entry && channel !== stored.channelId) return;
          if (entry?.room && (!this.host.roomPushScope?.(entry.room.threadId, entry.room.epoch) ||
              !await this.host.isAuthorizedPeerKey?.(entry.peerPrismId!, entry.peerPrismId!))) return;
          await this.receivePushBlock(block);
        },
      }) as { stop: () => void };

      this.autopushStop = () => {
        clearTimeout(timer);
        this.autopushConnected = false;
        try {
          handle.stop();
        } catch {
          // Ignore stop errors
        }
      };
    });
  }

  stopAutopushListener(): void {
    this.generation++;
    this.stopOwnedConnection();
    this.pushOwner.close();
  }

  private stopOwnedConnection(): void {
    if (this.autopushStop) {
      this.autopushStop();
      this.autopushStop = null;
    }
    this.autopushConnected = false;
    this.autopushWs = null;
  }

  /**
   * Produces a fresh HPKE-sealed `verdant/hpke-push-offer/1` for this node's Autopush channel
   * addressed to `peer`'s advertised HPKE public key — NEVER disclosing endpoint/keys in clear.
   */
  async createSealedOfferForPeer(params: {
    readonly peer: string;
    readonly peerHpkePublicKey?: string;
    /** The sending peer's VAPID public key; the offer then names a channel only that sender can push to. */
    readonly senderVapidPublicKey?: string;
  }, scope?: RoomPushScope, renewal?: string): Promise<{
    readonly schema: 'verdant/hpke-push-offer/1';
    readonly suite: 'DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305';
    readonly forPeer: string;
    readonly enc: string;
    readonly ct: string;
  }> {
    const id = await this.host.getIdentity();
    const pkB64u = params.peerHpkePublicKey ?? this.readPeerProfiles()[params.peer]?.hpkePublicKey;
    if (!pkB64u) {
      throw new Error(`refused ERR_UNKNOWN_PEER_KEY: no HPKE public key held for ${params.peer}`);
    }
    const senderVapid =
      params.senderVapidPublicKey ?? this.readPeerProfiles()[params.peer]?.vapidPublicKey ?? undefined;
    let channel: { endpoint?: string; uaPkB64u: string; authB64u: string };
    if (senderVapid) {
      channel = await this.ensurePeerChannel(params.peer, senderVapid, scope, renewal);
    } else {
      channel = await this.loadOrCreateAutopushState(false);
    }
    if (!channel.endpoint) {
      throw new Error('refused ERR_NO_PUSH_CHANNEL: start verdant_push_listen first to obtain a channel');
    }
    const offerPayload = pushEngine.utf8(
      JSON.stringify({
        endpoint: channel.endpoint,
        keys: { p256dh: channel.uaPkB64u, auth: channel.authB64u },
        signedBy: id.prismId,
      }),
    );
    const { enc, ct } = await pushEngine.sealOffer(pushEngine.unb64u(pkB64u), offerPayload);
    return {
      schema: 'verdant/hpke-push-offer/1',
      suite: 'DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305',
      forPeer: params.peer,
      enc: pushEngine.b64u(enc),
      ct: pushEngine.b64u(ct),
    };
  }

  // -------------------------------------------------------------------------
  // In-Process Background `studioGate` Queue Executor
  // -------------------------------------------------------------------------

  launchBackgroundQueueExecutor(job: EnqueuedForgeJob): void {
    const runnerScript = join(this.host.cwd, 'scripts', 'run-studio-queue-ipns.ts');
    if (process.env.VERDANT_FORGE_AUTO_EXECUTE === '0') return;
    const jobJsonPathEarly = join(this.forgeJobsDir, `${job.jobId}.json`);
    // A job that cannot run is refused with a typed error the self-healing loop can see, never dropped.
    const refuse = (code: string, detail: string) => {
      try {
        const cur = existsSync(jobJsonPathEarly) ? JSON.parse(readFileSync(jobJsonPathEarly, 'utf8')) : job;
        writeJsonAtomic(jobJsonPathEarly, { ...cur, status: 'refused', stage: 'preflight', error: code, diagnostics: [`${code}: ${detail}`], updatedAt: new Date().toISOString() });
      } catch {
        // status write is best effort; the refusal is also logged
      }
      console.error(`forge job ${job.jobId} refused ${code}: ${detail}`);
    };
    if (!existsSync(runnerScript)) {
      refuse('ERR_FORGE_RUNNER_MISSING', `${runnerScript} not found`);
      return;
    }
    const installedWasm = join(this.host.cwd, '.verdant', 'forge', 'verdant-vcs.wasm');
    const custodyWasm = join(this.authoritiesDir, `${VERDANT_VCS_WASM_SHA256}.bin`);
    let wasmPath: string | null = null;
    if (existsSync(installedWasm)) wasmPath = installedWasm;
    else if (existsSync(custodyWasm) && sha256HexNode(readFileSync(custodyWasm)) === VERDANT_VCS_WASM_SHA256) wasmPath = custodyWasm;
    if (!wasmPath) {
      refuse('ERR_VCS_WASM_MISSING', `no verdant-vcs.wasm installed and none in authority custody at sha256 ${VERDANT_VCS_WASM_SHA256}`);
      return;
    }
    void this.host.getIdentity().then(
      (id) => this.runQueueJob(job, runnerScript, wasmPath!, `Verdant helper <${id.prismId}>`),
      (err) => refuse('ERR_IDENTITY_UNAVAILABLE', err instanceof Error ? err.message : String(err)),
    );
  }

  private runQueueJob(job: EnqueuedForgeJob, runnerScript: string, wasmPath: string, author: string): void {
    const workDir = join(this.forgeJobsDir, `${job.jobId}-work`);
    mkdirSync(workDir, { recursive: true });
    copyFileSync(job.stepsPath, join(workDir, `${job.jobLabel}.json`));

    const jobJsonPath = join(this.forgeJobsDir, `${job.jobId}.json`);
    const updateJob = (patch: Record<string, unknown>) => {
      try {
        const cur = existsSync(jobJsonPath) ? JSON.parse(readFileSync(jobJsonPath, 'utf8')) : job;
        writeJsonAtomic(jobJsonPath, { ...cur, ...patch, updatedAt: new Date().toISOString() });
      } catch {
        // Non-fatal job status update
      }
    };

    updateJob({ status: 'running', stage: 'vcs-open' });
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        runnerScript,
        `--queue-dir=${workDir}`,
        `--start-kappa=${job.startCapsuleKappa}`,
        `--jobs=${job.jobLabel}`,
      ],
      {
        cwd: this.host.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, VERDANT_ROOT: this.host.cwd, VERDANT_AUTHOR: author, VERDANT_VCS_WASM: wasmPath },
      },
    );

    const stderrChunks: string[] = [];
    child.stdout?.on('data', (buf: Buffer) => {
      const line = buf.toString('utf8');
      for (const stage of ['vcs-open', 'check', 'prove', 'build', 'contract', 'commit', 'shard']) {
        if (line.includes(stage)) updateJob({ stage });
      }
    });
    child.stderr?.on('data', (buf: Buffer) => {
      stderrChunks.push(buf.toString('utf8').slice(0, 512));
    });
    child.on('close', (code) => {
      const resultsPath = join(workDir, 'queue-1-results.json');
      if (code === 0 && existsSync(resultsPath)) {
        try {
          const parsed = JSON.parse(readFileSync(resultsPath, 'utf8')) as {
            ok?: boolean;
            finalCommit?: string;
            finalCapsuleKappa?: string;
            jobs?: Array<{
              ok?: boolean;
              commit?: string;
              capsuleKappa?: string;
              changedFiles?: string[];
              gateResult?: { passed?: boolean; report?: { build?: { diagnostics?: string[] } } };
            }>;
          };
          const first = parsed.jobs?.[0];
          const passed = Boolean(parsed.ok && first?.ok);
          const compact = this.saveForgeReceipt({
            schema: 'verdant/forge-receipt/1',
            jobId: job.jobId,
            jobLabel: job.jobLabel,
            commit: parsed.finalCommit ?? first?.commit,
            capsuleKappa: parsed.finalCapsuleKappa ?? first?.capsuleKappa,
            changedFiles: first?.changedFiles ?? [],
            gate: {
              passed,
              diagnostics: first?.gateResult?.report?.build?.diagnostics ?? [],
            },
          });
          updateJob({
            status: passed ? 'passed' : 'refused',
            stage: 'done',
            receipt: compact,
          });
          if (job.pushReceiptToPeer) {
            const bytes = new TextEncoder().encode(JSON.stringify(compact));
            void this.handlePushTool('verdant_push_send', {
              peer: job.pushReceiptToPeer,
              blockBase64url: pushEngine.b64u(bytes),
            }).catch(() => {});
          }
          return;
        } catch {
          // Fall through to error status
        }
      }
      updateJob({
        status: 'refused',
        stage: 'done',
        gate: { passed: false, diagnostics: [stderrChunks.join('').trim() || `executor exited ${code}`] },
      });
    });
  }

  dispose(): void {
    this.disposed = true;
    this.stopAutopushListener();
  }
}
