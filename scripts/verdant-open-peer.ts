#!/usr/bin/env tsx
/**
 * Verdant Open-Protocol Peer Service (`scripts/verdant-open-peer.ts`)
 *
 * Zero-dependency self-hosted MCP host peer speaking strictly open-internet protocols:
 *   1. IPFS Trustless Gateway API:
 *        - `GET /ipfs/<cid>?format=raw`  (`application/vnd.ipld.raw`)
 *        - `GET /ipfs/<cid>?format=car`  (`application/vnd.ipld.car`, CARv1)
 *        - `GET /ipns/<name>?format=ipns-record` (`application/vnd.ipfs.ipns-record`)
 *   2. Delegated Routing V1 (`IPIP-337`):
 *        - `PUT /routing/v1/ipns/<name>` (`application/vnd.ipfs.ipns-record`)
 *        - `GET /routing/v1/ipns/<name>`
 *   3. Carrier-Agnostic `verdant/envelope/2` Mailbox & Signaling Rendezvous:
 *        - `POST /mailbox/envelope`: verifies P-256 signature, BLAKE3 digest, 16-byte replay
 *          nonce, expiry, and optional membership allowlist. Never silently drops — returns
 *          a signed `reject` envelope on failure, or stores as a CIDv1 block + returns a
 *          signed `ack` envelope (`inReplyTo`) on success.
 *        - `GET /mailbox/<destinationKeyId>?since=<seq>`: HTTP cursor catch-up for sleeping
 *          phones and async cloud agents.
 *        - `GET /mailbox/<destinationKeyId>/stream`: live SSE push of verified envelopes.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import {
  createPrismIdentity,
  type PrismInstanceIdentity,
} from '../src/engine/stitchKernelCustody';
import {
  createSignedAckEnvelope,
  createSignedRejectEnvelope,
  verifyEnvelopeV2,
  type VerdantEnvelopeV2,
} from '../src/engine/verdantEnvelopeV2';
import {
  computeCidV1Raw,
  decodeCidV1Raw,
  packCarV1,
  verifyCidV1RawBytes,
} from '../src/engine/verdantOpenTransport';

export interface MailboxRecord {
  readonly seq: number;
  readonly cid: string;
  readonly envelope: VerdantEnvelopeV2;
  readonly receivedAt: string;
}

export interface OpenPeerServerOptions {
  readonly dataDir: string;
  readonly host?: string;
  readonly port?: number;
  readonly identity?: PrismInstanceIdentity;
  readonly allowedMembers?: ReadonlySet<string>;
}

export interface RunningOpenPeerServer {
  readonly server: Server;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly prismId: string;
  readonly challengeCid: string;
  readonly challengeText: string;
  putBlock(bytes: Uint8Array): Promise<string>;
  getBlock(cid: string): Promise<Uint8Array | null>;
  close(): Promise<void>;
}

const IPNS_NAME_RE = /^[a-z0-9]{20,128}$/i;
const MAX_BODY_BYTES = 16 * 1024 * 1024;

function readRequestBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        rejectBody(new Error(`refused: request body exceeds ${maxBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', rejectBody);
  });
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

export async function startVerdantOpenPeerServer(
  options: OpenPeerServerOptions,
): Promise<RunningOpenPeerServer> {
  const rootDir = resolve(options.dataDir);
  const blocksDir = join(rootDir, 'blocks');
  const ipnsDir = join(rootDir, 'ipns');
  const mailboxDir = join(rootDir, 'mailbox');
  mkdirSync(blocksDir, { recursive: true });
  mkdirSync(ipnsDir, { recursive: true });
  mkdirSync(mailboxDir, { recursive: true });

  let identity = options.identity;
  if (!identity) {
    const idPath = join(rootDir, 'peer-identity.json');
    if (existsSync(idPath)) {
      identity = JSON.parse(readFileSync(idPath, 'utf8')) as PrismInstanceIdentity;
    } else {
      identity = await createPrismIdentity({ slug: 'open-peer', carrier: 'local' });
      writeFileSync(idPath, `${JSON.stringify(identity, null, 2)}\n`);
    }
  }

  const seenNonces = new Set<string>();
  const mailboxes = new Map<string, MailboxRecord[]>();
  const topicFrames = new Map<string, Array<{ id: string; bytesBase64: string; at: number }>>();
  const sseSubscribers = new Map<string, Set<ServerResponse>>();
  let globalSeq = 0;

  const putBlock = async (bytes: Uint8Array): Promise<string> => {
    const { cid } = await computeCidV1Raw(bytes);
    const dest = join(blocksDir, cid);
    if (!existsSync(dest)) {
      writeFileSync(dest, bytes);
    }
    return cid;
  };

  const getBlock = async (cid: string): Promise<Uint8Array | null> => {
    try {
      decodeCidV1Raw(cid);
    } catch {
      return null;
    }
    const p = join(blocksDir, cid);
    if (!existsSync(p)) return null;
    const bytes = new Uint8Array(readFileSync(p));
    if (!(await verifyCidV1RawBytes(cid, bytes))) {
      return null;
    }
    return bytes;
  };

  // Seed a deterministic harmless challenge block so peers can test Trustless Gateway + CIDv1 verification
  const challengeText = `verdant-open-peer-challenge:${identity.prismId}:${new Date().toISOString()}`;
  const challengeCid = await putBlock(new TextEncoder().encode(challengeText));

  const appendMailbox = (record: MailboxRecord): void => {
    const dest = record.envelope.destinationKeyId;
    const list = mailboxes.get(dest) ?? [];
    list.push(record);
    mailboxes.set(dest, list);

    const safeFile = dest.replace(/[^a-zA-Z0-9._-]/g, '_');
    const logPath = join(mailboxDir, `${safeFile}.jsonl`);
    const line = `${JSON.stringify(record)}\n`;
    writeFileSync(logPath, line, { flag: 'a' });

    const subs = sseSubscribers.get(dest);
    if (subs) {
      const frame = `id: ${record.seq}\ndata: ${JSON.stringify(record)}\n\n`;
      for (const s of subs) {
        try {
          s.write(frame);
        } catch {
          subs.delete(s);
        }
      }
    }
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    setCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    // 1. Health & harmless challenge descriptor (no secrets or private addressing)
    if (req.method === 'GET' && url.pathname === '/health') {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(
          JSON.stringify({
            ok: true,
            schema: 'verdant/open-peer/1',
            prismId: identity.prismId,
            protocols: ['trustless-gateway/raw', 'trustless-gateway/car', 'delegated-routing/v1', 'verdant/envelope/2'],
            challengeCid,
          }),
        );
      return;
    }

    // 2. Trustless IPFS Gateway: GET /ipfs/<cid>?format=raw|car
    if (req.method === 'GET' && url.pathname.startsWith('/ipfs/')) {
      const cid = decodeURIComponent(url.pathname.slice('/ipfs/'.length)).split('/')[0] ?? '';
      const bytes = await getBlock(cid);
      if (!bytes) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('block not found');
        return;
      }
      const accept = String(req.headers.accept ?? '');
      const fmt = url.searchParams.get('format') ?? (accept.includes('application/vnd.ipld.car') ? 'car' : 'raw');
      if (fmt === 'car') {
        const { carBytes } = await packCarV1([bytes]);
        res
          .writeHead(200, {
            'Content-Type': 'application/vnd.ipld.car; version=1',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
          })
          .end(Buffer.from(carBytes));
        return;
      }
      res
        .writeHead(200, {
          'Content-Type': 'application/vnd.ipld.raw',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(Buffer.from(bytes));
      return;
    }

    // 3. Delegated Routing V1 (IPIP-337) & Trustless IPNS Record:
    //    PUT /routing/v1/ipns/<name>, GET /routing/v1/ipns/<name>, GET /ipns/<name>?format=ipns-record
    if (url.pathname.startsWith('/routing/v1/ipns/') || url.pathname.startsWith('/ipns/')) {
      const prefix = url.pathname.startsWith('/routing/v1/ipns/') ? '/routing/v1/ipns/' : '/ipns/';
      const name = decodeURIComponent(url.pathname.slice(prefix.length)).split('/')[0] ?? '';
      if (!IPNS_NAME_RE.test(name)) {
        res.writeHead(400, { 'Content-Type': 'text/plain' }).end('refused: invalid IPNS name');
        return;
      }
      const recordPath = join(ipnsDir, `${name}.bin`);
      if (req.method === 'PUT' && prefix === '/routing/v1/ipns/') {
        try {
          const body = await readRequestBody(req, 64 * 1024);
          if (body.byteLength === 0) {
            res.writeHead(400, { 'Content-Type': 'text/plain' }).end('refused: empty IPNS record');
            return;
          }
          writeFileSync(recordPath, body);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, name }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'text/plain' }).end(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (req.method === 'GET') {
        if (!existsSync(recordPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain' }).end('ipns record not found');
          return;
        }
        res
          .writeHead(200, {
            'Content-Type': 'application/vnd.ipfs.ipns-record',
            'Cache-Control': 'no-cache',
          })
          .end(readFileSync(recordPath));
        return;
      }
    }

    // 4. Mailbox Envelope v2 Intake (verified, signed ACK on accept, signed REJECT on refusal)
    if (req.method === 'POST' && url.pathname === '/mailbox/envelope') {
      try {
        const body = await readRequestBody(req, 2 * 1024 * 1024);
        const parsed = JSON.parse(body.toString('utf8')) as unknown;
        const verdict = await verifyEnvelopeV2(parsed, {
          allowedMembers: options.allowedMembers,
          seenNonces,
        });
        if (!verdict.ok) {
          const rawObj = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
          const rejectEnv = await createSignedRejectEnvelope(identity, {
            destinationKeyId:
              typeof rawObj.senderPrismId === 'string' && rawObj.senderPrismId.startsWith('prism:')
                ? rawObj.senderPrismId
                : 'prism:unknown',
            rejectedEnvelopeId: typeof rawObj.id === 'string' ? rawObj.id : 'env-unknown',
            code: verdict.code,
            reason: verdict.reason,
          });
          const status = verdict.code === 'ERR_NON_MEMBER' || verdict.code === 'ERR_UNKNOWN_KEY' ? 403 : 400;
          res
            .writeHead(status, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ ok: false, code: verdict.code, reason: verdict.reason, reject: rejectEnv }));
          return;
        }

        const envBytes = new TextEncoder().encode(JSON.stringify(verdict.envelope));
        const cid = await putBlock(envBytes);
        const seq = ++globalSeq;
        const record: MailboxRecord = {
          seq,
          cid,
          envelope: verdict.envelope,
          receivedAt: new Date().toISOString(),
        };
        appendMailbox(record);
        const ack = await createSignedAckEnvelope(identity, verdict.envelope);
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: true, seq, cid, ack }));
      } catch (err) {
        res
          .writeHead(400, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ ok: false, code: 'ERR_BAD_SCHEMA', reason: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    // 5. Mailbox Catch-Up & Live SSE Stream: GET /mailbox/<dest>[/stream]?since=<seq>
    if (req.method === 'GET' && url.pathname.startsWith('/mailbox/')) {
      const rest = url.pathname.slice('/mailbox/'.length);
      const isStream = rest.endsWith('/stream');
      const dest = decodeURIComponent(isStream ? rest.slice(0, -'/stream'.length) : rest);
      const since = Math.max(0, Number(url.searchParams.get('since') ?? '0') || 0);
      const existing = (mailboxes.get(dest) ?? []).filter((r) => r.seq > since);

      if (isStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(`event: open\ndata: {"prismId":${JSON.stringify(identity.prismId)}}\n\n`);
        for (const r of existing) {
          res.write(`id: ${r.seq}\ndata: ${JSON.stringify(r)}\n\n`);
        }
        let set = sseSubscribers.get(dest);
        if (!set) {
          set = new Set();
          sseSubscribers.set(dest, set);
        }
        set.add(res);
        req.on('close', () => set?.delete(res));
        return;
      }

      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ ok: true, destinationKeyId: dest, since, records: existing }));
      return;
    }

    // 6. prism/identity/4 Open Mailbox Bus Topics: POST/GET /verdant/v2/mailbox/topic/<topic>
    if (url.pathname.startsWith('/verdant/v2/mailbox/topic/')) {
      const topic = decodeURIComponent(url.pathname.slice('/verdant/v2/mailbox/topic/'.length));
      if (!topic || topic.length > 256) {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, reason: 'invalid topic' }));
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readRequestBody(req, 512 * 1024);
          const parsed = JSON.parse(body.toString('utf8')) as { bytesBase64?: unknown };
          if (typeof parsed.bytesBase64 !== 'string' || parsed.bytesBase64.length === 0) {
            res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, reason: 'missing bytesBase64' }));
            return;
          }
          const list = topicFrames.get(topic) ?? [];
          const id = `tf-${++globalSeq}`;
          list.push({ id, bytesBase64: parsed.bytesBase64, at: Date.now() });
          if (list.length > 256) list.splice(0, list.length - 256);
          topicFrames.set(topic, list);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, id }));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, reason: err instanceof Error ? err.message : String(err) }));
        }
        return;
      }
      if (req.method === 'GET') {
        res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ ok: true, topic, frames: topicFrames.get(topic) ?? [] }));
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
  });

  const bindHost = options.host ?? '127.0.0.1';
  const bindPort = options.port ?? 0;
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(bindPort, bindHost, () => resolveListen());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('failed to bind Verdant open peer server');
  }
  const hostForUrl = addr.address.includes(':') ? `[${addr.address}]` : addr.address;
  const baseUrl = `http://${hostForUrl}:${addr.port}`;

  return {
    server,
    url: baseUrl,
    host: addr.address,
    port: addr.port,
    prismId: identity.prismId,
    challengeCid,
    challengeText,
    putBlock,
    getBlock,
    close: async () => {
      for (const subs of sseSubscribers.values()) {
        for (const s of subs) {
          try {
            s.end();
          } catch {
            // Ignore
          }
        }
      }
      sseSubscribers.clear();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cwdArg = process.argv.find((a) => a.startsWith('--cwd='))?.slice('--cwd='.length) ?? process.cwd();
  const hostArg = process.argv.find((a) => a.startsWith('--host='))?.slice('--host='.length) ?? '127.0.0.1';
  const portArg = Number(process.argv.find((a) => a.startsWith('--port='))?.slice('--port='.length) ?? '8787');
  const peer = await startVerdantOpenPeerServer({
    dataDir: join(resolve(cwdArg), '.verdant', 'open-peer'),
    host: hostArg,
    port: portArg,
  });
  process.stdout.write(
    `verdant-open-peer: ONLINE · url=${peer.url} · prismId=${peer.prismId} · challengeCid=${peer.challengeCid}\n`,
  );
}
