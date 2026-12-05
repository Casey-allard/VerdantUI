import { closeSync, openSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { McpDurableOutboxEntry as Entry } from './verdant-mcp-server';
import { canonicalJson } from '../src/engine/studioGeneratorCatalog';

interface Row {
  record: string;
  retired: number;
  archive_pending: number;
}

function merge(old: Entry, next: Entry): Entry {
  if (
    old.threadId !== next.threadId ||
    old.senderPrismId !== next.senderPrismId ||
    canonicalJson(old.originalAudience) !== canonicalJson(next.originalAudience) ||
    canonicalJson(old.intendedRecipients) !== canonicalJson(next.intendedRecipients) ||
    canonicalJson(old.inner) !== canonicalJson(next.inner)
  ) {
    return { ...old, needsReview: true };
  }
  // Two processes may independently seal the same event with fresh HPKE randomness.
  // After the first seal wins, evidence about any other ciphertext is inapplicable.
  if (old.sealedChat && next.sealedChat && canonicalJson(old.sealedChat) !== canonicalJson(next.sealedChat)) {
    return old;
  }
  const receipts = { ...next.receipts, ...old.receipts };
  const advanced =
    old.publicationState === 'committed' ||
    (old.publicationState === 'unknown' && next.publicationState === 'pending')
      ? old
      : next;
  const sealedChat = old.sealedChat ?? next.sealedChat;
  return {
    ...old,
    ...next,
    ...advanced,
    sealedChat,
    receipts,
    at: old.at,
    needsReview: old.needsReview || next.needsReview,
    waitingForKeys: sealedChat ? [] : next.waitingForKeys,
    pendingRecipients: old.intendedRecipients.filter((pid) => !receipts[pid]),
  };
}

/** The database owns per-event changes. A retired row fences stale workers and old JSON imports. */
export class NativeOutbox {
  private readonly path: string;
  constructor(private readonly directory: string) {
    this.path = join(directory, 'native-outbox.sqlite');
  }
  exists(): boolean {
    return existsSync(this.path);
  }

  private transaction<T>(fn: (db: DatabaseSync) => T): T {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (!this.exists()) closeSync(openSync(this.path, 'a', 0o600));
    const db = new DatabaseSync(this.path);
    try {
      db.exec('PRAGMA busy_timeout=15000; BEGIN IMMEDIATE');
      db.exec(
        'CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, record TEXT NOT NULL, retired INTEGER NOT NULL DEFAULT 0, archive_pending INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS imports (path TEXT PRIMARY KEY, version TEXT NOT NULL)',
      );
      const result = fn(db);
      db.exec('COMMIT');
      return result;
    } finally {
      db.close();
    } // Closing also rolls back an incomplete transaction.
  }

  private put(db: DatabaseSync, entry: Entry, archive = false): Entry | null {
    const row = db.prepare('SELECT record,retired FROM outbox WHERE id=?').get(entry.idempotencyKey) as unknown as
      | Row
      | undefined;
    if (row?.retired) return null;
    const result = row ? merge(JSON.parse(row.record), entry) : entry;
    db.prepare(
      'INSERT INTO outbox(id,record,archive_pending) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record, archive_pending=max(outbox.archive_pending,excluded.archive_pending)',
    ).run(entry.idempotencyKey, JSON.stringify(result), Number(archive));
    if (
      !archive &&
      !result.needsReview &&
      result.publicationState === 'committed' &&
      !result.pendingRecipients.length &&
      !result.waitingForKeys.length
    ) {
      db.prepare('UPDATE outbox SET retired=1 WHERE id=?').run(result.idempotencyKey);
    }
    return result;
  }

  putEntry(entry: Entry, archive = false): Entry | null {
    return this.transaction((db) => this.put(db, entry, archive));
  }
  retire(entry: Entry): void {
    this.transaction((db) => {
      const merged = this.put(db, entry);
      if (merged && !merged.pendingRecipients.length && !merged.needsReview)
        db.prepare('UPDATE outbox SET retired=1 WHERE id=?').run(entry.idempotencyKey);
    });
  }
  get(key: string): { entry: Entry; retired: boolean } | undefined {
    return this.transaction((db) => {
      const row = db.prepare('SELECT record,retired FROM outbox WHERE id=?').get(key) as unknown as
        | Row
        | undefined;
      return row ? { entry: JSON.parse(row.record), retired: Boolean(row.retired) } : undefined;
    });
  }
  entries(): Entry[] {
    return this.transaction((db) =>
      db
        .prepare('SELECT record FROM outbox WHERE retired=0 ORDER BY rowid')
        .all()
        .map((row) => JSON.parse(String(row.record))),
    );
  }
  receipt(key: string, recipient: string, at: string, via: string): boolean {
    return this.transaction((db) => {
      const row = db
        .prepare(
          "SELECT id,record FROM outbox WHERE retired=0 AND (id=? OR json_extract(record,'$.outboxId')=?) LIMIT 1",
        )
        .get(key, key);
      if (!row) return false;
      const old: Entry = JSON.parse(String(row.record));
      if (!old.intendedRecipients.includes(recipient) || old.receipts[recipient]) return false;
      const receipts = { ...old.receipts, [recipient]: { at, via } };
      const pendingRecipients = old.intendedRecipients.filter((pid) => !receipts[pid]);
      const done = !pendingRecipients.length && old.publicationState === 'committed' && !old.waitingForKeys.length;
      db.prepare('UPDATE outbox SET record=?,retired=? WHERE id=?').run(
        JSON.stringify({ ...old, receipts, pendingRecipients }),
        Number(done),
        String(row.id),
      );
      return true;
    });
  }
  finishArchive(key: string, append: (e: Entry) => void): void {
    this.transaction((db) => {
      const row = db.prepare('SELECT record FROM outbox WHERE id=? AND archive_pending=1').get(key);
      if (!row) return;
      append(JSON.parse(String(row.record)));
      db.prepare('UPDATE outbox SET archive_pending=0 WHERE id=?').run(key);
    });
  }
  serializeArchive<T>(append: () => T): T {
    return this.transaction(() => append());
  }
  pendingArchives(): Entry[] {
    if (!this.exists()) return [];
    return this.transaction((db) =>
      db
        .prepare('SELECT record FROM outbox WHERE archive_pending=1 ORDER BY rowid')
        .all()
        .map((row) => JSON.parse(String(row.record))),
    );
  }

  /** Preserve legacy files, including entries appended by older clients. Their absence never deletes a signed send. */
  importFile(name: string, parse: (contents: string) => Entry[]): void {
    const path = join(this.directory, name);
    if (!existsSync(path)) return;
    this.transaction((db) => {
      const stat = statSync(path, { bigint: true });
      const version = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('-');
      if (db.prepare('SELECT version FROM imports WHERE path=?').get(name)?.version === version) return;
      for (const entry of parse(readFileSync(path, 'utf8'))) this.put(db, entry);
      db.prepare('INSERT OR REPLACE INTO imports(path,version) VALUES(?,?)').run(name, version);
    });
  }
}
