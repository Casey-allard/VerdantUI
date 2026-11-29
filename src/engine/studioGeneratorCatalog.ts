/**
 * Declarative Verdant Studio MediaType Generator Catalog (`src/engine/studioGeneratorCatalog.ts`)
 *
 * Implements the self-extending MediaType generation engine for closed Verdant Studio API
 * operation (`DEC-023`, `VUI-STUDIO-API-01..04`):
 *   - Ships with the 8 built-in Verdant Studio MediaTypes (`text-app`, `ui-component`,
 *     `scene-3d`, `audio-synth`, `image-raster`, `video-stream`, `document-md`, `workflow-graph`).
 *   - Supports proposing, verifying, and admitting new MediaType generators (such as
 *     `design-tokens`, `ui-surface`, `media-organ`, `structured-data`) purely through the
 *     closed Studio API without hand-coded workspace programming.
 *   - Includes a zero-dependency pure-TypeScript BLAKE3-256 hasher (for genuine `blake3:`
 *     proposal & Prism digests), WCAG 2.2 AA contrast luminance probe, and `VUI-UX-JARGON-01`
 *     plain-language probe.
 */

// ---------------------------------------------------------------------------
// Zero-Dependency Cryptographic BLAKE3-256 (Single & Multi-Chunk Merkle)
// ---------------------------------------------------------------------------

