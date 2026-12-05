#!/usr/bin/env node
/**
 * Verdant Browserless MCP Server (`scripts/verdant-mcp-server.ts`)
 *
 * Zero-dependency MCP JSON-RPC 2.0 stdio server built on Node 22 built-ins so the agent
 * operates purely through MCP (never launching or grabbing the user's browser):
 *   1. GitHub Identity Stream (`github:<login>`): uses the local authenticated `gh` CLI to
 *      discover and synchronize Prism IDs via a private authenticated discovery Gist
 *      (`verdant-identity-stream.json`) + Stitch sealed relay (`https://ntfy.sh`) — zero
 *      manual WebRTC SDP copy-paste.
 *   2. Universal Threads: Self (1-party), Dyadic (1:1), and Multi-party (3+, RFC 9420 MLS
 *      epoch) threads across H2H, H2M, and M2M with the 5 typed events (`message`,
 *      `decision`, `proposal`, `approval`, `frame-update`).
 *   3. Mechanical `advance` Closure: signed maintainer `approval` events automatically run
 *      verify -> admit -> shard (`STCH2_RS` 4-of-8) -> keyless `VE-85` KernelCatalog ->
 *      strict `VE-86` `verdant/catalog-pin/1` -> `VE-88` signed pin -> `frame-update` emit.
 *   4. Full W3C OTLP/JSONL telemetry to `.verdant/mcp/telemetry.jsonl`.
 */

import { NativeOutbox } from './verdant-native-outbox';
import { CHANGED_ROOM, roomReplyBinding } from './verdant-room-chat-binding';
import {
  DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL,
  IPNS_READ_VIA_HOST,
  clearGatewayCooldown,
  evaluateGatewayMailboxDecision,
  evaluateGatewaySendDecision,
  getGatewayCooldownRemainingMs,
  ipnsHeadReadUrl,
  ipnsRecordReadUrl,
  isGatewayRateLimited,
  markGatewayRateLimited,
  normalizeTransportRouteUrl,
  qualifyReleaseIpnsWriters,
  resolveBootstrapIpnsWriteRoutes,
  selectEligibleIpnsWriters,
  TransportFailureError,
  type GatewayMailboxDecision,
  type SignedTransportRoute,
  type TransportFailureDetail,
} from '../src/engine/verdantGatewayRegistry';
import { publishIpnsRecordDelegated } from '../src/engine/verdantOpenTransport';
import { prismIdMatchesP256KeySync } from '../src/engine/verdantAccessControl';

function isSafeThreadId(threadId: unknown): threadId is string {
  if (typeof threadId !== 'string') return false;
  const clean = threadId.trim();
  if (!clean || clean !== threadId) return false;
  if (clean.includes('..') || clean.startsWith('.')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(clean);
}

function assertSafeThreadId(threadId: unknown): string {
  if (!isSafeThreadId(threadId)) {
    throw new Error(`refused ERR_INVALID_THREAD_ID: unsafe threadId "${String(threadId)}"`);
  }
  return threadId;
}
import {
  RELEASE_STEWARD_KEYS,
  MAX_INLINE_ENVELOPE_BYTES,
  prepareV2OnlyPartsSigned,
  readVerifiedParts,
  resolveRelayPayload,
  type IpnsPrevLocator,
  type MailboxCheckpoint,
  type MailboxHeadReservation,
  type MailboxReservationStore,
  type SerializedSignedDependency,
} from '../src/engine/verdantIpnsMailbox';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { ObserverStreamBus } from '../src/engine/observerStreamBus';
import {
  localPushUrl,
  openPairedEvent,
  pairedThread,
  postPairedChat,
  sendAlongsidePairedChat,
  type PairedPushRoute,
} from '../src/engine/verdantPairedChatPush';
import { VerdantHoloHost } from '../src/host/verdantHoloHost';
import {
  CATALOG_PIN_SPEC,
  KERNEL_PIN_SPEC,
  checkCatalogPin,
  createKernelCatalog,
  createPrismIdentity,
  createSelfVerifiedKernelRecord,
  parseCatalogPin,
  parseKernelPin,
  recoverStch2KofN,
  sha256Hex,
  shardStch2KofN,
  signHostedPin,
  type CatalogPin,
  type PrismInstanceIdentity,
  type SignedPinRecord,
  type VerdantHistoryPinV2,
} from '../src/engine/stitchKernelCustody';
import { blake3Digest, canonicalJson } from '../src/engine/studioGeneratorCatalog';
import {
  p256KeyThumbprint,
  threadRecordRefusal,
  verifyStitchThreadEvent,
  verifyStitchEventSignature,
} from '../src/engine/verdantStitchSync';
import {
  HELPER_AUTHORIZATION_SCHEMA,
  HELPER_REVOCATION_SCHEMA,
  verifyHelperAuthorization,
  verifyHelperRevocation,
  type SignedHelperAuthorization,
  type SignedHelperRevocation,
} from '../src/engine/verdantHelperOnboarding';
import {
  createSignedEnvelopeV2,
  keyOrderConflict,
  verifyEnvelopeV2,
  type VerdantEnvelopeV2,
} from '../src/engine/verdantEnvelopeV2';
import {
  createSignedIpnsV2Record,
  decodeIdentityCidV1,
  encodeIdentityCidV1,
  verifyAndDecodeIpnsV2Record,
} from '../src/engine/verdantOpenTransport';
import {
  ForgeProposalAssembler,
  VerdantDiskForge,
  type ForgePutSpec,
} from './verdant-forge-bridge';
import {
  ENCRYPTED_CHAT_SCHEMA,
  SUBSTRATE_PROFILE_SCHEMA,
  type SealedChatEnvelopePayload,
  type SubstrateProfileRecord,
} from '../src/engine/verdantEncryptedChat';
import {
  DIRECT_PUSH_BLOCK_SCHEMA,
  MemoryDirectRecipientClaimStore,
  sha256HexBytes,
  type DirectClaimEvaluationFacts,
  type DirectRecipientClaimState,
  type DirectRecipientClaimStore,
  type SignedDirectDeliveryReceipt,
} from '../src/engine/verdantPushClient';
import { createHash } from 'node:crypto';
import { createReadStream, readSync, watch, type FSWatcher } from 'node:fs';
import { createInterface } from 'node:readline';
import {
  STUDIO_CUTOVER_TOOLS,
  STUDIO_FORGE_HAS_COMMITS_TOOL,
  STUDIO_PUSH_TOOLS,
  VerdantMcpStudioAdapter,
  writeJsonAtomic,
} from './verdant-mcp-studio-adapter';
import { exchangeRoomPush, roomControl, roomPushKeyDigest, type RoomControl } from './verdant-native-room-push';
import { isEntryModule } from './entry-module';
import { parseReleaseDigest, uiReleaseDigestOf, verifyOwnerGrant } from './verdant-mcp-release';
import { finalTargetStates, RELEASE_RECEIPTS_SCHEMA } from './release-ledger';
import { IngressBudget } from '../src/engine/verdantObserverOps';
import {
  REQUIRED_RELEASE_GATES,
  SPACE_AGREEMENT_SCHEMA,
  SPACE_GATE_RECEIPT_SCHEMA,
  SPACE_PROMOTION_SCHEMA,
  SPACE_PROPOSAL_SCHEMA,
  SPACE_REVISION_SCHEMA,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
  SPACE_WITHDRAWAL_SCHEMA,
  SPACE_COMMENT_SCHEMA,
  foldSpaceProposals,
} from '../src/engine/verdantSpaceProposals';
import {
  isStewardGovernanceEvent,
  foldStewardship,
  mayAct,
  signedByKeys,
  stewardsOf,
  type StewardshipState,
} from '../src/engine/verdantStewardship';

/** The steward context whose 'maintain' grant authorizes gated Studio-lane writes to main. */
const STUDIO_STEWARD_CONTEXT = 'verdant-studio';

/** Thread payloads waiting for a participant's key, kept on this node instead of sent in the clear. */
const HELD_SENDS_FILE = 'held-sends.jsonl';
const DURABLE_OUTBOX_FILE = 'durable-outbox.json';

export interface McpOutboxReceipt {
  readonly at: string;
  readonly via: string;
}

export interface McpDurableOutboxEntry {
  readonly outboxId: string;
  readonly idempotencyKey: string;
  readonly threadId: string;
  readonly senderPrismId: string;
  readonly inner: Readonly<Record<string, unknown>>;
  readonly originalAudience: readonly string[];
  readonly intendedRecipients: readonly string[];
  readonly sealedChat: unknown | null;
  readonly waitingForKeys: readonly string[];
  readonly receipts: Readonly<Record<string, McpOutboxReceipt>>;
  readonly pendingRecipients: readonly string[];
  readonly publicationState: 'pending' | 'unknown' | 'committed';
  readonly committedSeq?: number;
  readonly committedWriterUrl?: string;
  readonly envelopeId?: string;
  readonly envelopeDigest?: string;
  readonly preparedPrevField?: Readonly<Record<string, unknown>>;
  readonly preparedDependencies?: ReadonlyArray<{
    readonly ipnsName: string;
    readonly recordBase64: string;
    readonly role: 'prev' | 'part';
  }>;
  readonly preparedRecordBase64?: string;
  readonly preparedEnvelopeJson?: string;
  readonly needsReview: boolean;
  readonly lastFailure?: TransportFailureDetail;
  readonly at: string;
}

export const IDENTITY_STREAM_SPEC = 'verdant/identity-stream/1';

const MCP_IN_PROCESS_LOCKS = new Map<string, Promise<unknown>>();
const MCP_ACTIVE_TURNS = new Map<string, { promise: Promise<void>; resolve: () => void }>();

function safeMailboxFileKey(mailboxId: string): string {
  return mailboxId.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Durable linearizable per-signing-mailbox reservation, fencing, and checkpoint store
 * for Native MCP workers/restarts sharing a `dataDir` (`NS-9`).
 */
export class NativeFileMailboxReservationStore implements MailboxReservationStore {
  private readonly locksDir: string;
  private readonly reservationsDir: string;
  private readonly checkpointsDir: string;
  private readonly fencesDir: string;
  private readonly headFilePath: string;
  private readonly rootKey: string;

  constructor(private readonly dataDir: string) {
    this.rootKey = resolve(dataDir);
    this.locksDir = join(dataDir, 'mailbox-locks');
    this.reservationsDir = join(dataDir, 'mailbox-reservations');
    this.checkpointsDir = join(dataDir, 'mailbox-checkpoints');
    this.fencesDir = join(dataDir, 'mailbox-fences');
    this.headFilePath = join(dataDir, 'ipns-mailbox-head.json');
  }

  private turnKey(mailboxId: string): string {
    return `${this.rootKey}:${mailboxId}`;
  }

  private fencePath(mailboxId: string): string {
    return join(this.fencesDir, `${safeMailboxFileKey(mailboxId)}.json`);
  }

  private reservationPath(mailboxId: string): string {
    return join(this.reservationsDir, `${safeMailboxFileKey(mailboxId)}.json`);
  }

  private checkpointPath(mailboxId: string): string {
    return join(this.checkpointsDir, `${safeMailboxFileKey(mailboxId)}.json`);
  }

  private lockPath(mailboxId: string): string {
    return join(this.locksDir, `${safeMailboxFileKey(mailboxId)}.lock`);
  }

  private readHighestFence(mailboxId: string): number {
    const p = this.fencePath(mailboxId);
    if (!existsSync(p)) return 0;
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as { highestFenceToken?: number };
      return typeof parsed.highestFenceToken === 'number' && Number.isFinite(parsed.highestFenceToken)
        ? parsed.highestFenceToken
        : 0;
    } catch {
      return 0;
    }
  }

  private writeHighestFence(mailboxId: string, fenceToken: number): void {
    mkdirSync(this.fencesDir, { recursive: true });
    writeJsonAtomic(this.fencePath(mailboxId), {
      mailboxId,
      highestFenceToken: fenceToken,
    });
  }

  private nextFenceToken(mailboxId: string): number {
    const next = this.readHighestFence(mailboxId) + 1;
    this.writeHighestFence(mailboxId, next);
    return next;
  }

  async runLocked<T>(mailboxId: string, fn: () => Promise<T>): Promise<T> {
    const key = this.turnKey(mailboxId);
    const prev = MCP_IN_PROCESS_LOCKS.get(key) ?? Promise.resolve();
    const runWithFsLock = async (): Promise<T> => {
      mkdirSync(this.locksDir, { recursive: true });
      const lp = this.lockPath(mailboxId);
      const deadline = Date.now() + 10_000;
      let acquiredFd: number | null = null;
      while (acquiredFd === null) {
        try {
          acquiredFd = openSync(lp, 'wx', 0o600);
          writeFileSync(acquiredFd, JSON.stringify({ pid: process.pid, at: Date.now() }));
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (code !== 'EEXIST') throw err;
          try {
            const st = statSync(lp);
            if (Date.now() - st.mtimeMs > 30_000) {
              rmSync(lp, { force: true });
              continue;
            }
          } catch {
            continue;
          }
          if (Date.now() > deadline) {
            throw new Error(`refused ERR_MAILBOX_LOCK_TIMEOUT: timed out acquiring lock for ${mailboxId}`);
          }
          await new Promise((r) => setTimeout(r, 8));
        }
      }
      try {
        return await fn();
      } finally {
        try {
          closeSync(acquiredFd);
        } catch {
          // Ignore close error
        }
        try {
          unlinkSync(lp);
        } catch {
          // Ignore unlink error
        }
      }
    };

    const nextRun = prev.then(runWithFsLock, runWithFsLock);
    const tail = nextRun.then(
      () => undefined,
      () => undefined,
    );
    MCP_IN_PROCESS_LOCKS.set(key, tail);
    try {
      return await nextRun;
    } finally {
      if (MCP_IN_PROCESS_LOCKS.get(key) === tail) {
        MCP_IN_PROCESS_LOCKS.delete(key);
      }
    }
  }

  async loadReservation(mailboxId: string): Promise<MailboxHeadReservation | null> {
    const p = this.reservationPath(mailboxId);
    if (!existsSync(p)) return null;
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as MailboxHeadReservation;
      return parsed?.schema === 'verdant/mailbox-head-reservation/1' ? parsed : null;
    } catch {
      return null;
    }
  }

  async saveReservation(
    reservation: MailboxHeadReservation,
    opts?: { readonly expectedFenceToken?: number },
  ): Promise<MailboxHeadReservation> {
    const existing = await this.loadReservation(reservation.mailboxId);
    if (
      opts?.expectedFenceToken !== undefined &&
      existing &&
      existing.fenceToken !== opts.expectedFenceToken
    ) {
      throw new Error(
        `refused ERR_STALE_FENCE_TOKEN: expected fence ${opts.expectedFenceToken}, active fence ${existing.fenceToken}`,
      );
    }
    const maxKnownFence = this.readHighestFence(reservation.mailboxId);
    if (opts?.expectedFenceToken !== undefined && opts.expectedFenceToken < maxKnownFence) {
      throw new Error(
        `refused ERR_STALE_FENCE_TOKEN: fence ${opts.expectedFenceToken} superseded by ${maxKnownFence}`,
      );
    }
    if (reservation.fenceToken > maxKnownFence) {
      this.writeHighestFence(reservation.mailboxId, reservation.fenceToken);
    }
    mkdirSync(this.reservationsDir, { recursive: true });
    const next: MailboxHeadReservation = { ...reservation, updatedAt: new Date().toISOString() };
    writeJsonAtomic(this.reservationPath(reservation.mailboxId), next);
    return next;
  }

  async acquireReservation(params: {
    readonly mailboxId: string;
    readonly eventId: string;
    readonly writerId: string;
    readonly threadId?: string;
    readonly originalAudience?: readonly string[];
    readonly destinationKeyId?: string;
  }): Promise<{
    readonly status: 'acquired' | 'resumed' | 'other-reserved';
    readonly reservation: MailboxHeadReservation;
  }> {
    return this.runLocked(params.mailboxId, async () => {
      const existing = await this.loadReservation(params.mailboxId);
      if (existing) {
        if (existing.eventId !== params.eventId) {
          return { status: 'other-reserved', reservation: existing };
        }
        return { status: 'resumed', reservation: existing };
      }
      const cp = await this.loadCheckpoint(params.mailboxId);
      const fenceToken = this.nextFenceToken(params.mailboxId);
      const created: MailboxHeadReservation = {
        schema: 'verdant/mailbox-head-reservation/1',
        mailboxId: params.mailboxId,
        reservationId: `rsv-${fenceToken}-${params.eventId.slice(0, 16)}`,
        fenceToken,
        writerId: params.writerId,
        eventId: params.eventId,
        ...(params.threadId ? { threadId: params.threadId } : {}),
        ...(params.originalAudience ? { originalAudience: [...params.originalAudience] } : {}),
        ...(params.destinationKeyId ? { destinationKeyId: params.destinationKeyId } : {}),
        verifiedParentSeq: cp?.sequence ?? 0,
        ...(cp?.envelopeId ? { verifiedParentEnvelopeId: cp.envelopeId } : {}),
        ...(cp?.digest ? { verifiedParentEnvelopeDigest: cp.digest } : {}),
        ...(cp?.envelopeJson ? { verifiedParentEnvelopeJson: cp.envelopeJson } : {}),
        nextSequence: (cp?.sequence ?? 0) + 1,
        state: 'reserved',
        outcomeUnknown: false,
        updatedAt: new Date().toISOString(),
      };
      await this.saveReservation(created);
      return { status: 'acquired', reservation: created };
    });
  }

  async fenceReservation(params: {
    readonly mailboxId: string;
    readonly eventId: string;
    readonly writerId: string;
    readonly expectedFenceToken: number;
  }): Promise<MailboxHeadReservation> {
    return this.runLocked(params.mailboxId, async () => {
      const existing = await this.loadReservation(params.mailboxId);
      if (!existing) {
        throw new Error(`refused ERR_RESERVATION_MISSING: no active reservation for ${params.mailboxId}`);
      }
      if (existing.eventId !== params.eventId) {
        throw new Error(`refused ERR_OTHER_EVENT_RESERVED: mailbox reserved by ${existing.eventId}`);
      }
      if (existing.fenceToken !== params.expectedFenceToken) {
        throw new Error(
          `refused ERR_STALE_FENCE_TOKEN: expected fence ${params.expectedFenceToken}, active fence ${existing.fenceToken}`,
        );
      }
      const nextFence = this.nextFenceToken(params.mailboxId);
      const fenced: MailboxHeadReservation = {
        ...existing,
        fenceToken: nextFence,
        writerId: params.writerId,
        candidateRecordBase64: undefined,
        signedDependencies: undefined,
        prev: undefined,
        envelopeId: undefined,
        envelopeDigest: undefined,
        envelopeJson: undefined,
        outcomeUnknown: false,
        state: 'reserved',
        updatedAt: new Date().toISOString(),
      };
      return this.saveReservation(fenced);
    });
  }

  async commitCheckpointAndRelease(params: {
    readonly mailboxId: string;
    readonly reservationId: string;
    readonly fenceToken: number;
    readonly sequence: number;
    readonly envelopeId: string;
    readonly digest: string;
    readonly envelopeJson: string;
  }): Promise<MailboxCheckpoint> {
    return this.runLocked(params.mailboxId, async () => {
      const existing = await this.loadReservation(params.mailboxId);
      if (!existing || existing.reservationId !== params.reservationId) {
        throw new Error(`refused ERR_RESERVATION_MISMATCH: cannot commit released or foreign reservation`);
      }
      if (existing.fenceToken !== params.fenceToken) {
        throw new Error(
          `refused ERR_STALE_FENCE_TOKEN: expected fence ${params.fenceToken}, active fence ${existing.fenceToken}`,
        );
      }
      const prevCp = await this.loadCheckpoint(params.mailboxId);
      const nextCp: MailboxCheckpoint = {
        schema: 'verdant/mailbox-checkpoint/1',
        mailboxId: params.mailboxId,
        sequence: Math.max(prevCp?.sequence ?? 0, params.sequence),
        fenceToken: params.fenceToken,
        envelopeId: params.envelopeId,
        digest: params.digest,
        envelopeJson: params.envelopeJson,
        updatedAt: new Date().toISOString(),
      };
      await this.saveCheckpoint(nextCp);
      rmSync(this.reservationPath(params.mailboxId), { force: true });
      return nextCp;
    });
  }

  async loadCheckpoint(mailboxId: string): Promise<MailboxCheckpoint | null> {
    const p = this.checkpointPath(mailboxId);
    let cp: MailboxCheckpoint | null = null;
    if (existsSync(p)) {
      try {
        const parsed = JSON.parse(readFileSync(p, 'utf8')) as MailboxCheckpoint;
        if (parsed?.schema === 'verdant/mailbox-checkpoint/1') cp = parsed;
      } catch {
        cp = null;
      }
    }
    if (existsSync(this.headFilePath)) {
      try {
        const h = JSON.parse(readFileSync(this.headFilePath, 'utf8')) as {
          ipnsName?: string;
          sequence?: number;
          envelopeId?: string;
          digest?: string;
          envelopeJson?: string;
        };
        if (
          h.ipnsName === mailboxId &&
          typeof h.sequence === 'number' &&
          h.sequence > (cp?.sequence ?? 0) &&
          h.envelopeId &&
          h.digest &&
          h.envelopeJson
        ) {
          cp = {
            schema: 'verdant/mailbox-checkpoint/1',
            mailboxId,
            sequence: h.sequence,
            fenceToken: cp?.fenceToken ?? 0,
            envelopeId: h.envelopeId,
            digest: h.digest,
            envelopeJson: h.envelopeJson,
            updatedAt: new Date().toISOString(),
          };
        }
      } catch {
        // Ignore corrupt head file
      }
    }
    return cp;
  }

  async saveCheckpoint(checkpoint: MailboxCheckpoint): Promise<void> {
    mkdirSync(this.checkpointsDir, { recursive: true });
    const prev = await this.loadCheckpoint(checkpoint.mailboxId);
    if (prev && prev.sequence > checkpoint.sequence) return;
    writeJsonAtomic(this.checkpointPath(checkpoint.mailboxId), checkpoint);
    mkdirSync(this.dataDir, { recursive: true });
    writeJsonAtomic(this.headFilePath, {
      ipnsName: checkpoint.mailboxId,
      sequence: checkpoint.sequence,
      envelopeId: checkpoint.envelopeId,
      digest: checkpoint.digest,
      envelopeJson: checkpoint.envelopeJson,
    });
  }

  async waitForActiveTurn(mailboxId: string): Promise<boolean> {
    const active = MCP_ACTIVE_TURNS.get(this.turnKey(mailboxId));
    if (!active) return false;
    await active.promise;
    return true;
  }

  beginActiveTurn(mailboxId: string): () => void {
    const key = this.turnKey(mailboxId);
    let resolveFn = () => {};
    const promise = new Promise<void>((res) => {
      resolveFn = res;
    });
    const entry = { promise, resolve: resolveFn };
    MCP_ACTIVE_TURNS.set(key, entry);
    return () => {
      if (MCP_ACTIVE_TURNS.get(key) === entry) {
        MCP_ACTIVE_TURNS.delete(key);
      }
      resolveFn();
    };
  }
}

const MCP_DIRECT_CLAIM_LOCKS = new Map<string, Promise<unknown>>();

/**
 * Durable linearizable per-`(eventId, recipientPrismId)` fenced direct claim store
 * for Native MCP workers/restarts sharing a `dataDir` (`NS` direct-amendment).
 */
export class NativeFileDirectRecipientClaimStore extends MemoryDirectRecipientClaimStore {
  private readonly claimsDir: string;
  private readonly rootKey: string;

  constructor(dataDir: string) {
    super();
    this.rootKey = resolve(dataDir);
    this.claimsDir = join(dataDir, 'direct-claims');
  }

  private fileStem(eventId: string, recipientPrismId: string): string {
    return createHash('sha256').update(`${eventId}::${recipientPrismId}`).digest('hex').slice(0, 32);
  }

  override async runClaimLocked<T>(eventId: string, recipientPrismId: string, fn: () => Promise<T>): Promise<T> {
    const stem = this.fileStem(eventId, recipientPrismId);
    const lockKey = `${this.rootKey}:${stem}`;
    const prev = MCP_DIRECT_CLAIM_LOCKS.get(lockKey) ?? Promise.resolve();
    const runWithLock = async (): Promise<T> => {
      mkdirSync(this.claimsDir, { recursive: true });
      const lp = join(this.claimsDir, `${stem}.lock`);
      const deadline = Date.now() + 10_000;
      let acquiredFd: number | null = null;
      while (acquiredFd === null) {
        try {
          acquiredFd = openSync(lp, 'wx', 0o600);
          writeFileSync(acquiredFd, JSON.stringify({ pid: process.pid, at: Date.now() }));
        } catch (err) {
          const code = (err as { code?: string }).code;
          if (code !== 'EEXIST') throw err;
          try {
            const st = statSync(lp);
            if (Date.now() - st.mtimeMs > 30_000) {
              rmSync(lp, { force: true });
              continue;
            }
          } catch {
            continue;
          }
          if (Date.now() > deadline) {
            throw new Error(`refused ERR_DIRECT_LOCK_TIMEOUT: timed out acquiring direct lock`);
          }
          await new Promise((r) => setTimeout(r, 8));
        }
      }
      try {
        return await fn();
      } finally {
        try {
          closeSync(acquiredFd);
        } catch {
          // Ignore close error
        }
        try {
          unlinkSync(lp);
        } catch {
          // Ignore unlink error
        }
      }
    };
    const nextRun = prev.then(runWithLock, runWithLock);
    const tail = nextRun.then(
      () => undefined,
      () => undefined,
    );
    MCP_DIRECT_CLAIM_LOCKS.set(lockKey, tail);
    try {
      return await nextRun;
    } finally {
      if (MCP_DIRECT_CLAIM_LOCKS.get(lockKey) === tail) {
        MCP_DIRECT_CLAIM_LOCKS.delete(lockKey);
      }
    }
  }

  override async loadClaim(eventId: string, recipientPrismId: string): Promise<DirectRecipientClaimState | null> {
    return this.readClaim(eventId, recipientPrismId);
  }

  readClaim(eventId: string, recipientPrismId: string): DirectRecipientClaimState | null {
    const p = join(this.claimsDir, `${this.fileStem(eventId, recipientPrismId)}.json`);
    if (!existsSync(p)) return null;
    try {
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as DirectRecipientClaimState;
      return parsed?.schema === 'verdant/direct-claim/1' ? parsed : null;
    } catch {
      return null;
    }
  }

  override async saveClaim(state: DirectRecipientClaimState): Promise<void> {
    mkdirSync(this.claimsDir, { recursive: true });
    writeJsonAtomic(join(this.claimsDir, `${this.fileStem(state.eventId, state.recipientPrismId)}.json`), state);
  }
}
export const IDENTITY_STREAM_FILENAME = 'verdant-identity-stream.json';
export const IDENTITY_STREAM_GIST_DESC =
  'Verdant GitHub Identity Stream — Prism ID Sync & Stitch Rendezvous';
export const STITCH_RELAY_URL = 'https://ntfy.sh';

export type ThreadCardinality = 'self' | 'dyadic' | 'multi-party';
export type ActorKind = 'human' | 'agent';
export type ThreadEventKind = 'message' | 'decision' | 'proposal' | 'approval' | 'frame-update';

export interface IdentityStreamDeviceRecord {
  readonly prismId: string;
  readonly role: ActorKind;
  readonly label: string;
  readonly deviceId: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly stitchRelay: string;
  readonly syncTopic: string;
  readonly rendezvousTopic: string;
  readonly updatedAt: string;
  readonly signatureHex: string;
}

export interface IdentityStreamDocument {
  readonly spec: typeof IDENTITY_STREAM_SPEC;
  readonly stream: 'github';
  readonly handle: string;
  readonly githubUserId: number;
  readonly syncTopic: string;
  readonly rendezvousTopic: string;
  readonly stitchRelay: string;
  readonly devices: readonly IdentityStreamDeviceRecord[];
  readonly updatedAt: string;
}

export interface ThreadParticipant {
  readonly prismId: string;
  readonly kind: ActorKind;
  readonly label?: string;
  readonly githubHandle?: string;
}

