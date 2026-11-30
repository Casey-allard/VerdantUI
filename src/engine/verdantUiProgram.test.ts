import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { blake3 as studioBlake3, jcs as studioJcs } from '../generated/studio/history-envelope.mjs';
import { RELEASE_LEDGER_PATH, buildReleaseLedger, finalTargetStates, writeReleaseLedger } from '../../scripts/release-ledger';
import type { GrantEvent, OwnerKey } from '../../scripts/verdant-mcp-release';
import { checkReleaseGrant, parseReleaseLedger, summarizeTargets, type LedgerEntry } from './verdantUiProgram';

const te = new TextEncoder();

async function signedGrant(keys: CryptoKeyPair, prismId: string, proposalDigest: string): Promise<GrantEvent> {
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const unsigned = {
    schema: 'verdant/thread-event/1' as const,
    threadId: 'thr-test',
    kind: 'approval',
    at: '2026-11-30T17:00:00.000Z',
    senderPrismId: prismId,
    senderKind: 'human',
    mlsEpoch: 1,
    body: 'Approved',
    data: { proposalDigest, decision: 'grant' },
  };
  const digest = `blake3:${studioBlake3(te.encode(studioJcs(unsigned)))}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, te.encode(studioJcs({ ...unsigned, digest }))),
  );
  return {
    ...unsigned,
    id: `evt-${digest.slice(7, 19)}`,
    digest,
    signatureHex: Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join(''),
    publicKeyJwk: { x: jwk.x, y: jwk.y },
  };
}

describe('VerdantUI Space release ledger', () => {
  it('publishes each release with its gates, its signed grant and its final target states', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
    const dist = mkdtempSync(join(tmpdir(), 'ledger-dist-'));
    try {
      const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const grant = await signedGrant(keys, 'prism:human-test', `verdantui-v1.0.0@${'a'.repeat(40)}`);
      writeFileSync(
        join(dir, 'vrel-aaaa.json'),
        JSON.stringify({
          version: '1.0.0', rev: 'r1', commit: 'a'.repeat(40), issuedAt: '2026-11-30T10:00:00Z', stage: 'production',
          qa: { gatesPassed: 2, gatesFailed: 0, gates: [{ name: 'lint', ok: true, ms: 1000 }, { name: 'test', ok: true, ms: 2000 }] },
          mcpSha256: 'f'.repeat(64),
        }),
      );
      writeFileSync(join(dir, 'vrel-aaaa-grant.json'), JSON.stringify(grant));
      writeFileSync(
        join(dir, 'vrel-aaaa-receipts.json'),
        JSON.stringify({
          summary: { overall: 'degraded' },
          receipts: [
            { target: 'live-browser-peers', ordinal: 0, state: 'staged' },
            { target: 'live-browser-peers', ordinal: 1, state: 'deployed' },
            { target: 'ipfs-gateway', ordinal: 0, state: 'staged' },
            { target: 'ipfs-gateway', ordinal: 1, state: 'failed', reason: 'not provided on the DHT' },
          ],
        }),
      );
      // A later release still being published has no receipts yet.
      writeFileSync(
        join(dir, 'vrel-bbbb.json'),
        JSON.stringify({ version: '1.0.1', rev: 'r2', commit: 'b'.repeat(40), issuedAt: '2026-11-30T11:00:00Z', stage: 'production', qa: { gatesPassed: 11, gatesFailed: 0 } }),
      );

      writeReleaseLedger(dir, dist);
      const ledger = parseReleaseLedger(JSON.parse(readFileSync(join(dist, RELEASE_LEDGER_PATH), 'utf8')));
      assert.deepEqual(ledger.releases.map((r) => r.version), ['1.0.1', '1.0.0']);
      const [pending, done] = ledger.releases as LedgerEntry[];
      assert.equal(pending.targets, null);
      assert.equal(summarizeTargets(pending).pending, true);
      assert.deepEqual(summarizeTargets(done).live, ['live-browser-peers']);
      assert.equal(summarizeTargets(done).degraded[0].reason, 'not provided on the DHT');
      assert.equal(done.gates?.length, 2);
      assert.equal(done.mcpSha256, 'f'.repeat(64));

      const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
      const human: OwnerKey = { prismId: 'prism:human-test', publicKeyXY: [jwk.x!, jwk.y!] };
      assert.equal((await checkReleaseGrant(done, [human])).state, 'verified');
      // The same grant does not verify under a key that did not sign it.
      const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const ojwk = await crypto.subtle.exportKey('jwk', other.publicKey);
      assert.equal((await checkReleaseGrant(done, [{ prismId: 'prism:human-test', publicKeyXY: [ojwk.x!, ojwk.y!] }])).state, 'refused');
      // A grant for another version never authorizes this one.
      assert.equal((await checkReleaseGrant({ ...done, version: '9.9.9' }, [human])).state, 'refused');
      assert.equal((await checkReleaseGrant(pending, [human])).state, 'absent');
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('keeps each target at its last state and refuses a malformed ledger', () => {
    assert.deepEqual(
      finalTargetStates([
        { target: 'github-mirror', ordinal: 0, state: 'staged' },
        { target: 'github-mirror', ordinal: 2, state: 'verified' },
        { target: 'github-mirror', ordinal: 1, state: 'deployed' },
      ]),
      [{ target: 'github-mirror', state: 'verified' }],
    );
    assert.throws(() => parseReleaseLedger({ schema: 'other', releases: [] }), /ERR_LEDGER_SCHEMA/);
    assert.throws(
      () => parseReleaseLedger({ schema: 'verdant-ui/release-ledger/1', releases: [{ version: '1', pin: 'nope' }] }),
      /ERR_LEDGER_ENTRY/,
    );
    assert.equal(buildReleaseLedger(join(tmpdir(), 'no-such-releases-dir')).releases.length, 0);
  });
});