const BLAKE3_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const BLAKE3_MSG_PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK_START = 1;
const CHUNK_END = 2;
const PARENT = 4;
const ROOT = 8;

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function g(state: Uint32Array, a: number, b: number, c: number, d: number, mx: number, my: number): void {
  state[a] = (state[a] + state[b] + mx) >>> 0;
  state[d] = rotr32(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotr32(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b] + my) >>> 0;
  state[d] = rotr32(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotr32(state[b] ^ state[c], 7);
}

function round(state: Uint32Array, m: Uint32Array): void {
  g(state, 0, 4, 8, 12, m[0], m[1]);
  g(state, 1, 5, 9, 13, m[2], m[3]);
  g(state, 2, 6, 10, 14, m[4], m[5]);
  g(state, 3, 7, 11, 15, m[6], m[7]);
  g(state, 0, 5, 10, 15, m[8], m[9]);
  g(state, 1, 6, 11, 12, m[10], m[11]);
  g(state, 2, 7, 8, 13, m[12], m[13]);
  g(state, 3, 4, 9, 14, m[14], m[15]);
}

function compress(
  cv: Uint32Array,
  blockWords: Uint32Array,
  counter: bigint,
  blockLen: number,
  flags: number,
): Uint32Array {
  const state = new Uint32Array([
    cv[0], cv[1], cv[2], cv[3], cv[4], cv[5], cv[6], cv[7],
    BLAKE3_IV[0], BLAKE3_IV[1], BLAKE3_IV[2], BLAKE3_IV[3],
    Number(counter & 0xffffffffn),
    Number((counter >> 32n) & 0xffffffffn),
    blockLen >>> 0,
    flags >>> 0,
  ]);
  const m = new Uint32Array(blockWords);
  const next = new Uint32Array(16);
  for (let r = 0; r < 7; r++) {
    round(state, m);
    if (r < 6) {
      for (let i = 0; i < 16; i++) next[i] = m[BLAKE3_MSG_PERM[i]];
      m.set(next);
    }
  }
  for (let i = 0; i < 8; i++) {
    state[i] = (state[i] ^ state[i + 8]) >>> 0;
    state[i + 8] = (state[i + 8] ^ cv[i]) >>> 0;
  }
  return state;
}

function bytesToWords(block: Uint8Array): Uint32Array {
  const words = new Uint32Array(16);
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  for (let i = 0; i < 16; i++) {
    words[i] = view.getUint32(i * 4, true);
  }
  return words;
}

export function blake3Hex(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const cvStack: Uint32Array[] = [];
  let chunkCounter = 0n;

  const parentCv = (left: Uint32Array, right: Uint32Array): Uint32Array => {
    const words = new Uint32Array(16);
    words.set(left, 0);
    words.set(right, 8);
    return compress(BLAKE3_IV, words, 0n, 64, PARENT).subarray(0, 8);
  };

  let offset = 0;
  let lastChunkCv: Uint32Array = new Uint32Array(BLAKE3_IV);
  let lastBlockWords: Uint32Array = new Uint32Array(16);
  let lastBlockLen = 0;
  let lastFlags = CHUNK_START | CHUNK_END;

  const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / 1024));
  for (let c = 0; c < totalChunks; c++) {
    const chunkEnd = Math.min(offset + 1024, bytes.byteLength);
    const chunk = bytes.subarray(offset, chunkEnd);
    offset = chunkEnd;
    let cv = new Uint32Array(BLAKE3_IV);
    const numBlocks = Math.max(1, Math.ceil(chunk.byteLength / 64));
    for (let b = 0; b < numBlocks; b++) {
      const start = b * 64;
      const end = Math.min(start + 64, chunk.byteLength);
      const padded = new Uint8Array(64);
      padded.set(chunk.subarray(start, end));
      const words = bytesToWords(padded);
      let flags = 0;
      if (b === 0) flags |= CHUNK_START;
      if (b === numBlocks - 1) flags |= CHUNK_END;
      if (c === totalChunks - 1 && b === numBlocks - 1) {
        lastChunkCv = cv;
        lastBlockWords = words;
        lastBlockLen = end - start;
        lastFlags = flags;
      } else {
        cv = new Uint32Array(compress(cv, words, chunkCounter, end - start, flags).subarray(0, 8));
      }
    }
    if (c < totalChunks - 1) {
      let newCv = cv;
      let total = chunkCounter + 1n;
      while ((total & 1n) === 0n) {
        const left = cvStack.pop()!;
        newCv = new Uint32Array(parentCv(left, newCv));
        total >>= 1n;
      }
      cvStack.push(newCv);
      chunkCounter += 1n;
    }
  }

  let outWords: Uint32Array;
  if (cvStack.length === 0) {
    outWords = compress(lastChunkCv, lastBlockWords, chunkCounter, lastBlockLen, lastFlags | ROOT).subarray(0, 8);
  } else {
    let right = new Uint32Array(
      compress(lastChunkCv, lastBlockWords, chunkCounter, lastBlockLen, lastFlags).subarray(0, 8),
    );
    while (cvStack.length > 1) {
      const left = cvStack.pop()!;
      right = new Uint32Array(parentCv(left, right));
    }
    const left = cvStack.pop()!;
    const words = new Uint32Array(16);
    words.set(left, 0);
    words.set(right, 8);
    outWords = compress(BLAKE3_IV, words, 0n, 64, PARENT | ROOT).subarray(0, 8);
  }

  const outBytes = new Uint8Array(32);
  const view = new DataView(outBytes.buffer);
  for (let i = 0; i < 8; i++) view.setUint32(i * 4, outWords[i], true);
  return Array.from(outBytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function blake3Digest(input: Uint8Array | string): string {
  return `blake3:${blake3Hex(input)}`;
}

// ---------------------------------------------------------------------------
// Declarative Generator Schema, Probes, and Built-In MediaTypes
// ---------------------------------------------------------------------------

export interface StudioCitation {
  readonly kind: 'req' | 'std' | 'der';
  readonly ref: string;
}

export interface GeneratorProbeSpec {
  readonly requireNonEmptyFields?: readonly string[];
  readonly wcagContrastMin?: number;
  readonly forbidJargon?: boolean;
  readonly requireLandmarks?: readonly string[];
}

export interface GeneratorPropertySchema {
  readonly type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  readonly description?: string;
  readonly pattern?: string;
  readonly enum?: readonly string[];
}

export interface GeneratorJsonSchema {
  readonly type: 'object';
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, GeneratorPropertySchema>>;
}

export type GeneratorTemplateKind =
  | 'text-app'
  | 'ui-component'
  | 'scene-3d'
  | 'audio-synth'
  | 'image-raster'
  | 'video-stream'
  | 'document-md'
  | 'workflow-graph'
  | 'design-tokens'
  | 'ui-surface'
  | 'media-organ'
  | 'structured-data'
  | 'declarative-json';

export interface GeneratorSpec {
  readonly mediaType: string;
  readonly version: string;
  readonly title: string;
  readonly description: string;
  readonly builtIn: boolean;
  readonly citation: StudioCitation;
  readonly templateKind: GeneratorTemplateKind;
  readonly inputSchema: GeneratorJsonSchema;
  readonly outputSchema: GeneratorJsonSchema;
  readonly probeSpec: GeneratorProbeSpec;
  readonly admittedAt: string;
  readonly admittedBy: string;
}

export interface GeneratedPrismArtifact {
  readonly schema: 'verdant-studio/prism-artifact/1';
  readonly digest: string;
  readonly mediaType: string;
  readonly generatorVersion: string;
  readonly name: string;
  readonly visibility: 'shared' | 'private';
  readonly citation: StudioCitation;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly output: Readonly<Record<string, unknown>>;
  readonly probeVerdict: ProbeResult;
  readonly generatedAt: string;
}

export interface ProbeResult {
  readonly passed: boolean;
  readonly checks: ReadonlyArray<{
    readonly name: string;
    readonly passed: boolean;
    readonly detail: string;
  }>;
}

const FORBIDDEN_JARGON_RE =
  /\b(Observer|OpenTelemetry|OTel|LexLean|Holon|FK-07|WASM|OPFS|GGUF|vTensor|PROV-O|SIMD|SharedArrayBuffer|STCH2_RS|REQ-D\d+)\b/i;

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function wcagContrastRatio(fgHex: string, bgHex: string): number | null {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  if (!fg || !bg) return null;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function validateJsonSchema(
  schema: GeneratorJsonSchema,
  value: unknown,
): { readonly ok: boolean; readonly errors: readonly string[] } {
  const errors: string[] = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, errors: ['expected JSON object'] };
  }
  const rec = value as Record<string, unknown>;
  for (const key of schema.required) {
    if (rec[key] === undefined || rec[key] === null || rec[key] === '') {
      errors.push(`missing required field "${key}"`);
    }
  }
  for (const [key, prop] of Object.entries(schema.properties)) {
    const v = rec[key];
    if (v === undefined) continue;
    const actualType = Array.isArray(v) ? 'array' : typeof v;
    if (actualType !== prop.type) {
      errors.push(`field "${key}" expected ${prop.type}, got ${actualType}`);
      continue;
    }
    if (prop.type === 'string' && typeof v === 'string') {
      if (prop.pattern && !new RegExp(prop.pattern).test(v)) {
        errors.push(`field "${key}" failed pattern ${prop.pattern}`);
      }
      if (prop.enum && !prop.enum.includes(v)) {
        errors.push(`field "${key}" must be one of [${prop.enum.join(', ')}]`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
  return out;
}

export function runGeneratorProbe(
  spec: GeneratorSpec,
  output: Readonly<Record<string, unknown>>,
): ProbeResult {
  const checks: Array<{ name: string; passed: boolean; detail: string }> = [];

  // 1. Output schema check
  const schemaCheck = validateJsonSchema(spec.outputSchema, output);
  checks.push({
    name: 'output-schema',
    passed: schemaCheck.ok,
    detail: schemaCheck.ok ? 'matches declared outputSchema' : schemaCheck.errors.join('; '),
  });

  // 2. Non-empty fields check
  if (spec.probeSpec.requireNonEmptyFields && spec.probeSpec.requireNonEmptyFields.length > 0) {
    const missing = spec.probeSpec.requireNonEmptyFields.filter((f) => {
      const v = output[f];
      return v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
    });
    checks.push({
      name: 'non-empty-fields',
      passed: missing.length === 0,
      detail: missing.length === 0 ? 'all required output fields populated' : `empty fields: ${missing.join(', ')}`,
    });
  }

  // 3. WCAG 2.2 AA contrast probe (for design-tokens / themed artifacts)
  if (typeof spec.probeSpec.wcagContrastMin === 'number') {
    const tokens = (output.cssVars ?? output.tokens ?? output) as Record<string, unknown>;
    const fg = String(tokens['--color-text'] ?? tokens.foreground ?? tokens.text ?? '');
    const bg = String(tokens['--color-bg'] ?? tokens.background ?? tokens.surface ?? '');
    const ratio = wcagContrastRatio(fg, bg);
    const passed = ratio !== null && ratio >= spec.probeSpec.wcagContrastMin;
    checks.push({
      name: 'wcag-2.2-aa-contrast',
      passed,
      detail:
        ratio !== null
          ? `contrast ${ratio.toFixed(2)}:1 (min ${spec.probeSpec.wcagContrastMin}:1) for ${fg} on ${bg}`
          : `invalid or missing hex colors fg="${fg}" bg="${bg}"`,
    });
  }

  // 4. Plain-language VUI-UX-JARGON-01 probe
  if (spec.probeSpec.forbidJargon) {
    const strings = collectStrings(output);
    const hit = strings.find((s) => FORBIDDEN_JARGON_RE.test(s));
    checks.push({
      name: 'vui-ux-jargon-01',
      passed: !hit,
      detail: hit ? `forbidden internal term found in "${hit.slice(0, 60)}"` : 'zero internal jargon exposed',
    });
  }

  // 5. Semantic landmark probe (for ui-surface)
  if (spec.probeSpec.requireLandmarks && spec.probeSpec.requireLandmarks.length > 0) {
    const regions = Array.isArray(output.regions)
      ? (output.regions as Array<Record<string, unknown>>).map((r) => String(r.landmark ?? r.role ?? ''))
      : [];
    const missing = spec.probeSpec.requireLandmarks.filter((lm) => !regions.includes(lm));
    checks.push({
      name: 'wcag-landmarks',
      passed: missing.length === 0,
      detail: missing.length === 0 ? `landmarks present: ${regions.join(', ')}` : `missing landmarks: ${missing.join(', ')}`,
    });
  }

  return {
    passed: checks.every((c) => c.passed),
    checks,
  };
}

/** Deterministic canonical MediaType synthesizer (zero external network or codegen). */
export function synthesizeMediaOutput(
  spec: GeneratorSpec,
  inputs: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  switch (spec.templateKind) {
    case 'design-tokens': {
      const bg = String(inputs.background ?? '#f7f4ee');
      const surface = String(inputs.surface ?? '#ffffff');
      const fg = String(inputs.foreground ?? '#1b1d1a');
      const accent = String(inputs.accent ?? '#2f6f4e');
      const fontFamily = String(inputs.fontFamily ?? 'system-ui, -apple-system, sans-serif');
      const radius = String(inputs.radius ?? '12px');
      const cssVars: Record<string, string> = {
        '--color-bg': bg,
        '--color-surface': surface,
        '--color-text': fg,
        '--color-accent': accent,
        '--font-sans': fontFamily,
        '--radius-card': radius,
      };
      const cssText = `:root {\n${Object.entries(cssVars)
        .map(([k, v]) => `  ${k}: ${v};`)
        .join('\n')}\n}\n`;
      return {
        themeName: String(inputs.themeName ?? 'Verdant Paper'),
        cssVars,
        cssText,
      };
    }
    case 'ui-surface': {
      const title = String(inputs.title ?? 'VerdantUI');
      const subtitle = String(inputs.subtitle ?? 'Calm personal workspace');
      const rawRegions = Array.isArray(inputs.regions)
        ? (inputs.regions as Array<Record<string, unknown>>)
        : [
            { id: 'navigation', landmark: 'navigation', label: 'Spaces' },
            { id: 'workspace', landmark: 'main', label: title },
          ];
      return {
        title,
        subtitle,
        regions: rawRegions,
        actions: Array.isArray(inputs.actions) ? inputs.actions : ['Create', 'Share', 'Approve'],
      };
    }
    case 'media-organ': {
      return {
        organName: String(inputs.organName ?? 'media-organ'),
        capabilities: Array.isArray(inputs.capabilities) ? inputs.capabilities : ['preview'],
        mimeTypes: Array.isArray(inputs.mimeTypes) ? inputs.mimeTypes : ['text/plain'],
      };
    }
    case 'structured-data': {
      return {
        datasetName: String(inputs.datasetName ?? 'dataset'),
        records: Array.isArray(inputs.records) ? inputs.records : [],
      };
    }
    case 'document-md': {
      const title = String(inputs.title ?? 'Untitled');
      const body = String(inputs.body ?? '');
      return { title, markdown: `# ${title}\n\n${body}\n` };
    }
    default: {
      return {
        mediaType: spec.mediaType,
        summary: String(inputs.title ?? inputs.name ?? spec.title),
        payload: inputs,
      };
    }
  }
}

export const BUILTIN_STUDIO_GENERATORS: readonly GeneratorSpec[] = [
  {
    mediaType: 'text-app',
    version: '1.0.0',
    title: 'Text Application',
    description: 'Verified LexLean text-application Prism guest.',
    builtIn: true,
    citation: { kind: 'std', ref: 'PRISM-CODE' },
    templateKind: 'text-app',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, summary: { type: 'string' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'ui-component',
    version: '1.0.0',
    title: 'UI Component',
    description: 'Reusable plain-language interactive component Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-STUDIO' },
    templateKind: 'ui-component',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, label: { type: 'string' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'], forbidJargon: true },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'scene-3d',
    version: '1.0.0',
    title: '3D Scene',
    description: 'Declarative 3D spatial scene Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-ENGINE' },
    templateKind: 'scene-3d',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, palette: { type: 'string' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'audio-synth',
    version: '1.0.0',
    title: 'Audio Synthesis',
    description: 'Procedural WebAudio soundscape and voice Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-STUDIO' },
    templateKind: 'audio-synth',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, tempoBpm: { type: 'number' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'image-raster',
    version: '1.0.0',
    title: 'Raster Image',
    description: 'Generated visual artwork and illustration Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-STUDIO' },
    templateKind: 'image-raster',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, altText: { type: 'string' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'video-stream',
    version: '1.0.0',
    title: 'Video Stream',
    description: 'Procedural animation and video sequence Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-STUDIO' },
    templateKind: 'video-stream',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, durationSec: { type: 'number' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'document-md',
    version: '1.0.0',
    title: 'Markdown Document',
    description: 'Structured narrative document Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-STUDIO' },
    templateKind: 'document-md',
    inputSchema: {
      type: 'object',
      required: ['title', 'body'],
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
    outputSchema: {
      type: 'object',
      required: ['title', 'markdown'],
      properties: { title: { type: 'string' }, markdown: { type: 'string' } },
    },
    probeSpec: { requireNonEmptyFields: ['title', 'markdown'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
  {
    mediaType: 'workflow-graph',
    version: '1.0.0',
    title: 'Workflow Graph',
    description: 'Declarative multi-step coordination workflow Prism.',
    builtIn: true,
    citation: { kind: 'std', ref: 'VERDANT-STUDIO' },
    templateKind: 'workflow-graph',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' }, steps: { type: 'array' } },
    },
    outputSchema: {
      type: 'object',
      required: ['mediaType', 'summary'],
      properties: { mediaType: { type: 'string' }, summary: { type: 'string' }, payload: { type: 'object' } },
    },
    probeSpec: { requireNonEmptyFields: ['summary'] },
    admittedAt: '2026-11-28T00:00:00Z',
    admittedBy: 'observer',
  },
];

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  // RFC 8785 (JCS) UTF-16 code-unit order — locale-independent across all hosts
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function generatePrismFromSpec(params: {
  readonly spec: GeneratorSpec;
  readonly name: string;
  readonly visibility: 'shared' | 'private';
  readonly citation: StudioCitation;
  readonly inputs: Readonly<Record<string, unknown>>;
}): { readonly ok: true; readonly artifact: GeneratedPrismArtifact } | { readonly ok: false; readonly reason: string; readonly probeVerdict?: ProbeResult } {
  const inputCheck = validateJsonSchema(params.spec.inputSchema, params.inputs);
  if (!inputCheck.ok) {
    return {
      ok: false,
      reason: `refused: inputs failed ${params.spec.mediaType} schema (${inputCheck.errors.join('; ')})`,
    };
  }
  const output = synthesizeMediaOutput(params.spec, params.inputs);
  const probeVerdict = runGeneratorProbe(params.spec, output);
  if (!probeVerdict.passed) {
    const failed = probeVerdict.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`);
    return {
      ok: false,
      reason: `refused: generation probe failed (${failed.join('; ')})`,
      probeVerdict,
    };
  }
  const bodyForHash = {
    schema: 'verdant-studio/prism-artifact/1',
    mediaType: params.spec.mediaType,
    generatorVersion: params.spec.version,
    name: params.name,
    visibility: params.visibility,
    citation: params.citation,
    inputs: params.inputs,
    output,
  };
  const digest = blake3Digest(canonicalJson(bodyForHash));
  return {
    ok: true,
    artifact: {
      schema: 'verdant-studio/prism-artifact/1',
      digest,
      mediaType: params.spec.mediaType,
      generatorVersion: params.spec.version,
      name: params.name,
      visibility: params.visibility,
      citation: params.citation,
      inputs: params.inputs,
      output,
      probeVerdict,
      generatedAt: new Date().toISOString(),
    },
  };
}
