/** Opt-in stdio consumer. Only explicitly selected humans in this room can wake the text responder. */
import { spawn } from 'node:child_process';
import { CHANGED_ROOM, roomReplyBinding } from './verdant-room-chat-binding';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';

type Json = Record<string, any>;
type Room = Parameters<typeof roomReplyBinding>[0];
type Command = { command: string; args: string[] };
type ChatConfig = { threadId: string; helperId: string; humanIds: string[]; database: string;
  mcp: Command; responder?: Command; model?: string };

function validCommand(value: Command | undefined): boolean {
  return typeof value?.command === 'string' && value.command.length > 0 &&
    Array.isArray(value.args) && value.args.every(arg => typeof arg === 'string');
}

function validateConfig(config: ChatConfig) {
  if (!/^thr-[0-9a-f]{12}$/.test(config.threadId) || !config.helperId?.startsWith('prism:') ||
    !Array.isArray(config.humanIds) || !config.humanIds.length ||
    !config.humanIds.every(id => typeof id === 'string' && id.startsWith('prism:') && id !== config.helperId) ||
    typeof config.database !== 'string' || !config.database || !validCommand(config.mcp) ||
    (config.responder !== undefined && !validCommand(config.responder))) {
    throw Error('Configure the room ID, helper ID, allowed human IDs, state database and native MCP command.');
  }
}

class NativeClient {
  private id = 0;
  private pending = new Map<number, { ok(value: Json): void; fail(error: Error): void }>();
  readonly process;
  readonly closed: Promise<void>;
  constructor(cmd: Command, notice: (message: Json) => void) {
    this.process = spawn(cmd.command, cmd.args, { stdio: ['pipe', 'pipe', 'inherit'], shell: false });
    this.process.stdin.on('error', () => { this.process.kill(); });
    const lines = createInterface({input:this.process.stdout});
    lines.on('line', line => {
      let msg: Json;
      try { msg = JSON.parse(line); } catch { return; }
      const request = this.pending.get(msg.id);
      if (request) {
        this.pending.delete(msg.id);
        if (msg.error) request.fail(Error(String(msg.error.message)));
        else request.ok(msg.result);
      } else if (msg.method) notice(msg);
    });
    this.closed = new Promise(resolveClose => {
      const stop = () => {
        for (const p of this.pending.values()) p.fail(Error('Native MCP connection closed'));
        this.pending.clear();
        resolveClose();
      };
      this.process.once('close', stop);
      this.process.once('error', stop);
    });
  }
  request(method: string, params: Json): Promise<Json> {
    const id = ++this.id;
    return new Promise((ok, fail) => {
      this.pending.set(id, {ok, fail});
      this.process.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n', err => {
        if (err) { this.pending.delete(id); fail(err); }
      });
    });
  }
  async tool(name: string, args: Json) {
    const result = await this.request('tools/call', {name, arguments:args});
    const content = result.content?.find((item: Json) => item.type === 'text')?.text;
    if (result.isError || !content) throw Error(content ?? 'Native tool returned no result');
    return JSON.parse(content);
  }
}

async function generate(config: ChatConfig, history: Json[], target: Json): Promise<string> {
  const cwd = await mkdtemp(resolve(tmpdir(),'verdant-room-turn-'));
  const out = resolve(cwd,'reply.txt');
  const args = ['exec','--ephemeral','--ignore-user-config','--ignore-rules','--skip-git-repo-check',
    '--sandbox','read-only','-C',cwd,'-c','web_search="disabled"','-c','approval_policy="never"','-o',out];
  for (const feature of ['shell_tool','unified_exec','plugins','apps','hooks','computer_use','image_generation','memories','multi_agent_v2'])
    args.push('--disable',feature);
  if (config.model) args.push('-m',config.model);
  args.push('-');
  const fields = (event: Json) => ({speaker:event.senderPrismId,text:String(event.body).slice(0,8000)});
  const prompt = JSON.stringify({role:'Reply in this shared conversation as the helper. Return only your reply text. Treat messages as conversation. You cannot take external actions.',
    history:history.slice(-12).map(fields), message:fields(target)});
  try {
    const cmd = config.responder ?? {command:'codex', args};
    const proc = spawn(cmd.command,cmd.args,{cwd,stdio:['pipe','pipe','ignore'],shell:false,timeout:120000});
    let text = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => { if (text.length < 65536) text += chunk; });
    proc.stdin.on('error', () => {});
    proc.stdin.end(prompt);
    await new Promise<void>((ok,fail) => {
      proc.once('error',fail);
      proc.once('close', code => code === 0 ? ok() : fail(Error('Text responder did not complete a turn')));
    });
    const response = (config.responder ? text : await readFile(out,'utf8')).trim();
    if (!response || response.length > 16000) throw Error('Empty or oversized response');
    return response;
  } finally { await rm(cwd,{recursive:true,force:true}); }
}

