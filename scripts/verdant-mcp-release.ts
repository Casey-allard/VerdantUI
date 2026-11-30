/**
 * Release identity for VerdantUI and its MCP runtime bundle.
 *
 * A release is named by `verdantui-v<version>@<commit>+mcp.sha256-<hex>`: the owner's signed
 * grant over that digest (verdant/thread-event/1, kind approval, decision grant) authorizes the
 * web release AND the exact MCP runtime bytes. Any MCP host can therefore take a runtime from
 * any source (a peer, a mirror) and run it only if the owner's pinned key signed its sha256.
 */
import { blake3 as studioBlake3, jcs as studioJcs } from '../src/generated/studio/history-envelope.mjs';

export interface OwnerKey {
  /** The release steward role this key serves; never a person's Prism ID. */
  readonly role?: string;
  readonly prismId?: string;
  readonly publicKeyXY: readonly [string, string];
}

export interface GrantEvent {
  readonly schema: 'verdant/thread-event/1';
  readonly threadId: string;
  readonly kind: string;
  readonly at: string;
  readonly senderPrismId: string;
  readonly senderKind: string;
  readonly mlsEpoch: number;
  readonly body: string;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly digest: string;
  readonly signatureHex: string;
  readonly publicKeyJwk: { readonly x?: string; readonly y?: string };
}

export const MCP_BUNDLE_PATH = 'mcp/verdant-mcp.mjs';
export const MCP_GRANT_PATH = 'mcp/release-grant.json';

export function uiReleaseDigestOf(version: string, commit: string, mcpSha256?: string | null): string {
  return `verdantui-v${version}@${commit}${mcpSha256 ? `+mcp.sha256-${mcpSha256}` : ''}`;
}

export function parseReleaseDigest(
  digest: string,
): { readonly version: string; readonly commit: string; readonly mcpSha256: string | null } | null {
  const m = /^verdantui-v([0-9A-Za-z.+-]+?)@([0-9a-f]{40})(?:\+mcp\.sha256-([0-9a-f]{64}))?$/.exec(digest);
  return m ? { version: m[1], commit: m[2], mcpSha256: m[3] ?? null } : null;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

const te = new TextEncoder();

/**
 * Verifies a grant: its BLAKE3 digest and deterministic id (Studio JCS, RFC 8785), the P-256
 * signature (FIPS 186-5 ECDSA over SHA-256), that the signer is a pinned owner key, and that it
 * grants exactly `expectedDigest`.
 */
export async function verifyOwnerGrant(
  ev: GrantEvent,
  owners: readonly OwnerKey[],
  expectedDigest: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  if (ev?.schema !== 'verdant/thread-event/1') return { ok: false, reason: 'not a thread event' };
  if (ev.kind !== 'approval' && ev.kind !== 'decision') return { ok: false, reason: 'not an approval' };
  if (ev.data?.decision !== 'grant') return { ok: false, reason: 'not a grant' };
  if (ev.data?.proposalDigest !== expectedDigest) {
    return { ok: false, reason: `grant names ${String(ev.data?.proposalDigest)}, expected ${expectedDigest}` };
  }
  const owner = owners.find(
    (o) =>
      o.publicKeyXY[0] === ev.publicKeyJwk?.x &&
      o.publicKeyXY[1] === ev.publicKeyJwk?.y,
  );
  if (!owner) return { ok: false, reason: `${ev.senderPrismId} did not sign with a release steward key` };
  const unsigned = {
    schema: ev.schema,
    threadId: ev.threadId,
    kind: ev.kind,
    at: ev.at,
    senderPrismId: ev.senderPrismId,
    senderKind: ev.senderKind,
    mlsEpoch: ev.mlsEpoch,
    body: ev.body,
    ...(ev.data !== undefined ? { data: ev.data } : {}),
  };
  const digest = `blake3:${studioBlake3(te.encode(studioJcs(unsigned)))}`;
  if (ev.digest !== digest) return { ok: false, reason: 'digest mismatch' };
  if (ev.id !== `evt-${digest.slice(7, 19)}`) return { ok: false, reason: 'id mismatch' };
  const hex = ev.signatureHex ?? '';
  if (!/^[0-9a-f]{128}$/i.test(hex)) return { ok: false, reason: 'malformed signature' };
  const sig = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  const key = await globalThis.crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: owner.publicKeyXY[0], y: owner.publicKeyXY[1], ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const valid = await globalThis.crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    sig,
    te.encode(studioJcs({ ...unsigned, digest: ev.digest })),
  );
  return valid ? { ok: true } : { ok: false, reason: 'invalid signature' };
}
