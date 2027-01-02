/* Dead Zone — multi-device link v0.28.4
   A tiny live database that every device in a room reads and writes.
   Two back ends behind the same calls:
     - Firebase Realtime Database, when firebase-config.js holds your project's config (real devices, anywhere)
     - Local test mode otherwise: a database in this browser's storage, shared between its tabs only
   The game itself never talks to the network directly; ui.js uses DZ_NET. */
(function () {
  const CFG = window.DZ_FIREBASE || null;
  const FB_VER = '10.14.1';
  const clone = v => v === undefined ? null : JSON.parse(JSON.stringify(v));
  const split = p => String(p).split('/').filter(Boolean);

  /* ---------- local test back end (tabs of one browser) ---------- */
  function LocalDB() {
    const KEY = 'deadzone.localnet', chan = 'BroadcastChannel' in window ? new BroadcastChannel('deadzone-localnet') : null;
    const subs = new Set(), discon = [];
    const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
    const at = (t, p) => split(p).reduce((o, k) => (o == null ? null : o[k] === undefined ? null : o[k]), t);
    function put(t, p, v) {
      const ks = split(p); if (!ks.length) return v == null ? {} : v;
      let o = t; for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
      const k = ks[ks.length - 1];
      if (v == null) delete o[k]; else o[k] = clone(v);
      return t;
    }
    function write(fn) { const t = read(); fn(t); localStorage.setItem(KEY, JSON.stringify(t)); notify(); if (chan) chan.postMessage(1); }
    function notify() { const t = read(); subs.forEach(f => f(t)); }
    if (chan) chan.onmessage = () => notify();
    addEventListener('storage', e => { if (e.key === KEY) notify(); });
    addEventListener('pagehide', () => { if (discon.length) write(t => discon.forEach(([p, v]) => put(t, p, v))); });
    let uid = sessionStorage.getItem('deadzone.localuid');
    if (!uid) { uid = 'u' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('deadzone.localuid', uid); }
    return {
      kind: 'local', uid,
      ready: () => Promise.resolve(uid),
      on(p, cb) {
        let last;
        const f = t => { const v = at(t, p), j = JSON.stringify(v); if (j !== last) { last = j; cb(clone(v)); } };
        subs.add(f); setTimeout(() => f(read()), 0);
        return () => subs.delete(f);
      },
      onChildAdded(p, fromKey, cb) {
        const seen = new Set();
        const f = t => { const v = at(t, p) || {}; Object.keys(v).sort().forEach(k => { if (!seen.has(k) && (!fromKey || k >= fromKey)) { seen.add(k); cb(k, clone(v[k])); } }); };
        subs.add(f); setTimeout(() => f(read()), 0);
        return () => subs.delete(f);
      },
      get: p => Promise.resolve(clone(at(read(), p))),
      set: (p, v) => { write(t => put(t, p, v)); return Promise.resolve(); },
      update: (p, o) => { write(t => { for (const k in o) put(t, p + '/' + k, o[k]); }); return Promise.resolve(); },
      remove: p => { write(t => put(t, p, null)); return Promise.resolve(); },
      transaction(p, fn) { let ok = false; write(t => { const r = fn(clone(at(t, p))); if (r !== undefined) { put(t, p, r); ok = true; } }); return Promise.resolve(ok); },
      onDisconnect(p, v) { discon.push([p, v]); },
      cancelDisconnect(p) { for (let i = discon.length - 1; i >= 0; i--) if (discon[i][0] === p) discon.splice(i, 1); },
      onConnected(cb) { setTimeout(() => cb(true), 0); return () => {}; }
    };
  }

  /* ---------- Firebase back end ---------- */
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
  }
  function FireDB() {
    let db = null, uid = null;
    const ref = p => db.ref(p);
    const ready = (async () => {
      const base = 'https://www.gstatic.com/firebasejs/' + FB_VER + '/';
      await loadScript(base + 'firebase-app-compat.js');
      await Promise.all([loadScript(base + 'firebase-auth-compat.js'), loadScript(base + 'firebase-database-compat.js')]);
      const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(CFG);
      const cred = await app.auth().signInAnonymously();
      uid = cred.user.uid; api.uid = uid;
      db = app.database();
      return uid;
    })();
    const api = {
      kind: 'firebase', uid: null,
      ready: () => ready,
      on(p, cb) { const r = ref(p), h = r.on('value', s => cb(s.val())); return () => r.off('value', h); },
      onChildAdded(p, fromKey, cb) { let q = ref(p).orderByKey(); if (fromKey) q = q.startAt(fromKey); const h = q.on('child_added', s => cb(s.key, s.val())); return () => q.off('child_added', h); },
      get: p => ref(p).get().then(s => s.val()),
      set: (p, v) => ref(p).set(v),
      update: (p, o) => ref(p).update(o),
      remove: p => ref(p).remove(),
      transaction: (p, fn) => ref(p).transaction(cur => { const r = fn(cur); return r; }, undefined, false).then(r => r.committed),
      onDisconnect: (p, v) => ref(p).onDisconnect().set(v),
      cancelDisconnect: p => ref(p).onDisconnect().cancel(),
      onConnected(cb) { const r = db.ref('.info/connected'), h = r.on('value', s => cb(!!s.val())); return () => r.off('value', h); }
    };
    return api;
  }

  /* A short, non-secret fingerprint for room passwords. It keeps strangers out of a casual game; it is not real security. */
  function hashPw(pw, salt) {
    const str = salt + ':' + pw;
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  const newId = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6);
  const logKey = n => 'n' + String(n).padStart(7, '0');

  let DB = null;
  window.DZ_NET = {
    configured: !!(CFG && CFG.apiKey && CFG.databaseURL && !/PASTE/i.test(CFG.apiKey + CFG.appId)),
    get kind() { return DB ? DB.kind : (this.configured ? 'firebase' : 'local'); },
    get uid() { return DB && DB.uid; },
    connect() { if (!DB) DB = this.configured ? FireDB() : LocalDB(); return DB.ready(); },
    db: () => DB,
    hashPw, newId, logKey
  };
})();
