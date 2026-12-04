import './verdantHumanReleaseSession.integration.test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VerdantSpaceProposalsPanel } from '../components/VerdantSpaceProposalsPanel';
import { stewardBootstrapDeclarations, stewardEnrollmentRoute } from './verdantStewardEnrollmentRoute';
import { VerdantMcpRuntime, verifyCandidateManifestAndMediaInventory } from '../../scripts/verdant-mcp-server';
import { probeIpfsGatewayRoutes } from '../../scripts/mirror-publish';
import { evaluateVerdantRatchet, loadRatchetSnapshot } from '../../scripts/ratchet-gate';
import { createPrismIdentity, type PrismInstanceIdentity } from './stitchKernelCustody';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';
import { openChatPayload, ENCRYPTED_CHAT_SCHEMA } from './verdantEncryptedChat';
import { verifyEnvelopeV2 } from './verdantEnvelopeV2';
import {
  DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL,
  GATEWAY_SEND_DECISION_SCHEMA,
  MODEL_TRANSPORT_ROUTES,
  evaluateGatewayDirectRecipientDecision,
  evaluateGatewayMailboxDecision,
  evaluateGatewayReleaseDecision,
  evaluateGatewayRouteDecision,
  evaluateGatewaySendDecision,
  qualifyReleaseIpnsWriters,
  resetGatewayCooldowns,
  type SignedTransportRoute,
} from './verdantGatewayRegistry';
import {
  VerdantIpnsMailboxClient,
  createMemoryMailboxReservationStore,
} from './verdantIpnsMailbox';
import {
  MemoryDirectRecipientAdmissionStore,
  PushEngine,
  createMemoryDirectClaimStore,
  createSignedDirectDeliveryReceipt,
  sha256HexBytes,
} from './verdantPushClient';
import { createSignedEnvelopeV2 } from './verdantEnvelopeV2';
import {
  computeCidV1Raw,
  createEd25519IpnsKeypair,
  packCarV1,
  verifyAndDecodeIpnsV2Record,
} from './verdantOpenTransport';
import {
  REQUIRED_RELEASE_GATES,
  SPACE_AGREEMENT_SCHEMA,
  SPACE_PROMOTION_SCHEMA,
  SPACE_PROPOSAL_SCHEMA,
  SPACE_STEWARD_SIGNATURE_SCHEMA,
} from './verdantSpaceProposals';
import {
  STEWARD_BOOTSTRAP_SCHEMA,
  STEWARD_THRESHOLD_SCHEMA, signedByKeys,
} from './verdantStewardship';
import {
  VerdantStitchSyncClient, verifyStitchEventSignature,
  type StitchOutboxEntry,
  type StitchOutboxStore,
  type StitchThread,
  type StitchThreadEvent,
} from './verdantStitchSync';

const te = new TextEncoder();

let mockEventStep = 0;

async function signThreadEvent(
  identity: PrismInstanceIdentity,
  params: {
    readonly threadId: string;
    readonly kind: StitchThreadEvent['kind'];
    readonly body: string;
    readonly data?: Readonly<Record<string, unknown>>;
    readonly mlsEpoch?: number;
  },
): Promise<StitchThreadEvent> {
  mockEventStep += 1;
  const unsigned = {
    schema: 'verdant/thread-event/1' as const,
    threadId: params.threadId,
    kind: params.kind,
    at: new Date(Date.UTC(2026, 11, 3, 14, 0, mockEventStep)).toISOString(),
    senderPrismId: identity.prismId,
    senderKind: 'human' as const,
    mlsEpoch: params.mlsEpoch ?? 1,
    body: params.body,
    ...(params.data ? { data: params.data } : {}),
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const key = await crypto.subtle.importKey(
    'jwk',
    identity.privateKeyJwk!,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    te.encode(canonicalJson({ ...unsigned, digest })),
  );
  const signatureHex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    ...unsigned,
    id: `evt-${digest.slice(7, 19)}`,
    digest,
    signatureHex,
    publicKeyJwk: identity.publicKeyJwk,
  };
}

interface MockWriterState {
  readonly records: Map<string, Uint8Array>;
  readonly putLog: Array<{ readonly url: string; readonly ipnsName: string; readonly bytes: Uint8Array }>;
  mode: 'ok' | '429-dep' | '429-head' | 'opaque-dep' | 'timeout-head' | 'commit-then-timeout-head' | '403-scope';
}

function makeMockRoutingFetch(writers: Record<string, MockWriterState>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = String(input);
    const parsed = new URL(raw);
    const origin = parsed.origin;
    const state = writers[origin];
    if (!state) {
      return new Response('Unknown gateway', { status: 404 });
    }
    const prefix = '/routing/v1/ipns/';
    if (!parsed.pathname.startsWith(prefix)) {
      return new Response('Not found', { status: 404 });
    }
    const ipnsName = decodeURIComponent(parsed.pathname.slice(prefix.length));
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'PUT') {
      const bodyBytes = new Uint8Array(init?.body as ArrayBuffer);
      const isHead = parsed.searchParams.has('w') || bodyBytes.byteLength > 0;
      const dec = await verifyAndDecodeIpnsV2Record(ipnsName, bodyBytes);
      const isDependency = dec.ok && dec.sequence === 1 && state.records.size >= 0;
      // Classify head vs dependency PUT: mailbox head advances seq or matches primary record;
      // tests trigger dep mode on first PUT (e.g. part/prev) and head mode on the head PUT.
      const triggerDep = state.mode === '429-dep' || state.mode === 'opaque-dep';
      const triggerHead = state.mode === '429-head' || state.mode === 'timeout-head';
      void isHead;
      void isDependency;
      if (state.mode === '403-scope') {
        state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
        return new Response('Forbidden', { status: 403 });
      }
      if (state.mode === '429-dep' && triggerDep) {
        state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
        return new Response('Rate limited', { status: 429, headers: { 'Retry-After': '60' } });
      }
      if (state.mode === 'opaque-dep') {
        state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
        throw new TypeError('Failed to fetch');
      }
      if (state.mode === '429-head' && triggerHead) {
        // Accept dependencies (seq===1 parts), fail on mailbox head (or seq > 1 / head record).
        // Tests with prev/part force 429 on head when seq >= 2 or no parts when flagged explicitly.
        if (dec.ok && Number(dec.sequence) >= 1 && bodyBytes.byteLength > 0 && state.records.has(ipnsName)) {
          state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
          return new Response('Head 429', { status: 429, headers: { 'Retry-After': '60' } });
        }
        if (dec.ok && !dec.embeddedBytes) {
          state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
          return new Response('Head 429', { status: 429, headers: { 'Retry-After': '60' } });
        }
      }
      const isMailboxHeadRecord = () => {
        if (!dec.ok || !dec.embeddedBytes) return false;
        try {
          const parsedEnv = JSON.parse(new TextDecoder().decode(dec.embeddedBytes)) as {
            schema?: string;
            payload?: { ipnsMailbox?: string };
          };
          return parsedEnv?.schema === 'verdant/envelope/2' && parsedEnv?.payload?.ipnsMailbox === ipnsName;
        } catch {
          return false;
        }
      };
      if (state.mode === 'timeout-head' && isMailboxHeadRecord()) {
        state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'AbortError';
        throw err;
      }
      if (state.mode === 'commit-then-timeout-head' && isMailboxHeadRecord()) {
        state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
        state.records.set(ipnsName, bodyBytes);
        const err = new Error('The operation was aborted after remote commit');
        err.name = 'AbortError';
        throw err;
      }
      state.putLog.push({ url: raw, ipnsName, bytes: bodyBytes });
      state.records.set(ipnsName, bodyBytes);
      return new Response(null, { status: 200 });
    }
    const found = state.records.get(ipnsName);
    if (!found) return new Response('Not found', { status: 404 });
    return new Response(new Uint8Array(found), {
      status: 200,
      headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
    });
  }) as unknown as typeof fetch;
}

