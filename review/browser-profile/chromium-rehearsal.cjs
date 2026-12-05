const { createServer } = require('node:http');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const old = path.resolve(process.argv[2]);
const next = path.resolve(process.argv[3]);
const { build } = require(require.resolve('esbuild', { paths: [next] }));
const { chromium } = require(require.resolve('playwright', { paths: [next] }));
const run = async () => {
  const versions = {};
  for (const [key, dir] of Object.entries({old, next})) {
    const contents = `
      import { VerdantStitchSyncClient } from "./src/engine/verdantStitchSync";
      const sync = new VerdantStitchSyncClient();
      window.probe = async function() {
        const identity = await sync.ensureIdentity();
        const ok = await sync.publishOwnProfile();
        const store = sync.getMailboxReservationStore();
        const name = sync.getSnapshot().localIpnsName;
        const res = await store.loadReservation(name);
        const checkpoint = await store.loadCheckpoint(name);
        return { ok, prismId: identity.prismId, name, reservation: res && { state: res.state, id: res.envelopeId, seq: res.nextSequence, event: res.eventId }, checkpoint: checkpoint && { seq: checkpoint.sequence, id: checkpoint.envelopeId }, nativeFlag: sync.profilePublished };
      };`;
    const built = await build({stdin:{contents,resolveDir:dir,loader:'ts'}, absWorkingDir:dir, platform:'browser', bundle:true, format:'iife', write:false, logLevel:'silent', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"'}});
    versions[key] = built.outputFiles[0].contents;
  }
  let version = 'old';
  let pub = false;
  let corrupted = false;
  const records = new Map();
  const http = createServer((req, res) => {
    if (req.url === '/app.js') return res.setHeader('content-type','application/javascript').end(versions[version]);
    return res.setHeader('content-type', 'text/html').end('<!doctype html><script src="/app.js"></script>');
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + http.address().port;
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'verdant-profile-recovery-rehearsal-'));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(profile, {channel:'chrome',headless:true,serviceWorkers:'block',args:['--disable-background-networking','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    let tries=0, hits=0;
    await ctx.route('**/*', async route => {
      const req = route.request(), u = new URL(req.url());
      if (u.origin === origin) return route.continue();
      const hdrs = {'access-control-allow-origin':'*','access-control-allow-methods':'GET, PUT, OPTIONS','access-control-allow-headers':'*','content-type':'application/vnd.ipfs.ipns-record'};
      if (req.method() === 'OPTIONS') return route.fulfill({status:204,headers:hdrs});
      const name = u.pathname.match(/\/(?:ipns)\/([^/]+)/)?.[1] || u.hostname.split('.')[0];
      if (req.method() === 'PUT') {
        tries++;
        const body=req.postDataBuffer();if (body) records.set(name,body);
        return route.fulfill({status:429,headers:hdrs,body:'writer temporarily rate limited'});
      }
      if (pub && records.has(name)) {
        hits++;
        const copy = Buffer.from(records.get(name));
        if (corrupted) copy[Math.floor(copy.length/2)] ^= 1;
        return route.fulfill({status:200,headers:hdrs,body:copy});
      }
      return route.fulfill({status:404,headers:hdrs,body:'absent'});
    });
    const page = await ctx.newPage();page.on('pageerror',e=>console.error(e.message));
    await page.goto(origin); const one=await page.evaluate(()=>window.probe());
    console.log('old first', JSON.stringify(one), 'writes',tries);
    assert.equal(one.ok,false);assert.equal(one.reservation.seq,1);assert.ok(records.get(one.name));assert.equal(one.checkpoint,null);
    pub=true;
    await page.reload(); const stuck=await page.evaluate(()=>window.probe());
    console.log('old retry', JSON.stringify(stuck));
    assert.deepEqual(stuck.reservation,one.reservation);assert.equal(stuck.ok,false);
    if (process.argv.includes('--control'))return;
    corrupted = true; version = 'next';
    await page.reload();
    const rejected = await page.evaluate(()=>window.probe());
    console.log('patched corrupt reader',JSON.stringify(rejected));
    assert.equal(rejected.ok,false);assert.deepEqual(rejected.reservation,one.reservation);assert.equal(rejected.checkpoint,null);
    corrupted=false;const before=tries;
    await page.reload();const recovered=await page.evaluate(()=>window.probe());
    console.log('patched after update', JSON.stringify(recovered),'new puts',tries-before,'public reads',hits);
    assert.equal(recovered.prismId,one.prismId);assert.equal(recovered.ok,true);assert.equal(recovered.reservation,null);assert.equal(recovered.checkpoint.seq,1);assert.equal(recovered.checkpoint.id,one.reservation.id);assert.equal(tries,before);assert.ok(hits);
    await page.reload();const final=await page.evaluate(()=>window.probe());
    console.log('patched after restart', JSON.stringify(final), 'sha256',createHash('sha256').update(records.get(one.name)).digest('hex'));
    assert.equal(final.ok,true);assert.equal(final.reservation,null);assert.deepEqual(final.checkpoint,recovered.checkpoint);assert.equal(tries,before);
  } finally { await ctx?.close(); http.closeAllConnections(); await new Promise(r=>http.close(r)); await fs.rm(profile,{recursive:true,force:true}); }
};
run().catch(err=>{console.error(err);process.exitCode=1});
