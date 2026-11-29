#!/usr/bin/env node
/**
 * Event-Driven Stitch SSE Notification Watcher (`scripts/verdant-stitch-watch.ts`)
 *
 * Subscribes to the authenticated GitHub Identity Stream's live Stitch SSE relay
 * (`https://ntfy.sh/<syncTopic>/sse`) and exits immediately with JSON on stdout the
 * moment any external participant (human or peer agent) sends a message, decision,
 * proposal, approval, or creates a new thread.
 *
 * Paired with reactive background task wakeup, this allows the agent to be notified
 * automatically and reply live inside VerdantUI without polling or manual pings.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STITCH_RELAY_URL,
  VerdantMcpRuntime,
  type IdentityStreamDocument,
  type UniversalThreadEvent,
} from './verdant-mcp-server';

interface WatchCursor {
  readonly seenEventIds: readonly string[];
  readonly updatedAt: string;
}

function loadCursor(cursorPath: string): Set<string> {
  if (!existsSync(cursorPath)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(cursorPath, 'utf8')) as WatchCursor;
    return new Set(Array.isArray(parsed.seenEventIds) ? parsed.seenEventIds : []);
  } catch {
    return new Set();
  }
}

function saveCursor(cursorPath: string, seen: ReadonlySet<string>): void {
  mkdirSync(dirname(cursorPath), { recursive: true });
  const doc: WatchCursor = {
    seenEventIds: Array.from(seen).slice(-2000),
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(cursorPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

function loadStreamConfig(dataDir: string): { readonly syncTopic: string; readonly stitchRelay: string } | null {
  const path = join(dataDir, 'github-stream.json');
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as {
      readonly doc?: IdentityStreamDocument;
    };
    if (parsed.doc?.syncTopic) {
      return {
        syncTopic: parsed.doc.syncTopic,
        stitchRelay: parsed.doc.stitchRelay || STITCH_RELAY_URL,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function readAllPersistedEvents(dataDir: string, threadIds: readonly string[]): UniversalThreadEvent[] {
  const threadsDir = join(dataDir, 'threads');
  const all: UniversalThreadEvent[] = [];
  for (const tid of threadIds) {
    const p = join(threadsDir, `${tid}.jsonl`);
    if (!existsSync(p)) continue;
    const lines = readFileSync(p, 'utf8').split('\n').filter((l) => l.trim().length > 0);
    for (const line of lines) {
      try {
        all.push(JSON.parse(line) as UniversalThreadEvent);
      } catch {
        // Ignore malformed line
      }
    }
  }
  return all;
}

export function extractExternalUnreadEvents(
  events: readonly UniversalThreadEvent[],
  selfPrismId: string,
  seen: ReadonlySet<string>,
): readonly UniversalThreadEvent[] {
  return events.filter((ev) => ev.senderPrismId !== selfPrismId && !seen.has(ev.id));
}

async function watchForNextIncoming(cwd = process.cwd()): Promise<void> {
  const root = resolve(cwd);
  const dataDir = join(root, '.verdant', 'mcp');
  const cursorPath = join(dataDir, 'watch-cursor.json');
  const runtime = new VerdantMcpRuntime({ cwd: root });
  const identity = await runtime.ensureInitialized();

  let streamCfg = loadStreamConfig(dataDir);
  if (!streamCfg) {
    const synced = await runtime.syncGitHubIdentityStream();
    streamCfg = {
      syncTopic: synced.syncTopic,
      stitchRelay: synced.stitchRelay || STITCH_RELAY_URL,
    };
  }

  const seen = loadCursor(cursorPath);
  const firstRun = !existsSync(cursorPath);

  // 1. Poll once on startup so messages sent while re-arming are never missed
  const initialPoll = await runtime.pollAndAdvance();
  const initialEvents = readAllPersistedEvents(
    dataDir,
    initialPoll.threads.map((t) => t.id),
  );
  if (firstRun) {
    for (const ev of initialEvents) {
      seen.add(ev.id);
    }
    saveCursor(cursorPath, seen);
  } else {
    const unread = extractExternalUnreadEvents(initialEvents, identity.prismId, seen);
    if (unread.length > 0) {
      for (const ev of initialEvents) seen.add(ev.id);
      saveCursor(cursorPath, seen);
      process.stdout.write(
        `${JSON.stringify(
          {
            source: 'startup-poll',
            unread,
            advanced: initialPoll.advanced,
            refused: initialPoll.refused,
          },
          null,
          2,
        )}\n`,
      );
      return;
    }
  }

  const relayBase = streamCfg.stitchRelay.replace(/\/+$/, '');
  const sseUrl = `${relayBase}/${encodeURIComponent(streamCfg.syncTopic)}/sse?since=latest`;

  // 2. Listen live on the Stitch SSE stream with automatic reconnect
  while (true) {
    try {
      const res = await fetch(sseUrl, {
        headers: { Accept: 'text/event-stream' },
      });
      if (!res.ok || !res.body) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx = buffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          nlIdx = buffer.indexOf('\n');

          if (!line.startsWith('data:')) continue;
          const rawData = line.slice(5).trim();
          if (!rawData) continue;

          let frame: { readonly event?: string; readonly message?: string } | null = null;
          try {
            frame = JSON.parse(rawData) as { readonly event?: string; readonly message?: string };
          } catch {
            continue;
          }
          if (frame?.event !== 'message' || typeof frame.message !== 'string') continue;

          let payload: {
            readonly type?: string;
            readonly event?: UniversalThreadEvent;
            readonly thread?: {
              readonly id: string;
              readonly title: string;
              readonly participants?: readonly { readonly prismId: string }[];
            };
          } | null = null;
          try {
            payload = JSON.parse(frame.message) as {
              readonly type?: string;
              readonly event?: UniversalThreadEvent;
              readonly thread?: {
                readonly id: string;
                readonly title: string;
                readonly participants?: readonly { readonly prismId: string }[];
              };
            };
          } catch {
            continue;
          }

          if (
            payload?.type === 'verdant/thread-created/1' &&
            payload.thread?.id &&
            !seen.has(`thread:${payload.thread.id}`) &&
            payload.thread.participants?.some((p) => p.prismId === identity.prismId)
          ) {
            await reader.cancel().catch(() => {});
            const polled = await runtime.pollAndAdvance(payload.thread.id);
            seen.add(`thread:${payload.thread.id}`);
            saveCursor(cursorPath, seen);
            process.stdout.write(
              `${JSON.stringify(
                {
                  source: 'sse-thread-created',
                  thread: payload.thread,
                  advanced: polled.advanced,
                  refused: polled.refused,
                },
                null,
                2,
              )}\n`,
            );
            return;
          }

          if (
            payload?.type === 'verdant/thread-event/1' &&
            payload.event &&
            payload.event.senderPrismId !== identity.prismId &&
            !seen.has(payload.event.id)
          ) {
            await reader.cancel().catch(() => {});
            const polled = await runtime.pollAndAdvance(payload.event.threadId);
            const persisted = polled.events ?? [];
            const newlyUnread = extractExternalUnreadEvents(persisted, identity.prismId, seen);
            const finalUnread = newlyUnread.some((e) => e.id === payload.event!.id)
              ? newlyUnread
              : [...newlyUnread, payload.event];
            for (const ev of persisted) seen.add(ev.id);
            seen.add(payload.event.id);
            saveCursor(cursorPath, seen);

            process.stdout.write(
              `${JSON.stringify(
                {
                  source: 'sse-live',
                  unread: finalUnread,
                  advanced: polled.advanced,
                  refused: polled.refused,
                },
                null,
                2,
              )}\n`,
            );
            return;
          }
        }
      }
    } catch {
      // Transient SSE disconnect — poll once and reconnect cleanly
    }

    const reconnectPoll = await runtime.pollAndAdvance();
    const reconnectEvents = readAllPersistedEvents(
      dataDir,
      reconnectPoll.threads.map((t) => t.id),
    );
    const unreadAfterReconnect = extractExternalUnreadEvents(
      reconnectEvents,
      identity.prismId,
      seen,
    );
    if (unreadAfterReconnect.length > 0) {
      for (const ev of reconnectEvents) seen.add(ev.id);
      saveCursor(cursorPath, seen);
      process.stdout.write(
        `${JSON.stringify(
          {
            source: 'reconnect-poll',
            unread: unreadAfterReconnect,
            advanced: reconnectPoll.advanced,
            refused: reconnectPoll.refused,
          },
          null,
          2,
        )}\n`,
      );
      return;
    }

    await new Promise((r) => setTimeout(r, 2000));
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  watchForNextIncoming(process.cwd()).catch((err) => {
    console.error(`verdant-stitch-watch: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
