/* Calculations for the sheet to box register. No page code here, so it can be tested alone.
   Entries are kept per day and per order: day.e[orderId] = {made, used, boxes, wip, out, wt, t1, t2}.
   Openings are never typed: each day starts from the last closing. */
(function (root) {
  const n = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const FIELDS = ['made', 'wt', 'used', 'boxes', 'wip', 'out'];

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

  const KEYS = ['made', 'used', 'cons', 'boxes', 'out', 'expd', 'waste', 'expKg', 'usedKg', 'wasteKg', 'heavyKg', 'scrapKg', 'mins', 'cutKg'];
  const byDate = (x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0);

  /* Runs one item, with all its orders, through every day. Every order keeps its own ledger:
       sheets   opening + made + taken from free stock - used = closing
       process  opening + used - boxes made - waste = closing
       boxes    opening + made + taken from free stock - sent = closing
       to make  boxes ordered, less boxes made or taken, day by day
       to send  boxes ordered, less boxes sent, day by day
     Free stock of the item = its opening stock and what finished orders left over. An order takes from it only what it is short of.
     Ideal = boxes made. Waste = sheets consumed - ideal. */
  function book(it, orders, days) {
    const calc = sheetWeight(it), mine = orders.filter(o => o.item === it.id).sort((x, y) => byDate(x, y) || (x.id < y.id ? -1 : 1));
    const O = new Map(mine.map(o => [o.id, { o, rows: [], s: 0, b: 0, wip: 0, out: 0, boxes: 0, fs: 0, fb: 0, leftS: 0, leftB: 0, end: '' }])), rows = [];
    const free = { s: n(it.s0), b: n(it.b0) }, D = new Map(days.map(d => [d.date, d])); let last = null;
    const all = k => free[k] + [...O.values()].reduce((a, t) => a + t[k], 0), goal = t => Math.max(0, n(t.o.qty) - t.boxes - t.fb);
    const dates = new Set(mine.map(o => o.done).filter(Boolean)); for (const d of days) if ((d.c && d.c[it.id]) || mine.some(o => d.e && d.e[o.id])) dates.add(d.date);
    for (const date of [...dates].sort()) {
      const d = D.get(date) || { date }, E = mine.filter(o => d.e && d.e[o.id]).map(o => [o, d.e[o.id]]), c = d.c && d.c[it.id], W = E.filter(([, v]) => n(v.wt) > 0);
      if (W.length) { const q = v => n(v.made) || 1; last = W.reduce((a, [, v]) => a + v.wt * q(v), 0) / W.reduce((a, [, v]) => a + q(v), 0); }
      const R = { date, has: E.length > 0, counted: !!c, wt: W.length ? last : null, sStart: all('s'), bStart: all('b'), ds: 0, db: 0 }, today = new Map();
      for (const k of KEYS) R[k] = 0;
      const line = (t, v) => {
        const made = n(v.made), used = n(v.used), boxes = n(v.boxes), out = n(v.out), wip0 = t.wip, s0 = t.s, b0 = t.b, make0 = goal(t), send0 = n(t.o.qty) - t.out;
        const wip1 = isNum(v.wip) ? v.wip : used || boxes ? 0 : wip0, cons = wip0 + used - wip1, waste = cons - boxes, aw = n(v.wt) || last || calc;
        const fs = Math.min(Math.max(0, used - s0 - made), Math.max(0, free.s)), fb = Math.min(Math.max(0, out - b0 - boxes), Math.max(0, free.b)); free.s -= fs; free.b -= fb;
        t.s = s0 + made + fs - used; t.b = b0 + boxes + fb - out; t.wip = wip1; t.out += out; t.boxes += boxes; t.fs += fs; t.fb += fb;
        const r = { date, order: t.o.id, made, used, boxes, out, fs, fb, ds: 0, db: 0, wt: n(v.wt) || null, aw, wip0, wip1, cons, expd: boxes, waste, s0, s1: t.s, b0, b1: t.b, make0, make1: goal(t), send0, send1: n(t.o.qty) - t.out,
          expKg: (boxes * calc) / 1000, usedKg: (cons * aw) / 1000, wasteKg: (waste * calc) / 1000, heavyKg: (cons * (aw - calc)) / 1000, scrapKg: (waste * aw) / 1000, cutKg: (used * aw) / 1000, /* cutKg: weight of the sheets taken for cutting that day */
          t1: v.t1 || '', t2: v.t2 || '', mins: mins(v.t1, v.t2) || 0 };
        t.rows.push(r); today.set(t.o.id, r); return r;
      };
      for (const [o, v] of E) { const r = line(O.get(o.id), v); for (const k of KEYS) R[k] += r[k]; }
      if (c) for (const [k, dk, k1] of [['s', 'ds', 's1'], ['b', 'db', 'b1']]) {
        if (!isNum(c[k])) continue;
        let gap = c[k] - all(k); R[dk] = gap;
        if (gap >= 0) { free[k] += gap; continue; }
        const f = Math.min(-gap, Math.max(0, free[k])); free[k] -= f; gap += f; /* missing stock comes off free stock first, then off the running orders */
        for (const t of O.values()) { if (!gap) break; const x = Math.min(-gap, Math.max(0, t[k])); if (!x) continue; const r = today.get(t.o.id) || line(t, {}); t[k] -= x; r[dk] -= x; r[k1] = t[k]; gap += x; }
      }
      for (const t of O.values()) {
        const over = t.o.done ? t.o.done <= date : t.rows.length > 0 && t.out >= n(t.o.qty) && t.wip === 0;
        if (!over || (t.end && !today.has(t.o.id))) continue;
        t.end = t.end || (t.o.done || date); t.leftS += t.s; t.leftB += t.b; free.s += t.s; free.b += t.b; t.s = 0; t.b = 0;
      }
      R.s = all('s'); R.b = all('b'); R.freeS = free.s; R.freeB = free.b; rows.push(R);
    }
    return { rows, s: all('s'), b: all('b'), free, wt: last, calc, orders: O };
  }

  /* Wastage % = waste sheets for every 100 ideal sheets. 10% on 1,000 boxes means 1,100 sheets. */
  const pct = (waste, ideal) => (ideal > 0 ? (100 * waste) / ideal : waste > 0 ? 100 : 0);

  /* Splits waste into the normal part (up to the allowed %) and the extra loss beyond it. */
  function split(ideal, actual, allow) {
    const allowed = ideal * (1 + allow / 100), over = actual - ideal;
    return { allowed, normal: Math.max(0, Math.min(over, allowed - ideal)), extra: Math.max(0, actual - allowed) };
  }

  function total(rows) {
    const t = {}; for (const k of KEYS) t[k] = 0;
    for (const r of rows) for (const k of KEYS) t[k] += r[k];
    t.lossKg = t.usedKg - t.expKg; t.wastePct = pct(t.waste, t.expd);
    return t;
  }

  /* waste: normal wastage in printing, folding and gluing */
  const LIMITS = { wt: 5, waste: 10, over: 5 };

  /* The day an order was finished: the day the last box left, or the day it was closed by hand. '' while it is open. */
  const finished = t => t.end;
  /* Orders to show for a day: registered by then, and not finished before it. */
  const runningOn = (t, date) => t.rows.some(r => r.date === date) || (t.o.date <= date && (!t.end || t.end > date));

  /* What each open order still needs, after its own stock. Free stock goes to the oldest order first. Sheets include the normal wastage. */
  function needs(bk, allow = LIMITS.waste) {
    let s = Math.max(0, bk.free.s), b = Math.max(0, bk.free.b); const m = new Map();
    for (const [id, t] of bk.orders) {
      if (t.end) { m.set(id, { pending: 0, toMake: 0, sheets: 0, short: 0, open: false }); continue; }
      const pending = Math.max(0, n(t.o.qty) - t.out), lack = Math.max(0, pending - t.b), have = Math.min(lack, b), toMake = lack - have; b -= have;
      const sheets = Math.ceil(Math.max(0, toMake - t.wip) * (1 + allow / 100) - 1e-9), rest = Math.max(0, sheets - t.s), use = Math.min(rest, s); s -= use;
      m.set(id, { pending, toMake, sheets, short: rest - use, open: true });
    }
    return m;
  }

  /* Checks one order's entry for one day before it is saved. v may hold t1 and t2 (clock times). */
  function check(it, orders, days, date, oid, v, limits) {
    const L = Object.assign({}, LIMITS, limits), errors = [], warns = [], err = (f, m) => errors.push({ f, m }), blank = f => v[f] === null || v[f] === undefined;
    for (const f of FIELDS) {
      if (blank(f)) continue;
      if (!Number.isFinite(v[f])) err(f, 'Enter a number.');
      else if (v[f] < 0) err(f, 'The number cannot be negative.');
      else if (f !== 'wt' && !Number.isInteger(v[f])) err(f, 'Enter a whole number.');
    }
    if (FIELDS.every(blank)) err('made', 'Enter at least one number.');
    if (!!v.t1 !== !!v.t2) err(v.t1 ? 't2' : 't1', v.t1 ? 'Enter the finish time.' : 'Enter the start time.');
    else if (v.t1 && v.t1 === v.t2) err('t2', 'Start and finish are the same.');
    if (errors.length) return { errors, warns, row: null };
    const rest = days.filter(d => d.date !== date), day = days.find(d => d.date === date) || { date };
    const bk = book(it, orders, [...rest, Object.assign({}, day, { e: Object.assign({}, day.e, { [oid]: v }) })]);
    const t = bk.orders.get(oid), k = t.rows.findIndex(r => r.date === date), row = t.rows[k];
    const f = x => Math.round(x).toLocaleString('en-IN'), avail = row.wip0 + row.used;
    if (n(v.made) > 0 && !n(v.wt)) err('wt', 'Weigh a sheet. Weight is needed on days when sheets are made.');
    if (n(v.wt) > 0 && v.wt < bk.calc / 20) err('wt', 'Enter the weight in grams, for example 400 and not 0.4.');
    if (n(v.used) > 0 && blank('boxes')) err('boxes', 'Enter the boxes made. Type 0 if none are finished.');
    if (row.wip0 > 0 && (n(v.used) || n(v.boxes)) && blank('wip')) err('wip', `The day opened with ${f(row.wip0)} in process. Enter how many are left. Type 0 if none.`);
    else if (n(v.boxes) > 0 && avail === 0) err('used', 'Enter the sheets used to make these boxes.');
    else if (row.wip1 > avail) err('wip', `Only ${f(avail)} sheets were in process or used.`);
    else if (row.waste < 0) err('boxes', `At most ${f(avail - row.wip1)} boxes can come from these sheets.`);
    if (row.s1 + (row.ds < 0 ? -row.ds : 0) < 0) err('used', `Only ${f(row.s1 + row.used)} sheets are available for this order.`);
    if (row.b1 + (row.db < 0 ? -row.db : 0) < 0) err('out', `Only ${f(row.b1 + row.out)} boxes are available for this order.`);
    if (!errors.length) {
      const a = [...bk.orders.values()].flatMap(x => x.rows).filter(r => r.date >= date && r !== row && (r.s1 < 0 || r.b1 < 0)).sort(byDate)[0], z = t.rows.slice(k + 1).find(r => r.waste < 0 || r.wip1 < 0);
      if (a) err(a.s1 < 0 ? 'used' : 'out', `This would make stock go below zero on ${a.date}.`);
      else if (z) err('wip', `This does not fit the entry of ${z.date}. More boxes were finished that day than sheets in process.`);
    }
    if (n(v.wt) > 0 && bk.calc) {
      const p = (100 * (v.wt - bk.calc)) / bk.calc;
      if (Math.abs(p) > L.wt) warns.push(`Weight is ${Math.abs(p).toFixed(1)}% ${p > 0 ? 'above' : 'below'} the sheet weight of ${f(bk.calc)} g. Please weigh again.`);
    }
    if (row.waste > 0 && !row.boxes) warns.push(`${f(row.waste)} sheets will count as waste because no boxes were made. If they are not finished yet, enter them in "Still in process".`);
    else if (pct(row.waste, row.expd) > L.waste + 1e-9) warns.push(`Waste is ${pct(row.waste, row.expd).toFixed(1)}%, above the normal ${L.waste}%. Count again, and enter unfinished sheets in "Still in process".`);
    const q = n(t.o.qty), top = q * (1 + L.over / 100);
    if (row.boxes > 0 && t.boxes > top) warns.push(`Boxes made so far (${f(t.boxes)}) are more than the ${f(q)} ordered.`);
    if (row.out > 0 && t.out > q) warns.push(`Boxes dispatched so far (${f(t.out)}) are more than the ${f(q)} ordered.`);
    return { errors, warns, row };
  }

  const api = { sheetSize, readSize, showSize, inSut, SUT, JOINT, PLY, WAVE, layers, paperArea, sheetWeight, mins, book, total, pct, split, finished, runningOn, needs, check, LIMITS, FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
