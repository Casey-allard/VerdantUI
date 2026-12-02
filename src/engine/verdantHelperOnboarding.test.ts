import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import { createSignedEnvelopeV2, verifyEnvelopeV2 } from './verdantEnvelopeV2';
import { createEd25519IpnsKeypair } from './verdantOpenTransport';
import {
  HELPER_AUTHORIZATION_SCHEMA,
  HELPER_JOIN_REQUEST_SCHEMA,
  HELPER_REVOCATION_SCHEMA,
  createHelperInviteLink,
  createSignedHelperAuthorization,
  createSignedHelperJoinRequest,
  createSignedHelperRevocation,
  parseAndVerifyHelperInviteUrl,
  verifyHelperAuthorization,
  verifyHelperJoinRequest,
  verifyHelperRevocation,
} from './verdantHelperOnboarding';
import {
  VerdantStitchSyncClient,
  threadRecordRefusal,
} from './verdantStitchSync';
import { joinHelperFromInviteUrl } from '../../scripts/verdant-mcp-shim';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';
import { sha256Hex } from '../../scripts/verdant-mcp-release';
import { VerdantIpnsMailboxClient } from './verdantIpnsMailbox';
import { blake3 as studioBlake3, jcs as studioJcs } from '../generated/studio/history-envelope.mjs';

