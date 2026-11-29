import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { startVerdantHost } from '../../scripts/verdant-host';
import {
  KERNEL_PIN_SPEC,
  checkCatalogPin,
  parseCatalogPin,
  recoverStch2KofN,
  shardStch2KofN,
  verifyHostedPinSignature,
  type CatalogPin,
  type SignedPinRecord,
} from './stitchKernelCustody';
import { blake3Hex, wcagContrastRatio } from './studioGeneratorCatalog';

function createTempDistFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'verdant-studio-api-dist-'));
  mkdirSync(join(dir, 'holos'), { recursive: true });
  copyFileSync(join(process.cwd(), 'app/.prism/build/verdant-ui.holo'), join(dir, 'holos/verdant-ui.holo'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>VerdantUI Studio Fixture</body></html>');
  return dir;
}

async function seedSyntheticEngineCapsule(custodyDir: string): Promise<string> {
  const htmlBytes = Buffer.from('<!doctype html><html><title>Local Verdant Studio</title><body>Mounted from custody</body></html>', 'utf8');
  const sha = createHash('sha256').update(htmlBytes).digest('hex');
  const manifest = {
    spec: 'verdant/release-capsule/1',
    version: '2.22.4-test',
    defaultRoute: 'studio/index.html',
    compression: 'gzip',
    files: [
      {
        path: 'studio/index.html',
        mimeType: 'text/html; charset=utf-8',
        byteLen: htmlBytes.byteLength,
        sha256Hex: sha,
      },
    ],
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(manifestBuf.byteLength, 0);
  const gzPayload = gzipSync(htmlBytes);
  const capsule = Buffer.concat([Buffer.from('VDNT_HOLO_REL_V1', 'utf8'), lenBuf, manifestBuf, gzPayload]);
  const shards = await shardStch2KofN(new Uint8Array(capsule), 4, 8);
  const kappa = shards[0].manifestRootHex;
  const pkgDir = join(custodyDir, kappa);
  mkdirSync(pkgDir, { recursive: true });
  for (const s of shards) {
    writeFileSync(join(pkgDir, `shard-${s.index}.stch`), s.rawBytes);
  }
  writeFileSync(
    join(pkgDir, 'pin.json'),
    JSON.stringify({
      spec: KERNEL_PIN_SPEC,
      name: 'stitch://verdant/engine',
      capsuleKappa: kappa,
      capsuleByteLen: capsule.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
      shardFiles: shards.map((s) => `shard-${s.index}.stch`),
    }),
  );
  return kappa;
}

describe('Closed Verdant Studio API-Only Loop (DEC-023, VUI-STUDIO-API-01..04, VE-86)', () => {
  it('computes RFC-exact BLAKE3-256 and WCAG 2.2 contrast ratios with zero dependencies', () => {
    // Official BLAKE3 empty-input test vector
    assert.equal(
      blake3Hex(''),
      'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262',
    );
    const ratio = wcagContrastRatio('#1b1d1a', '#f7f4ee');
    assert.ok(ratio !== null && ratio > 14);
    const low = wcagContrastRatio('#cccccc', '#ffffff');
    assert.ok(low !== null && low < 2);
  });

  it('runs the full closed API-only loop: refuse missing generator -> propose -> refuse self-approve -> maintainer grant -> generate -> compose -> shard -> VE-86 catalog pin -> local engine mount', async () => {
    const distDir = createTempDistFixture();
    const dataDir = mkdtempSync(join(tmpdir(), 'verdant-studio-api-data-'));
    await seedSyntheticEngineCapsule(join(dataDir, 'custody'));

    const running = await startVerdantHost({
      host: '127.0.0.1',
      port: 0,
      distDir,
      dataDir,
      carriers: ['local', 'browser'],
    });

    let seq = 0;
    const callMcp = async (
      actor: string,
      tool: string,
      args: Record<string, unknown> = {},
    ): Promise<{ isError: boolean; text: string; json?: Record<string, unknown> }> => {
      seq += 1;
      const res = await fetch(`${running.url}_verdant/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tool,
          agent: actor,
          maintainer: running.prismId,
          audience: 'verdant-ui',
          nonce: `studio-test-${seq}`,
          issuedMs: Date.now(),
          arguments: args,
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        content: Array<{ text: string }>;
        isError: boolean;
      };
      const text = body.content[0].text;
      let json: Record<string, unknown> | undefined;
      if (!body.isError) {
        json = JSON.parse(text) as Record<string, unknown>;
      }
      return { isError: body.isError, text, json };
    };

    try {
      // 0. Local custody engine capsule mount serves `/_verdant/engine/studio/index.html` with COOP/COEP
      const engineRes = await fetch(`${running.url}_verdant/engine/studio/index.html`);
      assert.equal(engineRes.status, 200);
      assert.equal(engineRes.headers.get('cross-origin-opener-policy'), 'same-origin');
      assert.match(await engineRes.text(), /Mounted from custody/);

      // 1. Built-in GeneratorCatalog has 8 MediaTypes
      const list0 = await callMcp('prism:agent', 'studio_list_generators');
      assert.equal(list0.isError, false);
      assert.equal((list0.json?.generators as unknown[]).length, 8);

      // 2. Missing MediaType `design-tokens` is explicitly refused by VerdantUI.StudioApi
      const refusedGen = await callMcp('prism:agent', 'studio_generate_prism', {
        mediaType: 'design-tokens',
        name: 'stitch://verdant/verdant-ui/theme',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputs: { themeName: 'Paper', foreground: '#1b1d1a', background: '#f7f4ee' },
      });
      assert.equal(refusedGen.isError, true);
      assert.equal(refusedGen.text, 'refused: generator not admitted');

      // 3. Agent proposes `design-tokens` (with WCAG 2.2 AA contrast probe) & `ui-surface` (with jargon + landmark probe)
      const propTokens = await callMcp('prism:agent', 'studio_propose_generator', {
        mediaType: 'design-tokens',
        version: '1.0.0',
        title: 'Design Tokens',
        description: 'Accessible color, spacing, and typography tokens with WCAG 2.2 AA contrast probe.',
        templateKind: 'design-tokens',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputSchema: {
          type: 'object',
          required: ['themeName', 'foreground', 'background'],
          properties: {
            themeName: { type: 'string' },
            foreground: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            background: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          },
        },
        outputSchema: {
          type: 'object',
          required: ['themeName', 'cssVars', 'cssText'],
          properties: {
            themeName: { type: 'string' },
            cssVars: { type: 'object' },
            cssText: { type: 'string' },
          },
        },
        probeSpec: { wcagContrastMin: 4.5, requireNonEmptyFields: ['cssText'] },
        sampleInputs: { themeName: 'Verdant Paper', foreground: '#1b1d1a', background: '#f7f4ee', accent: '#2f6f4e' },
      });
      assert.equal(propTokens.isError, false);
      const tokenProposal = propTokens.json?.proposal as { id: string; digest: string };
      assert.match(tokenProposal.digest, /^blake3:[0-9a-f]{64}$/);

      const propSurface = await callMcp('prism:agent', 'studio_propose_generator', {
        mediaType: 'ui-surface',
        version: '1.0.0',
        title: 'UI Surface',
        description: 'Plain-language interactive surface layout with landmark and zero-jargon probes.',
        templateKind: 'ui-surface',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputSchema: {
          type: 'object',
          required: ['title', 'subtitle', 'regions'],
          properties: {
            title: { type: 'string' },
            subtitle: { type: 'string' },
            regions: { type: 'array' },
          },
        },
        outputSchema: {
          type: 'object',
          required: ['title', 'subtitle', 'regions'],
          properties: {
            title: { type: 'string' },
            subtitle: { type: 'string' },
            regions: { type: 'array' },
          },
        },
        probeSpec: { forbidJargon: true, requireLandmarks: ['navigation', 'main'] },
        sampleInputs: {
          title: 'VerdantUI',
          subtitle: 'Calm personal workspace',
          regions: [
            { id: 'nav', landmark: 'navigation', label: 'Spaces' },
            { id: 'main', landmark: 'main', label: 'Workspace' },
          ],
        },
      });
      assert.equal(propSurface.isError, false);
      const surfaceProposal = propSurface.json?.proposal as { id: string; digest: string };

      // 4. Agent CANNOT self-approve its own proposal (VerdantUI.StudioApi.promote)
      const selfApprove = await callMcp('prism:agent', 'studio_decide_proposal', {
        proposalId: tokenProposal.id,
        decision: 'grant',
      });
      assert.equal(selfApprove.isError, true);
      assert.equal(selfApprove.text, 'refused: only maintainer grants promotion');

      // 5. Maintainer grants both new generators!
      const grant1 = await callMcp(running.prismId, 'studio_decide_proposal', {
        proposalId: tokenProposal.id,
        decision: 'grant',
      });
      assert.equal(grant1.isError, false);
      const grant2 = await callMcp(running.prismId, 'studio_decide_proposal', {
        proposalId: surfaceProposal.id,
        decision: 'grant',
      });
      assert.equal(grant2.isError, false);

      const list1 = await callMcp('prism:agent', 'studio_list_generators');
      assert.equal((list1.json?.generators as unknown[]).length, 10);

      // 6. Probes catch bad contrast AND internal jargon before any Prism is saved!
      const badContrast = await callMcp('prism:agent', 'studio_generate_prism', {
        mediaType: 'design-tokens',
        name: 'stitch://verdant/verdant-ui/bad-theme',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputs: { themeName: 'Low Contrast', foreground: '#cccccc', background: '#ffffff' },
      });
      assert.equal(badContrast.isError, true);
      assert.match(badContrast.text, /wcag-2\.2-aa-contrast/);

      const badJargon = await callMcp('prism:agent', 'studio_generate_prism', {
        mediaType: 'ui-surface',
        name: 'stitch://verdant/verdant-ui/bad-surface',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputs: {
          title: 'Observer LexLean Console',
          subtitle: 'WASM SIMD',
          regions: [
            { id: 'nav', landmark: 'navigation', label: 'Nav' },
            { id: 'main', landmark: 'main', label: 'Main' },
          ],
        },
      });
      assert.equal(badJargon.isError, true);
      assert.match(badJargon.text, /vui-ux-jargon-01/);

      // 7. Generate valid `design-tokens` & `ui-surface` Prisms via the closed Studio API
      const genTokens = await callMcp('prism:agent', 'studio_generate_prism', {
        mediaType: 'design-tokens',
        name: 'stitch://verdant/verdant-ui/design-tokens',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputs: {
          themeName: 'Verdant Sage',
          foreground: '#17211b',
          background: '#f5f7f3',
          accent: '#236b48',
        },
      });
      assert.equal(genTokens.isError, false);
      const tokenDigest = (genTokens.json?.artifact as { digest: string }).digest;

      const genSurface = await callMcp('prism:agent', 'studio_generate_prism', {
        mediaType: 'ui-surface',
        name: 'stitch://verdant/verdant-ui/ui-surface',
        citation: { kind: 'req', ref: 'DEC-023' },
        inputs: {
          title: 'VerdantUI',
          subtitle: 'Calm personal workspace',
          regions: [
            { id: 'nav', landmark: 'navigation', label: 'Spaces' },
            { id: 'main', landmark: 'main', label: 'Workspace' },
          ],
        },
      });
      assert.equal(genSurface.isError, false);
      const surfaceDigest = (genSurface.json?.artifact as { digest: string }).digest;

      // 8. Open real-time SSE stream (`GET /_verdant/events`) and verify zero-reload push events!
      const sseController = new AbortController();
      const sseRes = await fetch(`${running.url}_verdant/events`, { signal: sseController.signal });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') ?? '', /text\/event-stream/);
      const sseReader = sseRes.body!.getReader();
      const sseDec = new TextDecoder();
      let sseBuf = '';
      const readUntilEvent = async (eventName: string): Promise<void> => {
        const deadline = Date.now() + 3000;
        while (!sseBuf.includes(`event: ${eventName}\n`)) {
          assert.ok(Date.now() < deadline, `timed out waiting for SSE event "${eventName}"`);
          const chunk = await sseReader.read();
          if (chunk.done) break;
          sseBuf += sseDec.decode(chunk.value, { stream: true });
        }
        assert.ok(sseBuf.includes(`event: ${eventName}\n`));
      };
      await readUntilEvent('snapshot');

      // Agent posts coordination note & maintainer replies in real time inside Verdant
      const coord = await callMcp('prism:agent', 'studio_coordinate', {
        body: 'Staged Verdant Sage tokens and plain-language surface for approval.',
      });
      assert.equal(coord.isError, false);
      await readUntilEvent('coordination.message');

      const maintReply = await callMcp(running.prismId, 'studio_coordinate', {
        body: 'Looks great — approving now in real time.',
        to: 'prism:agent',
      });
      assert.equal(maintReply.isError, false);

      const listedMsgs = await callMcp('prism:agent', 'studio_list_messages', { limit: 10 });
      assert.equal(listedMsgs.isError, false);
      assert.equal((listedMsgs.json?.messages as unknown[]).length, 2);

      const compStage = await callMcp('prism:agent', 'studio_compose_app', {
        title: 'Verdant Sage Refresh',
        summary: 'Applies Verdant Sage accessible tokens and plain-language surface via Studio API.',
        citation: { kind: 'req', ref: 'DEC-023' },
        partDigests: [tokenDigest, surfaceDigest],
      });
      assert.equal(compStage.isError, false);
      await readUntilEvent('proposal.created');
      const compProp = compStage.json?.proposal as { id: string; digest: string };

      // 9. Maintainer approves composition -> VE-85 keyless KernelCatalog + STCH2_RS shards + VE-86 CatalogPin + VE-88 SignedPin + SSE push!
      const compGrant = await callMcp(running.prismId, 'studio_decide_proposal', {
        proposalId: compProp.id,
        decision: 'grant',
      });
      assert.equal(compGrant.isError, false);
      await readUntilEvent('composition.promoted');
      sseController.abort();

      const composition = compGrant.json?.composition as {
        version: number;
        kernelKappa: string;
        catalogPin: CatalogPin;
        pinSignature: SignedPinRecord;
        designTokens: { themeName: string; cssVars: Record<string, string> };
      };
      assert.equal(composition.version, 1);
      assert.equal(composition.designTokens.themeName, 'Verdant Sage');
      assert.equal(composition.designTokens.cssVars['--color-accent'], '#236b48');

      // Verify VE-88 maintainer-signed pin (passes maintainer, refuses non-maintainer)
      const sigOk = await verifyHostedPinSignature(composition.pinSignature, {
        maintainerPrismId: running.prismId,
        name: 'stitch://verdant/verdant-ui',
        capsuleKappa: composition.kernelKappa,
        parentKappa: null,
      });
      assert.equal(sigOk.ok, true);
      const sigWrongMaint = await verifyHostedPinSignature(composition.pinSignature, {
        maintainerPrismId: 'prism:impostor',
        name: 'stitch://verdant/verdant-ui',
        capsuleKappa: composition.kernelKappa,
        parentKappa: null,
      });
      assert.equal(sigWrongMaint.refused, true);

      // Verify strict VE-86 catalog pin (`deny_unknown_fields`, zero relay/mirror/URL fields)
      const parsedPin = parseCatalogPin(composition.catalogPin as unknown as Record<string, unknown>);
      const checkedPin = await checkCatalogPin(parsedPin, composition.kernelKappa);
      assert.equal(checkedPin.ok, true);

      // Verify 4-of-8 STCH2_RS parity-only rebuild of promoted composition in .verdant/custody/<kappa>/
      const custodyPkgDir = join(dataDir, 'custody', composition.kernelKappa);
      const parityShards = [4, 5, 6, 7].map(
        (i) => new Uint8Array(readFileSync(join(custodyPkgDir, `shard-${i}.stch`))),
      );
      const rebuilt = await recoverStch2KofN(parityShards);
      assert.equal(rebuilt.manifestRootHex, composition.kernelKappa);

      // Verify live `/_verdant/studio/composed` & `/_verdant/studio/state` endpoints + W3C OTLP/JSONL log
      const composedRes = await fetch(`${running.url}_verdant/studio/composed`);
      const composedBody = (await composedRes.json()) as { ok: boolean; composition: { version: number } };
      assert.equal(composedBody.ok, true);
      assert.equal(composedBody.composition.version, 1);

      assert.equal(existsSync(running.telemetryPath), true);
      const otlpLines = readFileSync(running.telemetryPath, 'utf8').trim().split('\n');
      assert.ok(otlpLines.length >= 10);
    } finally {
      await running.close();
      rmSync(distDir, { recursive: true, force: true });
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
