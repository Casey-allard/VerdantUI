/**
 * Sovereign Verdant Studio API Store (`.verdant/studio/` & `.verdant/custody/`)
 *
 * Persists all Verdant Studio API state strictly inside `.verdant/studio/` and
 * `.verdant/custody/` — NEVER modifying workspace source files and NEVER calling GitHub.
 *
 * Every mutation is gated by the Lean-proved `VerdantUI.StudioApi` and `VerdantUI.Kernel`
 * rules inside `verdant-ui.holo`:
 *   - Generator proposals require linked agent standing + citation + JSON schema + probe spec
 *   - Only the maintainer (`prism:<maintainer>`) grants or rejects staged proposals
 *   - App composition refuses any unverified part, shards the promoted release into
 *     4-of-8 `STCH2_RS` shards under `.verdant/custody/<kappa>/`, advances the keyless
 *     `VE-85` `KernelCatalog` lineage, and emits a strict `VE-86` `verdant/catalog-pin/1`
 *     with ZERO relay/mirror/URL fields.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VerdantHoloHost } from '../src/host/verdantHoloHost';
import {
  CATALOG_PIN_SPEC,
  KERNEL_PIN_SPEC,
  checkCatalogPin,
  createKernelCatalog,
  createSelfVerifiedKernelRecord,
  parseCatalogPin,
  shardStch2KofN,
  signHostedPin,
  type CatalogPin,
  type KernelRecord,
  type PrismInstanceIdentity,
  type SignedPinRecord,
  type VerdantHistoryPinV2,
} from '../src/engine/stitchKernelCustody';
import {
  BUILTIN_STUDIO_GENERATORS,
  blake3Digest,
  canonicalJson,
  generatePrismFromSpec,
  type GeneratedPrismArtifact,
  type GeneratorJsonSchema,
  type GeneratorProbeSpec,
  type GeneratorSpec,
  type GeneratorTemplateKind,
  type StudioCitation,
} from '../src/engine/studioGeneratorCatalog';

export interface StudioDecisionRecord {
  readonly id: string;
  readonly at: string;
  readonly author: string;
  readonly quote: string;
  readonly requirements: readonly string[];
}

export interface StudioProposalRecord {
  readonly id: string;
  readonly digest: string;
  readonly kind: 'generator' | 'composition';
  readonly title: string;
  readonly summary: string;
  readonly proposer: string;
  readonly maintainer: string;
  readonly citation: StudioCitation;
  readonly status: 'pending' | 'granted' | 'rejected';
  readonly checksPassed: boolean;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
  readonly decidedAt?: string;
  readonly decidedBy?: string;
  readonly decisionNote?: string;
}

export interface StudioCoordinationMessage {
  readonly id: string;
  readonly at: string;
  readonly from: string;
  readonly to: string;
  readonly body: string;
  readonly proposalDigest?: string;
}

export interface ComposedAppManifest {
  readonly schema: 'verdant-studio/composed-app/1';
  readonly version: number;
  readonly updatedAt: string;
  readonly kernelKappa: string;
  readonly catalogPin: CatalogPin;
  readonly catalogKappa: string;
  readonly pinSignature?: SignedPinRecord;
  readonly partDigests: readonly string[];
  readonly designTokens: {
    readonly digest: string;
    readonly themeName: string;
    readonly cssVars: Readonly<Record<string, string>>;
    readonly cssText: string;
  } | null;
  readonly surface: {
    readonly digest: string;
    readonly title: string;
    readonly subtitle: string;
    readonly regions: ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly actions: readonly string[];
  } | null;
}

interface KernelCatalogFile {
  readonly schema: 'verdant/kernel-catalog/1';
  readonly lineage: readonly string[];
  readonly records: readonly KernelRecord[];
}

const VALID_TEMPLATE_KINDS = new Set<GeneratorTemplateKind>([
  'text-app',
  'ui-component',
  'scene-3d',
  'audio-synth',
  'image-raster',
  'video-stream',
  'document-md',
  'workflow-graph',
  'design-tokens',
  'ui-surface',
  'media-organ',
  'structured-data',
  'declarative-json',
]);

function readJsonl<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, 'utf8');
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as T);
}

export class StudioApiStore {
  readonly studioDir: string;
  readonly custodyDir: string;
  readonly prismsDir: string;
  readonly maintainerPrismId: string;
  private readonly generatorsPath: string;
  private readonly proposalsPath: string;
  private readonly decisionsPath: string;
  private readonly coordinationPath: string;
  private readonly compositionPath: string;
  private readonly kernelCatalogPath: string;

  constructor(options: {
    readonly studioDir: string;
    readonly custodyDir: string;
    readonly maintainerPrismId?: string;
  }) {
    this.studioDir = options.studioDir;
    this.custodyDir = options.custodyDir;
    this.prismsDir = join(this.studioDir, 'prisms');
    this.maintainerPrismId = options.maintainerPrismId ?? 'prism:alex';
    this.generatorsPath = join(this.studioDir, 'generators.json');
    this.proposalsPath = join(this.studioDir, 'proposals.jsonl');
    this.decisionsPath = join(this.studioDir, 'decisions.jsonl');
    this.coordinationPath = join(this.studioDir, 'coordination.jsonl');
    this.compositionPath = join(this.studioDir, 'composition.json');
    this.kernelCatalogPath = join(this.studioDir, 'kernel-catalog.json');

    mkdirSync(this.prismsDir, { recursive: true });
    mkdirSync(this.custodyDir, { recursive: true });
    if (!existsSync(this.generatorsPath)) {
      writeFileSync(this.generatorsPath, `${JSON.stringify(BUILTIN_STUDIO_GENERATORS, null, 2)}\n`);
    }
  }

  listGenerators(): GeneratorSpec[] {
    if (!existsSync(this.generatorsPath)) return [...BUILTIN_STUDIO_GENERATORS];
    return JSON.parse(readFileSync(this.generatorsPath, 'utf8')) as GeneratorSpec[];
  }

  private saveGenerators(specs: readonly GeneratorSpec[]): void {
    writeFileSync(this.generatorsPath, `${JSON.stringify(specs, null, 2)}\n`);
  }

  listDecisions(): StudioDecisionRecord[] {
    return readJsonl<StudioDecisionRecord>(this.decisionsPath);
  }

  recordDecision(params: {
    readonly author: string;
    readonly quote: string;
    readonly requirements?: readonly string[];
  }): StudioDecisionRecord {
    const existing = this.listDecisions();
    const nextNum = existing.length + 1;
    const id = `STUDIO-DEC-${String(nextNum).padStart(3, '0')}`;
    const record: StudioDecisionRecord = {
      id,
      at: new Date().toISOString(),
      author: params.author,
      quote: params.quote.trim(),
      requirements: params.requirements ?? [],
    };
    appendFileSync(this.decisionsPath, `${JSON.stringify(record)}\n`);
    return record;
  }

  listProposals(): StudioProposalRecord[] {
    const all = readJsonl<StudioProposalRecord>(this.proposalsPath);
    const byId = new Map<string, StudioProposalRecord>();
    for (const p of all) byId.set(p.id, p);
    return Array.from(byId.values());
  }

  listCoordination(): StudioCoordinationMessage[] {
    return readJsonl<StudioCoordinationMessage>(this.coordinationPath);
  }

  listPrisms(): GeneratedPrismArtifact[] {
    if (!existsSync(this.prismsDir)) return [];
    return readdirSync(this.prismsDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(this.prismsDir, f), 'utf8')) as GeneratedPrismArtifact);
  }

  getPrismByDigest(digest: string): GeneratedPrismArtifact | null {
    const hex = digest.replace(/^blake3:/, '');
    if (!/^[0-9a-f]{64}$/.test(hex)) return null;
    const p = join(this.prismsDir, `${hex}.json`);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8')) as GeneratedPrismArtifact;
  }

  getComposition(): ComposedAppManifest | null {
    if (!existsSync(this.compositionPath)) return null;
    return JSON.parse(readFileSync(this.compositionPath, 'utf8')) as ComposedAppManifest;
  }

  getKernelCatalogState(): KernelCatalogFile {
    if (!existsSync(this.kernelCatalogPath)) {
      return { schema: 'verdant/kernel-catalog/1', lineage: [], records: [] };
    }
    return JSON.parse(readFileSync(this.kernelCatalogPath, 'utf8')) as KernelCatalogFile;
  }

  private saveKernelCatalogState(state: KernelCatalogFile): void {
    writeFileSync(this.kernelCatalogPath, `${JSON.stringify(state, null, 2)}\n`);
  }

  async postCoordination(
    holoHost: VerdantHoloHost,
    params: {
      readonly agentPrismId: string;
      readonly maintainerPrismId: string;
      readonly link: string;
      readonly body: string;
      readonly toPrismId?: string;
      readonly proposalDigest?: string;
    },
  ): Promise<{ readonly ok: true; readonly message: StudioCoordinationMessage } | { readonly ok: false; readonly reason: string }> {
    const standing = await holoHost.verifyContributorStanding(
      params.agentPrismId,
      params.maintainerPrismId,
      params.link,
    );
    if (!standing.ok || standing.refused) {
      return { ok: false, reason: standing.raw };
    }
    const text = params.body.trim();
    if (!text) {
      return { ok: false, reason: 'refused: coordination message body cannot be empty' };
    }
    const defaultTarget =
      params.agentPrismId === params.maintainerPrismId ? 'prism:agent' : params.maintainerPrismId;
    const msg: StudioCoordinationMessage = {
      id: `coord-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      at: new Date().toISOString(),
      from: params.agentPrismId,
      to: params.toPrismId?.trim() || defaultTarget,
      body: text,
      ...(params.proposalDigest ? { proposalDigest: params.proposalDigest } : {}),
    };
    appendFileSync(this.coordinationPath, `${JSON.stringify(msg)}\n`);
    return { ok: true, message: msg };
  }

  async proposeGenerator(
    holoHost: VerdantHoloHost,
    params: {
      readonly agentPrismId: string;
      readonly maintainerPrismId: string;
      readonly link: string;
      readonly mediaType: string;
      readonly version: string;
      readonly title: string;
      readonly description: string;
      readonly templateKind: GeneratorTemplateKind;
      readonly citation: StudioCitation;
      readonly inputSchema: GeneratorJsonSchema;
      readonly outputSchema: GeneratorJsonSchema;
      readonly probeSpec: GeneratorProbeSpec;
      readonly sampleInputs: Readonly<Record<string, unknown>>;
    },
  ): Promise<{ readonly ok: true; readonly proposal: StudioProposalRecord } | { readonly ok: false; readonly reason: string }> {
    const hasCitation = Boolean(params.citation?.kind && params.citation?.ref?.trim());
    const hasSchema = Boolean(
      params.inputSchema?.type === 'object' &&
        Array.isArray(params.inputSchema?.required) &&
        params.outputSchema?.type === 'object' &&
        Array.isArray(params.outputSchema?.required),
    );
    const hasProbe = Boolean(
      params.probeSpec &&
        (typeof params.probeSpec.wcagContrastMin === 'number' ||
          params.probeSpec.forbidJargon === true ||
          (params.probeSpec.requireLandmarks && params.probeSpec.requireLandmarks.length > 0) ||
          (params.probeSpec.requireNonEmptyFields && params.probeSpec.requireNonEmptyFields.length > 0)),
    );

    const gate = await holoHost.verifyStudioProposeGenerator({
      agentPrismId: params.agentPrismId,
      maintainerPrismId: params.maintainerPrismId,
      link: params.link,
      hasCitation,
      hasSchema,
      hasProbe,
    });
    if (!gate.ok || gate.refused) {
      return { ok: false, reason: gate.raw };
    }
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(params.mediaType)) {
      return { ok: false, reason: 'refused: mediaType must be lowercase slug (e.g. design-tokens)' };
    }
    if (!VALID_TEMPLATE_KINDS.has(params.templateKind)) {
      return { ok: false, reason: `refused: unsupported templateKind "${params.templateKind}"` };
    }

    const candidateSpec: GeneratorSpec = {
      mediaType: params.mediaType,
      version: params.version || '1.0.0',
      title: params.title,
      description: params.description,
      builtIn: false,
      citation: params.citation,
      templateKind: params.templateKind,
      inputSchema: params.inputSchema,
      outputSchema: params.outputSchema,
      probeSpec: params.probeSpec,
      admittedAt: '',
      admittedBy: '',
    };

    // Dry-run sample inputs through the candidate generator & its verification probe!
    const dryRun = generatePrismFromSpec({
      spec: candidateSpec,
      name: `stitch://verdant/verdant-ui/probe/${params.mediaType}`,
      visibility: 'shared',
      citation: params.citation,
      inputs: params.sampleInputs,
    });
    if (!dryRun.ok) {
      return { ok: false, reason: `refused: generator sample probe failed (${dryRun.reason})` };
    }

    const payload = {
      spec: candidateSpec,
      sampleDigest: dryRun.artifact.digest,
      sampleProbe: dryRun.artifact.probeVerdict,
    };
    const digest = blake3Digest(canonicalJson(payload));
    const proposal: StudioProposalRecord = {
      id: `prop-gen-${params.mediaType}-${digest.slice(7, 15)}`,
      digest,
      kind: 'generator',
      title: `Add ${params.title} (${params.mediaType})`,
      summary: params.description,
      proposer: params.agentPrismId,
      maintainer: params.maintainerPrismId,
      citation: params.citation,
      status: 'pending',
      checksPassed: true,
      payload,
      createdAt: new Date().toISOString(),
    };
    appendFileSync(this.proposalsPath, `${JSON.stringify(proposal)}\n`);
    return { ok: true, proposal };
  }

  async generatePrism(
    holoHost: VerdantHoloHost,
    params: {
      readonly mediaType: string;
      readonly name: string;
      readonly visibility?: 'shared' | 'private';
      readonly citation: StudioCitation;
      readonly inputs: Readonly<Record<string, unknown>>;
    },
  ): Promise<{ readonly ok: true; readonly artifact: GeneratedPrismArtifact } | { readonly ok: false; readonly reason: string }> {
    const generators = this.listGenerators();
    const spec = generators.find((g) => g.mediaType === params.mediaType);
    if (!spec) {
      const gate = await holoHost.verifyStudioGenerate(false, true);
      return { ok: false, reason: gate.raw };
    }
    const synthesized = generatePrismFromSpec({
      spec,
      name: params.name,
      visibility: params.visibility ?? 'shared',
      citation: params.citation,
      inputs: params.inputs,
    });
    const gate = await holoHost.verifyStudioGenerate(true, synthesized.ok);
    if (!gate.ok || gate.refused || !synthesized.ok) {
      return {
        ok: false,
        reason: synthesized.ok ? gate.raw : synthesized.reason,
      };
    }

    const hex = synthesized.artifact.digest.replace(/^blake3:/, '');
    writeFileSync(
      join(this.prismsDir, `${hex}.json`),
      `${JSON.stringify(synthesized.artifact, null, 2)}\n`,
    );
    return { ok: true, artifact: synthesized.artifact };
  }

  async composeAppProposal(
    holoHost: VerdantHoloHost,
    params: {
      readonly agentPrismId: string;
      readonly maintainerPrismId: string;
      readonly link: string;
      readonly title: string;
      readonly summary: string;
      readonly citation: StudioCitation;
      readonly partDigests: readonly string[];
    },
  ): Promise<{ readonly ok: true; readonly proposal: StudioProposalRecord } | { readonly ok: false; readonly reason: string }> {
    const standing = await holoHost.verifyContributorStanding(
      params.agentPrismId,
      params.maintainerPrismId,
      params.link,
    );
    if (!standing.ok || standing.refused) {
      return { ok: false, reason: standing.raw };
    }

    let unverifiedCount = 0;
    const resolvedParts: GeneratedPrismArtifact[] = [];
    for (const d of params.partDigests) {
      const found = this.getPrismByDigest(d);
      if (!found || !found.probeVerdict.passed) {
        unverifiedCount++;
      } else {
        resolvedParts.push(found);
      }
    }

    const composeGate = await holoHost.verifyStudioCompose(params.partDigests.length, unverifiedCount);
    if (!composeGate.ok || composeGate.refused) {
      return { ok: false, reason: composeGate.raw };
    }

    const payload = {
      partDigests: params.partDigests,
      parts: resolvedParts.map((p) => ({
        digest: p.digest,
        mediaType: p.mediaType,
        name: p.name,
        visibility: p.visibility,
      })),
    };
    const digest = blake3Digest(canonicalJson(payload));
    const proposal: StudioProposalRecord = {
      id: `prop-app-${digest.slice(7, 15)}`,
      digest,
      kind: 'composition',
      title: params.title,
      summary: params.summary,
      proposer: params.agentPrismId,
      maintainer: params.maintainerPrismId,
      citation: params.citation,
      status: 'pending',
      checksPassed: true,
      payload,
      createdAt: new Date().toISOString(),
    };
    appendFileSync(this.proposalsPath, `${JSON.stringify(proposal)}\n`);
    return { ok: true, proposal };
  }

  async decideProposal(
    holoHost: VerdantHoloHost,
    params: {
      readonly proposalId: string;
      readonly viewerPrismId: string;
      readonly decision: 'grant' | 'reject';
      readonly note?: string;
      readonly signerIdentity?: PrismInstanceIdentity;
    },
  ): Promise<
    | {
        readonly ok: true;
        readonly proposal: StudioProposalRecord;
        readonly composition?: ComposedAppManifest;
        readonly admittedGenerator?: GeneratorSpec;
      }
    | { readonly ok: false; readonly reason: string }
  > {
    const proposals = this.listProposals();
    const target = proposals.find((p) => p.id === params.proposalId || p.digest === params.proposalId);
    if (!target) {
      return { ok: false, reason: `refused: unknown proposal "${params.proposalId}"` };
    }
    if (target.status !== 'pending') {
      return { ok: false, reason: `refused: proposal "${target.id}" already ${target.status}` };
    }

    const promoteGate = await holoHost.verifyStudioPromote({
      viewerPrismId: params.viewerPrismId,
      maintainerPrismId: target.maintainer,
      blake3Digest: target.digest,
      checksPassed: target.checksPassed,
    });
    if (!promoteGate.ok || promoteGate.refused) {
      return { ok: false, reason: promoteGate.raw };
    }

    if (params.decision === 'reject') {
      const rejected: StudioProposalRecord = {
        ...target,
        status: 'rejected',
        decidedAt: new Date().toISOString(),
        decidedBy: params.viewerPrismId,
        decisionNote: params.note ?? 'Declined by maintainer',
      };
      appendFileSync(this.proposalsPath, `${JSON.stringify(rejected)}\n`);
      return { ok: true, proposal: rejected };
    }

    // Grant!
    if (target.kind === 'generator') {
      const rawSpec = target.payload.spec as GeneratorSpec;
      const admittedSpec: GeneratorSpec = {
        ...rawSpec,
        admittedAt: new Date().toISOString(),
        admittedBy: params.viewerPrismId,
      };
      const existing = this.listGenerators().filter((g) => g.mediaType !== admittedSpec.mediaType);
      this.saveGenerators([...existing, admittedSpec]);
      const granted: StudioProposalRecord = {
        ...target,
        status: 'granted',
        decidedAt: new Date().toISOString(),
        decidedBy: params.viewerPrismId,
        decisionNote: params.note ?? 'Approved by maintainer',
      };
      appendFileSync(this.proposalsPath, `${JSON.stringify(granted)}\n`);
      return { ok: true, proposal: granted, admittedGenerator: admittedSpec };
    }

    // Grant composition: verify parts, shard STCH2_RS into .verdant/custody/, advance VE-85 KernelCatalog, emit VE-86 CatalogPin!
    const partDigests = (target.payload.partDigests as string[]) ?? [];
    const artifacts: GeneratedPrismArtifact[] = [];
    for (const d of partDigests) {
      const a = this.getPrismByDigest(d);
      if (!a || !a.probeVerdict.passed) {
        return { ok: false, reason: `refused: unverified composed part ${d}` };
      }
      artifacts.push(a);
    }

    const tokenArtifact = [...artifacts].reverse().find((a) => a.mediaType === 'design-tokens');
    const surfaceArtifact = [...artifacts].reverse().find((a) => a.mediaType === 'ui-surface');

    const prevComp = this.getComposition();
    const nextVersion = (prevComp?.version ?? 0) + 1;

    // Pack the composed release capsule & shard to 4-of-8 STCH2_RS under .verdant/custody/<kappa>/
    const capsuleJson = canonicalJson({
      schema: 'verdant-studio/composed-capsule/1',
      version: nextVersion,
      partDigests,
      artifacts: artifacts.map((a) => ({
        digest: a.digest,
        mediaType: a.mediaType,
        name: a.name,
        output: a.output,
      })),
    });
    const capsuleBytes = new TextEncoder().encode(capsuleJson);
    const shards = await shardStch2KofN(capsuleBytes, 4, 8);
    const kernelKappa = shards[0].manifestRootHex;

    // Advance keyless VE-85 KernelCatalog (`maintainer: "observer"`, linear PROV-O lineage)
    const kcState = this.getKernelCatalogState();
    const catalog = createKernelCatalog(kcState.lineage);
    const currentHead = catalog.head();
    const currentGenesis = catalog.genesis();
    const isGenesis = currentHead === null;

    const kernelGate = await holoHost.verifyKernelAdmission({
      signed: false,
      maintainer: 'observer',
      checksPassed: true,
      isGenesis,
      parentMatchesHead: true,
      verifierMatchesRequired: true,
    });
    if (!kernelGate.ok || kernelGate.refused) {
      return { ok: false, reason: kernelGate.raw };
    }

    const kernelRecord = createSelfVerifiedKernelRecord({
      kappa: kernelKappa,
      genesisKappa: isGenesis ? kernelKappa : currentGenesis!,
      parent: isGenesis ? null : currentHead,
      verifier: isGenesis ? kernelKappa : currentHead!,
      checks: [
        { name: 'verdant-studio-compose', kappa: kernelKappa, verdict: 'passed' },
        { name: 'verdant-ui-holo-gate', kappa: kernelKappa, verdict: 'passed' },
      ],
    });
    const admitted = catalog.admit(kernelRecord);
    if (!admitted.ok) {
      return { ok: false, reason: admitted.message };
    }

    // Write 4-of-8 STCH2_RS shards + pin.json to .verdant/custody/<kernelKappa>/
    const pkgCustodyDir = join(this.custodyDir, kernelKappa);
    mkdirSync(pkgCustodyDir, { recursive: true });
    const shardFiles: string[] = [];
    for (const s of shards) {
      const fname = `shard-${s.index}.stch`;
      writeFileSync(join(pkgCustodyDir, fname), s.rawBytes);
      shardFiles.push(fname);
    }
    const pinDoc: VerdantHistoryPinV2 = {
      spec: KERNEL_PIN_SPEC,
      name: 'stitch://verdant/verdant-ui',
      capsuleKappa: kernelKappa,
      capsuleByteLen: capsuleBytes.byteLength,
      dataShardsK: 4,
      totalShardsN: 8,
      shardFiles,
      kernel: kernelRecord,
    };
    writeFileSync(join(pkgCustodyDir, 'pin.json'), `${JSON.stringify(pinDoc, null, 2)}\n`);

    // Build & verify strict VE-86 `verdant/catalog-pin/1` (ZERO relay/mirror/URL fields!)
    const entryMap = new Map<string, { name: string; capsuleKappa: string; visibility: 'shared' | 'private' }>();
    for (const a of artifacts) {
      const slug = a.mediaType.replace(/[^a-z0-9-]/g, '-');
      const entryName = `stitch://verdant/verdant-ui/${slug}`;
      entryMap.set(entryName, {
        name: entryName,
        capsuleKappa: a.digest.replace(/^blake3:/, ''),
        visibility: a.visibility,
      });
    }
    const catalogPin = parseCatalogPin({
      spec: CATALOG_PIN_SPEC,
      name: 'stitch://verdant/verdant-ui/catalog',
      kernel: {
        name: 'stitch://verdant/verdant-ui',
        capsuleKappa: kernelKappa,
        visibility: 'shared',
      },
      entries: Array.from(entryMap.values()),
    });
    const checkedPin = await checkCatalogPin(catalogPin, kernelKappa, holoHost);

    const pinSignature =
      params.signerIdentity && params.signerIdentity.prismId === params.viewerPrismId
        ? await signHostedPin(params.signerIdentity, {
            name: 'stitch://verdant/verdant-ui',
            capsuleKappa: kernelKappa,
            headRef: 'refs/heads/main',
            headCommit: kernelKappa.slice(0, 40),
            parentKappa: currentHead,
          })
        : undefined;

    const composition: ComposedAppManifest = {
      schema: 'verdant-studio/composed-app/1',
      version: nextVersion,
      updatedAt: new Date().toISOString(),
      kernelKappa,
      catalogPin,
      catalogKappa: checkedPin.catalogKappa,
      ...(pinSignature ? { pinSignature } : {}),
      partDigests,
      designTokens: tokenArtifact
        ? {
            digest: tokenArtifact.digest,
            themeName: String(tokenArtifact.output.themeName ?? 'Verdant'),
            cssVars: (tokenArtifact.output.cssVars as Record<string, string>) ?? {},
            cssText: String(tokenArtifact.output.cssText ?? ''),
          }
        : prevComp?.designTokens ?? null,
      surface: surfaceArtifact
        ? {
            digest: surfaceArtifact.digest,
            title: String(surfaceArtifact.output.title ?? 'VerdantUI'),
            subtitle: String(surfaceArtifact.output.subtitle ?? ''),
            regions: (surfaceArtifact.output.regions as Array<Record<string, unknown>>) ?? [],
            actions: (surfaceArtifact.output.actions as string[]) ?? [],
          }
        : prevComp?.surface ?? null,
    };

    this.saveKernelCatalogState({
      schema: 'verdant/kernel-catalog/1',
      lineage: catalog.lineage(),
      records: [...kcState.records, kernelRecord],
    });
    writeFileSync(this.compositionPath, `${JSON.stringify(composition, null, 2)}\n`);
    writeFileSync(join(this.studioDir, 'catalog-pin.json'), `${JSON.stringify(catalogPin, null, 2)}\n`);

    const granted: StudioProposalRecord = {
      ...target,
      status: 'granted',
      decidedAt: new Date().toISOString(),
      decidedBy: params.viewerPrismId,
      decisionNote: params.note ?? 'Approved and promoted by maintainer',
    };
    appendFileSync(this.proposalsPath, `${JSON.stringify(granted)}\n`);
    return { ok: true, proposal: granted, composition };
  }

  snapshot() {
    const generators = this.listGenerators();
    const proposals = this.listProposals();
    const prisms = this.listPrisms();
    const composition = this.getComposition();
    const kernelCatalog = this.getKernelCatalogState();
    const coordination = this.listCoordination();
    const decisions = this.listDecisions();
    return {
      schema: 'verdant-studio/state/1',
      maintainerPrismId: this.maintainerPrismId,
      generators,
      proposals,
      pendingProposals: proposals.filter((p) => p.status === 'pending'),
      prismsCount: prisms.length,
      prisms: prisms.slice(-20),
      composition,
      kernelCatalog: {
        genesis: kernelCatalog.lineage[0] ?? null,
        head: kernelCatalog.lineage[kernelCatalog.lineage.length - 1] ?? null,
        depth: kernelCatalog.lineage.length,
      },
      coordination: coordination.slice(-30),
      decisions: decisions.slice(-20),
    };
  }
}
