// The canonical history kappa (Studio.Forge.HistoryKappa): a name for a repository history that depends only on its
// content, never on how a capsule packs it. VDNT_GIT_HIST_V1 hashes the exact capsule bytes (magic, metaLen, meta, pack),
// so a re-pack of the same objects gets a new capsuleKappa (Gemini evt-40ae66c728ce). A Git object id already names its
// content: the hash of "TYPE SIZE\0BODY" under the repository's object format, SHA-1 or SHA-256 (Git object format;
// hash-function-transition), and commits, trees and tags name what they reach. So the closure of a history is fixed by
// its refs once every reachable object is present and hashes to its id. historyKappa is sha256 over the canonical bytes
//   "verdant/history-closure/1\n" "object-format " FORMAT "\n" then, sorted by the UTF-8 bytes of NAME, one line
//   NAME " " TARGET "\n" per ref, TARGET an object id or "ref: " NAME for a symbolic ref,
// and objectsDigest is sha256 over the sorted raw object ids of the closure, which a want/have delta checks against.
// Gitlinks (tree mode 160000) name commits of another repository and are not walked.
export class Refusal extends Error { constructor(code, why) { super('refused ' + code + ': ' + why); this.code = code; } }
const te = new TextEncoder();
const hexOf = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
const FORMATS = { sha1: { algo: 'SHA-1', len: 20 }, sha256: { algo: 'SHA-256', len: 32 } };
const cmpBytes = (a, b) => { const x = te.encode(a), y = te.encode(b); for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; };
const join = (list) => { const o = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let i = 0; for (const b of list) { o.set(b, i); i += b.length; } return o; };
export async function objectId(format, type, body) {
  const head = te.encode(type + ' ' + body.length + '\0');
  return hexOf(await globalThis.crypto.subtle.digest(FORMATS[format].algo, join([head, body])));
}
function links(format, type, body) {
  const out = [], text = () => new TextDecoder().decode(body);
  if (type === 'commit' || type === 'tag') {
    for (const line of text().split('\n')) { if (line === '') break; const m = /^(tree|parent|object) ([0-9a-f]+)$/.exec(line); if (m) out.push(m[2]); }
  } else if (type === 'tree') {
    const n = FORMATS[format].len;
    for (let i = 0; i < body.length;) {
      const sp = body.indexOf(32, i), nul = body.indexOf(0, sp);
      const mode = new TextDecoder().decode(body.subarray(i, sp));
      const id = hexOf(body.subarray(nul + 1, nul + 1 + n));
      if (mode !== '160000') out.push(id);
      i = nul + 1 + n;
    }
  }
  return out;
}
// closure({objectFormat, refs: {name: id | 'ref: name'}, objects: Map id -> {type, body}}): every reachable id, checked.
export async function closure({ objectFormat, refs, objects }) {
  if (!FORMATS[objectFormat]) throw new Refusal('ERR_OBJECT_FORMAT', objectFormat + ' is no Git object format, which are sha1 and sha256');
  const seen = new Set(), todo = [];
  for (const [name, t] of Object.entries(refs)) {
    if (t.startsWith('ref: ')) { if (!(t.slice(5) in refs)) throw new Refusal('ERR_INCOMPLETE_CLOSURE', name + ' points at ' + t.slice(5) + ', which is no ref of the history'); }
    else todo.push(t);
  }
  while (todo.length) {
    const id = todo.pop(); if (seen.has(id)) continue;
    const o = objects.get(id);
    if (!o) throw new Refusal('ERR_INCOMPLETE_CLOSURE', id + ' is reachable from the refs but not held');
    if ((await objectId(objectFormat, o.type, o.body)) !== id) throw new Refusal('ERR_OBJECT_MISMATCH', 'the ' + o.type + ' held as ' + id + ' does not hash to its id');
    seen.add(id); for (const l of links(objectFormat, o.type, o.body)) if (!seen.has(l)) todo.push(l);
  }
  return [...seen].sort();
}
export async function historyKappa(h) {
  const ids = await closure(h);
  const names = Object.keys(h.refs).sort(cmpBytes);
  const canon = 'verdant/history-closure/1\nobject-format ' + h.objectFormat + '\n' + names.map((n) => n + ' ' + h.refs[n] + '\n').join('');
  const kappa = hexOf(await globalThis.crypto.subtle.digest('SHA-256', te.encode(canon)));
  const objectsDigest = hexOf(await globalThis.crypto.subtle.digest('SHA-256', join(ids.map(unhex))));
  return { historyKappa: kappa, objectsDigest, refs: names.length, objects: ids.length };
}
// A pin holds historyKappa beside capsuleKappa; a capsule, or a delta applied to one, is held under a pin only when
// its closure has the pin's historyKappa and objectsDigest.
export async function checkAgainstPin(pin, h) {
  const k = await historyKappa(h);
  if (k.historyKappa !== pin.historyKappa || k.objectsDigest !== pin.objectsDigest) throw new Refusal('ERR_HISTORY_MISMATCH', 'the closure is ' + k.historyKappa + ', not the pin\'s ' + pin.historyKappa);
  return { ...k, capsuleKappa: pin.capsuleKappa, samePack: h.capsuleKappa === pin.capsuleKappa };
}
