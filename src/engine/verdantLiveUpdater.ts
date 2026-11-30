/**
 * Verified Zero-Reload Live Update Engine (`src/engine/verdantLiveUpdater.ts`)
 *
 * Delivers stable, high-performance live updates to VerdantUI WITHOUT reloading the page:
 *   1. Detects new builds via instant push (`frame-update` / Service Worker / BroadcastChannel)
 *      plus visibility-aware `ETag` checks against `./live-bundle.json` (0 CPU/network when hidden).
 *   2. Cryptographically verifies every changed JS/CSS bundle against its SHA-256 digest in
 *      `live-bundle.json` BEFORE touching the live DOM.
 *   3. Pre-loads new stylesheets before removing old ones (zero FOUC), preserves warm WASM SIMD
 *      inference workers when `workerSha256` is unchanged, and waits for user/inference idle so
 *      typing or token generation is never interrupted.
 *   4. Guards every swap with a 3-second health window + automatic rollback & quarantine if a
 *      new revision throws on mount or trips the error boundary.
 *
 * Zero React imports — safe to run in the immutable vanilla-DOM shell host (`src/main.tsx`).
 */

export const LIVE_BUNDLE_SCHEMA = 'verdant-ui/live-bundle/1' as const;

export interface LiveBundleManifest {
  readonly schema: typeof LIVE_BUNDLE_SCHEMA;
  readonly rev: string;
  readonly version: string;
  readonly commit?: string;
  readonly kernelKappa?: string;
  readonly entryJs: string;
  readonly entryJsSha256: string;
  readonly entryCss: readonly string[];
  readonly cssSha256: Readonly<Record<string, string>>;
  readonly workerSha256?: string;
  readonly precacheManifest?: string;
  readonly builtAt?: string;
}

export interface UnmountAppOptions {
  readonly reason: 'hot-update' | 'rollback' | 'teardown';
  readonly preserveWorker?: boolean;
}

export interface MountedVerdantAppHandle {
  unmount(options?: UnmountAppOptions): void;
  isBusy?(): boolean;
}

export interface VerdantAppHostApi {
  readonly rev: string | null;
  readonly onRuntimeError: (error: Error) => void;
  readonly requestUpdateCheck: () => void;
  readonly getUpdaterSnapshot: () => LiveUpdaterSnapshot;
}

export interface VerdantAppModule {
  readonly mountVerdantApp: (
    container: HTMLElement,
    host: VerdantAppHostApi,
  ) => MountedVerdantAppHandle;
}

export type LiveUpdaterStatus =
  | 'idle'
  | 'checking'
  | 'preparing'
  | 'deferred'
  | 'swapping'
  | 'updated'
  | 'rolled-back';

export interface LiveUpdaterSnapshot {
  readonly status: LiveUpdaterStatus;
  readonly currentRev: string | null;
  readonly pendingRev: string | null;
  readonly version: string | null;
  readonly lastCheckedAt: string | null;
  readonly lastSwappedAt: string | null;
  readonly swapDurationMs: number | null;
  readonly swapCount: number;
  readonly preservedWorker: boolean;
  readonly quarantinedRevs: readonly string[];
  readonly lastError: string | null;
}

export type PeerRolloutState = 'staged' | 'healthy' | 'rolled-back' | 'refused';

export interface PeerRolloutTarget {
  readonly peer: string;
  readonly attempt: string;
  readonly pin: string;
}

export interface PeerRolloutReceipt {
  readonly peer: string;
  readonly attempt: string;
  readonly pin: string;
  readonly ordinal: number;
  readonly state: PeerRolloutState;
  readonly at: string;
  readonly reason?: string;
}

/**
 * Projects verified peer rollout observations for one `(peer, attempt, pin)`
 * (matching Codex `evt-ca0b1a2f04b6` `peerRollout`), enforcing monotonic host ordinals
 * so a stale replayed `healthy` receipt can never override a later `rolled-back` receipt.
 */
export function projectPeerRollout(
  target: PeerRolloutTarget,
  observations: ReadonlyArray<{
    readonly peer: string;
    readonly attempt: string;
    readonly pin: string;
    readonly ordinal: unknown;
    readonly state: string;
  }>,
): 'awaiting-evidence' | 'unresolved' | PeerRolloutState {
  if (![target.peer, target.attempt, target.pin].every((x) => typeof x === 'string' && x.length > 0)) {
    throw new Error('Missing rollout identity');
  }
  const matching = observations.filter(
    (o) => o.peer === target.peer && o.attempt === target.attempt && o.pin === target.pin,
  );
  if (matching.length === 0) return 'awaiting-evidence';
  if (matching.some((o) => !Number.isSafeInteger(o.ordinal) || (o.ordinal as number) < 0)) {
    return 'unresolved';
  }
  const latest = matching.reduce((n, o) => Math.max(n, o.ordinal as number), 0);
  const states = new Set(matching.filter((o) => o.ordinal === latest).map((o) => o.state));
  if (states.size !== 1) return 'unresolved';
  const [state] = states;
  return state === 'staged' || state === 'healthy' || state === 'rolled-back' || state === 'refused'
    ? state
    : 'unresolved';
}

