import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ObserverStreamBus } from './observerStreamBus';
import { VerdantHoloHost } from '../host/verdantHoloHost';
import {
  CATALOG_PIN_SPEC,
  KERNEL_CHUNK_BYTES,
  KERNEL_PIN_SPEC,
  STCH2_HEADER_BYTES,
  STCH2_MAGIC,
  attachKernelChannel,
  checkCatalogPin,
  checkKeylessKernelRecord,
  createKernelCatalog,
  createKernelCustody,
  createMemoryKernelStore,
  createPrismIdentity,
  createSelfVerifiedKernelRecord,
  kernelShardByteLen,
  parseCatalogPin,
  parseKernelPin,
  recoverStch2KofN,
  sha256Hex,
  shardStch2KofN,
  signJournalBatch,
  verifyCapsuleFromDataShards,
  verifyJournalBatch,
  verifyStch2Shard,
  type KernelDataChannelLike,
  type VerdantHistoryPinV2,
} from './stitchKernelCustody';

function createChannelPair(): [
  KernelDataChannelLike & { maxMessage: number },
  KernelDataChannelLike & { maxMessage: number },
] {
  const listenersA: Array<(evt: { data: unknown }) => void> = [];
  const listenersB: Array<(evt: { data: unknown }) => void> = [];
  const a = {
    bufferedAmount: 0,
    maxMessage: 0,
    send(data: string | Uint8Array) {
      const len = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
      if (len > a.maxMessage) a.maxMessage = len;
      const copy = typeof data === 'string' ? data : new Uint8Array(data);
      queueMicrotask(() => {
        for (const fn of listenersB) fn({ data: copy });
      });
    },
    addEventListener(type: string, fn: (evt: { data: unknown }) => void) {
      if (type === 'message') listenersA.push(fn);
    },
  };
  const b = {
    bufferedAmount: 0,
    maxMessage: 0,
    send(data: string | Uint8Array) {
      const len = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
      if (len > b.maxMessage) b.maxMessage = len;
      const copy = typeof data === 'string' ? data : new Uint8Array(data);
      queueMicrotask(() => {
        for (const fn of listenersA) fn({ data: copy });
      });
    },
    addEventListener(type: string, fn: (evt: { data: unknown }) => void) {
      if (type === 'message') listenersB.push(fn);
    },
  };
  return [a, b];
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 25));

