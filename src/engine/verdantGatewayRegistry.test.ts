import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import { createSignedEnvelopeV2 } from './verdantEnvelopeV2';
import {
  DEFAULT_VERDANT_GATEWAYS,
  getDiscoveryIpnsGateways,
  discoverGatewayEntriesFromAppManifest,
  resolveAppSiteMirrorsFromManifest,
  raceGatewaysForLatestBundle,
  raceGatewaysForNewestIpnsRecord,
  resetGatewayCooldowns,
  type VerdantGatewayEntry,
} from './verdantGatewayRegistry';
import { VerdantIpnsMailboxClient } from './verdantIpnsMailbox';
import { LIVE_BUNDLE_SCHEMA, type LiveBundleManifest } from './verdantLiveUpdater';
import {
  createEd25519IpnsKeypair,
  createSignedIpnsV2Record,
  encodeIdentityCidV1,
} from './verdantOpenTransport';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Flips one bit inside the Ed25519 `SignatureV2` protobuf field (tag 0x42, field 8)
 * of a signed IPNS V2 record, matching Codex's `evt-ecd4efb13ee5` adversarial fixture.
 */
function flipOneBitInSignatureV2(record: Uint8Array): Uint8Array {
  const copy = new Uint8Array(record);
  // Protobuf field 8 (wire type 2 = length-delimited) has tag byte 0x42 followed by length 0x40 (64 bytes)
  for (let i = 0; i < copy.length - 66; i++) {
    if (copy[i] === 0x42 && copy[i + 1] === 0x40) {
      copy[i + 10] ^= 0x01;
      return copy;
    }
  }
  throw new Error('Could not locate SignatureV2 field (0x42 0x40) in IPNS V2 record');
}

