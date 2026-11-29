import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  IDENTITY_STREAM_SPEC,
  VerdantMcpRuntime,
  type GitHubIdentityBridge,
  type StitchRelayBridge,
  type UniversalThreadEvent,
} from '../../scripts/verdant-mcp-server';
import {
  checkCatalogPin,
  createPrismIdentity,
  parseCatalogPin,
  recoverStch2KofN,
  type CatalogPin,
} from './stitchKernelCustody';
import { blake3Digest, canonicalJson } from './studioGeneratorCatalog';

function createMockBridges() {
  let gistId: string | null = null;
  let gistContent = '';
  const relayLog: Array<{ topic: string; id: string; data: unknown }> = [];
  let seq = 0;

  const githubBridge: GitHubIdentityBridge = {
    async getUser() {
      return { login: 'afflom', id: 30676559, name: 'Alex Flom' };
    },
    async findStreamGist() {
      return gistId ? { gistId, content: gistContent } : null;
    },
    async createStreamGist(content) {
      gistId = 'gist-verdant-test-001';
      gistContent = content;
      return { gistId };
    },
    async updateStreamGist(id, content) {
      assert.equal(id, gistId);
      gistContent = content;
    },
  };

  const relayBridge: StitchRelayBridge = {
    async publish(topic, payload) {
      seq += 1;
      relayLog.push({ topic, id: `msg-${seq}`, data: payload });
    },
    async poll(topic, since) {
      const idx = since && since !== 'all' ? relayLog.findIndex((x) => x.id === since) : -1;
      return relayLog
        .slice(idx + 1)
        .filter((x) => x.topic === topic)
        .map((x) => ({ id: x.id, data: x.data }));
    },
  };

  return {
    githubBridge,
    relayBridge,
    getGistContent: () => gistContent,
    relayLog,
  };
}

