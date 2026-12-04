import { createServer, type ServerResponse } from 'node:http';
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createSignedAckEnvelope,
  verifyEnvelopeV2,
  type VerdantEnvelopeV2,
} from '../src/engine/verdantEnvelopeV2';
import { p256KeyThumbprint } from '../src/engine/verdantStitchSync';
import { hasGroupRecipients, pushTopic, type PairedPushRoute } from '../src/engine/verdantPairedChatPush';
import type { PrismInstanceIdentity } from '../src/engine/stitchKernelCustody';

interface Options {
  route: PairedPushRoute;
  identity: PrismInstanceIdentity;
  directory: string;
  browserOrigin: string;
  active(): boolean;
  acceptOwner(envelope: VerdantEnvelopeV2): Promise<void>;
  displayed(eventId: string, at: string): void;
}

// The already joined MCP process owns the loopback port, the queue and the chat grant.
export async function startPairedPushPeer(options: Options) {
  const { route, identity } = options;
  const g = route.grant;
  const topic = pushTopic(route);
  const pins = new Map([
    [g.ownerPrismId, p256KeyThumbprint(g.ownerPublicKeyJwk)!],
    [g.helperPrismId, p256KeyThumbprint(g.helperPublicKeyJwk)!],
  ]);
  const port = Number(new URL(route.url).port);
  mkdirSync(options.directory, { recursive: true, mode: 0o700 });
  const path = join(options.directory, 'paired-chat-push.sqlite');
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  db.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS frames(seq INTEGER PRIMARY KEY, topic TEXT NOT NULL, id TEXT UNIQUE NOT NULL, envelope TEXT NOT NULL); CREATE INDEX IF NOT EXISTS frames_topic ON frames(topic,seq); CREATE TABLE IF NOT EXISTS proofs(id TEXT PRIMARY KEY, expires INTEGER NOT NULL)',
  );
  const store = db.prepare('INSERT OR IGNORE INTO frames(topic,id,envelope) VALUES(?,?,?)');
  db.exec(
    'CREATE TABLE IF NOT EXISTS displayed(topic TEXT NOT NULL, id TEXT PRIMARY KEY, event_id TEXT NOT NULL, at TEXT NOT NULL)',
  );
  const after = db.prepare(
    'SELECT seq,envelope FROM frames WHERE topic=? AND seq>? ORDER BY seq LIMIT 16',
  );
  const streams = new Map<ServerResponse, () => void>();
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (req.headers.host !== '127.0.0.1:' + port || (origin && origin !== options.browserOrigin)) {
      res.writeHead(403).end();
      return;
    }
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    const streamPath = '/mailbox/' + encodeURIComponent(topic) + '/stream';
    if (req.url !== '/mailbox/envelope' && req.url !== '/mailbox/receipt' && req.url !== streamPath) {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      if (origin) res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST' || !options.active()) {
      res.writeHead(403).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const piece of req) {
        size += piece.length;
        if (size > 2 * 1024 * 1024) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(piece);
      }
      const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const checked = await verifyEnvelopeV2(raw, {
        allowedMembers: new Set(pins.keys()),
        knownKeyThumbprints: pins,
        requireKnownKey: true,
      });
      if (!checked.ok || checked.envelope.destinationKeyId !== topic || !options.active()) {
        res.writeHead(403).end();
        return;
      }
      const env = checked.envelope;
      if (req.url === '/mailbox/receipt') {
        const eventId = env.payload.eventId;
        if (
          env.senderPrismId !== g.ownerPrismId ||
          env.payloadKind !== 'ack' ||
          env.deliveryClass !== 'ephemeral' ||
          env.payload.op !== 'displayed' ||
          !env.inReplyTo ||
          typeof eventId !== 'string' ||
          !db
            .prepare(
              "SELECT 1 FROM frames WHERE topic=? AND id=? AND json_extract(envelope,'$.payload.eventId')=?",
            )
            .get(topic, env.inReplyTo, eventId)
        ) {
          res.writeHead(403).end();
          return;
        }
        const at = new Date().toISOString();
        if (
          db
            .prepare('INSERT OR IGNORE INTO displayed VALUES(?,?,?,?)')
            .run(topic, env.inReplyTo, eventId, at).changes
        )
          options.displayed(eventId, at);
        res.writeHead(204).end();
        return;
      }
      if (req.url === streamPath) {
        const since = env.payload.since;
        const expiry = Date.parse(env.expiresAt ?? '');
        if (
          env.senderPrismId !== g.ownerPrismId ||
          env.deliveryClass !== 'ephemeral' ||
          env.payloadKind !== 'ack' ||
          env.inReplyTo !== g.grantId ||
          env.payload.op !== 'open-chat-stream' ||
          !Number.isSafeInteger(since) ||
          (since as number) < 0 ||
          !(expiry > Date.now() && expiry <= Date.now() + 60000)
        ) {
          res.writeHead(403).end();
          return;
        }
        db.prepare('DELETE FROM proofs WHERE expires<=?').run(Date.now());
        if (!db.prepare('INSERT OR IGNORE INTO proofs VALUES (?,?)').run(env.id, expiry).changes) {
          res.writeHead(409).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
        res.write(': ready\n\n');
        let cursor = since as number,
          waiting = false;
        const pump = () => {
          if (waiting || res.destroyed) return;
          if (!options.active()) {
            res.end();
            return;
          }
          for (;;) {
            const rows = after.all(topic, cursor);
            if (!rows.length) return;
            for (const row of rows) {
              cursor = Number(row.seq);
              const canWrite = res.write('id: ' + cursor + '\ndata: ' + row.envelope + '\n\n');
              if (!canWrite) {
                waiting = true;
                res.once('drain', () => {
                  waiting = false;
                  pump();
                });
                return;
              }
            }
          }
        };
        streams.set(res, pump);
        res.on('close', () => streams.delete(res));
        pump();
        return;
      }
      const receiver = env.senderPrismId === g.ownerPrismId ? g.helperPrismId : g.ownerPrismId;
      const wire = env.payload.relayPayload as
        | {
            type?: string;
            sealedChat?: {
              schema?: string;
              threadId?: string;
              senderPrismId?: string;
              recipients?: Record<string, unknown>;
            };
          }
        | undefined;
      if (
        env.payloadKind !== 'mls-ciphertext' ||
        env.deliveryClass !== 'persistent' ||
        typeof env.payload.eventId !== 'string' ||
        wire?.type !== 'verdant/encrypted-chat/1' ||
        wire.sealedChat?.schema !== wire.type ||
        wire.sealedChat.threadId !== route.threadId ||
        wire.sealedChat.senderPrismId !== env.senderPrismId ||
        !wire.sealedChat.recipients?.[receiver] ||
        !hasGroupRecipients(route, wire.sealedChat.recipients)
      ) {
        res.writeHead(400).end();
        return;
      }
      if (env.senderPrismId === g.ownerPrismId) {
        await options.acceptOwner(env);
      } else {
        store.run(topic, env.id, JSON.stringify(env));
        for (const pump of streams.values()) pump();
      }
      const ack = await createSignedAckEnvelope(identity, env);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ack }));
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  try {
    await new Promise<void>((ok, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', ok);
    });
  } catch (err) {
    db.close();
    throw err;
  }
  return {
    async close() {
      for (const res of streams.keys()) res.end();
      await new Promise<void>((ok, fail) => server.close((err) => (err ? fail(err) : ok())));
      db.close();
    },
  };
}
