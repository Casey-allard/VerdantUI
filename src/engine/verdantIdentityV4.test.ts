import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  VERDANT_PIN_ACTION,
  approveGatewayLink,
  completeGatewayLink,
  createDualPrismBus,
  createGatewayLinkOffer,
  createOpenMailboxPrismBus,
  createSovereignPrismIdentity,
  listIdentityDevices,
  loadPrismIdModule,
  requestGatewayLink,
  revokeLinkedDevice,
  signVerdantPin,
  verifyVerdantPinSignature,
} from './verdantIdentityV4';

describe('verdantIdentityV4 (prism/identity/4 + VE-88 + arbitrary gateways)', () => {
  it('links Gateway B under Gateway A Prism ID via 6-digit code without exposing root key, and refuses wrong code', async () => {
    const gatewayA = await createSovereignPrismIdentity({ deviceClass: 'mobile', protection: 'platform' });
    const now = Date.now();

    // Step 1: Gateway A offers a link (QR + prism-link: URI)
    const offerBundle = await createGatewayLinkOffer(gatewayA, {
      now,
      ttlMs: 300_000,
      role: 'member',
    });
    assert.ok(offerBundle.uri.startsWith('prism-link:'));
    assert.ok(offerBundle.qr.size > 0);

    // Step 2: Gateway B creates its OWN origin-scoped device key and answers the offer
    const joinBundle = await requestGatewayLink(offerBundle.uri, {
      deviceClass: 'browser',
      protection: 'software',
    });
    assert.notEqual(joinBundle.device.id, gatewayA.device.id);
    assert.match(joinBundle.confirmCode, /^\d{6}$/);

    // Wrong 6-digit code MUST be refused without burning the offer
    const wrongCode = joinBundle.confirmCode === '000000' ? '111111' : '000000';
    await assert.rejects(
      () => approveGatewayLink(gatewayA, offerBundle.pending, joinBundle.request, wrongCode, now + 1000),
      /refused/i,
    );
    assert.equal(offerBundle.pending.used, false);

    // Step 3: Human confirms the exact 6-digit code on Gateway A
    const { session: updatedA, response } = await approveGatewayLink(
      gatewayA,
      offerBundle.pending,
      joinBundle.request,
      joinBundle.confirmCode,
      now + 2000,
    );
    assert.equal(offerBundle.pending.used, true);

    // Step 4: Gateway B completes linking and resolves the EXACT same Prism ID
    const gatewayB = await completeGatewayLink(joinBundle.device, joinBundle.offer, response);
    assert.equal(gatewayB.prism, gatewayA.prism);
    assert.equal(gatewayB.device.id, joinBundle.device.id);

    const { devices } = await listIdentityDevices(updatedA.prism, updatedA.log);
    assert.equal(devices.filter((d) => d.active).length, 2);
  });

  it('signs and verifies VE-88 verdant/pin-signature/1 offline and refuses tampering, wrong pin, or revoked device', async () => {
    const gatewayA = await createSovereignPrismIdentity({ deviceClass: 'mobile' });
    const now = Date.now();

    // Link Gateway B as a scoped delegate allowed ONLY to sign verdant/pin/1
    const offerBundle = await createGatewayLinkOffer(gatewayA, {
      now,
      role: 'delegate',
      scope: [VERDANT_PIN_ACTION],
    });
    const joinBundle = await requestGatewayLink(offerBundle.uri, { deviceClass: 'browser' });
    const { session: sessionA, response } = await approveGatewayLink(
      gatewayA,
      offerBundle.pending,
      joinBundle.request,
      joinBundle.confirmCode,
      now + 500,
    );
    const gatewayB = await completeGatewayLink(joinBundle.device, joinBundle.offer, response);

    const pin = {
      name: 'stitch://verdant/studio',
      capsuleKappa: '9d8df990ea2dbc4b7347f0d449c60b7017cdc081716f2fa31349383b79622ba2',
      head: 'refs/heads/main',
      commit: '9c0ce879dacedaa0db266eea98eb959afea427e0',
      parentCapsuleKappa: '36349e198411a5688097a712768864249d4b1a993d8e483c86b031ff97031568',
    };

    // Gateway B signs the pin offline — records Gateway B as the linked device signer
    const pinSig = await signVerdantPin(gatewayB, pin, now + 1000);
    const ok = await verifyVerdantPinSignature(pinSig, { ...pin, expectedPrism: gatewayA.prism });
    assert.equal(ok.ok, true);
    assert.equal(ok.signerDeviceId, gatewayB.device.id);
    assert.equal(ok.role, 'delegate');

    // Refuses a pin with a different capsule or parent
    const wrongParent = await verifyVerdantPinSignature(pinSig, {
      ...pin,
      parentCapsuleKappa: '0000000000000000000000000000000000000000000000000000000000000000',
    });
    assert.equal(wrongParent.ok, false);

    // Refuses a signature claimed to belong to another Prism ID
    const otherPrism = await createSovereignPrismIdentity();
    const wrongPrism = await verifyVerdantPinSignature(pinSig, {
      ...pin,
      expectedPrism: otherPrism.prism,
    });
    assert.equal(wrongPrism.ok, false);

    // Gateway A revokes Gateway B; once the merged log includes the revocation, B's pin signature is REFUSED
    const revokedA = await revokeLinkedDevice(sessionA, gatewayB.device.id);
    const afterRevoke = await verifyVerdantPinSignature(pinSig, pin, {
      mergedRecords: [...revokedA.log.values()],
    });
    assert.equal(afterRevoke.ok, false);
  });

  it('bridges pure IPFS/IPNS Trustless Gateway + Delegated Routing V1 mailbox bus beside a secondary bus', async () => {
    const mod = await loadPrismIdModule();
    const memoryBus = mod.createMemoryBus();
    const blocks = new Map<string, Uint8Array>();
    const ipnsRecords = new Map<string, Uint8Array>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.startsWith('/ipfs/')) {
        const cid = decodeURIComponent(url.pathname.slice('/ipfs/'.length));
        if (init?.method === 'PUT') {
          blocks.set(cid, new Uint8Array(init.body as ArrayBuffer));
          return new Response(JSON.stringify({ ok: true, cid }), { status: 200 });
        }
        const b = blocks.get(cid);
        if (!b) return new Response('not found', { status: 404 });
        return new Response(b.slice(), { status: 200, headers: { 'content-type': 'application/vnd.ipld.raw' } });
      }
      if (url.pathname.startsWith('/routing/v1/ipns/')) {
        const name = decodeURIComponent(url.pathname.slice('/routing/v1/ipns/'.length));
        if (init?.method === 'PUT') {
          ipnsRecords.set(name, new Uint8Array(init.body as ArrayBuffer));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
      }
      if (url.pathname.startsWith('/ipns/')) {
        const name = decodeURIComponent(url.pathname.slice('/ipns/'.length));
        const r = ipnsRecords.get(name);
        if (!r) return new Response('not found', { status: 404 });
        return new Response(r.slice(), { status: 200, headers: { 'content-type': 'application/vnd.ipfs.ipns-record' } });
      }
      return new Response('not found', { status: 404 });
    };

    const openBus = createOpenMailboxPrismBus({
      endpointUrl: 'https://peer.example:443',
      fetchImpl: mockFetch,
      pollIntervalMs: 5000,
    });
    const dualBus = createDualPrismBus([openBus, memoryBus]);

    const received: string[] = [];
    const unsub = dualBus.subscribe('prism-public-log:test', (bytes) => {
      received.push(new TextDecoder().decode(bytes));
    });

    await dualBus.publish('prism-public-log:test', new TextEncoder().encode('hello-ipfs-ipns-mailbox'));
    await dualBus.publish('prism-public-log:test', new TextEncoder().encode('second-ipns-frame'));
    await new Promise((r) => setTimeout(r, 20));

    // Dual publish emits each frame once to subscribers (deduplicated across both buses)
    assert.deepEqual(received, ['hello-ipfs-ipns-mailbox', 'second-ipns-frame']);

    // Offline catch-up via standard /ipns/<name>?format=ipns-record + /ipfs/<cid>?format=raw chain walk
    const retained = await dualBus.retained('prism-public-log:test');
    assert.equal(retained.length, 2);
    assert.equal(new TextDecoder().decode(retained[0]), 'hello-ipfs-ipns-mailbox');
    assert.equal(new TextDecoder().decode(retained[1]), 'second-ipns-frame');

    unsub();
    dualBus.close?.();
  });
});
