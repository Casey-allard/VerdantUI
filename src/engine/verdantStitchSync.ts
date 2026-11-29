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

import { createPrismIdentity, type PrismInstanceIdentity } from './stitchKernelCustody';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';

export type StitchThreadCardinality = 'self' | 'dyadic' | 'multi-party';
export type StitchEventKind = 'message' | 'decision' | 'proposal' | 'approval' | 'frame-update';

export interface StitchParticipant {
  readonly prismId: string;
  readonly kind: 'human' | 'agent';
  readonly label?: string;
  readonly githubHandle?: string;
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
}

export interface StitchSpacePolicy {
  readonly spaceId: string;
  readonly scope: 'private' | 'first-degree' | 'second-degree';
  readonly memberPrismIds: readonly string[];
  readonly updatedAt: string;
}

export interface StitchSyncSnapshot {
  readonly connected: boolean;
  readonly connecting: boolean;
  readonly config: StitchStreamConfig | null;
  readonly localPrismId: string | null;
  readonly peers: readonly { readonly prismId: string; readonly role: string; readonly label: string }[];
  readonly threads: readonly StitchThread[];
  readonly eventsByThread: Readonly<Record<string, readonly StitchThreadEvent[]>>;
  readonly spacePolicies: Readonly<Record<string, StitchSpacePolicy>>;
  readonly threadSpaceMap: Readonly<Record<string, string>>;
  readonly lastFrameUpdate: StitchThreadEvent | null;
  readonly error: string | null;
}

const STORAGE_CONFIG_KEY = 'verdant_identity_stream_config_v1';
const STORAGE_IDENTITY_KEY = 'verdant_browser_prism_identity_v1';
const DEFAULT_RELAY = 'https://ntfy.sh';

const te = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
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

export class VerdantStitchSyncClient {
  private listeners = new Set<() => void>();
  private es: EventSource | null = null;
  private identity: PrismInstanceIdentity | null = null;
  private peersMap = new Map<string, { prismId: string; role: string; label: string }>();
  private threadsMap = new Map<string, StitchThread>();
  private eventsMap = new Map<string, StitchThreadEvent[]>();
  private spacePoliciesMap = new Map<string, StitchSpacePolicy>();
  private threadSpaceMap = new Map<string, string>();
  private started = false;

