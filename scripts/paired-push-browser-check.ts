import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import type { VerdantMcpRuntime } from './verdant-mcp-server';
import type { PrismInstanceIdentity } from '../src/engine/stitchKernelCustody';
import type { SignedHelperAuthorization } from '../src/engine/verdantHelperOnboarding';
import type { StitchThread } from '../src/engine/verdantStitchSync';

export async function checkBrowser(
  chrome: string,
  rt: VerdantMcpRuntime,
  fixture: {
    owner: PrismInstanceIdentity;
    hpke: JsonWebKey;
    grant: SignedHelperAuthorization;
    thread: StitchThread;
    port: string;
    guestProfile?: { prismId: string; hpkePublicKey: string };
  },
): Promise<{ inboundMs: number; outboundMs: number; generationMs: number; endToEndMs: number }> {
  const assets = await build({
    entryPoints: ['scripts/paired-push-test-window.tsx'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const root = '/' + randomUUID() + '/';
  const profile = mkdtempSync(join(tmpdir(), 'verdant-disposable-chrome-'));
  let fail!: (e: Error) => void;
  const failure = new Promise<never>((_, reject) => {
    fail = reject;
  });
  const web = createServer(async (req, res) => {
    const path = req.url;
    if (path === root)
      return void res
        .setHeader('Content-Type', 'text/html')
        .end(
          '<!doctype html><html><body><div id="root"></div><script src="app.js"></script></body></html>',
        );
    if (path === root + 'app.js')
      return void res.setHeader('Content-Type', 'text/javascript').end(assets.outputFiles[0]!.contents);
    if (path === root + 'pair.json')
      return void res.setHeader('Content-Type', 'application/json').end(JSON.stringify(fixture));
    if (path === root + 'failure') {
      const parts = [];
      for await (const c of req) parts.push(c);
      fail(new Error(Buffer.concat(parts).toString().slice(0, 400)));
      res.end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r));
  const addr = web.address();
  assert(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  await rt.stopPairedChatPush();
  await rt.startPairedChatPush(fixture.thread.id, fixture.port, origin, fixture.guestProfile ? [fixture.guestProfile.prismId] : []);
  const uri = 'verdant://thread/' + fixture.thread.id;
  let inboundMs = 0,
    replyStart = 0,
    lastReplyId = '';
  let signedAt = 0,
    generationMs = 0;
  const awaiting = new Set<string>();
  let resolveVisible!: () => void;
  const visible = new Promise<void>((r) => {
    resolveVisible = r;
  });
  const off = rt.addNotificationListener((n) => {
    if (n.method !== 'notifications/resources/updated' || n.params?.uri !== uri) return;
    const meta = n.params._meta as {
      delivery?: string;
      eventId?: string;
      senderPrismId?: string;
      at?: string;
    };
    if (meta.delivery === 'displayed' && meta.eventId) {
      awaiting.add(meta.eventId);
      if (meta.eventId === lastReplyId) resolveVisible();
      return;
    }
    if (!replyStart && meta.eventId && !meta.delivery) {
      void (async () => {
        const read = await rt.handleJsonRpc({
          id: 5,
          method: 'resources/read',
          params: { uri, viewerPrismId: fixture.grant.helperPrismId },
        });
        const contents = (read!.result as { contents: { text: string }[] }).contents;
        const event = JSON.parse(contents[0]!.text).events.find(
          (e: { id: string; body: string }) =>
            e.id === meta.eventId && e.body === 'fixture from Chromium',
        );
        if (!event || signedAt) return;
        signedAt = Date.parse(event.at);
        inboundMs = Date.now() - signedAt;
        let body = 'fixture reply rendered in Chromium';
        if (process.env.VERDANT_TEST_REPLY_EXEC) {
          const start = performance.now();
          const answer = await promisify(execFile)(
            process.env.VERDANT_TEST_REPLY_EXEC,
            ['Disposable chat timing test. Answer with a short greeting.'],
            { timeout: 60000, maxBuffer: 65536 },
          );
          body = answer.stdout.trim();
          assert(body);
          generationMs = performance.now() - start;
        }
        replyStart = performance.now();
        const sent = await rt.callTool('verdant_thread_send', {
          threadId: fixture.thread.id,
          kind: 'message',
          body,
          data: { replyToEventId: event.id },
        });
        assert(!sent.isError);
        lastReplyId = JSON.parse(sent.content[0]!.text).event.id;
        if (awaiting.has(lastReplyId)) resolveVisible();
      })().catch(fail);
    }
  });
  const browser = spawn(
    chrome,
    [
      '--headless',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--user-data-dir=' + profile,
      '--window-size=1200,900',
      origin + root,
    ],
    { stdio: 'ignore' },
  );
  browser.once('error', fail);
  const timer = setTimeout(
    () => fail(new Error('Visible signed receipt did not arrive')),
    process.env.VERDANT_TEST_REPLY_EXEC ? 75000 : 20000,
  );
  try {
    await Promise.race([visible, failure]);
    return {
      inboundMs,
      outboundMs: performance.now() - replyStart,
      generationMs,
      endToEndMs: Date.now() - signedAt,
    };
  } finally {
    clearTimeout(timer);
    off();
    const ended = new Promise<void>((r) => {
      if (browser.exitCode !== null || browser.signalCode !== null) r();
      else browser.once('exit', () => r());
    });
    browser.kill('SIGTERM');
    await ended;
    web.closeAllConnections();
    await new Promise<void>((r) => web.close(() => r()));
    rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}