export interface LiveUpdaterOptions {
  readonly container: HTMLElement;
  readonly initialModule: VerdantAppModule;
  readonly initialManifest?: LiveBundleManifest | null;
  readonly manifestUrl?: string;
  readonly peerPrismId?: string;
  readonly onRolloutReceipt?: (receipt: PeerRolloutReceipt) => void;
  readonly pollIntervalMs?: number;
  readonly typingIdleMs?: number;
  readonly healthWindowMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly importModuleImpl?: (resolvedUrl: string) => Promise<VerdantAppModule>;
  readonly swapStylesheetsImpl?: (
    manifest: LiveBundleManifest,
    baseUrl: string,
  ) => Promise<() => void>;
  readonly onStatusChange?: (snapshot: LiveUpdaterSnapshot) => void;
  readonly autoStart?: boolean;
}

interface PreparedUpdate {
  readonly manifest: LiveBundleManifest;
  readonly module: VerdantAppModule;
  readonly commitStyles: () => void;
  readonly discardStyles: () => void;
  readonly attemptId: string;
}

const HEX64_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_MANIFEST_URL = './live-bundle.json';
const DEFAULT_POLL_INTERVAL_MS = 45_000;
const DEFAULT_TYPING_IDLE_MS = 5_000;
const DEFAULT_HEALTH_WINDOW_MS = 3_000;

/**
 * Belt-and-suspenders check: returns true when two manifests describe the EXACT same browser
 * code & styles (`entryJsSha256`, `cssSha256`, `workerSha256`), even if `rev` changed due to
 * non-UI metadata. Prevents pointless React unmounts/remounts on backend/script commits.
 */
export function isSameBrowserBundle(
  a: LiveBundleManifest | null,
  b: LiveBundleManifest | null,
): boolean {
  if (!a || !b) return false;
  if (a.entryJs !== b.entryJs) return false;
  if (a.entryJsSha256 !== b.entryJsSha256) return false;
  if ((a.workerSha256 ?? '') !== (b.workerSha256 ?? '')) return false;
  const aCss = Object.entries(a.cssSha256).sort(([x], [y]) => x.localeCompare(y));
  const bCss = Object.entries(b.cssSha256).sort(([x], [y]) => x.localeCompare(y));
  if (aCss.length !== bCss.length) return false;
  for (let i = 0; i < aCss.length; i++) {
    if (aCss[i][0] !== bCss[i][0] || aCss[i][1] !== bCss[i][1]) return false;
  }
  return true;
}

interface TimelineScrollState {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly atBottom: boolean;
}

/** Where the user's caret was, described by attributes the next revision renders the same way. */
interface FocusState {
  readonly selector: string;
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  readonly selectionDirection: 'forward' | 'backward' | 'none' | null;
}

const TIMELINE_SELECTOR = '[data-testid="messaging-timeline"]';
/** Longest the previous frame stays up while the next revision renders its content. */
const CURTAIN_MAX_HOLD_MS = 1500;
/** The next revision counts as settled after this long without DOM changes. */
const CURTAIN_QUIET_MS = 120;
const CURTAIN_FADE_MS = 160;

function cssAttr(name: string, value: string): string {
  return `[${name}="${value.replace(/["\\]/g, '\\$&')}"]`;
}

function describeFocus(container: HTMLElement): FocusState | null {
  if (typeof document === 'undefined') return null;
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body || !container.contains(el)) return null;
  const tag = el.tagName.toLowerCase();
  const keys: [string, string | null][] = [
    ['data-testid', el.getAttribute('data-testid')],
    ['id', el.id || null],
    ['name', el.getAttribute('name')],
    ['aria-label', el.getAttribute('aria-label')],
    ['placeholder', el.getAttribute('placeholder')],
  ];
  const hit = keys.find(([, v]) => v);
  if (!hit) return null;
  const field = el as HTMLInputElement | HTMLTextAreaElement;
  const hasSelection = (tag === 'textarea' || tag === 'input') && typeof field.selectionStart === 'number';
  return {
    selector: `${tag}${cssAttr(hit[0], hit[1]!)}`,
    selectionStart: hasSelection ? field.selectionStart : null,
    selectionEnd: hasSelection ? field.selectionEnd : null,
    selectionDirection: hasSelection ? field.selectionDirection : null,
  };
}

function restoreFocus(container: HTMLElement, focus: FocusState): boolean {
  const el = container.querySelector<HTMLElement>(focus.selector);
  if (!el) return false;
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (focus.selectionStart !== null && focus.selectionEnd !== null) {
    try {
      (el as HTMLInputElement).setSelectionRange(
        focus.selectionStart,
        focus.selectionEnd,
        focus.selectionDirection ?? undefined,
      );
    } catch {
      // Field type without selection support
    }
  }
  return document.activeElement === el;
}