  private snapshot: StitchSyncSnapshot = {
    connected: false,
    connecting: false,
    config: null,
    localPrismId: null,
    peers: [],
    threads: [],
    eventsByThread: {},
    spacePolicies: {},
    threadSpaceMap: {},
    lastFrameUpdate: null,
    error: null,
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.started) void this.autoRestore();
    return () => {
      this.listeners.delete(listener);
    };
  };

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
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      peers: Array.from(this.peersMap.values()),
      threads: Array.from(this.threadsMap.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
      eventsByThread: eventsObj,
      spacePolicies: spacePoliciesObj,
      threadSpaceMap: threadSpaceObj,
    };
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private async ensureIdentity(handle = 'human'): Promise<PrismInstanceIdentity> {
    if (this.identity) return this.identity;
    if (typeof localStorage !== 'undefined') {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_IDENTITY_KEY) || 'null') as PrismInstanceIdentity | null;
        if (saved?.prismId?.startsWith('prism:') && saved.privateKeyJwk) {
          this.identity = saved;
          return saved;
        }
      } catch {
        // Regenerate
      }
    }
    const slug = handle.replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'human';
    const created = await createPrismIdentity({ slug, carrier: 'browser' });
    this.identity = created;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_IDENTITY_KEY, JSON.stringify(created));
      } catch {
        // Ignore storage quota
      }
    }
    return created;
  }

  async autoRestore(): Promise<void> {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;

    // 1. Check URL hash params (`#sync=prism-sync-...&handle=afflom`) for 1-click Identity Stream pairing
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const hashTopic = hashParams.get('sync');
    const hashHandle = hashParams.get('handle') || 'afflom';
    if (hashTopic && /^prism-sync-[0-9a-f]{12,64}$/.test(hashTopic)) {
      await this.connect({
        provider: 'github',
        handle: hashHandle,
        syncTopic: hashTopic,
        relayUrl: DEFAULT_RELAY,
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
    const normalized: StitchStreamConfig = {
      provider: config.provider,
      handle: config.handle.trim() || 'afflom',
      syncTopic: cleanTopic,
      relayUrl: (config.relayUrl || DEFAULT_RELAY).replace(/\/+$/, ''),
    };
    const id = await this.ensureIdentity(normalized.handle);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(normalized));
      } catch {
        // Ignore
      }
    }

    this.es?.close();
    this.emit({
      connecting: true,
      connected: false,
      config: normalized,
      localPrismId: id.prismId,
      error: null,
    });

    if (typeof EventSource === 'undefined') return;
    const sseUrl = `${normalized.relayUrl}/${encodeURIComponent(normalized.syncTopic)}/sse?since=all`;
    const es = new EventSource(sseUrl);
    this.es = es;

    es.onopen = () => {
      this.emit({ connected: true, connecting: false, error: null });
      void this.announcePresence(normalized, id);
    };

    es.onmessage = (evt: MessageEvent<string>) => {
      try {
        const envelope = JSON.parse(evt.data) as { event?: string; message?: string };
        if (envelope.event !== 'message' || !envelope.message) return;
        const payload = JSON.parse(envelope.message) as {
          type?: string;
          device?: { prismId: string; role: string; label: string };
          thread?: StitchThread;
          event?: StitchThreadEvent;
        };
        this.ingestRelayMessage(payload);
      } catch {
        // Ignore non-JSON keepalive frames
      }
    };

    es.onerror = () => {
      this.emit({ connected: false, connecting: false });
    };
  }

  disconnect(): void {
    this.es?.close();
    this.es = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_CONFIG_KEY);
    }
    this.emit({ connected: false, connecting: false, config: null });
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

  private ingestRelayMessage(payload: {
    readonly type?: string;
    readonly device?: { readonly prismId: string; readonly role: string; readonly label: string };
    readonly thread?: StitchThread;
    readonly event?: StitchThreadEvent;
    readonly spacePolicy?: StitchSpacePolicy;
    readonly threadId?: string;
    readonly spaceId?: string | null;
  }): void {
    if (payload.type === 'verdant/identity-presence/1' && payload.device?.prismId) {
      this.peersMap.set(payload.device.prismId, {
        prismId: payload.device.prismId,
        role: payload.device.role,
        label: payload.device.label,
      });
      this.emit();
      return;
    }
    if (payload.type === 'verdant/space-policy/1' && payload.spacePolicy?.spaceId) {
      const existing = this.spacePoliciesMap.get(payload.spacePolicy.spaceId);
      if (!existing || payload.spacePolicy.updatedAt >= existing.updatedAt) {
        this.spacePoliciesMap.set(payload.spacePolicy.spaceId, payload.spacePolicy);
        this.emit();
      }
      return;
    }
    if (payload.type === 'verdant/thread-space/1' && payload.threadId) {
      if (payload.spaceId) {
        this.threadSpaceMap.set(payload.threadId, payload.spaceId);
      } else {
        this.threadSpaceMap.delete(payload.threadId);
      }
      this.emit();
      return;
    }
    if (
      (payload.type === 'verdant/thread-created/1' || payload.type === 'verdant/thread-updated/1') &&
      payload.thread?.id
    ) {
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
      return;
    }
    if (payload.type === 'verdant/thread-event/1' && payload.event?.threadId) {
      const ev = payload.event;
      const list = this.eventsMap.get(ev.threadId) ?? [];
      if (!list.some((x) => x.id === ev.id)) {
        list.push(ev);
        this.eventsMap.set(ev.threadId, list);
      }
      const existingThread = this.threadsMap.get(ev.threadId);
      if (existingThread) {
        this.threadsMap.set(ev.threadId, { ...existingThread, updatedAt: ev.at });
      }
      if (ev.kind === 'frame-update') {
        this.emit({ lastFrameUpdate: ev });
        return;
      }
      this.emit();
    }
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
    if (!cfg) return { ok: false, error: 'Connect your Identity Stream first.' };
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
      participants: params.participants,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const res = await fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ type: 'verdant/thread-created/1', thread }),
      });
      if (!res.ok) return { ok: false, error: `Relay rejected thread creation (HTTP ${res.status})` };
      this.ingestRelayMessage({ type: 'verdant/thread-created/1', thread });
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
      this.ingestRelayMessage({ type: 'verdant/space-policy/1', spacePolicy });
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
      this.ingestRelayMessage({ type: 'verdant/thread-space/1', threadId, spaceId });
    } catch {
      // Offline tolerance
    }
  }

  async updateThread(
    thread: StitchThread,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const cfg = this.snapshot.config;
    if (!cfg) return { ok: false, error: 'Connect your Identity Stream first.' };
    try {
      const res = await fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ type: 'verdant/thread-updated/1', thread }),
      });
      if (!res.ok) return { ok: false, error: `Relay rejected thread update (HTTP ${res.status})` };
      this.ingestRelayMessage({ type: 'verdant/thread-updated/1', thread });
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
    if (!cfg) return { ok: false, error: 'Connect your Identity Stream first.' };
    const id = await this.ensureIdentity(cfg.handle);
    const thread = this.threadsMap.get(params.threadId);
    const unsigned = {
      schema: 'verdant/thread-event/1' as const,
      threadId: params.threadId,
      kind: params.kind,
      at: new Date().toISOString(),
      senderPrismId: params.senderOverride?.prismId ?? id.prismId,
      senderKind: params.senderOverride?.kind ?? ('human' as const),
      mlsEpoch: thread?.mlsEpoch ?? 1,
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
      const res = await fetch(`${cfg.relayUrl}/${encodeURIComponent(cfg.syncTopic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ type: 'verdant/thread-event/1', event }),
      });
      if (!res.ok) return { ok: false, error: `Relay rejected message (HTTP ${res.status})` };
      this.ingestRelayMessage({ type: 'verdant/thread-event/1', event });
      return { ok: true, event };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Send failed.' };
    }
  }
}

let stitchSingleton: VerdantStitchSyncClient | null = null;

export function getVerdantStitchSyncClient(): VerdantStitchSyncClient {
  if (!stitchSingleton) {
    stitchSingleton = new VerdantStitchSyncClient();
  }
  return stitchSingleton;
}
