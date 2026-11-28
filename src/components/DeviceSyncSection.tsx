/**
 * Device, Offline & Sync Settings Section (`src/components/DeviceSyncSection.tsx`)
 *
 * Plain-language Settings card (strictly compliant with `VUI-UX-JARGON-01`) enabling:
 *   1. Sovereign device identity (`prism:<slug>-<fp8>`) persisted locally on-device.
 *   2. Offline readiness indicator backed by the precaching service worker.
 *   3. Opt-in network resilience: import verified pin + shard files (for VerdantUI or
 *      Verdant peers) into browser private storage and export/import signed sync bundles.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, ShieldCheck, Upload, WifiOff } from 'lucide-react';
import {
  createKernelCustody,
  createPrismIdentity,
  signJournalBatch,
  verifyJournalBatch,
  type KernelInventoryEntry,
  type PrismInstanceIdentity,
  type SignedJournalBatch,
} from '../engine/stitchKernelCustody';

const IDENTITY_STORAGE_KEY = 'verdant-ui:device-identity:v1';

async function loadOrCreateDeviceIdentity(): Promise<PrismInstanceIdentity> {
  try {
    const raw = window.localStorage.getItem(IDENTITY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PrismInstanceIdentity;
      if (parsed?.schema === 'verdant/prism-identity/1' && parsed.prismId?.startsWith('prism:')) {
        return parsed;
      }
    }
  } catch {
    // Fall through to generate fresh local identity
  }
  const isPhone = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '');
  const fresh = await createPrismIdentity({ slug: 'device', carrier: isPhone ? 'phone' : 'browser' });
  try {
    window.localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Restricted storage mode
  }
  return fresh;
}

export const DeviceSyncSection: React.FC = () => {
  const [identity, setIdentity] = useState<PrismInstanceIdentity | null>(null);
  const [copied, setCopied] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [inventory, setInventory] = useState<readonly KernelInventoryEntry[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const custodyRef = useRef<ReturnType<typeof createKernelCustody> | null>(null);
  const shardInputRef = useRef<HTMLInputElement | null>(null);
  const syncInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    void loadOrCreateDeviceIdentity()
      .then((id) => {
        if (active) setIdentity(id);
      })
      .catch(() => {});

    const checkOffline = async () => {
      try {
        const controlled = Boolean(navigator.serviceWorker?.controller);
        const cacheKeys = typeof caches !== 'undefined' ? await caches.keys() : [];
        const hasShell = cacheKeys.some((k) => k.startsWith('verdant-ui-shell-'));
        if (active) setOfflineReady(controlled || hasShell);
      } catch {
        if (active) setOfflineReady(false);
      }
    };
    void checkOffline();

    const custody = createKernelCustody();
    custodyRef.current = custody;
    void custody
      .restore()
      .then((items) => {
        if (active) setInventory(items);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const handleCopyId = async () => {
    if (!identity) return;
    try {
      await navigator.clipboard.writeText(identity.prismId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusMessage('Could not copy automatically. Select the device code above.');
    }
  };

  const handleExportSync = async () => {
    if (!identity) return;
    try {
      const batch = await signJournalBatch(identity, [
        {
          seq: 1,
          at: new Date().toISOString(),
          kind: 'device.checkpoint',
          payload: {
            carrier: identity.carrier,
            heldPackages: inventory.length,
          },
        },
      ]);
      const blob = new Blob([`${JSON.stringify(batch, null, 2)}\n`], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `verdant-sync-${identity.serviceInstanceId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage('Signed sync bundle exported.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to export sync bundle.');
    }
  };

  const handleImportSync = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !identity) return;
    try {
      const parsed = JSON.parse(await file.text()) as SignedJournalBatch;
      const check = await verifyJournalBatch(parsed, identity.prismId);
      if (!check.ok) {
        setStatusMessage('Sync bundle declined: it belongs to a different device identity or failed verification.');
      } else {
        setStatusMessage(`Verified sync bundle (${parsed.entries.length} update(s)) for your identity.`);
      }
    } catch {
      setStatusMessage('Sync bundle declined: invalid file format.');
    }
  };

  const handleImportPackage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    e.target.value = '';
    if (!fileList || fileList.length === 0 || !custodyRef.current) return;
    try {
      const files: Array<{ name: string; bytes: Uint8Array }> = [];
      for (const file of Array.from(fileList)) {
        files.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      }
      const res = await custodyRef.current.importFiles(files);
      setInventory(custodyRef.current.inventory());
      const refusedNote = res.refusedFiles.length > 0 ? ` (${res.refusedFiles.length} skipped)` : '';
      setStatusMessage(`Saved ${res.held.length} verified piece(s) locally${refusedNote}.`);
    } catch {
      setStatusMessage('Select a valid package manifest and its verified piece files together.');
    }
  };

  return (
    <section className="space-y-2.5">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        Device, Offline &amp; Sync
      </h3>
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#0F141C]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Your Device Identity
            </div>
            <div className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
              {identity ? identity.prismId : 'Preparing…'}
            </div>
          </div>
          <button
            type="button"
            disabled={!identity}
            onClick={() => void handleCopyId()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800/80">
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <WifiOff className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Offline status</span>
          </span>
          <span className="font-medium text-emerald-700 dark:text-emerald-400">
            {offlineReady ? 'Available offline' : 'Preparing offline copy'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Your work stays private to your identity across your browser, phone, and local device.
          Public repositories are kept only as reproducible mirror copies.
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={!identity}
            onClick={() => void handleExportSync()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export sync bundle</span>
          </button>

          <button
            type="button"
            disabled={!identity}
            onClick={() => syncInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import sync bundle</span>
          </button>

          <button
            type="button"
            onClick={() => shardInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100/70 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Keep verified pieces locally</span>
          </button>
        </div>

        <input
          ref={syncInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => void handleImportSync(e)}
        />
        <input
          ref={shardInputRef}
          type="file"
          multiple
          accept=".json,.stch"
          className="hidden"
          onChange={(e) => void handleImportPackage(e)}
        />

        {inventory.length > 0 && (
          <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-[#141B26] dark:text-slate-300">
            <div className="font-medium text-slate-800 dark:text-slate-100">
              Verified packages held locally ({inventory.length})
            </div>
            <ul className="mt-1 space-y-0.5">
              {inventory.map((item) => (
                <li key={item.capsuleKappa} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="truncate">{item.name}</span>
                  <span className="shrink-0">
                    {item.held.length}/{item.totalShardsN}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {statusMessage && (
          <div className="rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700 dark:bg-[#141B26] dark:text-slate-200">
            {statusMessage}
          </div>
        )}
      </div>
    </section>
  );
};

export default DeviceSyncSection;