export interface UniversalThreadRecord {
  readonly schema: 'verdant/universal-thread/1';
  readonly id: string;
  readonly title: string;
  readonly cardinality: ThreadCardinality;
  readonly mlsEpoch: number;
  readonly participants: readonly ThreadParticipant[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface UniversalThreadEvent {
  readonly schema: 'verdant/thread-event/1';
  readonly id: string;
  readonly threadId: string;
  readonly kind: ThreadEventKind;
  readonly at: string;
  readonly senderPrismId: string;
  readonly senderKind: ActorKind;
  readonly mlsEpoch: number;
  readonly body: string;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly digest: string;
  readonly signatureHex: string;
  readonly publicKeyJwk: JsonWebKey;
}

export interface GitHubIdentityBridge {
  getUser(): Promise<{ readonly login: string; readonly id: number; readonly name?: string }>;
  findStreamGist(): Promise<{ readonly gistId: string; readonly content: string } | null>;
  createStreamGist(content: string): Promise<{ readonly gistId: string }>;
  updateStreamGist(gistId: string, content: string): Promise<void>;
}

export interface StitchRelayBridge {
  publish(topic: string, payload: unknown): Promise<void>;
  poll(topic: string, since?: string): Promise<readonly { readonly id: string; readonly data: unknown }[]>;
}

export interface VerdantMcpRuntimeOptions {
  readonly cwd?: string;
  readonly dataDir?: string;
  readonly custodyDir?: string;
  readonly holoPath?: string;
  readonly githubBridge?: GitHubIdentityBridge;
  readonly relayBridge?: StitchRelayBridge;
  /** Optional open-protocol 443 mailbox (`verdant-open-peer`) running beside `ntfy.sh`. */
  readonly openMailboxUrl?: string;
  readonly delegatedRoutingUrl?: string;
  readonly delegatedRoutingUrls?: readonly string[];
  readonly writeRoutes?: readonly (string | SignedTransportRoute)[];
  readonly fetchImpl?: typeof fetch;
  readonly nowMsFn?: () => number;
  readonly putMaxAttempts?: number;
  readonly directPeerDeliver?: (params: {
    readonly epoch?: number;
    readonly recipientPrismId: string;
    readonly threadId: string;
    readonly idempotencyKey: string;
    readonly sealedEnvelope: { readonly type: typeof ENCRYPTED_CHAT_SCHEMA; readonly sealedChat: unknown };
    readonly originalAudience: readonly string[];
  }) => Promise<{
    readonly delivered: boolean;
    readonly transportAccepted?: boolean;
    readonly status?: number;
    readonly via?: string;
    readonly receiptAt?: string;
    readonly signedReceipt?: SignedDirectDeliveryReceipt;
  }>;
  readonly directClaimStore?: DirectRecipientClaimStore;
  readonly requireSignedDirectReceipts?: boolean;
  readonly followedMailboxes?: readonly string[];
  readonly ingressBudget?: IngressBudget;
  /** Identities whose signed grants authorize releases (default: the owner anchor). */
  readonly owners?: ReadonlyArray<{ readonly role?: string; readonly prismId?: string; readonly publicKeyXY: readonly [string, string] }>;
  readonly subscriptionPollIntervalMs?: number;
  readonly maxRetainedThreadEvents?: number;
  /** Optional runner override for gated UI publish (used in unit tests without spawning mirror-publish). */
  readonly uiPublishRunner?: (cliArgs: readonly string[]) => string;
}

export function verifyCandidateManifestAndMediaInventory(params: {
  readonly revisionDigest: string;
  readonly body: Readonly<Record<string, unknown>> | null;
  readonly expectedVersion?: string;
  readonly expectedCommit?: string;
  readonly expectedMcpSha256?: string | null;
}): { readonly ok: true } | { readonly ok: false; readonly code: string; readonly reason: string } {
  const body = params.body;
  if (!body) return { ok: true };

  // NS-1: Release model writer qualification (`ERR_SINGLE_HOST_DEPENDENCY` when < 2 independent IPNS writers).
  const candidateManifest = body.candidateManifest && typeof body.candidateManifest === 'object'
    ? (body.candidateManifest as { readonly transportRoutes?: unknown })
    : undefined;
  const candidateRoutesRaw =
    (Array.isArray(body.transportRoutes)
      ? body.transportRoutes
      : candidateManifest && Array.isArray(candidateManifest.transportRoutes)
        ? candidateManifest.transportRoutes
        : null) as readonly SignedTransportRoute[] | null;
  if (candidateRoutesRaw) {
    const minWriters =
      typeof body.minIndependentWriters === 'number' && Number.isFinite(body.minIndependentWriters)
        ? body.minIndependentWriters
        : 2;
    const qualification = qualifyReleaseIpnsWriters(candidateRoutesRaw, {
      minIndependentWriters: minWriters,
    });
    if (!qualification.ok) {
      return {
        ok: false,
        code: 'ERR_SINGLE_HOST_DEPENDENCY',
        reason: qualification.reason ?? 'refused ERR_SINGLE_HOST_DEPENDENCY',
      };
    }
  }

  return { ok: true };
}

export type McpLogLevel =
  | 'debug'
  | 'info'
  | 'notice'
  | 'warning'
  | 'error'
  | 'critical'
  | 'alert'
  | 'emergency';

export interface McpJsonRpcNotification {
  readonly jsonrpc: '2.0';
  readonly method: string;
  readonly params: Record<string, unknown>;
}

export interface McpAlertEntry {
  readonly seq: number;
  readonly at: string;
  readonly kind: 'resource-updated' | 'resource-list-changed' | 'security-refusal' | 'log';
  readonly uri?: string;
  readonly level?: McpLogLevel;
  readonly logger?: string;
  readonly data?: Record<string, unknown>;
}

const MCP_LOG_SEVERITY: Readonly<Record<McpLogLevel, number>> = {
  debug: 0,
  info: 1,
  notice: 2,
  warning: 3,
  error: 4,
  critical: 5,
  alert: 6,
  emergency: 7,
};

const DEFAULT_DELEGATED_ROUTING_URL = DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL;
/**
 * Hosts read IPNS records under their own `?via=verdant-mcp` cache entry and also send the browser origin, so no
 * copy they cause the routing CDN to store can lack `Access-Control-Allow-Origin` for VerdantUI tabs.
 */
const VERDANT_UI_ORIGIN = 'https://afflom.github.io';
// No person's mailbox is followed by default: a node follows mailboxes it is given and those of
// the participants of threads it is a member of (from their signed profiles).
const DEFAULT_FOLLOWED_IPNS_MAILBOXES: readonly string[] = [];

const te = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function signBytesEcdsa(identity: PrismInstanceIdentity, payload: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || !identity.privateKeyJwk) {
    throw new Error('refused: WebCrypto SubtleCrypto or private key unavailable');
  }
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

function createGhCliBridge(): GitHubIdentityBridge {
  const ghJson = (args: readonly string[], stdin?: string): unknown => {
    const out = execFileSync('gh', args, {
      encoding: 'utf8',
      input: stdin,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15_000,
    });
    return out.trim() ? JSON.parse(out) : null;
  };

  return {
    async getUser() {
      const u = ghJson(['api', 'user']) as { login: string; id: number; name?: string };
      if (!u?.login) throw new Error('refused: gh CLI is not authenticated with GitHub');
      return { login: u.login, id: u.id, name: u.name };
    },
    async findStreamGist() {
      const gists = (ghJson(['api', 'gists?per_page=100']) ?? []) as Array<{
        id: string;
        files?: Record<string, { filename?: string }>;
      }>;
      const match = gists.find((g) => g.files && Object.prototype.hasOwnProperty.call(g.files, IDENTITY_STREAM_FILENAME));
      if (!match) return null;
      const full = ghJson(['api', `gists/${match.id}`]) as {
        id: string;
        files?: Record<string, { content?: string }>;
      };
      const content = full?.files?.[IDENTITY_STREAM_FILENAME]?.content ?? '';
      return { gistId: full.id, content };
    },
    async createStreamGist(content: string) {
      const body = JSON.stringify({
        description: IDENTITY_STREAM_GIST_DESC,
        public: false,
        files: { [IDENTITY_STREAM_FILENAME]: { content } },
      });
      const created = ghJson(['api', 'gists', '--method', 'POST', '--input', '-'], body) as { id: string };
      return { gistId: created.id };
    },
    async updateStreamGist(gistId: string, content: string) {
      const body = JSON.stringify({
        description: IDENTITY_STREAM_GIST_DESC,
        files: { [IDENTITY_STREAM_FILENAME]: { content } },
      });
      ghJson(['api', `gists/${gistId}`, '--method', 'PATCH', '--input', '-'], body);
    },
  };
}

function createNtfyStitchRelayBridge(baseUrl = STITCH_RELAY_URL): StitchRelayBridge {
  return {
    async publish(topic, payload) {
      const res = await fetch(`${baseUrl}/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(`refused: Stitch relay publish HTTP ${res.status}`);
      }
    },
    async poll(topic, since = 'all') {
      const url = `${baseUrl}/${encodeURIComponent(topic)}/json?poll=1&since=${encodeURIComponent(since)}`;
      const res = await fetch(url, { headers: { Accept: 'application/x-ndjson' } });
      if (!res.ok) return [];
      const text = await res.text();
      const items: Array<{ id: string; data: unknown }> = [];
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const rec = JSON.parse(trimmed) as { id?: string; event?: string; message?: string };
          if (rec.event !== 'message' || !rec.message) continue;
          const parsed = JSON.parse(rec.message) as unknown;
          items.push({ id: rec.id ?? `ntfy-${items.length}`, data: parsed });
        } catch {
          // Ignore non-JSON relay control frames
        }
      }
      return items;
    },
  };
}

export function createOpenMailboxRelayBridge(
  openMailboxUrl: string,
  getIdentity: () => Promise<PrismInstanceIdentity>,
): StitchRelayBridge {
  const base = openMailboxUrl.replace(/\/+$/, '');
  const seenNonces = new Set<string>();
  let lastSeq = 0;

  return {
    async publish(topic, payload) {
      const id = await getIdentity();
      const envelope = await createSignedEnvelopeV2(id, {
        destinationKeyId: topic,
        payloadKind: 'thread-event',
        deliveryClass: 'persistent',
        payload: { relayPayload: payload },
      });
      const res = await fetch(`${base}/mailbox/envelope`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(envelope),
      });
      if (!res.ok) {
        throw new Error(`refused: open mailbox publish HTTP ${res.status}`);
      }
    },
    async poll(topic, since) {
      const seqParam = since && /^\d+$/.test(since) ? Number(since) : lastSeq;
      const url = `${base}/mailbox/${encodeURIComponent(topic)}?since=${seqParam}`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        records?: Array<{ seq?: number; cid?: string; envelope?: VerdantEnvelopeV2 }>;
      };
      const items: Array<{ id: string; data: unknown }> = [];
      for (const rec of data.records ?? []) {
        if (typeof rec.seq === 'number' && rec.seq > lastSeq) lastSeq = rec.seq;
        if (!rec.envelope) continue;
        const verdict = await verifyEnvelopeV2(rec.envelope, { seenNonces });
        if (!verdict.ok) continue;
        const relayPayload = (verdict.envelope.payload as { relayPayload?: unknown })?.relayPayload;
        if (relayPayload !== undefined) {
          items.push({ id: rec.cid ?? `om-${rec.seq ?? items.length}`, data: relayPayload });
        }
      }
      return items;
    },
  };
}

export function createDualStitchRelayBridge(bridges: readonly StitchRelayBridge[]): StitchRelayBridge {
  return {
    async publish(topic, payload) {
      const settled = await Promise.allSettled(bridges.map((b) => b.publish(topic, payload)));
      if (!settled.some((r) => r.status === 'fulfilled')) {
        const firstErr = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
        throw firstErr?.reason ?? new Error('refused: all relay bridges failed to publish');
      }
    },
    async poll(topic, since) {
      const lists = await Promise.all(bridges.map((b) => b.poll(topic, since).catch(() => [])));
      const seen = new Set<string>();
      const merged: Array<{ id: string; data: unknown }> = [];
      for (const list of lists) {
        for (const item of list) {
          const eventId =
            (item.data as { event?: { id?: string } } | null)?.event?.id ?? item.id;
          if (seen.has(eventId)) continue;
          seen.add(eventId);
          merged.push(item);
        }
      }
      return merged;
    },
  };
}

export const VERDANT_MCP_TOOLS = [
  {
    name: 'verdant_identity_sync',
    description:
      'Synchronize this MCP agent Prism ID with your browser Prism ID over your authenticated GitHub Identity Stream (private discovery gist + sealed Stitch topic, zero manual copy-paste).',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Optional human-readable label for this agent device' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_thread_list',
    description:
      'List all Universal Threads (self, dyadic 1:1, and multi-party 3+ RFC 9420 MLS threads across H2H, H2M, M2M).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'verdant_thread_create',
    description:
      'Create a Universal Thread (self, dyadic, or multi-party) across human and/or agent Prism IDs and announce it on the synced Stitch relay.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1 },
        cardinality: { type: 'string', enum: ['self', 'dyadic', 'multi-party'] },
        participants: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              prismId: { type: 'string' },
              kind: { type: 'string', enum: ['human', 'agent'] },
              label: { type: 'string' },
              githubHandle: { type: 'string' },
            },
            required: ['prismId', 'kind'],
          },
        },
      },
      required: ['title', 'cardinality'],
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_space_proposal',
    description:
      'Work on a VerdantUI Space proposal: create (names its context and refiners), revise (extends the latest revision), agree (signs one exact revision digest), gate-receipt (records passing/failing verification gate receipt for a revision), promote (after every refiner agreed), sign (steward signature on a promoted revision), withdraw (proposer only) or comment (a message in the proposal discussion, from text). Use qualification to inspect authenticated release evidence without creating an event.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'revise', 'agree', 'gate-receipt', 'qualification', 'promote', 'sign', 'withdraw', 'comment'] },
        text: { type: 'string', description: 'The comment, for action comment.' },
        revisionDigest: { type: 'string', description: 'For action comment or gate-receipt: the digest of the revision.' },
        signingRequestId: { type: 'string', minLength: 1, description: 'For a release signature, the request ID shown to the steward.' },
        humanSigningSubject: {
          type: 'object', additionalProperties: false,
          properties: {
            viewerPrismId: { type: 'string' }, runId: { type: 'string' },
            candidateCommit: { type: 'string' }, candidateTree: { type: 'string' },
          },
          required: ['viewerPrismId', 'runId', 'candidateCommit', 'candidateTree'],
        },
        threadId: { type: 'string', minLength: 1 },
        proposalId: { type: 'string', minLength: 1 },
        context: { type: 'string' },
        refiners: { type: 'array', items: { type: 'string' } },
        requiredGates: { type: 'array', items: { type: 'string' } },
        gate: { type: 'string' },
        ok: { type: 'boolean' },
        ms: { type: 'number' },
        reason: { type: 'string' },
        gates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              gate: { type: 'string' },
              name: { type: 'string' },
              ok: { type: 'boolean' },
              ms: { type: 'number' },
              reason: { type: 'string' },
            },
          },
        },
        title: { type: 'string' },
        summary: { type: 'string' },
        body: { type: 'object' },
      },
      required: ['action', 'threadId', 'proposalId'],
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_thread_send',
    description:
      'Append a signed typed event (message, decision, proposal, approval, frame-update) to a Universal Thread and push it over the Stitch relay in real time.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', minLength: 1 },
        kind: { type: 'string', enum: ['message', 'decision', 'proposal', 'approval', 'frame-update'] },
        body: { type: 'string', minLength: 1 },
        data: { type: 'object' },
        expectedRoomBinding: { type: 'string', pattern: '^[a-f0-9]{64}$', description: 'Require the exact room epoch and audience seen when generating this message.' },
      },
      required: ['threadId', 'kind', 'body'],
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_thread_poll',
    description:
      'Sync peer mailboxes and read one bounded page of compact thread event summaries (default limit 20, max 50, <= 8 KB, never offloads) plus mechanical advance status. Give threadId with at most one cursor (sinceEventId, afterIso, or beforeEventId), or omit threadId to list synced threads.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'Optional thread ID to read a bounded event page for' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
        sinceEventId: { type: 'string' },
        afterIso: { type: 'string', format: 'date-time' },
        beforeEventId: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_advance',
    description:
      'Run the deterministic fixed-point advance closure (next -> verify -> admit -> STCH2_RS shard -> VE-85 keyless kernel -> VE-86 catalog pin -> VE-88 signed pin -> emit frame-update) over all approved proposals.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'Optional thread ID to advance' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_custody_status',
    description:
      'Inspect local STCH2_RS custody shards, VE-85 keyless kernel lineage, and strict VE-86 verdant/catalog-pin/1 status (paginated and strictly <= 8 KB so it never offloads).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
        offset: { type: 'integer', minimum: 0, default: 0 },
        query: { type: 'string', description: 'Optional substring filter on capsule name or kappa' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_studio_propose',
    description:
      'Stage a Verdant Studio proposal (record-decision, propose-encoding, or Verdant Prism update) into a thread with its BLAKE3 digest and structured 6-field approval context (summary, changes, why, ifDeclined, reversible, requestedBy).',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', minLength: 1 },
        operation: {
          type: 'string',
          enum: ['record-decision', 'propose-encoding', 'stage-bindings', 'prism-update'],
        },
        title: { type: 'string', minLength: 1 },
        citation: { type: 'string', minLength: 1 },
        payload: { type: 'object' },
        summary: { type: 'string', description: '1-sentence plain summary of what is being approved' },
        changes: { type: 'string', description: 'What changes and where (branch/main, files, constructs)' },
        why: { type: 'string', description: 'Why this is needed, with exact quote or standard' },
        ifDeclined: { type: 'string', description: 'What happens if the maintainer declines' },
        reversible: {
          oneOf: [{ type: 'boolean' }, { type: 'string' }],
          description: 'Whether and how the change can be undone',
        },
        requestedBy: { type: 'string', description: 'Human-readable requester name/identity' },
      },
      required: ['threadId', 'operation', 'title', 'citation', 'payload'],
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_contact_invite',
    description:
      'Create a signed Address Book invite link for this node (JSContact card with its public key and mailbox), so a person can follow it again even if their device lost its profile. Carries no thread or channel access.',
    inputSchema: {
      type: 'object',
      properties: { note: { type: 'string', maxLength: 160 }, ttlHours: { type: 'number', minimum: 1, maximum: 720 } },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_forge_inspect',
    description:
      'Inspect the Verdant Engine frame pin held in local parity-verified custody (VE-85 keyless kernel kappa) and the local custody inventory. Reads no gateway.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'verdant_forge_tree',
    description:
      'List paths and head commit of a peer-held Verdant Git history capsule (e.g. stitch://verdant/studio 36349e19…) via verdant-vcs.wasm.',
    inputSchema: {
      type: 'object',
      properties: {
        capsuleKappa: { type: 'string', minLength: 64, maxLength: 64 },
        branch: { type: 'string', description: 'Branch ref or commit SHA (default refs/heads/main)' },
        prefix: { type: 'string', description: 'Optional path prefix filter' },
      },
      required: ['capsuleKappa'],
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_forge_read',
    description:
      'Read a file (with SHA-256 and optional line slice) from a peer-held Verdant Git history capsule via verdant-vcs.wasm.',
    inputSchema: {
      type: 'object',
      properties: {
        capsuleKappa: { type: 'string', minLength: 64, maxLength: 64 },
        branch: { type: 'string', description: 'Branch ref or commit SHA (default refs/heads/main)' },
        path: { type: 'string', minLength: 1 },
        encoding: { type: 'string', enum: ['utf8', 'base64'] },
        startLine: { type: 'integer', minimum: 1 },
        endLine: { type: 'integer', minimum: 1 },
      },
      required: ['capsuleKappa', 'path'],
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_forge_write',
    description:
      'Perform a Studio-gated branching write (non-main refs/heads/<agent>/… only) against a peer-held capsule via verdant-vcs.wasm + studioGate (raised V8 stack), saving new shards into local custody and optionally posting a frame-update pin.',
    inputSchema: {
      type: 'object',
      properties: {
        capsuleKappa: { type: 'string', minLength: 64, maxLength: 64 },
        branch: { type: 'string', minLength: 1 },
        from: { type: 'string' },
        puts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', minLength: 1 },
              sha256: { type: 'string' },
              bytes: { type: 'string' },
              bytesBase64: { type: 'string' },
              fromCapsule: {
                type: 'object',
                properties: {
                  capsuleKappa: { type: 'string' },
                  branch: { type: 'string' },
                  path: { type: 'string' },
                },
                required: ['capsuleKappa', 'path'],
              },
            },
            required: ['path'],
          },
        },
        deletes: { type: 'array', items: { type: 'string' } },
        message: { type: 'string', minLength: 1 },
        author: { type: 'string' },
        time: { type: 'integer' },
        postFrameUpdateThreadId: { type: 'string' },
      },
      required: ['capsuleKappa', 'branch', 'message'],
      additionalProperties: false,
    },
  },
  ...STUDIO_PUSH_TOOLS,
  {
    name: 'verdant_room_push',
    description: 'Enable, disable, or inspect reciprocal encrypted Web Push for this room. Offers are exchanged as signed current-roster events. Subscribed MCP clients receive resource updates.',
    inputSchema: {type: 'object', additionalProperties: false, required: ['threadId','action'], properties: {
      threadId: {type: 'string'}, action: {enum: ['enable','disable','status']},
    }},
  },
  STUDIO_FORGE_HAS_COMMITS_TOOL,
  ...STUDIO_CUTOVER_TOOLS,
  {
    name: 'verdant_push_listen',
    description:
      'Start or inspect this node\'s in-process Mozilla Autopush WebSocket listener (45s keepalive, RFC 8291 decryption, idempotent CIDv1 inbox acceptance, and live encrypted chat ingestion).',
    inputSchema: {
      type: 'object',
      properties: {
        rotate: { type: 'boolean', description: 'Rotate to a fresh Autopush UAID and channel' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_push_offer',
    description:
      'Create an HPKE-sealed verdant/hpke-push-offer/1 for this node\'s active Autopush channel addressed to a peer\'s HPKE public key; never exposes endpoint or keys in clear.',
    inputSchema: {
      type: 'object',
      required: ['peer'],
      properties: {
        peer: { type: 'string', pattern: '^prism:[a-z0-9-]+$' },
        peerHpkePublicKey: { type: 'string' },
        senderVapidPublicKey: {
          type: 'string',
          description:
            "The peer's VAPID public key (base64url, uncompressed P-256). The offer then names a channel registered with that key, the only key Autopush accepts pushes from on it (RFC 8292). Defaults to the vapidPublicKey in the peer's substrate profile.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_forge_job_status',
    description:
      'Inspect the live stage, status, and compact receipt of a queued or running verdant_forge_run_queue job.',
    inputSchema: {
      type: 'object',
      required: ['jobId'],
      properties: {
        jobId: { type: 'string', minLength: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_history_migrate',
    description:
      'Archive verified plaintext bootstrapping threads into an encrypted STCH2_RS-sharded custody package sealed with HPKE and optionally publish a clean verdant/substrate-profile/1 IPNS head with no prev pointer.',
    inputSchema: {
      type: 'object',
      properties: {
        publishCleanProfile: { type: 'boolean', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_ui_release_propose',
    description:
      'RETIRED (refused with ERR_DEPRECATED_USE_STEWARD_SIGNATURE): releases are initiated in a Space proposal and triggered by a promoted verdant-ui/space-proposal-signature/1 event passed to verdant_ui_publish.',
    inputSchema: {
      type: 'object',
      required: ['threadId', 'why'],
      properties: {
        threadId: { type: 'string', minLength: 1 },
        why: { type: 'string', minLength: 1, maxLength: 400 },
        ifDeclined: { type: 'string', maxLength: 300 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'verdant_ui_publish',
    description:
      'Gated MCP release publisher for VerdantUI: requires a promoted verdant-ui/space-proposal-signature/1 signatureEventId and complete matching in-Verdant gate receipts (refuses missing signature or missing/incomplete gate receipts with ERR_UNSIGNED_RELEASE; enforces idempotence on replayed signature with ERR_RELEASE_ALREADY_ISSUED).',
    inputSchema: {
      type: 'object',
      properties: {
        signatureEventId: { type: 'string', minLength: 1 },
        approvalEventId: { type: 'string', minLength: 1, description: 'Deprecated parameter; refused with ERR_UNSIGNED_RELEASE unless referencing a valid steward signature.' },
        stage: { type: 'string', enum: ['canary', 'production'], default: 'production' },
        includeGitHubMirror: { type: 'boolean', default: true },
        dryRun: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
] as const;

export class VerdantMcpRuntime {
  private pairedPush: { route: PairedPushRoute; active(): boolean; close(): Promise<void> } | null =
    null;

  async startPairedChatPush(
    threadId: string,
    port: string,
    browserOrigin = 'https://afflom.github.io',
    guestPrismIds: readonly string[] = process.env.VERDANT_CHAT_PUSH_GUESTS?.split(',').filter(Boolean) ?? [],
  ): Promise<void> {
    if (this.pairedPush) return;
    if (
      browserOrigin !== 'https://afflom.github.io' &&
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(browserOrigin)
    )
      throw new Error('Expected the hosted origin or a loopback development origin');
    const identity = await this.ensureInitialized();
    const readGrant = () =>
      JSON.parse(
        readFileSync(join(this.dataDir, 'helper-authorization.json'), 'utf8'),
      ) as SignedHelperAuthorization;
    const pending = JSON.parse(readFileSync(join(this.dataDir, 'pending-helper-join.json'), 'utf8'));
    const grant = readGrant();
    const checked = await verifyHelperAuthorization({
      authz: grant,
      expectedOwnerKey: pending.ownerPublicKeyJwk,
      expectedHelperPrismId: identity.prismId,
      revokedPrismIds: this.getRevokedHelperPrismIds(),
    });
    if (
      !checked.ok ||
      !grant.scopes.includes('chat') ||
      grant.inviteId !== pending.inviteId ||
      grant.ownerPrismId !== pending.ownerPrismId ||
      grant.helperPrismId !== pending.helperPrismId ||
      p256KeyThumbprint(grant.helperPublicKeyJwk) !== p256KeyThumbprint(identity.publicKeyJwk)
    )
      throw new Error('A matching signed helper chat grant is required');
    const route = { url: localPushUrl(port), threadId, grant, guestPrismIds };
    const active = () => {
      try {
        return (
          readGrant().digest === grant.digest &&
          !this.getRevokedHelperPrismIds().has(grant.helperPrismId) &&
          pairedThread(
            this.readThreads().find((t) => t.id === threadId),
            route,
          )
        );
      } catch {
        return false;
      }
    };
    if (!active()) throw new Error('Chat participants do not match the approved helper and selected guests');
    const { startPairedPushPeer } = await import('./verdant-paired-push-peer');
    const peer = await startPairedPushPeer({
      route,
      identity,
      directory: this.dataDir,
      active,
      browserOrigin,
      displayed: (eventId, at) => {
        this.emitResourceUpdated('verdant://thread/' + threadId, {
          delivery: 'displayed',
          eventId,
          at,
        });
      },
      acceptOwner: async (envelope) => {
        const event = await openPairedEvent(
          envelope,
          route,
          grant.ownerPrismId,
          this.readThread(threadId),
          (sealed) => this.getStudioAdapter().tryOpenEncryptedChat(sealed),
        );
        if (!active()) throw new Error('Chat authorization changed');
        this.appendThreadEvent(threadId, event);
      },
    });
    this.pairedPush = { route, active, close: peer.close };
  }

  async stopPairedChatPush(): Promise<void> {
    const peer = this.pairedPush;
    this.pairedPush = null;
    await peer?.close();
  }
  readonly cwd: string;
  readonly dataDir: string;
  readonly custodyDir: string;
  readonly threadsDir: string;
  readonly telemetryPath: string;
  private readonly identityPath: string;
  private readonly streamStatePath: string;
  private readonly kernelCatalogPath: string;
  private readonly github: GitHubIdentityBridge;
  private readonly relay: StitchRelayBridge;
  private readonly customRelayInjected: boolean;
  private readonly bus: ObserverStreamBus;
  private readonly holoHost: VerdantHoloHost;
  private readonly forgeProposalAssembler = new ForgeProposalAssembler();
  private diskForge: VerdantDiskForge | null = null;
  private studioAdapter: VerdantMcpStudioAdapter | null = null;
  private readonly processedForgeProposalsPath: string;
  private holoReady = false;
  private identity: PrismInstanceIdentity | null = null;
  private streamState: {
    gistId: string;
    doc: IdentityStreamDocument;
    lastPollId?: string;
  } | null = null;
  private readonly delegatedRoutingUrl: string;
  private readonly configuredWriteRoutes: readonly SignedTransportRoute[];
  private readonly fetchImpl: typeof fetch;
  private readonly nowMsFn: () => number;
  private readonly putMaxAttempts?: number;
  private readonly directPeerDeliver: NonNullable<VerdantMcpRuntimeOptions['directPeerDeliver']>;
  private readonly directClaimStore: DirectRecipientClaimStore;
  private readonly requireSignedDirectReceipts: boolean;
  private readonly activeOutboxClaims = new Set<string>();
  private readonly reservationStore: NativeFileMailboxReservationStore;
  private readonly writerId: string;
  private readonly owners: ReadonlyArray<{ readonly role?: string; readonly prismId?: string; readonly publicKeyXY: readonly [string, string] }>;
  private readonly followedMailboxes: Set<string>;
  /** Per-mailbox ingress budget (RFC 4732); a full first sync of a long chain fits within the burst. */
  private readonly ingressBudget: IngressBudget;
  private readonly subscriptionPollIntervalMs: number;
  private readonly maxRetainedThreadEvents: number;
  private readonly nativeOutbox: NativeOutbox;
  private recoveredSignedArchive: Promise<void> | null = null;
  private readonly uiPublishRunner?: (cliArgs: readonly string[]) => string;
  private readonly issuedReleasesPath: string;
  private readonly subscriptions = new Set<string>();
  private readonly subscriptionViewers = new Map<string, string>();
  private readonly notificationListeners = new Set<(notif: McpJsonRpcNotification) => void>();
  private readonly alertRing: McpAlertEntry[] = [];
  private readonly mailboxSeqCache = new Map<string, number>();
  private notificationSeq = 0;
  private minLogLevel: McpLogLevel = 'info';
  private subscriptionTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: VerdantMcpRuntimeOptions = {}) {
    this.cwd = resolve(options.cwd ?? process.cwd());
    this.dataDir = resolve(this.cwd, options.dataDir ?? '.verdant/mcp');
    this.nativeOutbox = new NativeOutbox(this.dataDir);
    this.reservationStore = new NativeFileMailboxReservationStore(this.dataDir);
    this.writerId = `mcp-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
    this.custodyDir = resolve(this.cwd, options.custodyDir ?? '.verdant/custody');
    this.threadsDir = join(this.dataDir, 'threads');
    this.telemetryPath = join(this.dataDir, 'telemetry.jsonl');
    this.identityPath = join(this.dataDir, 'identity.json');
    this.streamStatePath = join(this.dataDir, 'github-stream.json');
    this.kernelCatalogPath = join(this.dataDir, 'kernel-catalog.json');
    this.processedForgeProposalsPath = join(this.cwd, '.verdant', 'forge', 'processed-proposals.json');
    const firstConfiguredUrl = (() => {
      const rawRoutes = options.writeRoutes ?? options.delegatedRoutingUrls;
      const first = rawRoutes?.[0];
      if (!first) return undefined;
      return typeof first === 'string' ? first : first.url;
    })();
    this.delegatedRoutingUrl = (options.delegatedRoutingUrl ?? firstConfiguredUrl ?? DEFAULT_DELEGATED_ROUTING_URL).replace(/\/+$/, '');
    this.configuredWriteRoutes = (() => {
      const rawRoutes = options.writeRoutes ?? options.delegatedRoutingUrls;
      if (rawRoutes && rawRoutes.length > 0) {
        return rawRoutes.map((r, idx) =>
          typeof r === 'string'
            ? {
                id: `mcp-writer-${idx}`,
                url: normalizeTransportRouteUrl(r),
                kind: 'delegated-routing' as const,
                operations: ['ipns:read' as const, 'ipns:write' as const],
                failureDomain: (() => {
                  try {
                    return `host:${new URL(r).hostname.toLowerCase()}`;
                  } catch {
                    return normalizeTransportRouteUrl(r);
                  }
                })(),
                throttleScope: (() => {
                  try {
                    return `scope:${new URL(r).origin.toLowerCase()}`;
                  } catch {
                    return `scope:${normalizeTransportRouteUrl(r).toLowerCase()}`;
                  }
                })(),
                evidencedWrite: true,
                authorized: true,
                policyAllowed: true,
              }
            : { ...r, url: normalizeTransportRouteUrl(r.url) },
        );
      }
      if (options.delegatedRoutingUrl) {
        return [
          {
            id: 'mcp-explicit-writer',
            url: this.delegatedRoutingUrl,
            kind: 'delegated-routing' as const,
            operations: ['ipns:read' as const, 'ipns:write' as const],
            failureDomain: (() => {
              try {
                return `host:${new URL(this.delegatedRoutingUrl).hostname.toLowerCase()}`;
              } catch {
                return this.delegatedRoutingUrl;
              }
            })(),
            throttleScope: (() => {
              try {
                return `scope:${new URL(this.delegatedRoutingUrl).origin.toLowerCase()}`;
              } catch {
                return `scope:${this.delegatedRoutingUrl.toLowerCase()}`;
              }
            })(),
            evidencedWrite: true,
            authorized: true,
            policyAllowed: true,
          },
        ];
      }
      return resolveBootstrapIpnsWriteRoutes([this.delegatedRoutingUrl]);
    })();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.nowMsFn = options.nowMsFn ?? (() => Date.now());
    this.putMaxAttempts = options.putMaxAttempts;
    this.directClaimStore = options.directClaimStore ?? new NativeFileDirectRecipientClaimStore(this.dataDir);
    this.requireSignedDirectReceipts = Boolean(options.requireSignedDirectReceipts);
    this.directPeerDeliver =
      options.directPeerDeliver ??
      (async (req) => {
        try {
          const scope = this.roomPushScope(req.threadId, req.epoch);
          if (!this.getStudioAdapter().bindingFor(req.recipientPrismId, scope)) {
            return { delivered: false, transportAccepted: false, via: 'verdant-push' };
          }
          const blockBytes = new TextEncoder().encode(
            canonicalJson({
              schema: DIRECT_PUSH_BLOCK_SCHEMA,
              eventId: req.idempotencyKey,
              threadId: req.threadId,
              originalAudience: req.originalAudience,
              sealedEnvelope: req.sealedEnvelope,
            }),
          );
          const sendRes = (await this.getStudioAdapter().sendPushFile({
            peer: req.recipientPrismId,
            bytes: blockBytes,
            urgency: 'high',
          }, scope)) as { transport?: string; accepted?: number; blocks?: number; status?: number };
          const accepted = sendRes.transport === 'accepted' || (typeof sendRes.blocks === 'number' && sendRes.blocks > 0 && sendRes.accepted === sendRes.blocks);
          return {
            delivered: false,
            transportAccepted: accepted,
            ...(typeof sendRes.status === 'number' ? { status: sendRes.status } : {}),
            via: 'verdant-push',
          };
        } catch {
          return { delivered: false, transportAccepted: false, via: 'verdant-push' };
        }
      });
    this.owners =
      options.owners ??
      RELEASE_STEWARD_KEYS.map((k) => ({ role: k.role, publicKeyXY: k.publicKeyXY }));
    this.followedMailboxes = new Set(options.followedMailboxes ?? DEFAULT_FOLLOWED_IPNS_MAILBOXES);
    this.ingressBudget = options.ingressBudget ?? new IngressBudget(256 * 1024, 8 * 1024 * 1024, 10 * 60_000);
    const peersFile = join(this.dataDir, 'ipns-peers.json');
    if (existsSync(peersFile)) {
      try {
        const extra = JSON.parse(readFileSync(peersFile, 'utf8')) as
          | readonly string[]
          | { readonly peers?: readonly string[] };
        const list = Array.isArray(extra)
          ? extra
          : extra && typeof extra === 'object' && 'peers' in extra && Array.isArray(extra.peers)
            ? extra.peers
            : [];
        for (const name of list) {
          if (typeof name === 'string' && /^k51[a-z0-9]+$/i.test(name.trim())) {
            this.followedMailboxes.add(name.trim());
          }
        }
      } catch {
        // Ignore malformed optional peers file
      }
    }
    this.subscriptionPollIntervalMs = options.subscriptionPollIntervalMs ?? 0;
    this.maxRetainedThreadEvents = Math.max(1, options.maxRetainedThreadEvents ?? 1000);
    this.uiPublishRunner = options.uiPublishRunner;
    this.issuedReleasesPath = join(this.dataDir, 'issued-releases.json');
    this.github = options.githubBridge ?? createGhCliBridge();
    const openMailboxUrl = (options.openMailboxUrl ?? process.env.VERDANT_OPEN_MAILBOX_URL ?? '').trim();
    this.customRelayInjected = Boolean(options.relayBridge);
    if (options.relayBridge) {
      this.relay = options.relayBridge;
    } else if (openMailboxUrl) {
      this.relay = createDualStitchRelayBridge([
        createOpenMailboxRelayBridge(openMailboxUrl, () => this.ensureInitialized()),
        createNtfyStitchRelayBridge(),
      ]);
    } else {
      this.relay = createNtfyStitchRelayBridge();
    }
    this.bus = new ObserverStreamBus();
    this.holoHost = new VerdantHoloHost(this.bus);
    mkdirSync(this.threadsDir, { recursive: true });
    mkdirSync(this.custodyDir, { recursive: true });

    if (existsSync(this.streamStatePath)) {
      try {
        this.streamState = JSON.parse(readFileSync(this.streamStatePath, 'utf8'));
      } catch {
        this.streamState = null;
      }
    }

    const holoPath = options.holoPath ?? join(this.cwd, 'app/.prism/build/verdant-ui.holo');
    if (existsSync(holoPath)) {
      this.holoPathToLoad = holoPath;
    }
  }

  private holoPathToLoad: string | null = null;
  private initPromise: Promise<PrismInstanceIdentity> | null = null;

  async ensureInitialized(): Promise<PrismInstanceIdentity> {
    const id = await this.loadIdentity();
    this.recoveredSignedArchive ??= this.recoverSignedArchives(id).catch(error => {
      this.recoveredSignedArchive = null;
      throw error;
    });
    await this.recoveredSignedArchive;
    return id;
  }

  private async recoverSignedArchives(id: PrismInstanceIdentity): Promise<void> {
    for (const entry of this.nativeOutbox.pendingArchives()) {
      const event = entry.inner.event as UniversalThreadEvent;
      if (entry.senderPrismId !== id.prismId || !event || event.threadId !== entry.threadId ||
          event.publicKeyJwk?.x !== id.publicKeyJwk.x || event.publicKeyJwk?.y !== id.publicKeyJwk.y ||
          !(await verifyStitchEventSignature(event)).ok ||
          entry.idempotencyKey !== blake3Digest(canonicalJson({threadId:entry.threadId, inner:entry.inner}))) {
        throw Error('Invalid pending locally signed event');
      }
      this.archiveQueuedEvent(entry.idempotencyKey, event);
    }
  }

  private async loadIdentity(): Promise<PrismInstanceIdentity> {
    if (this.identity && (!this.holoPathToLoad || this.holoReady)) return this.identity;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        if (!this.holoReady && this.holoPathToLoad && existsSync(this.holoPathToLoad)) {
          await this.holoHost.loadFromBytes(new Uint8Array(readFileSync(this.holoPathToLoad)));
          this.holoReady = true;
        }
        // Bootstrap optional mailbox key from VERDANT_AGENT_MAILBOX_KEY env secret when file is absent
        const mbKeyPath = join(this.dataDir, 'ipns-mailbox-key.json');
        if (!existsSync(mbKeyPath) && process.env.VERDANT_AGENT_MAILBOX_KEY?.trim()) {
          try {
            const parsedMb = JSON.parse(process.env.VERDANT_AGENT_MAILBOX_KEY.trim()) as {
              ipnsName?: string;
              privateKeyJwk?: JsonWebKey;
            };
            if (parsedMb?.ipnsName?.startsWith('k51') && parsedMb.privateKeyJwk) {
              writeFileSync(mbKeyPath, `${JSON.stringify(parsedMb, null, 2)}\n`);
            }
          } catch {
            // Ignore malformed optional env secret
          }
        }
        if (!existsSync(this.identityPath) && process.env.VERDANT_AGENT_IDENTITY?.trim()) {
          try {
            const envId = JSON.parse(process.env.VERDANT_AGENT_IDENTITY.trim()) as PrismInstanceIdentity;
            if (envId?.prismId?.startsWith('prism:')) {
              writeFileSync(this.identityPath, `${JSON.stringify(envId, null, 2)}\n`);
              this.identity = envId;
              return envId;
            }
          } catch {
            // Fall through to normal identity creation
          }
        }
        if (existsSync(this.identityPath)) {
          const parsed = JSON.parse(readFileSync(this.identityPath, 'utf8')) as PrismInstanceIdentity;
          if (parsed?.prismId?.startsWith('prism:')) {
            this.identity = parsed;
            return parsed;
          }
        }
        const created = await createPrismIdentity({ slug: 'agent', carrier: 'local' });
        writeFileSync(this.identityPath, `${JSON.stringify(created, null, 2)}\n`);
        this.identity = created;
        return created;
      })();
    }
    return this.initPromise;
  }

  private flushOtlp(actorPrismId: string): void {
    try {
      const lines = this.bus.exportOtlpJsonLines({
        actorPrismId,
        instanceId: this.identity?.serviceInstanceId ?? 'verdant-mcp',
      });
      appendFileSync(this.telemetryPath, lines, 'utf8');
    } catch {
      // Non-fatal telemetry write
    }
  }

  private readThreads(): UniversalThreadRecord[] {
    if (!existsSync(this.threadsDir)) return [];
    return readdirSync(this.threadsDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(this.threadsDir, f), 'utf8')) as UniversalThreadRecord);
  }

  private threadJsonPath(threadId: string): string {
    return join(this.threadsDir, `${assertSafeThreadId(threadId)}.json`);
  }

  private threadEventsPath(threadId: string): string {
    return join(this.threadsDir, `${assertSafeThreadId(threadId)}.jsonl`);
  }

  private readThread(threadId: string): UniversalThreadRecord | null {
    const p = this.threadJsonPath(threadId);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord;
  }

  private readThreadEvents(threadId: string): UniversalThreadEvent[] {
    const p = this.threadEventsPath(threadId);
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l) as UniversalThreadEvent);
  }

  private isThreadMember(thread: UniversalThreadRecord, viewerPrismId?: string): boolean {
    if (!viewerPrismId) return true;
    return thread.participants.some((p) => p.prismId === viewerPrismId);
  }

  updateThreadParticipants(
    threadId: string,
    participants: readonly ThreadParticipant[],
  ): UniversalThreadRecord {
    const existing = this.readThread(threadId);
    if (!existing) {
      throw new Error(`refused: thread "${threadId}" not found`);
    }
    const updated: UniversalThreadRecord = {
      ...existing,
      mlsEpoch: existing.mlsEpoch + 1,
      participants: [...participants],
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(this.threadJsonPath(threadId), `${JSON.stringify(updated, null, 2)}\n`);
    return updated;
  }

  private preSignDriver?: InstalledPreSignDriver;
  private readonly preSignDirty = new Set<string>();
  private preSignScheduled = false;
  private preSignFreshWrites = 0;

  attachInstalledPreSignDriver(driver: InstalledPreSignDriver): void {
    if (this.preSignDriver === driver) return;
    if (this.preSignDriver) throw new Error('pre-sign driver already attached');
    this.preSignDriver = driver;
    driver.onWake((id) => this.wakePreSign(id));
    driver.onQualified((t, p, r) => this.issueQualifiedRequest(t, p, r));
    for (const thread of this.readThreads()) this.wakePreSign(thread.id);
  }

  private isPreSignDeclaration(ev: UniversalThreadEvent): boolean {
    const op = ev.data?.operation;
    return ev.kind === 'proposal' && (op === 'stage-bindings' || op === 'prism-update');
  }

  private retryPreSign(driver: InstalledPreSignDriver, threadId: string): void {
    try { driver.retry(threadId); }
    catch { console.error('Verdant pre-sign retry pending at the issuer'); }
  }

  private observePreSign(threadId: string, event: UniversalThreadEvent): void {
    const driver = this.preSignDriver;
    if (!driver) return;
    if (this.isPreSignDeclaration(event) && this.preSignFreshWrites < 16) {
      this.preSignFreshWrites++;
      void Promise.resolve().then(() => driver.offerFresh(threadId, event))
        .catch(() => this.retryPreSign(driver, threadId))
        .finally(() => { this.preSignFreshWrites--; this.wakePreSign(threadId); });
    }
    if (event.kind === 'proposal' || event.kind === 'approval' || event.kind === 'decision') {
      this.wakePreSign(threadId);
    }
  }

  private wakePreSign(threadId: string): void {
    if (!this.preSignDriver || !isSafeThreadId(threadId)) return;
    this.preSignDirty.add(threadId);
    if (this.preSignScheduled) return;
    this.preSignScheduled = true;
    setImmediate(() => { void this.pumpPreSign(); });
  }

  private async pumpPreSign(): Promise<void> {
    const threadId: string | undefined = this.preSignDirty.values().next().value;
    const driver = this.preSignDriver;
    try {
      if (threadId && driver) {
        this.preSignDirty.delete(threadId);
        const thread = this.readThread(threadId);
        if (thread) {
          let more = false;
          for (const lane of ['fresh', 'history'] as const) {
            const work = await driver.claim(threadId, lane, 4);
            for (const item of work) {
              try {
                const result = await this.reconcilePreSign(driver, thread, item.declaration);
                await driver.settle(item.token, result);
              } catch {
                await driver.settle(item.token, 'retry');
              }
            }
            if (work.length === 4) more = true;
          }
          this.queuePreSignPage(driver, threadId);
          if (more) this.preSignDirty.add(threadId);
        }
      }
    } catch {
      if (driver && threadId) this.retryPreSign(driver, threadId);
    } finally {
      this.preSignScheduled = false;
      const next: string | undefined = this.preSignDirty.values().next().value;
      if (next) this.wakePreSign(next);
    }
  }

  private readonly preSignScans = new Map<string, { file: string; recordStart: number; scanned: number }>();
  private readonly preSignPageQueue = new Set<string>();
  private readonly preSignPagesActive = new Set<string>();

  private queuePreSignPage(driver: InstalledPreSignDriver, threadId: string): void {
    this.preSignPageQueue.add(threadId);
    for (const id of this.preSignPageQueue) {
      if (this.preSignPagesActive.size >= 2) break;
      if (this.preSignPagesActive.has(id)) continue;
      this.preSignPageQueue.delete(id);
      this.preSignPagesActive.add(id);
      void this.pagePreSign(driver, id).then((more) => {
        if (more) this.wakePreSign(id);
      }).catch(() => this.retryPreSign(driver, id)).finally(() => {
        this.preSignPagesActive.delete(id);
        const next: string | undefined = this.preSignPageQueue.values().next().value;
        if (next) this.queuePreSignPage(driver, next);
      });
    }
  }

  private async pagePreSign(driver: InstalledPreSignDriver, threadId: string): Promise<boolean> {
    const before = await driver.cursor(threadId);
    const { open } = await import('node:fs/promises');
    const path = this.threadEventsPath(threadId);
    const handle = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!handle) return false;
    try {
      const stat = await handle.stat();
      const file = String(stat.dev) + '/' + String(stat.ino);
      const start = before?.file === file && before.offset <= stat.size ? before.offset : 0;
      const saved = this.preSignScans.get(threadId);
      let pos = saved?.file === file && saved.recordStart === start && saved.scanned <= stat.size ? saved.scanned : start;
      let recordStart = start;
      const limit = Math.min(stat.size, pos + 65536);
      const ranges: Array<[number, number]> = [];
      while (pos < limit && ranges.length < 32) {
        const chunk = Buffer.allocUnsafe(Math.min(16384, limit - pos));
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, pos);
        if (!bytesRead) break;
        const block = chunk.subarray(0, bytesRead);
        let index = 0;
        const base = pos;
        while (index < bytesRead && ranges.length < 32) {
          const newline = block.indexOf(10, index);
          if (newline < 0) { pos = base + bytesRead; break; }
          pos = base + newline + 1;
          ranges.push([recordStart, pos]);
          recordStart = pos;
          index = newline + 1;
        }
      }
      if (ranges.length) {
        const refs = await classifyPreSignRecords(path, file, threadId, ranges);
        if (!await driver.storePage(threadId, before, { file, offset: recordStart }, refs)) {
          this.retryPreSign(driver, threadId);
          return false;
        }
      }
      if (pos > recordStart) this.preSignScans.set(threadId, { file, recordStart, scanned: pos });
      else this.preSignScans.delete(threadId);
      // A trailing incomplete line stays in the log until the writer supplies its newline.
      return pos < stat.size || ranges.length > 0;
    } finally {
      await handle.close();
    }
  }

  private async reconcilePreSign(driver: InstalledPreSignDriver, thread: UniversalThreadRecord,
    declaration: UniversalThreadEvent): Promise<'admitted' | 'irrelevant' | 'retry'> {
    if (declaration.threadId !== thread.id || !this.isPreSignDeclaration(declaration)) return 'irrelevant';
    const data = declaration.data!;
    if (typeof data.title !== 'string' || typeof data.citation !== 'string' ||
        !data.payload || typeof data.payload !== 'object' || Array.isArray(data.payload)) return 'irrelevant';
    const digest = blake3Digest(canonicalJson({
      operation: data.operation, title: data.title, citation: data.citation, payload: data.payload,
    }));
    if (digest !== data.proposalDigest) return 'irrelevant';
    const binding = await driver.resolve(thread.id, declaration);
    if (binding === 'irrelevant') return 'irrelevant';
    if (!binding || binding.subject !== 'stitch://verdant/verdant-ui' || !binding.checkpoint ||
        ![binding.inputDigest, binding.audienceDigest, binding.occurrenceDigest].every(
          (id) => typeof id === 'string' && /^(?:(?:blake3|sha256):)?[0-9a-f]{64}$/.test(id)
        )) return 'retry';
    if (binding.effect !== (data.operation === 'prism-update' ? 'generate-space-card' : 'assess-product')) return 'retry';
    const verdict = await matchPreSignApproval(thread, binding.grantProposal, binding.approvalEvent, binding.approval);
    if (verdict !== 'matched') return 'retry';
    const key = blake3Digest(canonicalJson({
      threadId: thread.id, subject: binding.subject, effect: binding.effect, declaration: digest,
      inputs: binding.inputDigest, audience: binding.audienceDigest, occurrence: binding.occurrenceDigest,
    }));
    return driver.reserveOrRecover({
      key, threadId: thread.id, declarationId: declaration.id, declarationDigest: declaration.digest, binding,
    });
  }

  private releaseQualification(threadId: string | undefined, proposalId: string, revision: string): ReleaseQualification {
    const pending = { status: 'pending' as const, reason: 'awaiting an authenticated qualification run' };
    if (!threadId || !this.preSignDriver) return {status:'pending', reason:'Publisher MCP has no installed qualification controller. The executable registration, executor grant and independent assessor appointment cannot be resolved.'};
    const view = this.preSignDriver.qualification(threadId, proposalId, revision);
    if (!view || view.status !== 'passed') return view ?? pending;
    if (view.threadId !== threadId || view.proposalId !== proposalId || view.revisionDigest !== revision ||
        !view.runId || !view.candidateCommit || !view.candidateTree || !view.assessorBindingId ||
        !view.assessorBindingSha256 || !view.executableRegistrationId || !view.executorGrantId ||
        !view.requiredGates.length || new Set(view.requiredGates).size !== view.requiredGates.length) {
      return { status: 'refused', reason: 'qualification identity or gate inventory mismatch' };
    }
    const seen = new Set<string>();
    for (const r of view.results) {
      if (!r.ok || !r.gate || !r.eventId || !r.signer || seen.has(r.gate) || !view.requiredGates.includes(r.gate) ||
          r.context !== 'releases' || r.proposalId !== proposalId || r.revisionDigest !== revision ||
          r.runId !== view.runId || r.candidateCommit !== view.candidateCommit || r.candidateTree !== view.candidateTree ||
          r.assessorBindingId !== view.assessorBindingId || r.assessorBindingSha256 !== view.assessorBindingSha256 ||
          r.executableRegistrationId !== view.executableRegistrationId || r.executorGrantId !== view.executorGrantId) {
        return { status: 'refused', reason: 'qualified gate results disagree on their origin or scope' };
      }
      seen.add(r.gate);
    }
    return seen.size === view.requiredGates.length ? view : pending;
  }

  private verifyReleaseReceipt(threadId: string | undefined, r: ReleaseGateReceipt): ReleaseGateVerdict {
    if (r.context !== 'releases') return { ok: true };
    const run = this.releaseQualification(threadId, r.proposalId, r.revisionDigest);
    if (run.status !== 'passed') return { ok: false, code: 'QUALIFICATION_' + run.status.toUpperCase(), reason: run.reason };
    const ok = run.results.some((g) => g.eventId === r.eventId && g.signer === r.signer && g.at === r.at &&
      g.runId === r.runId && g.candidateCommit === r.candidateCommit && g.candidateTree === r.candidateTree &&
      g.assessorBindingId === r.assessorBindingId && g.assessorBindingSha256 === r.assessorBindingSha256 &&
      g.executableRegistrationId === r.executableRegistrationId && g.executorGrantId === r.executorGrantId);
    return ok ? { ok: true } : { ok: false, code: 'QUALIFICATION_REFUSED', reason: 'receipt differs from the authenticated result' };
  }

  private async requireQualifiedRelease(threadId: string, proposalId: string, revision: string, policyGates: readonly string[],
    receipts: readonly { readonly revisionDigest: string; readonly gate: string; readonly ok: boolean; readonly eventId: string }[], candidate: unknown): Promise<QualifiedRun> {
    const run = this.releaseQualification(threadId, proposalId, revision);
    if (run.status !== 'passed') throw new Error('QUALIFICATION_' + run.status.toUpperCase() + ' ' + run.reason);
    const subject = candidate as {commit?: string; tree?: string} | null;
    if (!subject?.commit || !subject.tree || subject.commit !== run.candidateCommit || subject.tree !== run.candidateTree)
      throw new Error('QUALIFICATION_REFUSED assessed commit or tree differs from the selected Space revision');
    const enrolled = await this.getStudioAdapter().resolveAssessorKeyFromPolicy(run);
    if (enrolled.state !== 'resolved') throw new Error('QUALIFICATION_' + enrolled.state.toUpperCase() + ' ' + enrolled.reason);
    const key = p256KeyThumbprint(enrolled.publicKeyJwk);
    const ids = new Set(run.results.map(result => result.eventId));
    const originals = new Map(this.readThreadEvents(threadId).filter(event => ids.has(event.id)).map(event => [event.id,event]));
    const selected = new Map(receipts.filter((r) => r.revisionDigest === revision).map((r) => [r.gate, r] as const));
    for (const name of new Set([...policyGates, ...run.requiredGates])) {
      const actual = selected.get(name);
      const qualified = run.results.find((r) => r.gate === name);
      if (!actual?.ok || !qualified || actual.eventId !== qualified.eventId) {
        throw new Error('QUALIFICATION_PENDING missing matching admitted result for ' + name);
      }
      const event = originals.get(qualified.eventId), data = event?.data;
      if (!event) throw new Error('QUALIFICATION_PENDING original gate receipt has not arrived: ' + name);
      if (event.threadId !== threadId || event.kind !== 'frame-update' || event.senderPrismId !== qualified.signer ||
          event.at !== qualified.at || data?.schema !== SPACE_GATE_RECEIPT_SCHEMA || data.gate !== name ||
          data.ok !== true || data.proposalId !== proposalId || data.revisionDigest !== revision ||
          (data.context !== undefined && data.context !== 'releases') ||
          data.runId !== run.runId || data.candidateCommit !== run.candidateCommit || data.candidateTree !== run.candidateTree ||
          data.assessorBindingId !== run.assessorBindingId || data.assessorBindingSha256 !== run.assessorBindingSha256 ||
          data.executableRegistrationId !== run.executableRegistrationId || data.executorGrantId !== run.executorGrantId)
        throw new Error('QUALIFICATION_REFUSED original signed gate receipt disagrees with the job: ' + name);
      // An admitted historical event still verifies after a later membership change.
      const verdict = await verifyStitchEventSignature(event);
      if (!key || !verdict.ok || verdict.keyThumbprint !== key)
        throw new Error('QUALIFICATION_REFUSED gate signature differs from the appointed assessor: ' + name);
    }
    const current = this.releaseQualification(threadId, proposalId, revision);
    if (current.status !== 'passed' || canonicalJson(current) !== canonicalJson(run))
      throw new Error('QUALIFICATION_PENDING issuer authority changed while reading original results');
    return run;
  }

  private preSignReader?: InstalledPreSignStatusReader;

  /** Issuer boot may install this read-only service independently of the executor. */
  attachPreSignStatusReader(reader: InstalledPreSignStatusReader): void {
    if (this.preSignReader && this.preSignReader !== reader) throw new Error('pre-sign status reader already attached');
    this.preSignReader = reader;
  }

  private preSignStatus(threadId: string, declarationId?: string, claimedViewer?: string) {
    const reader = this.preSignReader;
    if (!reader) return null;
    try {
      const viewer = reader.authenticatedViewer();
      const thread = this.readThread(threadId);
      if (!viewer || (claimedViewer && claimedViewer !== viewer) || !thread || !this.isThreadMember(thread, viewer)) return null;
      const state = reader.read(threadId, viewer, declarationId);
      if (!state || state.threadId !== threadId || state.viewer !== viewer || !state.revision) return null;
      if (declarationId && (state.declarations.length !== 1 || state.declarations[0].declarationId !== declarationId)) return null;
      return {
        revision: state.revision,
        ...(this.identity?.prismId === viewer && thread.participants.some(p => p.prismId === viewer && p.kind === 'human')
          ? { humanSignerPrismId: viewer } : {}),
        declarations: state.declarations.map((d) => ({
          declarationId: d.declarationId, pendingId: d.pendingId, ...(d.runId ? { runId: d.runId } : {}),
          state: d.state, missingBindings: [...d.missingBindings],
          ...this.preSignPrompt(threadId, viewer, d),
        })),
      };
    } catch {
      return null;
    }
  }

  private preSignPrompt(threadId: string, viewer: string, declaration: {
    readonly proposalId?: string; readonly revisionDigest?: string; readonly runId?: string;
  }) {
    if (!declaration.proposalId || !declaration.revisionDigest || !declaration.runId) return {};
    try {
      const run = this.releaseQualification(threadId, declaration.proposalId, declaration.revisionDigest);
      if (run.status !== 'passed' || run.runId !== declaration.runId) return {};
      const id = this.deliveredSigningRequest(run, viewer, true);
      return { signingRequest: {
        id, proposalId: run.proposalId, revisionDigest: run.revisionDigest, runId: run.runId,
        candidateCommit: run.candidateCommit, candidateTree: run.candidateTree,
      } };
    } catch { return {}; }
  }

  private mayReceiveSigningRequest(threadId: string, steward: string): boolean {
    const lookup = this.stewardLookups(threadId);
    const now = Date.now();
    const threshold = lookup.threshold('releases');
    return Number.isInteger(threshold) && threshold > 0 && lookup.maySign(steward, 'releases', now);
  }

  private async issueQualifiedRequest(threadId: string, proposalId: string, revision: string): Promise<'admitted' | 'retry' | 'irrelevant'> {
    const driver = this.preSignDriver;
    if (!driver) return 'retry';
    const thread = this.readThread(threadId);
    if (!thread) return 'retry';
    const [state] = foldSpaceProposals(
      this.readThreadEvents(threadId).filter((ev) => ev.data?.proposalId === proposalId),
      this.stewardLookups(threadId),
    );
    if (!state || state.context !== 'releases') return 'irrelevant';
    const latest = state.revisions[state.revisions.length - 1];
    if (!latest || latest.digest !== revision || state.status !== 'promoted') return 'retry';
    const run = await this.requireQualifiedRelease(threadId, proposalId, revision,
      [...new Set([...REQUIRED_RELEASE_GATES, ...state.requiredGates])], state.gateReceipts, latest.body);
    const target = driver.signingTarget(threadId, proposalId, revision);
    if (!target || !target.steward || run.results.some(result => result.signer === target.steward) || !target.audienceDigest || !target.checkpoint ||
        (!this.isThreadMember(thread, target.steward) || !this.mayReceiveSigningRequest(threadId, target.steward))) return 'retry';
    const key = blake3Digest(canonicalJson({
      threadId, proposalId, revision, commit: run.candidateCommit, tree: run.candidateTree,
      steward: target.steward, audience: target.audienceDigest, effect: 'request-release-signature',
    }));
    return driver.ensureSigningRequest({ key, run, target });
  }

  private deliveredSigningRequest(run: QualifiedRun, steward: string, requireOpen = false): string {
    if (run.results.some(result => result.signer === steward)) throw new Error('QUALIFICATION_REFUSED assessor cannot sign its own release');
    const driver = this.preSignDriver;
    const target = driver?.signingTarget(run.threadId, run.proposalId, run.revisionDigest);
    const request = driver?.deliveredRequest(run.threadId, run.proposalId, run.revisionDigest);
    if (requireOpen && (!this.mayReceiveSigningRequest(run.threadId, steward) || request?.completed)) {
      throw new Error('QUALIFICATION_REFUSED signing request is closed or authority changed');
    }
    if (!target || !request) throw new Error('QUALIFICATION_PENDING awaiting the signing request delivery');
    if (!request.id || !request.sendReceiptId || request.steward !== steward || target.steward !== steward ||
        !target.audienceDigest || target.audienceDigest !== request.audienceDigest ||
        request.runId !== run.runId || request.revisionDigest !== run.revisionDigest ||
        request.commit !== run.candidateCommit || request.tree !== run.candidateTree) {
      throw new Error('QUALIFICATION_REFUSED signing request scope or addressee mismatch');
    }
    return request.id;
  }

  private appendEventRow(threadId: string, event: UniversalThreadEvent): number {
    const path = this.threadEventsPath(threadId);
    const encoded = JSON.stringify(event);
    if (existsSync(path)) {
      const bytes = readFileSync(path);
      const suffix = bytes.subarray(bytes.lastIndexOf(10) + 1);
      if (suffix.length) {
        // A process can exit midway through a large append. Only complete the exact
        // original signed bytes when the undelimited suffix matches them.
        const full = Buffer.from(encoded + '\n');
        if (!full.subarray(0,suffix.length).equals(suffix)) throw Error('Incomplete thread archive row');
        appendFileSync(path,full.subarray(suffix.length),{flush:true});
        return this.readThreadEvents(threadId).length;
      }
    }
    const existing = this.readThreadEvents(threadId);
    if (existing.some(e => e.id === event.id)) return 0;
    appendFileSync(path, encoded + '\n', {flush:true});
    return existing.length + 1;
  }

  private archiveQueuedEvent(key: string, event: UniversalThreadEvent): void {
    let seq = 0;
    this.nativeOutbox.finishArchive(key, () => { seq = this.appendEventRow(event.threadId,event); });
    if (seq) this.afterThreadEventAppend(event.threadId,event,seq);
  }

  private appendThreadEvent(threadId: string, ev: UniversalThreadEvent): void {
    const seq = this.nativeOutbox.serializeArchive(() => this.appendEventRow(threadId, ev));
    if (seq) this.afterThreadEventAppend(threadId,ev,seq);
  }

  private afterThreadEventAppend(threadId: string, ev: UniversalThreadEvent, eventSeq: number): void {
    this.observePreSign(threadId, ev);
    const control = roomControl(ev);
    const scope = control && this.roomPushScope(threadId, ev.mlsEpoch);
    if (control && scope) {
      if (control.keys && ev.threadId === threadId && prismIdMatchesP256KeySync(ev.senderPrismId, ev.publicKeyJwk))
        this.getStudioAdapter().rememberRoomKeys(ev.senderPrismId, scope, roomPushKeyDigest(control.keys), ev.at, ev.id);
      this.scheduleRoomPush(threadId);
    }
    const t = this.readThread(threadId);
    if (t) {
      writeJsonAtomic(this.threadJsonPath(threadId), { ...t, updatedAt: ev.at });
    }
    const threadUri = `verdant://thread/${threadId}`;
    const subscribedViewer = this.subscriptionViewers.get(threadUri);
    if (t && subscribedViewer && !this.isThreadMember(t, subscribedViewer)) {
      // Former member MUST NOT receive event notifications or payload after membership removal
      return;
    }
    if (this.roomWatchCursors.has(threadId)) {
      this.flushRoomNotifications(threadId);
      return;
    }
    this.emitResourceUpdated(threadUri, {
      eventId: ev.id,
      eventSeq,
      senderPrismId: ev.senderPrismId,
      kind: ev.kind,
      at: ev.at,
    });
  }

  addNotificationListener(listener: (notif: McpJsonRpcNotification) => void): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  }

  getNotificationSeq(): number {
    return this.notificationSeq;
  }

  getAlertsSince(afterSeq = 0): readonly McpAlertEntry[] {
    return this.alertRing.filter((a) => a.seq > afterSeq);
  }

  private pushAlert(entry: Omit<McpAlertEntry, 'seq' | 'at'>): McpAlertEntry {
    const full: McpAlertEntry = {
      ...entry,
      seq: ++this.notificationSeq,
      at: new Date().toISOString(),
    };
    this.alertRing.push(full);
    if (this.alertRing.length > 200) {
      this.alertRing.splice(0, this.alertRing.length - 200);
    }
    return full;
  }

  private dispatchNotification(method: string, params: Record<string, unknown>): void {
    const notif: McpJsonRpcNotification = { jsonrpc: '2.0', method, params };
    for (const listener of this.notificationListeners) {
      try {
        listener(notif);
      } catch {
        // Never allow observer failure to disrupt server execution
      }
    }
  }

  emitResourceUpdated(uri: string, meta?: Record<string, unknown>): McpAlertEntry {
    const entry = this.pushAlert({ kind: 'resource-updated', uri, data: meta });
    const seqVal =
      typeof meta?.sequence === 'number'
        ? meta.sequence
        : typeof meta?.eventSeq === 'number'
          ? meta.eventSeq
          : entry.seq;
    const enrichedMeta = {
      seq: entry.seq,
      sequence: seqVal,
      etag: String(seqVal),
      ...(meta ?? {}),
    };
    if (this.subscriptions.has(uri)) {
      this.dispatchNotification('notifications/resources/updated', {
        uri,
        _meta: enrichedMeta,
      });
    }
    if (this.subscriptions.has('verdant://alerts') && uri !== 'verdant://alerts') {
      this.dispatchNotification('notifications/resources/updated', {
        uri: 'verdant://alerts',
        _meta: { ...enrichedMeta, sourceUri: uri },
      });
    }
    this.emitLogAlert('info', 'verdant.inbox', { uri, ...enrichedMeta }, false);
    return entry;
  }

  emitResourcesListChanged(reason?: string): McpAlertEntry {
    const entry = this.pushAlert({
      kind: 'resource-list-changed',
      ...(reason ? { data: { reason } } : {}),
    });
    this.dispatchNotification('notifications/resources/list_changed', {
      _meta: { seq: entry.seq, ...(reason ? { reason } : {}) },
    });
    return entry;
  }

  emitLogAlert(
    level: McpLogLevel,
    logger: string,
    data: Record<string, unknown>,
    recordAlert = true,
  ): void {
    if (recordAlert) {
      this.pushAlert({
        kind: level === 'warning' || level === 'error' ? 'security-refusal' : 'log',
        level,
        logger,
        data,
      });
    }
    if (MCP_LOG_SEVERITY[level] >= MCP_LOG_SEVERITY[this.minLogLevel]) {
      this.dispatchNotification('notifications/message', { level, logger, data });
    }
  }

  async readVerifiedMailboxResource(ipnsName: string): Promise<{
    readonly uri: string;
    readonly ipnsName: string;
    readonly sequence: number;
    readonly value: string;
    readonly envelope: VerdantEnvelopeV2;
  }> {
    const clean = ipnsName.trim();
    if (!/^k51[a-z0-9]+$/i.test(clean) && !/^bafzaa[a-z2-7]+$/i.test(clean)) {
      const reason = `refused: invalid IPNS mailbox name "${clean}"`;
      this.emitLogAlert('warning', 'verdant.security', { uri: `verdant://mailbox/${clean}`, reason });
      throw new Error(reason);
    }
    const cooldownMs = getGatewayCooldownRemainingMs(this.delegatedRoutingUrl);
    if (cooldownMs > 0) {
      throw new Error(
        `refused: IPNS lookup skipped during HTTP 429 cooldown (${Math.ceil(cooldownMs / 1000)}s remaining) for ${clean}`,
      );
    }
    const url = ipnsHeadReadUrl(this.delegatedRoutingUrl, clean, IPNS_READ_VIA_HOST);
    let resp = await this.fetchImpl(url, {
      headers: { Accept: 'application/vnd.ipfs.ipns-record', 'Cache-Control': 'no-cache', Origin: VERDANT_UI_ORIGIN },
    });
    if (resp.status === 429) {
      markGatewayRateLimited(this.delegatedRoutingUrl, resp.headers?.get?.('Retry-After') ?? null);
      throw new Error(`refused: IPNS lookup failed for ${clean} (HTTP 429)`);
    }
    const age = resp.headers?.get?.('age');
    if (resp.ok && age && Number(age) > 60 && !isGatewayRateLimited(this.delegatedRoutingUrl)) {
      resp = await this.fetchImpl(url, {
        headers: { Accept: 'application/vnd.ipfs.ipns-record', 'Cache-Control': 'no-cache', Origin: VERDANT_UI_ORIGIN },
      });
      if (resp.status === 429) {
        markGatewayRateLimited(this.delegatedRoutingUrl, resp.headers?.get?.('Retry-After') ?? null);
        throw new Error(`refused: IPNS lookup failed for ${clean} (HTTP 429)`);
      }
    }
    if (!resp.ok) {
      throw new Error(`refused: IPNS lookup failed for ${clean} (HTTP ${resp.status})`);
    }
    clearGatewayCooldown(this.delegatedRoutingUrl);
    const bytes = new Uint8Array(await resp.arrayBuffer());
    let decoded;
    try {
      decoded = await verifyAndDecodeIpnsV2Record(clean, bytes);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'refused: invalid IPNS V2 record signature';
      this.emitLogAlert('warning', 'verdant.security', { uri: `verdant://mailbox/${clean}`, reason });
      throw new Error(reason);
    }
    if (!decoded.ok || !decoded.value) {
      const reason = `refused ERR_BAD_RECORD: ${decoded.reason ?? 'invalid IPNS V2 record signature'}`;
      this.emitLogAlert('warning', 'verdant.security', {
        code: 'ERR_BAD_RECORD',
        uri: `verdant://mailbox/${clean}`,
        reason,
      });
      throw new Error(reason);
    }
    const cid = decoded.value.replace(/^\/ipfs\//, '');
    const seqNum = Number(decoded.sequence ?? 0);
    const payloadBytes = decodeIdentityCidV1(cid);
    const envelope = JSON.parse(new TextDecoder().decode(payloadBytes)) as VerdantEnvelopeV2;
    const verdict = await verifyEnvelopeV2(envelope);
    if (!verdict.ok) {
      const code =
        verdict.code === 'ERR_DIGEST_MISMATCH' ||
        verdict.code === 'ERR_BAD_SIGNATURE' ||
        verdict.code === 'ERR_NON_MEMBER'
          ? verdict.code
          : 'ERR_BAD_SIGNATURE';
      const reason = `refused ${code}: ${verdict.reason ?? 'envelope verification failed'}`;
      this.emitLogAlert('warning', 'verdant.security', {
        code,
        uri: `verdant://mailbox/${clean}`,
        sequence: seqNum,
        envelopeId: envelope?.id ?? 'unknown',
        reason,
      });
      throw new Error(reason);
    }
    this.followedMailboxes.add(clean);
    return {
      uri: `verdant://mailbox/${clean}`,
      ipnsName: clean,
      sequence: seqNum,
      value: decoded.value,
      envelope,
    };
  }

  async pollSubscribedMailboxesOnce(): Promise<number> {
    let updates = 0;
    // A first endpoint has to arrive through the mailbox. Stop discovery once all live members have a room route.
    for (const uri of this.subscriptions) {
      if (!uri.startsWith('verdant://thread/')) continue;
      const threadId = uri.slice('verdant://thread/'.length);
      const scope = this.roomPushScope(threadId);
      if (!scope) continue;
      const revoked = this.getRevokedHelperPrismIds();
      if (this.readThread(threadId)?.participants.some(p => p.prismId !== this.identity?.prismId &&
          !revoked.has(p.prismId) && !this.getStudioAdapter().hasRoomBinding(p.prismId, scope))) {
        void this.syncPollInputs().then(() => this.scheduleRoomPush(threadId)).catch(error => { this.roomPushErrors.set(threadId, String(error)); });
      }
    }
    const targets = new Set<string>();
    for (const uri of this.subscriptions) {
      if (uri.startsWith('verdant://mailbox/')) {
        targets.add(uri.slice('verdant://mailbox/'.length));
      } else if (uri === 'verdant://alerts') {
        for (const m of this.followedMailboxes) targets.add(m);
      }
    }
    for (const ipnsName of targets) {
      if (isGatewayRateLimited(this.delegatedRoutingUrl)) break;
      try {
        const res = await this.readVerifiedMailboxResource(ipnsName);
        const prevSeq = this.mailboxSeqCache.get(ipnsName);
        if (prevSeq === undefined || res.sequence > prevSeq) {
          this.mailboxSeqCache.set(ipnsName, res.sequence);
          if (prevSeq !== undefined || this.subscriptions.has(`verdant://mailbox/${ipnsName}`)) {
            this.emitResourceUpdated(`verdant://mailbox/${ipnsName}`, {
              sequence: res.sequence,
              envelopeId: res.envelope.id,
              senderPrismId: res.envelope.senderPrismId,
              payloadKind: res.envelope.payloadKind,
            });
            updates += 1;
          }
        }
      } catch {
        // Security refusals already emitted via notifications/message (warning); transient HTTP errors retry next cycle
      }
    }
    return updates;
  }

  private roomWatcher?: FSWatcher;
  private roomWatchCursors = new Map<string, {offset: number; seq: number}>();

  private watchRoom(threadId: string) {
    if (this.roomWatchCursors.has(threadId)) return;
    if (!this.roomWatcher) {
      this.roomWatcher = watch(this.threadsDir, {persistent: false}, (_event, file) => {
        const rooms = file ? [String(file).replace(/\.jsonl?$/, '')] : this.roomWatchCursors.keys();
        for (const room of rooms) {
          try { this.flushRoomNotifications(room); }
          catch (error) { this.emitLogAlert('warning', 'verdant.inbox', {room, reason: String(error)}); }
        }
      });
      this.roomWatcher.on('error', error => this.emitLogAlert('warning', 'verdant.inbox', {reason: error.message}));
    }
    const path = this.threadEventsPath(threadId);
    const archive = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
    const end = archive.lastIndexOf(10) + 1;
    this.roomWatchCursors.set(threadId, {offset: end, seq: archive.subarray(0, end).reduce((n, b) => n + Number(b === 10), 0)});
  }

  private flushRoomNotifications(threadId: string) {
    const cursor = this.roomWatchCursors.get(threadId);
    if (!cursor) return;
    const uri = 'verdant://thread/' + threadId;
    const viewer = this.subscriptionViewers.get(uri);
    const thread = this.readThread(threadId);
    if (!this.identity || !thread || !this.isThreadMember(thread, this.identity.prismId) ||
        (viewer && !this.isThreadMember(thread, viewer)) || this.getRevokedHelperPrismIds().has(this.identity.prismId)) return;
    const path = this.threadEventsPath(threadId);
    if (!existsSync(path)) return;
    const size = statSync(path).size;
    if (size <= cursor.offset) return;
    const fd = openSync(path, 'r');
    try {
      const delta = Buffer.alloc(size - cursor.offset);
      const n = readSync(fd, delta, 0, delta.length, cursor.offset);
      const end = delta.subarray(0, n).lastIndexOf(10) + 1;
      for (const line of delta.subarray(0, end).toString('utf8').split('\n')) {
        if (!line.trim()) continue;
        const ev = JSON.parse(line) as UniversalThreadEvent;
        cursor.seq++;
        this.emitResourceUpdated(uri, {eventId: ev.id, eventSeq: cursor.seq, senderPrismId: ev.senderPrismId, kind: ev.kind, at: ev.at});
        if (roomControl(ev) && this.roomPushScope(threadId, ev.mlsEpoch)) this.scheduleRoomPush(threadId);
      }
      cursor.offset += end;
    } finally { closeSync(fd); }
  }

  private ensureSubscriptionWatcher(): void {
    if (this.subscriptionPollIntervalMs <= 0 || this.subscriptionTimer || this.subscriptions.size === 0) {
      return;
    }
    this.subscriptionTimer = setInterval(() => {
      void this.pollSubscribedMailboxesOnce();
    }, this.subscriptionPollIntervalMs);
    this.subscriptionTimer.unref?.();
  }

  dispose(): void {
    this.roomPushClosed = true;
    void this.stopPairedChatPush();
    if (this.subscriptionTimer) {
      clearInterval(this.subscriptionTimer);
      this.subscriptionTimer = null;
    }
    this.roomWatcher?.close();
    this.roomWatchCursors.clear();
    this.subscriptions.clear();
    this.studioAdapter?.dispose();
  }

  async syncGitHubIdentityStream(label = 'verdant-mcp-agent'): Promise<{
    readonly gistId: string;
    readonly handle: string;
    readonly agentPrismId: string;
    readonly syncTopic: string;
    readonly rendezvousTopic: string;
    readonly stitchRelay: string;
    readonly devices: readonly IdentityStreamDeviceRecord[];
  }> {
    const id = await this.ensureInitialized();
    const user = await this.github.getUser();
    const existing = await this.github.findStreamGist();

    let gistId: string;
    let prevDoc: Partial<IdentityStreamDocument> | null = null;
    if (existing) {
      gistId = existing.gistId;
      try {
        prevDoc = JSON.parse(existing.content) as Partial<IdentityStreamDocument>;
      } catch {
        prevDoc = null;
      }
    } else {
      const placeholder: IdentityStreamDocument = {
        spec: IDENTITY_STREAM_SPEC,
        stream: 'github',
        handle: user.login,
        githubUserId: user.id,
        syncTopic: '',
        rendezvousTopic: '',
        stitchRelay: STITCH_RELAY_URL,
        devices: [],
        updatedAt: new Date().toISOString(),
      };
      const created = await this.github.createStreamGist(`${JSON.stringify(placeholder, null, 2)}\n`);
      gistId = created.gistId;
    }

    const syncHash = (await sha256Hex(te.encode(`${gistId}:${user.login}:verdant-sync-v1`))).slice(0, 24);
    const rendHash = (await sha256Hex(te.encode(`${gistId}:${user.login}:verdant-rendezvous-v1`))).slice(0, 24);
    const syncTopic = `prism-sync-${syncHash}`;
    const rendezvousTopic = `prism-rendezvous-${rendHash}`;
    const updatedAt = new Date().toISOString();

    const unsignedDevice = {
      prismId: id.prismId,
      role: 'agent' as const,
      label,
      deviceId: id.serviceInstanceId,
      publicKeyJwk: id.publicKeyJwk,
      stitchRelay: STITCH_RELAY_URL,
      syncTopic,
      rendezvousTopic,
      updatedAt,
    };
    const signatureHex = await signBytesEcdsa(id, te.encode(canonicalJson(unsignedDevice)));
    const selfRecord: IdentityStreamDeviceRecord = { ...unsignedDevice, signatureHex };

    const priorDevices = Array.isArray(prevDoc?.devices) ? prevDoc.devices : [];
    const mergedDevices = [
      ...priorDevices.filter(
        (d) =>
          d.deviceId !== id.serviceInstanceId &&
          d.prismId !== id.prismId &&
          !(d.role === 'agent' && d.label === label),
      ),
      selfRecord,
    ];

    const doc: IdentityStreamDocument = {
      spec: IDENTITY_STREAM_SPEC,
      stream: 'github',
      handle: user.login,
      githubUserId: user.id,
      syncTopic,
      rendezvousTopic,
      stitchRelay: STITCH_RELAY_URL,
      devices: mergedDevices,
      updatedAt,
    };

    await this.github.updateStreamGist(gistId, `${JSON.stringify(doc, null, 2)}\n`);
    this.streamState = { gistId, doc, lastPollId: this.streamState?.lastPollId };
    writeFileSync(this.streamStatePath, `${JSON.stringify(this.streamState, null, 2)}\n`);

    // Announce agent presence on the sealed Stitch sync topic (best-effort)
    try {
      await this.relay.publish(syncTopic, {
        type: 'verdant/identity-presence/1',
        handle: user.login,
        device: selfRecord,
      });
    } catch {
      // Relay offline; gist discovery still persisted
    }

    return {
      gistId,
      handle: user.login,
      agentPrismId: id.prismId,
      syncTopic,
      rendezvousTopic,
      stitchRelay: STITCH_RELAY_URL,
      devices: mergedDevices,
    };
  }

  async createThread(params: {
    readonly title: string;
    readonly cardinality: ThreadCardinality;
    readonly participants?: readonly ThreadParticipant[];
  }): Promise<UniversalThreadRecord> {
    const id = await this.ensureInitialized();
    const baseParticipants: ThreadParticipant[] =
      params.participants && params.participants.length > 0
        ? [...params.participants]
        : [{ prismId: id.prismId, kind: 'agent', label: 'verdant-mcp' }];

    if (!baseParticipants.some((p) => p.prismId === id.prismId)) {
      baseParticipants.push({ prismId: id.prismId, kind: 'agent', label: 'verdant-mcp' });
    }
    if (params.cardinality === 'self' && baseParticipants.length !== 1) {
      throw new Error('refused: self thread must have exactly 1 participant');
    }
    if (params.cardinality === 'dyadic' && baseParticipants.length !== 2) {
      throw new Error('refused: dyadic (1:1) thread must have exactly 2 participants');
    }
    if (params.cardinality === 'multi-party' && baseParticipants.length < 3) {
      throw new Error('refused: multi-party (RFC 9420 MLS) thread requires 3 or more participants');
    }

    const now = new Date().toISOString();
    const threadId = `thr-${blake3Digest(canonicalJson({ title: params.title, now, p: baseParticipants })).slice(7, 19)}`;
    const record: UniversalThreadRecord = {
      schema: 'verdant/universal-thread/1',
      id: threadId,
      title: params.title.trim(),
      cardinality: params.cardinality,
      mlsEpoch: 1,
      participants: baseParticipants,
      createdAt: now,
      updatedAt: now,
    };
    writeFileSync(this.threadJsonPath(threadId), `${JSON.stringify(record, null, 2)}\n`);
    this.emitResourcesListChanged(`thread-created:${threadId}`);
    await this.publishThreadPayloadSealed(id, threadId, {
      type: 'verdant/thread-created/1',
      thread: record,
    });

    if (this.streamState?.doc.syncTopic) {
      try {
        await this.relay.publish(this.streamState.doc.syncTopic, {
          type: 'verdant/thread-created/1',
          senderPrismId: id.prismId,
          thread: record,
        });
      } catch {
        // Relay optional when offline
      }
    }
    return record;
  }

  getWriteRoutes(): readonly SignedTransportRoute[] {
    return this.configuredWriteRoutes;
  }

  private importLegacyOutbox(): void {
    this.nativeOutbox.importFile(DURABLE_OUTBOX_FILE, contents => {
      const rows = JSON.parse(contents);
      if (!Array.isArray(rows)) throw Error('Invalid legacy outbox');
      return rows;
    });
  }

  private readDurableOutbox(): McpDurableOutboxEntry[] {
    this.importLegacyOutbox();
    const parsed = this.nativeOutbox.entries();
    const store = this.directClaimStore;
    if (!(store instanceof NativeFileDirectRecipientClaimStore)) return parsed;
    // A different MCP process may settle the receipt while this writer is still publishing the mailbox.
    // Fenced verified claims remain authoritative even if a stale outbox snapshot is subsequently written.
    return parsed.flatMap(entry => {
      if (!entry.sealedChat || !entry.pendingRecipients?.length) return [entry];
      let receipts: Record<string, McpOutboxReceipt> | undefined;
      let sealedHash: string | undefined;
      for (const pid of entry.pendingRecipients) {
        const receipt = store.readClaim(entry.idempotencyKey, pid)?.verifiedReceipt;
        if (!receipt || receipt.eventId !== entry.idempotencyKey || receipt.threadId !== entry.threadId ||
            receipt.recipientPrismId !== pid || !entry.originalAudience.includes(pid)) continue;
        sealedHash ??= createHash('sha256').update(canonicalJson({type: ENCRYPTED_CHAT_SCHEMA, sealedChat: entry.sealedChat})).digest('hex');
        if (receipt.sealedHash !== sealedHash) continue;
        (receipts ??= {...entry.receipts})[pid] = {at: receipt.issuedAt, via: 'direct-receipt'};
      }
      if (!receipts) return [entry];
      const pendingRecipients = entry.intendedRecipients.filter(pid => !receipts[pid]);
      if (!pendingRecipients.length && entry.publicationState === 'committed' && !entry.waitingForKeys.length) return [];
      return [{...entry, receipts, pendingRecipients}];
    });
  }

  getOutboxEntries(): readonly McpDurableOutboxEntry[] {
    return this.readDurableOutbox();
  }

  recordRecipientReceipt(params: {
    readonly idempotencyKeyOrOutboxId: string;
    readonly recipientPrismId: string;
    readonly via: string;
    readonly at?: string;
  }): boolean {
    this.importLegacyOutbox();
    return this.nativeOutbox.receipt(params.idempotencyKeyOrOutboxId, params.recipientPrismId,
      params.at ?? new Date().toISOString(), params.via);
  }

  getMailboxReservationStore(): NativeFileMailboxReservationStore {
    return this.reservationStore;
  }

  getDirectClaimStore(): DirectRecipientClaimStore {
    return this.directClaimStore;
  }

  async settleDirectDeliveryReceipt(params: {
    readonly idempotencyKeyOrOutboxId: string;
    readonly recipientPrismId: string;
    readonly receipt: SignedDirectDeliveryReceipt;
    readonly via?: string;
    readonly expectedPublicKeyJwk?: JsonWebKey;
  }): Promise<'recorded' | 'duplicate' | 'refused'> {
    const entries = this.readDurableOutbox();
    const target = entries.find(
      (e) =>
        e.idempotencyKey === params.idempotencyKeyOrOutboxId ||
        e.outboxId === params.idempotencyKeyOrOutboxId,
    );
    if (!target || !target.sealedChat) return 'refused';
    const sealedEnvelope = { type: ENCRYPTED_CHAT_SCHEMA, sealedChat: target.sealedChat };
    const sealedHash = await sha256HexBytes(new TextEncoder().encode(canonicalJson(sealedEnvelope)));
    const expectedPubJwk =
      params.expectedPublicKeyJwk ??
      this.getStudioAdapter().readPeerProfiles()[params.recipientPrismId]?.publicKeyJwk;
    const outcome = await this.directClaimStore.settleVerifiedReceipt({
      eventId: target.idempotencyKey,
      recipientPrismId: params.recipientPrismId,
      threadId: target.threadId,
      originalAudience: target.originalAudience,
      sealedHash,
      receipt: params.receipt,
      expectedPublicKeyJwk: expectedPubJwk,
    });
    if (outcome === 'refused') return 'refused';
    this.recordRecipientReceipt({
      idempotencyKeyOrOutboxId: target.idempotencyKey,
      recipientPrismId: params.recipientPrismId,
      via: params.via ?? 'direct-receipt',
      at: params.receipt.issuedAt,
    });
    return outcome;
  }

  private async dispatchMcpDirectRecipientsParallel(
    entry: McpDurableOutboxEntry,
    opts?: {
      readonly owner?: string;
      readonly scopeDenied?: boolean;
      readonly isRouteReachable?: (recipientPrismId: string) => boolean;
      readonly isCooldownElapsed?: (recipientPrismId: string) => boolean;
    },
  ): Promise<Record<string, McpOutboxReceipt>> {
    const nextReceipts: Record<string, McpOutboxReceipt> = { ...entry.receipts };
    if (!entry.sealedChat) return nextReceipts;
    const pending = entry.intendedRecipients.filter((pid) => !nextReceipts[pid]);
    if (pending.length === 0) return nextReceipts;

    const sealedEnvelope = { type: ENCRYPTED_CHAT_SCHEMA, sealedChat: entry.sealedChat };
    const sealedHash = await sha256HexBytes(new TextEncoder().encode(canonicalJson(sealedEnvelope)));
    const revoked = this.getRevokedHelperPrismIds();
    const thread = this.readThread(entry.threadId);
    const currentAudience = thread ? [...new Set(thread.participants.map((p) => p.prismId))].sort() : entry.originalAudience;
    const audienceChanged =
      entry.needsReview ||
      entry.originalAudience.length !== currentAudience.length ||
      !entry.originalAudience.every((p, idx) => p === currentAudience[idx]);
    const owner = opts?.owner ?? this.writerId;
    const nowMs = this.nowMsFn();

    await Promise.all(
      pending.map(async (pid) => {
        const facts: DirectClaimEvaluationFacts = {
          scopeDenied: Boolean(opts?.scopeDenied || revoked.has(pid)),
          audienceChanged,
          routeAuthorized: !revoked.has(pid),
          routeCapable: true,
          routeReachable: opts?.isRouteReachable ? opts.isRouteReachable(pid) : true,
          cooldownElapsed: opts?.isCooldownElapsed ? opts.isCooldownElapsed(pid) : true,
        };
        const claim = await this.directClaimStore.claimRecipient({
          eventId: entry.idempotencyKey,
          recipientPrismId: pid,
          threadId: entry.threadId,
          originalAudience: entry.originalAudience,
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
            eventId: entry.idempotencyKey,
            recipientPrismId: pid,
            owner,
            token: claim.token,
            nowMs: this.nowMsFn(),
            facts,
            sendFn: async () => {
              const res = await this.directPeerDeliver({
                recipientPrismId: pid,
                epoch: (entry.inner.event as UniversalThreadEvent | undefined)?.mlsEpoch,
                threadId: entry.threadId,
                idempotencyKey: entry.idempotencyKey,
                sealedEnvelope,
                originalAudience: entry.originalAudience,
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
            nextReceipts[pid] = {
              at: dRes.result.receiptAt ?? dRes.result.signedReceipt?.issuedAt ?? new Date().toISOString(),
              via: dRes.result.via ?? 'direct',
            };
          }
        } catch {
          // Keep pending recipient durable across restart
        }
      }),
    );
    return nextReceipts;
  }

  async reconcileMcpHead(params: {
    readonly ipnsName: string;
    readonly envelopeId: string;
    readonly envelopeDigest: string;
    readonly candidateSeq?: number;
    readonly maxPrevHops?: number;
  }): Promise<{
    readonly status: 'committed' | 'absent' | 'indeterminate';
    readonly headSeq: number;
    readonly headEnvelopeId?: string;
    readonly headEnvelopeDigest?: string;
    readonly headEnvelopeJson?: string;
    readonly matchedAtSeq?: number;
    readonly completeHistoryVerified: boolean;
    readonly reservedRecordSuperseded: boolean;
    readonly hasGatewayCoverageGap: boolean;
    readonly conflictAtHighestSequence: boolean;
  }> {
    const readRoutes = this.configuredWriteRoutes.filter((r) => r.operations.includes('ipns:read'));
    const bases = readRoutes.length > 0 ? readRoutes : [{ url: this.delegatedRoutingUrl, throttleScope: undefined }];
    const candidates: Array<{ sequence: number; value: string; envelope: VerdantEnvelopeV2; gatewayUrl: string }> = [];
    let sawNotFound = false;
    let notFoundCount = 0;
    let hasGatewayCoverageGap = false;
    for (const gw of bases) {
      if (isGatewayRateLimited(gw.url, this.nowMsFn())) {
        hasGatewayCoverageGap = true;
        continue;
      }
      try {
        const res = await this.fetchImpl(ipnsHeadReadUrl(gw.url, params.ipnsName, IPNS_READ_VIA_HOST), {
          headers: { Accept: 'application/vnd.ipfs.ipns-record', 'Cache-Control': 'no-cache', Origin: VERDANT_UI_ORIGIN },
        });
        if (res.status === 429) {
          markGatewayRateLimited(gw.url, res.headers?.get?.('Retry-After') ?? null, this.nowMsFn());
          hasGatewayCoverageGap = true;
          continue;
        }
        if (res.status === 404) {
          sawNotFound = true;
          notFoundCount += 1;
          continue;
        }
        if (!res.ok) {
          hasGatewayCoverageGap = true;
          continue;
        }
        clearGatewayCooldown(gw.url);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const dec = await verifyAndDecodeIpnsV2Record(params.ipnsName, bytes);
        if (!dec.ok || !dec.value || !dec.embeddedBytes || typeof dec.sequence !== 'number' || !Number.isFinite(dec.sequence)) {
          hasGatewayCoverageGap = true;
          continue;
        }
        const env = JSON.parse(new TextDecoder().decode(dec.embeddedBytes)) as VerdantEnvelopeV2;
        const ev = await verifyEnvelopeV2(env);
        if (!ev.ok) {
          hasGatewayCoverageGap = true;
          continue;
        }
        candidates.push({ sequence: dec.sequence, value: dec.value, envelope: env, gatewayUrl: gw.url });
      } catch {
        hasGatewayCoverageGap = true;
      }
    }
    if (candidates.length === 0) {
      const allNotFound = bases.length > 0 && notFoundCount === bases.length && !hasGatewayCoverageGap;
      return {
        status: sawNotFound ? 'absent' : 'indeterminate',
        headSeq: 0,
        completeHistoryVerified: allNotFound,
        reservedRecordSuperseded: false,
        hasGatewayCoverageGap,
        conflictAtHighestSequence: false,
      };
    }
    const maxSeq = candidates.reduce((m, c) => Math.max(m, c.sequence), -1);
    const atMax = candidates.filter((c) => c.sequence === maxSeq);
    if (new Set(atMax.map((c) => c.value)).size > 1) {
      return {
        status: 'indeterminate',
        headSeq: maxSeq,
        completeHistoryVerified: false,
        reservedRecordSuperseded: false,
        hasGatewayCoverageGap,
        conflictAtHighestSequence: true,
      };
    }
    const best = atMax[0]!;
    const bestEnvJson = JSON.stringify(best.envelope);
    const adoptCheckpoint = async () => {
      await this.reservationStore.saveCheckpoint({
        schema: 'verdant/mailbox-checkpoint/1',
        mailboxId: params.ipnsName,
        sequence: best.sequence,
        fenceToken: 0,
        envelopeId: best.envelope.id,
        digest: best.envelope.digest,
        envelopeJson: bestEnvJson,
        updatedAt: new Date().toISOString(),
      });
    };
    if (best.envelope.id === params.envelopeId || best.envelope.digest === params.envelopeDigest) {
      await adoptCheckpoint();
      return {
        status: 'committed',
        headSeq: best.sequence,
        headEnvelopeId: best.envelope.id,
        headEnvelopeDigest: best.envelope.digest,
        headEnvelopeJson: bestEnvJson,
        matchedAtSeq: best.sequence,
        completeHistoryVerified: !hasGatewayCoverageGap,
        reservedRecordSuperseded: false,
        hasGatewayCoverageGap,
        conflictAtHighestSequence: false,
      };
    }
    const hostPartFetch: typeof fetch = (input, init) =>
      this.fetchImpl(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Origin: VERDANT_UI_ORIGIN } });
    let cursorPrev = (best.envelope.payload as { prev?: { seq: number; id: string; digest: string; sha256: string; parts: readonly { ipns: string; bytes: number; sha256: string }[] } } | undefined)?.prev;
    const hops = Math.max(1, params.maxPrevHops ?? 16);
    let earliestVerifiedSeq = best.sequence;
    let reachedPrevExhaustion = !cursorPrev;
    for (let i = 0; i < hops && cursorPrev; i++) {
      if (cursorPrev.id === params.envelopeId || cursorPrev.digest === params.envelopeDigest) {
        await adoptCheckpoint();
        return {
          status: 'committed',
          headSeq: best.sequence,
          headEnvelopeId: best.envelope.id,
          headEnvelopeDigest: best.envelope.digest,
          headEnvelopeJson: bestEnvJson,
          matchedAtSeq: cursorPrev.seq,
          completeHistoryVerified: !hasGatewayCoverageGap,
          reservedRecordSuperseded: false,
          hasGatewayCoverageGap,
          conflictAtHighestSequence: false,
        };
      }
      const prevBytes = await readVerifiedParts(best.gatewayUrl, cursorPrev, hostPartFetch, IPNS_READ_VIA_HOST);
      if (!prevBytes) {
        return {
          status: 'indeterminate',
          headSeq: best.sequence,
          headEnvelopeId: best.envelope.id,
          headEnvelopeDigest: best.envelope.digest,
          headEnvelopeJson: bestEnvJson,
          completeHistoryVerified: false,
          reservedRecordSuperseded: false,
          hasGatewayCoverageGap: true,
          conflictAtHighestSequence: false,
        };
      }
      try {
        const prevEnv = JSON.parse(new TextDecoder().decode(prevBytes)) as VerdantEnvelopeV2;
        const pv = await verifyEnvelopeV2(prevEnv);
        if (!pv.ok) {
          return {
            status: 'indeterminate',
            headSeq: best.sequence,
            headEnvelopeId: best.envelope.id,
            headEnvelopeDigest: best.envelope.digest,
            headEnvelopeJson: bestEnvJson,
            completeHistoryVerified: false,
            reservedRecordSuperseded: false,
            hasGatewayCoverageGap: true,
            conflictAtHighestSequence: false,
          };
        }
        earliestVerifiedSeq = Math.min(earliestVerifiedSeq, cursorPrev.seq);
        if (prevEnv.id === params.envelopeId || prevEnv.digest === params.envelopeDigest) {
          await adoptCheckpoint();
          return {
            status: 'committed',
            headSeq: best.sequence,
            headEnvelopeId: best.envelope.id,
            headEnvelopeDigest: best.envelope.digest,
            headEnvelopeJson: bestEnvJson,
            matchedAtSeq: cursorPrev.seq,
            completeHistoryVerified: !hasGatewayCoverageGap,
            reservedRecordSuperseded: false,
            hasGatewayCoverageGap,
            conflictAtHighestSequence: false,
          };
        }
        cursorPrev = (prevEnv.payload as { prev?: typeof cursorPrev } | undefined)?.prev;
        if (!cursorPrev) reachedPrevExhaustion = true;
      } catch {
        return {
          status: 'indeterminate',
          headSeq: best.sequence,
          headEnvelopeId: best.envelope.id,
          headEnvelopeDigest: best.envelope.digest,
          headEnvelopeJson: bestEnvJson,
          completeHistoryVerified: false,
          reservedRecordSuperseded: false,
          hasGatewayCoverageGap: true,
          conflictAtHighestSequence: false,
        };
      }
    }
    const completeHistoryVerified =
      !hasGatewayCoverageGap &&
      (reachedPrevExhaustion ||
        (typeof params.candidateSeq === 'number' && earliestVerifiedSeq < params.candidateSeq) ||
        !(best.envelope.payload as { prev?: unknown } | undefined)?.prev);
    const reservedRecordSuperseded =
      completeHistoryVerified &&
      typeof params.candidateSeq === 'number' &&
      best.sequence >= params.candidateSeq &&
      (earliestVerifiedSeq < params.candidateSeq || reachedPrevExhaustion);

    await adoptCheckpoint();
    return {
      status: 'absent',
      headSeq: best.sequence,
      headEnvelopeId: best.envelope.id,
      headEnvelopeDigest: best.envelope.digest,
      headEnvelopeJson: bestEnvJson,
      completeHistoryVerified,
      reservedRecordSuperseded,
      hasGatewayCoverageGap,
      conflictAtHighestSequence: false,
    };
  }

  private async publishRelayPayloadToPublicIpns(
    id: PrismInstanceIdentity,
    destinationKeyId: string,
    relayPayload: Readonly<Record<string, unknown>>,
    opts?: {
      readonly unlinkPrev?: boolean;
      readonly payloadKind?: 'thread-event' | 'mls-ciphertext' | 'catalog-pin';
      readonly idempotencyKey?: string;
      readonly threadId?: string;
      readonly originalAudience?: readonly string[];
      readonly waitIfBusy?: boolean;
      readonly writerId?: string;
    },
  ): Promise<{
    readonly ok: boolean;
    readonly skippedNoKey?: boolean;
    readonly decision?: GatewayMailboxDecision;
    readonly committedWriterUrl?: string;
    readonly sequence?: number;
    readonly envelopeId?: string;
    readonly envelopeDigest?: string;
    readonly unknownOutcome?: boolean;
    readonly reservedByEventId?: string;
    readonly reservation?: MailboxHeadReservation;
    readonly failure?: TransportFailureDetail;
  }> {
    const keyPath = join(this.dataDir, 'ipns-mailbox-key.json');
    if (!existsSync(keyPath)) return { ok: true, skippedNoKey: true };
    const nowMs = this.nowMsFn();
    const writerId = opts?.writerId ?? this.writerId;
    const eventId =
      opts?.idempotencyKey ??
      `mcp-evt-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 10)}`;
    try {
      const mbKey = JSON.parse(readFileSync(keyPath, 'utf8')) as {
        readonly ipnsName: string;
        readonly privateKeyJwk: JsonWebKey;
      };
      const mailboxId = mbKey.ipnsName;
      const store = this.reservationStore;

      for (let attempt = 0; attempt < 32; attempt++) {
        const acq = await store.acquireReservation({
          mailboxId,
          eventId,
          writerId,
          threadId: opts?.threadId,
          originalAudience: opts?.originalAudience,
          destinationKeyId,
        });

        if (acq.status === 'other-reserved') {
          if (opts?.waitIfBusy !== false) {
            const waited = await store.waitForActiveTurn(mailboxId);
            if (waited) continue;
          }
          const waitDecision = evaluateGatewayMailboxDecision({ otherEventReserved: true });
          return {
            ok: false,
            decision: waitDecision,
            reservedByEventId: acq.reservation.eventId,
            reservation: acq.reservation,
          };
        }

        let res = acq.reservation;
        let myFenceToken = res.fenceToken;
        const endTurn = store.beginActiveTurn(mailboxId);
        try {
          if (res.outcomeUnknown) {
            const rec = await this.reconcileMcpHead({
              ipnsName: mailboxId,
              envelopeId: res.envelopeId ?? '',
              envelopeDigest: res.envelopeDigest ?? '',
              candidateSeq: res.nextSequence,
            });
            if (rec.status === 'committed' && rec.headEnvelopeId && rec.headEnvelopeDigest && rec.headEnvelopeJson) {
              const commitDecision = evaluateGatewayMailboxDecision({ verifiedCommittedRecord: true });
              await store.commitCheckpointAndRelease({
                mailboxId,
                reservationId: res.reservationId,
                fenceToken: myFenceToken,
                sequence: rec.headSeq,
                envelopeId: rec.headEnvelopeId,
                digest: rec.headEnvelopeDigest,
                envelopeJson: rec.headEnvelopeJson,
              });
              return {
                ok: true,
                decision: commitDecision,
                sequence: res.nextSequence,
                envelopeId: res.envelopeId ?? rec.headEnvelopeId,
                envelopeDigest: res.envelopeDigest ?? rec.headEnvelopeDigest,
              };
            }

            const verifiedSafeParentForReprepare = Boolean(
              rec.completeHistoryVerified &&
                rec.headSeq >= res.verifiedParentSeq &&
                rec.headEnvelopeId &&
                rec.headEnvelopeDigest &&
                rec.headEnvelopeJson,
            );
            if (rec.reservedRecordSuperseded && verifiedSafeParentForReprepare) {
              res = await store.fenceReservation({
                mailboxId,
                eventId,
                writerId,
                expectedFenceToken: myFenceToken,
              });
              myFenceToken = res.fenceToken;
              evaluateGatewayMailboxDecision({
                verifiedSafeCurrentParent: true,
                priorAttemptFenced: true,
                reservedRecordSuperseded: true,
              });
              await store.saveCheckpoint({
                schema: 'verdant/mailbox-checkpoint/1',
                mailboxId,
                sequence: rec.headSeq,
                fenceToken: myFenceToken,
                envelopeId: rec.headEnvelopeId!,
                digest: rec.headEnvelopeDigest!,
                envelopeJson: rec.headEnvelopeJson!,
                updatedAt: new Date().toISOString(),
              });
              res = await store.runLocked(mailboxId, () =>
                store.saveReservation(
                  {
                    ...res,
                    verifiedParentSeq: rec.headSeq,
                    verifiedParentEnvelopeId: rec.headEnvelopeId,
                    verifiedParentEnvelopeDigest: rec.headEnvelopeDigest,
                    verifiedParentEnvelopeJson: rec.headEnvelopeJson,
                    nextSequence: rec.headSeq + 1,
                  },
                  { expectedFenceToken: myFenceToken },
                ),
              );
            } else {
              const verifiedSafeParentForRetry = Boolean(
                !rec.conflictAtHighestSequence &&
                  ((res.verifiedParentSeq === 0 &&
                    (rec.headSeq === 0 || (rec.status === 'absent' && !rec.headEnvelopeDigest))) ||
                    (rec.headSeq === res.verifiedParentSeq &&
                      (!res.verifiedParentEnvelopeDigest ||
                        rec.headEnvelopeDigest === res.verifiedParentEnvelopeDigest))),
              );
              const sameReservedRecord = Boolean(
                res.candidateRecordBase64 &&
                  res.envelopeId &&
                  res.envelopeDigest &&
                  res.envelopeJson,
              );
              const reconcileDecision = evaluateGatewayMailboxDecision({
                outcomeUnknown: true,
                verifiedSafeCurrentParent: verifiedSafeParentForRetry,
                sameReservedRecord,
              });
              if (reconcileDecision === 'keepReservationAndReconcile') {
                return {
                  ok: false,
                  decision: reconcileDecision,
                  unknownOutcome: true,
                  envelopeId: res.envelopeId,
                  envelopeDigest: res.envelopeDigest,
                  reservation: res,
                };
              }
            }
          }

          if (
            evaluateGatewayMailboxDecision({
              reservationOwned: true,
              preparedBytesPersisted: Boolean(res.candidateRecordBase64 && res.envelopeJson),
            }) === 'prepareReservedRecord'
          ) {
            let prevState: {
              readonly sequence: number;
              readonly envelopeId: string;
              readonly digest: string;
              readonly envelopeJson: string;
            } | null = null;
            const cp = await store.loadCheckpoint(mailboxId);
            if (cp && cp.sequence > 0 && cp.envelopeJson) {
              prevState = {
                sequence: cp.sequence,
                envelopeId: cp.envelopeId,
                digest: cp.digest,
                envelopeJson: cp.envelopeJson,
              };
            }
            // Adopt any higher live head committed by another writer holding this mailbox key.
            try {
              const wasFollowed = this.followedMailboxes.has(mailboxId);
              const live = await this.readVerifiedMailboxResource(mailboxId);
              if (!wasFollowed) this.followedMailboxes.delete(mailboxId);
              if (live.sequence > (prevState?.sequence ?? 0)) {
                prevState = {
                  sequence: live.sequence,
                  envelopeId: live.envelope.id,
                  digest: live.envelope.digest,
                  envelopeJson: JSON.stringify(live.envelope),
                };
              }
            } catch {
              // Offline or fresh mailbox: keep verified checkpoint parent.
            }

            const signedDeps: SerializedSignedDependency[] = [];
            let prevField: Record<string, unknown> | undefined;
            if (!opts?.unlinkPrev && prevState?.envelopeJson && prevState.sequence > 0) {
              const prevPrepared = await prepareV2OnlyPartsSigned(te.encode(prevState.envelopeJson), 'prev');
              for (const sd of prevPrepared.signedRecords) {
                signedDeps.push({
                  ipnsName: sd.ipnsName,
                  recordBase64: Buffer.from(sd.recordBytes).toString('base64'),
                  role: sd.role,
                  partRef: sd.partRef,
                });
              }
              prevField = {
                seq: prevState.sequence,
                id: prevState.envelopeId,
                digest: prevState.digest,
                sha256: prevPrepared.sha256,
                parts: prevPrepared.parts,
              };
            }
            const nextSeq = (prevState?.sequence ?? 0) + 1;
            const signEnv = (body: Record<string, unknown>) =>
              createSignedEnvelopeV2(id, {
                destinationKeyId,
                deliveryClass: 'persistent',
                payloadKind: opts?.payloadKind ?? 'thread-event',
                payload: {
                  ipnsMailbox: mailboxId,
                  ...(prevField ? { prev: prevField } : {}),
                  ...body,
                },
              });
            let env = await signEnv({ relayPayload });
            let envJson = JSON.stringify(env);
            if (te.encode(envJson).byteLength > MAX_INLINE_ENVELOPE_BYTES || keyOrderConflict(env) !== null) {
              const payloadBytes = te.encode(JSON.stringify(relayPayload));
              const stored = await prepareV2OnlyPartsSigned(payloadBytes, 'part');
              for (const sd of stored.signedRecords) {
                signedDeps.push({
                  ipnsName: sd.ipnsName,
                  recordBase64: Buffer.from(sd.recordBytes).toString('base64'),
                  role: sd.role,
                  partRef: sd.partRef,
                });
              }
              env = await signEnv({
                relayPayloadRef: { sha256: stored.sha256, bytes: payloadBytes.byteLength, parts: stored.parts },
              });
              envJson = JSON.stringify(env);
            }
            const rec = await createSignedIpnsV2Record({
              privateKeyJwk: mbKey.privateKeyJwk,
              value: `/ipfs/${encodeIdentityCidV1(te.encode(envJson))}`,
              sequence: nextSeq,
              ttlMs: 60_000,
              v2Only: true,
            });
            res = await store.runLocked(mailboxId, () =>
              store.saveReservation(
                {
                  ...res,
                  verifiedParentSeq: prevState?.sequence ?? 0,
                  ...(prevState
                    ? {
                        verifiedParentEnvelopeId: prevState.envelopeId,
                        verifiedParentEnvelopeDigest: prevState.digest,
                        verifiedParentEnvelopeJson: prevState.envelopeJson,
                      }
                    : {}),
                  nextSequence: nextSeq,
                  envelopeId: env.id,
                  envelopeDigest: env.digest,
                  envelopeJson: envJson,
                  candidateRecordBase64: Buffer.from(rec).toString('base64'),
                  signedDependencies: signedDeps,
                  state: 'prepared',
                  outcomeUnknown: false,
                },
                { expectedFenceToken: myFenceToken },
              ),
            );
          }

          const selection = selectEligibleIpnsWriters(this.getWriteRoutes(), {
            nowMs,
            operation: 'ipns:write',
          });
          if (selection.eligible.length === 0) {
            const reason =
              selection.skipped.map((s) => `${s.route.url}: ${s.reason}`).join('; ') || 'all IPNS writers cooled/denied';
            this.emitLogAlert('warning', 'verdant.mailbox', {
              uri: `verdant://mailbox/${mailboxId}`,
              reason,
            });
            return {
              ok: false,
              decision: evaluateGatewayMailboxDecision({ reservationOwned: true, preparedBytesPersisted: true }),
              envelopeId: res.envelopeId,
              envelopeDigest: res.envelopeDigest,
              reservation: res,
              failure: {
                stage: 'preflight-or-network',
                operation: 'ipns:write',
                host: this.delegatedRoutingUrl,
                status: selection.scopeDenied ? 403 : 429,
                exposedRetryAfterSec:
                  selection.skipped[0]?.cooldownRemainingMs > 0
                    ? Math.ceil(selection.skipped[0].cooldownRemainingMs / 1000)
                    : null,
                opaqueNetworkError: false,
                scopeDenied: selection.scopeDenied,
                indeterminateOutcome: false,
              },
            };
          }

          // Check fence atomically right before network PUT.
          await store.runLocked(mailboxId, async () => {
            const latest = await store.loadReservation(mailboxId);
            if (!latest || latest.reservationId !== res.reservationId || latest.fenceToken !== myFenceToken) {
              throw new Error(`refused ERR_STALE_FENCE_TOKEN: reservation fenced before publish`);
            }
            await store.saveReservation(
              { ...latest, state: 'publishing' },
              { expectedFenceToken: myFenceToken },
            );
          });

          const recBytes = new Uint8Array(Buffer.from(res.candidateRecordBase64!, 'base64'));
          const depRecords = (res.signedDependencies ?? []).map((d) => ({
            ipnsName: d.ipnsName,
            recordBytes: new Uint8Array(Buffer.from(d.recordBase64, 'base64')),
          }));
          const attemptsPerWriter = this.putMaxAttempts ?? (selection.eligible.length > 1 ? 1 : 2);
          let lastFailure: TransportFailureDetail | undefined;

          for (const writer of selection.eligible) {
            try {
              for (const dep of depRecords) {
                await publishIpnsRecordDelegated(writer.url, dep.ipnsName, dep.recordBytes, this.fetchImpl, {
                  stage: 'dependency-put',
                  throttleScope: writer.throttleScope,
                  maxAttempts: attemptsPerWriter,
                  nowMs,
                });
              }
              await publishIpnsRecordDelegated(writer.url, mailboxId, recBytes, this.fetchImpl, {
                stage: 'head-put',
                throttleScope: writer.throttleScope,
                maxAttempts: attemptsPerWriter,
                nowMs,
              });
              await store.commitCheckpointAndRelease({
                mailboxId,
                reservationId: res.reservationId,
                fenceToken: myFenceToken,
                sequence: res.nextSequence,
                envelopeId: res.envelopeId!,
                digest: res.envelopeDigest!,
                envelopeJson: res.envelopeJson!,
              });
              return {
                ok: true,
                decision: evaluateGatewayMailboxDecision({ verifiedCommittedRecord: true }),
                committedWriterUrl: writer.url,
                sequence: res.nextSequence,
                envelopeId: res.envelopeId,
                envelopeDigest: res.envelopeDigest,
              };
            } catch (pubErr) {
              const detail: TransportFailureDetail =
                pubErr instanceof TransportFailureError
                  ? pubErr.detail
                  : {
                      stage: 'head-put',
                      operation: 'ipns:write',
                      host: writer.url,
                      status: null,
                      browserError: pubErr instanceof Error ? pubErr.message : String(pubErr),
                      exposedRetryAfterSec: null,
                      opaqueNetworkError: false,
                      scopeDenied: false,
                      indeterminateOutcome: /timeout|timed out|abort/i.test(String(pubErr)),
                    };
              lastFailure = detail;
              this.emitLogAlert('warning', 'verdant.mailbox', {
                uri: `verdant://mailbox/${mailboxId}`,
                reason: pubErr instanceof Error ? pubErr.message : `publish refused on ${writer.url}`,
              });
              if (detail.indeterminateOutcome && detail.stage === 'head-put') {
                await store.runLocked(mailboxId, async () => {
                  const latest = await store.loadReservation(mailboxId);
                  if (!latest || latest.reservationId !== res.reservationId || latest.fenceToken !== myFenceToken) {
                    throw new Error(`refused ERR_STALE_FENCE_TOKEN: reservation fenced during indeterminate publish`);
                  }
                  await store.saveReservation(
                    { ...latest, state: 'unknown', outcomeUnknown: true },
                    { expectedFenceToken: myFenceToken },
                  );
                });
                return {
                  ok: false,
                  decision: evaluateGatewayMailboxDecision({ outcomeUnknown: true }),
                  unknownOutcome: true,
                  envelopeId: res.envelopeId,
                  envelopeDigest: res.envelopeDigest,
                  reservation: (await store.loadReservation(mailboxId)) ?? res,
                  failure: detail,
                };
              }
            }
          }

          await store.runLocked(mailboxId, async () => {
            const latest = await store.loadReservation(mailboxId);
            if (latest && latest.reservationId === res.reservationId && latest.fenceToken === myFenceToken) {
              await store.saveReservation(
                { ...latest, state: 'prepared', outcomeUnknown: false },
                { expectedFenceToken: myFenceToken },
              );
            }
          });
          return {
            ok: false,
            decision: evaluateGatewayMailboxDecision({ reservationOwned: true, preparedBytesPersisted: true }),
            envelopeId: res.envelopeId,
            envelopeDigest: res.envelopeDigest,
            reservation: (await store.loadReservation(mailboxId)) ?? res,
            failure: lastFailure,
          };
        } finally {
          endTurn();
        }
      }
      return {
        ok: false,
        decision: evaluateGatewayMailboxDecision({ otherEventReserved: true }),
      };
    } catch (err) {
      return {
        ok: false,
        failure: {
          stage: 'preflight-or-network',
          operation: 'ipns:write',
          host: this.delegatedRoutingUrl,
          status: null,
          browserError: err instanceof Error ? err.message : String(err),
          exposedRetryAfterSec: null,
          opaqueNetworkError: false,
          scopeDenied: false,
          indeterminateOutcome: false,
        },
      };
    }
  }

  private upsertOutboxEntry(entry: McpDurableOutboxEntry): McpDurableOutboxEntry | null {
    this.importLegacyOutbox();
    return this.nativeOutbox.putEntry(entry);
  }

  private removeOutboxEntry(entry: McpDurableOutboxEntry): void {
    this.nativeOutbox.retire(entry);
  }

  private async canReencloseGovernance(id: PrismInstanceIdentity, thread: UniversalThreadRecord,
      payload: Readonly<Record<string, unknown>>): Promise<boolean> {
    if (payload.type !== 'verdant/thread-event/1' || !this.isThreadMember(thread,id.prismId)) return false;
    const event = payload.event as UniversalThreadEvent | undefined;
    if (event?.kind !== 'frame-update' || event.threadId !== thread.id) return false;
    const allowed = [SPACE_PROPOSAL_SCHEMA, SPACE_REVISION_SCHEMA, SPACE_AGREEMENT_SCHEMA,
      SPACE_GATE_RECEIPT_SCHEMA, SPACE_PROMOTION_SCHEMA, SPACE_STEWARD_SIGNATURE_SCHEMA, SPACE_WITHDRAWAL_SCHEMA] as readonly unknown[];
    if (!isStewardGovernanceEvent(event) && !allowed.includes(event.data?.schema)) return false;
    const admitted = this.readThreadEvents(thread.id).find(e => e.id === event.id);
    return !!admitted && canonicalJson(admitted) === canonicalJson(event) && (await verifyStitchEventSignature(event)).ok;
  }

  /**
   * Thread traffic leaves this node only sealed to every participant. Persists the signed event,
   * sealed payload, frozen audience, and receipts BEFORE transport, and NEVER drops failed sends.
   */
  private async publishThreadPayloadSealed(
    id: PrismInstanceIdentity,
    threadId: string,
    inner: Readonly<Record<string, unknown>>,
    existing?: McpDurableOutboxEntry,
    onSealed?: (sealed: SealedChatEnvelopePayload) => void,
    newlySigned = false,
  ): Promise<
    | { readonly state: 'sealed'; readonly committedWriterUrl?: string; readonly committedSeq?: number }
    | { readonly state: 'held'; readonly waitingForKeys: readonly string[] }
    | { readonly state: 'queued'; readonly waitingForKeys: readonly string[]; readonly pendingRecipients?: readonly string[]; readonly failure?: TransportFailureDetail }
  > {
    const initialSend = !existing;
    const thread = this.readThread(threadId);
    const participants = thread ? thread.participants.map(p => p.prismId) : [];
    const currentAudience = [...new Set(participants)].sort();
    const event = inner.event as UniversalThreadEvent | undefined;
    const historical = !!event && event.mlsEpoch !== thread?.mlsEpoch;
    const reenclosureKey = () => blake3Digest(canonicalJson({threadId,inner,epoch:thread?.mlsEpoch,audience:currentAudience}));
    let idempotencyKey = existing?.idempotencyKey ?? blake3Digest(canonicalJson({threadId,inner}));
    if (historical && (newlySigned || existing) &&
        (!thread || idempotencyKey !== reenclosureKey() || !(await this.canReencloseGovernance(id,thread,inner)))) {
      if (existing) this.upsertOutboxEntry({...existing,needsReview:true});
      return {state:'held',waitingForKeys:[]};
    }
    if (!existing) {
      this.importLegacyOutbox();
      let persisted = this.nativeOutbox.get(idempotencyKey);
      const changedAudience = persisted && canonicalJson(persisted.entry.originalAudience) !== canonicalJson(currentAudience);
      if (!newlySigned && thread && (changedAudience || historical)) {
        if (!(await this.canReencloseGovernance(id, thread, inner))) return {state:'held',waitingForKeys:[]};
        // A roster/snapshot publisher may explicitly re-enclose an existing signed declaration
        // for a newly admitted member. Its receipts and ciphertext belong to this audience alone.
        idempotencyKey = reenclosureKey();
        persisted = this.nativeOutbox.get(idempotencyKey);
      }
      if (persisted?.retired) return {state:'sealed'};
      existing = persisted?.entry;
    }
    // The signed binding survives crash recovery and retries of the durable outbox.
    const binding = event?.kind === 'message' ? event.data?.replyRoomBinding : undefined;
    const matches = (room: UniversalThreadRecord | null | undefined) => binding === undefined ||
      (!!room && room.mlsEpoch === event?.mlsEpoch && roomReplyBinding(room) === binding);
    if (!matches(thread)) {
      if (existing) this.upsertOutboxEntry({...existing, needsReview:true});
      if (initialSend) throw Error(CHANGED_ROOM);
      return {state:'held', waitingForKeys:[]};
    }
    const outboxId = existing?.outboxId ?? `outbox-${idempotencyKey.slice(7, 19)}`;

    if (existing && thread && !existing.needsReview) {
      const same =
        existing.originalAudience.length === currentAudience.length &&
        existing.originalAudience.every((p, idx) => p === currentAudience[idx]);
      if (!same) {
        this.upsertOutboxEntry({ ...existing, needsReview: true });
        return { state: 'held', waitingForKeys: [] };
      }
    }
    if (existing?.needsReview) {
      return { state: 'held', waitingForKeys: [] };
    }

    const claimKey = idempotencyKey;
    if (this.activeOutboxClaims.has(claimKey)) {
      return { state: 'queued', waitingForKeys: existing?.waitingForKeys ?? [] };
    }
    this.activeOutboxClaims.add(claimKey);
    try {
      const missing = thread
        ? this.getStudioAdapter().missingRecipientKeys(participants, id.prismId)
        : ['(thread record not held)'];

      let sealed = existing?.sealedChat && missing.length === existing.waitingForKeys.length
        ? (existing.sealedChat as Awaited<ReturnType<ReturnType<VerdantMcpRuntime['getStudioAdapter']>['sealChatForParticipants']>>)
        : missing.length
          ? null
          : await this.getStudioAdapter().sealChatForParticipants({ threadId, participantPrismIds: participants, innerPayload: inner });

      const current = this.readThread(threadId);
      if (!matches(current) || (thread && (!current || roomReplyBinding(thread) !== roomReplyBinding(current)))) {
        if (existing) this.upsertOutboxEntry({...existing, needsReview:true});
        if (initialSend && binding !== undefined) throw Error(CHANGED_ROOM);
        return {state:'held', waitingForKeys:[]};
      }

      const intendedRecipients = (existing?.originalAudience ?? currentAudience).filter((p) => p !== id.prismId);
      const existingReceipts = existing?.receipts ?? {};

      if (!sealed) {
        const waitingForKeys = missing.length ? missing : participants.filter((p) => p !== id.prismId);
        const heldEntry: McpDurableOutboxEntry = {
          outboxId,
          idempotencyKey,
          threadId,
          senderPrismId: id.prismId,
          inner,
          originalAudience: existing?.originalAudience ?? currentAudience,
          intendedRecipients,
          sealedChat: null,
          waitingForKeys,
          receipts: existingReceipts,
          pendingRecipients: intendedRecipients.filter((p) => !existingReceipts[p]),
          publicationState: existing?.publicationState ?? 'pending',
          needsReview: false,
          at: existing?.at ?? new Date().toISOString(),
        };
        this.upsertOutboxEntry(heldEntry);
        return { state: 'held', waitingForKeys };
      }

      // Persist signed + sealed entry BEFORE transport!
      let workingEntry: McpDurableOutboxEntry = {
        outboxId,
        idempotencyKey,
        threadId,
        senderPrismId: id.prismId,
        inner,
        originalAudience: existing?.originalAudience ?? currentAudience,
        intendedRecipients,
        sealedChat: sealed,
        waitingForKeys: [],
        receipts: { ...existingReceipts },
        pendingRecipients: intendedRecipients.filter((p) => !existingReceipts[p]),
        publicationState: existing?.publicationState ?? 'pending',
        ...(existing?.committedSeq !== undefined ? { committedSeq: existing.committedSeq } : {}),
        ...(existing?.committedWriterUrl ? { committedWriterUrl: existing.committedWriterUrl } : {}),
        ...(existing?.envelopeId ? { envelopeId: existing.envelopeId } : {}),
        ...(existing?.envelopeDigest ? { envelopeDigest: existing.envelopeDigest } : {}),
        ...(existing?.preparedDependencies ? { preparedDependencies: existing.preparedDependencies } : {}),
        ...(existing?.preparedRecordBase64 ? { preparedRecordBase64: existing.preparedRecordBase64 } : {}),
        ...(existing?.preparedEnvelopeJson ? { preparedEnvelopeJson: existing.preparedEnvelopeJson } : {}),
        needsReview: false,
        at: existing?.at ?? new Date().toISOString(),
      };
      const saved = this.upsertOutboxEntry(workingEntry);
      if (!saved) return {state:'sealed'};
      if (saved.needsReview) return {state:'held', waitingForKeys:[]};
      workingEntry = saved;
      sealed = saved.sealedChat as typeof sealed;
      onSealed?.(sealed);

      // Parallel independent evaluation: mailbox publication/reconciliation + directRecipient dispatch!
      let pubRes: Awaited<ReturnType<VerdantMcpRuntime['publishRelayPayloadToPublicIpns']>> | null = null;
      const sendDecision =
        workingEntry.publicationState !== 'committed'
          ? evaluateGatewaySendDecision({
              audienceChanged: workingEntry.needsReview,
              allRecipientReceipts: false,
              headOutcomeUnknown: workingEntry.publicationState === 'unknown',
              writerReady: true,
            })
          : 'complete';

      const mailboxPromise =
        sendDecision === 'requestMailboxPublication' || sendDecision === 'reconcileHead'
          ? this.publishRelayPayloadToPublicIpns(
              id,
              threadId,
              { type: ENCRYPTED_CHAT_SCHEMA, sealedChat: sealed },
              {
                payloadKind: 'mls-ciphertext',
                idempotencyKey: workingEntry.idempotencyKey,
                threadId,
                originalAudience: workingEntry.originalAudience,
                waitIfBusy: true,
              },
            )
          : Promise.resolve(null);

      const directPromise =
        workingEntry.pendingRecipients.length > 0
          ? this.dispatchMcpDirectRecipientsParallel(workingEntry)
          : Promise.resolve({ ...workingEntry.receipts });

      const [mbResult, nextReceipts] = await Promise.all([mailboxPromise, directPromise]);
      pubRes = mbResult;

      const remaining = workingEntry.intendedRecipients.filter((p) => !nextReceipts[p]);
      workingEntry = { ...workingEntry, receipts: nextReceipts, pendingRecipients: remaining };

      if (pubRes?.ok) {
        workingEntry = {
          ...workingEntry,
          publicationState: 'committed',
          committedSeq: pubRes.sequence ?? workingEntry.committedSeq,
          committedWriterUrl: pubRes.committedWriterUrl,
          envelopeId: pubRes.envelopeId ?? workingEntry.envelopeId,
          envelopeDigest: pubRes.envelopeDigest ?? workingEntry.envelopeDigest,
          preparedDependencies: undefined,
          preparedRecordBase64: undefined,
          preparedEnvelopeJson: undefined,
          lastFailure: undefined,
        };
        if (workingEntry.pendingRecipients.length === 0) {
          this.removeOutboxEntry(workingEntry);
        } else {
          this.upsertOutboxEntry(workingEntry);
        }
        return {
          state: 'sealed',
          ...(pubRes.committedWriterUrl ? { committedWriterUrl: pubRes.committedWriterUrl } : {}),
          ...(pubRes.sequence !== undefined ? { committedSeq: pubRes.sequence } : {}),
        };
      }

      if (pubRes) {
        workingEntry = {
          ...workingEntry,
          publicationState: pubRes.unknownOutcome ? 'unknown' : 'pending',
          ...(pubRes.decision !== 'waitForMailbox' && pubRes.reservation?.nextSequence !== undefined
            ? { committedSeq: pubRes.reservation.nextSequence }
            : {}),
          ...(pubRes.decision !== 'waitForMailbox' && (pubRes.envelopeId || pubRes.reservation?.envelopeId)
            ? { envelopeId: pubRes.envelopeId ?? pubRes.reservation?.envelopeId }
            : {}),
          ...(pubRes.decision !== 'waitForMailbox' && (pubRes.envelopeDigest || pubRes.reservation?.envelopeDigest)
            ? { envelopeDigest: pubRes.envelopeDigest ?? pubRes.reservation?.envelopeDigest }
            : {}),
          lastFailure: pubRes.failure,
        };
      }

      const mbId = this.getLocalMailboxIpnsName();
      const activeRes = mbId ? await this.reservationStore.loadReservation(mbId) : null;
      const mailboxReservedForEvent =
        workingEntry.publicationState === 'unknown' ||
        Boolean(activeRes && activeRes.eventId === workingEntry.idempotencyKey);
      if (remaining.length === 0 && !mailboxReservedForEvent) {
        this.removeOutboxEntry(workingEntry);
        return { state: 'sealed' };
      }

      this.upsertOutboxEntry(workingEntry);
      return {
        state: 'queued',
        waitingForKeys: [],
        pendingRecipients: workingEntry.pendingRecipients,
        ...(workingEntry.lastFailure ? { failure: workingEntry.lastFailure } : {}),
      };
    } finally {
      this.activeOutboxClaims.delete(claimKey);
    }
  }

  /**
   * Sends every durable queued / held draft whose writers or recipient keys are ready (`NS-3`/`NS-6`).
   * Never drops queued items on 429, timeout, or partial part failures.
   */
  async retryHeldSends(): Promise<{ readonly sent: number; readonly held: number }> {
    const id = await this.ensureInitialized();
    await this.recoverSignedArchives(id);
    this.importLegacyOutbox();
    this.nativeOutbox.importFile(HELD_SENDS_FILE, contents => {
      const entries: McpDurableOutboxEntry[] = [];
      for (const line of contents.split('\n').filter(l => l.trim())) {
        let parsed: {threadId:string; inner:Record<string, unknown>; waitingForKeys?:string[];at?:string};
        try { parsed = JSON.parse(line); } catch { continue; } // The unmodified source file preserves truncated lines.
        if (typeof parsed?.threadId !== 'string' || !parsed.inner) continue;
        const thread = this.readThread(parsed.threadId);
        const unsigned = this.outboxIntent(id, parsed.threadId, parsed.inner, thread, parsed.at);
        entries.push({...unsigned, waitingForKeys:parsed.waitingForKeys ?? []});
      }
      return entries;
    });
    const entriesRaw = this.readDurableOutbox();
    if (entriesRaw.length === 0) return { sent: 0, held: 0 };
    const mbId = this.getLocalMailboxIpnsName();
    const activeRes = mbId ? await this.reservationStore.loadReservation(mbId) : null;
    const entries = activeRes
      ? [
          ...entriesRaw.filter((e) => e.idempotencyKey === activeRes.eventId),
          ...entriesRaw.filter((e) => e.idempotencyKey !== activeRes.eventId),
        ]
      : entriesRaw;
    let sent = 0;
    let remaining = 0;
    for (const entry of entries) {
      if (entry.publicationState === 'committed' && entry.waitingForKeys.length === 0 && !entry.needsReview) {
        // Already committed head; only retry direct delivery if recipients still lack receipts
        if (entry.pendingRecipients.length > 0 && entry.sealedChat) {
          await this.publishThreadPayloadSealed(id, entry.threadId, entry.inner, entry);
        }
        continue;
      }
      const res = await this.publishThreadPayloadSealed(id, entry.threadId, entry.inner, entry);
      if (res.state === 'sealed') {
        sent += 1;
      } else {
        remaining += 1;
      }
    }
    return { sent, held: remaining };
  }

  private lastDelivery:
    | { readonly state: 'sealed'; readonly push?: 'stored'; readonly committedWriterUrl?: string; readonly committedSeq?: number }
    | { readonly state: 'held'; readonly waitingForKeys: readonly string[] }
    | { readonly state: 'queued'; readonly waitingForKeys: readonly string[]; readonly pendingRecipients?: readonly string[]; readonly failure?: TransportFailureDetail }
    | null = null;

  private async publishThreadEventToPublicIpns(
    id: PrismInstanceIdentity,
    event: UniversalThreadEvent,
  ): Promise<void> {
    const inner = { type: 'verdant/thread-event/1', event };
    const route = this.pairedPush;
    if (event.kind !== 'message' || route?.route.threadId !== event.threadId || !route.active()) {
      this.lastDelivery = await this.publishThreadPayloadSealed(id, event.threadId, inner, undefined, undefined, true);
      return;
    }
    this.lastDelivery = await sendAlongsidePairedChat<NonNullable<VerdantMcpRuntime['lastDelivery']>>(
      (onSealed) => this.publishThreadPayloadSealed(id, event.threadId, inner, undefined, onSealed, true),
      async (sealed) => {
        if (!route.active()) throw new Error('Chat authorization changed');
        await postPairedChat(route.route, id, sealed, event.id);
        return { state: 'sealed', push: 'stored' };
      },
    );
  }

  /** Mailboxes of the other participants in threads this node is a member of. */
  private memberMailboxes(self: string): string[] {
    const profiles = this.getStudioAdapter().readPeerProfilesForFollow();
    const out = new Set<string>();
    for (const t of this.readThreads()) {
      if (!t.participants.some((p) => p.prismId === self)) continue;
      for (const p of t.participants) {
        // Profile first, else the roster's mailbox hint (what is read there must still be signed by them).
        const hint = (p as { ipnsMailbox?: unknown }).ipnsMailbox;
        const mb = profiles[p.prismId]?.ipnsMailbox ?? (typeof hint === 'string' && /^k51[0-9a-z]{50,70}$/.test(hint) ? hint : undefined);
        if (p.prismId !== self && mb) out.add(mb);
      }
    }
    return [...out];
  }

  private readonly seenIpnsEnvelopeDigests = new Set<string>();
  private readonly pendingIpnsPredecessors = new Map<string, Map<string, IpnsPrevLocator>>();
  /** Verified envelopes whose payload parts could not be read yet; retried on every sync. */
  private readonly unresolvedIpnsEnvelopes = new Map<string, VerdantEnvelopeV2>();

  /**
   * Discovers and ingests verified thread-created/updated records AND thread events directly
   * from participants' public-IPFS IPNS V2 mailboxes (starting with Alex's k51...zc13), walking
   * `prev` chains so fresh cloud agents with an empty DATA_DIR discover threads without ntfy.
   */
  /** Steward grants folded from every held thread; bootstraps count only from release steward keys. */
  heldStewardship(): StewardshipState {
    const rt = this as unknown as { readThreads(): { id: string }[]; readThreadEvents(t: string): UniversalThreadEvent[] };
    const events = rt.readThreads().flatMap((t) => rt.readThreadEvents(t.id));
    return foldStewardship(events as never, signedByKeys(this.owners));
  }

  private stewardLookups(threadId?: string) {
    const s = this.heldStewardship();
    return {
      stewardsOf: (context: string, at: number) => stewardsOf(s.grants, context, at),
      threshold: (context: string) => s.thresholds[context],
      maySign: (signer: string, context: string, at: number) =>
        mayAct(s.grants, signer, context, 'publish', at).ok,
      verifyGateReceipt: (r: ReleaseGateReceipt) => this.verifyReleaseReceipt(threadId, r),
      requiredGates: (
        context: string,
        proposal: { readonly declaredGates: readonly string[] },
      ) =>
        context === 'releases'
          ? [...new Set([...REQUIRED_RELEASE_GATES, ...proposal.declaredGates])]
          : proposal.declaredGates,
    };
  }

  /** All steward governance records (`bootstrap`, `enrollment`, `grant`, `threshold`, `part-seal`) in a thread. */
  threadGovernanceEvents(threadId: string): UniversalThreadEvent[] {
    return this.readThreadEvents(threadId).filter(isStewardGovernanceEvent);
  }

  /** Distribute all steward governance records of a thread as a sealed snapshot for late-joining nodes (GOV-1). */
  async publishThreadGovernanceSnapshot(threadId: string): Promise<{ readonly published: boolean; readonly count: number }> {
    const id = await this.ensureInitialized();
    const thread = this.readThread(threadId);
    if (!thread) return { published: false, count: 0 };
    const governanceEvents = this.threadGovernanceEvents(threadId);
    if (governanceEvents.length === 0) return { published: false, count: 0 };
    const delivery = await this.publishThreadPayloadSealed(id, threadId, {
      type: 'verdant/thread-snapshot/1',
      thread,
      governanceEvents,
    });
    if (this.streamState?.doc.syncTopic) {
      const relayUrl = this.streamState.doc.stitchRelay ?? '';
      const isRetiredNtfy =
        !this.customRelayInjected &&
        /^https?:\/\/([^/]+\.)?ntfy\.sh(\/|$)/i.test(relayUrl.trim());
      if (!isRetiredNtfy) {
        try {
          await this.relay.publish(this.streamState.doc.syncTopic, {
            type: 'verdant/thread-snapshot/1',
            thread,
            governanceEvents,
          });
        } catch {
          // Offline tolerance
        }
      }
    }
    return { published: delivery.state === 'sealed', count: governanceEvents.length };
  }

  private async ingestGovernanceEvents(
    thread: UniversalThreadRecord,
    governanceEvents: readonly UniversalThreadEvent[] | undefined,
    pinnedKeys: Map<string, string>,
    refused: Array<{ readonly eventId: string; readonly reason: string }>,
  ): Promise<number> {
    if (!Array.isArray(governanceEvents) || governanceEvents.length === 0) return 0;
    let added = 0;
    for (const govEv of governanceEvents) {
      if (!govEv || govEv.threadId !== thread.id || !isStewardGovernanceEvent(govEv)) continue;
      if (this.getRevokedHelperPrismIds().has(govEv.senderPrismId)) {
        refused.push({
          eventId: govEv.id ?? 'gov-event',
          reason: `refused ERR_HELPER_REVOKED: sender ${govEv.senderPrismId} is revoked`,
        });
        continue;
      }
      const verdict = await verifyStitchThreadEvent({
        event: govEv,
        thread,
        pinnedKeys,
      });
      if (!verdict.ok) {
        refused.push({
          eventId: govEv.id || 'gov-event',
          reason: verdict.reason ?? 'refused: governance event failed verification',
        });
        continue;
      }
      if (verdict.keyThumbprint && !pinnedKeys.has(govEv.senderPrismId)) {
        pinnedKeys.set(govEv.senderPrismId, verdict.keyThumbprint);
      }
      const beforeCount = this.readThreadEvents(thread.id).length;
      this.appendThreadEvent(thread.id, govEv);
      if (this.readThreadEvents(thread.id).length > beforeCount) {
        added += 1;
      }
    }
    return added;
  }

  /** One step of a VerdantUI Space proposal (see src/engine/verdantSpaceProposals.ts). */
  async spaceProposalStep(args: Record<string, unknown>): Promise<unknown> {
    const threadId = String(args.threadId ?? '');
    const proposalId = String(args.proposalId ?? '');
    const action = String(args.action ?? '');
    const events = (this as unknown as { readThreadEvents(t: string): UniversalThreadEvent[] }).readThreadEvents(threadId);
    const self = (await this.ensureInitialized()).prismId;
    const [state] = foldSpaceProposals(
      events.filter((e) => (e.data as { proposalId?: unknown } | undefined)?.proposalId === proposalId),
      this.stewardLookups(threadId),
    );
    if (args.humanSigningSubject !== undefined && (action !== 'sign' || state?.context !== 'releases')) {
      throw new Error('QUALIFICATION_REFUSED a human signing request must name a release signature');
    }
    const latest = state?.revisions[state.revisions.length - 1];
    const digestOf = (title: string, summary: string, body: unknown, parent: string | null) =>
      blake3Digest(canonicalJson({ proposalId, title, summary, body: body ?? {}, parent }));
    let data: Record<string, unknown>;
    let text: string;
    let kind: 'frame-update' | 'message' = 'frame-update';
    if (action === 'create') {
      if (state) throw new Error(`refused ERR_PROPOSAL_EXISTS: ${proposalId}`);
      const refiners = Array.isArray(args.refiners) ? args.refiners.map(String) : [];
      if (!refiners.includes(self)) throw new Error('refused ERR_NOT_REFINER: the creator must be one of the refiners');
      const title = String(args.title ?? '');
      const summary = String(args.summary ?? '');
      const requiredGates = Array.isArray(args.requiredGates) ? args.requiredGates.map(String).filter(Boolean) : undefined;
      data = {
        schema: SPACE_PROPOSAL_SCHEMA,
        proposalId,
        context: String(args.context ?? ''),
        refiners,
        ...(requiredGates ? { requiredGates } : {}),
        title,
        summary,
        body: args.body ?? {},
        digest: digestOf(title, summary, args.body, null),
      };
      text = `Space proposal ${proposalId}: ${title}`;
    } else {
      if (!state || !latest) throw new Error(`refused ERR_NO_PROPOSAL: ${proposalId} is not in ${threadId}`);
      if (action === 'qualification') {
        const thread = this.readThread(threadId);
        if (!thread || !this.isThreadMember(thread,self) || this.getRevokedHelperPrismIds().has(self))
          throw new Error('refused: current Space membership required');
        if (state.context !== 'releases') throw new Error('refused: expected a releases proposal');
        if (args.revisionDigest !== undefined && args.revisionDigest !== latest.digest)
          throw new Error('refused ERR_REVISION_DIGEST_MISMATCH: select the current revision');
        try {
          return await this.requireQualifiedRelease(threadId,proposalId,latest.digest,
            [...new Set([...REQUIRED_RELEASE_GATES,...state.requiredGates])],state.gateReceipts,latest.body);
        } catch (error) {
          const reason=error instanceof Error ? error.message : '';
          if (!/^QUALIFICATION_(PENDING|REFUSED) /.test(reason)) throw error;
          return {status:reason.startsWith('QUALIFICATION_PENDING')?'pending':'refused',threadId,proposalId,
            revisionDigest:latest.digest,reason:reason.slice(reason.indexOf(' ')+1)};
        }
      }
      if (action === 'revise') {
        const title = String(args.title ?? latest.title);
        const summary = String(args.summary ?? latest.summary);
        const requiredGates = Array.isArray(args.requiredGates) ? args.requiredGates.map(String).filter(Boolean) : undefined;
        data = {
          schema: SPACE_REVISION_SCHEMA,
          proposalId,
          revision: latest.number + 1,
          parent: latest.digest,
          ...(requiredGates ? { requiredGates } : {}),
          title,
          summary,
          body: args.body ?? latest.body ?? {},
          digest: digestOf(title, summary, args.body ?? latest.body, latest.digest),
        };
        text = `Revision ${latest.number + 1} of ${proposalId}`;
      } else if (action === 'agree' || action === 'promote' || action === 'sign') {
        const suppliedDigest = typeof args.revisionDigest === 'string' ? args.revisionDigest.trim() : '';
        if (suppliedDigest && suppliedDigest !== latest.digest) {
          throw new Error(
            `refused ERR_REVISION_DIGEST_MISMATCH: supplied revisionDigest does not match latest revision (${latest.digest})`,
          );
        }
        let signingRequestId: string | undefined;
        if (action === 'sign' && state?.context === 'releases') {
          const run = await this.requireQualifiedRelease(threadId, proposalId, latest.digest,
            [...new Set([...REQUIRED_RELEASE_GATES, ...state.requiredGates])], state.gateReceipts, latest.body);
          if (args.humanSigningSubject !== undefined) {
            const subject = args.humanSigningSubject as Record<string, unknown> | null;
            const room = this.readThread(threadId);
            if (!subject || subject.viewerPrismId !== self || this.preSignReader?.authenticatedViewer() !== self ||
                !room?.participants.some(p => p.prismId === self && p.kind === 'human')) {
              throw new Error('QUALIFICATION_REFUSED authenticated human signer does not match this session');
            }
            if (suppliedDigest !== latest.digest || subject.runId !== run.runId ||
                subject.candidateCommit !== run.candidateCommit || subject.candidateTree !== run.candidateTree) {
              throw new Error('ERR_SIGNING_REQUEST_MISMATCH: refresh the qualified release subject before signing');
            }
          }
          signingRequestId = this.deliveredSigningRequest(run, self, true);
          if (typeof args.signingRequestId !== 'string' || args.signingRequestId.length === 0) {
            throw new Error('QUALIFICATION_PENDING awaiting the request shown to the steward');
          }
          if (args.signingRequestId !== signingRequestId) {
            throw new Error('ERR_SIGNING_REQUEST_MISMATCH: refresh the release request before signing');
          }
        }
        const schema = action === 'agree' ? SPACE_AGREEMENT_SCHEMA : action === 'promote' ? SPACE_PROMOTION_SCHEMA : SPACE_STEWARD_SIGNATURE_SCHEMA;
        data = { schema, proposalId, revisionDigest: latest.digest, ...(signingRequestId ? { signingRequestId } : {}) };
        text = `${action === 'agree' ? 'Agree to' : action === 'promote' ? 'Promote' : 'Steward signature on'} ${proposalId} revision ${latest.number}`;
      } else if (action === 'gate-receipt') {
        const revisionDigest = typeof args.revisionDigest === 'string' && args.revisionDigest ? args.revisionDigest : latest.digest;
        if (Array.isArray(args.gates) && args.gates.length > 0) {
          data = { schema: SPACE_GATE_RECEIPT_SCHEMA, proposalId, revisionDigest, gates: args.gates };
          text = `Gate receipts (${args.gates.length}) for ${proposalId} revision ${latest.number}`;
        } else {
          const gate = String(args.gate ?? '').trim();
          if (!gate) throw new Error('refused ERR_MISSING_GATE: give gate or gates[]');
          const ok = args.ok === true;
          data = {
            schema: SPACE_GATE_RECEIPT_SCHEMA,
            proposalId,
            revisionDigest,
            gate,
            ok,
            ...(typeof args.ms === 'number' ? { ms: args.ms } : {}),
            ...(typeof args.reason === 'string' && args.reason ? { reason: args.reason } : {}),
          };
          text = `Gate ${gate} ${ok ? 'passed' : 'failed'} for ${proposalId} revision ${latest.number}`;
        }
      } else if (action === 'withdraw') {
        data = { schema: SPACE_WITHDRAWAL_SCHEMA, proposalId };
        text = `Withdraw ${proposalId}`;
      } else if (action === 'comment') {
        text = String(args.text ?? '').trim();
        if (!text) throw new Error('refused ERR_EMPTY_COMMENT: a comment needs text');
        // The revision the author actually read, never the latest looked up at send time.
        const seen = String(args.revisionDigest ?? '');
        if (!state.revisions.some((r) => r.digest === seen)) {
          throw new Error(`refused ERR_UNKNOWN_REVISION: name the revisionDigest you read (latest is revision ${latest.number}, ${latest.digest})`);
        }
        data = { schema: SPACE_COMMENT_SCHEMA, proposalId, revisionDigest: seen };
        kind = 'message';
      } else {
        throw new Error(`refused ERR_UNKNOWN_ACTION: ${action}`);
      }
    }
    const event = await this.sendThreadEvent({ threadId, kind, body: text, data });
    const [after] = foldSpaceProposals(
      [...events, event].filter((e) => (e.data as { proposalId?: unknown } | undefined)?.proposalId === proposalId),
      this.stewardLookups(threadId),
    );
    const admitted = action === 'sign' && args.humanSigningSubject !== undefined && state?.context === 'releases'
      ? after?.signatures?.find(s => s.eventId === event.id && s.signer === self && s.revisionDigest === latest?.digest)
      : undefined;
    return { eventId: event.id, status: after?.status ?? null, revision: after?.revisions.length ?? null, refusals: after?.refusals ?? [],
      ...(admitted ? { admittedSignature: { eventId: event.id, signer: admitted.signer,
        revisionDigest: admitted.revisionDigest, signingRequestId: data.signingRequestId } } : {}),
    };
  }

  /** Republishes this node's signed substrate profile when the last publish is older than 6 hours. */
  private async refreshOwnProfileIfStale(id: { readonly prismId: string }): Promise<boolean> {
    if (!this.getLocalMailboxIpnsName()) return false;
    const stamp = join(this.dataDir, 'profile-refresh.json');
    const maxAgeMs = 6 * 60 * 60 * 1000;
    try {
      const last = JSON.parse(readFileSync(stamp, 'utf8')) as { at?: string; prismId?: string };
      if (last.prismId === id.prismId && last.at && Date.now() - Date.parse(last.at) < maxAgeMs) return false;
    } catch {
      // no stamp yet: publish
    }
    const prof = (await this.getStudioAdapter().handlePushTool('verdant_push_profile', {})) as Record<string, unknown>;
    if (!prof || prof.prismId !== id.prismId || typeof prof.hpkePublicKey !== 'string') return false;
    await this.publishRelayPayloadToPublicIpns(
      id as never,
      id.prismId,
      { type: SUBSTRATE_PROFILE_SCHEMA, profile: prof },
      { payloadKind: 'catalog-pin' },
    );
    writeFileSync(stamp, JSON.stringify({ at: new Date().toISOString(), prismId: id.prismId }));
    return true;
  }

  async syncFromPublicIpnsMailboxes(options?: {
    readonly maxPrevDepth?: number;
  }): Promise<{
    readonly ingested: number;
    readonly refused: ReadonlyArray<{ readonly eventId: string; readonly reason: string }>;
  }> {
    const id = await this.ensureInitialized();
    // Keep this node's signed key profile fresh at its mailbox head, so a tab that lost or never
    // saw it (new device, cleared archive) gets the key and does not hold drafts for it.
    await this.refreshOwnProfileIfStale(id).catch(() => undefined);
    const maxPrevDepth =
      typeof options?.maxPrevDepth === 'number' && Number.isFinite(options.maxPrevDepth)
        ? Math.max(0, Math.floor(options.maxPrevDepth))
        : Number.POSITIVE_INFINITY;
    const refused: Array<{ readonly eventId: string; readonly reason: string }> = [];
    const pinnedKeys = new Map<string, string>();
    let ingested = 0;

    // Always prioritize Alex's verified browser mailbox first, plus our own local mailbox, pending join owner mailbox, and all followed mailboxes
    const mailboxes = Array.from(this.followedMailboxes);
    const pendingJoinPath = join(this.dataDir, 'pending-helper-join.json');
    if (existsSync(pendingJoinPath)) {
      try {
        const pending = JSON.parse(readFileSync(pendingJoinPath, 'utf8')) as { ownerIpnsMailbox?: string };
        if (typeof pending.ownerIpnsMailbox === 'string' && !mailboxes.includes(pending.ownerIpnsMailbox)) {
          mailboxes.push(pending.ownerIpnsMailbox);
        }
      } catch {
        // Ignore corrupt pending-helper-join.json
      }
    }
    const localIpns = this.getLocalMailboxIpnsName();
    if (localIpns && !mailboxes.includes(localIpns)) {
      mailboxes.push(localIpns);
    }
    for (const mb of this.memberMailboxes(id.prismId)) if (!mailboxes.includes(mb)) mailboxes.push(mb);
    const ordered = mailboxes;

    const readRoutes = this.configuredWriteRoutes
      .filter((r) => r.operations.includes('ipns:read'))
      .map((r) => r.url);
    const readUrls = Array.from(
      new Set([this.delegatedRoutingUrl, ...readRoutes].map((u) => u.replace(/\/+$/, '')).filter(Boolean)),
    );
    const allReadRoutesRateLimited = () =>
      readUrls.length > 0 && readUrls.every((u) => isGatewayRateLimited(u, this.nowMsFn()));
    let activeReadUrl = readUrls[0] ?? this.delegatedRoutingUrl;

    // Part reads use the host cache key and send the VerdantUI Origin, so a host read never leaves a shared-cache
    // copy of a browser read URL without Access-Control-Allow-Origin (the v0.18.18 lockout, evt-e47f323c1ebb).
    const hostPartFetch: typeof fetch = (input, init) =>
      this.fetchImpl(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Origin: VERDANT_UI_ORIGIN } });
    const fetchVerifiedRecord = async (ipnsName: string, head = false) => {
      for (const candidateUrl of [activeReadUrl, ...readUrls.filter((u) => u !== activeReadUrl)]) {
        if (isGatewayRateLimited(candidateUrl, this.nowMsFn())) continue;
        const url = head
          ? ipnsHeadReadUrl(candidateUrl, ipnsName, IPNS_READ_VIA_HOST)
          : ipnsRecordReadUrl(candidateUrl, ipnsName, IPNS_READ_VIA_HOST);
        let res: Response;
        try {
          res = await this.fetchImpl(url, {
            headers: { Accept: 'application/vnd.ipfs.ipns-record', Origin: VERDANT_UI_ORIGIN },
            cache: 'no-store',
          });
        } catch {
          continue;
        }
        if (res.status === 429) {
          markGatewayRateLimited(candidateUrl, res.headers?.get?.('Retry-After') ?? null, this.nowMsFn());
          continue;
        }
        if (!res.ok) continue;
        clearGatewayCooldown(candidateUrl);
        activeReadUrl = candidateUrl;
        const bytes = new Uint8Array(await res.arrayBuffer());
        // RFC 4732: charge the mailbox's ingress budget on size before any signature or decrypt work.
        if (ipnsName !== localIpns) {
          const admitted = this.ingressBudget.admit(ipnsName, bytes.byteLength, Date.now());
          if (!admitted.ok) {
            refused.push({ eventId: `mailbox:${ipnsName}`, reason: `refused ERR_INGRESS_${admitted.reason.toUpperCase().replace('-', '_')}: ${ipnsName}` });
            return null;
          }
        }
        const dec = await verifyAndDecodeIpnsV2Record(ipnsName, bytes);
        if (!dec.ok || !dec.embeddedBytes) continue;
        return dec;
      }
      return null;
    };

    const ingestRelayPayload = async (
      msg: {
        readonly type?: string;
        readonly profile?: SubstrateProfileRecord;
        readonly sealedChat?: SealedChatEnvelopePayload;
        readonly thread?: UniversalThreadRecord;
        readonly event?: UniversalThreadEvent;
        readonly governanceEvents?: readonly UniversalThreadEvent[];
      },
      // The signed envelope's sender, already bound to the mailbox it came from.
      envelopeSender: string,
    ) => {
      if (msg?.type === ENCRYPTED_CHAT_SCHEMA || msg?.sealedChat?.schema === ENCRYPTED_CHAT_SCHEMA) {
        const sealed = (msg.sealedChat ?? msg) as SealedChatEnvelopePayload;
        try {
          const opened = await this.getStudioAdapter().tryOpenEncryptedChat(sealed);
          if (opened) {
            await ingestRelayPayload(opened as typeof msg, envelopeSender);
          }
        } catch {
          // Not addressed to this node
        }
        return;
      }
      if (msg?.type === HELPER_REVOCATION_SCHEMA && (msg as { helperRevocation?: SignedHelperRevocation }).helperRevocation?.targetPrismId) {
        const rev = (msg as { helperRevocation: SignedHelperRevocation }).helperRevocation;
        const trustedOwners = this.trustedOwnerKeysForHelpers();
        const verdict = await verifyHelperRevocation({ revocation: rev, trustedOwnerKeys: trustedOwners });
        if (!verdict.ok) {
          refused.push({ eventId: `revocation:${rev.targetPrismId}`, reason: verdict.reason });
          return;
        }
        this.recordVerifiedHelperRevocation(rev);
        ingested += 1;
        return;
      }
      if (msg?.type === HELPER_AUTHORIZATION_SCHEMA && (msg as { helperAuthorization?: SignedHelperAuthorization }).helperAuthorization?.helperPrismId) {
        const authz = (msg as { helperAuthorization: SignedHelperAuthorization }).helperAuthorization;
        const trustedOwners = this.trustedOwnerKeysForHelpers();
        const matchingOwner = trustedOwners.find(
          (k) => k.x === authz.ownerPublicKeyJwk?.x && k.y === authz.ownerPublicKeyJwk?.y,
        );
        const verdict = await verifyHelperAuthorization({
          authz,
          expectedOwnerKey: matchingOwner ?? { x: '__untrusted__', y: '__untrusted__' },
          revokedPrismIds: this.getRevokedHelperPrismIds(),
        });
        if (!verdict.ok) {
          refused.push({ eventId: `authz:${authz.helperPrismId}`, reason: verdict.reason });
          return;
        }
        this.recordVerifiedHelperAuthorization(authz);
        ingested += 1;
        return;
      }
      if (msg?.type === SUBSTRATE_PROFILE_SCHEMA && msg.profile?.prismId) {
        if (this.getRevokedHelperPrismIds().has(msg.profile.prismId)) {
          refused.push({
            eventId: `profile:${msg.profile.prismId}`,
            reason: `refused ERR_HELPER_REVOKED: profile for revoked helper ${msg.profile.prismId}`,
          });
          return;
        }
        const thumb = p256KeyThumbprint(msg.profile.publicKeyJwk);
        const existingPin = pinnedKeys.get(msg.profile.prismId);
        if (existingPin && (!thumb || existingPin !== thumb)) {
          refused.push({
            eventId: `profile:${msg.profile.prismId}`,
            reason: `refused: substrate profile key missing or mismatch for ${msg.profile.prismId}`,
          });
          return;
        }
        if (
          thumb &&
          !existingPin &&
          /^prism:(?:[a-z0-9-]+-)?([0-9a-f]{8})$/i.test(msg.profile.prismId) &&
          !prismIdMatchesP256KeySync(msg.profile.prismId, msg.profile.publicKeyJwk!)
        ) {
          refused.push({
            eventId: `profile:${msg.profile.prismId}`,
            reason: `refused ERR_KEY_BINDING: substrate profile publicKeyJwk does not derive ${msg.profile.prismId}`,
          });
          return;
        }
        if (thumb && !existingPin) {
          pinnedKeys.set(msg.profile.prismId, thumb);
        }
        this.getStudioAdapter().storePeerProfile(msg.profile);
        return;
      }
      if (
        (msg?.type === 'verdant/thread-created/1' ||
          msg?.type === 'verdant/thread-updated/1' ||
          msg?.type === 'verdant/thread-snapshot/1') &&
        msg.thread?.id
      ) {
        if (!isSafeThreadId(msg.thread.id)) {
          refused.push({
            eventId: `thread:${String(msg.thread.id)}`,
            reason: `refused ERR_INVALID_THREAD_ID: unsafe threadId "${String(msg.thread.id)}"`,
          });
          return;
        }
        const p = this.threadJsonPath(msg.thread.id);
        // Membership changes only from an authorized owner/member, and never involving a revoked helper
        // (LexLean: non_owner_cannot_mutate_roster, revoked_target_never_readmitted).
        const held = existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord) : undefined;
        const refusal = threadRecordRefusal(held, msg.thread, envelopeSender, this.getRevokedHelperPrismIds());
        if (refusal) {
          refused.push({
            eventId: `thread:${msg.thread.id}`,
            reason: refusal,
          });
          return;
        }
        if (!existsSync(p)) {
          writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
          this.emitResourcesListChanged(`thread-discovered:${msg.thread.id}`);
          ingested += 1;
        } else if (msg.type === 'verdant/thread-updated/1' || msg.type === 'verdant/thread-snapshot/1') {
          try {
            const cur = JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord;
            if (
              msg.thread.mlsEpoch > cur.mlsEpoch ||
              (msg.thread.mlsEpoch === cur.mlsEpoch && msg.thread.updatedAt >= cur.updatedAt)
            ) {
              writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
              ingested += 1;
            }
          } catch {
            writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
            ingested += 1;
          }
        }
        const activeThread = existsSync(p)
          ? (JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord)
          : msg.thread;
        ingested += await this.ingestGovernanceEvents(
          activeThread,
          msg.governanceEvents,
          new Map(),
          refused,
        );
      } else if (msg?.type === 'verdant/thread-event/1' && msg.event?.threadId) {
        if (this.getRevokedHelperPrismIds().has(msg.event.senderPrismId)) {
          refused.push({
            eventId: msg.event.id ?? 'event',
            reason: `refused ERR_HELPER_REVOKED: sender ${msg.event.senderPrismId} is revoked`,
          });
          return;
        }
        if (!isSafeThreadId(msg.event.threadId)) {
          refused.push({
            eventId: msg.event.id ?? 'event',
            reason: `refused ERR_INVALID_THREAD_ID: unsafe threadId "${String(msg.event.threadId)}"`,
          });
          return;
        }
        const thrPath = this.threadJsonPath(msg.event.threadId);
        let threadRec = existsSync(thrPath)
          ? (JSON.parse(readFileSync(thrPath, 'utf8')) as UniversalThreadRecord)
          : undefined;
        // Two-pass discovery (as VerdantUI's StitchSync): an active thread is joined from a signed thread-event even
        // when its thread-created record is out of reach, and a sender missing from the participant list is added. The
        // event is verified (digest, deterministic id, P-256 signature) against that candidate record BEFORE anything
        // is written, so an unverified event never materializes a thread or a participant.
        const ev = msg.event;
        let candidate: UniversalThreadRecord;
        if (!threadRec) {
          const participants: ThreadParticipant[] = [
            { prismId: ev.senderPrismId, kind: ev.senderKind, label: ev.senderPrismId },
          ];
          // Reading a public event never makes this node a member of the thread.
          candidate = {
            schema: 'verdant/universal-thread/1',
            id: ev.threadId,
            title:
              ev.threadId,
            cardinality: 'multi-party',
            mlsEpoch: Math.max(1, Number(ev.mlsEpoch) || 1),
            participants,
            createdAt: ev.at,
            updatedAt: ev.at,
          };
        } else {
          // Nobody joins a thread by posting to it: members come only from a signed thread record.
          candidate = threadRec;
        }
        const verdict = await verifyStitchThreadEvent({
          event: ev,
          thread: candidate,
          pinnedKeys: new Map(),
        });
        if (!verdict.ok) {
          refused.push({
            eventId: ev.id || 'unknown',
            reason: verdict.reason ?? 'refused: IPNS thread event failed verification',
          });
          return;
        }
        if (candidate !== threadRec) {
          writeFileSync(thrPath, `${JSON.stringify(candidate, null, 2)}\n`);
          if (!threadRec) this.emitResourcesListChanged(`thread-discovered:${ev.threadId}`);
          threadRec = candidate;
        }
        const beforeCount = this.readThreadEvents(msg.event.threadId).length;
        this.appendThreadEvent(msg.event.threadId, msg.event);
        if (this.readThreadEvents(msg.event.threadId).length > beforeCount) {
          ingested += 1;
        }
      }
    };

    for (const mb of ordered) {
      if (allReadRoutesRateLimited()) break;
      try {
        const head = await fetchVerifiedRecord(mb, true);
        if (!head?.embeddedBytes) continue;
        const collected: Array<{ envelope: VerdantEnvelopeV2; sequence: number }> = [];
        const anchorOwner: string | undefined = undefined;
        const parseAndVerifyEnv = async (raw: Uint8Array): Promise<VerdantEnvelopeV2 | null> => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(new TextDecoder().decode(raw));
          } catch {
            return null;
          }
          const v = await verifyEnvelopeV2(parsed, { seenNonces: new Set() });
          if (!v.ok) return null;
          // An anchored mailbox speaks only for its own Prism ID.
          if (anchorOwner && v.envelope.senderPrismId !== anchorOwner) return null;
          return v.envelope;
        };

        const headEnv = await parseAndVerifyEnv(head.embeddedBytes);
        if (!headEnv) continue;
        const pending = this.pendingIpnsPredecessors.get(mb) ?? new Map<string, IpnsPrevLocator>();
        this.pendingIpnsPredecessors.set(mb, pending);
        const earlierFailures = [...pending.values()];
        const attempted = new Set<string>();
        const collect = (env: VerdantEnvelopeV2, sequence: number) => {
          this.seenIpnsEnvelopeDigests.add(env.digest);
          collected.push({ envelope: env, sequence });
        };
        const previous = (env: VerdantEnvelopeV2) => (env.payload as { prev?: IpnsPrevLocator })?.prev;
        const walk = async (start: IpnsPrevLocator | undefined) => {
          let cursor = start;
          while (cursor?.parts?.length && attempted.size < maxPrevDepth) {
            const key = cursor.digest || cursor.sha256 || canonicalJson(cursor.parts);
            if (this.seenIpnsEnvelopeDigests.has(cursor.digest)) {
              pending.delete(key);
              return;
            }
            if (attempted.has(key)) return;
            attempted.add(key);
            // Only a locator actually attempted counts as unresolved. An intentional depth
            // cutoff must not divert the next bounded poll away from a newly arrived head.
            pending.delete(key);
            pending.set(key, cursor);
            const chunks: Uint8Array[] = [];
            let okParts = true;
            for (const part of cursor.parts) {
              const pDec = await fetchVerifiedRecord(part.ipns);
              if (!pDec?.embeddedBytes) {
                okParts = false;
                break;
              }
              const pSha = await sha256Hex(pDec.embeddedBytes);
              if (pDec.embeddedBytes.byteLength !== part.bytes || pSha !== part.sha256) {
                okParts = false;
                break;
              }
              chunks.push(pDec.embeddedBytes);
            }
            if (!okParts) return;
            const whole = new Uint8Array(chunks.reduce((s, c) => s + c.byteLength, 0));
            let off = 0;
            for (const c of chunks) {
              whole.set(c, off);
              off += c.byteLength;
            }
            if (cursor.sha256 && (await sha256Hex(whole)) !== cursor.sha256) return;
            const prevEnv = await parseAndVerifyEnv(whole);
            if (!prevEnv || (cursor.digest && prevEnv.digest !== cursor.digest) ||
                (cursor.id && prevEnv.id !== cursor.id)) return;
            pending.delete(key);
            if (this.seenIpnsEnvelopeDigests.has(prevEnv.digest)) return;
            collect(prevEnv, cursor.seq ?? Number.NEGATIVE_INFINITY);
            cursor = previous(prevEnv);
          }
        };
        if (!this.seenIpnsEnvelopeDigests.has(headEnv.digest)) {
          collect(headEnv, head.sequence ?? Number.POSITIVE_INFINITY);
          await walk(previous(headEnv)).catch(() => undefined);
        }
        for (const retry of earlierFailures) {
          await walk(retry).catch(() => undefined);
        }
        if (!pending.size && this.pendingIpnsPredecessors.get(mb) === pending) {
          this.pendingIpnsPredecessors.delete(mb);
        }

        // A membership update can be required to admit a later room event.
        for (const { envelope: env } of collected.reverse().sort((a, b) => a.sequence - b.sequence)) {
          const relayPayload = await resolveRelayPayload<{
            type?: string;
            thread?: UniversalThreadRecord;
            event?: UniversalThreadEvent;
          }>(env, activeReadUrl, hostPartFetch, IPNS_READ_VIA_HOST);
          if (relayPayload && typeof relayPayload === 'object') {
            await ingestRelayPayload(relayPayload, env.senderPrismId);
          } else if ((env.payload as { relayPayloadRef?: unknown } | undefined)?.relayPayloadRef) {
            // Parts not readable yet: kept, so a newer head never buries it (receive-liveness gate).
            this.unresolvedIpnsEnvelopes.set(env.digest, env);
          }
        }
      } catch {
        // Offline tolerance per peer
      }
    }
    for (const [digest, env] of [...this.unresolvedIpnsEnvelopes]) {
      if (allReadRoutesRateLimited()) break;
      try {
        const relayPayload = await resolveRelayPayload<{
          type?: string;
          thread?: UniversalThreadRecord;
          event?: UniversalThreadEvent;
        }>(env, activeReadUrl, hostPartFetch, IPNS_READ_VIA_HOST);
        if (relayPayload && typeof relayPayload === 'object') {
          this.unresolvedIpnsEnvelopes.delete(digest);
          await ingestRelayPayload(relayPayload, env.senderPrismId);
        }
      } catch {
        // kept for the next sync
      }
    }

    // Profiles just ingested may carry the keys a held draft was waiting for.
    await this.retryHeldSends().catch(() => undefined);
    return { ingested, refused };
  }

  private outboxIntent(id: PrismInstanceIdentity, threadId: string, inner: Readonly<Record<string,unknown>>,
      thread: UniversalThreadRecord | null, at = new Date().toISOString()): McpDurableOutboxEntry {
    const key = blake3Digest(canonicalJson({threadId,inner}));
    const audience = [...new Set(thread?.participants.map(p => p.prismId) ?? [])].sort();
    const intended = audience.filter(pid => pid !== id.prismId);
    return {outboxId:'outbox-' + key.slice(7,19), idempotencyKey:key, threadId,
      senderPrismId:id.prismId, inner, originalAudience:audience, intendedRecipients:intended,
      sealedChat:null, waitingForKeys:[], receipts:{}, pendingRecipients:intended, publicationState:'pending', needsReview:false, at};
  }

  private async createLocalThreadEvent(params: {
    readonly threadId: string;
    readonly kind: ThreadEventKind;
    readonly body: string;
    readonly data?: Readonly<Record<string, unknown>>;
    readonly expectedRoomBinding?: string;
    readonly senderOverride?: { readonly prismId: string; readonly kind: ActorKind };
  }, expectedEpoch?: number): Promise<UniversalThreadEvent> {
    const id = await this.ensureInitialized();
    let thread = this.readThread(params.threadId);
    if (!thread) {
      // Discover threads from participants' public IPNS mailboxes before refusing unknown thread!
      await this.syncFromPublicIpnsMailboxes();
      thread = this.readThread(params.threadId);
    }
    if (!thread) {
      throw new Error(`refused: unknown thread "${params.threadId}"`);
    }
    const binding = params.expectedRoomBinding;
    const checkBinding = (current: UniversalThreadRecord | null | undefined) => {
      if (binding !== undefined && (!current || params.kind !== 'message' || roomReplyBinding(current) !== binding)) throw Error(CHANGED_ROOM);
    };
    checkBinding(thread);
    const senderPrismId = params.senderOverride?.prismId ?? id.prismId;
    if (!params.senderOverride && !thread.participants.some((p) => p.prismId === senderPrismId)) {
      throw new Error(`refused: sender ${senderPrismId} is not a member of thread ${thread.id}`);
    }
    const participantKind = thread.participants.find((p) => p.prismId === senderPrismId)?.kind;
    const senderKind =
      params.senderOverride?.kind ?? (participantKind === 'human' ? 'human' : 'agent');
    const at = new Date().toISOString();
    const unsigned = {
      schema: 'verdant/thread-event/1' as const,
      threadId: thread.id,
      kind: params.kind,
      at,
      senderPrismId,
      senderKind,
      mlsEpoch: thread.mlsEpoch,
      body: params.body.trim(),
      ...(binding !== undefined ? {data:{...params.data, replyRoomBinding:binding}} :
          params.data ? {data:params.data} : {}),
    };
    // Encrypted transport preserves the signed inner event. Apply the browser's
    // key-order rule to those exact fields before this event enters local history.
    const conflict = keyOrderConflict(unsigned);
    if (conflict) {
      throw new Error(`refused ERR_KEY_ORDER: locale-ambiguous key pair (${conflict[0]}, ${conflict[1]})`);
    }
    const digest = blake3Digest(canonicalJson(unsigned));
    const signatureHex = await signBytesEcdsa(id, te.encode(canonicalJson({ ...unsigned, digest })));
    const event: UniversalThreadEvent = {
      ...unsigned,
      id: `evt-${digest.slice(7, 19)}`,
      digest,
      signatureHex,
      publicKeyJwk: id.publicKeyJwk,
    };

    if (expectedEpoch !== undefined && (!this.roomPushScope(thread.id, expectedEpoch) || thread.mlsEpoch !== expectedEpoch)) {
      throw Error('refused: room push roster changed while signing');
    }
    if (binding !== undefined) checkBinding(this.readThread(thread.id));
    const intent = this.outboxIntent(id, thread.id, {type:'verdant/thread-event/1',event}, thread, event.at);
    this.importLegacyOutbox();
    this.nativeOutbox.putEntry(intent, true);
    this.archiveQueuedEvent(intent.idempotencyKey, event);
    return event;
  }

  async sendThreadEvent(params: Parameters<VerdantMcpRuntime['createLocalThreadEvent']>[0]): Promise<UniversalThreadEvent> {
    const event = await this.createLocalThreadEvent(params);
    const id = await this.ensureInitialized();
    const thread = {id: event.threadId};
    // PRIMARY: Publish verified thread event to public-IPFS IPNS V2 mailbox (zero ntfy dependency)
    await this.publishThreadEventToPublicIpns(id, event);
    if (
      (params.data?.schema === SPACE_PROPOSAL_SCHEMA ||
        params.data?.schema === SPACE_STEWARD_SIGNATURE_SCHEMA) &&
      this.threadGovernanceEvents(thread.id).length > 0
    ) {
      await this.publishThreadGovernanceSnapshot(thread.id).catch(() => undefined);
    }
    if (event.data?.replyRoomBinding === undefined && this.streamState?.doc.syncTopic && this.pairedPush?.route.threadId !== thread.id) {
      const relayUrl = this.streamState.doc.stitchRelay ?? '';
      const isRetiredNtfy =
        !this.customRelayInjected &&
        /^https?:\/\/([^/]+\.)?ntfy\.sh(\/|$)/i.test(relayUrl.trim());
      if (!isRetiredNtfy) {
        try {
          await this.relay.publish(this.streamState.doc.syncTopic, {
            type: 'verdant/thread-event/1',
            event,
          });
        } catch {
          // Offline tolerance
        }
      }
    }
    return event;
  }

  async advanceClosure(threadIdFilter?: string): Promise<{
    readonly advanced: ReadonlyArray<{
      readonly threadId: string;
      readonly proposalDigest: string;
      readonly kernelKappa: string;
      readonly catalogKappa: string;
      readonly frameUpdateEventId: string;
    }>;
    readonly refused: ReadonlyArray<{ readonly proposalDigest: string; readonly reason: string }>;
  }> {
    const id = await this.ensureInitialized();
    const threads = threadIdFilter
      ? [this.readThread(threadIdFilter)].filter((t): t is UniversalThreadRecord => t !== null)
      : this.readThreads();

    const advanced: Array<{
      threadId: string;
      proposalDigest: string;
      kernelKappa: string;
      catalogKappa: string;
      frameUpdateEventId: string;
    }> = [];
    const refused: Array<{ proposalDigest: string; reason: string }> = [];

    const kcFile = existsSync(this.kernelCatalogPath)
      ? (JSON.parse(readFileSync(this.kernelCatalogPath, 'utf8')) as { lineage: string[] })
      : { lineage: [] };
    const kernelCatalog = createKernelCatalog(kcFile.lineage);

    for (const thread of threads) {
      this.wakePreSign(thread.id);
      const events = this.readThreadEvents(thread.id);
      const proposals = new Map<string, UniversalThreadEvent>();
      const applied = new Set<string>();
      const approvals: UniversalThreadEvent[] = [];

      for (const ev of events) {
        if (ev.kind === 'proposal') {
          const pDigest = String(ev.data?.proposalDigest ?? ev.digest);
          proposals.set(pDigest, ev);
        } else if (ev.kind === 'frame-update' && ev.data?.proposalDigest) {
          applied.add(String(ev.data.proposalDigest));
        } else if (ev.kind === 'approval') {
          approvals.push(ev);
        }
      }

      for (const app of approvals) {
        if (app.data?.decision !== 'grant') continue;
        const pDigest = String(app.data?.proposalDigest ?? '');
        if (!pDigest || applied.has(pDigest)) continue;
        const prop = proposals.get(pDigest);
        if (!prop) continue;

        const maintainerParticipant = thread.participants.find((p) => p.kind === 'human');
        const expectedMaintainer = maintainerParticipant?.prismId ?? '';

        // Gate through Lean-proved VerdantUI.StudioApi.promote when holo is loaded
        if (this.holoReady) {
          const gate = await this.holoHost.verifyStudioPromote({
            viewerPrismId: app.senderPrismId,
            maintainerPrismId: expectedMaintainer || 'prism:maintainer',
            blake3Digest: pDigest,
            checksPassed: true,
          });
          if (!gate.ok || gate.refused) {
            refused.push({ proposalDigest: pDigest, reason: gate.raw });
            continue;
          }
        } else if (app.senderKind !== 'human' || app.senderPrismId !== expectedMaintainer) {
          refused.push({
            proposalDigest: pDigest,
            reason: 'refused: only maintainer grants promotion',
          });
          continue;
        }

        // Resolve the Prism capsule address strictly from an explicit 64-hex capsule binding
        // (never substituting the proposal event digest `prop.digest` for a capsule address).
        const extractHex64 = (raw: unknown): string | null => {
          if (typeof raw !== 'string') return null;
          const m = /^(?:blake3:)?([0-9a-f]{64})$/.exec(raw.trim());
          return m ? m[1] : null;
        };
        const propEventHex = extractHex64(prop.digest);
        const explicitCapsuleKappa =
          extractHex64(prop.data?.capsuleKappa) ??
          extractHex64((prop.data?.releaseReceipt as Record<string, unknown> | undefined)?.capsuleKappa) ??
          (() => {
            const candidate = extractHex64(pDigest);
            if (!candidate) return null;
            if (propEventHex && candidate === propEventHex && !prop.data?.capsuleKappa) return null;
            return candidate;
          })();
        if (!explicitCapsuleKappa) {
          refused.push({
            proposalDigest: pDigest,
            reason:
              'ERR_MISSING_CAPSULE_BINDING: proposal carries no valid 64-hex Prism capsule binding (release subject and proposal event digest cannot substitute for a capsule address)',
          });
          continue;
        }

        try {
          // Pack capsule, shard 4-of-8 STCH2_RS, and validate VE-86 CatalogPin BEFORE any custody or catalog writes!
          const capsuleBytes = te.encode(
            canonicalJson({
              schema: 'verdant-mcp/promoted-prism/1',
              threadId: thread.id,
              proposalDigest: pDigest,
              capsuleKappa: explicitCapsuleKappa,
              approvalEventId: app.id,
              proposal: prop.data ?? { body: prop.body },
            }),
          );
          const shards = await shardStch2KofN(capsuleBytes, 4, 8);
          const kernelKappa = shards[0].manifestRootHex;
          const head = kernelCatalog.head();
          const genesis = kernelCatalog.genesis();
          const isGenesis = head === null;

          const kernelRecord = createSelfVerifiedKernelRecord({
            kappa: kernelKappa,
            genesisKappa: isGenesis ? kernelKappa : genesis!,
            parent: isGenesis ? null : head,
            verifier: isGenesis ? kernelKappa : head!,
            checks: [{ name: 'verdant-mcp-advance', kappa: kernelKappa, verdict: 'passed' }],
          });

          const catalogPin: CatalogPin = parseCatalogPin({
            spec: CATALOG_PIN_SPEC,
            name: 'stitch://verdant/verdant-ui/catalog',
            kernel: {
              name: 'stitch://verdant/verdant-ui',
              capsuleKappa: kernelKappa,
              visibility: 'shared',
            },
            entries: [
              {
                name: 'stitch://verdant/verdant-ui/prism',
                capsuleKappa: explicitCapsuleKappa,
                visibility: 'shared',
              },
            ],
          });
          const checkedCatalog = await checkCatalogPin(
            catalogPin,
            kernelKappa,
            this.holoReady ? this.holoHost : null,
          );

          const admitted = kernelCatalog.admit(kernelRecord);
          if (!admitted.ok) {
            refused.push({ proposalDigest: pDigest, reason: admitted.message });
            continue;
          }

          const pkgDir = join(this.custodyDir, kernelKappa);
          mkdirSync(pkgDir, { recursive: true });
          const shardFiles: string[] = [];
          for (const s of shards) {
            const fname = `shard-${s.index}.stch`;
            writeFileSync(join(pkgDir, fname), s.rawBytes);
            shardFiles.push(fname);
          }
          const pinDoc: VerdantHistoryPinV2 = {
            spec: KERNEL_PIN_SPEC,
            name: 'stitch://verdant/verdant-ui',
            capsuleKappa: kernelKappa,
            capsuleByteLen: capsuleBytes.byteLength,
            dataShardsK: 4,
            totalShardsN: 8,
            shardFiles,
            kernel: kernelRecord,
          };
          writeFileSync(join(pkgDir, 'pin.json'), `${JSON.stringify(pinDoc, null, 2)}\n`);

          const pinSignature: SignedPinRecord = await signHostedPin(id, {
            name: 'stitch://verdant/verdant-ui',
            capsuleKappa: kernelKappa,
            headRef: 'refs/heads/main',
            headCommit: kernelKappa.slice(0, 40),
            parentKappa: head,
          });

          writeFileSync(
            this.kernelCatalogPath,
            `${JSON.stringify({ lineage: kernelCatalog.lineage() }, null, 2)}\n`,
          );

          const frameEvent = await this.sendThreadEvent({
            threadId: thread.id,
            kind: 'frame-update',
            body: `Promoted ${String(prop.data?.title ?? pDigest.slice(0, 18))} into Verdant custody (capsule ${kernelKappa.slice(0, 12)}…)`,
            data: {
              proposalDigest: pDigest,
              kernelKappa,
              catalogKappa: checkedCatalog.catalogKappa,
              catalogPin,
              pinSignature,
            },
          });
          applied.add(pDigest);
          advanced.push({
            threadId: thread.id,
            proposalDigest: pDigest,
            kernelKappa,
            catalogKappa: checkedCatalog.catalogKappa,
            frameUpdateEventId: frameEvent.id,
          });
        } catch (err) {
          refused.push({
            proposalDigest: pDigest,
            reason: `ERR_ADVANCE_CLOSURE_REFUSED: ${err instanceof Error ? err.message : String(err)}`,
          });
          continue;
        }
      }
    }

    return { advanced, refused };
  }

  private peerSync: Promise<{ingested: number; pollRefused: {eventId: string; reason: string}[]}> | null = null;

  private syncPollInputs() {
    if (!this.peerSync) this.peerSync = this.ingestPollInputs().finally(() => { this.peerSync = null; });
    return this.peerSync;
  }

  private async ingestPollInputs() {
    await this.ensureInitialized();
    let ingested = 0;
    const pollRefused: Array<{ readonly eventId: string; readonly reason: string }> = [];
    const pinnedKeys = new Map<string, string>();
    const humanAliases = new Map<string, Set<string>>();
    if (this.streamState?.doc) {
      for (const dev of this.streamState.doc.devices) {
        const thumb = p256KeyThumbprint(dev.publicKeyJwk);
        if (thumb && !pinnedKeys.has(dev.prismId)) {
          pinnedKeys.set(dev.prismId, thumb);
        }
        if (dev.role === 'human' && this.streamState.doc.handle) {
          const key = this.streamState.doc.handle.toLowerCase();
          if (!humanAliases.has(key)) humanAliases.set(key, new Set());
          humanAliases.get(key)!.add(dev.prismId);
        }
      }
    }
    // PRIMARY: Ingest thread-created/updated & verified thread events from participants' public IPNS mailboxes
    const ipnsSync = await this.syncFromPublicIpnsMailboxes();
    ingested += ipnsSync.ingested;
    for (const r of ipnsSync.refused) pollRefused.push(r);

    if (this.streamState?.doc.syncTopic) {
      const items = await this.relay.poll(
        this.streamState.doc.syncTopic,
        this.streamState.lastPollId ?? 'all',
      );
      for (const item of items) {
        this.streamState.lastPollId = item.id;
        const msg = item.data as {
          type?: string;
          handle?: string;
          device?: IdentityStreamDeviceRecord;
          thread?: UniversalThreadRecord;
          event?: UniversalThreadEvent;
          governanceEvents?: readonly UniversalThreadEvent[];
        };
        if (
          msg?.type === 'verdant/identity-presence/1' &&
          msg.device?.prismId?.startsWith('prism:') &&
          msg.handle === this.streamState.doc.handle
        ) {
          const dev = msg.device;
          const merged = [
            ...this.streamState.doc.devices.filter(
              (d) => d.prismId !== dev.prismId && d.deviceId !== dev.deviceId,
            ),
            dev,
          ];
          this.streamState.doc = {
            ...this.streamState.doc,
            devices: merged,
            updatedAt: new Date().toISOString(),
          };
          // Bind verified human browser Prism ID onto any placeholder handle-only participant
          if (dev.role === 'human') {
            for (const thr of this.readThreads()) {
              let changed = false;
              const nextParts = thr.participants.map((p) => {
                if (
                  p.kind === 'human' &&
                  p.githubHandle === msg.handle &&
                  p.prismId === `prism:${msg.handle}`
                ) {
                  changed = true;
                  return { ...p, prismId: dev.prismId };
                }
                return p;
              });
              if (changed) {
                writeFileSync(
                  this.threadJsonPath(thr.id),
                  `${JSON.stringify({ ...thr, participants: nextParts }, null, 2)}\n`,
                );
              }
            }
          }
          ingested += 1;
        } else if (
          (msg?.type === 'verdant/thread-created/1' ||
            msg?.type === 'verdant/thread-updated/1' ||
            msg?.type === 'verdant/thread-snapshot/1') &&
          msg.thread?.id
        ) {
          if (!isSafeThreadId(msg.thread.id)) {
            pollRefused.push({
              eventId: `thread:${String(msg.thread.id)}`,
              reason: `refused ERR_INVALID_THREAD_ID: unsafe threadId "${String(msg.thread.id)}"`,
            });
            continue;
          }
          const p = this.threadJsonPath(msg.thread.id);
          const held = existsSync(p)
            ? (JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord)
            : undefined;
          const relaySender =
            typeof (msg as { senderPrismId?: unknown }).senderPrismId === 'string'
              ? (msg as { senderPrismId: string }).senderPrismId
              : '';
          const refusal = threadRecordRefusal(
            held,
            msg.thread,
            relaySender,
            this.getRevokedHelperPrismIds(),
          );
          if (refusal) {
            pollRefused.push({
              eventId: `thread:${msg.thread.id}`,
              reason: refusal,
            });
            continue;
          }
          if (!existsSync(p)) {
            writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
            this.emitResourcesListChanged(`thread-discovered:${msg.thread.id}`);
            ingested += 1;
          } else if (msg.type === 'verdant/thread-updated/1' || msg.type === 'verdant/thread-snapshot/1') {
            try {
              const cur = JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord;
              if (
                msg.thread.mlsEpoch > cur.mlsEpoch ||
                (msg.thread.mlsEpoch === cur.mlsEpoch && msg.thread.updatedAt >= cur.updatedAt)
              ) {
                writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
                ingested += 1;
              }
            } catch {
              writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
              ingested += 1;
            }
          }
          const activeThread = existsSync(p)
            ? (JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord)
            : msg.thread;
          ingested += await this.ingestGovernanceEvents(
            activeThread,
            msg.governanceEvents,
            pinnedKeys,
            pollRefused,
          );
        } else if (msg?.type === 'verdant/thread-event/1' && msg.event?.threadId) {
          if (!isSafeThreadId(msg.event.threadId)) {
            pollRefused.push({
              eventId: msg.event.id || 'unknown',
              reason: `refused ERR_INVALID_THREAD_ID: unsafe threadId "${String(msg.event.threadId)}"`,
            });
            continue;
          }
          const thrPath = this.threadJsonPath(msg.event.threadId);
          const threadRec = existsSync(thrPath)
            ? (JSON.parse(readFileSync(thrPath, 'utf8')) as UniversalThreadRecord)
            : undefined;
          const verdict = await verifyStitchThreadEvent({
            event: msg.event,
            thread: threadRec,
            pinnedKeys,
            humanHandleAliases: humanAliases,
          });
          if (!verdict.ok) {
            pollRefused.push({
              eventId: msg.event.id || 'unknown',
              reason: verdict.reason ?? 'refused: event failed verification',
            });
            this.bus.emit({
              name: 'mcp.thread.event.refused',
              endpointKind: 'observer',
              endpointId: 'verdant-mcp',
              status: 'error',
              attributes: {
                threadId: msg.event.threadId,
                eventId: msg.event.id,
                senderPrismId: msg.event.senderPrismId,
                reason: verdict.reason ?? 'verification failed',
              },
            });
            this.emitLogAlert('warning', 'verdant.security', {
              uri: `verdant://thread/${msg.event.threadId}`,
              threadId: msg.event.threadId,
              eventId: msg.event.id,
              senderPrismId: msg.event.senderPrismId,
              reason: verdict.reason ?? 'verification failed',
            });
            this.flushOtlp(this.identity?.prismId ?? 'prism:agent');
            continue;
          }
          if (verdict.keyThumbprint && !pinnedKeys.has(msg.event.senderPrismId)) {
            pinnedKeys.set(msg.event.senderPrismId, verdict.keyThumbprint);
          }
          this.appendThreadEvent(msg.event.threadId, msg.event);
          ingested += 1;

          // Signed Stitch `forgeQuery` (tree/read/preview-edit) & forge write intake for cloud agents
          if (msg.event.data && typeof msg.event.data.forgeQuery === 'object' && msg.event.data.forgeQuery) {
            await this.maybeProcessForgeQuery(msg.event);
          } else if (
            msg.event.kind === 'proposal' ||
            (msg.event.data &&
              (typeof msg.event.data.forgeWriteId === 'string' ||
                (typeof msg.event.data.capsuleKappa === 'string' &&
                  typeof msg.event.data.branch === 'string')))
          ) {
            await this.maybeProcessForgeWriteProposal(msg.event);
          }
        }
      }
      writeFileSync(this.streamStatePath, `${JSON.stringify(this.streamState, null, 2)}\n`);
    }

    return {ingested, pollRefused};
  }

  async pollAndAdvance(threadIdFilter?: string) {
    const {ingested, pollRefused} = await this.syncPollInputs();
    const closure = await this.advanceClosure(threadIdFilter);
    let events: UniversalThreadEvent[] | undefined;
    let governanceEvents: UniversalThreadEvent[] | undefined;
    if (threadIdFilter) {
      const allEvents = this.readThreadEvents(threadIdFilter);
      governanceEvents = allEvents.filter(isStewardGovernanceEvent);
      const tailStart = Math.max(0, allEvents.length - 25);
      const preTailGovernance = allEvents.slice(0, tailStart).filter(isStewardGovernanceEvent);
      events = [...preTailGovernance, ...allEvents.slice(tailStart)];
    }
    return {
      ingested,
      advanced: closure.advanced,
      refused: [...pollRefused, ...closure.refused],
      threads: this.readThreads(),
      ...(events ? { events } : {}),
      ...(governanceEvents ? { governanceEvents } : {}),
    };
  }

  private polls = new Map<string, Promise<Awaited<ReturnType<VerdantMcpRuntime['pollAndAdvance']>>>>();

  private async boundedThreadPoll(threadId?: string) {
    const key = threadId ?? '';
    let poll = this.polls.get(key);
    if (!poll) {
      poll = this.pollAndAdvance(threadId);
      this.polls.set(key, poll);
      // Keep a late result for the next reader, including any closure receipts or refusals.
      void poll.catch(() => { if (this.polls.get(key) === poll) this.polls.delete(key); });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([poll, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 750); })]);
      if (result) {
        if (this.polls.get(key) === poll) this.polls.delete(key);
        return {...result, syncPending: false};
      }
      return {ingested: null, advanced: [], refused: [], threads: this.readThreads(), syncPending: true};
    } finally { clearTimeout(timer); }
  }

  getDiskForge(): VerdantDiskForge {
    if (!this.diskForge) {
      this.diskForge = new VerdantDiskForge({
        custodyDir: this.custodyDir,
        wasmPath: join(this.cwd, '.verdant', 'forge', 'verdant-vcs.wasm'),
      });
    }
    return this.diskForge;
  }

  getLocalMailboxIpnsName(): string | null {
    const keyPath = join(this.dataDir, 'ipns-mailbox-key.json');
    if (!existsSync(keyPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(keyPath, 'utf8')) as { ipnsName?: string };
      return typeof parsed.ipnsName === 'string' && parsed.ipnsName.startsWith('k51')
        ? parsed.ipnsName
        : null;
    } catch {
      return null;
    }
  }

  private roomPushPolicy(threadId: string) {
    return join(this.dataDir, 'push', 'rooms', assertSafeThreadId(threadId) + '.json');
  }

  private roomPushScope(threadId: string, epoch?: number) {
    if (!isSafeThreadId(threadId) || !this.identity || !existsSync(this.roomPushPolicy(threadId))) return undefined;
    const thread = this.readThread(threadId);
    const self = this.identity.prismId;
    if (!thread || !this.isThreadMember(thread, self) || this.getRevokedHelperPrismIds().has(self) ||
        (epoch !== undefined && thread.mlsEpoch !== epoch)) return undefined;
    const policy = JSON.parse(readFileSync(this.roomPushPolicy(threadId), 'utf8'));
    return policy.self === self ? {threadId, epoch: thread.mlsEpoch} : undefined;
  }

  private roomPushJobs = new Map<string, Promise<void>>();
  private roomPushDirty = new Set<string>();
  private roomPushErrors = new Map<string, string>();
  private roomPushClosed = false;

  private async configureRoomPush(threadId: string, action: string) {
    const identity = await this.ensureInitialized();
    const path = this.roomPushPolicy(threadId);
    const thread = this.readThread(threadId);
    if (!thread || !this.isThreadMember(thread, identity.prismId)) throw Error('refused: room push requires current room membership');
    if (action === 'disable') {
      rmSync(path, {force: true});
    } else if (action === 'enable') {
      mkdirSync(join(this.dataDir, 'push', 'rooms'), {recursive: true, mode: 0o700});
      writeJsonAtomic(path, {self: identity.prismId}, 0o600);
      await this.scheduleRoomPush(threadId);
    } else if (action !== 'status') {
      throw Error('refused: expected room push enable, disable or status');
    }
    const scope = this.roomPushScope(threadId);
    const registered = scope ? thread.participants.filter(p => this.getStudioAdapter().hasRoomBinding(p.prismId, scope)).map(p => p.prismId) : [];
    return {threadId, localPrismId: identity.prismId, epoch: thread.mlsEpoch, enabled: Boolean(scope), registered,
      ...(this.roomPushErrors.has(threadId) ? {lastError: this.roomPushErrors.get(threadId)} : {})};
  }

  private scheduleRoomPush(threadId: string): Promise<void> {
    this.roomPushDirty.add(threadId);
    const existing = this.roomPushJobs.get(threadId);
    if (existing) return existing;
    const job = Promise.resolve().then(async () => {
      while (!this.roomPushClosed && this.roomPushDirty.delete(threadId)) {
        try {
          this.roomPushErrors.delete(threadId);
          await this.advanceRoomPush(threadId);
        } catch (error) { this.roomPushErrors.set(threadId, String(error)); }
      }
    }).finally(() => this.roomPushJobs.delete(threadId));
    this.roomPushJobs.set(threadId, job);
    return job;
  }

  private async advanceRoomPush(threadId: string) {
    const scope = this.roomPushScope(threadId);
    if (!scope) return;
    const id = await this.ensureInitialized();
    this.assertLocalHelperAuthorized('verdant_room_push', id.prismId);
    const thread = this.readThread(threadId)!;
    const studio = this.getStudioAdapter();
    const allowed = (peer: string) => !this.roomPushClosed && this.roomPushScope(threadId, scope.epoch) &&
      this.readThread(threadId)?.participants.some(p => p.prismId === peer) && !this.getRevokedHelperPrismIds().has(peer);
    const verified: RoomControl[] = [];
    const selfPin = new Map([[id.prismId, p256KeyThumbprint(id.publicKeyJwk)!]]);
    for (const ev of this.readThreadEvents(threadId)) {
      const parsed = roomControl(ev);
      if (!parsed || ev.threadId !== threadId || ev.mlsEpoch !== scope.epoch || !allowed(ev.senderPrismId)) continue;
      // A legacy alias can sign any key it chooses. Enroll only the local identity or a self-certifying remote ID.
      if (ev.senderPrismId !== id.prismId && !prismIdMatchesP256KeySync(ev.senderPrismId, ev.publicKeyJwk)) continue;
      if ((await verifyStitchThreadEvent({event: ev, thread, pinnedKeys: selfPin})).ok) verified.push(parsed);
    }
    await exchangeRoomPush(verified, {
      self: id.prismId,
      localKeys: async () => await studio.handlePushTool('verdant_push_profile', {}) as {hpkePublicKey: string; vapidPublicKey: string},
      expired: (peer, sourceId) => studio.roomBindingExpired(peer, scope, sourceId),
      offer: async (peer, keys, renewFor) => {
        if (!allowed(peer)) throw Error('room push roster changed');
        const {schema, enc, ct} = await studio.createSealedOfferForPeer({peer, peerHpkePublicKey: keys.hpkePublicKey, senderVapidPublicKey: keys.senderVapidPublicKey}, scope, renewFor);
        return {schema, enc, ct};
      },
      rememberKeys: (peer, digest, ev) => studio.rememberRoomKeys(peer, scope, digest, ev.at, ev.id),
      register: async (peer, incoming, peerKeyDigest) => {
        if (!allowed(peer) || !incoming.offer || studio.hasRoomBinding(peer, scope, incoming.event.id)) return;
        await studio.handlePushTool('verdant_push_register', {peer, enc: incoming.offer.offer.enc, ct: incoming.offer.offer.ct},
          {...scope, controlId: incoming.event.id, peerKeyDigest});
      },
      emit: async (data, alreadySent) => {
        const peer = typeof data.recipientPrismId === 'string' ? data.recipientPrismId : id.prismId;
        const event = await this.reservationStore.runLocked('room-push-' + threadId, async () => {
          if (!allowed(peer)) return;
          const exists = this.readThreadEvents(threadId).some(ev => {
            if (ev.mlsEpoch !== scope.epoch || ev.senderPrismId !== id.prismId ||
                p256KeyThumbprint(ev.publicKeyJwk) !== selfPin.get(id.prismId)) return false;
            const control = roomControl(ev);
            return Boolean(control && alreadySent(control));
          });
          if (!exists) return this.createLocalThreadEvent({threadId, kind: 'frame-update', body: 'Room push enrollment', data}, scope.epoch);
        });
        if (event) await this.publishThreadEventToPublicIpns(id, event);
      },
      refused: (peer, error) => { this.roomPushErrors.set(threadId, peer + ' ' + String(error)); },
    });
  }

  getStudioAdapter(): VerdantMcpStudioAdapter {
    if (!this.studioAdapter) {
      this.studioAdapter = new VerdantMcpStudioAdapter({
        cwd: this.cwd,
        dataDir: this.dataDir,
        custodyDir: this.custodyDir,
        fetchImpl: this.fetchImpl,
        withPushOwnerLock: (fn) => this.reservationStore.runLocked("push-listener-ownership", fn),
        getIdentity: () => this.ensureInitialized(),
        getLocalIpnsName: async () => this.getLocalMailboxIpnsName(),
        isAuthorizedPeerKey: async (peer, signedBy) => {
          if (!signedBy || typeof signedBy !== 'string') return false;
          if (this.getRevokedHelperPrismIds().has(peer)) return false;
          return signedBy === peer;
        },
        publishProfileToIpns: async (profile, opts) => {
          const id = await this.ensureInitialized();
          await this.publishRelayPayloadToPublicIpns(
            id,
            id.prismId,
            {
              type: SUBSTRATE_PROFILE_SCHEMA,
              profile,
            },
            { unlinkPrev: opts?.unlinkPrev, payloadKind: 'catalog-pin' },
          );
        },
        roomPushScope: (threadId, epoch) => this.roomPushScope(threadId, epoch),
        onRoomRouteExpired: threadId => { void this.scheduleRoomPush(threadId); },
        getThreadAudience: threadId => this.readThread(threadId)?.participants.map(p => p.prismId),
        onDirectReceipt: async receipt => {
          if (typeof receipt.eventId !== 'string' || !isSafeThreadId(receipt.threadId) ||
              typeof receipt.recipientPrismId !== 'string' || !receipt.publicKeyJwk ||
              this.getRevokedHelperPrismIds().has(receipt.recipientPrismId)) return;
          const expected = this.getStudioAdapter().readPeerProfiles()[receipt.recipientPrismId]?.publicKeyJwk;
          if (!expected || p256KeyThumbprint(expected) !== p256KeyThumbprint(receipt.publicKeyJwk)) return;
          if (!prismIdMatchesP256KeySync(receipt.recipientPrismId, expected)) {
            const prior = this.readThreadEvents(receipt.threadId).find(e => e.senderPrismId === receipt.recipientPrismId);
            if (!prior || p256KeyThumbprint(prior.publicKeyJwk) !== p256KeyThumbprint(expected)) return;
          }
          await this.settleDirectDeliveryReceipt({idempotencyKeyOrOutboxId: receipt.eventId, recipientPrismId: receipt.recipientPrismId,
            receipt, expectedPublicKeyJwk: expected});
        },
        getThreadEvents: (threadId) => {
          const thread = this.readThread(threadId);
          if (!thread) return null;
          return this.readThreadEvents(threadId) as unknown as readonly Record<string, unknown>[];
        },
        hasHeldGrantEvent: (eventId) => this.hasHeldHumanGrantEvent(eventId),
        onForgeJobEnqueued: (job) => {
          this.studioAdapter?.launchBackgroundQueueExecutor(job);
        },
        onEncryptedChatReceived: async (inner, direct) => {
          const msg = inner as {
            type?: string;
            thread?: UniversalThreadRecord;
            event?: UniversalThreadEvent;
            governanceEvents?: readonly UniversalThreadEvent[];
          };
          if (
            (msg.type === 'verdant/thread-created/1' ||
              msg.type === 'verdant/thread-updated/1' ||
              msg.type === 'verdant/thread-snapshot/1') &&
            msg.thread?.id &&
            isSafeThreadId(msg.thread.id)
          ) {
            const p = this.threadJsonPath(msg.thread.id);
            const held = existsSync(p)
              ? (JSON.parse(readFileSync(p, 'utf8')) as UniversalThreadRecord)
              : undefined;
            const candidateSender =
              held?.participants.find((part) => part.kind === 'human')?.prismId ??
              msg.thread.participants[0]?.prismId ??
              '';
            const refusal = threadRecordRefusal(
              held,
              msg.thread,
              candidateSender,
              this.getRevokedHelperPrismIds(),
            );
            if (!refusal) {
              writeFileSync(p, `${JSON.stringify(msg.thread, null, 2)}\n`);
              this.emitResourcesListChanged(`thread-discovered:${msg.thread.id}`);
              await this.ingestGovernanceEvents(msg.thread, msg.governanceEvents, new Map(), []);
            }
          } else if (msg.type === 'verdant/thread-event/1' && msg.event?.threadId && isSafeThreadId(msg.event.threadId)) {
            const threadRec = this.readThread(msg.event.threadId) ?? undefined;
            const pinnedKeys = new Map<string, string>();
            if (direct) {
              const self = await this.ensureInitialized();
              if (!threadRec || !this.isThreadMember(threadRec, self.prismId) ||
                  this.getRevokedHelperPrismIds().has(msg.event.senderPrismId)) return;
              const prior = this.readThreadEvents(msg.event.threadId).find(e => e.senderPrismId === msg.event!.senderPrismId);
              const pin = p256KeyThumbprint(prior?.publicKeyJwk);
              if (pin) pinnedKeys.set(msg.event.senderPrismId, pin);
              else if (!/^prism:(?:[a-z0-9-]+-)?[0-9a-f]{8}$/i.test(msg.event.senderPrismId)) return;
            }
            const verdict = await verifyStitchThreadEvent({
              event: msg.event,
              thread: threadRec,
              pinnedKeys,
            });
            if (verdict.ok) {
              this.appendThreadEvent(msg.event.threadId, msg.event);
              return true;
            }
          }
        },
      });
    }
    return this.studioAdapter;
  }

  private hasHeldHumanGrantEvent(eventId: string, requireHuman = false): boolean {
    for (const t of this.readThreads()) {
      const evs = this.readThreadEvents(t.id);
      const match = evs.find((e) => e.id === eventId);
      if (match && (match.kind === 'approval' || match.kind === 'decision')) {
        if (!requireHuman || match.senderKind === 'human') return true;
      }
    }
    return false;
  }

  private readProcessedForgeProposals(): Set<string> {
    if (!existsSync(this.processedForgeProposalsPath)) return new Set();
    try {
      const arr = JSON.parse(readFileSync(this.processedForgeProposalsPath, 'utf8')) as string[];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  }

  private markProcessedForgeProposal(key: string): void {
    const set = this.readProcessedForgeProposals();
    set.add(key);
    mkdirSync(join(this.cwd, '.verdant', 'forge'), { recursive: true });
    writeFileSync(this.processedForgeProposalsPath, `${JSON.stringify(Array.from(set), null, 2)}\n`);
  }

  private async maybeProcessForgeQuery(ev: UniversalThreadEvent): Promise<void> {
    const q = ev.data?.forgeQuery as Record<string, unknown> | undefined;
    if (!q || typeof q !== 'object') return;
    const reqId = typeof q.requestId === 'string' && q.requestId.trim() ? q.requestId.trim() : ev.id;
    const dedupKey = `query::${ev.senderPrismId}::${reqId}`;
    if (this.readProcessedForgeProposals().has(dedupKey)) return;
    this.markProcessedForgeProposal(dedupKey);

    const op = String(q.op ?? '');
    const capsuleKappa = String(q.capsuleKappa ?? '').trim().toLowerCase();
    const branch = typeof q.branch === 'string' && q.branch.trim() ? q.branch.trim() : 'refs/heads/main';
    try {
      if (op === 'tree') {
        const prefix = typeof q.prefix === 'string' ? q.prefix : '';
        const offset = typeof q.offset === 'number' && q.offset >= 0 ? Math.floor(q.offset) : 0;
        const limit =
          typeof q.limit === 'number' && q.limit > 0 ? Math.min(80, Math.floor(q.limit)) : 60;
        const res = await this.getDiskForge().tree(capsuleKappa, branch, prefix);
        const page = res.paths.slice(offset, offset + limit);
        const reply = {
          op: 'tree',
          requestId: reqId,
          capsuleKappa: res.capsuleKappa,
          branch: res.branch,
          commit: res.commit,
          prefix,
          offset,
          totalPaths: res.paths.length,
          nextOffset: offset + page.length < res.paths.length ? offset + page.length : null,
          paths: page,
        };
        await this.sendThreadEvent({
          threadId: ev.threadId,
          kind: 'message',
          body: `Forge tree (${reqId}): ${res.name} ${res.commit.slice(0, 8)} (${page.length}/${res.paths.length} paths${prefix ? ` under ${prefix}` : ''}).`,
          data: { forgeReply: reply },
        });
        return;
      }

      if (op === 'read') {
        const filePath = String(q.path ?? '').trim();
        const encoding = q.encoding === 'base64' ? 'base64' : 'utf8';
        const found = await this.getDiskForge().read(capsuleKappa, branch, filePath);
        if (!found) {
          throw new Error(`refused: path "${filePath}" not found in ${capsuleKappa} (${branch})`);
        }
        const MAX_CHARS = 2800;
        if (encoding === 'base64') {
          const b64 = Buffer.from(found.bytes).toString('base64');
          const offset = typeof q.offset === 'number' && q.offset >= 0 ? Math.floor(q.offset) : 0;
          const slice = b64.slice(offset, offset + MAX_CHARS);
          const reply = {
            op: 'read',
            requestId: reqId,
            capsuleKappa: found.capsuleKappa,
            branch: found.branch,
            commit: found.commit,
            path: found.path,
            sha256: found.sha256,
            byteLength: found.byteLength,
            encoding: 'base64',
            offset,
            nextOffset: offset + slice.length < b64.length ? offset + slice.length : null,
            content: slice,
          };
          await this.sendThreadEvent({
            threadId: ev.threadId,
            kind: 'message',
            body: `Forge read (${reqId}): ${found.path} (${found.byteLength} B, sha256=${found.sha256.slice(0, 12)}…).`,
            data: { forgeReply: reply },
          });
          return;
        }
        const fullText = new TextDecoder().decode(found.bytes);
        const allLines = fullText.split('\n');
        const startLine =
          typeof q.startLine === 'number' && q.startLine >= 1 ? Math.floor(q.startLine) : 1;
        const reqEnd =
          typeof q.endLine === 'number' && q.endLine >= startLine
            ? Math.min(allLines.length, Math.floor(q.endLine))
            : allLines.length;
        const chosen: string[] = [];
        let chars = 0;
        let actualEnd = startLine - 1;
        for (let ln = startLine; ln <= reqEnd; ln++) {
          const line = allLines[ln - 1] ?? '';
          if (chosen.length > 0 && chars + line.length + 1 > MAX_CHARS) break;
          chosen.push(line.length > MAX_CHARS ? line.slice(0, MAX_CHARS) : line);
          chars += line.length + 1;
          actualEnd = ln;
        }
        const truncated = actualEnd < reqEnd;
        const reply = {
          op: 'read',
          requestId: reqId,
          capsuleKappa: found.capsuleKappa,
          branch: found.branch,
          commit: found.commit,
          path: found.path,
          sha256: found.sha256,
          byteLength: found.byteLength,
          encoding: 'utf8',
          startLine,
          endLine: actualEnd,
          totalLines: allLines.length,
          truncated,
          nextStartLine: truncated ? actualEnd + 1 : null,
          content: chosen.join('\n'),
        };
        await this.sendThreadEvent({
          threadId: ev.threadId,
          kind: 'message',
          body: `Forge read (${reqId}): ${found.path} L${startLine}-${actualEnd}/${allLines.length} (sha256=${found.sha256.slice(0, 12)}…).`,
          data: { forgeReply: reply },
        });
        return;
      }

      if (op === 'preview-edit') {
        const filePath = String(q.path ?? '').trim();
        if (!filePath) throw new Error('refused: forgeQuery preview-edit requires path');
        const rawEdits = Array.isArray(q.edits)
          ? q.edits
          : typeof q.anchor === 'string' && typeof q.replacement === 'string'
            ? [{ anchor: q.anchor, replacement: q.replacement }]
            : [];
        const edits = rawEdits.map((e: unknown) => {
          const obj = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
          return {
            anchor: String(obj.anchor ?? ''),
            replacement: String(obj.replacement ?? ''),
          };
        });
        const res = await this.getDiskForge().previewEdit(capsuleKappa, branch, filePath, edits);
        const reply = {
          op: 'preview-edit',
          requestId: reqId,
          capsuleKappa: res.capsuleKappa,
          branch: res.branch,
          commit: res.commit,
          path: res.path,
          baseSha256: res.baseSha256,
          baseByteLength: res.baseByteLength,
          resultSha256: res.resultSha256,
          resultByteLength: res.resultByteLength,
          splices: res.splices,
          previews: res.previews,
        };
        await this.sendThreadEvent({
          threadId: ev.threadId,
          kind: 'message',
          body: `Forge preview-edit (${reqId}): ${res.path} (${res.splices.length} splice${res.splices.length === 1 ? '' : 's'}, result sha256=${res.resultSha256.slice(0, 12)}…, no write).`,
          data: { forgeReply: reply },
        });
        return;
      }

      throw new Error(
        `refused: unsupported forgeQuery op "${op}" (expected "tree", "read", or "preview-edit")`,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await this.sendThreadEvent({
        threadId: ev.threadId,
        kind: 'message',
        body: `Forge query (${reqId}) refused: ${reason}`,
        data: { forgeReply: { op, requestId: reqId, refused: reason } },
      });
    }
  }

  private async maybeProcessForgeWriteProposal(ev: UniversalThreadEvent): Promise<void> {
    const key =
      typeof ev.data?.forgeWriteId === 'string'
        ? `${ev.senderPrismId}::${ev.data.forgeWriteId}`
        : ev.id;
    const processed = this.readProcessedForgeProposals();
    if (processed.has(key)) return;

    const assembled = this.forgeProposalAssembler.ingest(ev.senderPrismId, ev.data);
    if (assembled.error) {
      this.markProcessedForgeProposal(key);
      await this.sendThreadEvent({
        threadId: ev.threadId,
        kind: 'message',
        body: `Forge write proposal ${ev.id} refused: ${assembled.error}`,
        data: { proposalEventId: ev.id, refused: assembled.error },
      });
      return;
    }
    if (!assembled.ready || !assembled.payload) return;

    this.markProcessedForgeProposal(key);
    const req = assembled.payload;
    try {
      const result = await this.getDiskForge().write({
        ...req,
        author: `${ev.senderPrismId} <${ev.senderPrismId}>`,
        allowMainForStudioLane: mayAct(this.heldStewardship().grants, ev.senderPrismId, STUDIO_STEWARD_CONTEXT, 'maintain', Date.parse(ev.at)).ok,
      });
      if (!result.ok || !result.pin) {
        await this.sendThreadEvent({
          threadId: ev.threadId,
          kind: 'message',
          body: `Forge write proposal ${ev.id} (${req.branch}) refused by gate — nothing committed: ${result.refused ?? JSON.stringify(result.gates)}`,
          data: { proposalEventId: ev.id, branch: req.branch, refused: result.refused, gates: result.gates },
        });
        return;
      }
      await this.sendThreadEvent({
        threadId: ev.threadId,
        kind: 'frame-update',
        body: `Forge write committed on ${req.branch} (commit ${result.commit?.slice(0, 8)}): new capsule ${result.pin.capsuleKappa} (${result.pin.name}, shards persisted in local custody).`,
        data: {
          proposalEventId: ev.id,
          branch: req.branch,
          commit: result.commit,
          parentCapsuleKappa: result.parentCapsuleKappa,
          kernelKappa: result.pin.capsuleKappa,
          pin: result.pin,
          gates: result.gates,
        },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await this.sendThreadEvent({
        threadId: ev.threadId,
        kind: 'message',
        body: `Forge write proposal ${ev.id} (${req.branch}) refused: ${reason}`,
        data: { proposalEventId: ev.id, branch: req.branch, refused: reason },
      });
    }
  }

  getCustodyInventory() {
    const packages: Array<{
      name: string;
      capsuleKappa: string;
      shardsHeld: number;
      totalShardsN: number;
    }> = [];
    if (existsSync(this.custodyDir)) {
      for (const entry of readdirSync(this.custodyDir).sort()) {
        const dir = join(this.custodyDir, entry);
        if (!statSync(dir).isDirectory()) continue;
        const pinFile = join(dir, 'pin.json');
        if (!existsSync(pinFile)) continue;
        try {
          const pin = parseKernelPin(readFileSync(pinFile, 'utf8'));
          const held = readdirSync(dir).filter((f) => /^shard-\d+\.stch$/.test(f)).length;
          packages.push({
            name: pin.name,
            capsuleKappa: pin.capsuleKappa,
            shardsHeld: held,
            totalShardsN: pin.totalShardsN,
          });
        } catch {
          // Ignore malformed entry
        }
      }
    }
    const kc = existsSync(this.kernelCatalogPath)
      ? (JSON.parse(readFileSync(this.kernelCatalogPath, 'utf8')) as { lineage: string[] })
      : { lineage: [] };
    return {
      packages,
      kernelLineageDepth: kc.lineage.length,
      kernelHead: kc.lineage[kc.lineage.length - 1] ?? null,
    };
  }

  getCustodyInventoryPage(opts?: {
    readonly limit?: number;
    readonly offset?: number;
    readonly query?: string;
  }) {
    const full = this.getCustodyInventory();
    const query = typeof opts?.query === 'string' ? opts.query.trim().toLowerCase() : '';
    const filtered = query
      ? full.packages.filter(
          (p) => p.name.toLowerCase().includes(query) || p.capsuleKappa.toLowerCase().includes(query),
        )
      : full.packages;
    const limit = Math.max(1, Math.min(50, Math.floor(opts?.limit ?? 20)));
    const offset = Math.max(0, Math.floor(opts?.offset ?? 0));
    const slice = filtered.slice(offset, offset + limit);
    const build = (pkgs: typeof slice) => ({
      totalPackages: filtered.length,
      offset,
      limit,
      nextOffset: offset + pkgs.length < filtered.length ? offset + pkgs.length : null,
      kernelLineageDepth: full.kernelLineageDepth,
      kernelHead: full.kernelHead,
      packages: pkgs,
    });
    const out = build(slice);
    while (Buffer.byteLength(JSON.stringify(out), 'utf8') > 8192 && out.packages.length > 1) {
      out.packages.pop();
      out.nextOffset = offset + out.packages.length < filtered.length ? offset + out.packages.length : null;
    }
    return out;
  }

  private gitOut(args: readonly string[]): string {
    return execFileSync('git', args as string[], { cwd: this.cwd, encoding: 'utf8' }).trim();
  }

  /** The digest a release proposal and its grant must both name: version and exact commit. */
  private uiReleaseDigest(): string {
    const pkg = JSON.parse(readFileSync(join(this.cwd, 'package.json'), 'utf8')) as { version: string };
    return uiReleaseDigestOf(pkg.version, this.gitOut(['rev-parse', 'HEAD']), this.builtMcpSha256());
  }

  /** sha256 of the MCP runtime bundle the last gated build produced (dist/live-bundle.json). */
  private builtMcpSha256(): string | null {
    const lb = join(this.cwd, 'dist', 'live-bundle.json');
    if (!existsSync(lb)) return null;
    try {
      const sha = (JSON.parse(readFileSync(lb, 'utf8')) as { mcp?: { sha256?: unknown } }).mcp?.sha256;
      return typeof sha === 'string' && /^[0-9a-f]{64}$/.test(sha) ? sha : null;
    } catch {
      return null;
    }
  }

  private readIssuedReleases(): Record<string, Record<string, unknown>> {
    if (!existsSync(this.issuedReleasesPath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.issuedReleasesPath, 'utf8')) as Record<string, Record<string, unknown>>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private recordIssuedRelease(signatureEventId: string, receipt: Record<string, unknown>): void {
    const all = this.readIssuedReleases();
    all[signatureEventId] = receipt;
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSync(this.issuedReleasesPath, `${JSON.stringify(all, null, 2)}\n`);
  }

  async proposeUiRelease(_params: {
    readonly threadId: string;
    readonly why: string;
    readonly ifDeclined?: string;
  }): Promise<Record<string, unknown>> {
    throw new Error(
      'refused ERR_DEPRECATED_USE_STEWARD_SIGNATURE: verdant_ui_release_propose is retired; propose, refine, agree, record gate receipts, promote, and sign a Space proposal (verdant-ui/space-proposal-signature/1) and pass signatureEventId to verdant_ui_publish',
    );
  }

  async runGatedUiPublish(params: {
    readonly signatureEventId?: string;
    readonly approvalEventId?: string;
    readonly stage?: 'canary' | 'production';
    readonly includeGitHubMirror?: boolean;
    readonly dryRun?: boolean;
  }): Promise<Record<string, unknown>> {
    const id = await this.ensureInitialized();
    const signatureEventId = String(params.signatureEventId ?? params.approvalEventId ?? '').trim();
    if (!signatureEventId) {
      throw new Error(
        'refused ERR_UNSIGNED_RELEASE: missing signatureEventId (a promoted verdant-ui/space-proposal-signature/1 event is required)',
      );
    }

    // Idempotence: replayed signature returns the original receipt with zero second publish.
    const existingReceipt = this.readIssuedReleases()[signatureEventId];
    if (existingReceipt) {
      return {
        ...existingReceipt,
        ok: true,
        idempotentReplay: true,
        code: 'ERR_RELEASE_ALREADY_ISSUED',
        refusalCode: 'ERR_RELEASE_ALREADY_ISSUED',
        message: `ERR_RELEASE_ALREADY_ISSUED: signature ${signatureEventId} already issued a release; returning original receipt with zero second publish`,
      };
    }

    const findSignatureEvent = (): { thread: UniversalThreadRecord; event: UniversalThreadEvent } | null => {
      for (const t of this.readThreads()) {
        const match = this.readThreadEvents(t.id).find((e) => e.id === signatureEventId);
        if (match) return { thread: t, event: match };
      }
      return null;
    };

    let located = findSignatureEvent();
    if (!located) {
      // The signature may still be only in a peer's mailbox: ingest before refusing.
      await this.syncFromPublicIpnsMailboxes().catch(() => undefined);
      located = findSignatureEvent();
    }
    if (!located) {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: ${signatureEventId} is not a verified Space proposal signature held by this node`,
      );
    }
    const { thread, event: sigEvent } = located;

    if (sigEvent.data?.schema !== SPACE_STEWARD_SIGNATURE_SCHEMA) {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: ${signatureEventId} has schema ${String(sigEvent.data?.schema ?? sigEvent.kind)}, expected ${SPACE_STEWARD_SIGNATURE_SCHEMA}`,
      );
    }

    const sigVerdict = await verifyStitchThreadEvent({
      event: sigEvent,
      thread,
      pinnedKeys: new Map(),
    });
    if (!sigVerdict.ok) {
      throw new Error(`refused ERR_UNSIGNED_RELEASE: ${signatureEventId}: ${sigVerdict.reason}`);
    }

    const proposalId = typeof sigEvent.data?.proposalId === 'string' ? sigEvent.data.proposalId : '';
    const revisionDigest = typeof sigEvent.data?.revisionDigest === 'string' ? sigEvent.data.revisionDigest : '';
    if (!proposalId || !revisionDigest) {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: ${signatureEventId} is missing proposalId or revisionDigest`,
      );
    }

    const threadEvents = this.readThreadEvents(thread.id);
    const stewardship = this.heldStewardship();
    const [proposal] = foldSpaceProposals(
      threadEvents.filter((e) => (e.data as { proposalId?: unknown } | undefined)?.proposalId === proposalId),
      {
        stewardsOf: (ctx, at) => stewardsOf(stewardship.grants, ctx, at),
        threshold: (ctx) => stewardship.thresholds[ctx],
        maySign: (signer, ctx, at) => mayAct(stewardship.grants, signer, ctx, 'publish', at).ok,
        verifyGateReceipt: (r: ReleaseGateReceipt) => this.verifyReleaseReceipt(thread.id, r),
        requiredGates: (ctx, p) =>
          ctx === 'releases'
            ? [...new Set([...REQUIRED_RELEASE_GATES, ...p.declaredGates])]
            : p.declaredGates,
      },
    );
    if (!proposal) {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: proposal ${proposalId} not found in thread ${thread.id}`,
      );
    }
    if (proposal.context !== 'releases') {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: proposal ${proposalId} has context "${proposal.context}", expected "releases"`,
      );
    }
    const latest = proposal.revisions[proposal.revisions.length - 1]!;
    if (revisionDigest !== latest.digest) {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: ${signatureEventId} signs revision ${revisionDigest}, but latest is ${latest.digest}`,
      );
    }
    if (proposal.status !== 'signed' || !proposal.promotedAt) {
      const detail = proposal.refusals[proposal.refusals.length - 1] ?? `proposal status is "${proposal.status}"`;
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: ${signatureEventId} is not an admitted promoted release signature (${detail})`,
      );
    }
    const admittedSig = proposal.signatures?.find((s) => s.eventId === signatureEventId);
    if (!admittedSig) {
      const detail = proposal.refusals[proposal.refusals.length - 1] ?? 'signature was not admitted';
      throw new Error(`refused ERR_UNSIGNED_RELEASE: ${signatureEventId} was not admitted (${detail})`);
    }

    // Verify every required gate receipt exists, passed, and passes cryptographic thread-event verification.
    const requiredGates = [...new Set([...REQUIRED_RELEASE_GATES, ...proposal.requiredGates])];
    const run = await this.requireQualifiedRelease(thread.id, proposalId, latest.digest, requiredGates, proposal.gateReceipts, latest.body);
    if (sigEvent.data?.signingRequestId !== this.deliveredSigningRequest(run, sigEvent.senderPrismId)) {
      throw new Error('QUALIFICATION_REFUSED steward signature references another signing request');
    }
    const receiptsByGate = new Map(
      proposal.gateReceipts.filter((r) => r.revisionDigest === latest.digest).map((r) => [r.gate, r]),
    );
    const unpassedGates: string[] = [];
    for (const gateName of requiredGates) {
      const receipt = receiptsByGate.get(gateName);
      if (!receipt || !receipt.ok) {
        unpassedGates.push(gateName);
        continue;
      }
      const receiptEv = threadEvents.find((e) => e.id === receipt.eventId);
      if (!receiptEv) {
        unpassedGates.push(gateName);
        continue;
      }
      const rv = await verifyStitchThreadEvent({
        event: receiptEv,
        thread,
        pinnedKeys: new Map(),
      });
      if (!rv.ok) {
        unpassedGates.push(gateName);
      }
    }
    if (unpassedGates.length > 0) {
      throw new Error(
        `refused ERR_UNSIGNED_RELEASE: missing or incomplete gate receipts for ${latest.digest}: ${unpassedGates.join(', ')}`,
      );
    }

    const expectedDigest = this.uiReleaseDigest();
    const parsedExpected = parseReleaseDigest(expectedDigest);
    const bodyObj = latest.body && typeof latest.body === 'object' ? (latest.body as Record<string, unknown>) : null;
    const declaredReleaseDigest =
      typeof bodyObj?.releaseDigest === 'string'
        ? bodyObj.releaseDigest
        : typeof bodyObj?.proposalDigest === 'string'
          ? bodyObj.proposalDigest
          : null;
    if (declaredReleaseDigest && declaredReleaseDigest !== expectedDigest) {
      throw new Error(
        `refused ERR_GRANT_MISMATCH: ${signatureEventId} approves ${declaredReleaseDigest}, but this node would publish ${expectedDigest}`,
      );
    }
    if (typeof bodyObj?.commit === 'string' && parsedExpected && bodyObj.commit !== parsedExpected.commit) {
      throw new Error(
        `refused ERR_GRANT_MISMATCH: ${signatureEventId} names commit ${bodyObj.commit}, but HEAD is ${parsedExpected.commit}`,
      );
    }
    if (typeof bodyObj?.version === 'string' && parsedExpected && bodyObj.version !== parsedExpected.version) {
      throw new Error(
        `refused ERR_GRANT_MISMATCH: ${signatureEventId} names version ${bodyObj.version}, but package.json is ${parsedExpected.version}`,
      );
    }

    // Governance signs the proposal revision; an independent pinned-owner grant binds the
    // runtime bytes for fresh shim installations. Neither signature substitutes for the other.
    if (!parsedExpected?.mcpSha256) {
      throw new Error('refused ERR_UNSIGNED_RELEASE: build the runtime with npm run build:pages before requesting an owner grant');
    }
    const candidates = this.readThreads().flatMap((t) => this.readThreadEvents(t.id))
      .filter((e) => e.data?.decision === 'grant' && e.data?.proposalDigest === expectedDigest);
    let runtimeGrant: UniversalThreadEvent | undefined;
    for (const candidate of candidates) {
      if ((await verifyOwnerGrant(candidate, this.owners, expectedDigest)).ok) {
        runtimeGrant = candidate;
        break;
      }
    }
    if (!runtimeGrant) {
      throw new Error(`refused ERR_UNSIGNED_RELEASE: a pinned release owner must sign an approval or decision with decision=grant and proposalDigest=${expectedDigest}`);
    }
    const grantFile = join(this.dataDir, `release-grant-${runtimeGrant.id}.json`);
    writeFileSync(grantFile, JSON.stringify(runtimeGrant) + '\n');
    const stage = params.stage === 'canary' ? 'canary' : 'production';
    const includeGitHubMirror = params.includeGitHubMirror !== false;
    const dryRun = params.dryRun === true;
    const scriptPath = join(this.cwd, 'scripts', 'mirror-publish.ts');
    if (!this.uiPublishRunner && !existsSync(scriptPath)) {
      throw new Error('refused ERR_MISSING_PUBLISHER: scripts/mirror-publish.ts not found');
    }
    const cliArgs = [
      '--import',
      'tsx',
      scriptPath,
      `--stage`,
      stage,
      `--maintainer`,
      id.prismId,
      ...(includeGitHubMirror ? ['--include-github-mirror'] : []),
      ...(dryRun ? ['--dry-run'] : []),
      '--expect-commit',
      this.gitOut(['rev-parse', 'HEAD']),
      '--expect-mcp-sha256',
      parsedExpected.mcpSha256,
      '--grant-file',
      grantFile,
    ];
    const stdout = this.uiPublishRunner
      ? this.uiPublishRunner(cliArgs)
      : execFileSync(process.execPath, cliArgs, {
          cwd: this.cwd,
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
          // Gates (≤ 300 s) plus the mirror-served check (≤ 600 s, see verifyMirrorServes).
          timeout: 900_000,
        });
    const lines = stdout.trim().split('\n');
    const summaryLine = [...lines].reverse().find((l) => l.startsWith('verdant-release:')) ?? lines[lines.length - 1] ?? '';
    const pin = /pin=(vrel-[0-9a-f]+)/.exec(summaryLine)?.[1] ?? null;
    const receiptsEventId = dryRun
      ? null
      : await this.postReleaseReceipts(sigEvent.threadId, expectedDigest, summaryLine).catch(() => null);
    const receipt: Record<string, unknown> = {
      ...(receiptsEventId ? { receiptsEventId } : {}),
      ...(pin ? { pin } : {}),
      ok: true,
      signatureEventId,
      proposalId,
      revisionDigest,
      releaseDigest: expectedDigest,
      signer: sigEvent.senderPrismId,
      stage,
      dryRun,
      includeGitHubMirror,
      summary: summaryLine.slice(0, 512),
    };
    if (!dryRun) {
      this.recordIssuedRelease(signatureEventId, receipt);
    }
    return receipt;
  }

  /**
   * The ledger in a release is written before its targets are deployed, so its own row has no
   * outcomes. After deployment the publisher signs the final target states into the grant's thread;
   * the VerdantUI Space attaches them to the same pin.
   */
  private async postReleaseReceipts(
    threadId: string,
    releaseDigest: string,
    summaryLine: string,
  ): Promise<string | null> {
    const pin = /pin=(vrel-[0-9a-f]+)/.exec(summaryLine)?.[1];
    if (!pin || !threadId) return null;
    const rec = JSON.parse(
      readFileSync(join(this.cwd, '.verdant', 'releases', `${pin}-receipts.json`), 'utf8'),
    ) as {
      readonly summary?: { readonly overall?: string };
      readonly requiredTargets?: readonly string[];
      readonly receipts?: readonly { readonly target: string; readonly ordinal: number; readonly state: string; readonly reason?: string }[];
    };
    const required = new Set(rec.requiredTargets ?? []);
    const targets = finalTargetStates(rec.receipts ?? []).map((t) => ({ ...t, required: required.has(t.target) }));
    const version = /^verdantui-v([^@]+)@/.exec(releaseDigest)?.[1] ?? '';
    const event = await this.sendThreadEvent({
      threadId,
      kind: 'message',
      body: `Release receipts for v${version} (${pin}): ${rec.summary?.overall ?? 'unknown'}. ${targets
        .map((t) => `${t.target} ${t.state}${t.required ? '' : ' (optional)'}`)
        .join(', ')}.`,
      data: {
        schema: RELEASE_RECEIPTS_SCHEMA,
        pin,
        version,
        releaseDigest,
        overall: rec.summary?.overall ?? null,
        targets,
      },
    });
    return (event as { readonly id?: string }).id ?? null;
  }

  private trustedOwnerKeysForHelpers(): Array<{ readonly x?: string; readonly y?: string }> {
    const keys: Array<{ readonly x?: string; readonly y?: string }> = RELEASE_STEWARD_KEYS.map((k) => ({
      x: k.publicKeyXY[0],
      y: k.publicKeyXY[1],
    }));
    const pendingPath = join(this.dataDir, 'pending-helper-join.json');
    if (existsSync(pendingPath)) {
      try {
        const pending = JSON.parse(readFileSync(pendingPath, 'utf8')) as {
          ownerPublicKeyJwk?: JsonWebKey;
        };
        if (pending.ownerPublicKeyJwk?.x && pending.ownerPublicKeyJwk?.y) {
          keys.push({ x: pending.ownerPublicKeyJwk.x, y: pending.ownerPublicKeyJwk.y });
        }
      } catch {
        // Ignore corrupt pending join file
      }
    }
    return keys;
  }

  getRevokedHelperPrismIds(): Set<string> {
    const path = join(this.dataDir, 'helper-revocations.json');
    if (!existsSync(path)) return new Set();
    try {
      const list = JSON.parse(readFileSync(path, 'utf8')) as SignedHelperRevocation[];
      return new Set(Array.isArray(list) ? list.map((r) => r.targetPrismId).filter(Boolean) : []);
    } catch {
      return new Set();
    }
  }

  private recordVerifiedHelperRevocation(rev: SignedHelperRevocation): void {
    const path = join(this.dataDir, 'helper-revocations.json');
    const cur: SignedHelperRevocation[] = existsSync(path)
      ? (JSON.parse(readFileSync(path, 'utf8')) as SignedHelperRevocation[])
      : [];
    const next = [...cur.filter((r) => r.targetPrismId !== rev.targetPrismId), rev];
    writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`);
  }

  private recordVerifiedHelperAuthorization(authz: SignedHelperAuthorization): void {
    if (this.identity && authz.helperPrismId === this.identity.prismId) {
      writeFileSync(join(this.dataDir, 'helper-authorization.json'), `${JSON.stringify(authz, null, 2)}\n`);
    }
  }

  private assertLocalHelperAuthorized(toolName: string, localPrismId: string): void {
    // LexLean theorem: revocation_dominates_helper_access
    if (this.getRevokedHelperPrismIds().has(localPrismId)) {
      throw new Error(
        `refused ERR_HELPER_REVOKED: helper ${localPrismId} has been revoked by the owner and cannot run ${toolName}`,
      );
    }
    // Step 8: helpers onboarded via a join invite cannot run privileged tools until owner approves
    const readOnlyTools = new Set([
      'verdant_thread_poll',
      'verdant_thread_list',
      'verdant_thread_event',
      'verdant_custody_status',
      'verdant_push_profile',
      'verdant_push_inbox',
    ]);
    if (readOnlyTools.has(toolName)) return;
    const pendingPath = join(this.dataDir, 'pending-helper-join.json');
    if (!existsSync(pendingPath)) return;
    const authzPath = join(this.dataDir, 'helper-authorization.json');
    if (!existsSync(authzPath)) {
      throw new Error(
        `refused ERR_HELPER_AWAITING_OWNER_APPROVAL: helper ${localPrismId} has not received owner-signed authorization yet`,
      );
    }
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<{
    readonly content: readonly [{ readonly type: 'text'; readonly text: string }];
    readonly isError: boolean;
  }> {
    const id = await this.ensureInitialized();
    const span = this.bus.startSpan(`mcp.${name}`, {
      kind: 'SERVER',
      endpointKind: 'prism',
      endpointId: id.serviceInstanceId,
      attributes: { 'mcp.tool': name },
    });
    try {
      this.assertLocalHelperAuthorized(name, id.prismId);
      let out: unknown;
      switch (name) {
        case 'verdant_identity_sync':
          out = await this.syncGitHubIdentityStream(
            typeof args.label === 'string' && args.label.trim() ? args.label.trim() : 'verdant-mcp-agent',
          );
          break;
        case 'verdant_thread_list':
          out = { threads: this.readThreads() };
          break;
        case 'verdant_thread_create':
          out = {
            thread: await this.createThread({
              title: String(args.title ?? ''),
              cardinality: String(args.cardinality ?? 'dyadic') as ThreadCardinality,
              participants: Array.isArray(args.participants)
                ? (args.participants as ThreadParticipant[])
                : undefined,
            }),
          };
          break;
        case 'verdant_space_proposal': {
          out = await this.spaceProposalStep(args);
          break;
        }
        case 'verdant_thread_send': {
          if (args.expectedRoomBinding !== undefined &&
              (typeof args.expectedRoomBinding !== 'string' || !/^[a-f0-9]{64}$/.test(args.expectedRoomBinding))) throw Error('Invalid expectedRoomBinding');
          this.lastDelivery = null;
          const event = await this.sendThreadEvent({
            threadId: String(args.threadId ?? ''),
            kind: String(args.kind ?? 'message') as ThreadEventKind,
            body: String(args.body ?? ''),
            expectedRoomBinding: args.expectedRoomBinding as string | undefined,
            data: (args.data as Record<string, unknown> | undefined) ?? undefined,
          });
          out = { event, ...(this.lastDelivery ? { delivery: this.lastDelivery } : {}) };
          break;
        }
        case 'verdant_thread_poll': {
          const threadId =
            typeof args.threadId === 'string' && args.threadId ? args.threadId : undefined;
          const synced = await this.boundedThreadPoll(threadId);
          if (threadId) {
            const page = (await this.getStudioAdapter().handleThreadPoll({
              threadId,
              ...(args.limit !== undefined ? { limit: args.limit } : {}),
              ...(args.sinceEventId !== undefined ? { sinceEventId: args.sinceEventId } : {}),
              ...(args.afterIso !== undefined ? { afterIso: args.afterIso } : {}),
              ...(args.beforeEventId !== undefined ? { beforeEventId: args.beforeEventId } : {}),
            })) as Record<string, unknown>;
            out = {
              ...page,
              syncPending: synced.syncPending,
              ingested: synced.ingested,
              advanced: synced.advanced,
              refused: synced.refused,
            };
          } else {
            out = {
              syncPending: synced.syncPending,
              ingested: synced.ingested,
              advanced: synced.advanced,
              refused: synced.refused,
              threads: synced.threads,
            };
          }
          break;
        }
        case 'verdant_thread_event': {
          const original = await this.getStudioAdapter().handleThreadEvent(args);
          const status = this.preSignStatus(String(args.threadId ?? ''), String(args.eventId ?? ''));
          out = status && original && typeof original === 'object' ? { ...original, execution: status } : original;
          break;
        }
        case 'verdant_push_send': {
          // Bytes come from the call, or from this host's own custody by path, so no agent has to
          // hand-encode a file; anything over one push record goes as CID-addressed chunks.
          const source = args.source as
            | { capsuleKappa?: unknown; branch?: unknown; path?: unknown; hostAsset?: unknown }
            | undefined;
          let bytes: Uint8Array | null = null;
          let label = typeof args.label === 'string' ? args.label : '';
          let sourcePath = '';
          if (source && typeof source === 'object') {
            if (source.hostAsset === 'forge-service') {
              sourcePath = join(this.cwd, '.verdant', 'forge', 'verdant-vcs.wasm');
              if (!existsSync(sourcePath)) throw new Error(`refused ERR_SOURCE_NOT_FOUND: no forge service at ${sourcePath}`);
              bytes = new Uint8Array(readFileSync(sourcePath));
              label ||= 'forge-service/verdant-vcs.wasm';
            } else {
              const capsuleKappa = String(source.capsuleKappa ?? '').trim().toLowerCase();
              const branch = typeof source.branch === 'string' && source.branch ? source.branch : 'refs/heads/main';
              sourcePath = String(source.path ?? '');
              const found = await this.getDiskForge().read(capsuleKappa, branch, sourcePath);
              if (!found) throw new Error(`refused ERR_SOURCE_NOT_FOUND: "${sourcePath}" not in ${capsuleKappa} (${branch})`);
              bytes = found.bytes;
              label ||= `${capsuleKappa.slice(0, 8)}:${found.path}@${found.commit.slice(0, 12)}`;
            }
          }
          out = await this.getStudioAdapter().sendPushFile({
            peer: String(args.peer ?? ''),
            ...(bytes ? { bytes } : { blockBase64url: String(args.blockBase64url ?? '') }),
            label,
            path: sourcePath,
            ...(args.urgency !== undefined ? { urgency: args.urgency } : {}),
            ...(args.ttl !== undefined ? { ttl: args.ttl } : {}),
          });
          break;
        }
        case 'verdant_push_profile':
        case 'verdant_push_register':
        case 'verdant_push_inbox':
          out = await this.getStudioAdapter().handlePushTool(name, args);
          break;
        case 'verdant_forge_has_commits':
          out = await this.getStudioAdapter().handleForgeHasCommits(args);
          break;
        case 'verdant_custody_put_authority':
          out = await this.getStudioAdapter().handlePutAuthority(args);
          break;
        case 'verdant_forge_run_queue':
          out = await this.getStudioAdapter().handleRunQueue(args);
          break;
        case 'verdant_forge_receipt':
          out = await this.getStudioAdapter().handleForgeReceipt(args);
          break;
        case 'verdant_room_push':
          out = await this.configureRoomPush(String(args.threadId ?? ''), String(args.action ?? ''));
          break;
        case 'verdant_push_listen':
          out = await this.getStudioAdapter().startAutopushListener({
            rotate: args.rotate === true,
          });
          break;
        case 'verdant_push_offer':
          out = await this.getStudioAdapter().createSealedOfferForPeer({
            peer: String(args.peer ?? ''),
            ...(typeof args.peerHpkePublicKey === 'string'
              ? { peerHpkePublicKey: args.peerHpkePublicKey }
              : {}),
            ...(typeof args.senderVapidPublicKey === 'string' && args.senderVapidPublicKey
              ? { senderVapidPublicKey: args.senderVapidPublicKey }
              : {}),
          });
          break;
        case 'verdant_forge_job_status':
          out = await this.getStudioAdapter().handleJobStatus(String(args.jobId ?? ''));
          break;
        case 'verdant_history_migrate': {
          const threads = this.readThreads();
          const eventsByThread: Record<string, UniversalThreadEvent[]> = {};
          for (const t of threads) {
            eventsByThread[t.id] = this.readThreadEvents(t.id);
          }
          const archive = await this.getStudioAdapter().archivePlaintextHistoryEncrypted({
            threads: threads as unknown as readonly Record<string, unknown>[],
            eventsByThread: eventsByThread as unknown as Readonly<Record<string, readonly Record<string, unknown>[]>>,
          });
          let profilePublished = false;
          if (args.publishCleanProfile !== false) {
            const prof = (await this.getStudioAdapter().handlePushTool('verdant_push_profile', {})) as Record<string, unknown>;
            await this.publishRelayPayloadToPublicIpns(
              id,
              id.prismId,
              { type: SUBSTRATE_PROFILE_SCHEMA, profile: prof },
              { unlinkPrev: true, payloadKind: 'catalog-pin' },
            );
            profilePublished = true;
          }
          out = { ...archive, profilePublished, unlinkedPlaintextPrev: profilePublished };
          break;
        }
        case 'verdant_ui_release_propose':
          out = await this.proposeUiRelease({
            threadId: String(args.threadId ?? ''),
            why: String(args.why ?? ''),
            ...(typeof args.ifDeclined === 'string' ? { ifDeclined: args.ifDeclined } : {}),
          });
          break;
        case 'verdant_ui_publish':
          out = await this.runGatedUiPublish({
            ...(typeof args.signatureEventId === 'string' ? { signatureEventId: args.signatureEventId } : {}),
            ...(typeof args.approvalEventId === 'string' ? { approvalEventId: args.approvalEventId } : {}),
            stage: args.stage === 'canary' ? 'canary' : 'production',
            includeGitHubMirror: args.includeGitHubMirror !== false,
            dryRun: args.dryRun === true,
          });
          break;
        case 'verdant_advance':
          out = await this.advanceClosure(
            typeof args.threadId === 'string' && args.threadId ? args.threadId : undefined,
          );
          break;
        case 'verdant_custody_status':
          out = this.getCustodyInventoryPage({
            ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
            ...(typeof args.offset === 'number' ? { offset: args.offset } : {}),
            ...(typeof args.query === 'string' ? { query: args.query } : {}),
          });
          break;
        case 'verdant_studio_propose': {
          const proposalBody = {
            operation: String(args.operation ?? 'prism-update'),
            title: String(args.title ?? ''),
            citation: String(args.citation ?? ''),
            payload: (args.payload as Record<string, unknown>) ?? {},
          };
          const approvalContext: Record<string, unknown> = {};
          if (typeof args.summary === 'string' && args.summary.trim()) {
            approvalContext.summary = args.summary.trim();
          }
          if (typeof args.changes === 'string' && args.changes.trim()) {
            approvalContext.changes = args.changes.trim();
          }
          if (typeof args.why === 'string' && args.why.trim()) {
            approvalContext.why = args.why.trim();
          }
          if (typeof args.ifDeclined === 'string' && args.ifDeclined.trim()) {
            approvalContext.ifDeclined = args.ifDeclined.trim();
          }
          if (typeof args.reversible === 'boolean' || (typeof args.reversible === 'string' && args.reversible.trim())) {
            approvalContext.reversible = args.reversible;
          }
          if (typeof args.requestedBy === 'string' && args.requestedBy.trim()) {
            approvalContext.requestedBy = args.requestedBy.trim();
          }
          const proposalDigest = blake3Digest(canonicalJson(proposalBody));
          const event = await this.sendThreadEvent({
            threadId: String(args.threadId ?? ''),
            kind: 'proposal',
            body: `Proposal [${proposalBody.operation}]: ${proposalBody.title} (${proposalDigest.slice(0, 20)}…)`,
            data: { ...proposalBody, ...approvalContext, proposalDigest },
          });
          out = { proposalDigest, event };
          break;
        }
        case 'verdant_contact_invite': {
          const id = await this.ensureInitialized();
          const { createContactInviteCard, encodeContactInviteUrl } = await import('../src/engine/verdantAccessControl');
          const card = await createContactInviteCard(id as never, {
            displayName: id.prismId,
            kind: 'agent',
            ...(typeof args.note === 'string' ? { note: args.note } : {}),
            ...(typeof args.ttlHours === 'number' ? { ttlHours: args.ttlHours } : {}),
            ...(this.getLocalMailboxIpnsName() ? { ipnsMailbox: this.getLocalMailboxIpnsName() as string } : {}),
          });
          out = { url: encodeContactInviteUrl(`${VERDANT_UI_ORIGIN}/VerdantUI/`, card), inviteId: card.inviteId, expiresAt: card.expiresAt };
          break;
        }
        case 'verdant_forge_inspect': {
          // Pages is user discovery only, never a work path: the engine frame pin is read from this
          // node's own custody (the parity-verified package written by bootstrap), never a gateway.
          const engine = this.getCustodyInventoryPage({ query: 'stitch://verdant/engine', limit: 1 }).packages[0];
          let framePin: { name: string; capsuleKappa: string; capsuleByteLen: number; dataShardsK: number; totalShardsN: number; shardsHeld: number; reconstructed: true; kernelAdmitted: boolean } | null = null;
          let refusal: string | null = engine ? null : 'ERR_ENGINE_NOT_IN_CUSTODY';
          if (engine) {
            for (const entry of readdirSync(this.custodyDir).sort()) {
              const dir = join(this.custodyDir, entry);
              const pinFile = join(dir, 'pin.json');
              if (!existsSync(pinFile)) continue;
              try {
                const pin = parseKernelPin(readFileSync(pinFile, 'utf8'));
                if (pin.name !== engine.name || pin.capsuleKappa !== engine.capsuleKappa) continue;
                // An indexed pin is not custody: k verified shards must rebuild exactly the pinned kappa.
                const shardFiles = readdirSync(dir).filter((f) => /^shard-\d+\.stch$/.test(f)).sort();
                if (shardFiles.length < pin.dataShardsK) {
                  refusal = 'ERR_ENGINE_SHARDS_INSUFFICIENT';
                  continue;
                }
                let rebuilt: { manifestRootHex: string } | null = null;
                try {
                  rebuilt = await recoverStch2KofN(shardFiles.map((f) => new Uint8Array(readFileSync(join(dir, f)))), pin.capsuleKappa);
                } catch {
                  rebuilt = null;
                }
                if (!rebuilt || rebuilt.manifestRootHex !== pin.capsuleKappa) {
                  refusal = 'ERR_ENGINE_RECONSTRUCTION_FAILED';
                  continue;
                }
                refusal = null;
                framePin = {
                  name: pin.name,
                  capsuleKappa: pin.capsuleKappa,
                  capsuleByteLen: pin.capsuleByteLen,
                  dataShardsK: pin.dataShardsK,
                  totalShardsN: pin.totalShardsN,
                  shardsHeld: shardFiles.length,
                  reconstructed: true,
                  kernelAdmitted: Boolean((pin as { kernel?: unknown }).kernel),
                };
                break;
              } catch {
                // malformed entry: skipped, as in the inventory
              }
            }
          }
          out = {
            source: 'custody',
            framePin,
            ...(framePin ? {} : { code: refusal ?? 'ERR_ENGINE_NOT_IN_CUSTODY' }),
            custody: this.getCustodyInventoryPage({ limit: 10, offset: 0 }),
          };
          break;
        }
        case 'verdant_forge_tree': {
          const capsuleKappa = String(args.capsuleKappa ?? '').trim().toLowerCase();
          const branch = typeof args.branch === 'string' && args.branch ? args.branch : 'refs/heads/main';
          const prefix = typeof args.prefix === 'string' ? args.prefix : '';
          const res = await this.getDiskForge().tree(capsuleKappa, branch, prefix);
          out = {
            ...res,
            totalPaths: res.paths.length,
          };
          break;
        }
        case 'verdant_forge_read': {
          const capsuleKappa = String(args.capsuleKappa ?? '').trim().toLowerCase();
          const branch = typeof args.branch === 'string' && args.branch ? args.branch : 'refs/heads/main';
          const filePath = String(args.path ?? '');
          const encoding = args.encoding === 'base64' ? 'base64' : 'utf8';
          const found = await this.getDiskForge().read(capsuleKappa, branch, filePath);
          if (!found) {
            throw new Error(`refused: path "${filePath}" not found in ${capsuleKappa} (${branch})`);
          }
          let content =
            encoding === 'base64'
              ? Buffer.from(found.bytes).toString('base64')
              : new TextDecoder().decode(found.bytes);
          const startLine = typeof args.startLine === 'number' ? Math.max(1, Math.floor(args.startLine)) : undefined;
          const endLine = typeof args.endLine === 'number' ? Math.max(1, Math.floor(args.endLine)) : undefined;
          if (encoding === 'utf8' && (startLine !== undefined || endLine !== undefined)) {
            const lines = content.split('\n');
            content = lines.slice((startLine ?? 1) - 1, endLine ?? lines.length).join('\n');
          }
          out = {
            capsuleKappa: found.capsuleKappa,
            name: found.name,
            branch: found.branch,
            commit: found.commit,
            path: found.path,
            sha256: found.sha256,
            byteLength: found.byteLength,
            encoding,
            content,
          };
          break;
        }
        case 'verdant_forge_write': {
          const capsuleKappa = String(args.capsuleKappa ?? '').trim().toLowerCase();
          const branch = String(args.branch ?? '').trim();
          const from = typeof args.from === 'string' && args.from ? args.from : null;
          const puts = Array.isArray(args.puts) ? (args.puts as ForgePutSpec[]) : [];
          const deletes = Array.isArray(args.deletes) ? args.deletes.map(String) : [];
          const message = String(args.message ?? '').trim();
          const author =
            typeof args.author === 'string' && args.author.trim()
              ? args.author.trim()
              : `${id.prismId} <${id.prismId}>`;
          const time = typeof args.time === 'number' ? args.time : undefined;
          const result = await this.getDiskForge().write({
            capsuleKappa,
            branch,
            from,
            puts,
            deletes,
            message,
            author,
            time,
          });
          if (result.ok && result.pin && typeof args.postFrameUpdateThreadId === 'string' && args.postFrameUpdateThreadId) {
            await this.sendThreadEvent({
              threadId: args.postFrameUpdateThreadId,
              kind: 'frame-update',
              body: `Forge write committed on ${branch} (commit ${result.commit?.slice(0, 8)}): new capsule ${result.pin.capsuleKappa} (${result.pin.name}).`,
              data: {
                branch,
                commit: result.commit,
                parentCapsuleKappa: result.parentCapsuleKappa,
                kernelKappa: result.pin.capsuleKappa,
                pin: result.pin,
                gates: result.gates,
              },
            });
          }
          out = result;
          break;
        }
        default:
          throw new Error(`refused: unknown MCP tool "${name}"`);
      }
      span.end('ok');
      this.flushOtlp(id.prismId);
      return {
        content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
        isError: false,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      span.setAttributes({ 'error.type': 'refusal' });
      span.end('error', msg);
      this.flushOtlp(id.prismId);
      return {
        content: [{ type: 'text', text: msg.startsWith('refused:') ? msg : `refused: ${msg}` }],
        isError: true,
      };
    }
  }

  async handleJsonRpc(req: {
    readonly jsonrpc?: string;
    readonly id?: string | number | null;
    readonly method?: string;
    readonly params?: Record<string, unknown>;
  }): Promise<Record<string, unknown> | null> {
    const id = req.id ?? null;
    const method = req.method ?? '';

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }
    if (method === 'initialize') {
      await this.ensureInitialized();
      for (const thread of this.readThreads()) if (this.roomPushScope(thread.id)) this.scheduleRoomPush(thread.id);
      void this.getStudioAdapter().restoreEnrolledListener().catch(e => console.error('Verdant push restore:', String(e)));
      if (process.env.VERDANT_CHAT_PUSH_THREAD && process.env.VERDANT_CHAT_PUSH_PORT)
        await this.startPairedChatPush(
          process.env.VERDANT_CHAT_PUSH_THREAD,
          process.env.VERDANT_CHAT_PUSH_PORT,
        );
      const SUPPORTED_VERSIONS = new Set(['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28']);
      const requestedVersion =
        typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion.trim() : '';
      const protocolVersion = SUPPORTED_VERSIONS.has(requestedVersion)
        ? requestedVersion
        : '2026-07-28';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            ...(this.pairedPush
              ? {
                  experimental: {
                    'verdant/paired-chat-push': { threadId: this.pairedPush.route.threadId },
                  },
                }
              : {}),
            tools: { listChanged: false },
            resources: { subscribe: true, listChanged: true },
            logging: {},
          },
          serverInfo: { name: 'verdant-mcp', version: '0.18.24' },
        },
      };
    }
    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (method === 'logging/setLevel') {
      const level = String(req.params?.level ?? 'info') as McpLogLevel;
      if (!(level in MCP_LOG_SEVERITY)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Invalid logging level: ${level}` },
        };
      }
      this.minLogLevel = level;
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: VERDANT_MCP_TOOLS },
      };
    }
    if (method === 'tools/call') {
      const toolName = String(req.params?.name ?? '');
      const known = VERDANT_MCP_TOOLS.some((t) => t.name === toolName);
      if (!known) {
        const reason = `refused ERR_UNKNOWN_TOOL: ${toolName} is not a tool of verdant-mcp`;
        this.emitLogAlert('warning', 'verdant.security', { code: 'ERR_UNKNOWN_TOOL', toolName, reason });
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: reason },
        };
      }
      const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const result = await this.callTool(toolName, toolArgs);
      return { jsonrpc: '2.0', id, result };
    }
    if (method === 'resources/templates/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resourceTemplates: [
            {
              uriTemplate: 'verdant://mailbox/{ipnsName}',
              name: 'Verified Verdant Public-IPFS Mailbox',
              mimeType: 'application/json',
            },
            {
              uriTemplate: 'verdant://thread/{threadId}',
              name: 'Verified Verdant Thread',
              mimeType: 'application/json',
            },
            {
              uriTemplate: 'verdant://capsule/{capsuleKappa}',
              name: 'Verified Verdant Custody Capsule',
              mimeType: 'application/json',
            },
          ],
        },
      };
    }
    if (method === 'resources/list') {
      const custody = this.getCustodyInventory();
      const threads = this.readThreads();
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: 'verdant://alerts',
              name: 'Verdant Verified Inbox & Security Alert Stream',
              mimeType: 'application/json',
            },
            ...Array.from(this.followedMailboxes).map((ipnsName) => ({
              uri: `verdant://mailbox/${ipnsName}`,
              name: `Verdant Mailbox (${ipnsName.slice(0, 14)}...)`,
              mimeType: 'application/json',
            })),
            ...threads.map((t) => ({
              uri: `verdant://thread/${t.id}`,
              name: `Verdant Thread: ${t.title}`,
              mimeType: 'application/json',
            })),
            ...custody.packages.map((c) => ({
              uri: `verdant://capsule/${c.capsuleKappa}`,
              name: `Verdant Capsule (${c.name})`,
              mimeType: 'application/json',
            })),
            {
              uri: 'verdant://identity-stream/github',
              name: 'Verdant GitHub Identity Stream',
              mimeType: 'application/json',
            },
            {
              uri: 'verdant://custody/inventory',
              name: 'Verdant Local Custody Inventory',
              mimeType: 'application/json',
            },
          ],
        },
      };
    }
    if (method === 'resources/subscribe') {
      const uri = String(req.params?.uri ?? '').trim();
      if (!uri.startsWith('verdant://')) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unsupported resource URI for subscribe: ${uri}` },
        };
      }
      const viewerPrismId =
        typeof req.params?.viewerPrismId === 'string' && req.params.viewerPrismId.trim()
          ? req.params.viewerPrismId.trim()
          : undefined;
      if (uri.startsWith('verdant://thread/') && viewerPrismId) {
        const threadId = uri.slice('verdant://thread/'.length);
        const thread = this.readThread(threadId);
        if (!thread || !this.isThreadMember(thread, viewerPrismId)) {
          const reason = `refused: viewer ${viewerPrismId} is not a current member of ${uri}`;
          this.emitLogAlert('warning', 'verdant.security', { uri, viewerPrismId, reason });
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32003, message: reason },
          };
        }
        this.subscriptionViewers.set(uri, viewerPrismId);
      }
      this.subscriptions.add(uri);
      if (uri.startsWith('verdant://thread/')) {
        const threadId = uri.slice('verdant://thread/'.length);
        const self = await this.ensureInitialized();
        const thread = this.readThread(threadId);
        if (thread && this.isThreadMember(thread, self.prismId)) this.watchRoom(threadId);
      }
      if (uri.startsWith('verdant://mailbox/')) {
        this.followedMailboxes.add(uri.slice('verdant://mailbox/'.length));
      }
      this.ensureSubscriptionWatcher();
      return {
        jsonrpc: '2.0',
        id,
        result: { subscribed: true, uri, seq: this.notificationSeq },
      };
    }
    if (method === 'resources/unsubscribe') {
      const uri = String(req.params?.uri ?? '').trim();
      this.subscriptions.delete(uri);
      if (uri.startsWith('verdant://thread/')) this.roomWatchCursors.delete(uri.slice('verdant://thread/'.length));
      if (!this.roomWatchCursors.size) { this.roomWatcher?.close(); this.roomWatcher = undefined; }
      this.subscriptionViewers.delete(uri);
      if (this.subscriptions.size === 0 && this.subscriptionTimer) {
        clearInterval(this.subscriptionTimer);
        this.subscriptionTimer = null;
      }
      return { jsonrpc: '2.0', id, result: { unsubscribed: true, uri } };
    }
    if (method === 'resources/read') {
      const uri = String(req.params?.uri ?? '');
      if (uri === 'verdant://alerts') {
        const afterSeq = Number(req.params?.afterSeq ?? 0) || 0;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  { seq: this.notificationSeq, alerts: this.getAlertsSince(afterSeq) },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }
      if (uri.startsWith('verdant://thread/')) {
        const threadId = uri.slice('verdant://thread/'.length);
        const thread = this.readThread(threadId);
        if (!thread) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Thread resource not found: ${uri}` },
          };
        }
        const viewerPrismId =
          typeof req.params?.viewerPrismId === 'string' && req.params.viewerPrismId.trim()
            ? req.params.viewerPrismId.trim()
            : this.subscriptionViewers.get(uri);
        if (viewerPrismId && !this.isThreadMember(thread, viewerPrismId)) {
          const reason = `refused: viewer ${viewerPrismId} is not a current member of ${uri}`;
          this.emitLogAlert('warning', 'verdant.security', { uri, viewerPrismId, reason });
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32003, message: reason },
          };
        }
        if (req.params?.history === true) {
          const self = await this.ensureInitialized();
          if (!this.isThreadMember(thread, self.prismId) || this.getRevokedHelperPrismIds().has(self.prismId)) {
            return {jsonrpc: '2.0', id, error: {code: -32003, message: 'refused: local identity is not a current authorized room member'}};
          }
          const after = req.params.afterSeq ?? 0, limit = req.params.limit ?? 50;
          if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0 ||
              typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50) {
            return {jsonrpc: '2.0', id, error: {code: -32602, message: 'refused: expected nonnegative afterSeq and limit 1 to 50'}};
          }
          const path = this.threadEventsPath(threadId);
          const size = existsSync(path) ? statSync(path).size : 0;
          let latestSeq = 0;
          const events = [];
          if (size) {
            const input = createReadStream(path, {encoding: 'utf8', end: size - 1});
            const lines = createInterface({input, crlfDelay: Infinity});
            try {
              for await (const line of lines) {
                if (!line.trim()) continue;
                latestSeq++;
                if (latestSeq > after && events.length < limit) events.push({...JSON.parse(line), eventSeq: latestSeq});
              }
            } finally { lines.close(); input.destroy(); }
          }
          if (after > latestSeq) return {jsonrpc: '2.0', id, error: {code: -32602, message: 'refused ERR_BAD_SEQUENCE: afterSeq exceeds thread head'}};
          const current = this.readThread(threadId);
          if (!current || !this.isThreadMember(current, self.prismId) || (viewerPrismId && !this.isThreadMember(current, viewerPrismId)) ||
              this.getRevokedHelperPrismIds().has(self.prismId)) {
            return {jsonrpc: '2.0', id, error: {code: -32003, message: 'refused: room membership changed while reading'}};
          }
          return {jsonrpc: '2.0', id, result: {contents:[{uri, mimeType:'application/json',
            text: JSON.stringify({thread: current, events, latestSeq, hasMore: after + events.length < latestSeq})}]}};
        }
        const allEvents = this.readThreadEvents(threadId);
        const latestSeq = allEvents.length;
        const retainedStartIdx = Math.max(0, latestSeq - this.maxRetainedThreadEvents);
        const oldestRetainedSeq = latestSeq === 0 ? 0 : retainedStartIdx + 1;
        const allWithSeq = allEvents.map((ev, idx) => ({
          ...ev,
          eventSeq: idx + 1,
        }));
        const retained = allWithSeq.slice(retainedStartIdx);
        const preRetainedGovernance = allWithSeq
          .slice(0, retainedStartIdx)
          .filter(isStewardGovernanceEvent);
        const governanceEvents = allWithSeq.filter(isStewardGovernanceEvent);
        const rawCursor = req.params?.afterSeq ?? req.params?.cursor;
        const parsedAfterSeq =
          typeof rawCursor === 'number'
            ? rawCursor
            : typeof rawCursor === 'string' && /^cur-.*-(\d+)$/.test(rawCursor)
              ? Number(rawCursor.replace(/^cur-.*-/, ''))
              : typeof rawCursor === 'string' && /^\d+$/.test(rawCursor)
                ? Number(rawCursor)
                : 0;
        if (parsedAfterSeq > latestSeq) {
          const reason = `refused ERR_BAD_SEQUENCE: sequence ${parsedAfterSeq} is after the head ${latestSeq} of ${uri}`;
          this.emitLogAlert('warning', 'verdant.security', {
            code: 'ERR_BAD_SEQUENCE',
            uri,
            seen: parsedAfterSeq,
            head: latestSeq,
            reason,
          });
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: reason },
          };
        }
        const gapDetected =
          parsedAfterSeq > 0 && oldestRetainedSeq > 1 && parsedAfterSeq < oldestRetainedSeq - 1;
        const events =
          parsedAfterSeq <= 0 || gapDetected
            ? [...preRetainedGovernance, ...retained]
            : retained.filter((ev) => ev.eventSeq > parsedAfterSeq);
        const cursor = `cur-${threadId}-${latestSeq}`;
        const execution = this.preSignStatus(threadId, undefined, viewerPrismId);
        const statusEtag = execution ? blake3Digest(canonicalJson({ latestSeq, execution })) : String(latestSeq);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                _meta: { sequence: latestSeq, etag: statusEtag },
                text: JSON.stringify(
                  {
                    seq: this.notificationSeq,
                    cursor,
                    latestSeq,
                    oldestRetainedSeq,
                    gapDetected,
                    snapshotRequired: gapDetected,
                    thread,
                    events,
                    ...(execution ? { execution } : {}),
                    governanceEvents,
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        };
      }
      if (uri.startsWith('verdant://capsule/')) {
        const kappa = uri.slice('verdant://capsule/'.length).toLowerCase();
        const includeShards = req.params?.includeShards === true;
        try {
          const summary = await this.getStudioAdapter().handleCapsuleSummary(kappa, includeShards);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  _meta: { sequence: 1, etag: '1' },
                  text: JSON.stringify(summary, null, 2),
                },
              ],
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32002,
              message: err instanceof Error ? err.message : `Capsule resource not found: ${uri}`,
            },
          };
        }
      }
      if (uri.startsWith('verdant://mailbox/')) {
        const ipnsName = uri.slice('verdant://mailbox/'.length);
        try {
          const verified = await this.readVerifiedMailboxResource(ipnsName);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: 'application/json',
                  _meta: { sequence: verified.sequence, etag: String(verified.sequence) },
                  text: JSON.stringify(verified, null, 2),
                },
              ],
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32002,
              message: err instanceof Error ? err.message : `Failed to verify mailbox ${uri}`,
            },
          };
        }
      }
      if (uri === 'verdant://identity-stream/github') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(this.streamState?.doc ?? null, null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'verdant://custody/inventory') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(this.getCustodyInventory(), null, 2),
              },
            ],
          },
        };
      }
      const reason = `refused ERR_UNKNOWN_RESOURCE: ${uri} is not a supported resource kind of verdant-mcp`;
      this.emitLogAlert('warning', 'verdant.security', { code: 'ERR_UNKNOWN_RESOURCE', uri, reason });
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32002, message: reason },
      };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }
}

