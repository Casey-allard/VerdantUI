// The verdant-mcp handlers of the secure-push tools, over the generated push engine. The host gives `node`: its signed
// profile, its HPKE and VAPID keys, a store with an atomic commit, and fetch. Refusals are Studio.Push's codes.
import * as E from './push-engine.mjs';
const SECRET = ['endpoint', 'p256dh', 'auth'];
const scrub = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SECRET.includes(k) ? undefined : v)));
export const handlers = (node) => ({
  verdant_push_profile: async ({ publish } = {}) => { const p = await node.profile(); if (publish) await node.publishProfile(p); return scrub(p); },
  verdant_push_register: async ({ peer, enc, ct }) => {
    const sub = JSON.parse(new TextDecoder().decode(await E.openOffer(node.hpke.sk, E.unb64u(enc), E.unb64u(ct))));
    if (!(await node.authorized(peer, sub.signedBy))) throw new Error('ERR_UNAUTHORIZED_KEY: the key that registers this subscription is not one ' + peer + ' authorized');
    await node.store.bind(peer, sub);
    return { registered: peer };
  },
  verdant_push_send: async ({ peer, blockBase64url, urgency = 'normal', ttl = 86400 }) => {
    const sub = await node.store.binding(peer);
    if (!sub) throw new Error('ERR_NOT_REGISTERED: ' + peer + ' has no bound subscription');
    const block = E.unb64u(blockBase64url), cid = await E.cidOf(block);
    if (block.length > E.MAX_PLAINTEXT) return { split: true, cid, chunks: Math.ceil(block.length / E.MAX_PLAINTEXT) };
    const body = await E.encryptPush(E.unb64u(sub.keys.p256dh), E.unb64u(sub.keys.auth), block);
    const r = await node.fetch(sub.endpoint, { method: 'POST', body, headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency,
      Authorization: await E.vapidHeader(node.vapid.sk, node.vapid.pk, sub.endpoint, node.subject, Math.floor(Date.now() / 1000)) } });
    return { cid, transport: r.status === 201 ? 'accepted' : 'retrying', status: r.status, custody: 'none' };
  },
  verdant_push_inbox: async ({ since } = {}) => ({ accepted: await node.store.accepted(since) }),
});
