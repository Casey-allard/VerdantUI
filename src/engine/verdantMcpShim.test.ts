import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { blake3 as studioBlake3, jcs as studioJcs } from '../generated/studio/history-envelope.mjs';
import { McpSessionProxy, resolveRelease } from '../../scripts/verdant-mcp-shim';
import { verifyStagedMcpRelease } from '../../scripts/mirror-publish';
import { readRoomHostRelease } from '../../scripts/verdant-room-chat-launcher';
import { setTimeout as delay } from 'node:timers/promises';
import { buildMcpBundle, buildRoomChatLauncher, ROOM_CHAT_LAUNCHER_PATH } from '../../scripts/build-mcp-bundle';
import {
  MCP_BUNDLE_PATH,
  MCP_GRANT_PATH,
  sha256Hex,
  uiReleaseDigestOf,
  verifyOwnerGrant,
  type GrantEvent,
  type OwnerKey,
} from '../../scripts/verdant-mcp-release';

const te = new TextEncoder();

async function signGrant(
  keys: CryptoKeyPair,
  prismId: string,
  proposalDigest: string,
  decision = 'grant',
): Promise<GrantEvent> {
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const unsigned = {
    schema: 'verdant/thread-event/1' as const,
    threadId: 'thr-test',
    kind: 'approval',
    at: '2026-11-30T15:00:00.000Z',
    senderPrismId: prismId,
    senderKind: 'human',
    mlsEpoch: 1,
    body: 'Approved',
    data: { proposalDigest, decision },
  };
  const digest = `blake3:${studioBlake3(te.encode(studioJcs(unsigned)))}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keys.privateKey,
      te.encode(studioJcs({ ...unsigned, digest })),
    ),
  );
  return {
    ...unsigned,
    id: `evt-${digest.slice(7, 19)}`,
    digest,
    signatureHex: Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join(''),
    publicKeyJwk: { x: jwk.x, y: jwk.y },
  };
}

/** A minimal MCP stdio runtime: answers initialize and tools/list with its own version. */
function stubRuntime(version: string): Uint8Array {
  return te.encode(`import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === 'initialize'
    ? { protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'stub', version: '${version}' } }
    : { tools: [{ name: 'tool_${version.replace(/\./g, '_')}' }] };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});
