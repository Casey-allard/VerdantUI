import type { StitchSyncSnapshot, StitchThreadEvent } from './verdantStitchSync';
import { stewardEnrollmentRoute } from './verdantStewardEnrollmentRoute';
import {
  STEWARD_BOOTSTRAP_SCHEMA, STEWARD_GRANT_SCHEMA, STEWARD_THRESHOLD_SCHEMA,
  foldStewardship, isStewardGovernanceEvent, mayAct,
  type StewardAction, type StewardshipEvent,
} from './verdantStewardship';

type Snapshot = Pick<StitchSyncSnapshot, 'localPrismId' | 'linkedPrismIds' | 'threads' | 'eventsByThread'>;
type RootTest = (event: StewardshipEvent) => boolean;
export const STEWARD_ACTIONS: readonly StewardAction[] = ['maintain', 'publish', 'curate', 'moderate'];

export function governanceRecords(snapshot: Snapshot): StitchThreadEvent[] {
  return Object.entries(snapshot.eventsByThread).flatMap(([roomId, events]) =>
    events.filter(event => event.threadId === roomId && isStewardGovernanceEvent(event)));
}

export function stewardReview(snapshot: Snapshot, signatures: ReadonlyMap<StitchThreadEvent, boolean>, root: RootTest, at: number) {
  const records = governanceRecords(snapshot).filter(event => Date.parse(event.at) <= at);
  const verified = records.filter(event => signatures.get(event));
  const declarations = verified.filter(event => event.data?.schema === STEWARD_BOOTSTRAP_SCHEMA && root(event));
  return {
    snapshot, at, declarations, signatures, verified,
    checking: records.some(event => !signatures.has(event)),
    state: foldStewardship(verified, root),
  };
}

type Review = ReturnType<typeof stewardReview>;
type Outcome = { ok: false; message: string } | {
  ok: true; threadId: string; body: string; data: Readonly<Record<string, unknown>>;
};
const denied = (message: string): { ok: false; message: string } => ({ ok: false, message });

function maintainRoute(review: Review, context: string) {
  if (review.checking) return denied('Verifying stewardship signatures…');
  const me = review.snapshot.localPrismId;
  if (!me || !mayAct(review.state.grants, me, context, 'maintain', review.at).ok) return denied(`Only a maintainer of ${context} can sign this change.`);
  const route = stewardEnrollmentRoute(review.snapshot, context, review.declarations, review.signatures);
  return route.threadId ? { ok: true as const, threadId: route.threadId } : denied(route.message);
}

export function reviewThreshold(review: Review, context: string, value: string): Outcome {
  const route = maintainRoute(review, context);
  if (!route.ok) return route;
  const threshold = Number(value);
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(threshold)) return denied('Enter a positive whole number of signers.');
  if (review.state.thresholds[context] === threshold) return denied('This threshold is already recorded.');
  return { ...route, body: `Signing threshold for ${context}: ${threshold}`, data: { schema: STEWARD_THRESHOLD_SCHEMA, context, threshold } };
}

export function reviewAdmission(review: Review, enrollmentId: string, selected: readonly StewardAction[]): Outcome {
  const { state, snapshot } = review;
  const application = state.enrollments.find(request => request.id === enrollmentId);
  if (!application) return denied('The signed application has not been verified.');
  const route = maintainRoute(review, application.context);
  if (!route.ok) return route;
  const record = review.verified.find(event => event.id === enrollmentId);
  if (record?.threadId !== route.threadId) return denied('The application and the verified governance declaration name different rooms.');
  if (snapshot.localPrismId === application.applicant) return denied('An applicant cannot sign their own admission.');
  if (state.grants.some(grant => grant.enrollment === enrollmentId)) return denied('This application already has a signed grant.');
  const threshold = state.thresholds[application.context];
  if (threshold === undefined) return denied(`Record the signing threshold for ${application.context} first.`);
  const pending = state.pendingAdmissions.get(enrollmentId);
  const actions = [...new Set(selected)].sort();
  if (!actions.length || actions.some(action => !STEWARD_ACTIONS.includes(action))) return denied('Select at least one listed permission.');
  if (pending && pending.actions.join(',') !== actions.join(',')) return denied('All signers must confirm the same permissions.');
  if (pending?.signers.some(signer => signer === application.applicant || !mayAct(state.grants, signer, application.context, 'maintain', review.at).ok)) return denied('The earlier signatures cannot admit this application.');
  // A published threshold change can make existing signatures sufficient. In that case the
  // native fold issues the grant on the next matching event without counting a signer twice.
  if (pending?.signers.includes(snapshot.localPrismId!) && pending.signers.length < threshold) return denied('Your signature is recorded. Another maintainer must sign.');
  return {
    ...route,
    body: `Steward admission for ${application.applicant} in ${application.context}: ${actions.join(', ')}`,
    data: { schema: STEWARD_GRANT_SCHEMA, enrollment: enrollmentId, actions },
  };
}
