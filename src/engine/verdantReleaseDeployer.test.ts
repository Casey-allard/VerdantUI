import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { LIVE_BUNDLE_SCHEMA, type LiveBundleManifest, type PeerRolloutReceipt } from './verdantLiveUpdater';
import {
  RELEASE_PIN_SCHEMA,
  createReleasePin,
  evaluateRolloutPromotion,
  projectRolloutStage,
  projectTargetDeployment,
  summarizeReleaseDeployment,
  verifyReleasePin,
} from './verdantReleaseDeployer';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const SAMPLE_BUNDLE: LiveBundleManifest = {
  schema: LIVE_BUNDLE_SCHEMA,
  rev: 'rev-rel-0.16.0',
  version: '0.16.0',
  entryJs: './assets/appEntry-abc123.js',
  entryJsSha256: sha('entry-js'),
  entryCss: ['./assets/appEntry-abc123.css'],
  cssSha256: { './assets/appEntry-abc123.css': sha('entry-css') },
  workerSha256: sha('worker-js'),
};

describe('verdantReleaseDeployer — multi-target Verdant release & staged rollout', () => {
  it('projects per-target deployment receipts across all 7 monotonic replay & conflict cases', () => {
    const id = { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'ipfs-gateway' as const };

    // 1. Empty -> awaiting-evidence
    assert.equal(projectTargetDeployment(id, []), 'awaiting-evidence');

    // 2. Wrong releasePin, attempt, or target -> awaiting-evidence
    assert.equal(
      projectTargetDeployment(id, [
        { releasePin: 'vrel-other', attempt: '1', target: 'ipfs-gateway', ordinal: 1, state: 'verified' },
        { releasePin: id.releasePin, attempt: '2', target: 'ipfs-gateway', ordinal: 1, state: 'verified' },
        { releasePin: id.releasePin, attempt: '1', target: 'github-mirror', ordinal: 1, state: 'verified' },
      ]),
      'awaiting-evidence',
    );

    // 3. Staged at ordinal 0
    assert.equal(
      projectTargetDeployment(id, [{ ...id, ordinal: 0, state: 'staged' }]),
      'staged',
    );

    // 4. Duplicate verified at ordinal 2 converges cleanly
    assert.equal(
      projectTargetDeployment(id, [
        { ...id, ordinal: 0, state: 'staged' },
        { ...id, ordinal: 1, state: 'deployed' },
        { ...id, ordinal: 2, state: 'verified' },
        { ...id, ordinal: 2, state: 'verified' },
      ]),
      'verified',
    );

    // 5. Out-of-order / stale replayed verified (ordinal 2) NEVER overrides rolled-back (ordinal 3)
    assert.equal(
      projectTargetDeployment(id, [
        { ...id, ordinal: 3, state: 'rolled-back' },
        { ...id, ordinal: 2, state: 'verified' },
        { ...id, ordinal: 1, state: 'deployed' },
      ]),
      'rolled-back',
    );

    // 6. Conflicting states at the same highest ordinal -> unresolved
    assert.equal(
      projectTargetDeployment(id, [
        { ...id, ordinal: 1, state: 'deployed' },
        { ...id, ordinal: 2, state: 'verified' },
        { ...id, ordinal: 2, state: 'failed' },
      ]),
      'unresolved',
    );

    // 7. Invalid ordinal -> unresolved; missing identity throws
    assert.equal(
      projectTargetDeployment(id, [{ ...id, ordinal: -1, state: 'staged' }]),
      'unresolved',
    );
    assert.equal(
      projectTargetDeployment(id, [{ ...id, ordinal: 2.5, state: 'verified' }]),
      'unresolved',
    );
    assert.throws(
      () => projectTargetDeployment({ releasePin: '', attempt: '1', target: 'ipfs-gateway' }, []),
      /Missing deployment target identity/,
    );
  });

  it('isolates optional target failures (GitHub mirror offline never blocks live Verdant peers)', () => {
    const summary = summarizeReleaseDeployment({
      releasePin: 'vrel-0123456789abcdef',
      attempt: '1',
      requiredTargets: ['live-browser-peers', 'live-mcp-peers', 'ipfs-gateway'],
      optionalTargets: ['archive-tier', 'github-mirror'],
      observations: [
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'live-browser-peers', ordinal: 1, state: 'verified' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'live-mcp-peers', ordinal: 1, state: 'verified' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'ipfs-gateway', ordinal: 1, state: 'verified' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'archive-tier', ordinal: 1, state: 'deployed' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'github-mirror', ordinal: 1, state: 'failed' },
      ],
    });

    assert.equal(summary.overall, 'degraded');
    assert.deepEqual(summary.haltedRequiredTargets, []);
    assert.deepEqual(summary.degradedOptionalTargets, ['github-mirror']);
    assert.ok(summary.liveTargets.includes('live-browser-peers'));
    assert.ok(summary.liveTargets.includes('ipfs-gateway'));

    // Required target failure DOES halt the release
    const halted = summarizeReleaseDeployment({
      releasePin: 'vrel-0123456789abcdef',
      attempt: '1',
      requiredTargets: ['live-browser-peers', 'ipfs-gateway'],
      optionalTargets: ['github-mirror'],
      observations: [
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'live-browser-peers', ordinal: 1, state: 'rolled-back' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'ipfs-gateway', ordinal: 1, state: 'verified' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'github-mirror', ordinal: 1, state: 'verified' },
      ],
    });
    assert.equal(halted.overall, 'halted');
    assert.deepEqual(halted.haltedRequiredTargets, ['live-browser-peers']);

    // Optional degraded target marks overall degraded without blocking live peers; required degraded halts
    const optionalDegraded = summarizeReleaseDeployment({
      releasePin: 'vrel-0123456789abcdef',
      attempt: '1',
      requiredTargets: ['live-browser-peers', 'live-mcp-peers'],
      optionalTargets: ['ipfs-gateway', 'github-mirror'],
      observations: [
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'live-browser-peers', ordinal: 1, state: 'deployed' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'live-mcp-peers', ordinal: 1, state: 'deployed' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'ipfs-gateway', ordinal: 1, state: 'degraded' },
        { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'github-mirror', ordinal: 1, state: 'verified' },
      ],
    });
    assert.equal(optionalDegraded.overall, 'degraded');
    assert.deepEqual(optionalDegraded.degradedOptionalTargets, ['ipfs-gateway']);
    assert.equal(
      summarizeReleaseDeployment({
        releasePin: 'vrel-0123456789abcdef',
        attempt: '1',
        requiredTargets: ['live-browser-peers', 'ipfs-gateway'],
        observations: [
          { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'live-browser-peers', ordinal: 1, state: 'deployed' },
          { releasePin: 'vrel-0123456789abcdef', attempt: '1', target: 'ipfs-gateway', ordinal: 1, state: 'degraded' },
        ],
      }).overall,
      'halted',
    );
  });

  it('halts canary promotion if any peer rolled back even when a stale healthy receipt replays', () => {
    const canaryPeers = ['prism:afflom-27bcb0c3', 'prism:agent-28d9a2eb'];
    const baseReceipts: PeerRolloutReceipt[] = [
      { peer: 'prism:afflom-27bcb0c3', attempt: '1', pin: 'vrel-1', ordinal: 0, state: 'staged', at: '2026-11-29T20:00:00Z' },
      { peer: 'prism:afflom-27bcb0c3', attempt: '1', pin: 'vrel-1', ordinal: 1, state: 'healthy', at: '2026-11-29T20:00:01Z' },
      { peer: 'prism:agent-28d9a2eb', attempt: '1', pin: 'vrel-1', ordinal: 0, state: 'staged', at: '2026-11-29T20:00:00Z' },
      { peer: 'prism:agent-28d9a2eb', attempt: '1', pin: 'vrel-1', ordinal: 1, state: 'healthy', at: '2026-11-29T20:00:02Z' },
    ];

    const ready = evaluateRolloutPromotion({
      currentStage: 'canary',
      attempt: '1',
      pin: 'vrel-1',
      canaryPeers,
      receipts: baseReceipts,
    });
    assert.equal(ready.allowed, true);
    assert.equal(ready.nextStage, 'staged');
    assert.equal(ready.healthyCanaryCount, 2);

    // Peer 1 crashes & rolls back at ordinal 2, then stale healthy (ordinal 1) replays after it
    const withRollback: PeerRolloutReceipt[] = [
      ...baseReceipts,
      { peer: 'prism:afflom-27bcb0c3', attempt: '1', pin: 'vrel-1', ordinal: 2, state: 'rolled-back', at: '2026-11-29T20:00:05Z', reason: 'render crash' },
      baseReceipts[1], // stale replayed healthy!
    ];
    const blocked = evaluateRolloutPromotion({
      currentStage: 'canary',
      attempt: '1',
      pin: 'vrel-1',
      canaryPeers,
      receipts: withRollback,
    });
    assert.equal(blocked.allowed, false);
    assert.deepEqual(blocked.blockedPeers, ['prism:afflom-27bcb0c3']);
  });

  it('cuts and verifies deterministic QA-gated Verdant Release Pins and refuses tampered pins', async () => {
    await assert.rejects(
      () =>
        createReleasePin({
          version: '0.16.0',
          rev: 'rev-rel-0.16.0',
          commit: '6714747',
          issuerPrismId: 'prism:agent-28d9a2eb',
          stage: 'canary',
          qa: { gatesPassed: 10, gatesFailed: 1, holoVerdict: 'refused', ratchetPassed: true },
          bundle: SAMPLE_BUNDLE,
          targets: ['live-browser-peers', 'ipfs-gateway'],
        }),
      /incomplete QA/,
    );

    const pin = await createReleasePin({
      version: '0.16.0',
      rev: 'rev-rel-0.16.0',
      commit: '6714747',
      issuerPrismId: 'prism:agent-28d9a2eb',
      stage: 'canary',
      qa: { gatesPassed: 11, gatesFailed: 0, holoVerdict: 'approved', ratchetPassed: true },
      bundle: SAMPLE_BUNDLE,
      blankFrameCar: {
        rootCid: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy',
        carSha256: sha('car-bytes'),
        carBytes: 123456,
      },
      targets: ['live-browser-peers', 'live-mcp-peers', 'ipfs-gateway'],
      issuedAt: '2026-11-29T20:30:00.000Z',
    });

    assert.equal(pin.schema, RELEASE_PIN_SCHEMA);
    assert.match(pin.pinId, /^vrel-[0-9a-f]{16}$/);

    const verified = await verifyReleasePin(pin);
    assert.equal(verified.pinId, pin.pinId);

    // Tampering with entryJsSha256 must be refused
    await assert.rejects(
      () =>
        verifyReleasePin({
          ...pin,
          bundle: { ...pin.bundle, entryJsSha256: sha('evil') },
        }),
      /digest mismatch/,
    );
  });

  it('projects rollout stage readiness across all 8 Codex evt-589ddad4a97b assertions', () => {
    const stage = { peers: ['anchor', 'browser'], attempt: '2', pin: 'B' };
    const anchor = { peer: 'anchor', attempt: '2', pin: 'B', state: 'healthy', ordinal: 1 };
    const browser = { ...anchor, peer: 'browser' };
    const rollback = { ...anchor, ordinal: 2, state: 'rolled-back' };
    const replay = (...observations: Array<typeof anchor>) => projectRolloutStage(stage, observations);

    assert.deepEqual(
      replay(anchor, anchor).members.map((m) => m.state),
      ['healthy', 'awaiting-evidence'],
    );
    assert.equal(replay(anchor, { ...browser, attempt: '1' }, { ...browser, pin: 'A' }).ready, false);
    assert.equal(replay(anchor, browser).ready, true);
    assert.equal(replay(rollback, browser, anchor).ready, false);
    assert.equal(replay(anchor, browser, { ...browser, state: 'refused' }).ready, false);
    assert.equal(replay(anchor, { ...browser, peer: 'outsider' }).ready, false);
    assert.throws(() => projectRolloutStage({ ...stage, peers: [] }, []));
    assert.throws(() => projectRolloutStage({ ...stage, peers: ['anchor', 'anchor'] }, []));
  });
});
