/**
 * Immutable Zero-Reload Shell Host (`src/main.tsx`)
 *
 * Intentionally contains ZERO React imports so any future React or UI bundle update
 * hot-swaps cleanly in place inside `#root` without dual-React conflicts or page reloads.
 */

import {
  VerdantLiveUpdater,
  type LiveBundleManifest,
  type LiveUpdaterSnapshot,
  type PeerRolloutReceipt,
  type VerdantAppModule,
} from './engine/verdantLiveUpdater';

declare global {
  interface Window {
    __PAGE_LOAD_TOKEN__?: string;
    __VERDANT_UPDATER__?: {
      readonly getSnapshot: () => LiveUpdaterSnapshot;
      readonly getRolloutReceipts: () => readonly PeerRolloutReceipt[];
      readonly checkNow: () => Promise<boolean>;
      readonly applyPendingNow: () => boolean;
      readonly applyVerifiedManifest: (manifest: LiveBundleManifest) => Promise<boolean>;
    };
  }
}

function renderStatusToast(
  snapshot: LiveUpdaterSnapshot,
  onApplyNow: () => void,
): void {
  if (typeof document === 'undefined' || !document.body) return;
  const toastId = 'verdant-live-update-toast';
  let el = document.getElementById(toastId);

  if (snapshot.status === 'deferred' && snapshot.pendingRev) {
    if (!el) {
      el = document.createElement('div');
      el.id = toastId;
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.style.cssText = [
        'position:fixed',
        'right:16px',
        'bottom:16px',
        'z-index:2147483000',
        'display:inline-flex',
        'align-items:center',
        'gap:10px',
        'padding:8px 12px',
        'border-radius:999px',
        'background:#0F5132',
        'color:#FFFFFF',
        'font:500 12px/1.2 system-ui,-apple-system,sans-serif',
        'box-shadow:0 8px 24px rgba(15,23,42,0.24)',
      ].join(';');
      document.body.appendChild(el);
    }
    el.textContent = '';
    const label = document.createElement('span');
    label.textContent = 'Update ready';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Apply now';
    btn.style.cssText = [
      'border:0',
      'border-radius:999px',
      'padding:4px 10px',
      'background:rgba(255,255,255,0.18)',
      'color:#FFFFFF',
      'font:600 11px/1.2 system-ui,-apple-system,sans-serif',
      'cursor:pointer',
    ].join(';');
    btn.onclick = onApplyNow;
    el.append(label, btn);
    return;
  }

  if (snapshot.status === 'updated' && snapshot.swapCount > 0) {
    if (!el) {
      el = document.createElement('div');
      el.id = toastId;
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.style.cssText = [
        'position:fixed',
        'right:16px',
        'bottom:16px',
        'z-index:2147483000',
        'display:inline-flex',
        'align-items:center',
        'gap:8px',
        'padding:8px 14px',
        'border-radius:999px',
        'background:#0F5132',
        'color:#FFFFFF',
        'font:500 12px/1.2 system-ui,-apple-system,sans-serif',
        'box-shadow:0 8px 24px rgba(15,23,42,0.24)',
        'transition:opacity 200ms ease',
      ].join(';');
      document.body.appendChild(el);
    }
    el.style.opacity = '1';
    el.textContent = 'Updated to the latest version';
    const currentSwap = snapshot.swapCount;
    window.setTimeout(() => {
      const node = document.getElementById(toastId);
      if (node && window.__VERDANT_UPDATER__?.getSnapshot().swapCount === currentSwap) {
        node.style.opacity = '0';
        window.setTimeout(() => {
          const latest = document.getElementById(toastId);
          if (latest && window.__VERDANT_UPDATER__?.getSnapshot().status === 'updated') {
            latest.remove();
          }
        }, 220);
      }
    }, 2_500);
    return;
  }

  if (el && snapshot.status !== 'swapping') {
    el.remove();
  }
}

async function bootVerdantShell(): Promise<void> {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  window.__PAGE_LOAD_TOKEN__ = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;

  // Load the initial application entry immediately (zero added latency on cold boot)
  const initialModule = (await import('./appEntry')) as VerdantAppModule;
  const updater = new VerdantLiveUpdater({
    container: rootEl,
    initialModule,
    onStatusChange: (snap) => {
      renderStatusToast(snap, () => {
        updater.applyPendingNow();
      });
    },
    onRolloutReceipt: (receipt) => {
      try {
        window.dispatchEvent(new CustomEvent('verdant:rollout-receipt', { detail: receipt }));
      } catch {
        // Never allow observer dispatch to disrupt live updates
      }
    },
  });

  window.__VERDANT_UPDATER__ = Object.freeze({
    getSnapshot: () => updater.getSnapshot(),
    getRolloutReceipts: () => updater.getRolloutReceipts(),
    checkNow: () => updater.checkNow(),
    applyPendingNow: () => updater.applyPendingNow(),
    applyVerifiedManifest: (manifest: LiveBundleManifest) => updater.applyVerifiedManifest(manifest),
  });
}

// A live module can be evaluated in a document already owned by an older shell.
if (!window.__PAGE_LOAD_TOKEN__ && !window.__VERDANT_UPDATER__) void bootVerdantShell();