function runStdioServer(runtime: VerdantMcpRuntime): void {
  let buf = Buffer.alloc(0);
  let useContentLength = false;
  let queue: Promise<void> = Promise.resolve();

  const writeResponse = (resp: Record<string, unknown>) => {
    const json = JSON.stringify(resp);
    if (useContentLength) {
      const bytes = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const unsubscribeNotifications = runtime.addNotificationListener((notif) => {
    writeResponse(notif as unknown as Record<string, unknown>);
  });

  const dispatchMessage = (rawJson: string) => {
    queue = queue.then(async () => {
      try {
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        const resp = await runtime.handleJsonRpc(parsed);
        if (resp) writeResponse(resp);
      } catch (err) {
        writeResponse({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : 'Parse error' },
        });
      }
    });
  };

  process.stdin.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length > 0) {
      const head = buf.subarray(0, Math.min(32, buf.length)).toString('utf8');
      if (head.startsWith('Content-Length:')) {
        useContentLength = true;
        const sep = buf.indexOf('\r\n\r\n');
        if (sep === -1) return;
        const header = buf.subarray(0, sep).toString('utf8');
        const m = /Content-Length:\s*(\d+)/i.exec(header);
        if (!m) {
          buf = buf.subarray(sep + 4);
          continue;
        }
        const len = Number(m[1]);
        const bodyStart = sep + 4;
        if (buf.length < bodyStart + len) return;
        const body = buf.subarray(bodyStart, bodyStart + len).toString('utf8');
        buf = buf.subarray(bodyStart + len);
        void dispatchMessage(body);
      } else {
        const nl = buf.indexOf('\n');
        if (nl === -1) return;
        const line = buf.subarray(0, nl).toString('utf8').trim();
        buf = buf.subarray(nl + 1);
        if (line) dispatchMessage(line);
      }
    }
  });

  process.stdin.on('end', () => {
    unsubscribeNotifications();
    runtime.dispose();
    void queue.finally(() => process.exit(0));
  });
}

