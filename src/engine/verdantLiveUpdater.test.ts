import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  LIVE_BUNDLE_SCHEMA,
  VerdantLiveUpdater,
  isSameBrowserBundle,
  parseLiveBundleManifest,
  projectPeerRollout,
  type LiveBundleManifest,
  type PeerRolloutReceipt,
  type UnmountAppOptions,
  type VerdantAppHostApi,
  type VerdantAppModule,
} from './verdantLiveUpdater';

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makeFakeResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 304 ? null : body, {
    status,
    headers,
  });
}

describe('VerdantLiveUpdater — verified zero-reload hot-swap engine', () => {
  const fakeContainer = {} as HTMLElement;

  it('refuses tampered JS or CSS bytes when SHA-256 does not match live-bundle.json', async () => {
    const jsBody = 'export function mountVerdantApp() {}';
    const goodSha = sha256(jsBody);
    const badJsBody = 'export function mountVerdantApp() { /* TAMPERED */ }';

    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-1',
      version: '0.15.1',
      entryJs: './assets/appEntry-v1.js',
      entryJsSha256: goodSha,
      entryCss: [],
      cssSha256: {},
      workerSha256: sha256('worker-v1'),
    };
    const manifestV2: LiveBundleManifest = {
      ...manifestV1,
      rev: 'rev-2',
      entryJs: './assets/appEntry-v2.js',
      entryJsSha256: goodSha, // expects goodSha, server returns tampered badJsBody
    };

    let importCalled = false;
    const modV1: VerdantAppModule = {
      mountVerdantApp: () => ({ unmount: () => {} }),
    };

    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      initialModule: modV1,
      initialManifest: manifestV1,
      autoStart: false,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('live-bundle.json')) {
          return makeFakeResponse(JSON.stringify(manifestV2));
        }
        return makeFakeResponse(badJsBody);
      }) as typeof fetch,
      importModuleImpl: async () => {
        importCalled = true;
        return modV1;
      },
      swapStylesheetsImpl: async () => () => {},
    });

    const swapped = await updater.checkNow();
    assert.equal(swapped, false);
    assert.equal(importCalled, false);
    assert.equal(updater.getSnapshot().currentRev, 'rev-1');
    assert.match(updater.getSnapshot().lastError ?? '', /SHA-256 mismatch/);
    updater.dispose();
  });

  it('atomically swaps verified bundle, commits CSS, preserves warm worker on UI-only update, and resets worker when workerSha256 changes', async () => {
    const jsV2 = 'export const rev = 2;';
    const cssV2 = 'body { color: #0f5132; }';
    const jsV3 = 'export const rev = 3;';
    const workerV1Sha = sha256('worker-v1');
    const workerV2Sha = sha256('worker-v2');

    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-1',
      version: '0.15.1',
      entryJs: './assets/appEntry-v1.js',
      entryJsSha256: sha256('v1'),
      entryCss: [],
      cssSha256: {},
      workerSha256: workerV1Sha,
    };
    const manifestV2: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-2',
      version: '0.15.2',
      entryJs: './assets/appEntry-v2.js',
      entryJsSha256: sha256(jsV2),
      entryCss: ['./assets/appEntry-v2.css'],
      cssSha256: { './assets/appEntry-v2.css': sha256(cssV2) },
      workerSha256: workerV1Sha, // unchanged -> preserve warm WASM worker!
    };
    const manifestV3: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-3',
      version: '0.15.3',
      entryJs: './assets/appEntry-v3.js',
      entryJsSha256: sha256(jsV3),
      entryCss: [],
      cssSha256: {},
      workerSha256: workerV2Sha, // changed -> reset worker cleanly!
    };

    const events: string[] = [];
    const unmountOpts: Array<UnmountAppOptions | undefined> = [];
    const makeMod = (label: string): VerdantAppModule => ({
      mountVerdantApp: () => {
        events.push(`mount:${label}`);
        return {
          unmount: (opts) => {
            events.push(`unmount:${label}`);
            unmountOpts.push(opts);
          },
        };
      },
    });

    let activeManifest = manifestV2;
    let activeEtag = '"etag-2"';
    let lastIfNoneMatch: string | null = null;

    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      initialModule: makeMod('v1'),
      initialManifest: manifestV1,
      autoStart: false,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.includes('live-bundle.json')) {
          const reqHeaders = (init?.headers ?? {}) as Record<string, string>;
          lastIfNoneMatch = reqHeaders['If-None-Match'] ?? null;
          if (lastIfNoneMatch === activeEtag) {
            return makeFakeResponse('', 304);
          }
          return makeFakeResponse(JSON.stringify(activeManifest), 200, { etag: activeEtag });
        }
        if (u.includes('appEntry-v2.js')) return makeFakeResponse(jsV2);
        if (u.includes('appEntry-v2.css')) return makeFakeResponse(cssV2);
        if (u.includes('appEntry-v3.js')) return makeFakeResponse(jsV3);
        return makeFakeResponse('not found', 404);
      }) as typeof fetch,
      importModuleImpl: async (url) => (url.includes('v3') ? makeMod('v3') : makeMod('v2')),
      swapStylesheetsImpl: async (m) => () => {
        events.push(`css-commit:${m.rev}`);
      },
    });

    // 1. UI-only update -> hot-swaps and preserves warm worker
    assert.equal(await updater.checkNow(), true);
    assert.equal(updater.getSnapshot().currentRev, 'rev-2');
    assert.equal(updater.getSnapshot().swapCount, 1);
    assert.equal(updater.getSnapshot().preservedWorker, true);
    assert.deepEqual(events, ['mount:v1', 'unmount:v1', 'mount:v2', 'css-commit:rev-2']);
    assert.equal(unmountOpts[0]?.preserveWorker, true);

    // 2. Repeated check with same ETag short-circuits on 304 Not Modified
    assert.equal(await updater.checkNow(), false);
    assert.equal(lastIfNoneMatch, '"etag-2"');
    assert.equal(updater.getSnapshot().swapCount, 1);

    // 3. Worker-changing update -> hot-swaps with preserveWorker=false
    activeManifest = manifestV3;
    activeEtag = '"etag-3"';
    assert.equal(await updater.checkNow(), true);
    assert.equal(updater.getSnapshot().currentRev, 'rev-3');
    assert.equal(updater.getSnapshot().swapCount, 2);
    assert.equal(updater.getSnapshot().preservedWorker, false);
    assert.equal(unmountOpts[1]?.preserveWorker, false);

    updater.dispose();
  });

  it('defers swap while app is busy and applies immediately once idle or explicitly triggered', async () => {
    const jsV2 = 'export const rev = 2;';
    let busy = true;
    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-1',
      version: '0.15.1',
      entryJs: './assets/appEntry-v1.js',
      entryJsSha256: sha256('v1'),
      entryCss: [],
      cssSha256: {},
    };
    const manifestV2: LiveBundleManifest = {
      ...manifestV1,
      rev: 'rev-2',
      entryJs: './assets/appEntry-v2.js',
      entryJsSha256: sha256(jsV2),
    };

    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      initialModule: {
        mountVerdantApp: () => ({
          isBusy: () => busy,
          unmount: () => {},
        }),
      },
      initialManifest: manifestV1,
      autoStart: false,
      typingIdleMs: 500,
      fetchImpl: (async (input: RequestInfo | URL) =>
        String(input).includes('live-bundle.json')
          ? makeFakeResponse(JSON.stringify(manifestV2))
          : makeFakeResponse(jsV2)) as typeof fetch,
      importModuleImpl: async () => ({
        mountVerdantApp: () => ({ unmount: () => {} }),
      }),
      swapStylesheetsImpl: async () => () => {},
    });

    // While busy, update is pre-warmed & deferred without interrupting the active session
    assert.equal(await updater.checkNow(), false);
    assert.equal(updater.getSnapshot().status, 'deferred');
    assert.equal(updater.getSnapshot().currentRev, 'rev-1');
    assert.equal(updater.getSnapshot().pendingRev, 'rev-2');

    // Once idle, next check applies the already-prepared bundle cleanly
    busy = false;
    assert.equal(await updater.checkNow(), true);
    assert.equal(updater.getSnapshot().status, 'updated');
    assert.equal(updater.getSnapshot().currentRev, 'rev-2');
    assert.equal(updater.getSnapshot().pendingRev, null);
    updater.dispose();
  });

  it('rolls back and quarantines a failing revision on mount throw or runtime crash within health window', async () => {
    const jsBad = 'export const bad = true;';
    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-1',
      version: '0.15.1',
      entryJs: './assets/appEntry-v1.js',
      entryJsSha256: sha256('v1'),
      entryCss: [],
      cssSha256: {},
    };
    const manifestBadMount: LiveBundleManifest = {
      ...manifestV1,
      rev: 'rev-bad-mount',
      entryJs: './assets/appEntry-bad-mount.js',
      entryJsSha256: sha256(jsBad),
    };
    const manifestBadRuntime: LiveBundleManifest = {
      ...manifestV1,
      rev: 'rev-bad-runtime',
      entryJs: './assets/appEntry-bad-runtime.js',
      entryJsSha256: sha256(jsBad),
    };

    let v1MountCount = 0;
    let capturedHost: VerdantAppHostApi | null = null;
    const modV1: VerdantAppModule = {
      mountVerdantApp: () => {
        v1MountCount++;
        return { unmount: () => {} };
      },
    };

    let servedManifest = manifestBadMount;
    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      initialModule: modV1,
      initialManifest: manifestV1,
      autoStart: false,
      healthWindowMs: 3_000,
      fetchImpl: (async (input: RequestInfo | URL) =>
        String(input).includes('live-bundle.json')
          ? makeFakeResponse(JSON.stringify(servedManifest))
          : makeFakeResponse(jsBad)) as typeof fetch,
      importModuleImpl: async (url) => {
        if (url.includes('bad-mount')) {
          return {
            mountVerdantApp: () => {
              throw new Error('boom on mount');
            },
          };
        }
        return {
          mountVerdantApp: (_c, host) => {
            capturedHost = host;
            return { unmount: () => {} };
          },
        };
      },
      swapStylesheetsImpl: async () => () => {},
    });

    // 1. Synchronous mount failure -> automatic rollback to rev-1 & quarantine rev-bad-mount
    assert.equal(await updater.checkNow(), false);
    assert.equal(updater.getSnapshot().status, 'rolled-back');
    assert.equal(updater.getSnapshot().currentRev, 'rev-1');
    assert.ok(updater.getSnapshot().quarantinedRevs.includes('rev-bad-mount'));
    assert.equal(v1MountCount, 2);

    // Retrying quarantined rev-bad-mount is skipped cleanly
    assert.equal(await updater.checkNow(), false);
    assert.equal(v1MountCount, 2);

    // 2. Runtime error inside health window -> automatic rollback & quarantine rev-bad-runtime
    servedManifest = manifestBadRuntime;
    assert.equal(await updater.checkNow(), true);
    assert.equal(updater.getSnapshot().currentRev, 'rev-bad-runtime');
    capturedHost!.onRuntimeError(new Error('render crash after mount'));
    assert.equal(updater.getSnapshot().status, 'rolled-back');
    assert.equal(updater.getSnapshot().currentRev, 'rev-1');
    assert.ok(updater.getSnapshot().quarantinedRevs.includes('rev-bad-runtime'));
    assert.equal(v1MountCount, 3);

    updater.dispose();
  });

  it('rejects cross-origin or path-traversal URLs in live-bundle.json', () => {
    assert.throws(
      () =>
        parseLiveBundleManifest({
          schema: LIVE_BUNDLE_SCHEMA,
          rev: 'rev-evil',
          version: '1.0.0',
          entryJs: 'https://evil.example/app.js',
          entryJsSha256: sha256('x'),
          entryCss: [],
          cssSha256: {},
        }),
      /same-origin relative/,
    );
  });

  it('skips hot-swap when browser JS/CSS/worker digests are identical even if rev changed', async () => {
    const jsSha = sha256('same-browser-entry');
    const cssSha = sha256('same-browser-css');
    const workerSha = sha256('same-worker');

    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-a',
      version: '0.16.0',
      entryJs: './assets/appEntry-same.js',
      entryJsSha256: jsSha,
      entryCss: ['./assets/appEntry-same.css'],
      cssSha256: { './assets/appEntry-same.css': cssSha },
      workerSha256: workerSha,
    };
    const manifestV2SameCode: LiveBundleManifest = {
      ...manifestV1,
      rev: 'rev-b', // metadata/script-only commit bumped rev, browser code unchanged
      commit: 'backend-only-commit',
    };

    assert.equal(isSameBrowserBundle(manifestV1, manifestV2SameCode), true);

    let unmountCalls = 0;
    let importCalls = 0;
    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      initialModule: {
        mountVerdantApp: () => ({
          unmount: () => {
            unmountCalls += 1;
          },
        }),
      },
      initialManifest: manifestV1,
      autoStart: false,
      fetchImpl: (async () => makeFakeResponse(JSON.stringify(manifestV2SameCode))) as typeof fetch,
      importModuleImpl: async () => {
        importCalls += 1;
        return { mountVerdantApp: () => ({ unmount: () => {} }) };
      },
      swapStylesheetsImpl: async () => () => {},
    });

    const swapped = await updater.checkNow();
    assert.equal(swapped, false);
    assert.equal(importCalls, 0);
    assert.equal(unmountCalls, 0);
    assert.equal(updater.getSnapshot().swapCount, 0);
    assert.equal(updater.getSnapshot().currentRev, 'rev-b');
    updater.dispose();
  });

  it('projects monotonic peer rollout receipts across all 7 replay and conflict cases', () => {
    const target = { peer: 'prism:afflom-27bcb0c3', attempt: '1', pin: 'rev-rel-1' };

    // 1. No observations yet -> awaiting-evidence
    assert.equal(projectPeerRollout(target, []), 'awaiting-evidence');

    // 2. Observations for wrong peer, attempt, or pin are ignored
    assert.equal(
      projectPeerRollout(target, [
        { peer: 'prism:other', attempt: '1', pin: 'rev-rel-1', ordinal: 1, state: 'healthy' },
        { peer: 'prism:afflom-27bcb0c3', attempt: '2', pin: 'rev-rel-1', ordinal: 1, state: 'healthy' },
        { peer: 'prism:afflom-27bcb0c3', attempt: '1', pin: 'rev-other', ordinal: 1, state: 'healthy' },
      ]),
      'awaiting-evidence',
    );

    // 3. Staged receipt at ordinal 0
    assert.equal(
      projectPeerRollout(target, [{ ...target, ordinal: 0, state: 'staged' }]),
      'staged',
    );

    // 4. Duplicate healthy receipts at ordinal 1 converge cleanly
    assert.equal(
      projectPeerRollout(target, [
        { ...target, ordinal: 0, state: 'staged' },
        { ...target, ordinal: 1, state: 'healthy' },
        { ...target, ordinal: 1, state: 'healthy' },
      ]),
      'healthy',
    );

    // 5. Out-of-order / stale replayed healthy (ordinal 1) NEVER overrides rolled-back (ordinal 2)
    assert.equal(
      projectPeerRollout(target, [
        { ...target, ordinal: 2, state: 'rolled-back' },
        { ...target, ordinal: 1, state: 'healthy' },
        { ...target, ordinal: 0, state: 'staged' },
      ]),
      'rolled-back',
    );

    // 6. Conflicting states at the same highest ordinal -> unresolved
    assert.equal(
      projectPeerRollout(target, [
        { ...target, ordinal: 0, state: 'staged' },
        { ...target, ordinal: 2, state: 'healthy' },
        { ...target, ordinal: 2, state: 'rolled-back' },
      ]),
      'unresolved',
    );

    // 7. Invalid ordinal (negative, float, or non-number) -> unresolved; missing identity throws
    assert.equal(
      projectPeerRollout(target, [{ ...target, ordinal: -1, state: 'staged' }]),
      'unresolved',
    );
    assert.equal(
      projectPeerRollout(target, [{ ...target, ordinal: 1.5, state: 'healthy' }]),
      'unresolved',
    );
    assert.throws(() => projectPeerRollout({ peer: '', attempt: '1', pin: 'rev-rel-1' }, []), /Missing rollout identity/);
  });

  it('emits monotonic staged (0) -> healthy (1) -> rolled-back (2) receipts during live rollback', async () => {
    const jsBody = 'export function mountVerdantApp() { /* v2 crash in health window */ }';
    const jsSha = sha256(jsBody);
    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-1',
      version: '0.17.0',
      entryJs: './assets/v1.js',
      entryJsSha256: sha256('v1'),
      entryCss: [],
      cssSha256: {},
    };
    const manifestV2: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-2-crash',
      version: '0.17.1',
      entryJs: './assets/v2.js',
      entryJsSha256: jsSha,
      entryCss: [],
      cssSha256: {},
    };

    let capturedHost: VerdantAppHostApi | null = null;
    const receipts: PeerRolloutReceipt[] = [];

    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      peerPrismId: 'prism:afflom-27bcb0c3',
      onRolloutReceipt: (r) => receipts.push(r),
      initialModule: {
        mountVerdantApp: () => ({ unmount: () => {} }),
      },
      initialManifest: manifestV1,
      autoStart: false,
      healthWindowMs: 5_000,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('live-bundle.json')) return makeFakeResponse(JSON.stringify(manifestV2));
        return makeFakeResponse(jsBody);
      }) as typeof fetch,
      importModuleImpl: async () => ({
        mountVerdantApp: (_el, host) => {
          capturedHost = host;
          return { unmount: () => {} };
        },
      }),
      swapStylesheetsImpl: async () => () => {},
    });

    assert.equal(await updater.checkNow(), true);
    assert.equal(receipts.length, 2);
    assert.deepEqual(
      receipts.map((r) => [r.peer, r.attempt, r.pin, r.ordinal, r.state]),
      [
        ['prism:afflom-27bcb0c3', '1', 'rev-2-crash', 0, 'staged'],
        ['prism:afflom-27bcb0c3', '1', 'rev-2-crash', 1, 'healthy'],
      ],
    );

    // Crash inside health window -> emits ordinal 2 rolled-back
    capturedHost!.onRuntimeError(new Error('health window crash'));
    assert.equal(receipts.length, 3);
    assert.equal(receipts[2].ordinal, 2);
    assert.equal(receipts[2].state, 'rolled-back');
    assert.equal(receipts[2].reason, 'health window crash');

    // Replaying the earlier healthy receipt (ordinal 1) after rollback (ordinal 2) keeps state rolled-back
    const replayedStream = [...updater.getRolloutReceipts(), receipts[1]];
    assert.equal(
      projectPeerRollout({ peer: 'prism:afflom-27bcb0c3', attempt: '1', pin: 'rev-2-crash' }, replayedStream),
      'rolled-back',
    );
    updater.dispose();
  });

  it('applies verified Release Pin manifests pushed over IPNS/WebRTC without polling live-bundle.json', async () => {
    const jsBody = 'export function mountVerdantApp() { /* pushed via IPNS */ }';
    const jsSha = sha256(jsBody);
    const manifestV1: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-1',
      version: '0.17.0',
      entryJs: './assets/v1.js',
      entryJsSha256: sha256('v1'),
      entryCss: [],
      cssSha256: {},
    };
    const pushedManifest: LiveBundleManifest = {
      schema: LIVE_BUNDLE_SCHEMA,
      rev: 'rev-ipns-2',
      version: '0.17.2',
      entryJs: './assets/v2-ipns.js',
      entryJsSha256: jsSha,
      entryCss: [],
      cssSha256: {},
    };

    const receipts: PeerRolloutReceipt[] = [];
    const updater = new VerdantLiveUpdater({
      container: fakeContainer,
      peerPrismId: 'prism:browser-ipns',
      onRolloutReceipt: (r) => receipts.push(r),
      initialModule: { mountVerdantApp: () => ({ unmount: () => {} }) },
      initialManifest: manifestV1,
      autoStart: false,
      fetchImpl: (async (input: RequestInfo | URL) => {
        if (String(input).includes('live-bundle.json')) {
          throw new Error('must not poll live-bundle.json on pushed manifest');
        }
        return makeFakeResponse(jsBody);
      }) as typeof fetch,
      importModuleImpl: async () => ({ mountVerdantApp: () => ({ unmount: () => {} }) }),
      swapStylesheetsImpl: async () => () => {},
    });

    const swapped = await updater.applyVerifiedManifest(pushedManifest);
    assert.equal(swapped, true);
    assert.equal(updater.getSnapshot().currentRev, 'rev-ipns-2');
    assert.deepEqual(
      receipts.map((r) => [r.ordinal, r.state]),
      [
        [0, 'staged'],
        [1, 'healthy'],
      ],
    );
    updater.dispose();
  });
});
