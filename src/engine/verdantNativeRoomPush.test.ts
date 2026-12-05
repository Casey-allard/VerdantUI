import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {VerdantMcpRuntime, type UniversalThreadEvent} from '../../scripts/verdant-mcp-server';
import {createPrismIdentity} from './stitchKernelCustody';
import {parseRoomPushOffer, ROOM_PUSH_KEYS_SCHEMA, ROOM_PUSH_OFFER_SCHEMA} from './verdantRoomPush';
import {ENCRYPTED_CHAT_SCHEMA, type SubstrateProfileRecord} from './verdantEncryptedChat';
import {b64u, openOffer, sealOffer, unb64u} from '../generated/studio/push-engine.mjs';

const threadId = 'thr-0123456789ab';
async function fixture(dir: string, fetchImpl: typeof fetch = async () => new Response('', {status: 404})) {
  mkdirSync(join(dir, 'data'), {recursive:true});
  writeFileSync(join(dir, 'data/identity.json'), JSON.stringify(await createPrismIdentity({slug:'test', carrier:'local'})));
  const runtime = new VerdantMcpRuntime({cwd:dir, dataDir:join(dir,'data'), followedMailboxes:[], putMaxAttempts:1, subscriptionPollIntervalMs:0, fetchImpl});
  const identity = await runtime.ensureInitialized();
  const profile = await runtime.getStudioAdapter().handlePushTool('verdant_push_profile', {}) as SubstrateProfileRecord;
  return {dir, runtime, profile, identity};
}
type Node = Awaited<ReturnType<typeof fixture>>;
function room(n: Node, ids: string[], epoch = 1) {
  const record = {schema:'verdant/universal-thread/1',id:threadId,title:'Room',mlsEpoch:epoch,cardinality:'multi-party',
    participants:ids.map(prismId=>({prismId,kind:'agent'})),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  writeFileSync(join(n.dir,'data/threads',threadId+'.json'), JSON.stringify(record));
}
function archived(n: Node): UniversalThreadEvent[] {
  const path = join(n.dir,'data/threads',threadId+'.jsonl');
  return existsSync(path) ? readFileSync(path,'utf8').trimEnd().split('\n').filter(Boolean).map(l=>JSON.parse(l)) : [];
}
async function tool(n: Node, name: string, args: Record<string,unknown>) {
  const result = await n.runtime.callTool(name,args);
  assert.equal(result.isError, false, result.content[0].text);
  return JSON.parse(result.content[0].text);
}
async function wait(check: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await delay(20);
  }
  assert.ok(check(),'expected event did not arrive');
}
class TestSocket extends EventTarget {
  static channels = new Map<string,TestSocket>();
  readyState = 1;
  onopen?: () => void;
  onmessage?: (ev: MessageEvent) => Promise<void>;
  constructor() {super(); queueMicrotask(()=>this.onopen?.());}
  send(s: string) {
    const m = JSON.parse(s);
    if (m.messageType === 'hello') queueMicrotask(()=>void this.deliver({messageType:'hello',uaid:'fixture-ua'}));
    if (m.messageType === 'register') {
      TestSocket.channels.set(m.channelID,this);
      queueMicrotask(()=>void this.deliver({...m,status:200,pushEndpoint:'https://updates.push.services.mozilla.com/wpush/v2/'+m.channelID}));
    }
  }
  async deliver(m: object) {
    const ev = new MessageEvent('message',{data:JSON.stringify(m)});
    this.dispatchEvent(ev);
    await this.onmessage?.(ev);
  }
  close() {}
}