describe('Verdant Browserless MCP Server (GitHub Identity Stream, Universal Threads, Mechanical Advance)', () => {
  it('speaks MCP JSON-RPC 2.0, syncs Prism IDs on GitHub Identity Stream, enforces thread cardinalities, and mechanically advances approved proposals', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'verdant-mcp-test-'));
    const { githubBridge, relayBridge, getGistContent, relayLog } = createMockBridges();
    const runtime = new VerdantMcpRuntime({
      cwd: process.cwd(),
      dataDir: join(tmp, 'mcp'),
      custodyDir: join(tmp, 'custody'),
      holoPath: join(process.cwd(), 'app/.prism/build/verdant-ui.holo'),
      githubBridge,
      relayBridge,
    });

    try {
      // 1. MCP JSON-RPC initialize & tools/list
      const init = await runtime.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      assert.equal((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name, 'verdant-mcp');

      const listed = await runtime.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const tools = (listed?.result as { tools?: Array<{ name: string }> })?.tools ?? [];
      assert.ok(tools.some((t) => t.name === 'verdant_identity_sync'));
      assert.ok(tools.some((t) => t.name === 'verdant_advance'));

      // 2. Sync Prism ID via authenticated GitHub Identity Stream (`github:afflom`)
      const syncCall = await runtime.callTool('verdant_identity_sync', { label: 'test-mcp' });
      assert.equal(syncCall.isError, false);
      const syncData = JSON.parse(syncCall.content[0].text) as {
        gistId: string;
        handle: string;
        agentPrismId: string;
        syncTopic: string;
        devices: Array<{ prismId: string }>;
      };
      assert.equal(syncData.handle, 'afflom');
      assert.match(syncData.agentPrismId, /^prism:agent-/);
      assert.match(syncData.syncTopic, /^prism-sync-[0-9a-f]{24}$/);
      assert.equal(JSON.parse(getGistContent()).spec, IDENTITY_STREAM_SPEC);

      // 3. Universal Threads: self (1), dyadic (2), multi-party (3+)
      const selfThread = await runtime.callTool('verdant_thread_create', {
        title: 'Private Notes',
        cardinality: 'self',
      });
      assert.equal(selfThread.isError, false);

      const badDyadic = await runtime.callTool('verdant_thread_create', {
        title: 'Bad Dyadic',
        cardinality: 'dyadic',
      });
      assert.equal(badDyadic.isError, true);

      const humanPrismId = 'prism:alex';
      const dyadicRes = await runtime.callTool('verdant_thread_create', {
        title: 'Alex & Verdant Agent',
        cardinality: 'dyadic',
        participants: [
          { prismId: humanPrismId, kind: 'human', label: 'Alex', githubHandle: 'afflom' },
          { prismId: syncData.agentPrismId, kind: 'agent', label: 'Verdant Agent' },
        ],
      });
      assert.equal(dyadicRes.isError, false);
      const threadId = (JSON.parse(dyadicRes.content[0].text) as { thread: { id: string } }).thread.id;

      const multiRes = await runtime.callTool('verdant_thread_create', {
        title: 'Verdant Studio Room',
        cardinality: 'multi-party',
        participants: [
          { prismId: humanPrismId, kind: 'human', label: 'Alex' },
          { prismId: syncData.agentPrismId, kind: 'agent', label: 'VerdantUI Agent' },
          { prismId: 'prism:verdant-studio-agent', kind: 'agent', label: 'Studio Agent' },
        ],
      });
      assert.equal(multiRes.isError, false);

      // 4. Agent stages a Verdant Studio proposal inside the dyadic H2M thread
      const propRes = await runtime.callTool('verdant_studio_propose', {
        threadId,
        operation: 'propose-encoding',
        title: 'Add HTML/CSS Prism Generators',
        citation: 'DEC-024',
        payload: { mediaTypes: ['text/html', 'text/css'] },
      });
      assert.equal(propRes.isError, false);
      const { proposalDigest } = JSON.parse(propRes.content[0].text) as { proposalDigest: string };
      assert.match(proposalDigest, /^blake3:[0-9a-f]{64}$/);

      // 5. Agent self-approval MUST be refused by VerdantUI.StudioApi.promote!
      await runtime.sendThreadEvent({
        threadId,
        kind: 'approval',
        body: 'Agent self-approving (must be refused)',
        data: { proposalDigest, decision: 'grant' },
      });
      const refusedAdv = await runtime.advanceClosure(threadId);
      assert.equal(refusedAdv.advanced.length, 0);
      assert.equal(refusedAdv.refused.length, 1);
      assert.match(refusedAdv.refused[0].reason, /only maintainer grants promotion/);

      // 6. Browser maintainer sends REAL P-256 signed `approval` over Stitch relay -> `poll` mechanically runs `advance`!
      const humanIdentity = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
      const unsignedApproval = {
        schema: 'verdant/thread-event/1' as const,
        threadId,
        kind: 'approval' as const,
        at: new Date().toISOString(),
        senderPrismId: humanPrismId,
        senderKind: 'human' as const,
        mlsEpoch: 1,
        body: 'Approved in browser',
        data: { proposalDigest, decision: 'grant' },
      };
      const approvalDigest = blake3Digest(canonicalJson(unsignedApproval));
      const signingKey = await crypto.subtle.importKey(
        'jwk',
        humanIdentity.privateKeyJwk!,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
      );
      const approvalSig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        signingKey,
        new TextEncoder().encode(canonicalJson({ ...unsignedApproval, digest: approvalDigest })),
      );
      const browserApproval: UniversalThreadEvent = {
        ...unsignedApproval,
        id: `evt-${approvalDigest.slice(7, 19)}`,
        digest: approvalDigest,
        signatureHex: Array.from(new Uint8Array(approvalSig), (b) => b.toString(16).padStart(2, '0')).join(''),
        publicKeyJwk: humanIdentity.publicKeyJwk,
      };
      await relayBridge.publish(syncData.syncTopic, {
        type: 'verdant/thread-event/1',
        event: browserApproval,
      });

      const pollRes = await runtime.callTool('verdant_thread_poll', { threadId });
      assert.equal(pollRes.isError, false);
      const pollData = JSON.parse(pollRes.content[0].text) as {
        ingested: number;
        advanced: Array<{ kernelKappa: string; catalogKappa: string; frameUpdateEventId: string }>;
        events: UniversalThreadEvent[];
      };
      assert.equal(pollData.advanced.length, 1);
      const { kernelKappa } = pollData.advanced[0];

      // Verify 4-of-8 STCH2_RS parity-only rebuild in custody + strict VE-86 catalogPin in emitted `frame-update`!
      const pkgDir = join(tmp, 'custody', kernelKappa);
      const parityShards = [4, 5, 6, 7].map(
        (i) => new Uint8Array(readFileSync(join(pkgDir, `shard-${i}.stch`))),
      );
      const rebuilt = await recoverStch2KofN(parityShards);
      assert.equal(rebuilt.manifestRootHex, kernelKappa);

      const frameUpdate = pollData.events.find((e) => e.kind === 'frame-update');
      assert.ok(frameUpdate);
      const parsedPin = parseCatalogPin(frameUpdate.data?.catalogPin as Record<string, unknown>);
      const checkedPin = await checkCatalogPin(parsedPin as CatalogPin, kernelKappa);
      assert.equal(checkedPin.ok, true);

      // Verify `frame-update` was pushed back out to the Stitch relay for real-time browser delivery!
      assert.ok(
        relayLog.some(
          (entry) =>
            entry.topic === syncData.syncTopic &&
            (entry.data as { event?: { kind?: string } })?.event?.kind === 'frame-update',
        ),
      );
      assert.equal(existsSync(runtime.telemetryPath), true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