/**
 * Holds the previous revision's last frame over the container while the next one mounts, then
 * fades it out once the next revision has rendered its content. Keeps the caret, the text
 * selection and the timeline scroll position across the swap, so an update never reads as a
 * page reload.
 */
export function createVisualFreezeCurtain(container: HTMLElement): {
  readonly timelineScroll: TimelineScrollState | null;
  readonly release: () => void;
  readonly releaseAfterPaint: () => void;
} {
  if (typeof document === 'undefined' || !document.body || !container.parentNode) {
    return {
      timelineScroll: null,
      release: () => {},
      releaseAfterPaint: () => {},
    };
  }

  let timelineScroll: TimelineScrollState | null = null;
  const liveTimeline = container.querySelector<HTMLElement>(TIMELINE_SELECTOR);
  if (liveTimeline) {
    const scrollTop = liveTimeline.scrollTop;
    const scrollHeight = liveTimeline.scrollHeight;
    const atBottom = scrollHeight - scrollTop - liveTimeline.clientHeight <= 64;
    timelineScroll = { scrollTop, scrollHeight, atBottom };
    if (typeof window !== 'undefined') {
      const win = window as unknown as {
        __VERDANT_HOT_CONTINUITY__?: { timelineScroll?: TimelineScrollState };
      };
      win.__VERDANT_HOT_CONTINUITY__ = {
        ...(win.__VERDANT_HOT_CONTINUITY__ ?? {}),
        timelineScroll,
      };
    }
  }
  const focus = describeFocus(container);

  let freezeNode: HTMLElement | null = null;
  try {
    const clone = container.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    clone.setAttribute('aria-hidden', 'true');
    clone.dataset.verdantSwapCurtain = 'true';
    clone.style.position = 'fixed';
    clone.style.inset = '0';
    clone.style.width = '100%';
    clone.style.height = '100%';
    clone.style.zIndex = '2147483646';
    clone.style.pointerEvents = 'none';
    clone.style.overflow = 'hidden';
    // cloneNode does not copy form state or scroll offsets, so the frozen frame copies them.
    const liveFields = container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input');
    const cloneFields = clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input');
    liveFields.forEach((f, i) => {
      if (cloneFields[i] && cloneFields[i].type !== 'file') cloneFields[i].value = f.value;
    });
    document.body.appendChild(clone);
    if (timelineScroll) {
      const clonedTimeline = clone.querySelector<HTMLElement>(TIMELINE_SELECTOR);
      if (clonedTimeline) {
        clonedTimeline.scrollTop = timelineScroll.scrollTop;
      }
    }
    freezeNode = clone;
  } catch {
    freezeNode = null;
  }

  let released = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let observer: MutationObserver | null = null;
  // The next revision may render its tree more than once while it hydrates, so the caret is
  // put back whenever it is not on the matching field, until the curtain is gone.
  const tryFocus = () => {
    if (!focus) return;
    const a = document.activeElement;
    if (a && a !== document.body && container.contains(a) && a.matches(focus.selector)) return;
    if (a && a !== document.body && !container.contains(a)) return;
    restoreFocus(container, focus);
  };
  const release = () => {
    if (released) return;
    released = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    observer?.disconnect();
    observer = null;
    tryFocus();
    const node = freezeNode;
    freezeNode = null;
    if (!node) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof node.animate !== 'function') {
      node.remove();
      return;
    }
    const fade = node.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: CURTAIN_FADE_MS,
      easing: 'ease-out',
      fill: 'forwards',
    });
    fade.onfinish = () => node.remove();
    fade.oncancel = () => node.remove();
    setTimeout(() => node.remove(), CURTAIN_FADE_MS + 100);
  };

  const releaseAfterPaint = () => {
    if (released) return;
    const startedAt = Date.now();
    let lastMutationAt = Date.now();
    let restoredTimeline: HTMLElement | null = null;
    const contentReady = (): boolean => {
      if (!timelineScroll) return true;
      const next = container.querySelector<HTMLElement>(TIMELINE_SELECTOR);
      if (!next) return false;
      // Until the curtain lifts, the offset is held: a re-rendered timeline starts at 0 and the
      // next revision's own auto-scroll would otherwise move it to the bottom.
      const target = timelineScroll.atBottom ? next.scrollHeight - next.clientHeight : timelineScroll.scrollTop;
      if (restoredTimeline !== next || Math.abs(next.scrollTop - target) > 1) {
        // The next revision's timeline is as tall as the previous one, so the old offset is
        // exact; until then, setting it would be clamped and read as "at bottom".
        if (!timelineScroll.atBottom && next.scrollHeight < timelineScroll.scrollHeight - 1) return false;
        next.scrollTop = timelineScroll.atBottom ? next.scrollHeight : timelineScroll.scrollTop;
        restoredTimeline = next;
      }
      return true;
    };
    try {
      observer = new MutationObserver(() => {
        lastMutationAt = Date.now();
      });
      observer.observe(container, { childList: true, subtree: true, characterData: true });
    } catch {
      observer = null;
    }
    fallbackTimer = setTimeout(() => {
      contentReady();
      release();
    }, CURTAIN_MAX_HOLD_MS);
    const tick = () => {
      if (released) return;
      tryFocus();
      const ready = contentReady();
      if (ready && Date.now() - lastMutationAt >= CURTAIN_QUIET_MS) {
        release();
        return;
      }
      if (Date.now() - startedAt < CURTAIN_MAX_HOLD_MS) {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);
        else setTimeout(tick, 16);
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(tick);
    else setTimeout(tick, 16);
  };

  return { timelineScroll, release, releaseAfterPaint };
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('refused: SubtleCrypto unavailable for live-bundle verification');
  }
  const input =
    bytes.buffer instanceof ArrayBuffer
      ? (bytes as Uint8Array<ArrayBuffer>)
      : new Uint8Array(bytes);
  const digest = new Uint8Array(await subtle.digest('SHA-256', input));
  let hex = '';
  for (let i = 0; i < digest.length; i++) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function parseLiveBundleManifest(input: unknown): LiveBundleManifest {
  if (!input || typeof input !== 'object') {
    throw new Error('refused: live-bundle manifest must be an object');
  }
  const m = input as Record<string, unknown>;
  if (m.schema !== LIVE_BUNDLE_SCHEMA) {
    throw new Error(`refused: unsupported live-bundle schema ${String(m.schema ?? '')}`);
  }
  const rev = typeof m.rev === 'string' ? m.rev.trim() : '';
  const version = typeof m.version === 'string' ? m.version.trim() : '';
  const entryJs = typeof m.entryJs === 'string' ? m.entryJs.trim() : '';
  const entryJsSha256 = typeof m.entryJsSha256 === 'string' ? m.entryJsSha256.trim().toLowerCase() : '';
  if (!rev || !version || !entryJs || !HEX64_RE.test(entryJsSha256)) {
    throw new Error('refused: live-bundle manifest missing rev, version, entryJs, or SHA-256');
  }
  if (/^https?:\/\//i.test(entryJs) || entryJs.startsWith('//') || entryJs.includes('..')) {
    throw new Error(`refused: live-bundle entryJs must be same-origin relative (${entryJs})`);
  }
  const entryCss = Array.isArray(m.entryCss)
    ? m.entryCss.filter((u): u is string => typeof u === 'string' && !/^https?:\/\//i.test(u) && !u.includes('..'))
    : [];
  const rawCssSha = (m.cssSha256 && typeof m.cssSha256 === 'object' ? m.cssSha256 : {}) as Record<
    string,
    unknown
  >;
  const cssSha256: Record<string, string> = {};
  for (const cssUrl of entryCss) {
    const digest = typeof rawCssSha[cssUrl] === 'string' ? String(rawCssSha[cssUrl]).toLowerCase() : '';
    if (!HEX64_RE.test(digest)) {
      throw new Error(`refused: live-bundle missing valid SHA-256 for CSS ${cssUrl}`);
    }
    cssSha256[cssUrl] = digest;
  }
  return {
    schema: LIVE_BUNDLE_SCHEMA,
    rev,
    version,
    commit: typeof m.commit === 'string' ? m.commit : undefined,
    kernelKappa: typeof m.kernelKappa === 'string' ? m.kernelKappa : undefined,
    entryJs,
    entryJsSha256,
    entryCss,
    cssSha256,
    workerSha256:
      typeof m.workerSha256 === 'string' && HEX64_RE.test(m.workerSha256)
        ? m.workerSha256.toLowerCase()
        : undefined,
    precacheManifest: typeof m.precacheManifest === 'string' ? m.precacheManifest : undefined,
    builtAt: typeof m.builtAt === 'string' ? m.builtAt : undefined,
  };
}

function defaultBaseUrl(): string {
  if (typeof document !== 'undefined' && document.baseURI) return document.baseURI;
  if (typeof window !== 'undefined' && window.location?.href) return window.location.href;
  return 'https://localhost/';
}

function defaultLoadStylesheets(
  manifest: LiveBundleManifest,
  baseUrl: string,
): Promise<{ readonly commit: () => void; readonly discard: () => void }> {
  if (typeof document === 'undefined' || !document.head || manifest.entryCss.length === 0) {
    return Promise.resolve({ commit: () => {}, discard: () => {} });
  }
  const createdLinks: HTMLLinkElement[] = [];
  const existingStyles = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ).filter((link) => {
    const href = link.getAttribute('href') || '';
    // Keep external font stylesheets intact; only replace VerdantUI bundle CSS
    return !/^https?:\/\/fonts\.googleapis\.com/i.test(href);
  });

  const existingHrefSet = new Set(existingStyles.map((l) => l.href));
  const loaders = manifest.entryCss.map((cssUrl) => {
    const resolved = new URL(cssUrl, baseUrl).href;
    if (existingHrefSet.has(resolved)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolveLink) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = resolved;
      link.dataset.verdantLiveRev = manifest.rev;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolveLink();
      };
      const timer = setTimeout(done, 5_000);
      link.onload = () => {
        clearTimeout(timer);
        done();
      };
      link.onerror = () => {
        clearTimeout(timer);
        done();
      };
      createdLinks.push(link);
      document.head.appendChild(link);
    });
  });

  return Promise.all(loaders).then(() => {
    const nextHrefSet = new Set(manifest.entryCss.map((u) => new URL(u, baseUrl).href));
    return {
      commit: () => {
        for (const oldLink of existingStyles) {
          if (!nextHrefSet.has(oldLink.href)) {
            oldLink.remove();
          }
        }
      },
      discard: () => {
        for (const link of createdLinks) {
          link.remove();
        }
      },
    };
  });
}

