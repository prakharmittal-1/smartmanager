/* Sheet to box register: pages, forms and saving. Calculations are in calc.js, the server connection is in store.js. */
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => (Math.abs(v) < 0.5 / 10 ** d ? 0 : v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
/* Sizes are stored in inches, and typed and shown as inch.sut: 16.2 is 16 inches and 2 sut. See calc.js. */
const { SUT, inSut, showSize: dim } = Calc, UNIT = '<span class="nw">(inch.sut)</span>';
const words = v => { const t = inSut(v); return Number.isInteger(t) ? `${Math.floor(t / SUT)} inch ${t % SUT} sut` : `${t} sut`; };
const sign = (v, d) => (v > 0.5 / 10 ** d ? '+' : v < -0.5 / 10 ** d ? '−' : '') + nf(Math.abs(v), d);
const kg = v => nf(v, Math.abs(v) < 1000 ? 1 : 0) + ' kg';
const pad = x => String(x).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const shift = (s, k) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + k)); };
const workday = () => (new Date().getHours() < 6 ? shift(today(), -1) : today()); /* night shift: before 6 am still belongs to yesterday */
const nice = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const plural = (v, w) => `${nf(v)} ${w}${Math.round(v) === 1 ? '' : w === 'box' ? 'es' : 's'}`;
const GSMS = [85, 100, 105, 120, 140];
const CATS = ['Paper', 'Gum and starch', 'Electricity', 'Labour', 'Transport', 'Repair', 'Other'];
const COLS = ['parties', 'items', 'orders', 'days', 'settings'];

/* ---------- state ---------- */
const empty = () => Object.fromEntries(COLS.map(c => [c, new Map()]));
let S = empty(), saved = S, sample = false, mode = 'connecting', db = null, note = '';
const ui = { day: workday(), party: '', order: '', olist: 'open', range: '7', from: shift(today(), -6), to: today() };
let dlg = null, pending = false;

const sorted = (m, k) => [...m.values()].sort((a, b) => String(a[k]).localeCompare(String(b[k]), 'en', { numeric: true }));
const parties = () => sorted(S.parties, 'name');
const items = (pid, all) => sorted(S.items, 'name').filter(i => (!pid || i.party === pid) && (all || !i.off));
const days = () => [...S.days.values()].map(d => ({ ...d, date: d.id }));
const orders = () => [...S.orders.values()];
const day = d => S.days.get(d) || { id: d };
const live = o => Object.entries(o || {}).filter(([, v]) => v); /* a removed entry is stored as null */
const pname = id => S.parties.get(id)?.name || 'Party removed';
const limits = () => ({ ...Calc.LIMITS, ...(S.settings.get('limits') || {}) });
const cache = new Map(); /* emptied on every redraw */
const bookOf = it => { if (!cache.has(it.id)) cache.set(it.id, Calc.book(it, orders(), days())); return cache.get(it.id); };
const hm = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
const clock = t => { const m = /^(\d\d):(\d\d)/.exec(t || ''); return m ? `${+m[1] % 12 || 12}:${m[2]} ${+m[1] < 12 ? 'am' : 'pm'}` : ''; };
const allOrders = (list = items('', true)) => list.flatMap(it => { const bk = bookOf(it), need = Calc.needs(bk, limits().waste); return [...bk.orders.values()].map(t => ({ it, bk, t, o: t.o, need: need.get(t.o.id), done: Calc.finished(t) })); });
const findOrder = id => { const o = S.orders.get(id), it = o && S.items.get(o.item); return it ? allOrders([it]).find(x => x.o.id === id) : null; };
const status = x => x.done ? 'Complete' : !x.t.rows.length ? 'Not started' : x.need.toMake === 0 ? 'Ready to send' : 'Running';

/* ---------- saving ---------- */
const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };
const queue = new Map();
function put(col, id, patch) {
  if (sample) { S[col].set(id, { ...merge(S[col].get(id) || {}, patch), id }); draw(); return Promise.resolve(); }
  if (!db || mode !== 'ready') return Promise.reject({ code: 'offline' });
  const key = col + '/' + id;
  const job = (queue.get(key) || Promise.resolve()).catch(() => {}).then(() => {
    const ref = db.doc(key); return col === 'days' || saved[col].has(id) ? ref.update(patch) /* a day may already be started on another phone: always add to it */ : ref.set(patch);
  });
  queue.set(key, job); return job;
}
function drop(col, id) {
  if (sample) { S[col].delete(id); draw(); return Promise.resolve(); }
  if (!db || mode !== 'ready') return Promise.reject({ code: 'offline' });
  return db.doc(col + '/' + id).delete();
}
const WHY = { offline: 'Not saved. Check the internet connection and try again.', not_allowed: 'Your login cannot change this. Ask the owner.', too_big: 'Too much for one day. Nothing was saved.', busy: 'Someone else is saving the same day. Try again.', name_taken: 'This name already has a login.', own_login: 'You cannot remove your own login.',
  wrong_login: 'The name or password is wrong.', wait: 'Too many wrong tries. Wait 15 minutes and try again.', bad_name: 'Enter a name.' };
WHY.bad_file = 'Choose another file.';
const why = e => WHY[e?.code] || 'Not saved. Something went wrong. Try again.';
const owner = () => Store.user?.role === 'owner';
let toastT;
function toast(m) { $('#toast').textContent = m; clearTimeout(toastT); toastT = setTimeout(() => ($('#toast').textContent = ''), 4000); }

async function connect() {
  mode = 'connecting'; db = Store; document.body.dataset.role = Store.user.role; draw(true); if (owner()) loadPeople();
  for (const c of COLS) Store.collection(c).onSnapshot(q => { saved[c] = new Map(q.docs.map(d => [d.id, { ...d.data(), id: d.id }])); mode = 'ready'; if (!sample) draw(); });
  const lost = no => { if (no === (mode === 'lost')) return; mode = no ? 'lost' : 'ready'; note = no ? 'No internet. New entries cannot be saved until it is back.' : ''; draw(); };
  try { await Store.start(lost); } catch { lost(true); }
}