describe('verdantGatewayRegistry — multi-gateway parallel discovery & Codex adversarial IPNS fixtures', () => {
  it('excludes localhost / loopback gateways from the default public gateway list', () => {
    assert.ok(DEFAULT_VERDANT_GATEWAYS.length >= 4);
    for (const gw of DEFAULT_VERDANT_GATEWAYS) {
      const host = new URL(gw.url).hostname;
      assert.notEqual(host, '127.0.0.1');
      assert.notEqual(host, 'localhost');
      assert.notEqual(host, '::1');
      assert.ok(!gw.url.toLowerCase().includes('github.io'), 'no account-bound mirror URL in compiled defaults');
    }
    const mirrors = resolveAppSiteMirrorsFromManifest({
      distribution: {
        liveUrl: 'https://mirror.example.org/app/',
        mirrors: ['https://mirror.example.org/app/', 'https://backup.example.org/app/'],
      },
    });
    assert.equal(mirrors.length, 2);
    assert.equal(mirrors[0].kind, 'app-site');
    assert.equal(mirrors[0].url, 'https://mirror.example.org/app/');
    assert.equal(mirrors[1].url, 'https://backup.example.org/app/');
  });

  it('normal gateway discovery preserves declared mirrors on another origin/path and reads top-level live+mirrors from offline cached app.json', async () => {
    // Case (1): page opened on another origin/path from its declared mirror
    const case1Manifest = {
      schema: 'verdant-ui/pages-app/2',
      live: 'https://declared-mirror.example.net/VerdantUI/',
      mirrors: [
        'https://git-mirror.example.net/org/VerdantUI',
        'https://declared-mirror.example.net/VerdantUI/',
      ],
      repository: 'https://git-mirror.example.net/org/VerdantUI',
    };
    const case1Fetch = (async (input: RequestInfo | URL) => {
      assert.equal(String(input), 'https://alt-origin.example.org/preview/app.json');
      return new Response(JSON.stringify(case1Manifest), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const case1Gateways = await discoverGatewayEntriesFromAppManifest({
      fetchImpl: case1Fetch,
      pageHref: 'https://alt-origin.example.org/preview/index.html',
    });
    const case1AppUrls = case1Gateways.filter((g) => g.kind === 'app-site').map((g) => g.url);
    assert.deepEqual(case1AppUrls, [
      'https://alt-origin.example.org/preview/',
      'https://declared-mirror.example.net/VerdantUI/',
    ]);

    // Case (2): offline cached v0.18.29 app.json using top-level live (1) and mirrors (2)
    const case2Manifest = {
      schema: 'verdant-ui/pages-app/2',
      version: '0.18.29',
      repository: 'https://source.example.org/ns/VerdantUI',
      live: 'https://pages.example.org/VerdantUI/',
      mirrors: [
        'https://source.example.org/ns/VerdantUI',
        'https://pages.example.org/VerdantUI/',
      ],
    };
    const case2Fetch = (async () =>
      new Response(JSON.stringify(case2Manifest), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;
    const case2Gateways = await discoverGatewayEntriesFromAppManifest({
      fetchImpl: case2Fetch,
      appManifestUrl: 'https://offline-cache.local/app.json',
      pageHref: 'http://127.0.0.1:4173/',
    });
    const case2AppUrls = case2Gateways.filter((g) => g.kind === 'app-site').map((g) => g.url);
    assert.deepEqual(case2AppUrls, ['https://pages.example.org/VerdantUI/']);
  });

  it('assertion 1 & signature bit-flip: discards 1-bit-flipped SignatureV2 + wrong signer, and picks valid seq=11 regardless of response order', async () => {
    const honestKey = await createEd25519IpnsKeypair();
    const wrongKey = await createEd25519IpnsKeypair();

    const cid9 = encodeIdentityCidV1(new TextEncoder().encode(JSON.stringify({ rev: 'rev-9' })));
    const cid11 = encodeIdentityCidV1(new TextEncoder().encode(JSON.stringify({ rev: 'rev-11' })));
    const cid99 = encodeIdentityCidV1(new TextEncoder().encode(JSON.stringify({ rev: 'rev-evil-99' })));

    const rec9 = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cid9}`,
      sequence: 9,
      ttlMs: 60_000,
      v2Only: true,
    });
    const rec11 = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cid11}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });
    const rec11BitFlip = flipOneBitInSignatureV2(rec11);
    const rec99WrongName = await createSignedIpnsV2Record({
      privateKeyJwk: wrongKey.privateKeyJwk,
      value: `/ipfs/${cid99}`,
      sequence: 99,
      ttlMs: 60_000,
      v2Only: true,
    });

    const mockFetch: typeof fetch = async (input, init) => {
      const headerKeys = Object.keys((init?.headers ?? {}) as Record<string, string>).map((k) =>
        k.toLowerCase(),
      );
      assert.equal(headerKeys.includes('cache-control'), false);
      const u = String(input);
      if (u.startsWith('https://gw-fast-stale.example')) {
        // Responds immediately with stale seq=9
        return new Response(new Uint8Array(rec9), { status: 200 });
      }
      if (u.startsWith('https://gw-bitflip.example')) {
        return new Response(new Uint8Array(rec11BitFlip), { status: 200 });
      }
      if (u.startsWith('https://gw-wrong-name.example')) {
        return new Response(new Uint8Array(rec99WrongName), { status: 200 });
      }
      if (u.startsWith('https://gw-slow-fresh.example')) {
        // Slower gateway responds later with valid seq=11 — must still win!
        await new Promise((r) => setTimeout(r, 25));
        return new Response(new Uint8Array(rec11), { status: 200 });
      }
      return new Response('offline', { status: 503 });
    };

    const race = await raceGatewaysForNewestIpnsRecord(
      honestKey.ipnsName,
      [
        { url: 'https://gw-fast-stale.example', kind: 'delegated-routing' },
        { url: 'https://gw-bitflip.example', kind: 'trustless-gateway' },
        { url: 'https://gw-wrong-name.example', kind: 'trustless-gateway' },
        { url: 'https://gw-slow-fresh.example', kind: 'trustless-gateway' },
        { url: 'https://gw-offline.example', kind: 'delegated-routing' },
      ],
      { fetchImpl: mockFetch },
    );

    assert.ok(race.winner);
    assert.equal(race.conflictAtHighestSequence, false);
    assert.equal(race.winner.gatewayUrl, 'https://gw-slow-fresh.example');
    assert.equal(race.winner.sequence, 11);
    assert.equal(race.winner.value, `/ipfs/${cid11}`);
    assert.equal(race.winner.pointerVerifiedOnly, true);
    assert.equal(race.verifiedCount, 2);
    assert.deepEqual(race.staleGateways, [{ url: 'https://gw-fast-stale.example', sequence: 9 }]);
    assert.ok(race.refusedGateways.some((r) => r.url === 'https://gw-bitflip.example'));
    assert.ok(race.refusedGateways.some((r) => r.url === 'https://gw-wrong-name.example'));
    assert.ok(race.refusedGateways.some((r) => r.url === 'https://gw-offline.example'));
  });

  it('assertion 2 (duplicates): deduplicates identical highest-sequence records across multiple gateways cleanly', async () => {
    const honestKey = await createEd25519IpnsKeypair();
    const cid11 = encodeIdentityCidV1(new TextEncoder().encode('same-11'));
    const rec11 = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cid11}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });

    const race = await raceGatewaysForNewestIpnsRecord(
      honestKey.ipnsName,
      [
        { url: 'https://gw-a.example', kind: 'delegated-routing' },
        { url: 'https://gw-b.example', kind: 'trustless-gateway' },
      ],
      { fetchImpl: (async () => new Response(new Uint8Array(rec11), { status: 200 })) as typeof fetch },
    );

    assert.ok(race.winner);
    assert.equal(race.conflictAtHighestSequence, false);
    assert.equal(race.winner.sequence, 11);
    assert.equal(race.winner.confirmingGateways.length, 2);
  });

  it('assertion 3 (cached retention & mandatory revalidation): retains newer valid cache over stale gateways, and discards corrupted cache', async () => {
    const honestKey = await createEd25519IpnsKeypair();
    const cid9 = encodeIdentityCidV1(new TextEncoder().encode('stale-9'));
    const cid11 = encodeIdentityCidV1(new TextEncoder().encode('cached-11'));

    const rec9 = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cid9}`,
      sequence: 9,
      ttlMs: 60_000,
      v2Only: true,
    });
    const rec11 = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cid11}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });
    const staleOnlyFetch = (async () => new Response(new Uint8Array(rec9), { status: 200 })) as typeof fetch;

    // 3a. Valid cached seq=11 beats stale live gateway seq=9
    const retained = await raceGatewaysForNewestIpnsRecord(
      honestKey.ipnsName,
      [{ url: 'https://gw-stale.example', kind: 'delegated-routing' }],
      { fetchImpl: staleOnlyFetch, cached: { recordBytes: rec11, gatewayUrl: 'cache' } },
    );
    assert.ok(retained.winner);
    assert.equal(retained.winner.source, 'cache');
    assert.equal(retained.winner.sequence, 11);
    assert.equal(retained.winner.value, `/ipfs/${cid11}`);

    // 3b. Corrupted (1-bit-flipped) cached seq=11 fails revalidation -> live valid seq=9 wins
    const revalidated = await raceGatewaysForNewestIpnsRecord(
      honestKey.ipnsName,
      [{ url: 'https://gw-stale.example', kind: 'delegated-routing' }],
      {
        fetchImpl: staleOnlyFetch,
        cached: { recordBytes: flipOneBitInSignatureV2(rec11), gatewayUrl: 'cache' },
      },
    );
    assert.ok(revalidated.winner);
    assert.equal(revalidated.winner.source, 'gateway');
    assert.equal(revalidated.winner.sequence, 9);
    assert.ok(revalidated.refusedGateways.some((r) => r.url === 'cache'));
  });

  it('assertion 4 (conflicting values at same highest sequence): fails closed instead of arbitrarily choosing', async () => {
    const honestKey = await createEd25519IpnsKeypair();
    const cidA = encodeIdentityCidV1(new TextEncoder().encode('branch-A'));
    const cidB = encodeIdentityCidV1(new TextEncoder().encode('branch-B'));

    const rec11A = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cidA}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });
    const rec11B = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cidB}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });

    const race = await raceGatewaysForNewestIpnsRecord(
      honestKey.ipnsName,
      [
        { url: 'https://gw-a.example', kind: 'delegated-routing' },
        { url: 'https://gw-b.example', kind: 'trustless-gateway' },
      ],
      {
        fetchImpl: (async (input: RequestInfo | URL) =>
          String(input).startsWith('https://gw-a.example')
            ? new Response(new Uint8Array(rec11A), { status: 200 })
            : new Response(new Uint8Array(rec11B), { status: 200 })) as typeof fetch,
      },
    );

    assert.equal(race.winner, null);
    assert.equal(race.conflictAtHighestSequence, true);
    assert.equal(race.conflictingValues.length, 2);
  });

  it('assertion 5 (no valid records): returns winner=null when every gateway fails or serves invalid signatures', async () => {
    const honestKey = await createEd25519IpnsKeypair();
    const cid11 = encodeIdentityCidV1(new TextEncoder().encode('bad-11'));
    const rec11 = await createSignedIpnsV2Record({
      privateKeyJwk: honestKey.privateKeyJwk,
      value: `/ipfs/${cid11}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });
    const flipped = flipOneBitInSignatureV2(rec11);

    const race = await raceGatewaysForNewestIpnsRecord(
      honestKey.ipnsName,
      [
        { url: 'https://gw-flipped.example', kind: 'trustless-gateway' },
        { url: 'https://gw-down.example', kind: 'delegated-routing' },
      ],
      {
        fetchImpl: (async (input: RequestInfo | URL) =>
          String(input).startsWith('https://gw-flipped.example')
            ? new Response(new Uint8Array(flipped), { status: 200 })
            : new Response('err', { status: 503 })) as typeof fetch,
      },
    );

    assert.equal(race.winner, null);
    assert.equal(race.verifiedCount, 0);
    assert.equal(race.conflictAtHighestSequence, false);
    assert.equal(race.refusedGateways.length, 2);
  });

  it('assertion 6 (browser update path replay): VerdantIpnsMailboxClient concurrently races gateways, rejects 1-bit flip, and retains newer cached head against stale polls', async () => {
    const peerKey = await createEd25519IpnsKeypair();
    const peerId = await createPrismIdentity({ slug: 'peer', carrier: 'browser' });

    const env9 = await createSignedEnvelopeV2(peerId, {
      deliveryClass: 'persistent',
      payloadKind: 'thread-event',
      destinationKeyId: 'thr-test',
      payload: { seqNote: 'msg-9' },
    });
    const env11 = await createSignedEnvelopeV2(peerId, {
      deliveryClass: 'persistent',
      payloadKind: 'thread-event',
      destinationKeyId: 'thr-test',
      payload: { seqNote: 'msg-11' },
    });

    const rec9 = await createSignedIpnsV2Record({
      privateKeyJwk: peerKey.privateKeyJwk,
      value: `/ipfs/${encodeIdentityCidV1(new TextEncoder().encode(JSON.stringify(env9)))}`,
      sequence: 9,
      ttlMs: 60_000,
      v2Only: true,
    });
    const rec11 = await createSignedIpnsV2Record({
      privateKeyJwk: peerKey.privateKeyJwk,
      value: `/ipfs/${encodeIdentityCidV1(new TextEncoder().encode(JSON.stringify(env11)))}`,
      sequence: 11,
      ttlMs: 60_000,
      v2Only: true,
    });
    const rec11Flipped = flipOneBitInSignatureV2(rec11);

    let allStaleNow = false;
    const client = new VerdantIpnsMailboxClient({
      readGateways: [
        { url: 'https://gw-stale.example', kind: 'delegated-routing' },
        { url: 'https://gw-corrupt.example', kind: 'trustless-gateway' },
        { url: 'https://gw-fresh.example', kind: 'trustless-gateway' },
      ],
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (allStaleNow) return new Response(new Uint8Array(rec9), { status: 200 });
        if (u.startsWith('https://gw-stale.example')) return new Response(new Uint8Array(rec9), { status: 200 });
        if (u.startsWith('https://gw-corrupt.example')) {
          return new Response(new Uint8Array(rec11Flipped), { status: 200 });
        }
        return new Response(new Uint8Array(rec11), { status: 200 });
      }) as typeof fetch,
    });

    const first = await client.pollPeerMailbox(peerKey.ipnsName);
    assert.equal(first.headSeq, 11);
    assert.equal(first.envelopes.length, 1);
    assert.equal((first.envelopes[0].payload as { seqNote?: string }).seqNote, 'msg-11');
    assert.ok(first.refused.some((r) => r.includes('gw-corrupt.example')));

    // Next poll: every gateway serves stale seq=9 -> client revalidates & retains seq=11, never regresses!
    allStaleNow = true;
    const second = await client.pollPeerMailbox(peerKey.ipnsName);
    assert.equal(second.headSeq, 11);
    assert.equal(second.envelopes.length, 0);
  });

  it('races public app-site gateways in parallel and discovers the newest verified live-bundle.json', async () => {
    const oldManifest: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-old',
      version: '0.15.3',
      builtAt: '2026-11-29T20:00:00.000Z',
      entryJs: './assets/app-old.js',
      entryJsSha256: sha('old'),
      entryCss: [],
      cssSha256: {},
    };
    const newManifest: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-new',
      version: '0.15.4',
      builtAt: '2026-11-29T22:30:00.000Z',
      entryJs: './assets/app-new.js',
      entryJsSha256: sha('new'),
      entryCss: [],
      cssSha256: {},
    };

    const gateways: VerdantGatewayEntry[] = [
      { id: 'mirror-a', label: 'Public Mirror A', url: 'https://mirror-a.example/', kind: 'app-site' },
      { id: 'mirror-b', label: 'Public Mirror B', url: 'https://mirror-b.example/', kind: 'app-site' },
    ];

    const res = await raceGatewaysForLatestBundle(gateways, {
      fetchImpl: (async (input: RequestInfo | URL) => {
        if (String(input).startsWith('https://mirror-b.example/')) {
          return new Response(JSON.stringify(newManifest), { status: 200 });
        }
        return new Response(JSON.stringify(oldManifest), { status: 200 });
      }) as typeof fetch,
    });

    assert.equal(res.probes.length, 2);
    assert.equal(res.freshest?.gatewayId, 'mirror-b');
    assert.equal(res.freshest?.rev, 'rev-new');
  });

  it('SH-2: raceGatewaysForNewestIpnsRecord marks HTTP 429 cooldown and skips cooled gateway on the next race', async () => {
    resetGatewayCooldowns();
    try {
      const kp = await createEd25519IpnsKeypair();
      const rec = await createSignedIpnsV2Record({
        privateKeyJwk: kp.privateKeyJwk,
        value: `/ipfs/${encodeIdentityCidV1(new TextEncoder().encode('hello-sh2'))}`,
        sequence: 7,
        ttlMs: 60_000,
        v2Only: true,
      });

      const gw429 = {
        url: 'https://cooldown-race-429.example',
        kind: 'delegated-routing' as const,
      };
      const gwHealthy = {
        url: 'https://healthy-race.example',
        kind: 'trustless-gateway' as const,
      };

      const calls = { limited: 0, healthy: 0 };
      const mockFetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.startsWith('https://cooldown-race-429.example')) {
          calls.limited += 1;
          return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '300' } });
        }
        calls.healthy += 1;
        return new Response(new Uint8Array(rec), {
          status: 200,
          headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
        });
      }) as unknown as typeof fetch;

      const race1 = await raceGatewaysForNewestIpnsRecord(kp.ipnsName, [gw429, gwHealthy], {
        fetchImpl: mockFetch,
      });
      assert.equal(race1.winner?.gatewayUrl, 'https://healthy-race.example');
      assert.equal(race1.winner?.sequence, 7);
      assert.equal(calls.limited, 1);

      const race2 = await raceGatewaysForNewestIpnsRecord(kp.ipnsName, [gw429, gwHealthy], {
        fetchImpl: mockFetch,
      });
      assert.equal(race2.winner?.gatewayUrl, 'https://healthy-race.example');
      assert.equal(calls.limited, 1, 'cooled 429 gateway must be skipped on subsequent race');
      const skippedProbe = race2.refusedGateways.find((r) => r.url === 'https://cooldown-race-429.example');
      assert.match(skippedProbe?.reason ?? '', /429 cooldown/i);
    } finally {
      resetGatewayCooldowns();
    }
  });
});

it('requests all four named Prism routes, verifies their bytes individually, and uses native reads when disabled', async () => {
  resetGatewayCooldowns();
  const key = await createEd25519IpnsKeypair();
  const record = await createSignedIpnsV2Record({
    privateKeyJwk: key.privateKeyJwk, value: '/ipfs/' + encodeIdentityCidV1(new Uint8Array([1])),
    sequence: 7, ttlMs: 60_000, v2Only: true,
  });
  const gateways = getDiscoveryIpnsGateways(DEFAULT_VERDANT_GATEWAYS);
  const requested: string[] = [], direct: string[] = [];
  let disabled = false;
  let silent = false;
  const page = new class extends EventTarget {
    get top() { return this; }
    location = new URL('https://afflom.github.io/VerdantUI/');
    document = { documentElement: { dataset: { prismIpnsBridge: '1' } } };
    postMessage(msg: { source: string; type: string; gateway: string; name: string; requestId: string }, origin: string) {
      assert.equal(origin, this.location.origin);
      assert.equal(msg.type, 'prism-ipns-read');
      assert.equal(msg.name, key.ipnsName);
      requested.push(msg.gateway);
      if (silent) return;
      const body = { ...msg, source: 'prism-extension', type: 'prism-ipns-result', ok: true, status: 200,
        contentType: 'application/vnd.ipfs.ipns-record', recordBase64: Buffer.from(record).toString('base64') };
      if (msg.gateway === 'inbrowser.link') body.recordBase64 = Buffer.from(flipOneBitInSignatureV2(record)).toString('base64');
      if (msg.gateway === 'dweb.link') Object.assign(body, { ok: false, status: 429, error: 'upstream' });
      if (disabled) Object.assign(body, { ok: false, status: 0, error: 'disabled' });
      queueMicrotask(() => {
        // A different origin must never settle the request, even with the correct request ID.
        this.dispatchEvent(Object.assign(new Event('message'), { origin: 'https://elsewhere.invalid',
          source: this, data: { ...body, ok: false, error: 'unexpected' } }));
        this.dispatchEvent(Object.assign(new Event('message'), { origin, source: this, data: body }));
      });
    }
  }();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: page });
  try {
    const fetchImpl = async (url: RequestInfo | URL) => {
      direct.push(new URL(String(url)).hostname);
      return new Response(new Uint8Array(record));
    };
    const race = () => raceGatewaysForNewestIpnsRecord(key.ipnsName, gateways, { fetchImpl });
    const result = await race();
    const expected = gateways.map(g => new URL(g.url).hostname).sort();
    assert.deepEqual(requested.sort(), expected);
    assert.deepEqual(direct, []);
    assert.equal(result.verifiedCount, 2);
    assert.equal(result.winner?.sequence, 7);
    assert.ok(result.refusedGateways.some(g => g.url === 'https://dweb.link' && g.reason.includes('429')));
    assert.ok(result.refusedGateways.some(g => g.url === 'https://inbrowser.link' && /signature/i.test(g.reason)));
    requested.length = 0;
    const cooldown = await race();
    assert.equal(requested.includes('dweb.link'), false);
    assert.ok(cooldown.refusedGateways.some(g => g.reason.includes('429 cooldown')));
    resetGatewayCooldowns();
    const custom = await raceGatewaysForNewestIpnsRecord(key.ipnsName, [
      { url: 'https://wick.example', kind: 'trustless-gateway' },
      { url: 'https://dweb.link/custom', kind: 'trustless-gateway' },
    ], { fetchImpl });
    assert.equal(custom.verifiedCount, 2);
    assert.deepEqual(direct.sort(), ['dweb.link', 'wick.example']);
    direct.length = 0;
    resetGatewayCooldowns();
    disabled = true;
    const next = await race();
    assert.deepEqual(direct.sort(), expected);
    assert.equal(next.verifiedCount, 4);
    silent = true;
    direct.length = 0;
    const staleMarker = await raceGatewaysForNewestIpnsRecord(key.ipnsName, gateways, { fetchImpl, timeoutMs: 25 });
    assert.equal(staleMarker.verifiedCount, 4);
    assert.deepEqual(direct.sort(), expected);
  } finally {
    resetGatewayCooldowns();
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
