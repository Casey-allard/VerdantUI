// CDP delivers regular PushEvents to a real scoped worker in an isolated Chromium profile.
// Only the cloud push service and preregistered room are substituted. Production verifies each message.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { createPrismIdentity } from '../src/engine/stitchKernelCustody';
import { canonicalJson, blake3Digest } from '../src/engine/studioGeneratorCatalog';
import {
  sealChatPayload,
  openChatPayload,
  type SealedChatEnvelopePayload,
} from '../src/engine/verdantEncryptedChat';
import {
  PushEngine,
  peerPushScope,
  sha256HexBytes,
  verifyDirectDeliveryReceipt,
  createSignedDirectDeliveryReceipt,
  type SignedDirectDeliveryReceipt,
} from '../src/engine/verdantPushClient';
import { verifyStitchThreadEvent, type StitchThread } from '../src/engine/verdantStitchSync';

async function until<T>(f: () => Promise<T | undefined | false>, why: string): Promise<T> {
  for (let i = 0; i < 160; i++) {
    const v = await f();
    if (v) return v;
    await delay(75);
  }
  throw new Error(why);
}
const chrome = process.env.VERDANT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const peer = await createPrismIdentity({ slug: 'sender', carrier: 'browser' });
const hpke = await crypto.subtle.generateKey('X25519', true, ['deriveBits']);
const peerX = (await crypto.subtle.exportKey('jwk', hpke.publicKey)).x!;
const signer = await crypto.subtle.importKey(
  'jwk',
  peer.privateKeyJwk!,
  { name: 'ECDSA', namedCurve: 'P-256' },
  false,
  ['sign'],
);
const fixture = await build({
  entryPoints: ['scripts/browser-push-inbox-window.tsx'],
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
});
const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const uaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
const auth = crypto.getRandomValues(new Uint8Array(16));
const reverse: SignedDirectDeliveryReceipt[] = [];
const worker = await readFile('public/push/sw.js');
let receiver: { prismId: string; hpke: string; publicKeyJwk: JsonWebKey; room: StitchThread } | undefined;
let outbound: SealedChatEnvelopePayload | undefined;
const http = createServer(async (req, res) => {
  const path = req.url;
  if (path === '/fixture/')
    return void res
      .setHeader('content-type', 'text/html')
      .end('<div id="root"></div><script src="app.js"></script>');
  if (path === '/fixture/app.js')
    return void res.setHeader('content-type', 'text/javascript').end(fixture.outputFiles[0].contents);
  if (path === '/fixture/push/sw.js')
    return void res.setHeader('content-type', 'text/javascript').end(worker);
  if (path === '/fixture/peer')
    return void res.end(
      JSON.stringify({
        prismId: peer.prismId,
        hpke: peerX,
        publicKeyJwk: peer.publicKeyJwk,
        keys: { p256dh: PushEngine.b64u(uaPub), auth: PushEngine.b64u(auth) },
      }),
    );
  if (path === '/fixture/reverse') {
    const chunks = [];
    for await (const b of req) chunks.push(b);
    try {
      const clear = await PushEngine.decryptPush(
        { sk: ua.privateKey, pk: uaPub },
        auth,
        new Uint8Array(Buffer.concat(chunks)),
      );
      const packet = JSON.parse(new TextDecoder().decode(clear));
      if (packet.schema === 'verdant/direct-receipt/1') reverse.push(packet);
      return void res.writeHead(201).end();
    } catch {
      return void res.writeHead(400).end();
    }
  }
  if (path === '/fixture/writer') {
    let s = '';
    for await (const b of req) s += b;
    outbound = JSON.parse(s).relayPayload.sealedChat;
    return void res.end('ok');
  }
  if (path === '/fixture/ready') {
    let s = '';
    for await (const b of req) s += b;
    receiver = JSON.parse(s);
    return void res.end('ok');
  }
  res.writeHead(404).end();
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + (http.address() as { port: number }).port;
const dir = await mkdtemp(join(tmpdir(), 'verdant-scope-push-'));
const proc = spawn(
  chrome,
  [
    '--headless',
    '--no-first-run',
    '--disable-background-networking',
    '--disable-extensions',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--user-data-dir=' + dir,
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    origin + '/fixture/',
  ],
  { stdio: 'ignore' },
);
let ws: WebSocket | undefined;
try {
  const port = await until(async () => {
    try {
      return (await readFile(join(dir, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
    } catch {
      return false;
    }
  }, 'DevToolsActivePort');
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  ws = new WebSocket(tabs.find((t: { type: string }) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise<void>((yes, no) => {
    ws!.onopen = () => yes();
    ws!.onerror = no;
  });
  let id = 0;
  const wait = new Map<number, { resolve: (arg: any) => void; reject: (reason: unknown) => void }>();
  const regs = new Map<string, string>();
  ws.onmessage = (e) => {
    const v = JSON.parse(String(e.data));
    if (v.method === 'ServiceWorker.workerRegistrationUpdated') {
      for (const r of v.params.registrations) if (!r.isDeleted) regs.set(r.scopeURL, r.registrationId);
    }
    const cb = wait.get(v.id);
    if (cb) {
      wait.delete(v.id);
      if (v.error) cb.reject(Error(JSON.stringify(v.error)));
      else cb.resolve(v.result);
    }
  };
  function cmd(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const n = ++id;
    return new Promise((resolve, reject) => {
      wait.set(n, { resolve, reject });
      ws!.send(JSON.stringify({ id: n, method, params }));
    });
  }
  async function evaluate(expression: string) {
    const res = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails)
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  }
  await cmd('ServiceWorker.enable');
  const r = await until(async () => receiver, 'browser identity/roster');
  const scope = new URL(peerPushScope(peer.prismId), origin + '/fixture/').href;
  const valid = await until(async () => regs.get(scope), 'scoped push worker');
  const wrong = await until(
    async () => regs.get(origin + '/fixture/push/wrong-scope/'),
    'wrong scope worker',
  );
  async function deliver(data: string, reg = valid) {
    await cmd('ServiceWorker.deliverPushMessage', { origin, registrationId: reg, data });
  }
  const te = new TextEncoder();
  const td = new TextDecoder();
  async function packet(body: string) {
    const unsigned = {
      schema: 'verdant/thread-event/1',
      threadId: r.room.id,
      kind: 'message',
      at: new Date().toISOString(),
      senderPrismId: peer.prismId,
      senderKind: 'agent',
      mlsEpoch: 1,
      body,
    };
    const digest = blake3Digest(canonicalJson(unsigned));
    const signatureHex = Buffer.from(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        signer,
        te.encode(canonicalJson({ ...unsigned, digest })),
      ),
    ).toString('hex');
    const event = {
      ...unsigned,
      id: 'evt-' + digest.slice(7, 19),
      digest,
      signatureHex,
      publicKeyJwk: peer.publicKeyJwk,
    };
    const inner = { type: 'verdant/thread-event/1', event };
    const sealedChat = await sealChatPayload({
      threadId: r.room.id,
      senderPrismId: peer.prismId,
      recipientHpkeKeys: { [r.prismId]: r.hpke, [peer.prismId]: peerX },
      innerPayload: inner,
    });
    const sealedEnvelope = { type: sealedChat.type, sealedChat };
    const wrapper = {
      schema: 'verdant/direct-push-block/1',
      threadId: r.room.id,
      eventId: blake3Digest(canonicalJson({ threadId: r.room.id, inner })),
      originalAudience: [r.prismId, peer.prismId],
      sealedEnvelope,
    };
    return { event, wrapper, bytes: te.encode(canonicalJson(wrapper)) };
  }
  const textExpr = (text: string) =>
    'Array.from(document.querySelectorAll("[data-testid=message-item-message]")).filter(e=>e.innerText.includes(' +
    JSON.stringify(text) +
    ')).length';
  const inline = await packet('Inline chat via active worker');
  assert(inline.bytes.length <= 3993);
  await deliver(td.decode(inline.bytes));
  await until(
    async () => (await evaluate(textExpr(inline.event.body))) === 1,
    'inline message in normal timeline',
  );
  await deliver(td.decode(inline.bytes));
  const forged = await packet('Invalid scope must stay absent');
  await deliver(td.decode(forged.bytes), wrong);
  const large = await packet('Recovered on reopen ' + 'z'.repeat(2400));
  assert(large.bytes.length > 3993);
  const chunks = [];
  for (let i = 0; i < large.bytes.length; i += 3900) chunks.push(large.bytes.slice(i, i + 3900));
  const cid = await PushEngine.cidOf(large.bytes);
  const manifest = {
    schema: 'verdant/file-manifest/1',
    label: 'direct-fixture',
    fileCid: cid,
    cid,
    sha256: await sha256HexBytes(large.bytes),
    size: large.bytes.length,
    chunks: await Promise.all(chunks.map((b) => PushEngine.cidOf(b))),
  };
  await cmd('Page.navigate', { url: 'about:blank' });
  await until(async () => (await evaluate('location.href')) === 'about:blank', 'window closes');
  await deliver(JSON.stringify(manifest));
  for (const chunk of [...chunks].reverse()) await deliver(td.decode(chunk));
  receiver = undefined;
  await cmd('Page.navigate', { url: origin + '/fixture/' });
  await until(async () => receiver, 'reopened app');
  await until(
    async () => (await evaluate(textExpr('Recovered on reopen'))) === 1,
    'manifest recovered without legacy poll',
  );
  assert.equal(await evaluate(textExpr(forged.event.body)), 0);
  assert.equal(await evaluate(textExpr(inline.event.body)), 1);
  const receipts = await until(async () => {
    const rows = await evaluate(
      `(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('verdant-browser-chat-push-v1');q.onsuccess=()=>r(q.result)});const tx=db.transaction('blocks');const arr=await new Promise(r=>{const q=tx.objectStore('blocks').index('state').getAll('admitted');q.onsuccess=()=>r(q.result)});db.close();return arr.map(x=>x.receipt)})()`,
    );
    return rows.length === 2 ? rows : false;
  }, 'durable receipts');
  for (const p of [inline, large]) {
    assert(
      (
        await verifyDirectDeliveryReceipt(
          receipts.find((v: { eventId: string }) => v.eventId === p.wrapper.eventId),
          {
            eventId: p.wrapper.eventId,
            threadId: r.room.id,
            recipientPrismId: r.prismId,
            expectedPublicKeyJwk: r.publicKeyJwk,
            originalAudience: p.wrapper.originalAudience,
            sealedHash: await sha256HexBytes(te.encode(canonicalJson(p.wrapper.sealedEnvelope))),
          },
        )
      ).ok,
    );
  }
  for (const receipt of receipts) {
    const ack = await until(
      async () => reverse.find((a) => a.eventId === receipt.eventId),
      'remote recipient got signed ACK',
    );
    assert.equal(ack.signatureHex, receipt.signatureHex);
  }
  const initial = reverse.find((x) => x.eventId === inline.wrapper.eventId)!;
  await deliver(td.decode(inline.bytes));
  await until(
    async () => reverse.filter((x) => x.eventId === initial.eventId).length >= 2,
    'duplicate retransmits stored signed ACK',
  );
  assert(
    reverse
      .filter((x) => x.eventId === initial.eventId)
      .every((x) => x.signatureHex === initial.signatureHex),
  );
  // The normal signed composer uses its normal durable outbox (with the deliberately offline peer).
  const message = 'Composer reply to received chat';
  await evaluate('document.querySelector("textarea").focus()');
  await cmd('Input.insertText', { text: message });
  await evaluate('document.querySelector("[data-testid=messaging-send-btn]").click()');
  const signed = await until(
    async () =>
      await evaluate(
        `window.__VERDANT_STITCH_CLIENT__.getSnapshot().eventsByThread[${JSON.stringify(r.room.id)}]?.find(e=>e.body===${JSON.stringify(message)})`,
      ),
    'signed composer reply',
  );
  assert(
    (
      await verifyStitchThreadEvent({
        event: signed,
        thread: r.room,
        pinnedKeys: new Map([[r.prismId, r.publicKeyJwk.x + '.' + r.publicKeyJwk.y]]),
        humanHandleAliases: new Map(),
      })
    ).ok,
  );
  const received = await openChatPayload<{ event: typeof signed }>({
    sealed: await until(async () => outbound, 'ciphertext from composer'),
    recipientPrismIds: [peer.prismId],
    hpkePrivateJwk: await crypto.subtle.exportKey('jwk', hpke.privateKey),
  });
  assert.equal(received?.event.id, signed.id);
  assert.equal(received?.event.signatureHex, signed.signatureHex);
  const returned = await createSignedDirectDeliveryReceipt({
    recipientIdentity: peer,
    eventId: signed.digest,
    threadId: r.room.id,
    sealedHash: await sha256HexBytes(
      te.encode(canonicalJson({ type: outbound!.type, sealedChat: outbound })),
    ),
  });
  await deliver(canonicalJson(returned));
  await until(
    async () =>
      await evaluate(
        `(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('verdant-browser-chat-push-v1');q.onsuccess=()=>r(q.result)});const tx=db.transaction('blocks');const count=await new Promise(r=>{const q=tx.objectStore('blocks').index('state').count('settled');q.onsuccess=()=>r(q.result)});db.close();return count===1})()`,
      ),
    'sender verified reverse ACK for composer ciphertext',
  );
  console.log(
    JSON.stringify({
      passed: true,
      chrome: (await cmd('Browser.getVersion')).product,
      inline: inline.event.id,
      large: large.event.id,
      chunks: chunks.length,
      worker: true,
      reopen: true,
      wrongScopeRejected: true,
      durableSignedReceipts: receipts.length,
      composerSigned: signed.id,
      secondReceiver: received?.event.id,
      browserSignedAcksVerifiedAtPeer: receipts.length,
      duplicateReturnedSameSignedAck: true,
      nativeFormatAckSettledByBrowser: true,
    }),
  );
} finally {
  ws?.close();
  const exit = new Promise((r) => proc.once('exit', r));
  if (proc.exitCode === null && proc.signalCode === null) {
    proc.kill();
    await exit;
  }
  http.closeAllConnections();
  await new Promise<void>((r) => http.close(() => r()));
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
