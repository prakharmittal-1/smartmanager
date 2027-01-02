/* Calculations for the sheet to box register. No page code here, so it can be tested alone.
   Entries are kept per day and per order: day.e[orderId] = {made, wt, t1, t2, boxes, bad, out, os, ob}. bad = spoiled sheets. os and ob = old sheets and old boxes used for the order that day.
   Entries saved before 30 Dec 2026 have used (sheets used) and wip (still in process) in place of bad. They are read as they were meant.
   Openings are never typed: each day starts from the last closing. */
(function (root) {
  const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  /* The three small forms of an order, and what each one asks */
  const PARTS = { made: ['made', 'wt'], boxes: ['boxes', 'bad'], sent: ['out'] }, FIELDS = Object.values(PARTS).flat();

  /* Sheet size from the client's box measurement, all in inches.
     Sheet width = box width + box height. Sheet length = 2 x (box length + box width) + 1.5 for the joint. */
  const JOINT = 1.5, tidy = v => Math.round(v * 1e4) / 1e4;
  const sheetSize = (bl, bw, bh) => ({ w: tidy(bw + bh), l: tidy(2 * (bl + bw) + JOINT) });

  /* Sizes are typed and shown as inch.sut: 16.2 is 16 inches and 2 sut, not a decimal. 8 sut = 1 inch, so the digit is 0 to 7.
     readSize gives inches, null when empty and NaN when it is not a size. */
  const SUT = 8;
  const readSize = s => { s = String(s ?? '').trim().replace(/[०-९]/g, c => c.charCodeAt(0) - 0x966); if (!s) return null; const m = /^(\d*)(?:\.([0-7]?))?$/.exec(s); return m && (m[1] || m[2]) ? Number(m[1] || 0) + Number(m[2] || 0) / SUT : NaN; };
  const inSut = v => Math.round(v * SUT * 100) / 100;
  const showSize = v => { const t = inSut(v); return Number.isInteger(t) ? `${Math.floor(t / SUT)}.${t % SUT}` : `${t} sut`; };

  /* One corrugated sheet is made from 3.5 times its own area of paper: top 1, wavy middle 1.5, bottom 1.
     Weight in grams = area x (top GSM + 1.5 x middle GSM + bottom GSM) / 1,550 (square inches in a square metre).
     With the same GSM in all layers this is area x 3.5 x GSM / 1,550. */
  const WAVE = 1.5, PLY = 2 + WAVE;
  const layers = it => [it.g1 ?? it.gsm, it.g2 ?? it.gsm, it.g3 ?? it.gsm];
  const paperArea = it => n(it.w) * n(it.l) * PLY;
  const sheetWeight = it => { const [a, b, z] = layers(it).map(n); return (n(it.w) * n(it.l) * (a + WAVE * b + z)) / 1550; };

  /* Minutes between two clock times. A finish before the start means the job ran past midnight. */
  const mins = (a, b) => { const p = t => { const m = /^(\d\d):(\d\d)/.exec(t || ''); return m ? m[1] * 60 + +m[2] : null; }, x = p(a), y = p(b); return x === null || y === null ? null : (y - x + 1440) % 1440; };

  /* Weight in kg of old stock, always from the calculated sheet weight */
  const oldKg = bk => ({ s: (Math.max(0, bk.free.s) * bk.calc) / 1000, b: (Math.max(0, bk.free.b) * boxWeight(bk.calc)) / 1000 });
  /* One box in g: the sheet it is made from, less the expected wastage */
  const boxWeight = sheet => Math.max(0, sheet - WASTE_G);
  /* Average weight of [how many, weight of one] */
  const mix = (...L) => { const P = L.filter(([k]) => k > 0), k = P.reduce((a, p) => a + p[0], 0); return k ? P.reduce((a, p) => a + p[0] * p[1], 0) / k : 0; };
  const KEYS = ['made', 'cons', 'boxes', 'out', 'expd', 'waste', 'expKg', 'usedKg', 'wasteKg', 'heavyKg', 'scrapKg', 'madeKg', 'boxKg', 'outKg', 'mins'];
  const byDate = (x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
  /* Old stock added on the order itself. This is how it was kept before 2 Jan 2027. Now it is in the day's entry, as os and ob. */
  const taken = o => Object.entries(o.take || {}).filter(([, x]) => x).map(([id, x]) => ({ id, date: x.date, s: n(x.s), b: n(x.b) })).sort(byDate);

  /* Runs one item, with all its orders, through every day. Every order keeps its own ledger:
       sheets   opening + made + added from old stock - boxes made - spoiled = closing
       boxes    opening + made + added from old stock - sent = closing
       to make  boxes ordered, less boxes made or added from old stock, day by day
       to send  boxes ordered, less boxes sent, day by day
     Old stock of the item = its opening stock and what finished orders left over. An order gets it only when a person uses it for that order:
     os and ob in the entry of the day, or order.take = {id: {date, s, b}} from before 2 Jan 2027. */
  function book(it, orders, days) {
    const calc = sheetWeight(it), mine = orders.filter(o => o.item === it.id).sort((x, y) => byDate(x, y) || (x.id < y.id ? -1 : 1));
    const O = new Map(mine.map(o => [o.id, { o, rows: [], s: 0, b: 0, left: 0, out: 0, boxes: 0, fs: 0, fb: 0, leftS: 0, leftB: 0, gs: 0, gb: 0, end: '' }])), rows = [], used = o => days.filter(d => d.e && d.e[o.id] && (n(d.e[o.id].os) || n(d.e[o.id].ob))).map(d => ({ date: d.date, s: n(d.e[o.id].os), b: n(d.e[o.id].ob) })),
      takes = mine.flatMap(o => [...taken(o), ...used(o)].map(x => ({ ...x, t: O.get(o.id) })));
    const free = { s: n(it.s0), b: n(it.b0) }, D = new Map(days.map(d => [d.date, d])); let last = null;
    const all = k => free[k] + [...O.values()].reduce((a, t) => a + t[k], 0), goal = t => Math.max(0, n(t.o.qty) - t.boxes - t.fb);
    const dates = new Set([...mine.map(o => o.done).filter(Boolean), ...takes.map(x => x.date)]); for (const d of days) if ((d.c && d.c[it.id]) || mine.some(o => d.e && d.e[o.id])) dates.add(d.date);
    for (const date of [...dates].sort()) {
      const d = D.get(date) || { date }, E = new Map(mine.filter(o => d.e && d.e[o.id]).map(o => [o.id, d.e[o.id]])), c = d.c && d.c[it.id], W = [...E.values()].filter(v => n(v.wt) > 0);
      if (W.length) { const q = v => n(v.made) || 1; last = W.reduce((a, v) => a + v.wt * q(v), 0) / W.reduce((a, v) => a + q(v), 0); }
      const R = { date, has: E.size > 0, counted: !!c, wt: W.length ? last : null, ds: 0, db: 0, low: false }, today = new Map(), late = [];
      for (const k of KEYS) R[k] = 0;
      const line = (t, v = {}, add = { s: 0, b: 0 }, has = false) => {
        const made = n(v.made), boxes = n(v.boxes), out = n(v.out), s0 = t.s, b0 = t.b, make0 = goal(t), send0 = n(t.o.qty) - t.out; let waste = n(v.bad);
        if (!isNum(v.bad) && (isNum(v.used) || isNum(v.wip))) { const left = isNum(v.wip) ? v.wip : 0; waste = t.left + n(v.used) - left - boxes; t.left = left; } /* an old entry: what was neither a box nor still in process was waste */
        else if (isNum(v.bad)) t.left = 0;
        const cons = boxes + waste, aw = n(v.wt) || last || calc;
        /* gs: what one sheet of this order weighs, as entered in Daily entry. gb: the sheet weight behind one box. Old stock comes in at the calculated weight, and the two are averaged. */
        t.gs = mix([s0, t.gs], [made, aw], [add.s, calc]) || aw; t.gb = mix([b0, t.gb], [boxes, t.gs], [add.b, calc]) || t.gs;
        t.s = s0 + made + add.s - cons; t.b = b0 + boxes + add.b - out; t.out += out; t.boxes += boxes; t.fs += add.s; t.fb += add.b;
        const r = { date, order: t.o.id, has, made, boxes, out, fs: add.s, fb: add.b, ds: 0, db: 0, wt: n(v.wt) || null, aw, cons, expd: boxes, waste, s0, s1: t.s, b0, b1: t.b, make0, make1: goal(t), send0, send1: n(t.o.qty) - t.out,
          expKg: (boxes * calc) / 1000, usedKg: (cons * aw) / 1000, wasteKg: (waste * calc) / 1000, heavyKg: (cons * (aw - calc)) / 1000, scrapKg: (waste * aw) / 1000, /* scrapKg: what the spoiled sheets weigh */
          madeKg: (made * aw) / 1000, boxKg: (boxes * boxWeight(t.gs)) / 1000, outKg: (out * boxWeight(t.gb)) / 1000, /* production and dispatch in kg */
          t1: v.t1 || '', t2: v.t2 || '', mins: mins(v.t1, v.t2) || 0 };
        t.rows.push(r); today.set(t.o.id, r); return r;
      };
      const got = new Map(); /* old stock is added at the start of the day, or at its end when it comes from an order that finishes the same day */
      for (const x of takes) if (x.date === date) {
        if (x.s > free.s || x.b > free.b) { late.push(x); continue; }
        free.s -= x.s; free.b -= x.b; const g = got.get(x.t.o.id) || { s: 0, b: 0 }; g.s += x.s; g.b += x.b; got.set(x.t.o.id, g);
      }
      for (const o of mine) if (E.has(o.id) || got.has(o.id)) { const r = line(O.get(o.id), E.get(o.id), got.get(o.id), E.has(o.id)); for (const k of KEYS) R[k] += r[k]; }
      if (c) for (const [k, dk, k1] of [['s', 'ds', 's1'], ['b', 'db', 'b1']]) {
        if (!isNum(c[k])) continue;
        let gap = c[k] - all(k); R[dk] = gap;
        if (gap >= 0) { free[k] += gap; continue; }
        const f = Math.min(-gap, Math.max(0, free[k])); free[k] -= f; gap += f; /* missing stock comes off old stock first, then off the running orders */
        for (const t of O.values()) { if (!gap) break; const x = Math.min(-gap, Math.max(0, t[k])); if (!x) continue; const r = today.get(t.o.id) || line(t); t[k] -= x; r[dk] -= x; r[k1] = t[k]; gap += x; }
      }
      for (const t of O.values()) {
        const over = t.o.done ? t.o.done <= date : t.rows.length > 0 && t.out >= n(t.o.qty) && t.left === 0;
        if (!over || (t.end && !today.has(t.o.id))) continue;
        t.end = t.end || (t.o.done || date); t.leftS += t.s; t.leftB += t.b; free.s += t.s; free.b += t.b; t.s = 0; t.b = 0;
      }
      for (const { t, s, b } of late) {
        const r = today.get(t.o.id) || line(t); free.s -= s; free.b -= b; if (free.s < 0 || free.b < 0) R.low = true;
        t.gs = mix([t.s, t.gs], [s, calc]) || t.gs; t.gb = mix([t.b, t.gb], [b, calc]) || t.gb;
        t.s += s; t.b += b; t.fs += s; t.fb += b; r.fs += s; r.fb += b; r.s1 += s; r.b1 += b; r.make1 = goal(t);
      }
      R.s = all('s'); R.b = all('b'); R.freeS = free.s; R.freeB = free.b; rows.push(R);
    }
    return { rows, s: all('s'), b: all('b'), free, wt: last, calc, orders: O, it };
  }

  /* The first day whose numbers cannot be true: stock below zero, or more old stock added than there was. */
  function problem(bk, after = '') {
    const bad = [...bk.orders.values()].flatMap(t => t.rows).filter(r => r.date > after && (r.s1 < 0 || r.b1 < 0 || r.waste < 0)).map(r => ({ date: r.date, order: r.order, kind: r.s1 < 0 || r.waste < 0 ? 's' : 'b' }));
    return [...bad, ...bk.rows.filter(r => r.low && r.date > after).map(r => ({ date: r.date, kind: 'old' }))].sort(byDate)[0] || null;
  }
  /* Old stock that can be added to an order on a day without taking it from a later day */
  function oldStock(bk, date) {
    const before = bk.rows.filter(r => r.date <= date).at(-1), L = [before ? { s: before.freeS, b: before.freeB } : { s: n(bk.it.s0), b: n(bk.it.b0) }, ...bk.rows.filter(r => r.date > date).map(r => ({ s: r.freeS, b: r.freeB }))];
    return { s: Math.max(0, Math.min(...L.map(x => x.s))), b: Math.max(0, Math.min(...L.map(x => x.b))) };
  }

  /* Before 30 Dec 2026 an order took old stock by itself when it ran short. This finds what each order took, so that it can be written on the order once.
     It is the old ledger, kept only for this. Result: [{id, take}] */
  function convert(items, orders, days) {
    const out = [];
    for (const it of items) {
      const mine = orders.filter(o => o.item === it.id).sort((x, y) => byDate(x, y) || (x.id < y.id ? -1 : 1)), O = new Map(mine.map(o => [o.id, { o, s: 0, b: 0, wip: 0, out: 0, rows: 0, end: '', take: {} }])), free = { s: n(it.s0), b: n(it.b0) }, D = new Map(days.map(d => [d.date, d]));
      const all = k => free[k] + [...O.values()].reduce((a, t) => a + t[k], 0), dates = new Set(mine.map(o => o.done).filter(Boolean)); for (const d of days) if ((d.c && d.c[it.id]) || mine.some(o => d.e && d.e[o.id])) dates.add(d.date);
      for (const date of [...dates].sort()) {
        const d = D.get(date) || {}, c = d.c && d.c[it.id], today = new Set();
        for (const o of mine) {
          const v = d.e && d.e[o.id], t = O.get(o.id); if (!v) continue; today.add(o.id); t.rows++;
          const made = n(v.made), used = n(v.used), boxes = n(v.boxes), sent = n(v.out), fs = Math.min(Math.max(0, used - t.s - made), Math.max(0, free.s)), fb = Math.min(Math.max(0, sent - t.b - boxes), Math.max(0, free.b));
          t.wip = isNum(v.wip) ? v.wip : used || boxes ? 0 : t.wip; free.s -= fs; free.b -= fb; t.s += made + fs - used; t.b += boxes + fb - sent; t.out += sent; if (fs || fb) t.take['d' + date] = { date, s: fs, b: fb };
        }
        if (c) for (const k of ['s', 'b']) {
          if (!isNum(c[k])) continue; let gap = c[k] - all(k); if (gap >= 0) { free[k] += gap; continue; }
          const f = Math.min(-gap, Math.max(0, free[k])); free[k] -= f; gap += f; for (const t of O.values()) { const x = Math.min(-gap, Math.max(0, t[k])); t[k] -= x; gap += x; if (x) { t.rows++; today.add(t.o.id); } }
        }
        for (const t of O.values()) {
          const over = t.o.done ? t.o.done <= date : t.rows > 0 && t.out >= n(t.o.qty) && t.wip === 0; if (!over || (t.end && !today.has(t.o.id))) continue;
          t.end = t.end || date; free.s += t.s; free.b += t.b; t.s = 0; t.b = 0;
        }
      }
      for (const t of O.values()) if (!t.o.take && Object.keys(t.take).length) out.push({ id: t.o.id, take: t.take });
    }
    return out;
  }

  /* Spoiled sheets for every 100 boxes made */
  const pct = (waste, boxes) => (boxes > 0 ? (100 * waste) / boxes : waste > 0 ? 100 : 0);

  function total(rows) {
    const t = {}; for (const k of KEYS) t[k] = 0;
    for (const r of rows) for (const k of KEYS) t[k] += r[k];
    t.lossKg = t.usedKg - t.expKg; t.wastePct = pct(t.waste, t.expd);
    return t;
  }

  /* Weight of spoiled sheets in grams for each GSM. list = [{it, rows}] */
  const gsmName = it => { const L = layers(it).map(x => x ?? '?'); return L.every(x => x === L[0]) ? String(L[0]) : L.join(' / '); };
  function byGsm(list) {
    const m = new Map();
    for (const { it, rows } of list) for (const r of rows) if (r.cons) { const k = gsmName(it), x = m.get(k) || { gsm: k, sheets: 0, g: 0, boxes: 0 }; x.sheets += r.waste; x.g += r.scrapKg * 1000; x.boxes += r.boxes; m.set(k, x); }
    return [...m.values()].sort((a, b) => a.gsm.localeCompare(b.gsm, 'en', { numeric: true }));
  }

  /* Expected and real wastage, day by day. Expected is 12 g for each box made, whatever the GSM, and covers everything: cutting and spoiled sheets.
     Real is the raddi weighed that day for the whole factory. A day without raddi has real null and is left out of the total. It is only a comparison: it never adds sheets to an order.
     rows are the ledger rows of all items. All weights in kg. */
  const WASTE_G = 12;
  function wastage(days, rows, a = '0000', z = '9999') {
    const m = new Map(), at = date => { if (!m.has(date)) m.set(date, { date, boxes: 0, exp: 0, real: null, bad: 0 }); return m.get(date); };
    for (const r of rows) if (r.date >= a && r.date <= z && (r.boxes || r.waste)) { const x = at(r.date); x.boxes += r.boxes; x.exp += (r.boxes * WASTE_G) / 1000; x.bad += r.scrapKg; }
    for (const d of days) if (d.date >= a && d.date <= z && isNum(d.raddi)) at(d.date).real = d.raddi;
    const list = [...m.values()].sort(byDate).reverse(), on = list.filter(x => x.real !== null), sum = (L, k) => L.reduce((t, x) => t + x[k], 0);
    return { list, missing: list.filter(x => x.real === null).map(x => x.date), total: on.length ? { days: on.length, boxes: sum(on, 'boxes'), exp: sum(on, 'exp'), real: sum(on, 'real'), bad: sum(on, 'bad') } : null };
  }

  /* wt: % a weighed sheet may be away from its worked-out weight. over: % of boxes that may be made over the order. */
  const LIMITS = { wt: 5, over: 5 }, FAST = 100, EXTRA = 10; /* FAST: sheets a minute. EXTRA: % more sheets than the order needs */

  /* The day an order was finished: the day the last box left, or the day it was closed by hand. '' while it is open. */
  const finished = t => t.end;
  /* An order whose date is still to come. It is not counted in boxes to make until that day. */
  const upcoming = (t, date) => !t.end && t.o.date > date;
  /* Boxes still to make at the start of a day, after old stock added that day. This is the Required Quantity on the production sheet. */
  const toMakeOn = (t, date) => { const r = t.rows.find(x => x.date === date), p = t.rows.filter(x => x.date < date).at(-1); return Math.max(0, r ? r.make0 - r.fb : p ? p.make1 : n(t.o.qty)); };
  /* Orders to show for a day: registered by then, and not finished before it. */
  const runningOn = (t, date) => t.rows.some(r => r.date === date) || (t.o.date <= date && (!t.end || t.end > date));

  /* What each open order still needs, after its own stock. ready + toMake = pending. Old stock counts only once it is added to the order. */
  function needs(bk) {
    const m = new Map();
    for (const [id, t] of bk.orders) {
      if (t.end) { m.set(id, { pending: 0, ready: 0, toMake: 0, short: 0, open: false }); continue; }
      const pending = Math.max(0, n(t.o.qty) - t.out), ready = Math.min(pending, Math.max(0, t.b)), toMake = pending - ready;
      m.set(id, { pending, ready, toMake, short: Math.max(0, toMake - Math.max(0, t.s)), open: true });
    }
    return m;
  }

  /* Checks one of the three small forms of an order before it is saved. v is the whole entry of the day, with the new numbers in it.
     Every message is {f, m, hi}: the field, English and Hindi. Dates inside a message are YYYY-MM-DD, and the page rewrites them. */
  function check(it, orders, days, date, oid, v, limits, part, nameOf = () => '') {
    const L = Object.assign({}, LIMITS, limits), errors = [], warns = [], err = (f, m, hi) => errors.push({ f, m, hi }), warn = (m, hi) => warns.push({ m, hi }), blank = f => v[f] === null || v[f] === undefined, F = PARTS[part];
    const f = x => Math.round(x).toLocaleString('en-IN');
    for (const k of F) {
      if (blank(k)) continue;
      if (!Number.isFinite(v[k])) err(k, 'Enter a number.', 'संख्या भरें।');
      else if (v[k] < 0) err(k, 'The number cannot be less than 0.', 'संख्या 0 से कम नहीं हो सकती।');
      else if (k !== 'wt' && !Number.isInteger(v[k])) err(k, 'Enter a full number, without a point.', 'पूरी संख्या भरें, बिना पॉइंट के।');
      else if (v[k] >= 1e7) err(k, 'This number is too big. Check it.', 'यह संख्या बहुत बड़ी है। फिर से देखें।');
    }
    if (part === 'made') {
      if (blank('made')) err('made', 'Enter the sheets made.', 'कितनी शीट बनी, भरें।');
      if (!!v.t1 !== !!v.t2) err(v.t1 ? 't2' : 't1', 'Enter both start and finish time.', 'शुरू और खत्म, दोनों समय भरें।');
      else if (v.t1 && v.t1 === v.t2) err('t2', 'Start and finish are the same.', 'शुरू और खत्म का समय एक ही है।');
    }
    if (part === 'boxes') { if (blank('boxes')) err('boxes', 'Enter the boxes made. Type 0 if none.', 'कितने बॉक्स बने, भरें। कोई नहीं तो 0 लिखें।'); if (blank('bad')) err('bad', 'Enter spoiled sheets. Type 0 if none.', 'खराब शीट भरें। कोई नहीं तो 0 लिखें।'); }
    if (part === 'sent' && blank('out')) err('out', 'Enter the boxes sent. Type 0 if none.', 'कितने बॉक्स भेजे, भरें। कोई नहीं तो 0 लिखें।');
    if (errors.length) return { errors, warns, row: null, short: { s: 0, b: 0 } };
    const day = days.find(d => d.date === date) || { date }, bk = book(it, orders, [...days.filter(d => d.date !== date), Object.assign({}, day, { e: Object.assign({}, day.e, { [oid]: v }) })]);
    const t = bk.orders.get(oid), row = t.rows.find(r => r.date === date), first = part === 'made' ? 'made' : part === 'boxes' ? 'boxes' : 'out';
    if (part === 'made') {
      if (n(v.made) > 0 && !n(v.wt)) err('wt', 'Weigh a sheet and enter the weight.', 'शीट तौलकर वज़न भरें।');
      else if (n(v.wt) > 0 && v.wt < bk.calc / 20) err('wt', 'Enter the weight in grams. Example: 400, not 0.4.', 'वज़न ग्राम में भरें। जैसे 400, 0.4 नहीं।');
    }
    const sheets = row.s1 - Math.min(0, row.ds), boxes = row.b1 - Math.min(0, row.db); /* before a stock count of the same day */
    if (sheets < 0) err(part === 'sent' ? 'out' : first, `Only ${f(sheets + row.cons)} sheets are available. Boxes and spoiled sheets together are ${f(row.cons)}.`, `सिर्फ ${f(sheets + row.cons)} शीट हैं। बॉक्स और खराब शीट मिलाकर ${f(row.cons)} हैं।`);
    if (boxes < 0) err(part === 'made' ? 'made' : first, `Only ${f(boxes + row.out)} boxes are available for this order.${part === 'boxes' ? ` ${f(row.out)} are entered as sent.` : ''}`, `इस ऑर्डर के सिर्फ ${f(boxes + row.out)} बॉक्स हैं।${part === 'boxes' ? ` ${f(row.out)} भेजे लिखे हैं।` : ''}`);
    if (!errors.length) {
      const was = problem(book(it, orders, days)), p = problem(bk); /* something that was already wrong does not stop a correction */
      if (p && p.kind === 'old' && !(was && was.date <= p.date)) err(first, `There is not enough old stock on ${p.date}.`, `${p.date} को इतना पुराना स्टॉक नहीं है।`);
      else if (p && !(was && was.date <= p.date && was.date !== date)) err(first, `This does not fit the entry of ${p.date}. Check that day.`, `यह ${p.date} की एंट्री से मेल नहीं खाता। वह दिन देखें।`);
    }
    const q = n(t.o.qty);
    if (part === 'made') {
      if (n(v.wt) > 0 && bk.calc && (100 * Math.abs(v.wt - bk.calc)) / bk.calc > L.wt) warn(`This sheet is ${f(v.wt)} g. It should be about ${f(bk.calc)} g. Weigh again.`, `शीट ${f(v.wt)} ग्राम है। करीब ${f(bk.calc)} ग्राम होनी चाहिए। फिर से तौलें।`);
      const need = Math.max(0, row.make0 - row.fb - row.s0 - row.fs); if (row.made > need * (1 + EXTRA / 100)) warn(`This order needs ${f(need)} more sheets. You typed ${f(row.made)}.`, `इस ऑर्डर को ${f(need)} शीट और चाहिए। आपने ${f(row.made)} लिखा है।`);
      if (row.mins && row.made / row.mins > FAST) warn(`${f(row.made)} sheets in ${f(row.mins)} minutes looks too fast. Check the time and sheets.`, `${f(row.mins)} मिनट में ${f(row.made)} शीट बहुत ज़्यादा है। समय और शीट देखें।`);
      if (row.mins) { const at = x => +x.slice(0, 2) * 60 + +x.slice(3, 5), a = at(v.t1), z = a + row.mins;
        for (const [id, x] of Object.entries(day.e || {})) if (id !== oid && x && x.t1 && x.t2) { const a2 = at(x.t1), z2 = a2 + (mins(x.t1, x.t2) || 0); if (a < z2 && a2 < z) { const w = nameOf(id); if (w) warn(`Another order, ${w}, has the same time. Please check.`, `दूसरे ऑर्डर ${w} का भी यही समय है। एक बार देख लें।`); } } }
    }
    if (part === 'boxes' && row.boxes > 0 && t.boxes + t.fb > q * (1 + L.over / 100)) warn(`Total boxes made are ${f(t.boxes + t.fb)}. The order is ${f(q)}.`, `कुल बॉक्स ${f(t.boxes + t.fb)} बने। ऑर्डर ${f(q)} का है।`);
    if (part === 'sent' && row.out > 0 && t.out > q) warn(`Total boxes sent are ${f(t.out)}. The order is ${f(q)}.`, `कुल ${f(t.out)} बॉक्स भेजे। ऑर्डर ${f(q)} का है।`);
    return { errors, warns, row, short: { s: Math.max(0, -sheets), b: Math.max(0, -boxes) } }; /* short: what is missing to save these numbers */
  }

  const api = { sheetSize, readSize, showSize, inSut, SUT, JOINT, PLY, WAVE, layers, paperArea, sheetWeight, mins, book, problem, oldStock, oldKg, convert, taken, total, pct, byGsm, gsmName, wastage, WASTE_G, finished, runningOn, upcoming, toMakeOn, needs, check, LIMITS, FIELDS, PARTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
