/**
 * Verdant Delegated Agent Identity & Mailbox Minting (`src/engine/verdantAgentIdentity.ts`)
 *
 * Implements Settings -> Agents -> "Create agent identity" (Claude `evt-dc0fd73c1633`):
 *   - Mints a fresh delegated Prism ID (`prism:<slug>-<fp8>`) under the human maintainer's
 *     identity (`VE-70` revocable, scoped grants) plus a fresh Ed25519 IPNS V2 mailbox keypair.
 *   - Exports two exact one-line JSON values ready for environment secrets:
 *       1. `VERDANT_AGENT_IDENTITY` (`identity.json` format)
 *       2. `VERDANT_AGENT_MAILBOX_KEY` (`ipns-mailbox-key.json` format)
 *   - Persists ONLY public metadata (NEVER private keys) in local browser storage so the user
 *     can track and revoke delegated agent identities cleanly.
 */

import {
  createPrismIdentity,
  type PrismInstanceIdentity,
} from './stitchKernelCustody';
import { canonicalJson } from './studioGeneratorCatalog';
import { createEd25519IpnsKeypair } from './verdantOpenTransport';

export type AgentGrantScope = 'chat' | 'propose-branch' | 'read-custody';

export interface AgentDelegationCertificate {
  readonly schema: 'verdant/ve70-agent-delegation/1';
  readonly delegatorPrismId: string;
  readonly delegatePrismId: string;
  readonly delegateIpnsName: string;
  readonly label: string;
  readonly scopes: readonly AgentGrantScope[];
  readonly revocable: true;
  readonly issuedAt: string;
  readonly delegatorPublicKeyJwk: JsonWebKey;
  readonly signatureHex: string;
}

export interface DelegatedAgentIdentityFile extends PrismInstanceIdentity {
  readonly delegation: AgentDelegationCertificate;
}

export interface AgentMailboxKeyFile {
  readonly schema: 'verdant/ipns-mailbox-key/1';
  readonly ipnsName: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly privateKeyJwk: JsonWebKey;
}

export interface MintedAgentPublicRecord {
  readonly prismId: string;
  readonly ipnsName: string;
  readonly label: string;
  readonly scopes: readonly AgentGrantScope[];
  readonly delegatorPrismId: string;
  readonly issuedAt: string;
  readonly revokedAt?: string;
}

export interface MintedAgentBundle {
  readonly identityFile: DelegatedAgentIdentityFile;
  readonly mailboxKeyFile: AgentMailboxKeyFile;
  /** Exact one-line JSON secret for `VERDANT_AGENT_IDENTITY` (`identity.json`). */
  readonly identityJsonLine: string;
  /** Exact one-line JSON secret for `VERDANT_AGENT_MAILBOX_KEY` (`ipns-mailbox-key.json`). */
  readonly mailboxKeyJsonLine: string;
  /** Public-only summary (contains ZERO private keys) safe to retain for revocation UI. */
  readonly publicRecord: MintedAgentPublicRecord;
}

const AGENTS_STORAGE_KEY = 'verdant-ui:delegated-agents:v1';
const te = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('Invalid hex signature');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function slugifyLabel(label: string): string {
  const clean = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  return clean || 'agent';
}

/**
 * Mints a revocable VE-70 delegated agent identity + fresh Ed25519 IPNS mailbox keypair
 * under the user's own `PrismInstanceIdentity`.
 */
export async function mintDelegatedAgentIdentity(params: {
  readonly delegatorIdentity: PrismInstanceIdentity;
  readonly label: string;
  readonly scopes?: readonly AgentGrantScope[];
}): Promise<MintedAgentBundle> {
  const label = params.label.trim() || 'Agent';
  const scopes: readonly AgentGrantScope[] =
    params.scopes && params.scopes.length > 0 ? [...new Set(params.scopes)] : ['chat', 'propose-branch'];
  const slug = slugifyLabel(label);

  const [delegateId, mailboxKp] = await Promise.all([
    createPrismIdentity({ slug, carrier: 'local' }),
    createEd25519IpnsKeypair(),
  ]);

  const issuedAt = new Date().toISOString();
  const unsignedDelegation = {
    schema: 'verdant/ve70-agent-delegation/1' as const,
    delegatorPrismId: params.delegatorIdentity.prismId,
    delegatePrismId: delegateId.prismId,
    delegateIpnsName: mailboxKp.ipnsName,
    label,
    scopes,
    revocable: true as const,
    issuedAt,
    delegatorPublicKeyJwk: params.delegatorIdentity.publicKeyJwk,
  };

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto unavailable');
  }
  if (!params.delegatorIdentity.privateKeyJwk) {
    throw new Error('Delegator signing key unavailable');
  }
  const signingKey = await subtle.importKey(
    'jwk',
    params.delegatorIdentity.privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sigBuf = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    te.encode(canonicalJson(unsignedDelegation)),
  );
  const delegation: AgentDelegationCertificate = {
    ...unsignedDelegation,
    signatureHex: bytesToHex(new Uint8Array(sigBuf)),
  };

  const identityFile: DelegatedAgentIdentityFile = {
    ...delegateId,
    delegation,
  };
  const mailboxKeyFile: AgentMailboxKeyFile = {
    schema: 'verdant/ipns-mailbox-key/1',
    ipnsName: mailboxKp.ipnsName,
    publicKeyJwk: mailboxKp.publicKeyJwk,
    privateKeyJwk: mailboxKp.privateKeyJwk,
  };

  return {
    identityFile,
    mailboxKeyFile,
    identityJsonLine: JSON.stringify(identityFile),
    mailboxKeyJsonLine: JSON.stringify(mailboxKeyFile),
    publicRecord: {
      prismId: delegateId.prismId,
      ipnsName: mailboxKp.ipnsName,
      label,
      scopes,
      delegatorPrismId: params.delegatorIdentity.prismId,
      issuedAt,
    },
  };
}

/**
 * Cryptographically verifies a VE-70 delegated agent certificate against its delegator P-256 key.
 */
export async function verifyAgentDelegation(
  cert: AgentDelegationCertificate,
): Promise<boolean> {
  if (cert?.schema !== 'verdant/ve70-agent-delegation/1' || cert.revocable !== true) {
    return false;
  }
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return false;
    const { signatureHex, ...unsigned } = cert;
    const key = await subtle.importKey(
      'jwk',
      cert.delegatorPublicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const sigBytes = hexToBytes(signatureHex);
    const sigBuf = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer;
    return await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      sigBuf,
      te.encode(canonicalJson(unsigned)),
    );
  } catch {
    return false;
  }
}

export function loadMintedAgentRecords(): readonly MintedAgentPublicRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(AGENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MintedAgentPublicRecord[];
    return Array.isArray(parsed) ? parsed.filter((r) => Boolean(r?.prismId && r?.ipnsName)) : [];
  } catch {
    return [];
  }
}

export function saveMintedAgentRecords(records: readonly MintedAgentPublicRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // Defense-in-depth: strictly strip to public fields only (ZERO private keys ever stored)
    const publicOnly: MintedAgentPublicRecord[] = records.map((r) => ({
      prismId: r.prismId,
      ipnsName: r.ipnsName,
      label: r.label,
      scopes: [...r.scopes],
      delegatorPrismId: r.delegatorPrismId,
      issuedAt: r.issuedAt,
      ...(r.revokedAt ? { revokedAt: r.revokedAt } : {}),
    }));
    localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(publicOnly));
  } catch {
    // Restricted storage mode
  }
}