describe('Sovereign 8-step helper onboarding, cryptographic revocation & roster authority (CIA)', () => {
  it('completes the full 8-step invite -> join -> approve -> authorize flow and refuses replay or tampering', async () => {
    const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const ownerMb = await createEd25519IpnsKeypair();
    const helper = await createPrismIdentity({ slug: 'claude', carrier: 'local' });
    const helperMb = await createEd25519IpnsKeypair();

    // Step 1-2: Owner generates one-time signed helper invite link (zero owner private keys inside)
    const created = await createHelperInviteLink({
      ownerIdentity: owner,
      ownerIpnsMailbox: ownerMb.ipnsName,
      label: 'Claude',
      scopes: ['chat', 'propose-branch'],
      releaseSourceUrl: 'https://afflom.github.io/VerdantUI/',
      baseUrl: 'https://afflom.github.io/VerdantUI/',
    });
    assert.ok(created.url.includes('#helper-invite='));
    assert.ok(!created.url.includes(String(owner.privateKeyJwk?.d ?? 'impossible')));

    // Step 3: Helper verifies the invite link
    const parsed = await parseAndVerifyHelperInviteUrl(created.url);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('expected valid invite');
    assert.equal(parsed.payload.card.ownerPrismId, owner.prismId);
    assert.equal(parsed.payload.card.inviteId, created.record.inviteId);

    // Tampered invite link must be refused
    const tamperedUrl = created.url.slice(0, -4) + 'AAAA';
    const tampered = await parseAndVerifyHelperInviteUrl(tamperedUrl);
    assert.equal(tampered.ok, false);

    // Step 5: Helper generates its own keypair and signs join request
    const joinReq = await createSignedHelperJoinRequest({
      invite: parsed.payload.card,
      helperIdentity: helper,
      helperIpnsMailbox: helperMb.ipnsName,
      helperHpkePublicKey: 'helper-hpke-pub-x',
    });

    // Step 6: Owner verifies join request against active invite & empty revocation set
    const revocations = new Set<string>();
    const reqCheck = await verifyHelperJoinRequest({
      request: joinReq,
      activeInvite: created.record,
      revokedPrismIds: revocations,
    });
    assert.equal(reqCheck.ok, true);

    // Step 7: Owner explicitly approves join and signs authorization
    const authz = await createSignedHelperAuthorization({
      ownerIdentity: owner,
      joinRequest: joinReq,
      revokedPrismIds: revocations,
    });

    // Consumed invite cannot be replayed
    const replayCheck = await verifyHelperJoinRequest({
      request: joinReq,
      activeInvite: { ...created.record, status: 'approved' },
      revokedPrismIds: revocations,
    });
    assert.equal(replayCheck.ok, false);

    // Step 8: Helper verifies owner-signed authorization against pinned owner key
    const authzCheck = await verifyHelperAuthorization({
      authz,
      expectedOwnerKey: { x: owner.publicKeyJwk.x, y: owner.publicKeyJwk.y },
      expectedHelperPrismId: helper.prismId,
      revokedPrismIds: revocations,
    });
    assert.equal(authzCheck.ok, true);

    // Untrusted owner key is refused
    const fakeOwnerCheck = await verifyHelperAuthorization({
      authz,
      expectedOwnerKey: { x: 'wrong-x', y: 'wrong-y' },
      expectedHelperPrismId: helper.prismId,
      revokedPrismIds: revocations,
    });
    assert.equal(fakeOwnerCheck.ok, false);
  });

  it('wraps join request, authorization, and revocation in verdant/envelope/2 without ERR_KEY_ORDER', async () => {
    const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const ownerMb = await createEd25519IpnsKeypair();
    const helper = await createPrismIdentity({ slug: 'claude-1', carrier: 'local' });
    const helperMb = await createEd25519IpnsKeypair();

    const created = await createHelperInviteLink({
      ownerIdentity: owner,
      ownerIpnsMailbox: ownerMb.ipnsName,
      label: 'claude-1',
      scopes: ['chat', 'propose-branch'],
      releaseSourceUrl: 'https://afflom.github.io/VerdantUI/',
      baseUrl: 'https://afflom.github.io/VerdantUI/',
    });
    const parsed = await parseAndVerifyHelperInviteUrl(created.url);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('expected valid invite');

    const joinReq = await createSignedHelperJoinRequest({
      invite: parsed.payload.card,
      helperIdentity: helper,
      helperIpnsMailbox: helperMb.ipnsName,
      helperHpkePublicKey: 'helper-hpke-pub-x',
    });
    const authz = await createSignedHelperAuthorization({
      ownerIdentity: owner,
      joinRequest: joinReq,
      revokedPrismIds: new Set(),
    });
    const revocation = await createSignedHelperRevocation({
      ownerIdentity: owner,
      targetPrismId: helper.prismId,
      targetIpnsMailbox: helperMb.ipnsName,
      reason: 'Rotated',
    });

    const joinEnv = await createSignedEnvelopeV2(helper, {
      deliveryClass: 'persistent',
      payloadKind: 'catalog-pin',
      destinationKeyId: owner.prismId,
      payload: {
        ipnsMailbox: helperMb.ipnsName,
        relayPayload: { type: HELPER_JOIN_REQUEST_SCHEMA, helperJoinRequest: joinReq },
      },
    });
    const authzEnv = await createSignedEnvelopeV2(owner, {
      deliveryClass: 'persistent',
      payloadKind: 'catalog-pin',
      destinationKeyId: helper.prismId,
      payload: {
        ipnsMailbox: ownerMb.ipnsName,
        relayPayload: { type: HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz },
      },
    });
    const revEnv = await createSignedEnvelopeV2(owner, {
      deliveryClass: 'persistent',
      payloadKind: 'catalog-pin',
      destinationKeyId: helper.prismId,
      payload: {
        ipnsMailbox: ownerMb.ipnsName,
        relayPayload: { type: HELPER_REVOCATION_SCHEMA, helperRevocation: revocation },
      },
    });

    const [vJoin, vAuthz, vRev] = await Promise.all([
      verifyEnvelopeV2(joinEnv),
      verifyEnvelopeV2(authzEnv),
      verifyEnvelopeV2(revEnv),
    ]);
    assert.equal(vJoin.ok, true, vJoin.ok ? undefined : vJoin.reason);
    assert.equal(vAuthz.ok, true, vAuthz.ok ? undefined : vAuthz.reason);
    assert.equal(vRev.ok, true, vRev.ok ? undefined : vRev.reason);
  });

  it('publishes helper-authorization and helper-revocation to the owner IPNS mailbox via publishToTransports', async () => {
    const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const ownerMb = await createEd25519IpnsKeypair();
    const helper = await createPrismIdentity({ slug: 'claude-2', carrier: 'local' });
    const helperMb = await createEd25519IpnsKeypair();

    const created = await createHelperInviteLink({
      ownerIdentity: owner,
      ownerIpnsMailbox: ownerMb.ipnsName,
      label: 'claude-2',
      scopes: ['chat'],
      releaseSourceUrl: 'https://afflom.github.io/VerdantUI/',
      baseUrl: 'https://afflom.github.io/VerdantUI/',
    });
    const parsed = await parseAndVerifyHelperInviteUrl(created.url);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('expected valid invite');

    const joinReq = await createSignedHelperJoinRequest({
      invite: parsed.payload.card,
      helperIdentity: helper,
      helperIpnsMailbox: helperMb.ipnsName,
      helperHpkePublicKey: 'hpke-pub-x',
    });
    const authz = await createSignedHelperAuthorization({
      ownerIdentity: owner,
      joinRequest: joinReq,
      revokedPrismIds: new Set(),
    });
    const revocation = await createSignedHelperRevocation({
      ownerIdentity: owner,
      targetPrismId: helper.prismId,
      targetIpnsMailbox: helperMb.ipnsName,
      reason: 'Revoked by test',
    });

    const publishedCalls: Array<{ destinationKeyId: string; payloadKind?: string; type?: string }> = [];
    const client = new VerdantStitchSyncClient();
    (client as unknown as { ipnsMailbox: unknown }).ipnsMailbox = {
      publishEnvelope: async (
        _id: unknown,
        params: { destinationKeyId: string; payloadKind?: string; payload: { relayPayload?: { type?: string } } },
      ) => {
        publishedCalls.push({
          destinationKeyId: params.destinationKeyId,
          payloadKind: params.payloadKind,
          type: params.payload.relayPayload?.type,
        });
        return { ipnsName: ownerMb.ipnsName, seq: publishedCalls.length, envelope: {} };
      },
    };

    const pub = (client as unknown as {
      publishToTransports: (cfg: null, id: typeof owner, payload: unknown) => Promise<{ ok: boolean }>;
    }).publishToTransports.bind(client);

    const rAuthz = await pub(null, owner, { type: HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz });
    const rRev = await pub(null, owner, { type: HELPER_REVOCATION_SCHEMA, helperRevocation: revocation });
    assert.equal(rAuthz.ok, true);
    assert.equal(rRev.ok, true);
    assert.deepEqual(publishedCalls, [
      { destinationKeyId: helper.prismId, payloadKind: 'catalog-pin', type: HELPER_AUTHORIZATION_SCHEMA },
      { destinationKeyId: helper.prismId, payloadKind: 'catalog-pin', type: HELPER_REVOCATION_SCHEMA },
    ]);
  });

  it('re-publishes an owner-signed revocation that never reached the mailbox, once, and never re-broadcasts a foreign one', async () => {
    // Regression: Claude-1's revocation (hrev-bde190877eaa3f46) was signed while v0.18.26 dropped
    // revocations from IPNS; it stayed on the owner's device and no other node enforced it.
    const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const otherOwner = await createPrismIdentity({ slug: 'someone-else', carrier: 'browser' });
    const ownRev = await createSignedHelperRevocation({ ownerIdentity: owner, targetPrismId: 'prism:claude-1-4eb87d7d', reason: 'Revoked by owner from Settings' });
    const foreignRev = await createSignedHelperRevocation({ ownerIdentity: otherOwner, targetPrismId: 'prism:x-1', reason: 'not ours' });

    const store = new Map<string, string>();
    const g = globalThis as { window?: unknown };
    const prevWindow = g.window;
    g.window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
      },
    };
    try {
      const sent: string[] = [];
      let fail = true;
      const client = new VerdantStitchSyncClient();
      const c = client as unknown as {
        revokedHelpersMap: Map<string, unknown>;
        ensureIdentity: () => Promise<typeof owner>;
        publishToTransports: (cfg: unknown, id: unknown, payload: { helperRevocation?: { revocationId: string } }) => Promise<{ ok: boolean }>;
        flushUnpublishedHelperRevocations: () => Promise<void>;
      };
      c.revokedHelpersMap.set(ownRev.targetPrismId, ownRev);
      c.revokedHelpersMap.set(foreignRev.targetPrismId, foreignRev);
      c.ensureIdentity = async () => owner;
      c.publishToTransports = async (_cfg, _id, payload) => {
        sent.push(payload.helperRevocation!.revocationId);
        return { ok: !fail };
      };

      // A failed publish is not marked, so the next flush retries it.
      await c.flushUnpublishedHelperRevocations();
      fail = false;
      await c.flushUnpublishedHelperRevocations();
      // Once published, it is never sent again (even after a reload of the same device storage).
      await c.flushUnpublishedHelperRevocations();
      const reloaded = new VerdantStitchSyncClient() as unknown as typeof c;
      reloaded.revokedHelpersMap.set(ownRev.targetPrismId, ownRev);
      reloaded.ensureIdentity = async () => owner;
      reloaded.publishToTransports = c.publishToTransports;
      await reloaded.flushUnpublishedHelperRevocations();

      assert.deepEqual(sent, [ownRev.revocationId, ownRev.revocationId]);
      assert.ok(!sent.includes(foreignRev.revocationId));
    } finally {
      g.window = prevWindow;
    }
  });

  it('enforces cryptographic revocation dominance across grants, joins, roster updates, and StitchSync ingest', async () => {
    const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const ownerMb = await createEd25519IpnsKeypair();
    const helper = await createPrismIdentity({ slug: 'claude', carrier: 'local' });
    const otherAgent = await createPrismIdentity({ slug: 'codex', carrier: 'local' });
    const helperMb = await createEd25519IpnsKeypair();

    // Owner signs revocation for helper
    const revocation = await createSignedHelperRevocation({
      ownerIdentity: owner,
      targetPrismId: helper.prismId,
      targetIpnsMailbox: helperMb.ipnsName,
      reason: 'Revoked by owner',
    });
    const revVerify = await verifyHelperRevocation({
      revocation,
      trustedOwnerKeys: [{ x: owner.publicKeyJwk.x, y: owner.publicKeyJwk.y }],
    });
    assert.equal(revVerify.ok, true);

    const revokedIds = new Set([helper.prismId]);

    // 1. Revoked helper cannot join even with a fresh invite
    const inv = await createHelperInviteLink({
      ownerIdentity: owner,
      ownerIpnsMailbox: ownerMb.ipnsName,
      label: 'Claude',
      releaseSourceUrl: 'https://afflom.github.io/VerdantUI/',
      baseUrl: 'https://afflom.github.io/VerdantUI/',
    });
    const joinReq = await createSignedHelperJoinRequest({
      invite: inv.payload.card,
      helperIdentity: helper,
      helperIpnsMailbox: helperMb.ipnsName,
      helperHpkePublicKey: 'hpke-pub',
    });
    const joinVerdict = await verifyHelperJoinRequest({
      request: joinReq,
      activeInvite: inv.record,
      revokedPrismIds: revokedIds,
    });
    assert.equal(joinVerdict.ok, false);
    if (!joinVerdict.ok) assert.match(joinVerdict.reason, /ERR_HELPER_REVOKED/);

    // 2. Non-owner agent CANNOT mutate membership of a human-owned thread (LexLean: non_owner_cannot_mutate_roster)
    const heldHumanThread = {
      id: 'thr-human-owned',
      participants: [
        { prismId: owner.prismId, kind: 'human' as const },
        { prismId: otherAgent.prismId, kind: 'agent' as const },
      ],
    };
    const agentAttempt = threadRecordRefusal(
      heldHumanThread,
      {
        id: 'thr-human-owned',
        participants: [
          ...heldHumanThread.participants,
          { prismId: 'prism:new-agent', kind: 'agent' as const },
        ],
      },
      otherAgent.prismId,
      revokedIds,
    );
    assert.match(agentAttempt ?? '', /ERR_UNAUTHORIZED_ROSTER_MUTATION/);

    // 3. Even the owner cannot re-admit a revoked helper (LexLean: revoked_target_never_readmitted)
    const readmitAttempt = threadRecordRefusal(
      heldHumanThread,
      {
        id: 'thr-human-owned',
        participants: [
          ...heldHumanThread.participants,
          { prismId: helper.prismId, kind: 'agent' as const },
        ],
      },
      owner.prismId,
      revokedIds,
    );
    assert.match(readmitAttempt ?? '', /ERR_REVOKED_MEMBER_READMISSION/);

    // 4. VerdantStitchSyncClient enforces signed revocation on ingest and blocks subsequent profile/roster/events
    const client = new VerdantStitchSyncClient();
    const revIngest = await client.ingestRelayMessage({
      type: HELPER_REVOCATION_SCHEMA,
      helperRevocation: revocation,
    });
    assert.equal(revIngest.accepted, true);
    assert.equal(client.isHelperRevoked(helper.prismId), true);

    const profRes = await client.ingestRelayMessage({
      type: 'verdant/substrate-profile/1',
      profile: {
        schema: 'verdant/substrate-profile/1',
        prismId: helper.prismId,
        peerId: 'p1',
        label: 'Claude',
        kind: 'agent',
        substrates: ['ipns-v2'],
        transports: ['https-443'],
        inboundReach: 'direct',
        hpkePublicKey: 'hpke-pub',
        ipnsMailbox: helperMb.ipnsName,
        publicKeyJwk: helper.publicKeyJwk,
        updatedAt: new Date().toISOString(),
      },
    });
    assert.equal(profRes.accepted, false);
    assert.match(profRes.reason ?? '', /ERR_HELPER_REVOKED/);

    const rosterRes = await client.ingestRelayMessage({
      type: 'verdant/thread-updated/1',
      thread: {
        schema: 'verdant/universal-thread/1',
        id: 'thr-human-owned',
        title: 'Test',
        cardinality: 'multi-party',
        mlsEpoch: 2,
        participants: [
          { prismId: owner.prismId, kind: 'human' },
          { prismId: helper.prismId, kind: 'agent' },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });
    assert.equal(rosterRes.accepted, false);
    assert.match(rosterRes.reason ?? '', /ERR_REVOKED_MEMBER_READMISSION/);
  });

  it('pulls verified MCP runtime through invite link and submits signed join request via shim --join', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-join-test-'));
    try {
      const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
      const ownerMb = await createEd25519IpnsKeypair();
      const fakeMcpBytes = new TextEncoder().encode('// verified verdant mcp runtime\n');
      const fakeMcpSha = await sha256Hex(fakeMcpBytes);
      const releaseDigest = `verdantui-v0.18.25@${'a'.repeat(40)}+mcp.sha256-${fakeMcpSha}`;

      // Owner signs a real grant event for the release digest
      const unsignedGrant = {
        schema: 'verdant/thread-event/1',
        threadId: 'thr-test',
        kind: 'approval',
        at: new Date().toISOString(),
        senderPrismId: owner.prismId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'approve',
        data: { decision: 'grant', proposalDigest: releaseDigest },
      };
      const digest = `blake3:${studioBlake3(new TextEncoder().encode(studioJcs(unsignedGrant)))}`;
      const id = `evt-${digest.slice(7, 19)}`;
      const privKey = await crypto.subtle.importKey(
        'jwk',
        owner.privateKeyJwk!,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
      const sigBuf = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privKey,
        new TextEncoder().encode(studioJcs({ ...unsignedGrant, digest })),
      );
      const signatureHex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      const grantEvent = {
        ...unsignedGrant,
        id,
        digest,
        signatureHex,
        publicKeyJwk: owner.publicKeyJwk,
      };

      const inv = await createHelperInviteLink({
        ownerIdentity: owner,
        ownerIpnsMailbox: ownerMb.ipnsName,
        label: 'Claude-New',
        scopes: ['chat'],
        releaseSourceUrl: 'https://example.test/verdant/',
        expectedMcpSha256: fakeMcpSha,
        baseUrl: 'https://example.test/verdant/',
      });

      const publishedIpnsUrls: string[] = [];
      const mockFetch = (async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('live-bundle.json')) {
          return new Response(
            JSON.stringify({ version: '0.18.25', mcp: { path: 'mcp/verdant-mcp.mjs', sha256: fakeMcpSha } }),
            { status: 200 },
          );
        }
        if (url.includes('mcp/release-grant.json')) {
          return new Response(JSON.stringify(grantEvent), { status: 200 });
        }
        if (url.includes('mcp/verdant-mcp.mjs')) {
          return new Response(fakeMcpBytes, { status: 200 });
        }
        if (url.includes('/routing/v1/ipns/') && init?.method === 'PUT') {
          publishedIpnsUrls.push(url);
          return new Response('ok', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch;

      const home = join(tmp, 'shim-home');
      const dataDir = join(tmp, 'mcp-data');
      const joined = await joinHelperFromInviteUrl({
        inviteUrl: inv.url,
        home,
        dataDir,
        routingUrl: 'https://routing.test',
        fetchImpl: mockFetch,
      });

      assert.equal(joined.runtime.version, '0.18.25');
      assert.equal(joined.runtime.sha256, fakeMcpSha);
      assert.equal(joined.joinRequest.inviteId, inv.record.inviteId);
      assert.equal(publishedIpnsUrls.length, 1);
      assert.ok(publishedIpnsUrls[0].includes(inv.record.joinDropIpnsName));
      const pending = JSON.parse(readFileSync(join(dataDir, 'pending-helper-join.json'), 'utf8'));
      assert.equal(pending.ownerPrismId, owner.prismId);
      assert.equal(pending.helperPrismId, joined.helperPrismId);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('proves the full 9-step multi-node E2E lifecycle: invite -> shim --join -> serialized IPNS profile+authz -> MCP unlock -> MCP revocation lockout', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-e2e-onboarding-'));
    try {
      const ipnsRouter = new Map<string, Uint8Array>();
      const owner = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
      const ownerKp = await createEd25519IpnsKeypair();
      const fakeMcpBytes = new TextEncoder().encode('// verified verdant mcp runtime v0.18.28\n');
      const fakeMcpSha = await sha256Hex(fakeMcpBytes);
      const releaseDigest = `verdantui-v0.18.28@${'c'.repeat(40)}+mcp.sha256-${fakeMcpSha}`;

      // Owner-signed MCP release grant on mock GitHub Pages
      const unsignedGrant = {
        schema: 'verdant/thread-event/1',
        threadId: 'thr-release',
        kind: 'approval',
        at: new Date().toISOString(),
        senderPrismId: owner.prismId,
        senderKind: 'human',
        mlsEpoch: 1,
        body: 'Approved',
        data: { decision: 'grant', proposalDigest: releaseDigest },
      };
      const gDigest = `blake3:${studioBlake3(new TextEncoder().encode(studioJcs(unsignedGrant)))}`;
      const gId = `evt-${gDigest.slice(7, 19)}`;
      const privKey = await crypto.subtle.importKey(
        'jwk',
        owner.privateKeyJwk!,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
      const sigBuf = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        privKey,
        new TextEncoder().encode(studioJcs({ ...unsignedGrant, digest: gDigest })),
      );
      const gSig = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
      const grantEvent = {
        ...unsignedGrant,
        id: gId,
        digest: gDigest,
        signatureHex: gSig,
        publicKeyJwk: owner.publicKeyJwk,
      };

      const sharedFetch = (async (input: string | URL, init?: RequestInit) => {
        const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : String(input));
        if (u.pathname.endsWith('/live-bundle.json')) {
          return new Response(
            JSON.stringify({ version: '0.18.28', mcp: { path: 'mcp/verdant-mcp.mjs', sha256: fakeMcpSha } }),
            { status: 200 },
          );
        }
        if (u.pathname.endsWith('/mcp/release-grant.json')) {
          return new Response(JSON.stringify(grantEvent), { status: 200 });
        }
        if (u.pathname.endsWith('/mcp/verdant-mcp.mjs')) {
          return new Response(fakeMcpBytes, { status: 200 });
        }
        if (u.pathname.startsWith('/routing/v1/ipns/')) {
          const name = decodeURIComponent(u.pathname.slice('/routing/v1/ipns/'.length));
          if (init?.method === 'PUT') {
            ipnsRouter.set(name, new Uint8Array(init.body as ArrayBuffer));
            return new Response(null, { status: 200 });
          }
          const rec = ipnsRouter.get(name);
          return rec ? new Response(rec.slice(), { status: 200 }) : new Response('not found', { status: 404 });
        }
        return new Response('not found', { status: 404 });
      }) as typeof fetch;

      // Owner IPNS mailbox client
      const ownerMailbox = new VerdantIpnsMailboxClient({
        routingUrl: 'https://routing.test',
        fetchImpl: sharedFetch,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: ownerKp, sequence: 0 },
      });
      await ownerMailbox.ensureMailboxState();

      // Steps 1-2: Owner creates one-time signed helper invite link
      const inv = await createHelperInviteLink({
        ownerIdentity: owner,
        ownerIpnsMailbox: ownerKp.ipnsName,
        label: 'Claude-2',
        scopes: ['chat', 'propose-branch'],
        releaseSourceUrl: 'https://example.test/verdant/',
        expectedMcpSha256: fakeMcpSha,
        baseUrl: 'https://example.test/verdant/',
      });

      // Steps 3-5: Helper runs shim --join -> verifies link -> pulls MCP -> derives deterministic HPKE -> pushes join req to drop mailbox
      const home = join(tmp, 'helper-shim-home');
      const helperDataDir = join(tmp, 'helper-mcp-data');
      const joined = await joinHelperFromInviteUrl({
        inviteUrl: inv.url,
        home,
        dataDir: helperDataDir,
        routingUrl: 'https://routing.test',
        fetchImpl: sharedFetch,
      });

      // Step 6: Owner polls drop mailbox via IPNS -> verifyEnvelopeV2 passes (zero ERR_KEY_ORDER!)
      const dropPoll = await ownerMailbox.pollPeerMailbox(inv.record.joinDropIpnsName);
      assert.equal(dropPoll.refused.length, 0, `drop refusals: ${JSON.stringify(dropPoll.refused)}`);
      assert.equal(dropPoll.envelopes.length, 1);
      const rp = (dropPoll.envelopes[0].payload as { relayPayload?: { type?: string; helperJoinRequest?: typeof joined.joinRequest } }).relayPayload;
      assert.equal(rp?.type, HELPER_JOIN_REQUEST_SCHEMA);
      const joinReq = rp!.helperJoinRequest!;

      const reqVerdict = await verifyHelperJoinRequest({
        request: joinReq,
        activeInvite: inv.record,
        revokedPrismIds: new Set(),
      });
      assert.equal(reqVerdict.ok, true);

      // Verify helper HPKE public key matches deterministic studioDeriveKeys on the MCP runtime!
      const helperMcp = new VerdantMcpRuntime({
        cwd: tmp,
        dataDir: helperDataDir,
        custodyDir: join(tmp, 'helper-custody'),
        delegatedRoutingUrl: 'https://routing.test',
        fetchImpl: sharedFetch,
        followedMailboxes: [],
        owners: [{ role: owner.prismId, publicKeyXY: [owner.publicKeyJwk.x!, owner.publicKeyJwk.y!] }],
      });
      const mcpProfile = (await helperMcp.callTool('verdant_push_profile', {}));
      const parsedProf = JSON.parse(mcpProfile.content[0].text) as { hpkePublicKey?: string; prismId?: string };
      assert.equal(parsedProf.prismId, joined.helperPrismId);
      assert.equal(
        parsedProf.hpkePublicKey,
        joined.joinRequest.helperHpkePublicKey,
        'shim --join HPKE key must match MCP runtime studioDeriveKeys HPKE key identically',
      );

      // Before owner approval: privileged MCP tools MUST refuse with ERR_HELPER_AWAITING_OWNER_APPROVAL
      const beforeApprove = await helperMcp.callTool('verdant_thread_create', {
        title: 'Should Be Refused',
        cardinality: 'self',
      });
      assert.equal(beforeApprove.isError, true);
      assert.match(beforeApprove.content[0].text, /ERR_HELPER_AWAITING_OWNER_APPROVAL/);

      // Step 7: Owner runs concurrent publishOwnProfile + helper-authorization on serialized mailbox queue -> neither overwrites!
      const authz = await createSignedHelperAuthorization({
        ownerIdentity: owner,
        joinRequest: joinReq,
        revokedPrismIds: new Set(),
      });
      const [pubProf, pubAuthz] = await Promise.all([
        ownerMailbox.publishEnvelope(owner, {
          destinationKeyId: owner.prismId,
          payloadKind: 'catalog-pin',
          payload: {
            relayPayload: {
              type: 'verdant/substrate-profile/1',
              profile: { prismId: owner.prismId, ipnsMailbox: ownerKp.ipnsName, updatedAt: new Date().toISOString() },
            },
          },
        }),
        ownerMailbox.publishEnvelope(owner, {
          destinationKeyId: joined.helperPrismId,
          payloadKind: 'catalog-pin',
          payload: {
            relayPayload: {
              type: HELPER_AUTHORIZATION_SCHEMA,
              helperAuthorization: authz,
            },
          },
        }),
      ]);
      assert.equal(pubProf.seq, 1);
      assert.equal(pubAuthz.seq, 2);
      assert.equal((pubAuthz.envelope.payload as { prev?: { seq?: number } }).prev?.seq, 1);

      // Step 8: Helper MCP syncs from owner's IPNS mailbox, ingests signed authorization, and unlocks!
      const sync1 = await helperMcp.syncFromPublicIpnsMailboxes();
      assert.ok(sync1.ingested >= 1, 'helper MCP must ingest owner authorization from IPNS prev chain');
      assert.ok(readFileSync(join(helperDataDir, 'helper-authorization.json'), 'utf8').includes(authz.grantId));

      const afterApprove = await helperMcp.callTool('verdant_thread_list', {});
      assert.equal(afterApprove.isError, false);

      // Check privileged tool passes authorization gate too (no ERR_HELPER_AWAITING_OWNER_APPROVAL / ERR_HELPER_REVOKED)
      const afterApprovePriv = await helperMcp.callTool('verdant_thread_create', {
        title: 'Authorized Thread',
        cardinality: 'self',
      });
      assert.equal(afterApprovePriv.isError, false, afterApprovePriv.content[0]?.text);

      // Step 9: Owner publishes signed revocation -> Helper MCP syncs and is immediately locked out (ERR_HELPER_REVOKED)
      const revocation = await createSignedHelperRevocation({
        ownerIdentity: owner,
        targetPrismId: joined.helperPrismId,
        targetIpnsMailbox: joined.helperIpnsMailbox,
        reason: 'E2E revocation test',
      });
      await ownerMailbox.publishEnvelope(owner, {
        destinationKeyId: joined.helperPrismId,
        payloadKind: 'catalog-pin',
        payload: {
          relayPayload: {
            type: HELPER_REVOCATION_SCHEMA,
            helperRevocation: revocation,
          },
        },
      });
      await helperMcp.syncFromPublicIpnsMailboxes();
      const afterRevoke = await helperMcp.callTool('verdant_thread_create', {
        title: 'Must Fail After Revoke',
        cardinality: 'self',
      });
      assert.equal(afterRevoke.isError, true);
      assert.match(afterRevoke.content[0].text, /ERR_HELPER_REVOKED/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
