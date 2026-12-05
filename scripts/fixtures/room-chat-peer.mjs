// Test peer over real newline-delimited stdio. Its archive survives a lost send receipt.
import { appendFileSync, existsSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

const [dir, self] = process.argv.slice(2);
const archive = join(dir, 'archive.json');
const room = 'thr-123456789abc';
const human = 'prism:alice';
const helper = 'prism:helper';
const uri = 'verdant://thread/' + room;
const send = msg => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...msg})+'\n');
const notify = () => send({method:'notifications/resources/updated',params:{uri}});
const basic = {id:room, mlsEpoch:7, participants:[
  {prismId:helper,kind:'agent'}, {prismId:human,kind:'human'}, {prismId:'prism:guest',kind:'human'},
]};
const event = (id, senderPrismId, senderKind, body, mlsEpoch=7) => ({id,threadId:room,kind:'message',senderPrismId,senderKind,body,mlsEpoch});
let seenEpoch=basic.mlsEpoch;
if (existsSync(join(dir,'delayed'))) watch(join(dir,'archive.json'),{persistent:false},()=>notify());
for await (const line of createInterface({input:process.stdin})) {
  const {id,method,params} = JSON.parse(line);
  if (id === undefined) continue;
  const thread=existsSync(join(dir,'roster')) ? JSON.parse(readFileSync(join(dir,'roster'),'utf8')) : basic;
  if(seenEpoch!==thread.mlsEpoch){seenEpoch=thread.mlsEpoch;notify();}
  const rows = JSON.parse(readFileSync(archive,'utf8'));
  const result = value => send({id,result:value});
  const toolResult = value => result({content:[{type:'text',text:JSON.stringify(value)}]});
  if (method === 'initialize' || method === 'resources/subscribe') result({});
  else if (method === 'resources/read') {
    result({contents:[{uri,text:JSON.stringify({thread,latestSeq:rows.length,hasMore:false,
      events:rows.slice(params.afterSeq).map((e,i)=>({...e,eventSeq:i+params.afterSeq+1}))})}]});
  } else if (method === 'tools/call' && params.name === 'verdant_room_push') {
    appendFileSync(join(dir,'actions'),params.arguments.action+'\n');
    toolResult({threadId:room,localPrismId:self,enabled:params.arguments.action==='enable'});
    if(params.arguments.action==='enable' && existsSync(join(dir,'delayed')) && rows.length===1) {
      rows.push(event('slow',human,'human','old slow message'),event('buffered',human,'human','old buffered message'));
      writeFileSync(archive,JSON.stringify(rows));notify();
    } else if (params.arguments.action==='enable' && rows.length===1) {
      rows.push(event('guest','prism:guest','human','ignore'),event('bot',helper,'agent','ignore'),
        event('wrong',human,'human','other room'),event('input',human,'human','hello'));
      rows[3].threadId='thr-aaaaaaaaaaaa';
      writeFileSync(archive,JSON.stringify(rows)); notify(); notify();
    }
  } else if (method === 'tools/call' && params.name === 'verdant_thread_send') {
    const args=params.arguments;
    const reply={...event('out-'+args.data.replyToEventId,helper,'agent',args.body,thread.mlsEpoch),data:{...args.data, replyRoomBinding:args.expectedRoomBinding}};
    rows.push(reply); writeFileSync(archive,JSON.stringify(rows));
    if (args.data.replyToEventId==='input') process.exit(23); // Committed, acknowledgement lost.
    toolResult({event:reply}); notify();
  } else send({id,error:{code:-32601,message:'Unexpected method '+method}});
}
