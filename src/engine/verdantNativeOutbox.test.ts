import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { NativeOutbox } from '../../scripts/verdant-native-outbox';
import {
  VerdantMcpRuntime,
  type McpDurableOutboxEntry,
  type UniversalThreadEvent,
} from '../../scripts/verdant-mcp-server';
import { verifyStitchEventSignature } from './verdantStitchSync';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';

const offline: typeof fetch = async () => new Response('isolated fixture', { status: 503 });
function runtime(directory: string) {
  return new VerdantMcpRuntime({
    cwd: directory,
    dataDir: directory,
    custodyDir: join(directory, 'custody'),
    followedMailboxes: [],
    fetchImpl: offline,
  });
}
function isolated(name: string) {
  return mkdtempSync(join(tmpdir(), 'verdant-native-outbox-' + name + '-'));
}
function messages(rt: VerdantMcpRuntime) {
  return rt
    .getOutboxEntries()
    .filter((row) => (row.inner.event as UniversalThreadEvent | undefined)?.kind === 'message');
}

const workerArg = process.argv.indexOf('--native-outbox-worker');
if (workerArg !== -1) {
  const [directory, room, mode, label] = process.argv.slice(workerArg + 1);
  const rt = runtime(directory);
  const queue = new NativeOutbox(directory);
  const main = async () => {
    await rt.ensureInitialized();
    const stale = mode === 'update' ? messages(rt)[0] : undefined;
    process.send!('ready');
    await new Promise<void>((resolve) => process.once('message', () => resolve()));
    if (mode === 'update') {
      assert.ok(stale);
      rt.recordRecipientReceipt({
        idempotencyKeyOrOutboxId: stale.outboxId,
        recipientPrismId: label,
        via: 'fixture-receipt',
        at: label,
      });
      queue.putEntry({ ...stale, publicationState: 'committed', committedSeq: 73 });
    } else {
      if (mode === 'crash') {
        // Terminate after the normal transaction commits but before the first local append.
        Object.assign(rt, {
          archiveQueuedEvent() {
            process.exit(73);
          },
        });
      }
      await rt.sendThreadEvent({ threadId: room, kind: 'message', body: label });
    }
    rt.dispose();
  };
  main()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
} else {
  function startWorker(dir: string, room: string, mode: string, label: string) {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env))
      if (key.startsWith('VERDANT_') || key === 'NODE_TEST_CONTEXT') delete env[key];
    const child = fork(fileURLToPath(import.meta.url), ['--native-outbox-worker', dir, room, mode, label], {
      env,
      execArgv: ['--import', 'tsx'],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    const exit = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
    const ready = Promise.race([
      new Promise<void>((resolve) => child.once('message', () => resolve())),
      exit.then((code) => {
        throw Error('Worker exited before barrier ' + code);
      }),
    ]);
    return { ready, exit, go: () => child.send('go') };
  }
  async function setup(dir: string) {
    const rt = runtime(dir);
    const room = await rt.createThread({
      title: 'Fixture',
      cardinality: 'multi-party',
      participants: [
        { prismId: 'prism:fixture-a', kind: 'human' },
        { prismId: 'prism:fixture-b', kind: 'agent' },
      ],
    });
    return { rt, room };
  }
  test('two native processes preserve distinct signed sends and independent receipts across a restart', async () => {
    const dir = isolated('parallel');
    try {
      const { rt, room } = await setup(dir);
      const a = startWorker(dir, room.id, 'send', 'A'),
        b = startWorker(dir, room.id, 'send', 'B');
      await Promise.all([a.ready, b.ready]);
      a.go();
      b.go();
      assert.deepEqual(await Promise.all([a.exit, b.exit]), [0, 0]);
      const rows = messages(rt);
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map((r) => (r.inner.event as UniversalThreadEvent).body).sort(), ['A', 'B']);
      for (const r of rows) {
        assert.ok((await verifyStitchEventSignature(r.inner.event as UniversalThreadEvent)).ok);
        assert.equal(blake3Digest(canonicalJson({ threadId: r.threadId, inner: r.inner })), r.idempotencyKey);
      }
      const primed = new NativeOutbox(dir);
      primed.putEntry({ ...rows[0], sealedChat: { fixture: 'already-sealed' }, waitingForKeys: [] });
      const c = startWorker(dir, room.id, 'update', 'prism:fixture-a'),
        d = startWorker(dir, room.id, 'update', 'prism:fixture-b');
      await Promise.all([c.ready, d.ready]);
      c.go();
      d.go();
      assert.deepEqual(await Promise.all([c.exit, d.exit]), [0, 0]);
      // Both started from the same pending row. The last stale write cannot undo completion.
      const restarted = runtime(dir);
      const remaining = messages(restarted);
      assert.equal(remaining.length, 1);
      const completed = rows.find((e) => e.idempotencyKey !== remaining[0].idempotencyKey)!;
      const store = new NativeOutbox(dir);
      assert.equal(store.putEntry(completed), null);
      const db = new (await import('node:sqlite')).DatabaseSync(join(dir, 'native-outbox.sqlite'), {
        readOnly: true,
      });
      try {
        const done = JSON.parse(
          String(
            db.prepare('SELECT record FROM outbox WHERE id=? AND retired=1').get(completed.idempotencyKey)?.record,
          ),
        ) as McpDurableOutboxEntry;
        assert.equal(done.committedSeq, 73);
        assert.deepEqual(Object.keys(done.receipts).sort(), ['prism:fixture-a', 'prism:fixture-b']);
        assert.equal(
          (done.inner.event as UniversalThreadEvent).signatureHex,
          (completed.inner.event as UniversalThreadEvent).signatureHex,
        );
      } finally {
        db.close();
      }
      restarted.dispose();
      rt.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('an abrupt exit before room history append recovers the identical signature and original audience once', async () => {
    const dir = isolated('crash');
    try {
      const { rt, room } = await setup(dir);
      const c = startWorker(dir, room.id, 'crash', 'recover-me');
      await c.ready;
      c.go();
      assert.equal(await c.exit, 73);
      const [intent] = messages(rt);
      assert.ok(intent);
      const event = intent.inner.event as UniversalThreadEvent;
      assert.ok((await verifyStitchEventSignature(event)).ok);
      const archive = join(dir, 'threads', room.id + '.jsonl');
      // Simulate an interrupted filesystem write using an exact prefix of this signed event.
      const { appendFileSync } = await import('node:fs');
      appendFileSync(archive, Buffer.from(JSON.stringify(event)).subarray(0, 50));
      for (let i = 0; i < 2; i++) {
        const next = runtime(dir);
        await next.ensureInitialized();
        const rows = readFileSync(archive, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        assert.deepEqual(
          rows.filter((r) => r.id === event.id),
          [event],
        );
        assert.deepEqual(messages(next)[0], intent);
        next.dispose();
      }
      rt.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('legacy imports, a newer concurrent ciphertext and retired entries preserve the first seal', async () => {
    const dir = isolated('migration');
    try {
      const { rt, room } = await setup(dir);
      await rt.sendThreadEvent({ threadId: room.id, kind: 'message', body: 'original' });
      const [original] = messages(rt);
      const newDir = isolated('legacy');
      try {
        const path = join(newDir, 'durable-outbox.json');
        const sealed = { fixture: 'first' };
        const old = { ...original, sealedChat: sealed, waitingForKeys: [] };
        const bytes = JSON.stringify([old]);
        writeFileSync(path, bytes);
        const fresh = runtime(newDir);
        assert.deepEqual(fresh.getOutboxEntries(), [old]);
        const store = new NativeOutbox(newDir);
        const collision = {
          ...old,
          sealedChat: { fixture: 'other' },
          publicationState: 'committed' as const,
          committedSeq: 7,
        };
        assert.deepEqual(store.putEntry(collision), old);
        assert.equal(readFileSync(path, 'utf8'), bytes);
        assert.deepEqual(store.putEntry({ ...old, originalAudience: [] }), { ...old, needsReview: true });
        fresh.dispose();
      } finally {
        rmSync(newDir, { recursive: true, force: true });
      }
      rt.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('late legacy sends and receipts import idempotently across the mixed-version handover', async () => {
    const dir = isolated('late-old-writer');
    try {
      const { rt, room } = await setup(dir);
      for (const body of ['legacy first', 'new after cutover'])
        await rt.sendThreadEvent({ threadId: room.id, kind: 'message', body });
      const [first, late] = messages(rt);
      const imported = isolated('handover');
      try {
        const path = join(imported, 'durable-outbox.json');
        const old = { ...first, sealedChat: { fixture: 'prior' }, waitingForKeys: [] };
        const receiver = runtime(imported);
        writeFileSync(path, JSON.stringify([old]));
        assert.deepEqual(receiver.getOutboxEntries(), [old]);
        const firstDone = {
          ...old,
          publicationState: 'committed',
          committedSeq: 18,
          receipts: {
            'prism:fixture-a': { at: old.at, via: 'legacy-a' },
            'prism:fixture-b': { at: old.at, via: 'legacy-b' },
          },
          pendingRecipients: [],
        };
        const lateReceipt = { 'prism:fixture-a': { at: late.at, via: 'legacy-c' } };
        writeFileSync(
          path,
          JSON.stringify([firstDone, { ...late, receipts: lateReceipt, pendingRecipients: ['prism:fixture-b'] }]),
        );
        let remaining = receiver.getOutboxEntries();
        assert.equal(remaining.length, 1);
        assert.deepEqual(remaining[0].receipts, lateReceipt);
        receiver.dispose();
        // Old process rewrites a stale snapshot, losing its own knowledge of the late event.
        const staleBytes = JSON.stringify([old]);
        writeFileSync(path, staleBytes);
        const reopened = runtime(imported);
        remaining = reopened.getOutboxEntries();
        assert.equal(remaining.length, 1);
        assert.equal(remaining[0].idempotencyKey, late.idempotencyKey);
        assert.deepEqual(remaining[0].receipts, lateReceipt);
        assert.deepEqual(reopened.getOutboxEntries(), remaining);
        assert.equal(readFileSync(path, 'utf8'), staleBytes);
        reopened.dispose();
      } finally {
        rmSync(imported, { recursive: true, force: true });
      }
      rt.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a roster expansion cannot re-enclose an original conversation or an ordinary frame for a new member', async () => {
    const dir = isolated('scope');
    try {
      const { rt, room } = await setup(dir);
      const identity = await rt.ensureInitialized();
      const events = await Promise.all([
        rt.sendThreadEvent({ threadId: room.id, kind: 'message', body: 'previous-private-conversation' }),
        rt.sendThreadEvent({
          threadId: room.id,
          kind: 'frame-update',
          body: 'previous-private-control',
          data: { schema: 'unrelated/control/1' },
        }),
      ]);
      const next = rt.updateThreadParticipants(room.id, [
        ...room.participants,
        { prismId: 'prism:new-recipient', kind: 'agent' },
      ]);
      assert.ok(next);
      for (const ev of events) {
        const inner = { type: 'verdant/thread-event/1', event: ev };
        const publisher = rt as unknown as {
          publishThreadPayloadSealed: (
            id: typeof identity,
            room: string,
            inner: unknown,
          ) => Promise<{ state: string }>;
        };
        assert.equal((await publisher.publishThreadPayloadSealed(identity, room.id, inner)).state, 'held');
        const deliveries = rt
          .getOutboxEntries()
          .filter((r) => (r.inner.event as UniversalThreadEvent | undefined)?.id === ev.id);
        assert.equal(deliveries.length, 1);
        assert.ok(!deliveries[0].originalAudience.includes('prism:new-recipient'));
      }
      rt.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
