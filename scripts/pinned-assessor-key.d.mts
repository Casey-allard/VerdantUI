export type AssessorPinIssue = { state: 'pending' | 'refused'; reason: string };

export function assessorPinIssue(pins: unknown): AssessorPinIssue | null;

export function resolvePinnedAssessorKey(
  pins: unknown,
  readBinding: (id: string, sha256: string) => Promise<
    Uint8Array | readonly number[] | null | undefined | { state: 'temporarily-unavailable' }
  >
): Promise<AssessorPinIssue | { state: 'resolved'; assessorKey: CryptoKey; publicKeyJwk: JsonWebKey }>;
