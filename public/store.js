/* Talks to the server: sign in, load, save and keep in step with other phones. app.js uses only window.Store. */
(() => {
  const EVERY = 15000, COLS = {}, subs = [], losing = [];
  let rev = 0, user = null, loaded = false, timer = 0, busy = null;
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  async function call(path, body) {
    let r; try { r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-register': '3' }, body: JSON.stringify(body) } : {}); } catch { throw { code: 'offline' }; }
    let d = {}; try { d = await r.json(); } catch { /* handled by the status */ }
    if (r.ok) return d;
    if (r.status === 401 && d.error === 'signed_out' && user) location.reload();
    throw { code: d.error || 'server' };
  }
  /* The password never leaves the phone: a long calculation turns it into a key, and only the key is sent. */
  async function stretch(password, salt) {
    const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: e.encode(salt), iterations: 310000 }, k, 256));
  }
  const fresh = async password => { const salt = hex(crypto.getRandomValues(new Uint8Array(16))); return { salt, key: await stretch(password, salt) }; };

  const show = cols => subs.forEach(([c, f]) => { if (cols.has(c)) f({ docs: [...(COLS[c] || [])].map(([id, d]) => ({ id, data: () => d })), metadata: { fromCache: false } }); });
  function sync() {
    if (busy) return busy;
    return busy = (async () => {
      const d = await call('data?since=' + rev), changed = new Set(loaded ? [] : subs.map(s => s[0]));
      for (const x of d.docs) { const m = COLS[x.col] ??= new Map(); if (x.gone) m.delete(x.id); else m.set(x.id, x.data); changed.add(x.col); }
      rev = d.rev; loaded = true; if (changed.size) show(changed);
    })().finally(() => { busy = null; });
  }
  const again = async () => { if (busy) await busy.catch(() => {}); return sync(); }; // a read that surely starts after our own save
  function tick() { clearTimeout(timer); timer = setTimeout(async () => { if (!document.hidden) { try { await sync(); losing.forEach(f => f(false)); } catch { losing.forEach(f => f(true)); } } tick(); }, EVERY); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && user) sync().then(() => losing.forEach(f => f(false)), () => losing.forEach(f => f(true))); });
  addEventListener('online', () => { if (user) sync().then(() => losing.forEach(f => f(false)), () => {}); });

  const save = async (op, key, data) => { const [col, id] = key.split('/'); await call('write', { op, col, id, data }); await again().catch(() => {}); };
  window.Store = {
    get user() { return user; },
    me: async () => { const d = await call('me'); user = d.user; return d; },
    first: async (name, password) => { user = (await call('first', { name, ...(await fresh(password)) })).user; },
    login: async (name, password) => { const { salt } = await call('salt', { name }); user = (await call('login', { name, key: await stretch(password, salt) })).user; },
    logout: async () => { try { await call('logout', {}); } finally { location.reload(); } },
    people: { list: async () => (await call('people')).people, add: async (name, role, password) => call('people', { name, role, ...(await fresh(password)) }), password: async (name, password) => call('password', { name, ...(await fresh(password)) }), remove: name => call('remove', { name }) },
    changes: async () => (await call('changes')).changes,
    ask: async (date, patch, why) => { await call('ask', { date, patch, why }); await again().catch(() => {}); },
    takeBack: async id => { try { await call('takeback', { id }); } finally { await again().catch(() => {}); } },
    decide: async (id, at, yes, seen) => { try { await call('decide', { id, at, yes, rev: seen }); } finally { await again().catch(() => {}); } },
    get rev() { return rev; },
    collection: c => ({ onSnapshot: f => subs.push([c, f]) }),
    doc: key => ({ set: d => save('set', key, d), update: d => save('update', key, d), delete: () => save('delete', key) }),
    start: async lost => { losing.push(lost); tick(); return sync(); },
    everything: () => Object.fromEntries(Object.entries(COLS).map(([c, m]) => [c, Object.fromEntries(m)])),
    download: (name, text, type = 'text/csv') => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); },
  };
})();
