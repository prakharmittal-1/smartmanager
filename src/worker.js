// Sheet to box register: the server.
// It keeps one JSON document per party, item, order and day in a D1 database, checks who is signed in,
// and writes every change to a log. All the box calculations are in public/calc.js, not here.

const COLLECTIONS = ['parties', 'items', 'orders', 'days', 'settings'];
const ENTRY_MAY_WRITE = ['days']; // the factory person enters daily numbers and nothing else
const SESSION_DAYS = 60, TRIES = 5, NAME_TRIES = 30, WAIT = 15 * 60 * 1000, MAX_DOC = 200_000;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (col, id))',
  'CREATE INDEX IF NOT EXISTS docs_rev ON docs (rev)',
  'CREATE TABLE IF NOT EXISTS log (n INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, op TEXT NOT NULL, col TEXT NOT NULL, id TEXT NOT NULL, data TEXT)',
  'CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, label TEXT NOT NULL, role TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, name TEXT NOT NULL, until INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tries (k TEXT PRIMARY KEY, n INTEGER NOT NULL, since INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
];
let ready = false;
async function prepare(db) {
  if (ready) return;
  await db.batch([...SCHEMA.map(s => db.prepare(s)), db.prepare("INSERT OR IGNORE INTO meta VALUES ('pepper', ?)").bind(random(32))]);
  ready = true;
}

class Refuse extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const json = (body, status = 200, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b)) o[k] = isObj(b[k]) && isObj(o[k]) ? merge(o[k], b[k]) : b[k]; return o; };

