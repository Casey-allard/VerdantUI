/**
 * Always-On VerdantUI Browser Hosting Peer (`src/engine/verdantHostingPeer.ts`)
 *
 * Turns every open VerdantUI browser tab into an active `VE-82..86` Verdant hosting peer:
 *   1. Holds verified `STCH2_RS` 4-of-8 shards in OPFS (`verdant-kernel-v1/<capsuleKappa>/`)
 *      bounded by origin storage quota (`navigator.storage.estimate()`).
 *   2. Subscribes to `stitch://verdant/studio-catalog` (`verdant/catalog-pin/1`) and any
 *      capsule kappas announced via live `frame-update` events on the Stitch Identity Stream
 *      (including `stitch://verdant/engine` `875e0601…` and `stitch://verdant/studio` `d2976ed6…`).
 *   3. Exposes `window.verdantKernel` with exact `afflom/verdant-engine/kernel/kernel-page.mjs`
 *      parity (`invite`, `accept`, `subscribe`, `subscribeCapsule`, `inventory`, `wants`,
 *      `subscribedKappas`, `rebuildCapsule`).
 *   4. Bridges WebRTC `verdant-kernel-v1` JSEP offers/answers automatically over Stitch
 *      (`verdant/kernel-signal/1`) as well as manual invite/accept pairing in Settings.
 */

import {
  KERNEL_CHANNEL_LABEL,
  attachKernelChannel,
  createKernelCustody,
  type CatalogPin,
  type KernelCustody,
  type KernelInventoryEntry,
} from './stitchKernelCustody';
import { getVerdantStitchSyncClient } from './verdantStitchSync';

/** Canonical `stitch://verdant/studio-catalog` seed heads shared by Studio (`evt-31a3ebb9249e` / `evt-576767047bcb`). */
export const STUDIO_CATALOG_SEED_KAPPAS = {
  engine: '875e0601c3cf31400b37132a3c5e3fb2257d9de0e5331a3906fea16dc2b73890',
  studio: 'd2976ed61127b0a8669af4ea319d5fab12e4fa98699bd9a3a9f876b0044f7fa1',
} as const;

const SUBSCRIPTIONS_STORAGE_KEY = 'verdant_hosted_catalog_subscriptions_v1';
const HEX64_GLOBAL_RE = /\b[0-9a-f]{64}\b/gi;

export interface VerdantHostingSnapshot {
  readonly restored: boolean;
  readonly inventory: readonly KernelInventoryEntry[];
  readonly subscribedKappas: readonly string[];
  readonly peerConnected: boolean;
  readonly lastEvent: string | null;
}

export interface VerdantKernelWindowApi {
  invite(): Promise<RTCSessionDescriptionInit>;
  accept(desc: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit | null>;
  subscribe(catalogPinText: string | CatalogPin): CatalogPin;
  subscribeCapsule(capsuleKappa: string): void;
  inventory(): readonly KernelInventoryEntry[];
  wants(capsuleKappa: string): boolean;
  subscribedKappas(): readonly string[];
  rebuildCapsule(capsuleKappa: string): Promise<Uint8Array>;
}

declare global {
  interface Window {
    verdantKernel?: VerdantKernelWindowApi;
  }
}

export class VerdantHostingPeer {
  readonly custody: KernelCustody;
  private listeners = new Set<() => void>();
  private pc: RTCPeerConnection | null = null;
  private restored = false;
  private peerConnected = false;
  private lastEvent: string | null = null;
  private seenFrameIds = new Set<string>();
  private snapshot: VerdantHostingSnapshot;

  constructor() {
    this.custody = createKernelCustody({
      onEvent: ({ kind, detail }) => {
        if (kind === 'shard-stored' || kind === 'pin-added' || kind === 'catalog-subscribed') {
          this.lastEvent = `${kind}: ${String(detail.name ?? detail.capsuleKappa ?? '')}`;
          this.recompute();
        }
      },
    });

    // Seed Studio catalog kernel + latest Studio head immediately
    this.custody.subscribeCapsule(STUDIO_CATALOG_SEED_KAPPAS.engine);
    this.custody.subscribeCapsule(STUDIO_CATALOG_SEED_KAPPAS.studio);
    this.loadSavedSubscriptions();
    this.snapshot = this.buildSnapshot();

    if (typeof window !== 'undefined') {
      void this.bootBrowserPeer();
    }
  }