it('exchanges signed scoped offers, delivers group Web Push both ways, and wakes a separate subscribed MCP process exactly once', async t => {
  const dir = mkdtempSync(join(tmpdir(),'native-room-exchange-'));
  const old = globalThis.WebSocket;
  Object.defineProperty(globalThis,'WebSocket',{configurable:true,writable:true,value:TestSocket});
  const deliveries: Promise<void>[] = [];
  let puts = 0;
  const gone = new Set<string>();
  const fetchImpl: typeof fetch = async (url, init) => {
    if (gone.has(String(url))) return new Response('',{status:410});
    const channelID = String(url).split('/').at(-1)!;
    const socket = TestSocket.channels.get(channelID);
    if (!socket || init?.method !== 'POST') return new Response('', {status:404});
    assert.equal(init.redirect,'error');
    const version = String(++puts);
    deliveries.push(delay(1).then(()=>socket.deliver({messageType:'notification',channelID,version,data:b64u(init.body as Uint8Array)})));
    return new Response('',{status:201});
  };
  const [a,b,c] = await Promise.all(['a','b','c'].map(n=>fixture(join(dir,n),fetchImpl)));
  const subscriber = new VerdantMcpRuntime({cwd:b.dir,dataDir:join(b.dir,'data'),subscriptionPollIntervalMs:0, followedMailboxes:[],fetchImpl});
  t.after(async()=>{ await Promise.allSettled(deliveries); for (const n of [a,b,c]) n.runtime.dispose(); subscriber.dispose();
    Object.defineProperty(globalThis,'WebSocket',{configurable:true,writable:true,value:old}); TestSocket.channels.clear(); rmSync(dir,{recursive:true,force:true}); });
  const nodes = [a,b,c];
  const ids = nodes.map(n=>n.identity.prismId);
  for (const n of nodes) {
    room(n,ids);
    for (const peer of nodes) n.runtime.getStudioAdapter().storePeerProfile(peer.profile);
  }
  const notified: string[] = [];
  subscriber.addNotificationListener(n=>{if(n.method==='notifications/resources/updated') notified.push(String((n.params?._meta as {eventId?:string})?.eventId));});
  await subscriber.handleJsonRpc({id:1,method:'resources/subscribe',params:{uri:'verdant://thread/'+threadId}});
  const command = (n:Node, action:string)=>tool(n,'verdant_room_push',{threadId,action});
  // A sibling already owns B's Autopush socket; enrollment must register through that owner.
  assert.equal((await subscriber.getStudioAdapter().startAutopushListener()).connected, true);
  for (const n of [a,b]) assert.equal((await command(n,'enable')).localPrismId,n.identity.prismId);
  assert.equal((await command(c,'status')).enabled,false);
  // The first key and endpoint records arrive via sealed store-and-forward while the devices have no push addresses.
  async function bootstrap(from: Node,to: Node) {
    for (const event of archived(from).filter(e=>e.kind==='frame-update' && e.senderPrismId===from.identity.prismId)) {
      const sealedChat = await from.runtime.getStudioAdapter().sealChatForParticipants({threadId,participantPrismIds:ids,
        innerPayload:{type:'verdant/thread-event/1',event}});
      await to.runtime.getStudioAdapter()['receivePushBlock'](new TextEncoder().encode(JSON.stringify({type:ENCRYPTED_CHAT_SCHEMA,sealedChat})));
    }
  }
  for(let n=0;n<5;n++) {
    await bootstrap(a,b); await bootstrap(b,a);
    if ((await command(a,'enable')).registered.includes(b.identity.prismId) && (await command(b,'enable')).registered.includes(a.identity.prismId)) break;
  }
  assert.deepEqual((await command(a,'status')).registered,[b.identity.prismId]);
  assert.deepEqual((await command(b,'status')).registered,[a.identity.prismId]);
  const before = archived(a).filter(e=>parseRoomPushOffer(e.data)).length;
  await bootstrap(b,a); await command(a,'enable');
  assert.equal(archived(a).filter(e=>parseRoomPushOffer(e.data)).length,before);
  assert.equal(a.runtime.getStudioAdapter().bindingFor(b.identity.prismId),undefined);
  const sent = await a.runtime.sendThreadEvent({threadId,kind:'message',body:'from A, only through Web Push'});
  await wait(()=>archived(b).some(e=>e.id===sent.id) && notified.includes(sent.id));
  const reply = await b.runtime.sendThreadEvent({threadId,kind:'message',body:'from B, only through Web Push'});
  await wait(()=>archived(a).some(e=>e.id===reply.id));
  assert.equal(notified.filter(id=>id===sent.id).length,1);
  assert.ok(puts>=2);
  const scope = {threadId,epoch:1};
  const previous = a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope)!;
  gone.add(previous.endpoint);
  await a.runtime.sendThreadEvent({threadId,kind:'message',body:'force provider expiration'});
  await wait(()=>archived(a).some(e=>e.data?.renewFor===previous.controlId));
  for(let n=0;n<5;n++) {
    await bootstrap(a,b); await command(b,'enable'); await bootstrap(b,a); await command(a,'enable');
    if(a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope)?.endpoint!==previous.endpoint &&
      (await command(a,'status')).registered.includes(b.identity.prismId)) break;
  }
  assert.ok(a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope));
  const activeAfterRenewal = a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope);
  const trace = (n:Node) => archived(n).filter(e=>e.data?.schema===ROOM_PUSH_OFFER_SCHEMA).map(e=>({
    id:e.id,peer:e.senderPrismId,reply:e.data?.inReplyTo,renew:e.data?.renewFor,request:e.data?.requestReciprocal,
  }));
  assert.notEqual(activeAfterRenewal?.endpoint,previous.endpoint,JSON.stringify({
    previous:previous.controlId, active:activeAfterRenewal?.controlId,a:trace(a),b:trace(b),
    statusA:await command(a,'status'),statusB:await command(b,'status'),
  }));
  // An out-of-order second offer can legitimately contain the very same, permanently retired URL.
  const oldEvent = archived(a).find(e => e.id === previous.controlId)!;
  const obsolete = parseRoomPushOffer(oldEvent.data)!.offer;
  const replacement = a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope)!;
  await a.runtime.getStudioAdapter().handlePushTool('verdant_push_register',
    {peer:b.identity.prismId, enc:obsolete.enc, ct:obsolete.ct},
    {...scope,controlId:'evt-aaaaaaaaaaaa',peerKeyDigest:replacement.peerKeyDigest});
  assert.equal(a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope)?.endpoint,replacement.endpoint);
  assert.equal(a.runtime.getStudioAdapter().roomBindingExpired(b.identity.prismId,scope,'evt-aaaaaaaaaaaa'),true);
  const recovered = await a.runtime.sendThreadEvent({threadId,kind:'message',body:'after endpoint renewal'});
  await wait(()=>archived(b).some(e=>e.id===recovered.id));
  // A signed outer enrollment cannot smuggle an arbitrary HTTP destination or another member's binding.
  const key = (await a.runtime.getStudioAdapter().ensureDerivedPushKeys()).hpkePk;
  const profileB = b.profile;
  for(const [signedBy,endpoint] of [[b.identity.prismId,'http://127.0.0.1/'],[c.identity.prismId,'https://fcm.googleapis.com/fcm/send/fixture']]) {
    const {enc,ct} = await sealOffer(key,new TextEncoder().encode(JSON.stringify({signedBy,endpoint,keys:{auth:b64u(new Uint8Array(16)),p256dh:profileB.vapidPublicKey}})));
    await assert.rejects(a.runtime.getStudioAdapter().handlePushTool('verdant_push_register',{peer:b.identity.prismId,enc:b64u(enc),ct:b64u(ct)},
      {threadId,epoch:1,controlId:'invalid'}));
  }
  const beforeRotation = archived(a).filter(e=>e.senderPrismId===a.identity.prismId && e.data?.schema===ROOM_PUSH_OFFER_SCHEMA);
  const newKeys = await crypto.subtle.generateKey({name:'X25519'},true,['deriveBits']) as CryptoKeyPair;
  const hpkePublicKey = b64u(new Uint8Array(await crypto.subtle.exportKey('raw',newKeys.publicKey)));
  await b.runtime.sendThreadEvent({threadId,kind:'frame-update',body:'rotate HPKE',data:{
    schema:ROOM_PUSH_KEYS_SCHEMA,hpkePublicKey,senderVapidPublicKey:b.profile.vapidPublicKey,requestKeys:true}});
  await bootstrap(b,a); await command(a,'enable');
  assert.equal(a.runtime.getStudioAdapter().bindingFor(b.identity.prismId,scope),undefined);
  const afterRotation = archived(a).filter(e=>e.senderPrismId===a.identity.prismId && e.data?.schema===ROOM_PUSH_OFFER_SCHEMA && !beforeRotation.some(old=>old.id===e.id));
  assert.equal(afterRotation.length,1);
  const renewed = parseRoomPushOffer(afterRotation[0].data)!;
  const sub = JSON.parse(new TextDecoder().decode(await openOffer(newKeys.privateKey,unb64u(renewed.offer.enc),unb64u(renewed.offer.ct))));
  assert.equal(sub.signedBy,a.identity.prismId);
  const fromB = archived(b).find(e=>e.senderPrismId===b.identity.prismId && e.data?.schema===ROOM_PUSH_OFFER_SCHEMA);
  assert.ok(fromB);
  room(a,ids,2);
  assert.deepEqual((await command(a,'status')).registered,[]);
  await bootstrap(b,a); await command(a,'enable');
  assert.deepEqual((await command(a,'status')).registered,[]);
  await command(a,'disable');
  assert.equal((await command(a,'status')).enabled,false);
});

