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
import {
  DEFAULT_IPNS_ROUTING_URL,
  RELEASE_STEWARD_KEYS,
} from '../src/engine/verdantIpnsMailbox';
import { createPrismIdentity } from '../src/engine/stitchKernelCustody';
import { deriveKeys as studioDeriveKeys } from '../src/generated/studio/history-identity.mjs';
import { createSignedEnvelopeV2 } from '../src/engine/verdantEnvelopeV2';
import {
  createEd25519IpnsKeypair,
  createSignedIpnsV2Record,
  encodeIdentityCidV1,
  publishIpnsRecordDelegated,
} from '../src/engine/verdantOpenTransport';
import {
  HELPER_JOIN_REQUEST_SCHEMA,
  createSignedHelperJoinRequest,
  parseAndVerifyHelperInviteUrl,
  type SignedHelperJoinRequest,
} from '../src/engine/verdantHelperOnboarding';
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
  return RELEASE_STEWARD_KEYS.map((k) => ({ role: k.role, publicKeyXY: k.publicKeyXY }));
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

/**
 * Steps 3–5 of the 8-step helper onboarding flow:
 *   3. Verifies the owner-signed `#helper-invite=...` link.
 *   4. Pulls and verifies the MCP server runtime from the invite's release source against the
 *      owner's pinned P-256 public key and expected SHA-256 digest.
 *   5. Generates the helper's OWN fresh P-256 identity, X25519 HPKE keypair, and Ed25519 IPNS
 *      mailbox locally (private keys never leave this host), publishes a signed
 *      `verdant/helper-join-request/1` to the invite's one-time drop mailbox, and persists
 *      `pending-helper-join.json` so Step 8 unlocks only after explicit owner approval.
 */
