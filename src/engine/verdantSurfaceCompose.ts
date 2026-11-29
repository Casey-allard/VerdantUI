/**
 * Verdant Surface-Compose Host Input Adapter & Profile Renderer (`src/engine/verdantSurfaceCompose.ts`)
 *
 * Enforces identical review-draft generation across BOTH Verdant hosts (Browser UI selection
 * + command AND MCP structured act) aligned with Codex `evt-984e91bf6f88` & `evt-95af82c33380`:
 *   - Requires explicit `request_review` intent (`command === 'ask_for_review'` in browser or
 *     `act === 'request_review'` in MCP); refuses selection-alone or attempted `approve`.
 *   - Resolves candidate deterministically from unique task context or explicit selection;
 *     refuses ambiguous multi-candidate contexts without explicit selection and refuses foreign
 *     candidates outside `context.candidates`.
 *   - Renders drafts deterministically against a pinned `profileRevision` while preserving
 *     every intent field verbatim across profile revisions and failing explicitly when a
 *     referenced historical profile is absent.
 */

export interface ReviewProfileRevision {
  readonly revision: string;
  readonly presentation: 'brief' | 'detailed' | (string & {});
}

export interface ReviewIntent {
  readonly act: 'request_review';
  readonly candidate: string;
  readonly base: string;
  readonly reviewer: string;
  readonly destination: string;
}

export interface RenderedReviewDraft extends ReviewIntent {
  readonly profileRevision: string;
  readonly presentation: string;
  readonly body: string;
}

export interface ReviewComposeContext {
  readonly candidates: readonly string[];
  readonly reviewer: string;
  readonly destination: string;
  readonly base: string;
}

export type HostReviewComposeInput =
  | {
      readonly host: 'browser';
      readonly command?: string;
      readonly candidate?: string;
    }
  | {
      readonly host: 'mcp';
      readonly act?: string;
      readonly candidate?: string;
    };

/**
 * Renders a review draft from a pinned profile revision and explicit intent,
 * preserving every intent field verbatim and refusing missing profile revisions.
 */
export function renderReviewProfile(
  profile: ReviewProfileRevision | undefined,
  intent: ReviewIntent,
): RenderedReviewDraft {
  if (!profile || typeof profile.revision !== 'string' || profile.revision.length === 0) {
    throw new Error('refused: missing pinned review profile revision');
  }
  const { act, candidate, base, reviewer, destination } = intent;
  if (act !== 'request_review') {
    throw new Error('Explicit review intent required');
  }
  const body =
    profile.presentation === 'detailed'
      ? `Review request for ${candidate} (base ${base}) targeting ${destination}; reviewer: ${reviewer} [profile ${profile.revision}]`
      : `${reviewer}: please review ${candidate} -> ${destination} (base ${base})`;

  return {
    act,
    candidate,
    base,
    reviewer,
    destination,
    profileRevision: profile.revision,
    presentation: profile.presentation,
    body,
  };
}

/**
 * Normalizes Browser host commands and MCP structured acts into the exact same
 * verified `RenderedReviewDraft`, enforcing explicit intent and valid candidate selection.
 */
export function composeReviewFromHostInput(
  profile: ReviewProfileRevision | undefined,
  context: ReviewComposeContext,
  input: HostReviewComposeInput,
): RenderedReviewDraft {
  const act =
    input.host === 'browser' && input.command === 'ask_for_review'
      ? 'request_review'
      : input.host === 'mcp'
        ? input.act
        : undefined;
  if (act !== 'request_review') {
    throw new Error('Explicit review intent required');
  }
  if (
    !Array.isArray(context.candidates) ||
    Array.from(context.candidates).some((id) => typeof id !== 'string' || !id.trim())
  ) {
    throw new Error('Select a task candidate');
  }
  const candidates = [...new Set(context.candidates)];
  const candidate = input.candidate ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!candidate || !candidates.includes(candidate)) {
    throw new Error('Select a task candidate');
  }
  const { reviewer, destination, base } = context;
  return renderReviewProfile(profile, { act, candidate, reviewer, destination, base });
}
