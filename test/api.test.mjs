// Starts the real server with an empty local database and checks logins, permissions and saving.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const PORT = 8799, BASE = `http://localhost:${PORT}`, dir = mkdtempSync(join(tmpdir(), 'register-'));
const key = s => createHash('sha256').update(s).digest('hex'), salt = key('salt').slice(0, 32);
let server;
const call = (sid, path, body, headers = {}) => fetch(`${BASE}/api/${path}`, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json', 'x-register': '3' } : {}), ...(sid ? { cookie: `sid=${sid}` } : {}), ...headers }, body: body && JSON.stringify(body) })
  .then(async r => ({ status: r.status, sid: /sid=([0-9a-f]{64})/.exec(r.headers.get('set-cookie') || '')?.[1], cookie: r.headers.get('set-cookie'), body: await r.json() }));
const write = (sid, op, col, id, data) => call(sid, 'write', { op, col, id, data });
const read = async (sid, since = 0) => (await call(sid, 'data?since=' + since)).body;
let owner, worker;
// the factory day in India: before 6 am it is still the day before
const DAY = (k = 0) => new Date(Date.now() + 19800e3 - 6 * 3600e3 - k * 86400e3).toISOString().slice(0, 10);
const doc = async (sid, col, id) => (await read(sid)).docs.find(d => d.col === col && d.id === id && !d.gone)?.data;

before(async () => {
  server = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--persist-to', dir, '--log-level', 'error'], { stdio: 'inherit', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${BASE}/api/me`)).ok) return; } catch { /* not up yet */ } await new Promise(r => setTimeout(r, 500)); }
  throw new Error('the server did not start');
});
after(() => { try { process.kill(-server.pid); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); });

test('nothing can be read or written without a login', async () => {
  assert.equal((await call(null, 'data')).status, 401); assert.equal((await write(null, 'set', 'parties', 'p', { name: 'x' })).status, 401); assert.equal((await call(null, 'people')).status, 401);
});
test('the first login becomes the owner, and only once', async () => {
  assert.equal((await call(null, 'me')).body.first, true);
  const r = await call(null, 'first', { name: 'Manager', salt, key: key('owner password') }); assert.equal(r.status, 200); owner = r.sid;
  assert.match(r.cookie, /HttpOnly/); assert.match(r.cookie, /SameSite=Lax/);
  assert.equal((await call(null, 'first', { name: 'Someone', salt, key: key('x') })).status, 403); assert.equal((await call(null, 'me')).body.first, false);
});
test('the owner adds a factory person, who can write days and nothing else', async () => {
  assert.equal((await call(owner, 'people', { name: 'Ramesh', role: 'entry', salt, key: key('123456') })).status, 200);
  assert.equal((await call(owner, 'people', { name: 'ramesh', role: 'owner', salt, key: key('1') })).status, 409);
  worker = (await call(null, 'login', { name: ' RAMESH ', key: key('123456') })).sid; assert.ok(worker);
  assert.equal((await write(worker, 'update', 'days', DAY(), { e: { o1: { made: 100, wt: 200, boxes: 45, bad: 5 } } })).status, 200);
  for (const c of ['parties', 'items', 'orders', 'settings']) assert.equal((await write(worker, 'set', c, 'a', { name: 'x' })).status, 403, c);
  assert.equal((await write(worker, 'delete', 'days', DAY())).status, 403);
  for (const p of ['people', 'log']) assert.equal((await call(worker, p)).status, 403);
  assert.equal((await call(worker, 'people', { name: 'boss', role: 'owner', salt, key: key('1') })).status, 403); assert.equal((await call(worker, 'password', { name: 'manager', salt, key: key('1') })).status, 403);
});
test('two entries on the same day are merged, also when they arrive together', async () => {
  const R = await Promise.all(Array.from({ length: 6 }, (_, i) => write(i % 2 ? owner : worker, 'update', 'days', DAY(), { e: { ['p' + i]: { made: i + 1 } } }))); assert.deepEqual([...new Set(R.map(r => r.status))], [200]);
  const d = await doc(owner, 'days', DAY()); assert.equal(d.e.o1.made, 100); for (let i = 0; i < 6; i++) assert.equal(d.e['p' + i].made, i + 1);
});
test('the factory person changes the numbers of today, but cannot delete, and cannot touch an older day', async () => {
  const put = (sid, day, d, op = 'update') => write(sid, op, 'days', day, d).then(r => [r.status, r.body.error].filter(x => x !== undefined).join(' '));
  assert.equal(await put(worker, DAY(), { e: { q1: { made: 10, wt: 200, boxes: 4, bad: 0 } }, x: { x1: { cat: 'Labour', amt: 5 } }, raddi: 4 }), '200');
  assert.equal(await put(worker, DAY(), { e: { q1: { made: 11 } }, raddi: 5 }), '200'); assert.equal((await doc(owner, 'days', DAY())).e.q1.made, 11);
  for (const d of [{ e: { q1: null } }, { e: { q1: { made: null } } }, { x: { x1: null } }, { raddi: null }, { closed: null }]) assert.equal(await put(worker, DAY(), d), '403 needs_owner', JSON.stringify(d));
  assert.equal(await put(worker, DAY(), {}, 'set'), '403 not_allowed');
  for (const k of [1, 5, -1]) for (const d of [{ e: { q1: { made: 1 } } }, { raddi: 3 }, { x: { a: { cat: 'Labour', amt: 1 } } }]) assert.equal(await put(worker, DAY(k), d), '403 needs_owner', DAY(k));
  assert.equal(await put(owner, DAY(1), { e: { q1: { made: 100, wt: 200, boxes: 50, bad: 2 } }, raddi: 3 }), '200');
});
test('the factory person picks the orders of the production sheet for today and later, and nothing else goes in it', async () => {
  const plan = (sid, day, d, op = 'update') => write(sid, op, 'plans', day, d).then(r => r.status);
  assert.equal(await plan(worker, DAY(), { o: { o1: true, o2: true } }), 200); assert.equal(await plan(worker, DAY(), { o: { o1: null } }), 200); assert.equal(await plan(worker, DAY(-1), { o: { o1: true } }), 200); assert.equal(await plan(worker, DAY(), { o: { o2: 500 } }), 200);
  assert.deepEqual((await doc(worker, 'plans', DAY())).o, { o1: null, o2: 500 });
  assert.equal(await plan(worker, DAY(2), { o: { o1: true } }), 403); assert.equal(await plan(worker, DAY(), { o: {} }, 'set'), 403); assert.equal((await write(worker, 'delete', 'plans', DAY())).status, 403); assert.equal(await plan(owner, DAY(2), { o: { o1: true } }), 200);
  for (const d of [{ o: { o1: 0 } }, { o: { o1: -5 } }, { o: { o1: 1.5 } }, { o: { o1: '5' } }, { o: { o1: false } }, { o: 1 }, { x: 1 }, { o: { '<b>': true } }]) assert.equal(await plan(owner, DAY(), d), 400, JSON.stringify(d)); assert.equal(await plan(owner, 'soon', { o: {} }), 400);
});
test('a closed day is locked for everybody until the owner opens it', async () => {
  const D = DAY(2), put = (sid, d, op = 'update') => write(sid, op, 'days', D, d).then(r => [r.status, r.body.error].filter(x => x !== undefined).join(' '));
  assert.equal(await put(owner, { e: { q1: { made: 5, wt: 200 } }, raddi: 1 }), '200'); assert.equal(await put(worker, { closed: 'now' }), '200');
  for (const d of [{ e: { q1: { made: 6 } } }, { e: { q2: { made: 6 } } }, { raddi: 2 }, { closed: 'again' }]) for (const p of [owner, worker]) assert.equal(await put(p, d), '403 day_closed');
  assert.equal(await put(owner, undefined, 'delete'), '403 day_closed'); assert.equal(await put(worker, { closed: null }), '403 day_closed'); assert.equal(await put(owner, { closed: null }), '200'); assert.equal(await put(owner, { e: { q1: { made: 6 } } }), '200');
});
test('a change to an older day waits for the owner, and only Approve changes the number', async () => {
  await write(owner, 'set', 'items', 'i1', { party: 'p', name: 'Box', w: 20, l: 41.5, g1: 120, g2: 120, g3: 120, s0: 0, b0: 0 }); for (const o of ['r1', 'r2']) await write(owner, 'set', 'orders', o, { item: 'i1', qty: 1000, date: DAY(9) });
  const D = DAY(3), id = `${D}_e_r1_boxes`; await write(owner, 'update', 'days', D, { e: { r1: { made: 100, wt: 225, boxes: 60, bad: 5 } }, closed: 'yes' }); await write(owner, 'update', 'days', DAY(2), { e: { r1: { boxes: 30, bad: 0 } } });
  const ask = (sid, date, patch, why) => call(sid, 'ask', { date, patch, why }), seen = async sid => (await read(sid)).rev, num = async () => (await doc(owner, 'days', D)).e.r1.boxes;
  const decide = async (sid, yes, extra = {}) => { const a = await doc(owner, 'asks', extra.id || id); return call(sid, 'decide', { id, at: a.at, yes, rev: await seen(owner), ...extra }).then(r => [r.status, r.body.error].filter(x => x !== undefined).join(' ')); };
  assert.equal((await ask(null, D, { raddi: 1 })).status, 401); assert.equal((await ask(worker, D, { e: { r1: { boxes: 63, bad: 2 } } }, 'wrong count')).status, 200);
  const a = await doc(owner, 'asks', id); assert.deepEqual([a.state, a.name, a.why, a.was.e.r1], ['wait', 'Ramesh', 'wrong count', { boxes: 60, bad: 5 }]); assert.equal(await num(), 60);
  assert.equal(await decide(worker, true), '403 not_allowed'); assert.equal(await num(), 60);
  await ask(worker, D, { e: { r1: { boxes: 64, bad: 2 } } }); assert.equal(await decide(owner, true, { at: a.at }), '409 stale'); // a newer request took its place
  const old = await seen(owner); await write(owner, 'update', 'days', DAY(2), { raddi: 7 }); assert.equal(await decide(owner, true, { rev: old }), '409 stale'); assert.equal(await num(), 60); // something changed after the owner's page was read
  assert.deepEqual((await Promise.all([decide(owner, true), decide(owner, true)])).map(x => x.slice(0, 3)).sort(), ['200', '409']); assert.equal(await num(), 64); // two owners at once: only one counts
  const d = await doc(owner, 'days', D); assert.equal(d.closed, 'yes'); assert.equal(d.e.r1.bad, 2); assert.equal((await doc(owner, 'asks', id)).state, 'yes'); assert.equal(await decide(owner, false), '409 already');
  await ask(worker, D, { e: { r1: { boxes: 90, bad: 5 } } }); assert.equal(await decide(owner, true), '409 no_fit'); assert.equal(await num(), 64); // the next day needs those sheets
  assert.equal(await decide(owner, false), '200'); assert.equal(await num(), 64); assert.equal((await doc(owner, 'asks', id)).state, 'no');
  await ask(worker, D, { e: { r1: { boxes: 65, bad: 1 } } }); assert.equal((await call(owner, 'takeback', { id })).status, 403); assert.equal((await call(worker, 'takeback', { id })).status, 200); assert.equal(await decide(owner, true), '409 already'); assert.equal(await num(), 64);
  // an entry that is deleted while the request waits is not brought back
  await write(owner, 'update', 'days', DAY(4), { e: { r2: { made: 10, wt: 225 } } }); await ask(worker, DAY(4), { e: { r2: { made: 20, wt: 225 } } }); await ask(worker, DAY(4), { e: { r2: null } });
  await write(owner, 'update', 'days', DAY(4), { e: { r2: null } }); for (const w of ['made', 'del']) assert.equal(await decide(owner, true, { id: `${DAY(4)}_e_r2_${w}`, at: (await doc(owner, 'asks', `${DAY(4)}_e_r2_${w}`)).at }), '409 gone');
  // a delete that is approved
  await ask(worker, DAY(), { x: { x1: null } }); const x = `${DAY()}_x_x1_del`; assert.equal(await decide(owner, true, { id: x, at: (await doc(owner, 'asks', x)).at }), '200'); assert.equal((await doc(owner, 'days', DAY())).x.x1, null);
  for (const p of [{ e: { r1: { made: '5' } } }, { closed: null }, { c: { i1: { s: 1, b: 1 } } }, { e: { r1: { made: 1 }, r2: { made: 1 } } }, {}]) assert.equal((await ask(worker, D, p)).status, 400, JSON.stringify(p));
  assert.equal((await ask(worker, DAY(-2), { raddi: 1 })).status, 400); assert.equal((await write(worker, 'set', 'asks', 'z', {})).status, 400);
  const L = (await call(owner, 'changes')).body.changes.filter(c => c.col === 'asks' && c.id === id); assert.deepEqual(L.slice(0, 2).map(c => [c.who, c.data.state]), [['Ramesh', 'back'], ['Ramesh', 'wait']]); assert.ok(L.some(c => c.who === 'Manager' && c.data.state === 'yes'));
});
test('a page that was opened before the update cannot save old numbers', async () => {
  assert.deepEqual(await call(owner, 'write', { op: 'update', col: 'days', id: DAY(), data: { raddi: 1 } }, { 'x-register': '1' }).then(r => [r.status, r.body.error]), [409, 'old_page']);
});
test('wrong values are refused', async () => {
  for (const e of [{ made: '<b>5</b>' }, { bad: -1 }, { boxes: 'ten' }, { t1: 'now' }]) assert.equal((await write(worker, 'update', 'days', DAY(), { e: { o1: e } })).status, 400);
  assert.equal((await write(worker, 'update', 'days', 'today', { raddi: 1 })).status, 400); assert.equal((await write(worker, 'update', 'days', DAY(), { other: 1 })).status, 400); assert.equal((await write(owner, 'set', 'secrets', 'a', {})).status, 400);
});
test('only changes since the last read are sent, deletes included', async () => {
  await write(owner, 'set', 'parties', 'p1', { name: 'One' }); const a = await read(owner); assert.deepEqual((await read(owner, a.rev)).docs, []);
  await write(owner, 'delete', 'parties', 'p1'); const b = await read(owner, a.rev); assert.deepEqual(b.docs.map(d => [d.id, d.gone]), [['p1', true]]);
  await write(owner, 'update', 'parties', 'p1', { name: 'Again' }); assert.deepEqual((await read(owner, b.rev)).docs[0].data, { name: 'Again' });
});
test('every change is in the log with the name of the person', async () => {
  const { log } = (await call(owner, 'log')).body; assert.ok(log.some(x => x.who === 'ramesh' && x.col === 'days')); assert.ok(log.some(x => x.op === 'delete' && JSON.parse(x.data).name === 'One'));
});
test('the list of changes shows old and new values, for owners only, and never a password', async () => {
  await write(owner, 'set', 'orders', 'z1', { item: 'i', qty: 1000 }); await write(owner, 'update', 'orders', 'z1', { qty: 1200 }); await write(owner, 'delete', 'orders', 'z1');
  const r = await call(owner, 'changes'), L = r.body.changes.filter(c => c.id === 'z1'); assert.equal(r.status, 200);
  assert.deepEqual(L.map(c => [c.op, c.who, c.was?.qty ?? null, c.data.qty]), [['delete', 'Manager', 1200, 1200], ['update', 'Manager', 1000, 1200], ['set', 'Manager', null, 1000]]);
  assert.ok(r.body.changes.some(c => c.col === 'people' && c.op === 'add' && c.data.label === 'Ramesh'));
  assert.ok(!JSON.stringify(r.body).includes(salt) && !JSON.stringify(r.body).includes(key('123456')));
  assert.equal((await call(worker, 'changes')).status, 403); assert.equal((await call(null, 'changes')).status, 401);
});
test('old stock is used in the entry of the day, and never more than there is', async () => {
  await write(owner, 'set', 'items', 'i7', { party: 'p', name: 'Old', w: 20, l: 41.5, g1: 120, g2: 120, g3: 120, s0: 10, b0: 100 }); for (const o of ['z1', 'z2']) await write(owner, 'set', 'orders', o, { item: 'i7', qty: 80, date: DAY(9) });
  const put = (sid, day, e) => write(sid, 'update', 'days', day, { e }).then(r => [r.status, r.body.error].filter(x => x !== undefined).join(' '));
  assert.equal(await put(worker, DAY(), { z1: { ob: 101 } }), '409 no_old'); assert.equal(await put(owner, DAY(), { z1: { os: 11 } }), '409 no_old'); assert.equal(await put(worker, DAY(), { z1: { ob: -1 } }), '400 bad_day');
  const R = await Promise.all([put(worker, DAY(), { z1: { ob: 60, out: 60 } }), put(owner, DAY(), { z2: { ob: 60, out: 60 } })]); assert.deepEqual(R.sort(), ['200', '409 no_old']); // two people at once
  const won = (await doc(owner, 'days', DAY())).e.z1 ? 'z1' : 'z2', lost = won === 'z1' ? 'z2' : 'z1';
  assert.equal(await put(worker, DAY(), { [won]: { ob: null, os: null } }), '403 needs_owner'); assert.equal(await put(worker, DAY(1), { [lost]: { ob: 5 } }), '403 needs_owner');
  const D = DAY(1), id = `${D}_e_${lost}_out`; assert.equal((await call(worker, 'ask', { date: D, patch: { e: { [lost]: { out: 30, ob: 30 } } } })).status, 200);
  const a = (await doc(owner, 'asks', id)); assert.equal((await call(owner, 'decide', { id, at: a.at, yes: true, rev: (await read(owner)).rev })).status, 200); assert.equal((await doc(owner, 'days', D)).e[lost].ob, 30);
  assert.equal(await put(owner, DAY(2), { [lost]: { ob: 11 } }), '409 no_old'); // 10 are left, the rest is used on later days
  assert.equal((await call(worker, 'ask', { date: D, patch: { e: { [lost]: { ob: null, os: null } } } })).status, 200); assert.equal((await doc(owner, 'asks', `${D}_e_${lost}_old`)).state, 'wait');
});
test('requests from another site are refused', async () => {
  assert.equal((await call(owner, 'write', { op: 'set', col: 'parties', id: 'z', data: {} }, { origin: 'https://example.com' })).status, 403); assert.equal((await call(owner, 'write', { op: 'set', col: 'parties', id: 'z', data: {} }, { 'x-register': '' })).status, 403);
});
test('a new password or a removed login signs the person out', async () => {
  await call(owner, 'password', { name: 'ramesh', salt, key: key('new one') }); assert.equal((await call(worker, 'data')).status, 401); assert.equal((await call(null, 'login', { name: 'ramesh', key: key('123456') })).status, 401);
  worker = (await call(null, 'login', { name: 'ramesh', key: key('new one') })).sid; assert.equal((await call(worker, 'data')).status, 200);
  assert.equal((await call(owner, 'remove', { name: 'manager' })).status, 400); await call(owner, 'remove', { name: 'ramesh' }); assert.equal((await call(worker, 'data')).status, 401);
});
test('five wrong passwords make the login wait', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call(null, 'login', { name: 'manager', key: key('guess' + i) })).status, 401);
  assert.equal((await call(null, 'login', { name: 'manager', key: key('owner password') })).status, 429); assert.equal((await call(owner, 'data')).status, 200);
});
test('an unknown name looks the same as a known one', async () => {
  const a = (await call(null, 'salt', { name: 'nobody' })).body.salt; assert.match(a, /^[0-9a-f]{32}$/); assert.equal((await call(null, 'salt', { name: 'nobody' })).body.salt, a);
});
test('the pages are served with a strict content policy', async () => {
  const r = await fetch(BASE + '/'); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy') || '', /script-src 'self'/); assert.match(await r.text(), /<title>Paper Packers ERP<\/title>/); for (const f of ['icon-192.png', 'icon-512.png', 'icon-mask.png']) assert.equal((await fetch(BASE + '/' + f)).headers.get('content-type'), 'image/png');
});
