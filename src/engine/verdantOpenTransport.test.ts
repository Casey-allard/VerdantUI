import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PeerLinkStateMachine,
  computeCidV1Raw,
  createEd25519IpnsKeypair,
  createSignedIpnsV2Record,
  discoverDnsLinks,
  encodeIdentityCidV1,
  fetchVerifiedCarFromGateway,
  fetchVerifiedCidBlock,
  getGatewayCooldownRemainingMs,
  isGatewayRateLimited,
  markGatewayRateLimited,
  packCarV1,
  publishIpnsRecordDelegated,
  resetGatewayCooldowns,
  unpackAndVerifyCarV1,
  verifyAndDecodeIpnsV2Record,
  verifyCidV1RawBytes,
} from './verdantOpenTransport';

describe('Verdant Open-Internet Transport — CIDv1, CARv1, Trustless Gateway, DoH & 4-State Link Upgrade', () => {
  it('encodes CIDv1 raw+sha2-256, packs/unpacks CARv1, and refuses tampered gateway bytes', async () => {
    const blockA = new TextEncoder().encode('verdant-envelope-v2-block-a');
    const blockB = new TextEncoder().encode('verdant-envelope-v2-block-b');

    const cidA = await computeCidV1Raw(blockA);
    assert.ok(cidA.cid.startsWith('b'));
    assert.equal(await verifyCidV1RawBytes(cidA.cid, blockA), true);
    assert.equal(await verifyCidV1RawBytes(cidA.cid, blockB), false);

    // Pack and verify CARv1 round-trip
    const { carBytes, rootCids } = await packCarV1([blockA, blockB]);
    assert.equal(rootCids[0], cidA.cid);
    const unpacked = await unpackAndVerifyCarV1(carBytes);
    assert.equal(unpacked.length, 2);
    assert.equal(unpacked[0].cid, cidA.cid);
    assert.equal(new TextDecoder().decode(unpacked[1].bytes), 'verdant-envelope-v2-block-b');

    // Tampering with a single byte inside the CAR is cryptographically refused
    const tamperedCar = new Uint8Array(carBytes);
    tamperedCar[tamperedCar.byteLength - 1] ^= 0xff;
    await assert.rejects(() => unpackAndVerifyCarV1(tamperedCar), /digest mismatch/);

    // Trustless Gateway client verifies raw blocks & CAR archives, refuses forged responses
    const okBlock = await fetchVerifiedCidBlock(
      'https://gateway.example',
      cidA.cid,
      (async () => new Response(blockA, { status: 200 })) as typeof fetch,
    );
    assert.deepEqual(okBlock, blockA);

    await assert.rejects(
      () =>
        fetchVerifiedCidBlock(
          'https://gateway.example',
          cidA.cid,
          (async () => new Response(blockB, { status: 200 })) as typeof fetch,
        ),
      /failed CIDv1 SHA-256 verification/,
    );

    const okCar = await fetchVerifiedCarFromGateway(
      'https://gateway.example',
      cidA.cid,
      (async () => new Response(Buffer.from(carBytes), { status: 200 })) as typeof fetch,
    );
    assert.equal(okCar.length, 2);
  });

  it('supports Delegated Routing V1 IPNS PUT and RFC 8484 DoH DNSLink discovery', async () => {
    const targetKp = await createEd25519IpnsKeypair();
    let seenUrl = '';
    let seenContentType = '';
    await publishIpnsRecordDelegated(
      'https://routing.example',
      targetKp.ipnsName,
      new Uint8Array([1, 2, 3, 4]),
      (async (u: RequestInfo | URL, init?: RequestInit) => {
        seenUrl = String(u);
        seenContentType = (init?.headers as Record<string, string>)?.['Content-Type'] ?? '';
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    );
    assert.ok(seenUrl.includes(`/routing/v1/ipns/${targetKp.ipnsName.slice(0, 11)}`));
    assert.equal(seenContentType, 'application/vnd.ipfs.ipns-record');

    const links = await discoverDnsLinks(
      'verdant.example',
      'https://dns.example/dns-query',
      (async () =>
        new Response(
          JSON.stringify({
            Answer: [
              { data: '"dnslink=/ipns/k51qzi5uqu5example"' },
              { data: '"v=spf1 -all"' },
              { data: '"dnslink=/ipfs/bafkreiexample"' },
            ],
          }),
          { status: 200 },
        )) as typeof fetch,
    );
    assert.deepEqual(links, ['/ipns/k51qzi5uqu5example', '/ipfs/bafkreiexample']);
  });

  it('enforces the 4-state peer link upgrade machine and refuses illegal transitions', () => {
    const link = new PeerLinkStateMachine();
    assert.equal(link.getState(), 'none');
    assert.throws(() => link.transition('begin-upgrade'), /illegal peer link transition/);

    assert.equal(link.transition('connect-mailbox'), 'mailbox');
    assert.equal(link.transition('begin-upgrade'), 'upgrading');
    // Failed WebRTC upgrade cleanly falls back to mailbox without disconnecting
    assert.equal(link.transition('upgrade-failed'), 'mailbox');

    assert.equal(link.transition('begin-upgrade'), 'upgrading');
    assert.equal(link.transition('upgrade-confirmed'), 'direct');
    // Lost direct path returns cleanly to mailbox fallback
    assert.equal(link.transition('direct-lost'), 'mailbox');
    assert.equal(link.transition('disconnect'), 'none');
  });

  it('signs and verifies Ed25519 IPNS V2 records with embedded identity-CIDv1 payloads and refuses tampering', async () => {
    const kp = await createEd25519IpnsKeypair();
    assert.ok(kp.ipnsName.startsWith('k51'));
    const payload = new TextEncoder().encode(JSON.stringify({ schema: 'verdant/envelope/2', body: 'hello-ipns' }));
    const idCid = encodeIdentityCidV1(payload);
    assert.ok(idCid.startsWith('bafkq'));

    const record = await createSignedIpnsV2Record({
      privateKeyJwk: kp.privateKeyJwk,
      value: `/ipfs/${idCid}`,
      sequence: 7,
    });
    const decoded = await verifyAndDecodeIpnsV2Record(kp.ipnsName, record);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.sequence, 7);
    assert.deepEqual(decoded.embeddedBytes, payload);

    // Tampering any byte in the signed record MUST be refused
    const tampered = record.slice();
    tampered[tampered.length - 3] ^= 0xff;
    const bad = await verifyAndDecodeIpnsV2Record(kp.ipnsName, tampered);
    assert.equal(bad.ok, false);
  });

  it('publishIpnsRecordDelegated retries transient 429 (honoring Retry-After) and 503 before succeeding', async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const fakeFetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '0.2' },
        });
      }
      if (attempts === 2) {
        return new Response('unavailable', { status: 503 });
      }
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;

    await publishIpnsRecordDelegated(
      'https://delegated-ipfs.dev',
      'k51qzi5uqu5example',
      new Uint8Array([1, 2, 3]),
      fakeFetch,
      {
        maxAttempts: 4,
        baseDelayMs: 350,
        sleepImpl: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    assert.equal(attempts, 3);
    assert.equal(sleeps.length, 2);
    assert.equal(sleeps[0], 200);
    assert.ok(sleeps[1] >= 700 && sleeps[1] < 800, `expected 2nd attempt backoff ~700ms, got ${sleeps[1]}`);
  });

  it('publishIpnsRecordDelegated retries network TypeErrors until exhausted and fails fast on 400', async () => {
    resetGatewayCooldowns();
    try {
      const netSleeps: number[] = [];
      let netAttempts = 0;
      const failingFetch = (async () => {
        netAttempts += 1;
        throw new TypeError('network down');
      }) as unknown as typeof fetch;

      await assert.rejects(
        publishIpnsRecordDelegated(
          'https://delegated-ipfs.dev',
          'k51qzi5uqu5example',
          new Uint8Array([9]),
          failingFetch,
          {
            maxAttempts: 3,
            baseDelayMs: 10,
            sleepImpl: async (ms) => {
              netSleeps.push(ms);
            },
          },
        ),
        /network down/,
      );
      assert.equal(netAttempts, 3);
      assert.equal(netSleeps.length, 2);

      // Clear opaque TypeError cooldown before testing HTTP 400 on the same origin
      resetGatewayCooldowns();

      const badReqSleeps: number[] = [];
      let badReqAttempts = 0;
      const badReqFetch = (async () => {
        badReqAttempts += 1;
        return new Response('bad request', { status: 400 });
      }) as unknown as typeof fetch;

      await assert.rejects(
        publishIpnsRecordDelegated(
          'https://delegated-ipfs.dev',
          'k51qzi5uqu5example',
          new Uint8Array([9]),
          badReqFetch,
          {
            maxAttempts: 4,
            baseDelayMs: 10,
            sleepImpl: async (ms) => {
              badReqSleeps.push(ms);
            },
          },
        ),
        /HTTP 400/,
      );
      assert.equal(badReqAttempts, 1);
      assert.equal(badReqSleeps.length, 0);
    } finally {
      resetGatewayCooldowns();
    }
  });

  it('CR-7: fails fast without sleeping on 429 Retry-After > 15s and surfaces Settings recovery guidance on CORS TypeError', async () => {
    resetGatewayCooldowns();
    try {
      const longSleeps: number[] = [];
      let longAttempts = 0;
      const rateLimitedFetch = (async () => {
        longAttempts += 1;
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '79963' },
        });
      }) as unknown as typeof fetch;

      await assert.rejects(
        publishIpnsRecordDelegated(
          'https://delegated-ipfs.dev',
          'k51qzi5uqu5example',
          new Uint8Array([1, 2]),
          rateLimitedFetch,
          {
            maxAttempts: 4,
            baseDelayMs: 50,
            sleepImpl: async (ms) => {
              longSleeps.push(ms);
            },
          },
        ),
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          assert.match(msg, /429/);
          assert.match(msg, /Retry-After:\s*79963s/);
          assert.match(msg, /ipnsRoutingUrl/);
          assert.match(msg, /openMailboxUrl/);
          assert.match(msg, /Settings/);
          return true;
        },
      );
      assert.equal(longAttempts, 1, 'Retry-After > 15s must fail fast on attempt 1');
      assert.equal(longSleeps.length, 0, 'Retry-After > 15s must never sleep');

      // Reset per-origin 429 cooldown before exercising the CORS TypeError path on the same origin.
      resetGatewayCooldowns();

      // Default TypeError handling performs at most 1 fast retry (2 attempts total) and explains CORS 429 + Settings recovery
      const corsSleeps: number[] = [];
      let corsAttempts = 0;
      const corsFetch = (async () => {
        corsAttempts += 1;
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch;

      await assert.rejects(
        publishIpnsRecordDelegated(
          'https://delegated-ipfs.dev',
          'k51qzi5uqu5example',
          new Uint8Array([1, 2]),
          corsFetch,
          {
            baseDelayMs: 25,
            sleepImpl: async (ms) => {
              corsSleeps.push(ms);
            },
          },
        ),
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          assert.match(msg, /CORS/i);
          assert.match(msg, /429/);
          assert.match(msg, /ipnsRoutingUrl/);
          assert.match(msg, /openMailboxUrl/);
          return true;
        },
      );
      assert.equal(corsAttempts, 2, 'default TypeError should do at most 1 fast retry');
      assert.equal(corsSleeps.length, 1);
    } finally {
      resetGatewayCooldowns();
    }
  });

  it('SH-2: enforces per-origin HTTP 429 cooldown (60s fallback, 24h cap) and skips network publish calls while cooled', async () => {
    resetGatewayCooldowns();
    try {
      const origin = 'https://cooldown-publish.example';
      const now = Date.now();
      const fallbackMs = markGatewayRateLimited(origin, null, now);
      assert.equal(fallbackMs, 60_000);
      assert.equal(isGatewayRateLimited(origin, now + 30_000), true);
      assert.equal(isGatewayRateLimited(origin, now + 60_001), false);

      const cappedMs = markGatewayRateLimited(origin, String(365 * 86400), now);
      assert.equal(cappedMs, 24 * 60 * 60 * 1000);
      assert.equal(getGatewayCooldownRemainingMs(origin, now), 24 * 60 * 60 * 1000);

      let networkCalls = 0;
      const neverCalledFetch = (async () => {
        networkCalls += 1;
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch;

      await assert.rejects(
        publishIpnsRecordDelegated(
          origin,
          'k51qzi5uqu5example',
          new Uint8Array([1, 2, 3]),
          neverCalledFetch,
        ),
        (err: unknown) => /429 cooldown/i.test(err instanceof Error ? err.message : String(err)),
      );
      assert.equal(networkCalls, 0, 'active 429 cooldown must skip delegated PUT fetches');
    } finally {
      resetGatewayCooldowns();
    }
  });
});
