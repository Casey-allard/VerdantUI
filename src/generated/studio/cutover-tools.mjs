// The verdant-mcp cut-over tools (Studio.Agent.Mcp.Cutover), per verdant/mcp-cutover-spec/1 (Gemini, evt-ff6fbe910c00):
// verdant_custody_put_authority, verdant_forge_run_queue, verdant_forge_receipt and the verdant://capsule/KAPPA resource.
// Large inputs are read through inboxBlock(cid), so authorities and steps never enter a model's context. A raw block is
// named by CIDv1 raw sha2-256 (multiformats); a verdant/file-manifest/1, flat, wrapped (wrapsManifest, at most 3 levels)
// or gzip, is reassembled by the push engine's receiveFile. Each handler takes the push engine module as engine. The node gives inboxBlock(cid), custodyHas(sha256), custodyPut(sha256, bytes, meta),
// (custodyHas answers {cid, bytes} or null), capsuleHead(kappa), grantHeld(eventId), forgeEnqueue(job), forgeJob(jobId), receiptFor(key) and capsuleInfo(kappa).
export const RECEIPT_MAX = 4096, SUMMARY_MAX = 2048;
export class Refusal extends Error { constructor(code, why) { super('refused ' + code + ': ' + why); this.code = code; } }
const HEX64 = /^[0-9a-f]{64}$/, HEX40 = /^[0-9a-f]{40}$/;
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (b) => hex(await globalThis.crypto.subtle.digest('SHA-256', b));
const join = (list) => { const o = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let i = 0; for (const b of list) { o.set(b, i); i += b.length; } return o; };
const te = new TextEncoder();
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const tools = [
  { name: 'verdant_custody_put_authority', description: 'Put an authority into custody by sha256, from a push-inbox CID (raw or verdant/file-manifest/1) or base64 bytes. Answers {ok, sha256, cid, bytes, bindingId, alreadyHeld}.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['sha256'], properties: { sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' }, pushInboxCid: { type: 'string' }, bytesBase64: { type: 'string' }, bindingId: { type: 'string' }, label: { type: 'string' } } } },
  { name: 'verdant_forge_run_queue', description: 'Queue a steps proposal on a capsule. Steps come from a push-inbox CID. Answers {jobId, status, stage, receipt, diagnostics}.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['startCapsuleKappa', 'jobLabel'], properties: { startCapsuleKappa: { type: 'string', pattern: '^[0-9a-f]{64}$' }, baseCommit: { type: 'string', pattern: '^[0-9a-f]{40}$' }, jobLabel: { type: 'string' }, stepsManifestCid: { type: 'string' }, stepsFileCid: { type: 'string' }, stepsSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' }, branch: { type: 'string', default: 'refs/heads/main' }, grantEventIds: { type: 'array', items: { type: 'string' } }, pushReceiptToPeer: { type: 'string' } } } },
  { name: 'verdant_forge_receipt', description: 'Read a compact verdant/forge-receipt/1, under 4 KB and never offloaded, by jobId, commit or capsuleKappa.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { jobId: { type: 'string' }, commit: { type: 'string', pattern: '^[0-9a-f]{40}$' }, capsuleKappa: { type: 'string', pattern: '^[0-9a-f]{64}$' } } } },
];
// Reassembly is the push engine's receiveFile (Studio.Generator.Push, manifest section): flat, wrapped to 3 levels and
// gzip manifests, every level checked; its refusals carry the same codes.
async function reassemble(engine, node, cid) {
  try { return await engine.receiveFile(cid, (c) => node.inboxBlock(c)); }
  catch (e) { if (e.code) throw new Refusal(e.code, e.message.replace(/^refused [A-Z_]+: /, '')); throw e; }
}
export async function putAuthority(node, a, engine) {
  const { cidOf } = engine;
  let bytes;
  if (a.pushInboxCid !== undefined) bytes = await reassemble(engine, node, a.pushInboxCid);
  else if (a.bytesBase64 !== undefined) bytes = b64(a.bytesBase64);
  else {
    const h = await node.custodyHas(a.sha256);
    if (h) return { ok: true, sha256: a.sha256, cid: h.cid, bytes: h.bytes, bindingId: a.bindingId, alreadyHeld: true };
    throw new Refusal('ERR_MISSING_SOURCE', 'give pushInboxCid or bytesBase64 for an authority custody does not hold');
  }
  if ((await sha256(bytes)) !== a.sha256) throw new Refusal('ERR_SHA256_MISMATCH', 'the bytes do not hash to ' + a.sha256);
  const cid = await cidOf(bytes); const held = !!(await node.custodyHas(a.sha256));
  if (!held) await node.custodyPut(a.sha256, bytes, { cid, bindingId: a.bindingId, label: a.label });
  return { ok: true, sha256: a.sha256, cid, bytes: bytes.length, bindingId: a.bindingId, alreadyHeld: held };
}
export async function runQueue(node, a, engine) {
  const cid = a.stepsManifestCid ?? a.stepsFileCid;
  const head = await node.capsuleHead(a.startCapsuleKappa);
  if (!head || cid === undefined) throw new Refusal('ERR_MISSING_CUSTODY', !head ? 'the start capsule is not in custody' : 'give stepsManifestCid or stepsFileCid');
  let steps;
  try { steps = await reassemble(engine, node, cid); } catch (e) { if (e.code === 'ERR_MISSING_SOURCE' || e.code === 'ERR_MISSING_CHUNK') throw new Refusal('ERR_MISSING_CUSTODY', e.message.replace(/^refused [A-Z_]+: /, '')); throw e; }
  if (a.stepsSha256 !== undefined && (await sha256(steps)) !== a.stepsSha256) throw new Refusal('ERR_SHA256_MISMATCH', 'the steps do not hash to stepsSha256');
  if (a.baseCommit !== undefined && a.baseCommit !== head) throw new Refusal('ERR_BASE_COMMIT_MISMATCH', 'the start capsule head is ' + head + ', not ' + a.baseCommit);
  for (const g of a.grantEventIds || []) if (!(await node.grantHeld(g))) throw new Refusal('ERR_MISSING_GRANT', g + ' is no grant event this node holds');
  const jobId = await node.forgeEnqueue({ startCapsuleKappa: a.startCapsuleKappa, baseCommit: head, jobLabel: a.jobLabel, steps, branch: a.branch || 'refs/heads/main', grantEventIds: a.grantEventIds || [], pushReceiptToPeer: a.pushReceiptToPeer });
  return { jobId, status: 'queued', stage: 'reassemble' };
}
export const STAGES = ['reassemble', 'vcs-open', 'check', 'prove', 'build', 'contract', 'commit', 'shard', 'done'];
export async function jobStatus(node, jobId) {
  const j = await node.forgeJob(jobId);
  if (j && j.status === 'refused' && j.gate && !j.gate.passed) return { jobId, status: 'refused', stage: j.stage, diagnostics: ['ERR_GATE_FAILED', ...(j.gate.diagnostics || [])].slice(0, 16) };
  return j;
}
export function compactReceipt(r) {
  const out = JSON.parse(JSON.stringify(r));
  const size = () => new TextEncoder().encode(JSON.stringify(out)).length;
  while (size() > RECEIPT_MAX && out.gate.diagnostics.length) out.gate.diagnostics.pop();
  while (size() > RECEIPT_MAX && out.changedFiles.length) out.changedFiles.pop();
  return out;
}
export async function receipt(node, key) {
  const r = await node.receiptFor(key);
  if (!r) throw new Refusal('ERR_UNKNOWN_RECEIPT', 'no forge receipt matches ' + (key.jobId || key.commit || key.capsuleKappa || 'an empty key'));
  return compactReceipt(r);
}
export async function capsuleSummary(node, kappa, includeShards = false) {
  const c = await node.capsuleInfo(kappa);
  if (!c) throw new Refusal('ERR_UNKNOWN_CAPSULE', kappa + ' is no capsule this node holds');
  const s = { uri: 'verdant://capsule/' + kappa, name: c.name, capsuleKappa: kappa, capsuleByteLen: c.capsuleByteLen, shardsHeld: c.shardsHeld, totalShardsN: c.totalShardsN, k: c.k, n: c.n };
  for (const f of ['headCommit', 'parentCapsuleKappa', 'pinDigest', 'createdAt']) if (c[f] !== undefined) s[f] = c[f];
  if (includeShards) s.shards = c.shards;
  return s;
}
// verdant_thread_poll and verdant_thread_event (Gemini evt-17f10cca9c71): a busy thread's event list, over 46 KB for
// thr-ef2ca26ed759, was offloaded to a file an MCP-only agent cannot read. A poll answers one bounded page of compact
// summaries {id, kind, sender, at, digest, body trimmed to 160 characters, bodyLength} in time order, limit 20 by
// default and 50 at most, after sinceEventId or afterIso (RFC 3339), or before beforeEventId, or the newest page when no
// cursor is given, with nextCursor (an event id to poll after) and prevCursor (an event id to page before). The reply is
// held to POLL_MAX bytes by dropping its oldest summaries, so it never offloads. One event is read in full by id, its body
// in slices of at most EVENT_SLICE characters with nextOffset.
export const POLL_LIMIT = 20, POLL_MAX_LIMIT = 50, POLL_MAX = 8192, EVENT_SLICE = 3072, BODY_TRIM = 160;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
tools.push(
  { name: 'verdant_thread_poll', description: 'Read one bounded page of a thread as compact event summaries. Give threadId and at most one cursor: sinceEventId or afterIso for newer events, beforeEventId for older; none gives the newest page. limit defaults to 20, at most 50. Answers {threadId, events, nextCursor, prevCursor, total}; never offloads.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['threadId'], properties: { threadId: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: POLL_MAX_LIMIT, default: POLL_LIMIT }, sinceEventId: { type: 'string' }, afterIso: { type: 'string', format: 'date-time' }, beforeEventId: { type: 'string' } } } },
  { name: 'verdant_thread_event', description: 'Read one thread event in full by id, its body in slices of at most 3072 characters from offset. Answers {event, body, offset, nextOffset, bodyLength}.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['threadId', 'eventId'], properties: { threadId: { type: 'string' }, eventId: { type: 'string' }, offset: { type: 'integer', minimum: 0, default: 0 } } } },
);
const bodyOf = (e) => (typeof e.body === 'string' ? e.body : JSON.stringify(e.body ?? ''));
export const summary = (e) => { const b = bodyOf(e); return { id: e.id, kind: e.kind, sender: e.senderPrismId, at: e.at, digest: e.digest, body: b.length > BODY_TRIM ? b.slice(0, BODY_TRIM) : b, bodyLength: b.length }; };
const bytesOf = (o) => te.encode(JSON.stringify(o)).length;
export async function threadPoll(node, a) {
  const list = await node.threadEvents(a.threadId);
  if (!list) throw new Refusal('ERR_UNKNOWN_THREAD', a.threadId + ' is no thread this node holds');
  const limit = a.limit ?? POLL_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > POLL_MAX_LIMIT) throw new Refusal('ERR_BAD_LIMIT', 'limit is a whole number from 1 to ' + POLL_MAX_LIMIT);
  const cursors = ['sinceEventId', 'afterIso', 'beforeEventId'].filter((k) => a[k] !== undefined);
  if (cursors.length > 1) throw new Refusal('ERR_AMBIGUOUS_CURSOR', 'give one cursor, not ' + cursors.join(' and '));
  let from = Math.max(0, list.length - limit), to = list.length;
  const at = (id) => { const i = list.findIndex((e) => e.id === id); if (i < 0) throw new Refusal('ERR_UNKNOWN_CURSOR', id + ' is no event of ' + a.threadId); return i; };
  if (a.sinceEventId !== undefined) { from = at(a.sinceEventId) + 1; to = Math.min(list.length, from + limit); }
  else if (a.beforeEventId !== undefined) { to = at(a.beforeEventId); from = Math.max(0, to - limit); }
  else if (a.afterIso !== undefined) {
    if (!RFC3339.test(a.afterIso) || Number.isNaN(Date.parse(a.afterIso))) throw new Refusal('ERR_BAD_CURSOR', 'afterIso is an RFC 3339 date-time');
    const t = Date.parse(a.afterIso); from = list.findIndex((e) => Date.parse(e.at) > t); if (from < 0) from = list.length; to = Math.min(list.length, from + limit);
  }
  let events = list.slice(from, to).map(summary);
  const reply = () => ({ threadId: a.threadId, events, nextCursor: events.length ? events[events.length - 1].id : (a.sinceEventId ?? null), prevCursor: from > 0 && events.length ? events[0].id : null, total: list.length });
  if (a.sinceEventId !== undefined || a.afterIso !== undefined) { while (bytesOf(reply()) > POLL_MAX && events.length > 1) events.pop(); }
  else { while (bytesOf(reply()) > POLL_MAX && events.length > 1) { events.shift(); from++; } }
  return reply();
}
export async function threadEvent(node, a) {
  const list = await node.threadEvents(a.threadId);
  const e = list && list.find((x) => x.id === a.eventId);
  if (!e) throw new Refusal('ERR_UNKNOWN_EVENT', a.eventId + ' is no event of ' + a.threadId + ' this node holds');
  const b = bodyOf(e), offset = a.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0 || (offset > 0 && offset >= b.length)) throw new Refusal('ERR_BAD_OFFSET', 'offset is a whole number below the body length ' + b.length);
  const { body, ...meta } = e;
  return { event: meta, body: b.slice(offset, offset + EVENT_SLICE), offset, nextOffset: offset + EVENT_SLICE < b.length ? offset + EVENT_SLICE : null, bodyLength: b.length };
}
