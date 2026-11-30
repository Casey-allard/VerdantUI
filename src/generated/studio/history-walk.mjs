// Mailbox history recovery (Studio.Mailbox.History): every mailbox of a thread, the user's own included, is walked from
// its head locator along payload.prev with no depth bound, until an envelope digest already in custody or the chain
// start. A prev locator is {seq, id, digest, sha256, parts[{ipns, bytes, sha256}]}. Each part and the reassembled
// envelope must hash to their sha256 (FIPS 180-4), and the envelope must verify with the digest the locator names
// (blake3 of its canonical JSON without id, digest, signatures and publicKeyJwk) and a valid P-256 signature, or the
// walk stops with ERR_PREV_MISMATCH, ERR_BAD_SIGNATURE or ERR_KEY_ORDER and keeps what it verified. Events are kept by envelope digest.
// The walk runs in chunks of 16; each chunk and its cursor are committed in one transaction, so a reload resumes there.
export const CHUNK = 16;
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (bytes) => hex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
const join = (list) => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; };
async function verifyStep(at, fetchPart, verifyEnvelope) {
  const parts = [];
  for (const part of at.parts) {
    const b = await fetchPart(part);
    if (!b || b.length !== part.bytes || (await sha256(b)) !== part.sha256) return { code: 'ERR_PREV_MISMATCH', why: 'sha256' };
    parts.push(b);
  }
  const bytes = join(parts);
  if ((await sha256(bytes)) !== at.sha256) return { code: 'ERR_PREV_MISMATCH', why: 'sha256' };
  const v = await verifyEnvelope(bytes);
  if (v.code) return { code: v.code, why: v.why || 'key order' };
  if (v.digest !== at.digest) return { code: 'ERR_PREV_MISMATCH', why: 'digest' };
  if (!v.signatureOk) return { code: 'ERR_BAD_SIGNATURE', why: 'signature' };
  return { bytes, envelope: v.envelope };
}
export async function walkChunk({ mailbox, store, fetchPart, verifyEnvelope, chunk = CHUNK }) {
  let at = await store.cursor(mailbox.id);
  if (at === undefined) at = await mailbox.resolveHead();
  const events = [];
  while (at && events.length < chunk) {
    if (await store.has(at.digest)) { at = null; break; }
    const r = await verifyStep(at, fetchPart, verifyEnvelope);
    if (r.code) { await store.commit(mailbox.id, events, at); return { state: 'refused', code: r.code, why: r.why, at, kept: events.length }; }
    events.push({ digest: at.digest, seq: at.seq, bytes: r.bytes, envelope: r.envelope });
    at = r.envelope.payload && r.envelope.payload.prev ? r.envelope.payload.prev : null;
  }
  await store.commit(mailbox.id, events, at);
  return { state: at ? 'continue' : 'stop', at, kept: events.length };
}
export async function recoverThread({ mailboxes, store, fetchPart, verifyEnvelope, chunk, idle = (f) => f(), onChunk = () => {} }) {
  const out = {};
  for (const mailbox of mailboxes) {
    let r;
    do { r = await new Promise((ok, no) => idle(() => walkChunk({ mailbox, store, fetchPart, verifyEnvelope, chunk }).then(ok, no))); onChunk(mailbox, r); }
    while (r.state === 'continue');
    out[mailbox.id] = r;
  }
  return out;
}
export function memoryStore() {
  const events = new Map(), cursors = new Map();
  return { events, cursors,
    has: async (d) => events.has(d),
    cursor: async (id) => cursors.get(id),
    commit: async (id, list, at) => { for (const e of list) events.set(e.digest, e); cursors.set(id, at); },
  };
}