`);
}

async function release(
  keys: CryptoKeyPair,
  owner: OwnerKey,
  version: string,
  bytes: Uint8Array,
): Promise<Map<string, Uint8Array>> {
  const sha = await sha256Hex(bytes);
  const digest = uiReleaseDigestOf(version, 'a'.repeat(40), sha);
  const grant = await signGrant(keys, owner.prismId ?? "prism:test-steward", digest);
  return new Map<string, Uint8Array>([
    ['live-bundle.json', te.encode(JSON.stringify({ version, mcp: { path: `./${MCP_BUNDLE_PATH}`, sha256: sha } }))],
    [MCP_GRANT_PATH, te.encode(JSON.stringify(grant))],
    [MCP_BUNDLE_PATH, bytes],
  ]);
}

function fetchFrom(files: () => Map<string, Uint8Array>): typeof fetch {
  return (async (input: URL | string) => {
    const path = new URL(String(input)).pathname.replace(/^\/rel\//, '');
    const body = files().get(path);
    return body ? new Response(body.slice(), { status: 200 }) : new Response('nf', { status: 404 });
  }) as typeof fetch;
}

describe('verdant-mcp shim', () => {
  it('prevents staging a mirror a fresh shim cannot install, and binds the exact approved commit', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'verdant-mirror-'));
    try {
      mkdirSync(join(dist, 'mcp'));
      const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
      const owner: OwnerKey = { publicKeyXY: [jwk.x!, jwk.y!] };
      const version = '0.18.31';
      const commit = 'a'.repeat(40);
      const files = await release(keys, owner, version, stubRuntime(version));
      for (const [name, data] of files) writeFileSync(join(dist, name), data);
      const grant = files.get(MCP_GRANT_PATH)!;
      const check = (candidate = grant) => verifyStagedMcpRelease(dist, candidate, version, commit, [owner]);
      await check();
      const spaceSignature = { schema: 'verdant/thread-event/1', kind: 'frame-update', data: {
        schema: 'verdant-ui/space-proposal-signature/1', revisionDigest: 'blake3:revision',
      } };
      await assert.rejects(check(te.encode(JSON.stringify(spaceSignature))), /grant names no MCP runtime/);
      await assert.rejects(verifyStagedMcpRelease(dist, grant, version, commit, []), /release steward key/);
      await assert.rejects(verifyStagedMcpRelease(dist, grant, version, 'b'.repeat(40), [owner]), /ERR_GRANT_MISMATCH/);
      const altered = JSON.parse(new TextDecoder().decode(grant));
      altered.signatureHex = '0'.repeat(128);
      await assert.rejects(check(te.encode(JSON.stringify(altered))), /invalid signature/);
      writeFileSync(join(dist, MCP_BUNDLE_PATH), stubRuntime('unexpected'));
      await assert.rejects(check(), /runtime bytes do not match/);
      assert.deepEqual(readFileSync(join(dist, MCP_GRANT_PATH)), Buffer.from(grant));
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('runs only a runtime whose sha256 the pinned owner granted', async () => {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
    const owner: OwnerKey = { prismId: 'prism:owner-test', publicKeyXY: [jwk.x!, jwk.y!] };
    const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const home = mkdtempSync(join(tmpdir(), 'shim-'));
    try {
      const good = await release(keys, owner, '0.18.0', stubRuntime('0.18.0'));
      const ok = await resolveRelease({ sources: ['https://peer.test/rel/'], owners: [owner], home, fetchImpl: fetchFrom(() => good) });
      assert.equal(ok.runtime?.version, '0.18.0');

      // Same release signed by a key that is not the owner's: refused.
      const forged = await release(other, owner, '0.18.1', stubRuntime('0.18.1'));
      const r1 = await resolveRelease({ sources: ['https://peer.test/rel/'], owners: [owner], home, fetchImpl: fetchFrom(() => forged) });
      assert.equal(r1.runtime, null);
      assert.match(r1.refusals[0], /did not sign with a release steward key/);

      // Granted release whose runtime bytes were swapped in transit: refused.
      const swapped = new Map(good);
      swapped.set(MCP_BUNDLE_PATH, stubRuntime('evil'));
      const home2 = mkdtempSync(join(tmpdir(), 'shim-'));
      const r2 = await resolveRelease({ sources: ['https://peer.test/rel/'], owners: [owner], home: home2, fetchImpl: fetchFrom(() => swapped) });
      rmSync(home2, { recursive: true, force: true });
      assert.equal(r2.runtime, null);
      assert.match(r2.refusals[0], /do not match the grant/);

      // A decline never authorizes.
      const declined = await signGrant(keys, owner.prismId ?? "prism:test-steward", 'verdantui-v0.18.0@' + 'a'.repeat(40), 'decline');
      assert.equal((await verifyOwnerGrant(declined, [owner], declined.data!.proposalDigest as string)).ok, false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('moves a live session to a new runtime and tells the client its tools changed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shim-rt-'));
    const lines: Record<string, unknown>[] = [];
    let proxy: McpSessionProxy | undefined;
    try {
      const v1 = join(dir, 'v1.mjs');
      const v2 = join(dir, 'v2.mjs');
      writeFileSync(v1, stubRuntime('1.0.0'));
      writeFileSync(v2, stubRuntime('2.0.0'));
      // The runtime children must not inherit the test runner's child-process context.
      const { NODE_TEST_CONTEXT: _ctx, ...env } = process.env;
      proxy = new McpSessionProxy((l) => lines.push(JSON.parse(l)), env, dir);
      await proxy.start({ version: '1.0.0', digest: 'd1', sha256: '1'.repeat(64), path: v1 });
      const waitFor = async (pred: (m: Record<string, unknown>) => boolean) => {
        for (let i = 0; i < 200 && !lines.some(pred); i++) await new Promise((r) => setTimeout(r, 25));
        return lines.find(pred);
      };
      proxy.fromClient({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
      const init = await waitFor((m) => m.id === 1);
      assert.equal(((init!.result as { capabilities: { tools: { listChanged: boolean } } }).capabilities.tools.listChanged), true);
      proxy.fromClient({ jsonrpc: '2.0', method: 'notifications/initialized' });
      proxy.fromClient({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const l1 = await waitFor((m) => m.id === 2);
      assert.equal((l1!.result as { tools: { name: string }[] }).tools[0].name, 'tool_1_0_0');

      await proxy.swapTo({ version: '2.0.0', digest: 'd2', sha256: '2'.repeat(64), path: v2 });
      assert.ok(lines.some((m) => m.method === 'notifications/tools/list_changed'));
      assert.equal(lines.filter((m) => m.id === 'verdant-shim-init').length, 0);
      proxy.fromClient({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
      const l2 = await waitFor((m) => m.id === 3);
      assert.equal((l2!.result as { tools: { name: string }[] }).tools[0].name, 'tool_2_0_0');

      // A request that arrives while the swap is replaying state is answered once, by the new runtime.
      const v3 = join(dir, 'v3.mjs');
      writeFileSync(v3, stubRuntime('3.0.0'));
      const swapping = proxy.swapTo({ version: '3.0.0', digest: 'd3', sha256: '3'.repeat(64), path: v3 });
      proxy.fromClient({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
      await swapping;
      const l3 = await waitFor((m) => m.id === 4);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(lines.filter((m) => m.id === 4).length, 1);
      assert.equal((l3!.result as { tools: { name: string }[] }).tools[0].name, 'tool_3_0_0');
    } finally {
      // A failed assertion must not leave the runtime child holding the test runner open.
      const child = (proxy as unknown as { child: { removeAllListeners(e: string): void; kill(): void } | null } | undefined)?.child;
      child?.removeAllListeners('exit');
      child?.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the built runtime answers initialize when run from the cache name the shim gives it', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'shim-dist-'));
    const data = mkdtempSync(join(tmpdir(), 'shim-data-'));
    try {
      writeFileSync(join(dist, 'live-bundle.json'), '{}');
      const { runtime } = await buildMcpBundle(process.cwd(), dist);
      const cached = join(dist, `runtime-${runtime.sha256}.mjs`);
      renameSync(join(dist, MCP_BUNDLE_PATH), cached);
      assert.equal(await sha256Hex(readFileSync(cached)), runtime.sha256);
      const { NODE_TEST_CONTEXT: _ctx, ...env } = process.env;
      const child = spawn(process.execPath, [cached], {
        cwd: dist,
        env: { ...env, VERDANT_DATA_DIR: data, VERDANT_MCP_POLL_MS: '3600000' },
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const reply = await new Promise<Record<string, unknown> | null>((resolve) => {
        let buf = '';
        const timer = setTimeout(() => resolve(null), 20_000);
        child.stdout.on('data', (d: Buffer) => {
          buf += d.toString();
          for (const line of buf.split('\n').slice(0, -1)) {
            const m = JSON.parse(line) as Record<string, unknown>;
            if (m.id === 1) {
              clearTimeout(timer);
              resolve(m);
            }
          }
          buf = buf.slice(buf.lastIndexOf('\n') + 1);
        });
        child.on('exit', () => {
          clearTimeout(timer);
          resolve(null);
        });
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } })}\n`,
        );
      });
      child.kill();
      assert.ok(reply, 'runtime exited or stayed silent instead of answering initialize');
      assert.equal((reply!.result as { serverInfo: { name: string } }).serverInfo.name, 'verdant-mcp');
    } finally {
      rmSync(dist, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
    }
  });
});

