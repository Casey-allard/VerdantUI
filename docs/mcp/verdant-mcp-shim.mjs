import{createRequire as __vcr}from'node:module';const require=__vcr(import.meta.url);

// scripts/verdant-mcp-shim.ts
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

// src/generated/studio/history-envelope.mjs
var IV = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
var PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
var CHUNK_START = 1;
var CHUNK_END = 2;
var PARENT = 4;
var ROOT = 8;
function compress(cv, m, counter, len, flags) {
  const v = new Uint32Array(16);
  v.set(cv);
  v.set(IV.subarray(0, 4), 8);
  v[12] = counter >>> 0;
  v[13] = Math.floor(counter / 4294967296) >>> 0;
  v[14] = len;
  v[15] = flags;
  const rot = (x, n) => x >>> n | x << 32 - n;
  const g = (a, b, c, d, x, y) => {
    v[a] = v[a] + v[b] + x >>> 0;
    v[d] = rot(v[d] ^ v[a], 16);
    v[c] = v[c] + v[d] >>> 0;
    v[b] = rot(v[b] ^ v[c], 12);
    v[a] = v[a] + v[b] + y >>> 0;
    v[d] = rot(v[d] ^ v[a], 8);
    v[c] = v[c] + v[d] >>> 0;
    v[b] = rot(v[b] ^ v[c], 7);
  };
  let w = Uint32Array.from(m);
  for (let r = 0; r < 7; r++) {
    g(0, 4, 8, 12, w[0], w[1]);
    g(1, 5, 9, 13, w[2], w[3]);
    g(2, 6, 10, 14, w[4], w[5]);
    g(3, 7, 11, 15, w[6], w[7]);
    g(0, 5, 10, 15, w[8], w[9]);
    g(1, 6, 11, 12, w[10], w[11]);
    g(2, 7, 8, 13, w[12], w[13]);
    g(3, 4, 9, 14, w[14], w[15]);
    w = Uint32Array.from(PERM, (i) => w[i]);
  }
  for (let i = 0; i < 8; i++) {
    v[i] ^= v[i + 8];
    v[i + 8] ^= cv[i];
  }
  return v;
}
var words = (b, o) => {
  const w = new Uint32Array(16);
  for (let i = 0; i < 64 && o + i < b.length; i++) w[i >> 2] |= b[o + i] << 8 * (i & 3);
  return w;
};
function blake3(bytes) {
  const stack = [];
  const chunks = Math.max(1, Math.ceil(bytes.length / 1024));
  let out;
  for (let c = 0; c < chunks; c++) {
    const start = c * 1024, end = Math.min(start + 1024, bytes.length), blocks = Math.max(1, Math.ceil((end - start) / 64));
    let cv = IV;
    for (let b = 0; b < blocks; b++) {
      const o2 = start + b * 64, len = Math.min(64, end - o2);
      let flags = (b === 0 ? CHUNK_START : 0) | (b === blocks - 1 ? CHUNK_END : 0);
      if (c === chunks - 1 && b === blocks - 1 && stack.length === 0) flags |= ROOT;
      cv = compress(cv, words(bytes, o2), c, len, flags).slice(0, 8);
    }
    if (c === chunks - 1) {
      out = cv;
      break;
    }
    let total = c + 1;
    while ((total & 1) === 0) {
      const left = stack.pop();
      const m = new Uint32Array(16);
      m.set(left);
      m.set(cv, 8);
      cv = compress(IV, m, 0, 64, PARENT).slice(0, 8);
      total >>= 1;
    }
    stack.push(cv);
  }
  while (stack.length) {
    const left = stack.pop();
    const m = new Uint32Array(16);
    m.set(left);
    m.set(out, 8);
    out = compress(IV, m, 0, 64, PARENT | (stack.length === 0 ? ROOT : 0)).slice(0, 8);
  }
  const o = new Uint8Array(32);
  for (let i = 0; i < 32; i++) o[i] = out[i >> 2] >>> 8 * (i & 3) & 255;
  return Array.from(o, (x) => x.toString(16).padStart(2, "0")).join("");
}
var units = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function jcs(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(jcs).join(",") + "]";
  return "{" + Object.keys(value).sort(units).map((k) => JSON.stringify(k) + ":" + jcs(value[k])).join(",") + "}";
}
var te = new TextEncoder();

// src/engine/verdantEnvelopeV2.ts
var teEnv = new TextEncoder();

// src/engine/verdantOpenTransport.ts
var BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
var BASE32_LOOKUP = new Map(
  Array.from(BASE32_ALPHABET).map((ch, idx) => [ch, idx])
);
var textEncoder = new TextEncoder();

