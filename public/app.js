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
const bi = (en, hi) => `${en} / <span lang="hi">${hi}</span>`;
const CATS = ['Paper', 'Gum and starch', 'Electricity', 'Labour', 'Transport', 'Repair', 'Other'];
const DATA = ['parties', 'items', 'orders', 'days', 'settings', 'plans'], COLS = [...DATA, 'asks'];

/* ---------- state ---------- */
const empty = () => Object.fromEntries(COLS.map(c => [c, new Map()]));
let S = empty(), saved = S, sample = false, mode = 'connecting', db = null, note = '';
const ui = { day: workday(), party: '', order: '', olist: 'open', show: '', open: new Set(), range: '7', plan: workday(), ticks: null, from: shift(today(), -6), to: today() };
let dlg = null, pending = false, seen = 0; /* seen: how far the page on the screen had read, sent with an approval */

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
const allOrders = (list = items('', true)) => list.flatMap(it => { const bk = bookOf(it), need = Calc.needs(bk); return [...bk.orders.values()].map(t => ({ it, bk, t, o: t.o, need: need.get(t.o.id), done: Calc.finished(t) })); });
const findOrder = id => { const o = S.orders.get(id), it = o && S.items.get(o.item); return it ? allOrders([it]).find(x => x.o.id === id) : null; };
/* Upcoming: its date is still to come, so it is not counted yet. Pending: nothing made yet. In progress: work has started. Yet to be dispatched: nothing left to make. */
const PENDING = 'Pending', PROGRESS = 'In progress', READY = 'Yet to be dispatched', DONE = 'Complete', UPCOMING = 'Upcoming', HINDI = { [UPCOMING]: 'आगे का', [PENDING]: 'बाकी', [PROGRESS]: 'चालू', [READY]: 'भेजना बाकी', [DONE]: 'पूरा' };
const begun = t => t.boxes > 0 || t.fs > 0 || t.fb > 0 || t.out > 0 || t.rows.some(r => r.made > 0);
const soon = x => Calc.upcoming(x.t, today()), isOpen = x => !x.done && !soon(x);
const status = x => x.done ? DONE : soon(x) ? UPCOMING : !begun(x.t) ? PENDING : x.need.toMake === 0 ? READY : PROGRESS;
const pill = x => `<span class="pill ${x.done ? 'done' : ''}">${status(x)} <span lang="hi">${HINDI[status(x)]}</span></span>`;
const lateBy = x => x.o.due && !x.done && x.o.due < today() ? Math.round((new Date(today()) - new Date(x.o.due)) / 86400e3) : 0;
const dueText = x => !x.o.due ? (x.done ? '' : 'No delivery date') : `Delivery ${nice(x.o.due)}${lateBy(x) ? ` <span class="warnline">Late by ${plural(lateBy(x), 'day')}</span>` : ''}`;
/* Late orders come first, then work that has started, then the earliest delivery */
const inOrder = L => { const k = x => [lateBy(x) ? 0 : 1, [PROGRESS, READY, PENDING, UPCOMING, DONE].indexOf(status(x)), x.o.due || '9999', x.o.date, x.it.name]; return L.map(x => [k(x), x]).sort(([a], [b]) => { for (let i = 0; i < 5; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; }).map(([, x]) => x); };

/* ---------- saving ---------- */
const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };
const queue = new Map();
function put(col, id, patch) {
  if (sample) { S[col].set(id, { ...merge(S[col].get(id) || {}, patch), id }); draw(); return Promise.resolve(); }
  if (!db || mode !== 'ready') return Promise.reject({ code: 'offline' });
  const key = col + '/' + id;
  const job = (queue.get(key) || Promise.resolve()).catch(() => {}).then(() => {
    const ref = db.doc(key); return col === 'days' || col === 'plans' || saved[col].has(id) ? ref.update(patch) /* a day may already be started on another phone: always add to it */ : ref.set(patch);
  });
  queue.set(key, job); return job;
}
function drop(col, id) {
  if (sample) { S[col].delete(id); draw(); return Promise.resolve(); }
  if (!db || mode !== 'ready') return Promise.reject({ code: 'offline' });
  return db.doc(col + '/' + id).delete();
}
const WHY = { offline: 'Not saved. Check the internet connection and try again.', not_allowed: 'Your login cannot change this. Ask the owner.', too_big: 'Too much for one day. Nothing was saved.', busy: 'Someone else is saving the same day. Try again.', name_taken: 'This name already has a login.', own_login: 'You cannot remove your own login.',
  wrong_login: 'The name or password is wrong.', wait: 'Too many wrong tries. Wait 15 minutes and try again.', bad_name: 'Enter a name.',
  no_old: 'There is not enough old stock now. Someone may have used it. Look again. / इतना पुराना स्टॉक नहीं है। फिर से देखें।', day_closed: 'This day is closed. Ask the owner to open it. / यह दिन बंद है। मालिक से खुलवाएं।', needs_owner: 'This needs the owner\'s approval. Load the page again. / इसके लिए मालिक की मंज़ूरी चाहिए।', old_page: 'The register was updated. Load this page again, then save. / पेज फिर से खोलें।',
  gone: 'This entry is already deleted. Close the request. / यह एंट्री पहले ही हट चुकी है।', no_fit: 'Not approved. The change does not fit a later day. / यह बाद के दिन से मेल नहीं खाता।',
  already: 'Already decided, or taken back. / इस पर फैसला हो चुका है।', stale: 'Something changed just now. Look again, then press Approve. / अभी कुछ बदला है। फिर से देखें।' };
WHY.bad_file = 'Choose another file.';
const why = e => WHY[e?.code] || 'Not saved. Something went wrong. Try again.';
const owner = () => Store.user?.role === 'owner';
let toastT;
function toast(m) { $('#toast').textContent = m; clearTimeout(toastT); toastT = setTimeout(() => ($('#toast').textContent = ''), 5000); }

/* ---------- today, older days and the owner's approval ---------- */
const isToday = d => d === today() || d === workday();
const direct = d => owner() || (isToday(d) && !day(d).closed); /* otherwise the numbers go to the owner. The server checks this too */
const SENT = 'Sent to the owner for approval. / मंज़ूरी के लिए भेजा।';
const send = (d, patch, why) => direct(d) ? put('days', d, patch) : Store.ask(d, patch, why).then(() => SENT);
const remove = (d, patch) => owner() ? put('days', d, patch) : Store.ask(d, patch, '').then(() => SENT);
const pick = (o, like) => Object.fromEntries(Object.keys(like).map(k => [k, like[k] && typeof like[k] === 'object' && o?.[k] && typeof o[k] === 'object' ? pick(o[k], like[k]) : o?.[k] ?? null]));
const asks = (state = 'wait') => [...S.asks.values()].filter(a => a.state === state && (owner() || a.who === Store.user?.name)).sort((a, b) => (a.at < b.at ? -1 : 1));
const askFor = (d, k, id, what) => { const a = S.asks.get(`${d}_${k}_${id}_${what}`); return a && a.state === 'wait' ? a : null; };
const askNote = (d, k, id) => [...S.asks.values()].filter(a => a.date === d && a.patch && (k === 'raddi' ? 'raddi' in a.patch : a.patch[k] && id in a.patch[k]) && a.state !== 'back').map(a => `<p class="small">${a.state === 'wait' ? `<span class="pill wait">${bi('Waiting for approval', 'मंज़ूरी बाकी है')}</span>` : a.state === 'yes' ? bi(`Approved by ${esc(a.by)}`, 'मंज़ूर') : `<b class="warnline">${bi(`Rejected by ${esc(a.by)}`, 'नामंज़ूर')}</b>`}</p>`).slice(-3).join('');

/* ---------- numbers typed but not saved, kept on this phone ---------- */
const DRAFTS = ['made', 'boxes', 'sent', 'old', 'raddi', 'expense'];
const draftKey = (kind, id = '') => `draft|${Store.user?.name}|${ui.day}|${kind}|${id || ''}`;
const draft = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } }, drop: k => { try { localStorage.removeItem(k); } catch { /* private window */ } },
  tidy: () => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('draft|') && k.split('|')[2] < shift(today(), -7)) localStorage.removeItem(k); } catch { /* private window */ } } };