it('pages the member archive before the retention window and refuses future cursors, invalid limits and nonmember access', async t => {
  const dir=mkdtempSync(join(tmpdir(),'room-archive-page-'));
  const a=await fixture(dir);
  t.after(()=>{a.runtime.dispose();rmSync(dir,{recursive:true,force:true});});
  const self=a.identity.prismId;
  room(a,[self]);
  const events=Array.from({length:1081},(_,i)=>({id:'event-'+i,kind:'message',threadId,body:'row '+i}));
  writeFileSync(join(dir,'data/threads',threadId+'.jsonl'),events.map(e=>JSON.stringify(e)+'\n').join(''));
  const read=(params:Record<string,unknown>)=>a.runtime.handleJsonRpc({id:1,method:'resources/read',params:{uri:'verdant://thread/'+threadId,history:true,...params}});
  const decode=(r:unknown)=>JSON.parse((r as {result:{contents:{text:string}[]}}).result.contents[0].text);
  const page=decode(await read({afterSeq:10,limit:3}));
  assert.equal(page.latestSeq,1081);assert.equal(page.hasMore,true);
  assert.deepEqual(page.events.map((e:{eventSeq:number})=>e.eventSeq),[11,12,13]);
  assert.equal(decode(await read({afterSeq:1079,limit:50})).hasMore,false);
  assert.ok((await read({afterSeq:1082,limit:2}))?.error);
  assert.ok((await read({afterSeq:0,limit:51}))?.error);
  room(a,['prism:someone-else']);
  assert.ok((await read({afterSeq:0,viewerPrismId:'prism:someone-else'}))?.error);
});

it('returns already admitted events while history is stalled and shares one scan across concurrent polls', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'room-bounded-poll-'));
  const a=await fixture(dir);
  t.after(()=>{a.runtime.dispose();rmSync(dir,{recursive:true,force:true});});
  room(a,[a.identity.prismId]);
  const event=await a.runtime.sendThreadEvent({threadId,kind:'message',body:'already here'});
  let scans=0;let finish!:()=>void;
  const gate=new Promise<void>(resolve=>{finish=resolve;});
  a.runtime.syncFromPublicIpnsMailboxes=async()=>{scans++;await gate;return {ingested:4,refused:[]};};
  const poll=()=>tool(a,'verdant_thread_poll',{threadId});
  const [first,second]=await Promise.all([poll(),poll()]);
  assert.equal(scans,1); assert.equal(first.syncPending,true);assert.equal(second.ingested,null);
  assert.ok(JSON.stringify(first).includes(event.id));
  finish();
  const final=await poll();assert.equal(final.syncPending,false);assert.equal(final.ingested,4);assert.equal(scans,1);
});