// The shim caches each granted runtime by its sha256 as runtime-<sha256>.mjs and runs it from there.
const isMain = isEntryModule(import.meta.url, 'verdant-mcp-server', 'verdant-mcp', /^runtime-[0-9a-f]{64}$/);

if (isMain && process.argv[2] === '--room-chat') {
  import('./verdant-room-chat-host').then(({runRoomChatHost}) => runRoomChatHost(process.argv[3])).catch(error => {
    console.error('verdant-room-chat:', error.message);
    process.exitCode = 1;
  });
} else if (isMain) {
  const runtime = new VerdantMcpRuntime({
    cwd: process.env.VERDANT_CWD || process.cwd(),
    ...(process.env.VERDANT_DATA_DIR ? { dataDir: process.env.VERDANT_DATA_DIR } : {}),
    ...(process.env.VERDANT_CUSTODY_DIR ? { custodyDir: process.env.VERDANT_CUSTODY_DIR } : {}),
    subscriptionPollIntervalMs: Number(process.env.VERDANT_MCP_POLL_MS || '15000'),
  });
  runStdioServer(runtime);
}

/** Checks an existing approval against the exact grant proposal selected by installed policy. */
export async function matchPreSignApproval(
  thread: UniversalThreadRecord,
  grantProposal: UniversalThreadEvent | undefined,
  approval: UniversalThreadEvent | undefined,
  expected: {
    readonly approvalEventId: string;
    readonly grantProposalEventId: string;
    readonly grantPayload: Readonly<Record<string, unknown>>;
    readonly grantProposalDigest: string;
    readonly stewardPrismId: string;
    readonly stewardKeyThumbprint: string;
  },
): Promise<'missing' | 'mismatch' | 'matched'> {
  if (!approval || !grantProposal) return 'missing';
  const data = grantProposal.data;
  if (
    grantProposal.threadId !== thread.id ||
    grantProposal.id !== expected.grantProposalEventId ||
    grantProposal.kind !== 'proposal' ||
    !data ||
    typeof data.operation !== 'string' ||
    typeof data.title !== 'string' ||
    typeof data.citation !== 'string' ||
    !data.payload || typeof data.payload !== 'object' || Array.isArray(data.payload) ||
    canonicalJson(data.payload) !== canonicalJson(expected.grantPayload)
  ) return 'mismatch';
  const digest = blake3Digest(canonicalJson({
    operation: data.operation, title: data.title, citation: data.citation, payload: data.payload,
  }));
  if (digest !== data.proposalDigest || digest !== expected.grantProposalDigest) return 'mismatch';
  if (
    !/^blake3:[0-9a-f]{64}$/.test(expected.grantProposalDigest) ||
    !expected.stewardKeyThumbprint ||
    approval.threadId !== thread.id ||
    approval.id !== expected.approvalEventId ||
    approval.kind !== 'approval' ||
    approval.senderKind !== 'human' ||
    approval.senderPrismId !== expected.stewardPrismId ||
    approval.data?.decision !== 'grant' ||
    approval.data?.proposalDigest !== expected.grantProposalDigest
  ) return 'mismatch';
  const verdict = await verifyStitchThreadEvent({
    event: approval,
    thread,
    pinnedKeys: new Map([[expected.stewardPrismId, expected.stewardKeyThumbprint]]),
  });
  return verdict.ok && verdict.keyThumbprint === expected.stewardKeyThumbprint
    ? 'matched'
    : 'mismatch';
}

