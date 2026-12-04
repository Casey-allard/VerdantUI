import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';
import { VerdantStitchSyncClient, type StitchThread } from './verdantStitchSync';
import { createPrismIdentity } from './stitchKernelCustody';
import {
  createHelperInviteLink,
  createSignedHelperJoinRequest,
  createSignedHelperAuthorization,
  type SignedHelperAuthorization,
} from './verdantHelperOnboarding';
import { createEd25519IpnsKeypair } from './verdantOpenTransport';
import { createSignedEnvelopeV2 } from './verdantEnvelopeV2';
import { hasGroupRecipients, localPushUrl, pairedThread, pushTopic, type PairedPushRoute } from './verdantPairedChatPush';
import { openChatPayload } from './verdantEncryptedChat';

async function freePort(): Promise<string> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const address = s.address();
  assert(address && typeof address !== 'string');
  await new Promise<void>((r) => s.close(() => r()));
  return String(address.port);
}

for (const group of [false, true]) test(
  (group ? 'explicit group' : 'direct pair') + ' pushes signed messages with durable replay and no IPNS reads',
  { timeout: process.env.VERDANT_TEST_REPLY_EXEC ? 90000 : 25000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdant-paired-proof-'));
    const rt = new VerdantMcpRuntime({
      cwd: dir,
      dataDir: dir,
      followedMailboxes: [],
      subscriptionPollIntervalMs: 0,
      fetchImpl: async () => {
        throw new Error('IPNS disabled for proof');
      },
    });
    const ui = new VerdantStitchSyncClient();
    t.after(async () => {
      ui.disconnect();
      await rt.stopPairedChatPush();
      rt.dispose();
      rmSync(dir, { recursive: true, force: true });
    });
    const owner = await createPrismIdentity({ slug: 'push-test-owner', carrier: 'browser' });
    const helper = await rt.ensureInitialized();
    const hpkePair = (await crypto.subtle.generateKey({ name: 'X25519' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair;
    const hpke = await crypto.subtle.exportKey('jwk', hpkePair.privateKey);
    const adapter = (
      rt as unknown as {
        getStudioAdapter(): {
          ensureDerivedPushKeys(): Promise<{ hpkePk: Uint8Array }>;
          storePeerProfile(p: unknown): void;
        };
      }
    ).getStudioAdapter();
    const helperHPKE = Buffer.from((await adapter.ensureDerivedPushKeys()).hpkePk).toString(
      'base64url',
    );
    adapter.storePeerProfile({
      prismId: owner.prismId,
      hpkePublicKey: hpke.x,
      updatedAt: new Date().toISOString(),
    });
    const mail = await createEd25519IpnsKeypair();
    const invite = await createHelperInviteLink({
      ownerIdentity: owner,
      ownerIpnsMailbox: mail.ipnsName,
      ownerHpkePublicKey: hpke.x,
      baseUrl: 'https://example.test/',
      releaseSourceUrl: 'https://example.test/',
      label: 'transport test',
      scopes: ['chat'],
    });
    const req = await createSignedHelperJoinRequest({
      invite: invite.payload.card,
      helperIdentity: helper,
      helperIpnsMailbox: (await createEd25519IpnsKeypair()).ipnsName,
      helperHpkePublicKey: helperHPKE,
    });
    const grant = await createSignedHelperAuthorization({
      ownerIdentity: owner,
      joinRequest: req,
      scopes: ['chat'],
      revokedPrismIds: new Set(),
    });
    const store = (name: string, data: unknown) => writeFileSync(join(dir, name), JSON.stringify(data));
    store('helper-authorization.json', grant);
    store('pending-helper-join.json', { ...invite.payload.card, helperPrismId: helper.prismId });
    const guest = await createPrismIdentity({ slug: 'push-test-guest', carrier: 'browser' });
    const guestKeys = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']) as CryptoKeyPair;
    const guestKey = (await crypto.subtle.exportKey('jwk', guestKeys.publicKey)).x!;
    const guests = group ? [guest.prismId] : [];
    const guestProfile = group ? { prismId: guest.prismId, hpkePublicKey: guestKey, updatedAt: new Date().toISOString() } : undefined;
    if (guestProfile) adapter.storePeerProfile(guestProfile);
    const thread: StitchThread = {
      schema: 'verdant/universal-thread/1',
      id: 'thr-0123456789ab',
      title: 'disposable pair',
      cardinality: group ? 'multi-party' : 'dyadic',
      mlsEpoch: group ? 2 : 1,
      participants: [
        { prismId: owner.prismId, kind: 'human' },
        ...(group ? [{ prismId: guest.prismId, kind: 'human' as const }] : []),
        { prismId: helper.prismId, kind: 'agent' },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    mkdirSync(join(dir, 'threads'), { recursive: true });
    store('threads/' + thread.id + '.json', thread);
    const browser = ui as unknown as {
      identity: typeof owner;
      bootedRoot: unknown;
      threadsMap: Map<string, StitchThread>;
      peerProfilesMap: Map<string, unknown>;
      helperAuthorizationsMap: Map<string, SignedHelperAuthorization>;
      ipnsMailbox: unknown;
    };
    browser.identity = owner;
    browser.bootedRoot = { keys: { hpke }, linked: [owner.prismId] };
    browser.threadsMap.set(thread.id, thread);
    browser.peerProfilesMap.set(helper.prismId, { hpkePublicKey: helperHPKE });
    if (guestProfile) browser.peerProfilesMap.set(guest.prismId, guestProfile);
    browser.helperAuthorizationsMap.set(helper.prismId, grant);
    browser.ipnsMailbox = {
      publishEnvelope: async () => {
        throw new Error('IPNS disabled for proof');
      },
    };
    const port = await freePort(),
      url = localPushUrl(port),
      route: PairedPushRoute = { grant, threadId: thread.id, url, guestPrismIds: guests };
    assert(pairedThread(thread, route));
    if (group) {
      assert(!pairedThread(thread, { ...route, guestPrismIds: [] }));
      assert(!pairedThread(thread, { ...route, guestPrismIds: [helper.prismId] }));
      await assert.rejects(rt.startPairedChatPush(thread.id, port, undefined, []), /participants/);
    }
    await rt.startPairedChatPush(thread.id, port, undefined, guests);
    const uri = 'verdant://thread/' + thread.id;
    const subscribed = await rt.handleJsonRpc({
      id: 1,
      method: 'resources/subscribe',
      params: { uri, viewerPrismId: helper.prismId },
    });
    assert(subscribed?.result);
    let notify!: () => void;
    const notified = new Promise<void>((r) => {
      notify = r;
    });
    rt.addNotificationListener((n) => {
      if (n.method === 'notifications/resources/updated' && n.params?.uri === uri) notify();
    });
    await ui.connectPairedChatPush(thread.id, port, guests);
    const start = performance.now();
    const first = await ui.sendEvent({
      threadId: thread.id,
      kind: 'message',
      body: 'disposable inbound',
    });
    assert(first.ok, first.error);
    await notified;
    const inboundMs = performance.now() - start;
    const read = await rt.handleJsonRpc({
      id: 2,
      method: 'resources/read',
      params: { uri, viewerPrismId: helper.prismId },
    });
    assert(JSON.stringify(read?.result).includes(first.event!.id));
    const waitForBody = (body: string) =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (ui.getSnapshot().eventsByThread[thread.id]?.some((e) => e.body === body)) {
            off();
            resolve();
          }
        };
        const off = ui.subscribe(check);
        check();
      });
    const send = (body: string) =>
      rt.callTool('verdant_thread_send', {
        threadId: thread.id,
        kind: 'message',
        body,
        data: { replyToEventId: first.event!.id },
      });
    const next = waitForBody('disposable outbound'),
      replyStart = performance.now();
    const sent = await send('disposable outbound');
    assert(!sent.isError, JSON.stringify(sent));
    await next;
    assert.equal(JSON.parse(sent.content[0]!.text).delivery.push, 'stored', JSON.stringify(JSON.parse(sent.content[0]!.text).delivery));
    const outboundMs = performance.now() - replyStart;
    t.diagnostic(
      'browser Send to MCP notification ' +
        inboundMs.toFixed(1) +
        ' ms; MCP send to browser store ' +
        outboundMs.toFixed(1) +
        ' ms',
    );
    assert(!ui.isIpnsPolling());
    const db = new DatabaseSync(join(dir, 'paired-chat-push.sqlite'), { readOnly: true });
    assert.equal(db.prepare('SELECT count(*) AS n FROM displayed').get()!.n, 0);
    const raw = String(db.prepare('SELECT envelope FROM frames').get()!.envelope);
    assert(!raw.includes('disposable outbound'));
    assert(JSON.parse(raw).payload.relayPayload.sealedChat.recipients[owner.prismId]);
    if (group) {
      const sealed = JSON.parse(raw).payload.relayPayload.sealedChat;
      assert(hasGroupRecipients(route, sealed.recipients));
      const guestCopy = await openChatPayload<{event: {body: string}}>({
        sealed, recipientPrismIds: [guest.prismId], hpkePrivateJwk: await crypto.subtle.exportKey('jwk', guestKeys.privateKey),
      });
      assert.equal(guestCopy?.event.body, 'disposable outbound');
      assert(!hasGroupRecipients(route, { [owner.prismId]: {}, [helper.prismId]: {} }));
    }
    db.close();
    const outsider = await createPrismIdentity({ slug: 'test-other', carrier: 'browser' });
    const bad = await createSignedEnvelopeV2(outsider, {
      destinationKeyId: pushTopic(route),
      deliveryClass: 'persistent',
      payloadKind: 'mls-ciphertext',
      payload: {},
    });
    const post = (body: unknown) =>
      fetch(url + '/mailbox/envelope', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    assert.equal((await post(bad)).status, 403);
    const copied = JSON.parse(raw);
    const originalWire = copied.payload.relayPayload;
    const originalBoxes = originalWire.sealedChat.recipients;
    // A valid expected sender signature must still be refused when the selected audience differs.
    for (const recipients of [
      Object.fromEntries(Object.entries(originalBoxes).filter(([pid]) => pid !== owner.prismId)),
      { ...originalBoxes, [outsider.prismId]: originalBoxes[owner.prismId] },
    ]) {
      const changedAudience = await createSignedEnvelopeV2(helper, {
        destinationKeyId: pushTopic(route),
        deliveryClass: 'persistent',
        payloadKind: 'mls-ciphertext',
        payload: { ...copied.payload, relayPayload: {
          ...originalWire, sealedChat: { ...originalWire.sealedChat, recipients },
        } },
      });
      assert.equal((await post(changedAudience)).status, 400);
    }

    const altered = JSON.parse(raw);
    altered.payload.relayPayload.sealedChat.threadId = 'other';
    assert.equal((await post(altered)).status, 403);
    const forgedAck = await createSignedEnvelopeV2(outsider, {
      destinationKeyId: pushTopic(route),
      deliveryClass: 'ephemeral',
      payloadKind: 'ack',
      inReplyTo: JSON.parse(raw).id,
      ttlMs: 30000,
      payload: { op: 'displayed', eventId: first.event!.id },
    });
    const fakeReceipt = await fetch(url + '/mailbox/receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(forgedAck),
    });
    assert.equal(fakeReceipt.status, 403);
    store('helper-authorization.json', { ...grant, digest: 'expired grant' });
    assert.equal((await post(JSON.parse(raw))).status, 403);
    store('helper-authorization.json', grant);
    assert.equal(
      (
        await fetch(url + '/mailbox/envelope', {
          method: 'POST',
          headers: { Origin: 'https://example.test' },
          body: '{}',
        })
      ).status,
      403,
    );
    ui.disconnect();
    await send('arrived while disconnected');
    await rt.stopPairedChatPush();
    await rt.startPairedChatPush(thread.id, port, undefined, guests);
    const replay = waitForBody('arrived while disconnected');
    await ui.connectPairedChatPush(thread.id, port, guests);
    await replay;
    const bodies = ui.getSnapshot().eventsByThread[thread.id]!.map((e) => e.body);
    assert.equal(bodies.filter((x) => x === 'disposable outbound').length, 1);
    assert.equal(bodies.filter((x) => x === 'arrived while disconnected').length, 1);
    if (process.env.VERDANT_TEST_CHROME) {
      ui.disconnect();
      const { checkBrowser } = await import('../../scripts/paired-push-browser-check');
      const measured = await checkBrowser(process.env.VERDANT_TEST_CHROME, rt, {
        owner,
        hpke,
        grant,
        thread,
        port,
        guestProfile,
      });
      t.diagnostic(
        'Chromium signed send to MCP ' +
          measured.inboundMs +
          ' ms; MCP reply to visible signed receipt ' +
          measured.outboundMs.toFixed(1) +
          ' ms',
      );
      if (measured.generationMs)
        t.diagnostic(
          'Codex generation ' +
            measured.generationMs.toFixed(1) +
            ' ms; signed send to visible signed receipt ' +
            measured.endToEndMs +
            ' ms',
        );
    }
  },
);