  private loadSavedSubscriptions(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const saved = JSON.parse(localStorage.getItem(SUBSCRIPTIONS_STORAGE_KEY) || '[]') as string[];
      if (Array.isArray(saved)) {
        for (const k of saved) {
          if (typeof k === 'string' && /^[0-9a-f]{64}$/i.test(k)) {
            this.custody.subscribeCapsule(k);
          }
        }
      }
    } catch {
      // Ignore corrupt storage
    }
  }

  private saveSubscriptions(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        SUBSCRIPTIONS_STORAGE_KEY,
        JSON.stringify(this.custody.subscribedKappas()),
      );
    } catch {
      // Ignore quota
    }
  }

  private buildSnapshot(): VerdantHostingSnapshot {
    return {
      restored: this.restored,
      inventory: this.custody.inventory(),
      subscribedKappas: this.custody.subscribedKappas(),
      peerConnected: this.peerConnected,
      lastEvent: this.lastEvent,
    };
  }

  private recompute(): void {
    this.snapshot = this.buildSnapshot();
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // Ignore listener error
      }
    }
  }

  subscribeListener = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): VerdantHostingSnapshot => this.snapshot;

  subscribeCatalog(catalogPinInput: string | CatalogPin): CatalogPin {
    const parsed = this.custody.subscribe(catalogPinInput);
    this.saveSubscriptions();
    this.lastEvent = `Subscribed to ${parsed.name} (${parsed.entries.length + 1} capsules)`;
    this.recompute();
    return parsed;
  }

  subscribeCapsule(capsuleKappa: string): void {
    this.custody.subscribeCapsule(capsuleKappa);
    this.saveSubscriptions();
    this.recompute();
  }

  private gatherLocalDescription(pc: RTCPeerConnection): Promise<RTCSessionDescriptionInit> {
    return new Promise((resolveDesc) => {
      const done = () => resolveDesc(pc.localDescription!.toJSON());
      const timer = setTimeout(done, 2000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(timer);
          done();
        }
      };
    });
  }

  private bindChannel(channel: RTCDataChannel): void {
    const peer = attachKernelChannel(channel, this.custody, {
      onEvent: ({ kind, detail }) => {
        if (kind === 'peer-inventory') {
          void peer
            .fillFromPeer()
            .then((got) => {
              this.lastEvent =
                got.length > 0
                  ? `Held ${got.length} verified shard(s) from connected peer.`
                  : 'Peer inventory synced.';
              this.recompute();
            })
            .catch((err) => {
              this.lastEvent = `Peer sync refused: ${err instanceof Error ? err.message : String(err)}`;
              this.recompute();
            });
        } else if (kind === 'shard-served') {
          this.lastEvent = `Served shard #${String(detail.index ?? '')} of ${String(detail.capsuleKappa ?? '').slice(0, 12)}…`;
          this.recompute();
        }
      },
    });
    const greet = () => {
      this.peerConnected = true;
      peer.announce();
      this.recompute();
    };
    channel.onclose = () => {
      this.peerConnected = false;
      this.recompute();
    };
    if (channel.readyState === 'open') greet();
    else channel.onopen = greet;
  }

  async invite(): Promise<RTCSessionDescriptionInit> {
    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('refused: RTCPeerConnection unavailable');
    }
    this.pc?.close();
    const pc = new RTCPeerConnection();
    this.pc = pc;
    this.bindChannel(pc.createDataChannel(KERNEL_CHANNEL_LABEL));
    await pc.setLocalDescription(await pc.createOffer());
    return this.gatherLocalDescription(pc);
  }

  async accept(desc: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit | null> {
    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('refused: RTCPeerConnection unavailable');
    }
    if (desc.type !== 'offer') {
      if (!this.pc) throw new Error('refused: no pending invite for answer');
      await this.pc.setRemoteDescription(desc);
      return null;
    }
    this.pc?.close();
    const pc = new RTCPeerConnection();
    this.pc = pc;
    pc.ondatachannel = ({ channel }) => {
      if (channel.label === KERNEL_CHANNEL_LABEL) {
        this.bindChannel(channel);
      }
    };
    await pc.setRemoteDescription(desc);
    await pc.setLocalDescription(await pc.createAnswer());
    return this.gatherLocalDescription(pc);
  }

  private ingestStitchUpdates(): void {
    const snap = getVerdantStitchSyncClient().getSnapshot();
    let changed = false;
    for (const events of Object.values(snap.eventsByThread)) {
      for (const ev of events) {
        if (ev.kind !== 'frame-update' || this.seenFrameIds.has(ev.id)) continue;
        this.seenFrameIds.add(ev.id);

        // 1. If frame-update carries a strict VE-86 catalogPin object, subscribe to the whole catalog
        if (ev.data?.catalogPin && typeof ev.data.catalogPin === 'object') {
          try {
            this.custody.subscribe(ev.data.catalogPin as CatalogPin);
            changed = true;
          } catch {
            // Ignore non-catalog data
          }
        }
        // 2. Also subscribe to any 64-hex capsule kappa mentioned in frame-update body or data
        const matches = ev.body.match(HEX64_GLOBAL_RE) ?? [];
        for (const kappa of matches) {
          if (!this.custody.wants(kappa)) {
            this.custody.subscribeCapsule(kappa);
            changed = true;
          }
        }
        if (typeof ev.data?.kernelKappa === 'string' && /^[0-9a-f]{64}$/i.test(ev.data.kernelKappa)) {
          if (!this.custody.wants(ev.data.kernelKappa)) {
            this.custody.subscribeCapsule(ev.data.kernelKappa);
            changed = true;
          }
        }
      }
    }
    if (changed) {
      this.saveSubscriptions();
      this.recompute();
    }
  }

  private async bootBrowserPeer(): Promise<void> {
    try {
      await navigator.storage?.persist?.();
    } catch {
      // Optional
    }
    try {
      await this.custody.restore();
    } catch {
      // Non-fatal OPFS fallback
    }
    this.restored = true;

    // Expose exact `verdant-engine/kernel/kernel-page.mjs` window API so hosting peers can connect directly
    window.verdantKernel = {
      invite: () => this.invite(),
      accept: (desc) => this.accept(desc),
      subscribe: (text) => this.subscribeCatalog(text),
      subscribeCapsule: (kappa) => this.subscribeCapsule(kappa),
      inventory: () => this.custody.inventory(),
      wants: (kappa) => this.custody.wants(kappa),
      subscribedKappas: () => this.custody.subscribedKappas(),
      rebuildCapsule: (kappa) => this.custody.rebuildCapsule(kappa),
    };

    // Reactively subscribe to live Stitch `frame-update` re-pins & JSEP WebRTC kernel signals
    const stitch = getVerdantStitchSyncClient();
    stitch.subscribe(() => {
      this.ingestStitchUpdates();
    });
    stitch.onKernelSignal((signal) => {
      void this.handleStitchKernelSignal(signal);
    });
    this.ingestStitchUpdates();
    this.recompute();
  }

  private async handleStitchKernelSignal(signal: {
    readonly from: string;
    readonly to?: string;
    readonly description: RTCSessionDescriptionInit;
  }): Promise<void> {
    const stitch = getVerdantStitchSyncClient();
    const myId = stitch.getSnapshot().localPrismId;
    if (!myId || signal.from === myId) return;
    if (signal.to && signal.to !== myId) return;
    try {
      const reply = await this.accept(signal.description);
      if (reply) {
        await stitch.sendKernelSignal({ to: signal.from, description: reply });
      }
    } catch (err) {
      this.lastEvent = `Signal error: ${err instanceof Error ? err.message : String(err)}`;
      this.recompute();
    }
  }
}

let hostingPeerSingleton: VerdantHostingPeer | null = null;

export function getVerdantHostingPeer(): VerdantHostingPeer {
  if (!hostingPeerSingleton) {
    hostingPeerSingleton = new VerdantHostingPeer();
  }
  return hostingPeerSingleton;
}