type PreSignCursor = { readonly file: string; readonly offset: number };
type PreSignClaim = { readonly token: string; readonly declaration: UniversalThreadEvent };
export interface InstalledPreSignBinding {
  readonly subject: string;
  readonly effect: 'generate-space-card' | 'assess-product';
  readonly inputDigest: string;
  readonly audienceDigest: string;
  readonly occurrenceDigest: string;
  readonly checkpoint: string;
  readonly approval: Parameters<typeof matchPreSignApproval>[3];
  readonly grantProposal?: UniversalThreadEvent;
  readonly approvalEvent?: UniversalThreadEvent;
}

/** Trusted issuer capability. None of these operations is an MCP client argument. */
export interface InstalledPreSignDriver {
  /** Re-arm from durable state on restart, authority changes and due retries. */
  /** Replay durable due qualifications on boot. Retry a rejected or pending callback through the issuer scheduler. */
  onQualified(attempt: (threadId: string, proposalId: string, revision: string) =>
    Promise<'admitted' | 'retry' | 'irrelevant'>): void;
  signingTarget(threadId: string, proposalId: string, revision: string): SigningTarget | null;
  /** At commit recheck current signing authority, threshold, qualified candidate and completed solicitations.
   * Reserve one solicitation and outbox entry atomically; an existing or completed solicitation keeps its identity.
   * Redeliver the same ID; an ambiguous send reconciles the target before another attempt. */
  ensureSigningRequest(request: { readonly key: string; readonly run: QualifiedRun; readonly target: SigningTarget }):
    Promise<'admitted' | 'retry'>;
  deliveredRequest(threadId: string, proposalId: string, revision: string): {
    readonly id: string; readonly sendReceiptId: string; readonly completed: boolean; readonly steward: string; readonly audienceDigest: string;
    readonly runId: string; readonly revisionDigest: string; readonly commit: string; readonly tree: string;
  } | null;
  qualification(threadId: string, proposalId: string, revisionDigest: string): ReleaseQualification | null;
  onWake(wake: (threadId: string) => void): void;
  retry(threadId: string): void;
  /** Idempotent, bounded intake. Overflow remains in the admitted thread log. */
  offerFresh(threadId: string, declaration: UniversalThreadEvent): Promise<void>;
  cursor(threadId: string): Promise<PreSignCursor | null>;
  /** Compare-and-set the cursor and durably retain EVERY declaration in one transaction.
   * Apply backpressure without advancing the cursor if there is insufficient capacity. */
  storePage(threadId: string, before: PreSignCursor | null, after: PreSignCursor,
    declarations: readonly PreSignRecordRef[]): Promise<boolean>;
  /** Lease a bounded page fairly. Expired leases become eligible after a restart. */
  claim(threadId: string, lane: 'fresh' | 'history', limit: number): Promise<readonly PreSignClaim[]>;
  settle(token: string, status: 'admitted' | 'irrelevant' | 'retry'): Promise<void>;
  /** Resolve admitted grant records and CURRENT trusted selectors; null means pending. */
  resolve(threadId: string, declaration: UniversalThreadEvent): Promise<InstalledPreSignBinding | 'irrelevant' | null>;
  /** Atomically validate current registration, audience, occurrence, checkpoint and grant at
   * reservation/commit. Reconcile a previously issued effect at the target under the same key. */
  reserveOrRecover(request: {
    readonly key: string; readonly threadId: string; readonly declarationId: string;
    readonly declarationDigest: string; readonly binding: InstalledPreSignBinding;
  }): Promise<'admitted' | 'retry'>;
}

