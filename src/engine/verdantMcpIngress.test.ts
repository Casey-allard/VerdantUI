/** RFC 4732 ingress budget in the MCP mailbox sync: a flooding mailbox is quarantined, others still sync. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';
import { IngressBudget } from './verdantObserverOps';
import { createEd25519IpnsKeypair } from './verdantOpenTransport';

describe('MCP mailbox ingress budget', () => {
  it('refuses a mailbox over budget before verifying it, and keeps reading the others', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-ingress-'));
    const flood = await createEd25519IpnsKeypair();
    const quiet = await createEd25519IpnsKeypair();
    const own = await createEd25519IpnsKeypair();
    const fetched: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const m = /\/routing\/v1\/ipns\/([^/?]+)/.exec(String(input));
      const key = m ? decodeURIComponent(m[1]!) : '';
      fetched.push(key);
      const size = key === flood.ipnsName ? 64 * 1024 : 100;
      return new Response(new Uint8Array(size), { status: 200 });
    };
    const dataDir = join(tmp, 'n');
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'ipns-mailbox-key.json'), JSON.stringify({ ...own, schema: 'verdant/ipns-mailbox-key/1' }));
    const rt = new VerdantMcpRuntime({
      cwd: tmp,
      dataDir,
      custodyDir: join(dataDir, 'custody'),
      followedMailboxes: [flood.ipnsName, quiet.ipnsName],
      fetchImpl,
      ingressBudget: new IngressBudget(1024, 16 * 1024, 60_000),
    });
    try {
      const res = await rt.syncFromPublicIpnsMailboxes();
      const refusedMb = res.refused.filter((r) => /ERR_INGRESS_OVER_BUDGET/.test(r.reason)).map((r) => r.eventId);
      assert.ok(refusedMb.includes(`mailbox:${flood.ipnsName}`));
      assert.ok(!refusedMb.some((e) => e.includes(quiet.ipnsName)));
      const again = await rt.syncFromPublicIpnsMailboxes();
      assert.ok(again.refused.some((r) => r.eventId === `mailbox:${flood.ipnsName}` && /QUARANTINED/.test(r.reason)));
      assert.ok(fetched.filter((k) => k === quiet.ipnsName).length >= 2, 'the quiet mailbox is still read');
    } finally {
      rt.dispose();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