/* ---------- people ---------- */
const cleanName = v => { const label = String(v ?? '').trim().replace(/\s+/g, ' '); if (!label || label.length > 40) throw new Refuse(400, 'bad_name'); return { label, name: label.toLowerCase() }; };
const HEX = (v, n) => { if (typeof v !== 'string' || !new RegExp(`^[0-9a-f]{${n}}$`).test(v)) throw new Refuse(400, 'bad_request'); return v; };
const cookieOf = req => /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.get('cookie') || '')?.[1];
const cookie = (req, v, days) => `sid=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;

async function whoIs(db, req) {
  const sid = cookieOf(req); if (!sid) return null;
  const h = await sha(sid), u = await db.prepare('SELECT u.name, u.label, u.role, s.until FROM sessions s JOIN users u ON u.name = s.name WHERE s.hash = ? AND s.until > ?').bind(h, Date.now()).first();
  if (u && u.until - Date.now() < (SESSION_DAYS - 1) * 86400e3) await db.prepare('UPDATE sessions SET until = ? WHERE hash = ?').bind(Date.now() + SESSION_DAYS * 86400e3, h).run();
  return u && { name: u.name, label: u.label, role: u.role, session: h };
}
async function signIn(db, req, user) {
  const sid = random(32);
  await db.batch([db.prepare('DELETE FROM sessions WHERE until < ?').bind(Date.now()), db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await sha(sid), user.name, Date.now() + SESSION_DAYS * 86400e3)]);
  return json({ user: { name: user.name, label: user.label, role: user.role } }, 200, { 'set-cookie': cookie(req, sid, SESSION_DAYS) });
}
async function guard(db, keys) {
  for (const [k, max] of keys) { const t = await db.prepare('SELECT n, since FROM tries WHERE k = ?').bind(k).first(); if (t && t.n >= max && Date.now() - t.since < WAIT) throw new Refuse(429, 'wait'); }
}
const failed = (db, keys) => db.batch(keys.map(([k]) => db.prepare('INSERT INTO tries VALUES (?1, 1, ?2) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN ?2 - since > ?3 THEN 1 ELSE n + 1 END, since = CASE WHEN ?2 - since > ?3 THEN ?2 ELSE since END').bind(k, Date.now(), WAIT)));

/* ---------- documents ---------- */
const amount = v => v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9);
function checkDay(d) { // numbers must be numbers, whoever sends them
  const ok = Object.keys(d).every(k => ['e', 'c', 'x', 'raddi', 'closed'].includes(k)) && amount(d.raddi) && ['e', 'c', 'x'].every(k => d[k] === undefined || isObj(d[k]))
    && Object.values(d.e || {}).every(v => v === null || (isObj(v) && ['made', 'wt', 'used', 'boxes', 'wip', 'out'].every(k => amount(v[k])) && ['t1', 't2'].every(k => v[k] == null || /^(\d\d:\d\d)?$/.test(v[k]))))
    && Object.values(d.c || {}).every(v => v === null || (isObj(v) && amount(v.s) && amount(v.b)))
    && Object.values(d.x || {}).every(v => v === null || (isObj(v) && amount(v.amt)));
  if (!ok) throw new Refuse(400, 'bad_day');
}
// Someone who is not the owner may add to a day, but not change or remove what is already saved in it.
const touchesSaved = (old, d) => ['e', 'c', 'x'].some(k => isObj(d[k]) && Object.keys(d[k]).some(id => old[k]?.[id])) || ('raddi' in d && typeof old.raddi === 'number');
async function write(db, user, { op, col, id, data }) {
  if (!COLLECTIONS.includes(col) || typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || !['set', 'update', 'delete'].includes(op) || (op !== 'delete' && !isObj(data))) throw new Refuse(400, 'bad_request');
  if (user.role !== 'owner' && (!ENTRY_MAY_WRITE.includes(col) || op === 'delete')) throw new Refuse(403, 'not_allowed');
  if (col === 'days' && !/^\d{4}-\d\d-\d\d$/.test(id)) throw new Refuse(400, 'bad_request');
  for (let tries = 0; tries < 6; tries++) { // two people saving the same day at once: read again and merge again
    const old = await db.prepare('SELECT data, rev, deleted FROM docs WHERE col = ? AND id = ?').bind(col, id).first(), rev = old?.rev ?? 0;
    if (user.role !== 'owner' && old && !old.deleted && (op === 'set' || touchesSaved(JSON.parse(old.data), data))) throw new Refuse(403, 'not_allowed');
    const next = op === 'delete' ? '{}' : JSON.stringify(op === 'update' && old && !old.deleted ? merge(JSON.parse(old.data), data) : data);
    if (next.length > MAX_DOC) throw new Refuse(413, 'too_big');
    if (col === 'days' && op !== 'delete') checkDay(JSON.parse(next));
    const [, r] = await db.batch([
      db.prepare('INSERT INTO log (at, who, op, col, id, data) SELECT ?, ?, ?, ?, ?, ? WHERE COALESCE((SELECT rev FROM docs WHERE col = ? AND id = ?), 0) = ?').bind(new Date().toISOString(), user.name, op, col, id, op === 'delete' ? old?.data ?? null : JSON.stringify(data), col, id, rev),
      db.prepare('INSERT INTO docs (col, id, data, rev, deleted) VALUES (?1, ?2, ?3, (SELECT MAX(n) FROM log), ?4) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, rev = excluded.rev, deleted = excluded.deleted WHERE docs.rev = ?5').bind(col, id, next, op === 'delete' ? 1 : 0, rev),
    ]);
    if (r.meta.changes) return json({ ok: true });
  }
  throw new Refuse(409, 'busy');
}

/* ---------- list of changes ---------- */
// The log keeps only what was sent, so the old values are found by going through the earlier changes of the same document.
const CHANGES = 100;
const note = (db, who, op, id, data) => db.prepare("INSERT INTO log (at, who, op, col, id, data) VALUES (?, ?, ?, 'people', ?, ?)").bind(new Date().toISOString(), who, op, id, JSON.stringify(data)).run(); // never a password or a key
const pick = (o, like) => Object.fromEntries(Object.keys(like).map(k => [k, isObj(like[k]) && isObj(o?.[k]) ? pick(o[k], like[k]) : o?.[k] ?? null]));
async function changes(db) {
  const [last, all, users] = (await db.batch([
    db.prepare('SELECT n FROM log ORDER BY n DESC LIMIT ?').bind(CHANGES),
    db.prepare('SELECT n, at, who, op, col, id, data FROM log WHERE EXISTS (SELECT 1 FROM (SELECT col AS c, id AS i FROM log ORDER BY n DESC LIMIT ?) WHERE c = col AND i = id) ORDER BY n').bind(CHANGES),
    db.prepare('SELECT name, label FROM users'),
  ])).map(r => r.results), from = last.at(-1)?.n ?? 0, label = new Map(users.map(u => [u.name, u.label])), now = new Map(), out = [];
  for (const { n, at, who, op, col, id, data } of all) {
    const key = col + '/' + id, was = now.get(key), sent = data ? JSON.parse(data) : {};
    if (col !== 'people') { if (op === 'delete') now.delete(key); else now.set(key, op === 'update' && was ? merge(was, sent) : sent); }
    if (n >= from) out.push({ n, at, who: label.get(who) || who, op, col, id, data: sent, was: was ? op === 'update' ? pick(was, sent) : was : null, name: (was || sent).name, item: (was || sent).item });
  }
  return out.reverse();
}

/* ---------- requests ---------- */
async function api(req, env) {
  const db = env.DB, url = new URL(req.url), path = url.pathname.slice(5), post = req.method === 'POST';
  if (!post && req.method !== 'GET') throw new Refuse(405, 'bad_request');
  if (post && (req.headers.get('x-register') !== '1' || (req.headers.get('origin') && req.headers.get('origin') !== url.origin))) throw new Refuse(403, 'not_allowed');
  await prepare(db);
  let body = {}; if (post) { try { body = await req.json(); } catch { throw new Refuse(400, 'bad_request'); } if (!isObj(body)) throw new Refuse(400, 'bad_request'); }
  const user = await whoIs(db, req);

  if (path === 'me') { const n = user ? 1 : (await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n; return json({ user: user && { name: user.name, label: user.label, role: user.role }, first: !n }); }
  if (post && path === 'salt') { const { name } = cleanName(body.name), u = await db.prepare('SELECT salt FROM users WHERE name = ?').bind(name).first(); return json({ salt: u?.salt ?? (await sha((await db.prepare("SELECT v FROM meta WHERE k = 'pepper'").first()).v + name)).slice(0, 32) }); }
  if (post && path === 'first') { // the first login of a new register becomes the owner; it works only once
    const { name, label } = cleanName(body.name), r = await db.prepare("INSERT INTO users SELECT ?, ?, 'owner', ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)").bind(name, label, HEX(body.salt, 32), await sha(HEX(body.key, 64))).run();
    if (!r.meta.changes) throw new Refuse(403, 'not_allowed'); await note(db, name, 'add', name, { label, role: 'owner' }); return signIn(db, req, { name, label, role: 'owner' });
  }
  if (post && path === 'login') {
    const { name } = cleanName(body.name), key = HEX(body.key, 64), keys = [[`${name}|${req.headers.get('cf-connecting-ip') || ''}`, TRIES], [name, NAME_TRIES]]; await guard(db, keys);
    const u = await db.prepare('SELECT * FROM users WHERE name = ?').bind(name).first();
    if (!u || !same(u.hash, await sha(key))) { await failed(db, keys); throw new Refuse(401, 'wrong_login'); }
    await db.prepare('DELETE FROM tries WHERE k = ?').bind(keys[0][0]).run(); return signIn(db, req, u);
  }

  if (!user) throw new Refuse(401, 'signed_out');
  if (post && path === 'logout') { await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(user.session).run(); return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) }); }
  if (!post && path === 'data') {
    const since = Math.max(0, Number(url.searchParams.get('since')) || 0), { results } = await db.prepare('SELECT col, id, data, rev, deleted FROM docs WHERE rev > ? ORDER BY rev').bind(since).all();
    return json(`{"rev":${results.at(-1)?.rev ?? since},"docs":[${results.map(d => `{"col":${JSON.stringify(d.col)},"id":${JSON.stringify(d.id)},${d.deleted ? '"gone":true' : `"data":${d.data}`}}`).join(',')}]}`);
  }
  if (post && path === 'write') return write(db, user, body);

  if (user.role !== 'owner') throw new Refuse(403, 'not_allowed');
  if (!post && path === 'people') return json({ people: (await db.prepare('SELECT name, label, role FROM users ORDER BY role DESC, name').all()).results });
  if (post && path === 'people') {
    const { name, label } = cleanName(body.name), role = body.role === 'owner' ? 'owner' : 'entry';
    const r = await db.prepare('INSERT OR IGNORE INTO users VALUES (?, ?, ?, ?, ?)').bind(name, label, role, HEX(body.salt, 32), await sha(HEX(body.key, 64))).run(); if (!r.meta.changes) throw new Refuse(409, 'name_taken'); await note(db, user.name, 'add', name, { label, role }); return json({ ok: true });
  }
  if (post && path === 'password') { // a new password signs that person out everywhere else
    const { name } = cleanName(body.name), [r] = await db.batch([db.prepare('UPDATE users SET salt = ?, hash = ? WHERE name = ?').bind(HEX(body.salt, 32), await sha(HEX(body.key, 64)), name), db.prepare('DELETE FROM sessions WHERE name = ? AND hash <> ?').bind(name, user.session), db.prepare('DELETE FROM tries WHERE k = ?1 OR k LIKE ?1 || \'|%\'').bind(name)]);
    if (!r.meta.changes) throw new Refuse(404, 'bad_request'); await note(db, user.name, 'password', name, {}); return json({ ok: true });
  }
  if (post && path === 'remove') { const { name } = cleanName(body.name); if (name === user.name) throw new Refuse(400, 'own_login'); const [r] = await db.batch([db.prepare('DELETE FROM users WHERE name = ?').bind(name), db.prepare('DELETE FROM sessions WHERE name = ?').bind(name)]); if (r.meta.changes) await note(db, user.name, 'remove', name, {}); return json({ ok: true }); }
  if (!post && path === 'changes') return json({ changes: await changes(db) });
  if (!post && path === 'log') return json({ log: (await db.prepare('SELECT n, at, who, op, col, id, data FROM log ORDER BY n DESC LIMIT 200').all()).results });
  throw new Refuse(404, 'bad_request');
}

export default {
  async fetch(req, env) {
    if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env); } catch (e) {
      if (e instanceof Refuse) return json({ error: e.code }, e.status);
      console.error(e); return json({ error: 'server' }, 500);
    }
  },
};