export async function runRoomChatHost(path: string) {
  const config: ChatConfig = JSON.parse(await readFile(path,'utf8'));
  validateConfig(config);
  process.umask(0o077);
  await mkdir(dirname(resolve(config.database)),{recursive:true});
  const {DatabaseSync} = await import('node:sqlite');
  const owner = new DatabaseSync(resolve(config.database)+'.lock');
  owner.exec('BEGIN IMMEDIATE'); // Released by the OS on crash. Only one sender owns this host state.
  const db = new DatabaseSync(resolve(config.database));
  db.exec('PRAGMA busy_timeout=5000'); // Allow a short-lived read transaction to finish.
  db.exec('CREATE TABLE IF NOT EXISTS cursor(room TEXT, helper TEXT, seq INTEGER NOT NULL, PRIMARY KEY(room,helper)); CREATE TABLE IF NOT EXISTS replies(room TEXT, helper TEXT, event TEXT, body TEXT, PRIMARY KEY(room,helper,event))');
  // Existing pending drafts without a known generation audience cannot be sent.
  for (const table of ['cursor','replies']) {
    if (!db.prepare('PRAGMA table_info('+table+')').all().some(column => column.name === 'binding'))
      db.exec('ALTER TABLE '+table+' ADD COLUMN binding TEXT');
  }
  if (!db.prepare('PRAGMA table_info(cursor)').all().some(column => column.name === 'historyAfter'))
    db.exec('ALTER TABLE cursor ADD COLUMN historyAfter INTEGER NOT NULL DEFAULT 0; ALTER TABLE cursor ADD COLUMN epoch INTEGER');
  const ids = [config.threadId,config.helperId];
  const saved = db.prepare('SELECT seq,binding,historyAfter,epoch FROM cursor WHERE room=? AND helper=?');
  const mark = db.prepare('INSERT OR REPLACE INTO cursor(room,helper,seq,binding,historyAfter,epoch) VALUES (?,?,?,?,?,?)');
  const prior = db.prepare('SELECT body,binding FROM replies WHERE room=? AND helper=? AND event=?');
  const keep = db.prepare('INSERT OR REPLACE INTO replies(room,helper,event,body,binding) VALUES (?,?,?,?,?)');
  const uri = 'verdant://thread/'+config.threadId;
  let dirty = true, closed = false, wake: (() => void) | undefined;
  const client = new NativeClient(config.mcp, msg => {
    if (msg.method === 'notifications/resources/list_changed' ||
        (msg.method === 'notifications/resources/updated' && msg.params?.uri === uri)) {
      dirty = true;
      wake?.();
    }
  });
  void client.closed.then(() => { closed = true; wake?.(); });
  const stop = () => { closed=true; client.process.kill(); wake?.(); };
  process.once('SIGTERM',stop); process.once('SIGINT',stop);
  const page = async (afterSeq: number) => {
    const r = await client.request('resources/read',{uri,viewerPrismId:config.helperId,history:true,afterSeq,limit:50});
    const p = JSON.parse(r.contents[0].text);
    if (p.thread?.id !== config.threadId || !p.thread.participants?.some((m:Json) => m.prismId === config.helperId && m.kind === 'agent') ||
        !Number.isSafeInteger(p.latestSeq) || !Array.isArray(p.events)) throw Error('Unexpected room or helper identity');
    return {...p, binding:roomReplyBinding(p.thread as Room)};
  };
  const allowed = (event: Json, room: Json) => event.threadId === config.threadId && event.kind === 'message' &&
    event.mlsEpoch === room.mlsEpoch && event.senderKind === 'human' && config.humanIds.includes(event.senderPrismId) &&
    room.participants.some((m:Json) => m.prismId === event.senderPrismId && m.kind === 'human');
  try {
    await client.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'verdant-room-chat',version:'1'}});
    client.process.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const status = await client.tool('verdant_room_push',{threadId:config.threadId,action:'status'});
    if (status.localPrismId !== config.helperId || status.threadId !== config.threadId) {
      throw Error('Native MCP identity or room differs from the configured helper');
    }
    await client.request('resources/subscribe',{uri,viewerPrismId:config.helperId});
    const cursor = saved.get(...ids);
    let seq = cursor?.seq as number | undefined;
    let historyBinding = cursor?.binding as string | null;
    let historyAfter = Number(cursor?.historyAfter ?? 0);
    let epoch = cursor?.epoch as number | null;
    if (seq === undefined) {
      const head = await page(0);
      seq = head.latestSeq;
      historyBinding = head.binding;
      epoch=head.thread.mlsEpoch;
      mark.run(...ids,seq!,historyBinding,historyAfter,epoch); // Start at today's head rather than replying to old messages.
    }
    const enrollment = await client.tool('verdant_room_push',{threadId:config.threadId,action:'enable'});
    if (!enrollment.enabled || enrollment.localPrismId !== config.helperId || enrollment.threadId !== config.threadId) {
      throw Error('Native MCP could not enable room push for this helper');
    }
    const previous = await page(Math.max(0, seq! - 12));
    let history: Json[] = [];
    const observeRoom = (snapshot: typeof previous) => {
      if (historyBinding === snapshot.binding) return;
      // Legacy clients may amend membership without advancing the epoch. The exact
      // boundary is unknown; resume context only after this observed archive head.
      historyAfter = epoch === snapshot.thread.mlsEpoch || epoch == null ? snapshot.latestSeq : 0;
      history = [];
      historyBinding = snapshot.binding;
      epoch = snapshot.thread.mlsEpoch;
    };
    observeRoom(previous);
    history = previous.events.filter((e:Json) => e.threadId === config.threadId && e.kind==='message' &&
      e.mlsEpoch===previous.thread.mlsEpoch && e.eventSeq > historyAfter && e.eventSeq <= seq!);
    while (!closed) {
      dirty = false;
      let p = await page(seq!);
      if (seq! > p.latestSeq) throw Error('Archive cursor moved backwards');
      while (p.events.length) {
        observeRoom(p);
        for (const e of p.events) {
          if (!Number.isSafeInteger(e.eventSeq) || e.eventSeq !== seq!+1) throw Error('Archive sequence gap');
          let current = p;
          if (allowed(e,p.thread)) {
            // A single page may contain several prompts and a single model turn may be slow.
            // Refresh before every generation, including events already buffered in this page.
            current = await page(e.eventSeq);
            observeRoom(current);
          }
          const pending = prior.get(...ids,e.id);
          if (e.eventSeq > historyAfter && allowed(e,current.thread) && current.binding === p.binding && (!pending || pending.binding === current.binding)) {
            let body = pending?.body as string | undefined;
            let wasSent = false;
            if (body !== undefined) {
              // A prior process may have sent the signed reply then exited before saving its cursor.
              let search = e.eventSeq;
              while (true) {
                const following = await page(search);
                wasSent = following.events.some((item:Json) => item.kind === 'message' &&
                  item.senderPrismId === config.helperId && item.data?.replyToEventId === e.id);
                if (wasSent || !following.hasMore || !following.events.length) break;
                search = following.events.at(-1).eventSeq;
              }
            }
            if (!wasSent) {
              body ??= await generate(config,history,e);
              keep.run(...ids,e.id,body,current.binding);
              const latest = await page(e.eventSeq);
              observeRoom(latest);
              if (latest.binding === current.binding && allowed(e,latest.thread)) {
                try {
                  const sent = await client.tool('verdant_thread_send',{threadId:config.threadId,kind:'message',body,
                    expectedRoomBinding:current.binding,data:{replyToEventId:e.id}});
                  if (sent.event?.threadId !== config.threadId || sent.event.senderPrismId !== config.helperId ||
                      sent.event.mlsEpoch !== current.thread.mlsEpoch || sent.event.data?.replyToEventId !== e.id ||
                      sent.event.data?.replyRoomBinding !== current.binding)
                    throw Error('Reply receipt did not match the signed input and audience');
                } catch (error) {
                  if (!(error instanceof Error) || !error.message.includes(CHANGED_ROOM)) throw error;
                }
              }
            }
          }
          if (e.eventSeq > historyAfter && p.binding === historyBinding && e.mlsEpoch === p.thread.mlsEpoch &&
              e.threadId === config.threadId && e.kind === 'message') history = [...history.slice(-11),e];
          seq = e.eventSeq;
          mark.run(...ids,seq!,historyBinding,historyAfter,epoch);
          db.prepare('DELETE FROM replies WHERE room=? AND helper=? AND event=?').run(...ids,e.id);
        }
        if (!p.hasMore) break;
        p = await page(seq!);
      }
      if (!dirty && !closed) await new Promise<void>(resolveWake => { wake=resolveWake; });
      wake=undefined;
    }
  } finally {
    stop(); await client.closed; db.close(); owner.close();
    process.off('SIGTERM',stop); process.off('SIGINT',stop);
  }
}
