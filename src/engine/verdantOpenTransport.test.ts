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
  packCarV1,
  publishIpnsRecordDelegated,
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
    let seenUrl = '';
    let seenContentType = '';
    await publishIpnsRecordDelegated(
      'https://routing.example',
      'k51qzi5uqu5dkkciu33khkzbcmxtyhn2hgdqyp6rv7s5egjlsdj6a20331234',
      new Uint8Array([1, 2, 3, 4]),
      (async (u: RequestInfo | URL, init?: RequestInit) => {
        seenUrl = String(u);
        seenContentType = (init?.headers as Record<string, string>)?.['Content-Type'] ?? '';
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    );
    assert.ok(seenUrl.includes('/routing/v1/ipns/k51qzi5uqu5'));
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
});
