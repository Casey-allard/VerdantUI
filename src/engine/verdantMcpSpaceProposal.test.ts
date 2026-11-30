/** The MCP's verdant_space_proposal tool writes signed Space proposal steps that fold correctly. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';

describe('MCP verdant_space_proposal', () => {
  it('creates, revises, agrees and promotes, and refuses out-of-order steps', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-space-'));
    const dataDir = join(tmp, 'n');
    mkdirSync(dataDir, { recursive: true });
    const fetchImpl: typeof fetch = async () => new Response('not found', { status: 404 });
    const rt = new VerdantMcpRuntime({ cwd: tmp, dataDir, custodyDir: join(dataDir, 'custody'), followedMailboxes: [], fetchImpl });
    try {
      const me = await rt.ensureInitialized();
      const thr = await rt.createThread({ title: 'VerdantUI Space', cardinality: 'group', participants: [{ prismId: me.prismId, kind: 'agent', label: 'me' }] });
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
    } finally {
      rt.dispose();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
