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

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import { deriveKeys as studioDeriveKeys } from '../src/generated/studio/history-identity.mjs';
import * as studioHistoryKappa from '../src/generated/studio/history-kappa.mjs';
import {
  parseKernelPin,
  recoverStch2KofN,
  type PrismInstanceIdentity,
} from '../src/engine/stitchKernelCustody';

export { pushEngine, studioHistoryKappa, studioCompactReceipt };

const pushToolsJson = JSON.parse(
  readFileSync(new URL('../src/generated/studio/push-mcp-tools.json', import.meta.url), 'utf8'),
) as { readonly tools: ReadonlyArray<{ readonly name: string; readonly description: string; readonly inputSchema: Record<string, unknown> }> };

export const STUDIO_PUSH_TOOLS = pushToolsJson.tools;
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
  readonly boundAt: string;
}

export interface StudioAdapterHost {
  readonly cwd: string;
  readonly dataDir: string;
  readonly custodyDir: string;
  readonly fetchImpl: typeof fetch;
  getIdentity(): Promise<PrismInstanceIdentity>;
  getLocalIpnsName(): Promise<string | null>;
  publishProfileToIpns?(profile: Record<string, unknown>): Promise<void>;
  isAuthorizedPeerKey?(peer: string, signedBy: string): Promise<boolean>;
  getThreadEvents(threadId: string): readonly Record<string, unknown>[] | null;
  hasHeldGrantEvent(eventId: string): boolean;
  onForgeJobEnqueued?(job: EnqueuedForgeJob): Promise<void> | void;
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

function writeJsonAtomic(filePath: string, value: unknown, mode?: number): void {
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
  private readonly authoritiesDir: string;
  private readonly forgeJobsDir: string;
  private readonly forgeReceiptsDir: string;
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
    this.pushDir = join(host.dataDir, 'push');
    this.pushInboxDir = join(this.pushDir, 'inbox');
    this.pushBindingsPath = join(this.pushDir, 'bindings.json');
    this.pushIndexPath = join(this.pushDir, 'inbox-index.json');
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

  private async buildPushNode() {
    const id = await this.host.getIdentity();
    const keys = await this.ensureDerivedPushKeys();
    const ipnsMailbox = await this.host.getLocalIpnsName();
    return {
      hpke: { sk: keys.hpkeSk, pk: keys.hpkePk },
      vapid: { sk: keys.vapidSk, pk: keys.vapidPk },
      subject: `https://verdant.local/peers/${encodeURIComponent(id.prismId)}`,
      fetch: this.host.fetchImpl,
      profile: async () => ({
        schema: 'verdant/substrate-profile/1',
        prismId: id.prismId,
        peerId: id.serviceInstanceId,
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
          const all = this.readBindings();
          all[peer] = {
            peer,
            endpoint: sub.endpoint,
            keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
            signedBy: sub.signedBy,
            boundAt: new Date().toISOString(),
          };
          writeJsonAtomic(this.pushBindingsPath, all, 0o600);
        },
        binding: async (peer: string) => {
          const all = this.readBindings();
          return all[peer] ?? null;
        },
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

  async handlePushTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const node = await this.buildPushNode();
    const h = createPushHandlers(node) as unknown as Record<
      string,
      (a: Record<string, unknown>) => Promise<unknown>
    >;
    const fn = h[name];
    if (!fn) throw new Error(`refused ERR_UNKNOWN_TOOL: ${name}`);
    return fn(args);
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
      .sort()
      .slice(0, pin.dataShardsK);
    if (shardFiles.length >= pin.dataShardsK) {
      try {
        const recovered = await recoverStch2KofN(
          shardFiles.map((f) => new Uint8Array(readFileSync(join(pkgDir, f)))),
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

  private buildCutoverNode() {
    return {
      inboxBlock: async (cid: string) => this.readInboxBlock(cid),
      custodyHas: async (sha256: string) => {
        const clean = sha256.toLowerCase();
        const metaPath = join(this.authoritiesDir, `${clean}.meta.json`);
        const binPath = join(this.authoritiesDir, `${clean}.bin`);
        if (!existsSync(binPath)) return null;
        const bin = new Uint8Array(readFileSync(binPath));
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
}
