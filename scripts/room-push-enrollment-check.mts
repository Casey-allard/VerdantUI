import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';

async function until<T>(f: () => Promise<T | false>, why: string) {
  for (let i = 0; i < 140; i++) {
    const value = await f();
    if (value) return value;
    await delay(75);
  }
  throw Error(why);
}
const js = (
  await build({
    entryPoints: ['scripts/room-push-enrollment-window.tsx'],
    bundle: true,
    format: 'iife',
    jsx: 'automatic',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
).outputFiles[0].contents;
const sw = await readFile('public/push/sw.js');
const server = createServer((req, res) => {
  if (req.url === '/fixture/')
    return void res
      .setHeader('content-type', 'text/html')
      .end('<div id="root"></div><script src="app.js"></script>');
  if (req.url === '/fixture/app.js')
    return void res.setHeader('content-type', 'application/javascript').end(js);
  if (req.url === '/fixture/push/sw.js')
    return void res.setHeader('content-type', 'application/javascript').end(sw);
  res.writeHead(404).end();
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
const dir = await mkdtemp(join(tmpdir(), 'verdant-group-push-'));
const chrome = spawn(
  process.env.VERDANT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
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
const exited = new Promise<void>((r) => chrome.once('exit', () => r()));
let ws: WebSocket | undefined;
try {
  const port = await until(async () => {
    try {
      return (await readFile(join(dir, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
    } catch {
      return false;
    }
  }, 'Isolated Chrome did not start');
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  ws = new WebSocket(tabs.find((t: { type: string }) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise<void>((r, j) => {
    ws!.onopen = () => r();
    ws!.onerror = j;
  });
  let seq = 0;
  const pending = new Map<number, (response: any) => void>();
  const registrations = new Map<string, string>();
  ws.onmessage = (e) => {
    const response = JSON.parse(String(e.data));
    if (response.method === 'ServiceWorker.workerRegistrationUpdated')
      for (const r of response.params.registrations) {
        if (r.isDeleted) registrations.delete(r.scopeURL);
        else registrations.set(r.scopeURL, r.registrationId);
      }
    if (pending.has(response.id)) {
      pending.get(response.id)!(response);
      pending.delete(response.id);
    }
  };
  const cmd = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, (r) => (r.error ? reject(Error(r.error.message)) : resolve(r.result)));
      ws!.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression: string) => {
    const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const click = async (label: string) => {
    const result = await evaluate(
      '(()=>{const b=Array.from(document.querySelectorAll("button")).find(b=>(b.ariaLabel||b.innerText)===' +
        JSON.stringify(label) +
        '); if(!b||b.disabled)return false;b.click();return true;})()',
    );
    assert.ok(result, 'Available control: ' + label);
  };
  const ready = () =>
    until(async () => {
      const err = await evaluate('document.body?.innerText || ""');
      if (err.startsWith('Fixture error:')) throw Error(err);
      return await evaluate(
        '!!window.enrollmentFixture && Array.from(document.querySelectorAll("button")).some(b => b.ariaLabel === "Room push delivery")',
      );
    }, 'Room header did not appear');
  const report = () => evaluate('window.enrollmentFixture.report()');
  const waitState = async (f: (s: any) => boolean, why: string) => {
    let state;
    try {
      return await until(async () => {
        state = await report();
        return f(state) && state;
      }, why);
    } catch {
      throw Error(why + ': ' + JSON.stringify(state) + ' ' + (await evaluate('document.body.innerText')));
    }
  };
  await cmd('ServiceWorker.enable');
  await ready();
  await cmd('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'denied', origin });
  await click('Room push delivery');
  await click('Enable room push');
  await until(
    async () => (await evaluate('document.body.innerText')).includes('Allow notifications'),
    'Permission refusal missing',
  );
  assert.equal((await report()).validWorkers, 0);
  await cmd('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'granted', origin });
  await click('Enable room push');
  const initial = await waitState(
    (s) => s.offers === 2 && s.validWorkers === 2 && s.writes >= 2,
    'Two scoped signed offers',
  );
  assert.equal(initial.senderKeysPublishedInClear, false);
  assert.doesNotMatch(await evaluate('document.body.innerText'), /Room push enrollment|Fixture room push/);
  await evaluate('window.enrollmentFixture.reply()');
  await waitState(
    (s) => s.peers.filter((p: string) => p.startsWith('Peer route received')).length === 2,
    'Two genuine reciprocal member routes',
  );
  const sample = await evaluate('window.enrollmentFixture.freshPacket()');
  const registrationId = await until(
    async () => registrations.get(sample.scope) ?? false,
    'Authenticated sender worker',
  );
  await cmd('ServiceWorker.deliverPushMessage', { origin, registrationId, data: sample.data });
  await until(
    async () =>
      await evaluate(
        'Array.from(document.querySelectorAll("[data-testid=message-item-message]")).some(el=>el.innerText.includes(' +
          JSON.stringify(sample.body) +
          '))',
      ),
    'Fresh signed member message in live timeline',
  );
  await cmd('Page.reload');
  await ready();
  await waitState(
    (s) =>
      s.enabled &&
      s.validWorkers === 2 &&
      s.offers === 2 &&
      s.peers.filter((p: string) => p.startsWith('Peer route received')).length === 2,
    'Enrollment after real navigation',
  );
  await click('Room push delivery');
  await click('Turn off');
  await waitState(
    (s) => !s.enabled && s.validWorkers === 0,
    'Explicit disable and removal of room subscriptions',
  );
  console.log(
    JSON.stringify({
      chrome: 'disposable profile',
      provider: 'simulated browser push-service issuance',
      denialPreventedEnrollment: true,
      authenticatedPeers: 2,
      activatedWorkerScopes: 2,
      roomWriterEncrypted: true,
      freshSignedReplyInExistingTimeline: true,
      reloadRetainedPeerOffers: true,
      disableUnsubscribed: true,
    }),
  );
} finally {
  ws?.close();
  chrome.kill('SIGTERM');
  await Promise.race([exited, delay(2000)]);
  server.closeAllConnections();
  server.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
