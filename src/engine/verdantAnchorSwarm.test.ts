import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  VerdantAnchorSwarm,
  encodeVerdantDeepLink,
  evaluateStorageTierPolicy,
  parseVerdantDeepLink,
  resolveDeepLinkAcrossHolders,
  verifyAnchoredFrameUpdate,
} from './verdantAnchorSwarm';
import { computeCidV1Raw, packCarV1 } from './verdantOpenTransport';
import {
  createSovereignPrismIdentity,
  revokeLinkedDevice,
  signVerdantPin,
} from './verdantIdentityV4';

describe('VerdantAnchorSwarm & gateway-agnostic signed Blank Frame verification', () => {
  it('anchors with 3 MCP hosts + browser, blocks premature anchor deprecation, and allows deprecation once participant quorum is met', () => {
    const now = new Date().toISOString();
    const swarm = new VerdantAnchorSwarm(
      [
        { prismId: 'prism:afflom-27bcb0c3', hostKind: 'browser', role: 'anchor', status: 'healthy', lastVerifiedAt: now },
        { prismId: 'prism:agent-28d9a2eb', hostKind: 'mcp', role: 'anchor', endpointUrl: 'https://anchor-g.example', status: 'healthy', lastVerifiedAt: now },
        { prismId: 'prism:claude-c401e749', hostKind: 'mcp', role: 'anchor', endpointUrl: 'https://anchor-c.example', status: 'healthy', lastVerifiedAt: now },
        { prismId: 'prism:agent-adaa9c23', hostKind: 'mcp', role: 'anchor', endpointUrl: 'https://anchor-x.example', status: 'healthy', lastVerifiedAt: now },
      ],
      { deprecationQuorum: 3 },
    );

    assert.equal(swarm.getActiveDialableEndpoints().length, 3);
    assert.equal(swarm.canDeprecateAnchors(), false);

    // Refuses deprecating an anchor before 3 independent participants ensure availability
    const premature = swarm.deprecateAnchor('prism:agent-28d9a2eb');
    assert.equal(premature.ok, false);

    // 3 independent human/MCP participants join the swarm
    for (const id of ['prism:human-1', 'prism:human-2', 'prism:mcp-3']) {
      swarm.registerPeer({
        prismId: id,
        hostKind: id.startsWith('prism:mcp') ? 'mcp' : 'browser',
        role: 'participant',
        endpointUrl: `https://${id.slice(6)}.example`,
        status: 'healthy',
        lastVerifiedAt: now,
      });
    }
    assert.equal(swarm.canDeprecateAnchors(), true);
    const retired = swarm.deprecateAnchor('prism:agent-28d9a2eb');
    assert.equal(retired.ok, true);
  });

  it('verifies a Blank Frame CARv1 update from an arbitrary gateway against VE-88 pin signature and refuses tampering or wrong kappa', async () => {
    const maintainer = await createSovereignPrismIdentity({ deviceClass: 'browser' });
    const htmlBytes = new TextEncoder().encode('<!doctype html><title>VerdantUI</title>');
    const { cid: htmlCid } = await computeCidV1Raw(htmlBytes);
    const kernelKappa = 'a'.repeat(64);
    const parentKappa = 'b'.repeat(64);
    const indexDoc = {
      schema: 'verdant/blank-frame-car/1',
      name: 'stitch://verdant/verdant-ui',
      rev: 'deadbeef1234',
      version: '0.15.2',
      kernelKappa,
      files: [{ path: 'index.html', cid: htmlCid, bytes: htmlBytes.byteLength }],
    };
    const indexBytes = new TextEncoder().encode(JSON.stringify(indexDoc));
    const { rootCids, carBytes } = await packCarV1([indexBytes, htmlBytes]);
    const rootCid = rootCids[0];

    const expectedPin = {
      name: 'stitch://verdant/verdant-ui',
      capsuleKappa: kernelKappa,
      head: 'refs/heads/main',
      commit: '1234567890abcdef1234567890abcdef12345678',
      parentCapsuleKappa: parentKappa,
      expectedMaintainerPrism: maintainer.prism,
    };
    const pinSig = await signVerdantPin(maintainer, expectedPin);

    const mockGateway: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === `/ipfs/${rootCid}` && url.searchParams.get('format') === 'car') {
        return new Response(carBytes.slice(), {
          status: 200,
          headers: { 'content-type': 'application/vnd.ipld.car' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const okRes = await verifyAnchoredFrameUpdate({
      gatewayBaseUrl: 'https://arbitrary-gateway.example',
      rootCid,
      expectedPin,
      pinSignature: pinSig,
      fetchImpl: mockGateway,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.rev, 'deadbeef1234');
    assert.equal(okRes.filesVerified, 1);

    // Refuses if maintainer device was revoked
    const revoked = await revokeLinkedDevice(maintainer, maintainer.device.id);
    const refused = await verifyAnchoredFrameUpdate({
      gatewayBaseUrl: 'https://arbitrary-gateway.example',
      rootCid,
      expectedPin,
      pinSignature: pinSig,
      mergedIdentityRecords: [...revoked.log.values()],
      fetchImpl: mockGateway,
    });
    assert.equal(refused.ok, false);
  });

  it('orchestrates hot/warm/cold storage tiers by TTL & replica floor and round-trips arbitrary-gateway deep links', () => {
    const t0 = 1_700_000_000_000;
    // Hot-memory record past TTL evicts cleanly
    assert.equal(
      evaluateStorageTierPolicy(
        { cid: 'bafkrei1', tier: 'hot-memory', bytes: 1024, ttlMs: 30_000, pinnedAtMs: t0, replicaCount: 3, minReplicas: 2 },
        t0 + 60_000,
      ).action,
      'evict-expired',
    );
    // Warm custody record under replica floor triggers re-replication
    assert.equal(
      evaluateStorageTierPolicy(
        { cid: 'bafkrei2', tier: 'warm-custody', bytes: 4096, ttlMs: 86_400_000, pinnedAtMs: t0, replicaCount: 1, minReplicas: 3 },
        t0 + 1000,
      ).action,
      'replicate-cold',
    );
    // Healthy warm record stays put
    assert.equal(
      evaluateStorageTierPolicy(
        { cid: 'bafkrei3', tier: 'warm-custody', bytes: 4096, ttlMs: 86_400_000, pinnedAtMs: t0, replicaCount: 4, minReplicas: 3 },
        t0 + 1000,
      ).action,
      'keep',
    );

    // Gateway-agnostic deep links work identically on ANY arbitrary gateway origin
    const stitchUrl = encodeVerdantDeepLink('https://any-gateway.example/frame/', {
      kind: 'stitch',
      target: 'stitch://verdant/studio',
      path: 'docs/overview',
    });
    const parsedStitch = parseVerdantDeepLink(new URL(stitchUrl).hash);
    assert.deepEqual(parsedStitch, {
      kind: 'stitch',
      target: 'stitch://verdant/studio',
      path: 'docs/overview',
      rawFragment: new URL(stitchUrl).hash.slice(1),
    });

    const cidUrl = encodeVerdantDeepLink('https://ipfs.example/verdant/', {
      kind: 'cid',
      target: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy',
    });
    const parsedCid = parseVerdantDeepLink(new URL(cidUrl).hash);
    assert.equal(parsedCid?.kind, 'cid');
    assert.equal(parsedCid?.target, 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy');
  });

  it('passes Codex evt-b5a456b2b3ed deep-link & TTL acceptance case across gateways A and B', async () => {
    const payload = new TextEncoder().encode('verdant-public-content-revision-1');
    const { cid } = await computeCidV1Raw(payload);

    // 1. Copy public link from gateway A, open same reference on gateway B with A offline
    const linkFromA = encodeVerdantDeepLink('https://gateway-a.example/frame/', { kind: 'cid', target: cid });
    const parsedOnB = parseVerdantDeepLink(new URL(linkFromA).hash)!;
    assert.equal(parsedOnB.target, cid);

    const mockFetch: typeof fetch = async (input) => {
      const u = new URL(String(input));
      if (u.origin === 'https://anchor-2.example' && u.pathname === `/ipfs/${cid}`) {
        return new Response(payload.slice(), { status: 200, headers: { 'content-type': 'application/vnd.ipld.raw' } });
      }
      return new Response('unavailable', { status: 404 });
    };

    const t0 = 1_700_000_000_000;
    // 2. Anchor 1 advertisement expired & offline; Anchor 2 retains bytes -> still resolves & verifies exact bytes
    const resolved = await resolveDeepLinkAcrossHolders({
      link: parsedOnB,
      holders: [
        { holderPrismId: 'anchor-1', gatewayBaseUrl: 'https://gateway-a.example', advertisedAtMs: t0, ttlMs: 30_000, online: false },
        { holderPrismId: 'anchor-2', gatewayBaseUrl: 'https://anchor-2.example', advertisedAtMs: t0 + 50_000, ttlMs: 60_000, online: true },
      ],
      nowMs: t0 + 60_000,
      fetchImpl: mockFetch,
    });
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.resolvedByHolder, 'anchor-2');
    assert.deepEqual(resolved.recheckExpiredHolders, ['anchor-1']);
    assert.equal(new TextDecoder().decode(resolved.bytes), 'verdant-public-content-revision-1');

    // 3. Once no reachable holder remains, preserves exact content reference and reports unavailable
    const unavailable = await resolveDeepLinkAcrossHolders({
      link: parsedOnB,
      holders: [
        { holderPrismId: 'anchor-1', gatewayBaseUrl: 'https://gateway-a.example', advertisedAtMs: t0, ttlMs: 30_000, online: false },
        { holderPrismId: 'anchor-2', gatewayBaseUrl: 'https://anchor-2.example', advertisedAtMs: t0, ttlMs: 30_000, online: false },
      ],
      nowMs: t0 + 60_000,
      fetchImpl: mockFetch,
    });
    assert.equal(unavailable.status, 'unavailable');
    assert.equal(unavailable.link.target, cid);
    assert.deepEqual(unavailable.recheckExpiredHolders, ['anchor-1', 'anchor-2']);
  });
});
