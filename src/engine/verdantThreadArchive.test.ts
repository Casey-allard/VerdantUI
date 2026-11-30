import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { THREAD_ARCHIVE_SCHEMA, archivedEventIds } from './verdantThreadArchive';

describe('archived bootstrap events', () => {
  const marker = (id: string, sender: string, eventIds: string[]) => ({
    id,
    kind: 'frame-update',
    senderPrismId: sender,
    data: { schema: THREAD_ARCHIVE_SCHEMA, eventIds },
  });
  it('hides events a member archived, including late copies, and nothing a stranger names', () => {
    const events = [
      { id: 'evt-1', kind: 'message', senderPrismId: 'prism:a' },
      marker('evt-m', 'prism:b', ['evt-1', 'evt-late', 'evt-m2']),
      marker('evt-m2', 'prism:a', []),
      // Planted defect: a non-member tries to hide a member's message.
      marker('evt-x', 'prism:stranger', ['evt-2']),
      { id: 'evt-2', kind: 'message', senderPrismId: 'prism:a' },
    ];
    const hidden = archivedEventIds(events, ['prism:a', 'prism:b']);
    assert.deepEqual([...hidden].sort(), ['evt-1', 'evt-late']);
  });
});