// src/engine/verdantGatewayRegistry.ts
var DEFAULT_VERDANT_GATEWAYS = Object.freeze([
  {
    id: "github-mirror",
    label: "Public Static Mirror",
    url: "https://afflom.github.io/VerdantUI/",
    kind: "app-site",
    builtIn: true
  },
  {
    id: "delegated-ipfs",
    label: "Public Directory (delegated-ipfs.dev)",
    url: "https://delegated-ipfs.dev",
    kind: "delegated-routing",
    builtIn: true
  },
  {
    id: "dweb-link",
    label: "Public Gateway (dweb.link)",
    url: "https://dweb.link",
    kind: "trustless-gateway",
    builtIn: true
  },
  {
    id: "trustless-gateway",
    label: "Public Gateway (trustless-gateway.link)",
    url: "https://trustless-gateway.link",
    kind: "trustless-gateway",
    builtIn: true
  },
  {
    id: "inbrowser-link",
    label: "Public Gateway (inbrowser.link)",
    url: "https://inbrowser.link",
    kind: "trustless-gateway",
    builtIn: true
  }
]);

// src/generated/studio/history-identity.mjs
var te2 = new TextEncoder();
var N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
var SALT = te2.encode("verdant/agent-key-derivation/1");

// src/generated/studio/push-engine.mjs
var enc = new TextEncoder();
var utf8 = (s) => enc.encode(s);
var concat = (...xs) => {
  const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of xs) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
var i2osp = (n, w) => {
  const o = new Uint8Array(w);
  for (let i = w - 1; i >= 0; i--) {
    o[i] = n & 255;
    n = Math.floor(n / 256);
  }
  return o;
};
var unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
var subtle = globalThis.crypto.subtle;
var PKCS8_X25519 = unhex("302e020100300506032b656e04220420");
var KEM = concat(utf8("KEM"), i2osp(32, 2));
var SUITE = concat(utf8("HPKE"), i2osp(32, 2), i2osp(1, 2), i2osp(3, 2));

// src/engine/verdantIpnsMailbox.ts
var DEFAULT_ANCHOR_IPNS_MAILBOXES = Object.freeze([
  {
    label: "Alex Browser",
    prismId: "prism:afflom-27bcb0c3",
    owner: true,
    publicKeyXY: ["uBtD5UjZQyIbiVXBH0_qRVCDGnXhv6efSEo7okP67_I", "yuIYL0qt0WCuwx7hO7zzKva2WUM-thtxaj8Lmm0WWV4"],
    ipnsName: "k51qzi5uqu5didr4y4aib9vlf0e8xfj2lb72i58ja2gy54s7iypqcq5z33zc13"
  },
  {
    label: "Gemini MCP",
    prismId: "prism:agent-28d9a2eb",
    ipnsName: "k51qzi5uqu5dhu61lzpi98d0pzbaol3spbv90oq88cp6uakdp4dq4d1mhw1dr7"
  },
  {
    label: "Claude MCP",
    prismId: "prism:claude-c401e749",
    ipnsName: "k51qzi5uqu5dmag1xnnr4gpjd1088o4ykdbah59o3pk8jxzz5j6tznokuzkiun"
  },
  {
    label: "Codex MCP",
    prismId: "prism:agent-660322bf",
    ipnsName: "k51qzi5uqu5dj3cf3co8cndiq8mokhff75wxchazj12i98vlqt0rpn7tifkhho"
  }
]);
var te3 = new TextEncoder();
var td = new TextDecoder();

