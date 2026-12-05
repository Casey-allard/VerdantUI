/**
 * Builds the self-contained MCP runtime (`mcp/verdant-mcp.mjs`) and the fixed host shim
 * (`mcp/verdant-mcp-shim.mjs`) into a Pages dist, and records both by sha256 in
 * `live-bundle.json` (`mcp`). The runtime's sha256 is part of the release digest the owner
 * signs, so hosts run it only when the owner granted exactly those bytes.
 *
 * Usage: tsx scripts/build-mcp-bundle.ts dist
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { isEntryModule } from './entry-module';
import { reemitFrameCar } from './assemble-pages';
import { MCP_BUNDLE_PATH } from './verdant-mcp-release';

export const MCP_SHIM_PATH = 'mcp/verdant-mcp-shim.mjs';

const REQUIRE_BANNER = "import{createRequire as __vcr}from'node:module';const require=__vcr(import.meta.url);";

async function bundle(entry: string, outfile: string): Promise<{ sha256: string; bytes: number }> {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    // Keep dependency path comments stable in linked issuer and release workspaces.
    preserveSymlinks: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    legalComments: 'none',
    banner: { js: REQUIRE_BANNER },
    logLevel: 'warning',
  });
  const bytes = readFileSync(outfile);
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength };
}

export const ROOM_CHAT_LAUNCHER_PATH = 'mcp/verdant-room-chat-launcher.mjs';

export async function buildRoomChatLauncher(cwd: string, distDir: string) {
  return bundle(join(cwd, 'scripts/verdant-room-chat-launcher.ts'), join(distDir, ROOM_CHAT_LAUNCHER_PATH));
}

export async function buildMcpBundle(cwd: string, distDir: string) {
  mkdirSync(join(distDir, 'mcp'), { recursive: true });
  const runtime = await bundle(join(cwd, 'scripts/verdant-mcp-server.ts'), join(distDir, MCP_BUNDLE_PATH));
  const shim = await bundle(join(cwd, 'scripts/verdant-mcp-shim.ts'), join(distDir, MCP_SHIM_PATH));
  const roomChatLauncher = await buildRoomChatLauncher(cwd, distDir);
  const lbPath = join(distDir, 'live-bundle.json');
  const lb = JSON.parse(readFileSync(lbPath, 'utf8')) as Record<string, unknown>;
  lb.mcp = {
    path: `./${MCP_BUNDLE_PATH}`,
    sha256: runtime.sha256,
    bytes: runtime.bytes,
    shimPath: `./${MCP_SHIM_PATH}`,
    shimSha256: shim.sha256,
    roomChatLauncherPath: `./${ROOM_CHAT_LAUNCHER_PATH}`,
    roomChatLauncherSha256: roomChatLauncher.sha256,
  };
  writeFileSync(lbPath, `${JSON.stringify(lb, null, 2)}\n`);
  // The frame CAR carries live-bundle.json: rebuild it from the finalized manifest so the archived
  // and served manifests are the same bytes (Codex evt-31e0360d0707).
  if (existsSync(join(distDir, 'verdant-frame-cid.json'))) await reemitFrameCar(distDir);
  return { runtime, shim, roomChatLauncher };
}

if (isEntryModule(import.meta.url, 'build-mcp-bundle')) {
  const cwd = process.cwd();
  const dist = resolve(cwd, process.argv[2] ?? 'dist');
  buildMcpBundle(cwd, dist)
    .then(({ runtime, shim }) =>
      console.log(
        `build-mcp-bundle: runtime ${runtime.bytes} B sha256 ${runtime.sha256.slice(0, 16)}… · shim ${shim.bytes} B`,
      ),
    )
    .catch((err) => {
      console.error(`build-mcp-bundle: FAILED — ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