describe('sp-no-single-host-send-path-v1 r2 (NS-1..NS-8) & Proposal Card Signed-by-you UI', () => {
  it('NS-1, NS-4 & decision table: refuses <2 independent writers with ERR_SINGLE_HOST_DEPENDENCY, evaluates gateway-send-decision/1, and enforces zero host literals in shipped code', () => {
    // Release model loads transportRoutes cleanly without shipped source literals
    assert.ok(MODEL_TRANSPORT_ROUTES.length >= 4);
    assert.ok(DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL.startsWith('https://'));

    // NS-1 case A: 1 writer + 3 read-only trustless gateways -> ERR_SINGLE_HOST_DEPENDENCY
    const singlePlusReadOnly: SignedTransportRoute[] = [
      {
        id: 'writer-1',
        url: 'https://writer-one.example',
        kind: 'delegated-routing',
        operations: ['ipns:read', 'ipns:write'],
        failureDomain: 'domain-one',
        evidencedWrite: true,
      },
      {
        id: 'ro-1',
        url: 'https://ro-one.example',
        kind: 'trustless-gateway',
        operations: ['ipns:read', 'car:read'],
        failureDomain: 'domain-ro-1',
        evidencedWrite: false,
      },
      {
        id: 'ro-2',
        url: 'https://ro-two.example',
        kind: 'trustless-gateway',
        operations: ['ipns:read', 'car:read'],
        failureDomain: 'domain-ro-2',
        evidencedWrite: false,
      },
    ];
    const q1 = qualifyReleaseIpnsWriters(singlePlusReadOnly);
    assert.equal(q1.ok, false);
    assert.equal(q1.decision, 'refuseSingleWriter');
    assert.equal(q1.code, 'ERR_SINGLE_HOST_DEPENDENCY');
    assert.equal(q1.distinctFailureDomains.length, 1);
    assert.equal(q1.readOnlyOrUncapableCount, 2);

    // NS-1 case B: 2 URLs sharing the same failure domain/alias collapse to 1 -> ERR_SINGLE_HOST_DEPENDENCY
    const sameDomainAliases: SignedTransportRoute[] = [
      {
        id: 'writer-primary',
        url: 'https://primary-a.example',
        kind: 'delegated-routing',
        operations: ['ipns:read', 'ipns:write'],
        failureDomain: 'shared-provider',
        evidencedWrite: true,
      },
      {
        id: 'writer-alias',
        url: 'https://alias-a.example',
        kind: 'delegated-routing',
        operations: ['ipns:read', 'ipns:write'],
        aliasOf: 'writer-primary',
        evidencedWrite: true,
      },
    ];
    const q2 = qualifyReleaseIpnsWriters(sameDomainAliases);
    assert.equal(q2.ok, false);
    assert.equal(q2.code, 'ERR_SINGLE_HOST_DEPENDENCY');
    assert.equal(q2.aliasCollapsedCount, 1);

    // NS-1 case C: candidate manifest qualification in verifyCandidateManifestAndMediaInventory rejects single writer
    const mvFail = verifyCandidateManifestAndMediaInventory({
      revisionDigest: 'blake3:deadbeef',
      body: { transportRoutes: singlePlusReadOnly },
    });
    assert.equal(mvFail.ok, false);
    if (!mvFail.ok) assert.equal(mvFail.code, 'ERR_SINGLE_HOST_DEPENDENCY');

    // NS-1 case D: 2 distinct evidenced writers -> eligible
    const twoIndependent: SignedTransportRoute[] = [
      singlePlusReadOnly[0]!,
      {
        id: 'writer-2',
        url: 'https://writer-two.example',
        kind: 'delegated-routing',
        operations: ['ipns:read', 'ipns:write'],
        failureDomain: 'domain-two',
        evidencedWrite: true,
      },
    ];
    const q3 = qualifyReleaseIpnsWriters(twoIndependent);
    assert.equal(q3.ok, true);
    assert.equal(q3.decision, 'eligible');
    assert.equal(q3.distinctFailureDomains.length, 2);

    // gateway-send-decision/2 exact evaluation checks (release, route, send, mailbox)
    assert.equal(GATEWAY_SEND_DECISION_SCHEMA, 'verdant/contribution/gateway-send-decision/2');
    assert.equal(evaluateGatewayReleaseDecision({ independentWritersSufficient: true }), 'eligible');
    assert.equal(evaluateGatewayReleaseDecision({ independentWritersSufficient: false }), 'refuseSingleWriter');
    assert.equal(
      evaluateGatewayRouteDecision({
        scopeDenied: true,
        routeAuthorized: true,
        operationSupported: true,
        cooldownElapsed: true,
      }),
      'deny',
    );
    assert.equal(
      evaluateGatewayRouteDecision({
        scopeDenied: false,
        routeAuthorized: true,
        operationSupported: true,
        cooldownElapsed: true,
      }),
      'eligible',
    );
    assert.equal(
      evaluateGatewayRouteDecision({
        scopeDenied: false,
        routeAuthorized: true,
        operationSupported: true,
        cooldownElapsed: false,
      }),
      'skip',
    );
    assert.equal(evaluateGatewaySendDecision({ scopeDenied: true, audienceChanged: true }), 'deny');
    assert.equal(evaluateGatewaySendDecision({ audienceChanged: true, allRecipientReceipts: true }), 'holdForAudience');
    assert.equal(evaluateGatewaySendDecision({ allRecipientReceipts: true, writerReady: true }), 'complete');
    assert.equal(evaluateGatewaySendDecision({ claimHeldElsewhere: true, writerReady: true }), 'waitForClaim');
    assert.equal(evaluateGatewaySendDecision({ matchingHeadVerified: true, writerReady: true }), 'awaitRecipientReceipts');
    assert.equal(evaluateGatewaySendDecision({ headOutcomeUnknown: true, writerReady: true }), 'reconcileHead');
    assert.equal(evaluateGatewaySendDecision({ writerReady: true, dependencyMissing: true }), 'retryDependencies');
    assert.equal(evaluateGatewaySendDecision({ writerReady: true }), 'requestMailboxPublication');
    assert.equal(evaluateGatewaySendDecision({}), 'keepQueued');

    // Parallel (send, directRecipient) pairs + 6 guard cases + 4 missing route cases (`evt-61b0a3744a99`)
    const directReady = {
      routeAuthorized: true,
      routeCapable: true,
      routeReachable: true,
      cooldownElapsed: true,
    };
    const mailboxDirectPairs = {
      headOutcomeUnknown: [
        evaluateGatewaySendDecision({ headOutcomeUnknown: true }),
        evaluateGatewayDirectRecipientDecision(directReady),
      ],
      matchingHeadVerified: [
        evaluateGatewaySendDecision({ matchingHeadVerified: true }),
        evaluateGatewayDirectRecipientDecision(directReady),
      ],
      claimHeldElsewhere: [
        evaluateGatewaySendDecision({ claimHeldElsewhere: true }),
        evaluateGatewayDirectRecipientDecision(directReady),
      ],
      writerReady: [
        evaluateGatewaySendDecision({ writerReady: true }),
        evaluateGatewayDirectRecipientDecision(directReady),
      ],
    };
    assert.deepEqual(mailboxDirectPairs, {
      headOutcomeUnknown: ['reconcileHead', 'claimDirectRecipient'],
      matchingHeadVerified: ['awaitRecipientReceipts', 'claimDirectRecipient'],
      claimHeldElsewhere: ['waitForClaim', 'claimDirectRecipient'],
      writerReady: ['requestMailboxPublication', 'claimDirectRecipient'],
    });
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, scopeDenied: true }), 'deny');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, audienceChanged: true }), 'holdForAudience');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, outsideOriginalAudience: true }), 'deny');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, verifiedReceipt: true }), 'settled');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, directClaimHeldElsewhere: true }), 'waitForDirectClaim');
    assert.equal(
      evaluateGatewayDirectRecipientDecision({ ...directReady, transportAccepted: true, receiptWaitActive: true }),
      'awaitVerifiedReceipt',
    );
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, routeAuthorized: false }), 'keepPending');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, routeCapable: false }), 'keepPending');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, routeReachable: false }), 'keepPending');
    assert.equal(evaluateGatewayDirectRecipientDecision({ ...directReady, cooldownElapsed: false }), 'keepPending');

    // Exact 8-row decision.mailbox table (r3 / NS-9)
    assert.equal(evaluateGatewayMailboxDecision({ otherEventReserved: true, verifiedCommittedRecord: true }), 'waitForMailbox');
    assert.equal(evaluateGatewayMailboxDecision({ verifiedCommittedRecord: true, outcomeUnknown: true }), 'commitCheckpointAndRelease');
    assert.equal(
      evaluateGatewayMailboxDecision({
        verifiedSafeCurrentParent: true,
        priorAttemptFenced: true,
        reservedRecordSuperseded: true,
        outcomeUnknown: true,
      }),
      'reprepareSameEventUnderReservation',
    );
    assert.equal(
      evaluateGatewayMailboxDecision({
        outcomeUnknown: true,
        verifiedSafeCurrentParent: true,
        sameReservedRecord: true,
      }),
      'retryIdenticalRecordUnderReservation',
    );
    assert.equal(evaluateGatewayMailboxDecision({ outcomeUnknown: true }), 'keepReservationAndReconcile');
    assert.equal(
      evaluateGatewayMailboxDecision({ reservationOwned: true, preparedBytesPersisted: true }),
      'publishReservedRecord',
    );
    assert.equal(evaluateGatewayMailboxDecision({ reservationOwned: true }), 'prepareReservedRecord');
    assert.equal(evaluateGatewayMailboxDecision({}), 'reserveAndReadVerifiedParent');

    // NS-4: Zero-ceiling ratchet rejects hardcoded transport host literal in shipped code
    const cleanSnap = loadRatchetSnapshot(process.cwd());
    assert.equal(evaluateVerdantRatchet(cleanSnap).ok, true);
    const leakedHost = new URL(DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL).hostname;
    const tampered = evaluateVerdantRatchet({
      ...cleanSnap,
      srcFiles: {
        ...cleanSnap.srcFiles,
        'src/engine/ns4HostProbe.ts': `export const BAD = 'https://' + 'unused'; export const LEAK = 'https://${leakedHost}';`,
      },
    });
    assert.equal(tampered.ok, false);
    assert.ok(
      tampered.violations.some((v) => v.grammar === 'transport-host-literal:shipped-code-literal'),
      'NS-4 ratchet must reject undeclared transport host literal in shipped code',
    );
  });

  it('NS-2 & NS-5 (Browser): fails over to Writer B preserving identical signed dependency bytes on both HTTP 429 and opaque CORS TypeError, skips cooled Writer A, delivers once to enrolled receiver, and auto-recovers post-cooldown', async () => {
    resetGatewayCooldowns();
    try {
      const writers: Record<string, MockWriterState> = {
        'https://writer-a.example': { records: new Map(), putLog: [], mode: '429-dep' },
        'https://writer-b.example': { records: new Map(), putLog: [], mode: 'ok' },
      };
      const mockFetch = makeMockRoutingFetch(writers);

      const alice = await createPrismIdentity({ slug: 'ns2-alice', carrier: 'browser' });
      const bob = await createPrismIdentity({ slug: 'ns2-bob', carrier: 'browser' });
      const aliceHpke = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const bobHpke = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const aliceHpkePub = Buffer.from(await crypto.subtle.exportKey('raw', aliceHpke.publicKey)).toString('base64url');
      const bobHpkePub = Buffer.from(await crypto.subtle.exportKey('raw', bobHpke.publicKey)).toString('base64url');
      const aliceIpns = await createEd25519IpnsKeypair();

      const mailbox = new VerdantIpnsMailboxClient({
        writeRoutes: [
          {
            id: 'writer-a',
            url: 'https://writer-a.example',
            kind: 'delegated-routing',
            operations: ['ipns:read', 'ipns:write'],
            failureDomain: 'domain-a',
            throttleScope: 'scope-a',
            evidencedWrite: true,
          },
          {
            id: 'writer-b',
            url: 'https://writer-b.example',
            kind: 'delegated-routing',
            operations: ['ipns:read', 'ipns:write'],
            failureDomain: 'domain-b',
            throttleScope: 'scope-b',
            evidencedWrite: true,
          },
        ],
        readGateways: [
          { url: 'https://writer-a.example', kind: 'delegated-routing' },
          { url: 'https://writer-b.example', kind: 'delegated-routing' },
        ],
        fetchImpl: mockFetch,
        initialState: {
          schema: 'verdant/ipns-mailbox-state/1',
          keypair: aliceIpns,
          sequence: 0,
        },
        putMaxAttempts: 1,
      });

      const sender = new VerdantStitchSyncClient({ fetchImpl: mockFetch });
      const sAny = sender as unknown as {
        identity: PrismInstanceIdentity;
        bootedRoot: { keys: { hpke: { x: string; d: string } }; linked: string[] };
        ipnsMailbox: VerdantIpnsMailboxClient;
        threadsMap: Map<string, StitchThread>;
        peerProfilesMap: Map<string, { prismId: string; hpkePublicKey: string }>;
      };
      sAny.identity = alice;
      sAny.bootedRoot = { keys: { hpke: { x: aliceHpkePub, d: 'unused' } }, linked: [alice.prismId] };
      sAny.ipnsMailbox = mailbox;
      sender.setWriteRoutes([
        'https://writer-a.example',
        'https://writer-b.example',
      ]);

      const now = new Date().toISOString();
      const threadId = `thr-${blake3Digest(te.encode('ns2-browser')).slice(7, 19)}`;
      sAny.threadsMap.set(threadId, {
        schema: 'verdant/universal-thread/1',
        id: threadId,
        title: 'NS-2 Failover Thread',
        cardinality: 'dyadic',
        mlsEpoch: 1,
        participants: [
          { prismId: alice.prismId, kind: 'human', label: 'Alice' },
          { prismId: bob.prismId, kind: 'human', label: 'Bob' },
        ],
        createdAt: now,
        updatedAt: now,
      });
      sAny.peerProfilesMap.set(bob.prismId, { prismId: bob.prismId, hpkePublicKey: bobHpkePub });

      // Send 1 (large body forcing offloaded parts): Writer A returns 429 (Retry-After: 60) on dependency PUT -> Writer B receives identical dependency bytes + head!
      const largeBody = `ns2-msg-1:${'X'.repeat(3500)}`;
      const send1 = await sender.sendEvent({ threadId, kind: 'message', body: largeBody });
      assert.equal(send1.ok, true, send1.error);
      assert.equal(writers['https://writer-a.example'].putLog.length, 1, 'Writer A tried once then cooled down');
      assert.ok(writers['https://writer-b.example'].putLog.length >= 2, 'Writer B received dependencies + head');
      const firstDepToA = writers['https://writer-a.example'].putLog[0]!;
      const matchingDepOnB = writers['https://writer-b.example'].putLog.find((p) => p.ipnsName === firstDepToA.ipnsName);
      assert.ok(matchingDepOnB, 'Writer B must receive same dependency IPNS name failed on Writer A');
      assert.deepEqual(matchingDepOnB.bytes, firstDepToA.bytes, 'Writer B must receive byte-identical signed dependency record');

      // Outbox awaits Bob receipt even though head committed
      const outboxAfter1 = sender.getOutboxEntries();
      assert.equal(outboxAfter1.length, 1);
      assert.equal(outboxAfter1[0]!.publicationState, 'committed');
      assert.deepEqual(outboxAfter1[0]!.pendingRecipients, [bob.prismId]);

      // Send 2 within Retry-After window -> ZERO PUTs hit cooled Writer A!
      const send2 = await sender.sendEvent({ threadId, kind: 'message', body: 'ns2-msg-2-during-cooldown' });
      assert.equal(send2.ok, true, send2.error);
      assert.equal(writers['https://writer-a.example'].putLog.length, 1, 'cooled Writer A must receive zero repeat PUTs');

      // Enrolled receiver (Bob) polls via readGateways -> verifies & decrypts both messages chronologically with 0 duplicates!
      const receiver = new VerdantIpnsMailboxClient({
        readGateways: [
          { url: 'https://writer-a.example', kind: 'delegated-routing' },
          { url: 'https://writer-b.example', kind: 'delegated-routing' },
        ],
        fetchImpl: mockFetch,
      });
      const polled1 = await receiver.pollPeerMailbox(aliceIpns.ipnsName);
      assert.equal(polled1.envelopes.length, 2);
      const bobPrivJwk = await crypto.subtle.exportKey('jwk', bobHpke.privateKey);
      const decryptedBodies: string[] = [];
      for (const env of polled1.envelopes) {
        const vEnv = await verifyEnvelopeV2(env);
        assert.equal(vEnv.ok, true);
        const relayPayload = await receiver.resolveRelayPayload<{
          type?: string;
          sealedChat?: Parameters<typeof openChatPayload>[0]['sealed'];
        }>(env);
        assert.equal(relayPayload?.type, ENCRYPTED_CHAT_SCHEMA);
        const opened = await openChatPayload<{ type: string; event: StitchThreadEvent }>({
          sealed: relayPayload!.sealedChat!,
          recipientPrismIds: [bob.prismId],
          hpkePrivateJwk: bobPrivJwk,
        });
        assert.ok(opened);
        decryptedBodies.push(opened.event.body);
        sender.recordRecipientReceipt({
          idempotencyKeyOrEventId: opened.event.digest,
          recipientPrismId: bob.prismId,
          via: 'ipns-poll',
        });
      }
      assert.deepEqual(decryptedBodies, [largeBody, 'ns2-msg-2-during-cooldown']);
      const polledDup = await receiver.pollPeerMailbox(aliceIpns.ipnsName);
      assert.equal(polledDup.envelopes.length, 0, 'second receiver poll must admit zero duplicates');
      assert.equal(sender.getOutboxEntries().length, 0, 'all receipts recorded -> outbox complete');

      // NS-2 opaque CORS TypeError branch + NS-5 recovery after cooldown elapsed (simulated clock!)
      resetGatewayCooldowns();
      let clockMs = Date.now();
      const mbClock = new VerdantIpnsMailboxClient({
        writeRoutes: [
          {
            id: 'writer-a',
            url: 'https://writer-a.example',
            kind: 'delegated-routing',
            operations: ['ipns:read', 'ipns:write'],
            failureDomain: 'domain-a',
            throttleScope: 'scope-a',
            evidencedWrite: true,
          },
          {
            id: 'writer-b',
            url: 'https://writer-b.example',
            kind: 'delegated-routing',
            operations: ['ipns:read', 'ipns:write'],
            failureDomain: 'domain-b',
            throttleScope: 'scope-b',
            evidencedWrite: true,
          },
        ],
        fetchImpl: mockFetch,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: await createEd25519IpnsKeypair(), sequence: 0 },
        nowMsFn: () => clockMs,
        randomFn: () => 0,
        putMaxAttempts: 1,
      });
      writers['https://writer-a.example'].mode = 'opaque-dep';
      writers['https://writer-a.example'].putLog.length = 0;

      const opaqueRes = await mbClock.publishEnvelope(alice, {
        destinationKeyId: threadId,
        payload: { seq: 1 },
      });
      assert.equal(opaqueRes.committedWriterUrl, 'https://writer-b.example');
      assert.equal(writers['https://writer-a.example'].putLog.length, 1);

      // Next send at +5s: opaque cooldown still active -> skips Writer A completely
      clockMs += 5_000;
      const cooledRes = await mbClock.publishEnvelope(alice, {
        destinationKeyId: threadId,
        payload: { seq: 2 },
      });
      assert.equal(cooledRes.committedWriterUrl, 'https://writer-b.example');
      assert.equal(writers['https://writer-a.example'].putLog.length, 1, 'opaque CORS cooldown skips Writer A');

      // NS-5: advance clock past modeled backoff (30_000ms) & restore Writer A health -> Writer A returns automatically!
      clockMs += 40_000;
      writers['https://writer-a.example'].mode = 'ok';
      const recoveredRes = await mbClock.publishEnvelope(alice, {
        destinationKeyId: threadId,
        payload: { seq: 3 },
      });
      assert.equal(recoveredRes.committedWriterUrl, 'https://writer-a.example', 'NS-5: recovered Writer A rejoins pool automatically');
    } finally {
      resetGatewayCooldowns();
    }
  });

  it('NS-3, NS-6 & NS-7 (Browser Restart + Direct Peer Fallback + Head Reconciliation + Hold on Audience Change)', async () => {
    resetGatewayCooldowns();
    try {
      const persistedRows: StitchOutboxEntry[] = [];
      const outboxStore: StitchOutboxStore = {
        async load() {
          return JSON.parse(JSON.stringify(persistedRows)) as StitchOutboxEntry[];
        },
        async save(entries) {
          persistedRows.length = 0;
          persistedRows.push(...(JSON.parse(JSON.stringify(entries)) as StitchOutboxEntry[]));
        },
      };

      const writers: Record<string, MockWriterState> = {
        'https://writer-a.example': { records: new Map(), putLog: [], mode: '429-dep' },
        'https://writer-b.example': { records: new Map(), putLog: [], mode: '429-dep' },
      };
      const mockFetch = makeMockRoutingFetch(writers);

      const alice = await createPrismIdentity({ slug: 'ns3-alice', carrier: 'browser' });
      const peer1 = await createPrismIdentity({ slug: 'ns3-p1', carrier: 'browser' });
      const peer2 = await createPrismIdentity({ slug: 'ns3-p2', carrier: 'browser' });
      const sharedIpns = await createEd25519IpnsKeypair();

      const hpkeA = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const hpke1 = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const hpke2 = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const pubA = Buffer.from(await crypto.subtle.exportKey('raw', hpkeA.publicKey)).toString('base64url');
      const pub1 = Buffer.from(await crypto.subtle.exportKey('raw', hpke1.publicKey)).toString('base64url');
      const pub2 = Buffer.from(await crypto.subtle.exportKey('raw', hpke2.publicKey)).toString('base64url');

      const directDeliveredTo: Array<{ recipient: string; sealedJson: string }> = [];
      let peer1Reachable = true;

      const makeClient = async () => {
        const mb = new VerdantIpnsMailboxClient({
          writeRoutes: ['https://writer-a.example', 'https://writer-b.example'],
          readGateways: [{ url: 'https://writer-b.example', kind: 'delegated-routing' }],
          fetchImpl: mockFetch,
          initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: sharedIpns, sequence: 0 },
          putMaxAttempts: 1,
        });
        const cl = new VerdantStitchSyncClient({
          outboxStore,
          fetchImpl: mockFetch,
          directPeerDeliverer: async ({ recipientPrismId, sealedEnvelope }) => {
            if (recipientPrismId === peer1.prismId && peer1Reachable) {
              directDeliveredTo.push({ recipient: recipientPrismId, sealedJson: JSON.stringify(sealedEnvelope) });
              return { delivered: true, via: 'webrtc-direct', receiptAt: new Date().toISOString() };
            }
            return { delivered: false, reason: 'peer offline' };
          },
        });
        const anyCl = cl as unknown as {
          identity: PrismInstanceIdentity;
          bootedRoot: { keys: { hpke: { x: string } }; linked: string[] };
          ipnsMailbox: VerdantIpnsMailboxClient;
          threadsMap: Map<string, StitchThread>;
          peerProfilesMap: Map<string, { prismId: string; hpkePublicKey: string }>;
        };
        anyCl.identity = alice;
        anyCl.bootedRoot = { keys: { hpke: { x: pubA } }, linked: [alice.prismId] };
        anyCl.ipnsMailbox = mb;
        cl.setWriteRoutes(['https://writer-a.example', 'https://writer-b.example']);
        const now = new Date().toISOString();
        anyCl.threadsMap.set('thr-ns3-restart', {
          schema: 'verdant/universal-thread/1',
          id: 'thr-ns3-restart',
          title: 'NS-3 Thread',
          cardinality: 'multi-party',
          mlsEpoch: 1,
          participants: [
            { prismId: alice.prismId, kind: 'human', label: 'Alice' },
            { prismId: peer1.prismId, kind: 'human', label: 'Peer 1' },
            { prismId: peer2.prismId, kind: 'human', label: 'Peer 2' },
          ],
          createdAt: now,
          updatedAt: now,
        });
        anyCl.peerProfilesMap.set(peer1.prismId, { prismId: peer1.prismId, hpkePublicKey: pub1 });
        anyCl.peerProfilesMap.set(peer2.prismId, { prismId: peer2.prismId, hpkePublicKey: pub2 });
        return cl;
      };

      // 1. Browser 1 attempts Send when BOTH routers are down; peer1 receives directly, peer2 stays pending!
      const client1 = await makeClient();
      const sendFail = await client1.sendEvent({
        threadId: 'thr-ns3-restart',
        kind: 'message',
        body: 'survives browser restart!',
      });
      assert.equal(sendFail.ok, false, 'partial direct delivery cannot falsely report full send');
      assert.equal(persistedRows.length, 1, 'signed + sealed event persisted durably BEFORE failure');
      assert.equal(persistedRows[0]!.publicationState, 'pending');
      assert.deepEqual(Object.keys(persistedRows[0]!.receipts), [peer1.prismId]);
      assert.deepEqual(persistedRows[0]!.pendingRecipients, [peer2.prismId]);
      assert.equal(directDeliveredTo.length, 1);
      const originalSealedJson = JSON.stringify(persistedRows[0]!.sealedEnvelope);

      // 2. Simulate full browser restart: reset in-memory cooldowns, Writer B recovers, create fresh client2
      resetGatewayCooldowns();
      writers['https://writer-b.example'].mode = 'ok';
      const client2 = await makeClient();
      const restoredCount = await client2.restoreDurableOutbox();
      assert.equal(restoredCount, 1);

      const retried = await client2.retryPendingOutbox();
      assert.equal(retried.pending, 0, 'outbox head committed on Writer B after restart');
      assert.equal(directDeliveredTo.length, 1, 'already-receipted peer1 must never be duplicated');

      // Peer 2 reads committed head from Writer B & verifies identical sealed bytes + original signature
      const putsOnB = writers['https://writer-b.example'].putLog.length;
      assert.ok(putsOnB >= 1);
      const receiver2 = new VerdantIpnsMailboxClient({
        readGateways: [{ url: 'https://writer-b.example', kind: 'delegated-routing' }],
        fetchImpl: mockFetch,
      });
      const r2Poll = await receiver2.pollPeerMailbox(sharedIpns.ipnsName);
      assert.equal(r2Poll.envelopes.length, 1);
      const r2Relay = await receiver2.resolveRelayPayload<{ type: string; sealedChat: Parameters<typeof openChatPayload>[0]['sealed'] }>(
        r2Poll.envelopes[0]!,
      );
      assert.equal(JSON.stringify(r2Relay), originalSealedJson, 'replayed sealed payload must be byte-identical across restart');

      // 3. No duplicate PUTs when retryPendingOutbox runs again (awaiting peer2 receipt only)
      const retriedAgain = await client2.retryPendingOutbox();
      assert.equal(retriedAgain.committed, 1);
      assert.equal(writers['https://writer-b.example'].putLog.length, putsOnB, 'zero duplicate PUTs on committed entry');

      // 4. NS-6: Reconcile head on indeterminate timeout before retry!
      const recWriters: Record<string, MockWriterState> = {
        'https://timeout-rec.example': { records: new Map(), putLog: [], mode: 'ok' },
      };
      const recFetch = makeMockRoutingFetch(recWriters);
      const recKp = await createEd25519IpnsKeypair();
      const recMb = new VerdantIpnsMailboxClient({
        writeRoutes: ['https://timeout-rec.example'],
        readGateways: [{ url: 'https://timeout-rec.example', kind: 'delegated-routing' }],
        fetchImpl: recFetch,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: recKp, sequence: 0 },
      });
      const prepBundle = await recMb.prepareEnvelopeBundle(alice, {
        destinationKeyId: 'thr-rec',
        payload: { hello: 'reconcile' },
      });
      // Simulate server committing the record right as client timed out
      recWriters['https://timeout-rec.example'].records.set(recKp.ipnsName, prepBundle.recordBytes);
      const recCheck = await recMb.reconcileHead({
        envelopeId: prepBundle.envelope.id,
        envelopeDigest: prepBundle.envelope.digest,
      });
      assert.equal(recCheck.status, 'committed');
      assert.equal(recCheck.headSeq, 1);

      // 5. NS-7 holdForAudience: if roster changes while draft is queued, needsReview freezes original audience
      resetGatewayCooldowns();
      writers['https://writer-a.example'].mode = '429-dep';
      writers['https://writer-b.example'].mode = '429-dep';
      persistedRows.length = 0;
      const client3 = await makeClient();
      peer1Reachable = false;
      const holdSend = await client3.sendEvent({
        threadId: 'thr-ns3-restart',
        kind: 'message',
        body: 'freeze audience',
      });
      assert.equal(holdSend.ok, false);
      const outsider = await createPrismIdentity({ slug: 'ns7-new', carrier: 'browser' });
      const c3Any = client3 as unknown as { threadsMap: Map<string, StitchThread> };
      const curThr = c3Any.threadsMap.get('thr-ns3-restart')!;
      c3Any.threadsMap.set('thr-ns3-restart', {
        ...curThr,
        mlsEpoch: 2,
        participants: [...curThr.participants, { prismId: outsider.prismId, kind: 'human', label: 'Newcomer' }],
      });
      writers['https://writer-b.example'].mode = 'ok';
      await client3.retryPendingOutbox();
      assert.equal(client3.getSnapshot().heldDrafts[0]?.needsReview, true, 'audience change must holdForAudience without sending');
    } finally {
      resetGatewayCooldowns();
    }
  });

  it('NS-2, NS-3 & NS-6 (Native MCP): never drops queued items on 429/timeout/part-429, survives restart, and fails over cleanly to Writer B', async () => {
    resetGatewayCooldowns();
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-ns-mcp-'));
    try {
      const writers: Record<string, MockWriterState> = {
        'https://mcp-writer-a.example': { records: new Map(), putLog: [], mode: '429-dep' },
        'https://mcp-writer-b.example': { records: new Map(), putLog: [], mode: 'ok' },
      };
      const sharedFetch = makeMockRoutingFetch(writers);

      const peer = await createPrismIdentity({ slug: 'ns-mcp-peer', carrier: 'browser' });
      const peerHpke = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const peerHpkePub = Buffer.from(await crypto.subtle.exportKey('raw', peerHpke.publicKey)).toString('base64url');
      const peerPrivJwk = await crypto.subtle.exportKey('jwk', peerHpke.privateKey);

      // 1. Single failing writer (429): retryHeldSends MUST report { sent: 0, held: 1 } and NEVER erase durable outbox!
      const mbKp = await createEd25519IpnsKeypair();
      mkdirSync(join(tmp, '.verdant', 'mcp'), { recursive: true });
      writeFileSync(
        join(tmp, '.verdant', 'mcp', 'ipns-mailbox-key.json'),
        `${JSON.stringify({ ...mbKp, schema: 'verdant/ipns-mailbox-key/1' }, null, 2)}\n`,
      );
      const rt1 = new VerdantMcpRuntime({
        cwd: tmp,
        holoPath: join(tmp, 'no-holo.holo'),
        delegatedRoutingUrl: 'https://mcp-writer-a.example',
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
      });
      const node1Id = await rt1.ensureInitialized();
      const adapter1 = rt1.getStudioAdapter();
      adapter1.storePeerProfile({
        schema: 'verdant/substrate-profile/1',
        prismId: peer.prismId,
        peerId: peer.prismId,
        kind: 'human',
        hpkePublicKey: peerHpkePub,
        publicKeyJwk: peer.publicKeyJwk,
        updatedAt: new Date().toISOString(),
      });
      const thr = await rt1.createThread({
        title: 'NS Native MCP Thread',
        cardinality: 'dyadic',
        participants: [
          { prismId: node1Id.prismId, label: 'Node', kind: 'agent' },
          { prismId: peer.prismId, label: 'Peer', kind: 'human' },
        ],
      });

      const send1 = await rt1.callTool('verdant_thread_send', {
        threadId: thr.id,
        kind: 'message',
        body: 'native mcp durable message',
      });
      const parsed1 = JSON.parse(send1.content[0].text) as { delivery?: { state: string } };
      assert.equal(parsed1.delivery?.state, 'queued');
      assert.equal(rt1.getOutboxEntries().length, 2, 'both createThread and sendEvent queue cleanly in durable outbox');

      // Re-trying while Writer A still returns timeout must NEVER falsely drain or report sent > 0!
      resetGatewayCooldowns();
      writers['https://mcp-writer-a.example'].mode = 'timeout-head';
      const retryTimeout = await rt1.retryHeldSends();
      assert.deepEqual(retryTimeout, { sent: 0, held: 2 }, 'head timeout must NEVER drop outbox items or falsely count sent');
      assert.equal(rt1.getOutboxEntries().length, 2);
      rt1.dispose();

      // 2. Restart fresh VerdantMcpRuntime on same dataDir with [Writer A (429), Writer B (200)] -> failover commits!
      resetGatewayCooldowns();
      writers['https://mcp-writer-a.example'].mode = '429-dep';
      writers['https://mcp-writer-a.example'].putLog.length = 0;

      const rt2 = new VerdantMcpRuntime({
        cwd: tmp,
        holoPath: join(tmp, 'no-holo.holo'),
        delegatedRoutingUrls: ['https://mcp-writer-a.example', 'https://mcp-writer-b.example'],
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
      });
      await rt2.ensureInitialized();
      const retryFailover = await rt2.retryHeldSends();
      assert.deepEqual(retryFailover, { sent: 2, held: 0 });
      assert.ok(writers['https://mcp-writer-b.example'].putLog.length >= 2, 'Writer B committed queued sends across restart');

      // Enrolled receiver reads from [Writer A, Writer B] & decrypts original event once!
      const mbKey = JSON.parse(readFileSync(join(tmp, '.verdant', 'mcp', 'ipns-mailbox-key.json'), 'utf8')) as {
        ipnsName: string;
      };
      const receiver = new VerdantIpnsMailboxClient({
        readGateways: [
          { url: 'https://mcp-writer-a.example', kind: 'delegated-routing' },
          { url: 'https://mcp-writer-b.example', kind: 'delegated-routing' },
        ],
        fetchImpl: sharedFetch,
      });
      const recPoll = await receiver.pollPeerMailbox(mbKey.ipnsName);
      assert.equal(recPoll.envelopes.length, 2, 'receiver recovers both queued thread-created and thread-event cleanly');
      const openedBodies: string[] = [];
      for (const env of recPoll.envelopes) {
        const recRelay = await receiver.resolveRelayPayload<{
          type?: string;
          sealedChat?: Parameters<typeof openChatPayload>[0]['sealed'];
        }>(env);
        assert.equal(recRelay?.type, ENCRYPTED_CHAT_SCHEMA);
        const opened = await openChatPayload<{ type: string; event?: StitchThreadEvent }>({
          sealed: recRelay!.sealedChat!,
          recipientPrismIds: [peer.prismId],
          hpkePrivateJwk: peerPrivJwk,
        });
        assert.ok(opened);
        if (opened.type === 'verdant/thread-event/1' && opened.event) {
          openedBodies.push(opened.event.body);
        }
      }
      assert.deepEqual(openedBodies, ['native mcp durable message']);
      const dupPoll = await receiver.pollPeerMailbox(mbKey.ipnsName);
      assert.equal(dupPoll.envelopes.length, 0);
      rt2.dispose();
    } finally {
      resetGatewayCooldowns();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('steward enrollment waits for an authenticated context and an admitted room, in either arrival order', async () => {
    const root = await createPrismIdentity({ slug: 'root', carrier: 'browser' });
    const applicant = await createPrismIdentity({ slug: 'applicant', carrier: 'browser' });
    const trust = signedByKeys([{ publicKeyXY: [root.publicKeyJwk.x!, root.publicKeyJwk.y!] }]);
    const declare = (threadId: string, contexts: string[], signer = root) => signThreadEvent(signer, {
      threadId, kind: 'frame-update', body: 'Bootstrap governance', data: { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts },
    });
    const accepted = await declare('gov-a', ['releases']);
    const different = await declare('gov-b', ['design']);
    const conflict = await declare('gov-b', ['releases']);
    const outsider = await declare('proposal-room', ['releases'], applicant);
    const forged = { ...accepted, signatureHex: '00'.repeat(64) };
    const makeRoom = (id: string, joined = false): StitchThread => ({
      schema: 'verdant/universal-thread/1', id, title: 'A room', cardinality: 'multi-party', mlsEpoch: 2,
      participants: (joined ? [root, applicant] : [root]).map(p => ({ prismId: p.prismId, kind: 'human' })),
      createdAt: accepted.at, updatedAt: accepted.at,
    });
    const route = async (eventsByThread: Record<string, StitchThreadEvent[]>, threads: StitchThread[], name = 'releases') => {
      const snapshot = { localPrismId: applicant.prismId, linkedPrismIds: [], threads, eventsByThread };
      const declarations = stewardBootstrapDeclarations(snapshot, trust);
      const signatures = new Map(await Promise.all(declarations.map(async e => [e, (await verifyStitchEventSignature(e)).ok] as const)));
      return stewardEnrollmentRoute(snapshot, name, declarations, signatures);
    };
    const proposalRoom = makeRoom('proposal-room');
    const canonical = makeRoom('gov-a', true);
    assert.match((await route({ 'proposal-room': [outsider, accepted] }, [proposalRoom])).message, /signed governance snapshot/);
    assert.equal((await route({ 'gov-a': [forged] }, [canonical])).threadId, null, 'copying the trusted public key cannot authenticate the declaration');
    assert.match((await route({ 'gov-a': [accepted] }, [proposalRoom])).message, /gov-a.*signed roster/);
    assert.equal((await route({ 'gov-a': [accepted] }, [makeRoom('gov-a')])).threadId, null);
    assert.equal((await route({}, [canonical])).threadId, null, 'a room roster alone is insufficient');
    assert.equal((await route({ 'gov-b': [different], 'gov-a': [accepted, accepted] }, [proposalRoom, canonical])).threadId, 'gov-a');
    assert.equal((await route({ 'gov-a': [accepted] }, [canonical], 'design')).threadId, null);
    const first = await route({ 'gov-a': [accepted], 'gov-b': [conflict] }, [canonical]);
    const second = await route({ 'gov-b': [conflict], 'gov-a': [accepted] }, [canonical]);
    assert.equal(first.threadId, null); assert.match(first.message, /gov-a, gov-b/); assert.deepEqual(first, second);
  });

  it('a release with complete thread history needs an authenticated issuer request before the browser enables Sign', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verdant-no-request-'));
    const rt = new VerdantMcpRuntime({
      cwd: dir, dataDir: join(dir, 'mcp'), custodyDir: join(dir, 'custody'),
      followedMailboxes: [], fetchImpl: async () => new Response(null, { status: 404 }),
    });
    try {
      const id = await rt.ensureInitialized();
      const rootGrantKeys = [{ publicKeyXY: [id.publicKeyJwk.x!, id.publicKeyJwk.y!] as const }];
      const room = await rt.createThread({
        title: 'Isolated test room', cardinality: 'self', participants: [{ prismId: id.prismId, kind: 'agent', label: 'Fixture' }],
      });
      for (const data of [
        { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['releases'] },
        { schema: STEWARD_THRESHOLD_SCHEMA, context: 'releases', threshold: 1 },
      ]) {
        await rt.sendThreadEvent({ threadId: room.id, kind: 'frame-update', body: 'Fixture governance', data });
      }
      const proposalId = 'rel-fixture';
      const proposal = async (action: string, more: Record<string, unknown> = {}) => {
        const result = await rt.callTool('verdant_space_proposal', { action, proposalId, threadId: room.id, ...more });
        assert.equal(result.isError, false, result.content[0].text);
      };
      await proposal('create', { context: 'releases', title: 'Release', refiners: [id.prismId], summary: 'Test', body: {} });
      await proposal('agree');
      await proposal('promote');
      // Historical thread receipts are authentic fixture messages but do not prove issuer delivery.
      await proposal('gate-receipt', { gates: REQUIRED_RELEASE_GATES.map(gate => ({ gate, ok: true })) });
      const response = await rt.handleJsonRpc({
        jsonrpc: '2.0', id: 1, method: 'resources/read', params: {uri: 'verdant://thread/'+room.id, viewerPrismId:id.prismId},
      }) as { result: { contents: [{text:string}] } };
      const record = JSON.parse(response.result.contents[0].text);
      assert.equal(record.execution, undefined);
      const snap = { localPrismId: id.prismId, threads: [room], eventsByThread: {[room.id]:record.events} };
      const client = { subscribe: () => () => {}, getSnapshot: () => snap as never, sendEvent: async () => { throw Error('unexpected signing attempt'); } };
      const html = renderToStaticMarkup(createElement(VerdantSpaceProposalsPanel, { stitchClient: client, rootGrantKeys, selectedProposalId: proposalId }));
      assert.ok(html.includes('This tab cannot verify a signing request from the release issuer.'));
      const tag = html.match(/<button\b[^>]*\bdata-testid="proposal-sign-rel-fixture"[^>]*>/)?.[0];
      assert.ok(tag,'the steward must see their release action');
      assert.match(tag, /\sdisabled(?:=""|\s|>)/,'release signing needs the issuer’s open request for this viewer');
    } finally {
      rt.dispose();
      rmSync(dir, {recursive:true,force:true});
    }
  });

  it('Proposal Card UI: visibly renders green "Signed by you" badge, signer summary, and Stewards threshold guidance when promoted and signed without threshold', async () => {
    const rootSteward = await createPrismIdentity({ slug: 'ui-steward', carrier: 'browser' });
    const refiner = await createPrismIdentity({ slug: 'ui-refiner', carrier: 'local' });
    const threadId = `thr-${blake3Digest(te.encode('ui-signed-by-you')).slice(7, 19)}`;

    const bootEv = await signThreadEvent(rootSteward, {
      threadId,
      kind: 'frame-update',
      body: 'Bootstrap governance',
      data: { schema: STEWARD_BOOTSTRAP_SCHEMA, contexts: ['engineering'] },
    });
    const propId = 'sp-ui-signed-check';
    const propPayload = {
      proposalId: propId,
      title: 'Signed by you UI check',
      summary: 'Verify badge when threshold missing',
      body: { ok: true },
      parent: null,
    };
    const propDigest = blake3Digest(canonicalJson(propPayload));
    const propEv = await signThreadEvent(refiner, {
      threadId,
      kind: 'frame-update',
      body: 'Propose',
      data: {
        schema: SPACE_PROPOSAL_SCHEMA,
        proposalId: propId,
        context: 'engineering',
        refiners: [refiner.prismId],
        title: propPayload.title,
        summary: propPayload.summary,
        body: propPayload.body,
        digest: propDigest,
      },
    });
    const agreeEv = await signThreadEvent(refiner, {
      threadId,
      kind: 'frame-update',
      body: 'Agree',
      data: { schema: SPACE_AGREEMENT_SCHEMA, proposalId: propId, revisionDigest: propDigest },
    });
    const promoteEv = await signThreadEvent(refiner, {
      threadId,
      kind: 'frame-update',
      body: 'Promote',
      data: { schema: SPACE_PROMOTION_SCHEMA, proposalId: propId, revisionDigest: propDigest },
    });
    const signEv = await signThreadEvent(rootSteward, {
      threadId,
      kind: 'frame-update',
      body: 'Steward signature',
      data: { schema: SPACE_STEWARD_SIGNATURE_SCHEMA, proposalId: propId, revisionDigest: propDigest },
    });

    const mockSnap = {
      localPrismId: rootSteward.prismId,
      eventsByThread: {
        [threadId]: [bootEv, propEv, agreeEv, promoteEv, signEv],
      },
      threads: [
        {
          id: threadId,
          participants: [
            { prismId: rootSteward.prismId, label: 'Steward' },
            { prismId: refiner.prismId, label: 'Refiner' },
          ],
        },
      ],
    };
    const mockClient = {
      subscribe: () => () => {},
      getSnapshot: () => mockSnap as never,
      sendEvent: async () => ({ ok: true }),
    };

    const html = renderToStaticMarkup(
      createElement(VerdantSpaceProposalsPanel, {
        stitchClient: mockClient as never,
        rootGrantKeys: [
          {
            publicKeyXY: [String(rootSteward.publicKeyJwk.x), String(rootSteward.publicKeyJwk.y)],
          },
        ],
      }),
    );

    const firstRoot = renderToStaticMarkup(createElement(VerdantSpaceProposalsPanel, {
      stitchClient: { ...mockClient, getSnapshot: () => ({ ...mockSnap, eventsByThread: { [threadId]: [propEv, agreeEv, promoteEv, signEv] } }) as never },
      rootGrantKeys: [{ publicKeyXY: [String(rootSteward.publicKeyJwk.x), String(rootSteward.publicKeyJwk.y)] }],
    }));
    assert.match(firstRoot, /Declare myself first steward of engineering/, 'first trusted root can still bootstrap an unstewarded context');
    assert.ok(html.includes(`data-testid="proposal-signed-by-you-${propId}"`), 'must render green Signed by you badge');
    assert.ok(html.includes('Signed by you'), 'badge text must say Signed by you');
    assert.ok(html.includes(`data-testid="proposal-signer-summary-${propId}"`), 'must render signer summary');
    assert.ok(
      html.includes('Stewards → Record threshold for engineering to finalize.'),
      'must point steward to Stewards -> Record threshold when threshold is unset',
    );
    assert.equal(html.includes(`data-testid="proposal-sign-${propId}"`), false, 'must hide redundant Sign button once signed by viewer');
  });

  it('NS-9 (Browser): linearizes concurrent cross-destination sends (1->2->3), preserves reservation across lost ack + stale secondary + restart, enforces fork fencing, and isolates other mailboxes/receipts/direct links', async () => {
    resetGatewayCooldowns();
    try {
      const writers: Record<string, MockWriterState> = {
        'https://ns9-primary.example': { records: new Map(), putLog: [], mode: 'ok' },
        'https://ns9-secondary.example': { records: new Map(), putLog: [], mode: 'ok' },
      };
      const fetchA = makeMockRoutingFetch(writers);

      const alice = await createPrismIdentity({ slug: 'ns9-alice', carrier: 'browser' });
      const bob = await createPrismIdentity({ slug: 'ns9-bob', carrier: 'browser' });
      const carol = await createPrismIdentity({ slug: 'ns9-carol', carrier: 'browser' });
      const aliceHpke = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const aliceHpkePub = Buffer.from(await crypto.subtle.exportKey('raw', aliceHpke.publicKey)).toString('base64url');
      const aliceKp = await createEd25519IpnsKeypair();
      const bobHpke = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const bobPub = Buffer.from(await crypto.subtle.exportKey('raw', bobHpke.publicKey)).toString('base64url');
      const bobPrivJwk = await crypto.subtle.exportKey('jwk', bobHpke.privateKey);
      const carolHpke = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const carolPub = Buffer.from(await crypto.subtle.exportKey('raw', carolHpke.publicKey)).toString('base64url');
      const carolPrivJwk = await crypto.subtle.exportKey('jwk', carolHpke.privateKey);

      const writeRoutes: SignedTransportRoute[] = [
        {
          id: 'ns9-prim',
          url: 'https://ns9-primary.example',
          kind: 'delegated-routing',
          operations: ['ipns:read', 'ipns:write'],
          failureDomain: 'domain:prim',
          throttleScope: 'scope:prim',
          evidencedWrite: true,
          authorized: true,
          policyAllowed: true,
        },
        {
          id: 'ns9-sec',
          url: 'https://ns9-secondary.example',
          kind: 'delegated-routing',
          operations: ['ipns:read', 'ipns:write'],
          failureDomain: 'domain:sec',
          throttleScope: 'scope:sec',
          evidencedWrite: true,
          authorized: true,
          policyAllowed: true,
        },
      ];

      let persistedRows: StitchOutboxEntry[] = [];
      const outboxStore: StitchOutboxStore = {
        load: async () => persistedRows.map((e) => ({ ...e })),
        save: async (entries: readonly StitchOutboxEntry[]) => {
          persistedRows = entries.map((e) => ({ ...e }));
        },
      };
      const reservationStore = createMemoryMailboxReservationStore();

      const makeBrowserClient = async (writerId: string, mbInitialSeq = 0) => {
        const mbClient = new VerdantIpnsMailboxClient({
          writeRoutes,
          readGateways: writeRoutes.map((r) => ({ url: r.url, kind: 'delegated-routing' })),
          fetchImpl: fetchA,
          initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: aliceKp, sequence: mbInitialSeq },
          putMaxAttempts: 1,
          reservationStore,
          writerId,
        });
        let directOnline = false;
        const directDelivered: Array<{ recipientPrismId: string; idempotencyKey: string }> = [];
        const client = new VerdantStitchSyncClient({
          outboxStore,
          fetchImpl: fetchA,
          writeRoutes,
          reservationStore,
          writerId,
          directPeerDeliverer: async (req) => {
            if (!directOnline) return { delivered: false };
            directDelivered.push({ recipientPrismId: req.recipientPrismId, idempotencyKey: req.idempotencyKey });
            return { delivered: true, via: 'direct-test' };
          },
        });
        const cAny = client as unknown as {
          identity: PrismInstanceIdentity;
          bootedRoot: { keys: { hpke: { x: string; d: string } }; linked: string[] };
          ipnsMailbox: VerdantIpnsMailboxClient;
          activeIdentity: PrismInstanceIdentity | null;
          activeConfig: { provider: 'direct'; handle: string; syncTopic: string; relayUrl: string } | null;
          peerProfilesMap: Map<string, { prismId: string; hpkePublicKey?: string; updatedAt: string }>;
          threadsMap: Map<string, StitchThread>;
          eventsMap: Map<string, StitchThreadEvent[]>;
        };
        cAny.identity = alice;
        cAny.bootedRoot = { keys: { hpke: { x: aliceHpkePub, d: 'unused' } }, linked: [alice.prismId] };
        cAny.ipnsMailbox = mbClient;
        cAny.activeIdentity = alice;
        cAny.activeConfig = { provider: 'direct', handle: 'alice', syncTopic: 'topic-ns9', relayUrl: '' };
        cAny.peerProfilesMap.set(bob.prismId, { prismId: bob.prismId, hpkePublicKey: bobPub, updatedAt: new Date().toISOString() });
        cAny.peerProfilesMap.set(carol.prismId, { prismId: carol.prismId, hpkePublicKey: carolPub, updatedAt: new Date().toISOString() });
        cAny.threadsMap.set('thr-dest-a', {
          schema: 'verdant/universal-thread/1',
          id: 'thr-dest-a',
          title: 'Dest A',
          cardinality: 'dyadic',
          mlsEpoch: 1,
          participants: [
            { prismId: alice.prismId, kind: 'human', ipnsMailbox: aliceKp.ipnsName },
            { prismId: bob.prismId, kind: 'human' },
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        cAny.threadsMap.set('thr-dest-b', {
          schema: 'verdant/universal-thread/1',
          id: 'thr-dest-b',
          title: 'Dest B',
          cardinality: 'dyadic',
          mlsEpoch: 1,
          participants: [
            { prismId: alice.prismId, kind: 'human', ipnsMailbox: aliceKp.ipnsName },
            { prismId: carol.prismId, kind: 'human' },
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        return {
          client,
          mbClient,
          setDirectOnline: (v: boolean) => {
            directOnline = v;
          },
          directDelivered,
        };
      };

      // 1. Seed seq=1 on both primary and secondary, then fire TWO concurrent cross-destination sends (seq 2 -> seq 3)
      const h1 = await makeBrowserClient('browser-w1');
      await h1.mbClient.publishEnvelope(alice, {
        destinationKeyId: 'thr-seed',
        payloadKind: 'catalog-pin',
        payload: { relayPayload: { type: 'verdant/substrate-profile/1', step: 'seed-1' } },
      });
      // Mirror seed seq=1 to secondary so secondary starts with valid older head seq=1
      const seedRec = writers['https://ns9-primary.example'].records.get(aliceKp.ipnsName)!;
      writers['https://ns9-secondary.example'].records.set(aliceKp.ipnsName, seedRec);

      const [concA, concB] = await Promise.all([
        h1.client.sendEvent({ threadId: 'thr-dest-a', kind: 'message', body: 'concurrent dest A' }),
        h1.client.sendEvent({ threadId: 'thr-dest-b', kind: 'message', body: 'concurrent dest B' }),
      ]);
      assert.equal(concA.ok, true, concA.error);
      assert.equal(concB.ok, true, concB.error);

      const decHeadConc = await verifyAndDecodeIpnsV2Record(
        aliceKp.ipnsName,
        writers['https://ns9-primary.example'].records.get(aliceKp.ipnsName)!,
      );
      assert.equal(decHeadConc.sequence, 3, 'concurrent cross-destination sends must serialize 1 -> 2 -> 3, never 1,2,2');
      const receiver = new VerdantIpnsMailboxClient({
        readGateways: writeRoutes.map((r) => ({ url: r.url, kind: 'delegated-routing' })),
        fetchImpl: fetchA,
      });
      const pollConc = await receiver.pollPeerMailbox(aliceKp.ipnsName);
      assert.equal(pollConc.envelopes.length, 3, 'receiver recovers seed + both concurrent messages in chronological order');
      const concBodies: string[] = [];
      for (const env of pollConc.envelopes.slice(1)) {
        const rp = await receiver.resolveRelayPayload<{ type: string; sealedChat: Parameters<typeof openChatPayload>[0]['sealed'] }>(env);
        const priv = rp!.sealedChat.threadId === 'thr-dest-a' ? bobPrivJwk : carolPrivJwk;
        const recId = rp!.sealedChat.threadId === 'thr-dest-a' ? bob.prismId : carol.prismId;
        const opened = await openChatPayload<{ event?: StitchThreadEvent }>({
          sealed: rp!.sealedChat,
          recipientPrismIds: [recId],
          hpkePrivateJwk: priv,
        });
        if (opened?.event?.body) concBodies.push(opened.event.body);
      }
      assert.deepEqual(concBodies.sort(), ['concurrent dest A', 'concurrent dest B']);

      // 2. Lost first ack on Primary (commit-then-timeout -> seq=4 committed silently on Primary while Secondary still holds seq=3 + its prev parts)
      for (const [k, v] of writers['https://ns9-primary.example'].records.entries()) {
        writers['https://ns9-secondary.example'].records.set(k, v);
      }
      writers['https://ns9-primary.example'].mode = 'commit-then-timeout-head';
      writers['https://ns9-secondary.example'].mode = '429-dep'; // Secondary read still serves stale seq=3, PUT disabled during fault

      const sendLostAck = await h1.client.sendEvent({ threadId: 'thr-dest-a', kind: 'message', body: 'lost-ack-first' });
      assert.equal(sendLostAck.ok, false, 'lost head ack leaves publication indeterminate, not falsely committed');
      const resLostAck = await reservationStore.loadReservation(aliceKp.ipnsName);
      assert.ok(resLostAck, 'reservation MUST persist across lost ack');
      assert.equal(resLostAck!.outcomeUnknown, true);
      assert.equal(resLostAck!.nextSequence, 4);
      assert.ok(resLostAck!.candidateRecordBase64, 'exact candidateRecordBytes preserved');

      // Competing different-destination send MUST see waitForMailbox (never prepare duplicate seq=4!)
      const blockedSecond = await h1.client.sendEvent({ threadId: 'thr-dest-b', kind: 'message', body: 'waiting-second' });
      assert.equal(blockedSecond.ok, false);
      const resAfterBlocked = await reservationStore.loadReservation(aliceKp.ipnsName);
      assert.equal(resAfterBlocked!.eventId, resLostAck!.eventId, 'competing event must NOT take or overwrite reservation');
      assert.equal(resAfterBlocked!.nextSequence, 4);

      // Reading ONLY stale Secondary (seq=3) MUST NEVER release the reservation!
      const staleOnlyClient = new VerdantIpnsMailboxClient({
        readGateways: [{ url: 'https://ns9-secondary.example', kind: 'delegated-routing' }],
        fetchImpl: fetchA,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: aliceKp, sequence: 3 },
      });
      const staleRec = await staleOnlyClient.reconcileHead({
        envelopeId: resLostAck!.envelopeId!,
        envelopeDigest: resLostAck!.envelopeDigest!,
        candidateSeq: 4,
      });
      assert.equal(staleRec.status, 'absent');
      assert.equal(staleRec.reservedRecordSuperseded, false, 'stale secondary seq=3 cannot prove fork absence');
      assert.ok(await reservationStore.loadReservation(aliceKp.ipnsName), 'stale secondary read cannot release reservation');

      // Independent second mailbox + recipient receipt + direct-peer delivery proceed WITHOUT blocking while mailbox 1 reservation stays held!
      resetGatewayCooldowns();
      writers['https://ns9-primary.example'].mode = 'ok';
      writers['https://ns9-secondary.example'].mode = 'ok';
      const secondMbKp = await createEd25519IpnsKeypair();
      const secondMb = new VerdantIpnsMailboxClient({
        writeRoutes,
        fetchImpl: fetchA,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: secondMbKp, sequence: 0 },
        reservationStore,
      });
      const [otherMbRes, receiptRecorded] = await Promise.all([
        secondMb.publishEnvelope(bob, {
          destinationKeyId: 'thr-other-mb',
          payloadKind: 'catalog-pin',
          payload: { relayPayload: { type: 'verdant/substrate-profile/1', mb: 'independent' } },
        }),
        h1.client.recordRecipientReceipt({
          idempotencyKeyOrEventId: resLostAck!.eventId,
          recipientPrismId: bob.prismId,
          via: 'direct-test',
        }),
      ]);
      assert.equal(otherMbRes.seq, 1, 'independent mailbox publishes without waiting on locked mailbox 1');
      assert.equal(receiptRecorded, true, 'recipient receipt records without acquiring mailbox 1 reservation');
      assert.ok(await reservationStore.loadReservation(aliceKp.ipnsName), 'independent mailbox & receipt NEVER release mailbox 1 reservation');

      // Simulated browser restart + authoritative reconcile across [Primary (seq=4), Secondary (stale seq=3)]
      const restarted = await makeBrowserClient('browser-w2-restart', 3);
      await restarted.client.retryPendingOutbox();
      assert.equal(await reservationStore.loadReservation(aliceKp.ipnsName), null, 'reservation commits & releases cleanly after restart reconcile + drain');

      const finalDec = await verifyAndDecodeIpnsV2Record(
        aliceKp.ipnsName,
        writers['https://ns9-primary.example'].records.get(aliceKp.ipnsName)!,
      );
      assert.equal(finalDec.sequence, 5, 'reconciled lost-ack seq=4 + drained waiting send=5');
      const finalPoll = await receiver.pollPeerMailbox(aliceKp.ipnsName);
      assert.equal(finalPoll.envelopes.length, 2, 'receiver recovers both lost-ack-first (seq 4) and waiting-second (seq 5) in order');

      // 3. Fork exclusion & fence enforcement: E_fork commits at seq=6 after E_lost timed out WITHOUT committing; old fence is rejected!
      const forkKp = await createEd25519IpnsKeypair();
      const forkClient1 = new VerdantIpnsMailboxClient({
        writeRoutes,
        readGateways: writeRoutes.map((r) => ({ url: r.url, kind: 'delegated-routing' })),
        fetchImpl: fetchA,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: forkKp, sequence: 0 },
        reservationStore,
        writerId: 'worker-stale',
        putMaxAttempts: 1,
      });
      await forkClient1.publishEnvelope(alice, {
        destinationKeyId: 'thr-fork',
        payloadKind: 'catalog-pin',
        payload: { relayPayload: { type: 'verdant/substrate-profile/1', seq: 1 } },
      });
      const forkSeedRec = writers['https://ns9-primary.example'].records.get(forkKp.ipnsName)!;
      writers['https://ns9-secondary.example'].records.set(forkKp.ipnsName, forkSeedRec);

      writers['https://ns9-primary.example'].mode = 'timeout-head';
      writers['https://ns9-secondary.example'].mode = 'timeout-head';
      const failedForkRes = await forkClient1.publishWithMailboxReservation(alice, {
        destinationKeyId: 'thr-fork',
        idempotencyKey: 'evt-fork-victim',
        payloadKind: 'mls-ciphertext',
        payload: { relayPayload: { type: 'verdant/encrypted-chat/1', marker: 'victim-orig' } },
      });
      assert.equal(failedForkRes.ok, false);
      assert.equal(failedForkRes.decision, 'keepReservationAndReconcile');
      const staleFenceToken = failedForkRes.reservation!.fenceToken;

      // Another writer commits conflicting fork at seq=2 (prev -> seq=1) on both healthy gateways
      writers['https://ns9-primary.example'].mode = 'ok';
      writers['https://ns9-secondary.example'].mode = 'ok';
      const seedDec = await verifyAndDecodeIpnsV2Record(forkKp.ipnsName, forkSeedRec);
      const seedEnv = JSON.parse(new TextDecoder().decode(seedDec.embeddedBytes!)) as { id: string; digest: string };
      const otherEnv = await createSignedEnvelopeV2(alice, {
        deliveryClass: 'persistent',
        payloadKind: 'catalog-pin',
        destinationKeyId: 'thr-fork',
        payload: {
          ipnsMailbox: forkKp.ipnsName,
          prev: { seq: 1, id: seedEnv.id, digest: seedEnv.digest, sha256: '00'.repeat(32), parts: [] },
          relayPayload: { type: 'verdant/substrate-profile/1', seq: 2, fork: true },
        },
      });
      // Store prev parts using clean isolated helper publish on standalone client so prev walks verify!
      const forkAdvancer = new VerdantIpnsMailboxClient({
        writeRoutes,
        readGateways: writeRoutes.map((r) => ({ url: r.url, kind: 'delegated-routing' })),
        fetchImpl: fetchA,
        initialState: {
          schema: 'verdant/ipns-mailbox-state/1',
          keypair: forkKp,
          sequence: 1,
          lastEnvelopeId: seedEnv.id,
          lastEnvelopeDigest: seedEnv.digest,
          lastEnvelopeJson: new TextDecoder().decode(seedDec.embeddedBytes!),
        },
        reservationStore: createMemoryMailboxReservationStore(),
      });
      const forkAdvOut = await forkAdvancer.publishEnvelope(alice, {
        destinationKeyId: 'thr-fork',
        idempotencyKey: 'evt-competing-fork',
        payloadKind: 'catalog-pin',
        payload: { relayPayload: { type: 'verdant/substrate-profile/1', seq: 2, fork: true } },
      });
      assert.equal(forkAdvOut.seq, 2);
      const forkSeq2Rec = writers['https://ns9-primary.example'].records.get(forkKp.ipnsName)!;
      writers['https://ns9-secondary.example'].records.set(forkKp.ipnsName, forkSeq2Rec);
      void otherEnv;

      // Retry under forkClient2 (reprepareSameEventUnderReservation): proves absence across full prev chain, fences worker-stale, advances seq=3!
      const forkClient2 = new VerdantIpnsMailboxClient({
        writeRoutes,
        readGateways: writeRoutes.map((r) => ({ url: r.url, kind: 'delegated-routing' })),
        fetchImpl: fetchA,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: forkKp, sequence: 1 },
        reservationStore,
        writerId: 'worker-fresh',
      });
      const recoveredFork = await forkClient2.publishWithMailboxReservation(alice, {
        destinationKeyId: 'thr-fork',
        idempotencyKey: 'evt-fork-victim',
        payloadKind: 'mls-ciphertext',
        payload: { relayPayload: { type: 'verdant/encrypted-chat/1', marker: 'victim-orig' } },
      });
      assert.equal(recoveredFork.ok, true);
      assert.equal(recoveredFork.seq, 3, 'reprepared victim advances cleanly to seq=3 chained over seq=2 fork');
      await assert.rejects(
        () =>
          reservationStore.commitCheckpointAndRelease({
            mailboxId: forkKp.ipnsName,
            reservationId: failedForkRes.reservation!.reservationId,
            fenceToken: staleFenceToken,
            sequence: 2,
            envelopeId: 'env-stale',
            digest: 'blake3:00',
            envelopeJson: '{}',
          }),
        /ERR_STALE_FENCE_TOKEN|ERR_RESERVATION_MISMATCH/,
        'fenced stale worker MUST be rejected if it tries to commit late',
      );
    } finally {
      resetGatewayCooldowns();
    }
  });

  it('NS-9 (Native MCP): serializes concurrent cross-destination workers (1->2->3), preserves durable reservation across lost ack + stale secondary + restart, and isolates other mailboxes/receipts', async () => {
    resetGatewayCooldowns();
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-ns9-mcp-'));
    const tmpOther = mkdtempSync(join(tmpdir(), 'verdant-ns9-mcp-other-'));
    try {
      const writers: Record<string, MockWriterState> = {
        'https://ns9-mcp-a.example': { records: new Map(), putLog: [], mode: 'ok' },
        'https://ns9-mcp-b.example': { records: new Map(), putLog: [], mode: 'ok' },
      };
      const sharedFetch = makeMockRoutingFetch(writers);

      const peerA = await createPrismIdentity({ slug: 'ns9-mcp-peer-a', carrier: 'browser' });
      const peerB = await createPrismIdentity({ slug: 'ns9-mcp-peer-b', carrier: 'browser' });
      const kpA = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const pubA = Buffer.from(await crypto.subtle.exportKey('raw', kpA.publicKey)).toString('base64url');
      const privA = await crypto.subtle.exportKey('jwk', kpA.privateKey);
      const kpB = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const pubB = Buffer.from(await crypto.subtle.exportKey('raw', kpB.publicKey)).toString('base64url');
      const privB = await crypto.subtle.exportKey('jwk', kpB.privateKey);

      const mbKp = await createEd25519IpnsKeypair();
      mkdirSync(join(tmp, '.verdant', 'mcp'), { recursive: true });
      writeFileSync(
        join(tmp, '.verdant', 'mcp', 'ipns-mailbox-key.json'),
        `${JSON.stringify({ ...mbKp, schema: 'verdant/ipns-mailbox-key/1' }, null, 2)}\n`,
      );

      // Two separate VerdantMcpRuntime worker instances sharing the SAME dataDir & signing mailbox!
      const rtWorker1 = new VerdantMcpRuntime({
        cwd: tmp,
        holoPath: join(tmp, 'no-holo.holo'),
        delegatedRoutingUrls: ['https://ns9-mcp-a.example', 'https://ns9-mcp-b.example'],
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
      });
      const nodeId = await rtWorker1.ensureInitialized();
      for (const [p, pub] of [
        [peerA, pubA],
        [peerB, pubB],
      ] as const) {
        rtWorker1.getStudioAdapter().storePeerProfile({
          schema: 'verdant/substrate-profile/1',
          prismId: p.prismId,
          peerId: p.prismId,
          kind: 'human',
          hpkePublicKey: pub,
          publicKeyJwk: p.publicKeyJwk,
          updatedAt: new Date().toISOString(),
        });
      }
      const thr1 = await rtWorker1.createThread({
        title: 'MCP Dest 1',
        cardinality: 'dyadic',
        participants: [
          { prismId: nodeId.prismId, label: 'Node', kind: 'agent' },
          { prismId: peerA.prismId, label: 'PeerA', kind: 'human' },
        ],
      });
      const thr2 = await rtWorker1.createThread({
        title: 'MCP Dest 2',
        cardinality: 'dyadic',
        participants: [
          { prismId: nodeId.prismId, label: 'Node', kind: 'agent' },
          { prismId: peerB.prismId, label: 'PeerB', kind: 'human' },
        ],
      });
      // Mirror seq=2 onto Secondary so both start identical before concurrent sends -> seq 3 & seq 4
      writers['https://ns9-mcp-b.example'].records.set(
        mbKp.ipnsName,
        writers['https://ns9-mcp-a.example'].records.get(mbKp.ipnsName)!,
      );

      const rtWorker2 = new VerdantMcpRuntime({
        cwd: tmp,
        holoPath: join(tmp, 'no-holo.holo'),
        delegatedRoutingUrls: ['https://ns9-mcp-a.example', 'https://ns9-mcp-b.example'],
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
      });
      await rtWorker2.ensureInitialized();

      const [rSend1, rSend2] = await Promise.all([
        rtWorker1.callTool('verdant_thread_send', { threadId: thr1.id, kind: 'message', body: 'mcp concurrent 1' }),
        rtWorker2.callTool('verdant_thread_send', { threadId: thr2.id, kind: 'message', body: 'mcp concurrent 2' }),
      ]);
      const seq1 = (JSON.parse(rSend1.content[0].text) as { delivery?: { committedSeq?: number } }).delivery?.committedSeq;
      const seq2 = (JSON.parse(rSend2.content[0].text) as { delivery?: { committedSeq?: number } }).delivery?.committedSeq;
      assert.deepEqual([seq1, seq2].sort((a, b) => (a ?? 0) - (b ?? 0)), [3, 4], 'overlapping worker sends must produce strictly distinct sequences 3 and 4');

      // 2. Lost first ack on Primary (commit-then-timeout-head) + stale Secondary (seq=4) + waiting second send + restart!
      writers['https://ns9-mcp-b.example'].records.set(
        mbKp.ipnsName,
        writers['https://ns9-mcp-a.example'].records.get(mbKp.ipnsName)!,
      );
      writers['https://ns9-mcp-a.example'].mode = 'commit-then-timeout-head';
      writers['https://ns9-mcp-b.example'].mode = '429-dep';

      const lostAckOut = await rtWorker1.callTool('verdant_thread_send', {
        threadId: thr1.id,
        kind: 'message',
        body: 'mcp-lost-ack-seq5',
      });
      const lostAckParsed = JSON.parse(lostAckOut.content[0].text) as { delivery?: { state: string } };
      assert.equal(lostAckParsed.delivery?.state, 'queued');

      const resStore = rtWorker1.getMailboxReservationStore();
      const heldRes = await resStore.loadReservation(mbKp.ipnsName);
      assert.ok(heldRes);
      assert.equal(heldRes!.outcomeUnknown, true);
      assert.equal(heldRes!.nextSequence, 5);

      // Competing worker for thr2 gets waitForMailbox, NEVER overwrites seq=5!
      const blockedOut = await rtWorker2.callTool('verdant_thread_send', {
        threadId: thr2.id,
        kind: 'message',
        body: 'mcp-queued-seq6',
      });
      assert.equal((JSON.parse(blockedOut.content[0].text) as { delivery?: { state: string } }).delivery?.state, 'queued');
      const heldAfterBlocked = await resStore.loadReservation(mbKp.ipnsName);
      assert.equal(heldAfterBlocked!.eventId, heldRes!.eventId, 'competing MCP send must waitForMailbox without overwriting seq=5 reservation');

      // Independent second MCP mailbox + outbox receipt run cleanly without blocking!
      const mbKpOther = await createEd25519IpnsKeypair();
      mkdirSync(join(tmpOther, '.verdant', 'mcp'), { recursive: true });
      writeFileSync(
        join(tmpOther, '.verdant', 'mcp', 'ipns-mailbox-key.json'),
        `${JSON.stringify({ ...mbKpOther, schema: 'verdant/ipns-mailbox-key/1' }, null, 2)}\n`,
      );
      writers['https://ns9-mcp-a.example'].mode = 'ok'; // Note: mailbox A STILL holds outcomeUnknown reservation on disk!
      const rtOther = new VerdantMcpRuntime({
        cwd: tmpOther,
        holoPath: join(tmpOther, 'no-holo.holo'),
        delegatedRoutingUrls: ['https://ns9-mcp-a.example', 'https://ns9-mcp-b.example'],
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
      });
      await rtOther.ensureInitialized();
      const [otherCreated, receiptOk] = await Promise.all([
        rtOther.createThread({
          title: 'Other Mailbox',
          cardinality: 'self',
          participants: [{ prismId: (await rtOther.ensureInitialized()).prismId, label: 'Other', kind: 'agent' }],
        }),
        Promise.resolve(
          rtWorker1.recordRecipientReceipt({
            idempotencyKeyOrOutboxId: heldRes!.eventId,
            recipientPrismId: peerA.prismId,
            via: 'direct-test',
          }),
        ),
      ]);
      assert.ok(otherCreated.id);
      assert.equal(receiptOk, true, 'receipt recording never takes or blocks on mailbox reservation');

      rtWorker1.dispose();
      rtWorker2.dispose();
      rtOther.dispose();

      // Restart fresh runtime on tmp with both Primary (has seq=5 committed) & Secondary (stale seq=4)
      resetGatewayCooldowns();
      writers['https://ns9-mcp-a.example'].mode = 'ok';
      writers['https://ns9-mcp-b.example'].mode = 'ok';
      const rtRestart = new VerdantMcpRuntime({
        cwd: tmp,
        holoPath: join(tmp, 'no-holo.holo'),
        delegatedRoutingUrls: ['https://ns9-mcp-a.example', 'https://ns9-mcp-b.example'],
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
      });
      await rtRestart.ensureInitialized();
      await rtRestart.retryHeldSends();
      assert.equal(await rtRestart.getMailboxReservationStore().loadReservation(mbKp.ipnsName), null, 'restarted MCP runtime reconciles lost-ack seq=5 & advances queued seq=6 cleanly');
      rtRestart.dispose();

      // Receiver reads across both gateways & verifies ALL 6 envelopes (2 creates + 4 sends) chronologically!
      const receiver = new VerdantIpnsMailboxClient({
        readGateways: [
          { url: 'https://ns9-mcp-a.example', kind: 'delegated-routing' },
          { url: 'https://ns9-mcp-b.example', kind: 'delegated-routing' },
        ],
        fetchImpl: sharedFetch,
      });
      const recPoll = await receiver.pollPeerMailbox(mbKp.ipnsName);
      assert.equal(recPoll.envelopes.length, 6, 'all 6 envelopes must be reachable sequentially 1..6');
      const openedMessages: string[] = [];
      for (const env of recPoll.envelopes) {
        const relay = await receiver.resolveRelayPayload<{
          type?: string;
          sealedChat?: Parameters<typeof openChatPayload>[0]['sealed'];
        }>(env);
        const priv = relay!.sealedChat!.threadId === thr1.id ? privA : privB;
        const pid = relay!.sealedChat!.threadId === thr1.id ? peerA.prismId : peerB.prismId;
        const opened = await openChatPayload<{ type: string; event?: StitchThreadEvent }>({
          sealed: relay!.sealedChat!,
          recipientPrismIds: [pid],
          hpkePrivateJwk: priv,
        });
        assert.ok(opened, 'enrolled receiver decrypts MCP NS-9 event');
        if (opened && opened.type === 'verdant/thread-event/1' && opened.event) {
          openedMessages.push(opened.event.body);
        }
      }
      assert.equal(openedMessages.length, 4);
      assert.ok(openedMessages.includes('mcp concurrent 1'));
      assert.ok(openedMessages.includes('mcp concurrent 2'));
      assert.deepEqual(openedMessages.slice(-2), ['mcp-lost-ack-seq5', 'mcp-queued-seq6']);
    } finally {
      resetGatewayCooldowns();
      rmSync(tmp, { recursive: true, force: true });
      rmSync(tmpOther, { recursive: true, force: true });
    }
  });

  it('NS direct-amendment (Browser + verdantPushClient): settles dual-recipient Web Push deliveries in parallel across unresolved head, restart, and 5 refused receipt controls with zero new head writes', async () => {
    resetGatewayCooldowns();
    try {
      const writers: Record<string, MockWriterState> = {
        'https://dir-prim.example': { records: new Map(), putLog: [], mode: 'timeout-head' },
        'https://dir-sec.example': { records: new Map(), putLog: [], mode: 'timeout-head' },
      };
      const deliveredPushBodies: Array<{
        recipient: string;
        endpoint: string;
        body: Uint8Array;
        vapidAuth: string;
      }> = [];
      let reachableA = true;
      let reachableB = false;

      const sender = await createPrismIdentity({ slug: 'dir-sender', carrier: 'browser' });
      const recipA = await createPrismIdentity({ slug: 'dir-rec-a', carrier: 'browser' });
      const recipB = await createPrismIdentity({ slug: 'dir-rec-b', carrier: 'browser' });

      const kpSender = await createEd25519IpnsKeypair();
      const hpkeS = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const hpkeA = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const hpkeB = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const hpkePubS = Buffer.from(await crypto.subtle.exportKey('raw', hpkeS.publicKey)).toString('base64url');
      const hpkePubA = Buffer.from(await crypto.subtle.exportKey('raw', hpkeA.publicKey)).toString('base64url');
      const hpkePubB = Buffer.from(await crypto.subtle.exportKey('raw', hpkeB.publicKey)).toString('base64url');
      const hpkePrivA = await crypto.subtle.exportKey('jwk', hpkeA.privateKey);
      const hpkePrivB = await crypto.subtle.exportKey('jwk', hpkeB.privateKey);

      const uaKeyA = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const uaPkA = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyA.publicKey));
      const uaSkA = await PushEngine.p256Private(await crypto.subtle.exportKey('jwk', uaKeyA.privateKey));
      const authA = crypto.getRandomValues(new Uint8Array(16));

      const uaKeyB = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const uaPkB = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyB.publicKey));
      const uaSkB = await PushEngine.p256Private(await crypto.subtle.exportKey('jwk', uaKeyB.privateKey));
      const authB = crypto.getRandomValues(new Uint8Array(16));

      const endpointA = 'https://push-dir-a.example/wpush/v2/sub-a';
      const endpointB = 'https://push-dir-b.example/wpush/v2/sub-b';

      const routingFetch = makeMockRoutingFetch(writers);
      const combinedFetch: typeof fetch = async (input, init) => {
        const raw = String(input);
        if (raw === endpointA) {
          if (!reachableA) return new Response('Offline', { status: 503 });
          const body = new Uint8Array(init?.body as ArrayBuffer);
          const vapidAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
          deliveredPushBodies.push({ recipient: recipA.prismId, endpoint: raw, body, vapidAuth });
          return new Response(null, { status: 201 });
        }
        if (raw === endpointB) {
          if (!reachableB) return new Response('Offline', { status: 503 });
          const body = new Uint8Array(init?.body as ArrayBuffer);
          const vapidAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
          deliveredPushBodies.push({ recipient: recipB.prismId, endpoint: raw, body, vapidAuth });
          return new Response(null, { status: 201 });
        }
        return routingFetch(input, init);
      };

      const writeRoutes: SignedTransportRoute[] = [
        {
          id: 'dir-prim',
          url: 'https://dir-prim.example',
          kind: 'delegated-routing',
          operations: ['ipns:read', 'ipns:write'],
          failureDomain: 'domain:prim',
          throttleScope: 'scope:prim',
          evidencedWrite: true,
          authorized: true,
          policyAllowed: true,
        },
        {
          id: 'dir-sec',
          url: 'https://dir-sec.example',
          kind: 'delegated-routing',
          operations: ['ipns:read', 'ipns:write'],
          failureDomain: 'domain:sec',
          throttleScope: 'scope:sec',
          evidencedWrite: true,
          authorized: true,
          policyAllowed: true,
        },
      ];

      let persistedRows: StitchOutboxEntry[] = [];
      const outboxStore: StitchOutboxStore = {
        load: async () => persistedRows.map((e) => ({ ...e })),
        save: async (entries) => {
          persistedRows = entries.map((e) => ({ ...e }));
        },
      };
      const reservationStore = createMemoryMailboxReservationStore();
      const directClaimStore = createMemoryDirectClaimStore();
      const admissionStore = new MemoryDirectRecipientAdmissionStore();
      let nowClockMs = 1_000_000;

      const makeClient = (writerId: string) => {
        const mbClient = new VerdantIpnsMailboxClient({
          writeRoutes,
          readGateways: writeRoutes.map((r) => ({ url: r.url, kind: 'delegated-routing' })),
          fetchImpl: combinedFetch,
          initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: kpSender, sequence: 0 },
          putMaxAttempts: 1,
          reservationStore,
          writerId,
        });
        const client = new VerdantStitchSyncClient({
          outboxStore,
          fetchImpl: combinedFetch,
          writeRoutes,
          reservationStore,
          directClaimStore,
          requireSignedDirectReceipts: true,
          nowMsFn: () => nowClockMs,
          writerId,
        });
        client.enableBrowserDirectPush();
        client.registerEnrolledPeerPushSubscription({
          recipientPrismId: recipA.prismId,
          endpoint: endpointA,
          keys: { p256dh: PushEngine.b64u(uaPkA), auth: PushEngine.b64u(authA) },
          signedBy: recipA.prismId,
          authorized: true,
          updatedAt: new Date(nowClockMs).toISOString(),
        });
        client.registerEnrolledPeerPushSubscription({
          recipientPrismId: recipB.prismId,
          endpoint: endpointB,
          keys: { p256dh: PushEngine.b64u(uaPkB), auth: PushEngine.b64u(authB) },
          signedBy: recipB.prismId,
          authorized: true,
          updatedAt: new Date(nowClockMs).toISOString(),
        });
        const cAny = client as unknown as {
          identity: PrismInstanceIdentity;
          bootedRoot: { keys: { hpke: { x: string } }; linked: string[] };
          ipnsMailbox: VerdantIpnsMailboxClient;
          activeIdentity: PrismInstanceIdentity;
          activeConfig: { provider: 'direct'; handle: string; syncTopic: string; relayUrl: string };
          peerProfilesMap: Map<string, { prismId: string; hpkePublicKey: string; publicKeyJwk: JsonWebKey; updatedAt: string }>;
          threadsMap: Map<string, StitchThread>;
        };
        cAny.identity = sender;
        cAny.bootedRoot = { keys: { hpke: { x: hpkePubS } }, linked: [sender.prismId] };
        cAny.ipnsMailbox = mbClient;
        cAny.activeIdentity = sender;
        cAny.activeConfig = { provider: 'direct', handle: 'sender', syncTopic: 'topic-dir', relayUrl: '' };
        cAny.peerProfilesMap.set(recipA.prismId, {
          prismId: recipA.prismId,
          hpkePublicKey: hpkePubA,
          publicKeyJwk: recipA.publicKeyJwk,
          updatedAt: new Date(nowClockMs).toISOString(),
        });
        cAny.peerProfilesMap.set(recipB.prismId, {
          prismId: recipB.prismId,
          hpkePublicKey: hpkePubB,
          publicKeyJwk: recipB.publicKeyJwk,
          updatedAt: new Date(nowClockMs).toISOString(),
        });
        cAny.threadsMap.set('thr-dir-browser', {
          schema: 'verdant/universal-thread/1',
          id: 'thr-dir-browser',
          title: 'Direct Parallel Thread',
          cardinality: 'multi-party',
          mlsEpoch: 1,
          participants: [
            { prismId: sender.prismId, kind: 'human' },
            { prismId: recipA.prismId, kind: 'human' },
            { prismId: recipB.prismId, kind: 'human' },
          ],
          createdAt: new Date(nowClockMs).toISOString(),
          updatedAt: new Date(nowClockMs).toISOString(),
        });
        return { client, mbClient };
      };

      const { client: c1 } = makeClient('browser-dir-w1');
      // 1. Send event: mailbox times out (`headOutcomeUnknown`), while direct Web Push accepts for A (HTTP 201) & B is offline (503)
      const sendRes = await c1.sendEvent({ threadId: 'thr-dir-browser', kind: 'message', body: 'direct-parallel-msg' });
      assert.equal(sendRes.ok, false);
      const mbResBefore = await reservationStore.loadReservation(kpSender.ipnsName);
      assert.ok(mbResBefore);
      assert.equal(mbResBefore!.outcomeUnknown, true);

      const outEntry1 = c1.getOutboxEntries()[0]!;
      assert.equal(outEntry1.publicationState, 'unknown');
      // verifiedReceiptsAfterFirstTransportAck === 0!
      assert.deepEqual(outEntry1.pendingRecipients, [recipA.prismId, recipB.prismId]);
      assert.equal(Object.keys(outEntry1.receipts).length, 0, 'transport ACK (201) settles ZERO recipients');
      assert.equal(deliveredPushBodies.length, 1, 'only reachable A received Web Push transport packet');

      // Verify push packet decrypted with PushEngine -> exact sealedEnvelope -> admitted once for A
      const pushClearA = JSON.parse(
        new TextDecoder().decode(await PushEngine.decryptPush({ sk: uaSkA, pk: uaPkA }, authA, deliveredPushBodies[0]!.body)),
      ) as {
        eventId: string;
        threadId: string;
        originalAudience: string[];
        sealedEnvelope: { type: typeof ENCRYPTED_CHAT_SCHEMA; sealedChat: Parameters<typeof openChatPayload>[0]['sealed'] };
      };
      const openedA1 = await openChatPayload<{ event: StitchThreadEvent }>({
        sealed: pushClearA.sealedEnvelope.sealedChat,
        recipientPrismIds: [recipA.prismId],
        hpkePrivateJwk: hpkePrivA,
      });
      assert.equal(openedA1?.event.body, 'direct-parallel-msg');
      const admA1 = await admissionStore.admitOnce({
        recipientIdentity: recipA,
        eventId: outEntry1.idempotencyKey,
        threadId: 'thr-dir-browser',
        expectedOriginalAudience: outEntry1.audience,
        authenticatedEvent: {
          id: outEntry1.idempotencyKey,
          threadId: 'thr-dir-browser',
          audience: outEntry1.audience,
        },
        sealedBytes: new TextEncoder().encode(canonicalJson(pushClearA.sealedEnvelope)),
      });
      assert.equal(admA1.isNew, true);

      // Zero new head writes throughout direct operations!
      writers['https://dir-prim.example'].putLog.length = 0;
      writers['https://dir-sec.example'].putLog.length = 0;

      // Overlapping claims for recipient A -> [claimDirectRecipient, waitForDirectClaim]; sibling B unaffected
      const sealedHash = await sha256HexBytes(new TextEncoder().encode(canonicalJson(outEntry1.sealedEnvelope!)));
      const readyFacts = { routeAuthorized: true, routeCapable: true, routeReachable: true, cooldownElapsed: true };
      const claimWindowNow = nowClockMs + 15_000; // after initial 10s receipt wait expires!
      const cWorker1 = await directClaimStore.claimRecipient({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipA.prismId,
        threadId: 'thr-dir-browser',
        originalAudience: outEntry1.audience,
        sealedHash,
        owner: 'worker-1',
        nowMs: claimWindowNow,
        facts: readyFacts,
      });
      const cWorker2 = await directClaimStore.claimRecipient({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipA.prismId,
        threadId: 'thr-dir-browser',
        originalAudience: outEntry1.audience,
        sealedHash,
        owner: 'worker-2',
        nowMs: claimWindowNow + 1,
        facts: readyFacts,
      });
      assert.deepEqual([cWorker1.action, cWorker2.action], ['claimDirectRecipient', 'waitForDirectClaim']);
      const claimSiblingB = await directClaimStore.claimRecipient({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipB.prismId,
        threadId: 'thr-dir-browser',
        originalAudience: outEntry1.audience,
        sealedHash,
        owner: 'worker-b',
        nowMs: claimWindowNow + 1,
        facts: readyFacts,
      });
      assert.equal(claimSiblingB.action, 'claimDirectRecipient');
      // Policy recheck between claim and dispatch!
      const scopedOut = await directClaimStore.dispatchWithClaim({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipA.prismId,
        owner: 'worker-1',
        token: cWorker1.token!,
        nowMs: claimWindowNow + 2,
        facts: { ...readyFacts, scopeDenied: true },
        sendFn: async () => ({ delivered: false, result: null }),
      });
      assert.equal(scopedOut.action, 'deny');
      const audChangedOut = await directClaimStore.dispatchWithClaim({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipA.prismId,
        owner: 'worker-1',
        token: cWorker1.token!,
        nowMs: claimWindowNow + 2,
        facts: { ...readyFacts, audienceChanged: true },
        sendFn: async () => ({ delivered: false, result: null }),
      });
      assert.equal(audChangedOut.action, 'holdForAudience');
      const dropRouteB = await directClaimStore.dispatchWithClaim({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipB.prismId,
        owner: 'worker-b',
        token: claimSiblingB.token!,
        nowMs: claimWindowNow + 2,
        facts: { ...readyFacts, routeReachable: false },
        sendFn: async () => ({ delivered: false, result: null }),
      });
      assert.equal(dropRouteB.action, 'keepPending');

      // Simulated restart + retry after receiptWaitActive expires: stale token is fenced, replay sends IDENTICAL sealed bytes!
      nowClockMs = claimWindowNow + 5_000;
      const staleDispatch = await directClaimStore.dispatchWithClaim({
        eventId: outEntry1.idempotencyKey,
        recipientPrismId: recipA.prismId,
        owner: 'worker-1',
        token: cWorker1.token! - 1,
        nowMs: nowClockMs,
        facts: readyFacts,
        sendFn: async () => ({ delivered: false, result: null }),
      });
      assert.equal(staleDispatch.action, 'fenced');

      const { client: cRestart } = makeClient('browser-dir-restart');
      await cRestart.restoreDurableOutbox();
      // Trigger direct retry ONLY (keeping mailbox headOutcomeUnknown as static input -> zero new head writes!)
      await cRestart.dispatchDirectRecipientsParallel(
        (cRestart as unknown as { heldThreadPayloads: Parameters<VerdantStitchSyncClient['dispatchDirectRecipientsParallel']>[0][] }).heldThreadPayloads[0]!,
      );
      assert.equal(deliveredPushBodies.length, 2, 'replay dispatched second Web Push attempt for A');
      const pushClearA2 = JSON.parse(
        new TextDecoder().decode(await PushEngine.decryptPush({ sk: uaSkA, pk: uaPkA }, authA, deliveredPushBodies[1]!.body)),
      ) as { sealedEnvelope: unknown };
      assert.equal(
        canonicalJson(pushClearA2.sealedEnvelope),
        canonicalJson(pushClearA.sealedEnvelope),
        'identicalReplayBytes must hold across restart',
      );
      const admA2 = await admissionStore.admitOnce({
        recipientIdentity: recipA,
        eventId: outEntry1.idempotencyKey,
        threadId: 'thr-dir-browser',
        expectedOriginalAudience: outEntry1.audience,
        authenticatedEvent: { id: outEntry1.idempotencyKey, threadId: 'thr-dir-browser', audience: outEntry1.audience },
        sealedBytes: new TextEncoder().encode(canonicalJson(pushClearA2.sealedEnvelope)),
      });
      assert.equal(admA2.isNew, false);
      assert.deepEqual(admA2.receipt, admA1.receipt, 'duplicate receiver returns identical original receipt');

      // 5 refused receipt controls (eventId, threadId, recipientPrismId, sealedHash, wrong signer B)!
      for (const patch of [
        { eventId: 'different-event' },
        { threadId: 'different-thread' },
        { recipientPrismId: recipB.prismId },
        { sealedHash: 'ff'.repeat(32) },
      ]) {
        const tampered = await createSignedDirectDeliveryReceipt({
          recipientIdentity: recipA,
          eventId: patch.eventId ?? admA1.receipt.eventId,
          threadId: patch.threadId ?? admA1.receipt.threadId,
          sealedHash: patch.sealedHash ?? admA1.receipt.sealedHash,
        });
        assert.equal(
          await cRestart.settleDirectDeliveryReceipt({
            idempotencyKeyOrEventId: outEntry1.idempotencyKey,
            recipientPrismId: recipA.prismId,
            receipt: { ...tampered, recipientPrismId: patch.recipientPrismId ?? tampered.recipientPrismId },
          }),
          'refused',
        );
      }
      const wrongSigner = await createSignedDirectDeliveryReceipt({
        recipientIdentity: recipB,
        eventId: admA1.receipt.eventId,
        threadId: admA1.receipt.threadId,
        sealedHash: admA1.receipt.sealedHash,
      });
      assert.equal(
        await cRestart.settleDirectDeliveryReceipt({
          idempotencyKeyOrEventId: outEntry1.idempotencyKey,
          recipientPrismId: recipA.prismId,
          receipt: { ...wrongSigner, recipientPrismId: recipA.prismId },
        }),
        'refused',
      );

      // Record verified receipt for A -> recorded, duplicate -> duplicate, pendingAudienceAfterFirstReceipt === [recipB]!
      assert.equal(
        await cRestart.settleDirectDeliveryReceipt({
          idempotencyKeyOrEventId: outEntry1.idempotencyKey,
          recipientPrismId: recipA.prismId,
          receipt: admA2.receipt,
        }),
        'recorded',
      );
      assert.equal(
        await cRestart.settleDirectDeliveryReceipt({
          idempotencyKeyOrEventId: outEntry1.idempotencyKey,
          recipientPrismId: recipA.prismId,
          receipt: admA1.receipt,
        }),
        'duplicate',
      );
      assert.deepEqual(cRestart.getOutboxEntries()[0]!.pendingRecipients, [recipB.prismId]);

      // B comes online later -> receives Push packet #3 -> admits once -> verified receipt B settles -> mailbox STILL headOutcomeUnknown with 0 head writes!
      reachableB = true;
      await cRestart.dispatchDirectRecipientsParallel(
        (cRestart as unknown as { heldThreadPayloads: Parameters<VerdantStitchSyncClient['dispatchDirectRecipientsParallel']>[0][] }).heldThreadPayloads[0]!,
      );
      assert.equal(deliveredPushBodies.length, 3);
      const pushClearB = JSON.parse(
        new TextDecoder().decode(await PushEngine.decryptPush({ sk: uaSkB, pk: uaPkB }, authB, deliveredPushBodies[2]!.body)),
      ) as { sealedEnvelope: { type: typeof ENCRYPTED_CHAT_SCHEMA; sealedChat: Parameters<typeof openChatPayload>[0]['sealed'] } };
      const openedB = await openChatPayload<{ event: StitchThreadEvent }>({
        sealed: pushClearB.sealedEnvelope.sealedChat,
        recipientPrismIds: [recipB.prismId],
        hpkePrivateJwk: hpkePrivB,
      });
      assert.equal(openedB?.event.body, 'direct-parallel-msg');
      const admB = await admissionStore.admitOnce({
        recipientIdentity: recipB,
        eventId: outEntry1.idempotencyKey,
        threadId: 'thr-dir-browser',
        expectedOriginalAudience: outEntry1.audience,
        authenticatedEvent: { id: outEntry1.idempotencyKey, threadId: 'thr-dir-browser', audience: outEntry1.audience },
        sealedBytes: new TextEncoder().encode(canonicalJson(pushClearB.sealedEnvelope)),
      });
      assert.equal(admB.isNew, true);
      assert.equal(
        await cRestart.settleDirectDeliveryReceipt({
          idempotencyKeyOrEventId: outEntry1.idempotencyKey,
          recipientPrismId: recipB.prismId,
          receipt: admB.receipt,
        }),
        'recorded',
      );

      assert.deepEqual(cRestart.getOutboxEntries()[0]!.pendingRecipients, []);
      assert.equal(cRestart.getOutboxEntries()[0]!.publicationState, 'unknown', 'mailbox state remains headOutcomeUnknown after all direct receipts settle');
      assert.ok(await reservationStore.loadReservation(kpSender.ipnsName), 'mailbox reservation NEVER released by recipient receipts');
      assert.equal(writers['https://dir-prim.example'].putLog.length, 0, 'newHeadWrites === 0');
      assert.equal(writers['https://dir-sec.example'].putLog.length, 0, 'newHeadWrites === 0');
    } finally {
      resetGatewayCooldowns();
    }
  });

  it('NS direct-amendment (Native MCP): executes independent parallel directRecipient claims + identical replay + signed receipts while mailbox headOutcomeUnknown remains unresolved', async () => {
    resetGatewayCooldowns();
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-ns-direct-mcp-'));
    try {
      const writers: Record<string, MockWriterState> = {
        'https://dir-mcp-a.example': { records: new Map(), putLog: [], mode: 'timeout-head' },
        'https://dir-mcp-b.example': { records: new Map(), putLog: [], mode: 'timeout-head' },
      };
      const sharedFetch = makeMockRoutingFetch(writers);

      const recipA = await createPrismIdentity({ slug: 'mcp-dir-a', carrier: 'browser' });
      const recipB = await createPrismIdentity({ slug: 'mcp-dir-b', carrier: 'browser' });
      const hpkeA = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const hpkeB = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const pubA = Buffer.from(await crypto.subtle.exportKey('raw', hpkeA.publicKey)).toString('base64url');
      const pubB = Buffer.from(await crypto.subtle.exportKey('raw', hpkeB.publicKey)).toString('base64url');

      const mbKp = await createEd25519IpnsKeypair();
      mkdirSync(join(tmp, '.verdant', 'mcp'), { recursive: true });
      writeFileSync(
        join(tmp, '.verdant', 'mcp', 'ipns-mailbox-key.json'),
        `${JSON.stringify({ ...mbKp, schema: 'verdant/ipns-mailbox-key/1' }, null, 2)}\n`,
      );

      let onlineA = true;
      let onlineB = false;
      let nowClockMs = 2_000_000;
      const sentBlocks: Array<{ recipient: string; sealedJson: string }> = [];
      const admissionStore = new MemoryDirectRecipientAdmissionStore();

      const rtOpts = {
        cwd: tmp,
        holoPath: join(tmp, 'no-holo.holo'),
        delegatedRoutingUrls: ['https://dir-mcp-a.example', 'https://dir-mcp-b.example'],
        fetchImpl: sharedFetch,
        putMaxAttempts: 1,
        nowMsFn: () => nowClockMs,
        requireSignedDirectReceipts: true,
        directPeerDeliver: async (req: {
          readonly recipientPrismId: string;
          readonly threadId: string;
          readonly idempotencyKey: string;
          readonly sealedEnvelope: { readonly type: typeof ENCRYPTED_CHAT_SCHEMA; readonly sealedChat: unknown };
          readonly originalAudience: readonly string[];
        }) => {
          if (req.recipientPrismId === recipA.prismId && onlineA) {
            sentBlocks.push({ recipient: req.recipientPrismId, sealedJson: canonicalJson(req.sealedEnvelope) });
            return { delivered: false, transportAccepted: true, via: 'verdant-push' };
          }
          if (req.recipientPrismId === recipB.prismId && onlineB) {
            sentBlocks.push({ recipient: req.recipientPrismId, sealedJson: canonicalJson(req.sealedEnvelope) });
            return { delivered: false, transportAccepted: true, via: 'verdant-push' };
          }
          return { delivered: false, transportAccepted: false, via: 'verdant-push' };
        },
      };

      const rt1 = new VerdantMcpRuntime(rtOpts);
      const nodeId = await rt1.ensureInitialized();
      for (const [p, hpkePub] of [
        [recipA, pubA],
        [recipB, pubB],
      ] as const) {
        rt1.getStudioAdapter().storePeerProfile({
          schema: 'verdant/substrate-profile/1',
          prismId: p.prismId,
          peerId: p.prismId,
          kind: 'human',
          hpkePublicKey: hpkePub,
          publicKeyJwk: p.publicKeyJwk,
          updatedAt: new Date(nowClockMs).toISOString(),
        });
      }

      const thr = await rt1.createThread({
        title: 'MCP Direct Thread',
        cardinality: 'multi-party',
        participants: [
          { prismId: nodeId.prismId, label: 'Node', kind: 'agent' },
          { prismId: recipA.prismId, label: 'RecA', kind: 'human' },
          { prismId: recipB.prismId, label: 'RecB', kind: 'human' },
        ],
      });
      // Notice: createThread's thread-created/1 holds the mailbox reservation (headOutcomeUnknown)!
      // Send a message while mailbox reservation is held -> thread-event/1 queues AND still delivers directly in parallel!
      const msgRes = await rt1.callTool('verdant_thread_send', {
        threadId: thr.id,
        kind: 'message',
        body: 'mcp-direct-under-unknown-head',
      });
      assert.equal((JSON.parse(msgRes.content[0].text) as { delivery?: { state: string } }).delivery?.state, 'queued');
      const msgOutbox = rt1.getOutboxEntries().find((e) => e.inner.type === 'verdant/thread-event/1')!;
      assert.ok(msgOutbox);
      // Both thread-created and thread-event transmitted 1 push block for A (0 receipts settled from transport ACK!)
      assert.equal(Object.keys(msgOutbox.receipts).length, 0);
      assert.equal(sentBlocks.filter((b) => b.recipient === recipA.prismId).length >= 1, true);
      const firstBlockA = sentBlocks.find((b) => b.sealedJson.includes('encrypted-chat') && b.recipient === recipA.prismId && canonicalJson(msgOutbox.sealedChat!) && b.sealedJson === canonicalJson({ type: ENCRYPTED_CHAT_SCHEMA, sealedChat: msgOutbox.sealedChat }))!;
      assert.ok(firstBlockA);

      // Receiver A admits once
      const admA1 = await admissionStore.admitOnce({
        recipientIdentity: recipA,
        eventId: msgOutbox.idempotencyKey,
        threadId: thr.id,
        expectedOriginalAudience: msgOutbox.originalAudience,
        authenticatedEvent: { id: msgOutbox.idempotencyKey, threadId: thr.id, audience: msgOutbox.originalAudience },
        sealedBytes: new TextEncoder().encode(firstBlockA.sealedJson),
      });
      assert.equal(admA1.isNew, true);
      rt1.dispose();

      // Advance clock past waitUntilMs & reset head PUT log -> restart rt2 + replay identical bytes -> duplicate admission -> 5 refused receipt controls -> settle A -> settle B!
      nowClockMs += 20_000;
      writers['https://dir-mcp-a.example'].putLog.length = 0;
      writers['https://dir-mcp-b.example'].putLog.length = 0;

      const rt2 = new VerdantMcpRuntime(rtOpts);
      await rt2.ensureInitialized();
      // Keep mailbox head writers returning 429 cooldown for retryHeldSends so only direct delivery runs (`newHeadWrites === 0`)!
      writers['https://dir-mcp-a.example'].mode = '429-dep';
      writers['https://dir-mcp-b.example'].mode = '429-dep';
      await rt2.retryHeldSends();

      const blocksForMsgA = sentBlocks.filter((b) => b.sealedJson === firstBlockA.sealedJson && b.recipient === recipA.prismId);
      assert.equal(blocksForMsgA.length, 2, 'replayed exact identical sealed bytes across restart');
      const admA2 = await admissionStore.admitOnce({
        recipientIdentity: recipA,
        eventId: msgOutbox.idempotencyKey,
        threadId: thr.id,
        expectedOriginalAudience: msgOutbox.originalAudience,
        authenticatedEvent: { id: msgOutbox.idempotencyKey, threadId: thr.id, audience: msgOutbox.originalAudience },
        sealedBytes: new TextEncoder().encode(blocksForMsgA[1]!.sealedJson),
      });
      assert.equal(admA2.isNew, false);
      assert.deepEqual(admA2.receipt, admA1.receipt);

      for (const patch of [
        { eventId: 'tampered-event' },
        { threadId: 'tampered-thread' },
        { recipientPrismId: recipB.prismId },
        { sealedHash: 'aa'.repeat(32) },
      ]) {
        const bad = await createSignedDirectDeliveryReceipt({
          recipientIdentity: recipA,
          eventId: patch.eventId ?? admA1.receipt.eventId,
          threadId: patch.threadId ?? admA1.receipt.threadId,
          sealedHash: patch.sealedHash ?? admA1.receipt.sealedHash,
        });
        assert.equal(
          await rt2.settleDirectDeliveryReceipt({
            idempotencyKeyOrOutboxId: msgOutbox.idempotencyKey,
            recipientPrismId: recipA.prismId,
            receipt: { ...bad, recipientPrismId: patch.recipientPrismId ?? bad.recipientPrismId },
          }),
          'refused',
        );
      }
      const wrongSignerB = await createSignedDirectDeliveryReceipt({
        recipientIdentity: recipB,
        eventId: admA1.receipt.eventId,
        threadId: admA1.receipt.threadId,
        sealedHash: admA1.receipt.sealedHash,
      });
      assert.equal(
        await rt2.settleDirectDeliveryReceipt({
          idempotencyKeyOrOutboxId: msgOutbox.idempotencyKey,
          recipientPrismId: recipA.prismId,
          receipt: { ...wrongSignerB, recipientPrismId: recipA.prismId },
        }),
        'refused',
      );

      assert.equal(
        await rt2.settleDirectDeliveryReceipt({
          idempotencyKeyOrOutboxId: msgOutbox.idempotencyKey,
          recipientPrismId: recipA.prismId,
          receipt: admA1.receipt,
        }),
        'recorded',
      );
      assert.equal(
        await rt2.settleDirectDeliveryReceipt({
          idempotencyKeyOrOutboxId: msgOutbox.idempotencyKey,
          recipientPrismId: recipA.prismId,
          receipt: admA2.receipt,
        }),
        'duplicate',
      );
      const afterA = rt2.getOutboxEntries().find((e) => e.idempotencyKey === msgOutbox.idempotencyKey)!;
      assert.deepEqual(afterA.pendingRecipients, [recipB.prismId]);

      // Recipient B becomes reachable later -> transport ACK -> admit once -> settle B -> mailbox reservation STILL preserved!
      onlineB = true;
      await rt2.retryHeldSends();
      const blockB = sentBlocks.find((b) => b.sealedJson === firstBlockA.sealedJson && b.recipient === recipB.prismId)!;
      assert.ok(blockB);
      const admB = await admissionStore.admitOnce({
        recipientIdentity: recipB,
        eventId: msgOutbox.idempotencyKey,
        threadId: thr.id,
        expectedOriginalAudience: msgOutbox.originalAudience,
        authenticatedEvent: { id: msgOutbox.idempotencyKey, threadId: thr.id, audience: msgOutbox.originalAudience },
        sealedBytes: new TextEncoder().encode(blockB.sealedJson),
      });
      assert.equal(
        await rt2.settleDirectDeliveryReceipt({
          idempotencyKeyOrOutboxId: msgOutbox.idempotencyKey,
          recipientPrismId: recipB.prismId,
          receipt: admB.receipt,
        }),
        'recorded',
      );
      assert.ok(await rt2.getMailboxReservationStore().loadReservation(mbKp.ipnsName), 'mailbox reservation must stay held until reconciled');
      rt2.dispose();
    } finally {
      resetGatewayCooldowns();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('sp-ipfs-gateway-multi-host-probe r2 + NS-PROBE-CAR-ONLY: enforces signed quorum, per-host Retry-After cooldowns, CAR-only root verification, and zero host fallbacks', async () => {
    resetGatewayCooldowns();
    try {
      const rootPayload = te.encode('verdant-blank-frame-root-bytes-v0.18.31');
      const otherPayload = te.encode('unrelated-block-bytes');
      const { cid: rootCid } = await computeCidV1Raw(rootPayload);
      const { carBytes: validCar } = await packCarV1([rootPayload]);
      const { carBytes: missingRootCar } = await packCarV1([otherPayload]);
      const corruptedCar = new Uint8Array(validCar);
      corruptedCar[corruptedCar.length - 1] ^= 0xff;

      const manifest = {
        ipfsGatewayVerificationPolicy: { minVerifiedRoutes: 2 },
        transportRoutes: [
          {
            id: 'gw-raw-a',
            url: 'https://gw-a.example',
            kind: 'trustless-gateway' as const,
            operations: ['ipns:read', 'car:read', 'block:read'] as const,
            failureDomain: 'domain-a',
            throttleScope: 'scope:gw-a.example',
            authorized: true,
            policyAllowed: true,
          },
          {
            id: 'gw-raw-b',
            url: 'https://gw-b.example',
            kind: 'trustless-gateway' as const,
            operations: ['ipns:read', 'car:read', 'block:read'] as const,
            failureDomain: 'domain-b',
            throttleScope: 'scope:gw-b.example',
            authorized: true,
            policyAllowed: true,
          },
          {
            id: 'gw-car-only',
            url: 'https://gw-car.example',
            kind: 'trustless-gateway' as const,
            operations: ['ipns:read', 'car:read'] as const,
            failureDomain: 'domain-car',
            throttleScope: 'scope:gw-car.example',
            authorized: true,
            policyAllowed: true,
          },
        ],
      };

      // Case 1: 429 on gw-a places only gw-a in cooldown; gw-b (raw) + gw-car-only (CARv1 root verified) satisfy 2/2 quorum!
      const calls: string[] = [];
      let carMode: 'valid' | 'missing-root' | 'corrupted' = 'valid';
      const fetchMock = (async (input: RequestInfo | URL) => {
        const u = String(input);
        calls.push(u);
        if (u.startsWith('https://gw-a.example')) {
          return new Response('rate limited', { status: 429, headers: { 'Retry-After': '120' } });
        }
        if (u.startsWith('https://gw-b.example')) {
          return new Response(new Uint8Array(rootPayload), { status: 200 });
        }
        if (u.startsWith('https://gw-car.example')) {
          const body = carMode === 'valid' ? validCar : carMode === 'missing-root' ? missingRootCar : corruptedCar;
          return new Response(new Uint8Array(body), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }) as unknown as typeof fetch;

      const t0 = 5_000_000;
      const quorumPass = await probeIpfsGatewayRoutes({
        rootCid,
        manifest,
        fetchImpl: fetchMock,
        nowMs: t0,
      });
      assert.equal(quorumPass.state, 'verified');
      assert.equal(quorumPass.verifiedCount, 2);
      assert.equal(quorumPass.routeOutcomes.find((r) => r.routeId === 'gw-a' || r.routeId === 'gw-raw-a')?.outcome, 'http-error');
      assert.equal(quorumPass.routeOutcomes.find((r) => r.routeId === 'gw-car-only')?.mode, 'car');
      assert.equal(quorumPass.routeOutcomes.find((r) => r.routeId === 'gw-car-only')?.outcome, 'verified');

      // Case 2: Subsequent probe within Retry-After window skips gw-a cleanly (cooldown) & NS-PROBE-CAR-ONLY missing-root rejects HTTP 200 CAR -> 1/2 = degraded (NEVER verified)
      calls.length = 0;
      carMode = 'missing-root';
      const missingRootDegraded = await probeIpfsGatewayRoutes({
        rootCid,
        manifest,
        fetchImpl: fetchMock,
        nowMs: t0 + 10_000,
      });
      assert.equal(calls.some((c) => c.startsWith('https://gw-a.example')), false, 'gw-a must stay in cooldown');
      assert.equal(missingRootDegraded.state, 'degraded');
      assert.equal(missingRootDegraded.verifiedCount, 1);
      assert.equal(missingRootDegraded.routeOutcomes.find((r) => r.routeId === 'gw-raw-a')?.outcome, 'cooldown');
      assert.equal(missingRootDegraded.routeOutcomes.find((r) => r.routeId === 'gw-car-only')?.outcome, 'car-invalid');

      // Case 3: NS-PROBE-CAR-ONLY byte-corrupted CAR block fails closed
      carMode = 'corrupted';
      const corruptedDegraded = await probeIpfsGatewayRoutes({
        rootCid,
        manifest,
        fetchImpl: fetchMock,
        nowMs: t0 + 20_000,
      });
      assert.equal(corruptedDegraded.state, 'degraded');
      assert.equal(corruptedDegraded.routeOutcomes.find((r) => r.routeId === 'gw-car-only')?.outcome, 'car-invalid');

      // Case 4: 0 verified hosts -> failed
      carMode = 'corrupted';
      const allFailFetch = (async () => new Response('down', { status: 502 })) as unknown as typeof fetch;
      const zeroPass = await probeIpfsGatewayRoutes({
        rootCid,
        manifest,
        fetchImpl: allFailFetch,
        nowMs: t0 + 200_000, // after gw-a 120s Retry-After elapsed
      });
      assert.equal(zeroPass.state, 'failed');
      assert.equal(zeroPass.verifiedCount, 0);

      // Case 5 (NS-PROBE-V01830-NEGATIVE): single-host or missing/invalid minVerifiedRoutes is refused; mirror-publish.ts has zero hardcoded gateway URLs
      const singleHostRefused = await probeIpfsGatewayRoutes({
        rootCid,
        manifest: {
          ipfsGatewayVerificationPolicy: { minVerifiedRoutes: 2 },
          transportRoutes: [manifest.transportRoutes[0]!],
        },
        fetchImpl: fetchMock,
      });
      assert.equal(singleHostRefused.state, 'failed');
      assert.match(singleHostRefused.reason, /refused:/);

      const missingPolicyRefused = await probeIpfsGatewayRoutes({
        rootCid,
        manifest: { transportRoutes: manifest.transportRoutes },
        fetchImpl: fetchMock,
      });
      assert.equal(missingPolicyRefused.state, 'failed');
      assert.match(missingPolicyRefused.reason, /minVerifiedRoutes/);

      const mirrorPublishSrc = readFileSync(join(process.cwd(), 'scripts', 'mirror-publish.ts'), 'utf8');
      const bootstrapParsed = JSON.parse(
        readFileSync(join(process.cwd(), 'model', 'verdant-bootstrap.json'), 'utf8'),
      ) as {
        readonly ipfsGatewayVerificationPolicy?: { readonly minVerifiedRoutes?: number };
        readonly transportRoutes?: ReadonlyArray<{ readonly url?: string; readonly kind?: string }>;
      };
      assert.equal(bootstrapParsed.ipfsGatewayVerificationPolicy?.minVerifiedRoutes, 2);
      for (const r of bootstrapParsed.transportRoutes ?? []) {
        if (r.kind === 'trustless-gateway' && r.url) {
          assert.equal(mirrorPublishSrc.includes(r.url), false, `mirror-publish.ts must not hardcode ${r.url}`);
        }
      }
    } finally {
      resetGatewayCooldowns();
    }
  });
});
