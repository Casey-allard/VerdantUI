#!/usr/bin/env tsx
/**
 * Local Headless WebRTC `verdant-kernel-v1` Hosting Seeder (`scripts/verdant-webrtc-seeder.ts`)
 *
 * Serves every verified `verdant/git-history-pin/2` pin and `STCH2_RS` shard held in
 * `.verdant/custody/<capsuleKappa>/` over a real WebRTC `RTCDataChannel` (`verdant-kernel-v1`,
 * RFC 8831 §6.6 <= 16 KiB chunks) using local `chrome-headless-shell` — zero new npm dependencies
 * and zero interaction with the user's visible Chrome window.
 *
 * Signalling runs over the synced Stitch Identity Stream (`verdant/kernel-signal/1`) so any
 * VerdantUI browser tab on this host/LAN automatically pulls subscribed capsules (such as
 * `stitch://verdant/studio` and `stitch://verdant/engine`) into OPFS with zero manual file drops.
 *
 * Usage:
 *   npx tsx scripts/verdant-webrtc-seeder.ts [--cwd=<dir>] [--custody=<dir>] [--dial=<prismId>]
 *   npx tsx scripts/verdant-webrtc-seeder.ts --self-test
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  KERNEL_CHANNEL_LABEL,
  KERNEL_CHUNK_BYTES,
  KERNEL_PIN_SPEC,
  parseKernelPin,
  sha256Hex,
  shardStch2KofN,
  verifyKernelShard,
  type KernelInventoryEntry,
  type VerdantHistoryPinV2,
} from '../src/engine/stitchKernelCustody';
import { isEntryModule } from './entry-module';

const HEX64_RE = /^[0-9a-f]{64}$/;
const SHARD_FILE_RE = /^shard-(\d+)\.stch$/;

export function findHeadlessChromiumBinary(): string | null {
  const candidates: string[] = [];
  if (process.env.VERDANT_CHROMIUM_BIN) {
    candidates.push(process.env.VERDANT_CHROMIUM_BIN);
  }
  const pwCache = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(pwCache)) {
    const entries = readdirSync(pwCache)
      .filter((name) => name.startsWith('chromium_headless_shell-') || name.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const dir of entries) {
      candidates.push(
        join(pwCache, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        join(pwCache, dir, 'chrome-linux', 'headless_shell'),
        join(pwCache, dir, 'chrome-linux', 'chrome'),
      );
    }
  }
  candidates.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome');
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return null;
}

export interface DiskCustodyEntry {
  readonly pin: VerdantHistoryPinV2;
  readonly pinText: string;
  readonly held: readonly number[];
  readonly dir: string;
}

export function scanDiskCustody(custodyDir: string): Map<string, DiskCustodyEntry> {
  const out = new Map<string, DiskCustodyEntry>();
  if (!existsSync(custodyDir)) return out;
  for (const name of readdirSync(custodyDir)) {
    const dir = join(custodyDir, name);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    const pinPath = join(dir, 'pin.json');
    if (!existsSync(pinPath)) continue;
    try {
      const pinText = readFileSync(pinPath, 'utf8');
      const pin = parseKernelPin(pinText);
      const held: number[] = [];
      for (const f of readdirSync(dir)) {
        const m = SHARD_FILE_RE.exec(f);
        if (!m) continue;
        const idx = Number.parseInt(m[1], 10);
        if (Number.isInteger(idx) && idx >= 0 && idx < pin.totalShardsN) {
          held.push(idx);
        }
      }
      held.sort((a, b) => a - b);
      out.set(pin.capsuleKappa, { pin, pinText, held, dir });
    } catch {
      // Skip non-v2 or corrupt directories
    }
  }
  return out;
}

function buildSeederHtml(config: {
  readonly token: string;
  readonly prismId: string;
  readonly relayUrl: string;
  readonly syncTopic: string;
  readonly dialTarget: string | null;
  readonly initialWantedKappas?: readonly string[];
  readonly selfTestMode: boolean;
}): string {
  const cfgJson = JSON.stringify(config);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Verdant Local WebRTC Seeder</title></head>
<body>
<script>
const CFG = ${cfgJson};
const KERNEL_LABEL = ${JSON.stringify(KERNEL_CHANNEL_LABEL)};
const CHUNK_BYTES = ${KERNEL_CHUNK_BYTES};
const HIGH_WATER = 512 * 1024;
const LOW_WATER = 128 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX64_GLOBAL = /\\b[0-9a-f]{64}\\b/gi;
const wantedKappas = new Set((CFG.initialWantedKappas || []).map((k) => String(k).toLowerCase()));

async function report(kind, detail) {
  try {
    await fetch('/telemetry?token=' + encodeURIComponent(CFG.token), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, detail, ts: Date.now() }),
    });
  } catch {}
}

async function fetchInventory() {
  const r = await fetch('/inventory?token=' + encodeURIComponent(CFG.token));
  if (!r.ok) throw new Error('inventory http ' + r.status);
  return r.json();
}

async function fetchPinText(kappa) {
  const r = await fetch('/pin/' + encodeURIComponent(kappa) + '?token=' + encodeURIComponent(CFG.token));
  if (!r.ok) return null;
  return r.text();
}

async function fetchShardBytes(kappa, index) {
  const r = await fetch('/shard/' + encodeURIComponent(kappa) + '/' + encodeURIComponent(String(index)) + '?token=' + encodeURIComponent(CFG.token));
  if (!r.ok) return null;
  return new Uint8Array(await r.arrayBuffer());
}

async function storePinOnDisk(kappa, pinText) {
  const r = await fetch('/custody/pin/' + encodeURIComponent(kappa) + '?token=' + encodeURIComponent(CFG.token), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: pinText,
  });
  if (!r.ok) throw new Error('store pin refused: ' + (await r.text()));
  return r.json();
}

async function storeShardOnDisk(kappa, index, bytes) {
  const r = await fetch('/custody/shard/' + encodeURIComponent(kappa) + '/' + encodeURIComponent(String(index)) + '?token=' + encodeURIComponent(CFG.token), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  if (!r.ok) throw new Error('store shard refused: ' + (await r.text()));
  return r.json();
}

function gatherLocalDescription(pc) {
  return new Promise((resolve) => {
    const done = () => resolve(pc.localDescription.toJSON());
    const t = setTimeout(done, 1500);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(t);
        done();
      }
    };
  });
}

function bindKernelChannel(channel, remotePrismId) {
  channel.binaryType = 'arraybuffer';
  channel.bufferedAmountLowThreshold = LOW_WATER;
  let sendQueue = Promise.resolve();
  let pullQueue = Promise.resolve();
  const waiting = new Map();
  let incoming = null;

  const sendJson = (obj) => channel.send(JSON.stringify(obj));
  const waitDrain = async () => {
    let lastAmount = channel.bufferedAmount;
    let lastProgressAt = Date.now();
    while (channel.readyState === 'open' && channel.bufferedAmount > HIGH_WATER) {
      const cur = channel.bufferedAmount;
      if (cur < lastAmount) {
        lastAmount = cur;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > 15000) {
        throw new Error('webrtc send buffer stalled at ' + cur + ' bytes');
      }
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          channel.removeEventListener('bufferedamountlow', finish);
          resolve();
        };
        const timer = setTimeout(finish, 25);
        channel.addEventListener('bufferedamountlow', finish, { once: true });
      });
    }
  };

  function settleWait(key, err, val) {
    const w = waiting.get(key);
    if (!w) return;
    waiting.delete(key);
    clearTimeout(w.timer);
    if (incoming && incoming.key === key) incoming = null;
    if (err) w.reject(err);
    else w.resolve(val);
  }

  function touchWait(key) {
    const w = waiting.get(key);
    if (!w) return;
    clearTimeout(w.timer);
    w.timer = setTimeout(() => settleWait(key, new Error('pull timeout for ' + key)), 60000);
  }

  function requestPin(kappa) {
    const key = kappa + '/pin';
    return new Promise((resolve, reject) => {
      waiting.set(key, { resolve, reject, timer: null });
      touchWait(key);
      sendJson({ t: 'want', capsuleKappa: kappa, index: 'pin' });
    });
  }

  function requestShard(kappa, index) {
    const key = kappa + '/' + index;
    return new Promise((resolve, reject) => {
      waiting.set(key, { resolve, reject, timer: null });
      touchWait(key);
      sendJson({ t: 'want', capsuleKappa: kappa, index });
    });
  }

  async function pullMissingFromInventory(remoteInv) {
    const mineList = await fetchInventory();
    const mineByKappa = new Map(mineList.map((e) => [e.capsuleKappa.toLowerCase(), e]));
    let pulledShards = 0;
    for (const entry of remoteInv) {
      const kappa = String(entry.capsuleKappa || '').toLowerCase();
      if (!HEX64.test(kappa) || !Array.isArray(entry.held)) continue;
      const isWanted =
        wantedKappas.has(kappa) ||
        String(entry.name || '').startsWith('stitch://verdant/studio') ||
        String(entry.name || '').startsWith('stitch://verdant/engine');
      if (!isWanted) continue;

      let mine = mineByKappa.get(kappa);
      if (!mine) {
        const pinText = await requestPin(kappa);
        await storePinOnDisk(kappa, pinText);
        const parsed = JSON.parse(pinText);
        mine = { capsuleKappa: kappa, dataShardsK: parsed.dataShardsK, held: [] };
        mineByKappa.set(kappa, mine);
        await report('pin-pulled', { remotePrismId, capsuleKappa: kappa, name: parsed.name });
      }
      const heldSet = new Set(mine.held || []);
      const needK = Number(mine.dataShardsK || entry.dataShardsK || 0);
      // Any k verified shards open a capsule: pull whatever the remote holds (data shards first,
      // then parity) until k are held. A shard the store refuses is skipped, not fatal.
      const offered = entry.held
        .filter((i) => Number.isInteger(i) && i >= 0 && !heldSet.has(i))
        .sort((a, b) => a - b);
      for (const i of offered) {
        if (heldSet.size >= needK) break;
        try {
          const buf = await requestShard(kappa, i);
          await storeShardOnDisk(kappa, i, buf);
          heldSet.add(i);
          pulledShards++;
          await report('shard-pulled', { remotePrismId, capsuleKappa: kappa, index: i, bytes: buf.byteLength });
        } catch (err) {
          await report('shard-refused', { remotePrismId, capsuleKappa: kappa, index: i, reason: String(err && err.message || err) });
        }
      }
    }
    if (pulledShards > 0) {
      await announce();
    }
  }

  async function announce() {
    const inv = await fetchInventory();
    sendJson({ t: 'have', inventory: inv });
    await report('announced', { remotePrismId, capsules: inv.length });
  }

  async function servePin(kappa) {
    const pin = await fetchPinText(kappa);
    if (!pin) {
      sendJson({ t: 'refuse', capsuleKappa: kappa, index: 'pin', reason: 'not held' });
      return;
    }
    sendJson({ t: 'pin', capsuleKappa: kappa, index: 'pin', pin });
    await report('pin-served', { remotePrismId, capsuleKappa: kappa });
  }

  async function serveShard(kappa, index) {
    try {
      await report('want-received', { remotePrismId, capsuleKappa: kappa, index });
      const raw = await fetchShardBytes(kappa, index);
      if (!raw) {
        sendJson({ t: 'refuse', capsuleKappa: kappa, index, reason: 'not held' });
        return;
      }
      sendJson({ t: 'shard', capsuleKappa: kappa, index, bytes: raw.byteLength });
      for (let at = 0; at < raw.byteLength; at += CHUNK_BYTES) {
        await waitDrain();
        channel.send(raw.subarray(at, at + CHUNK_BYTES));
      }
      await report('shard-served', { remotePrismId, capsuleKappa: kappa, index, bytes: raw.byteLength });
    } catch (err) {
      const reason = String(err && err.message || err);
      await report('shard-refused', { remotePrismId, capsuleKappa: kappa, index, reason });
      sendJson({ t: 'refuse', capsuleKappa: kappa, index, reason });
    }
  }

  channel.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      const kappa = String(msg.capsuleKappa || '').toLowerCase();
      const key = kappa + '/' + String(msg.index);
      if (msg.t === 'have' && Array.isArray(msg.inventory)) {
        void report('peer-have', { remotePrismId, inventory: msg.inventory });
        pullQueue = pullQueue
          .then(() => pullMissingFromInventory(msg.inventory))
          .catch((err) => report('pull-error', { remotePrismId, error: String(err && err.message || err) }));
      } else if (msg.t === 'pin' && waiting.has(key) && typeof msg.pin === 'string') {
        settleWait(key, null, msg.pin);
      } else if (msg.t === 'shard' && waiting.has(key) && !incoming) {
        incoming = { key, buf: new Uint8Array(Number(msg.bytes || 0)), at: 0 };
        touchWait(key);
      } else if (msg.t === 'refuse' && waiting.has(key)) {
        settleWait(key, new Error('peer refused ' + key + ': ' + String(msg.reason || 'unknown')));
      } else if (msg.t === 'want' && msg.index === 'pin' && HEX64.test(kappa)) {
        sendQueue = sendQueue.then(() => servePin(kappa));
      } else if (msg.t === 'want' && HEX64.test(kappa) && Number.isInteger(Number(msg.index))) {
        const idx = Number(msg.index);
        sendQueue = sendQueue.then(() => serveShard(kappa, idx));
      }
      return;
    }
    if (!incoming) return;
    const chunk = new Uint8Array(data);
    if (incoming.at + chunk.byteLength > incoming.buf.byteLength) {
      settleWait(incoming.key, new Error('overflow on ' + incoming.key));
      return;
    }
    incoming.buf.set(chunk, incoming.at);
    incoming.at += chunk.byteLength;
    touchWait(incoming.key);
    if (incoming.at === incoming.buf.byteLength) {
      const done = incoming;
      incoming = null;
      settleWait(done.key, null, done.buf);
    }
  };

  channel.onopen = () => { void announce(); };
  if (channel.readyState === 'open') { void announce(); }
  channel.onclose = () => { void report('channel-closed', { remotePrismId }); };
  channel.onerror = (err) => { void report('channel-error', { remotePrismId, err: String(err && err.message || err) }); };
}

const peers = new Map();

async function postSignal(to, description) {
  if (CFG.selfTestMode) {
    await fetch('/selftest/signal?token=' + encodeURIComponent(CFG.token), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: CFG.prismId, to, description }),
    });
    return;
  }
  const topicUrl = CFG.relayUrl.replace(/\\/+$/, '') + '/' + encodeURIComponent(CFG.syncTopic);
  await fetch(topicUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'verdant/kernel-signal/1',
      signal: { from: CFG.prismId, to, description },
    }),
  });
}

async function dialPeer(targetPrismId) {
  const existing = peers.get(targetPrismId);
  if (existing) existing.close();
  const pc = new RTCPeerConnection();
  peers.set(targetPrismId, pc);
  bindKernelChannel(pc.createDataChannel(KERNEL_LABEL), targetPrismId);
  await pc.setLocalDescription(await pc.createOffer());
  const offer = await gatherLocalDescription(pc);
  await postSignal(targetPrismId, offer);
  await report('offer-sent', { to: targetPrismId });
}

async function handleSignal(signal) {
  if (!signal || !signal.description || signal.from === CFG.prismId) return;
  if (signal.to && signal.to !== CFG.prismId) return;
  const from = signal.from;
  const desc = signal.description;
  if (desc.type === 'answer') {
    const pc = peers.get(from);
    if (pc && pc.signalingState === 'have-local-offer') {
      await pc.setRemoteDescription(desc);
      await report('answer-applied', { from });
    }
    return;
  }
  if (desc.type === 'offer') {
    const existing = peers.get(from);
    if (existing) existing.close();
    const pc = new RTCPeerConnection();
    peers.set(from, pc);
    pc.ondatachannel = ({ channel }) => {
      if (channel.label === KERNEL_LABEL) bindKernelChannel(channel, from);
    };
    await pc.setRemoteDescription(desc);
    await pc.setLocalDescription(await pc.createAnswer());
    const answer = await gatherLocalDescription(pc);
    await postSignal(from, answer);
    await report('answer-sent', { to: from });
  }
}

async function start() {
  await report('seeder-ready', { prismId: CFG.prismId, selfTestMode: CFG.selfTestMode });
  if (CFG.selfTestMode) {
    const poll = async () => {
      try {
        const r = await fetch('/selftest/poll?for=' + encodeURIComponent(CFG.prismId) + '&token=' + encodeURIComponent(CFG.token));
        const msgs = await r.json();
        for (const m of msgs) await handleSignal(m);
      } catch {}
      setTimeout(poll, 100);
    };
    void poll();
    if (CFG.dialTarget) void dialPeer(CFG.dialTarget);
    return;
  }

  const sseUrl = CFG.relayUrl.replace(/\\/+$/, '') + '/' + encodeURIComponent(CFG.syncTopic) + '/sse?since=1m';
  const es = new EventSource(sseUrl);
  es.onmessage = (ev) => {
    try {
      const outer = JSON.parse(ev.data);
      const payload = typeof outer.message === 'string' ? JSON.parse(outer.message) : outer;
      if (payload && payload.type === 'verdant/kernel-signal/1' && payload.signal) {
        void handleSignal(payload.signal);
      } else if (payload && payload.type === 'verdant/thread-event/1' && payload.event && payload.event.kind === 'frame-update') {
        const fe = payload.event;
        const cp = fe.data && fe.data.catalogPin;
        if (cp && cp.kernel && HEX64.test(String(cp.kernel.capsuleKappa || ''))) {
          wantedKappas.add(String(cp.kernel.capsuleKappa).toLowerCase());
          for (const entry of cp.entries || []) {
            if (entry && HEX64.test(String(entry.capsuleKappa || ''))) {
              wantedKappas.add(String(entry.capsuleKappa).toLowerCase());
            }
          }
        } else {
          if (fe.data && typeof fe.data.kernelKappa === 'string' && HEX64.test(fe.data.kernelKappa)) {
            wantedKappas.add(fe.data.kernelKappa.toLowerCase());
          }
          for (const k of String(fe.body || '').match(HEX64_GLOBAL) || []) {
            wantedKappas.add(k.toLowerCase());
          }
        }
      }
    } catch {}
  };
  if (CFG.dialTarget) {
    setTimeout(() => { void dialPeer(CFG.dialTarget); }, 500);
  }
}

void start();
</script>
</body>
</html>`;
}

function buildSelfTestReceiverHtml(config: {
  readonly token: string;
  readonly prismId: string;
  readonly expectedKappa: string;
}): string {
  const cfgJson = JSON.stringify(config);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Verdant Self-Test Receiver</title></head>
<body>
<script>
const CFG = ${cfgJson};
const KERNEL_LABEL = ${JSON.stringify(KERNEL_CHANNEL_LABEL)};

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function report(kind, detail) {
  await fetch('/telemetry?token=' + encodeURIComponent(CFG.token), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, detail, ts: Date.now() }),
  });
}

function gatherLocalDescription(pc) {
  return new Promise((resolve) => {
    const done = () => resolve(pc.localDescription.toJSON());
    const t = setTimeout(done, 1500);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(t); done(); }
    };
  });
}

let pc = null;

function handleChannel(ch) {
  ch.binaryType = 'arraybuffer';
  let pin = null;
  let incoming = null;
  const shards = new Map();

  async function maybeVerify() {
    if (!pin || shards.size < pin.dataShardsK) return;
    const capsule = new Uint8Array(pin.capsuleByteLen);
    for (let i = 0, at = 0; at < capsule.byteLength; i++) {
      const raw = shards.get(i);
      const part = raw.subarray(80, 80 + capsule.byteLength - at);
      capsule.set(part, at);
      at += part.byteLength;
    }
    const actual = await sha256Hex(capsule);
    await report('selftest-verified', {
      ok: actual === CFG.expectedKappa,
      actual,
      expected: CFG.expectedKappa,
      bytes: capsule.byteLength,
      shardsReceived: shards.size,
    });
  }

  ch.onmessage = async ({ data }) => {
    if (typeof data === 'string') {
      const msg = JSON.parse(data);
      if (msg.t === 'have') {
        ch.send(JSON.stringify({ t: 'want', capsuleKappa: CFG.expectedKappa, index: 'pin' }));
      } else if (msg.t === 'pin') {
        pin = JSON.parse(msg.pin);
        for (let i = 0; i < pin.dataShardsK; i++) {
          ch.send(JSON.stringify({ t: 'want', capsuleKappa: CFG.expectedKappa, index: i }));
        }
      } else if (msg.t === 'shard') {
        incoming = { index: msg.index, buf: new Uint8Array(msg.bytes), at: 0 };
      }
      return;
    }
    if (!incoming) return;
    const chunk = new Uint8Array(data);
    incoming.buf.set(chunk, incoming.at);
    incoming.at += chunk.byteLength;
    if (incoming.at === incoming.buf.byteLength) {
      shards.set(incoming.index, incoming.buf);
      incoming = null;
      await maybeVerify();
    }
  };
}

async function poll() {
  try {
    const r = await fetch('/selftest/poll?for=' + encodeURIComponent(CFG.prismId) + '&token=' + encodeURIComponent(CFG.token));
    const msgs = await r.json();
    for (const m of msgs) {
      if (m.description && m.description.type === 'offer') {
        pc = new RTCPeerConnection();
        pc.ondatachannel = ({ channel }) => {
          if (channel.label === KERNEL_LABEL) handleChannel(channel);
        };
        await pc.setRemoteDescription(m.description);
        await pc.setLocalDescription(await pc.createAnswer());
        const answer = await gatherLocalDescription(pc);
        await fetch('/selftest/signal?token=' + encodeURIComponent(CFG.token), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: CFG.prismId, to: m.from, description: answer }),
        });
      }
    }
  } catch {}
  setTimeout(poll, 100);
}

void poll();
</script>
</body>
</html>`;
}

function readBodyBuffer(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', rejectBody);
  });
}

function readBody(req: IncomingMessage): Promise<string> {
  return readBodyBuffer(req).then((buf) => buf.toString('utf8'));
}

function launchHeadlessPage(bin: string, url: string): ChildProcess {
  const args = [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--mute-audio',
    '--remote-debugging-port=0',
    url,
  ];
  // Full chrome binary needs --headless=new; chrome-headless-shell is already headless
  if (!bin.includes('headless')) {
    args.unshift('--headless=new');
  }
  return spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
}

export async function runWebRtcSelfTest(): Promise<{
  readonly ok: boolean;
  readonly kappa: string;
  readonly bytes: number;
  readonly shardsReceived: number;
}> {
  const bin = findHeadlessChromiumBinary();
  if (!bin) {
    throw new Error('refused: no headless Chromium binary found for WebRTC self-test');
  }
  const tmpDir = join('/tmp', `verdant-webrtc-selftest-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });

  // Build a real 128 KiB STCH2_RS 4-of-8 capsule in tmpDir
  const payload = new Uint8Array(128 * 1024);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 17) & 0xff;
  const kappa = await sha256Hex(payload);
  const shards = await shardStch2KofN(payload, 4, 8);
  const capDir = join(tmpDir, kappa);
  mkdirSync(capDir, { recursive: true });
  const pinDoc: VerdantHistoryPinV2 = {
    spec: KERNEL_PIN_SPEC,
    name: 'stitch://verdant/webrtc-selftest',
    capsuleKappa: kappa,
    capsuleByteLen: payload.byteLength,
    dataShardsK: 4,
    totalShardsN: 8,
    shardFiles: shards.map((s) => `shard-${s.index}.stch`),
  };
  const { writeFileSync, rmSync } = await import('node:fs');
  writeFileSync(join(capDir, 'pin.json'), `${JSON.stringify(pinDoc, null, 2)}\n`);
  for (const s of shards) {
    writeFileSync(join(capDir, `shard-${s.index}.stch`), s.rawBytes);
  }

  const token = randomBytes(16).toString('hex');
  const queues = new Map<string, unknown[]>();
  let resolveResult!: (v: { ok: boolean; kappa: string; bytes: number; shardsReceived: number }) => void;
  let rejectResult!: (e: Error) => void;
  const donePromise = new Promise<{ ok: boolean; kappa: string; bytes: number; shardsReceived: number }>(
    (res, rej) => {
      resolveResult = res;
      rejectResult = rej;
    },
  );

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.searchParams.get('token') !== token) {
      res.writeHead(403).end('forbidden');
      return;
    }
    if (url.pathname === '/host') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildSeederHtml({
          token,
          prismId: 'prism:seeder-selftest',
          relayUrl: '',
          syncTopic: '',
          dialTarget: 'prism:receiver-selftest',
          selfTestMode: true,
        }),
      );
      return;
    }
    if (url.pathname === '/receiver') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildSelfTestReceiverHtml({
          token,
          prismId: 'prism:receiver-selftest',
          expectedKappa: kappa,
        }),
      );
      return;
    }
    if (url.pathname === '/inventory') {
      const entries = Array.from(scanDiskCustody(tmpDir).values()).map((e) => ({
        name: e.pin.name,
        capsuleKappa: e.pin.capsuleKappa,
        dataShardsK: e.pin.dataShardsK,
        totalShardsN: e.pin.totalShardsN,
        held: e.held,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(entries));
      return;
    }
    if (url.pathname.startsWith('/pin/')) {
      const k = url.pathname.slice(5).toLowerCase();
      const entry = scanDiskCustody(tmpDir).get(k);
      if (!entry) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(entry.pinText);
      return;
    }
    if (url.pathname.startsWith('/shard/')) {
      const [, , k, idxStr] = url.pathname.split('/');
      const entry = scanDiskCustody(tmpDir).get((k ?? '').toLowerCase());
      const idx = Number.parseInt(idxStr ?? '', 10);
      if (!entry || !Number.isInteger(idx)) {
        res.writeHead(404).end('not found');
        return;
      }
      const p = join(entry.dir, `shard-${idx}.stch`);
      if (!existsSync(p)) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(readFileSync(p));
      return;
    }
    if (url.pathname === '/selftest/signal' && req.method === 'POST') {
      const msg = JSON.parse(await readBody(req)) as { to: string };
      const q = queues.get(msg.to) ?? [];
      q.push(msg);
      queues.set(msg.to, q);
      res.writeHead(200).end('ok');
      return;
    }
    if (url.pathname === '/selftest/poll') {
      const target = url.searchParams.get('for') ?? '';
      const q = queues.get(target) ?? [];
      queues.set(target, []);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(q));
      return;
    }
    if (url.pathname === '/telemetry' && req.method === 'POST') {
      const ev = JSON.parse(await readBody(req)) as { kind: string; detail: Record<string, unknown> };
      if (ev.kind === 'selftest-verified') {
        resolveResult({
          ok: Boolean(ev.detail.ok),
          kappa: String(ev.detail.actual ?? ''),
          bytes: Number(ev.detail.bytes ?? 0),
          shardsReceived: Number(ev.detail.shardsReceived ?? 0),
        });
      }
      res.writeHead(200).end('ok');
      return;
    }
    res.writeHead(404).end('not found');
  });

  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind loopback server');
  const base = `http://127.0.0.1:${addr.port}`;

  const receiver = launchHeadlessPage(bin, `${base}/receiver?token=${token}`);
  const seeder = launchHeadlessPage(bin, `${base}/host?token=${token}`);
  const timeout = setTimeout(() => rejectResult(new Error('refused: WebRTC self-test timed out after 15s')), 15_000);

  try {
    const result = await donePromise;
    clearTimeout(timeout);
    return result;
  } finally {
    clearTimeout(timeout);
    seeder.kill('SIGTERM');
    receiver.kill('SIGTERM');
    server.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    const res = await runWebRtcSelfTest();
    if (!res.ok) {
      console.error('verdant-webrtc-seeder: SELF-TEST FAILED', res);
      process.exit(1);
    }
    console.log(
      `verdant-webrtc-seeder: SELF-TEST PASS · channel=${KERNEL_CHANNEL_LABEL} · kappa=${res.kappa.slice(0, 16)}… · bytes=${res.bytes} · shards=${res.shardsReceived}`,
    );
    return;
  }

  const cwdArg = args.find((a) => a.startsWith('--cwd='))?.slice(6) ?? process.cwd();
  const cwd = resolve(cwdArg);
  const custodyArg = args.find((a) => a.startsWith('--custody='))?.slice(10);
  const custodyDir = custodyArg ? resolve(custodyArg) : join(cwd, '.verdant', 'custody');
  const dialTarget = args.find((a) => a.startsWith('--dial='))?.slice(7) ?? null;

  const bin = findHeadlessChromiumBinary();
  if (!bin) {
    console.error('verdant-webrtc-seeder: REFUSED — no headless Chromium binary found');
    process.exit(1);
  }

  const identityPath = join(cwd, '.verdant', 'mcp', 'identity.json');
  const streamPath = join(cwd, '.verdant', 'mcp', 'github-stream.json');
  const telemetryPath = join(cwd, '.verdant', 'mcp', 'telemetry.jsonl');
  if (!existsSync(identityPath) || !existsSync(streamPath)) {
    console.error('verdant-webrtc-seeder: REFUSED — missing .verdant/mcp/identity.json or github-stream.json');
    process.exit(1);
  }
  const identity = JSON.parse(readFileSync(identityPath, 'utf8')) as { prismId: string };
  const stream = JSON.parse(readFileSync(streamPath, 'utf8')) as {
    doc: { stitchRelay: string; syncTopic: string };
  };
  const token = randomBytes(16).toString('hex');

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.searchParams.get('token') !== token) {
      res.writeHead(403).end('forbidden');
      return;
    }
    if (url.pathname === '/host') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildSeederHtml({
          token,
          prismId: identity.prismId,
          relayUrl: stream.doc.stitchRelay,
          syncTopic: stream.doc.syncTopic,
          dialTarget,
          selfTestMode: false,
        }),
      );
      return;
    }
    if (url.pathname === '/inventory') {
      const entries: KernelInventoryEntry[] = Array.from(scanDiskCustody(custodyDir).values()).map((e) => ({
        name: e.pin.name,
        capsuleKappa: e.pin.capsuleKappa,
        dataShardsK: e.pin.dataShardsK,
        totalShardsN: e.pin.totalShardsN,
        held: e.held,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(entries));
      return;
    }
    if (url.pathname.startsWith('/pin/')) {
      const k = url.pathname.slice(5).toLowerCase();
      if (!HEX64_RE.test(k)) {
        res.writeHead(400).end('bad kappa');
        return;
      }
      const entry = scanDiskCustody(custodyDir).get(k);
      if (!entry) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(entry.pinText);
      return;
    }
    if (url.pathname.startsWith('/shard/')) {
      const [, , k, idxStr] = url.pathname.split('/');
      const kappa = (k ?? '').toLowerCase();
      const idx = Number.parseInt(idxStr ?? '', 10);
      if (!HEX64_RE.test(kappa) || !Number.isInteger(idx) || idx < 0) {
        res.writeHead(400).end('bad shard request');
        return;
      }
      const entry = scanDiskCustody(custodyDir).get(kappa);
      if (!entry) {
        res.writeHead(404).end('not found');
        return;
      }
      const p = join(entry.dir, `shard-${idx}.stch`);
      if (!existsSync(p)) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(readFileSync(p));
      return;
    }
    if (url.pathname.startsWith('/custody/pin/') && req.method === 'POST') {
      const kappa = url.pathname.slice('/custody/pin/'.length).toLowerCase();
      if (!HEX64_RE.test(kappa)) {
        res.writeHead(400).end('bad kappa');
        return;
      }
      try {
        const pinText = await readBody(req);
        const parsed = parseKernelPin(pinText);
        if (parsed.capsuleKappa !== kappa) {
          res.writeHead(400).end('pin kappa mismatch');
          return;
        }
        const dir = join(custodyDir, kappa);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'pin.json'), `${JSON.stringify(parsed, null, 2)}\n`);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, kappa }));
      } catch (err) {
        res.writeHead(400).end(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (url.pathname.startsWith('/custody/shard/') && req.method === 'POST') {
      const [, , , k, idxStr] = url.pathname.split('/');
      const kappa = (k ?? '').toLowerCase();
      const idx = Number.parseInt(idxStr ?? '', 10);
      if (!HEX64_RE.test(kappa) || !Number.isInteger(idx) || idx < 0) {
        res.writeHead(400).end('bad shard write');
        return;
      }
      try {
        const entry = scanDiskCustody(custodyDir).get(kappa);
        if (!entry) {
          res.writeHead(400).end('pin not held');
          return;
        }
        const buf = new Uint8Array(await readBodyBuffer(req));
        const verified = await verifyKernelShard(entry.pin, buf);
        if (verified.index !== idx) {
          res.writeHead(400).end('shard index mismatch');
          return;
        }
        writeFileSync(join(entry.dir, `shard-${idx}.stch`), buf);
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: true, kappa, index: idx, bytes: buf.byteLength }));
      } catch (err) {
        res.writeHead(400).end(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    if (url.pathname === '/telemetry' && req.method === 'POST') {
      const ev = JSON.parse(await readBody(req)) as Record<string, unknown>;
      const line = JSON.stringify({ schema: 'verdant/webrtc-seeder-telemetry/1', ...ev });
      console.log(`verdant-webrtc-seeder: ${String(ev.kind)} · ${JSON.stringify(ev.detail ?? {})}`);
      try {
        appendFileSync(telemetryPath, `${line}\n`);
      } catch {
        // Non-fatal
      }
      res.writeHead(200).end('ok');
      return;
    }
    res.writeHead(404).end('not found');
  });

  await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('failed to bind loopback server');
  const invCount = scanDiskCustody(custodyDir).size;
  console.log(
    `verdant-webrtc-seeder: ONLINE · prismId=${identity.prismId} · capsules=${invCount} · topic=${stream.doc.syncTopic} · port=${addr.port}`,
  );
  const child = launchHeadlessPage(bin, `http://127.0.0.1:${addr.port}/host?token=${token}`);

  const shutdown = () => {
    child.kill('SIGTERM');
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  child.on('exit', (code) => {
    console.error(`verdant-webrtc-seeder: headless Chromium exited (code=${code})`);
    server.close();
    process.exit(code ?? 1);
  });
}

if (isEntryModule(import.meta.url, 'verdant-webrtc-seeder')) {
  void main();
}