it('activates room chat only for an exact owner-granted cached runtime and replaces it when the shim selects the next release', async t => {
  const home = mkdtempSync(join(tmpdir(), 'room-launcher-test-'));
  const keys = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'}, true, ['sign','verify']);
  const jwk = await crypto.subtle.exportKey('jwk',keys.publicKey);
  const owners: OwnerKey[] = [{publicKeyXY:[jwk.x!,jwk.y!]}];
  const config = join(home,'room.json'), output = join(home,'started');
  writeFileSync(config,'{}');
  async function stage(version: string) {
    const bytes = te.encode(`import {appendFileSync} from 'node:fs';appendFileSync(${JSON.stringify(output)},JSON.stringify([${JSON.stringify(version)},...process.argv.slice(2)])+'\\n');setInterval(()=>{},60000);`);
    const sha = await sha256Hex(bytes);
    const digest = uiReleaseDigestOf(version,'a'.repeat(40),sha);
    const grant = await signGrant(keys,'fixture',digest);
    const path = join(home,'runtime-'+sha+'.mjs');
    writeFileSync(path,bytes);
    const next = join(home,'next.json');
    writeFileSync(next,JSON.stringify({digest,sha256:sha,version,path:'/ignore/untrusted/pointer/path'}));
    renameSync(next,join(home,'current.json'));
    return {bytes,sha,digest,grant,path};
  }
  const opts = {home,owners,sources:['https://example.invalid/rel/']};
  await stage('0.18.32');
  assert.equal(await readRoomHostRelease({...opts,fetchImpl:()=>{throw Error('disabled')}}),null);
  const first = await stage('0.18.33');
  const declined = await signGrant(keys,'fixture',first.digest,'decline');
  await assert.rejects(readRoomHostRelease({...opts,fetchImpl:async()=>Response.json(declined)}),/unavailable/);
  assert.equal((await readRoomHostRelease({...opts,fetchImpl:async()=>Response.json(first.grant)}))?.sha256,first.sha);
  assert.equal((await readRoomHostRelease({...opts,fetchImpl:()=>{throw Error('offline')}}))?.sha256,first.sha);
  mkdirSync(join(home,'mcp'),{recursive:true});
  await buildRoomChatLauncher(process.cwd(), home);
  let releaseResponse: ServerResponse | undefined;
  const grantSource = createServer((_request,response) => { releaseResponse = response; });
  await new Promise<void>(ready => grantSource.listen(0, '127.0.0.1', ready));
  const sourceUrl = 'http://127.0.0.1:'+(grantSource.address() as AddressInfo).port+'/';
  t.after(() => { grantSource.closeAllConnections(); grantSource.close(); });
  const child = spawn(process.execPath,[join(home,ROOM_CHAT_LAUNCHER_PATH),config],{
    cwd:home,stdio:['ignore','ignore','pipe'],
    env:{...process.env,VERDANT_CWD:home,VERDANT_SHIM_HOME:home,VERDANT_OWNER_KEYS:JSON.stringify(owners),VERDANT_RELEASE_SOURCES:sourceUrl},
  });
  let errors = ''; child.stderr.on('data', data => {errors += data;});
  const close = new Promise<void>(done=>child.once('close',()=>done()));
  t.after(async()=>{child.kill();await close;rmSync(home,{recursive:true,force:true});});
  const calls=()=>existsSync(output)?readFileSync(output,'utf8').trim().split('\n').map(l=>JSON.parse(l)):[];
  async function wait(check:()=>boolean) { for(let i=0;i<200 && !check();i++) await delay(10); assert.ok(check(), errors); }
  await wait(()=>calls().length===1);
  assert.deepEqual(calls(),[['0.18.33','--room-chat',config]]);
  // The selected pointer is visible before the release origin returns its grant.
  const second=await stage('0.18.34');
  await wait(() => releaseResponse !== undefined);
  mkdirSync(join(home,'room-chat-grants'),{recursive:true});
  writeFileSync(join(home,'room-chat-grants',second.sha+'.json'),JSON.stringify(second.grant));
  writeFileSync(second.path,'throw Error("tampered");');
  const head=readFileSync(join(home,'current.json'));
  const notify=()=>{writeFileSync(join(home,'next.json'),head);renameSync(join(home,'next.json'),join(home,'current.json'));};
  notify();
  releaseResponse!.writeHead(404).end();
  await wait(() => errors.includes('grant matching'));
  await assert.rejects(readRoomHostRelease({...opts,fetchImpl:()=>{throw Error('offline')}}),/hash/);
  await wait(()=>errors.includes('hash'));
  assert.equal(calls().length,1);
  writeFileSync(second.path,second.bytes);notify();
  await wait(()=>calls().length===2);
  assert.deepEqual(calls()[1],['0.18.34','--room-chat',config]);
});