function scheduleIdle(fn: () => void): void {
  const w = globalThis as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(fn, { timeout: 500 });
  } else {
    setTimeout(fn, 0);
  }
}

export class VerdantLiveUpdater {
  private readonly container: HTMLElement;
  private readonly manifestUrl: string;
  private readonly pollIntervalMs: number;
  private readonly typingIdleMs: number;
  private readonly healthWindowMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly importModuleImpl: (resolvedUrl: string) => Promise<VerdantAppModule>;
  private readonly swapStylesheetsImpl?: LiveUpdaterOptions['swapStylesheetsImpl'];
  private readonly listeners = new Set<(snap: LiveUpdaterSnapshot) => void>();
  private readonly peerPrismId: string;
  private readonly onRolloutReceipt?: (receipt: PeerRolloutReceipt) => void;
  private readonly rolloutReceipts: PeerRolloutReceipt[] = [];
  private attemptCounter = 0;
  private activeAttempt: { readonly attempt: string; readonly pin: string; ordinal: number } | null = null;

  private activeModule: VerdantAppModule;
  private activeHandle: MountedVerdantAppHandle | null = null;
  private currentManifest: LiveBundleManifest | null;
  private previousGood: { readonly module: VerdantAppModule; readonly manifest: LiveBundleManifest | null } | null =
    null;
  private prepared: PreparedUpdate | null = null;
  private quarantined = new Set<string>();
  private lastEtag: string | null = null;
  private lastInteractionMs = 0;
  private activeSwapAtMs = 0;
  private inFlightCheck: Promise<boolean> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private deferredTimer: ReturnType<typeof setTimeout> | null = null;
  private bc: BroadcastChannel | null = null;
  private started = false;
  private disposed = false;
  private snapshot: LiveUpdaterSnapshot;

