// The Space adapter must authorize the reader before resolving any record.
// It passes this same JSON response to the GUI and MCP. Unknown evidence stays pending.
export function releaseView(features) {
  return features.map(feature => {
    const gates = feature.gates.map(gate => {
      const receipts = [...new Set(gate.receipts)];
      const state = ['passed','review'].includes(gate.state) && receipts.length ? gate.state : 'pending';
      return {id:gate.id,name:gate.name,state,receipts};
    });
    const byId = new Map(gates.map(g=>[g.id,g]));
    const automations = feature.automations.map(job=>{
      const waitingFor = job.requires.filter(id=>byId.get(id)?.state !== 'passed');
      return {name:job.name,waitingFor,state:waitingFor.length?'waiting':'eligible'};
    });
    return {id:feature.id,name:feature.name,gates,automations};
  });
}

export function renderReleaseView(container, records) {
  // Keep native disclosure state when MCP subscriptions refresh the view.
  const previous = [...container.querySelectorAll('details')];
  const opened = new Set(previous.filter(x=>x.open).map(x=>x.dataset.feature));
  const focused = container.ownerDocument.activeElement?.closest('summary')?.parentElement;
  const focusId = focused && container.contains(focused) ? focused.dataset.feature : null;
  const doc = container.ownerDocument;
  const el = (tag,text) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const panel = el('section');
  panel.className = 'verdant-release-view';
  panel.setAttribute('aria-label','Release gates and automations');
  if (!records.length) panel.append(el('p','No visible release features.'));
  for (const feature of records) {
    const detail = el('details');
    detail.dataset.feature = feature.id;
    detail.open = opened.has(feature.id) || (!previous.length && records.length===1);
    const summary = el('summary');
    const passed = feature.gates.filter(g=>g.state==='passed').length;
    summary.append(el('strong',feature.name),el('span',passed+' of '+feature.gates.length+' gates passed'));
    detail.append(summary);
    const gates = el('ul');
    for (const gate of feature.gates) {
      const row = el('li');
      row.append(el('strong',gate.name),el('span',gate.state));
      if (gate.receipts.length) {
        const list = el('ul');
        list.setAttribute('aria-label','Supporting receipts');
        for (const receipt of gate.receipts) list.append(el('li',receipt));
        row.append(list);
      }
      gates.append(row);
    }
    detail.append(el('h3','Gates'),gates,el('h3','Automations'));
    const jobs = el('ul');
    for (const job of feature.automations) {
      const blockers = job.waitingFor.map(id=>feature.gates.find(g=>g.id===id)?.name ?? 'Unresolved gate');
      jobs.append(el('li',job.name+' — '+(blockers.length?'waiting for '+blockers.join(', '):'eligible to run')));
    }
    detail.append(jobs);
    panel.append(detail);
  }
  container.replaceChildren(panel);
  if (focusId) [...panel.querySelectorAll('details')].find(x=>x.dataset.feature===focusId)
    ?.querySelector('summary')?.focus({preventScroll:true});
}