async function connect() {
  draft.tidy(); mode = 'connecting'; db = Store; document.body.dataset.role = Store.user.role; draw(true); if (owner()) loadPeople();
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
  [['o1', 'i1', 16000, 9, 2], ['o2', 'i2', 6000, 11, -3], ['o3', 'i2', 8000, 4, 5], ['o4', 'i3', 26000, 10, -1], ['o5', 'i4', 5000, 6, 1], ['o6', 'i4', 3000, 1, 9], ['o7', 'i1', 4000, -6, 15]].forEach(([id, item, qty, k, due]) => S.orders.set(id, { id, item, qty, date: shift(today(), -k), due: shift(today(), due) }));
  const base = { i1: 2100, i2: 1500, i3: 3000, i4: 1100 }, heavy = { i1: 1.012, i2: 1.004, i3: 1.031, i4: 0.992 }, rate = { i1: 0.08, i2: 0.07, i3: 0.13, i4: 0.09 };
  for (let k = 11; k >= 0; k--) {
    const d = shift(today(), -k), e = {}; let scrap = 0;
    for (const o of orders()) {
      const it = S.items.get(o.item), z = o.id.charCodeAt(1), D = [...days(), { date: d, e }], bk = Calc.book(it, orders(), D), t = bk.orders.get(o.id);
      if (o.date > d || Calc.finished(t) || o.id === 'o6' || (k + z) % 5 === 0) continue;
      const pend = o.qty - t.out, left = pend - t.b, loss = 1 + 0.3 * rate[it.id] * (1 + 0.3 * Math.sin(k * 3.1 + z)), last = left <= base[it.id] * 1.15, plan = Math.round(base[it.id] * (1 + 0.12 * Math.sin(k * 2.3 + z)) / 10) * 10;
      const keep = Math.round((180 + 520 * Math.abs(Math.sin(k * 1.9 + z * 1.3))) / 10) * 10, used = last ? Math.max(0, Math.ceil(left * loss)) : plan, made = Math.max(0, Math.ceil((used + (last ? 15 : keep) - t.s) / 10) * 10);
      const cons = used, boxes = last ? left : Math.floor(cons / loss), out = last ? pend : Math.floor((t.b + boxes) * 0.85 / 50) * 50;
      const m1 = 9 * 60 + (z % 3) * 95 + (k % 4) * 10, m2 = m1 + Math.round(60 + used / 12), hh = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`, wt = made ? Math.round(Calc.sheetWeight(it) * heavy[it.id] * (1 + 0.006 * Math.sin(k))) : null;
      e[o.id] = { made, wt, boxes, bad: cons - boxes, out, t1: hh(m1), t2: hh(m2) }; scrap += (cons - boxes) * Calc.sheetWeight(it) / 1000;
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

/* ---------- daily entry: every running order opens with the last closing ---------- */
function at({ it, bk, t }, date) {
  const r = t.rows.find(x => x.date === date), P = t.rows.filter(x => x.date < date).at(-1), gone = t.end && t.end < date;
  const o = r ? [r.s0, r.b0, r.make0, r.send0] : P ? [gone ? 0 : P.s1, gone ? 0 : P.b1, P.make1, P.send1] : [0, 0, t.o.qty, t.o.qty], z = r ? [r.s1, r.b1, r.make1, r.send1] : o;
  return { r, qty: t.o.qty, s0: o[0], b0: o[1], m0: o[2], p0: o[3], s1: z[0], b1: z[1], m1: z[2], p1: z[3], old: Calc.oldStock(bk, date), left: t.end === date && (t.leftS || t.leftB) ? [t.leftS, t.leftB] : null };
}
const stockWords = (a, b) => [a ? plural(a, 'sheet') : '', b ? plural(b, 'box') : ''].filter(Boolean).join(' and ');
function flow(a) {
  const r = a.r, up = v => v > 0 ? '+' + nf(v) : '–', dn = v => v > 0 ? '−' + nf(v) : '–', left = v => nf(Math.max(0, v)), lost = (v, d) => (v || 0) + Math.max(0, -(d || 0));
  const L = [['Sheets', nf(a.s0), up(r ? r.made + r.fs : 0), dn(r ? lost(r.cons, r.ds) : 0), nf(a.s1)], ['Boxes', nf(a.b0), up(r ? r.boxes + r.fb : 0), dn(r ? lost(r.out, r.db) : 0), nf(a.b1)],
    [`Order of ${nf(a.qty)} boxes`], ['Boxes to make', left(a.m0), '', dn(r ? r.boxes + r.fb : 0), left(a.m1)], ['Boxes to send', left(a.p0), '', dn(r?.out), left(a.p1)]];
  const notes = [r && (r.fs || r.fb) ? `${stockWords(r.fs, r.fb)} added from old stock.` : '', r && (r.ds || r.db) ? `The stock count took off ${stockWords(-r.ds, -r.db)}.` : '', a.left ? `Order complete. ${stockWords(...a.left)} left over, moved to old stock.` : ''].filter(Boolean).join(' ');
  return `<table class="flow"><thead><tr><th></th><th>Opening</th><th>In</th><th>Out</th><th>Closing</th></tr></thead><tbody>${L.map(x => x.length === 1 ? `<tr class="grp"><td colspan="5">${x[0]}</td></tr>` : `<tr>${x.map((v, i) => `<td${i === 4 || i === 1 ? ' class="key-n"' : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>${notes ? `<p class="small">${notes}</p>` : ''}`;
}
const grams = v => nf(v) + ' g';
const facts = r => { const L = [r.waste ? `Spoiled ${plural(r.waste, 'sheet')}, ${grams(r.scrapKg * 1000)}.` : '', r.wt ? `Weight ${nf(r.wt)} g.` : '', r.t1 ? `${clock(r.t1)} to ${clock(r.t2)}, ${hm(r.mins)}.` : ''].filter(Boolean).join(' '); return L ? `<p class="small">${L}</p>` : ''; };
const past = h => `<details><summary>Changed ${h.length === 1 ? 'once' : h.length + ' times'}</summary><p class="small">${h.map(x => `Before ${esc(new Date(x.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}: ${[['made', 'made'], ['boxes', 'boxes'], ['bad', 'spoiled'], ['ob', 'old boxes'], ['os', 'old sheets'], ['used', 'used'], ['out', 'sent'], ['wt', 'weight']].filter(([k]) => typeof x[k] === 'number').map(([k, w]) => `${w} ${nf(x[k])}`).join(', ') || 'empty'}${x.t1 ? `, ${clock(x.t1)} to ${clock(x.t2)}` : ''}`).join('<br>')}</p></details>`;
/* Edit and Delete for something already saved. A factory person can edit today's numbers; older days and Delete go to the owner. The server checks it too. */
const DEL = () => owner() ? bi('Delete', 'हटाएं') : bi('Ask to delete', 'हटाने के लिए पूछें');
const tools2 = (kind, id, what) => `<div class="row"><button data-do="${kind}" data-id="${esc(id)}" aria-label="Edit ${esc(what)}">${bi('Edit', 'बदलें')}</button><button class="bad" data-do="erase" data-kind="${kind}" data-id="${esc(id)}" aria-label="Delete ${esc(what)}">${DEL()}</button></div>`;

/* The numbers of one order on one day. An entry saved before 30 Dec 2026 shows its waste as spoiled sheets. */
const entryOf = (x, date) => { const v = day(date).e?.[x.o.id]; if (!v) return {}; const r = x.t.rows.find(q => q.date === date); return typeof v.bad === 'number' || v.boxes == null || !r ? v : { ...v, bad: r.waste }; };
const PART = { made: ['Sheets made', 'शीट बनी', v => v.made], boxes: ['Boxes made', 'बॉक्स बने', v => v.boxes], sent: ['Boxes sent', 'बॉक्स भेजे', v => v.out] };
/* An entry whose numbers were all taken out again counts as no entry */
const filled = v => !!v && Object.entries(v).some(([k, y]) => k !== 'h' && y !== null && y !== undefined && y !== '');
const WHAT = { made: 'made', boxes: 'boxes', sent: 'out' };
/* Old stock that this order could use on a day. It is offered only while the order still needs boxes or sheets. */
function oldFor(x, date) {
  const k = Calc.oldStock(x.bk, date); if (x.done || x.o.date > date) return null;
  const b = x.need.toMake > 0 ? k.b : 0, s = x.need.short > 0 ? k.s : 0; return b || s ? { b, s } : null;
}
const stockHi = (s, b) => [s ? `${nf(s)} पुरानी शीट` : '', b ? `${nf(b)} पुराने बॉक्स` : ''].filter(Boolean).join(' और ');
const oldWords = (s, b) => [s ? `${nf(s)} old ${s === 1 ? 'sheet' : 'sheets'}` : '', b ? `${nf(b)} old ${b === 1 ? 'box' : 'boxes'}` : ''].filter(Boolean).join(' and ');
const USE = () => bi('Use old stock', 'पुराना स्टॉक लें');
function oldLine(x, date, locked) {
  const v = day(date).e?.[x.o.id] || {}, k = !locked && oldFor(x, date), id = esc(x.o.id);
  return (v.ob || v.os ? `<div class="oldline"><p>${bi(`<b>${oldWords(v.os, v.ob)}</b> used`, `${stockHi(v.os, v.ob)} लिए`)}</p>${locked ? '' : tools2('old', x.o.id, 'old stock')}</div>` : k ? `<div class="oldline"><p>${bi(`<b>${oldWords(k.s, k.b)}</b> available`, `${stockHi(k.s, k.b)} रखे हैं`)}</p><button data-do="old" data-id="${id}">${USE()}</button></div>` : '');
}
function entryCard(x, locked) {
  const id = x.o.id, a = at(x, ui.day), v = entryOf(x, ui.day), has = filled(day(ui.day).e?.[id]), work = status(x) !== PENDING || has, open = ui.open.has(id), typed = [...Object.keys(PART), 'old'].some(k => draft.get(draftKey(k, id)));
  const parts = `<div class="parts">${Object.entries(PART).map(([k, [en, hi, get]]) => { const n = get(v), wait = askFor(ui.day, 'e', id, WHAT[k]), un = draft.get(draftKey(k, id));
    return `<button data-do="${k}" data-id="${esc(id)}" ${locked ? 'disabled' : ''} class="${n == null ? '' : 'has'}"><b>${n == null ? '+' : nf(n)}</b>${en}<span lang="hi">${hi}</span>${un ? `<i>${bi('Not saved', 'सेव नहीं हुआ')}</i>` : wait ? `<i>${bi('Waiting', 'मंज़ूरी बाकी')}</i>` : k === 'boxes' && v.bad ? `<i>${nf(v.bad)} spoiled</i>` : ''}</button>`; }).join('')}</div>`;
  const line = x.done ? `Order of ${nf(x.o.qty)} boxes` : [`<b>${nf(Math.max(0, a.m1))}</b> to make`, `<b>${nf(a.b1)}</b> ready to send`, `<b>${nf(a.s1)}</b> sheets ready`].join(' · ');
  return `<div class="item ecard"><button class="head" data-do="peek" data-id="${esc(id)}" aria-expanded="${open}"><span><b>${esc(x.it.name)}</b> <span class="small">${esc(pname(x.it.party))}</span><br><span class="small">${line}</span></span><span class="tri" aria-hidden="true">${open ? '−' : '+'}</span></button>
    ${work || open || typed ? parts : ''}${oldLine(x, ui.day, locked)}${askNote(ui.day, 'e', id)}
    ${open ? `<p class="small">Order of ${nf(x.o.qty)} boxes, ${nice(x.o.date)}. ${dueText(x)}</p>${flow(a)}${a.r ? facts(a.r) : ''}${day(ui.day).e?.[id]?.h?.length ? past(day(ui.day).e[id].h) : ''}${has && !locked ? `<button class="bad" data-do="erase" data-kind="entry" data-id="${esc(id)}">${owner() ? bi('Delete this entry', 'यह एंट्री हटाएं') : bi('Ask to delete this entry', 'एंट्री हटाने के लिए पूछें')}</button>` : ''}` : ''}</div>`;
}
function viewEntry() {
  if (!owner() && !S.orders.size) return waitCard();
  if (!S.items.size) return S.parties.size ? viewSetup() : startCard();
  if (!S.orders.size) return `<div class="empty"><h2>Register an order to start</h2><p>Running orders show here every day with their opening already filled in.</p><button class="main" data-do="order">Register an order</button></div>`;
  const d = day(ui.day), run = inOrder(allOrders().filter(x => Calc.runningOn(x.t, ui.day))), counts = live(d.c).filter(([id]) => S.items.has(id)), ex = live(d.x), locked = !!d.closed && owner();
  const doneN = run.filter(x => filled(d.e?.[x.o.id])).length, cc = counts.map(([id]) => {
    const it = S.items.get(id), r = bookOf(it).rows.find(x => x.date === ui.day), say = (v, w) => v === 0 ? `${w} match` : `${nf(Math.abs(v))} ${w} ${v < 0 ? 'missing' : 'extra'}`;
    return `<div class="item row between"><p><b>Stock count: ${esc(it.name)}</b><br><span class="small">${say(r.ds, 'sheets')}, ${say(r.db, 'boxes')}</span></p>${d.closed || !owner() ? '' : tools2('count', id, 'stock count of ' + it.name)}</div>`;
  }).join('');
  const spend = ex.reduce((a, [, x]) => a + (x.amt || 0), 0), hasR = typeof d.raddi === 'number', R = run.map(x => x.t.rows.find(r => r.date === ui.day)).filter(Boolean), T = Calc.total(R);
  return `<div class="row between daybar"><div class="row"><button data-do="prev" aria-label="Day before">‹</button><label class="small">Date / तारीख<input type="date" id="day" value="${ui.day}" max="${today()}"></label><button data-do="next" aria-label="Day after" ${ui.day >= today() ? 'disabled' : ''}>›</button></div>
      <span class="pill ${d.closed ? 'done' : ''}">${d.closed ? bi('Day closed', 'दिन बंद') : bi('Day open', 'दिन खुला')}</span></div>
    ${owner() || direct(ui.day) ? '' : `<p class="note">${bi(d.closed ? 'This day is closed. Changes go to the owner for approval.' : 'This is an older day. Changes go to the owner for approval.', 'बदलाव मालिक की मंज़ूरी के बाद ही होगा।')}</p>`}
    <section style="margin-top:16px"><div class="row between"><h2>${nice(ui.day)}: ${run.length ? `${doneN} of ${plural(run.length, 'order')} entered` : 'no running orders'}</h2>${d.closed ? '' : '<button data-do="order">Register an order</button>'}</div>
      ${T.made || T.boxes || T.out ? `<p class="sub">${plural(T.made, 'sheet')} made, ${plural(T.boxes, 'box')} made, ${nf(T.out)} sent, ${nf(T.waste)} sheets spoiled.</p>` : ''}
      <div class="list wide">${run.map(x => entryCard(x, locked)).join('')}</div><div class="list">${cc}</div></section>
    <section class="zone"><h2>End of day / दिन का अंत</h2>
      <div class="two" style="margin-top:12px"><div><div class="row between"><h3>Raddi / रद्दी</h3>${locked ? '' : hasR ? tools2('raddi', '', 'raddi') : `<button data-do="raddi">${bi('Enter raddi', 'रद्दी भरें')}</button>`}</div><p class="num" style="font-size:30px">${hasR ? kg(d.raddi) : 'Not entered'}</p>${askNote(ui.day, 'raddi')}${hasR ? (x => `<p class="small">${x.low ? raddiLow(x) : `Spoiled sheets ${kg(x.sheets)}, cutting and other ${kg(Math.max(0, x.other))}.`}</p>`)(raddiSplit(ui.day, ui.day)) : '<p class="small">One weight for the whole factory, all parties together.</p>'}${owner() ? wasteLine(ui.day) : ''}</div>
      <div><div class="row between"><h3>Expenses / खर्च</h3>${locked ? '' : `<button data-do="expense">${bi('Add expense', 'खर्च जोड़ें')}</button>`}</div><p class="num" style="font-size:30px">₹${nf(spend)}</p>
      ${ex.map(([id, x]) => `<div class="row between"><span>${esc(x.cat)}${x.note ? ', ' + esc(x.note) : ''}: ₹${nf(x.amt)}</span>${locked ? '' : tools2('expense', id, x.cat)}</div>${askNote(ui.day, 'x', id)}`).join('')}</div></div>
      <div id="closewarn" role="alert"></div>
      <div class="row" style="margin-top:14px">${d.closed ? (owner() ? '<button data-do="reopen">Reopen this day to edit or delete</button>' : '') : `<button class="main" data-do="close" ${hasR ? '' : 'disabled'}>Close the day / दिन बंद करें</button>`}<button data-do="copy">Copy summary for WhatsApp</button></div>
      ${d.closed || hasR ? '' : `<p class="small" style="margin-top:8px">${bi('Enter raddi to close the day. Type 0 if there was none.', 'दिन बंद करने से पहले रद्दी भरें। नहीं थी तो 0 लिखें।')}</p>`}</section>`;
}
/* What to look at once more before a day is closed. None of these stops it. */
function closeWarnings() {
  const d = day(ui.day), run = allOrders().filter(x => Calc.runningOn(x.t, ui.day) && !filled(d.e?.[x.o.id]) && status(x) === PROGRESS), x = raddiSplit(ui.day, ui.day), W = [], early = days().filter(q => !q.closed && q.date < ui.day && (live(q.e).length || live(q.x).length)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (run.length) W.push([`${plural(run.length, 'order')} in progress ${run.length === 1 ? 'has' : 'have'} no entry this day. Was there no work on ${run.length === 1 ? 'it' : 'them'}?`, `${run.length} चालू ऑर्डर की एंट्री नहीं है। क्या उन पर काम नहीं हुआ?`]);
  if (x.low) W.push([`Raddi is ${kg(x.sum)}, but spoiled sheets weigh ${kg(x.sheets)}. Check both.`, `रद्दी ${nf(x.sum, 1)} किलो है, पर खराब शीट ${nf(x.sheets, 1)} किलो की हैं। दोनों देखें।`]);
  if (early) W.push([`${nice(early.date)} is not closed yet.`, `${hiDate(early.date)} अभी बंद नहीं हुआ है।`]);
  const w = [...S.asks.values()].filter(a => a.state === 'wait' && a.date === ui.day).length; if (w) W.push([`${plural(w, 'request')} for this day ${w === 1 ? 'is' : 'are'} waiting for approval.`, 'इस दिन की मंज़ूरी बाकी है।']);
  return W;
}
const hiDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('hi-IN', { day: 'numeric', month: 'long' }); };
const both = ({ m, hi }) => `<p>${esc(m)}${hi ? `<br><span lang="hi">${esc(hi)}</span>` : ''}</p>`;

/* ---------- production sheet: the orders to run on one day, printed for the production line ---------- */
/* Saved in plans/YYYY-MM-DD as {o: {orderId: true or a number}}. true: all boxes left, taken from the ledger, so it is right on any day. A number: fewer boxes, typed for that day only.
   It never changes the order. ui.ticks holds what is not saved yet: {date, on: Map(orderId, true, a number or false)}. */
const planned = (d, id) => S.plans.get(d)?.o?.[id] || false;
const ticked = (d, id) => (ui.ticks?.date === d && ui.ticks.on.has(id) ? ui.ticks.on.get(id) : planned(d, id));
const unsaved = d => (ui.ticks?.date === d ? [...ui.ticks.on].filter(([id, v]) => v !== planned(d, id)) : []);
const mayPlan = d => owner() || d >= workday();
const sheetList = d => allOrders().map(x => ({ ...x, q: Calc.toMakeOn(x.t, d) })).map(x => { const v = ticked(d, x.o.id); return { ...x, run: typeof v === 'number' ? Math.min(v, x.q) : x.q }; }).filter(x => ticked(d, x.o.id) || (Calc.runningOn(x.t, d) && x.q > 0)).sort((a, b) => pname(a.it.party).localeCompare(pname(b.it.party)) || a.it.name.localeCompare(b.it.name, 'en', { numeric: true }) || byStart(a, b));
/* Old stock used here is saved in the entry of today, so the boxes to make go down on the sheet of today and later. */
function oldOnSheet(x, d) {
  const t = workday(), k = d >= t && x.q > 0 && oldFor(x.o.date > t ? { ...x, o: { ...x.o, date: t } } : x, t); if (!k) return '';
  const later = x.o.date > t ? bi(`You can use them from ${nice(x.o.date)}.`, `${hiDate(x.o.date)} से ले सकते हैं।`) : owner() && day(t).closed ? 'Today is closed. Reopen it to use them.' : '';
  return `<div class="oldline"><p>${bi(`<b>${oldWords(k.s, k.b)}</b> available`, `${stockHi(k.s, k.b)} रखे हैं`)}${later ? `<br>${later}` : ''}</p>${later ? '' : `<button data-do="oldtoday" data-id="${esc(x.o.id)}">${USE()}</button>`}</div>`;
}
// The order of the three box sizes on the paper. Change it here only.
const BOX = [['Width', 'चौड़ाई', 'bw'], ['Length', 'लंबाई', 'bl'], ['Height', 'ऊंचाई', 'bh']];
// The headings that are split into big cells: [heading, its cells, the values of one item]
const sizes = (...keys) => it => keys.map(k => (it[k] ? dim(it[k]) : '–'));
const SPLIT = { 'Box Dimension': [BOX, sizes(...BOX.map(x => x[2]))], 'Sheet Dimension': [[['Width', 'चौड़ाई'], ['Length', 'लंबाई']], sizes('w', 'l')], 'Paper GSM': [[['Top', 'ऊपर'], ['Middle', 'बीच'], ['Bottom', 'नीचे']], it => Calc.layers(it).map(g => g ?? '–')] };
function viewSheet() {
  if (!S.orders.size) return owner() ? viewEntry() : waitCard();
  const d = ui.plan, L = sheetList(d), on = L.filter(x => ticked(d, x.o.id) && x.run > 0), may = mayPlan(d), dirty = unsaved(d).length, full = new Date(d + 'T12:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const did = x => { const r = x.t.rows.find(y => y.date === d); return r && (r.made || r.boxes) ? `<span class="small">Made this day: ${plural(r.made, 'sheet')}, ${plural(r.boxes, 'box')}</span>` : ''; };
  const H = [['Party', 'पार्टी'], ['Item', 'आइटम'], ['Box Dimension', 'बॉक्स साइज़'], ['Sheet Dimension', 'शीट साइज़'], ['Paper GSM', 'कागज़ का GSM'], ['Total Order', 'कुल ऑर्डर', 'boxes'], ['Required Quantity', 'बनाने के बॉक्स', 'boxes to make'], ['Production', 'बॉक्स बने', 'boxes'], ['Start Time', 'शुरू'], ['End Time', 'खत्म'], ['Actual Weight', 'शीट का वज़न', '1 sheet, g']].map(([en, hi, sub]) => [`${en}<br><span lang="hi">${hi}</span>${sub ? `<br><i>${sub}</i>` : ''}`, SPLIT[en]?.[0].length]);
  return `<div class="noprint"><div class="row between daybar"><div class="row"><button data-do="planprev" aria-label="Day before">‹</button><label class="small">Date / तारीख<input type="date" id="plan" value="${d}"></label><button data-do="plannext" aria-label="Day after">›</button></div></div>
      <section style="margin-top:16px"><h2>Orders to run, ${nice(d)}</h2><p class="sub">${may ? bi('Tick the orders for this day, then print.', 'इस दिन के ऑर्डर चुनें, फिर प्रिंट करें।') : bi('This day is over. The list cannot be changed.', 'यह दिन बीत गया। सूची नहीं बदल सकते।')}</p>
      <div class="list wide">${(may ? L : on).map(x => `<div class="pick"><label><input type="checkbox" data-tick="${esc(x.o.id)}" ${ticked(d, x.o.id) ? 'checked' : ''} ${may ? '' : 'disabled'}><span><b>${esc(x.it.name)}</b><span class="small">${esc(pname(x.it.party))}. ${dueText(x)}</span>${did(x)}</span></label>${may && ticked(d, x.o.id) && x.q ? `<div class="todo"><label for="q-${esc(x.o.id)}">${bi('Boxes for this day', 'इस दिन के बॉक्स')}</label><input id="q-${esc(x.o.id)}" data-q="${esc(x.o.id)}" data-max="${x.q}" type="text" inputmode="numeric" autocomplete="off" value="${x.run}"><span>of ${nf(x.q)} left</span></div>` : `<b>${nf(x.run)}<span>${x.run < x.q ? `of ${nf(x.q)} left` : 'boxes left'}</span></b>`}<p class="e" role="alert"></p>${may && ticked(d, x.o.id) ? oldOnSheet(x, d) : ''}</div>`).join('') || `<p class="sub">${may ? 'No orders to make on this day.' : 'No list was saved for this day.'}</p>`}</div>
      <div class="row" style="margin-top:16px"><button class="main" data-do="printsheet" ${on.length ? '' : 'disabled'}>${dirty ? bi('Save and print', 'सेव और प्रिंट') : bi('Print', 'प्रिंट')}</button>${may ? `<button data-do="saveplan" ${dirty ? '' : 'disabled'}>${dirty ? bi('Save list', 'सूची सेव करें') : on.length ? 'List saved' : 'Save list'}</button>` : ''}</div></section></div>
    ${on.length ? `<section id="paper"><h2>${bi('Production sheet', 'उत्पादन शीट')}</h2><p class="day">${full} / <span lang="hi">${new Date(d + 'T12:00').toLocaleDateString('hi-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span></p><p>${bi('Sizes are inch.sut', 'साइज़ inch.sut में')}.</p><div class="scroll"><table><thead><tr>${H.map(([h, box], i, L) => box ? `<th scope="colgroup" colspan="${box}" class="mid first">${h}</th>` : `<th scope="col" rowspan="2" class="${i && L[i - 1][1] ? 'first' : ''}">${h}</th>`).join('')}</tr><tr>${Object.values(SPLIT).flatMap(([c]) => c.map(([en, hi], i) => `<th scope="col" class="mid ${i ? '' : 'first'}">${en}<br><span lang="hi">${hi}</span></th>`)).join('')}</tr></thead><tbody>${on.map(x => `<tr><td>${esc(pname(x.it.party))}</td><td>${esc(x.it.name)}</td>${Object.values(SPLIT).flatMap(([, f]) => f(x.it).map((v, i) => `<td class="dim ${i ? '' : 'first'}">${esc(v)}</td>`)).join('')}<td class="q2 first">${nf(x.o.qty)}</td><td class="q">${nf(x.run)}</td>${'<td class="blank"></td>'.repeat(4)}</tr>`).join('')}<tr class="sum"><td colspan="11">${bi('Total required', 'कुल बनाने के बॉक्स')}</td><td class="q">${nf(on.reduce((a, x) => a + x.run, 0))}</td><td colspan="4"></td></tr></tbody></table></div></section>` : ''}`;
}
/* A typed number may only lower the boxes. The page is changed in place, so that a tap on Print right after typing is not lost. */
function readQ(f) {
  const max = +f.dataset.max, v = f.value.replace(/[०-९]/g, c => c.charCodeAt(0) - 0x966).replace(/[,\s]/g, ''), n = v === '' ? max : Number(v), e = f.closest('.pick').querySelector('.e'), ok = Number.isInteger(n) && n > 0 && n <= max;
  e.innerHTML = ok ? '' : n > max ? bi(`Only ${plural(max, 'box')} left. Type ${nf(max)} or less.`, `सिर्फ ${nf(max)} बॉक्स बाकी हैं। ${nf(max)} या कम भरें।`) : bi('Enter a full number, 1 or more.', '1 या ज़्यादा, पूरी संख्या भरें।');
  if (ok) { note1(f.dataset.q, n === max ? true : n); const t = document.createElement('template'); t.innerHTML = viewSheet(); for (const s of ['#paper', '[data-do=printsheet]', '[data-do=saveplan]']) { const a = $('#view ' + s), b = t.content.querySelector(s); if (a && b) { a.innerHTML = b.innerHTML; a.disabled = b.disabled; } } }
  return ok;
}
const note1 = (id, v) => { if (ui.ticks?.date !== ui.plan) ui.ticks = { date: ui.plan, on: new Map() }; ui.ticks.on.set(id, v); };
async function savePlan() { const d = ui.plan, U = unsaved(d); if (U.length) { await put('plans', d, { o: Object.fromEntries(U.map(([id, v]) => [id, v || null])) }); if (ui.ticks?.date === d) for (const [id, v] of U) if (ui.ticks.on.get(id) === v) ui.ticks.on.delete(id); } draw(true); return U.length; }

/* ---------- orders ---------- */
function orderCard(x) {
  const p = Math.min(100, 100 * x.t.out / x.o.qty), made = x.t.boxes + x.t.fb;
  return `<div class="item"><div class="row between"><h3>${esc(x.it.name)} <span class="small">${esc(pname(x.it.party))}</span></h3>${pill(x)}</div>
    <p class="small">Order of ${nf(x.o.qty)} boxes. ${soon(x) ? `<b>Starts ${nice(x.o.date)}.</b> ` : ''}${dueText(x)}</p>${soon(x) ? '' : `<div class="prog" role="img" aria-label="${p.toFixed(0)}% sent"><i style="width:${p}%"></i></div>
    <p class="small" style="margin-top:6px"><b>${nf(made)}</b> made · <b>${nf(x.t.out)}</b> sent${x.done ? '' : ` · <b>${nf(x.need.toMake)}</b> to make · <b>${nf(x.need.ready)}</b> ready to send`}${x.done ? '' : `<br><b>${nf(x.t.s)}</b> sheets ready · <b>${nf(x.need.short)}</b> sheets to make`}</p>`}
    <div class="row" style="margin-top:8px"><button data-do="open" data-id="${esc(x.o.id)}">Open ledger</button>${soon(x) ? `<button data-do="order" data-id="${esc(x.o.id)}">Change date</button>` : ''}${owner() && !x.done && !x.o.due ? `<button data-do="due" data-id="${esc(x.o.id)}">Add delivery date</button>` : ''}</div></div>`;
}
function viewOrders() {
  if (!owner() && !S.orders.size) return waitCard();
  if (!S.items.size) return S.parties.size ? viewSetup() : startCard();
  const one = ui.order && findOrder(ui.order); if (one) return orderPage(one);
  const all = inOrder(allOrders()), open = all.filter(isOpen), list = shown(all), next = ui.olist === 'open' ? all.filter(soon).sort(byStart) : [];
  return `<div class="row between"><h2>${open.length ? `${plural(open.length, 'order')} running` : 'No running orders'}</h2><button class="main" data-do="order">Register an order</button></div>
    <div style="margin-top:12px">${showChips(all)}</div>
    <div class="list wide">${list.map(orderCard).join('') || '<p class="sub">No orders here.</p>'}</div>
    ${next.length ? `<section><h2>Upcoming orders</h2><p class="sub">Not counted in boxes to make until their date.</p><div class="list wide">${next.map(orderCard).join('')}</div></section>` : ''}`;
}
const dayLink = d => `<button class="text" style="padding-left:0" data-do="goday" data-day="${d}">Open this day</button>`;
function orderPage(x) {
  const { it, bk, t, o } = x, T = Calc.total(t.rows), R = t.rows, W = R.filter(r => r.has), first = W[0], lastR = W.at(-1), time = R.filter(r => r.t1), z = R.at(-1) || {}, old = Calc.oldStock(bk, today()), takes = Calc.taken(o);
  const endS = t.end ? t.leftS : t.s, endB = t.end ? t.leftB : t.b, cntS = R.reduce((a, r) => a - r.ds, 0), cntB = R.reduce((a, r) => a - r.db, 0), blank = k => Array(k).fill('');
  const extra = v => v ? `<span class="small">+${nf(v)} old stock</span>` : '', row = (c, cls = '') => `<tr class="${cls}">${c.map(v => { const [y, k] = Array.isArray(v) ? v : [v, '']; return `<td class="${k}">${y}</td>`; }).join('')}</tr>`;
  const lines = R.map(r => row([`${nice(r.date)}${r.t1 ? `<span class="small">${clock(r.t1)} to ${clock(r.t2)}</span>` : ''}${dayLink(r.date)}`, nf(r.s0), nf(r.made) + extra(r.fs), nf(r.waste), [nf(r.s1), 'key-n'], nf(r.b0), nf(r.boxes) + extra(r.fb), nf(r.out), [nf(r.b1), 'key-n'], [nf(Math.max(0, r.make1)), 'key-n'], [nf(Math.max(0, r.send1)), 'key-n'], r.waste ? grams(r.scrapKg * 1000) : '–'])).join('');
  const sum = L => L.filter(([v], i) => !i || v).map(([v, w]) => `${nf(v)} ${w}`).join(' + ');
  const tally = [`<b>Sheets:</b> ${sum([[T.made, 'made'], [t.fs, 'from old stock']])} = ${nf(T.boxes)} became boxes + ${sum([[T.waste, 'spoiled'], [cntS, 'missing in count'], [endS, 'left']])}`,
    `<b>Boxes:</b> ${sum([[T.boxes, 'made'], [t.fb, 'from old stock']])} = ${sum([[T.out, 'sent'], [cntB, 'missing in count'], [endB, 'left']])}`, `<b>Order:</b> ${nf(o.qty)} ordered = ${nf(T.out)} sent ${T.out > o.qty ? `− ${nf(T.out - o.qty)} extra` : `+ ${nf(o.qty - T.out)} to send`}`];
  return `<button class="text" data-do="back" style="padding-left:0">‹ All orders</button>
    <div class="row between"><div><h2>${esc(it.name)}: order of ${nf(o.qty)} boxes</h2><p class="sub">${esc(pname(it.party))}. ${soon(x) ? 'Starts' : 'Registered'} ${nice(o.date)}. ${dueText(x)}</p></div>${pill(x)}</div>
    <div class="zone" style="margin-top:14px">${nums([['Boxes made', nf(t.boxes)], ...(t.fb ? [['Boxes from old stock', nf(t.fb)]] : []), ['Boxes sent', nf(t.out)], ...(x.done ? [] : [['Boxes to make', nf(x.need.toMake)], ['Boxes ready to send', nf(x.need.ready)], ['Sheets ready', nf(t.s)], ['Sheets to make', nf(x.need.short)]]), ['Time worked', time.length ? hm(T.mins) : '–']])}
      <p style="margin-top:10px">${first ? `Started ${nice(first.date)}${first.t1 ? ', ' + clock(first.t1) : ''}. ${x.done ? `Finished ${nice(x.done)}${lastR.t2 && lastR.date === x.done ? ', ' + clock(lastR.t2) : ''}.` : `Last entry ${nice(lastR.date)}.`} Worked on ${plural(W.length, 'day')}.` : 'Not started yet.'}</p></div>
    ${takes.length || t.fs || t.fb || (isOpen(x) && (old.s || old.b)) ? `<section class="zone" id="old-stock"><div class="row between"><div><h2>Old stock / पुराना स्टॉक</h2><p class="small">${old.s || old.b ? `${stockWords(old.s, old.b)} of this item ${old.s + old.b === 1 ? 'is' : 'are'} free. Use old stock in Daily entry.` : 'Nothing more is left.'}</p></div>${isOpen(x) && (old.s || old.b) ? `<button data-do="goday" data-day="${workday()}">${bi('Open Daily entry', 'एंट्री खोलें')}</button>` : ''}</div>
      ${days().filter(d => d.e?.[o.id]?.ob || d.e?.[o.id]?.os).sort((a, b) => (a.date < b.date ? -1 : 1)).map(d => `<div class="row between"><span>${nice(d.date)}: ${stockWords(d.e[o.id].os, d.e[o.id].ob)} used</span>${dayLink(d.date)}</div>`).join('')}
      ${takes.map(k => `<div class="row between"><span>${nice(k.date)}: ${stockWords(k.s, k.b)} added</span>${owner() && !x.done ? `<button class="bad" data-do="erase" data-kind="oldstock" data-id="${esc(o.id)}|${esc(k.id)}">Remove</button>` : ''}</div>`).join('')}</section>` : ''}
    <section><h2>Ledger</h2>${R.length ? `<div class="list wide days-small"><div class="item"><h3>${nice(o.date)}: order registered</h3><p>${nf(o.qty)} boxes to make and send. Sheets and boxes open at 0.</p></div>${R.map(r => `<div class="item"><h3>${nice(r.date)}</h3>${flow(at(x, r.date))}${facts(r)}${dayLink(r.date)}</div>`).join('')}</div>
      <div class="scroll days-big"><table class="book"><thead><tr><th></th><th colspan="4">Sheets</th><th colspan="4">Boxes</th><th colspan="2">Order balance</th><th></th></tr><tr>${['Date', 'Opening', 'Made', 'Spoiled', 'Closing', 'Opening', 'Made', 'Sent', 'Closing', 'To make', 'To send', 'Spoiled (g)'].map(y => `<th scope="col">${y}</th>`).join('')}</tr></thead>
      <tbody>${row([`${nice(o.date)}<span class="small">Order registered</span>`, ...blank(8), [nf(o.qty), 'key-n'], [nf(o.qty), 'key-n'], ''])}${lines}${row(['Total', '', nf(T.made) + extra(t.fs), nf(T.waste), nf(z.s1), '', nf(T.boxes) + extra(t.fb), nf(T.out), nf(z.b1), nf(Math.max(0, z.make1)), nf(Math.max(0, z.send1)), grams(T.scrapKg * 1000)], 'sum')}</tbody></table></div>
      <p class="small">Closing sheets = opening + made + old stock − boxes made − spoiled. One sheet makes one box.</p>
      <div class="zone" style="margin-top:14px"><h3>Tally</h3>${tally.map(y => `<p>${y}</p>`).join('')}${t.end && (t.leftS || t.leftB) ? `<p class="small" style="margin-top:6px">${stockWords(t.leftS, t.leftB)} left over, moved to old stock of this item.</p>` : ''}</div>` : `<p class="sub">Opens with ${nf(o.qty)} boxes to make and send. The first daily entry will start the ledger.</p>`}</section>
    <div class="row" style="margin-top:24px"><button data-do="order" data-id="${esc(o.id)}">Change order</button>${o.done ? `<button data-do="unfinish" data-id="${esc(o.id)}">Open the order again</button>` : x.done ? '' : `<button data-do="finish" data-id="${esc(o.id)}">Mark complete</button>`}<button data-do="csv">Download for Excel</button></div>
    ${x.done || !R.length ? '' : '<p class="small" style="margin-top:8px">An order completes by itself when all its boxes are sent. Mark it complete only if the balance will not be made.</p>'}`;
}

/* ---------- requests to the owner: what was asked, by whom, old number to new number ---------- */
const LABEL = { ob: 'Old boxes used', os: 'Old sheets used', made: 'Sheets made', wt: 'Weight of one sheet (g)', boxes: 'Boxes made', bad: 'Spoiled sheets', out: 'Boxes sent', t1: 'Start', t2: 'Finish', cat: 'Category', amt: 'Amount (₹)', note: 'Note', raddi: 'Raddi (kg)' };
const say = (k, v) => v === null || v === undefined || v === '' ? 'blank' : k === 't1' || k === 't2' ? clock(v) : typeof v === 'number' ? nf(v, Number.isInteger(v) ? 0 : 1) : esc(v);
/* The same register with one part of a day changed */
const daysWith = (date, patch) => { const was = day(date); return [...days().filter(d => d.date !== date), { ...merge(was, patch), date }]; };
/* The first day a change would break. Something that was wrong before does not count. */
const broken = (it, D = days(), Q = orders(), now = it) => { const was = Calc.problem(Calc.book(it, orders(), days())), p = Calc.problem(Calc.book(now, Q, D)); return p && !(was && was.date <= p.date) ? p : null; };
function askCard(a) {
  const k = Object.keys(a.patch)[0], id = k === 'raddi' ? '' : Object.keys(a.patch[k])[0], v = k === 'raddi' ? { raddi: a.patch.raddi } : a.patch[k][id], x = k === 'e' ? findOrder(id) : null, cur = k === 'raddi' ? { raddi: day(a.date).raddi } : k === 'e' && x ? entryOf(x, a.date) : day(a.date)[k]?.[id] || {};
  const had = k === 'raddi' ? a.was?.raddi != null : a.was?.[k]?.[id], now = k === 'raddi' ? day(a.date).raddi : day(a.date)[k]?.[id], wait = a.state === 'wait', gone = wait && had && (now === null || now === undefined), moved = wait && !gone && JSON.stringify(a.was) !== JSON.stringify(S.days.has(a.date) ? pick(day(a.date), a.patch) : null);
  const title = `${nice(a.date)}, ${k === 'e' ? esc(x?.it.name || 'order removed') : k === 'x' ? 'expense' : 'raddi'}`, E = []; let effect = '';
  const old = wait ? cur : k === 'raddi' ? { raddi: a.was?.raddi } : had || {}, lines = v === null ? [`<b>Delete:</b> ${Object.keys(LABEL).filter(f => old[f] != null && old[f] !== '').map(f => `${LABEL[f]} ${say(f, old[f])}`).join(', ') || 'this entry'}`] : Object.keys(v).filter(f => LABEL[f] && (v[f] ?? '') !== (old[f] ?? '')).map(f => `${LABEL[f]}: ${say(f, old[f])} → <b>${say(f, v[f])}</b>`);
  if (wait && x && !gone) {
    const D = daysWith(a.date, a.patch), part = v && Object.keys(Calc.PARTS).find(p => Calc.PARTS[p][0] in v), p = broken(x.it, D);
    if (part) Calc.check(x.it, orders(), days(), a.date, id, { ...(day(a.date).e?.[id] || {}), ...v }, limits(), part).errors.forEach(e => E.push(tidy(e))); else if (p) E.push({ m: `This does not fit the entry of ${nice(p.date)}. Check that day.`, hi: `यह ${hiDate(p.date)} की एंट्री से मेल नहीं खाता।` });
    const q = findIn(Calc.book(x.it, orders(), D), x, a.date), o = at(x, a.date); effect = [['Sheets for the next day', o.s1, q.s1], ['Boxes for the next day', o.b1, q.b1]].filter(([, m, n]) => m !== n).map(([l, m, n]) => `${l}: ${nf(m)} → <b>${nf(n)}</b>`).join('<br>');
  }
  const when = t => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return `<div class="item"><div class="row between"><h3>${title}</h3><span class="pill ${a.state === 'yes' ? 'done' : ''}">${{ wait: bi('Waiting for approval', 'मंज़ूरी बाकी है'), yes: bi('Approved', 'मंज़ूर'), no: bi('Rejected', 'नामंज़ूर'), back: bi('Taken back', 'वापस लिया') }[a.state]}</span></div>
    <p class="small">Asked by ${esc(a.name)}, ${when(a.at)}.${a.by ? ` ${a.state === 'yes' ? 'Approved' : 'Rejected'} by ${esc(a.by)}, ${when(a.done)}.` : ''}</p>${a.why ? `<p>“${esc(a.why)}”</p>` : ''}<p style="margin-top:6px">${lines.join('<br>') || 'The numbers are the same now.'}</p>${effect ? `<p class="small" style="margin-top:6px">${effect}</p>` : ''}
    ${moved ? `<p class="warnline">${bi('This entry was changed after the request. Please check again.', 'इसके बाद एंट्री बदली गई है। फिर से देखें।')}</p>` : ''}${gone ? `<p class="warnline">${bi('This entry is already deleted.', 'यह एंट्री पहले ही हट चुकी है।')}</p>` : ''}${E.map(e => `<div class="warnline">${both(e)}</div>`).join('')}
    ${!wait ? '' : owner() ? `<div class="row" style="margin-top:10px"><button class="main" data-do="yes" data-id="${esc(a.id)}" data-at="${esc(a.at)}" ${E.length || gone ? 'disabled' : ''}>${bi('Approve', 'मंज़ूर')}</button><button class="bad" data-do="no" data-id="${esc(a.id)}" data-at="${esc(a.at)}">${gone ? bi('Close the request', 'बंद करें') : bi('Reject', 'नामंज़ूर')}</button></div>` : `<div class="row" style="margin-top:10px"><button data-do="takeback" data-id="${esc(a.id)}">${bi('Take back', 'वापस लें')}</button></div>`}</div>`;
}
const findIn = (bk, x, date) => at({ ...x, bk, t: bk.orders.get(x.o.id) }, date);
function viewAsks() {
  const W = asks(), D = ['yes', 'no', 'back'].flatMap(s => asks(s)).sort((a, b) => ((a.done || a.at) < (b.done || b.at) ? 1 : -1)).slice(0, 20);
  return `<h2>${owner() ? (W.length ? `${plural(W.length, 'change')} waiting for your approval` : 'No changes are waiting') : bi('My requests', 'मेरे अनुरोध')}</h2><p class="sub">${owner() ? 'The numbers change only when you press Approve.' : bi('The old number stays until the owner approves.', 'मंज़ूरी तक पुरानी संख्या रहेगी।')}</p>
    <div class="list wide">${W.map(askCard).join('')}</div>${D.length ? `<section><h2>Decided</h2><div class="list wide">${D.map(askCard).join('')}</div></section>` : ''}`;
}

/* ---------- dashboards ---------- */
const span = () => ui.range === 'month' ? [today().slice(0, 8) + '01', today()] : ui.range === 'all' ? ['0000', '9999'] : ui.range === 'custom' ? [ui.from, ui.to] : [shift(today(), 1 - Number(ui.range)), today()];
const rangeName = () => ({ 1: 'today', 7: 'in the last 7 days', 30: 'in the last 30 days', month: 'this month', all: 'since the start', custom: `from ${nice(ui.from)} to ${nice(ui.to)}` }[ui.range]);
const tools = () => `<div class="tools"><label>Period<select id="range">${[['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['all', 'Since the start'], ['custom', 'Choose dates']].map(([v, t]) => `<option value="${v}" ${ui.range === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  ${ui.range === 'custom' ? `<label>From<input type="date" id="from" value="${ui.from}"></label><label>To<input type="date" id="to" value="${ui.to}"></label>` : ''}<button data-do="csv">Download for Excel</button></div>`;

/* ---------- production summary: the whole factory on one page, also for printing ---------- */
const byStart = (a, b) => (a.o.date < b.o.date ? -1 : a.o.date > b.o.date ? 1 : 0);
const SHOW = { open: ['Running', isOpen], pending: ['Pending', x => status(x) === PENDING], progress: ['In progress', x => status(x) === PROGRESS], dispatch: ['To be dispatched', x => isOpen(x) && x.need.ready > 0], next: ['Upcoming', soon], done: ['Complete', x => !!x.done] };
const byDue = (a, b) => (a.o.due || '9999') < (b.o.due || '9999') ? -1 : (a.o.due || '9999') > (b.o.due || '9999') ? 1 : 0;
const shown = all => { const L = all.filter(SHOW[ui.olist][1]); return ui.olist === 'done' ? L.sort((a, b) => (a.done < b.done ? 1 : -1)) : ui.olist === 'open' ? L : L.sort(ui.olist === 'next' ? byStart : byDue); };
const showChips = all => `<div class="chips noprint" role="group" aria-label="Which orders">${Object.entries(SHOW).map(([k, [t, f]]) => `<button data-do="olist" data-id="${k}" aria-pressed="${ui.olist === k}">${t} (${all.filter(f).length})</button>`).join('')}</div>`;
const gsmTable = L => { const t = L.reduce((a, x) => ({ sheets: a.sheets + x.sheets, g: a.g + x.g, boxes: a.boxes + x.boxes }), { sheets: 0, g: 0, boxes: 0 }), row = (n, x, k) => [[n, k], [nf(x.sheets), k], [grams(x.g), k], [x.boxes ? nf(x.g / x.boxes, 1) + ' g' : '–', k]];
  return L.length ? table(['GSM', 'Spoiled sheets', 'Weight', 'Per box made'], [...L.map(x => row(esc(x.gsm) + ' GSM', x)), ...(L.length > 1 ? [row('Total', t, 'need')] : [])], 'flow') : '<p class="sub">No boxes made yet.</p>'; };
const rowsIn = (a, z) => items('', true).map(it => ({ it, rows: bookOf(it).rows.filter(r => r.date >= a && r.date <= z) }));
const orderRowsIn = (a, z, list = items('', true)) => list.map(it => ({ it, rows: [...bookOf(it).orders.values()].flatMap(t => t.rows).filter(r => r.date >= a && r.date <= z) }));
function attention(all) {
  const A = [], L = limits(), D = days().filter(d => d.date < workday() && (live(d.e).length || live(d.x).length)).sort((x, y) => (x.date < y.date ? 1 : -1)), list = (X, w) => X.length ? A.push(`${w}: ${X.slice(0, 5).map(d => nice(d.date)).join(', ')}${X.length > 5 ? ` and ${X.length - 5} more` : ''}.`) : 0, open = all.filter(isOpen), nm = x => `${esc(x.it.name)} (${esc(pname(x.it.party))})`;
  for (const x of open.filter(lateBy).sort(byDue)) A.push(`<b>Late:</b> ${nm(x)}, by ${plural(lateBy(x), 'day')}. ${nf(x.need.pending)} boxes still to send.`);
  list(D.filter(d => !d.closed), 'Not closed'); list(D.filter(d => typeof d.raddi !== 'number' && live(d.e).length), 'Raddi not entered');
  for (const it of new Set(open.map(x => x.it))) { const bk = bookOf(it), off = bk.wt && bk.calc ? (bk.wt / bk.calc - 1) * 100 : 0; if (Math.abs(off) > L.wt) A.push(`<b>${off > 0 ? 'Heavy' : 'Light'} sheet:</b> ${nm({ it })} weighs ${nf(bk.wt)} g. It should be about ${nf(bk.calc)} g (${Math.abs(off).toFixed(1)}% ${off > 0 ? 'more' : 'less'}).`); }
  const none = open.filter(x => !x.o.due).length; if (none) A.push(`${plural(none, 'running order')} ${none === 1 ? 'has' : 'have'} no delivery date.`);
  return A;
}
const KGS = [['Sheets made', 'made', 'madeKg'], ['Boxes made', 'boxes', 'boxKg'], ['Boxes sent', 'out', 'outKg']];
const NOTEKG = `Kg uses the sheet weight typed in Daily entry. Old stock uses the calculated sheet weight. One box = the full weight of one sheet. Cutting wastage is inside it, and is weighed as raddi.`;
function viewSummary() {
  if (!S.orders.size) return S.items.size ? viewEntry() : startCard();
  const all = inOrder(allOrders()), add = (L, k) => L.reduce((a, x) => a + x.need[k], 0), pick1 = k => all.filter(SHOW[k][1]), P = pick1('pending'), G = pick1('progress'), open = pick1('open'), next = pick1('next'), ready = pick1('dispatch').sort(byDue), W = attention(all);
  const F = items('', true).map(it => bookOf(it).free), oldK = items('', true).map(it => Calc.oldKg(bookOf(it))).reduce((a, k) => ({ s: a.s + k.s, b: a.b + k.b }), { s: 0, b: 0 }), oldS = F.reduce((a, f) => a + f.s, 0), oldB = F.reduce((a, f) => a + f.b, 0), wd = workday(), last = days().filter(d => d.date < wd && live(d.e).length).map(d => d.date).sort().at(-1);
  const cols = [['Today', wd, wd], ...(last ? [[nice(last), last, last]] : []), ['This month', wd.slice(0, 8) + '01', wd]], T = cols.map(([, a, z]) => Calc.total(orderRowsIn(a, z).flatMap(x => x.rows)));
  const big = (k, title, n, text) => `<button class="sumcard" data-do="olist" data-id="${k}" data-jump="1" aria-pressed="${ui.olist === k}"><b>${nf(n)}</b><span>${title}</span><i>${text}</i></button>`;
  const L = shown(all), late = x => lateBy(x) ? 'loss' : '', sum = k => L.reduce((a, x) => a + (x.done ? 0 : x.need[k]), 0);
  return `<div class="row between"><div><h2>Production summary</h2><p class="sub">All parties, ${new Date().toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.</p></div><div class="row noprint"><button data-do="print">Print</button><button data-do="csv">Download for Excel</button></div></div>
    <div class="sumcards">${big('pending', 'Pending orders', P.length, `${nf(add(P, 'toMake'))} boxes to make`)}${big('progress', 'Orders in progress', G.length, `${nf(add(G, 'toMake'))} boxes to make`)}${big('open', 'Boxes to make', add(open, 'toMake'), `${nf(add(open, 'short'))} sheets to make`)}${big('dispatch', 'Boxes ready to send', add(open, 'ready'), `${nf(add(open, 'pending'))} boxes to send in all`)}</div>
    <p class="small" style="margin-top:8px">Old stock, not in any order: <b>${nf(oldB)} boxes</b> (${kg(oldK.b)}) and <b>${nf(oldS)} sheets</b> (${kg(oldK.s)}).${next.length ? ` Upcoming, not counted yet: <b>${plural(next.length, 'order')}, ${nf(add(next, 'toMake'))} boxes</b>.` : ''}</p>
    ${W.length ? `<section><h2>Needs attention</h2><ul class="alerts" style="margin:12px 0 0">${W.map(x => `<li>${x}</li>`).join('')}</ul></section>` : ''}
    <div class="two" style="margin-top:32px"><section style="margin:0"><h2>Work done</h2>${table(['', ...cols.map(c => c[0])], [...KGS, ['Spoiled sheets', 'waste', 'scrapKg']].map(([n, k, w]) => [n, ...T.map(t => `${nf(t[k])}<span class="small">${t[k] ? kg(t[w]) : ''}</span>`)]), 'flow')}<p class="small">${NOTEKG}</p></section>
      <section style="margin:0"><h2>To be dispatched</h2>${ready.length ? table(['Order', 'Boxes ready', 'Delivery'], ready.map(x => [nameCell(x.it), [nf(x.need.ready), 'need'], [x.o.due ? nice(x.o.due) : 'No date', late(x)]]), 'flow') : '<p class="sub">No boxes are waiting to be sent.</p>'}</section>
      <section style="margin:0"><h2>Wastage, expected and real</h2>${wasteTable(cols)}</section></div>
    <section id="orders-table"><h2>${SHOW[ui.olist][0]}${ui.olist === 'dispatch' ? '' : ' orders'}</h2>${showChips(all)}${L.length ? table(['Order', 'Ordered', 'Boxes made', 'Sent', 'Yet to be dispatched', 'Boxes to make', 'Sheets ready', 'Sheets to make', 'Delivery', 'Status'],
      [...L.map(x => [`<button class="text name" data-do="open" data-id="${esc(x.o.id)}">${esc(x.it.name)}</button><span class="small">${esc(pname(x.it.party))}</span>`, nf(x.o.qty), nf(x.t.boxes + x.t.fb), nf(x.t.out), nf(x.need.ready), [nf(x.need.toMake), 'need'], nf(x.done ? 0 : x.t.s), nf(x.need.short), [x.o.due ? nice(x.o.due) + (lateBy(x) ? `, late by ${plural(lateBy(x), 'day')}` : '') : 'No date', late(x)], status(x)]),
        ...(L.length > 1 ? [['Total', nf(L.reduce((a, x) => a + x.o.qty, 0)), nf(L.reduce((a, x) => a + x.t.boxes + x.t.fb, 0)), nf(L.reduce((a, x) => a + x.t.out, 0)), nf(sum('ready')), nf(sum('toMake')), nf(L.reduce((a, x) => a + (x.done ? 0 : x.t.s), 0)), nf(sum('short')), '', plural(L.length, 'order')].map(v => [v, 'need'])] : [])]) : '<p class="sub">No orders here.</p>'}
      <p class="small">Boxes made includes old stock added to the order. Sheets to make = boxes to make less sheets ready.</p></section>`;
}

function figures(list) {
  const [a, z] = span();
  return list.map(it => { const led = bookOf(it), rows = led.rows.filter(r => r.date >= a && r.date <= z), N = [...Calc.needs(led)].filter(([id, x]) => x.open && !Calc.upcoming(led.orders.get(id), today())).map(([, x]) => x), add = k => N.reduce((p, x) => p + x[k], 0); return { it, led, rows, t: Calc.total(rows), need: { n: N.length, pending: add('pending'), toMake: add('toMake'), short: add('short') } }; });
}
const freeNote = v => v > 0 ? `<span class="small">${nf(v)} old stock</span>` : '';
/* ---------- stock now: not affected by the chosen period ---------- */
function stockItems(F) {
  const stock = F.filter(f => !f.it.off || f.led.s || f.led.b);
  return stock.length ? table(['Item', 'Sheets in stock', 'Boxes in stock', 'Running orders', 'Boxes to send', 'Sheets to make'],
    stock.map(f => [nameCell(f.it), nf(f.led.s) + freeNote(f.led.free.s), nf(f.led.b) + freeNote(f.led.free.b), nf(f.need.n), nf(f.need.pending), [nf(f.need.short), f.need.short ? 'need' : '']])) + `
    <p class="small">Sheets to make = boxes to make less sheets ready in each order. Old stock is left over from finished orders, or opening stock. It is counted for an order only after it is used for that order in Daily entry.</p>` : '<p class="sub">No items yet.</p>';
}
function stockNow(list, factory) {
  const F = figures(list), add = R => R.reduce((t, f) => ({ s: t.s + f.led.s, kg: t.kg + (f.led.s - f.led.free.s) * (f.led.wt ?? f.led.calc) / 1000 + Calc.oldKg(f.led).s, b: t.b + f.led.b, send: t.send + f.need.pending, short: t.short + f.need.short }), { s: 0, kg: 0, b: 0, send: 0, short: 0 });
  const T = add(F), last = days().filter(d => live(d.e).length || live(d.c).length).map(d => d.date).sort().at(-1), by = new Map(); for (const f of F) by.set(f.it.party, [...(by.get(f.it.party) || []), f]);
  const line = (name, t, k = '') => [name, t.s, t.b, t.send].map((v, i) => [i ? nf(v) : v, k]);
  const rows = [...by].sort((x, y) => pname(x[0]).localeCompare(pname(y[0]))).map(([id, R]) => line(`<button class="text" data-do="stockof" data-id="${esc(id)}">${esc(pname(id))}</button>`, add(R))); if (rows.length > 1) rows.push(line('Total', T, 'need'));
  return `<section class="zone" id="stock-now"><div class="row between"><h2>Stock now${factory ? ', all parties' : `: ${esc(pname(ui.party))}`}</h2><span class="small">${last ? `Up to the entry of ${nice(last)}` : 'Opening stock. No entries yet.'}</span></div>
    ${nums([['Sheets in stock', nf(T.s)], ['Boxes in stock', nf(T.b)], ['Weight of sheets', kg(T.kg)], ['Boxes to send', nf(T.send)], ['Sheets to make', nf(T.short)]])}
    ${factory ? table(['Party', 'Sheets', 'Boxes', 'Boxes to send'], rows, 'flow') + '<p class="small">Tap a party to see its stock item by item.</p>' : stockItems(F)}</section>`;
}
function dash(list, factory) {
  const F = figures(list), all = F.flatMap(f => f.rows), t = Calc.total(all), [a, z] = span(), active = F.filter(f => f.rows.length && (f.t.made || f.t.cons || f.t.out));
  let h = (active.length ? `<section style="margin:0 0 32px"><h2>Production and dispatch ${rangeName()}</h2>${table(['', 'Number', 'Kg'], KGS.map(([n, k, w]) => [n, nf(t[k]), [kg(t[w]), 'need']]), 'flow')}<p class="small">${NOTEKG}</p></section>` : '') + (factory ? raddi(a, z) : '');
  h += `<section${factory ? '' : ' style="margin-top:0"'}><h2>${factory ? 'Spoiled sheets by GSM' : 'Spoiled sheets'} ${rangeName()}</h2>${t.cons ? `<p class="sub">${plural(t.waste, 'sheet')}, ${grams(t.scrapKg * 1000)}.</p>${gsmTable(Calc.byGsm(orderRowsIn(a, z, list)))}` : '<p class="sub">No boxes made.</p>'}</section>`;
  if (factory) h += `<section><h2>Stock item by item</h2>${stockItems(F)}</section>`;
  if (active.length) h += `<section><h2>Item by item ${rangeName()}</h2>${table(['Item', 'Sheets made', 'Boxes made', 'Spoiled sheets', 'Spoiled weight', 'Should weigh', 'Weighed', 'Difference', 'In kg'],
    active.map(f => { const aw = f.t.cons ? 1000 * f.t.usedKg / f.t.cons : f.led.wt ?? f.led.calc, df = aw - f.led.calc; return [nameCell(f.it), nf(f.t.made), nf(f.t.boxes), nf(f.t.waste), grams(f.t.scrapKg * 1000), grams(f.led.calc), grams(aw), sign(df, 1) + ' g', sign(f.t.heavyKg, 1)]; }))}
    <p class="small">Spoiled weight = spoiled sheets × weight of one sheet as weighed. Plus in the difference means heavier than it should be.</p></section>`;
  h += daily(all);
  if (factory) h += `<div class="two" style="margin-top:32px">${byParty(F)}${spending(a, z)}</div>`;
  return h;
}
function daily(all) {
  const m = new Map(); for (const r of all) if (r.cons) { const x = m.get(r.date) || [0, 0]; x[0] += r.waste; x[1] += r.scrapKg * 1000; m.set(r.date, x); }
  const D = [...m].sort((p, q) => (p[0] < q[0] ? -1 : 1)).slice(-45); if (D.length < 2) return '';
  const max = Math.max(...D.map(([, x]) => x[1]), 1), txt = ([d, x]) => `${nice(d)}: ${grams(x[1])}, ${plural(x[0], 'sheet')}`, top = D.reduce((p, q) => (q[1][1] > p[1][1] ? q : p));
  return `<section><h2>Spoiled sheets each day</h2><p id="tip" role="status">Highest: ${txt(top)}</p><div style="max-width:${D.length * 56}px"><div class="days">${D.map(p => `<button data-tip="${esc(txt(p))}" aria-label="${esc(txt(p))}"><i style="height:${100 * p[1][1] / max}%"></i></button>`).join('')}</div><div class="row between small"><span>${nice(D[0][0])}</span><span>${nice(D.at(-1)[0])}</span></div></div></section>`;
}
/* Raddi is one weight a day for the whole factory, never split by party or order. It is all the wastage: spoiled sheets, and everything lost in cutting. */
const wasteIn = (a, z) => Calc.wastage(days(), rowsIn(a, z).flatMap(x => x.rows), a, z);
function raddiSplit(a, z) { const t = wasteIn(a, z).total || { real: 0, bad: 0, days: 0 }; return { n: t.days, sum: t.real, sheets: t.bad, other: t.real - t.bad, low: t.days > 0 && t.real < 0.95 * t.bad - 0.05 }; }
const raddiLow = x => `<b class="warnline">Raddi is ${kg(x.sheets - x.sum)} less than the spoiled sheets weigh.</b> Some raddi was not weighed, or a sheet count is wrong.`;
const moreLess = v => Math.abs(v) < 0.05 ? 'Same' : `${kg(Math.abs(v))} ${v > 0 ? 'more' : 'less'}`, perBox = (v, n) => n ? nf(1000 * v / n, 1) + ' g' : '–';
const NOTE12 = `Expected = ${Calc.WASTE_G} g for each box made. Real = raddi weighed that day, cutting and spoiled sheets together.`;
const wasteLine = d => { const x = wasteIn(d, d).list[0]; return x && (x.boxes || x.real !== null) ? table(['Wastage', ''], [['Expected', kg(x.exp)], ['Real (raddi)', x.real === null ? 'Not entered' : [kg(x.real), 'need']], ...(x.real === null ? [] : [['Difference', moreLess(x.real - x.exp)], ['Real for each box', perBox(x.real, x.boxes)]])], 'flow') + `<p class="small">Expected = ${Calc.WASTE_G} g × ${plural(x.boxes, 'box')}. Only owners see this.</p>` : ''; };
/* cols = [[title, from, to]]. A period counts only its days with raddi, so that both sides are for the same days. */
function wasteTable(cols) {
  const C = cols.map(([, a, z]) => { const w = wasteIn(a, z); return { t: w.total, one: a === z, exp: w.list.reduce((p, x) => p + x.exp, 0), miss: w.missing.length }; }), cell = f => C.map(c => c.t ? f(c.t) : '–'), miss = C.at(-1).miss;
  return table(['', ...cols.map(c => c[0])], [['Expected', ...C.map(c => kg(c.t ? c.t.exp : c.one ? c.exp : 0)).map((v, i) => C[i].t || C[i].one ? v : '–')], ['Real (raddi)', ...C.map(c => c.t ? [kg(c.t.real), 'need'] : c.one && !c.exp ? '–' : 'Not entered')], ['Difference', ...cell(t => moreLess(t.real - t.exp))], ['Real for each box', ...cell(t => perBox(t.real, t.boxes))]], 'flow')
    + `<p class="small">${NOTE12}${miss ? ` ${plural(miss, 'day')} without raddi ${miss === 1 ? 'is' : 'are'} not counted in the month.` : ''}</p>`;
}
function raddi(a, z) {
  const w = wasteIn(a, z), t = w.total, x = raddiSplit(a, z); if (!w.list.length) return '';
  const row = (n, d, k = '') => [n, nf(d.exp, 1), d.real === null ? 'Not entered' : nf(d.real, 1), d.real === null ? '–' : sign(d.real - d.exp, 1), d.real === null || !d.boxes ? '–' : nf(1000 * d.real / d.boxes, 1)].map(v => [v, k]);
  return `<section class="zone" id="raddi-box" style="margin-top:0"><h2>Wastage ${rangeName()}: ${t ? moreLess(t.real - t.exp) + (Math.abs(t.real - t.exp) < 0.05 ? ' as' : ' than') + ' expected' : 'raddi not entered'}</h2>
    ${t ? `<p>Of the raddi, ${kg(t.bad)} is spoiled sheets and ${kg(Math.max(0, t.real - t.bad))} is cutting and other.</p>` : ''}${x.low ? `<p>${raddiLow(x)}</p>` : ''}${table(['Day', 'Expected kg', 'Real kg', 'More or less', 'g per box'], [...w.list.slice(0, 31).map(d => row(nice(d.date), d)), ...(t && t.days > 1 ? [row('Total', t, 'need')] : [])], 'flow')}
    <p class="small">${NOTE12}${t && w.missing.length ? ' Days without raddi are not in the total.' : ''}${w.list.length > 31 ? ' The last 31 days are listed.' : ''}</p></section>`;
}
function byParty(F) {
  const R = parties().map(p => ({ p, t: Calc.total(F.filter(f => f.it.party === p.id).flatMap(f => f.rows)) })).filter(r => r.t.waste).sort((x, y) => y.t.scrapKg - x.t.scrapKg); if (!R.length) return '';
  return `<section style="margin:0"><h2>Spoiled sheets by party</h2><div style="margin-top:12px">${R.map(r => `<div class="hbar"><span>${esc(r.p.name)}</span><span><i style="width:${100 * r.t.scrapKg / R[0].t.scrapKg}%"></i></span><span>${grams(r.t.scrapKg * 1000)}</span></div>`).join('')}</div></section>`;
}
function spending(a, z) {
  const m = new Map(); let sum = 0; for (const d of days()) if (d.date >= a && d.date <= z) for (const [, x] of live(d.x)) { m.set(x.cat, (m.get(x.cat) || 0) + x.amt); sum += x.amt; }
  if (!sum) return ''; const R = [...m].sort((x, y) => y[1] - x[1]);
  return `<section style="margin:0"><h2>Expenses: ₹${nf(sum)}</h2><div style="margin-top:12px">${R.map(([c, v]) => `<div class="hbar"><span>${esc(c)}</span><span><i style="width:${100 * v / R[0][1]}%"></i></span><span>₹${nf(v)}</span></div>`).join('')}</div></section>`;
}
const viewFactory = () => S.items.size ? stockNow(items('', true), true) + tools() + dash(items('', true), true) : startCard();
function partyOrders(list) { const X = inOrder(allOrders(list).filter(x => !x.done)); return `<section><div class="row between"><h2>Running and upcoming orders</h2><button data-do="order">Register an order</button></div><div class="list wide">${X.map(orderCard).join('') || '<p class="sub">No running or upcoming orders.</p>'}</div></section>`; }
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
  <section class="zone"><div class="row between"><div><h2>Limits</h2><p>A second look is asked for when a sheet is more than <b>${L.wt}%</b> away from its weight, or when boxes are more than <b>${L.over}%</b> over the order.</p></div><button data-do="limits">Change limits</button></div></section>${sample ? '' : peopleBox() + changesBox() + copyBox()}`;
}
let people = [];
const loadPeople = () => Store.people.list().then(p => { people = p; draw(); }, () => {});
const peopleBox = () => `<section><div class="row between"><h2>People who can sign in</h2><button data-do="person">Add a person</button></div>
  <div class="list">${people.map(p => `<div class="item"><h3>${esc(p.label)}${p.name === Store.user.name ? ' <span class="pill">You</span>' : ''}</h3><p class="sub">${p.role === 'owner' ? 'Owner: sees and changes everything.' : 'Factory person: daily entry, production sheet and orders only. Older days and Delete need your approval.'}</p><div class="row"><button data-do="password" data-id="${esc(p.name)}">New password</button>${p.name === Store.user.name ? '' : `<button class="bad" data-do="unperson" data-id="${esc(p.name)}">Remove</button>`}</div></div>`).join('')}</div></section>`;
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
  if (col === 'asks') { const k = Object.keys(data.patch || {})[0], id = k === 'raddi' ? '' : Object.keys(data.patch?.[k] || {})[0], w = changeLines({ op: 'update', col: 'days', id: data.date, data: data.patch, was: data.was }), p = data.state === 'wait' ? 'Asked for approval' : data.state === 'yes' ? `Approved, asked by ${data.name}` : data.state === 'no' ? `Rejected, asked by ${data.name}` : 'Took the request back'; return [`${p}: ${w.join('; ') || `${nice(data.date)}, ${k === 'e' ? it(S.orders.get(id)?.item) : 'day'}`}`]; }
  if (col === 'orders') return Object.entries(now?.take || {}).filter(([i, x]) => (x || was?.take?.[i])).map(([i, x]) => `Order of ${it(item)}: old stock ${x ? 'added' : 'removed'}, ${stockWords((x || was.take[i]).s, (x || was.take[i]).b)}`).concat(one(`Order of ${it(item)}`, [['qty', 'boxes'], ['date', 'date', x => x ? nice(x) : 'blank'], ['due', 'delivery', x => x ? nice(x) : 'no date'], ...(was && now ? [['done', 'complete', x => x ? 'yes' : 'no']] : [])], was, now));
  if (col === 'settings') return one('Limits', [['waste', 'normal wastage %'], ['wt', 'weight %'], ['over', 'boxes over order %']], was || (now ? Calc.LIMITS : null), now);
  if (col === 'plans') return Object.entries(now?.o || {}).filter(([i, x]) => (x || false) !== (was?.o?.[i] || false)).map(([i, x]) => { const w = was?.o?.[i], q = y => typeof y === 'number' ? plural(y, 'box') : 'all boxes left'; return `Production sheet of ${nice(id)}: ${it(S.orders.get(i)?.item)} ${!x ? 'removed' : !w ? `added, ${q(x)}` : `${q(w)} to ${q(x)}`}`; });
  if (col !== 'days') return [];
  const D = nice(id), each = (k, what, F) => Object.keys({ ...(gone ? was?.[k] : now[k]) }).flatMap(i => one(`${D}, ${what(i, was?.[k]?.[i] || now?.[k]?.[i])}`, F, was?.[k]?.[i] || null, now?.[k]?.[i] || null));
  return [...each('e', i => it(S.orders.get(i)?.item), [['made', 'sheets made'], ['wt', 'weight'], ['used', 'sheets used'], ['boxes', 'boxes made'], ['bad', 'spoiled sheets'], ['wip', 'in process'], ['out', 'boxes sent'], ['ob', 'old boxes used'], ['os', 'old sheets used'], ['t1', 'start'], ['t2', 'finish']]),
    ...each('x', (i, x) => `expense ${x?.cat || ''}`, [['cat', 'category'], ['amt', '₹'], ['note', 'note']]), ...each('c', i => `stock count of ${it(i)}`, [['s', 'sheets'], ['b', 'boxes']]),
    ...(now && 'raddi' in now && (was?.raddi ?? null) !== now.raddi ? [`${D}, raddi: ${v(was?.raddi)} to ${v(now.raddi)} kg`] : []), ...(now && 'closed' in now && !was?.closed !== !now.closed ? [`${D}: day ${now.closed ? 'closed' : 'reopened'}`] : [])];
}
let changeList = null, changeMax = 20;
const loadChanges = () => { changeList = null; changeMax = 20; Store.changes().then(L => { changeList = L.flatMap(c => changeLines(c).map(text => ({ at: new Date(c.at), who: c.who === 'register' ? 'The register' : c.who, text }))); liveNow(); }, e => { closeForm(); toast(why(e)); }); };
function changeHtml() {
  if (!changeList) return '<p>Loading…</p>'; if (!changeList.length) return '<p>No changes yet.</p>'; let d = '';
  return changeList.slice(0, changeMax).map(c => { const t = nice(iso(c.at)), head = t === d ? '' : `<h3>${d = t}</h3>`; return `${head}<p class="chg"><b>${c.at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}, ${esc(c.who)}</b><br>${esc(c.text)}</p>`; }).join('') + (changeList.length > changeMax ? '<button type="button" data-do="morechanges">Show more</button>' : '');
}
const copyBox = () => `<section class="zone"><div class="row between"><div><h2>Copy of all data</h2><p>Download a copy every week and keep it safe. You can also bring a copy back in.</p></div><div class="row"><button data-do="keep">Download a copy</button><button data-do="bring">Bring in a copy</button></div></div></section>`;

/* ---------- drawing the page ---------- */
const VIEWS = { summary: viewSummary, asks: viewAsks, entry: viewEntry, sheet: viewSheet, orders: viewOrders, factory: viewFactory, parties: viewParties, setup: viewSetup };
let home = ''; /* start page when the address names none: chosen once, so adding the first item does not move the person */
const route = () => { const h = location.hash.slice(1); if (!owner()) return ['orders', 'asks', 'sheet'].includes(h) ? h : 'entry'; if (h in VIEWS) return h; const v = home || (S.items.size ? 'entry' : 'setup'); if (mode === 'ready' && !sample) home = v; return v; };
function draw(force) {
  const a = document.activeElement;
  if (!force && a && $('#view').contains(a) && /INPUT|SELECT/.test(a.tagName)) { pending = true; return; }
  pending = false; cache.clear(); seen = Store.rev;
  const r = route(), nAsk = sample ? 0 : asks().length;
  document.querySelectorAll('nav a').forEach(n => n.hash.slice(1) === r ? n.setAttribute('aria-current', 'page') : n.removeAttribute('aria-current'));
  $('#state').textContent = sample ? 'Sample numbers' : { connecting: 'Connecting…', ready: 'Connected', lost: 'Not connected' }[mode];
  $('#banner').innerHTML = sample ? '<div class="wrap"><span><b>These are sample numbers.</b> Nothing here is saved.</span><button data-do="endsample">Leave the sample</button></div>'
    : (note ? `<div class="wrap"><span>${esc(note)}</span></div>` : '') + (nAsk && r !== 'asks' ? `<div class="wrap"><span><b>${owner() ? `${plural(nAsk, 'change')} waiting for approval` : bi(`${plural(nAsk, 'request')} waiting for approval`, 'मंज़ूरी बाकी है')}</b></span><button data-do="seeasks">${owner() ? 'See' : 'See / देखें'}</button></div>` : '');
  $('#view').innerHTML = !sample && mode === 'connecting' && !S.parties.size ? '<p class="sub">Loading the register…</p>' : VIEWS[r]();
}

/* ---------- forms ---------- */
const field = (id, label, hi, val, hint, o = {}) => `<div class="f" data-f="${id}"><label for="f-${id}">${label}${hi ? ` <span lang="hi">${hi}</span>` : ''}</label>${o.opts
  ? `<select id="f-${id}">${o.opts}</select>` : `<input id="f-${id}" ${o.type === 'date' ? `type="date"${o.later ? '' : ` max="${today()}"`}` : o.type === 'time' ? 'type="time"' : o.text ? 'type="text" maxlength="80"' : `type="text" inputmode="${o.dec ? 'decimal' : 'numeric'}"`} autocomplete="off" value="${esc(val ?? '')}">`}${hint ? `<p class="hint">${hint}</p>` : ''}<p class="e" role="alert"></p></div>`;
const size = (id, label, hi, v) => `<div class="f size" data-f="${id}"><label for="f-${id}">${label} <span lang="hi">${hi}</span></label><input id="f-${id}" type="text" inputmode="decimal" autocomplete="off" data-in="${v || ''}" value="${v ? dim(v) : ''}"><p class="e" role="alert"></p></div>`;
const BADSIZE = 'After the point, type one digit from 0 to 7. 8 sut is the next inch.';
/* A size that was not touched keeps its stored value, so an old item with a part of a sut is not changed by opening it. */
const untouched = id => { const el = $('#f-' + id); return !!el?.dataset.in && raw(id) === el.defaultValue; };
const measure = id => untouched(id) ? Number($('#f-' + id).dataset.in) : Calc.readSize(raw(id));
const raw = id => $('#f-' + id)?.value.trim() ?? '';
const num = id => { const s = raw(id).replace(/[०-९]/g, c => c.charCodeAt(0) - 0x966).replace(/[,\s]/g, ''); return s === '' ? null : /^-?\d*\.?\d+$|^-?\d+\.$/.test(s) ? Number(s) : NaN; };
const opt = (v, t, sel) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(t)}</option>`;
const HI = { 'Enter the party name.': 'पार्टी का नाम भरें।', 'This party is already in the list.': 'यह पार्टी पहले से है।', 'Enter the item name.': 'आइटम का नाम भरें।', 'This party already has an item with this name.': 'इस पार्टी में यह आइटम पहले से है।', 'Enter the size.': 'साइज़ भरें।', 'Too big. Check the number.': 'संख्या बहुत बड़ी है। फिर से देखें।', 'Choose GSM.': 'GSM चुनें।', 'Enter a whole number.': 'पूरी संख्या भरें।',
  'Choose an item.': 'आइटम चुनें।', 'Enter the number of boxes.': 'बॉक्स की संख्या भरें।', 'Choose a date.': 'तारीख चुनें।', 'Delivery cannot be before the order date.': 'डिलीवरी ऑर्डर की तारीख से पहले नहीं हो सकती।', 'Enter boxes or sheets.': 'बॉक्स या शीट भरें।', 'Enter kg. Type 0 if there was none.': 'किलो भरें। नहीं थी तो 0 लिखें।', 'Enter the amount in rupees.': 'रकम रुपये में भरें।',
  'Enter the sheets counted.': 'गिनी हुई शीट भरें।', 'Enter the boxes counted.': 'गिने हुए बॉक्स भरें।', 'Enter a percentage.': 'प्रतिशत भरें।', 'Enter a name.': 'नाम भरें।', 'Enter your name.': 'अपना नाम भरें।', 'Enter the password.': 'पासवर्ड भरें।' };
function fail(list) {
  document.querySelectorAll('#dlg .f,#gate .f').forEach(f => { f.classList.remove('bad'); f.querySelector('.e').textContent = ''; });
  list.forEach(({ f, m, hi = HI[m] }) => { const el = $(`#dlg [data-f=${f}],#gate [data-f=${f}]`); if (el) { el.classList.add('bad'); el.querySelector('.e').innerHTML = esc(m) + (hi ? `<br><span lang="hi">${esc(hi)}</span>` : ''); } });
  if (list.length) $('#f-' + list[0].f)?.focus(); return list.length > 0;
}
const actions = (save, del) => `<div class="act">${del ? `<button type="button" class="bad" data-do="del">${del}</button>` : ''}<button type="button" data-do="cancel">Cancel</button><button class="main" id="save">${save}</button></div>`;

/* ---------- the three small daily forms: sheets made, boxes made, boxes sent. Each saves on its own ---------- */
const tidy = e => ({ ...e, m: e.m.replace(/\d{4}-\d\d-\d\d/g, nice), hi: e.hi?.replace(/\d{4}-\d\d-\d\d/g, hiDate) });
const whyBox = () => direct(ui.day) ? '' : `<p class="note">${bi('This goes to the owner for approval.', 'यह मंज़ूरी के लिए मालिक के पास जाएगा।')}</p>${field('why', 'Reason, if needed', 'कारण', '', '', { text: 1 })}`;
const saver = en => actions(direct(ui.day) ? `${en} / सेव करें` : 'Send for approval / मंज़ूरी के लिए भेजें');
/* Shows the yellow warnings once. The second press on the same numbers saves. */
function ask2(st, key, warns) {
  if (!warns.length || st.ok === key) return false;
  $('#warn').innerHTML = warns.map(both).join('') + `<p><b>${bi('If this is right, press the button again.', 'सही है तो बटन फिर दबाएं।')}</b></p>`; st.ok = key; $('#save').textContent = direct(ui.day) || !Calc.PARTS[dlg?.kind] ? 'Save anyway / फिर भी सेव करें' : 'Send anyway / फिर भी भेजें'; $('#warn').scrollIntoView({ block: 'nearest' }); return true;
}
const f0 = o => Object.keys(o).length > 0;
/* What an entry was before this change. The last ten are kept. */
const hist = old => ({ h: [...(old.h || []).slice(-9), { at: new Date().toISOString(), ...Object.fromEntries([...Calc.FIELDS, 'ob', 'os', 'used', 'wip', 't1', 't2'].filter(f => old[f] != null && old[f] !== '').map(f => [f, old[f]])) }] });
function part(kind, fields) {
  const K = kind === 'made' ? ['made', 'wt', 't1', 't2'] : Calc.PARTS[kind], read = () => Object.fromEntries(K.map(f => [f, f[0] === 't' ? raw(f).slice(0, 5) : num(f)])), full = (a, v) => ({ ...(day(ui.day).e?.[a.id] || {}), ...v });
  return { draft: 1, read,
    html: a => { const x = findOrder(a.id), s = at(x, ui.day), has = kind === 'made' ? [['Boxes to make', nf(Math.max(0, x.need.toMake))], ['Sheets ready', nf(x.t.s)], ['Sheets to make', nf(x.need.short)]] : kind === 'boxes' ? [['Boxes to make', nf(Math.max(0, x.need.toMake))], ['Sheets ready', nf(s.s1)]] : [['Boxes ready', nf(s.b1)], ['Boxes to send', nf(Math.max(0, s.p1))]];
      return `<h2 id="dt">${PART[kind][0]} / <span lang="hi">${PART[kind][1]}</span></h2><p class="sub"><b>${esc(x.it.name)}</b>, ${esc(pname(x.it.party))}, order of ${nf(x.o.qty)} boxes. ${nice(ui.day)}.</p><div class="zone tight">${nums(has)}</div>${kind === 'made' && oldFor(x, ui.day) ? `<div style="margin-top:12px">${oldLine(x, ui.day)}</div>` : ''}${fields(a)}<div id="live"></div>${whyBox()}<div id="warn" role="alert"></div>${saver('Save')}`; },
    live: a => { const v = read(), ok = Object.fromEntries(Object.entries(v).map(([k, y]) => [k, typeof y === 'string' || (Number.isFinite(y) && y >= 0) ? y : null])), x = findOrder(a.id), s = findIn(Calc.book(x.it, orders(), daysWith(ui.day, { e: { [a.id]: ok }, c: null })), x, ui.day), r = s.r, sum = L => L.filter(([n], i) => !i || n).map(([n, w], i) => `${i ? (n < 0 ? ' − ' : ' + ') : ''}${nf(Math.abs(n))} ${w}`).join('');
      const eq = (b, t, w) => `<p>${b} = <b class="${t < 0 ? 'warnline' : ''}">${t < 0 ? '−' : ''}${nf(Math.abs(t))} ${w}</b></p>`;
      if (kind === 'sent') return eq(sum([[s.b0, 'boxes ready'], [r.boxes, 'made'], [r.fb, 'old stock'], [-r.out, 'sent']]), r.b0 + r.boxes + r.fb - r.out, 'boxes left');
      return eq(sum([[s.s0, 'sheets ready'], [r.made, 'made'], [r.fs, 'old stock'], [-r.boxes, 'boxes'], [-r.waste, 'spoiled']]), r.s0 + r.made + r.fs - r.cons, 'sheets for tomorrow') + (kind === 'boxes' && r.waste > 0 ? `<p class="small">The spoiled sheets weigh ${grams(r.scrapKg * 1000)}.</p>` : '') + (kind === 'made' && r.mins ? `<p class="small">Time worked: ${hm(r.mins)}</p>` : ''); },
    save: (a, st) => { const x = findOrder(a.id), typed = read(), key = JSON.stringify(typed), use = st.old?.key === key ? st.old.add : {}, v = { ...typed, ...use }, first = K[0];
      const test = v => Calc.check(x.it, orders(), days(), ui.day, a.id, full(a, v), limits(), kind, id => { const o = S.orders.get(id); return o ? S.items.get(o.item)?.name || '' : ''; }), c = test(v), past = ui.day < workday() ? [{ m: `This entry is for ${nice(ui.day)}, not for today.`, hi: `यह एंट्री ${hiDate(ui.day)} की है, आज की नहीं।` }] : [];
      /* Not enough boxes to send, or sheets to make boxes from: offer old stock. One press then saves both, on the same date. */
      const [f, q, w, hw] = kind === 'sent' ? ['ob', 'b', 'boxes', 'बॉक्स'] : kind === 'boxes' ? ['os', 's', 'sheets', 'शीट'] : [], need = f ? c.short[q] : 0, more = need > 0 && !use[f] && ui.day <= today() ? Calc.oldStock(x.bk, ui.day)[q] : 0;
      if (more > 0) {
        const all = kind === 'sent' ? c.row.out : c.row.cons, have = [`Only ${nf(all - need)} ${w} are ready. ${nf(more)} old ${w} are available.`, `सिर्फ ${nf(all - need)} ${hw} तैयार ${kind === 'sent' ? 'हैं' : 'है'}। पुराने स्टॉक में ${nf(more)} ${hw} हैं।`], add = { [f]: (full(a, {})[f] || 0) + need }, c2 = test({ ...typed, ...add });
        if (more < need) { fail([{ f: first, m: have[0], hi: have[1] }]); $('#warn').innerHTML = ''; st.ok = ''; return; }
        if (!c2.errors.length) { fail([]); st.offer = { key, add, ok: JSON.stringify({ ...typed, ...add }) }; st.ok = 'offer';
          $('#warn').innerHTML = [{ m: have[0], hi: have[1] }, ...past, ...c2.warns.map(tidy)].map(both).join('') + `<div class="offer"><button type="button" class="main" data-do="useold">${bi(`Use ${nf(need)} from old stock`, `पुराने स्टॉक से ${nf(need)} लें`)}</button><button type="button" data-do="${kind === 'sent' ? 'boxes' : 'made'}" data-id="${esc(a.id)}">${kind === 'sent' ? bi('I forgot to enter boxes made', 'बॉक्स बने भरना भूल गए') : bi('I forgot to enter sheets made', 'शीट बनी भरना भूल गए')}</button></div>`;
          $('#warn').scrollIntoView({ block: 'nearest' }); return; }
      }
      if (ui.day > today()) c.errors.push({ f: first, m: 'This date is in the future.', hi: 'यह तारीख अभी आई नहीं है।' });
      if (fail(c.errors.map(tidy))) { $('#warn').innerHTML = ''; st.ok = ''; return; }
      const old = day(ui.day).e?.[a.id]; if (old && !f0(use) && K.every(f => (old[f] ?? (f[0] === 't' ? '' : null)) === v[f])) return Promise.resolve();
      const W = [...past, ...c.warns.map(tidy)]; if (ask2(st, JSON.stringify(v), W)) return;
      const h = old && K.some(f => old[f] != null && old[f] !== '') ? hist(old) : {};
      return send(ui.day, { e: { [a.id]: direct(ui.day) ? { ...v, ...h } : v } }, raw('why')); } };
}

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
      if (!E.length && a.id) { const bad = broken(S.items.get(a.id), days(), orders(), { ...v, id: a.id }); if (bad) E.push({ f: bad.kind === 'b' ? 'b0' : 's0', m: `This does not fit the entry of ${nice(bad.date)}.` }); }
      if (fail(E)) { $('#warn').innerHTML = ''; st.ok = ''; return; }
      const odd = [['bl', 'Length'], ['bw', 'Width'], ['bh', 'Height']].filter(([f]) => (v[f] < 3 || v[f] >= 40) && !untouched(f)), key = JSON.stringify([v.bl, v.bw, v.bh]);
      if (odd.length && st.ok !== key) { $('#warn').innerHTML = odd.map(([f, l]) => `<p>${l} is ${words(v[f])}. Is this right?</p>`).join('') + '<p><b>If the numbers are right, press Save anyway.</b></p>'; $('#save').textContent = 'Save anyway'; st.ok = key; $('#warn').scrollIntoView({ block: 'nearest' }); return; }
      return put('items', a.id || uid(), v); } },
  order: { html: a => { const o = S.orders.get(a.id) || { item: a.item, date: route() === 'entry' ? ui.day : today() }, list = parties().map(p => { const L = items(p.id); return L.length ? `<optgroup label="${esc(p.name)}">${L.map(i => opt(i.id, i.name, o.item)).join('')}</optgroup>` : ''; }).join(''), used = a.id && findOrder(a.id)?.t.rows.length;
      return `<h2 id="dt">${a.id ? 'Change order' : 'Register an order'}</h2>${a.id ? `<p class="sub">${esc(S.items.get(o.item)?.name)}, ${esc(pname(S.items.get(o.item)?.party))}</p>` : field('item', 'Item', 'आइटम', '', '', { opts: '<option value="">Choose an item</option>' + list })}${field('qty', 'Boxes ordered', 'ज़रूरी बॉक्स', o.qty)}${field('date', 'Order date', 'तारीख', o.date, 'For an upcoming order, choose the day work should start.', { type: 'date', later: 1 })}${field('due', 'Expected delivery date', 'डिलीवरी की तारीख', o.due, 'Leave blank if you do not know it yet. It will show as "No date".', { type: 'date', later: 1 })}<div id="live"></div>${actions(a.id ? 'Save order' : 'Register order', a.id && !used ? 'Delete' : '')}`; },
    live: a => { const id = S.orders.get(a.id)?.item || raw('item'), it = S.items.get(id), qty = num('qty'); if (!it || !(qty > 0)) return '<p class="small">Choose the item and quantity to see the sheets needed.</p>'; const w = Calc.sheetWeight(it), f = bookOf(it).free;
      return nums([['Sheets needed', nf(qty)], ['Paper needed', kg(qty * w / 1000)]]) + `<p class="small" style="margin-top:8px">Sheet ${dim(it.w)} × ${dim(it.l)} ${UNIT}, ${nf(w, 1)} g.</p>${raw('date') > today() ? `<p style="margin-top:6px"><b>This is an upcoming order.</b> It is not counted in boxes to make until ${nice(raw('date'))}. On that day it moves to Pending by itself.</p>` : ''}${!a.id && (f.s || f.b) ? `<p style="margin-top:6px"><b>Old stock of this item: ${stockWords(f.s, f.b)}.</b> ${raw('date') > today() ? 'You can use it in Daily entry when the order starts.' : 'You can use it in Daily entry after you register the order.'}</p>` : ''}`; },
    save: a => { const old = S.orders.get(a.id), item = old?.item || raw('item'), qty = num('qty'), date = raw('date'), due = raw('due') || null, E = [], first = a.id && findOrder(a.id)?.t.rows[0]?.date, id = a.id || uid();
      if (!S.items.has(item)) E.push({ f: 'item', m: 'Choose an item.' }); if (!(Number.isInteger(qty) && qty > 0)) E.push({ f: 'qty', m: 'Enter the number of boxes.' }); if (!date) E.push({ f: 'date', m: 'Choose a date.' }); else if (first && date > first) E.push({ f: 'date', m: `Work started on ${nice(first)}. Choose that day or earlier.` });
      if (due && date && due < date) E.push({ f: 'due', m: 'Delivery cannot be before the order date.' });
      if (!E.length && a.id && qty !== old.qty) { const p = broken(S.items.get(item), days(), orders().map(o => o.id === a.id ? { ...o, qty } : o)); if (p) E.push({ f: 'qty', m: `This does not fit the entry of ${nice(p.date)}.` }); }
      if (fail(E)) return; a.made = a.id ? '' : id; return put('orders', id, { item, qty, date, due }); },
    del: a => drop('orders', a.id) },
  due: { html: a => { const x = findOrder(a.id); return `<h2 id="dt">Delivery date</h2><p class="sub">${esc(x.it.name)}, order of ${nf(x.o.qty)} boxes</p>${field('due', 'Expected delivery date', 'डिलीवरी की तारीख', x.o.due, '', { type: 'date', later: 1 })}${actions('Save date')}`; },
    save: a => { const due = raw('due'), o = S.orders.get(a.id); if (fail(!due ? [{ f: 'due', m: 'Choose a date.' }] : due < o.date ? [{ f: 'due', m: 'Delivery cannot be before the order date.' }] : [])) return; return put('orders', a.id, { due }); } },
  /* Old stock used for an order on the day that is open. It is part of the day's entry. */
  old: { draft: 1,
    html: a => { const x = findOrder(a.id), v = day(ui.day).e?.[a.id] || {}, k = Calc.oldStock(x.bk, ui.day), mb = k.b + (v.ob || 0), ms = k.s + (v.os || 0), isNew = !v.ob && !v.os, b = isNew ? Math.min(mb, x.need.toMake) : v.ob, s = isNew ? Math.min(ms, Math.max(0, x.need.short - b)) : v.os;
      return `<h2 id="dt">Old stock / <span lang="hi">पुराना स्टॉक</span></h2><p class="sub"><b>${esc(x.it.name)}</b>, ${esc(pname(x.it.party))}, order of ${nf(x.o.qty)} boxes. ${nice(ui.day)}.</p><div class="zone tight">${nums([['Old boxes', nf(mb)], ['Old sheets', nf(ms)], ['Boxes to make', nf(x.need.toMake + (v.ob || 0))]])}</div>
      <div class="g2">${mb ? field('ob', 'Old boxes to use', 'पुराने बॉक्स', b) : ''}${ms ? field('os', 'Old sheets to use', 'पुरानी शीट', s) : ''}</div><div id="live"></div>${whyBox()}<div id="warn" role="alert"></div>${saver('Use old stock')}`; },
    live: a => { const x = findOrder(a.id), v = day(ui.day).e?.[a.id] || {}, b = num('ob') || 0; return `<p>${bi(`Boxes to make after this: <b>${nf(Math.max(0, x.need.toMake + (v.ob || 0) - b))}</b>`, 'इसके बाद बनाने के बॉक्स')}</p>`; },
    save: (a, st) => { const x = findOrder(a.id), was = day(ui.day).e?.[a.id], v = was || {}, k = Calc.oldStock(x.bk, ui.day), F = ['ob', 'os'].filter(f => $('#f-' + f)), n = Object.fromEntries(F.map(f => [f, num(f) ?? 0])), E = [], W = [];
      for (const f of F) { const max = (f === 'ob' ? k.b : k.s) + (v[f] || 0); if (!Number.isInteger(n[f]) || n[f] < 0) E.push({ f, m: 'Enter a whole number.' }); else if (n[f] > max) E.push({ f, m: `Only ${oldWords(f === 'os' ? max : 0, f === 'ob' ? max : 0) || 'none'} are available.`, hi: `पुराने स्टॉक में सिर्फ ${nf(max)} हैं।` }); }
      if (!F.length) E.push({ f: 'ob', m: 'No old stock is left.' }); if (!E.length && F.every(f => !n[f]) && !v.ob && !v.os) E.push({ f: F[0], m: 'Enter boxes or sheets.' });
      if (!E.length) { const p = broken(x.it, daysWith(ui.day, { e: { [a.id]: n } })); if (p) E.push({ f: F[0], m: p.kind === 'old' ? `There is not enough old stock on ${nice(p.date)}.` : `This does not fit the entry of ${nice(p.date)}.`, hi: `यह ${hiDate(p.date)} की एंट्री से मेल नहीं खाता।` }); }
      if (fail(E)) { $('#warn').innerHTML = ''; st.ok = ''; return; } if (F.every(f => n[f] === (v[f] || 0))) return Promise.resolve();
      const left = x.need.toMake + (v.ob || 0); if (ui.day < workday()) W.push({ m: `This entry is for ${nice(ui.day)}, not for today.`, hi: `यह एंट्री ${hiDate(ui.day)} की है, आज की नहीं।` }); if (n.ob > left) W.push({ m: `Only ${nf(left)} boxes are left to make. You are using ${nf(n.ob)}.`, hi: `सिर्फ ${nf(left)} बॉक्स बनाने बाकी हैं। आप ${nf(n.ob)} ले रहे हैं।` });
      if (ask2(st, JSON.stringify(n), W)) return; return send(ui.day, { e: { [a.id]: direct(ui.day) && (v.ob || v.os) ? { ...n, ...hist(was) } : n } }, raw('why')); },
    del: a => { const patch = { e: { [a.id]: { ob: null, os: null } } }, p = broken(S.items.get(S.orders.get(a.id).item), daysWith(ui.day, patch)); if (p) { toast(`Cannot delete. The entry of ${nice(p.date)} needs this stock.`); return; } return remove(ui.day, patch); } },
  /* Old stock added on the order itself, before 2 Jan 2027. It can only be removed. */
  oldstock: {
    del: a => { const [id, k] = a.id.split('|'), x = findOrder(id), p = broken(x.it, days(), orders().map(o => o.id === id ? merge(o, { take: { [k]: null } }) : o)); if (p) { toast(`Cannot remove. The entry of ${nice(p.date)} needs this stock.`); return; } return put('orders', id, { take: { [k]: null } }); } },
  made: part('made', a => { const x = findOrder(a.id), v = entryOf(x, ui.day), now = f => `<button type="button" class="now" data-do="now" data-for="${f}">Now / अभी</button>`; return `<div class="g2">${field('made', 'Sheets made', 'शीट बनी', v.made)}${field('wt', 'Weight of one sheet (g)', 'शीट का वज़न', v.wt, '', { dec: 1 })}</div><p class="small" style="margin-top:-8px">Weigh 5 full sheets before cutting and enter the average.</p>
      <div class="g2">${field('t1', 'Start time', 'शुरू', v.t1, '', { type: 'time' })}${field('t2', 'Finish time', 'खत्म', v.t2, '', { type: 'time' })}</div><div class="g2 nows">${now('t1')}${now('t2')}</div>`; }),
  boxes: part('boxes', a => { const v = entryOf(findOrder(a.id), ui.day); return `<div class="g2">${field('boxes', 'Boxes made', 'बॉक्स बने', v.boxes)}${field('bad', 'Spoiled sheets', 'खराब शीट', v.bad)}</div><p class="small" style="margin-top:-8px">${bi('Type 0 if no sheet was spoiled.', 'कोई शीट खराब नहीं तो 0 लिखें।')}</p>`; }),
  sent: part('sent', a => field('out', 'Boxes sent', 'बॉक्स भेजे', entryOf(findOrder(a.id), ui.day).out)),
  entry: { del: a => { const p = broken(S.items.get(S.orders.get(a.id).item), daysWith(ui.day, { e: { [a.id]: null } })); if (p) { toast(`Cannot delete. It would not fit the entry of ${nice(p.date)}.`); return; } return remove(ui.day, { e: { [a.id]: null } }); } },
  raddi: { draft: 1, html: () => `<h2 id="dt">Raddi on ${nice(ui.day)}</h2>${field('raddi', 'Total raddi (kg)', 'कुल रद्दी', day(ui.day).raddi, 'One weight for the whole factory, all parties together: cutting, printing, folding and gluing.', { dec: 1 })}${whyBox()}${saver('Save raddi')}`,
    del: () => remove(ui.day, { raddi: null }),
    save: () => { const v = num('raddi'); if (fail(v >= 0 && v !== null ? [] : [{ f: 'raddi', m: 'Enter kg. Type 0 if there was none.' }])) return; if (v === day(ui.day).raddi) return Promise.resolve(); return send(ui.day, { raddi: v }, raw('why')); } },
  expense: { draft: 1, html: a => { const x = day(ui.day).x?.[a.id] || {}; return `<h2 id="dt">Expense on ${nice(ui.day)}</h2>${field('cat', 'Category', 'किस पर', '', '', { opts: CATS.map(c => opt(c, c, x.cat)).join('') })}${field('amt', 'Amount (₹)', 'रकम', x.amt, '', { dec: 1 })}${field('note', 'Note, if needed', 'नोट', x.note, '', { text: 1 })}${whyBox()}${saver('Save expense')}`; },
    save: a => { const amt = num('amt'); if (fail(amt > 0 ? [] : [{ f: 'amt', m: 'Enter the amount in rupees.' }])) return; return send(ui.day, { x: { [a.id || uid()]: { cat: raw('cat'), amt, note: raw('note') } } }, raw('why')); },
    del: a => remove(ui.day, { x: { [a.id]: null } }) },
  count: { html: a => { const it = S.items.get(a.id), c = day(ui.day).c?.[a.id]; return `<h2 id="dt">Count stock</h2><p class="sub">${esc(it.name)}, at the end of ${nice(ui.day)}. Count after all entries of the day are in.</p><div id="live"></div><div class="g2">${field('cs', 'Sheets counted', 'शीट गिनी', c?.s)}${field('cb', 'Boxes counted', 'बॉक्स गिने', c?.b)}</div>${actions('Save count', c ? 'Delete' : '')}`; },
    live: a => { const it = S.items.get(a.id), D = days().filter(d => d.date <= ui.day).map(d => d.date === ui.day ? { ...d, c: null } : d), L = Calc.book(it, orders(), D), s = num('cs'), b = num('cb'); return nums([['Sheets in register', nf(L.s)], ['Boxes in register', nf(L.b)], ['Sheet difference', Number.isFinite(s) && s !== null ? sign(s - L.s, 0) || '0' : '–', s !== null && s < L.s ? 'loss' : ''], ['Box difference', Number.isFinite(b) && b !== null ? sign(b - L.b, 0) || '0' : '–', b !== null && b < L.b ? 'loss' : '']]); },
    save: a => { const s = num('cs'), b = num('cb'), E = []; if (day(ui.day).closed) E.push({ f: 'cs', m: `${nice(ui.day)} is closed. Reopen it first.` }); if (!(Number.isInteger(s) && s >= 0)) E.push({ f: 'cs', m: 'Enter the sheets counted.' }); if (!(Number.isInteger(b) && b >= 0)) E.push({ f: 'cb', m: 'Enter the boxes counted.' });
      if (!E.length) { const bad = broken(S.items.get(a.id), daysWith(ui.day, { c: { [a.id]: { s, b } } })); if (bad) E.push({ f: bad.kind === 'b' ? 'cb' : 'cs', m: `Later entries on ${nice(bad.date)} need more stock than this.` }); }
      if (fail(E)) return; return put('days', ui.day, { c: { [a.id]: { s, b } } }); },
    del: a => { const bad = broken(S.items.get(a.id), daysWith(ui.day, { c: { [a.id]: null } })); if (bad) { toast(`Cannot delete. It would not fit the entry of ${nice(bad.date)}.`); return; } return put('days', ui.day, { c: { [a.id]: null } }); } },
  limits: { html: () => { const L = limits(); return `<h2 id="dt">Limits</h2>${field('wt', 'Weight away from sheet weight (%)', '', L.wt, '', { dec: 1 })}${field('over', 'Boxes over the order (%)', '', L.over, '', { dec: 1 })}${actions('Save limits')}`; },
    save: () => { const v = { wt: num('wt'), over: num('over') }; if (fail(Object.keys(v).filter(f => !(v[f] >= 0 && v[f] !== null)).map(f => ({ f, m: 'Enter a percentage.' })))) return; return put('settings', 'limits', v); } },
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
  if (d?.orders) { const of = c => Object.entries(d[c] || {}).map(([id, v]) => ({ ...v, id })); for (const { id, take } of Calc.convert(of('items'), of('orders'), of('days').map(x => ({ ...x, date: x.id })))) d.orders[id].take = take; } /* a copy from before 30 Dec 2026 */
  const L = d && typeof d === 'object' ? DATA.flatMap(c => Object.entries(d[c] || {}).map(([id, v]) => [c + '/' + id, v])) : [];
  if (!L.length) { fail([{ f: 'file', m: 'This is not a copy of the register.' }]); throw { code: 'bad_file' }; }
  const b = $('#save'), old = b.textContent;
  try { for (const [i, [key, v]] of L.entries()) { b.textContent = `Bringing in ${i + 1} of ${L.length}`; await Store.doc(key).set(v); } } finally { b.textContent = old; }
}
function openForm(kind, args, vals) {
  const F = FORMS[kind], key = F.draft && draftKey(kind, args.id), kept = key && draft.get(key); dlg = { kind, args, st: {}, key }; const el = $('#dlg'); el.innerHTML = `<form novalidate>${F.html(args)}</form>`; dlg.label = $('#save')?.textContent;
  for (const [k, v] of Object.entries(vals || kept || {})) { const f = document.getElementById(k); if (f) f.value = v; }
  if (kept) $('#dt').insertAdjacentHTML('afterend', `<p class="note">${bi('These numbers were typed before but not saved. Check them, then save.', 'ये संख्याएं सेव नहीं हुई थीं। देखकर सेव करें।')}</p>`);
  liveNow(); if (!el.open) el.showModal(); (el.querySelector('.f input,.f select'))?.focus();
}
function liveNow() { const L = $('#live'); if (L && FORMS[dlg?.kind]?.live) L.innerHTML = FORMS[dlg.kind].live(dlg.args); }
function closeForm() { dlg = null; $('#dlg').close(); $('#dlg').innerHTML = ''; draw(true); }
async function run(fn, done) {
  let job; try { job = fn(); if (!job) return; } catch (e) { console.error(e); toast('Something went wrong. Nothing was saved.'); return; }
  const b = $('#save'); if (b) b.disabled = true;
  try { const said = await job, d = dlg, after = d && FORMS[d.kind].after; if (d?.key) draft.drop(d.key); closeForm(); toast(typeof said === 'string' ? said : done); after?.(d.args); } catch (e) { if (b) b.disabled = false; toast(why(e)); }
}

/* ---------- copy and download ---------- */
function summary() {
  const d = day(ui.day), L = [`Production, ${nice(ui.day)}`], T = [];
  for (const x of allOrders().filter(x => Calc.runningOn(x.t, ui.day))) { const a = at(x, ui.day), r = a.r; if (r) T.push(r);
    L.push(`${x.it.name} (${pname(x.it.party)}), order ${nf(x.o.qty)}: ${r ? `sheets made ${nf(r.made)}, boxes made ${nf(r.boxes)}, spoiled ${nf(r.waste)}, sent ${nf(r.out)}.${r.t1 ? ` ${clock(r.t1)} to ${clock(r.t2)}.` : ''}` : 'no work today.'} Closing: ${nf(a.s1)} sheets, ${nf(a.b1)} boxes. To make ${nf(Math.max(0, a.m1))}, to send ${nf(Math.max(0, a.p1))}.`); }
  const t = Calc.total(T); L.push(`Total: ${nf(t.made)} sheets made (${kg(t.madeKg)}), ${nf(t.boxes)} boxes made (${kg(t.boxKg)}), ${nf(t.out)} sent (${kg(t.outKg)}).`, `Spoiled: ${nf(t.waste)} sheets, ${grams(t.scrapKg * 1000)}.`, (x => `${owner() ? `Wastage expected: ${kg(x.exp)}. ` : ''}Raddi: ${x.real === null ? 'not entered' : kg(x.real) + (owner() ? `, ${moreLess(x.real - x.exp)}` : '')}.`)(wasteIn(ui.day, ui.day).list[0] || { exp: 0, real: null }), `Expenses: ₹${nf(live(d.x).reduce((a, [, x]) => a + x.amt, 0))}.`);
  return L.join('\n');
}
async function copy() { try { await navigator.clipboard.writeText(summary()); toast('Copied. Paste it in WhatsApp.'); } catch { toast('Copying is blocked in this browser.'); } }
function csv() {
  const [a, z] = span(), q = v => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }, r2 = v => Math.round(v * 100) / 100;
  const one = route() === 'orders' && ui.order, wide = one || route() === 'summary', R = [], H = ['Date / तारीख', 'Party / पार्टी', 'Item / आइटम', 'Order boxes / ऑर्डर के बॉक्स', 'Order date / ऑर्डर की तारीख', 'Delivery date / डिलीवरी की तारीख', 'Status now / अभी की स्थिति', 'Box size (inch.sut) / बॉक्स साइज़', 'Sheet size (inch.sut) / शीट साइज़', 'Top GSM / ऊपर का GSM', 'Middle GSM / बीच का GSM', 'Bottom GSM / नीचे का GSM', 'Start / शुरू', 'Finish / खत्म', 'Minutes / मिनट', 'Opening sheets / शुरू की शीट', 'Sheets made / शीट बनी', 'Sheets from old stock / पुरानी शीट', 'Spoiled sheets / खराब शीट', 'Closing sheets / बची शीट', 'Opening boxes / शुरू के बॉक्स', 'Boxes made / बॉक्स बने', 'Boxes from old stock / पुराने बॉक्स', 'Boxes sent / बॉक्स भेजे', 'Closing boxes / बचे बॉक्स', 'Opening boxes to make / शुरू में बनाने बाकी', 'Closing boxes to make / अंत में बनाने बाकी', 'Opening boxes to send / शुरू में भेजने बाकी', 'Closing boxes to send / अंत में भेजने बाकी', 'Spoiled sheets g / खराब शीट का वज़न, ग्राम', 'Sheet should weigh g / शीट का सही वज़न, ग्राम', 'Weight entered g / भरा हुआ वज़न, ग्राम', 'Weight used g / हिसाब में लिया वज़न, ग्राम', 'Sheets made kg / शीट बनी, किलो', 'Boxes made kg / बॉक्स बने, किलो', 'Boxes sent kg / बॉक्स भेजे, किलो'];
  const list = one ? [findOrder(ui.order)].filter(Boolean) : allOrders(route() === 'parties' ? items(ui.party, true) : undefined);
  for (const x of list) for (const { it, t, o } of [x]) for (const r of t.rows) if (wide || (r.date >= a && r.date <= z)) R.push([r.date, pname(it.party), it.name, o.qty, o.date, o.due || '', `${status(x)} / ${HINDI[status(x)]}`, it.bl ? [it.bl, it.bw, it.bh].map(dim).join(' x ') : '', [it.w, it.l].map(dim).join(' x '), ...Calc.layers(it).map(x => x ?? ''), r.t1, r.t2, r.t1 ? r.mins : '', r.s0, r.made, r.fs, r.waste, r.s1, r.b0, r.boxes, r.fb, r.out, r.b1, ...[r.make0, r.make1, r.send0, r.send1].map(v => Math.max(0, v)), r2(r.scrapKg * 1000), r2(Calc.sheetWeight(it)), r.wt ?? '', r2(r.aw), r2(r.madeKg), r2(r.boxKg), r2(r.outKg)]);
  if (!R.length) { toast('No entries in this period.'); return; }
  R.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)); let text = '\ufeff' + [H, ...R].map(x => x.map(q).join(',')).join('\r\n');
  if (route() === 'factory') text += '\r\n\r\n' + [['Date / तारीख', 'Raddi kg / रद्दी, किलो', 'Expense / खर्च', 'Amount / रकम', 'Note / नोट'], ...days().filter(d => d.date >= a && d.date <= z).sort((x, y) => (x.date < y.date ? -1 : 1)).flatMap(d => { const X = live(d.x); return X.length ? X.map(([, x], i) => [d.date, i ? '' : d.raddi ?? '', x.cat, x.amt, x.note || '']) : [[d.date, d.raddi ?? '', '', '', '']]; })].map(x => x.map(q).join(',')).join('\r\n');
  Store.download(`register-${today()}${sample ? '-sample' : ''}.csv`, text);
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-do]'); if (!b) return; const k = b.dataset.do, id = b.dataset.id;
  if (k === 'cancel') { if (dlg?.key) draft.drop(dlg.key); closeForm(); }
  else if (k === 'del') { if (b.dataset.sure) run(() => FORMS[dlg.kind].del(dlg.args), 'Deleted'); else { b.dataset.sure = 1; b.textContent = 'Tap again to delete'; } }
  else if (k === 'erase') { if (b.dataset.sure) FORMS[b.dataset.kind].del({ id })?.then(said => toast(typeof said === 'string' ? said : 'Deleted'), x => toast(why(x))); else { b.dataset.sure = 1; b.textContent = 'Tap again / फिर दबाएं'; } }
  else if (k === 'peek') { ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id); draw(true); }
  else if (k === 'seeasks') location.hash = 'asks'; else if (k === 'print') print();
  else if (k === 'planprev' || k === 'plannext') { ui.plan = shift(ui.plan, k === 'planprev' ? -1 : 1); draw(true); }
  else if (k === 'saveplan' || k === 'printsheet') { const wrong = [...document.querySelectorAll('#view [data-q]')].filter(f => !readQ(f))[0]; if (wrong) { wrong.focus(); return; } b.disabled = true; savePlan().then(n => { if (k === 'printsheet') print(); else if (n) toast('List saved. / सूची सेव हुई।'); }, x => { draw(true); toast(why(x)); }); }
  else if (k === 'yes' || k === 'no') { b.disabled = true; Store.decide(id, b.dataset.at, k === 'yes', seen).then(() => toast(k === 'yes' ? 'Approved. The numbers are changed.' : 'Closed. The numbers stay as they were.'), x => { draw(true); toast(why(x)); }); }
  else if (k === 'takeback') Store.takeBack(id).then(() => toast('Taken back. / वापस लिया।'), x => toast(why(x)));
  else if (k === 'morechanges') { changeMax += 20; liveNow(); }
  else if (k === 'oldtoday') { ui.day = workday(); openForm('old', { id }); }
  else if (k === 'useold') { const { args, kind, st } = dlg; st.old = st.offer; st.ok = st.offer.ok; run(() => FORMS[kind].save(args, st), 'Saved'); }
  else if (k === 'goday') { ui.day = b.dataset.day; location.hash = 'entry'; }
  else if (k === 'sample') startSample(); else if (k === 'endsample') endSample();
  else if (k === 'prev' || k === 'next') { ui.day = shift(ui.day, k === 'prev' ? -1 : 1); draw(true); }
  else if (k === 'open') { ui.order = id; if (location.hash === '#orders') { draw(true); scrollTo(0, 0); } else location.hash = 'orders'; }
  else if (k === 'back') { ui.order = ''; draw(true); } else if (k === 'olist') { ui.olist = id; draw(true); if (b.dataset.jump) $('#orders-table')?.scrollIntoView({ behavior: 'smooth' }); }
  else if (k === 'now') { const f = $('#f-' + b.dataset.for), t = new Date(); f.value = `${pad(t.getHours())}:${pad(t.getMinutes())}`; f.dispatchEvent(new Event('input', { bubbles: true })); }
  else if (k === 'finish') { if (b.dataset.sure) put('orders', id, { done: today() }).then(() => toast('Order marked complete.'), y => toast(why(y))); else { b.dataset.sure = 1; b.textContent = 'Tap again to mark complete'; } }
  else if (k === 'unfinish') put('orders', id, { done: null }).then(() => toast('Order opened again.'), y => toast(why(y)));
  else if (k === 'stockof') { ui.party = id; location.hash = 'parties'; scrollTo(0, 0); }
  else if (k === 'pick') { ui.party = id; draw(true); } else if (k === 'copy') copy(); else if (k === 'csv') csv();
  else if (k === 'close' && !b.dataset.sure && closeWarnings().length) { $('#closewarn').innerHTML = closeWarnings().map(([m, hi]) => both({ m, hi })).join(''); b.dataset.sure = 1; b.textContent = 'Close anyway / फिर भी बंद करें'; }
  else if (k === 'close') put('days', ui.day, { closed: new Date().toISOString() }).then(() => toast('Day closed.'), x => toast(why(x)));
  else if (k === 'reopen') { if (b.dataset.sure) put('days', ui.day, { closed: null }).then(() => toast('Day reopened.'), x => toast(why(x))); else { b.dataset.sure = 1; b.textContent = 'Tap again to reopen'; } }
  else if (k === 'signout') Store.logout();
  else if (k === 'keep') Store.download(`register-copy-${today()}.json`, JSON.stringify({ saved: new Date().toISOString(), register: Store.everything() }, null, 1), 'application/json');
  else if (k === 'unperson') { if (b.dataset.sure) Store.people.remove(id).then(() => { toast('Login removed.'); loadPeople(); }, x => toast(why(x))); else { b.dataset.sure = 1; b.textContent = 'Tap again to remove'; } }
  else if (FORMS[k]?.html) openForm(k, { id, party: b.dataset.party, item: b.dataset.item });
});
$('#dlg').addEventListener('submit', e => { e.preventDefault(); const { kind, args, st } = dlg; run(() => FORMS[kind].save(args, st), 'Saved'); });
$('#view').addEventListener('input', e => { const f = e.target.closest('#gate .f.bad'); if (f) { f.classList.remove('bad'); f.querySelector('.e').textContent = ''; } });
$('#dlg').addEventListener('input', e => { liveNow(); if (dlg?.key) draft.set(dlg.key, Object.fromEntries([...document.querySelectorAll('#dlg .f input,#dlg .f select')].map(x => [x.id, x.value]))); const f = e.target.closest('.f.bad'); if (f) { f.classList.remove('bad'); f.querySelector('.e').textContent = ''; } if (dlg?.st.ok) { dlg.st.ok = ''; $('#warn').innerHTML = ''; $('#save').textContent = dlg.label; } });
$('#dlg').addEventListener('cancel', e => { e.preventDefault(); closeForm(); });
document.addEventListener('change', e => {
  const t = e.target; if (t.id === 'day' && t.value) { ui.day = t.value > today() ? today() : t.value; draw(true); }
  else if (t.id === 'plan' && t.value) { ui.plan = t.value; draw(true); }
  else if (t.dataset?.q) readQ(t);
  else if (t.dataset?.tick) { const id = t.dataset.tick; note1(id, t.checked); draw(true); document.querySelector(`[data-tick="${CSS.escape(id)}"]`)?.focus(); }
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
