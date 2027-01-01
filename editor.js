/* Dead Zone — op editor v0.25.12
   Make ops the way the board game does: lay modular 4×4 city blocks side by side, rotate them so their
   roads meet in two-lane streets, then drop markers (start, exit, crates, keycards, stashes, survivors,
   breaches) and write the briefing. Uses the same op format as content.js;
   custom tiles travel inside the op (op.customBlocks), so a share code is self-contained. */
(function (g) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const C = () => g.DZ_CONTENT, D = () => g.DZ, A = () => g.DZ_ART;
  const UI = () => g.DZ_UI || {};
  const toast = m => (UI().toast ? UI().toast(m) : null);
  const clone = o => JSON.parse(JSON.stringify(o));
  const N = 4, U = 100, MAXT = 8;
  const KINDS = { diner: 'Diner', pharmacy: 'Pharmacy', laundromat: 'Laundromat', house: 'House', autoshop: 'Auto shop', garage: 'Garage', warehouse: 'Warehouse', office: 'Office',
    police: 'Police', school: 'School', church: 'Church', hospital: 'Hospital', bar: 'Bar', grocery: 'Grocery', safehouse: 'Safehouse' };
  const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];
  const TERR = [['.', 'Road'], [',', 'Park'], [':', 'Parking lot'], ['-', 'Alley'], ['_', 'Hall (indoors)'], ['~', 'Platform'], ['=', 'Train track'], ['%', 'River'], ['#', 'Bridge']];
  const TRC = { '.': 'road', ',': 'park', ':': 'lot', '-': 'alley', '_': 'hall', '~': 'platform', '=': 'rail', '%': 'water', '#': 'bridge' };
  // A door can sit between a building and anything else, or between a hall and the outdoors (never on the track: the train has its own doors).
  const doorable = (a, b) => a !== b && !/[=%#]/.test(a) && !/[=%#]/.test(b) && (/[a-z]/.test(a) || /[a-z]/.test(b) || (a === '_') !== (b === '_'));
  const LS_OPS = 'deadzone.myops', LS_DRAFT = 'deadzone.editdraft2';
  const STEPS = [['tiles', '1', 'Tiles'], ['markers', '2', 'Markers'], ['mission', '3', 'Mission'], ['test', '4', 'Test & share']];

  /* ---------- storage ---------- */
  function myOps() { try { const a = JSON.parse(localStorage.getItem(LS_OPS) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function saveMyOps(list) { try { localStorage.setItem(LS_OPS, JSON.stringify(list)); return true; } catch (e) { toast('This browser won\u2019t let the page save. Use the share code to keep your op.'); return false; } }
  function saveDraft() { try { localStorage.setItem(LS_DRAFT, JSON.stringify(ed.op)); } catch (e) {} }

  /* ---------- op helpers ---------- */
  const newId = () => 'custom-' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  function blankOp() {
    return { id: newId(), name: 'New op', brief: 'Describe the situation and what the squad has to do.', tips: [], size: [2, 2], tileSize: N, blocks: [],
      start: null, exit: null, crates: [], cratesNeeded: 0, objectives: [], barricades: [], spawns: [], breaches: [], cars: [], items: [], generators: [], terminals: [], boats: [], docks: [], loseOnAnyDeath: false, customBlocks: {}, autoBrief: true };
  }
  function normalize(op) {
    const o = clone(op);
    o.blocks = o.blocks || []; o.crates = o.crates || []; o.objectives = o.objectives || []; o.barricades = o.barricades || []; o.spawns = o.spawns || []; o.breaches = o.breaches || []; o.tips = o.tips || []; o.customBlocks = o.customBlocks || {};
    ['cars', 'items', 'generators', 'terminals', 'boats', 'docks'].forEach(k => { o[k] = o[k] || []; });
    if (!o.size) { let r = 0, c = 0; o.blocks.forEach(p => { r = Math.max(r, p.at[0]); c = Math.max(c, p.at[1]); }); o.size = [r + 1, c + 1]; }
    o.tileSize = o.tileSize || D().tileSizeOf(o);
    if (o.cratesNeeded == null) o.cratesNeeded = o.crates.length;
    return o;
  }
  function copyOf(op, rename) { const o = normalize(op); o.id = newId(); if (rename) o.name = o.name.replace(/^Op \d+ \u2014 /, '') + ' (copy)'; return o; }
  const library = () => C().tiles;
  // Tiles edited in place on the map (oneOff) belong to their square only: they don't show in the tray.
  const customTiles = () => Object.fromEntries(Object.entries(ed.op.customBlocks).filter(([, d]) => d.grid && d.grid.length === N && !d.oneOff));
  const tileDef = k => ed.op.customBlocks[k] || library()[k];
  const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
  const slotAt = (br, bc) => ed.op.blocks.findIndex(p => p.at[0] === br && p.at[1] === bc);

  /* ---------- state ---------- */
  const ed = { op: null, step: 'tiles', pick: null, slot: null, tool: 'start', sel: null, filter: 'All', inside: false, hist: [], built: false, open: false, design: null, brush: 'a', thumbs: {} };

  function change(fn, keepSel) {
    ed.hist.push(JSON.stringify(ed.op)); if (ed.hist.length > 100) ed.hist.shift();
    fn(ed.op);
    pruneOneOffs(ed.op);
    if (ed.op.autoBrief) rewriteBrief();
    if (!keepSel) checkSel();
    saveDraft(); render();
  }
  // An edited-in-place tile lives only as long as some square uses it.
  function pruneOneOffs(o) {
    Object.keys(o.customBlocks || {}).forEach(k => { if (o.customBlocks[k].oneOff && !o.blocks.some(p => p.block === k)) delete o.customBlocks[k]; });
  }
  // The briefing and field notes written from the map and markers (see DZ.autoBrief).
  function rewriteBrief() {
    try { const b = D().autoBrief(ed.op); if (b.brief) ed.op.brief = b.brief; ed.op.tips = b.tips; } catch (e) {}
  }
  function undo() { if (!ed.hist.length) return toast('Nothing to undo.'); ed.op = JSON.parse(ed.hist.pop()); ed.sel = null; ed.slot = null; saveDraft(); render(); }
  function checkSel() {
    if (ed.sel && !({ crate: ed.op.crates, breach: ed.op.breaches, obj: ed.op.objectives, spawn: ed.op.spawns, car: ed.op.cars, item: ed.op.items, term: ed.op.terminals, herd: ed.op.herd ? [ed.op.herd] : [] }[ed.sel.kind] || [])[ed.sel.idx]) ed.sel = null;
    if (ed.slot && slotAt(ed.slot[0], ed.slot[1]) < 0) ed.slot = null;
  }

  /* ---------- previews ---------- */
  function previewState(op, inside) {
    const map = D().buildMap(op);
    const W = map.w, cid = p => (p ? p[0] * W + p[1] : -1);
    if (inside) Object.values(map.buildings).forEach(b => { b.opened = true; });
    const objs = (op.objectives || []).filter(o => o.cell).map((o, i) => {
      const x = { i, type: o.type, cell: cid(o.cell), done: false };
      if (o.type === 'key' && o.locks) { const lc = map.cells[cid(o.locks)]; if (lc && lc.t === 'room') map.buildings[lc.b].locked = i; }
      return x;
    });
    const noT = map.tracks.map((tk, i) => (D().trainRoute(tk, D().trainCfg(op, i)).none ? i : -1)).filter(i => i >= 0);
    return { editor: true, map, objs, noTrainTracks: noT, barricades: (op.barricades || []).map(b => ({ cell: cid(b), hp: 4 })), spawns: (op.spawns || []).map(p => D().normSpawn(p)).map(p => ({ cell: cid(p.cell), used: false, act: p.act, mix: p.mix, where: D().spawnWhere(map, cid(p.cell)) })),
      crates: (op.crates || []).map((c, i) => ({ cell: cid(c), idx: i, taken: false })), cratesNeeded: op.cratesNeeded || 0,
      breaches: (op.breaches || []).map(b => ({ cell: cid(b.cell), active: b.active })), exit: op.exit ? cid(op.exit) : -1,
      scav: [], hollows: [], racket: {}, bodies: [],
      cars: (op.cars || []).map((c, i) => ({ id: i, cell: cid(c.cell), spot: c.spot || 'C', hp: c.sabotaged ? 1 : 4, gas: c.gas == null ? 3 : c.gas, alarm: c.alarm !== false && !c.sabotaged, sabotaged: !!c.sabotaged })),
      items: (op.items || []).map((it, i) => ({ id: i, cell: cid(it.cell), item: it.item })), gas: {}, fires: {},
      gens: (op.generators || []).map((g, i) => ({ id: i, cell: cid(g), fuel: 0 })), terminals: (op.terminals || []).map((t, i) => ({ id: i, cell: cid(t.cell), track: t.track, bridge: t.bridge })),
      boats: (op.boats || []).map((b, i) => ({ id: i, cell: cid(b) })), docks: (op.docks || []).map(cid), deadRise: op.deadRise !== false,
      bridges: map.bridges.map((b, i) => ({ lowered: !!(op.bridges && op.bridges[i] && op.bridges[i].lowered) })) };
  }
  function thumb(key, def, fresh) {
    const k = key + ':' + (def.name || '') + ':' + JSON.stringify(def.grid) + JSON.stringify(def.doors);
    if (!fresh && ed.thumbs[k]) return ed.thumbs[k];
    const op = { size: [1, 1], tileSize: N, blocks: [{ block: key, rot: 0, at: [0, 0] }], customBlocks: { [key]: def } };
    let svg;
    try { const S = previewState(op, true); svg = '<svg viewBox="0 0 ' + N * U + ' ' + N * U + '" aria-hidden="true">' + A().ground(S) + A().train(S) + A().walls(S) + '</svg>'; }
    catch (e) { svg = '<svg viewBox="0 0 500 500"></svg>'; }
    return (ed.thumbs[k] = svg);
  }
  /* what runs along each edge of a placed tile: 'road' (a street lane), 'hall' (indoor corridor) or 'solid' */
  function arms(def, rot) {
    const g = D().rotBlock(def, rot).grid, col = c => g.map(r => r[c]).join('');
    const kind = str => /^[.,:\-]+$/.test(str) && str.includes('.') ? 'road' : /^_+$/.test(str) ? 'hall' : 'solid';
    return { N: kind(g[0].join('')), E: kind(col(N - 1)), S: kind(g[N - 1].join('')), W: kind(col(0)) };
  }

  /* ---------- layout ---------- */
  function build() {
    if (ed.built) return;
    ed.built = true;
    $('editor').innerHTML =
      '<div class="ed2">' +
      '<aside class="tray"><div class="trayhead"><h2>Tiles</h2><small id="trayCount"></small></div><div class="chips" id="trayChips"></div><div class="tlist" id="tList"></div></aside>' +
      '<section class="edcanvas">' +
        '<div class="edbar"><input id="edName" aria-label="Op name" maxlength="40">' +
        '<span class="szc">Width <button data-e="w-" aria-label="Narrower">\u2212</button><b id="edW"></b><button data-e="w+" aria-label="Wider">+</button></span>' +
        '<span class="szc">Height <button data-e="h-" aria-label="Shorter">\u2212</button><b id="edH"></b><button data-e="h+" aria-label="Taller">+</button></span>' +
        '<button data-e="random" title="Fill the map with random tiles that join up">Random map</button><button data-e="undo" title="Undo (Ctrl+Z)">Undo</button><button data-e="back">Back to game</button></div>' +
        '<div class="edscroll" id="edScroll"><div class="edboard" id="edBoard"><svg id="emap" xmlns="http://www.w3.org/2000/svg"></svg><div class="slots" id="edSlots"></div></div></div>' +
        '<p class="hint" id="edHint"></p>' +
      '</section>' +
      '<aside class="side edpanel"><div class="esteps" role="tablist" id="edSteps"></div><div class="box" id="edVal"></div><div class="box" id="edPanel"></div></aside>' +
      '</div><div class="design" id="edDesign" hidden></div>';
    const root = $('editor');
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    $('edBoard').addEventListener('click', onMapClick);
    // drag and drop: tray -> slot, slot -> slot
    root.addEventListener('dragstart', e => {
      const t = e.target.closest('[data-tile]'), s = e.target.closest('.eslot[data-has]');
      if (t) e.dataTransfer.setData('text/plain', 'tile:' + t.dataset.tile);
      else if (s) e.dataTransfer.setData('text/plain', 'slot:' + s.dataset.slot);
      e.dataTransfer.effectAllowed = 'copyMove';
    });
    $('edSlots').addEventListener('dragover', e => { const s = e.target.closest('.eslot'); if (s && ed.step === 'tiles') { e.preventDefault(); s.classList.add('over'); } });
    $('edSlots').addEventListener('dragleave', e => { const s = e.target.closest('.eslot'); if (s) s.classList.remove('over'); });
    $('edSlots').addEventListener('drop', e => {
      const s = e.target.closest('.eslot'); if (!s) return;
      e.preventDefault();
      const [br, bc] = s.dataset.slot.split(',').map(Number), d = e.dataTransfer.getData('text/plain');
      if (d.startsWith('tile:')) placeTile(d.slice(5), br, bc);
      else if (d.startsWith('slot:')) moveTile(d.slice(5).split(',').map(Number), [br, bc]);
    });
    document.addEventListener('keydown', e => {
      if (!ed.open || ed.design || e.target.matches('input,textarea,select')) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); }
      else if (k === 'r' && ed.slot) rotateSlot(e.shiftKey ? 3 : 1);
      else if (k === 'e' && ed.slot && ed.step === 'tiles') editSlot();
      else if ((k === 'delete' || k === 'backspace') && ed.slot) removeSlot();
      else if (k === 'escape') { ed.pick = null; ed.slot = null; ed.sel = null; render(); }
    });
  }

  /* ---------- tile actions ---------- */
  function placeTile(key, br, bc) {
    if (!tileDef(key)) return;
    change(o => { const i = slotAt(br, bc); if (i >= 0) o.blocks.splice(i, 1); o.blocks.push({ block: key, rot: 0, at: [br, bc] }); });
    ed.slot = [br, bc]; render();
  }
  function moveTile(from, to) {
    if (same(from, to)) return;
    change(o => {
      const a = o.blocks.find(p => same(p.at, from)), b = o.blocks.find(p => same(p.at, to));
      if (a) a.at = to.slice(); if (b) b.at = from.slice();
    });
    ed.slot = to; render();
  }
  function rotateSlot(n) { const i = slotAt(ed.slot[0], ed.slot[1]); if (i < 0) return; change(o => { o.blocks[i].rot = ((o.blocks[i].rot || 0) + n) % 4; }); }
  function removeSlot() { const s = ed.slot; ed.slot = null; change(o => { o.blocks = o.blocks.filter(p => !same(p.at, s)); }); }
  function resize(dc, dr) {
    const c = Math.max(1, Math.min(MAXT, ed.op.size[1] + dc)), r = Math.max(1, Math.min(MAXT, ed.op.size[0] + dr));
    if (c === ed.op.size[1] && r === ed.op.size[0]) return toast('Maps can be 1 to ' + MAXT + ' tiles in each direction.');
    change(o => {
      o.size = [r, c];
      const w = c * N, h = r * N, inb = p => p && p[0] < h && p[1] < w;
      o.blocks = o.blocks.filter(p => p.at[0] < r && p.at[1] < c);
      if (!inb(o.start)) o.start = null;
      if (!inb(o.exit)) o.exit = null;
      for (let i = o.crates.length - 1; i >= 0; i--) if (!inb(o.crates[i])) removeCrate(o, i);
      o.breaches = o.breaches.filter(b => inb(b.cell));
      o.barricades = o.barricades.filter(inb); o.spawns = o.spawns.filter(x => inb(Array.isArray(x) ? x : x.cell));
      for (let i = o.objectives.length - 1; i >= 0; i--) if (!inb(o.objectives[i].cell)) removeObj(o, i); else if (o.objectives[i].locks && !inb(o.objectives[i].locks)) delete o.objectives[i].locks;
    });
  }

  /* Random map: every slot gets a tile turned so its road edges face its neighbours' road edges
     (two-lane streets) and its buildings face the map edge. Each numbered tile (A or B side) is
     used once while there are enough, like the physical set. */
  function randomMap() {
    const [rows, cols] = ed.op.size, lib = library(), keys = Object.keys(lib).filter(k => lib[k].road !== 'Interior' && lib[k].road !== 'Rail');
    let best = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const used = new Set(), blocks = [];
      const at = (r, c) => blocks.find(p => p.at[0] === r && p.at[1] === c);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        let opts = [];
        keys.forEach(k => {
          const num = lib[k].code.replace(/[AB]$/, '');
          if (used.has(num) && used.size < 12) return;
          for (let rot = 0; rot < 4; rot++) {
            const a = arms(lib[k], rot); let sc = Math.random() * 1.2;
            const L = at(r, c - 1), T = at(r - 1, c);
            const pair = (x, y) => (x === 'road' && y === 'road' ? 4 : x === 'solid' && y === 'solid' ? 1.5 : -4);
            if (L) sc += pair(arms(lib[L.block], L.rot).E, a.W);
            if (T) sc += pair(arms(lib[T.block], T.rot).S, a.N);
            // the map edge: buildings, not a road running along it; inner edges want roads
            [['N', r === 0], ['W', c === 0], ['E', c === cols - 1], ['S', r === rows - 1]].forEach(([d, outer]) => { sc += outer ? (a[d] === 'road' ? -2 : 1) : (a[d] === 'road' ? 1 : -1); });
            opts.push({ k, rot, sc, num });
          }
        });
        opts.sort((x, y) => y.sc - x.sc);
        const top = opts.filter(o => o.sc >= opts[0].sc - 0.8), pick = top[Math.floor(Math.random() * top.length)];
        used.add(pick.num); blocks.push({ block: pick.k, rot: pick.rot, at: [r, c] });
      }
      // score: how much of the walkable ground is connected
      const test = { size: ed.op.size, tileSize: N, blocks, customBlocks: ed.op.customBlocks };
      const m = D().buildMap(test), walk = m.cells.map((x, i) => i).filter(i => m.cells[i].t === 'street');
      if (!walk.length) continue;
      const seen = new Set([walk[0]]), q = [walk[0]], fake = { map: m };
      while (q.length) { const x = q.shift(); D().neighbors(fake, x).forEach(n => { if (D().edge(fake, x, n) !== 'wall' && !seen.has(n)) { seen.add(n); q.push(n); } }); }
      const score = seen.size / m.cells.length;
      if (!best || score > best.score) best = { blocks, score };
      if (score > 0.97) break;
    }
    change(o => { o.blocks = best.blocks; o.start = null; o.exit = null; o.crates = []; o.objectives = []; o.breaches = []; o.cratesNeeded = 0; });
    toast('Random map laid out. Markers were cleared: place them in step 2, or use Suggest markers.');
  }

  /* Suggest markers: start near the middle, exit on a far map edge, crates in far buildings, breaches on edge roads. */
  function suggestMarkers() {
    const op = ed.op, m = D().buildMap(op), W = m.w, H = m.h, fake = { map: m };
    const isRoad = i => m.cells[i].t === 'street';
    const rc = i => [Math.floor(i / W), i % W];
    const bfs = from => { const d = new Map([[from, 0]]), q = [from]; while (q.length) { const x = q.shift(); D().neighbors(fake, x).forEach(n => { if (D().edge(fake, x, n) !== 'wall' && !d.has(n)) { d.set(n, d.get(x) + 1); q.push(n); } }); } return d; };
    const roads = m.cells.map((x, i) => i).filter(i => isRoad(i) && !m.cells[i].f);
    if (!roads.length) return toast('Place some tiles with roads first.');
    const mid = [(H - 1) / 2, (W - 1) / 2], dmid = i => Math.abs(rc(i)[0] - mid[0]) + Math.abs(rc(i)[1] - mid[1]);
    const start = roads.slice().sort((a, b) => dmid(a) - dmid(b))[0], dist = bfs(start);
    const onEdge = i => { const [r, c] = rc(i); return r === 0 || c === 0 || r === H - 1 || c === W - 1; };
    const edgeRoads = roads.filter(i => onEdge(i) && dist.has(i)).sort((a, b) => dist.get(b) - dist.get(a));
    if (!edgeRoads.length) return toast('No road reaches the map edge, so there is nowhere for an exit or breaches. Try other tiles.');
    const exit = edgeRoads[0];
    const tiles = op.size[0] * op.size[1], nCrates = Math.max(1, Math.min(5, tiles));
    const bld = Object.values(m.buildings).filter(b => b.zones.some(z => dist.has(z)))
      .map(b => ({ b, z: b.zones.slice().sort((x, y) => (dist.get(y) || 0) - (dist.get(x) || 0))[0] }))
      .sort((x, y) => (dist.get(y.z) || 0) - (dist.get(x.z) || 0));
    const crates = [];
    bld.forEach(x => { if (crates.length < nCrates && crates.every(c => Math.abs(rc(c)[0] - rc(x.z)[0]) + Math.abs(rc(c)[1] - rc(x.z)[1]) > 3)) crates.push(x.z); });
    const dexit = bfs(exit);
    const brs = edgeRoads.filter(i => i !== exit).sort((a, b) => Math.min(dist.get(b), dexit.get(b) || 0) - Math.min(dist.get(a), dexit.get(a) || 0));
    const nB = tiles >= 4 ? 3 : 2;
    const picked = [];
    brs.forEach(i => { if (picked.length < nB && picked.every(p => Math.abs(rc(p)[0] - rc(i)[0]) + Math.abs(rc(p)[1] - rc(i)[1]) > 4)) picked.push(i); });
    change(o => {
      o.start = rc(start); o.exit = rc(exit); o.crates = crates.map(rc); o.cratesNeeded = crates.length > 3 ? crates.length - 1 : crates.length;
      o.breaches = picked.map((i, k) => (k === 2 ? { cell: rc(i), active: false, activateOnCrate: crates.length - 1 } : { cell: rc(i), active: true }));
    });
    toast('Markers placed. Move any of them with the tools below.');
  }

  /* ---------- markers ---------- */
  function removeObj(o, i) {
    o.objectives.splice(i, 1);
    o.breaches.forEach(b => { if (b.activateOnObj === i) delete b.activateOnObj; else if (b.activateOnObj > i) b.activateOnObj--; });
  }
  function removeCrate(o, i) {
    o.crates.splice(i, 1);
    o.breaches.forEach(b => { if (b.activateOnCrate === i) delete b.activateOnCrate; else if (b.activateOnCrate > i) b.activateOnCrate--; });
    o.cratesNeeded = Math.min(o.cratesNeeded, o.crates.length);
  }

  /* ---------- rendering ---------- */
  function renderTray() {
    const lib = library(), cust = customTiles(), f = ed.filter;
    const chips = ['All'].concat(C().tileRoads).concat(Object.keys(cust).length ? ['Custom'] : []);
    $('trayChips').innerHTML = chips.map(c => '<button data-e="filter" data-v="' + esc(c) + '" class="' + (f === c ? 'on' : '') + '">' + esc(c) + '</button>').join('');
    const cards = [];
    if (f === 'All' || f === 'Custom') Object.keys(cust).forEach(k => cards.push([k, cust[k], true]));
    Object.keys(lib).forEach(k => { if (f === 'All' || lib[k].road === f) cards.push([k, lib[k], false]); });
    $('trayCount').textContent = Object.keys(lib).length + ' tiles' + (Object.keys(cust).length ? ' + ' + Object.keys(cust).length + ' custom' : '') + ' \u00b7 drag onto the map';
    $('tList').innerHTML = '<button class="tc new" data-e="design">+<span>Design a tile</span></button>' + cards.map(([k, d, mine]) =>
      '<div class="tc' + (ed.pick === k ? ' on' : '') + '" data-tile="' + esc(k) + '" draggable="true" data-e="pickTile" data-v="' + esc(k) + '" title="' + esc(d.name) + '">' + thumb(k, d) +
      '<span><b>' + esc(d.code || 'Custom') + '</b> ' + esc(d.name) + '<small>' + esc(d.road || 'Custom') + '</small></span>' +
      (mine ? '<button class="mini" data-e="editTile" data-v="' + esc(k) + '" title="Edit this tile">\u270e</button>' : '') + '</div>').join('');
  }

  function renderMap() {
    const op = ed.op, S = previewState(op, ed.inside), { w, h } = S.map, a = A();
    let ov = '';
    for (let br = 0; br < op.size[0]; br++) for (let bc = 0; bc < op.size[1]; bc++) {
      const x = bc * N * U, y = br * N * U;
      ov += '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="' + (N * U - 4) + '" height="' + (N * U - 4) + '" fill="none" stroke="#f2c14e" stroke-opacity="' + (slotAt(br, bc) >= 0 ? (ed.step === 'tiles' ? '.35' : '.12') : '.55') + '" stroke-width="4" stroke-dasharray="20 14"/>';
    }
    if (op.start) {
      const x = op.start[1] * U, y = op.start[0] * U;
      ov += '<g transform="translate(' + x + ' ' + y + ')"><rect x="5" y="5" width="90" height="90" rx="8" fill="#5ec8d8" fill-opacity=".18" stroke="#5ec8d8" stroke-width="4"/>' +
        [0, 1, 2, 3].map(i => '<circle cx="' + (30 + (i % 2) * 40) + '" cy="' + (28 + Math.floor(i / 2) * 26) + '" r="10" fill="' + C().roster[i].color + '" stroke="#120e0c" stroke-width="2.5"/>').join('') +
        '<text x="50" y="88" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="700" font-size="17" fill="#bff3fb" letter-spacing="2">START</text></g>';
    }
    op.crates.forEach((c, i) => {
      ov += '<g font-family="Barlow Condensed,sans-serif" font-weight="700"><circle cx="' + (c[1] * U + 22) + '" cy="' + (c[0] * U + 22) + '" r="14" fill="#e8b13a" stroke="#2a1d06" stroke-width="2"/><text x="' + (c[1] * U + 22) + '" y="' + (c[0] * U + 28) + '" text-anchor="middle" font-size="17" fill="#2a1d06">' + (i + 1) + '</text></g>';
    });
    (op.objectives || []).forEach((o, i) => {
      if (!o.cell) return;
      ov += '<g font-family="Barlow Condensed,sans-serif" font-weight="700"><circle cx="' + (o.cell[1] * U + 22) + '" cy="' + (o.cell[0] * U + 22) + '" r="14" fill="' + ({ key: '#4f8cff', stash: '#7fcf8e', survivor: '#f2f2f2' }[o.type]) + '" stroke="#120e0c" stroke-width="2"/><text x="' + (o.cell[1] * U + 22) + '" y="' + (o.cell[0] * U + 28) + '" text-anchor="middle" font-size="16" fill="#120e0c">' + ({ key: 'K', stash: 'S', survivor: 'R' }[o.type]) + (i + 1) + '</text></g>';
      if (o.type === 'key' && o.locks) ov += '<line x1="' + (o.cell[1] * U + 50) + '" y1="' + (o.cell[0] * U + 50) + '" x2="' + (o.locks[1] * U + 50) + '" y2="' + (o.locks[0] * U + 50) + '" stroke="#4f8cff" stroke-width="5" stroke-dasharray="10 8" opacity=".8"/>';
    });
    op.breaches.forEach(b => {
      if (b.activateOnObj != null) ov += '<g font-family="Barlow Condensed,sans-serif" font-weight="700"><rect x="' + (b.cell[1] * U + 4) + '" y="' + (b.cell[0] * U + 4) + '" width="92" height="20" rx="4" fill="#120e0c" opacity=".85"/><text x="' + (b.cell[1] * U + 50) + '" y="' + (b.cell[0] * U + 19) + '" text-anchor="middle" font-size="13" fill="#ff9a7a">opens on obj. ' + (b.activateOnObj + 1) + '</text></g>';
      if (b.activateOnCrate == null) return;
      ov += '<g font-family="Barlow Condensed,sans-serif" font-weight="700"><rect x="' + (b.cell[1] * U + 4) + '" y="' + (b.cell[0] * U + 4) + '" width="92" height="20" rx="4" fill="#120e0c" opacity=".85"/><text x="' + (b.cell[1] * U + 50) + '" y="' + (b.cell[0] * U + 19) + '" text-anchor="middle" font-size="13" fill="#ff9a7a">opens on crate ' + (b.activateOnCrate + 1) + '</text></g>';
    });
    if (ed.sel) {
      const p = selCell(op, ed.sel);
      ov += '<rect x="' + (p[1] * U + 2) + '" y="' + (p[0] * U + 2) + '" width="96" height="96" rx="8" fill="none" stroke="#fff" stroke-width="5" class="pulse"/>';
    }
    ov = objOverlay(op) + ov;
    const svg = $('emap');
    svg.setAttribute('viewBox', '0 0 ' + w * U + ' ' + h * U);
    svg.innerHTML = a.ground(S) + a.train(S) + a.walls(S) + a.marks(S) + ov;
    // where the train comes in and goes out
    const many = S.map.tracks.length > 1;
    S.map.tracks.forEach((tk, k) => {
      const rt = D().trainRoute(tk, D().trainCfg(op, k)), rr = tk.cells, rc = i => [Math.floor(i / w), i % w];
      if (rt.none) return;
      const at = e => { const end = (e === 'W' || e === 'N') ? rr[0] : rr[rr.length - 1], [r, c] = rc(end); return [c * U + 50, r * U + 50]; };
      const arrow = (e, inn) => { const [x, y] = at(e), ang = { E: 0, S: 90, W: 180, N: 270 }[e] + (inn ? 180 : 0);
        return '<g transform="translate(' + x + ' ' + y + ') rotate(' + ang + ')"><circle r="30" fill="#120e0c" opacity=".8"/><path d="M-16 -12L4 0L-16 12M0 -12L20 0L0 12" fill="none" stroke="' + (inn ? '#7fcf8e' : '#ff9a5a') + '" stroke-width="5" stroke-linejoin="round"/></g>'; };
      // with several tracks, number each line where it starts so the Mission step can refer to it
      const tag = many ? (() => { const [r, c] = rc(rr[Math.floor(rr.length / 2)]); return '<g transform="translate(' + (c * U + 50) + ' ' + (r * U + 50) + ')"><circle r="24" fill="#e8b13a" stroke="#120e0c" stroke-width="4"/><text y="9" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="28" fill="#120e0c">' + (k + 1) + '</text></g>'; })() : '';
      svg.innerHTML += (rt.from === rt.to ? arrow(rt.from, true) : arrow(rt.from, true) + arrow(rt.to, false)) + tag;
    });
    // size: fit the canvas, but keep tiles at least ~150px so they can be worked on
    const sc = $('edScroll'), availW = Math.max(240, sc.clientWidth - 16), availH = Math.max(260, innerHeight - 230);
    const tilePx = Math.max(150, Math.min(availW / op.size[1], availH / op.size[0], 360));
    $('edBoard').style.width = Math.round(tilePx * op.size[1] + 16) + 'px';
    $('edBoard').style.aspectRatio = w + ' / ' + h;
    // slot overlay (tile step only)
    let sl = '';
    for (let br = 0; br < op.size[0]; br++) for (let bc = 0; bc < op.size[1]; bc++) {
      const i = slotAt(br, bc), p = op.blocks[i], def = p && tileDef(p.block), on = ed.slot && same(ed.slot, [br, bc]);
      sl += '<div class="eslot' + (p ? '' : ' empty') + (on ? ' sel' : '') + '" data-slot="' + br + ',' + bc + '"' + (p ? ' data-has="1" draggable="true"' : '') +
        ' style="left:' + bc * 100 / op.size[1] + '%;top:' + br * 100 / op.size[0] + '%;width:' + 100 / op.size[1] + '%;height:' + 100 / op.size[0] + '%">' +
        (p ? '<span class="tag">' + esc(def && def.oneOff ? 'Edited' : (def && def.code) || 'Custom') + ' ' + esc(def ? def.name : '?') + ' \u00b7 ' + (p.rot || 0) * 90 + '\u00b0</span>' : '<span class="plus">' + (ed.pick ? 'Click to place ' + esc(tileDef(ed.pick).name) : 'Drag a tile here') + '</span>') +
        (on ? '<span class="sbar"><button data-e="rotL" title="Rotate left (Shift+R)">\u27f2</button><button data-e="rotR" title="Rotate right (R)">\u27f3</button><button data-e="editSlot" title="Edit this tile (E): changes only this square">\u270e</button><button data-e="rm" title="Remove (Delete)">\u2715</button></span>' : '') + '</div>';
    }
    $('edSlots').innerHTML = sl;
    $('edSlots').classList.toggle('off', ed.step !== 'tiles');
    $('edBoard').classList.toggle('marking', ed.step === 'markers');
    const hints = {
      tiles: ed.pick ? 'Click a square on the map to place ' + tileDef(ed.pick).name + '. Esc to stop placing.' : 'Drag tiles from the left onto the map, or click a tile then click a square. Click a placed tile to rotate (R) or remove it (Delete). Turn tiles so their roads face each other: two lanes make a street.',
      markers: { start: 'Click a zone to put the squad\u2019s start there.', exit: 'Click a zone for the EXIT. A road at the map edge reads best.', crate: 'Click a zone to add a supply crate, or click a crate to select it.',
        key: 'Click a zone to put a keycard there. Then click the building it unlocks.', lock: 'Now click the building this keycard unlocks. Its doors stay padlocked until the keycard is taken.',
        stash: 'Click a zone to put a bonus stash there (gear for whoever opens it).', barricade: 'Click a street, hall or track zone to barricade it. Click a barricade to remove it.', spawn: 'Click any zone (not the track) to put a spawn point there. In a corridor it wakes when a door into it opens; in a room it fires when the building opens; out in the open its Hollow start on the board. Click one to choose what spawns.', survivor: 'Click a zone (inside a building works best) to hide a survivor there. Rescuing them is a bonus.', breach: 'Click a zone to add a breach (where the Hollow come in), or click one to set it up. Road ends at the map edge work best.', erase: 'Click a zone to remove its marker.',
        car: 'Click an outdoor zone to park a car, or click a car to set its spot, gas and alarm.', gascan: 'Click a zone to leave a gas can there. Click one to set how much gas it holds.', generator: 'Click a zone for the generator that powers bridge terminals. Click it again to remove it.',
        terminal: 'Click a zone beside the track or the bridge for a terminal, then choose what it controls.', boat: 'Click a river zone beside a dock to tie a boat there. It takes two to row, and you only get in or out at a dock. Click it again to remove it.', dock: 'Click a bank zone next to the river for a dock. Click it again to remove it.',
        herd: 'Click a road zone where the herd enters (at the map edge) or where it starts on the board, then set it up.' }[ed.tool],
      mission: 'Name the op and decide how many crates unlock the exit. The briefing can write itself from the map.',
      test: 'Playtest the op, save it, or share it as a code.'
    };
    $('edHint').textContent = hints[ed.step];
  }

  function renderVal() {
    const v = D().validateOp(ed.op);
    let h = v.errors.length ? '<ul class="val err">' + v.errors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>' : '<p class="val ok">Ready to play.</p>';
    if (v.warns.length) h += '<ul class="val warn">' + v.warns.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>';
    $('edVal').innerHTML = h;
  }

  function trainRouteBox(m, k, tr) {
    const E = { N: 'north', S: 'south', E: 'east', W: 'west' }, rt = D().trainRoute(m.tracks[k], tr), it = m.tracks.length > 1 ? 'This line' : 'This track';
    if (rt.none) return '<p class="hint">' + it + ' doesn\u2019t reach the edge of the map, so no train will come. Run it to an edge.</p>';
    if (rt.from === rt.to) return '<p class="hint">' + it + ' reaches only the ' + E[rt.from] + ' edge: trains come in from there and back out the same way.</p>';
    return '<label>Trains travel <select data-f="tdir" data-k="' + k + '">' + rt.ends.map(e => '<option value="' + e + '"' + (rt.to === e ? ' selected' : '') + '>from the ' + E[{ N: 'S', S: 'N', E: 'W', W: 'E' }[e]] + ' to the ' + E[e] + '</option>').join('') + '</select></label>';
  }
  // Settings for every track: each one gets its own train.
  function trainsBox(m, op) {
    const many = m.tracks.length > 1;
    return '<h3 class="lab">Trains</h3>' + (many ? '<p class="hint">' + m.tracks.length + ' tracks on this map, numbered on the map. Each runs its own train.</p>' : '') +
      m.tracks.map((tk, k) => {
        const tr = D().trainCfg(op, k), rt = D().trainRoute(tk, tr);
        return (many ? '<div class="selbox"><h3 class="lab">Track ' + (k + 1) + ' \u00b7 ' + esc(tk.name) + '</h3>' : '') + trainRouteBox(m, k, tr) +
          (rt.none ? '' : '<label>First train pulls in at the end of round <select data-f="tfirst" data-k="' + k + '">' + [1, 2, 3, 4, 5, 6].map(n => '<option' + ((tr.first || 1) === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
            '<label>After it leaves, another comes on a die roll of <select data-f="tchance" data-k="' + k + '">' + [[2, '2+ (almost always)'], [3, '3+'], [4, '4+ (half the time)'], [5, '5+'], [6, '6 (rarely)']].map(([v, l]) => '<option value="' + v + '"' + ((tr.chance || 4) === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
            '<label class="chk"><input type="checkbox" data-f="triders" data-k="' + k + '"' + (tr.hollow !== false ? ' checked' : '') + '> Hollow ride in on every train (one surge per car)</label>') +
          (many ? '</div>' : '');
      }).join('') +
      '<p class="hint">Green arrow on the map: where trains come in. Orange: where they leave. A barricade on a track stops its trains until it\u2019s burned.</p>';
  }
  // Track k's settings live in op.trains[k]; op.train mirrors the first track for ops made before several tracks.
  function setTrain(o, k, patch) {
    const all = [];
    for (let i = 0; i <= Math.max(k, (o.trains || []).length - 1); i++) all[i] = Object.assign({}, D().trainCfg(o, i));
    Object.assign(all[k], patch);
    o.trains = all; o.train = all[0];
  }
  // a spawn point as stored (keeps an all-zero exact mix, so the panel doesn't flip to "surge card" mid-edit)
  const rawSp = x => (Array.isArray(x) ? { cell: x, act: false, mix: null } : { cell: x.cell, act: !!x.act, mix: x.mix || null });
  /* ---------- object markers: cars, gas cans, generators, terminals, boats, docks, the herd ---------- */
  const SPOTN = { C: 'Middle (blocks nothing)', N: 'North side', E: 'East side', S: 'South side', W: 'West side' };
  const DIRN = { N: 'North', E: 'East', S: 'South', W: 'West' };
  const ALLCH = () => C().roster.concat(Object.values(C().npcs || {}));
  function selCell(op, s) {
    const sx = op.spawns[s.idx];
    switch (s.kind) {
      case 'crate': return op.crates[s.idx];
      case 'obj': return op.objectives[s.idx].cell;
      case 'spawn': return Array.isArray(sx) ? sx : sx.cell;
      case 'breach': return op.breaches[s.idx].cell;
      case 'car': return op.cars[s.idx].cell;
      case 'item': return op.items[s.idx].cell;
      case 'term': return op.terminals[s.idx].cell;
      case 'herd': return op.herd.cell;
    }
  }
  function objSelPanel(op) {
    const s = ed.sel;
    if (!s) return '';
    if (s.kind === 'car') {
      const c = op.cars[s.idx];
      return '<div class="selbox"><h3 class="lab">Car ' + (s.idx + 1) + '</h3>' +
        '<label>Parked <select data-f="cspot">' + Object.keys(SPOTN).map(k => '<option value="' + k + '"' + ((c.spot || 'C') === k ? ' selected' : '') + '>' + SPOTN[k] + '</option>').join('') + '</select></label>' +
        '<p class="hint">Against a side, the car blocks that edge of the zone for movement (not for sight). In the middle it blocks nothing until it\u2019s pushed.</p>' +
        '<label>Gas <select data-f="cgas">' + [0, 1, 2, 3].map(n => '<option value="' + n + '"' + ((c.gas == null ? 3 : c.gas) === n ? ' selected' : '') + '>' + n + (n === 0 ? ' (can\u2019t explode)' : n === 1 ? ' (blows its own zone only)' : ' (full blast)') + '</option>').join('') + '</select></label>' +
        '<label class="chk"><input type="checkbox" data-f="calarm"' + (c.alarm === false ? '' : ' checked') + '> Car alarm (3 Racket when it\u2019s shot or a window is smashed)</label>' +
        '<label class="chk"><input type="checkbox" data-f="csab"' + (c.sabotaged ? ' checked' : '') + '> Already gutted (1 HP, no alarm)</label>' +
        '<div class="row"><button data-e="delsel">Remove car</button></div></div>';
    }
    if (s.kind === 'item') {
      const it = op.items[s.idx], n = C().gear[it.item].gas || 0;
      return '<div class="selbox"><h3 class="lab">Gas can</h3><label>Gas inside <select data-f="igas">' + [0, 1, 2].map(k => '<option value="' + k + '"' + (n === k ? ' selected' : '') + '>' + (k ? k + ' gas' : 'Empty') + '</option>').join('') + '</select></label>' +
        '<p class="hint">Lying on the ground: pick it up for 1 action. With gas in it, a shot blows it up.</p><div class="row"><button data-e="delsel">Remove</button></div></div>';
    }
    if (s.kind === 'term') {
      const t = op.terminals[s.idx], m = D().buildMap(op);
      const opts = m.tracks.map((x, k) => ['t' + k, 'Train track' + (m.tracks.length > 1 ? ' ' + (k + 1) : '')]).concat(m.bridges.map((x, k) => ['b' + k, 'Bridge' + (m.bridges.length > 1 ? ' ' + (k + 1) : '')]));
      const cur = t.bridge != null ? 'b' + t.bridge : 't' + (t.track || 0);
      return '<div class="selbox"><h3 class="lab">Terminal ' + (s.idx + 1) + '</h3>' +
        (opts.length ? '<label>Controls <select data-f="tctl">' + opts.map(([v, l]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' : '<p class="hint">Add a train track or a bridge to the map for this terminal to work.</p>') +
        '<p class="hint">Once a round. A train terminal holds, calls or sends off the train. A bridge terminal needs the generator running: lowering takes work in 2 rounds, raising drops whatever is on it. The Locksmith works it for 1 action, everyone else 2.</p><div class="row"><button data-e="delsel">Remove</button></div></div>';
    }
    if (s.kind === 'herd') {
      const hd = op.herd, tr = hd.trigger || { round: 3 }, tv = tr.bridge ? 'bridge' : tr.crate != null ? 'c' + tr.crate : tr.obj != null ? 'o' + tr.obj : 'round';
      const m = D().buildMap(op);
      return '<div class="selbox"><h3 class="lab">The herd</h3>' +
        '<label>Starts <select data-f="hmode"><option value="enter"' + (hd.mode !== 'board' ? ' selected' : '') + '>Off the map: enters here later</option><option value="board"' + (hd.mode === 'board' ? ' selected' : '') + '>Already on the board, flowing</option></select></label>' +
        '<label>Heading <select data-f="hdir">' + Object.keys(DIRN).map(k => '<option value="' + k + '"' + ((hd.dir || 'E') === k ? ' selected' : '') + '>' + DIRN[k] + '</option>').join('') + '</select></label>' +
        '<label>Size (HP) <input type="number" min="2" max="30" data-f="hsize" value="' + (hd.size || 8) + '"></label>' +
        '<label>Speed <select data-f="hspeed"><option value="3"' + ((hd.speed || 3) === 3 ? ' selected' : '') + '>3 zones a Hollow phase</option><option value="2"' + (hd.speed === 2 ? ' selected' : '') + '>2 zones a Hollow phase</option></select></label>' +
        (hd.mode === 'board' ? '<p class="hint">It flows from here along the roads from the first Hollow phase. Barricade the side roads to make it circle a block.</p>' :
          '<label>Arrives <select data-f="htrig"><option value="round"' + (tv === 'round' ? ' selected' : '') + '>on a set round</option>' + op.crates.map((c, i) => '<option value="c' + i + '"' + (tv === 'c' + i ? ' selected' : '') + '>2 rounds after crate #' + (i + 1) + ' is taken</option>').join('') +
          op.objectives.map((o, i) => '<option value="o' + i + '"' + (tv === 'o' + i ? ' selected' : '') + '>2 rounds after ' + { key: 'keycard', stash: 'stash', survivor: 'survivor' }[o.type] + ' ' + (i + 1) + ' is taken</option>').join('') +
          (m.bridges.length ? '<option value="bridge"' + (tv === 'bridge' ? ' selected' : '') + '>2 rounds after the bridge comes down</option>' : '') + '</select></label>' +
          (tv === 'round' ? '<label>Round <input type="number" min="1" max="30" data-f="hround" value="' + (tr.round || 3) + '"></label>' : '') +
          '<p class="hint">Warning arrows show the squad where it comes in 2 rounds before. Put it on a road zone at the map edge, heading in.</p>') +
        '<div class="row"><button data-e="delsel">Remove the herd</button></div></div>';
    }
    return '';
  }
  function missionExtras(op, m) {
    const R = op.roster || {}, ex = R.exclude || [], req = R.require || [], saved = (op.objectives || []).filter(o => o.type === 'survivor').map(o => o.who || 'okafor');
    let h = '<label>Street crowds <input type="number" min="0" max="20" data-f="crowds" value="' + (op.crowds || 0) + '"> <small>small groups of Hollow dropped on the roads at random each game (0 = none)</small></label>' +
      '<label class="chk"><input type="checkbox" data-f="rise"' + (op.deadRise === false ? '' : ' checked') + '> The dead rise <small>(a scavenger who dies gets up as a Fallen at the end of the next round, unless someone puts the body down)</small></label>';
    if (m.bridges.length) h += '<label class="chk"><input type="checkbox" data-f="bgoal"' + (op.bridgeGoal ? ' checked' : '') + '> Lowering the bridge is an objective <small>(the EXIT stays shut until it has come down once)</small></label>';
    if (m.bridges.length) h += m.bridges.map((b, k) => '<label class="chk"><input type="checkbox" data-f="blow" data-k="' + k + '"' + (op.bridges && op.bridges[k] && op.bridges[k].lowered ? ' checked' : '') + '> Bridge' + (m.bridges.length > 1 ? ' ' + (k + 1) : '') + ' starts lowered</label>').join('');
    h += '<h3 class="lab">Who can come</h3><p class="hint">Click a name to cycle: allowed \u2192 required \u2192 left out. Survivors rescued on this op can\u2019t be picked.</p><div class="tools">' +
      ALLCH().map(r => { const st = saved.includes(r.id) ? 'saved' : req.includes(r.id) ? 'req' : ex.includes(r.id) ? 'ex' : 'ok';
        return '<button data-e="rost" data-v="' + r.id + '"' + (st === 'saved' ? ' disabled' : '') + ' class="' + (st === 'req' ? 'on' : '') + '" style="' + (st === 'ex' ? 'opacity:.45;text-decoration:line-through' : '') + '">' + esc(r.name) + '<small style="display:block;font-size:11px">' + ({ ok: 'allowed', req: 'required', ex: 'left out', saved: 'rescued here' })[st] + '</small></button>'; }).join('') + '</div>';
    return h;
  }
  function objOverlay(op) {
    let ov = '';
    const tag = (cell, txt, col) => '<g font-family="Barlow Condensed,sans-serif" font-weight="700"><rect x="' + (cell[1] * U + 4) + '" y="' + (cell[0] * U + 4) + '" width="92" height="20" rx="4" fill="#120e0c" opacity=".85"/><text x="' + (cell[1] * U + 50) + '" y="' + (cell[0] * U + 19) + '" text-anchor="middle" font-size="13" fill="' + col + '">' + esc(txt) + '</text></g>';
    (op.terminals || []).forEach(t => { ov += tag(t.cell, t.bridge != null ? 'bridge ' + (t.bridge + 1) : 'track ' + ((t.track || 0) + 1), '#9fd8e2'); });
    if (op.herd && op.herd.cell) {
      const hd = op.herd, x = hd.cell[1] * U, y = hd.cell[0] * U, ang = { N: 0, E: 90, S: 180, W: 270 }[hd.dir || 'E'];
      ov += '<g><rect x="' + (x + 4) + '" y="' + (y + 4) + '" width="92" height="92" rx="10" fill="#b8321f" fill-opacity=".35" stroke="#ff5a3a" stroke-width="4" stroke-dasharray="10 6"/>' +
        '<path transform="translate(' + (x + 50) + ' ' + (y + 54) + ') rotate(' + ang + ')" d="M-16 12l16 -18 16 18" fill="none" stroke="#ff5a3a" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></g>' +
        tag(hd.cell, 'HERD ' + (hd.size || 8) + (hd.mode === 'board' ? ' \u00b7 on board' : ''), '#ff9a7a');
    }
    return ov;
  }
  function toolBtn(k, label, icon) { return '<button data-e="tool" data-v="' + k + '" class="' + (ed.tool === k ? 'on' : '') + '"><i class="mk-' + k + '">' + icon + '</i>' + label + '</button>'; }

  function panel() {
    const op = ed.op;
    if (ed.step === 'tiles') {
      const p = ed.slot && op.blocks[slotAt(ed.slot[0], ed.slot[1])], def = p && tileDef(p.block);
      return '<h3 class="lab">Lay out the map</h3><ol class="howto"><li>Set the size above (up to ' + MAXT + '\u00d7' + MAXT + ' tiles).</li><li>Drag tiles from the left onto the squares, or click a tile then a square.</li><li>Click a placed tile to rotate or remove it. Drag it onto another square to swap.</li></ol>' +
        '<p class="hint">Each tile is a city block with roads along some of its edges. Turn tiles so their roads face each other: two lanes side by side make a street, like the Supply Run. Buildings read best on the map edge. Or press <b>Random map</b>.</p>' +
        (def ? '<div class="selbox"><h3 class="lab">Selected: ' + esc((def.oneOff ? 'Edited' : def.code || 'Custom') + ' ' + def.name) + '</h3><div class="row"><button data-e="rotL">\u27f2 Rotate left</button><button data-e="rotR">\u27f3 Rotate right</button><button data-e="editSlot">\u270e Edit</button><button data-e="rm">Remove</button></div>' + (def.oneOff ? '<p class="hint">This square has its own edited copy of the tile. Other squares and the tray are unchanged.</p>' : '<p class="hint">Edit changes this square only. You can also save the result as a custom tile.</p>') + '</div>' : '') +
        '<label class="chk"><input type="checkbox" data-f="inside"' + (ed.inside ? ' checked' : '') + '> Show building interiors</label>' +
        '<div class="row"><button class="primary" data-e="step" data-v="markers">Next: markers \u2192</button></div>';
    }
    if (ed.step === 'markers') {
      let h = '<h3 class="lab">Place markers</h3><div class="tools">' + toolBtn('start', 'Start', '\u25cf') + toolBtn('exit', 'Exit', '\u00bb') + toolBtn('crate', 'Crate', '\u25a0') + toolBtn('breach', 'Breach', '\u2739') +
        toolBtn('key', 'Keycard', 'K') + toolBtn('stash', 'Stash', 'S') + toolBtn('survivor', 'Survivor', 'R') + toolBtn('barricade', 'Barricade', '#') + toolBtn('spawn', 'Spawn point', '!') + '</div><h3 class="lab">Objects</h3><div class="tools">' +
        toolBtn('car', 'Car', '\u25ac') + toolBtn('gascan', 'Gas can', '\u26fd') + toolBtn('generator', 'Generator', '\u26a1') + toolBtn('terminal', 'Terminal', '\u2318') + toolBtn('boat', 'Boat', '\u2693') + toolBtn('dock', 'Dock', '\u2261') + toolBtn('herd', 'The herd', '\u00bb') +
        toolBtn('erase', 'Erase', '\u2715') + '</div>' +
        '<div class="row"><button data-e="suggest">Suggest markers for me</button></div>' +
        '<p class="hint">You need a start and an exit. Crates unlock the exit (you can ask for only some of them). Keycards padlock a building until they\u2019re taken; stashes and survivors are bonus objectives. Breaches are where the Hollow come in every round. Spawn points place Hollow once: from the start in the open, or when their room or corridor is opened. Barricades block a zone until burned with a Molotov (or battered down by the Hollow); one on the track stops trains coming in. Crates, objectives and breaches can sit on the track: they ride the train.</p>';
      h += objSelPanel(op);
      if (ed.sel && ed.sel.kind === 'spawn') {
        const sp = rawSp(op.spawns[ed.sel.idx]), m = D().buildMap(op), W = m.w, where = D().spawnWhere(m, sp.cell[0] * W + sp.cell[1]);
        const sc = op.start && m.cells[op.start[0] * W + op.start[1]], cel = m.cells[sp.cell[0] * W + sp.cell[1]];
        const early = where === 'open' || (sc && ((where === 'hall' && sc.hn === cel.hn) || (where === 'room' && sc.t === 'room' && sc.b === cel.b)));
        const when = early ? (where === 'open' ? 'Out in the open: these Hollow are on the board when the op starts.' : 'In the area the squad starts in: these Hollow are there from the first turn.')
          : where === 'room' ? 'In a building: when the building is opened, this room gets these Hollow instead of a random surge.' : 'In a corridor: wakes once, when a door into the corridor first opens.';
        const HT = [['shambler', 'Shamblers'], ['sprinter', 'Sprinters'], ['brute', 'Brutes'], ['behemoth', 'Behemoths']];
        h += '<div class="selbox"><h3 class="lab">Spawn point ' + (ed.sel.idx + 1) + '</h3><p class="hint">' + when + '</p>' +
          '<label>What spawns <select data-f="smode"><option value="card"' + (sp.mix ? '' : ' selected') + '>A surge card (random, grows with the Heat)</option><option value="mix"' + (sp.mix ? ' selected' : '') + '>Exactly these Hollow</option></select></label>' +
          (sp.mix ? '<div class="mixgrid">' + HT.map(([t, n]) => '<label><span>' + n + '</span><input type="number" min="0" max="30" step="1" data-f="smix" data-v="' + t + '" value="' + (sp.mix[t] || 0) + '"></label>').join('') + '</div>' +
            '<p class="hint">Exact spawns ignore the usual figure limits, so you can set up a boss fight.</p>' : '<p class="hint">Never empty: if the card brings nothing, one Shambler appears.</p>') +
          (early ? '' : '<label class="chk"><input type="checkbox" data-f="sact"' + (sp.act ? ' checked' : '') + '> Ambush: what appears here acts straight away (one activation; a Sprinter gets its two actions)</label>') +
          '<div class="row"><button data-e="delsel">Remove spawn point</button></div></div>';
      }
      if (ed.sel && ed.sel.kind === 'obj') {
        const o = op.objectives[ed.sel.idx], nm = { key: 'Keycard', stash: 'Stash', survivor: 'Survivor' }[o.type] + ' ' + (ed.sel.idx + 1);
        h += '<div class="selbox"><h3 class="lab">' + nm + '</h3>' +
          (o.type === 'key' ? '<p class="hint">' + (o.locks ? 'Unlocks the building marked by the blue line.' : 'Click the building it unlocks.') + '</p><div class="row"><button data-e="relock">Pick the building again</button></div>' : '') +
          (o.type === 'stash' ? '<label>Name <input data-f="oname" value="' + esc(o.name || 'stash') + '" maxlength="20"></label><label>Gear inside <select data-f="oreward">' + [['shotgun,rifle', 'Shotgun + Rifle'], ['shotgun,rifle,smg', 'Shotgun + Rifle + SMG'], ['chainsaw,fire_axe', 'Chainsaw + Fire Axe'], ['molotov,molotov', 'Two Molotovs'], ['medkit,medkit', 'Two Medkits'], ['katana,machete', 'Katana + Machete']].map(([v, l]) => '<option value="' + v + '"' + ((o.reward || []).join() === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' : '') +
          (o.type === 'survivor' ? '<label>Who <select data-f="owho">' + Object.keys(C().npcs).map(k => '<option value="' + k + '"' + (o.who === k ? ' selected' : '') + '>' + esc(C().npcs[k].name + ' (' + C().npcs[k].role + ')') + '</option>').join('') + '</select></label>' : '') +
          '<div class="row"><button data-e="delsel">Remove</button></div></div>';
      }
      if (ed.sel && ed.sel.kind === 'breach') {
        const b = op.breaches[ed.sel.idx];
        h += '<div class="selbox"><h3 class="lab">Breach ' + (ed.sel.idx + 1) + '</h3><label class="chk"><input type="checkbox" data-f="bactive"' + (b.active ? ' checked' : '') + '> Active from the start</label>' +
          '<label>Or opens when <select data-f="btrigger"><option value="">\u2014 never</option>' + op.crates.map((c, i) => '<option value="c' + i + '"' + (b.activateOnCrate === i ? ' selected' : '') + '>crate #' + (i + 1) + ' is taken</option>').join('') +
          op.objectives.map((o, i) => '<option value="o' + i + '"' + (b.activateOnObj === i ? ' selected' : '') + '>' + { key: 'keycard', stash: 'stash', survivor: 'survivor' }[o.type] + ' ' + (i + 1) + ' is taken</option>').join('') + '</select></label>' +
          '<div class="row"><button data-e="delsel">Remove breach</button></div></div>';
      } else if (ed.sel && ed.sel.kind === 'crate') {
        h += '<div class="selbox"><h3 class="lab">Crate #' + (ed.sel.idx + 1) + '</h3><p class="hint">A breach can be set to open when this crate is taken.</p><div class="row"><button data-e="delsel">Remove crate</button></div></div>';
      }
      return h + '<div class="row"><button data-e="step" data-v="tiles">\u2190 Tiles</button><button class="primary" data-e="step" data-v="mission">Next: mission \u2192</button></div>';
    }
    if (ed.step === 'mission') {
      const m = D().buildMap(op), hasTrain = m.tracks.length > 0;
      return '<label class="chk"><input type="checkbox" data-f="auto"' + (op.autoBrief ? ' checked' : '') + '> Write the briefing from the map <small>(keeps itself up to date as you change tiles and markers)</small></label>' +
        '<div class="row"><button data-e="autobrief">Write it from the map now</button></div>' +
        '<label>Briefing <textarea data-f="brief" rows="5" maxlength="900">' + esc(op.brief) + '</textarea></label>' +
        '<label>Field notes <small>one per line, shown in the briefing</small><textarea data-f="tips" rows="6" maxlength="1600">' + esc(op.tips.join('\n')) + '</textarea></label>' +
        '<p class="hint">Typing in either box turns the automatic briefing off, so your words stay.</p>' +
        (hasTrain ? trainsBox(m, op) : '') +
        '<label>Crates needed to unlock the EXIT <input type="number" data-f="need" min="0" max="' + op.crates.length + '" value="' + (op.cratesNeeded || 0) + '"></label>' +
        '<p class="hint">' + op.crates.length + ' crate' + (op.crates.length === 1 ? '' : 's') + ' placed. 0 makes a pure escape run.</p>' +
        '<label class="chk"><input type="checkbox" data-f="lose"' + (op.loseOnAnyDeath ? ' checked' : '') + '> The op fails if any scavenger dies</label>' + missionExtras(op, m) +
        '<div class="row"><button data-e="step" data-v="markers">\u2190 Markers</button><button class="primary" data-e="step" data-v="test">Next: test & share \u2192</button></div>';
    }
    const mine = myOps(), saved = mine.some(o => o.id === op.id);
    return '<div class="row"><button class="primary" data-e="play">Playtest this op</button><button data-e="bots">Bot test\u2026</button><button data-e="save">' + (saved ? 'Save changes' : 'Save to My ops') + '</button></div>' +
      '<h3 class="lab">My ops</h3>' + (mine.length ? '<div class="oplist">' + mine.map(o => '<div class="oprow' + (o.id === op.id ? ' cur' : '') + '"><span><b>' + esc(o.name) + '</b><small>' + (o.size ? o.size[1] + '\u00d7' + o.size[0] + ' tiles' : '') + ' \u00b7 ' + (o.crates || []).length + ' crates' + ((o.tileSize || 4) !== N ? ' \u00b7 old format' : '') + '</small></span><button data-e="load" data-v="' + esc(o.id) + '">Edit</button><button data-e="del" data-v="' + esc(o.id) + '">Delete</button></div>').join('') + '</div>' : '<p class="hint">Nothing saved yet. Saved ops appear on the setup screen.</p>') +
      '<h3 class="lab">Start from</h3><div class="oplist"><div class="oprow"><span><b>Blank map</b></span><button data-e="new">New</button></div>' + C().ops.filter(o => o.tileSize === N).map(o => '<div class="oprow"><span><b>' + esc(o.name) + '</b><small>' + o.size[1] + '\u00d7' + o.size[0] + ' tiles</small></span><button data-e="tpl" data-v="' + esc(o.id) + '">Copy</button></div>').join('') + '</div>' +
      '<h3 class="lab">Share code</h3><p class="hint">Send this to someone: they paste it below to get the whole op, custom tiles included.</p>' +
      '<textarea readonly rows="3" id="edCode">' + esc(shareCode(op)) + '</textarea><div class="row"><button data-e="copy">Copy code</button></div>' +
      '<label>Paste a code <textarea rows="3" id="edImport" placeholder="DZOP1:\u2026"></textarea></label><div class="row"><button data-e="import">Load code</button></div>';
  }

  function render() {
    if (!ed.open || !ed.op) return;
    const op = ed.op;
    if ((op.tileSize || N) !== N) { renderOld(); return; }
    $('edName').value = op.name;
    $('edW').textContent = op.size[1]; $('edH').textContent = op.size[0];
    $('edSteps').innerHTML = STEPS.map(([k, n, label]) => '<button role="tab" data-e="step" data-v="' + k + '" class="' + (ed.step === k ? 'on' : '') + '"><b>' + n + '</b>' + label + '</button>').join('');
    renderTray(); renderMap(); renderVal();
    $('edPanel').innerHTML = panel();
    renderDesign();
  }
  function renderOld() {
    $('edPanel').innerHTML = '<p>This op was made with the older 5\u00d75 tiles (single-lane roads) and can\u2019t be edited with the current tiles. You can still play it from the setup screen.</p><div class="row"><button class="primary" data-e="new">Start a new op</button></div>';
    $('edVal').innerHTML = '';
  }

  /* ---------- tile designer (custom 4×4 tiles) ---------- */
  // Edit the tile on one map square, as it sits there (rotation baked in). Saving changes only that square,
  // unless the designer chooses to save it as a custom tile too.
  function editSlot() {
    const s = ed.slot, i = s ? slotAt(s[0], s[1]) : -1;
    if (i < 0) return;
    const p = ed.op.blocks[i], def = tileDef(p.block);
    if (!def) return;
    const r = D().rotBlock(def, p.rot || 0);
    const name = def.oneOff ? def.name : (def.name + ' (edited)').slice(0, 30);
    ed.design = { key: null, slot: s.slice(), oneKey: def.oneOff ? p.block : null, name, grid: r.grid.map(x => x.slice()), doors: r.doors, rooms: clone(def.rooms || {}) };
    renderDesign();
  }
  function startDesign(key, from) {
    const d = from || { name: 'My tile', grid: ['a,b.', 'a,b.', 'cc,.', '....'], doors: [], rooms: { a: ['Shop', 'grocery'], b: ['House', 'house'], c: ['Bar', 'bar'] } };
    ed.design = { key, name: d.name, grid: d.grid.map(r => r.split('')), doors: clone(d.doors || []), rooms: clone(d.rooms || {}) };
    if (!from) ed.design.doors = autoDoorsFor(ed.design);
    renderDesign();
  }
  function autoDoorsFor(ds) {
    // same rule as the tile library: a door onto the best walkable neighbour, two for big buildings
    const grid = ds.grid.map(r => r.join('')), out = [], D4 = [['N', -1, 0], ['E', 0, 1], ['S', 1, 0], ['W', 0, -1]], walk = ch => !/[a-z]/.test(ch);
    [...new Set(grid.join('').replace(/[^a-z]/g, ''))].forEach(l => {
      const cand = [];
      grid.forEach((row, r) => [...row].forEach((ch, c) => {
        if (ch !== l) return;
        D4.forEach(([d, dr, dc]) => { const ch2 = (grid[r + dr] || '')[c + dc]; if (ch2 && walk(ch2)) cand.push({ r, c, d, s: (ch2 === '.' ? 10 : 5) }); });
      }));
      cand.sort((a, b) => b.s - a.s);
      if (cand[0]) out.push([cand[0].r, cand[0].c, cand[0].d]);
      const size = grid.join('').split(l).length - 1;
      if (size >= 5) { const t = cand.find(x => x.d !== cand[0].d); if (t) out.push([t.r, t.c, t.d]); }
      if (!cand.length) {
        // boxed in by other buildings: a door through to a neighbour
        let done = false;
        grid.forEach((row, r) => [...row].forEach((ch, c) => {
          if (done || ch !== l) return;
          const n = D4.find(([d, dr, dc]) => { const ch2 = (grid[r + dr] || '')[c + dc]; return ch2 && ch2 !== l && /[a-z]/.test(ch2); });
          if (n) { out.push([r, c, n[0]]); done = true; }
        }));
      }
    });
    // a hall along a tile edge gets one door out through that edge, like the library's interior tiles
    [[1, N - 1, 'E'], [N - 1, 1, 'S'], [2, 0, 'W'], [0, 2, 'N']].forEach(([r, c, d]) => { if (grid[r][c] === '_') out.push([r, c, d]); });
    return out;
  }
  function doorIdx(ds, r, c, d) {
    const opp = { N: 'S', S: 'N', E: 'W', W: 'E' }, dr = { N: -1, S: 1, E: 0, W: 0 }[d], dc = { E: 1, W: -1, N: 0, S: 0 }[d];
    return ds.doors.findIndex(x => (x[0] === r && x[1] === c && x[2] === d) || (x[0] === r + dr && x[1] === c + dc && x[2] === opp[d]));
  }
  function roomsOf(ds) {
    const out = {};
    LETTERS.forEach(l => { if (ds.grid.some(r => r.includes(l))) out[l] = [(ds.rooms[l] && ds.rooms[l][0]) || 'Building ' + l.toUpperCase(), (ds.rooms[l] && ds.rooms[l][1]) || 'house']; });
    return out;
  }
  function pruneDoors(ds) {
    ds.doors = ds.doors.filter(([r, c, d]) => {
      const dr = { N: -1, S: 1, E: 0, W: 0 }[d], dc = { E: 1, W: -1, N: 0, S: 0 }[d], r2 = r + dr, c2 = c + dc;
      const room = ch => /[a-z]/.test(ch);
      if (r2 < 0 || r2 >= N || c2 < 0 || c2 >= N) return room(ds.grid[r][c]) || ds.grid[r][c] === '_';
      return doorable(ds.grid[r][c], ds.grid[r2][c2]);
    });
  }
  function renderDesign() {
    const el = $('edDesign');
    if (!ed.design) { el.hidden = true; return; }
    el.hidden = false;
    const ds = ed.design, grid = ds.grid, room = ch => /[a-z]/.test(ch);
    let cells = '', edges = '';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const ch = grid[r][c];
      cells += '<button class="dc ' + (room(ch) ? 'rm rm-' + ch : 'tr-' + TRC[ch]) + '" data-e="paint" data-v="' + r + ',' + c + '" style="grid-row:' + (r + 1) + ';grid-column:' + (c + 1) + '">' + (room(ch) ? ch.toUpperCase() : '') + '</button>';
      [['E', 0, 1], ['S', 1, 0], ['N', -1, 0], ['W', 0, -1]].forEach(([d, dr, dc]) => {
        const r2 = r + dr, c2 = c + dc, inside = r2 >= 0 && r2 < N && c2 >= 0 && c2 < N;
        if (inside && (d === 'N' || d === 'W')) return;
        if (inside ? !doorable(grid[r][c], grid[r2][c2]) : !(room(ch) || ch === '_')) return;
        const on = doorIdx(ds, r, c, d) >= 0, vert = d === 'E' || d === 'W';
        const left = (d === 'E' ? c + 1 : d === 'W' ? c : c + 0.5) * 100 / N, top = (d === 'S' ? r + 1 : d === 'N' ? r : r + 0.5) * 100 / N;
        edges += '<button class="dd' + (on ? ' on' : '') + (vert ? ' v' : ' h') + '" data-e="door" data-v="' + r + ',' + c + ',' + d + '" style="left:' + left + '%;top:' + top + '%" title="' + (on ? 'Remove door' : 'Add door') + '"></button>';
      });
    }
    const used = LETTERS.filter(l => grid.some(row => row.includes(l)));
    const brushes = TERR.concat(LETTERS.map(l => [l, 'Building ' + l.toUpperCase()]));
    el.innerHTML = '<div class="dbox"><div class="objhead"><h2>' + (ds.slot ? 'Edit this square\u2019s tile' : ds.key ? 'Edit tile' : 'Design a tile') + '</h2><button data-e="dclose">Close</button></div>' +
      '<label>Tile name <input data-f="dname" value="' + esc(ds.name) + '" maxlength="30"></label>' +
      '<div class="tools">' + brushes.map(([k, n]) => '<button data-e="brush" data-v="' + esc(k) + '" class="' + (ed.brush === k ? 'on' : '') + '"><i class="sw ' + (room(k) ? 'rm rm-' + k : 'tr-' + TRC[k]) + '"></i>' + n + '</button>').join('') + '</div>' +
      '<p class="hint">Paint zones with the brushes. Touching zones of the same building letter form one building. Halls are indoor corridors: open floor, walled off from the outdoors except through doors. Click the small bars on edges to add or remove doors, or press Auto doors. Run a road along an edge to make one lane of a street: it pairs with the neighbouring tile\u2019s road.</p>' +
      '<div class="designer"><div class="dgrid" style="grid-template-columns:repeat(' + N + ',1fr);grid-template-rows:repeat(' + N + ',1fr)">' + cells + edges + '</div><div class="dprev">' + thumb('__design', { name: ds.name, grid: grid.map(r => r.join('')), doors: ds.doors, rooms: roomsOf(ds) }, true) + '</div></div>' +
      (used.length ? '<h3 class="lab">Buildings</h3>' + used.map(l => '<div class="row"><b class="sw rm rm-' + l + '">' + l.toUpperCase() + '</b><input data-f="rname" data-v="' + l + '" value="' + esc((ds.rooms[l] || [])[0] || '') + '" placeholder="Name" maxlength="20"><select data-f="rkind" data-v="' + l + '">' +
        Object.keys(KINDS).map(k => '<option value="' + k + '"' + (((ds.rooms[l] || [])[1] || 'house') === k ? ' selected' : '') + '>' + KINDS[k] + ' \u00b7 ' + ((C().loot[k] || {}).tag || '').toLowerCase() + '</option>').join('') + '</select></div>').join('') : '') +
      (ds.slot
        ? '<div class="row"><button data-e="dauto">Auto doors</button><button class="primary" data-e="dapply">Apply to this square</button><button data-e="dsavecust">Save as custom tile</button></div>' +
          '<p class="hint">Apply changes only the tile on this square of the map (shown as it sits on the map, rotation included). Save as custom tile also adds it to the top of the tray, so you can place it again.</p></div>'
        : '<div class="row"><button data-e="dauto">Auto doors</button><button class="primary" data-e="dsave">Save tile</button>' + (ds.key ? '<button data-e="ddel">Delete tile</button>' : '') + '</div>' +
          '<p class="hint">Custom tiles are saved inside this op (and its share code) and appear at the top of the tray.</p></div>');
  }

  /* ---------- events ---------- */
  function onMapClick(e) {
    if (ed.step === 'tiles') {
      const s = e.target.closest('.eslot');
      if (!s || e.target.closest('.sbar')) return;
      const [br, bc] = s.dataset.slot.split(',').map(Number);
      if (ed.pick) return placeTile(ed.pick, br, bc);
      ed.slot = slotAt(br, bc) >= 0 && !(ed.slot && same(ed.slot, [br, bc])) ? [br, bc] : null;
      return render();
    }
    if (ed.step !== 'markers') return;
    const r0 = $('emap').getBoundingClientRect(), op = ed.op, w = op.size[1] * N, h = op.size[0] * N;
    const c = Math.floor((e.clientX - r0.left) / r0.width * w), r = Math.floor((e.clientY - r0.top) / r0.height * h);
    if (c < 0 || r < 0 || c >= w || r >= h) return;
    const cell = [r, c], ci = op.crates.findIndex(x => same(x, cell)), bi = op.breaches.findIndex(x => same(x.cell, cell)), oi = op.objectives.findIndex(x => same(x.cell, cell)), xi = op.barricades.findIndex(x => same(x, cell)), spCell = x => (Array.isArray(x) ? x : x.cell), pi = op.spawns.findIndex(x => same(spCell(x), cell));
    const addObj = (o2) => { change(o => { o.objectives.push(o2); }, true); ed.sel = { kind: 'obj', idx: ed.op.objectives.length - 1 }; };
    const m0 = D().buildMap(op), cx = m0.cells[r * m0.w + c], at = (list, f) => (list || []).findIndex(x => same(f ? f(x) : x, cell));
    const cari = at(op.cars, x => x.cell), iti = at(op.items, x => x.cell), gi = at(op.generators), ti = at(op.terminals, x => x.cell), boi = at(op.boats), di = at(op.docks);
    const outdoorZ = cx.t === 'street' && cx.f !== 'hall';
    switch (ed.tool) {
      case 'car':
        if (cari >= 0) { ed.sel = { kind: 'car', idx: cari }; return render(); }
        if (!outdoorZ) return toast('Cars go outdoors: roads, lots, parks, alleys or platforms.');
        change(o => { o.cars.push({ cell, spot: 'C', gas: 3 }); }, true); ed.sel = { kind: 'car', idx: ed.op.cars.length - 1 }; return render();
      case 'gascan':
        if (iti >= 0) { ed.sel = { kind: 'item', idx: iti }; return render(); }
        if (cx.t === 'water' || cx.t === 'rail') return toast('Not in the river or on the track.');
        change(o => { o.items.push({ cell, item: 'gascan1' }); }, true); ed.sel = { kind: 'item', idx: ed.op.items.length - 1 }; return render();
      case 'generator':
        if (gi >= 0) return change(o => { o.generators.splice(gi, 1); });
        if (['water', 'rail', 'bridge'].includes(cx.t)) return toast('The generator needs solid ground.');
        return change(o => { o.generators.push(cell); });
      case 'terminal': {
        if (ti >= 0) { ed.sel = { kind: 'term', idx: ti }; return render(); }
        if (['water', 'rail', 'bridge'].includes(cx.t)) return toast('Terminals need solid ground beside what they control.');
        const near = D().neighbors({ map: m0 }, r * m0.w + c).map(n => m0.cells[n]);
        const br = near.find(x => x.t === 'bridge'), tk = near.find(x => x.t === 'rail');
        change(o => { o.terminals.push(br ? { cell, bridge: br.bg } : { cell, track: tk ? tk.tk : 0 }); }, true); ed.sel = { kind: 'term', idx: ed.op.terminals.length - 1 }; return render();
      }
      case 'boat':
        if (boi >= 0) return change(o => { o.boats.splice(boi, 1); });
        if (cx.t !== 'water') return toast('Boats go on the river.');
        return change(o => { o.boats.push(cell); });
      case 'dock':
        if (di >= 0) return change(o => { o.docks.splice(di, 1); });
        if (!outdoorZ || !D().neighbors({ map: m0 }, r * m0.w + c).some(n => m0.cells[n].t === 'water')) return toast('Docks go on the bank, right beside the river.');
        return change(o => { o.docks.push(cell); });
      case 'herd': {
        if (op.herd && same(op.herd.cell, cell)) { ed.sel = { kind: 'herd', idx: 0 }; return render(); }
        if (!((cx.t === 'street' && !cx.f) || cx.t === 'bridge')) return toast('The herd only moves on roads (not alleys, parks, lots or platforms).');
        const e = r === 0 ? 'S' : r === m0.h - 1 ? 'N' : c === 0 ? 'E' : c === m0.w - 1 ? 'W' : null;
        change(o => { o.herd = Object.assign({ size: 8, speed: 3, mode: e ? 'enter' : 'board', trigger: { round: 3 } }, o.herd || {}, { cell, dir: e || (o.herd && o.herd.dir) || 'E' }); if (!e) o.herd.mode = 'board'; }, true);
        ed.sel = { kind: 'herd', idx: 0 }; return render();
      }
      case 'spawn': {
        if (pi >= 0) { ed.sel = { kind: 'spawn', idx: pi }; return render(); }
        const m = D().buildMap(op), where = D().spawnWhere(m, r * m.w + c);
        if (where === 'rail') return toast('Spawn points can\u2019t go on the track. Put a breach on the train instead.');
        if (op.start && same(op.start, cell)) return toast('That\u2019s the start zone.');
        // out in the open it's a Hollow already on the board, so default to one Shambler rather than a random card
        change(o => { o.spawns.push(where === 'open' ? { cell, act: false, mix: { shambler: 1 } } : { cell, act: false }); }, true);
        ed.sel = { kind: 'spawn', idx: ed.op.spawns.length - 1 }; return render();
      }
      case 'barricade': {
        if (xi >= 0) return change(o => { o.barricades.splice(xi, 1); });
        const m = D().buildMap(op);
        if (m.cells[r * m.w + c].t === 'room') return toast('Barricades go on streets, halls or the track, not inside buildings.');
        return change(o => { o.barricades.push(cell); });
      }
      case 'key':
        if (oi >= 0) { ed.sel = { kind: 'obj', idx: oi }; return render(); }
        addObj({ type: 'key', cell }); ed.tool = 'lock'; return render();
      case 'lock': {
        const m = D().buildMap(op), x = m.cells[r * m.w + c];
        if (!ed.sel || ed.sel.kind !== 'obj' || op.objectives[ed.sel.idx].type !== 'key') { ed.tool = 'key'; return render(); }
        if (x.t !== 'room') return toast('Click a building (a zone inside one) for this keycard to unlock.');
        change(o => { o.objectives[ed.sel.idx].locks = cell; }, true); ed.tool = 'key'; return render();
      }
      case 'stash':
        if (oi >= 0) { ed.sel = { kind: 'obj', idx: oi }; return render(); }
        addObj({ type: 'stash', cell, name: 'stash', reward: ['shotgun', 'rifle'] }); return render();
      case 'survivor':
        if (oi >= 0) { ed.sel = { kind: 'obj', idx: oi }; return render(); }
        addObj({ type: 'survivor', cell, who: Object.keys(C().npcs).find(k => !op.objectives.some(o => o.who === k)) || 'okafor' }); return render();
      case 'start': return change(o => { o.start = cell; });
      case 'exit': return change(o => { o.exit = cell; });
      case 'crate':
        if (ci >= 0) { ed.sel = { kind: 'crate', idx: ci }; return render(); }
        change(o => { o.crates.push(cell); o.cratesNeeded = o.crates.length; }, true);
        ed.sel = { kind: 'crate', idx: ed.op.crates.length - 1 }; return render();
      case 'breach':
        if (bi >= 0) { ed.sel = { kind: 'breach', idx: bi }; return render(); }
        change(o => { o.breaches.push({ cell, active: true }); }, true);
        ed.sel = { kind: 'breach', idx: ed.op.breaches.length - 1 }; return render();
      case 'erase':
        if (cari >= 0) return change(o => { o.cars.splice(cari, 1); });
        if (iti >= 0) return change(o => { o.items.splice(iti, 1); });
        if (ti >= 0) return change(o => { o.terminals.splice(ti, 1); });
        if (gi >= 0) return change(o => { o.generators.splice(gi, 1); });
        if (boi >= 0) return change(o => { o.boats.splice(boi, 1); });
        if (di >= 0) return change(o => { o.docks.splice(di, 1); });
        if (op.herd && same(op.herd.cell, cell)) return change(o => { delete o.herd; });
        if (xi >= 0) return change(o => { o.barricades.splice(xi, 1); });
        if (pi >= 0) return change(o => { o.spawns.splice(pi, 1); });
        if (oi >= 0) return change(o => removeObj(o, oi));
        if (ci >= 0) return change(o => removeCrate(o, ci));
        if (bi >= 0) return change(o => { o.breaches.splice(bi, 1); });
        if (same(op.start, cell)) return change(o => { o.start = null; });
        if (same(op.exit, cell)) return change(o => { o.exit = null; });
    }
  }

  function onClick(e) {
    const b = e.target.closest('[data-e]');
    if (!b || b.disabled) return;
    const a = b.dataset.e, v = b.dataset.v;
    switch (a) {
      case 'back': location.hash = ''; return;
      case 'undo': return undo();
      case 'w-': return resize(-1, 0);
      case 'w+': return resize(1, 0);
      case 'h-': return resize(0, -1);
      case 'h+': return resize(0, 1);
      case 'random': return randomMap();
      case 'step': ed.step = v; ed.pick = null; ed.slot = null; if (v !== 'markers') ed.sel = null; return render();
      case 'filter': ed.filter = v; return renderTray();
      case 'pickTile':
        if (e.target.closest('.mini')) return;
        ed.pick = ed.pick === v ? null : v; ed.slot = null;
        if (ed.step !== 'tiles') ed.step = 'tiles';
        return render();
      case 'rotL': return rotateSlot(3);
      case 'rotR': return rotateSlot(1);
      case 'rm': return removeSlot();
      case 'tool': ed.tool = v; ed.sel = null; return render();
      case 'suggest': return suggestMarkers();
      case 'delsel': { const s = ed.sel; ed.sel = null; return change(o => { if (s.kind === 'crate') removeCrate(o, s.idx); else if (s.kind === 'obj') removeObj(o, s.idx); else if (s.kind === 'spawn') o.spawns.splice(s.idx, 1);
        else if (s.kind === 'car') o.cars.splice(s.idx, 1); else if (s.kind === 'item') o.items.splice(s.idx, 1); else if (s.kind === 'term') o.terminals.splice(s.idx, 1); else if (s.kind === 'herd') delete o.herd; else o.breaches.splice(s.idx, 1); }); }
      case 'rost': return change(o => {
        const R = o.roster = o.roster || { exclude: [], require: [] }; R.exclude = R.exclude || []; R.require = R.require || [];
        if (R.require.includes(v)) { R.require = R.require.filter(x => x !== v); R.exclude.push(v); }
        else if (R.exclude.includes(v)) R.exclude = R.exclude.filter(x => x !== v);
        else R.require.push(v);
      });
      case 'relock': ed.tool = 'lock'; return render();
      case 'autobrief': return change(o => { const b = D().autoBrief(o); if (b.brief) o.brief = b.brief; o.tips = b.tips; });
      /* designer */
      case 'design': return startDesign(null);
      case 'editTile': return startDesign(v, ed.op.customBlocks[v]);
      case 'editSlot': return editSlot();
      case 'dapply': case 'dsavecust': {
        const ds = ed.design, cust = a === 'dsavecust', at = ds.slot;
        const def = { code: cust ? 'C' : 'E', name: (ds.name || 'My tile').slice(0, 30), road: cust ? 'Custom' : 'Edited', grid: ds.grid.map(r => r.join('')), doors: ds.doors, rooms: roomsOf(ds), size: N };
        if (!cust) def.oneOff = true;
        const key = !cust && ds.oneKey ? ds.oneKey : (cust ? 'c' : 'e') + Date.now().toString(36);
        change(o => {
          o.customBlocks[key] = def;
          const i = o.blocks.findIndex(p => same(p.at, at));
          if (i >= 0) o.blocks[i] = { block: key, rot: 0, at: at.slice() }; else o.blocks.push({ block: key, rot: 0, at: at.slice() });
        });
        ed.design = null; ed.slot = at; ed.step = 'tiles';
        toast(cust ? 'Saved as a custom tile (top of the tray) and placed on this square.' : 'Tile changed on this square only.');
        return render();
      }
      case 'dclose': ed.design = null; return renderDesign();
      case 'brush': ed.brush = v; return renderDesign();
      case 'paint': { const [r, c] = v.split(',').map(Number); ed.design.grid[r][c] = ed.brush; pruneDoors(ed.design); return renderDesign(); }
      case 'door': { const [r, c, d] = v.split(','), i = doorIdx(ed.design, +r, +c, d); if (i >= 0) ed.design.doors.splice(i, 1); else ed.design.doors.push([+r, +c, d]); return renderDesign(); }
      case 'dauto': ed.design.doors = autoDoorsFor(ed.design); return renderDesign();
      case 'dsave': {
        const ds = ed.design, def = { code: 'C', name: (ds.name || 'My tile').slice(0, 30), road: 'Custom', grid: ds.grid.map(r => r.join('')), doors: ds.doors, rooms: roomsOf(ds), size: N };
        const key = ds.key || ('c' + Date.now().toString(36));
        change(o => { o.customBlocks[key] = def; });
        ed.design = null; ed.pick = key; ed.step = 'tiles'; ed.filter = 'All';
        toast('Tile saved. It\u2019s at the top of the tray: click a square on the map to place it.'); return render();
      }
      case 'ddel': {
        const k = ed.design.key;
        if (ed.op.blocks.some(p => p.block === k)) return toast('That tile is on the map. Remove it from the map first.');
        ed.design = null; return change(o => { delete o.customBlocks[k]; });
      }
      /* test & share */
      case 'play': {
        const v2 = D().validateOp(ed.op);
        if (v2.errors.length) return toast('Fix the red items first: ' + v2.errors[0]);
        if (UI().playOp) UI().playOp(clone(ed.op));
        return;
      }
      case 'bots': {
        const v2 = D().validateOp(ed.op);
        if (v2.errors.length) return toast('Fix the red items first: ' + v2.errors[0]);
        if (UI().botTest) UI().botTest(clone(ed.op));
        return;
      }
      case 'save': { const list = myOps().filter(o => o.id !== ed.op.id); list.unshift(clone(ed.op)); if (saveMyOps(list)) toast('Saved to My ops. It now appears on the setup screen.'); return render(); }
      case 'new': ed.op = blankOp(); ed.hist = []; ed.sel = null; ed.slot = null; ed.step = 'tiles'; saveDraft(); return render();
      case 'load': { const o = myOps().find(x => x.id === v); if (o) { ed.op = normalize(o); ed.hist = []; ed.sel = null; ed.slot = null; ed.step = 'tiles'; saveDraft(); render(); } return; }
      case 'del': saveMyOps(myOps().filter(o => o.id !== v)); toast('Deleted from My ops.'); return render();
      case 'tpl': { const o = C().ops.find(x => x.id === v); if (o) { ed.op = copyOf(o, true); ed.hist = []; ed.sel = null; ed.slot = null; ed.step = 'tiles'; saveDraft(); render(); toast('Copied. Save it to keep your changes.'); } return; }
      case 'copy': {
        const t = $('edCode');
        try { navigator.clipboard.writeText(t.value).then(() => toast('Code copied.'), () => { t.select(); toast('Select the code and copy it.'); }); }
        catch (err) { t.select(); toast('Select the code and copy it.'); }
        return;
      }
      case 'import':
        try { ed.op = readCode($('edImport').value); ed.op.id = newId(); ed.hist = []; ed.sel = null; ed.slot = null; ed.step = 'tiles'; saveDraft(); render(); toast('Op loaded. Save it to keep it.'); }
        catch (err) { toast('That code didn\u2019t work. Check it was copied whole.'); }
        return;
    }
  }

  function onInput(e) {
    const t = e.target, live = e.type === 'input';
    if (t.id === 'edName') { ed.op.name = t.value.slice(0, 40) || 'Untitled op'; saveDraft(); return; }
    const f = t.dataset.f;
    if (!f) return;
    switch (f) {
      case 'inside': ed.inside = t.checked; return renderMap();
      case 'bactive': return change(o => { o.breaches[ed.sel.idx].active = t.checked; }, true);
      case 'btrigger': return change(o => { const b = o.breaches[ed.sel.idx]; delete b.activateOnCrate; delete b.activateOnObj; if (t.value) { if (t.value[0] === 'c') b.activateOnCrate = +t.value.slice(1); else b.activateOnObj = +t.value.slice(1); b.active = false; } }, true);
      case 'oname': return change(o => { o.objectives[ed.sel.idx].name = t.value.slice(0, 20) || 'stash'; }, true);
      case 'oreward': return change(o => { o.objectives[ed.sel.idx].reward = t.value.split(','); }, true);
      case 'owho': return change(o => { o.objectives[ed.sel.idx].who = t.value; }, true);
      case 'brief': ed.op.brief = t.value.slice(0, 900); if (ed.op.autoBrief) { ed.op.autoBrief = false; const c = document.querySelector('[data-f=auto]'); if (c) c.checked = false; } saveDraft(); return;
      case 'tips': ed.op.tips = t.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 10); if (ed.op.autoBrief) { ed.op.autoBrief = false; const c = document.querySelector('[data-f=auto]'); if (c) c.checked = false; } saveDraft(); return;
      case 'auto': return change(o => { o.autoBrief = t.checked; });
      case 'tfirst': return change(o => setTrain(o, +(t.dataset.k || 0), { first: +t.value }));
      case 'tchance': return change(o => setTrain(o, +(t.dataset.k || 0), { chance: +t.value }));
      case 'sact': return change(o => { const sp = rawSp(o.spawns[ed.sel.idx]); o.spawns[ed.sel.idx] = Object.assign(sp, { act: t.checked }); }, true);
      case 'smode': return change(o => { const sp = rawSp(o.spawns[ed.sel.idx]); sp.mix = t.value === 'mix' ? (sp.mix || { shambler: 1 }) : null; o.spawns[ed.sel.idx] = sp; }, true);
      case 'smix': {
        if (live) return;   // apply on change, so typing "12" doesn't re-render after the "1"
        return change(o => {
          const sp = rawSp(o.spawns[ed.sel.idx]), mix = Object.assign({}, sp.mix || {});
          mix[t.dataset.v] = Math.max(0, Math.min(30, Math.floor(+t.value || 0)));
          // all zeros: keep the exact mode with nothing in it rather than flipping to a card under the designer
          sp.mix = mix; o.spawns[ed.sel.idx] = { cell: sp.cell, act: sp.act, mix };
        }, true);
      }
      case 'tdir': return change(o => setTrain(o, +(t.dataset.k || 0), { dir: t.value }));
      case 'triders': return change(o => setTrain(o, +(t.dataset.k || 0), { hollow: t.checked }));
      case 'need': if (live) return; return change(o => { o.cratesNeeded = Math.max(0, Math.min(o.crates.length, Math.floor(+t.value || 0))); });
      case 'lose': return change(o => { o.loseOnAnyDeath = t.checked; });
      case 'rise': return change(o => { o.deadRise = t.checked; });
      case 'crowds': if (live) return; return change(o => { const n = Math.max(0, Math.min(20, Math.floor(+t.value || 0))); if (n) o.crowds = n; else delete o.crowds; });
      case 'bgoal': return change(o => { o.bridgeGoal = t.checked; });
      case 'blow': return change(o => { o.bridges = o.bridges || []; o.bridges[+t.dataset.k] = { lowered: t.checked }; });
      case 'cspot': return change(o => { o.cars[ed.sel.idx].spot = t.value; }, true);
      case 'cgas': return change(o => { o.cars[ed.sel.idx].gas = +t.value; }, true);
      case 'calarm': return change(o => { o.cars[ed.sel.idx].alarm = t.checked; }, true);
      case 'csab': return change(o => { o.cars[ed.sel.idx].sabotaged = t.checked; }, true);
      case 'igas': return change(o => { o.items[ed.sel.idx].item = 'gascan' + t.value; }, true);
      case 'tctl': return change(o => { const x = o.terminals[ed.sel.idx]; delete x.track; delete x.bridge; if (t.value[0] === 'b') x.bridge = +t.value.slice(1); else x.track = +t.value.slice(1); }, true);
      case 'hmode': return change(o => { o.herd.mode = t.value; }, true);
      case 'hdir': return change(o => { o.herd.dir = t.value; }, true);
      case 'hsize': if (live) return; return change(o => { o.herd.size = Math.max(2, Math.min(30, Math.floor(+t.value || 8))); }, true);
      case 'hspeed': return change(o => { o.herd.speed = +t.value; }, true);
      case 'htrig': return change(o => { const v = t.value; o.herd.trigger = v === 'round' ? { round: 3 } : v === 'bridge' ? { bridge: true } : v[0] === 'c' ? { crate: +v.slice(1) } : { obj: +v.slice(1) }; }, true);
      case 'hround': if (live) return; return change(o => { o.herd.trigger = { round: Math.max(1, Math.min(30, Math.floor(+t.value || 3))) }; }, true);
      case 'dname': ed.design.name = t.value; return;
      case 'rname': ed.design.rooms[t.dataset.v] = [t.value.slice(0, 20), (ed.design.rooms[t.dataset.v] || [])[1] || 'house']; if (!live) renderDesign(); return;
      case 'rkind': ed.design.rooms[t.dataset.v] = [(ed.design.rooms[t.dataset.v] || [])[0] || '', t.value]; return renderDesign();
    }
  }

  function shareCode(op) { return 'DZOP1:' + btoa(unescape(encodeURIComponent(JSON.stringify(op)))); }
  function readCode(txt) {
    const t = (txt || '').trim().replace(/^DZOP1:/, '');
    const op = JSON.parse(decodeURIComponent(escape(atob(t))));
    if (!op || !Array.isArray(op.blocks)) throw new Error('not an op');
    return normalize(op);
  }

  /* ---------- public ---------- */
  function open() {
    build();
    ed.open = true;
    if (!ed.op) {
      let d = null;
      try { d = JSON.parse(localStorage.getItem(LS_DRAFT) || 'null'); } catch (e) {}
      ed.op = d && Array.isArray(d.blocks) ? normalize(d) : copyOf(C().ops.find(o => o.tileSize === N), true);
    }
    render();
  }
  function close() { ed.open = false; }
  function snapshot() { return ed.op ? { v: 2, op: ed.op, step: ed.step } : null; }
  function restore(x) { if (x && x.v === 2 && x.op) { ed.op = normalize(x.op); ed.step = x.step || 'tiles'; } }
  if (typeof addEventListener === 'function') addEventListener('resize', () => { if (ed.open) renderMap(); });

  g.DZ_EDITOR = { open, close, myOps, snapshot, restore, shareCode, readCode };
})(typeof globalThis !== 'undefined' ? globalThis : this);