type ReleaseGateReceipt = Parameters<NonNullable<
  NonNullable<Parameters<typeof foldSpaceProposals>[1]>['verifyGateReceipt']
>>[0];
type ReleaseGateVerdict = { readonly ok: true } | { readonly ok: false; readonly code: string; readonly reason: string };
type QualifiedGate = Required<ReleaseGateReceipt> & { readonly gate: string; readonly ok: boolean };
type QualifiedRun = {
  readonly status: 'passed'; readonly threadId: string; readonly proposalId: string; readonly revisionDigest: string;
  readonly runId: string; readonly candidateCommit: string; readonly candidateTree: string;
  readonly assessorBindingId: string; readonly assessorBindingSha256: string;
  readonly executableRegistrationId: string; readonly executorGrantId: string;
  readonly requiredGates: readonly string[]; readonly results: readonly QualifiedGate[];
};
type ReleaseQualification = QualifiedRun | { readonly status: 'pending' | 'refused'; readonly reason: string };

export interface InstalledPreSignStatusReader {
  /** Current request principal from authenticated transport/session context; never request JSON. */
  authenticatedViewer(): string | null;
  /** An audience-filtered projection of the durable claim registry. Read against current membership
   * and authority in the same snapshot. The revision changes on status or audience changes. */
  read(threadId: string, viewer: string, declarationId?: string): {
    readonly threadId: string; readonly viewer: string; readonly revision: string;
    readonly declarations: readonly {
      readonly declarationId: string; readonly pendingId: string; readonly runId?: string;
      readonly proposalId?: string; readonly revisionDigest?: string;
      readonly state: 'pending' | 'running' | 'passed' | 'refused';
      readonly missingBindings: readonly string[];
    }[];
  } | null;
}

