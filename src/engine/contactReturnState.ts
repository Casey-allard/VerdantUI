/** Public, locally issued card state. Persist the pair before offering its return URL. */
export interface PendingContactReturn {
  readonly originalInviteId: string;
  readonly returnInviteId: string;
  readonly localPrismId: string;
  readonly url: string;
  readonly expiresAt: string;
  readonly visible: boolean;
}
type Coordinates = { readonly x?: string; readonly y?: string };
type Contact = {
  readonly prismId: string;
  readonly handshake?: string;
  readonly acceptedInviteId?: string;
  readonly p256?: Coordinates;
  readonly pendingContactReturn?: PendingContactReturn;
};
type VerifiedAck = {
  readonly inviterPrismId: string;
  readonly peerPrismId: string;
  readonly inviteId: string;
  readonly returnInviteId: string;
  readonly publicKeyJwk: Coordinates;
  readonly digest: string;
};

/** Call only on acknowledgements admitted by Stitch's signature and revocation checks. */
export function matchingReturnAck<T extends VerifiedAck>(contact: Contact, localIds: ReadonlySet<string>, acks: readonly T[]): T | undefined {
  const pair = contact.pendingContactReturn;
  if (contact.handshake !== 'awaiting-return' || !pair || !contact.p256?.x || !contact.p256.y ||
      pair.originalInviteId !== contact.acceptedInviteId || !localIds.has(pair.localPrismId)) return undefined;
  return acks.find(ack =>
    ack.inviterPrismId === contact.prismId && ack.peerPrismId === pair.localPrismId &&
    ack.inviteId === pair.originalInviteId && ack.returnInviteId === pair.returnInviteId &&
    ack.publicKeyJwk.x === contact.p256!.x && ack.publicKeyJwk.y === contact.p256!.y
  );
}

export function completeReturn<T extends Contact>(contact: T, receipt: VerifiedAck) {
  const {pendingContactReturn, ...existing} = contact;
  return {...existing, handshake: 'connected' as const, mutual: true, verified: true,
    acceptedReturnInviteId: receipt.returnInviteId, acceptedReturnAckDigest: receipt.digest,
    tagline: 'Connected mutually via signed Address Book cards.'};
}
