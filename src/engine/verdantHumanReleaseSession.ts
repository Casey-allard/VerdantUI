// This capability may only be supplied by the installed host after it authenticates both
// the release issuer and the human principal. A Stitch event or a helper's MCP connection
// is not an implementation of this interface.
export interface HumanReleaseScope {
  readonly viewerPrismId: string;
  readonly threadId: string;
  readonly proposalId: string;
  readonly revisionDigest: string;
}

export interface HumanReleaseRequest {
  readonly id: string;
  readonly proposalId: string;
  readonly revisionDigest: string;
  readonly runId: string;
  readonly candidateCommit: string;
  readonly candidateTree: string;
}

export interface HumanReleaseIssuerSession {
  readonly principalPrismId: string;
  readThread(threadId: string, viewerPrismId: string): Promise<{
    readonly thread: { readonly id: string };
    readonly execution?: {
      readonly humanSignerPrismId?: string;
      readonly declarations: readonly { readonly signingRequest?: HumanReleaseRequest }[];
    };
  }>;
  subscribe(threadId: string, onChange: () => void): () => void;
  sign(args: {
    readonly action: 'sign';
    readonly threadId: string;
    readonly proposalId: string;
    readonly revisionDigest: string;
    readonly signingRequestId: string;
    readonly humanSigningSubject: {
      readonly viewerPrismId: string;
      readonly runId: string;
      readonly candidateCommit: string;
      readonly candidateTree: string;
    };
  }): Promise<{
    readonly eventId: string;
    readonly admittedSignature?: {
      readonly eventId: string;
      readonly signer: string;
      readonly revisionDigest: string;
      readonly signingRequestId: string;
    };
  }>;
}

export async function readHumanReleaseRequest(session: HumanReleaseIssuerSession, scope: HumanReleaseScope) {
  if (!scope.viewerPrismId || session.principalPrismId !== scope.viewerPrismId) return null;
  const {thread, execution} = await session.readThread(scope.threadId, scope.viewerPrismId);
  if (thread?.id !== scope.threadId || execution?.humanSignerPrismId !== scope.viewerPrismId) return null;
  const matches = execution.declarations.flatMap(({signingRequest: request}) =>
    request?.proposalId === scope.proposalId && request.revisionDigest === scope.revisionDigest ? [request] : []);
  if (matches.length !== 1) return null;
  const request = matches[0];
  if (![request.id, request.runId, request.candidateCommit, request.candidateTree].every(s => typeof s === 'string' && s.length > 0)) return null;
  return request;
}

export async function signHumanReleaseRequest(session: HumanReleaseIssuerSession, scope: HumanReleaseScope, shown: HumanReleaseRequest, isCurrent: () => boolean = () => true) {
  const fresh = await readHumanReleaseRequest(session, scope);
  if (!isCurrent() || !fresh || fresh.id !== shown.id || fresh.proposalId !== shown.proposalId ||
      fresh.revisionDigest !== shown.revisionDigest || fresh.runId !== shown.runId ||
      fresh.candidateCommit !== shown.candidateCommit || fresh.candidateTree !== shown.candidateTree) {
    throw new Error('The issuer request changed or closed. Review the current request before signing.');
  }
  const response = await session.sign({
    action: 'sign', threadId: scope.threadId, proposalId: scope.proposalId,
    revisionDigest: scope.revisionDigest, signingRequestId: shown.id,
    humanSigningSubject: { viewerPrismId: scope.viewerPrismId, runId: shown.runId,
      candidateCommit: shown.candidateCommit, candidateTree: shown.candidateTree },
  });
  const admitted = response.admittedSignature;
  if (!admitted?.eventId || admitted.eventId !== response.eventId ||
      admitted.signer !== scope.viewerPrismId || admitted.revisionDigest !== scope.revisionDigest ||
      admitted.signingRequestId !== shown.id) {
    throw new Error('The issuer has not confirmed admission of this signature.');
  }
  return admitted.eventId;
}