// scripts/verdant-mcp-release.ts
var MCP_BUNDLE_PATH = "mcp/verdant-mcp.mjs";
var MCP_GRANT_PATH = "mcp/release-grant.json";
function parseReleaseDigest(digest) {
  const m = /^verdantui-v([0-9A-Za-z.+-]+?)@([0-9a-f]{40})(?:\+mcp\.sha256-([0-9a-f]{64}))?$/.exec(digest);
  return m ? { version: m[1], commit: m[2], mcpSha256: m[3] ?? null } : null;
}
async function sha256Hex(bytes) {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
var te4 = new TextEncoder();
async function verifyOwnerGrant(ev, owners, expectedDigest) {
  if (ev?.schema !== "verdant/thread-event/1") return { ok: false, reason: "not a thread event" };
  if (ev.kind !== "approval" && ev.kind !== "decision") return { ok: false, reason: "not an approval" };
  if (ev.data?.decision !== "grant") return { ok: false, reason: "not a grant" };
  if (ev.data?.proposalDigest !== expectedDigest) {
    return { ok: false, reason: `grant names ${String(ev.data?.proposalDigest)}, expected ${expectedDigest}` };
  }
  const owner = owners.find(
    (o) => o.prismId === ev.senderPrismId && o.publicKeyXY[0] === ev.publicKeyJwk?.x && o.publicKeyXY[1] === ev.publicKeyJwk?.y
  );
  if (!owner) return { ok: false, reason: `${ev.senderPrismId} is not a pinned owner key` };
  const unsigned = {
    schema: ev.schema,
    threadId: ev.threadId,
    kind: ev.kind,
    at: ev.at,
    senderPrismId: ev.senderPrismId,
    senderKind: ev.senderKind,
    mlsEpoch: ev.mlsEpoch,
    body: ev.body,
    ...ev.data !== void 0 ? { data: ev.data } : {}
  };
  const digest = `blake3:${blake3(te4.encode(jcs(unsigned)))}`;
  if (ev.digest !== digest) return { ok: false, reason: "digest mismatch" };
  if (ev.id !== `evt-${digest.slice(7, 19)}`) return { ok: false, reason: "id mismatch" };
  const hex = ev.signatureHex ?? "";
  if (!/^[0-9a-f]{128}$/i.test(hex)) return { ok: false, reason: "malformed signature" };
  const sig = new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await globalThis.crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: owner.publicKeyXY[0], y: owner.publicKeyXY[1], ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  const valid = await globalThis.crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    sig,
    te4.encode(jcs({ ...unsigned, digest: ev.digest }))
  );
  return valid ? { ok: true } : { ok: false, reason: "invalid signature" };
}

// scripts/verdant-mcp-shim.ts
var DEFAULT_RELEASE_SOURCES = ["https://afflom.github.io/VerdantUI/"];
function log(msg) {
  process.stderr.write(`verdant-mcp-shim: ${msg}
`);
}
function ownerKeysFromEnv() {
  const raw = process.env.VERDANT_OWNER_KEYS;
  if (raw) return JSON.parse(raw);
  return DEFAULT_ANCHOR_IPNS_MAILBOXES.flatMap(
    (a) => a.owner && a.publicKeyXY ? [{ prismId: a.prismId, publicKeyXY: a.publicKeyXY }] : []
  );
}
function semverGt(a, b) {
  const pa = a.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}
