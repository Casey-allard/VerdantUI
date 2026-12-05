import { createHash } from 'node:crypto';

interface RoomAudience {
  id: string;
  mlsEpoch: number;
  participants: readonly { prismId: string; kind: string }[];
}

/** Labels and mailbox hints may change. Membership, roles, room and epoch bind a generated reply. */
export function roomReplyBinding(room: RoomAudience): string {
  if (
    !Number.isSafeInteger(room.mlsEpoch) ||
    room.mlsEpoch < 0 ||
    !Array.isArray(room.participants) ||
    !room.participants.length
  )
    throw Error('Invalid room audience');
  const members = room.participants
    .map((p) => {
      if (!p.prismId || (p.kind !== 'agent' && p.kind !== 'human')) throw Error('Invalid room participant');
      return [p.prismId, p.kind];
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (new Set(members.map(([id]) => id)).size !== members.length) throw Error('Duplicate room participant');
  return createHash('sha256')
    .update(JSON.stringify([room.id, room.mlsEpoch, members]))
    .digest('hex');
}

export const CHANGED_ROOM = 'ERR_ROOM_REPLY_AUDIENCE_CHANGED';
