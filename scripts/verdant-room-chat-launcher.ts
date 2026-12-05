/**
 * Install this launcher from a reviewed build once. Start it with Node 22+:
 *   node /absolute/path/verdant-room-chat-launcher.mjs /absolute/path/room-chat.json
 * Supply the same VERDANT_SHIM_HOME, VERDANT_CWD, VERDANT_DATA_DIR, release sources
 * and trusted owner configuration as the installed stdio shim. The room configuration
 * belongs to this operator and names the authorized helper and human participants.
 *
 * The shim remains responsible for choosing updates. Its current.json wakes this process.
 * Below 0.18.33 it waits. On an eligible release it verifies the pinned steward grant
 * and SHA-256, snapshots those bytes, and runs the signed runtime's --room-chat mode.
 * Verified grants are retained for offline restarts. A failed replacement leaves a
 * verified running host active. Stop the service with SIGTERM.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MCP_GRANT_PATH, parseReleaseDigest, sha256Hex, verifyOwnerGrant, type GrantEvent, type OwnerKey } from './verdant-mcp-release';
import { DEFAULT_RELEASE_SOURCES, ownerKeysFromEnv, semverGt } from './verdant-mcp-shim-settings';
import { isEntryModule } from './entry-module';

interface Options {
  home: string;
  sources: readonly string[];
  owners: readonly OwnerKey[];
  fetchImpl?: typeof fetch;
}

export async function readRoomHostRelease({ home, sources, owners, fetchImpl = fetch }: Options) {
  const pointer = join(home, 'current.json');
  if (!existsSync(pointer)) return null;
  const { digest, sha256, version } = JSON.parse(readFileSync(pointer, 'utf8'));
  const parsed = typeof digest === 'string' && parseReleaseDigest(digest);
  if (!parsed || parsed.version !== version || !parsed.mcpSha256 || parsed.mcpSha256 !== sha256 ||
      !/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid shim release pointer');
  if (semverGt('0.18.33', version)) return null;
  // Never execute a path supplied by current.json. Verify the exact bytes we will give the child.
  const bytes = readFileSync(join(home, 'runtime-' + sha256 + '.mjs'));
  if (await sha256Hex(bytes) !== sha256) throw Error('Cached MCP runtime hash does not match the release');
  const cache = join(home, 'room-chat-grants');
  const file = join(cache, sha256 + '.json');
  const valid = async (grant: GrantEvent) => (await verifyOwnerGrant(grant, owners, digest)).ok;
  if (existsSync(file)) {
    try { if (await valid(JSON.parse(readFileSync(file,'utf8')))) return {version, sha256, bytes}; }
    catch { /* Try the public release sources if this local grant is incomplete. */ }
  }
  for (const source of sources) {
    try {
      const url = new URL(MCP_GRANT_PATH, source.endsWith('/') ? source : source + '/');
      const response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!response.ok) continue;
      const grant = await response.json() as GrantEvent;
      if (!await valid(grant)) continue;
      mkdirSync(cache, {recursive:true,mode:0o700});
      const part = file + '.' + process.pid + '.tmp';
      writeFileSync(part, JSON.stringify(grant), {mode:0o600});
      renameSync(part, file);
      return {version, sha256, bytes};
    } catch { /* Another release mirror or a later retry may carry the exact signed event. */ }
  }
  throw Error('The pinned owner grant matching the selected MCP runtime is unavailable');
}

async function run(config: string) {
  if (!config || !existsSync(config)) throw Error('Expected the existing room chat configuration path');
  const file = resolve(config);
  const home = process.env.VERDANT_SHIM_HOME || join(homedir(), '.verdant-mcp');
  const cwd = process.env.VERDANT_CWD || process.cwd();
  const sources = (process.env.VERDANT_RELEASE_SOURCES ?? DEFAULT_RELEASE_SOURCES.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const owners = ownerKeysFromEnv();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const snapshots = mkdtempSync(join(tmpdir(), 'verdant-room-runtime-'));
  let closed = false, busy = false, dirty = false;
  let lastFailure: string | undefined;
  let active: {version:string; sha256:string; child:ChildProcess; stopped:Promise<void>} | undefined;
  let retry: NodeJS.Timeout | undefined;
  const stopChild = async () => {
    const previous = active;
    if (!previous) return;
    active = undefined;
    previous.child.kill('SIGTERM');
    const timer = setTimeout(() => previous.child.kill('SIGKILL'), 5000);
    try { await previous.stopped; } finally { clearTimeout(timer); }
  };
  const check = async () => {
    dirty = true;
    if (busy || closed) return;
    busy = true;
    clearTimeout(retry);
    try {
      while (!closed && dirty) {
        dirty = false;
        const release = await readRoomHostRelease({home,sources,owners});
        if (closed || dirty || !release || active?.sha256 === release.sha256 ||
            (active && !semverGt(release.version,active.version))) continue;
        await stopChild();
        if (closed || dirty) continue;
        const path = join(snapshots, 'runtime-' + release.sha256 + '.mjs');
        writeFileSync(path, release.bytes, {mode:0o600});
        const child = spawn(process.execPath, [path, '--room-chat', file], {cwd,env:process.env,stdio:['ignore','inherit','inherit']});
        const stopped = new Promise<void>((resolveStop) => { child.once('close', () => resolveStop()); });
        active = {version: release.version, sha256: release.sha256, child, stopped};
        child.on('error', error => console.error('verdant-room-chat-launcher:',error.message));
        void stopped.then(() => {
          rmSync(path,{force:true});
          if (active?.child !== child || closed) return;
          active = undefined;
          // Restart a terminated host through the same signed-byte verification.
          retry = setTimeout(() => void check(), 5000);
        });
      }
      lastFailure = undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastFailure) console.error('verdant-room-chat-launcher:', message);
      lastFailure = message;
      if (!closed && !dirty) retry = setTimeout(() => void check(), 30000);
    } finally {
      busy = false;
      if (!closed && dirty) queueMicrotask(() => void check());
    }
  };
  const changes = watch(home, (_event, name) => {
    if (name === null || String(name) === 'current.json') void check();
  });
  await new Promise<void>((finished) => {
    const stop = () => {
      if (closed) return;
      closed = true; clearTimeout(retry); changes.close();
      process.off('SIGTERM', stop); process.off('SIGINT', stop);
      void stopChild().finally(() => { rmSync(snapshots,{recursive:true,force:true}); finished(); });
    };
    process.once('SIGTERM',stop); process.once('SIGINT',stop);
    changes.once('error', error => { console.error('verdant-room-chat-launcher:', error.message); process.exitCode = 1; stop(); });
    void check();
  });
}

if (isEntryModule(import.meta.url,'verdant-room-chat-launcher')) {
  void run(process.argv[2]).catch(error => { console.error('verdant-room-chat-launcher:', error.message); process.exitCode=1; });
}