async function resolveRelease(opts) {
  const f = opts.fetchImpl ?? fetch;
  const refusals = [];
  let best = null;
  for (const src of opts.sources) {
    try {
      const base = src.endsWith("/") ? src : `${src}/`;
      const bust = `?t=${Date.now()}`;
      const lb = await (await f(new URL(`live-bundle.json${bust}`, base))).json();
      const grant = await (await f(new URL(`${MCP_GRANT_PATH}${bust}`, base))).json();
      const digest = String(grant?.data?.proposalDigest ?? "");
      const parsed = parseReleaseDigest(digest);
      if (!parsed || !parsed.mcpSha256) throw new Error(`grant names no MCP runtime (${digest})`);
      if (parsed.version !== lb.version || parsed.mcpSha256 !== lb.mcp?.sha256) {
        throw new Error("live-bundle does not match the grant");
      }
      const verdict = await verifyOwnerGrant(grant, opts.owners, digest);
      if (!verdict.ok) throw new Error(verdict.reason);
      if (best && !semverGt(parsed.version, best.version)) continue;
      const path = join(opts.home, `runtime-${parsed.mcpSha256}.mjs`);
      if (!existsSync(path)) {
        const bytes = new Uint8Array(await (await f(new URL(MCP_BUNDLE_PATH, base))).arrayBuffer());
        if (await sha256Hex(bytes) !== parsed.mcpSha256) throw new Error("runtime bytes do not match the grant");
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
var McpSessionProxy = class {
  constructor(write, env, cwd) {
    this.write = write;
    this.env = env;
    this.cwd = cwd;
    this.child = null;
    this.initRequest = null;
    this.initialized = false;
    this.subscriptions = /* @__PURE__ */ new Map();
    this.inflight = /* @__PURE__ */ new Map();
    /** Client messages that arrive while a swap is replaying state; they go to the new runtime. */
    this.held = null;
    this.pendingSwap = null;
    this.replayWaiters = /* @__PURE__ */ new Map();
    this.current = null;
  }
  fromClient(msg) {
    if (msg.method === "initialize") this.initRequest = msg;
    if (msg.method === "notifications/initialized") this.initialized = true;
    if (msg.method === "resources/subscribe") {
      const uri = String(msg.params?.uri ?? "");
      if (uri) this.subscriptions.set(uri, msg);
    }
    if (msg.method === "resources/unsubscribe") {
      this.subscriptions.delete(String(msg.params?.uri ?? ""));
    }
    if (msg.id !== void 0 && typeof msg.method === "string") this.inflight.set(String(msg.id), msg);
    if (this.held) this.held.push(msg);
    else this.child?.stdin.write(`${JSON.stringify(msg)}
`);
  }
  fromChild(child, msg) {
    if (child !== this.child) return;
    if (msg.id !== void 0 && msg.method === void 0) {
      this.inflight.delete(String(msg.id));
      const result = msg.result;
      if (this.initRequest && msg.id === this.initRequest.id && result?.capabilities) {
        const caps = result.capabilities;
        caps.tools = { ...caps.tools ?? {}, listChanged: true };
      }
    }
    this.write(JSON.stringify(msg));
    if (this.pendingSwap && this.inflight.size === 0) void this.swapTo(this.pendingSwap);
  }
  launch(rt) {
    const child = spawn(process.execPath, [rt.path], { cwd: this.cwd, env: this.env, stdio: ["pipe", "pipe", "inherit"] });
    const rl = createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      try {
        const msg = JSON.parse(line);
        const waiter = msg.method === void 0 ? this.replayWaiters.get(String(msg.id)) : void 0;
        if (waiter) {
          this.replayWaiters.delete(String(msg.id));
          waiter(msg);
          return;
        }
        this.fromChild(child, msg);
      } catch {
      }
    });
    child.on("exit", (code) => {
      if (child === this.child && this.current) {
        log(`runtime ${this.current.version} exited (${code}); restarting it`);
        void this.swapTo(this.current, true);
      }
    });
    return child;
  }
  /** Sends one request to `child` and resolves with its response, which the client never sees. */
  replay(child, msg) {
    return new Promise((resolve) => {
      const id = String(msg.id);
      const timer = setTimeout(() => {
        this.replayWaiters.delete(id);
        resolve(null);
      }, 3e4);
      this.replayWaiters.set(id, (j) => {
        clearTimeout(timer);
        resolve(j);
      });
      child.stdin.write(`${JSON.stringify(msg)}
`);
    });
  }
  async start(rt) {
    this.current = rt;
    this.child = this.launch(rt);
  }
  /** Moves the session to `rt` between requests; the client keeps its session. */
  async swapTo(rt, restart = false) {
    if (!restart && this.inflight.size > 0) {
      this.pendingSwap = rt;
      return;
    }
    this.pendingSwap = null;
    const old = this.child;
    this.held = restart ? [...this.inflight.values()] : [];
    const next = this.launch(rt);
    if (this.initRequest) {
      await this.replay(next, { ...this.initRequest, id: "verdant-shim-init" });
      if (this.initialized) next.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}
`);
      let n = 0;
      for (const sub of this.subscriptions.values()) {
        await this.replay(next, { ...sub, id: `verdant-shim-sub-${n++}` });
      }
    }
    this.current = rt;
    this.child = next;
    const held = this.held;
    this.held = null;
    for (const m of held) next.stdin.write(`${JSON.stringify(m)}
`);
    if (old && old !== next) {
      old.removeAllListeners("exit");
      old.kill();
    }
    if (!restart && this.initialized) {
      this.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
      this.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/resources/list_changed" }));
    }
    log(`${restart ? "restarted" : "moved to"} ${rt.version} (${rt.sha256.slice(0, 12)}\u2026)`);
  }
};
async function main() {
  const home = process.env.VERDANT_SHIM_HOME || join(homedir(), ".verdant-mcp");
  mkdirSync(home, { recursive: true });
  const sources = (process.env.VERDANT_RELEASE_SOURCES || DEFAULT_RELEASE_SOURCES.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  const owners = ownerKeysFromEnv();
  const currentPath = join(home, "current.json");
  let current = existsSync(currentPath) ? JSON.parse(readFileSync(currentPath, "utf8")) : null;
  if (current && !existsSync(current.path)) current = null;
  const check = async () => {
    const { runtime, refusals } = await resolveRelease({ sources, owners, home });
    for (const r of refusals) log(`refused ${r}`);
    if (runtime && (!current || semverGt(runtime.version, current.version))) {
      writeFileSync(currentPath, `${JSON.stringify(runtime, null, 2)}
`);
      return runtime;
    }
    return null;
  };
  if (!current) current = await check();
  if (!current) {
    log("no owner-granted MCP runtime is reachable from any release source");
    process.exit(1);
  }
  const runtimeCwd = process.env.VERDANT_CWD || process.cwd();
  const proxy = new McpSessionProxy((line) => process.stdout.write(`${line}
`), process.env, runtimeCwd);
  await proxy.start(current);
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    try {
      proxy.fromClient(JSON.parse(line));
    } catch {
    }
  });
  rl.on("close", () => process.exit(0));
  const every = Number(process.env.VERDANT_UPDATE_MS || "600000");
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
export {
  DEFAULT_RELEASE_SOURCES,
  McpSessionProxy,
  ownerKeysFromEnv,
  resolveRelease
};
