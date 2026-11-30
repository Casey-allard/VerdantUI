#!/usr/bin/env node
/**
 * Persistent Verdant Chat <-> Antigravity Bridge Daemon (`scripts/verdant-stitch-bridge.ts`)
 *
 * Continuous, always-on event-driven bridge designed to run either:
 *   1. As a native Antigravity continuous Sidecar (`~/.gemini/config/sidecars/verdant-chat-bridge/sidecar.json`,
 *      `restart_policy: "always"`), surviving across conversations and restarts, OR
 *   2. As a long-lived session daemon (`npm run bridge`) bound to the active conversation.
 *
 * How it works:
 *   - Maintains ONE persistent, auto-reconnecting SSE stream on the GitHub Identity Stream
 *     Stitch relay (`https://ntfy.sh/<syncTopic>/sse?since=latest`) with catch-up polling
 *     on startup and after any disconnect.
 *   - Persists a deduplication cursor (`.verdant/mcp/bridge-cursor.json`) so zero messages
 *     are ever missed or double-delivered.
 *   - Silently ingests emoji reactions without triggering noisy LLM wakeups.
 *   - On every real incoming human/peer message, decision, proposal, approval, or new
 *     thread inviting the agent:
 *       1. Runs `VerdantMcpRuntime.pollAndAdvance()` (persists state & mechanically
 *          advances any signed maintainer approvals).
 *       2. Pushes an async notification directly into the bound Antigravity conversation
 *          via `agentapi send-message` (falling back to `agentapi new-conversation` when
 *          no active conversation is bound).
 */

import { IPNS_READ_VIA_HOST } from '../src/engine/verdantGatewayRegistry';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_IPNS_ROUTING_URL,
  VerdantIpnsMailboxClient,
} from '../src/engine/verdantIpnsMailbox';
import {
  STITCH_RELAY_URL,
  VerdantMcpRuntime,
  type IdentityStreamDocument,
  type UniversalThreadEvent,
} from './verdant-mcp-server';

interface BridgeCursor {
  readonly seenIds: readonly string[];
  readonly updatedAt: string;
}

interface RelayMessagePayload {
  readonly type?: string;
  readonly event?: UniversalThreadEvent;
  readonly thread?: {
    readonly id: string;
    readonly title: string;
    readonly participants?: readonly { readonly prismId: string }[];
  };
}

interface BridgeTargetConfig {
  readonly conversationId: string;
  readonly updatedAt: string;
}

const DEFAULT_AGENTAPI_BIN =
  process.env.AGENTAPI_BIN || 'agentapi';

export function isActionableIncomingEvent(
  ev: UniversalThreadEvent,
  selfPrismId: string,
  seen: ReadonlySet<string>,
): boolean {
  if (ev.senderPrismId === selfPrismId) return false;
  if (seen.has(ev.id)) return false;
  // Silently ignore pure emoji reaction control frames and autonomous forgeQuery reads
  if (ev.kind === 'frame-update' && ev.data && 'reaction' in ev.data) return false;
  if (ev.data && 'forgeQuery' in ev.data) return false;
  return true;
}

export function formatAgentNotification(params: {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly events: readonly UniversalThreadEvent[];
  readonly advancedCount: number;
}): string {
  const lines = [
    `[Verdant Chat] Incoming update in thread "${params.threadTitle}" (${params.threadId}):`,
  ];
  for (const ev of params.events) {
    lines.push(
      `- [${ev.kind}] ${ev.senderPrismId} (${ev.id} at ${ev.at}): ${ev.body}`,
    );
  }
  if (params.advancedCount > 0) {
    lines.push(`- Mechanical advance closure executed for ${params.advancedCount} approval(s).`);
  }
  lines.push(
    `Reply directly in VerdantUI via verdant-mcp (\`verdant_thread_send\` to \`${params.threadId}\`).`,
  );
  return lines.join('\n');
}

function logEvent(logPath: string, level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>): void {
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(
      logPath,
      `${JSON.stringify({ at: new Date().toISOString(), level, msg, ...(meta ?? {}) })}\n`,
      'utf8',
    );
  } catch {
    // Ignore log write failure
  }
}

