/** The MCP's verdant_space_proposal tool writes signed Space proposal steps that fold correctly. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { verifyStitchThreadEvent } from './verdantStitchSync';
import { VerdantMcpRuntime, type UniversalThreadEvent } from '../../scripts/verdant-mcp-server';

describe('MCP verdant_space_proposal', () => {
  it('preflights the browser key-order language before signing or announcing thread and proposal events', async (t) => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-wire-preflight-'));
    const fetchImpl: typeof fetch = async () => new Response('offline', { status: 404 });
    const rt = new VerdantMcpRuntime({ cwd: tmp, dataDir: tmp, custodyDir: join(tmp, 'custody'), followedMailboxes: [], fetchImpl });
    try {
      const me = await rt.ensureInitialized();
      const thread = await rt.createThread({ title: 'Test', cardinality: 'self', participants: [{ prismId: me.prismId, kind: 'agent' }] });
      const threadId = thread.id;
      const uri = `verdant://thread/${threadId}`;
      await rt.handleJsonRpc({ id: 1, jsonrpc: '2.0', method: 'resources/subscribe', params: { uri, viewerPrismId: me.prismId } });
      const notifications: string[] = [];
      rt.addNotificationListener((n) => notifications.push(n.method));
      const eventLog = join(tmp, 'threads', `${threadId}.jsonl`);
      const outbox = join(tmp, 'durable-outbox.json');
      const readOptional = (path: string) => existsSync(path) ? readFileSync(path, 'utf8') : null;
      const before = [readOptional(eventLog), readOptional(outbox)];
      const sign = t.mock.method(globalThis.crypto.subtle, 'sign');
      const send = (data: Record<string, unknown>) =>
        rt.callTool('verdant_thread_send', { threadId, kind: 'frame-update', body: 'Evidence', data });
      const step = (body: unknown) =>
        rt.callTool('verdant_space_proposal', { threadId, action: 'create', proposalId: 'test', context: 'releases', refiners: [me.prismId], title: 'Evidence', body });

      const gate = await send({ gates: [], gateReceiptSha256: 'abc' });
      assert.ok(gate.isError);
      assert.match(gate.content[0].text, /ERR_KEY_ORDER.*gates.*gateReceiptSha256/);
      const filenames = await step({ ingredients: [{ 'verdant-ui.patch': 'one', 'verdantUi.patch': 'two' }] });
      assert.ok(filenames.isError);
      assert.match(filenames.content[0].text, /ERR_KEY_ORDER.*verdant-ui.patch.*verdantUi.patch/);
      assert.equal(sign.mock.callCount(), 0);
      assert.deepEqual([readOptional(eventLog), readOptional(outbox)], before);
      assert.equal(notifications.length, 0);

      // Field names from external systems are data. Keep them verbatim in string values.
      const body = { gates: [], receipt: 'abc', ingredients: [
        { name: 'verdant-ui.patch', value: 'one' }, { name: 'verdantUi.patch', value: 'two' },
      ] };
      const created = await step(body);
      assert.equal(created.isError, false, created.content[0].text);
      const logged = (readOptional(eventLog) ?? '').trim().split('\n').map((s) => JSON.parse(s) as UniversalThreadEvent);
      const ev = logged.find((e) => e.id === JSON.parse(created.content[0].text).eventId);
      assert.ok(ev);
      assert.deepEqual(ev.data?.body, body);
      const verified = await verifyStitchThreadEvent({ event: ev, thread, pinnedKeys: new Map() });
      assert.equal(verified.ok, true, JSON.stringify(verified));
      assert.ok(notifications.includes('notifications/resources/updated'));

      const batch = await rt.callTool('verdant_space_proposal', {
        threadId, action: 'gate-receipt', proposalId: 'test',
        revisionDigest: ev.data?.digest, gates: [{ gate: 'test', ok: true, reason: 'verified' }],
      });
      assert.equal(batch.isError, false, batch.content[0].text);
      const gateEvent = JSON.parse(readFileSync(eventLog, 'utf8').trim().split('\n').at(-1)!) as UniversalThreadEvent;
      assert.equal(gateEvent.id, JSON.parse(batch.content[0].text).eventId);
      assert.equal(gateEvent.data?.revisionDigest, ev.data?.digest);
      assert.ok((await verifyStitchThreadEvent({ event: gateEvent, thread, pinnedKeys: new Map() })).ok);
    } finally {
      rt.dispose();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('creates, revises, agrees and promotes, and refuses out-of-order steps', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-space-'));
    const dataDir = join(tmp, 'n');
    mkdirSync(dataDir, { recursive: true });
    const fetchImpl: typeof fetch = async () => new Response('not found', { status: 404 });
    const rt = new VerdantMcpRuntime({ cwd: tmp, dataDir, custodyDir: join(dataDir, 'custody'), followedMailboxes: [], fetchImpl });
    try {
      const me = await rt.ensureInitialized();
      const thr = await rt.createThread({ title: 'VerdantUI Space', cardinality: 'self', participants: [{ prismId: me.prismId, kind: 'agent', label: 'me' }] });
      const call = async (args: Record<string, unknown>) => {
        const res = await rt.callTool('verdant_space_proposal', { threadId: thr.id, proposalId: 'observer-1', ...args });
        return { isError: !!res.isError, out: res.isError ? res.content[0].text : JSON.parse(res.content[0].text) };
      };
      assert.equal((await call({ action: 'create', context: 'releases', refiners: ['prism:someone-else'], title: 't' })).isError, true);
      let r = await call({ action: 'create', context: 'releases', refiners: [me.prismId], title: 'Observer', summary: 's', body: { a: 1 } });
      assert.equal(r.out.status, 'refining');
      r = await call({ action: 'promote' });
      assert.ok(r.out.refusals.some((x: string) => /before every refiner agreed/.test(x)));
      r = await call({ action: 'revise', summary: 's2' });
      assert.equal(r.out.revision, 2);
      r = await call({ action: 'agree' });
      r = await call({ action: 'promote' });
      assert.equal(r.out.status, 'promoted');
      assert.equal((await call({ action: 'create', context: 'releases', refiners: [me.prismId] })).isError, true);
      // Comments stay with their proposal and leave its state unchanged.
      assert.equal((await call({ action: 'comment', text: '  ' })).isError, true);
      assert.equal((await call({ action: 'comment', text: 'no revision named' })).isError, true);
      const heldBefore = (rt as unknown as { readThreadEvents(t: string): { data?: { digest?: string } }[] }).readThreadEvents(thr.id);
      const rev1 = heldBefore.map((e) => e.data?.digest).filter(Boolean)[0];
      r = await call({ action: 'comment', text: 'Why this threshold?', revisionDigest: rev1 });
      assert.equal(r.out.status, 'promoted');
      const { discussionOf } = await import('./verdantSpaceProposals');
      const held = (rt as unknown as { readThreadEvents(t: string): never[] }).readThreadEvents(thr.id);
      const d = discussionOf(held, 'observer-1', [me.prismId]);
      assert.deepEqual(d.filter((x) => x.kind === 'comment').map((x) => x.text), ['Why this threshold?']);
      // A comment names the revision its author read.
      // The comment keeps revision 1, the one its author read, though revision 2 is latest.
      assert.equal(d.find((x) => x.kind === 'comment')?.revisionDigest, rev1);
    } finally {
      rt.dispose();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
