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
const call = (sid, path, body, headers = {}) => fetch(`${BASE}/api/${path}`, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json', 'x-register': '1' } : {}), ...(sid ? { cookie: `sid=${sid}` } : {}), ...headers }, body: body && JSON.stringify(body) })
  .then(async r => ({ status: r.status, sid: /sid=([0-9a-f]{64})/.exec(r.headers.get('set-cookie') || '')?.[1], cookie: r.headers.get('set-cookie'), body: await r.json() }));
const write = (sid, op, col, id, data) => call(sid, 'write', { op, col, id, data });
const read = async (sid, since = 0) => (await call(sid, 'data?since=' + since)).body;
let owner, worker;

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
  assert.equal((await write(worker, 'update', 'days', '2026-12-28', { e: { o1: { made: 100, used: 50, boxes: 45, wip: 5 } } })).status, 200);
  for (const c of ['parties', 'items', 'orders', 'settings']) assert.equal((await write(worker, 'set', c, 'a', { name: 'x' })).status, 403, c);
  assert.equal((await write(worker, 'delete', 'days', '2026-12-28')).status, 403);
  for (const p of ['people', 'log']) assert.equal((await call(worker, p)).status, 403);
  assert.equal((await call(worker, 'people', { name: 'boss', role: 'owner', salt, key: key('1') })).status, 403); assert.equal((await call(worker, 'password', { name: 'manager', salt, key: key('1') })).status, 403);
});
test('two entries on the same day are merged, also when they arrive together', async () => {
  const R = await Promise.all(Array.from({ length: 6 }, (_, i) => write(i % 2 ? owner : worker, 'update', 'days', '2026-12-28', { e: { ['p' + i]: { made: i + 1 } } }))); assert.deepEqual([...new Set(R.map(r => r.status))], [200]);
  const d = (await read(owner)).docs.find(x => x.id === '2026-12-28').data; assert.equal(d.e.o1.made, 100); for (let i = 0; i < 6; i++) assert.equal(d.e['p' + i].made, i + 1);
});
test('the factory person can add to a day, and only the owner can edit or delete what is saved', async () => {
  const D = '2026-12-27', put = (sid, d, op = 'update') => write(sid, op, 'days', D, d).then(r => r.status);
  assert.equal(await put(worker, { e: { o1: { made: 10 } }, x: { x1: { cat: 'Labour', amt: 5 } }, c: { i1: { s: 1, b: 1 } }, raddi: 4 }), 200);
  for (const d of [{ e: { o1: { made: 11 } } }, { e: { o1: null } }, { e: { o2: { made: 1 }, o1: null } }, { x: { x1: null } }, { c: { i1: { s: 2, b: 1 } } }, { raddi: 5 }, { raddi: null }]) assert.equal(await put(worker, d), 403, JSON.stringify(d));
  assert.equal(await put(worker, {}, 'set'), 403); assert.equal(await put(worker, { e: { o2: { made: 7 } } }), 200);
  assert.equal(await put(owner, { e: { o1: { made: 11 } } }), 200); assert.equal(await put(owner, { e: { o1: null }, raddi: null }), 200);
  const d = (await read(owner)).docs.find(x => x.id === D).data; assert.equal(d.e.o1, null); assert.equal(d.e.o2.made, 7); assert.equal(d.x.x1.amt, 5);
  assert.equal(await put(worker, { e: { o1: { made: 12 } }, raddi: 6 }), 200); // after the owner deletes it, it can be entered again
});
test('wrong values are refused', async () => {
  for (const e of [{ made: '<b>5</b>' }, { used: -1 }, { boxes: 'ten' }, { t1: 'now' }]) assert.equal((await write(worker, 'update', 'days', '2026-12-29', { e: { o1: e } })).status, 400);
  assert.equal((await write(worker, 'update', 'days', 'today', { raddi: 1 })).status, 400); assert.equal((await write(worker, 'update', 'days', '2026-12-29', { other: 1 })).status, 400); assert.equal((await write(owner, 'set', 'secrets', 'a', {})).status, 400);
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
  const r = await fetch(BASE + '/'); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy') || '', /script-src 'self'/); assert.match(await r.text(), /Sheet to box register/);
});
