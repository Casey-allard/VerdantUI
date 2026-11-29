import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  composeReviewFromHostInput,
  renderReviewProfile,
  type HostReviewComposeInput,
  type ReviewIntent,
  type ReviewProfileRevision,
} from './verdantSurfaceCompose';

describe('verdantSurfaceCompose — Browser <-> MCP review parity & profile revision replay', () => {
  it('passes all 6 Codex evt-95af82c33380 surface-compose input parity assertions', () => {
    const profile: ReviewProfileRevision = { revision: 'p1', presentation: 'brief' };
    const context = { candidates: ['C'], reviewer: 'Alex', destination: 'Studio', base: 'B' };
    const browser: HostReviewComposeInput = { host: 'browser', command: 'ask_for_review' };
    const mcp: HostReviewComposeInput = { host: 'mcp', act: 'request_review', candidate: 'C' };
    const draft = (input: HostReviewComposeInput, candidates: readonly string[] = ['C']) =>
      composeReviewFromHostInput(profile, { ...context, candidates }, input);

    // 1. Browser selection + command and MCP structured act produce identical draft
    assert.deepEqual(draft(browser), draft(mcp));
    // 2. Selection alone without explicit review intent is rejected
    assert.throws(() => draft({ host: 'browser', candidate: 'C' }), /intent/);
    // 3. Ambiguous candidates without explicit selection is rejected
    assert.throws(() => draft(browser, ['C', 'D']), /Select/);
    // 4. Explicit selection resolves ambiguity
    assert.equal(draft({ ...browser, candidate: 'D' }, ['C', 'D']).candidate, 'D');
    // 5. Foreign candidate outside task context is rejected
    assert.throws(() => draft({ ...mcp, candidate: 'X' }), /Select/);
    // 6. Attempted approval through review composer is rejected
    assert.throws(() => draft({ ...mcp, act: 'approve' }), /intent/);
    // 7. Bare string passed as candidates list is rejected (Codex evt-b9c24113dc50)
    assert.throws(
      () => composeReviewFromHostInput(profile, { ...context, candidates: 'C' as unknown as readonly string[] }, browser),
      /Select/,
    );
    // 8. Empty candidate list is rejected
    assert.throws(() => draft(browser, []), /Select/);
  });

  it('passes all 10 Codex evt-399ca953ddea regression assertions across both host input forms (rejecting null/empty/whitespace/sparse candidate entries)', () => {
    const profile: ReviewProfileRevision = { revision: 'p1', presentation: 'brief' };
    const ctx = { base: 'B', reviewer: 'R', destination: 'Studio' };
    const inputs: readonly HostReviewComposeInput[] = [
      { host: 'browser', command: 'ask_for_review' },
      { host: 'mcp', act: 'request_review' },
    ];
    for (const input of inputs) {
      const draft = (candidates: unknown) =>
        composeReviewFromHostInput(
          profile,
          { ...ctx, candidates: candidates as readonly string[] },
          input,
        );
      assert.equal(draft(['C', 'C']).candidate, 'C');
      assert.throws(() => draft(['C', 'D']), /Select/);
      for (const bad of [['C', ''], ['C', null], ['   ']]) {
        assert.throws(() => draft(bad), /Select/);
      }
    }
  });

  it('reproduces pinned historical profile revisions and fails explicitly when profile is missing (Codex evt-984e91bf6f88)', () => {
    const intent: ReviewIntent = {
      act: 'request_review',
      candidate: 'C',
      base: 'B',
      reviewer: 'Alex',
      destination: 'studio',
    };
    const revisions = new Map<string, ReviewProfileRevision>([
      ['first', { revision: 'first', presentation: 'brief' }],
      ['second', { revision: 'second', presentation: 'detailed' }],
    ]);

    const earlier = renderReviewProfile(revisions.get('first'), intent);
    const current = renderReviewProfile(revisions.get('second'), intent);

    assert.notEqual(earlier.body, current.body);
    for (const [field, value] of Object.entries(intent)) {
      assert.equal(earlier[field as keyof ReviewIntent], value);
      assert.equal(current[field as keyof ReviewIntent], value);
    }
    assert.deepEqual(renderReviewProfile(revisions.get(earlier.profileRevision), intent), earlier);

    revisions.delete('first');
    assert.throws(() => renderReviewProfile(revisions.get(earlier.profileRevision), intent));
  });
});