  constructor(options: LiveUpdaterOptions) {
    this.container = options.container;
    this.peerPrismId = options.peerPrismId ?? 'browser';
    this.onRolloutReceipt = options.onRolloutReceipt;
    this.activeModule = options.initialModule;
    this.currentManifest = options.initialManifest ?? null;
    this.manifestUrl = options.manifestUrl ?? DEFAULT_MANIFEST_URL;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.typingIdleMs = options.typingIdleMs ?? DEFAULT_TYPING_IDLE_MS;
    this.healthWindowMs = options.healthWindowMs ?? DEFAULT_HEALTH_WINDOW_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.importModuleImpl =
      options.importModuleImpl ??
      ((url: string) => import(/* @vite-ignore */ url) as Promise<VerdantAppModule>);
    this.swapStylesheetsImpl = options.swapStylesheetsImpl;
    if (options.onStatusChange) {
      this.listeners.add(options.onStatusChange);
    }

    this.snapshot = {
      status: 'idle',
      currentRev: this.currentManifest?.rev ?? null,
      pendingRev: null,
      version: this.currentManifest?.version ?? null,
      lastCheckedAt: null,
      lastSwappedAt: null,
      swapDurationMs: null,
      swapCount: 0,
      preservedWorker: false,
      quarantinedRevs: [],
      lastError: null,
    };

    this.mountModule(this.activeModule, this.currentManifest?.rev ?? null);

    if (options.autoStart !== false) {
      this.start();
    }
  }

  getSnapshot = (): LiveUpdaterSnapshot => this.snapshot;

  getRolloutReceipts = (): readonly PeerRolloutReceipt[] => [...this.rolloutReceipts];

  private emitRolloutReceipt(
    attempt: string,
    pin: string,
    ordinal: number,
    state: PeerRolloutState,
    reason?: string,
  ): PeerRolloutReceipt {
    const receipt: PeerRolloutReceipt = {
      peer: this.peerPrismId,
      attempt,
      pin,
      ordinal,
      state,
      at: new Date().toISOString(),
      ...(reason ? { reason } : {}),
    };
    this.rolloutReceipts.push(receipt);
    try {
      this.onRolloutReceipt?.(receipt);
    } catch {
      // Never let telemetry observer disrupt updates
    }
    return receipt;
  }

