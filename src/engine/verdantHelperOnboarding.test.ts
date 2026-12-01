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
import { sha256Hex } from '../../scripts/verdant-mcp-release';
import { blake3 as studioBlake3, jcs as studioJcs } from '../generated/studio/history-envelope.mjs';

describe('Sovereign 8-step helper onboarding, cryptographic revocation & roster authority (CIA)', () => {
  it('completes the full 8-step invite -> join -> approve -> authorize flow and refuses replay or tampering', async () => {
    const owner = await createPrismIdentity({ slug: 'alex', carrier: 'browser' });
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
    const owner = await createPrismIdentity({ slug: 'alex', carrier: 'browser' });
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
    const owner = await createPrismIdentity({ slug: 'alex', carrier: 'browser' });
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

  it('enforces cryptographic revocation dominance across grants, joins, roster updates, and StitchSync ingest', async () => {
    const owner = await createPrismIdentity({ slug: 'alex', carrier: 'browser' });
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
      const owner = await createPrismIdentity({ slug: 'alex', carrier: 'browser' });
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
});
