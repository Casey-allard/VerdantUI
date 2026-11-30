import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';
import { cidOf, unb64u } from '../generated/studio/push-engine.mjs';

interface Manifest {
  readonly wrapsManifest?: boolean;
  readonly sha256: string;
  readonly cid: string;
  readonly chunks: readonly string[];
}

describe('verdant_push_send for files of any size', () => {
  it('sends every chunk and a manifest that reassembles to the exact bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pushfile-'));
    try {
      const rt = new VerdantMcpRuntime({ cwd: dir, dataDir: join(dir, 'data') } as never);
      const adapter = (rt as unknown as { getStudioAdapter(): Record<string, unknown> }).getStudioAdapter();
      const sent = new Map<string, Uint8Array>();
      // Every block goes through the generated single-block send; here it lands in a map.
      adapter.handlePushTool = async (_name: string, a: Record<string, unknown>) => {
        const block = unb64u(String(a.blockBase64url));
        const cid = await cidOf(block);
        sent.set(cid, block);
        return { cid, transport: 'accepted', status: 201 };
      };
      const file = new Uint8Array(randomBytes(380_000));
      const res = (await (adapter.sendPushFile as (p: unknown) => Promise<Record<string, unknown>>)({
        peer: 'prism:peer-test',
        bytes: file,
        label: 'forge-service/verdant-vcs.wasm',
      })) as { manifestCid: string; sha256: string; accepted: number; blocks: number; failed: unknown[] };
      assert.equal(res.sha256, createHash('sha256').update(file).digest('hex'));
      assert.equal(res.accepted, res.blocks);
      assert.deepEqual(res.failed, []);

      // Reassemble the way a receiving peer does: follow manifests down to the file's chunks.
      const read = (cid: string): Uint8Array => {
        const b = sent.get(cid);
        assert.ok(b, `block ${cid} was never sent`);
        return b!;
      };
      const join_ = (cids: readonly string[]) => Buffer.concat(cids.map(read));
      let m = JSON.parse(new TextDecoder().decode(read(res.manifestCid))) as Manifest;
      while (m.wrapsManifest) m = JSON.parse(new TextDecoder().decode(join_(m.chunks))) as Manifest;
      const back = join_(m.chunks);
      assert.equal(createHash('sha256').update(back).digest('hex'), m.sha256);
      assert.equal(await cidOf(new Uint8Array(back)), m.cid);
      assert.equal(back.length, file.length);
      for (const block of sent.values()) assert.ok(block.length <= 3993, 'every block fits one push record');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
