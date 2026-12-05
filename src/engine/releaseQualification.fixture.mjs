// Contract fixture for the SG and GOV governance tests. The predecessor and all identities
// exist only in their temporary directory. Its signed test outcomes are not product gate runs.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolvePinnedAssessorKey } from '../../scripts/pinned-assessor-key.mjs';
import { createPrismIdentity } from './stitchKernelCustody.ts';
import { canonicalJson, blake3Digest } from './studioGeneratorCatalog.ts';
import { p256KeyThumbprint, verifyStitchThreadEvent } from './verdantStitchSync.ts';
import { sealChatPayload } from './verdantEncryptedChat.ts';
import { REQUIRED_RELEASE_GATES, SPACE_GATE_RECEIPT_SCHEMA } from './verdantSpaceProposals.ts';

const enc = x => new TextEncoder().encode(canonicalJson(x));
const sha = x => createHash('sha256').update(x).digest('hex');
const algo = { name: 'ECDSA', hash: 'SHA-256' };

/** @param {import('./stitchKernelCustody.ts').PrismInstanceIdentity | null} [existingAssessor] */
export async function createFixtureAssessor(existingAssessor = null) {
  const identity = existingAssessor ?? await createPrismIdentity({ slug: 'governance-fixture-assessor' });
  const issuer = await createPrismIdentity({slug:'test-predecessor-policy'});
  assert.notEqual(identity.prismId,issuer.prismId);
  const ecdsa = {name:'ECDSA',namedCurve:'P-256'};
  const issuerSign = await crypto.subtle.importKey('jwk',issuer.privateKeyJwk,ecdsa,false,['sign']);
  const issuerVerify = await crypto.subtle.importKey('jwk',issuer.publicKeyJwk,ecdsa,false,['verify']);
  const generatorHash = sha(await readFile(new URL(import.meta.url)));
  async function decision(payload) {
    const bytes=enc({issuer:issuer.prismId,...payload});
    const signature=await crypto.subtle.sign(algo,issuerSign,bytes);
    assert.ok(await crypto.subtle.verify(algo,issuerVerify,signature,bytes));
    return sha(Buffer.concat([bytes,Buffer.from(signature)]));
  }
  const signingKey = await crypto.subtle.importKey('jwk', identity.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const { kty, crv, x, y } = identity.publicKeyJwk;
  const bindingId = 'test-assessor-' + randomUUID();
  const binding = enc({ schema: 'prismpm/authority-binding/1', id: bindingId, source_role: 'normative', signature_trust_root: { kty, crv, x, y } });
  const pins = { assessorBindingId: bindingId, assessorBindingSha256: sha(binding) };
  const resolved = await resolvePinnedAssessorKey(pins, async (id, digest) => id === bindingId && digest === sha(binding) ? binding : null);
  assert.equal(resolved.state, 'resolved');
  const hpke = await crypto.subtle.generateKey({name:'X25519'}, true, ['deriveBits']);
  const profile = {prismId:identity.prismId, hpkePublicKey:Buffer.from(await crypto.subtle.exportKey('raw',hpke.publicKey)).toString('base64url'), updatedAt:new Date().toISOString()};

  async function signed(thread, data) {
    const unsigned = {schema:'verdant/thread-event/1', threadId:thread.id, kind:'frame-update', at:new Date().toISOString(),
      senderPrismId:identity.prismId, senderKind:'agent', mlsEpoch:thread.mlsEpoch, body:'Test predecessor evidence', data};
    const digest=blake3Digest(canonicalJson(unsigned));
    const signedBytes=enc({...unsigned,digest});
    const signature=await crypto.subtle.sign(algo,signingKey,signedBytes);
    assert.ok(await crypto.subtle.verify(algo,resolved.assessorKey,signature,signedBytes));
    const event={...unsigned,id:'evt-'+digest.slice(7,19),digest,signatureHex:Buffer.from(signature).toString('hex'),publicKeyJwk:identity.publicKeyJwk};
    const verification=await verifyStitchThreadEvent({event,thread,pinnedKeys:new Map([[identity.prismId,p256KeyThumbprint(identity.publicKeyJwk)]])});
    assert.ok(verification.ok,verification.reason);
    return event;
  }

  async function deliver(runtime, thread, event) {
    const id=await runtime.ensureInitialized();
    const adapter=runtime.getStudioAdapter();
    const keys=await adapter.ensureDerivedPushKeys();
    const sealed=await sealChatPayload({threadId:thread.id,senderPrismId:identity.prismId,
      recipientHpkeKeys:{[id.prismId]:Buffer.from(keys.hpkePk).toString('base64url')},
      innerPayload:{type:'verdant/thread-event/1',event}});
    // Feed the same input boundary used by the adapter's push listener. The runtime decrypts,
    // verifies the event and enforces real thread membership before adding it to the archive.
    await adapter.receivePushBlock(enc({sealedChat:sealed}));
    assert.ok(runtime.readThreadEvents(thread.id).some(e=>e.id===event.id),'recipient did not admit '+event.id);
  }

  function attach(runtime, thread, steward) {
    // Persist only this test's enrolled public binding in its temporary issuer custody.
    const authorityDir=join(runtime.custodyDir,'authorities');
    mkdirSync(authorityDir,{recursive:true});
    writeFileSync(join(authorityDir,pins.assessorBindingSha256+'.bin'),binding);

    const runs=new Map(), deliveries=new Map(), cursors=new Map(), declarations=new Map();
    assert.notEqual(steward,identity.prismId,'assessor must be independent of the release signer');
    const audienceDigest=blake3Digest(canonicalJson([steward]));
    const target={steward,audienceDigest,checkpoint:'fixture-policy-'+randomUUID()};
    let qualified;
    const key=(t,p,r)=>JSON.stringify([t,p,r]);
    const driver={
      onQualified(cb){qualified=cb;}, onWake(){}, retry(){}, offerFresh:async()=>{},
      cursor:async t=>cursors.get(t)??null,
      storePage:async(t,_before,after)=>{cursors.set(t,after);return true;},
      claim:async()=>[], settle:async()=>{}, resolve:async()=>null,
      reserveOrRecover:async()=>{throw Error('No release executor can be started by this fixture');},
      qualification:(t,p,r)=>runs.get(key(t,p,r))??null,
      signingTarget:(t,p,r)=>runs.has(key(t,p,r))?target:null,
      deliveredRequest:(t,p,r)=>deliveries.get(key(t,p,r))??null,
      async ensureSigningRequest({run,target:requested}) {
        assert.deepEqual(requested,target);
        const k=key(run.threadId,run.proposalId,run.revisionDigest);
        assert.equal(runs.get(k),run);
        if(deliveries.has(k))return 'admitted';
        assert.equal((await runtime.ensureInitialized()).prismId,steward);
        const request=await signed(thread,{operation:'fixture-request-signature',steward,runId:run.runId,
          revisionDigest:run.revisionDigest,commit:run.candidateCommit,tree:run.candidateTree,audienceDigest});
        await deliver(runtime,thread,request);
        // A real, separately signed application-level acknowledgement of this delivered request.
        const ack=await runtime.sendThreadEvent({threadId:thread.id,kind:'message',body:'Received test request',data:{requestId:request.id}});
        deliveries.set(k,{id:request.id,sendReceiptId:ack.id,completed:false,steward,audienceDigest,
          runId:run.runId,revisionDigest:run.revisionDigest,commit:run.candidateCommit,tree:run.candidateTree});
        return 'admitted';
      },
    };
    runtime.attachInstalledPreSignDriver(driver);
    runtime.attachPreSignStatusReader({
      authenticatedViewer:()=>steward,
      read:(t,viewer)=>t===thread.id && viewer===steward ? {threadId:t,viewer,revision:target.checkpoint,
        declarations:[...declarations.values()]} : null,
    });
    return {
      async job(proposalId, candidateCommit, candidateTree) {
        const held=runtime.readThreadEvents(thread.id).find(e=>e.data?.proposalId===proposalId && e.data?.schema==='verdant-ui/space-proposal/1');
        assert.ok(held,'Missing admitted release revision');
        const revisionDigest=held.data.digest;
        assert.equal(held.data.body.commit,candidateCommit);
        assert.equal(held.data.body.tree,candidateTree);
        const runId='fixture-job-'+randomUUID();
        const basis={subject:'local:governance-fixture',effect:'assess-fixture',threadId:thread.id,proposalId,revisionDigest,
          candidateCommit,candidateTree,runId,executor:identity.prismId,checkpoint:target.checkpoint,...pins};
        const executableRegistrationId=await decision({...basis,operation:'register-fixture-generator',generatorHash});
        const appointment=await decision({...basis,operation:'appoint-fixture-assessor',executableRegistrationId});
        const executorGrantId=await decision({...basis,operation:'grant-one-fixture-job',executableRegistrationId,appointment});
        const scope={runId,candidateCommit,candidateTree,...pins,executableRegistrationId,executorGrantId};
        const events=[];
        const results=[];
        const k=key(thread.id,proposalId,revisionDigest);
        declarations.set(k,{declarationId:held.id,proposalId,revisionDigest,runId,pendingId:runId,
          state:'running',missingBindings:[]});
        return {
          revisionDigest,
          /** @param {readonly string[]} gates @param {import('../../scripts/verdant-mcp-server.ts').VerdantMcpRuntime | null} [producer] */
          async report(gates, producer = null) {
            for(const gate of gates) {
              assert.ok(REQUIRED_RELEASE_GATES.includes(gate) && !events.some(e=>e.data.gate===gate));
              const data={schema:SPACE_GATE_RECEIPT_SCHEMA,proposalId,revisionDigest,gate,ok:true,...scope};
              const ev=producer ? await producer.sendThreadEvent({threadId:thread.id,kind:'frame-update',body:'Fixture assessor result',data})
                : await signed(thread,data);
              assert.equal(ev.senderPrismId,identity.prismId);
              const verified=await verifyStitchThreadEvent({event:ev,thread,pinnedKeys:new Map([[identity.prismId,p256KeyThumbprint(identity.publicKeyJwk)]])});
              assert.ok(verified.ok,verified.reason);
              if(!producer)await deliver(runtime,thread,ev);
              events.push(ev);
              results.push({proposalId,context:'releases',revisionDigest,signer:ev.senderPrismId,eventId:ev.id,at:ev.at,gate,ok:true,...scope});
            }
            if(producer) {
              await runtime.syncFromPublicIpnsMailboxes();
              for(const ev of events)assert.ok(runtime.readThreadEvents(thread.id).some(e=>e.id===ev.id));
            }
            if(events.length===REQUIRED_RELEASE_GATES.length) {
              runs.set(k,{status:'passed',threadId:thread.id,proposalId,revisionDigest,requiredGates:[...REQUIRED_RELEASE_GATES],results,...scope});
            }
          },
          async request() {
            assert.equal(await qualified(thread.id,proposalId,revisionDigest),'admitted');
            const read=await runtime.handleJsonRpc({jsonrpc:'2.0',id:1,method:'resources/read',
              params:{uri:'verdant://thread/'+thread.id,viewerPrismId:steward}});
            const view=JSON.parse(read.result.contents[0].text).execution;
            const request=view.declarations.find(d=>d.declarationId===held.id)?.signingRequest;
            assert.equal(request?.runId,runId);
            assert.equal(request?.id,deliveries.get(k).id);
            return request.id;
          },
        };
      },
    };
  }
  return {member:Object.freeze({prismId:identity.prismId,kind:'agent',label:'Independent test assessor'}),profile,attach};
}
