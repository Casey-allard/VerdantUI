/**
 * Real-Time Verdant Live Channel (`src/engine/verdantLiveChannel.ts`)
 *
 * Delivers zero-reload, real-time updates across ALL parts of VerdantUI (`DEC-024`):
 *   - Connects to the host's Server-Sent Events stream (`GET /_verdant/events`) when available
 *   - Syncs instantaneously across tabs and frames via `BroadcastChannel('verdant-live-v1')`
 *   - Exchanges live frame updates with the Verdant Blank Frame via `window.postMessage`
 *   - Applies promoted `design-tokens` CSS variables and `ui-surface` metadata live in place
 *     without reloading the page or interrupting active sessions.
 */

export interface StudioGeneratorSummary {
  readonly mediaType: string;
  readonly version: string;
  readonly title: string;
  readonly description: string;
  readonly builtIn: boolean;
}

export interface StudioProposalSummary {
  readonly id: string;
  readonly digest: string;
  readonly kind: 'generator' | 'composition';
  readonly title: string;
  readonly summary: string;
  readonly proposer: string;
  readonly status: 'pending' | 'granted' | 'rejected';
  readonly createdAt: string;
  readonly decidedAt?: string;
}

export interface StudioCoordinationSummary {
  readonly id: string;
  readonly at: string;
  readonly from: string;
  readonly to?: string;
  readonly body: string;
  readonly proposalDigest?: string;
}

export interface StudioComposedPayload {
  readonly version: number;
  readonly updatedAt: string;
  readonly kernelKappa: string;
  readonly catalogKappa?: string;
  readonly designTokens: {
    readonly themeName: string;
    readonly cssVars: Readonly<Record<string, string>>;
  } | null;
  readonly surface: {
    readonly title: string;
    readonly subtitle: string;
    readonly regions?: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly actions: readonly string[];
  } | null;
}

export interface StudioLiveState {
  readonly ok: boolean;
  readonly maintainerPrismId: string;
  readonly generators: readonly StudioGeneratorSummary[];
  readonly proposals: readonly StudioProposalSummary[];
  readonly pendingProposals: readonly StudioProposalSummary[];
  readonly prismsCount: number;
  readonly composition: StudioComposedPayload | null;
  readonly kernelCatalog: {
    readonly genesis: string | null;
    readonly head: string | null;
    readonly depth: number;
  };
  readonly coordination: readonly StudioCoordinationSummary[];
  readonly engineMount?: {
    readonly mounted: boolean;
    readonly version?: string;
    readonly defaultUrl?: string;
    readonly fileCount?: number;
  };
}

export type LiveConnectionMode = 'connecting' | 'live' | 'frame' | 'offline';

export interface VerdantLiveSnapshot {
  readonly connection: LiveConnectionMode;
  readonly seq: number;
  readonly lastEventType: string | null;
  readonly lastEventAt: string | null;
  readonly frameHosted: boolean;
  readonly state: StudioLiveState | null;
  readonly pendingCount: number;
  readonly messageCount: number;
}

interface LiveEventEnvelope {
  readonly seq?: number;
  readonly type?: string;
  readonly at?: string;
  readonly detail?: Record<string, unknown>;
  readonly state?: StudioLiveState;
}

const LIVE_EVENT_NAMES = [
  'snapshot',
  'coordination.message',
  'proposal.created',
  'proposal.decided',
  'generator.admitted',
  'prism.generated',
  'composition.promoted',
  'decision.recorded',
] as const;

export function applyLiveCompositionToDom(composition: StudioComposedPayload | null): void {
  if (typeof document === 'undefined' || !composition) return;
  const root = document.documentElement;
  if (composition.designTokens?.cssVars) {
    for (const [name, value] of Object.entries(composition.designTokens.cssVars)) {
      if (name.startsWith('--') && typeof value === 'string') {
        root.style.setProperty(name, value);
      }
    }
    root.dataset.verdantTheme = composition.designTokens.themeName;
  }
  if (composition.surface?.title) {
    root.dataset.verdantSurfaceTitle = composition.surface.title;
  }
  if (composition.surface?.subtitle) {
    root.dataset.verdantSurfaceSubtitle = composition.surface.subtitle;
  }
  root.dataset.verdantRevision = String(composition.version);
}

