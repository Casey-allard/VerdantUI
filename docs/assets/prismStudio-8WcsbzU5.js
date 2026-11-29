import{c as e,o as t,p as n,t as r,u as i}from"./verdant-studio-organs-YV-Fifiv.js";var a=`verdant-ui/holo/1`,o=`verdant-ui-studio-v1`,s=1,c=`projects`,l=`prism_kv`,u=Object.freeze({observer:!0,storage:!0,browser:!0,network:!1}),d={inputs:{type:`object`,properties:{action:{type:`string`,description:`Action or command to dispatch to this Prism.`},message:{type:`string`,description:`Freeform user or Observer input text.`}}},outputs:[`prism.ready`,`prism.output`]};function f(e){if(typeof e!=`object`||!e)return JSON.stringify(e);if(Array.isArray(e))return`[${e.map(e=>f(e)).join(`,`)}]`;let t=e;return`{${Object.keys(t).filter(e=>t[e]!==void 0).sort().map(e=>`${JSON.stringify(e)}:${f(t[e])}`).join(`,`)}}`}var p=new Uint32Array([1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298]);function m(e){let t=new TextEncoder().encode(e),n=t.length*8,r=Math.ceil((t.length+9)/64)*64,i=new Uint8Array(r);i.set(t),i[t.length]=128;let a=new DataView(i.buffer);a.setUint32(r-8,Math.floor(n/4294967296),!1),a.setUint32(r-4,n>>>0,!1);let o=1779033703,s=3144134277,c=1013904242,l=2773480762,u=1359893119,d=2600822924,f=528734635,m=1541459225,h=new Uint32Array(64),g=(e,t)=>e>>>t|e<<32-t;for(let e=0;e<r;e+=64){for(let t=0;t<16;t++)h[t]=a.getUint32(e+t*4,!1);for(let e=16;e<64;e++){let t=g(h[e-15],7)^g(h[e-15],18)^h[e-15]>>>3,n=g(h[e-2],17)^g(h[e-2],19)^h[e-2]>>>10;h[e]=h[e-16]+t+h[e-7]+n>>>0}let t=o,n=s,r=c,i=l,_=u,v=d,y=f,b=m;for(let e=0;e<64;e++){let a=g(_,6)^g(_,11)^g(_,25),o=_&v^~_&y,s=b+a+o+p[e]+h[e]>>>0,c=(g(t,2)^g(t,13)^g(t,22))+(t&n^t&r^n&r)>>>0;b=y,y=v,v=_,_=i+s>>>0,i=r,r=n,n=t,t=s+c>>>0}o=o+t>>>0,s=s+n>>>0,c=c+r>>>0,l=l+i>>>0,u=u+_>>>0,d=d+v>>>0,f=f+y>>>0,m=m+b>>>0}return[o,s,c,l,u,d,f,m].map(e=>e.toString(16).padStart(8,`0`)).join(``)}function h(e){return`sha256:${m(f({schema:a,name:e.name,summary:e.summary,streams:e.streams,grants:e.grants,app:e.app}))}`}function g(e){return e.replace(/^sha256:/,``).slice(0,10)}function _(e,t=`prism`){return e.toLowerCase().replace(/[^a-z0-9]+/g,`_`).replace(/^_+|_+$/g,``).slice(0,32)||t.replace(/[^a-z0-9_]/gi,`_`).slice(0,24)}function v(e){return`prism_${e.slug}`}function y(e){let t={name:e.name.trim()||`Untitled Prism`,summary:e.summary.trim(),streams:e.streams,grants:{observer:!!e.grants.observer,storage:!!e.grants.storage,browser:e.grants.browser!==!1,network:!!e.grants.network},app:{html:e.app.html,css:e.app.css,js:e.app.js}};return{...t,digest:h(t)}}function b(e){let t={schema:a,digest:h(e),name:e.name,summary:e.summary,streams:e.streams,grants:e.grants,app:e.app};return JSON.stringify(t,null,2)}function x(e){if(e instanceof Uint8Array){if(e.length>=4&&e[0]===72&&e[1]===79&&e[2]===76&&e[3]===79)throw Error(`Binary .holo container detected. Export a VerdantUI .holo package or provide a JSON-encoded verdant-ui/holo/1 archive.`);e=new TextDecoder().decode(e)}let t;try{t=JSON.parse(e)}catch(e){throw Error(`Invalid .holo file: ${e instanceof Error?e.message:`malformed JSON`}`)}if(!t||typeof t!=`object`)throw Error(`Invalid .holo file: expected JSON object.`);let n=t;if(n.schema!==`verdant-ui/holo/1`)throw Error(`Unsupported .holo schema "${String(n.schema??`missing`)}" (expected "${a}").`);if(typeof n.name!=`string`||!n.app||typeof n.app!=`object`)throw Error(`Invalid .holo archive: missing required name or app bundle.`);let r=n.app,i=n.grants??{},o=n.streams??{},s=o.inputs&&typeof o.inputs==`object`?o.inputs:d.inputs,c=Array.isArray(o.outputs)?o.outputs.filter(e=>typeof e==`string`):[...d.outputs],l={name:n.name,summary:typeof n.summary==`string`?n.summary:``,streams:{inputs:s,outputs:c},grants:{observer:i.observer!==!1,storage:i.storage!==!1,browser:i.browser!==!1,network:i.network===!0},app:{html:typeof r.html==`string`?r.html:``,css:typeof r.css==`string`?r.css:``,js:typeof r.js==`string`?r.js:``}},u=h(l);if(typeof n.digest==`string`&&n.digest!==u)throw Error(`Integrity check failed: .holo digest mismatch (declared ${g(n.digest)}, computed ${g(u)}).`);return{...l,digest:u}}function S(e){switch(e){case`kanban`:return y({name:`Task Board`,summary:`Three-column Kanban board with local persistence, Markdown export, and Thread task commands.`,streams:{inputs:{type:`object`,properties:{action:{type:`string`,enum:[`list`,`add`,`complete`,`status`],description:`List tasks, add a new task, or mark a task done.`},message:{type:`string`,description:`Task title when adding or completing.`}}},outputs:[`task.added`,`task.moved`,`task.completed`]},grants:{...u},app:{html:`<div class="kb-app">
  <header class="kb-head">
    <div>
      <h1>Task Board</h1>
      <p id="counts" class="v-muted">0 tasks</p>
    </div>
    <button id="exportBtn" class="v-btn">Export Markdown</button>
  </header>
  <form id="addForm" class="kb-form">
    <input id="taskInput" class="v-input" placeholder="Add a new task..." />
    <button type="submit" class="v-btn v-btn-primary">Add</button>
  </form>
  <div class="kb-cols">
    <section class="kb-col" data-col="todo"><h2>To Do</h2><div class="kb-list" id="col-todo"></div></section>
    <section class="kb-col" data-col="doing"><h2>In Progress</h2><div class="kb-list" id="col-doing"></div></section>
    <section class="kb-col" data-col="done"><h2>Done</h2><div class="kb-list" id="col-done"></div></section>
  </div>
</div>`,css:`.kb-app { max-width: 920px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
.kb-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.kb-head h1 { margin: 0; font-size: 18px; font-weight: 700; }
.kb-head p { margin: 2px 0 0; font-size: 12px; }
.kb-form { display: flex; gap: 8px; }
.kb-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.kb-col { background: var(--v-surface); border: 1px solid var(--v-border); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; min-height: 220px; }
.kb-col h2 { margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--v-muted); }
.kb-list { display: flex; flex-direction: column; gap: 8px; }
.kb-card { border: 1px solid var(--v-border); border-radius: 8px; padding: 10px; background: var(--v-bg); display: flex; flex-direction: column; gap: 8px; }
.kb-title { font-size: 13px; font-weight: 500; word-break: break-word; }
.kb-actions { display: flex; gap: 6px; justify-content: flex-end; }
.kb-mini { height: 26px; padding: 0 8px; font-size: 11px; border-radius: 6px; }`,js:`let tasks = [
  { id: 't1', title: 'Draft architecture notes', col: 'todo' },
  { id: 't2', title: 'Review open tasks', col: 'doing' },
];
const cols = ['todo', 'doing', 'done'];
const countsEl = document.getElementById('counts');
const inputEl = document.getElementById('taskInput');

async function save() {
  await window.verdant.storage.set('tasks', tasks);
}

function render() {
  const doneCount = tasks.filter((t) => t.col === 'done').length;
  countsEl.textContent = tasks.length + ' total · ' + doneCount + ' completed';
  for (const col of cols) {
    const container = document.getElementById('col-' + col);
    container.innerHTML = '';
    const items = tasks.filter((t) => t.col === col);
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'kb-card';
      const title = document.createElement('div');
      title.className = 'kb-title';
      title.textContent = item.title;
      const actions = document.createElement('div');
      actions.className = 'kb-actions';
      const idx = cols.indexOf(col);
      if (idx > 0) {
        const back = document.createElement('button');
        back.className = 'v-btn kb-mini';
        back.textContent = '←';
        back.onclick = async () => { item.col = cols[idx - 1]; await save(); render(); };
        actions.appendChild(back);
      }
      if (idx < cols.length - 1) {
        const next = document.createElement('button');
        next.className = 'v-btn kb-mini';
        next.textContent = idx === 1 ? 'Done ✓' : '→';
        next.onclick = async () => {
          item.col = cols[idx + 1];
          await save();
          window.verdant.emit(item.col === 'done' ? 'task.completed' : 'task.moved', { title: item.title, col: item.col });
          render();
        };
        actions.appendChild(next);
      }
      const del = document.createElement('button');
      del.className = 'v-btn kb-mini';
      del.textContent = '×';
      del.onclick = async () => { tasks = tasks.filter((t) => t.id !== item.id); await save(); render(); };
      actions.appendChild(del);
      card.append(title, actions);
      container.appendChild(card);
    }
  }
}

document.getElementById('addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = inputEl.value.trim();
  if (!title) return;
  tasks.unshift({ id: 't_' + Date.now().toString(36), title, col: 'todo' });
  inputEl.value = '';
  await save();
  window.verdant.emit('task.added', { title });
  render();
});

document.getElementById('exportBtn').addEventListener('click', async () => {
  const md = cols.map((c) => '## ' + c.toUpperCase() + '\\n' + tasks.filter((t) => t.col === c).map((t) => '- ' + t.title).join('\\n')).join('\\n\\n');
  await window.verdant.browser.downloadFile('task-board.md', md, 'text/markdown');
  await window.verdant.browser.notify('Exported', 'Saved task-board.md');
});

window.verdant.onInput(async (payload) => {
  const raw = String(payload?.message || '').trim();
  const action = String(payload?.action || '').toLowerCase();
  if (action === 'add' || /^add\\s+/i.test(raw)) {
    const title = raw.replace(/^add\\s+/i, '').replace(/^["']|["']$/g, '').trim();
    if (title) {
      tasks.unshift({ id: 't_' + Date.now().toString(36), title, col: 'todo' });
      await save();
      render();
      return { added: title, total: tasks.length };
    }
  }
  return {
    total: tasks.length,
    todo: tasks.filter((t) => t.col === 'todo').map((t) => t.title),
    inProgress: tasks.filter((t) => t.col === 'doing').map((t) => t.title),
    done: tasks.filter((t) => t.col === 'done').map((t) => t.title),
  };
});

window.verdant.storage.get('tasks').then((saved) => {
  if (Array.isArray(saved) && saved.length > 0) tasks = saved;
  render();
});`}});case`focus`:return y({name:`Focus Timer`,summary:`Circular Pomodoro focus timer with audio chime, daily session tracking, and Thread status.`,streams:{inputs:{type:`object`,properties:{action:{type:`string`,enum:[`status`,`start`,`pause`,`reset`],description:`Query or control the focus timer.`}}},outputs:[`focus.started`,`focus.completed`]},grants:{...u},app:{html:`<div class="ft-wrap">
  <div class="ft-modes">
    <button class="v-btn ft-tab active" data-mins="25" data-label="Focus">Focus · 25m</button>
    <button class="v-btn ft-tab" data-mins="5" data-label="Short Break">Break · 5m</button>
    <button class="v-btn ft-tab" data-mins="15" data-label="Long Break">Long · 15m</button>
  </div>
  <div class="ft-ring-box">
    <svg viewBox="0 0 180 180" class="ft-svg">
      <circle cx="90" cy="90" r="78" class="ft-track" />
      <circle id="arc" cx="90" cy="90" r="78" class="ft-progress" stroke-dasharray="490" stroke-dashoffset="0" />
    </svg>
    <div class="ft-center">
      <div id="clock" class="ft-clock">25:00</div>
      <div id="modeLabel" class="v-muted">Focus</div>
    </div>
  </div>
  <div class="ft-controls">
    <button id="toggleBtn" class="v-btn v-btn-primary">Start</button>
    <button id="resetBtn" class="v-btn">Reset</button>
  </div>
  <div id="stats" class="v-muted ft-stats">Completed sessions today: 0</div>
</div>`,css:`.ft-wrap { max-width: 420px; margin: 12px auto; display: flex; flex-direction: column; align-items: center; gap: 18px; }
.ft-modes { display: flex; gap: 6px; }
.ft-tab { height: 32px; font-size: 12px; }
.ft-tab.active { background: var(--v-accent); color: var(--v-accent-text); border-color: transparent; }
.ft-ring-box { position: relative; width: 210px; height: 210px; display: grid; place-items: center; }
.ft-svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.ft-track { fill: none; stroke: var(--v-border); stroke-width: 8; }
.ft-progress { fill: none; stroke: var(--v-accent); stroke-width: 8; stroke-linecap: round; transition: stroke-dashoffset 250ms linear; }
.ft-center { position: absolute; text-align: center; }
.ft-clock { font-size: 40px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
.ft-controls { display: flex; gap: 10px; }
.ft-stats { font-size: 12px; }`,js:`const CIRC = 2 * Math.PI * 78;
let totalSec = 25 * 60;
let remaining = totalSec;
let modeLabel = 'Focus';
let running = false;
let sessions = 0;
let timer = null;

const clockEl = document.getElementById('clock');
const arcEl = document.getElementById('arc');
const labelEl = document.getElementById('modeLabel');
const toggleBtn = document.getElementById('toggleBtn');
const statsEl = document.getElementById('stats');

function fmt(s) {
  const m = Math.floor(s / 60).toString().padStart(2, '0');
  const sec = (s % 60).toString().padStart(2, '0');
  return m + ':' + sec;
}

function chime() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch (_) {}
}

function render() {
  clockEl.textContent = fmt(remaining);
  labelEl.textContent = modeLabel;
  arcEl.style.strokeDasharray = String(CIRC);
  arcEl.style.strokeDashoffset = String(CIRC * (1 - remaining / Math.max(1, totalSec)));
  toggleBtn.textContent = running ? 'Pause' : 'Start';
  statsEl.textContent = 'Completed sessions: ' + sessions;
}

function start() {
  if (running) return;
  running = true;
  window.verdant.emit('focus.started', { mode: modeLabel, remaining });
  timer = setInterval(async () => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(timer);
      running = false;
      remaining = 0;
      if (modeLabel === 'Focus') {
        sessions += 1;
        await window.verdant.storage.set('sessions', sessions);
      }
      chime();
      window.verdant.emit('focus.completed', { mode: modeLabel, sessions });
      await window.verdant.browser.notify('Timer complete', modeLabel + ' session finished.');
    }
    render();
  }, 1000);
  render();
}

function pause() {
  running = false;
  if (timer) clearInterval(timer);
  render();
}

toggleBtn.addEventListener('click', () => (running ? pause() : start()));
document.getElementById('resetBtn').addEventListener('click', () => { pause(); remaining = totalSec; render(); });

document.querySelectorAll('.ft-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    pause();
    document.querySelectorAll('.ft-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    totalSec = Number(btn.dataset.mins) * 60;
    remaining = totalSec;
    modeLabel = btn.dataset.label;
    render();
  });
});

window.verdant.onInput(async (payload) => {
  const act = String(payload?.action || payload?.message || 'status').toLowerCase();
  if (act.includes('start')) start();
  else if (act.includes('pause') || act.includes('stop')) pause();
  else if (act.includes('reset')) { pause(); remaining = totalSec; render(); }
  return { mode: modeLabel, remaining: fmt(remaining), running, completedSessions: sessions };
});

window.verdant.storage.get('sessions').then((v) => {
  if (typeof v === 'number') sessions = v;
  render();
});`}});case`budget`:return y({name:`Expense Tracker`,summary:`Interactive expense tracker with live category bars, CSV export, and Thread summaries.`,streams:{inputs:{type:`object`,properties:{action:{type:`string`,enum:[`summary`,`add`],description:`Summarize spending or add an expense.`},message:{type:`string`,description:`Expense description and amount (e.g. "Coffee 5.50").`}}},outputs:[`expense.added`]},grants:{...u},app:{html:`<div class="ex-app">
  <header class="ex-head">
    <div>
      <h1>Expense Tracker</h1>
      <div id="total" class="ex-total">$0.00</div>
    </div>
    <button id="csvBtn" class="v-btn">Export CSV</button>
  </header>
  <form id="exForm" class="ex-form">
    <input id="desc" class="v-input" placeholder="Description (e.g. Coffee)" required />
    <input id="amt" class="v-input" type="number" step="0.01" min="0" placeholder="Amount" style="max-width:110px" required />
    <select id="cat" class="v-input" style="max-width:130px">
      <option>Food</option><option>Tools</option><option>Travel</option><option>Other</option>
    </select>
    <button type="submit" class="v-btn v-btn-primary">Add</button>
  </form>
  <div id="bars" class="v-card ex-bars"></div>
  <div id="rows" class="ex-rows"></div>
</div>`,css:`.ex-app { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
.ex-head { display: flex; align-items: center; justify-content: space-between; }
.ex-head h1 { margin: 0; font-size: 16px; color: var(--v-muted); font-weight: 600; }
.ex-total { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
.ex-form { display: flex; flex-wrap: wrap; gap: 8px; }
.ex-bars { display: flex; flex-direction: column; gap: 8px; }
.ex-bar-row { display: grid; grid-template-columns: 72px 1fr 72px; align-items: center; gap: 10px; font-size: 12px; }
.ex-bar-track { height: 8px; border-radius: 999px; background: var(--v-border); overflow: hidden; }
.ex-bar-fill { height: 100%; background: var(--v-accent); border-radius: 999px; }
.ex-rows { display: flex; flex-direction: column; gap: 6px; }
.ex-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border: 1px solid var(--v-border); border-radius: 8px; background: var(--v-surface); font-size: 13px; }`,js:`let items = [
  { id: 'e1', desc: 'Domain renewal', amount: 14.0, category: 'Tools' },
  { id: 'e2', desc: 'Espresso', amount: 4.5, category: 'Food' },
];
const totalEl = document.getElementById('total');
const barsEl = document.getElementById('bars');
const rowsEl = document.getElementById('rows');

async function save() { await window.verdant.storage.set('expenses', items); }

function summarize() {
  const total = items.reduce((s, x) => s + x.amount, 0);
  const byCategory = {};
  for (const x of items) byCategory[x.category] = (byCategory[x.category] || 0) + x.amount;
  return { total: Number(total.toFixed(2)), count: items.length, byCategory };
}

function render() {
  const sum = summarize();
  totalEl.textContent = '$' + sum.total.toFixed(2);
  barsEl.innerHTML = '';
  const cats = Object.entries(sum.byCategory).sort((a, b) => b[1] - a[1]);
  if (cats.length === 0) {
    barsEl.innerHTML = '<span class="v-muted" style="font-size:12px">No expenses yet.</span>';
  } else {
    for (const [cat, val] of cats) {
      const pct = sum.total > 0 ? Math.round((val / sum.total) * 100) : 0;
      const row = document.createElement('div');
      row.className = 'ex-bar-row';
      row.innerHTML = '<span>' + cat + '</span><div class="ex-bar-track"><div class="ex-bar-fill" style="width:' + pct + '%"></div></div><span style="text-align:right;font-variant-numeric:tabular-nums">$' + val.toFixed(2) + '</span>';
      barsEl.appendChild(row);
    }
  }
  rowsEl.innerHTML = '';
  for (const it of items) {
    const el = document.createElement('div');
    el.className = 'ex-item';
    const left = document.createElement('div');
    left.innerHTML = '<strong>' + it.desc + '</strong> <span class="v-pill" style="margin-left:6px">' + it.category + '</span>';
    const right = document.createElement('div');
    right.style.display = 'flex';
    right.style.alignItems = 'center';
    right.style.gap = '8px';
    const amt = document.createElement('span');
    amt.style.fontVariantNumeric = 'tabular-nums';
    amt.textContent = '$' + it.amount.toFixed(2);
    const del = document.createElement('button');
    del.className = 'v-btn';
    del.style.height = '26px';
    del.style.padding = '0 8px';
    del.textContent = '×';
    del.onclick = async () => { items = items.filter((x) => x.id !== it.id); await save(); render(); };
    right.append(amt, del);
    el.append(left, right);
    rowsEl.appendChild(el);
  }
}

document.getElementById('exForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const desc = document.getElementById('desc').value.trim();
  const amount = Number(document.getElementById('amt').value);
  const category = document.getElementById('cat').value;
  if (!desc || !Number.isFinite(amount) || amount <= 0) return;
  items.unshift({ id: 'e_' + Date.now().toString(36), desc, amount, category });
  document.getElementById('desc').value = '';
  document.getElementById('amt').value = '';
  await save();
  window.verdant.emit('expense.added', { desc, amount, category });
  render();
});

document.getElementById('csvBtn').addEventListener('click', async () => {
  const csv = 'Description,Category,Amount\\n' + items.map((x) => JSON.stringify(x.desc) + ',' + x.category + ',' + x.amount.toFixed(2)).join('\\n');
  await window.verdant.browser.downloadFile('expenses.csv', csv, 'text/csv');
  await window.verdant.browser.notify('CSV Exported', 'Saved expenses.csv');
});

window.verdant.onInput(async (payload) => {
  const raw = String(payload?.message || '').trim();
  const m = raw.match(/^(?:add\\s+)?(.+?)\\s+\\$?([0-9]+(?:\\.[0-9]{1,2})?)$/i);
  if (m) {
    const desc = m[1].trim();
    const amount = Number(m[2]);
    items.unshift({ id: 'e_' + Date.now().toString(36), desc, amount, category: 'Other' });
    await save();
    render();
    return { added: { desc, amount }, ...summarize() };
  }
  return summarize();
});

window.verdant.storage.get('expenses').then((saved) => {
  if (Array.isArray(saved) && saved.length > 0) items = saved;
  render();
});`}});case`writer`:return y({name:`AI Writing Assistant`,summary:`Local AI writing tool to summarize, tighten, or extract action items using VerdantUI.`,streams:{inputs:{type:`object`,properties:{text:{type:`string`,description:`Source text to transform.`},mode:{type:`string`,enum:[`summarize`,`tighten`,`actions`,`polish`],description:`Editing transformation.`}},required:[`text`]},outputs:[`writer.completed`]},grants:{...u},app:{html:`<div class="wr-app">
  <header class="wr-head">
    <h1>AI Writing Assistant</h1>
    <select id="mode" class="v-input" style="width:auto">
      <option value="tighten">Tighten &amp; Clarify</option>
      <option value="summarize">Summarize (3 bullets)</option>
      <option value="actions">Extract Action Items</option>
      <option value="polish">Polish Grammar</option>
    </select>
  </header>
  <textarea id="source" class="v-input" rows="5" placeholder="Paste draft text, meeting notes, or an email..."></textarea>
  <div class="wr-actions">
    <button id="runBtn" class="v-btn v-btn-primary">Run Locally</button>
    <button id="copyBtn" class="v-btn" disabled>Copy Output</button>
    <span id="status" class="v-muted"></span>
  </div>
  <div id="output" class="v-card wr-out">Result will stream here...</div>
</div>`,css:`.wr-app { max-width: 700px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
.wr-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.wr-head h1 { margin: 0; font-size: 18px; font-weight: 700; }
.wr-actions { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.wr-out { min-height: 110px; white-space: pre-wrap; line-height: 1.6; font-size: 13.5px; }`,js:`const srcEl = document.getElementById('source');
const modeEl = document.getElementById('mode');
const outEl = document.getElementById('output');
const statusEl = document.getElementById('status');
const runBtn = document.getElementById('runBtn');
const copyBtn = document.getElementById('copyBtn');
let lastOutput = '';

const INSTRUCTIONS = {
  tighten: 'Rewrite the following text to be clearer and more concise. Return only the improved text.',
  summarize: 'Summarize the following text in 3 concise bullet points.',
  actions: 'Extract concrete action items as a clean Markdown checklist.',
  polish: 'Fix grammar and flow while preserving tone and meaning. Return only the edited text.',
};

async function transform(text, mode) {
  statusEl.textContent = 'Streaming locally...';
  outEl.textContent = '';
  runBtn.disabled = true;
  copyBtn.disabled = true;
  try {
    const prompt = (INSTRUCTIONS[mode] || INSTRUCTIONS.tighten) + '\\n\\n' + text;
    const final = await window.verdant.ask(prompt, {
      onToken: (partial) => { outEl.textContent = partial; },
    });
    lastOutput = final;
    outEl.textContent = final;
    copyBtn.disabled = !final;
    statusEl.textContent = 'Ready';
    window.verdant.emit('writer.completed', { mode, chars: final.length });
    return { mode, output: final };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    outEl.textContent = msg;
    statusEl.textContent = 'Model Stream required';
    return { error: msg };
  } finally {
    runBtn.disabled = false;
  }
}

runBtn.addEventListener('click', () => {
  const txt = srcEl.value.trim();
  if (!txt) { statusEl.textContent = 'Paste some text first.'; return; }
  void transform(txt, modeEl.value);
});

copyBtn.addEventListener('click', async () => {
  if (!lastOutput) return;
  await window.verdant.browser.copyText(lastOutput);
  await window.verdant.browser.notify('Copied', 'Output copied to clipboard.');
});

window.verdant.onInput(async (payload) => {
  const txt = String(payload?.text || payload?.message || '').trim();
  const mode = String(payload?.mode || 'tighten');
  if (!txt) return { error: 'Provide text to transform.' };
  srcEl.value = txt;
  return transform(txt, mode);
});`}});default:return y({name:`Untitled Prism`,summary:`Client-side app built in Verdant Studio.`,streams:{...d},grants:{...u},app:{html:`<main class="empty-stage">
  <div class="empty-card">
    <h1>Untitled Prism</h1>
    <p class="v-muted">Describe the app you want to build in the chat on the left, pick a starter, or switch to <strong>Prism</strong> in the toolbar above to edit HTML, CSS, and JS directly.</p>
  </div>
</main>`,css:`.empty-stage { min-height: calc(100vh - 40px); display: grid; place-items: center; }
.empty-card { max-width: 440px; text-align: center; padding: 28px 24px; border-radius: 14px; border: 1px dashed var(--v-border); background: var(--v-surface); }
.empty-card h1 { margin: 0 0 8px; font-size: 18px; font-weight: 700; }
.empty-card p { margin: 0; font-size: 13px; line-height: 1.6; }`,js:`window.verdant.onInput(async (payload) => ({ ok: true, received: payload }));`}})}}function C(){return globalThis.indexedDB===void 0?Promise.resolve(null):new Promise(e=>{try{let t=globalThis.indexedDB.open(o,s);t.onupgradeneeded=()=>{let e=t.result;e.objectStoreNames.contains(c)||e.createObjectStore(c,{keyPath:`id`}),e.objectStoreNames.contains(l)||e.createObjectStore(l,{keyPath:`compositeKey`})},t.onsuccess=()=>e(t.result),t.onerror=()=>e(null)}catch{e(null)}})}function w(e){return new Promise((t,n)=>{e.onsuccess=()=>t(e.result),e.onerror=()=>n(e.error??Error(`IndexedDB request failed`))})}var T=class{constructor(){this.projects=new Map,this.memoryKv=new Map,this.listeners=new Set,this.dbPromise=null,this.hydrated=!1}getDb(){return this.dbPromise||=C().then(e=>(e?(e.onclose=()=>{this.dbPromise=null},e.onversionchange=()=>{e.close(),this.dbPromise=null}):this.dbPromise=null,e)),this.dbPromise}async hydrate(){if(this.hydrated)return this.list();this.hydrated=!0;let e=await this.getDb();if(!e)return this.list();try{let t=await w(e.transaction(c,`readonly`).objectStore(c).getAll());for(let e of t)if(e&&typeof e.id==`string`&&e.draft&&!this.projects.has(e.id)){let t=e.declaration?{...e,declaration:n(e.declaration),declarationRevisions:(e.declarationRevisions??[]).map(e=>n(e))}:e;this.projects.set(e.id,t)}this.notify()}catch{}return this.list()}subscribe(e){return this.listeners.add(e),()=>{this.listeners.delete(e)}}notify(){let e=this.list();for(let t of this.listeners)try{t(e)}catch{}}async persistProject(e){let t=await this.getDb();if(t)try{await w(t.transaction(c,`readwrite`).objectStore(c).put(e))}catch{}}async removeProjectFromDb(e){let t=`${e}:`;for(let e of[...this.memoryKv.keys()])e.startsWith(t)&&this.memoryKv.delete(e);let n=await this.getDb();if(n)try{let r=n.transaction([c,l],`readwrite`);await w(r.objectStore(c).delete(e));let i=r.objectStore(l),a=await w(i.getAllKeys());for(let e of a)typeof e==`string`&&e.startsWith(t)&&i.delete(e)}catch{}}list(){return[...this.projects.values()].sort((e,t)=>t.updatedAt-e.updatedAt)}get(e){return this.projects.get(e)??null}listPublishedSummaries(){let e=new Set,t=[];for(let n of this.list()){if(!n.published)continue;let r=_(n.published.name,n.id);e.has(r)&&(r=`${r}_${n.id.slice(-4)}`),e.add(r),t.push({id:n.id,slug:r,name:n.published.name,summary:n.published.summary,digest:n.publishedHolo?.address??n.published.digest,streams:n.published.streams,grants:n.published.grants})}return t}async create(e=`blank`,t){let n=Date.now(),r=S(e),i=t?.trim()?y({...r,name:t.trim()}):r,a=`prism_${n.toString(36)}_${Math.random().toString(36).slice(2,6)}`,o={id:a,draft:i,published:null,publishedAt:null,revisions:[],messages:[],createdAt:n,updatedAt:n};return this.projects.set(a,o),this.notify(),await this.persistProject(o),o}async updateDraft(e,t,n){let r=this.projects.get(e);if(!r)return null;let i=y(t(r.draft));if(i.digest===r.draft.digest)return r;let a=n?.pushRevision===!1?r.revisions:[...r.revisions,r.draft].slice(-20),o={...r,draft:i,revisions:a,updatedAt:Date.now()};return this.projects.set(e,o),this.notify(),await this.persistProject(o),o}async undoDraft(e){let t=this.projects.get(e);if(!t||t.revisions.length===0)return null;let n=t.revisions[t.revisions.length-1],r={...t,draft:n,revisions:t.revisions.slice(0,-1),updatedAt:Date.now()};return this.projects.set(e,r),this.notify(),await this.persistProject(r),r}async appendMessage(e,t){let n=this.projects.get(e);if(!n)return null;let r={id:`smsg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,5)}`,role:t.role,content:t.content,createdAt:Date.now(),...t.updatedSections?{updatedSections:t.updatedSections}:{},...t.badges&&t.badges.length>0?{badges:t.badges}:{},...t.needsLocalModel?{needsLocalModel:!0}:{}},i={...n,messages:[...n.messages,r].slice(-80),updatedAt:Date.now()};return this.projects.set(e,i),this.notify(),await this.persistProject(i),i}async publish(e){let t=this.projects.get(e);if(!t)return null;let n=y(t.draft),r=Date.now(),i={...t,draft:n,published:n,publishedAt:r,updatedAt:r};return this.projects.set(e,i),this.notify(),await this.persistProject(i),i}async unpublish(e){let t=this.projects.get(e);if(!t)return null;let n={...t,published:null,publishedAt:null,updatedAt:Date.now()};return this.projects.set(e,n),this.notify(),await this.persistProject(n),n}async updatePublishedGrants(e,t){let n=this.projects.get(e);if(!n)return null;let r=y({...n.draft,grants:t(n.draft.grants)}),i=n.published?y({...n.published,grants:t(n.published.grants)}):null,a={...n,draft:r,published:i,updatedAt:Date.now()};return this.projects.set(e,a),this.notify(),await this.persistProject(a),a}async clearMessages(e){let t=this.projects.get(e);if(!t||t.messages.length===0)return t??null;let n={...t,messages:[],updatedAt:Date.now()};return this.projects.set(e,n),this.notify(),await this.persistProject(n),n}async delete(e){return this.projects.delete(e)?(this.notify(),await this.removeProjectFromDb(e),!0):!1}async importHolo(e,t=!1){let n=x(e),r=Date.now(),i=`prism_${r.toString(36)}_${Math.random().toString(36).slice(2,6)}`,a={id:i,draft:n,published:t?n:null,publishedAt:t?r:null,revisions:[],messages:[],createdAt:r,updatedAt:r};return this.projects.set(i,a),this.notify(),await this.persistProject(a),a}exportHolo(e,t=!1){let n=this.projects.get(e);if(!n)throw Error(`Prism "${e}" not found.`);return b(t&&n.published?n.published:n.draft)}async getKv(e,t){let n=`${e}:${t}`,r=await this.getDb();if(!r)return this.memoryKv.has(n)?this.memoryKv.get(n):null;try{let e=await w(r.transaction(l,`readonly`).objectStore(l).get(n));return e?e.value:null}catch{return this.memoryKv.has(n)?this.memoryKv.get(n):null}}async setKv(e,t,n){let r=`${e}:${t}`;this.memoryKv.set(r,n);let i=await this.getDb();if(i)try{await w(i.transaction(l,`readwrite`).objectStore(l).put({compositeKey:r,prismId:e,key:t,value:n}))}catch{}}async createDeclarative(n=`undefined`,r){let i=t(n);if(r?.trim()){let t=e(i,{op:`set-metadata`,name:r.trim()});t.ok&&(i=t.declaration)}let a=Date.now(),o=`prism_${a.toString(36)}_${Math.random().toString(36).slice(2,6)}`,s={id:o,kind:`declarative`,draft:D(i),published:null,publishedAt:null,revisions:[],messages:[],declaration:i,declarationRevisions:[],sealedDraft:null,publishedHolo:null,createdAt:a,updatedAt:a};return this.projects.set(o,s),this.notify(),await this.persistProject(s),s}async applyStudioOp(t,n,r){let i=this.projects.get(t);if(!i||!i.declaration)return{ok:!1,code:`project.not-declarative`,message:`This project does not hold a declarative Prism model.`,remediation:`Create a new declarative Prism in Verdant Studio.`};let a=e(i.declaration,n);if(!a.ok)return{ok:!1,code:a.code,message:a.message,remediation:a.remediation};let o=D(a.declaration),s=r?.pushRevision===!1?i.declarationRevisions??[]:[...i.declarationRevisions??[],E(i.declaration)].slice(-20),c=n.op===`lock-registers`||n.op===`resolve-error`,l={...i,kind:`declarative`,draft:o,declaration:a.declaration,declarationRevisions:s,sealedDraft:c?i.sealedDraft:null,updatedAt:Date.now()};return this.projects.set(t,l),this.notify(),await this.persistProject(l),{ok:!0,project:l,message:a.message}}async undoDeclaration(e){let t=this.projects.get(e),n=t?.declarationRevisions??[];if(!t||n.length===0)return null;let r=n[n.length-1],i={...t,draft:D(r),declaration:r,declarationRevisions:n.slice(0,-1),sealedDraft:null,updatedAt:Date.now()};return this.projects.set(e,i),this.notify(),await this.persistProject(i),i}async saveSealedDraft(e,t){let n=this.projects.get(e);if(!n)return null;let r={...n,sealedDraft:t,updatedAt:Date.now()};return this.projects.set(e,r),this.notify(),await this.persistProject(r),r}async publishSealedHolo(t,n){let r=this.projects.get(t);if(!r)return null;let i=n??r.sealedDraft??r.publishedHolo??null,a=r.declaration;if(a){let t=e(a,{op:`lock-registers`});t.ok&&(a=t.declaration)}let o=a?D(a):y(r.draft),s=Date.now(),c={...r,draft:o,published:o,publishedAt:s,declaration:a,sealedDraft:i,publishedHolo:i,updatedAt:s};return this.projects.set(t,c),this.notify(),await this.persistProject(c),c}async importBinaryHolo(e,t,n=!0){let r=Date.now(),i=`prism_${r.toString(36)}_${Math.random().toString(36).slice(2,6)}`,a=t.viewFiles??null,o={bytes:e,address:t.address,schema:t.schema,semanticId:t.semanticId,proved:t.carries.proof&&t.ok,theorems:[],vectorsPassed:t.vectorsPassed,vectorsTotal:t.vectorsTotal,carries:t.carries,viewFiles:a,viewEntry:t.viewEntry??`index.html`,sealedAt:r},s=y({name:t.name||`Imported Prism`,summary:`Verified ${t.schema} archive (${t.vectorsPassed}/${t.vectorsTotal} vectors passed).`,streams:{inputs:{type:`object`,properties:{request:{type:`string`,description:`Line of text sent to the proved Prism WASM guest.`}},required:[`request`]},outputs:[`prism.ready`,`prism.output`]},grants:{observer:!0,storage:!1,browser:!1,network:!1},app:{html:a?.[`index.html`]??``,css:a?.[`prism.css`]??a?.[`styles.css`]??``,js:a?.[`app.js`]??``}}),c={id:i,kind:`external-holo`,draft:s,published:n?s:null,publishedAt:n?r:null,revisions:[],messages:[],sealedDraft:o,publishedHolo:n?o:null,createdAt:r,updatedAt:r};return this.projects.set(i,c),this.notify(),await this.persistProject(c),c}};function E(e){let t=e.view?.proceduralOrgan;if(!t||t.weights.mediaType!==`picture`||!t.weights.reconciledImageDataUrl)return e;let{reconciledImageDataUrl:n,...r}=t.weights;return{...e,view:{...e.view,proceduralOrgan:{...t,weights:r}}}}function D(e){let t=r(e),n=e.encoding?i(e.encoding.fields):d.inputs;return y({name:e.metadata.name,summary:e.metadata.description||e.concept.purpose||`Undefined Prism draft`,streams:{inputs:n,outputs:[`prism.ready`,`prism.output`]},grants:e.capabilities,app:t?{html:t.appFiles[`view/index.html`]??``,css:t.compiledCss,js:t.appFiles[`view/app.js`]??``}:{html:``,css:``,js:``}})}export{g as i,v as n,m as r,T as t};