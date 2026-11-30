import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stepNeuromorphicSalienceRing } from './verdantKernels';

describe('salience ring score', () => {
  it('stays positive and ordered when membranes are near their 2,000,000 ceiling', () => {
    const prev = Array(8).fill(1_999_000);
    const out = stepNeuromorphicSalienceRing(prev, Array(8).fill(1_000_000), 8, 0);
    assert.ok(out.nextMembraneMilli.every((m) => m > 1_000_000), 'fixture reaches large membranes');
    // Each slot's sum is ~2.5e9 > 2^31; an int32 shift would wrap to a negative and floor at 128.
    assert.ok(out.entitySalienceMilli.every((s) => s > 1_000_000), JSON.stringify(out.entitySalienceMilli));
    assert.equal(out.attendedSlot, 0);
    assert.equal(out.foveatedLodRank, 3);
  });
});