export async function joinHelperFromInviteUrl(opts: {
  readonly inviteUrl: string;
  readonly home: string;
  readonly dataDir: string;
  readonly routingUrl?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<{
  readonly runtime: VerifiedRuntime;
  readonly helperPrismId: string;
  readonly helperIpnsMailbox: string;
  readonly joinRequest: SignedHelperJoinRequest;
}> {
  const parsed = await parseAndVerifyHelperInviteUrl(opts.inviteUrl);
  if (!parsed.ok) {
    throw new Error(`refused helper invite: ${parsed.reason}`);
  }
  const { card, joinDropKey } = parsed.payload;
  const ownerX = card.ownerPublicKeyJwk.x;
  const ownerY = card.ownerPublicKeyJwk.y;
  if (!ownerX || !ownerY) {
    throw new Error('refused helper invite: missing owner P-256 public key');
  }

  mkdirSync(opts.home, { recursive: true });
  mkdirSync(opts.dataDir, { recursive: true });

  // Step 4: Pull & verify the MCP server runtime through the link's pinned release source
  const ownerKeys: OwnerKey[] = [
    { role: card.ownerPrismId, publicKeyXY: [ownerX, ownerY] },
    ...RELEASE_STEWARD_KEYS.map((k) => ({ role: k.role, publicKeyXY: k.publicKeyXY })),
  ];
  const { runtime, refusals } = await resolveRelease({
    sources: [card.releaseSourceUrl],
    owners: ownerKeys,
    home: opts.home,
    fetchImpl: opts.fetchImpl,
  });
  if (!runtime) {
    throw new Error(`refused MCP runtime pull (${refusals.join('; ')})`);
  }
  if (card.expectedMcpSha256 && runtime.sha256 !== card.expectedMcpSha256) {
    throw new Error(
      `refused MCP runtime sha256 mismatch: expected ${card.expectedMcpSha256}, got ${runtime.sha256}`,
    );
  }
  writeFileSync(join(opts.home, 'current.json'), `${JSON.stringify(runtime, null, 2)}\n`);

  // Step 5: Generate helper's OWN keypairs locally (private keys never leave this host)
  // Derive X25519 HPKE key deterministically from helperIdentity via studioDeriveKeys so it
  // matches VerdantMcpStudioAdapter's exact runtime decryption key.
  const slug = card.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'helper';
  const helperIdentity = await createPrismIdentity({ slug, carrier: 'local' });
  const mailboxKp = await createEd25519IpnsKeypair();
  if (!helperIdentity.privateKeyJwk) {
    throw new Error('helper identity missing privateKeyJwk');
  }
  const derivedKeys = (await studioDeriveKeys({
    privateKeyJwk: helperIdentity.privateKeyJwk,
  })) as { hpke: JsonWebKey };
  const hpkePubJwk: JsonWebKey = {
    kty: derivedKeys.hpke.kty,
    crv: derivedKeys.hpke.crv,
    x: derivedKeys.hpke.x,
    ext: derivedKeys.hpke.ext,
  };
  const hpkePrivJwk: JsonWebKey = derivedKeys.hpke;
  const helperHpkePublicKey = String(hpkePubJwk.x ?? '');

  writeFileSync(join(opts.dataDir, 'identity.json'), `${JSON.stringify(helperIdentity, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(
    join(opts.dataDir, 'ipns-mailbox-key.json'),
    `${JSON.stringify(
      {
        schema: 'verdant/ipns-mailbox-key/1',
        ipnsName: mailboxKp.ipnsName,
        publicKeyJwk: mailboxKp.publicKeyJwk,
        privateKeyJwk: mailboxKp.privateKeyJwk,
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  writeFileSync(
    join(opts.dataDir, 'hpke-key.json'),
    `${JSON.stringify({ publicKeyJwk: hpkePubJwk, privateKeyJwk: hpkePrivJwk }, null, 2)}\n`,
    { mode: 0o600 },
  );

  // Follow the owner's IPNS mailbox so Step 8 receives the signed authorization automatically
  const peersPath = join(opts.dataDir, 'ipns-peers.json');
  const existingPeers: string[] = existsSync(peersPath)
    ? (JSON.parse(readFileSync(peersPath, 'utf8')) as string[])
    : [];
  const nextPeers = Array.from(new Set([...existingPeers, card.ownerIpnsMailbox]));
  writeFileSync(peersPath, `${JSON.stringify(nextPeers, null, 2)}\n`);

  const joinRequest = await createSignedHelperJoinRequest({
    invite: card,
    helperIdentity,
    helperIpnsMailbox: mailboxKp.ipnsName,
    helperHpkePublicKey,
    label: card.label,
  });

  writeFileSync(
    join(opts.dataDir, 'pending-helper-join.json'),
    `${JSON.stringify(
      {
        inviteId: card.inviteId,
        ownerPrismId: card.ownerPrismId,
        ownerIpnsMailbox: card.ownerIpnsMailbox,
        ownerPublicKeyJwk: card.ownerPublicKeyJwk,
        helperPrismId: helperIdentity.prismId,
        helperIpnsMailbox: mailboxKp.ipnsName,
        requestId: joinRequest.requestId,
        submittedAt: joinRequest.submittedAt,
      },
      null,
      2,
    )}\n`,
  );

  // Publish signed join request to the invite's one-time drop mailbox so Owner gets Step 6 notification
  const envelope = await createSignedEnvelopeV2(helperIdentity, {
    deliveryClass: 'persistent',
    payloadKind: 'catalog-pin',
    destinationKeyId: card.ownerPrismId,
    payload: {
      ipnsMailbox: mailboxKp.ipnsName,
      relayPayload: {
        type: HELPER_JOIN_REQUEST_SCHEMA,
        helperJoinRequest: joinRequest,
      },
    },
  });
  const envBytes = new TextEncoder().encode(JSON.stringify(envelope));
  const idCid = encodeIdentityCidV1(envBytes);
  const recBytes = await createSignedIpnsV2Record({
    privateKeyJwk: joinDropKey.privateKeyJwk,
    value: `/ipfs/${idCid}`,
    sequence: 1n,
    validityMs: 24 * 60 * 60 * 1000,
  });
  const routingUrl = (opts.routingUrl ?? DEFAULT_IPNS_ROUTING_URL).replace(/\/+$/, '');
  await publishIpnsRecordDelegated(
    routingUrl,
    joinDropKey.ipnsName,
    recBytes,
    opts.fetchImpl,
  );

  return {
    runtime,
    helperPrismId: helperIdentity.prismId,
    helperIpnsMailbox: mailboxKp.ipnsName,
    joinRequest,
  };
}

async function main(): Promise<void> {
  const home = process.env.VERDANT_SHIM_HOME || join(homedir(), '.verdant-mcp');
  mkdirSync(home, { recursive: true });

  const joinIdx = process.argv.indexOf('--join');
  if (joinIdx >= 0) {
    const inviteUrl = process.argv[joinIdx + 1];
    if (!inviteUrl) {
      log('usage: verdant-mcp-shim --join "<helper-invite-url>"');
      process.exit(1);
    }
    const runtimeCwd = process.env.VERDANT_CWD || process.cwd();
    const dataDir = join(runtimeCwd, '.verdant', 'mcp');
    const joined = await joinHelperFromInviteUrl({ inviteUrl, home, dataDir });
    process.stdout.write(
      `${JSON.stringify(
        {
          status: 'awaiting-owner-approval',
          helperPrismId: joined.helperPrismId,
          helperIpnsMailbox: joined.helperIpnsMailbox,
          inviteId: joined.joinRequest.inviteId,
          requestId: joined.joinRequest.requestId,
          mcpRuntimeVersion: joined.runtime.version,
          mcpRuntimeSha256: joined.runtime.sha256,
        },
        null,
        2,
      )}\n`,
    );
    return;
  }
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
