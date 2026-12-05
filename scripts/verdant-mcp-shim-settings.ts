import { RELEASE_STEWARD_KEYS } from '../src/engine/verdantIpnsMailbox';
import type { OwnerKey } from './verdant-mcp-release';

export const DEFAULT_RELEASE_SOURCES = ['https://afflom.github.io/VerdantUI/'];

export function ownerKeysFromEnv(): OwnerKey[] {
  const raw = process.env.VERDANT_OWNER_KEYS;
  if (raw) return JSON.parse(raw) as OwnerKey[];
  return RELEASE_STEWARD_KEYS.map((k) => ({ role: k.role, publicKeyXY: k.publicKeyXY }));
}

export function semverGt(a: string, b: string): boolean {
  const pa = a.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}

