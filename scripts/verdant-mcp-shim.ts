/**
 * verdant-mcp shim: the one fixed program an MCP host runs. It keeps the stdio MCP session
 * with the client, runs the current Verdant MCP runtime as a child process, and moves to each
 * new release on its own:
 *
 *   1. Reads `live-bundle.json` and `mcp/release-grant.json` from each release source (peers or
 *      mirrors; every source is untrusted).
 *   2. Accepts a runtime only when the owner's pinned key signed a grant for
 *      `verdantui-v<version>@<commit>+mcp.sha256-<hex>` and the fetched bytes hash to that sha256.
 *   3. Swaps the child between requests: replays the client's initialize and resource
 *      subscriptions into the new runtime, then sends `notifications/tools/list_changed`
 *      (MCP 2025-06-18) so the client reloads the tool list. No git, no restart.
 *
 * Environment: VERDANT_RELEASE_SOURCES (comma-separated base URLs), VERDANT_SHIM_HOME (cache,
 * default ~/.verdant-mcp), VERDANT_UPDATE_MS (default 600000), VERDANT_OWNER_KEYS (JSON
 * [{prismId, publicKeyXY:[x,y]}], default the owner anchor). All other variables pass through.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

type RuntimeChild = ChildProcessByStdio<Writable, Readable, null>;
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_ANCHOR_IPNS_MAILBOXES } from '../src/engine/verdantIpnsMailbox';
import {
  MCP_BUNDLE_PATH,
  MCP_GRANT_PATH,
  parseReleaseDigest,
  sha256Hex,
  verifyOwnerGrant,
  type GrantEvent,
  type OwnerKey,
} from './verdant-mcp-release';

export const DEFAULT_RELEASE_SOURCES = ['https://afflom.github.io/VerdantUI/'];

export interface VerifiedRuntime {
  readonly version: string;
  readonly digest: string;
  readonly sha256: string;
  readonly path: string;
}

function log(msg: string): void {
  process.stderr.write(`verdant-mcp-shim: ${msg}\n`);
}

export function ownerKeysFromEnv(): OwnerKey[] {
  const raw = process.env.VERDANT_OWNER_KEYS;
  if (raw) return JSON.parse(raw) as OwnerKey[];
  return DEFAULT_ANCHOR_IPNS_MAILBOXES.flatMap((a) =>
    a.owner && a.publicKeyXY ? [{ prismId: a.prismId, publicKeyXY: a.publicKeyXY }] : [],
  );
}

function semverGt(a: string, b: string): boolean {
  const pa = a.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}

/** Finds the newest owner-granted runtime across sources and caches its bytes by sha256. */
export async function resolveRelease(opts: {
  readonly sources: readonly string[];
  readonly owners: readonly OwnerKey[];
  readonly home: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<{ readonly runtime: VerifiedRuntime | null; readonly refusals: readonly string[] }> {
  const f = opts.fetchImpl ?? fetch;
  const refusals: string[] = [];
  let best: VerifiedRuntime | null = null;
  for (const src of opts.sources) {
    try {
      const base = src.endsWith('/') ? src : `${src}/`;
      const bust = `?t=${Date.now()}`;
      const lb = (await (await f(new URL(`live-bundle.json${bust}`, base))).json()) as {
        version?: string;
        mcp?: { path?: string; sha256?: string };
      };
      const grant = (await (await f(new URL(`${MCP_GRANT_PATH}${bust}`, base))).json()) as GrantEvent;
      const digest = String(grant?.data?.proposalDigest ?? '');
      const parsed = parseReleaseDigest(digest);
      if (!parsed || !parsed.mcpSha256) throw new Error(`grant names no MCP runtime (${digest})`);
      if (parsed.version !== lb.version || parsed.mcpSha256 !== lb.mcp?.sha256) {
        throw new Error('live-bundle does not match the grant');
      }
      const verdict = await verifyOwnerGrant(grant, opts.owners, digest);
      if (!verdict.ok) throw new Error(verdict.reason);
      if (best && !semverGt(parsed.version, best.version)) continue;
      const path = join(opts.home, `runtime-${parsed.mcpSha256}.mjs`);
      if (!existsSync(path)) {
        const bytes = new Uint8Array(await (await f(new URL(MCP_BUNDLE_PATH, base))).arrayBuffer());
        if ((await sha256Hex(bytes)) !== parsed.mcpSha256) throw new Error('runtime bytes do not match the grant');
        writeFileSync(`${path}.part`, bytes);
        renameSync(`${path}.part`, path);
      }
      best = { version: parsed.version, digest, sha256: parsed.mcpSha256, path };
    } catch (err) {
      refusals.push(`${src}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { runtime: best, refusals };
}

type Json = Record<string, unknown>;

/** Proxies one MCP stdio session to a replaceable runtime child. */
export class McpSessionProxy {
  private child: RuntimeChild | null = null;
  private initRequest: Json | null = null;
  private initialized = false;
  private readonly subscriptions = new Map<string, Json>();
  private readonly inflight = new Map<string, Json>();
  /** Client messages that arrive while a swap is replaying state; they go to the new runtime. */
  private held: Json[] | null = null;
  private pendingSwap: VerifiedRuntime | null = null;
  private readonly replayWaiters = new Map<string, (msg: Json) => void>();
  current: VerifiedRuntime | null = null;

  constructor(
    private readonly write: (line: string) => void,
    private readonly env: NodeJS.ProcessEnv,
    private readonly cwd: string,
  ) {}

  fromClient(msg: Json): void {
    if (msg.method === 'initialize') this.initRequest = msg;
    if (msg.method === 'notifications/initialized') this.initialized = true;
    if (msg.method === 'resources/subscribe') {
      const uri = String((msg.params as Json | undefined)?.uri ?? '');
      if (uri) this.subscriptions.set(uri, msg);
    }
    if (msg.method === 'resources/unsubscribe') {
      this.subscriptions.delete(String((msg.params as Json | undefined)?.uri ?? ''));
    }
    if (msg.id !== undefined && typeof msg.method === 'string') this.inflight.set(String(msg.id), msg);
    if (this.held) this.held.push(msg);
    else this.child?.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private fromChild(child: RuntimeChild, msg: Json): void {
    if (child !== this.child) return;
    if (msg.id !== undefined && msg.method === undefined) {
      this.inflight.delete(String(msg.id));
      const result = msg.result as Json | undefined;
      if (this.initRequest && msg.id === this.initRequest.id && result?.capabilities) {
        const caps = result.capabilities as Json;
        caps.tools = { ...((caps.tools as Json) ?? {}), listChanged: true };
      }
    }
    this.write(JSON.stringify(msg));
    if (this.pendingSwap && this.inflight.size === 0) void this.swapTo(this.pendingSwap);
  }

  private launch(rt: VerifiedRuntime): RuntimeChild {
    const child = spawn(process.execPath, [rt.path], { cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'inherit'] });
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      try {
        const msg = JSON.parse(line) as Json;
        const waiter = msg.method === undefined ? this.replayWaiters.get(String(msg.id)) : undefined;
        if (waiter) {
          this.replayWaiters.delete(String(msg.id));
          waiter(msg);
          return;
        }
        this.fromChild(child, msg);
      } catch {
        // not JSON-RPC: ignore
      }
    });
    child.on('exit', (code) => {
      if (child === this.child && this.current) {
        log(`runtime ${this.current.version} exited (${code}); restarting it`);
        void this.swapTo(this.current, true);
      }
    });
    return child;
  }

  /** Sends one request to `child` and resolves with its response, which the client never sees. */
  private replay(child: RuntimeChild, msg: Json): Promise<Json | null> {
    return new Promise((resolve) => {
      const id = String(msg.id);
      const timer = setTimeout(() => {
        this.replayWaiters.delete(id);
        resolve(null);
      }, 30_000);
      this.replayWaiters.set(id, (j) => {
        clearTimeout(timer);
        resolve(j);
      });
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    });
  }

  async start(rt: VerifiedRuntime): Promise<void> {
    this.current = rt;
    this.child = this.launch(rt);
  }

  /** Moves the session to `rt` between requests; the client keeps its session. */
  async swapTo(rt: VerifiedRuntime, restart = false): Promise<void> {
    if (!restart && this.inflight.size > 0) {
      this.pendingSwap = rt;
      return;
    }
    this.pendingSwap = null;
    const old = this.child;
    // A restart lost the old runtime's answers to requests still in flight, so they are sent again.
    this.held = restart ? [...this.inflight.values()] : [];
    // The new child's output reaches the client only once it is current, so its replies to
    // the replayed initialize and subscriptions stay inside the shim.
    const next = this.launch(rt);
    if (this.initRequest) {
      await this.replay(next, { ...this.initRequest, id: 'verdant-shim-init' });
      if (this.initialized) next.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      let n = 0;
      for (const sub of this.subscriptions.values()) {
        await this.replay(next, { ...sub, id: `verdant-shim-sub-${n++}` });
      }
    }
    this.current = rt;
    this.child = next;
    const held = this.held;
    this.held = null;
    for (const m of held) next.stdin.write(`${JSON.stringify(m)}\n`);
    if (old && old !== next) {
      old.removeAllListeners('exit');
      old.kill();
    }
    if (!restart && this.initialized) {
      this.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }));
      this.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/resources/list_changed' }));
    }
    log(`${restart ? 'restarted' : 'moved to'} ${rt.version} (${rt.sha256.slice(0, 12)}…)`);
  }
}

async function main(): Promise<void> {
  const home = process.env.VERDANT_SHIM_HOME || join(homedir(), '.verdant-mcp');
  mkdirSync(home, { recursive: true });
  const sources = (process.env.VERDANT_RELEASE_SOURCES || DEFAULT_RELEASE_SOURCES.join(','))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const owners = ownerKeysFromEnv();
  const currentPath = join(home, 'current.json');
  let current: VerifiedRuntime | null = existsSync(currentPath)
    ? (JSON.parse(readFileSync(currentPath, 'utf8')) as VerifiedRuntime)
    : null;
  if (current && !existsSync(current.path)) current = null;

  const check = async (): Promise<VerifiedRuntime | null> => {
    const { runtime, refusals } = await resolveRelease({ sources, owners, home });
    for (const r of refusals) log(`refused ${r}`);
    if (runtime && (!current || semverGt(runtime.version, current.version))) {
      writeFileSync(currentPath, `${JSON.stringify(runtime, null, 2)}\n`);
      return runtime;
    }
    return null;
  };

  if (!current) current = await check();
  if (!current) {
    log('no owner-granted MCP runtime is reachable from any release source');
    process.exit(1);
  }
  // The runtime keeps its data (.verdant: forge service, custody, mailbox state) where the host
  // runs it, never inside the shim's own cache.
  const runtimeCwd = process.env.VERDANT_CWD || process.cwd();
  const proxy = new McpSessionProxy((line) => process.stdout.write(`${line}\n`), process.env, runtimeCwd);
  await proxy.start(current);
  const rl = createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    try {
      proxy.fromClient(JSON.parse(line) as Json);
    } catch {
      // ignore non-JSON input
    }
  });
  rl.on('close', () => process.exit(0));
  const every = Number(process.env.VERDANT_UPDATE_MS || '600000');
  setInterval(() => {
    void check().then((next) => {
      if (next) {
        current = next;
        void proxy.swapTo(next);
      }
    });
  }, every).unref();
}

if (process.argv[1] && /verdant-mcp-shim(\.ts|\.mjs)?$/.test(process.argv[1])) {
  void main();
}
