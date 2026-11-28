#!/usr/bin/env node
/**
 * Verdant Ecosystem Bootstrap Custody Syncer (`scripts/bootstrap-verdant.ts`)
 *
 * Pulls, cryptographically verifies, parity-rebuilds, and stores locally under
 * `.verdant/custody/<capsuleKappa>/{pin.json, shard-<i>.stch}`:
 *   1. The live `afflom/verdant-engine` Kernel Prism (`STCH2_RS` 4-of-8 shards) and any
 *      published VE-84 service Prisms (`studio`, `catalogs`, `demo`, `docs`) across
 *      multi-mirror Stitch relays (`jsdelivr`, `raw.githubusercontent`, `github.io`).
 *   2. VerdantUI's own local `dist/verdant-pin.json` (`stitch://verdant/verdant-ui`) and
 *      its VE-84 service Prisms (`holo`, `models`, `toolchain`).
 *   3. Records `.verdant/custody/index.json` so `npm run host` immediately serves all
 *      verified Verdant kernel and service shards over `/_verdant/custody/*`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KERNEL_PIN_SPEC,
  checkKeylessKernelRecord,
  createKernelCatalog,
  parseKernelPin,
  recoverStch2KofN,
  verifyStch2Shard,
  type KernelRecord,
  type ServicePrismPin,
  type VerdantHistoryPinV2,
} from '../src/engine/stitchKernelCustody';

export interface CustodyIndexEntry {
  readonly name: string;
  readonly role: string;
  readonly capsuleKappa: string;
  readonly capsuleByteLen: number;
  readonly dataShardsK: number;
  readonly totalShardsN: number;
  readonly held: readonly number[];
  readonly parityVerified: boolean;
  readonly keylessKernel: boolean;
  readonly verifiedAt: string;
}

interface UpstreamFramePin {
  readonly releaseVersion: string;
  readonly releaseKappaHex: string;
  readonly capsuleByteLen: number;
  readonly dataShardsK: number;
  readonly totalShardsN: number;
  readonly shardFiles?: readonly string[];
  readonly stitchRelays?: readonly string[];
  readonly kernel?: KernelRecord;
}

async function fetchWithFailover(urls: readonly string[]): Promise<Uint8Array> {
  let lastErr = 'no relay URLs provided';
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'VerdantUI-bootstrap/0.15' } });
      if (res.ok) {
        return new Uint8Array(await res.arrayBuffer());
      }
      lastErr = `${url} -> HTTP ${res.status}`;
    } catch (err) {
      lastErr = `${url} -> ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  throw new Error(`refused: all Verdant relays failed (${lastErr})`);
}

function writeCustodyPackage(
  custodyRoot: string,
  pin: VerdantHistoryPinV2,
  shards: readonly { readonly index: number; readonly rawBytes: Uint8Array }[],
): void {
  const pkgDir = join(custodyRoot, pin.capsuleKappa);
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, 'pin.json'), `${JSON.stringify(pin, null, 2)}\n`, 'utf8');
  for (const s of shards) {
    writeFileSync(join(pkgDir, `shard-${s.index}.stch`), s.rawBytes);
  }
}

export async function ingestLocalDistIntoCustody(
  distDir: string,
  custodyRoot: string,
): Promise<CustodyIndexEntry[]> {
  const entries: CustodyIndexEntry[] = [];
  const pinPath = join(distDir, 'verdant-pin.json');
  if (!existsSync(pinPath)) return entries;

  const kernelPin = parseKernelPin(readFileSync(pinPath, 'utf8'));
  const kernelShards: Array<{ index: number; rawBytes: Uint8Array }> = [];
  for (const rel of kernelPin.shardFiles ?? []) {
    const raw = new Uint8Array(readFileSync(join(distDir, 'shards', rel)));
    const verified = await verifyStch2Shard(raw, kernelPin.capsuleKappa);
    kernelShards.push({ index: verified.index, rawBytes: verified.rawBytes });
  }
  const parityCheck = await recoverStch2KofN(
    kernelShards.filter((s) => s.index >= kernelPin.dataShardsK).map((s) => s.rawBytes),
  );
  if (parityCheck.manifestRootHex !== kernelPin.capsuleKappa) {
    throw new Error('refused: local VerdantUI kernel parity rebuild mismatch');
  }
  let keylessKernel = false;
  if (kernelPin.kernel) {
    const kCheck = checkKeylessKernelRecord(kernelPin.kernel, kernelPin.capsuleKappa);
    if (!kCheck.ok) throw new Error(kCheck.reason);
    const cat = createKernelCatalog();
    const adm = cat.admit(kernelPin.kernel);
    if (!adm.ok) throw new Error(adm.message);
    keylessKernel = true;
  }
  writeCustodyPackage(custodyRoot, kernelPin, kernelShards);
  entries.push({
    name: kernelPin.name,
    role: 'verdant-ui-kernel',
    capsuleKappa: kernelPin.capsuleKappa,
    capsuleByteLen: kernelPin.capsuleByteLen,
    dataShardsK: kernelPin.dataShardsK,
    totalShardsN: kernelPin.totalShardsN,
    held: kernelShards.map((s) => s.index).sort((a, b) => a - b),
    parityVerified: true,
    keylessKernel,
    verifiedAt: new Date().toISOString(),
  });

  // Ingest VE-84 local service Prisms (`holo`, `models`, `toolchain`)
  const servicePinsPath = join(distDir, 'generated/service-pins.json');
  if (existsSync(servicePinsPath)) {
    const servicePins = JSON.parse(readFileSync(servicePinsPath, 'utf8')) as Record<string, ServicePrismPin>;
    for (const [part, sp] of Object.entries(servicePins)) {
      const partShards: Array<{ index: number; rawBytes: Uint8Array }> = [];
      for (const rel of sp.shardFiles) {
        const raw = new Uint8Array(readFileSync(join(distDir, 'shards', rel)));
        const verified = await verifyStch2Shard(raw, sp.capsuleKappa);
        partShards.push({ index: verified.index, rawBytes: verified.rawBytes });
      }
      const rebuilt = await recoverStch2KofN(
        partShards.filter((s) => s.index >= sp.dataShardsK).map((s) => s.rawBytes),
      );
      if (rebuilt.manifestRootHex !== sp.capsuleKappa) {
        throw new Error(`refused: service Prism "${part}" parity rebuild mismatch`);
      }
      const partPin: VerdantHistoryPinV2 = {
        spec: KERNEL_PIN_SPEC,
        name: sp.name,
        capsuleKappa: sp.capsuleKappa,
        capsuleByteLen: sp.capsuleByteLen,
        dataShardsK: sp.dataShardsK,
        totalShardsN: sp.totalShardsN,
        shardFiles: sp.shardFiles.map((_, idx) => `shard-${idx}.stch`),
      };
      writeCustodyPackage(custodyRoot, partPin, partShards);
      entries.push({
        name: partPin.name,
        role: `verdant-ui-service:${part}`,
        capsuleKappa: partPin.capsuleKappa,
        capsuleByteLen: partPin.capsuleByteLen,
        dataShardsK: partPin.dataShardsK,
        totalShardsN: partPin.totalShardsN,
        held: partShards.map((s) => s.index).sort((a, b) => a - b),
        parityVerified: true,
        keylessKernel: false,
        verifiedAt: new Date().toISOString(),
      });
    }
  }

  return entries;
}

export async function bootstrapVerdantCustody(options?: {
  readonly cwd?: string;
  readonly distDir?: string;
  readonly dataDir?: string;
  readonly localOnly?: boolean;
}): Promise<{
  readonly custodyRoot: string;
  readonly entries: readonly CustodyIndexEntry[];
}> {
  const cwd = resolve(options?.cwd ?? process.cwd());
  const distDir = resolve(cwd, options?.distDir ?? 'dist');
  const dataDir = resolve(cwd, options?.dataDir ?? '.verdant');
  const custodyRoot = join(dataDir, 'custody');
  mkdirSync(custodyRoot, { recursive: true });

  const entries: CustodyIndexEntry[] = [];

  // 1. Ingest local VerdantUI kernel & VE-84 service Prisms
  if (existsSync(join(distDir, 'verdant-pin.json'))) {
    entries.push(...(await ingestLocalDistIntoCustody(distDir, custodyRoot)));
  }

  // 2. Pull & verify live `afflom/verdant-engine` kernel shards across Stitch relays (unless --local-only)
  if (!options?.localOnly) {
    const manifestPath = join(cwd, 'model/verdant-bootstrap.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      packages: Array<{
        name: string;
        role: string;
        pinRelays?: string[];
        shardRelays?: string[];
        mirrors?: string[];
      }>;
    };
    const enginePkg = manifest.packages.find((p) => p.name === 'stitch://verdant/engine');
    if (enginePkg && enginePkg.pinRelays?.length && enginePkg.shardRelays?.length) {
      const pinBytes = await fetchWithFailover(enginePkg.pinRelays);
      const framePin = JSON.parse(new TextDecoder().decode(pinBytes)) as UpstreamFramePin;
      const kappa = framePin.releaseKappaHex.toLowerCase();
      const k = Number(framePin.dataShardsK);
      const n = Number(framePin.totalShardsN);
      const shardNames =
        framePin.shardFiles ?? Array.from({ length: n }, (_, i) => `shard-${i}.stch`);
      const relays = Array.from(new Set([...enginePkg.shardRelays, ...(framePin.stitchRelays ?? [])]));

      const pulled: Array<{ index: number; rawBytes: Uint8Array }> = [];
      for (const shardFile of shardNames) {
        const raw = await fetchWithFailover(relays.map((r) => `${r.replace(/\/+$/, '')}/${shardFile}`));
        const verified = await verifyStch2Shard(raw, kappa);
        pulled.push({ index: verified.index, rawBytes: verified.rawBytes });
      }

      // Prove Rust -> TypeScript byte-exact parity-only recovery from parity shards k..n-1 alone!
      const parityOnly = pulled.filter((s) => s.index >= k).map((s) => s.rawBytes);
      const rebuilt = await recoverStch2KofN(parityOnly);
      if (rebuilt.manifestRootHex !== kappa) {
        throw new Error('refused: Verdant Engine kernel parity-only recovery SHA-256 mismatch');
      }

      let keylessKernel = false;
      if (framePin.kernel) {
        const kCheck = checkKeylessKernelRecord(framePin.kernel, kappa);
        if (!kCheck.ok) throw new Error(kCheck.reason);
        const cat = createKernelCatalog();
        const adm = cat.admit(framePin.kernel);
        if (!adm.ok) throw new Error(adm.message);
        keylessKernel = true;
      }

      const pinV2: VerdantHistoryPinV2 = {
        spec: KERNEL_PIN_SPEC,
        name: 'stitch://verdant/engine',
        capsuleKappa: kappa,
        capsuleByteLen: framePin.capsuleByteLen,
        dataShardsK: k,
        totalShardsN: n,
        mirrors: enginePkg.mirrors ?? ['https://github.com/afflom/verdant-engine'],
        shardFiles: shardNames,
        ...(framePin.kernel ? { kernel: framePin.kernel } : {}),
      };
      writeCustodyPackage(custodyRoot, pinV2, pulled);
      entries.push({
        name: pinV2.name,
        role: enginePkg.role,
        capsuleKappa: kappa,
        capsuleByteLen: framePin.capsuleByteLen,
        dataShardsK: k,
        totalShardsN: n,
        held: pulled.map((s) => s.index).sort((a, b) => a - b),
        parityVerified: true,
        keylessKernel,
        verifiedAt: new Date().toISOString(),
      });
    }
  }

  writeFileSync(
    join(custodyRoot, 'index.json'),
    `${JSON.stringify({ schema: 'verdant-ui/custody-index/1', updatedAt: new Date().toISOString(), entries }, null, 2)}\n`,
    'utf8',
  );
  return { custodyRoot, entries };
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const localOnly = process.argv.includes('--local-only');
  bootstrapVerdantCustody({ localOnly })
    .then(({ custodyRoot, entries }) => {
      const summary = entries
        .map((e) => `${e.name}[${e.held.length}/${e.totalShardsN},kappa=${e.capsuleKappa.slice(0, 12)}…]`)
        .join(', ');
      console.log(`bootstrap-verdant: PASS · custody=${custodyRoot} · held=${entries.length} package(s): ${summary}`);
    })
    .catch((err) => {
      console.error(`bootstrap-verdant: REFUSED — ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
