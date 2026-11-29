import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { startVerdantOpenPeerServer } from '../../scripts/verdant-open-peer';
import {
  BULK_MANIFEST_SCHEMA,
  chunkPayloadToBulkBlocks,
  discoverBulkProviders,
  fetchAndVerifyBulkPayload,
  packBulkPayloadCarV1,
  publishBulkBlocksToPeer,
} from './verdantBulkTier';

describe('verdantBulkTier — chunked CIDv1 bulk transfer & multi-gateway failover', () => {
  it('chunks arbitrarily sized payloads, serves via Trustless Gateway + Delegated Routing, and fails over past a tampered gateway', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-bulk-tier-test-'));
    const peer = await startVerdantOpenPeerServer({ dataDir: tmp, host: '127.0.0.1', port: 0 });
    try {
      // Build a 10 KiB payload split into 2 KiB chunks -> 5 data blocks + 1 manifest block
      const payload = new Uint8Array(10 * 1024);
      for (let i = 0; i < payload.byteLength; i++) payload[i] = (i * 31 + 7) & 0xff;
      const expectedSha = createHash('sha256').update(payload).digest('hex');

      const chunked = await chunkPayloadToBulkBlocks(payload, {
        chunkSizeBytes: 2048,
        label: 'uor-bulk-fixture',
        mediaType: 'application/octet-stream',
      });
      assert.equal(chunked.manifest.schema, BULK_MANIFEST_SCHEMA);
      assert.equal(chunked.blocks.length, 5);
      assert.equal(chunked.manifest.totalBytes, payload.byteLength);
      assert.equal(chunked.manifest.totalSha256, expectedSha);

      // Pack self-contained CARv1
      const car = await packBulkPayloadCarV1(chunked);
      assert.equal(car.rootCid, chunked.manifestCid);
      assert.ok(car.carBytes.byteLength > payload.byteLength);

      // Publish all blocks to our open peer via PUT /ipfs/<cid>
      const pub = await publishBulkBlocksToPeer(peer.url, chunked);
      assert.equal(pub.manifestCid, chunked.manifestCid);
      assert.equal(pub.uploadedBlocks, 6);

      // Discover provider via Delegated Routing V1 GET /routing/v1/providers/<manifestCid>
      const discovered = await discoverBulkProviders(peer.url, chunked.manifestCid);
      assert.ok(discovered.length >= 1);

      // Fetch with a hostile/tampered first gateway -> MUST refuse tampered bytes & fail over to honest peer!
      const hostileGw = 'http://hostile-gateway.invalid';
      const baseFetch = globalThis.fetch.bind(globalThis);
      const result = await fetchAndVerifyBulkPayload({
        manifestCid: chunked.manifestCid,
        gateways: [hostileGw, peer.url],
        expectedTotalSha256: expectedSha,
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const u = String(input);
          if (u.startsWith(hostileGw)) {
            return new Response(new Uint8Array([0xde, 0xad, 0xbe, 0xef]), { status: 200 });
          }
          return baseFetch(input, init);
        }) as typeof fetch,
      });

      assert.equal(result.blocksVerified, 5);
      assert.deepEqual(result.bytes, payload);
      assert.ok(result.gatewaysUsed.includes(peer.url));
      assert.ok(result.refusedAttempts.some((r) => r.includes('CID-MISMATCH')));

      // Wrong expectedTotalSha256 MUST be refused explicitly
      await assert.rejects(
        () =>
          fetchAndVerifyBulkPayload({
            manifestCid: chunked.manifestCid,
            gateways: [peer.url],
            expectedTotalSha256: '0'.repeat(64),
          }),
        /totalSha256 mismatch/,
      );
    } finally {
      await peer.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