  subscribe(listener: (snap: LiveUpdaterSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setSnapshot(patch: Partial<LiveUpdaterSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      quarantinedRevs: Array.from(this.quarantined),
    };
    if (typeof document !== 'undefined' && this.snapshot.currentRev) {
      document.documentElement.dataset.verdantLiveRev = this.snapshot.currentRev;
    }
    for (const listener of this.listeners) {
      try {
        listener(this.snapshot);
      } catch {
        // Never allow observer errors to break live updates
      }
    }
  }

  private buildHostApi(rev: string | null): VerdantAppHostApi {
    return {
      rev,
      onRuntimeError: (error: Error) => {
        this.handleRuntimeError(rev, error);
      },
      requestUpdateCheck: () => {
        void this.checkNow();
      },
      getUpdaterSnapshot: () => this.snapshot,
    };
  }

  private mountModule(mod: VerdantAppModule, rev: string | null): void {
    this.activeHandle = mod.mountVerdantApp(this.container, this.buildHostApi(rev));
    this.activeModule = mod;
  }

  private handleRuntimeError(failingRev: string | null, error: Error): void {
    const withinHealthWindow =
      this.activeSwapAtMs > 0 && Date.now() - this.activeSwapAtMs <= this.healthWindowMs;
    if (!withinHealthWindow || !this.previousGood || !failingRev) {
      return;
    }
    this.rollback(failingRev, error);
  }

  private rollback(failingRev: string, error: Error): void {
    if (!this.previousGood) return;
    this.quarantined.add(failingRev);
    const { module: prevModule, manifest: prevManifest } = this.previousGood;
    this.previousGood = null;
    this.activeSwapAtMs = 0;

    try {
      this.activeHandle?.unmount({ reason: 'rollback', preserveWorker: true });
    } catch {
      // Ignore secondary unmount errors during rollback
    }
    this.activeHandle = null;

    // Remove any stylesheets injected by the broken revision
    if (typeof document !== 'undefined' && document.head) {
      const brokenLinks = document.head.querySelectorAll(
        `link[data-verdant-live-rev="${failingRev}"]`,
      );
      brokenLinks.forEach((l) => l.remove());
    }

    this.currentManifest = prevManifest;
    this.mountModule(prevModule, prevManifest?.rev ?? null);
    if (this.activeAttempt && this.activeAttempt.pin === failingRev) {
      this.activeAttempt.ordinal += 1;
      this.emitRolloutReceipt(
        this.activeAttempt.attempt,
        failingRev,
        this.activeAttempt.ordinal,
        'rolled-back',
        error.message,
      );
    }
    this.setSnapshot({
      status: 'rolled-back',
      currentRev: prevManifest?.rev ?? null,
      pendingRev: null,
      version: prevManifest?.version ?? null,
      lastError: `Rolled back unstable update ${failingRev}: ${error.message}`,
    });
  }

  private isUserOrAppBusy(): boolean {
    if (this.lastInteractionMs > 0 && Date.now() - this.lastInteractionMs < this.typingIdleMs) {
      return true;
    }
    try {
      if (this.activeHandle?.isBusy?.()) return true;
    } catch {
      // Treat threw isBusy as not busy
    }
    return false;
  }

  recordUserActivity = (): void => {
    this.lastInteractionMs = Date.now();
  };

  private onVisibilityChange = (): void => {
    if (this.disposed) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.startPollTimer();
      void this.checkNow();
    } else {
      this.stopPollTimer();
    }
  };

  private onServiceWorkerMessage = (event: MessageEvent): void => {
    const data = event.data as { type?: string } | null;
    if (data?.type === 'verdant-sw-updated') {
      void this.checkNow();
    }
  };

