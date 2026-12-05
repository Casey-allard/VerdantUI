import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { it } from 'node:test';

it('subscribes as the configured helper, answers fresh allowed human events and recovers a lost send receipt', {timeout:20000}, async () => {
  const dir=await mkdtemp(join(tmpdir(),'verdant-chat-test-'));
  const archive=join(dir,'archive.json'), config=join(dir,'host.json');
  const initial={threadId:'thr-123456789abc', id:'before', mlsEpoch:7, senderPrismId:'prism:alice', senderKind:'human',kind:'message',body:'prior context'};
  const writeConfig=(identity: string) => writeFile(config,JSON.stringify({
    threadId:initial.threadId,helperId:'prism:helper',humanIds:[initial.senderPrismId],database:join(dir,'state.sqlite'),
    mcp:{command:process.execPath,args:[resolve('scripts/fixtures/room-chat-peer.mjs'),dir,identity]},
    responder:{command:process.execPath,args:['--input-type=module','-e',
      "import fs from 'node:fs';const turn=JSON.parse(fs.readFileSync(0,'utf8'));fs.appendFileSync(process.argv[1],JSON.stringify(turn)+'\\n');console.log('reply to '+turn.message.text);",join(dir,'turns')]},
  }));
  const start=() => spawn(process.execPath,['--import','tsx',resolve('scripts/verdant-mcp-server.ts'),'--room-chat',config], {stdio:'ignore'});
  let child: ReturnType<typeof start> | undefined;
  try {
    await writeFile(archive, JSON.stringify([initial]));
    await writeConfig('prism:wrong-helper'); child=start();
    assert.equal((await once(child,'exit'))[0],1);
    assert.equal(await readFile(join(dir,'actions'),'utf8'),'status\n');
    await writeConfig('prism:helper'); child=start();
    assert.equal((await once(child,'exit'))[0],1);
    const first=JSON.parse(await readFile(archive,'utf8'));
    assert.deepEqual(first.filter((e: any)=>e.data).map((e: any)=>e.data.replyToEventId),['input']);
    first.push({...initial,id:'second',body:'again'});
    await writeFile(archive,JSON.stringify(first)); child=start();
    for (let i=0; i<200; i++) {
      if ((await readFile(archive,'utf8')).includes('out-second')) break;
      await pause(25);
    }
    const events=JSON.parse(await readFile(archive,'utf8'));
    assert.deepEqual(events.filter((e: any)=>e.data).map((e: any)=>e.data.replyToEventId),['input','second']);
    const turns=(await readFile(join(dir,'turns'),'utf8')).trim().split('\n').map(s=>JSON.parse(s));
    assert.deepEqual(turns.map(turn=>turn.message.text),['hello','again']);
    assert.ok(turns[0].history.some((m: any)=>m.text===initial.body));
    assert.ok(turns.every(turn=>turn.history.every((m: any)=>m.text!=='other room')));
  } finally {
    if (child && child.exitCode===null && child.signalCode===null) { const stopped=once(child,'exit'); child.kill(); await stopped; }
    await rm(dir,{recursive:true,force:true});
  }
});
