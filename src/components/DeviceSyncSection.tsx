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
import { Check, Copy, Download, Link2, ShieldCheck, Upload, WifiOff } from 'lucide-react';
import {
  createPrismIdentity,
  signJournalBatch,
  verifyJournalBatch,
  type KernelCustody,
  type KernelInventoryEntry,
  type PrismInstanceIdentity,
  type SignedJournalBatch,
} from '../engine/stitchKernelCustody';
import { getVerdantHostingPeer } from '../engine/verdantHostingPeer';
import { getVerdantMessagingStore } from '../engine/verdantMessagingStore';
import { getVerdantStitchSyncClient } from '../engine/verdantStitchSync';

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
  const [hostingBusy, setHostingBusy] = useState(false);
  const [peerPanelOpen, setPeerPanelOpen] = useState(false);
  const [localInvite, setLocalInvite] = useState('');
  const [remoteInvite, setRemoteInvite] = useState('');
  const custodyRef = useRef<KernelCustody | null>(null);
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

    const hostingPeer = getVerdantHostingPeer();
    custodyRef.current = hostingPeer.custody;
    setInventory(hostingPeer.getSnapshot().inventory);
    const unsub = hostingPeer.subscribeListener(() => {
      if (!active) return;
      const snap = hostingPeer.getSnapshot();
      setInventory(snap.inventory);
      if (snap.lastEvent) setStatusMessage(snap.lastEvent);
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleCreatePeerInvite = async () => {
    if (typeof RTCPeerConnection === 'undefined') {
      setStatusMessage('Direct device pairing is unavailable in this browser.');
      return;
    }
    try {
      const desc = await getVerdantHostingPeer().invite();
      setLocalInvite(JSON.stringify(desc));
      setStatusMessage('Invite ready. Paste it on your other device, then paste its reply below.');
    } catch {
      setStatusMessage('Could not create a direct device invite.');
    }
  };

  const handleConnectPeer = async () => {
    if (typeof RTCPeerConnection === 'undefined' || !remoteInvite.trim()) return;
    try {
      const desc = JSON.parse(remoteInvite.trim()) as RTCSessionDescriptionInit;
      const answer = await getVerdantHostingPeer().accept(desc);
      if (answer) {
        setLocalInvite(JSON.stringify(answer));
        setStatusMessage('Reply ready. Paste this reply back into the first device to connect.');
      } else {
        setStatusMessage('Direct device connection established.');
      }
    } catch {
      setStatusMessage('Invalid invite or reply code.');
    }
  };

  const handleCopyPersonalDeviceLink = async () => {
    const url = getVerdantStitchSyncClient().getInviteUrl();
    if (!url) {
      setStatusMessage('Connect your sync channel above before linking another personal device.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatusMessage(
        'Personal device sync link copied. Use this ONLY on your own devices — use Contacts → Copy Contact Invite for other people.',
      );
    } catch {
      setStatusMessage('Could not copy automatically.');
    }
  };

  const handleRotateSyncChannel = async () => {
    const nextTopic = await getVerdantMessagingStore().rotatePersonalSyncChannel();
    if (!nextTopic) {
      setStatusMessage('Connect your sync channel first before rotating.');
      return;
    }
    setStatusMessage('Personal sync code rotated. Any older shared sync link no longer works.');
  };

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
    const custody = custodyRef.current;
    const picked = Array.from(fileList);
    const pinFile = picked.find((f) => f.name.endsWith('.json'));
    if (!pinFile) {
      setStatusMessage('Select a valid package manifest and its verified piece files together.');
      return;
    }
    setHostingBusy(true);
    try {
      const pin = await custody.addPin(await pinFile.text());
      const pieceFiles = picked.filter((f) => f !== pinFile);
      let skipped = 0;
      let done = 0;
      for (const file of pieceFiles) {
        done++;
        if (!file.name.endsWith('.stch')) {
          skipped++;
          continue;
        }
        setStatusMessage(`Verifying and saving piece ${done} of ${pieceFiles.length}…`);
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          await custody.addShard(bytes);
        } catch {
          skipped++;
        }
      }
      const nextInventory = custody.inventory();
      setInventory(nextInventory);
      const heldCount = nextInventory.find((i) => i.capsuleKappa === pin.capsuleKappa)?.held.length ?? 0;
      const refusedNote = skipped > 0 ? ` (${skipped} skipped)` : '';
      setStatusMessage(`Saved ${heldCount} verified piece(s) locally${refusedNote}.`);
    } catch {
      setStatusMessage('Select a valid package manifest and its verified piece files together.');
    } finally {
      setHostingBusy(false);
    }
  };

  const handleJoinVerdantBootstrap = async () => {
    if (!custodyRef.current || hostingBusy) return;
    setHostingBusy(true);
    setStatusMessage('Fetching and verifying Verdant packages…');
    const custody = custodyRef.current;
    let packagesAdded = 0;
    let shardsAdded = 0;
    try {
      const manifestRes = await fetch('./bootstrap-manifest.json', { cache: 'no-store' });
      if (!manifestRes.ok) throw new Error('Bootstrap manifest unavailable');
      const manifest = (await manifestRes.json()) as {
        packages?: Array<{
          name: string;
          pinUrl?: string;
          shardBaseUrl?: string;
          shardFiles?: string[];
          pinRelays?: string[];
          shardRelays?: string[];
          capsuleKappa?: string;
          capsuleByteLen?: number;
          dataShardsK?: number;
          totalShardsN?: number;
          mirrors?: string[];
        }>;
      };

      for (const pkg of manifest.packages ?? []) {
        if (pkg.pinUrl && pkg.shardBaseUrl) {
          const pinRes = await fetch(pkg.pinUrl);
          if (!pinRes.ok) continue;
          const pin = await custody.addPin(await pinRes.text());
          packagesAdded++;
          for (const rel of pin.shardFiles ?? []) {
            const sRes = await fetch(`${pkg.shardBaseUrl.replace(/\/+$/, '')}/${rel}`);
            if (!sRes.ok) continue;
            await custody.addShard(new Uint8Array(await sRes.arrayBuffer()));
            shardsAdded++;
          }
        } else if (pkg.shardRelays?.length && pkg.capsuleKappa && pkg.capsuleByteLen && pkg.dataShardsK && pkg.totalShardsN) {
          const pin = await custody.addPin({
            spec: 'verdant/git-history-pin/2',
            name: pkg.name,
            capsuleKappa: pkg.capsuleKappa,
            capsuleByteLen: pkg.capsuleByteLen,
            dataShardsK: pkg.dataShardsK,
            totalShardsN: pkg.totalShardsN,
            mirrors: pkg.mirrors,
          });
          packagesAdded++;
          for (let idx = 0; idx < pin.totalShardsN; idx++) {
            for (const relay of pkg.shardRelays) {
              try {
                const sRes = await fetch(`${relay.replace(/\/+$/, '')}/shard-${idx}.stch`);
                if (!sRes.ok) continue;
                await custody.addShard(new Uint8Array(await sRes.arrayBuffer()));
                shardsAdded++;
                break;
              } catch {
                // Try next mirror relay
              }
            }
          }
        }
      }
      setInventory(custody.inventory());
      setStatusMessage(
        `Verified and saved ${shardsAdded} piece(s) across ${packagesAdded} Verdant package(s) on this device.`,
      );
    } catch {
      setStatusMessage('Could not fetch Verdant packages right now. You can also import files directly.');
    } finally {
      setHostingBusy(false);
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
            disabled={hostingBusy}
            onClick={() => void handleJoinVerdantBootstrap()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{hostingBusy ? 'Verifying packages…' : 'Help host Verdant on this device'}</span>
          </button>

          <button
            type="button"
            onClick={() => shardInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100/70 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import local files</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyPersonalDeviceLink()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>Sync my own devices</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRotateSyncChannel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100/70 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Rotate personal sync code</span>
          </button>

          <button
            type="button"
            onClick={() => setPeerPanelOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#141B26] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{peerPanelOpen ? 'Hide device pairing' : 'Connect to a peer'}</span>
          </button>
        </div>

        {peerPanelOpen && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-[#141B26]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800 dark:text-slate-100">
                Direct browser-to-browser exchange (no server)
              </span>
              <button
                type="button"
                onClick={() => void handleCreatePeerInvite()}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0F141C] dark:text-slate-200"
              >
                Create invite
              </button>
            </div>
            {localInvite && (
              <textarea
                id="verdant-peer-local-invite"
                name="verdantPeerLocalInvite"
                readOnly
                value={localInvite}
                rows={2}
                aria-label="Your invite or reply code"
                className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-[10px] text-slate-700 dark:border-slate-700 dark:bg-[#0F141C] dark:text-slate-200"
              />
            )}
            <div className="flex gap-2">
              <input
                id="verdant-peer-remote-invite"
                name="verdantPeerRemoteInvite"
                type="text"
                value={remoteInvite}
                onChange={(e) => setRemoteInvite(e.target.value)}
                placeholder="Paste invite or reply from another device"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-[#0F141C] dark:text-slate-200"
              />
              <button
                type="button"
                onClick={() => void handleConnectPeer()}
                className="shrink-0 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-600"
              >
                Connect
              </button>
            </div>
          </div>
        )}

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
