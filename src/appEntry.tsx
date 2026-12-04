/**
 * Hot-Swappable VerdantUI Application Entry (`src/appEntry.tsx`)
 *
 * Mounted and seamlessly replaced in place by the immutable shell host (`src/main.tsx`)
 * via `VerdantLiveUpdater` with ZERO page reloads, zero FOUC, automatic rollback on error,
 * and warm WASM SIMD worker preservation across UI-only updates.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { disposeVerdantHostingPeer } from './engine/verdantHostingPeer';
import { disposeVerdantLiveChannel } from './engine/verdantLiveChannel';
import { disposeVerdantMessagingStore } from './engine/verdantMessagingStore';
import type {
  MountedVerdantAppHandle,
  UnmountAppOptions,
  VerdantAppHostApi,
} from './engine/verdantLiveUpdater';
import {
  disposeVerdantRootPrismRuntime,
  getVerdantRootPrismRuntime,
} from './engine/verdantRootPrism';
import {
  getVerdantStitchSyncClient,
  suspendVerdantStitchSyncForHotSwap,
} from './engine/verdantStitchSync';

// Staging imports this module before the old shell unmounts its application. Retain only the
// previous owner's identifier so a legacy, unscoped draft cannot migrate to a different user.
type HotComposerState = {
  composerDraft?: string;
  legacyComposerOwner?: string;
  roomDrafts?: Record<string, string>;
};
declare global {
  interface Window {
    __VERDANT_HOT_CONTINUITY__?: HotComposerState;
  }
}
if (typeof window !== 'undefined' && window.__VERDANT_HOT_CONTINUITY__ && !window.__VERDANT_HOT_CONTINUITY__.roomDrafts) {
  const previousClient = (window as unknown as {
    __VERDANT_STITCH_CLIENT__?: { getSnapshot(): { localPrismId?: string | null } };
  }).__VERDANT_STITCH_CLIENT__;
  const previousOwner = previousClient?.getSnapshot().localPrismId;
  if (previousOwner) window.__VERDANT_HOT_CONTINUITY__.legacyComposerOwner = previousOwner;
}

class RootErrorBoundary extends Component<
  { children: ReactNode; onRuntimeError?: (err: Error) => void },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Something went wrong.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('VerdantUI render error:', error, info.componentStack);
    try {
      this.props.onRuntimeError?.(error);
    } catch {
      // Ignore host callback error
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F8F9FA] p-6 text-slate-900 dark:bg-[#0B0F14] dark:text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-[#0F141C]">
            <h1 className="text-base font-semibold">VerdantUI hit an unexpected snag</h1>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 inline-flex items-center justify-center rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B3D25]"
            >
              Reload VerdantUI
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function mountVerdantApp(
  container: HTMLElement,
  host?: VerdantAppHostApi,
): MountedVerdantAppHandle {
  const root = createRoot(container);
  root.render(
    <RootErrorBoundary onRuntimeError={host?.onRuntimeError}>
      <App />
    </RootErrorBoundary>,
  );

  // Push-trigger a zero-reload live update check ONLY when a Stitch `frame-update` announces
  // a new VerdantUI live bundle revision or VerdantUI catalog pin (never on normal chat events).
  const stitch = getVerdantStitchSyncClient();
  let lastSeenFrameId = stitch.getSnapshot().lastFrameUpdate?.id ?? null;
  const unsubStitch = stitch.subscribe(() => {
    const frameEv = stitch.getSnapshot().lastFrameUpdate;
    const nextFrameId = frameEv?.id ?? null;
    if (nextFrameId && nextFrameId !== lastSeenFrameId) {
      lastSeenFrameId = nextFrameId;
      const data = frameEv?.data as
        | { liveBundleRev?: unknown; catalogPin?: { name?: unknown } }
        | undefined;
      const isUiUpdateSignal =
        (typeof data?.liveBundleRev === 'string' && data.liveBundleRev.length > 0) ||
        data?.catalogPin?.name === 'stitch://verdant/verdant-ui/catalog';
      if (isUiUpdateSignal) {
        host?.requestUpdateCheck();
      }
    }
  });

  return {
    isBusy(): boolean {
      try {
        const runtime = getVerdantRootPrismRuntime();
        const header = runtime.workerClient.getHeaderSummary();
        if (
          header.status === 'generating' ||
          header.status === 'downloading' ||
          header.status === 'loading'
        ) {
          return true;
        }
        if (runtime.getActiveBusyPartIds().length > 0) {
          return true;
        }
      } catch {
        // Non-fatal
      }
      return false;
    },
    unmount(options?: UnmountAppOptions): void {
      unsubStitch();
      root.unmount();
      disposeVerdantMessagingStore();
      disposeVerdantHostingPeer();
      disposeVerdantLiveChannel();
      suspendVerdantStitchSyncForHotSwap();
      disposeVerdantRootPrismRuntime({ preserveWorker: options?.preserveWorker });
    },
  };
}
