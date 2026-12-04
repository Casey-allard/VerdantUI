import type { StitchSyncSnapshot, StitchThreadEvent } from './verdantStitchSync';
import { STEWARD_BOOTSTRAP_SCHEMA, type StewardshipEvent } from './verdantStewardship';

type EnrollmentSnapshot = Pick<StitchSyncSnapshot, 'localPrismId' | 'linkedPrismIds' | 'threads' | 'eventsByThread'>;
type RootTest = (event: StewardshipEvent) => boolean;

/** Match the signed event's own room. A replay filed in a different local bucket cannot move governance. */
export function stewardBootstrapDeclarations(snapshot: EnrollmentSnapshot, isTrustedRoot: RootTest): StitchThreadEvent[] {
  return Object.entries(snapshot.eventsByThread).flatMap(([id, events]) => events.filter(event =>
    event.threadId === id && event.data?.schema === STEWARD_BOOTSTRAP_SCHEMA && isTrustedRoot(event),
  ));
}

export function stewardEnrollmentRoute(
  snapshot: EnrollmentSnapshot,
  context: string,
  declarations: readonly StitchThreadEvent[],
  signatures: ReadonlyMap<StitchThreadEvent, boolean>,
): { readonly threadId: string | null; readonly message: string } {
  const name = context.trim();
  const me = snapshot.localPrismId;
  if (!me) return { threadId: null, message: 'Connect your Prism identity to request enrollment.' };
  if (!name || name.includes('*')) return { threadId: null, message: 'Enter one specific stewardship context.' };
  const relevant = declarations.filter(event => Array.isArray(event.data?.contexts) && event.data.contexts.includes(name));
  if (relevant.some(event => !signatures.has(event))) {
    return { threadId: null, message: 'Verifying the release-root signature on the governance declaration…' };
  }
  const rooms = [...new Set(relevant.filter(event => signatures.get(event)).map(event => event.threadId))].sort();
  if (rooms.length > 1) return { threadId: null, message: `Conflicting release-root declarations for ${name} name ${rooms.join(', ')}. Ask the release steward to reconcile the signed governance snapshots.` };
  if (rooms.length === 0) return { threadId: null, message: `Waiting for the signed governance snapshot for ${name}. Ask the room owner to send a signed roster that includes ${me} and the release-root bootstrap declaration for this context.` };
  const id = rooms[0]!;
  const room = snapshot.threads.find(thread => thread.id === id);
  const identities = new Set([me, ...(snapshot.linkedPrismIds ?? [])]);
  // An earlier receiver can hold only an event-derived preview, even when it also holds a bootstrap.
  const preview = room?.title === id && room.cardinality === 'multi-party' && room.participants.length === 1;
  if (!room || preview || !room.participants.some(p => identities.has(p.prismId))) return { threadId: null, message: `The signed governance declaration for ${name} names ${id}. Ask its owner to send a current signed roster that includes ${me}.` };
  return { threadId: id, message: `This request will go to ${room.title} (${id}).` };
}