export class VerdantLiveChannel {
  private listeners = new Set<() => void>();
  private es: EventSource | null = null;
  private bc: BroadcastChannel | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private localHostChecked = false;
  private localHostAvailable = false;
  private snapshot: VerdantLiveSnapshot = {
    connection: 'connecting',
    seq: 0,
    lastEventType: null,
    lastEventAt: null,
    frameHosted: typeof window !== 'undefined' && window.self !== window.top,
    state: null,
    pendingCount: 0,
    messageCount: 0,
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (!this.started) this.start();
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): VerdantLiveSnapshot => this.snapshot;

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Listener errors must never tear down live subscriptions
      }
    }
  }

  private applyEnvelope(
    envelope: LiveEventEnvelope,
    source: 'sse' | 'broadcast' | 'frame' | 'fetch',
  ): void {
    const nextState = envelope.state ?? this.snapshot.state;
    const nextSeq = typeof envelope.seq === 'number' ? Math.max(this.snapshot.seq, envelope.seq) : this.snapshot.seq + 1;
    const nextConnection: LiveConnectionMode =
      source === 'sse'
        ? 'live'
        : source === 'frame'
          ? this.snapshot.connection === 'live'
            ? 'live'
            : 'frame'
          : this.snapshot.connection === 'connecting'
            ? 'live'
            : this.snapshot.connection;

    if (nextState?.composition) {
      applyLiveCompositionToDom(nextState.composition);
    }

    this.snapshot = {
      connection: nextConnection,
      seq: nextSeq,
      lastEventType: envelope.type ?? this.snapshot.lastEventType,
      lastEventAt: envelope.at ?? new Date().toISOString(),
      frameHosted: typeof window !== 'undefined' && window.self !== window.top,
      state: nextState,
      pendingCount: nextState?.pendingProposals?.length ?? 0,
      messageCount: nextState?.coordination?.length ?? 0,
    };
    this.emit();

    if (source === 'sse' && nextState) {
      try {
        this.bc?.postMessage({ type: 'VERDANT_LIVE_STATE', envelope });
      } catch {
        // Ignore closed broadcast channel
      }
      if (typeof window !== 'undefined' && window.self !== window.top) {
        try {
          window.parent.postMessage({ type: 'VERDANT_LIVE_EVENT', envelope }, window.location.origin);
        } catch {
          // Cross-origin frame parent
        }
      }
    }
  }

  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel('verdant-live-v1');
        this.bc.onmessage = (evt: MessageEvent) => {
          const data = evt.data as { type?: string; envelope?: LiveEventEnvelope } | null;
          if (data?.type === 'VERDANT_LIVE_STATE' && data.envelope) {
            this.applyEnvelope(data.envelope, 'broadcast');
          }
        };
      } catch {
        this.bc = null;
      }
    }

    window.addEventListener('message', this.handleFrameMessage);
    if (window.self !== window.top) {
      try {
        window.parent.postMessage({ type: 'VERDANT_APP_READY' }, window.location.origin);
      } catch {
        // Cross-origin parent
      }
    }

    void this.probeAndConnectLocalHost();
  }

  private async probeAndConnectLocalHost(): Promise<void> {
    if (!this.started) return;
    // Probe once so static mirrors (like GitHub Pages) never spam 404 `/_verdant/events` retries.
    if (!this.localHostChecked) {
      this.localHostChecked = true;
      const state = await this.refresh();
      this.localHostAvailable = state !== null;
    }
    if (!this.localHostAvailable || !this.started) {
      if (this.snapshot.connection === 'connecting') {
        this.snapshot = {
          ...this.snapshot,
          connection: this.snapshot.frameHosted ? 'frame' : 'offline',
        };
        this.emit();
      }
      return;
    }
    this.connectSse();
  }

  private handleFrameMessage = (evt: MessageEvent): void => {
    const data = evt.data as { type?: string; envelope?: LiveEventEnvelope } | null;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'VERDANT_FRAME_UPDATE' && data.envelope) {
      this.applyEnvelope(data.envelope, 'frame');
    }
  };

  private connectSse(): void {
    if (typeof EventSource === 'undefined') {
      void this.refresh();
      return;
    }
    try {
      this.es?.close();
      const es = new EventSource('/_verdant/events');
      this.es = es;

      const onNamedEvent = (ev: Event) => {
        const msg = ev as MessageEvent<string>;
        if (!msg.data) return;
        try {
          const parsed = JSON.parse(msg.data) as LiveEventEnvelope;
          this.applyEnvelope(parsed, 'sse');
        } catch {
          // Ignore malformed event payload
        }
      };

      for (const name of LIVE_EVENT_NAMES) {
        es.addEventListener(name, onNamedEvent);
      }

      es.onerror = () => {
        es.close();
        this.es = null;
        if (this.snapshot.connection !== 'frame') {
          this.snapshot = { ...this.snapshot, connection: 'offline' };
          this.emit();
        }
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          if (this.started) this.connectSse();
        }, 5000);
      };
    } catch {
      void this.refresh();
    }
  }

  async refresh(): Promise<StudioLiveState | null> {
    if (typeof fetch === 'undefined') return null;
    try {
      const res = await fetch('/_verdant/studio/state', { cache: 'no-store' });
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('application/json')) return null;
      const data = (await res.json()) as StudioLiveState;
      if (!data.ok) return null;
      this.applyEnvelope({ type: 'snapshot', at: new Date().toISOString(), state: data }, 'fetch');
      return data;
    } catch {
      return null;
    }
  }

  async sendMessage(
    body: string,
    to?: string,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const trimmed = body.trim();
    if (!trimmed) return { ok: false, error: 'Message cannot be empty.' };
    const maintainer = this.snapshot.state?.maintainerPrismId;
    if (!maintainer) {
      return { ok: false, error: 'Live host is not connected yet.' };
    }
    try {
      const res = await fetch('/_verdant/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'studio_coordinate',
          agent: maintainer,
          maintainer,
          audience: 'verdant-ui',
          nonce: `msg-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
          issuedMs: Date.now(),
          arguments: {
            body: trimmed,
            ...(to ? { to } : {}),
          },
        }),
      });
      const result = (await res.json()) as {
        content?: Array<{ text?: string }>;
        isError?: boolean;
      };
      if (result.isError) {
        return { ok: false, error: result.content?.[0]?.text || 'Could not send message.' };
      }
      if (this.snapshot.connection !== 'live') {
        await this.refresh();
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Send failed.' };
    }
  }

  async decideProposal(
    proposalId: string,
    decision: 'grant' | 'reject',
    note?: string,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    const maintainer = this.snapshot.state?.maintainerPrismId;
    if (!maintainer) {
      return { ok: false, error: 'Live host is not connected yet.' };
    }
    try {
      const res = await fetch('/_verdant/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool: 'studio_decide_proposal',
          agent: maintainer,
          maintainer,
          audience: 'verdant-ui',
          nonce: `ui-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
          issuedMs: Date.now(),
          arguments: {
            proposalId,
            decision,
            note: note ?? (decision === 'grant' ? 'Approved in VerdantUI' : 'Declined in VerdantUI'),
          },
        }),
      });
      const result = (await res.json()) as {
        content?: Array<{ text?: string }>;
        isError?: boolean;
      };
      if (result.isError) {
        return { ok: false, error: result.content?.[0]?.text || 'Could not update proposal.' };
      }
      if (this.snapshot.connection !== 'live') {
        await this.refresh();
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Request failed.' };
    }
  }

  stop(): void {
    this.started = false;
    this.es?.close();
    this.es = null;
    this.bc?.close();
    this.bc = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.handleFrameMessage);
    }
  }
}

let singleton: VerdantLiveChannel | null = null;

export function getVerdantLiveChannel(): VerdantLiveChannel {
  if (!singleton) {
    singleton = new VerdantLiveChannel();
  }
  return singleton;
}

export function disposeVerdantLiveChannel(): void {
  if (!singleton) return;
  singleton.stop();
  singleton = null;
}