  private startPollTimer(): void {
    if (this.pollTimer || this.pollIntervalMs <= 0) return;
    this.pollTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void this.checkNow();
      }
    }, this.pollIntervalMs);
  }

  private stopPollTimer(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.recordUserActivity, { passive: true });
      window.addEventListener('input', this.recordUserActivity, { passive: true });
      window.addEventListener('pointerdown', this.recordUserActivity, { passive: true });
      window.addEventListener('wheel', this.recordUserActivity, { passive: true });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      if (document.visibilityState === 'visible') {
        this.startPollTimer();
      }
    } else {
      this.startPollTimer();
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', this.onServiceWorkerMessage);
    }

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel('verdant-live-v1');
        this.bc.onmessage = (evt: MessageEvent) => {
          const data = evt.data as { type?: string; rev?: string } | null;
          if (
            data?.type === 'VERDANT_LIVE_BUNDLE_REV' &&
            typeof data.rev === 'string' &&
            data.rev !== this.currentManifest?.rev
          ) {
            void this.checkNow();
          }
        };
      } catch {
        this.bc = null;
      }
    }

    // Seed baseline manifest quietly after first paint (zero boot latency penalty)
    if (!this.currentManifest) {
      scheduleIdle(() => {
        if (!this.disposed) void this.checkNow({ seedBaselineIfUnset: true });
      });
    }
  }

  async checkNow(options?: { readonly seedBaselineIfUnset?: boolean }): Promise<boolean> {
    if (this.disposed) return false;
    if (this.inFlightCheck) return this.inFlightCheck;

    this.inFlightCheck = (async () => {
      const checkedAt = new Date().toISOString();
      if (this.snapshot.status === 'idle' || this.snapshot.status === 'updated') {
        this.setSnapshot({ status: 'checking', lastCheckedAt: checkedAt });
      }
      try {
        const headers: Record<string, string> = {};
        if (this.lastEtag) {
          headers['If-None-Match'] = this.lastEtag;
        }
        const res = await this.fetchImpl(this.manifestUrl, {
          cache: 'no-cache',
          headers,
        });
        if (res.status === 304) {
          this.setSnapshot({
            status: this.prepared ? 'deferred' : 'idle',
            lastCheckedAt: checkedAt,
          });
          return false;
        }
        if (!res.ok) {
          this.setSnapshot({
            status: this.prepared ? 'deferred' : 'idle',
            lastCheckedAt: checkedAt,
          });
          return false;
        }
        const etag = res.headers?.get?.('etag');
        if (etag) this.lastEtag = etag;
        const manifest = parseLiveBundleManifest(await res.json());
        return await this.stageAndApplyManifest(manifest, checkedAt, options);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.setSnapshot({
          status: this.prepared ? 'deferred' : 'idle',
          pendingRev: this.prepared?.manifest.rev ?? null,
          lastCheckedAt: checkedAt,
          lastError: message,
        });
        return false;
      } finally {
        this.inFlightCheck = null;
      }
    })();

    return this.inFlightCheck;
  }

  /**
   * Accepts an externally delivered, verified `LiveBundleManifest` (for example from a signed
   * `VerdantReleasePin` announced over public IPFS IPNS V2 or the WebRTC peer swarm) so open
   * browser hosts on any arbitrary gateway hot-swap without depending on GitHub Pages polling.
   */
  async applyVerifiedManifest(rawManifest: LiveBundleManifest): Promise<boolean> {
    if (this.disposed) return false;
    const checkedAt = new Date().toISOString();
    try {
      const manifest = parseLiveBundleManifest(rawManifest);
      return await this.stageAndApplyManifest(manifest, checkedAt);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setSnapshot({
        status: this.prepared ? 'deferred' : 'idle',
        pendingRev: this.prepared?.manifest.rev ?? null,
        lastCheckedAt: checkedAt,
        lastError: message,
      });
      return false;
    }
  }

  private async stageAndApplyManifest(
    manifest: LiveBundleManifest,
    checkedAt: string,
    options?: { readonly seedBaselineIfUnset?: boolean },
  ): Promise<boolean> {
    // First boot baseline discovery: record currently running rev without swapping!
    if (!this.currentManifest && options?.seedBaselineIfUnset) {
      this.currentManifest = manifest;
      this.setSnapshot({
        status: 'idle',
        currentRev: manifest.rev,
        version: manifest.version,
        lastCheckedAt: checkedAt,
        lastError: null,
      });
      return false;
    }

    if (
      manifest.rev === this.currentManifest?.rev ||
      isSameBrowserBundle(this.currentManifest, manifest)
    ) {
      // Record latest manifest metadata silently without disturbing the mounted UI
      this.currentManifest = manifest;
      this.setSnapshot({
        status: this.prepared ? 'deferred' : 'idle',
        currentRev: manifest.rev,
        version: manifest.version,
        lastCheckedAt: checkedAt,
      });
      return false;
    }

    if (this.quarantined.has(manifest.rev)) {
      this.setSnapshot({
        status: 'idle',
        lastCheckedAt: checkedAt,
      });
      return false;
    }

    if (this.prepared?.manifest.rev === manifest.rev) {
      return this.tryApplyPrepared();
    }

    // Pre-warm and cryptographically verify the new revision BEFORE touching the live UI
    this.setSnapshot({
      status: 'preparing',
      pendingRev: manifest.rev,
      lastCheckedAt: checkedAt,
      lastError: null,
    });

    const baseUrl = defaultBaseUrl();
    const resolvedEntryUrl = new URL(manifest.entryJs, baseUrl).href;

    // 1. Verify JS entry SHA-256
    const jsRes = await this.fetchImpl(resolvedEntryUrl, { cache: 'no-cache' });
    if (!jsRes.ok) {
      throw new Error(`refused: failed to fetch entry bundle (${jsRes.status})`);
    }
    const jsBytes = new Uint8Array(await jsRes.arrayBuffer());
    const actualJsSha = await computeSha256Hex(jsBytes);
    if (actualJsSha !== manifest.entryJsSha256) {
      throw new Error(
        `refused: entry bundle SHA-256 mismatch (${actualJsSha.slice(0, 12)} != ${manifest.entryJsSha256.slice(0, 12)})`,
      );
    }

    // 2. Verify every CSS asset SHA-256
    for (const cssUrl of manifest.entryCss) {
      const resolvedCss = new URL(cssUrl, baseUrl).href;
      const cssRes = await this.fetchImpl(resolvedCss, { cache: 'no-cache' });
      if (!cssRes.ok) {
        throw new Error(`refused: failed to fetch CSS ${cssUrl} (${cssRes.status})`);
      }
      const cssBytes = new Uint8Array(await cssRes.arrayBuffer());
      const actualCssSha = await computeSha256Hex(cssBytes);
      if (actualCssSha !== manifest.cssSha256[cssUrl]) {
        throw new Error(`refused: CSS SHA-256 mismatch for ${cssUrl}`);
      }
    }

    // 3. Dynamically import the verified ES module
    const mod = await this.importModuleImpl(resolvedEntryUrl);
    if (!mod || typeof mod.mountVerdantApp !== 'function') {
      throw new Error('refused: verified module does not export mountVerdantApp');
    }

    // 4. Pre-load new stylesheets (zero FOUC)
    let commitStyles = () => {};
    let discardStyles = () => {};
    if (this.swapStylesheetsImpl) {
      commitStyles = await this.swapStylesheetsImpl(manifest, baseUrl);
    } else {
      const sheetOps = await defaultLoadStylesheets(manifest, baseUrl);
      commitStyles = sheetOps.commit;
      discardStyles = sheetOps.discard;
    }

    this.prepared?.discardStyles();
    const attemptId = String(++this.attemptCounter);
    this.activeAttempt = { attempt: attemptId, pin: manifest.rev, ordinal: 0 };
    this.prepared = {
      manifest,
      module: mod,
      commitStyles,
      discardStyles,
      attemptId,
    };
    this.emitRolloutReceipt(attemptId, manifest.rev, 0, 'staged');

    // Notify sibling tabs so they update in lockstep without waiting for their poll timer
    try {
      this.bc?.postMessage({ type: 'VERDANT_LIVE_BUNDLE_REV', rev: manifest.rev });
    } catch {
      // Ignore closed channel
    }

    return this.tryApplyPrepared();
  }

  private scheduleDeferredCheck(): void {
    if (this.deferredTimer || this.disposed) return;
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = null;
      if (this.prepared && !this.disposed) {
        void this.tryApplyPrepared();
      }
    }, Math.max(250, Math.min(this.typingIdleMs, 1_500)));
  }

  private tryApplyPrepared(): boolean {
    if (!this.prepared || this.disposed) return false;
    if (this.isUserOrAppBusy()) {
      this.setSnapshot({
        status: 'deferred',
        pendingRev: this.prepared.manifest.rev,
      });
      this.scheduleDeferredCheck();
      return false;
    }
    return this.applyPendingNow();
  }

  applyPendingNow(): boolean {
    const next = this.prepared;
    if (!next || this.disposed) return false;
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer);
      this.deferredTimer = null;
    }
    this.prepared = null;

    const prevModule = this.activeModule;
    const prevManifest = this.currentManifest;
    const preserveWorker = Boolean(
      prevManifest?.workerSha256 &&
        next.manifest.workerSha256 &&
        prevManifest.workerSha256 === next.manifest.workerSha256,
    );

    this.previousGood = { module: prevModule, manifest: prevManifest };
    this.setSnapshot({ status: 'swapping', pendingRev: next.manifest.rev });
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const curtain = createVisualFreezeCurtain(this.container);

    try {
      this.activeHandle?.unmount({ reason: 'hot-update', preserveWorker });
      this.activeHandle = null;
      this.activeSwapAtMs = Date.now();
      this.mountModule(next.module, next.manifest.rev);
      next.commitStyles();
      this.currentManifest = next.manifest;
      curtain.releaseAfterPaint();
      const elapsedMs = Math.max(
        0,
        Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startMs) * 10) / 10,
      );

      this.setSnapshot({
        status: 'updated',
        currentRev: next.manifest.rev,
        pendingRev: null,
        version: next.manifest.version,
        lastSwappedAt: new Date().toISOString(),
        swapDurationMs: elapsedMs,
        swapCount: this.snapshot.swapCount + 1,
        preservedWorker: preserveWorker,
        lastError: null,
      });
      if (this.activeAttempt && this.activeAttempt.attempt === next.attemptId && this.activeAttempt.pin === next.manifest.rev) {
        this.activeAttempt.ordinal += 1;
        this.emitRolloutReceipt(next.attemptId, next.manifest.rev, this.activeAttempt.ordinal, 'healthy');
      }

      // Trigger Service Worker delta precache quietly in the background for offline parity
      try {
        navigator.serviceWorker?.controller?.postMessage({ type: 'verdant-precache-refresh' });
      } catch {
        // Optional SW refresh
      }

      return true;
    } catch (err) {
      curtain.release();
      next.discardStyles();
      const error = err instanceof Error ? err : new Error(String(err));
      this.rollback(next.manifest.rev, error);
      return false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopPollTimer();
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer);
      this.deferredTimer = null;
    }
    this.prepared?.discardStyles();
    this.prepared = null;
    try {
      this.activeHandle?.unmount({ reason: 'teardown', preserveWorker: false });
    } catch {
      // Ignore teardown errors
    }
    this.activeHandle = null;
    this.bc?.close();
    this.bc = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.recordUserActivity);
      window.removeEventListener('input', this.recordUserActivity);
      window.removeEventListener('pointerdown', this.recordUserActivity);
      window.removeEventListener('wheel', this.recordUserActivity);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', this.onServiceWorkerMessage);
    }
  }
}