function loadCursor(cursorPath: string): Set<string> {
  if (!existsSync(cursorPath)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(cursorPath, 'utf8')) as BridgeCursor;
    return new Set(Array.isArray(parsed.seenIds) ? parsed.seenIds : []);
  } catch {
    return new Set();
  }
}

function saveCursor(cursorPath: string, seen: ReadonlySet<string>): void {
  mkdirSync(dirname(cursorPath), { recursive: true });
  const doc: BridgeCursor = {
    seenIds: Array.from(seen).slice(-3000),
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

function resolveTargetConversationId(dataDir: string, cliConvId?: string): string | null {
  const targetPath = join(dataDir, 'bridge-target.json');
  const explicit = cliConvId || process.env.ANTIGRAVITY_CONVERSATION_ID || null;
  if (explicit) {
    mkdirSync(dataDir, { recursive: true });
    const doc: BridgeTargetConfig = {
      conversationId: explicit,
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(targetPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
    return explicit;
  }
  if (existsSync(targetPath)) {
    try {
      const parsed = JSON.parse(readFileSync(targetPath, 'utf8')) as BridgeTargetConfig;
      if (parsed.conversationId) return parsed.conversationId;
    } catch {
      // Ignore corrupt file
    }
  }
  return null;
}

function readPersistedThreadEvents(dataDir: string, threadIds: readonly string[]): UniversalThreadEvent[] {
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

function deliverToAntigravity(params: {
  readonly dataDir: string;
  readonly cliConvId?: string;
  readonly title: string;
  readonly content: string;
  readonly logPath: string;
}): boolean {
  const targetId = resolveTargetConversationId(params.dataDir, params.cliConvId);
  if (!existsSync(DEFAULT_AGENTAPI_BIN)) {
    logEvent(params.logPath, 'warn', 'agentapi binary not found', { bin: DEFAULT_AGENTAPI_BIN });
    return false;
  }

  if (targetId) {
    try {
      execFileSync(
        DEFAULT_AGENTAPI_BIN,
        ['send-message', `--title=${params.title}`, targetId, params.content],
        { stdio: 'pipe', timeout: 15_000 },
      );
      logEvent(params.logPath, 'info', 'delivered via agentapi send-message', {
        targetId,
        title: params.title,
      });
      return true;
    } catch (err) {
      logEvent(params.logPath, 'warn', 'agentapi send-message failed; falling back to new-conversation', {
        targetId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  try {
    execFileSync(
      DEFAULT_AGENTAPI_BIN,
      ['new-conversation', `--title=${params.title}`, '--', params.content],
      { stdio: 'pipe', timeout: 15_000 },
    );
    logEvent(params.logPath, 'info', 'delivered via agentapi new-conversation', {
      title: params.title,
    });
    return true;
  } catch (err) {
    logEvent(params.logPath, 'error', 'agentapi delivery failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

function acquirePidLock(pidPath: string): void {
  mkdirSync(dirname(pidPath), { recursive: true });
  if (existsSync(pidPath)) {
    const oldPid = Number(readFileSync(pidPath, 'utf8').trim());
    if (Number.isInteger(oldPid) && oldPid > 0 && oldPid !== process.pid) {
      try {
        process.kill(oldPid, 0);
        // Existing bridge is alive — terminate it cleanly so the new invocation takes over
        process.kill(oldPid, 'SIGTERM');
      } catch {
        // Stale PID file
      }
    }
  }
  writeFileSync(pidPath, `${process.pid}\n`, 'utf8');
  const cleanup = () => {
    try {
      if (existsSync(pidPath) && readFileSync(pidPath, 'utf8').trim() === String(process.pid)) {
        unlinkSync(pidPath);
      }
    } catch {
      // Ignore
    }
  };
  process.on('exit', cleanup);
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
}

async function runPersistentBridge(options: {
  readonly cwd: string;
  readonly conversationId?: string;
}): Promise<void> {
  const root = resolve(options.cwd);
  const dataDir = join(root, '.verdant', 'mcp');
  const cursorPath = join(dataDir, 'bridge-cursor.json');
  const pidPath = join(dataDir, 'bridge.pid');
  const logPath = join(dataDir, 'bridge.log.jsonl');

  acquirePidLock(pidPath);
  const targetId = resolveTargetConversationId(dataDir, options.conversationId);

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

  const syncAndDeliverPending = async (seedOnly = false) => {
    const polled = await runtime.pollAndAdvance();
    const titleById = new Map(polled.threads.map((t) => [t.id, t.title]));
    const allEvents = readPersistedThreadEvents(
      dataDir,
      polled.threads.map((t) => t.id),
    );
    if (seedOnly) {
      for (const ev of allEvents) seen.add(ev.id);
      for (const t of polled.threads) seen.add(`thread:${t.id}`);
      saveCursor(cursorPath, seen);
      return;
    }

    const byThread = new Map<string, UniversalThreadEvent[]>();
    for (const ev of allEvents) {
      if (isActionableIncomingEvent(ev, identity.prismId, seen)) {
        const list = byThread.get(ev.threadId) ?? [];
        list.push(ev);
        byThread.set(ev.threadId, list);
      }
      seen.add(ev.id);
    }
    for (const t of polled.threads) seen.add(`thread:${t.id}`);
    saveCursor(cursorPath, seen);

    for (const [threadId, events] of byThread.entries()) {
      const threadTitle = titleById.get(threadId) ?? threadId;
      const content = formatAgentNotification({
        threadId,
        threadTitle,
        events,
        advancedCount: polled.advanced.length,
      });
      deliverToAntigravity({
        dataDir,
        cliConvId: options.conversationId,
        title: `Verdant Chat · ${threadTitle}`,
        content,
        logPath,
      });
    }
  };

  await syncAndDeliverPending(firstRun);
  logEvent(logPath, 'info', 'Verdant Chat Bridge started', {
    pid: process.pid,
    agentPrismId: identity.prismId,
    syncTopic: streamCfg.syncTopic,
    targetConversationId: targetId,
  });
  process.stdout.write(
    `verdant-stitch-bridge: ONLINE · pid=${process.pid} · transport=public-ipfs-ipns-v2 · topic=${streamCfg.syncTopic} · target=${targetId ?? 'auto'}\n`,
  );

  // Primary: public-IPFS IPNS V2 peer mailbox watcher (zero ntfy.sh dependency!)
  const ipnsClient = new VerdantIpnsMailboxClient({ routingUrl: DEFAULT_IPNS_ROUTING_URL, via: IPNS_READ_VIA_HOST });
  const loadPeerMailboxes = (): string[] => {
    // No default peers: mailboxes come only from this node's own configured peers file.
    const peers = new Set<string>();
    const peersPath = join(dataDir, 'ipns-peers.json');
    if (existsSync(peersPath)) {
      try {
        const raw = JSON.parse(readFileSync(peersPath, 'utf8')) as
          | readonly string[]
          | { readonly peers?: readonly string[] };
        const list = Array.isArray(raw)
          ? raw
          : raw && typeof raw === 'object' && 'peers' in raw && Array.isArray(raw.peers)
            ? raw.peers
            : [];
        for (const p of list) {
          if (typeof p === 'string' && /^k51[a-z0-9]+$/i.test(p.trim())) peers.add(p.trim());
        }
      } catch {
        // Ignore malformed peers file
      }
    }
    return Array.from(peers);
  };

  const pollPublicIpnsOnce = async () => {
    for (const peerName of loadPeerMailboxes()) {
      try {
        const res = await ipnsClient.pollPeerMailbox(peerName);
        for (const env of res.envelopes) {
          const relayPayload = (env.payload as { relayPayload?: RelayMessagePayload })?.relayPayload;
          if (relayPayload?.type === 'verdant/thread-event/1' && relayPayload.event) {
            const ev = relayPayload.event;
            if (!isActionableIncomingEvent(ev, identity.prismId, seen)) {
              seen.add(ev.id);
              saveCursor(cursorPath, seen);
              continue;
            }
            seen.add(ev.id);
            saveCursor(cursorPath, seen);
            deliverToAntigravity({
              dataDir,
              cliConvId: options.conversationId,
              title: `Verdant Chat (IPFS) · ${ev.threadId}`,
              content: formatAgentNotification({
                threadId: ev.threadId,
                threadTitle: ev.threadId,
                events: [ev],
                advancedCount: 0,
              }),
              logPath,
            });
          }
        }
      } catch {
        // Retry next cycle
      }
    }
  };
  void pollPublicIpnsOnce();
  const ipnsTimer = setInterval(() => {
    void pollPublicIpnsOnce();
  }, 12_000);
  ipnsTimer.unref?.();

  const relayBase = streamCfg.stitchRelay.replace(/\/+$/, '');
  const sseUrl = `${relayBase}/${encodeURIComponent(streamCfg.syncTopic)}/sse?since=latest`;
  let backoffMs = 1500;

  while (true) {
    try {
      const res = await fetch(sseUrl, { headers: { Accept: 'text/event-stream' } });
      if (!res.ok || !res.body) {
        logEvent(logPath, 'warn', 'SSE connect non-OK', { status: res.status });
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 15_000);
        continue;
      }

      backoffMs = 1500;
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

          let payload: RelayMessagePayload | null = null;
          try {
            payload = JSON.parse(frame.message) as RelayMessagePayload;
          } catch {
            continue;
          }

          if (
            payload?.type === 'verdant/thread-created/1' &&
            payload.thread?.id &&
            !seen.has(`thread:${payload.thread.id}`) &&
            payload.thread.participants?.some((p) => p.prismId === identity.prismId)
          ) {
            await runtime.pollAndAdvance(payload.thread.id);
            seen.add(`thread:${payload.thread.id}`);
            saveCursor(cursorPath, seen);
            deliverToAntigravity({
              dataDir,
              cliConvId: options.conversationId,
              title: `Verdant Chat · New Thread: ${payload.thread.title}`,
              content: `[Verdant Chat] You were invited to a new thread "${payload.thread.title}" (${payload.thread.id}). Reply via verdant-mcp (\`verdant_thread_send\`).`,
              logPath,
            });
            continue;
          }

          if (payload?.type === 'verdant/thread-event/1' && payload.event) {
            const ev = payload.event;
            if (!isActionableIncomingEvent(ev, identity.prismId, seen)) {
              seen.add(ev.id);
              saveCursor(cursorPath, seen);
              continue;
            }
            const polled = await runtime.pollAndAdvance(ev.threadId);
            const threadTitle =
              polled.threads.find((t) => t.id === ev.threadId)?.title ?? ev.threadId;
            for (const pEv of polled.events ?? []) seen.add(pEv.id);
            seen.add(ev.id);
            saveCursor(cursorPath, seen);

            deliverToAntigravity({
              dataDir,
              cliConvId: options.conversationId,
              title: `Verdant Chat · ${threadTitle}`,
              content: formatAgentNotification({
                threadId: ev.threadId,
                threadTitle,
                events: [ev],
                advancedCount: polled.advanced.length,
              }),
              logPath,
            });
          }
        }
      }
    } catch (err) {
      logEvent(logPath, 'warn', 'SSE stream interrupted; reconnecting', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // Catch up any events missed during reconnect
    try {
      await syncAndDeliverPending(false);
    } catch {
      // Retry next loop
    }
    await new Promise((r) => setTimeout(r, backoffMs));
    backoffMs = Math.min(backoffMs * 2, 15_000);
  }
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const cwdArg = process.argv.find((a) => a.startsWith('--cwd='))?.slice(6);
  const convArg = process.argv.find((a) => a.startsWith('--conversation='))?.slice(15);
  runPersistentBridge({
    cwd: cwdArg || process.cwd(),
    conversationId: convArg,
  }).catch((err) => {
    console.error(`verdant-stitch-bridge: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