describe('STCH2_RS codec, OPFS custody, WebRTC peer exchange, and VE-24 journals', () => {
  it('shards a capsule to 4-of-8 STCH2_RS and recovers byte-identically from 4 parity shards alone', async () => {
    const capsule = new Uint8Array(70_123);
    for (let i = 0; i < capsule.length; i++) capsule[i] = (i * 37 + 13) & 0xff;
    const expectedKappa = await sha256Hex(capsule);

    const shards = await shardStch2KofN(capsule, 4, 8);
    assert.equal(shards.length, 8);
    for (let i = 0; i < 8; i++) {
      const raw = shards[i].rawBytes;
      assert.equal(new TextDecoder().decode(raw.subarray(0, 8)), STCH2_MAGIC);
      assert.equal(raw[8], 4);
      assert.equal(raw[9], 8);
      assert.equal(raw[10], i);
      assert.equal(raw.byteLength, STCH2_HEADER_BYTES + Math.ceil(capsule.byteLength / 4));
      const verified = await verifyStch2Shard(raw, expectedKappa);
      assert.equal(verified.manifestRootHex, expectedKappa);
    }

    // VE-84 parity-only recovery (shards 4, 5, 6, 7 alone!)
    const parityOnly = await recoverStch2KofN(shards.slice(4).map((s) => s.rawBytes));
    assert.equal(parityOnly.manifestRootHex, expectedKappa);
    assert.deepEqual(parityOnly.capsuleBytes, capsule);

    // Mixed subset recovery (shards 0, 2, 5, 7)
    const mixed = await recoverStch2KofN([
      shards[0].rawBytes,
      shards[2].rawBytes,
      shards[5].rawBytes,
      shards[7].rawBytes,
    ]);
    assert.deepEqual(mixed.capsuleBytes, capsule);

    // Tampering a single bit is explicitly refused
    const tampered = new Uint8Array(shards[4].rawBytes);
    tampered[tampered.length - 1] ^= 1;
    await assert.rejects(() => verifyStch2Shard(tampered, expectedKappa), /SHA-256 mismatch/);
    await assert.rejects(() => recoverStch2KofN(shards.slice(0, 3).map((s) => s.rawBytes)), /insufficient/);

    // Verified-shard selection: every 4-of-8 combination opens, and a corrupt shard offered first
    // (data shard 0 tampered) is skipped while the remaining verified shards still rebuild.
    for (let mask = 0; mask < 256; mask++) {
      const pick = shards.filter((_, i) => (mask >> i) & 1);
      if (pick.length !== 4) continue;
      const r = await recoverStch2KofN(pick.map((s) => s.rawBytes), expectedKappa);
      assert.equal(r.manifestRootHex, expectedKappa);
    }
    const bad0 = new Uint8Array(shards[0].rawBytes);
    bad0[bad0.length - 1] ^= 1;
    const healed = await recoverStch2KofN([bad0, ...shards.slice(1).map((s) => s.rawBytes)], expectedKappa);
    assert.deepEqual(healed.capsuleBytes, capsule);
    await assert.rejects(
      () => recoverStch2KofN([bad0, ...shards.slice(1, 4).map((s) => s.rawBytes)], expectedKappa),
      /insufficient.*skipped 1/,
    );
  });

  it('enforces verdant/git-history-pin/2 stitch://verdant/ URIs and refuses GitHub names', async () => {
    const capsule = new TextEncoder().encode('verdant-ui-kernel-capsule-v0.15.0');
    const kappa = await sha256Hex(capsule);
    const pin = parseKernelPin({
      spec: KERNEL_PIN_SPEC,
      name: 'stitch://verdant/verdant-ui',
      capsuleKappa: kappa,
      capsuleByteLen: capsule.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
      mirrors: ['https://github.com/afflom/VerdantUI'],
    });
    assert.equal(pin.name, 'stitch://verdant/verdant-ui');
    assert.equal(kernelShardByteLen(pin), STCH2_HEADER_BYTES + Math.ceil(capsule.byteLength / 4));

    assert.throws(
      () =>
        parseKernelPin({
          spec: KERNEL_PIN_SPEC,
          name: 'https://github.com/afflom/VerdantUI',
          capsuleKappa: kappa,
          capsuleByteLen: capsule.byteLength,
          dataShardsK: 4,
          totalShardsN: 8,
        }),
      /stitch:\/\/verdant\//,
    );
  });

  it('exchanges shards over WebRTC verdant-kernel-v1 in <=16 KiB chunks, refuses corrupt/wrong/budget peers, and restores cleanly', async () => {
    const capsule = new Uint8Array(96_000);
    for (let i = 0; i < capsule.length; i++) capsule[i] = (i * 19 + 7) & 0xff;
    const kappa = await sha256Hex(capsule);
    const shards = await shardStch2KofN(capsule, 4, 8);
    const pin: VerdantHistoryPinV2 = {
      spec: KERNEL_PIN_SPEC,
      name: 'stitch://verdant/verdant-ui',
      capsuleKappa: kappa,
      capsuleByteLen: capsule.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
    };

    const seederStore = createMemoryKernelStore();
    const seeder = createKernelCustody({ store: seederStore });
    await seeder.addPin(pin);
    for (const s of shards) await seeder.addShard(s.rawBytes);

    // 1. Peer holding only parity shards 4..7 fetches data shards 0..3 over <=16 KiB messages
    const peer = createKernelCustody({ store: createMemoryKernelStore() });
    await peer.addPin(pin);
    for (let i = 4; i < 8; i++) await peer.addShard(shards[i].rawBytes);

    const [left, right] = createChannelPair();
    const seederSide = attachKernelChannel(left, seeder);
    const peerSide = attachKernelChannel(right, peer);
    seederSide.announce();
    await flushMicrotasks();

    const fetched = await peerSide.fillFromPeer();
    assert.equal(fetched.length, 4);
    assert.ok(fetched.every((s) => s.index < 4));
    assert.ok(left.maxMessage <= KERNEL_CHUNK_BYTES, `exceeded 16 KiB chunk ceiling: ${left.maxMessage}`);

    const heldData = new Map<number, Uint8Array>();
    for (let i = 0; i < 4; i++) heldData.set(i, (await peer.readShardBytes(kappa, i))!);
    const checked = await verifyCapsuleFromDataShards(pin, heldData);
    assert.equal(checked.checked, true);
    assert.equal(checked.capsuleKappa, kappa);

    // 2. Corrupted shard from malicious peer is refused
    const [victimCh, evilCh] = createChannelPair();
    const victim = createKernelCustody({ store: createMemoryKernelStore() });
    await victim.addPin(pin);
    const victimSide = attachKernelChannel(victimCh, victim, { idleMs: 100 });
    evilCh.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(String(data)) as { t: string; capsuleKappa: string; index: number };
      if (msg.t !== 'want') return;
      const bad = new Uint8Array(shards[0].rawBytes);
      bad[bad.length - 1] ^= 0xff;
      evilCh.send(JSON.stringify({ t: 'shard', capsuleKappa: msg.capsuleKappa, index: 0, bytes: bad.byteLength }));
      for (let at = 0; at < bad.byteLength; at += KERNEL_CHUNK_BYTES) {
        evilCh.send(bad.subarray(at, at + KERNEL_CHUNK_BYTES));
      }
    });
    await assert.rejects(() => victimSide.want(kappa, 0), /SHA-256 mismatch/);

    // 3. Budget-exhausted seeder explicitly answers refuse
    const poor = createKernelCustody({
      store: createMemoryKernelStore(),
      budgetOverrides: { transferBytes: 1 },
    });
    await poor.addPin(pin);
    await poor.addShard(shards[0].rawBytes);
    const [pCh, qCh] = createChannelPair();
    attachKernelChannel(pCh, poor);
    const asker = createKernelCustody({ store: createMemoryKernelStore() });
    await asker.addPin(pin);
    await assert.rejects(() => attachKernelChannel(qCh, asker).want(kappa, 0), /refused/);

    // 4. Restore re-verifies every stored shard cleanly
    const reopened = createKernelCustody({ store: seederStore });
    const restored = await reopened.restore();
    assert.equal(restored.length, 1);
    assert.equal(restored[0].held.length, 8);
  });

  it('signs and verifies VE-24 journal batches gated by verdant-ui.holo (admits same prism:id, refuses cross prism:id)', async () => {
    const bus = new ObserverStreamBus();
    const holoHost = new VerdantHoloHost(bus);
    const holoBytes = new Uint8Array(readFileSync(join(process.cwd(), 'app/.prism/build/verdant-ui.holo')));
    await holoHost.loadFromBytes(holoBytes);

    const alex = await createPrismIdentity({ slug: 'alex', carrier: 'browser' });
    const bob = await createPrismIdentity({ slug: 'bob', carrier: 'phone' });
    const batch = await signJournalBatch(alex, [
      { seq: 1, at: '2026-11-28T19:30:00Z', kind: 'prism.publish', payload: { title: 'Meadow' } },
    ]);

    const sameId = await verifyJournalBatch(batch, alex.prismId, holoHost);
    assert.equal(sameId.ok, true);
    assert.equal(sameId.refused, false);

    const crossId = await verifyJournalBatch(batch, bob.prismId, holoHost);
    assert.equal(crossId.ok, false);
    assert.equal(crossId.refused, true);
    assert.match(crossId.reason, /cross prism-id sync forbidden/);

    // Verify new Lean-proved holo routes end-to-end
    assert.equal((await holoHost.verifyHostCarrier(alex.prismId, ['github'])).refused, true);
    assert.equal((await holoHost.verifyHostCarrier(alex.prismId, ['github', 'browser'])).ok, true);
    assert.equal((await holoHost.verifyPinUri('stitch://verdant/verdant-ui')).ok, true);
    assert.equal((await holoHost.verifyPinUri('https://github.com/afflom/VerdantUI')).refused, true);
    assert.equal(
      (await holoHost.verifyContributorStanding('prism:agent', alex.prismId, `prism:agent=${alex.prismId}`)).ok,
      true,
    );
    assert.equal(
      (await holoHost.verifyMirrorRelease(alex.prismId, alex.prismId, 15, 0, '0.15.0')).ok,
      true,
    );
    assert.equal(
      (
        await holoHost.verifyRelayMcpDelivery({
          frames: 1,
          receivedFrames: 1,
          bytes: 64,
          receivedBytes: 64,
          digestVerified: true,
          utf8Verified: true,
          envelopeVerified: true,
          sessionVerified: true,
          consentVerified: true,
          agentPrismId: 'prism:agent',
          maintainerPrismId: alex.prismId,
          link: `prism:agent=${alex.prismId}`,
          audience: 'verdant-ui',
          replay: 'unseen',
          skewMs: 1000,
          scopeGranted: true,
        })
      ).ok,
      true,
    );

    // VE-85 Keyless Kernel Admission (`VS-279..VS-287`, `REQ-KERNEL-MAINTAINER`)
    const catalog = createKernelCatalog();
    const gKappa = 'a'.repeat(64);
    const v2Kappa = 'b'.repeat(64);
    const forkKappa = 'c'.repeat(64);

    // 1. Signed kernel refused
    const signed = {
      ...createSelfVerifiedKernelRecord({
        kappa: gKappa,
        checks: [{ name: 'prism-code-check', kappa: gKappa, verdict: 'passed' }],
      }),
      signature: 'deadbeef',
    };
    assert.equal(catalog.admit(signed).refused, true);
    assert.match(catalog.admit(signed).message, /keyless/);

    // 2. Non-observer maintainer refused (`VS-287`)
    const wrongMaint = {
      ...createSelfVerifiedKernelRecord({
        kappa: gKappa,
        checks: [{ name: 'prism-code-check', kappa: gKappa, verdict: 'passed' }],
      }),
      maintainer: 'prism:alex',
    };
    assert.equal(catalog.admit(wrongMaint).refused, true);
    assert.match(catalog.admit(wrongMaint).message, /only maintainer is the Verdant Observer/);

    // 3. Keyless genesis verified by its own Observer admitted
    const genesisRec = createSelfVerifiedKernelRecord({
      kappa: gKappa,
      checks: [{ name: 'prism-code-check', kappa: gKappa, verdict: 'passed' }],
    });
    assert.equal(checkKeylessKernelRecord(genesisRec, gKappa).ok, true);
    assert.equal(catalog.admit(genesisRec).ok, true);
    assert.equal(catalog.head(), gKappa);

    // 4. Successor verified by external verifier refused; verified by current kernel Observer admitted
    const externalVer = createSelfVerifiedKernelRecord({
      kappa: v2Kappa,
      genesisKappa: gKappa,
      parent: gKappa,
      verifier: v2Kappa,
      checks: [{ name: 'prism-code-check', kappa: v2Kappa, verdict: 'passed' }],
    });
    assert.equal(catalog.admit(externalVer).refused, true);
    assert.match(catalog.admit(externalVer).message, /not by the Observer of the current kernel/);

    const validNext = createSelfVerifiedKernelRecord({
      kappa: v2Kappa,
      genesisKappa: gKappa,
      parent: gKappa,
      verifier: gKappa,
      checks: [{ name: 'prism-code-check', kappa: v2Kappa, verdict: 'passed' }],
    });
    assert.equal(catalog.admit(validNext).ok, true);
    assert.equal(catalog.head(), v2Kappa);

    // 5. Forked successor deriving from stale genesis refused
    const forked = createSelfVerifiedKernelRecord({
      kappa: forkKappa,
      genesisKappa: gKappa,
      parent: gKappa,
      verifier: v2Kappa,
      checks: [{ name: 'prism-code-check', kappa: forkKappa, verdict: 'passed' }],
    });
    assert.equal(catalog.admit(forked).refused, true);
    assert.match(catalog.admit(forked).message, /not from the current kernel/);

    // 6. Lean-proved holo route parity
    assert.equal(
      (
        await holoHost.verifyKernelAdmission({
          signed: false,
          maintainer: 'observer',
          checksPassed: true,
          isGenesis: true,
          parentMatchesHead: true,
          verifierMatchesRequired: true,
        })
      ).ok,
      true,
    );
    assert.equal(
      (
        await holoHost.verifyKernelAdmission({
          signed: true,
          maintainer: 'observer',
          checksPassed: true,
          isGenesis: true,
          parentMatchesHead: true,
          verifierMatchesRequired: true,
        })
      ).refused,
      true,
    );
    assert.equal(
      (
        await holoHost.verifyKernelAdmission({
          signed: false,
          maintainer: 'prism:alex',
          checksPassed: true,
          isGenesis: true,
          parentMatchesHead: true,
          verifierMatchesRequired: true,
        })
      ).refused,
      true,
    );

    // 7. VE-86 strict verdant/catalog-pin/1 (deny_unknown_fields, zero relay/mirror/URL fields)
    const validCatalog = parseCatalogPin({
      spec: CATALOG_PIN_SPEC,
      name: 'stitch://verdant/verdant-ui/catalog',
      kernel: {
        name: 'stitch://verdant/verdant-ui',
        capsuleKappa: gKappa,
        visibility: 'shared',
      },
      entries: [
        { name: 'stitch://verdant/verdant-ui/holo', capsuleKappa: v2Kappa, visibility: 'shared' },
        { name: 'stitch://verdant/verdant-ui/notes', capsuleKappa: forkKappa, visibility: 'private' },
      ],
    });
    const checkedCatalog = await checkCatalogPin(validCatalog, gKappa, holoHost);
    assert.equal(checkedCatalog.ok, true);
    assert.equal(checkedCatalog.catalogKappa.length, 64);

    // Carrier/relay/mirror fields MUST be refused
    assert.throws(
      () =>
        parseCatalogPin({
          ...validCatalog,
          mirrors: ['https://afflom.github.io/VerdantUI/'],
        }),
      /forbids unknown or carrier field "mirrors"/,
    );
    assert.throws(
      () =>
        parseCatalogPin({
          ...validCatalog,
          shardRelays: ['https://cdn.jsdelivr.net/gh/afflom/verdant-engine@main/'],
        }),
      /forbids unknown or carrier field "shardRelays"/,
    );

    // Stale kernel kappa refused
    await assert.rejects(() => checkCatalogPin(validCatalog, v2Kappa, holoHost), /refused:/);
    // Private kernel refused
    const privateKernel = parseCatalogPin({
      ...validCatalog,
      kernel: { ...validCatalog.kernel, visibility: 'private' },
    });
    await assert.rejects(() => checkCatalogPin(privateKernel, gKappa, holoHost), /refused:/);
    // Duplicate entry refused
    const dupEntry = parseCatalogPin({
      ...validCatalog,
      entries: [validCatalog.entries[0], validCatalog.entries[0]],
    });
    await assert.rejects(() => checkCatalogPin(dupEntry, gKappa, holoHost), /refused:/);
  });

  it('subscribes to a VE-86 catalog, fetches missing pin.json and STCH2_RS shards from a peer, and rebuilds exact capsule bytes', async () => {
    const studioPayload = new TextEncoder().encode('Verdant Studio 99ad9765 hosted capsule payload '.repeat(80));
    const kernelPayload = new TextEncoder().encode('Verdant Engine kernel capsule payload '.repeat(60));
    const extraPayload = new TextEncoder().encode('Unsubscribed private capsule payload '.repeat(40));

    const studioShards = await shardStch2KofN(studioPayload, 4, 8);
    const kernelShards = await shardStch2KofN(kernelPayload, 4, 8);
    const extraShards = await shardStch2KofN(extraPayload, 4, 8);

    const peerA = createKernelCustody({ store: createMemoryKernelStore() });
    const studioPin = await peerA.addPin({
      spec: 'verdant/git-history-pin/2',
      name: 'stitch://verdant/studio',
      capsuleKappa: studioShards[0].manifestRootHex,
      capsuleByteLen: studioPayload.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
    });
    const kernelPin = await peerA.addPin({
      spec: 'verdant/git-history-pin/2',
      name: 'stitch://verdant/engine',
      capsuleKappa: kernelShards[0].manifestRootHex,
      capsuleByteLen: kernelPayload.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
    });
    const extraPin = await peerA.addPin({
      spec: 'verdant/git-history-pin/2',
      name: 'stitch://verdant/unsubscribed',
      capsuleKappa: extraShards[0].manifestRootHex,
      capsuleByteLen: extraPayload.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
    });
    for (const s of [...studioShards, ...kernelShards, ...extraShards]) {
      await peerA.addShard(s.rawBytes);
    }

    // Peer B starts completely empty, subscribes ONLY to `stitch://verdant/studio-catalog`
    const peerB = createKernelCustody({ store: createMemoryKernelStore() });
    peerB.subscribe(
      JSON.stringify({
        spec: 'verdant/catalog-pin/1',
        name: 'stitch://verdant/studio-catalog',
        kernel: { name: 'stitch://verdant/engine', capsuleKappa: kernelPin.capsuleKappa, visibility: 'shared' },
        entries: [
          { name: 'stitch://verdant/studio', capsuleKappa: studioPin.capsuleKappa, visibility: 'shared' },
        ],
      }),
    );

    // Pair Peer A <-> Peer B over an in-memory `verdant-kernel-v1` channel
    const listenersA: Array<(evt: { data: unknown }) => void> = [];
    const listenersB: Array<(evt: { data: unknown }) => void> = [];
    const chanA = {
      send: (data: string | Uint8Array) => {
        for (const l of listenersB) l({ data });
      },
      addEventListener: (type: string, listener: (evt: { data: unknown }) => void) => {
        if (type === 'message') listenersA.push(listener);
      },
    };
    const chanB = {
      send: (data: string | Uint8Array) => {
        for (const l of listenersA) l({ data });
      },
      addEventListener: (type: string, listener: (evt: { data: unknown }) => void) => {
        if (type === 'message') listenersB.push(listener);
      },
    };

    const attachedA = attachKernelChannel(chanA, peerA);
    const attachedB = attachKernelChannel(chanB, peerB);
    attachedA.announce();

    const fetched = await attachedB.fillFromPeer();
    assert.equal(fetched.length, 8); // 4 data shards for kernel + 4 data shards for studio

    // Verify Peer B rebuilt exact Studio & Engine bytes AND ignored unsubscribed extra capsule!
    const rebuiltStudio = await peerB.rebuildCapsule(studioPin.capsuleKappa);
    assert.deepEqual(rebuiltStudio, studioPayload);
    const rebuiltKernel = await peerB.rebuildCapsule(kernelPin.capsuleKappa);
    assert.deepEqual(rebuiltKernel, kernelPayload);
    assert.equal(peerB.pinOf(extraPin.capsuleKappa), null);

    // Re-subscribing to the same catalog name cleanly drops stale kernel kappa and adopts the new one
    const nextKernelKappa = 'd4feea173d3c1fb5b71bc16f2cb4cba7a1d87022facb6a45595ad6ad665ebb20';
    peerB.subscribe({
      spec: 'verdant/catalog-pin/1',
      name: 'stitch://verdant/studio-catalog',
      kernel: { name: 'stitch://verdant/engine', capsuleKappa: nextKernelKappa, visibility: 'shared' },
      entries: [
        { name: 'stitch://verdant/studio', capsuleKappa: studioPin.capsuleKappa, visibility: 'shared' },
      ],
    });
    assert.equal(peerB.wants(kernelPin.capsuleKappa), false);
    assert.equal(peerB.wants(nextKernelKappa), true);
    assert.equal(peerB.wants(studioPin.capsuleKappa), true);
    assert.equal(peerB.subscribedCatalogs().length, 1);

    // Dynamic quota upgrade admits multi-hundred-MB budgets cleanly
    peerB.budget.setLimits({ storageBytes: 4 * 1024 ** 3, transferBytes: 4 * 1024 ** 3, requests: 65_536 });
    assert.equal(peerB.budget.limits.storageBytes, 4 * 1024 ** 3);
    assert.equal(peerB.budget.limits.requests, 65_536);
  });
});

describe('kernel pin keeps Forge branch metadata', () => {
  it('preserves head, refs and closure, and refuses malformed refs instead of dropping them', async () => {
    const { parseKernelPin } = await import('./stitchKernelCustody');
    const base = { spec: 'verdant/git-history-pin/2', name: 'stitch://verdant/studio', capsuleKappa: 'a'.repeat(64), capsuleByteLen: 10, dataShardsK: 4, totalShardsN: 8 };
    const pin = parseKernelPin({ ...base, head: 'refs/heads/main', refs: { 'refs/heads/main': 'b'.repeat(40) }, closure: { files: 3 } });
    assert.equal(pin.head, 'refs/heads/main');
    assert.deepEqual(pin.refs, { 'refs/heads/main': 'b'.repeat(40) });
    assert.deepEqual(pin.closure, { files: 3 });
    assert.throws(() => parseKernelPin({ ...base, refs: { 'refs/heads/main': 'nope' } }), /malformed/);
    assert.throws(() => parseKernelPin({ ...base, head: 'main' }), /refs\//);
  });
});