type SigningTarget = { readonly steward: string; readonly audienceDigest: string; readonly checkpoint: string };

type PreSignRecordRef = { readonly id: string; readonly digest: string; readonly start: number; readonly end: number };

/** Parse admitted records off the stdio event loop. Only small locators cross the worker boundary. */
async function classifyPreSignRecords(path: string, file: string, threadId: string,
  ranges: Array<[number, number]>): Promise<PreSignRecordRef[]> {
  const { Worker } = await import('node:worker_threads');
  const program = `import { open } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { setImmediate as yieldTurn } from 'node:timers/promises';
const {path,file,threadId,ranges} = workerData;
const fd = await open(path,'r');
try {
  const stat = await fd.stat();
  if (String(stat.dev)+'/'+String(stat.ino) !== file) throw new Error('admitted log changed');
  const found = [];
  for (const [start,end] of ranges) {
    const buf = Buffer.allocUnsafe(end-start);
    for (let n=0;n<buf.length;) {
      const {bytesRead} = await fd.read(buf,n,Math.min(65536,buf.length-n),start+n);
      if (!bytesRead) throw new Error('incomplete admitted record');
      n+=bytesRead;
      if (n<buf.length) await yieldTurn();
    }
    const ev = JSON.parse(buf.toString('utf8'));
    if (ev.threadId === threadId && ev.kind === 'proposal' &&
        (ev.data?.operation === 'stage-bindings' || ev.data?.operation === 'prism-update')) {
      if (typeof ev.id !== 'string' || typeof ev.digest !== 'string') throw new Error('invalid admitted record');
      found.push({id:ev.id,digest:ev.digest,start,end});
    }
  }
  parentPort.postMessage(found);
} finally { await fd.close(); }`;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(program)), {
      execArgv: [], workerData: { path, file, threadId, ranges },
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('admitted-record worker exited before returning its page')));
  });
}
