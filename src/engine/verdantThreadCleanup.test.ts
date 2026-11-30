/** Release gates for the archive planner (Codex evt-9ff966afa8f2): an archive keeps the whole signed
 * event, a partially unresolved audience is ambiguous, and conflicting records never depend on order. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as cleanup from '../../public/space/verdant-thread-cleanup.mjs';

// The browser module's JSDoc-inferred types are narrower than its runtime contract.
type Plan = { ok: boolean; partitions: { canonicalBytes: Uint8Array }[]; skippedAmbiguous: unknown[] };
const planScopedThreadArchives = (cleanup as unknown as { planScopedThreadArchives(a: unknown): Promise<Plan> }).planScopedThreadArchives;

const thread = { id: 't1', participants: [{ prismId: 'prism:a' }, 'prism:b'] };
const keys = new Map([['prism:a', 'ka'], ['prism:b', 'kb']]);
const ev = (over: Record<string, unknown> = {}) => ({
  id: 'e1', threadId: 't1', digest: 'blake3:x', body: 'hi', at: '2026-11-30T12:00:00Z', originClass: 'bootstrap-plaintext',
  originAudience: ['prism:a', 'prism:b'], data: { files: [{ path: 'f.mjs', content: 'x' }] }, signatureHex: 'ab'.repeat(64), ...over,
});
const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

describe('archive planner gates', () => {
  it('archives the whole signed event, including its files and signature', async () => {
    const r = await planScopedThreadArchives({ thread, events: [ev()], eventIds: ['e1'], recipientEncryptionKeys: keys });
    assert.equal(r.ok, true);
    const archived = decode(r.partitions[0].canonicalBytes).events[0];
    assert.deepEqual(archived.data.files, [{ path: 'f.mjs', content: 'x' }]);
    assert.equal(archived.signatureHex, 'ab'.repeat(64));
  });

  it('treats a partially unresolved audience as ambiguous instead of narrowing it', async () => {
    const r = await planScopedThreadArchives({ thread, events: [ev({ originAudience: ['prism:a', { label: 'unknown' }] })], eventIds: ['e1'], recipientEncryptionKeys: keys });
    assert.equal(r.ok, true);
    assert.equal(r.partitions.length, 0);
    assert.deepEqual(r.skippedAmbiguous, [{ id: 'e1', reason: 'ambiguous_origin_binding' }]);
  });

  it('gives the same answer for conflicting records in either order', async () => {
    const one = ev({ originAudience: ['prism:a'] });
    const two = ev({ originAudience: ['prism:a', 'prism:b'] });
    const ab = await planScopedThreadArchives({ thread, events: [one, two], eventIds: ['e1'], recipientEncryptionKeys: keys });
    const ba = await planScopedThreadArchives({ thread, events: [two, one], eventIds: ['e1'], recipientEncryptionKeys: keys });
    assert.deepEqual(ab.skippedAmbiguous, [{ id: 'e1', reason: 'conflicting_records' }]);
    assert.deepEqual(ba.skippedAmbiguous, ab.skippedAmbiguous);
    assert.equal(ab.partitions.length, 0);
  });
});
