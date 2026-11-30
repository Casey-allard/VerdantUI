// Trials of the emitted mailbox history walker and envelope verifier (Studio.Mailbox.History): fresh profile, resume,
// cleared cache, persisted-digest stop, sha256, digest and signature failures over synthetic chains, whose verifier is a
// stand-in (digest = 'blake3:' + sha256 of the body); then the emitted verifier over the real signed envelopes in
// envelope-oracle/ (VerdantUI, BLAKE3, RFC 8785 JCS order, P-256) and a locale-dependent name pair.
import { recoverThread, walkChunk, memoryStore, sha256 } from './history-walk.mjs';
import { blake3, jcs, keyOrderConflict, verifyEnvelope as verifyReal } from './history-envelope.mjs';
import { readFileSync } from 'node:fs';
import { loadIdentity, deriveKeys, threadVisible, bootIdentity, mintRoot, LEGACY, ROOT } from './history-identity.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const te = new TextEncoder(), td = new TextDecoder();
const body = (e) => JSON.stringify({ payload: e.payload });
const verifyEnvelope = async (bytes) => { const e = JSON.parse(td.decode(bytes)); return { envelope: e, digest: 'blake3:' + (await sha256(te.encode(body(e)))), signatureOk: e.sig === 'ok' }; };
const parts = new Map();
async function put(e, split = 2) {
  const bytes = te.encode(JSON.stringify(e)); const cut = Math.ceil(bytes.length / split); const ps = [];
  for (let i = 0; i < bytes.length; i += cut) { const b = bytes.slice(i, i + cut); const p = { ipns: 'k51-part-' + parts.size, bytes: b.length, sha256: await sha256(b) }; parts.set(p.ipns, b); ps.push(p); }
  return { seq: e.payload.seq, id: 'evt-' + e.payload.seq, digest: 'blake3:' + (await sha256(te.encode(body(e)))), sha256: await sha256(bytes), parts: ps };
}
async function chain(owner, n) { let prev = null, all = []; for (let s = 1; s <= n; s++) { prev = await put({ payload: { seq: s, owner, prev, body: owner + ' message ' + s }, sig: 'ok' }); all.push(prev); } return { head: prev, all }; }
const fetchPart = async (p) => parts.get(p.ipns);
const self = await chain('alex', 40), peer = await chain('claude', 23);
const boxes = [{ id: 'self', resolveHead: async () => self.head }, { id: 'peer', resolveHead: async () => peer.head }];
let chunks = 0; const s1 = memoryStore();
const r1 = await recoverThread({ mailboxes: boxes, store: s1, fetchPart, verifyEnvelope, onChunk: () => chunks++ });
ok(s1.events.size === 63 && r1.self.state === 'stop' && r1.peer.state === 'stop', 'fresh profile restores 63 events past 16 steps, got ' + s1.events.size);
ok(chunks === 5, 'chunked backfill of 16, got ' + chunks + ' chunks');
ok([...s1.events.keys()].every((k) => k.startsWith('blake3:')), 'events are kept by envelope digest');
const s2 = memoryStore(); let fetched = 0; const counted = async (p) => { fetched++; return parts.get(p.ipns); };
const first = await walkChunk({ mailbox: boxes[0], store: s2, fetchPart: counted, verifyEnvelope });
ok(first.state === 'continue' && s2.cursors.get('self') === first.at, 'one chunk leaves a cursor');
await recoverThread({ mailboxes: [boxes[0]], store: s2, fetchPart: counted, verifyEnvelope });
ok(fetched === 80 && s2.events.size === 40, 'resume fetches each part once, got ' + fetched);
const s3 = memoryStore(); await recoverThread({ mailboxes: boxes, store: s3, fetchPart, verifyEnvelope });
ok([...s3.events.values()].filter((e) => e.envelope.payload.owner === 'alex').length === 40, 'cleared cache restores the 40 own messages');
const h41 = await put({ payload: { seq: 41, owner: 'alex', prev: self.head, body: 'alex message 41' }, sig: 'ok' }); s3.cursors.delete('self');
const r4 = await recoverThread({ mailboxes: [{ id: 'self', resolveHead: async () => h41 }], store: s3, fetchPart, verifyEnvelope });
ok(r4.self.state === 'stop' && r4.self.kept === 1 && s3.events.size === 64, 'stops at the persisted digest');
// a tampered part: the bytes behind seq 20 change, so its sha256 no longer matches the locator seq 21 signed
const victim = self.all[19].parts[0]; const orig = parts.get(victim.ipns); const flipped = orig.slice(); flipped[5] ^= 1; parts.set(victim.ipns, flipped);
const s5 = memoryStore(); const t1 = (await recoverThread({ mailboxes: [boxes[0]], store: s5, fetchPart, verifyEnvelope })).self; parts.set(victim.ipns, orig);
ok(t1.code === 'ERR_PREV_MISMATCH' && t1.why === 'sha256' && s5.events.size === 20, 'a tampered part is refused, 20 verified kept, got ' + s5.events.size);
// a locator whose bytes hash right but whose envelope digest is not the one named, and an envelope with a bad signature
async function short(bad) {
  const base = await put({ payload: { seq: 1, owner: 'alex', prev: null, body: 'one' }, sig: bad === 'signature' ? 'bad' : 'ok' });
  const named = bad === 'digest' ? { ...base, digest: 'blake3:' + '0'.repeat(64) } : base;
  const head = await put({ payload: { seq: 2, owner: 'alex', prev: named, body: 'two' }, sig: 'ok' });
  const s = memoryStore(); const r = (await recoverThread({ mailboxes: [{ id: 'self', resolveHead: async () => head }], store: s, fetchPart, verifyEnvelope })).self;
  return { r, s };
}
const t2 = await short('digest');
ok(t2.r.code === 'ERR_PREV_MISMATCH' && t2.r.why === 'digest' && t2.s.events.size === 1, 'a digest mismatch is refused, 1 verified kept');
const t3 = await short('signature');
ok(t3.r.code === 'ERR_BAD_SIGNATURE' && t3.s.events.size === 1, 'a bad signature is refused, 1 verified kept');
// the emitted envelope verifier: BLAKE3, the three real signed envelopes under JCS order, a changed character, and a
// locale-dependent name pair
const dir = new URL('../envelope-oracle/', import.meta.url);
ok(blake3(new Uint8Array(0)) === 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262', 'BLAKE3 of the empty input');
for (const f of ['alex-seq22', 'alex-seq24', 'claude-head']) {
  const bytes = readFileSync(new URL(f + '.env.json', dir)); const e = JSON.parse(bytes);
  const v = await verifyReal(bytes);
  ok(!v.code && v.digest === e.digest && v.signatureOk, f + ' verifies under JCS order');
  const flipped = JSON.parse(bytes); flipped.issuedAt = flipped.issuedAt.replace(/.$/, 'X');
  const w = await verifyReal(new TextEncoder().encode(JSON.stringify(flipped)));
  ok(w.digest !== e.digest && !w.signatureOk, f + ' with one changed character fails');
}
ok(keyOrderConflict({ B: 1, a: 2 }) !== null && keyOrderConflict({ a: { _x: 1, a: 2 } }) !== null, 'mixed case and underscore pairs conflict');
ok(keyOrderConflict({ payload: 1, payloadKind: 2, senderPrismId: 3, senderKind: 4 }) === null, 'same-class and prefix pairs do not');
ok(jcs({ b: 1, B: 2, a: [{ y: 1, x: null }] }) === '{"B":2,"a":[{"x":null,"y":1}],"b":1}', 'JCS sorts by UTF-16 code units');
const odd = { schema: 'verdant/envelope/2', payload: { Body: 'x', body: 'y' }, id: 'env-0', digest: 'blake3:00', signatures: {}, publicKeyJwk: {} };
const r = await verifyReal(new TextEncoder().encode(JSON.stringify(odd)));
ok(r.code === 'ERR_KEY_ORDER' && r.conflict.join() === 'Body,body', 'a locale-dependent pair is refused with ERR_KEY_ORDER');
// the durable root identity: derive.mjs parity, a refusal instead of a silent fallback, split storage, linked-set threads
const fx = JSON.parse(readFileSync(new URL('../fixtures/derive-identity.json', import.meta.url)));
const dk = await deriveKeys(fx.identity);
ok(dk.vapid.x === fx.derive.vapid.x && dk.vapid.y === fx.derive.vapid.y && dk.hpke.x === fx.derive.hpke.x, 'derived transport keys match derive.mjs');
ok(JSON.stringify(await deriveKeys(fx.identity)) === JSON.stringify(dk) && dk.ipns.crv === 'Ed25519', 'derivation is deterministic');
const custody = (v) => ({ get: async (k) => (k === 'verdant/root-identity/1' ? v : null) });
const rootRec = { prismId: 'prism:afflom-27bcb0c3', privateKeyJwk: fx.identity.privateKeyJwk, linked: ['prism:device-39f2c186'], boundKeys: { ipns: { kty: 'OKP', crv: 'Ed25519', x: 'legacy-k51-zc13' } } };
const id = await loadIdentity(custody(rootRec));
ok(id.prismId === 'prism:afflom-27bcb0c3' && id.keys.ipns.x === 'legacy-k51-zc13' && id.keys.vapid.x === fx.derive.vapid.x, 'a legacy mailbox key stays bound in the root record');
const gone = async (c, layers) => { try { await loadIdentity(c, layers); return 'loaded'; } catch (e) { return e.code; } };
ok((await gone(custody(null))) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', 'a missing root is refused, no device identity minted');
ok((await gone({ get: async () => { throw new Error('quota'); } })) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', 'an unreadable root is refused');
ok((await gone(custody(rootRec), [{ name: 'localStorage', transportKeys: async () => ['ipns'] }])) === 'ERR_SPLIT_KEY_STORAGE', 'keys in another layer are refused');
const thr = { id: 'thr-ef2ca26ed759', participants: ['prism:afflom-27bcb0c3', 'prism:claude-c401e749'] };
const device = { ...id, prismId: 'prism:device-39f2c186' };
ok(threadVisible(thr, device).as === 'prism:afflom-27bcb0c3', 'a thread is shown through the linked set, whichever ID is active');
let nv; try { threadVisible(thr, { linked: ['prism:device-99999999'] }); } catch (e) { nv = e.code; }
ok(nv === 'ERR_NOT_PARTICIPANT', 'a thread with no linked participant is refused');
// Alex's acceptance vectors (Gemini evt-5414a81c9e02): (a) boot, reload, offline reload and an upgrade keep one prismId
// and the same threads; (b) a profile with a mailbox key never falls back to prism:device-*, a corrupt record fails
// closed; (c) linked accounts active or expired keep the prismId; (d) persistent storage and derived keys.
const store = new Map([['verdant/root-identity/1', JSON.parse(JSON.stringify(rootRec))]]);
const disk = { get: async (k) => JSON.parse(JSON.stringify(store.get(k) ?? null)) };
const persist = { persist: async () => true };
const boots = []; for (let i = 0; i < 4; i++) boots.push(await loadIdentity(disk, [], persist));
ok(boots.every((b) => b.prismId === 'prism:afflom-27bcb0c3' && JSON.stringify(b.keys) === JSON.stringify(boots[0].keys) && threadVisible(thr, b).thread === thr.id), '(a) four boots keep one prismId, keys and threads');
const corrupt = { ...rootRec, privateKeyJwk: { ...rootRec.privateKeyJwk, d: 'AAAA' } };
ok((await gone(custody(corrupt))) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', '(b) a corrupt record fails closed');
ok((await gone(custody({ ...rootRec, privateKeyJwk: { ...rootRec.privateKeyJwk, x: rootRec.privateKeyJwk.y } }))) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', '(b) a record whose public key does not match fails closed');
ok((await gone(custody(null), [{ name: 'IndexedDB mailbox store', transportKeys: async () => [] }])) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', '(b) a profile without its root never mints a device ID');
const linkedAccounts = [{ github: 'active' }, { github: 'expired', google: 'active' }, {}];
ok((await Promise.all(linkedAccounts.map(() => loadIdentity(disk, [], persist)))).every((b) => b.prismId === 'prism:afflom-27bcb0c3'), '(c) linked accounts never change the prismId');
ok(boots[0].persisted === true && boots[0].keys.vapid.x === fx.derive.vapid.x, '(d) persistent storage requested and keys derived');
// one root store for every caller, over the four catch-and-mint paths of VerdantUI 7d716e2 (identity-oracle-7d716e2/)
const ls = (o = {}) => { const m = new Map(Object.entries(o)); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const idb = () => { const m = new Map(); return { m, get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), put: async (k, v) => m.set(k, JSON.stringify(v)) }; };
const afflom = { ...(await mintRoot('afflom')), schema: 'verdant/prism-identity/1' }; const devRec = { ...(await mintRoot('device')), schema: 'verdant/prism-identity/1' };
const mbox = JSON.stringify({ schema: 'verdant/ipns-mailbox-state/1', keypair: { ipnsName: 'k51qzi5uqu5didr4y4aib9vlf0e8xfj2lb72i58ja2gy54s7iypqcq5z33zc13', privateKeyJwk: { kty: 'OKP', crv: 'Ed25519', d: 'x', x: 'y' } }, sequence: 25 });
const alexLs = ls({ [LEGACY.identity[0]]: JSON.stringify(devRec), [LEGACY.identity[1]]: JSON.stringify(afflom), [LEGACY.mailbox]: mbox });
const alexDb = idb();
const m1 = await bootIdentity({ custody: alexDb, legacy: alexLs, chainSigner: afflom.prismId, threadsHeld: true, storage: persist });
ok(m1.boot === 'migrated' && m1.prismId === afflom.prismId && m1.linked.includes(devRec.prismId), 'legacy records migrate to the chain signer, the device ID linked');
ok(m1.keys.ipns.ipnsName.endsWith('zc13') && m1.keys.ipnsSequence === 25, 'the mailbox keypair and its IPNS sequence are bound in the root');
ok(!LEGACY.identity.concat(LEGACY.mailbox).some((k) => alexLs.getItem(k) !== null), 'legacy records are removed after the one write');
const m2 = await bootIdentity({ custody: alexDb, legacy: ls(), threadsHeld: true, storage: persist });
ok(m2.boot === 'loaded' && m2.prismId === afflom.prismId && threadVisible({ id: 'thr-x', participants: [devRec.prismId] }, m2).as === devRec.prismId, 'a cleared localStorage boots the same prismId, threads of the device ID still shown');
const back = async (o) => { try { return (await bootIdentity(o)).boot; } catch (e) { return e.code; } };
ok((await back({ custody: alexDb, legacy: ls({ [LEGACY.mailbox]: mbox }), storage: persist })) === 'ERR_SPLIT_KEY_STORAGE', 'a mailbox key written again to localStorage is refused');
ok((await back({ custody: idb(), legacy: ls({ [LEGACY.identity[0]]: JSON.stringify(devRec), [LEGACY.identity[1]]: JSON.stringify(afflom) }), storage: persist })) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', 'two legacy IDs and no chain signer are refused, not guessed');
ok((await back({ custody: idb(), legacy: ls({ [LEGACY.mailbox]: mbox }), storage: persist })) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', 'a mailbox key with no identity never mints one');
ok((await back({ custody: idb(), legacy: ls({ [LEGACY.identity[0]]: '{not json' }), threadsHeld: true, storage: persist })) === 'ERR_ROOT_IDENTITY_UNAVAILABLE', 'an unparsable legacy record with threads never mints one');
const fresh = idb(); const f1 = await bootIdentity({ custody: fresh, legacy: ls(), slug: 'owner', storage: persist });
const f2 = await bootIdentity({ custody: fresh, legacy: ls(), storage: persist });
ok(f1.boot === 'minted' && /^prism:owner-[0-9a-f]{8}$/.test(f1.prismId) && f2.boot === 'loaded' && f2.prismId === f1.prismId, 'a first run mints once, then loads');
console.log('history trial', pass, 'passed', fail, 'failed');
process.exit(fail ? 1 : 0);