/* ---------- sample numbers, kept only in memory ---------- */
function startSample() {
  sample = true; S = empty();
  const P = [['a', 'Party A'], ['b', 'Party B'], ['c', 'Party C']];
  const I = [['i1', 'a', '750 ml, 12 bottles', 13.5, 10.25, 12.5, 140, 100, 120, 80, 40], ['i2', 'a', '375 ml, 24 bottles', 16.5, 11, 8.75, 120, 100, 120, 0, 0],
    ['i3', 'b', '180 ml, 48 bottles', 17.5, 13, 6.75, 120, 85, 100, 120, 60], ['i4', 'c', '1 litre, 12 bottles', 14.5, 11, 13, 140, 120, 120, 0, 0]];
  P.forEach(([id, name]) => S.parties.set(id, { id, name }));
  I.forEach(([id, party, name, bl, bw, bh, g1, g2, g3, s0, b0]) => S.items.set(id, { id, party, name, bl, bw, bh, ...Calc.sheetSize(bl, bw, bh), g1, g2, g3, s0, b0 }));
  [['o1', 'i1', 16000, 9], ['o2', 'i2', 6000, 11], ['o3', 'i2', 8000, 4], ['o4', 'i3', 26000, 10], ['o5', 'i4', 5000, 6], ['o6', 'i4', 3000, 1]].forEach(([id, item, qty, k]) => S.orders.set(id, { id, item, qty, date: shift(today(), -k) }));
  const base = { i1: 2100, i2: 1500, i3: 3000, i4: 1100 }, heavy = { i1: 1.012, i2: 1.004, i3: 1.031, i4: 0.992 }, rate = { i1: 0.08, i2: 0.07, i3: 0.13, i4: 0.09 };
  for (let k = 11; k >= 0; k--) {
    const d = shift(today(), -k), e = {}; let scrap = 0;
    for (const o of orders()) {
      const it = S.items.get(o.item), z = o.id.charCodeAt(1), D = [...days(), { date: d, e }], bk = Calc.book(it, orders(), D), t = bk.orders.get(o.id);
      if (o.date > d || Calc.finished(t) || o.id === 'o6' || (k + z) % 5 === 0) continue;
      const pend = o.qty - t.out, left = pend - t.b, loss = 1 + rate[it.id] * (1 + 0.3 * Math.sin(k * 3.1 + z)), last = left <= base[it.id] * 1.15, plan = Math.round(base[it.id] * (1 + 0.12 * Math.sin(k * 2.3 + z)) / 10) * 10;
      const keep = Math.round((180 + 520 * Math.abs(Math.sin(k * 1.9 + z * 1.3))) / 10) * 10, used = last ? Math.max(0, Math.ceil(left * loss) - t.wip) : plan, made = Math.max(0, Math.ceil((used + (last ? 15 : keep) - t.s) / 10) * 10), wip = !last && k % 3 === 1 ? Math.round(used * 0.12) : 0;
      const cons = t.wip + used - wip, boxes = last ? left : Math.floor(cons / loss), out = last ? pend : Math.floor((t.b + boxes) * 0.85 / 50) * 50;
      const m1 = 9 * 60 + (z % 3) * 95 + (k % 4) * 10, m2 = m1 + Math.round(60 + used / 12), hh = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`, wt = made ? Math.round(Calc.sheetWeight(it) * heavy[it.id] * (1 + 0.006 * Math.sin(k))) : null;
      e[o.id] = { made, wt, used, boxes, wip, out, t1: hh(m1), t2: hh(m2) }; scrap += (cons - boxes) * Calc.sheetWeight(it) / 1000;
    }
    S.days.set(d, { id: d, e, ...(k ? { raddi: Math.round(scrap * (k === 3 ? 0.7 : 1.15)), closed: d } : {}), x: { x1: { cat: 'Electricity', amt: 2400 + 150 * (k % 4) }, x2: { cat: 'Labour', amt: 6200 }, ...(k % 3 ? {} : { x3: { cat: 'Transport', amt: 3100 } }) } });
  }
  ui.day = today(); if (location.hash === '#factory') draw(true); else location.hash = 'factory';
}
function endSample() { sample = false; S = saved; cache.clear(); ui.party = ''; ui.order = ''; home = ''; const to = S.items.size ? 'entry' : 'setup'; if (location.hash === '#' + to) draw(true); else location.hash = to; }

/* ---------- shared pieces ---------- */
const nums = list => `<div class="nums">${list.map(([l, v, c]) => `<div class="${c || ''}"><b>${v}</b>${l}</div>`).join('')}</div>`;
const table = (heads, rows, cls = 'stack') => `<div class="scroll"><table class="${cls}"><thead><tr>${heads.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => { const [v, k] = Array.isArray(c) ? c : [c, '']; return `<td class="${k}" data-l="${heads[i]}">${v}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
const nameCell = it => `${esc(it.name)}<span class="small">${esc(pname(it.party))}</span>`;
const waitCard = () => '<div class="empty"><h2>No running orders yet</h2><p>The owner adds items and orders. They will show here by themselves.</p></div>';
const startCard = () => !owner() ? waitCard() : `<div class="empty"><h2>Set up the register</h2><ol><li>Add a party.</li><li>Add its items with box size, GSM and opening stock.</li><li>Register the order.</li><li>Enter the real numbers each day. Opening and closing are worked out for you.</li></ol>
  <div class="row"><button class="main" data-do="party" ${mode === 'ready' || sample ? '' : 'disabled'}>Add the first party</button>${sample ? '' : '<button data-do="sample">See it with sample numbers</button>'}</div></div>`;

/* ---------- ideal against actual for one day ---------- */
function dayCompare(date) {
  const R = allOrders().map(x => ({ ...x, r: x.t.rows.find(r => r.date === date) })).filter(x => x.r && x.r.cons > 0), t = Calc.total(R.map(x => x.r)), L = limits().waste;
  return `<section><h2>Ideal and actual consumption</h2>${!R.length ? '<p class="sub">This fills in when sheets used and boxes made are entered.</p>' : compare(t) + table(['Order', 'Ideal sheets', `Allowed (+${L}%)`, 'Actual sheets', 'Waste %', 'Ideal paper (kg)', 'Allowed paper (kg)', 'Actual paper (kg)'],
    R.map(({ it, r }) => { const a = Calc.split(r.expd, r.cons, L), b = Calc.split(r.expKg, r.usedKg, L); return [nameCell(it), nf(r.expd), nf(a.allowed), [nf(r.cons), a.extra > 0.5 ? 'loss' : ''], [Calc.pct(r.waste, r.expd).toFixed(1), a.extra > 0.5 ? 'loss' : ''], nf(r.expKg, 1), nf(b.allowed, 1), [nf(r.usedKg, 1), b.extra > 0.05 ? 'loss' : '']]; }), 'stackmid')
    + '<p class="small">Ideal is worked out by the register: one sheet for each box made, at the calculated sheet weight. Actual is what your person entered, without sheets still in process. Red means more than allowed.</p>'}</section>`;
}

/* ---------- daily entry: every running order opens with the last closing ---------- */
function at({ it, bk, t }, date) {
  const r = t.rows.find(x => x.date === date), P = t.rows.filter(x => x.date < date).at(-1), gone = t.end && t.end < date, R = bk.rows.filter(x => x.date < date).at(-1);
  const o = r ? [r.s0, r.b0, r.wip0, r.make0, r.send0] : P ? [gone ? 0 : P.s1, gone ? 0 : P.b1, P.wip1, P.make1, P.send1] : [0, 0, 0, t.o.qty, t.o.qty], z = r ? [r.s1, r.b1, r.wip1, r.make1, r.send1] : o;
  return { r, qty: t.o.qty, s0: o[0], b0: o[1], w0: o[2], m0: o[3], p0: o[4], s1: z[0], b1: z[1], w1: z[2], m1: z[3], p1: z[4], freeS: R ? R.freeS : it.s0 || 0, freeB: R ? R.freeB : it.b0 || 0, left: t.end === date && (t.leftS || t.leftB) ? [t.leftS, t.leftB] : null };
}
const stockWords = (a, b) => [a ? plural(a, 'sheet') : '', b ? plural(b, 'box') : ''].filter(Boolean).join(' and ');
function flow(a) {
  const r = a.r, up = v => v > 0 ? '+' + nf(v) : '–', dn = v => v > 0 ? '−' + nf(v) : '–', left = v => nf(Math.max(0, v)), lost = (v, d) => (v || 0) + Math.max(0, -(d || 0));
  const L = [['Sheets', nf(a.s0), up(r ? r.made + r.fs : 0), dn(r ? lost(r.used, r.ds) : 0), nf(a.s1)]];
  if (a.w0 || a.w1) L.push(['In process', nf(a.w0), up(r?.used), dn(r ? r.boxes + r.waste : 0), nf(a.w1)]);
  L.push(['Boxes', nf(a.b0), up(r ? r.boxes + r.fb : 0), dn(r ? lost(r.out, r.db) : 0), nf(a.b1)], [`Order of ${nf(a.qty)} boxes`], ['Boxes to make', left(a.m0), '', dn(r ? r.boxes + r.fb : 0), left(a.m1)], ['Boxes to send', left(a.p0), '', dn(r?.out), left(a.p1)]);
  const notes = [r && (r.fs || r.fb) ? `${stockWords(r.fs, r.fb)} taken from free stock.` : '', r && (r.ds || r.db) ? `The stock count took off ${stockWords(-r.ds, -r.db)}.` : '', a.left ? `Order complete. ${stockWords(...a.left)} left over, moved to free stock.` : ''].filter(Boolean).join(' ');
  return `<table class="flow"><thead><tr><th></th><th>Opening</th><th>In</th><th>Out</th><th>Closing</th></tr></thead><tbody>${L.map(x => x.length === 1 ? `<tr class="grp"><td colspan="5">${x[0]}</td></tr>` : `<tr>${x.map((v, i) => `<td${i === 4 || i === 1 ? ' class="key-n"' : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>${notes ? `<p class="small">${notes}</p>` : ''}`;
}
const facts = r => { const over = Calc.split(r.expd, r.cons, limits().waste).extra > 0.5; return `<p>${r.cons ? `Ideal ${nf(r.expd)}, actual ${nf(r.cons)}, <span class="${over ? 'warnline' : ''}">waste ${nf(r.waste)} (${Calc.pct(r.waste, r.expd).toFixed(1)}%)</span>. ` : ''}${r.wt ? `Weight ${nf(r.wt)} g. ` : ''}${r.t1 ? `${clock(r.t1)} to ${clock(r.t2)}, ${hm(r.mins)}.` : ''}</p>`; };
const past = h => `<details><summary>Changed ${h.length === 1 ? 'once' : h.length + ' times'}</summary><p class="small">${h.map(x => `Before ${esc(new Date(x.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}: made ${nf(x.made || 0)}, used ${nf(x.used || 0)}, boxes ${nf(x.boxes || 0)}, in process ${nf(x.wip || 0)}, sent ${nf(x.out || 0)}, weight ${nf(x.wt || 0)} g${x.t1 ? `, ${clock(x.t1)} to ${clock(x.t2)}` : ''}`).join('<br>')}</p></details>`;
/* Edit and Delete for something already saved. Only the owner has them, and the server checks it too. A closed day must be reopened first. */
const tools2 = (kind, id, what) => owner() ? `<div class="row"><button data-do="${kind}" data-id="${esc(id)}" aria-label="Edit ${esc(what)}">Edit / बदलें</button><button class="bad" data-do="erase" data-kind="${kind}" data-id="${esc(id)}" aria-label="Delete ${esc(what)}">Delete / हटाएं</button></div>` : '<p class="small">Saved. To correct it, tell the owner. / सेव हो गया। बदलना हो तो मालिक को बताएं।</p>';
function viewEntry() {
  if (!owner() && !S.orders.size) return waitCard();
  if (!S.items.size) return S.parties.size ? viewSetup() : startCard();
  if (!S.orders.size) return `<div class="empty"><h2>Register an order to start</h2><p>Running orders show here every day with their opening already filled in.</p><button class="main" data-do="order">Register an order</button></div>`;
  const d = day(ui.day), run = allOrders().filter(x => Calc.runningOn(x.t, ui.day)), counts = live(d.c).filter(([id]) => S.items.has(id)), ex = live(d.x);
  const doneN = run.filter(x => x.t.rows.some(r => r.date === ui.day)).length;
  const cards = run.map(x => {
    const a = at(x, ui.day), r = a.r, v = d.e?.[x.o.id];
    return `<div class="item"><div class="row between"><div><h3>${esc(x.it.name)} <span class="small">${esc(pname(x.it.party))}</span></h3><p class="small">Order of ${nf(x.o.qty)} boxes, ${nice(x.o.date)}</p></div>${d.closed ? '' : v ? tools2('entry', x.o.id, x.it.name) : `<button class="main" data-do="entry" data-id="${esc(x.o.id)}">Enter / एंट्री करें</button>`}</div>${flow(a)}
      ${r ? facts(r) : '<p class="small">No entry yet. Closing stays the same as opening until one is made.</p>'}
      ${v?.h?.length ? past(v.h) : ''}</div>`;
  }).join('');
  const cc = counts.map(([id]) => {
    const it = S.items.get(id), r = bookOf(it).rows.find(x => x.date === ui.day), say = (v, w) => v === 0 ? `${w} match` : `${nf(Math.abs(v))} ${w} ${v < 0 ? 'missing' : 'extra'}`;
    return `<div class="item row between"><p><b>Stock count: ${esc(it.name)}</b><br><span class="small">${say(r.ds, 'sheets')}, ${say(r.db, 'boxes')}</span></p>${d.closed ? '' : tools2('count', id, 'stock count of ' + it.name)}</div>`;
  }).join('');
  const spend = ex.reduce((a, [, x]) => a + (x.amt || 0), 0), hasR = typeof d.raddi === 'number', rest = run.length - doneN;
  return `<div class="row between daybar"><div class="row"><button data-do="prev" aria-label="Day before">‹</button><label class="small">Date / तारीख<input type="date" id="day" value="${ui.day}" max="${today()}"></label><button data-do="next" aria-label="Day after" ${ui.day >= today() ? 'disabled' : ''}>›</button></div>
      <span class="pill ${d.closed ? 'done' : ''}">${d.closed ? 'Day closed' : 'Day open'}</span></div>
    <section style="margin-top:20px"><div class="row between"><h2>${run.length ? `${nice(ui.day)}: ${doneN} of ${plural(run.length, 'order')} entered` : `${nice(ui.day)}: no running orders`}</h2>${d.closed ? '' : '<button data-do="order">Register an order</button>'}</div>
      <div class="list wide">${cards}</div><div class="list">${cc}</div></section>
    ${doneN ? dayCompare(ui.day) : ''}
    <section class="zone"><h2>End of day / दिन का अंत</h2>
      <div class="two" style="margin-top:12px"><div><div class="row between"><h3>Raddi / रद्दी</h3>${d.closed ? '' : hasR ? tools2('raddi', '', 'raddi') : '<button data-do="raddi">Enter raddi</button>'}</div><p class="num" style="font-size:30px">${hasR ? kg(d.raddi) : 'Not entered'}</p>${hasR ? (x => `<p class="small">${x.low ? raddiLow(x) : `All wastage of the day: ${kg(x.sheets)} wasted sheets, ${kg(Math.max(0, x.other))} cutting and other.`}</p>`)(raddiSplit(ui.day, ui.day)) : '<p class="small">One weight for the whole factory, all parties together.</p>'}</div>
      <div><div class="row between"><h3>Expenses / खर्च</h3>${d.closed ? '' : '<button data-do="expense">Add expense</button>'}</div><p class="num" style="font-size:30px">₹${nf(spend)}</p>
      ${ex.map(([id, x]) => `<div class="row between"><span>${esc(x.cat)}${x.note ? ', ' + esc(x.note) : ''}: ₹${nf(x.amt)}</span>${d.closed ? '' : tools2('expense', id, x.cat)}</div>`).join('')}</div></div>
      ${rest && !d.closed ? `<p style="margin-top:12px">${plural(rest, 'order')} ${rest === 1 ? 'has' : 'have'} no entry today. If no work was done, leave ${rest === 1 ? 'it' : 'them'}: the closing carries forward by itself.</p>` : ''}
      <div class="row" style="margin-top:14px">${d.closed ? '<button data-do="reopen">Reopen this day to edit or delete</button>' : `<button class="main" data-do="close" ${hasR ? '' : 'disabled'}>Close the day / दिन बंद करें</button>`}<button data-do="copy">Copy summary for WhatsApp</button></div>
      ${d.closed || hasR ? '' : '<p class="small" style="margin-top:8px">Enter raddi to close the day. Type 0 if there was none.</p>'}</section>`;
}

/* ---------- orders ---------- */
const toMake = t => t.rows.length ? Math.max(0, t.rows.at(-1).make1) : t.o.qty, toSend = t => Math.max(0, t.o.qty - t.out);
function orderCard(x) {
  const T = Calc.total(x.t.rows), p = Math.min(100, 100 * x.t.out / x.o.qty);
  return `<div class="item"><div class="row between"><div><h3>${esc(x.it.name)} <span class="small">${esc(pname(x.it.party))}</span></h3><p class="small">${nf(x.o.qty)} boxes, registered ${nice(x.o.date)}</p></div><span class="pill ${x.done ? 'done' : ''}">${status(x)}</span></div>
    <div class="prog" role="img" aria-label="${p.toFixed(0)}% dispatched"><i style="width:${p}%"></i></div>
    ${nums([['Boxes made', nf(x.t.boxes)], ['Boxes sent', nf(x.t.out)], ['Boxes to make', nf(toMake(x.t))], ['Boxes to send', nf(toSend(x.t))], ['Sheets still to make', nf(x.need.short)], [`Waste (${T.wastePct.toFixed(1)}%)`, nf(T.waste), T.cons && T.wastePct > limits().waste ? 'loss' : '']])}
    <button style="margin-top:10px" data-do="open" data-id="${esc(x.o.id)}">Open ledger</button></div>`;
}
function viewOrders() {
  if (!owner() && !S.orders.size) return waitCard();
  if (!S.items.size) return S.parties.size ? viewSetup() : startCard();
  const one = ui.order && findOrder(ui.order); if (one) return orderPage(one);
  const all = allOrders().sort((a, b) => (a.o.date < b.o.date ? 1 : -1)), open = all.filter(x => !x.done), done = all.filter(x => x.done), list = ui.olist === 'done' ? done : open;
  return `<div class="row between"><h2>${open.length ? `${plural(open.length, 'order')} running` : 'No running orders'}</h2><button class="main" data-do="order">Register an order</button></div>
    <div class="chips" style="margin-top:12px" role="group" aria-label="Which orders">${[['open', `Running (${open.length})`], ['done', `Complete (${done.length})`]].map(([k, t]) => `<button data-do="olist" data-id="${k}" aria-pressed="${ui.olist === k}">${t}</button>`).join('')}</div>
    <div class="list wide">${list.map(orderCard).join('') || `<p class="sub">${ui.olist === 'done' ? 'No complete orders yet.' : 'Register an order and it will show here until all its boxes are sent.'}</p>`}</div>`;
}
const dayLink = d => `<button class="text" style="padding-left:0" data-do="goday" data-day="${d}">Open this day</button>`;
function orderPage(x) {
  const { it, t, o } = x, T = Calc.total(t.rows), R = t.rows, wip = R.some(r => r.wip0 || r.wip1), first = R[0], lastR = R.at(-1), time = R.filter(r => r.t1), W = limits().waste, z = lastR || {};
  const endS = t.end ? t.leftS : t.s, endB = t.end ? t.leftB : t.b, cntS = R.reduce((a, r) => a - r.ds, 0), cntB = R.reduce((a, r) => a - r.db, 0), blank = k => Array(k).fill('');
  const extra = v => v ? `<span class="small">+${nf(v)} free stock</span>` : '', row = (c, cls = '') => `<tr class="${cls}">${c.map(v => { const [y, k] = Array.isArray(v) ? v : [v, '']; return `<td class="${k}">${y}</td>`; }).join('')}</tr>`;
  const lines = R.map(r => { const over = Calc.split(r.expd, r.cons, W).extra > 0.5; return row([`${nice(r.date)}${r.t1 ? `<span class="small">${clock(r.t1)} to ${clock(r.t2)}</span>` : ''}${dayLink(r.date)}`, nf(r.s0), nf(r.made) + extra(r.fs), nf(r.used), [nf(r.s1), 'key-n'], ...(wip ? [nf(r.wip1)] : []), nf(r.b0), nf(r.boxes) + extra(r.fb), nf(r.out), [nf(r.b1), 'key-n'], [nf(Math.max(0, r.make1)), 'key-n'], [nf(Math.max(0, r.send1)), 'key-n'], [`${nf(r.waste)}${r.cons ? `<span class="small">${Calc.pct(r.waste, r.expd).toFixed(1)}%</span>` : ''}`, over ? 'loss' : '']]); }).join('');
  const sum = L => L.filter(([v], i) => !i || v).map(([v, w]) => `${nf(v)} ${w}`).join(' + ');
  const tally = [`<b>Sheets:</b> ${sum([[T.made, 'made'], [t.fs, 'from free stock']])} = ${nf(T.boxes)} became boxes + ${sum([[T.waste, 'waste'], [t.wip, 'in process'], [cntS, 'missing in count'], [endS, 'left']])}`,
    `<b>Boxes:</b> ${sum([[T.boxes, 'made'], [t.fb, 'from free stock']])} = ${sum([[T.out, 'sent'], [cntB, 'missing in count'], [endB, 'left']])}`, `<b>Order:</b> ${nf(o.qty)} ordered = ${nf(T.out)} sent ${T.out > o.qty ? `− ${nf(T.out - o.qty)} extra` : `+ ${nf(o.qty - T.out)} to send`}`];
  return `<button class="text" data-do="back" style="padding-left:0">‹ All orders</button>
    <div class="row between"><div><h2>${esc(it.name)}: order of ${nf(o.qty)} boxes</h2><p class="sub">${esc(pname(it.party))}. Registered ${nice(o.date)}.</p></div><span class="pill ${x.done ? 'done' : ''}">${status(x)}</span></div>
    <div class="zone" style="margin-top:14px">${nums([['Boxes made', nf(t.boxes)], ['Boxes sent', nf(t.out)], ['Boxes to make', nf(toMake(t))], ['Boxes to send', nf(toSend(t))], ['Sheets still to make', nf(x.need.short)], ['Time worked', time.length ? hm(T.mins) : '–']])}
      <p style="margin-top:10px">${first ? `Started ${nice(first.date)}${first.t1 ? ', ' + clock(first.t1) : ''}. ${x.done ? `Finished ${nice(x.done)}${lastR.t2 && lastR.date === x.done ? ', ' + clock(lastR.t2) : ''}.` : `Last entry ${nice(lastR.date)}.`} Worked on ${plural(R.length, 'day')}.` : 'Not started yet.'}</p></div>
    <section><h2>Ledger</h2>${R.length ? `<div class="list wide days-small"><div class="item"><h3>${nice(o.date)}: order registered</h3><p>${nf(o.qty)} boxes to make and send. Sheets and boxes open at 0.</p></div>${R.map(r => `<div class="item"><h3>${nice(r.date)}</h3>${flow(at(x, r.date))}${facts(r)}${dayLink(r.date)}</div>`).join('')}</div>
      <div class="scroll days-big"><table class="book"><thead><tr><th></th><th colspan="${wip ? 5 : 4}">Sheets</th><th colspan="4">Boxes</th><th colspan="2">Order balance</th><th></th></tr><tr>${['Date', 'Opening', 'Made', 'Used', 'Closing', ...(wip ? ['In process'] : []), 'Opening', 'Made', 'Sent', 'Closing', 'To make', 'To send', 'Waste'].map(y => `<th scope="col">${y}</th>`).join('')}</tr></thead>
      <tbody>${row([`${nice(o.date)}<span class="small">Order registered</span>`, ...blank(wip ? 9 : 8), [nf(o.qty), 'key-n'], [nf(o.qty), 'key-n'], ''])}${lines}${row(['Total', '', nf(T.made) + extra(t.fs), nf(T.used), nf(z.s1), ...(wip ? [nf(t.wip)] : []), '', nf(T.boxes) + extra(t.fb), nf(T.out), nf(z.b1), nf(Math.max(0, z.make1)), nf(Math.max(0, z.send1)), [`${nf(T.waste)}<span class="small">${T.wastePct.toFixed(1)}%</span>`, T.cons && T.wastePct > W ? 'loss' : '']], 'sum')}</tbody></table></div>
      <div class="zone" style="margin-top:14px"><h3>Tally</h3>${tally.map(y => `<p>${y}</p>`).join('')}${t.end && (t.leftS || t.leftB) ? `<p class="small" style="margin-top:6px">${stockWords(t.leftS, t.leftB)} left over, moved to free stock for the next order of this item.</p>` : ''}</div>` : `<p class="sub">Opens with ${nf(o.qty)} boxes to make and send. The first daily entry will start the ledger.</p>`}</section>
    ${T.cons ? `<section><h2>Ideal and actual for this order</h2>${compare(T)}</section>` : ''}
    <div class="row" style="margin-top:24px"><button data-do="order" data-id="${esc(o.id)}">Change order</button>${o.done ? `<button data-do="unfinish" data-id="${esc(o.id)}">Open the order again</button>` : x.done ? '' : `<button data-do="finish" data-id="${esc(o.id)}">Mark complete</button>`}<button data-do="csv">Download for Excel</button></div>
    ${x.done || !R.length ? '' : '<p class="small" style="margin-top:8px">An order completes by itself when all its boxes are sent. Mark it complete only if the balance will not be made.</p>'}`;
}

/* ---------- dashboards ---------- */
const span = () => ui.range === 'month' ? [today().slice(0, 8) + '01', today()] : ui.range === 'all' ? ['0000', '9999'] : ui.range === 'custom' ? [ui.from, ui.to] : [shift(today(), 1 - Number(ui.range)), today()];
const rangeName = () => ({ 1: 'today', 7: 'in the last 7 days', 30: 'in the last 30 days', month: 'this month', all: 'since the start', custom: `from ${nice(ui.from)} to ${nice(ui.to)}` }[ui.range]);
const tools = () => `<div class="tools"><label>Period<select id="range">${[['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['all', 'Since the start'], ['custom', 'Choose dates']].map(([v, t]) => `<option value="${v}" ${ui.range === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  ${ui.range === 'custom' ? `<label>From<input type="date" id="from" value="${ui.from}"></label><label>To<input type="date" id="to" value="${ui.to}"></label>` : ''}<button data-do="csv">Download for Excel</button></div>`;

function figures(list) {
  const [a, z] = span();
  return list.map(it => { const led = bookOf(it), rows = led.rows.filter(r => r.date >= a && r.date <= z), N = [...Calc.needs(led, limits().waste).values()].filter(x => x.open), add = k => N.reduce((p, x) => p + x[k], 0); return { it, led, rows, t: Calc.total(rows), wip: [...led.orders.values()].reduce((p, x) => p + x.wip, 0), need: { n: N.length, pending: add('pending'), toMake: add('toMake'), short: add('short') } }; });
}
function compare(t) {
  const L = limits().waste, seg = (v, m, cls) => v > 1e-9 ? `<i class="${cls}" style="width:${100 * v / m}%"></i>` : '';
  const pair = (title, ideal, actual, sub) => { const x = Calc.split(ideal, actual, L), m = Math.max(x.allowed, actual, 1e-9), bar = (name, parts, v) => `<div class="bar"><span>${name}</span><span class="track">${parts}</span><span class="num">${nf(v)}</span></div>`;
    return `<div><h3>${title}</h3>${bar('Ideal', seg(ideal, m, ''), ideal)}${bar('Allowed', seg(ideal, m, '') + seg(x.allowed - ideal, m, 'norm'), x.allowed)}${bar('Actual', seg(Math.min(ideal, actual), m, '') + seg(x.normal, m, 'norm') + seg(x.extra, m, 'loss'), actual)}<p>${sub(x)}</p></div>`; };
  const heavy = t.heavyKg >= 0 ? `${kg(t.heavyKg)} because sheets are heavier than planned` : `minus ${kg(-t.heavyKg)} because sheets are lighter than planned`;
  return `<div class="cmp">${pair('Sheets', t.expd, t.cons, x => `<b>${plural(t.waste, 'sheet')} wasted (${t.wastePct.toFixed(1)}%).</b> ${x.extra > 0.5 ? `<b class="warnline">${plural(x.extra, 'sheet')} more than the normal ${L}%.</b>` : `Within the normal ${L}%.`}`)}
    ${pair('Paper in kg', t.expKg, t.usedKg, x => (t.lossKg >= 0 ? `<b>${kg(t.lossKg)} lost:</b> ` : `<b>${kg(-t.lossKg)} less than ideal:</b> `) + `${kg(t.wasteKg)} in wasted sheets, ${heavy}. ${x.extra > 0.05 ? `<b class="warnline">${kg(x.extra)} more than allowed.</b>` : 'Within the allowed kg.'}`)}</div>
    <p class="small key"><i class="norm"></i> Normal wastage: ${L}% in printing, folding and gluing <i class="loss"></i> Extra loss beyond that</p>`;
}
const freeNote = v => v > 0 ? `<span class="small">${nf(v)} free</span>` : '';
/* ---------- stock now: not affected by the chosen period ---------- */
function stockItems(F, L) {
  const stock = F.filter(f => !f.it.off || f.led.s || f.led.b || f.wip);
  return stock.length ? table(['Item', 'Sheets in stock', 'In process', 'Boxes in stock', 'Running orders', 'Boxes to send', 'Sheets still to make'],
    stock.map(f => [nameCell(f.it), nf(f.led.s) + freeNote(f.led.free.s), nf(f.wip), nf(f.led.b) + freeNote(f.led.free.b), nf(f.need.n), nf(f.need.pending), [nf(f.need.short), f.need.short ? 'need' : '']])) + `
    <p class="small">Sheets still to make = boxes to send less boxes in stock and sheets in process, plus ${L.waste}% for wastage, less sheets in stock. Free stock is not tied to any running order: it is left over from finished orders, or opening stock.</p>` : '<p class="sub">No items yet.</p>';
}
function stockNow(list, factory) {
  const F = figures(list), L = limits(), add = R => R.reduce((t, f) => ({ s: t.s + f.led.s, kg: t.kg + f.led.s * (f.led.wt ?? f.led.calc) / 1000, wip: t.wip + f.wip, b: t.b + f.led.b, send: t.send + f.need.pending, short: t.short + f.need.short }), { s: 0, kg: 0, wip: 0, b: 0, send: 0, short: 0 });
  const T = add(F), last = days().filter(d => live(d.e).length || live(d.c).length).map(d => d.date).sort().at(-1), by = new Map(); for (const f of F) by.set(f.it.party, [...(by.get(f.it.party) || []), f]);
  const line = (name, t, k = '') => [name, t.s, t.wip, t.b, t.send].map((v, i) => [i ? nf(v) : v, k]);
  const rows = [...by].sort((x, y) => pname(x[0]).localeCompare(pname(y[0]))).map(([id, R]) => line(`<button class="text" data-do="stockof" data-id="${esc(id)}">${esc(pname(id))}</button>`, add(R))); if (rows.length > 1) rows.push(line('Total', T, 'need'));
  return `<section class="zone" id="stock-now"><div class="row between"><h2>Stock now${factory ? ', all parties' : `: ${esc(pname(ui.party))}`}</h2><span class="small">${last ? `Up to the entry of ${nice(last)}` : 'Opening stock. No entries yet.'}</span></div>
    ${nums([['Sheets in stock', nf(T.s)], ['Sheets in process', nf(T.wip)], ['Boxes in stock', nf(T.b)], ['Weight of sheets', kg(T.kg)], ['Boxes to send', nf(T.send)], ['Sheets still to make', nf(T.short)]])}
    ${factory ? table(['Party', 'Sheets', 'In process', 'Boxes', 'Boxes to send'], rows, 'flow') + '<p class="small">Tap a party to see its stock item by item.</p>' : stockItems(F, L)}</section>`;
}
function dash(list, factory) {
  const F = figures(list), all = F.flatMap(f => f.rows), t = Calc.total(all), L = limits(), [a, z] = span();
  const head = t.cons ? `${plural(t.waste, 'waste sheet')} ${rangeName()}, ${t.wastePct.toFixed(1)}% (normal is ${L.waste}%)` : `No boxes made ${rangeName()}`;
  const active = F.filter(f => f.rows.length && (f.t.made || f.t.used || f.t.boxes || f.t.out));
  let h = `<h2>${head}</h2>${t.cons ? compare(t) : ''}`;
  if (factory) h += alerts(F, a, z, L) + raddi(t, a, z);
  if (factory) h += `<section><h2>Stock item by item, and sheets still to make</h2>${stockItems(F, L)}</section>`;
  if (active.length) h += `<section><h2>Item by item ${rangeName()}</h2>${table(['Item', 'Boxes made', 'Ideal sheets', 'Actual sheets', 'Waste sheets', 'Waste %', 'Sheet weight (g)', 'Actual weight (g)', 'Difference (g)', 'Difference (kg)'],
    active.map(f => { const aw = f.t.cons ? 1000 * f.t.usedKg / f.t.cons : f.led.wt ?? f.led.calc, df = aw - f.led.calc; return [nameCell(f.it), nf(f.t.boxes), nf(f.t.expd), nf(f.t.cons), [nf(f.t.waste), f.t.wastePct > L.waste ? 'loss' : ''], [f.t.wastePct.toFixed(1), f.t.wastePct > L.waste ? 'loss' : ''], nf(f.led.calc), nf(aw), sign(df, 1), sign(f.t.heavyKg, 1)]; }))}
    <p class="small">Difference = actual weight − sheet weight. Plus means heavier than planned. Kg is for the sheets used.</p></section>`;
  h += daily(all, a, z);
  if (factory) h += `<div class="two" style="margin-top:32px">${byParty(F)}${spending(a, z)}</div>`;
  return h;
}
function daily(all, a, z) {
  const m = new Map(); for (const r of all) { const x = m.get(r.date) || [0, 0, 0]; x[0] += r.waste; x[1] += r.cons; x[2] += r.expd; m.set(r.date, x); }
  const D = [...m].filter(([, x]) => x[1] > 0).sort((p, q) => (p[0] < q[0] ? -1 : 1)).slice(-45); if (D.length < 2) return '';
  const max = Math.max(...D.map(([, x]) => x[0]), 1), txt = ([d, x]) => `${nice(d)}: ${plural(x[0], 'waste sheet')}, ${Calc.pct(x[0], x[2]).toFixed(1)}%`, top = D.reduce((p, q) => (q[1][0] > p[1][0] ? q : p));
  return `<section><h2>Waste sheets each day</h2><p id="tip" role="status">Highest: ${txt(top)}</p><div style="max-width:${D.length * 56}px"><div class="days">${D.map(p => `<button data-tip="${esc(txt(p))}" aria-label="${esc(txt(p))}">${(x => `<span class="col" style="height:${100 * p[1][0] / max}%">${x.extra > 0.5 ? `<i class="loss" style="flex:${x.extra}"></i>` : ''}<i class="norm" style="flex:${x.normal}"></i></span>`)(Calc.split(p[1][2], p[1][1], limits().waste))}</button>`).join('')}</div><div class="row between small"><span>${nice(D[0][0])}</span><span>${nice(D.at(-1)[0])}</span></div></div></section>`;
}
/* Raddi is one weight a day for the whole factory, never split by party or order. It is all the wastage: wasted sheets from printing, folding and gluing, and everything lost in cutting. */
function raddiSplit(a, z) {
  const D = days().filter(d => d.date >= a && d.date <= z), W = D.filter(d => typeof d.raddi === 'number'), on = new Set(W.map(d => d.date)), rows = [...S.items.values()].flatMap(it => bookOf(it).rows).filter(r => r.date >= a && r.date <= z && (r.used || r.cons)), cut = R => R.reduce((p, r) => p + r.cutKg, 0);
  const sum = W.reduce((p, d) => p + d.raddi, 0), mine = rows.filter(r => on.has(r.date)), sheets = mine.reduce((p, r) => p + r.scrapKg, 0), used = cut(mine);
  return { n: W.length, sum, sheets, other: sum - sheets, used, missing: new Set(rows.filter(r => !on.has(r.date)).map(r => r.date)).size, low: sum < 0.95 * sheets - 0.05, byDay: [...new Set([...on, ...rows.map(r => r.date)])].sort().reverse().map(date => ({ date, kg: on.has(date) ? S.days.get(date).raddi : null, used: cut(rows.filter(r => r.date === date)) })) };
}
const raddiLow = x => `<b class="warnline">Raddi is ${kg(x.sheets - x.sum)} less than the wasted sheets weigh.</b> Some waste was not weighed, or a sheet count is wrong.`;
function raddi(t, a, z) {
  const x = raddiSplit(a, z); if (!x.n || !x.used) return '';
  const m = Math.max(x.sum, x.sheets, 1e-9), bar = (n, v) => `<div class="hbar"><span>${n}</span><span><i class="norm" style="width:${100 * Math.max(0, v) / m}%"></i></span><span>${kg(Math.max(0, v))}</span></div>`;
  return `<section class="zone" id="raddi-box"><h2>Total wastage (raddi): ${kg(x.sum)}, ${(100 * x.sum / x.used).toFixed(1)}% of paper cut</h2><div style="margin-top:10px">${bar('Wasted sheets', x.sheets)}${bar('Cutting and other', x.other)}</div>
    ${x.low ? `<p>${raddiLow(x)}</p>` : ''}${table(['Day', 'Raddi', 'Paper cut', 'Raddi %'], x.byDay.slice(0, 31).map(d => [nice(d.date), d.kg === null ? 'Not entered' : kg(d.kg), kg(d.used), d.kg === null || !d.used ? '–' : [(100 * d.kg / d.used).toFixed(1), d.kg > d.used ? 'loss' : '']]), 'flow')}
    <p class="small">One weight each day for the whole factory, all parties together. Paper cut = sheets used that day × their weight. Wasted sheets are from printing, folding and gluing.${x.byDay.length > 31 ? ' The last 31 days are listed.' : ''}</p></section>`;
}
function alerts(F, a, z, L) {
  const A = [], D = days().filter(d => d.date >= a && d.date <= z).sort((x, y) => (x.date < y.date ? 1 : -1));
  const open = D.filter(d => !d.closed && d.date < workday() && (live(d.e).length || live(d.x).length)); if (open.length) A.push(`${open.length === 1 ? 'Day' : 'Days'} not closed: ${open.slice(0, 5).map(d => nice(d.date)).join(', ')}${open.length > 5 ? ` and ${open.length - 5} more` : ''}.`);
  for (const f of F) {
    const nm = `${esc(f.it.name)} (${esc(pname(f.it.party))})`, w = [...f.rows].reverse().find(r => r.wt);
    if (f.t.cons && f.t.wastePct > L.waste) A.push(`${nm}: waste is ${f.t.wastePct.toFixed(1)}%, above the normal ${L.waste}%.`);
    if (w && f.led.calc && Math.abs(w.wt / f.led.calc - 1) * 100 > L.wt) A.push(`${nm}: last weight ${nf(w.wt)} g is ${Math.abs((w.wt / f.led.calc - 1) * 100).toFixed(1)}% ${w.wt > f.led.calc ? 'above' : 'below'} the sheet weight.`);
    const miss = f.rows.filter(r => r.ds < 0 || r.db < 0); if (miss.length) A.push(`${nm}: stock count found ${nf(-miss.reduce((p, r) => p + Math.min(0, r.ds), 0))} sheets and ${nf(-miss.reduce((p, r) => p + Math.min(0, r.db), 0))} boxes missing.`);
  }
  return A.length ? `<section><h2>Check these</h2><ul class="alerts" style="margin-top:12px">${A.map(x => `<li>${x}</li>`).join('')}</ul></section>` : '';
}
function byParty(F) {
  const R = parties().map(p => ({ p, t: Calc.total(F.filter(f => f.it.party === p.id).flatMap(f => f.rows)) })).filter(r => r.t.cons).sort((x, y) => y.t.waste - x.t.waste); if (!R.length) return '';
  const m = Math.max(...R.map(r => r.t.waste), 1);
  return `<section style="margin:0"><h2>Waste sheets by party</h2><div style="margin-top:12px">${R.map(r => `<div class="hbar"><span>${esc(r.p.name)}</span><span class="two-part">${(x => `<i class="norm" style="width:${100 * x.normal / m}%"></i>${x.extra > 0.5 ? `<i class="loss" style="width:${100 * x.extra / m}%"></i>` : ''}`)(Calc.split(r.t.expd, r.t.cons, limits().waste))}</span><span>${nf(r.t.waste)} (${r.t.wastePct.toFixed(1)}%)</span></div>`).join('')}</div></section>`;
}
function spending(a, z) {
  const m = new Map(); let sum = 0; for (const d of days()) if (d.date >= a && d.date <= z) for (const [, x] of live(d.x)) { m.set(x.cat, (m.get(x.cat) || 0) + x.amt); sum += x.amt; }
  if (!sum) return ''; const R = [...m].sort((x, y) => y[1] - x[1]);
  return `<section style="margin:0"><h2>Expenses: ₹${nf(sum)}</h2><div style="margin-top:12px">${R.map(([c, v]) => `<div class="hbar"><span>${esc(c)}</span><span><i style="width:${100 * v / R[0][1]}%"></i></span><span>₹${nf(v)}</span></div>`).join('')}</div></section>`;
}
const viewFactory = () => S.items.size ? stockNow(items('', true), true) + tools() + dash(items('', true), true) : startCard();
function partyOrders(list) { const X = allOrders(list).filter(x => !x.done); return `<section><div class="row between"><h2>Running orders</h2><button data-do="order">Register an order</button></div><div class="list wide">${X.map(orderCard).join('') || '<p class="sub">No running orders.</p>'}</div></section>`; }
function viewParties() {
  const P = parties(); if (!P.length) return startCard(); if (!S.parties.has(ui.party)) ui.party = P[0].id;
  const list = items(ui.party, true);
  return `<div class="chips" role="group" aria-label="Party">${P.map(p => `<button data-do="pick" data-id="${esc(p.id)}" aria-pressed="${p.id === ui.party}">${esc(p.name)}</button>`).join('')}</div>${list.length ? stockNow(list, false) + tools() + dash(list, false) + partyOrders(list) : `<div class="empty"><h2>No items for ${esc(pname(ui.party))} yet</h2><button class="main" data-do="item" data-party="${esc(ui.party)}">Add an item</button></div>`}`;
}

/* ---------- setup ---------- */
function viewSetup() {
  if (!S.parties.size) return startCard() + (sample ? '' : `<div style="margin-top:32px">${peopleBox() + changesBox() + copyBox()}</div>`);
  const L = limits();
  return `<div class="row between"><h2>Parties and items</h2><button class="main" data-do="party">Add a party</button></div>
  ${parties().map(p => { const list = items(p.id, true); return `<section><div class="row between"><h2>${esc(p.name)}</h2><div class="row"><button class="text" data-do="party" data-id="${esc(p.id)}">Change name</button><button data-do="item" data-party="${esc(p.id)}">Add an item</button></div></div>
    <div class="list">${list.length ? list.map(it => { return `<div class="item"><h3>${esc(it.name)}${it.off ? ' <span class="pill">Not in use</span>' : ''}</h3>
      <p class="sub">${it.bl ? `Box ${dim(it.bl)} × ${dim(it.bw)} × ${dim(it.bh)}. ` : ''}Sheet ${dim(it.w)} × ${dim(it.l)} ${UNIT}, GSM ${esc(Calc.layers(it).join(' / '))} (top / middle / bottom), sheet weight ${nf(Calc.sheetWeight(it))} g. Opening: ${nf(it.s0)} sheets, ${nf(it.b0)} boxes.</p>
      <div class="row"><button data-do="order" data-item="${esc(it.id)}">Register an order</button><button data-do="count" data-id="${esc(it.id)}">Count stock</button><button data-do="item" data-id="${esc(it.id)}">Change item</button></div></div>`; }).join('') : '<p class="sub">No items yet.</p>'}</div></section>`; }).join('')}
  <section class="zone"><div class="row between"><div><h2>Normal wastage and limits</h2><p>Normal wastage in printing, folding and gluing: <b>${L.waste}%</b>. A second look is asked for above this, when weight is ${L.wt}% away from sheet weight, or when boxes are ${L.over}% over the order.</p></div><button data-do="limits">Change limits</button></div></section>${sample ? '' : peopleBox() + changesBox() + copyBox()}`;
}
let people = [];
const loadPeople = () => Store.people.list().then(p => { people = p; draw(); }, () => {});
const peopleBox = () => `<section><div class="row between"><h2>People who can sign in</h2><button data-do="person">Add a person</button></div>
  <div class="list">${people.map(p => `<div class="item"><h3>${esc(p.label)}${p.name === Store.user.name ? ' <span class="pill">You</span>' : ''}</h3><p class="sub">${p.role === 'owner' ? 'Owner: sees and changes everything.' : 'Factory person: daily entry and orders only.'}</p><div class="row"><button data-do="password" data-id="${esc(p.name)}">New password</button>${p.name === Store.user.name ? '' : `<button class="bad" data-do="unperson" data-id="${esc(p.name)}">Remove</button>`}</div></div>`).join('')}</div></section>`;
const changesBox = () => `<section class="zone"><div class="row between"><div><h2>Changes</h2><p>Who changed what, and when.</p></div><button data-do="changes">See changes</button></div></section>`;
/* One saved change as short lines: what it was and what it is now. */
function changeLines({ op, col, id, data, was, name, item }) {
  const v = x => x === null || x === undefined || x === '' ? 'blank' : typeof x === 'number' ? nf(x, Number.isInteger(x) ? 0 : 1) : String(x), it = i => S.items.get(i)?.name || 'removed item';
  const diff = (F, a, b) => F.filter(([k]) => k in b && (a[k] ?? null) !== (b[k] ?? null)).map(([k, l, f = v]) => `${l} ${f(a[k])} to ${f(b[k])}`), full = (F, b) => F.filter(([k]) => b[k]).map(([k, l, f = v]) => `${l} ${f(b[k])}`);
  const one = (what, F, a, b) => { if (!b) return a ? [`${what}: deleted${full(F, a).length ? ` (${full(F, a).join(', ')})` : ''}`] : []; if (!a) return [`${what}: added${full(F, b).length ? `, ${full(F, b).join(', ')}` : ''}`]; const d = diff(F, a, b); return d.length ? [`${what}: ${d.join(', ')}`] : []; };
  if (col === 'people') return [op === 'add' ? `Login of ${data.label}: added as ${data.role === 'owner' ? 'Owner' : 'Factory person'}` : `Login of ${id}: ${op === 'password' ? 'new password' : 'removed'}`];
  const gone = op === 'delete', now = gone ? null : data;
  if (col === 'parties') return one(`Party ${name}`, [['name', 'name']], was, now).map(s => gone || !was ? s.replace(/(, | \()name .*$/, '') : s);
  if (col === 'items') {
    const flat = i => i && { ...i, size: i.bl ? [i.bl, i.bw, i.bh].map(dim).join(' × ') : undefined, gsm: Calc.layers(i).join(' / ') };
    return one(`Item ${name}`, [...(was && now ? [['name', 'name']] : []), ['party', 'party', pname], ['size', 'size'], ['gsm', 'GSM'], ['s0', 'opening sheets'], ['b0', 'opening boxes'], ...(was && now ? [['off', 'not in use', x => x ? 'yes' : 'no']] : [])], flat(was), flat(now));
  }
  if (col === 'orders') return one(`Order of ${it(item)}`, [['qty', 'boxes'], ['date', 'date', nice], ...(was && now ? [['done', 'complete', x => x ? 'yes' : 'no']] : [])], was, now);
  if (col === 'settings') return one('Limits', [['waste', 'normal wastage %'], ['wt', 'weight %'], ['over', 'boxes over order %']], was || (now ? Calc.LIMITS : null), now);
  if (col !== 'days') return [];
  const D = nice(id), each = (k, what, F) => Object.keys({ ...(gone ? was?.[k] : now[k]) }).flatMap(i => one(`${D}, ${what(i, was?.[k]?.[i] || now?.[k]?.[i])}`, F, was?.[k]?.[i] || null, now?.[k]?.[i] || null));
  return [...each('e', i => it(S.orders.get(i)?.item), [['made', 'sheets made'], ['wt', 'weight'], ['used', 'sheets used'], ['boxes', 'boxes made'], ['wip', 'in process'], ['out', 'boxes sent'], ['t1', 'start'], ['t2', 'finish']]),
    ...each('x', (i, x) => `expense ${x?.cat || ''}`, [['cat', 'category'], ['amt', '₹'], ['note', 'note']]), ...each('c', i => `stock count of ${it(i)}`, [['s', 'sheets'], ['b', 'boxes']]),
    ...(now && 'raddi' in now && (was?.raddi ?? null) !== now.raddi ? [`${D}, raddi: ${v(was?.raddi)} to ${v(now.raddi)} kg`] : []), ...(now && 'closed' in now && !was?.closed !== !now.closed ? [`${D}: day ${now.closed ? 'closed' : 'reopened'}`] : [])];
}
let changeList = null, changeMax = 20;
const loadChanges = () => { changeList = null; changeMax = 20; Store.changes().then(L => { changeList = L.flatMap(c => changeLines(c).map(text => ({ at: new Date(c.at), who: c.who, text }))); liveNow(); }, e => { closeForm(); toast(why(e)); }); };
function changeHtml() {
  if (!changeList) return '<p>Loading…</p>'; if (!changeList.length) return '<p>No changes yet.</p>'; let d = '';
  return changeList.slice(0, changeMax).map(c => { const t = nice(iso(c.at)), head = t === d ? '' : `<h3>${d = t}</h3>`; return `${head}<p class="chg"><b>${c.at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}, ${esc(c.who)}</b><br>${esc(c.text)}</p>`; }).join('') + (changeList.length > changeMax ? '<button type="button" data-do="morechanges">Show more</button>' : '');
}
const copyBox = () => `<section class="zone"><div class="row between"><div><h2>Copy of all data</h2><p>Download a copy every week and keep it safe. You can also bring a copy back in.</p></div><div class="row"><button data-do="keep">Download a copy</button><button data-do="bring">Bring in a copy</button></div></div></section>`;

/* ---------- drawing the page ---------- */
const VIEWS = { entry: viewEntry, orders: viewOrders, factory: viewFactory, parties: viewParties, setup: viewSetup };
let home = ''; /* start page when the address names none: chosen once, so adding the first item does not move the person */
const route = () => { const h = location.hash.slice(1); if (!owner()) return h === 'orders' ? h : 'entry'; if (h in VIEWS) return h; const v = home || (S.items.size ? 'entry' : 'setup'); if (mode === 'ready' && !sample) home = v; return v; };
function draw(force) {
  const a = document.activeElement;
  if (!force && a && $('#view').contains(a) && /INPUT|SELECT/.test(a.tagName)) { pending = true; return; }
  pending = false; cache.clear();
  const r = route();
  document.querySelectorAll('nav a').forEach(n => n.hash.slice(1) === r ? n.setAttribute('aria-current', 'page') : n.removeAttribute('aria-current'));
  $('#state').textContent = sample ? 'Sample numbers' : { connecting: 'Connecting…', ready: 'Connected', lost: 'Not connected' }[mode];
  $('#banner').innerHTML = sample ? '<div class="wrap"><span><b>These are sample numbers.</b> Nothing here is saved.</span><button data-do="endsample">Leave the sample</button></div>'
    : note ? `<div class="wrap"><span>${esc(note)}</span></div>` : '';
  $('#view').innerHTML = !sample && mode === 'connecting' && !S.parties.size ? '<p class="sub">Loading the register…</p>' : VIEWS[r]();
}

/* ---------- forms ---------- */
const field = (id, label, hi, val, hint, o = {}) => `<div class="f" data-f="${id}"><label for="f-${id}">${label}${hi ? ` <span lang="hi">${hi}</span>` : ''}</label>${o.opts
  ? `<select id="f-${id}">${o.opts}</select>` : `<input id="f-${id}" ${o.type === 'date' ? `type="date" max="${today()}"` : o.type === 'time' ? 'type="time"' : o.text ? 'type="text" maxlength="80"' : `type="text" inputmode="${o.dec ? 'decimal' : 'numeric'}"`} autocomplete="off" value="${esc(val ?? '')}">`}${hint ? `<p class="hint">${hint}</p>` : ''}<p class="e" role="alert"></p></div>`;
const size = (id, label, hi, v) => `<div class="f size" data-f="${id}"><label for="f-${id}">${label} <span lang="hi">${hi}</span></label><input id="f-${id}" type="text" inputmode="decimal" autocomplete="off" data-in="${v || ''}" value="${v ? dim(v) : ''}"><p class="e" role="alert"></p></div>`;
const BADSIZE = 'After the point, type one digit from 0 to 7. 8 sut is the next inch.';
/* A size that was not touched keeps its stored value, so an old item with a part of a sut is not changed by opening it. */
const untouched = id => { const el = $('#f-' + id); return !!el?.dataset.in && raw(id) === el.defaultValue; };
const measure = id => untouched(id) ? Number($('#f-' + id).dataset.in) : Calc.readSize(raw(id));
const raw = id => $('#f-' + id)?.value.trim() ?? '';
const num = id => { const s = raw(id).replace(/[०-९]/g, c => c.charCodeAt(0) - 0x966).replace(/[,\s]/g, ''); return s === '' ? null : /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) ? Number(s) : NaN; };
const opt = (v, t, sel) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(t)}</option>`;
function fail(list) {
  document.querySelectorAll('#dlg .f,#gate .f').forEach(f => { f.classList.remove('bad'); f.querySelector('.e').textContent = ''; });
  list.forEach(({ f, m }) => { const el = $(`#dlg [data-f=${f}],#gate [data-f=${f}]`); if (el) { el.classList.add('bad'); el.querySelector('.e').textContent = m; } });
  if (list.length) $('#f-' + list[0].f)?.focus(); return list.length > 0;
}
const actions = (save, del) => `<div class="act">${del ? `<button type="button" class="bad" data-do="del">${del}</button>` : ''}<button type="button" data-do="cancel">Cancel</button><button class="main" id="save">${save}</button></div>`;

const short = (bk, after = '') => [...bk.orders.values()].flatMap(t => t.rows).find(r => r.date > after && (r.s1 < 0 || r.b1 < 0 || r.waste < 0));
const FORMS = {
  party: { html: a => { const p = S.parties.get(a.id); return `<h2 id="dt">${p ? 'Change party name' : 'Add a party'}</h2>${field('name', 'Party name', 'पार्टी', p?.name, '', { text: 1 })}${actions('Save', p && !items(p.id, true).length ? 'Delete' : '')}`; },
    save: a => { const name = raw('name'), dup = parties().some(p => p.id !== a.id && p.name.toLowerCase() === name.toLowerCase()); if (fail(!name ? [{ f: 'name', m: 'Enter the party name.' }] : dup ? [{ f: 'name', m: 'This party is already in the list.' }] : [])) return; return put('parties', a.id || uid(), { name }); },
    del: a => drop('parties', a.id) },
  item: { html: a => { const i = S.items.get(a.id) || { party: a.party, s0: 0, b0: 0 }, G = Calc.layers(i), g = v => '<option value="">Choose</option>' + GSMS.map(x => opt(x, x, v)).join('');
      return `<h2 id="dt">${a.id ? 'Change item' : 'Add an item'}</h2>${a.id ? '<p class="hint small">Changing size or GSM also changes past results. For a new size, add a new item.</p>' : ''}${field('party', 'Party', 'पार्टी', '', '', { opts: parties().map(p => opt(p.id, p.name, i.party)).join('') })}${field('name', 'Item name', 'आइटम', i.name, '', { text: 1 })}
      <div><p style="font-weight:600">Box measurement from the client</p><p class="hint small">Type inch, a point, then sut. 16.2 means 16 inch 2 sut.</p><div class="g3">${size('bl', 'Length', 'लंबाई', i.bl)}${size('bw', 'Width', 'चौड़ाई', i.bw)}${size('bh', 'Height', 'ऊंचाई', i.bh)}</div></div><div><p style="font-weight:600">Paper GSM of each layer <span lang="hi" style="font-weight:400;color:var(--soft)">कागज़ का GSM</span></p><div class="g3">${field('g1', 'Top', 'ऊपर', '', '', { opts: g(G[0]) })}${field('g2', 'Middle', 'बीच', '', '', { opts: g(G[1]) })}${field('g3', 'Bottom', 'नीचे', '', '', { opts: g(G[2]) })}</div></div>
      <div id="live"></div><div class="g2">${field('s0', 'Opening sheets', '', i.s0)}${field('b0', 'Opening boxes', '', i.b0)}</div>${a.id ? field('off', 'Show in daily entry', '', '', '', { opts: opt('', 'Yes', i.off ? 1 : '') + opt('1', 'No, not in use', i.off ? 1 : '') }) : ''}<div id="warn" role="alert"></div>${actions('Save item')}`; },
    read: () => ({ party: raw('party'), name: raw('name'), bl: measure('bl'), bw: measure('bw'), bh: measure('bh'), ...Calc.sheetSize(measure('bl'), measure('bw'), measure('bh')), g1: Number(raw('g1')) || null, g2: Number(raw('g2')) || null, g3: Number(raw('g3')) || null, s0: num('s0') ?? 0, b0: num('b0') ?? 0, off: raw('off') === '1' }),
    live: () => { const v = FORMS.item.read(), full = v.g1 && v.g2 && v.g3, wt = full ? nf(Calc.sheetWeight(v), 1) + ' g' : '–'; return v.bl > 0 && v.bw > 0 && v.bh > 0 ? nums([['Sheet width', dim(v.w)], ['Sheet length', dim(v.l)], ['Sheet weight', wt]])
      + `<p class="small" style="margin-top:8px">Box: ${words(v.bl)} × ${words(v.bw)} × ${words(v.bh)}.<br>Width = ${dim(v.bw)} + ${dim(v.bh)} = ${dim(v.w)}. Length = 2 × (${dim(v.bl)} + ${dim(v.bw)}) + ${dim(Calc.JOINT)} = ${dim(v.l)}.<br>The sheet in sut is ${inSut(v.w)} × ${inSut(v.l)}. Paper = ${inSut(v.w)} × ${inSut(v.l)} × ${Calc.PLY} = ${nf(Calc.paperArea(v) * SUT * SUT)} square sut.${full ? `<br>Weight = ${inSut(v.w)} × ${inSut(v.l)} × (${v.g1} + ${Calc.WAVE} × ${v.g2} + ${v.g3}) ÷ ${nf(1550 * SUT * SUT)} = ${wt}.` : ''}</p>${v.bw > v.bl ? '<p class="warnline">Width is more than length. Please check the order.</p>' : ''}` : `<p class="small">${[v.bl, v.bw, v.bh].some(Number.isNaN) ? BADSIZE : 'Enter length, width and height to see the sheet size.'}</p>`; },
    save: (a, st) => { const v = FORMS.item.read(), E = [], whole = f => Number.isInteger(v[f]) && v[f] >= 0;
      if (!v.name) E.push({ f: 'name', m: 'Enter the item name.' }); else if ([...S.items.values()].some(i => i.id !== a.id && i.party === v.party && i.name.toLowerCase() === v.name.toLowerCase())) E.push({ f: 'name', m: 'This party already has an item with this name.' });
      for (const f of ['bl', 'bw', 'bh']) if (!(v[f] > 0 && v[f] < 100)) E.push({ f, m: Number.isNaN(v[f]) ? BADSIZE : v[f] >= 100 ? 'Too big. Check the number.' : 'Enter the size.' }); for (const f of ['g1', 'g2', 'g3']) if (!v[f]) E.push({ f, m: 'Choose GSM.' });
      if (!whole('s0')) E.push({ f: 's0', m: 'Enter a whole number.' }); if (!whole('b0')) E.push({ f: 'b0', m: 'Enter a whole number.' });
      if (!E.length && a.id) { const bad = short(Calc.book({ ...v, id: a.id }, orders(), days())); if (bad) E.push({ f: bad.s1 < 0 ? 's0' : 'b0', m: `This does not fit the entry of ${nice(bad.date)}.` }); }
      if (fail(E)) { $('#warn').innerHTML = ''; st.ok = ''; return; }
      const odd = [['bl', 'Length'], ['bw', 'Width'], ['bh', 'Height']].filter(([f]) => (v[f] < 3 || v[f] >= 40) && !untouched(f)), key = JSON.stringify([v.bl, v.bw, v.bh]);
      if (odd.length && st.ok !== key) { $('#warn').innerHTML = odd.map(([f, l]) => `<p>${l} is ${words(v[f])}. Is this right?</p>`).join('') + '<p><b>If the numbers are right, press Save anyway.</b></p>'; $('#save').textContent = 'Save anyway'; st.ok = key; $('#warn').scrollIntoView({ block: 'nearest' }); return; }
      return put('items', a.id || uid(), v); } },
  order: { html: a => { const o = S.orders.get(a.id) || { item: a.item, date: route() === 'entry' ? ui.day : today() }, list = parties().map(p => { const L = items(p.id); return L.length ? `<optgroup label="${esc(p.name)}">${L.map(i => opt(i.id, i.name, o.item)).join('')}</optgroup>` : ''; }).join(''), used = a.id && findOrder(a.id)?.t.rows.length;
      return `<h2 id="dt">${a.id ? 'Change order' : 'Register an order'}</h2>${a.id ? `<p class="sub">${esc(S.items.get(o.item)?.name)}, ${esc(pname(S.items.get(o.item)?.party))}</p>` : field('item', 'Item', 'आइटम', '', '', { opts: '<option value="">Choose an item</option>' + list })}${field('qty', 'Boxes ordered', 'ज़रूरी बॉक्स', o.qty)}${field('date', 'Order date', 'तारीख', o.date, '', { type: 'date' })}<div id="live"></div>${actions(a.id ? 'Save order' : 'Register order', a.id && !used ? 'Delete' : '')}`; },
    live: a => { const id = S.orders.get(a.id)?.item || raw('item'), it = S.items.get(id), qty = num('qty'); if (!it || !(qty > 0)) return '<p class="small">Choose the item and quantity to see the sheets needed.</p>'; const L = limits().waste, need = Math.ceil(qty * (1 + L / 100) - 1e-9), w = Calc.sheetWeight(it);
      return nums([['Ideal sheets', nf(qty)], [`Sheets with ${L}% wastage`, nf(need)], ['Paper needed', kg(need * w / 1000)]]) + `<p class="small" style="margin-top:8px">Sheet ${dim(it.w)} × ${dim(it.l)} ${UNIT}, ${nf(w, 1)} g. Stock already in hand is not taken off here.</p>`; },
    save: a => { const old = S.orders.get(a.id), item = old?.item || raw('item'), qty = num('qty'), date = raw('date'), E = [], first = a.id && findOrder(a.id)?.t.rows[0]?.date;
      if (!S.items.has(item)) E.push({ f: 'item', m: 'Choose an item.' }); if (!(Number.isInteger(qty) && qty > 0)) E.push({ f: 'qty', m: 'Enter the number of boxes.' }); if (!date || date > today()) E.push({ f: 'date', m: 'Choose a date up to today.' }); else if (first && date > first) E.push({ f: 'date', m: `Work started on ${nice(first)}. Choose that day or earlier.` });
      if (fail(E)) return; return put('orders', a.id || uid(), { item, qty, date }); },
    del: a => drop('orders', a.id) },
  entry: { html: a => { const x = findOrder(a.id), v = day(ui.day).e?.[a.id] || {}, s = at(x, ui.day), now = f => `<button type="button" class="now" data-do="now" data-for="${f}">Now</button>`;
      return `<h2 id="dt">${esc(x.it.name)}</h2><p class="sub">${esc(pname(x.it.party))}, order of ${nf(x.o.qty)} boxes. ${nice(ui.day)}.</p>
      <div class="zone tight"><p class="small"><b>Opening, from the last closing</b></p>${nums([['Sheets', nf(s.s0)], ['In process', nf(s.w0)], ['Boxes', nf(s.b0)], ['Boxes to make', nf(Math.max(0, s.m0))], ['Boxes to send', nf(Math.max(0, s.p0))]])}${s.freeS || s.freeB ? `<p class="small" style="margin-top:6px">Free stock of this item: ${stockWords(s.freeS, s.freeB)}. It is used by itself if this order runs short.</p>` : ''}</div>
      <div class="g2">${field('t1', 'Start time', 'शुरू', v.t1, '', { type: 'time' })}${field('t2', 'Finish time', 'खत्म', v.t2, '', { type: 'time' })}</div><div class="g2 nows">${now('t1')}${now('t2')}</div>
      <div class="g2">${field('made', 'Sheets made', 'शीट बनी', v.made)}${field('wt', 'Weight of one sheet (g)', 'शीट का वज़न', v.wt, '', { dec: 1 })}</div><p class="small" style="margin-top:-8px">Weigh 5 full sheets before cutting and enter the average.</p>
      <div class="g2">${field('used', 'Sheets used', 'शीट लगी', v.used)}${field('boxes', 'Boxes made', 'बॉक्स बने', v.boxes)}</div>
      ${field('wip', 'Still in process at day end', 'अधूरी शीट', v.wip, 'Sheets used but not yet a finished box. Leave blank if none.')}${field('out', 'Boxes dispatched', 'बॉक्स भेजे', v.out)}<div id="live"></div><div id="warn" role="alert"></div>${actions('Save entry / सेव करें', day(ui.day).e?.[a.id] ? 'Delete' : '')}`; },
    read: () => ({ ...Object.fromEntries(Calc.FIELDS.map(f => [f, num(f)])), t1: raw('t1').slice(0, 5), t2: raw('t2').slice(0, 5) }),
    live: a => { const v = FORMS.entry.read(), ok = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' || Number.isFinite(x) ? x : null])), it = S.items.get(S.orders.get(a.id).item), was = day(ui.day), D = [...days().filter(d => d.date !== ui.day), { ...was, date: ui.day, e: { ...was.e, [a.id]: ok }, c: null }];
      const bk = Calc.book(it, orders(), D), r = bk.orders.get(a.id).rows.find(x => x.date === ui.day), L = limits().waste;
      return `<p class="small"><b>Worked out by the register</b></p>` + nums([['Ideal sheets', nf(r.expd)], [r.expd ? `Waste (${Calc.pct(r.waste, r.expd).toFixed(1)}%)` : 'Waste sheets', r.cons ? nf(r.waste) : '–', r.cons && (r.waste < 0 || Calc.split(r.expd, r.cons, L).extra > 0.5) ? 'loss' : ''], ['Weight difference', ok.wt ? sign(ok.wt - bk.calc, 1) + ' g' : '–'], ['Closing sheets', nf(r.s1), r.s1 < 0 ? 'loss' : ''], ['Closing boxes', nf(r.b1), r.b1 < 0 ? 'loss' : ''], ['Boxes to make', nf(Math.max(0, r.make1))], ['Boxes to send', nf(Math.max(0, r.send1))], ...(r.mins ? [['Time worked', hm(r.mins)]] : [])]); },
    save: (a, st) => { const it = S.items.get(S.orders.get(a.id).item), v = FORMS.entry.read(), c = Calc.check(it, orders(), days(), ui.day, a.id, v, limits());
      if (ui.day > today()) c.errors.push({ f: 'made', m: 'This date is in the future.' });
      c.errors.forEach(e => (e.m = e.m.replace(/\d{4}-\d\d-\d\d/g, nice)));
      if (fail(c.errors)) { $('#warn').innerHTML = ''; st.ok = ''; return; }
      const key = JSON.stringify(v); if (c.warns.length && st.ok !== key) { $('#warn').innerHTML = c.warns.map(w => `<p>${esc(w)}</p>`).join('') + '<p><b>If the numbers are right, press Save anyway.</b></p>'; $('#save').textContent = 'Save anyway'; st.ok = key; $('#warn').scrollIntoView({ block: 'nearest' }); return; }
      const K = [...Calc.FIELDS, 't1', 't2'], old = day(ui.day).e?.[a.id], same = old && K.every(f => (old[f] ?? (f[0] === 't' ? '' : null)) === v[f]); if (same) return Promise.resolve();
      return put('days', ui.day, { e: { [a.id]: { ...v, h: old ? [...(old.h || []).slice(-9), { at: new Date().toISOString(), ...Object.fromEntries(K.map(f => [f, old[f] ?? null])) }] : [] } } }); },
    del: a => { const D = days().map(d => d.date === ui.day ? { ...d, e: { ...d.e, [a.id]: null } } : d), bk = Calc.book(S.items.get(S.orders.get(a.id).item), orders(), D), bad = short(bk); if (bad) { toast(`Cannot delete. It would not fit the entry of ${nice(bad.date)}.`); return; } return put('days', ui.day, { e: { [a.id]: null } }); } },
  raddi: { html: () => `<h2 id="dt">Raddi on ${nice(ui.day)}</h2>${field('raddi', 'Total raddi (kg)', 'कुल रद्दी', day(ui.day).raddi, 'One weight for the whole factory, all parties together: cutting, printing, folding and gluing.', { dec: 1 })}${actions('Save raddi', typeof day(ui.day).raddi === 'number' ? 'Delete' : '')}`,
    del: () => put('days', ui.day, { raddi: null }),
    save: () => { const v = num('raddi'); if (fail(v >= 0 && v !== null ? [] : [{ f: 'raddi', m: 'Enter kg. Type 0 if there was none.' }])) return; return put('days', ui.day, { raddi: v }); } },
  expense: { html: a => { const x = day(ui.day).x?.[a.id] || {}; return `<h2 id="dt">Expense on ${nice(ui.day)}</h2>${field('cat', 'Category', 'किस पर', '', '', { opts: CATS.map(c => opt(c, c, x.cat)).join('') })}${field('amt', 'Amount (₹)', 'रकम', x.amt, '', { dec: 1 })}${field('note', 'Note, if needed', 'नोट', x.note, '', { text: 1 })}${actions('Save expense', a.id ? 'Delete' : '')}`; },
    save: a => { const amt = num('amt'); if (fail(amt > 0 ? [] : [{ f: 'amt', m: 'Enter the amount in rupees.' }])) return; return put('days', ui.day, { x: { [a.id || uid()]: { cat: raw('cat'), amt, note: raw('note') } } }); },
    del: a => put('days', ui.day, { x: { [a.id]: null } }) },
  count: { html: a => { const it = S.items.get(a.id), c = day(ui.day).c?.[a.id]; return `<h2 id="dt">Count stock</h2><p class="sub">${esc(it.name)}, at the end of ${nice(ui.day)}. Count after all entries of the day are in.</p><div id="live"></div><div class="g2">${field('cs', 'Sheets counted', 'शीट गिनी', c?.s)}${field('cb', 'Boxes counted', 'बॉक्स गिने', c?.b)}</div>${actions('Save count', c ? 'Delete' : '')}`; },
    live: a => { const it = S.items.get(a.id), D = days().filter(d => d.date <= ui.day).map(d => d.date === ui.day ? { ...d, c: null } : d), L = Calc.book(it, orders(), D), s = num('cs'), b = num('cb'); return nums([['Sheets in register', nf(L.s)], ['Boxes in register', nf(L.b)], ['Sheet difference', Number.isFinite(s) && s !== null ? sign(s - L.s, 0) || '0' : '–', s !== null && s < L.s ? 'loss' : ''], ['Box difference', Number.isFinite(b) && b !== null ? sign(b - L.b, 0) || '0' : '–', b !== null && b < L.b ? 'loss' : '']]); },
    save: a => { const s = num('cs'), b = num('cb'), E = []; if (day(ui.day).closed) E.push({ f: 'cs', m: `${nice(ui.day)} is closed. Reopen it first.` }); if (!(Number.isInteger(s) && s >= 0)) E.push({ f: 'cs', m: 'Enter the sheets counted.' }); if (!(Number.isInteger(b) && b >= 0)) E.push({ f: 'cb', m: 'Enter the boxes counted.' });
      if (!E.length) { const bad = short(Calc.book(S.items.get(a.id), orders(), [...days().filter(d => d.date !== ui.day), { ...day(ui.day), date: ui.day, c: { [a.id]: { s, b } } }]), ui.day); if (bad) E.push({ f: bad.s1 < 0 ? 'cs' : 'cb', m: `Later entries on ${nice(bad.date)} need more stock than this.` }); }
      if (fail(E)) return; return put('days', ui.day, { c: { [a.id]: { s, b } } }); },
    del: a => { const D = days().map(d => d.date === ui.day ? { ...d, c: { ...d.c, [a.id]: null } } : d), bad = short(Calc.book(S.items.get(a.id), orders(), D)); if (bad) { toast(`Cannot delete. It would not fit the entry of ${nice(bad.date)}.`); return; } return put('days', ui.day, { c: { [a.id]: null } }); } },
  limits: { html: () => { const L = limits(); return `<h2 id="dt">Normal wastage and limits</h2>${field('waste', 'Normal wastage in printing, folding and gluing (%)', '', L.waste, 'Extra sheets for every 100 boxes. Also added to sheets still to make.', { dec: 1 })}${field('wt', 'Weight away from sheet weight (%)', '', L.wt, '', { dec: 1 })}${field('over', 'Boxes over the order (%)', '', L.over, '', { dec: 1 })}${actions('Save limits')}`; },
    save: () => { const v = { wt: num('wt'), waste: num('waste'), over: num('over') }; if (fail(Object.keys(v).filter(f => !(v[f] >= 0 && v[f] !== null)).map(f => ({ f, m: 'Enter a percentage.' })))) return; return put('settings', 'limits', v); } },
  changes: { html: () => { loadChanges(); return `<h2 id="dt">Changes</h2><p class="hint small">Latest first.</p><div id="live"></div><div class="act"><button type="button" class="main" data-do="cancel">Close</button></div>`; }, live: changeHtml, save: () => {} },
  person: { html: () => `<h2 id="dt">Add a person</h2>${field('who', 'Name', 'नाम', '', '', { text: 1 })}${field('role', 'What they can do', '', '', '', { opts: opt('entry', 'Factory person: daily entry and orders only') + opt('owner', 'Owner: sees and changes everything') })}${field('pass', 'Password', 'पासवर्ड', '', PASSNOTE, { text: 1 })}${actions('Add person')}`,
    save: () => { const name = raw('who'), pass = raw('pass'); if (fail([...(name ? [] : [{ f: 'who', m: 'Enter a name.' }]), ...passwordOk(pass, raw('role'))])) return; return Store.people.add(name, raw('role'), pass).then(loadPeople); } },
  password: { html: a => `<h2 id="dt">New password for ${esc(people.find(p => p.name === a.id)?.label)}</h2>${field('pass', 'New password', 'नया पासवर्ड', '', PASSNOTE, { text: 1 })}${actions('Save password')}`,
    save: a => { const pass = raw('pass'); if (fail(passwordOk(pass, people.find(p => p.name === a.id)?.role))) return; return Store.people.password(a.id, pass); } },
  bring: { html: () => `<h2 id="dt">Bring in a copy</h2><p>Choose a copy file (.json). Anything in the file replaces the same party, item, order or day here. The rest stays.</p><div class="f" data-f="file"><label for="f-file">Copy file</label><input id="f-file" type="file" accept=".json,application/json"><p class="e" role="alert"></p></div>${actions('Bring in')}`,
    save: () => { const f = $('#f-file').files[0]; if (fail(f ? [] : [{ f: 'file', m: 'Choose the file.' }])) return; return bringIn(f); } }
};
const PASSNOTE = 'Tell it to the person yourself. It cannot be seen again later.';
const passwordOk = (p, role) => { const n = role === 'owner' ? 10 : 6; return p.length >= n ? [] : [{ f: 'pass', m: `Use at least ${n} letters or numbers.` }]; };
async function bringIn(file) {
  let d; try { d = JSON.parse(await file.text()).register; } catch { /* handled below */ }
  const L = d && typeof d === 'object' ? COLS.flatMap(c => Object.entries(d[c] || {}).map(([id, v]) => [c + '/' + id, v])) : [];
  if (!L.length) { fail([{ f: 'file', m: 'This is not a copy of the register.' }]); throw { code: 'bad_file' }; }
  const b = $('#save'), old = b.textContent;
  try { for (const [i, [key, v]] of L.entries()) { b.textContent = `Bringing in ${i + 1} of ${L.length}`; await Store.doc(key).set(v); } } finally { b.textContent = old; }
}
function openForm(kind, args, vals) {
  dlg = { kind, args, st: {} }; const el = $('#dlg'); el.innerHTML = `<form novalidate>${FORMS[kind].html(args)}</form>`;
  if (vals) for (const [k, v] of Object.entries(vals)) { const f = document.getElementById(k); if (f) f.value = v; }
  liveNow(); if (!el.open) el.showModal(); (el.querySelector('.f input,.f select'))?.focus();
}
function liveNow() { const L = $('#live'); if (L && FORMS[dlg?.kind]?.live) L.innerHTML = FORMS[dlg.kind].live(dlg.args); }
function closeForm() { dlg = null; $('#dlg').close(); $('#dlg').innerHTML = ''; draw(true); }
async function run(fn, done) {
  let job; try { job = fn(); if (!job) return; } catch (e) { console.error(e); toast('Something went wrong. Nothing was saved.'); return; }
  const b = $('#save'); if (b) b.disabled = true;
  try { await job; closeForm(); toast(done); } catch (e) { if (b) b.disabled = false; toast(why(e)); }
}

/* ---------- copy and download ---------- */
function summary() {
  const d = day(ui.day), L = [`Production, ${nice(ui.day)}`], T = [];
  for (const x of allOrders().filter(x => Calc.runningOn(x.t, ui.day))) { const a = at(x, ui.day), r = a.r; if (r) T.push(r);
    L.push(`${x.it.name} (${pname(x.it.party)}), order ${nf(x.o.qty)}: ${r ? `sheets made ${nf(r.made)}, used ${nf(r.used)}, boxes ${nf(r.boxes)}, waste ${nf(r.waste)}, sent ${nf(r.out)}.${r.t1 ? ` ${clock(r.t1)} to ${clock(r.t2)}.` : ''}` : 'no work today.'} Closing: ${nf(a.s1)} sheets, ${a.w1 ? nf(a.w1) + ' in process, ' : ''}${nf(a.b1)} boxes. To make ${nf(Math.max(0, a.m1))}, to send ${nf(Math.max(0, a.p1))}.`); }
  const t = Calc.total(T), W = limits().waste; L.push(`Ideal: ${nf(t.expd)} sheets, ${kg(t.expKg)}. Allowed with ${W}% wastage: ${nf(t.expd * (1 + W / 100))} sheets. Actual: ${nf(t.cons)} sheets, ${kg(t.usedKg)}.`, `Waste: ${nf(t.waste)} sheets (${t.wastePct.toFixed(1)}%). Paper loss: ${kg(t.lossKg)}.`, `Total wastage (raddi): ${typeof d.raddi === 'number' ? kg(d.raddi) : 'not entered'}. Expenses: ₹${nf(live(d.x).reduce((a, [, x]) => a + x.amt, 0))}.`);
  return L.join('\n');
}
async function copy() { try { await navigator.clipboard.writeText(summary()); toast('Copied. Paste it in WhatsApp.'); } catch { toast('Copying is blocked in this browser.'); } }
function csv() {
  const [a, z] = span(), q = v => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }, r2 = v => Math.round(v * 100) / 100;
  const one = route() === 'orders' && ui.order, W = limits().waste, R = [], H = ['Date', 'Party', 'Item', 'Order boxes', 'Order date', 'Box size (inch.sut)', 'Sheet size (inch.sut)', 'Top GSM', 'Middle GSM', 'Bottom GSM', 'Start', 'Finish', 'Minutes', 'Opening sheets', 'Sheets made', 'Sheets from free stock', 'Sheets used', 'Closing sheets', 'Opening in process', 'Closing in process', 'Opening boxes', 'Boxes made', 'Boxes from free stock', 'Boxes sent', 'Closing boxes', 'Opening boxes to make', 'Closing boxes to make', 'Opening boxes to send', 'Closing boxes to send', 'Ideal sheets', 'Allowed sheets', 'Actual sheets', 'Waste sheets', 'Waste %', 'Sheet weight g', 'Weight entered g', 'Weight used g', 'Ideal paper kg', 'Actual paper kg', 'Paper loss kg'];
  const list = one ? [findOrder(ui.order)].filter(Boolean) : allOrders(route() === 'parties' ? items(ui.party, true) : undefined);
  for (const { it, t, o } of list) for (const r of t.rows) if (one || (r.date >= a && r.date <= z)) R.push([r.date, pname(it.party), it.name, o.qty, o.date, it.bl ? [it.bl, it.bw, it.bh].map(dim).join(' x ') : '', [it.w, it.l].map(dim).join(' x '), ...Calc.layers(it).map(x => x ?? ''), r.t1, r.t2, r.t1 ? r.mins : '', r.s0, r.made, r.fs, r.used, r.s1, r.wip0, r.wip1, r.b0, r.boxes, r.fb, r.out, r.b1, ...[r.make0, r.make1, r.send0, r.send1].map(v => Math.max(0, v)), r.expd, r2(r.expd * (1 + W / 100)), r.cons, r.waste, r2(Calc.pct(r.waste, r.expd)), r2(Calc.sheetWeight(it)), r.wt ?? '', r2(r.aw), r2(r.expKg), r2(r.usedKg), r2(r.usedKg - r.expKg)]);
  if (!R.length) { toast('No entries in this period.'); return; }
  R.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)); let text = '\ufeff' + [H, ...R].map(x => x.map(q).join(',')).join('\r\n');
  if (route() === 'factory') text += '\r\n\r\n' + [['Date', 'Raddi kg', 'Expense', 'Amount', 'Note'], ...days().filter(d => d.date >= a && d.date <= z).sort((x, y) => (x.date < y.date ? -1 : 1)).flatMap(d => { const X = live(d.x); return X.length ? X.map(([, x], i) => [d.date, i ? '' : d.raddi ?? '', x.cat, x.amt, x.note || '']) : [[d.date, d.raddi ?? '', '', '', '']]; })].map(x => x.map(q).join(',')).join('\r\n');
  Store.download(`register-${today()}${sample ? '-sample' : ''}.csv`, text);
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-do]'); if (!b) return; const k = b.dataset.do, id = b.dataset.id;
  if (k === 'cancel') closeForm();
  else if (k === 'del') { if (b.dataset.sure) run(() => FORMS[dlg.kind].del(dlg.args), 'Deleted'); else { b.dataset.sure = 1; b.textContent = 'Tap again to delete'; } }
  else if (k === 'erase') { if (b.dataset.sure) FORMS[b.dataset.kind].del({ id })?.then(() => toast('Deleted'), x => toast(why(x))); else { b.dataset.sure = 1; b.textContent = 'Tap again to delete / फिर दबाएं'; } }
  else if (k === 'morechanges') { changeMax += 20; liveNow(); }
  else if (k === 'goday') { ui.day = b.dataset.day; location.hash = 'entry'; }
  else if (k === 'sample') startSample(); else if (k === 'endsample') endSample();
  else if (k === 'prev' || k === 'next') { ui.day = shift(ui.day, k === 'prev' ? -1 : 1); draw(true); }
  else if (k === 'open') { ui.order = id; if (location.hash === '#orders') { draw(true); scrollTo(0, 0); } else location.hash = 'orders'; }
  else if (k === 'back') { ui.order = ''; draw(true); } else if (k === 'olist') { ui.olist = id; draw(true); }
  else if (k === 'now') { const f = $('#f-' + b.dataset.for), t = new Date(); f.value = `${pad(t.getHours())}:${pad(t.getMinutes())}`; f.dispatchEvent(new Event('input', { bubbles: true })); }
  else if (k === 'finish') { const x = findOrder(id); if (x.t.wip > 0) toast(`${nf(x.t.wip)} sheets are still in process. Finish them in the daily entry first.`); else if (b.dataset.sure) put('orders', id, { done: today() }).then(() => toast('Order marked complete.'), y => toast(why(y))); else { b.dataset.sure = 1; b.textContent = 'Tap again to mark complete'; } }
  else if (k === 'unfinish') put('orders', id, { done: null }).then(() => toast('Order opened again.'), y => toast(why(y)));
  else if (k === 'stockof') { ui.party = id; location.hash = 'parties'; scrollTo(0, 0); }
  else if (k === 'pick') { ui.party = id; draw(true); } else if (k === 'copy') copy(); else if (k === 'csv') csv();
  else if (k === 'close') put('days', ui.day, { closed: new Date().toISOString() }).then(() => toast('Day closed.'), x => toast(why(x)));
  else if (k === 'reopen') { if (b.dataset.sure) put('days', ui.day, { closed: null }).then(() => toast('Day reopened.'), x => toast(why(x))); else { b.dataset.sure = 1; b.textContent = 'Tap again to reopen'; } }
  else if (k === 'signout') Store.logout();
  else if (k === 'keep') Store.download(`register-copy-${today()}.json`, JSON.stringify({ saved: new Date().toISOString(), register: Store.everything() }, null, 1), 'application/json');
  else if (k === 'unperson') { if (b.dataset.sure) Store.people.remove(id).then(() => { toast('Login removed.'); loadPeople(); }, x => toast(why(x))); else { b.dataset.sure = 1; b.textContent = 'Tap again to remove'; } }
  else if (FORMS[k]) openForm(k, { id, party: b.dataset.party, item: b.dataset.item });
});
$('#dlg').addEventListener('submit', e => { e.preventDefault(); const { kind, args, st } = dlg; run(() => FORMS[kind].save(args, st), 'Saved'); });
$('#view').addEventListener('input', e => { const f = e.target.closest('#gate .f.bad'); if (f) { f.classList.remove('bad'); f.querySelector('.e').textContent = ''; } });
$('#dlg').addEventListener('input', e => { liveNow(); const f = e.target.closest('.f.bad'); if (f) { f.classList.remove('bad'); f.querySelector('.e').textContent = ''; } if (dlg?.st.ok) { dlg.st.ok = ''; $('#warn').innerHTML = ''; $('#save').textContent = dlg.kind === 'entry' ? 'Save entry / सेव करें' : 'Save item'; } });
$('#dlg').addEventListener('cancel', e => { e.preventDefault(); closeForm(); });
document.addEventListener('change', e => {
  const t = e.target; if (t.id === 'day' && t.value) { ui.day = t.value > today() ? today() : t.value; draw(true); }
  else if (t.id === 'range') { ui.range = t.value; draw(true); $('#range')?.focus(); } else if ((t.id === 'from' || t.id === 'to') && t.value) { ui[t.id] = t.value; if (ui.from > ui.to) ui[t.id === 'from' ? 'to' : 'from'] = t.value; draw(true); }
});
document.addEventListener('focusout', () => { if (pending) setTimeout(() => draw(), 0); });
for (const ev of ['pointerover', 'focusin']) document.addEventListener(ev, e => { const b = e.target.closest?.('[data-tip]'); if (b) $('#tip').textContent = b.dataset.tip; });
document.querySelector('nav').addEventListener('click', e => { if (e.target.closest('a')?.hash === '#orders' && ui.order) { ui.order = ''; if (location.hash === '#orders') draw(true); } });
addEventListener('hashchange', () => { draw(true); scrollTo(0, 0); });

/* ---------- signing in ---------- */
function gate(first, message = '') {
  document.body.dataset.role = 'none'; $('#state').textContent = '';
  $('#view').innerHTML = `<form id="gate" novalidate><h2>${first ? 'Create the owner login' : 'Sign in / साइन इन'}</h2>${first ? '<p>This is a new register. The first login becomes the owner and can add other people.</p>' : ''}
    <div class="f" data-f="gname"><label for="f-gname">Name <span lang="hi">नाम</span></label><input id="f-gname" type="text" maxlength="40" autocomplete="username" autocapitalize="none"><p class="e" role="alert"></p></div>
    <div class="f" data-f="gpass"><label for="f-gpass">Password <span lang="hi">पासवर्ड</span></label><input id="f-gpass" type="password" autocomplete="${first ? 'new-password' : 'current-password'}">${first ? '<p class="hint">At least 10 letters or numbers.</p>' : ''}<p class="e" role="alert"></p></div>
    <label class="tick"><input type="checkbox" id="see"> Show password</label><p class="warnline" role="alert" id="gmsg">${esc(message)}</p><button class="main">${first ? 'Create login' : 'Sign in'}</button></form>`;
  $('#see').onchange = e => { $('#f-gpass').type = e.target.checked ? 'text' : 'password'; };
  $('#gate').onsubmit = async e => {
    e.preventDefault(); const name = raw('gname'), pass = $('#f-gpass').value, b = $('#gate button'), old = b.textContent; $('#gmsg').textContent = '';
    if (fail([...(name ? [] : [{ f: 'gname', m: 'Enter your name.' }]), ...(!pass ? [{ f: 'gpass', m: 'Enter the password.' }] : first && pass.length < 10 ? [{ f: 'gpass', m: 'Use at least 10 letters or numbers.' }] : [])])) return;
    b.disabled = true; b.textContent = 'Please wait…';
    try { await (first ? Store.first(name, pass) : Store.login(name, pass)); connect(); } catch (x) { b.disabled = false; b.textContent = old; $('#gmsg').textContent = x?.code === 'offline' ? 'No internet. Try again.' : why(x).replace('Not saved. ', ''); }
  };
}
Store.me().then(d => d.user ? connect() : gate(d.first), () => { $('#view').innerHTML = '<div class="empty"><h2>The register cannot be reached</h2><p>Check the internet connection, then load the page again.</p></div>'; });
}
