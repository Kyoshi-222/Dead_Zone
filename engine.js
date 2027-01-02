/* Dead Zone — rules engine v0.29.2
   Pure game logic: no DOM. Game state is plain JSON; every change goes through
   DZ.apply(state, action) or DZ.hollowStep(state). Dice come from a seeded RNG stored
   in the state, so a saved state replays identically (undo can't be used to re-roll),
   and the same state + actions can later be synced between players online. */
(function (g) {
  'use strict';
  const K = () => g.DZ_CONTENT;
  const SLOTS = ['h0', 'h1', 'p0', 'p1', 'p2'];
  const DIRS = { N: [-1, 0], E: [0, 1], S: [1, 0], W: [0, -1] };
  const ROT = { N: 'E', E: 'S', S: 'W', W: 'N' };

  /* ---------- RNG (mulberry32, state kept in s.rng) ---------- */
  function rnd(s) {
    let t = (s.rng = (s.rng + 0x6D2B79F5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const ri = (s, n) => Math.floor(rnd(s) * n);
  const d6 = s => 1 + ri(s, 6);
  function shuffle(s, a) {
    for (let i = a.length - 1; i > 0; i--) { const j = ri(s, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* ---------- Map ---------- */
  const ek = (a, b) => (a < b ? a + '-' + b : b + '-' + a);

  function rotBlock(def, rot) {
    let grid = def.grid.map(r => r.split(''));
    let doors = def.doors.map(d => d.slice());
    const N = grid.length;
    for (let k = 0; k < (rot || 0) % 4; k++) {
      const ng = [];
      for (let r = 0; r < N; r++) { ng.push([]); for (let c = 0; c < N; c++) ng[r].push(grid[N - 1 - c][r]); }
      grid = ng;
      doors = doors.map(([r, c, d]) => [c, N - 1 - r, ROT[d]]);
    }
    return { grid, doors };
  }

  /* Tile lookup: the op's own custom tiles first, then the tile library, then the retired 5×5 tiles and original blocks. */
  function tileDef(op, key) { return (op.customBlocks && op.customBlocks[key]) || K().tiles[key] || (K().oldTiles || {})[key] || K().blocks[key]; }
  function tileSizeOf(op) {
    if (op.tileSize) return op.tileSize;
    const first = op.blocks[0] && tileDef(op, op.blocks[0].block);
    return first ? first.grid.length : 5;
  }
  const TERRAIN = { ',': 'park', ':': 'lot', '-': 'alley', '_': 'hall', '~': 'platform' };

  function buildMap(op) {
    const B = tileSizeOf(op);
    let maxR = 0, maxC = 0;
    op.blocks.forEach(p => { maxR = Math.max(maxR, p.at[0]); maxC = Math.max(maxC, p.at[1]); });
    // op.size = [blockRows, blockCols] fixes the map size (editor maps can have empty block slots: open street).
    const h = (op.size ? op.size[0] : maxR + 1) * B, w = (op.size ? op.size[1] : maxC + 1) * B;
    const cells = new Array(w * h).fill(null).map(() => ({ t: 'street' }));
    const doors = {}, buildings = {};
    op.blocks.forEach((p, i) => {
      // Ops made in the editor carry their own block designs in op.customBlocks.
      const def = tileDef(op, p.block);
      if (!def || def.grid.length !== B || p.at[0] * B >= h || p.at[1] * B >= w) return;
      const { grid, doors: ds } = rotBlock(def, p.rot);
      for (let r = 0; r < B; r++) for (let c = 0; c < B; c++) {
        const ch = grid[r][c];
        const id = (p.at[0] * B + r) * w + (p.at[1] * B + c);
        if (ch === '.') cells[id] = { t: 'street' };
        else if (ch === '=') cells[id] = { t: 'rail' };
        else if (ch === '%') cells[id] = { t: 'water' };    // river: deep water, crossed by boat or bridge
        else if (ch === '#') cells[id] = { t: 'bridge' };   // a lifting bridge deck: a gap when raised, a road when lowered
        else if (TERRAIN[ch]) cells[id] = { t: 'street', f: TERRAIN[ch] };
        else {
          const bid = i + ch;
          cells[id] = { t: 'room', b: bid };
          const rm = (def.rooms && def.rooms[ch]) || [def.name, 'house'];
          (buildings[bid] = buildings[bid] || { opened: false, zones: [], block: p.block, name: rm[0], kind: rm[1] }).zones.push(id);
        }
      }
      ds.forEach(([r, c, d]) => {
        const R = p.at[0] * B + r, Cc = p.at[1] * B + c;
        const R2 = R + DIRS[d][0], C2 = Cc + DIRS[d][1];
        if (R2 < 0 || C2 < 0 || R2 >= h || C2 >= w) return;
        doors[ek(R * w + Cc, R2 * w + C2)] = { open: false };
      });
    });
    // Interior tiles put a door on every hall that reaches a tile edge. Where two halls meet, it's just an open corridor.
    for (const k in doors) { const [a, b] = k.split('-').map(Number); if (cells[a].f === 'hall' && cells[b].f === 'hall') delete doors[k]; }
    // Rail: any number of straight tracks. Each track gets its own train, which fills it while it's in the station,
    // in cars of 4 zones, with a door on both sides every third zone. A rail zone belongs to the longer straight run
    // through it, so two tracks side by side stay two tracks, and where tracks cross, the longer line wins the crossing.
    const rail = cells.map((x, i) => i).filter(i => cells[i].t === 'rail');
    const isR = (r, c) => r >= 0 && c >= 0 && r < h && c < w && cells[r * w + c].t === 'rail';
    const runLen = (i, dr, dc) => { const r = Math.floor(i / w), c = i % w; let n = 1, k = 1; while (isR(r + dr * k, c + dc * k)) { n++; k++; } k = 1; while (isR(r - dr * k, c - dc * k)) { n++; k++; } return n; };
    const tdir = {}, crossings = [];
    rail.forEach(i => {
      const hl = runLen(i, 0, 1), vl = runLen(i, 1, 0);
      tdir[i] = vl > hl ? 'v' : 'h';
      if (hl >= 3 && vl >= 3) crossings.push(i);
    });
    const tracks = [];
    rail.forEach(i => {
      if (cells[i].tk != null) return;
      const d = tdir[i], step = d === 'h' ? 1 : w, along = x => (d === 'h' ? x % w : Math.floor(x / w)), span = d === 'h' ? w : h;
      // walk back to the start of this run, then forward to its end
      let st = i;
      while (along(st) > 0 && cells[st - step].t === 'rail' && tdir[st - step] === d && cells[st - step].tk == null) st -= step;
      const tc = [];
      for (let x = st; ; x += step) { tc.push(x); cells[x].tk = tracks.length; if (along(x) >= span - 1 || cells[x + step].t !== 'rail' || tdir[x + step] !== d || cells[x + step].tk != null) break; }
      const doors = {}, cars = [];
      tc.forEach(x => { if (along(x) % 3 === 1) doors[x] = true; });
      for (let k = 0; k < tc.length; k += 4) cars.push(tc.slice(k, k + 4));
      const ends = [];
      if (along(tc[0]) === 0) ends.push(d === 'h' ? 'W' : 'N');
      if (along(tc[tc.length - 1]) === span - 1) ends.push(d === 'h' ? 'E' : 'S');
      tracks.push({ cells: tc, dir: d, cars, doors, ends, full: tc.length === span });
    });
    // Line names, so the log can tell several trains apart.
    if (tracks.length > 1) {
      tracks.forEach(t => {
        const r = Math.floor(t.cells[0] / w), c = t.cells[0] % w;
        t.name = t.dir === 'h' ? (r < h / 2 ? 'north' : 'south') + ' line' : (c < w / 2 ? 'west' : 'east') + ' line';
      });
      const seen = {};
      tracks.forEach(t => { seen[t.name] = (seen[t.name] || 0) + 1; });
      const cnt = {};
      tracks.forEach(t => { if (seen[t.name] > 1) { cnt[t.name] = (cnt[t.name] || 0) + 1; t.name = t.name.replace(' line', ' line ' + cnt[t.name]); } });
    }
    // Everything on all tracks together (older code and the map key read these).
    const cars = [].concat(...tracks.map(t => t.cars)), trainDoors = Object.assign({}, ...tracks.map(t => t.doors));
    const railDir = tracks.length ? tracks[0].dir : null, railEnds = tracks.length ? tracks[0].ends : [];
    // Bridges: each joined run of bridge zones lifts and lowers as one.
    const bridges = [];
    cells.forEach((x, i) => {
      if (x.t !== 'bridge' || x.bg != null) return;
      const q = [i], zs = []; x.bg = bridges.length;
      while (q.length) { const z = q.shift(); zs.push(z); const r = Math.floor(z / w), c = z % w;
        [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].forEach(([R, Cc]) => { if (R < 0 || Cc < 0 || R >= h || Cc >= w) return; const n = R * w + Cc; if (cells[n].t === 'bridge' && cells[n].bg == null) { cells[n].bg = x.bg; q.push(n); } }); }
      bridges.push({ cells: zs });
    });
    // Corridors: each run of joined hall zones is one network. Like a building, it's sealed until a door into it opens.
    const halls = [];
    cells.forEach((x, i) => {
      if (x.f !== 'hall' || x.hn != null) return;
      const net = { zones: [], opened: false }, q = [i];
      x.hn = halls.length;
      while (q.length) {
        const c = q.shift(); net.zones.push(c);
        const r = Math.floor(c / w), cc = c % w;
        [[r - 1, cc], [r + 1, cc], [r, cc - 1], [r, cc + 1]].forEach(([R, Cc]) => {
          if (R < 0 || Cc < 0 || R >= h || Cc >= w) return;
          const n = R * w + Cc;
          if (cells[n].f === 'hall' && cells[n].hn == null && !doors[ek(c, n)]) { cells[n].hn = halls.length; q.push(n); }
        });
      }
      halls.push(net);
    });
    return { w, h, cells, doors, buildings, tile: B, rail, railDir, cars, trainDoors, railEnds, tracks, crossings, halls, bridges };
  }

  // Which track a rail zone is on (old saves without track ids: everything is track 0).
  const tkOf = (s, c) => { const x = s.map.cells[c]; return x && x.tk != null ? x.tk : 0; };
  // A track's train counts as in the station unless the state says otherwise (the editor and validator see every
  // train as in), except on a track that never reaches the map edge: no train can get there.
  function trainHere(s, cell) {
    const tk = cell == null ? 0 : tkOf(s, cell);
    if (s.trains) { const t = s.trains.find(x => x.track === tk); return !!(t && t.here); }
    if (s.train) return !!s.train.here;
    return s.noTrainTracks ? !s.noTrainTracks.includes(tk) : !s.noTrain;
  }
  // The config for track i: op.trains[i], or op.train for the first track (ops made before several tracks).
  const trainCfg = (op, i) => (op.trains && op.trains[i]) || (i === 0 ? op.train : null) || {};
  /* A train's route. Track reaching one map edge: in and back out that edge. Reaching both: it runs through,
     travelling toward cfg.dir (an edge letter). Reaching neither: no train. Takes a track (or a map: its first track). */
  const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
  function trainRoute(track, cfg) {
    if (track && track.tracks) track = track.tracks[0];
    const ends = (track && track.ends) || [];
    if (!ends.length) return { none: true, ends };
    if (ends.length === 1) return { from: ends[0], to: ends[0], ends };
    const to = cfg && ends.includes(cfg.dir) ? cfg.dir : ends[1];
    return { from: OPP[to], to, ends };
  }
  /* Spawn points (op.spawns): [r,c] or { cell, act, mix }. mix: exact Hollow to place, e.g. { shambler: 5, brute: 2 };
     no mix: draw a surge card. Where it sits decides when it fires (see spawnWhere). */
  const HTYPES = ['shambler', 'sprinter', 'brute', 'behemoth'];
  function normSpawn(p) {
    if (Array.isArray(p)) return { cell: p, act: false, mix: null };
    const mix = p.mix && HTYPES.some(t => p.mix[t] > 0) ? Object.fromEntries(HTYPES.filter(t => p.mix[t] > 0).map(t => [t, Math.min(30, Math.floor(p.mix[t]))])) : null;
    return { cell: p.cell, act: !!p.act, mix };
  }
  // 'hall': wakes when its corridor first opens. 'room': fires when its building opens, instead of the random draw.
  // 'open': on the board from the start. 'rail': not allowed.
  function spawnWhere(map, c) { const x = map.cells[c]; return x.t === 'rail' ? 'rail' : x.t === 'room' ? 'room' : x.f === 'hall' ? 'hall' : 'open'; }
  const barrAt = (s, cell) => (s.barricades || []).find(b => b.cell === cell);
  const railFence = (s, a, b) => { const A = s.map.cells[a], B = s.map.cells[b]; return (A.t === 'rail') !== (B.t === 'rail') && (A.t === 'rail' ? B : A).t === 'street' && (A.t === 'rail' ? B : A).f !== 'hall'; };
  function edge(s, a, b) {
    const m = s.map, A = m.cells[a], B = m.cells[b];
    if (A.t === 'rail' || B.t === 'rail') {
      const tdoor = c => { const t = m.tracks && m.tracks[tkOf(s, c)]; return t ? !!t.doors[c] : !!(m.trainDoors && m.trainDoors[c]); };
      if (A.t === 'rail' && B.t === 'rail') {
        // Along one track: walk the cars while its train is in. Between two tracks side by side: step across
        // where both trains are in and their doors face each other.
        if (tkOf(s, a) === tkOf(s, b) || !m.tracks) return trainHere(s, a) ? 'open' : 'wall';
        return trainHere(s, a) && trainHere(s, b) && tdoor(a) && tdoor(b) ? 'door-open' : 'wall';
      }
      // No train: the track is a fenced cutting nobody can cross. Train in: out through its doors.
      const r = A.t === 'rail' ? a : b, o = A.t === 'rail' ? B : A;
      if (!trainHere(s, r)) return 'wall';
      return o.t === 'street' && o.f !== 'hall' && tdoor(r) ? 'door-open' : 'wall';
    }
    // River and bridge zones: open to the outdoors (you can see across), walled off from buildings and corridors.
    // Whether anyone can step onto them is walkable()'s business, not the edge's.
    const wet = x => x.t === 'water' || x.t === 'bridge';
    if (wet(A) || wet(B)) { const o = wet(A) ? B : A; return o.t === 'room' || o.f === 'hall' ? 'wall' : 'open'; }
    const d = m.doors[ek(a, b)];
    if (d) return d.open ? 'door-open' : 'door';
    // Halls (building corridors) are open to each other, walled off from the outdoors except through doors.
    if (A.t === 'street' && B.t === 'street') return (A.f === 'hall') === (B.f === 'hall') ? 'open' : 'wall';
    if (A.t === 'room' && B.t === 'room' && A.b === B.b) return 'open';
    return 'wall';
  }
  const edgePass = (s, a, b) => { const e = edge(s, a, b); return e === 'open' || e === 'door-open'; };
  // Which way b lies from a (neighbours only).
  const dirTo = (s, a, b) => { const w = s.map.w; return b === a - w ? 'N' : b === a + w ? 'S' : b === a + 1 ? 'E' : 'W'; };
  // A car (or its wreck) parked against a zone's side blocks that edge like a wall, for movement only: sight passes.
  const carEdge = (s, a, b) => (s.cars || []).find(c => !c.gone && ((c.cell === a && c.spot === dirTo(s, a, b)) || (c.cell === b && c.spot === dirTo(s, b, a))));
  // River zones can't be walked; a bridge only while it's lowered. Validator/editor states have no bridges: treat them as down.
  function bridgeDown(s, c) { const x = s.map.cells[c]; return !s.bridges || !s.bridges[x.bg] || s.bridges[x.bg].lowered; }
  const walkable = (s, c) => { const x = s.map.cells[c]; return x.t !== 'water' && (x.t !== 'bridge' || bridgeDown(s, c)); };
  // Barricades block a zone completely until they're burned or battered down.
  const passable = (s, a, b) => edgePass(s, a, b) && !barrAt(s, a) && !barrAt(s, b) && walkable(s, a) && walkable(s, b) && !carEdge(s, a, b);

  function neighbors(s, a) {
    const { w, h } = s.map, r = Math.floor(a / w), c = a % w, out = [];
    for (const d of 'NESW') {
      const R = r + DIRS[d][0], Cc = c + DIRS[d][1];
      if (R >= 0 && Cc >= 0 && R < h && Cc < w) out.push(R * w + Cc);
    }
    return out;
  }
  const openNeighbors = (s, a) => neighbors(s, a).filter(n => passable(s, a, n));

  function bfs(s, from) {
    const dist = new Array(s.map.cells.length).fill(Infinity);
    dist[from] = 0;
    const q = [from];
    while (q.length) {
      const x = q.shift();
      for (const n of openNeighbors(s, x)) if (dist[n] === Infinity) { dist[n] = dist[x] + 1; q.push(n); }
    }
    return dist;
  }

  /* Line of sight: straight row/column through open edges. Any room on the line limits it to 1 zone. */
  function los(s, a, b) {
    if (a === b) return 0;
    const w = s.map.w, ar = Math.floor(a / w), ac = a % w, br = Math.floor(b / w), bc = b % w;
    if (ar !== br && ac !== bc) return -1;
    const step = (Math.sign(br - ar)) * w + Math.sign(bc - ac);
    const inside = t => t === 'room' || t === 'rail';
    let cur = a, dist = 0, room = inside(s.map.cells[a].t);
    while (cur !== b) {
      const nx = cur + step;
      if (!edgePass(s, cur, nx) || (barrAt(s, cur) && cur !== a)) return -1;
      cur = nx; dist++;
      if (inside(s.map.cells[cur].t)) room = true;
    }
    return room && dist > 1 ? -1 : dist;
  }

  /* ---------- Op validation (used by the editor) ---------- */
  function validateOp(op) {
    const errors = [], warns = [];
    let map;
    try { map = buildMap(op); } catch (e) { errors.push('The map could not be built (' + e.message + ').'); return { errors, warns }; }
    const { w, h } = map, inb = p => Array.isArray(p) && p[0] >= 0 && p[1] >= 0 && p[0] < h && p[1] < w, id = p => p[0] * w + p[1];
    if (!op.blocks.length) warns.push('No tiles placed yet: the whole map is open street.');
    if (!inb(op.start)) errors.push('Place a start zone for the squad.');
    if (!inb(op.exit)) errors.push('Place an EXIT.');
    const br = op.breaches || [];
    if (!br.some(b => b.active)) warns.push('No active breach: nothing will spawn except inside buildings.');
    (op.crates || []).forEach((c, i) => { if (!inb(c)) errors.push('Crate #' + (i + 1) + ' is off the map.'); });
    br.forEach((b, i) => {
      if (!inb(b.cell)) errors.push('Breach ' + (i + 1) + ' is off the map.');
      if (b.activateOnCrate != null && !(b.activateOnCrate < (op.crates || []).length)) errors.push('Breach ' + (i + 1) + ' waits for a crate that doesn\u2019t exist.');
      if (inb(b.cell) && map.cells[id(b.cell)].t === 'room') warns.push('Breach ' + (i + 1) + ' is inside a building.');
    });
    const E4 = { N: 'north', S: 'south', E: 'east', W: 'west' }, many = map.tracks.length > 1;
    const routes = map.tracks.map((t, i) => trainRoute(t, trainCfg(op, i)));
    map.tracks.forEach((t, i) => {
      const nm = many ? 'Track ' + (i + 1) + ' (' + t.name + ')' : 'The track', rt = routes[i];
      if (rt.none) warns.push(nm + ' doesn\u2019t reach the map edge, so no train will ever come' + (many ? ' on it.' : '.'));
      else if (rt.from === rt.to) warns.push(nm + ' only reaches the ' + E4[rt.from] + ' edge: trains come in from there and back out the same way.');
      else if (!t.full) warns.push(nm + ' doesn\u2019t run edge to edge, so it doesn\u2019t split the map.');
      const off = n => (map.cells[n].t === 'street' && map.cells[n].f !== 'hall') || (map.cells[n].t === 'rail' && map.cells[n].tk !== i && map.tracks[map.cells[n].tk].doors[n]);
      if (!rt.none && !Object.keys(t.doors).some(z => neighbors({ map }, +z).some(off)))
        warns.push((many ? nm : 'The track') + ' has no platform or street beside its train doors: nobody can get on ' + (many ? 'that train.' : 'the train.'));
    });
    if (map.crossings.length) { const c = map.crossings[0]; warns.push('Two tracks cross at row ' + (Math.floor(c / w) + 1) + ', column ' + (c % w + 1) + '. Trains can\u2019t pass through a crossing: the shorter line stops there.'); }
    const objs = op.objectives || [], ON = { key: 'Keycard', stash: 'Stash', survivor: 'Survivor' };
    objs.forEach((o, i) => {
      const nm = (ON[o.type] || 'Objective') + ' ' + (i + 1);
      if (!inb(o.cell)) return errors.push(nm + ' is off the map.');
      if (o.type === 'key') {
        if (!inb(o.locks) || map.cells[id(o.locks)].t !== 'room') errors.push(nm + ' doesn\u2019t lock a building yet.');
        else if (map.cells[id(o.cell)].t === 'room' && map.cells[id(o.cell)].b === map.cells[id(o.locks)].b) errors.push(nm + ' is inside the building it unlocks.');
      }
      if (o.type === 'survivor' && o.who && !(K().npcs || {})[o.who]) errors.push(nm + ': unknown survivor.');
    });
    br.forEach((b, i) => { if (b.activateOnObj != null && !objs[b.activateOnObj]) errors.push('Breach ' + (i + 1) + ' waits for an objective that doesn\u2019t exist.'); });
    (op.spawns || []).forEach((raw, i) => {
      const p = normSpawn(raw), nm = 'Spawn point ' + (i + 1);
      if (!Array.isArray(raw) && raw.mix && !p.mix) warns.push(nm + ' is set to exact Hollow but every count is 0, so it will draw a surge card.');
      if (!inb(p.cell)) return errors.push(nm + ' is off the map.');
      const c = map.cells[id(p.cell)], where = spawnWhere(map, id(p.cell)), sc = inb(op.start) && map.cells[id(op.start)];
      if (where === 'rail') return errors.push(nm + ' is on the track. Put a breach on the train instead.');
      if (sc && ((where === 'hall' && sc.hn === c.hn) || (where === 'room' && sc.t === 'room' && sc.b === c.b)))
        warns.push(nm + ' is in the ' + (where === 'hall' ? 'corridor' : 'building') + ' the squad starts in: its Hollow are there from the first turn.');
      if (inb(op.start) && id(p.cell) === id(op.start)) errors.push(nm + ' is on the start zone.');
      if (p.mix && p.mix.behemoth > 1) warns.push(nm + ' holds ' + p.mix.behemoth + ' Behemoths. That\u2019s a lot of boss.');
    });
    (op.barricades || []).forEach((b, i) => {
      if (!inb(b)) return errors.push('Barricade ' + (i + 1) + ' is off the map.');
      const c = map.cells[id(b)];
      if (c.t === 'room') errors.push('Barricade ' + (i + 1) + ' is inside a building: put barricades on streets, halls or the track.');
      if (inb(op.start) && id(b) === id(op.start)) errors.push('A barricade is on the start zone.');
    });
    if ((op.barricades || []).length && !Object.values(map.buildings).some(b => (K().loot[b.kind] || {}).items && K().loot[b.kind].items.molotov) && !objs.some(o => o.type === 'stash' && (o.reward || []).includes('molotov')))
      warns.push('Barricades need fire to burn, and nothing on this map gives out Molotovs (bars, garages, auto shops and diners do).');
    // Objects: cars, items, generators, terminals, boats, docks, bridges, the herd, the roster.
    const outdoor = c => { const x = map.cells[c]; return x.t === 'street'; };
    const fk = { map };
    const spots = {};
    (op.cars || []).forEach((c, i) => {
      const nm = 'Car ' + (i + 1);
      if (!inb(c.cell)) return errors.push(nm + ' is off the map.');
      const z = id(c.cell);
      if (!outdoor(z) || map.cells[z].f === 'hall') errors.push(nm + ' must be outdoors (a road, lot, park, alley or platform).');
      const k = z + (c.spot || 'C');
      if (spots[k]) errors.push(nm + ' is parked on top of another car.');
      spots[k] = 1;
      if (inb(op.start) && z === id(op.start) && c.spot && c.spot !== 'C') warns.push(nm + ' blocks an edge of the start zone.');
      if (inb(op.exit) && z === id(op.exit) && c.spot && c.spot !== 'C') warns.push(nm + ' blocks an edge of the EXIT zone.');
    });
    if ((op.cars || []).length > 1) {
      const byTile = {};
      op.cars.forEach(c => { if (inb(c.cell)) { const t = Math.floor(c.cell[0] / map.tile) + ',' + Math.floor(c.cell[1] / map.tile); byTile[t] = (byTile[t] || 0) + 1; } });
      if (Object.values(byTile).some(n => n > 2)) warns.push('More than 2 cars in one tile: the streets get crowded fast.');
    }
    (op.items || []).forEach((it, i) => { if (!inb(it.cell)) errors.push('Item ' + (i + 1) + ' is off the map.'); else if (['water', 'rail'].includes(map.cells[id(it.cell)].t)) errors.push('Item ' + (i + 1) + ' is in the river or on the track.'); });
    const water = map.cells.some(c => c.t === 'water');
    (op.boats || []).forEach((b, i) => { if (!inb(b) || map.cells[id(b)].t !== 'water') errors.push('Boat ' + (i + 1) + ' must be on the river.'); else if (!(op.docks || []).some(d => inb(d) && neighbors(fk, id(d)).includes(id(b)))) errors.push('Boat ' + (i + 1) + ' must be tied up beside a dock: you can only get in from one.'); });
    if ((op.boats || []).length && (op.docks || []).length < 2) warns.push('The boat needs a dock on each side of the river to be any use.');
    if (op.bridgeGoal && !map.bridges.length) errors.push('Lowering the bridge is an objective, but there is no bridge on the map.');
    if (op.bridgeGoal && map.bridges.length && !(op.terminals || []).some(t => t.bridge != null)) errors.push('Lowering the bridge is an objective, but no terminal controls it.');
    (op.docks || []).forEach((d, i) => { if (!inb(d) || !outdoor(id(d))) errors.push('Dock ' + (i + 1) + ' must be on the bank (an outdoor zone).'); else if (!neighbors(fk, id(d)).some(n => map.cells[n].t === 'water')) errors.push('Dock ' + (i + 1) + ' has no river beside it.'); });
    (op.generators || []).forEach((g, i) => { if (!inb(g) || ['water', 'rail', 'bridge'].includes(map.cells[id(g)].t)) errors.push('Generator ' + (i + 1) + ' must be on solid ground.'); });
    (op.terminals || []).forEach((t, i) => {
      const nm = 'Terminal ' + (i + 1);
      if (!inb(t.cell) || ['water', 'rail', 'bridge'].includes(map.cells[id(t.cell)].t)) return errors.push(nm + ' must be on solid ground.');
      if (t.bridge != null) { if (!map.bridges[t.bridge]) errors.push(nm + ' controls a bridge that isn\u2019t on the map.'); }
      else if (!map.tracks[t.track || 0]) errors.push(nm + ' controls a track that isn\u2019t on the map.');
    });
    map.bridges.forEach((b, i) => {
      if (!(op.terminals || []).some(t => t.bridge === i)) warns.push('Bridge ' + (i + 1) + ' has no terminal: it stays ' + (op.bridges && op.bridges[i] && op.bridges[i].lowered ? 'down' : 'up') + ' all op.');
      else if (!(op.generators || []).length) warns.push('Bridge ' + (i + 1) + '\u2019s terminal needs power and there is no generator.');
    });
    if ((op.generators || []).length && !(op.cars || []).some(c => c.gas) && !(op.items || []).some(it => /^gascan[12]/.test(it.item)) && !Object.values(map.buildings).some(b => (K().loot[b.kind] || {}).items && K().loot[b.kind].items.gascan0))
      warns.push('The generator needs gas: add a car with gas, a full gas can, or a garage to find a can in.');
    if (water && !(op.boats || []).length && !map.bridges.length) warns.push('The river has no boat and no bridge: nothing crosses it.');
    if (op.herd) {
      const hd = op.herd;
      if (!inb(hd.cell)) errors.push('The herd starts off the map.');
      else {
        const c = id(hd.cell), x = map.cells[c];
        if (!(x.t === 'street' && !x.f) && x.t !== 'bridge') errors.push('The herd must start on a road (2-wide streets, not alleys, parks or lots).');
        if ((hd.mode || 'enter') === 'enter') {
          const e = hd.cell[0] === 0 ? 'S' : hd.cell[0] === h - 1 ? 'N' : hd.cell[1] === 0 ? 'E' : hd.cell[1] === w - 1 ? 'W' : null;
          if (!e) warns.push('The herd enters from a zone that isn\u2019t on the map edge.');
          else if (hd.dir && hd.dir !== e) warns.push('The herd enters heading out of the map. It should head ' + ({ N: 'north', S: 'south', E: 'east', W: 'west' })[e] + '.');
        }
        if (hd.trigger && hd.trigger.bridge && !map.bridges.length) errors.push('The herd waits for a bridge that isn\u2019t on the map.');
        if (hd.trigger && hd.trigger.crate != null && !(op.crates || [])[hd.trigger.crate]) errors.push('The herd waits for a crate that isn\u2019t placed.');
        if (hd.trigger && hd.trigger.obj != null && !objs[hd.trigger.obj]) errors.push('The herd waits for an objective that doesn\u2019t exist.');
      }
    }
    if (op.roster) {
      const ex = op.roster.exclude || [], req = op.roster.require || [];
      req.forEach(r => { if (ex.includes(r)) errors.push((K().roster.concat(Object.values(K().npcs || {})).find(x => x.id === r) || { name: r }).name + ' is both required and excluded.'); });
      objs.forEach(o => { if (o.type === 'survivor' && req.includes(o.who || 'okafor')) errors.push('A required scavenger is also the survivor you rescue.'); });
      if (req.length > 6) errors.push('More than 6 required scavengers.');
    }
    const need = op.cratesNeeded == null ? (op.crates || []).length : op.cratesNeeded;
    if (need > (op.crates || []).length) errors.push('The op needs ' + need + ' crates but only ' + (op.crates || []).length + ' are placed.');
    if (!need) warns.push('No crates needed: the EXIT is open from the first turn.');
    if (inb(op.start) && inb(op.exit) && id(op.start) === id(op.exit)) warns.push('The squad starts on the EXIT.');
    if (inb(op.start) && br.some(b => inb(b.cell) && id(b.cell) === id(op.start))) warns.push('A breach is on the start zone.');
    // Reachability from the start, treating every door as openable and every train that can come as in.
    // These are warnings, not errors: the op still plays, the designer just gets told what looks cut off.
    if (inb(op.start)) {
      const noT = routes.map((r, i) => (r.none ? i : -1)).filter(i => i >= 0);
      const reach = fk => { const seen = new Set([id(op.start)]), q = [id(op.start)]; while (q.length) { const x = q.shift(); neighbors(fk, x).forEach(n => { const e = edge(fk, x, n); if (e !== 'wall' && !seen.has(n)) { seen.add(n); q.push(n); } }); } return seen; };
      const seen = reach({ map, noTrainTracks: noT });
      // a second pass with every track open tells a cut-off track apart from a wall or a sealed building
      const allIn = noT.length ? reach({ map, noTrainTracks: [] }) : seen;
      const why = c => allIn.has(c) ? ' It\u2019s across a track no train can reach.' : map.cells[c].t === 'room' ? ' Its building has no door the squad can get to.' : map.cells[c].f === 'hall' ? ' Its corridor has no door the squad can get to.' : ' Walls or buildings cut it off.';
      if (inb(op.exit) && !seen.has(id(op.exit))) warns.push('The EXIT can\u2019t be reached from the start.' + why(id(op.exit)));
      (op.crates || []).forEach((c, i) => { if (inb(c) && !seen.has(id(c))) warns.push('Crate #' + (i + 1) + ' can\u2019t be reached from the start.' + why(id(c))); });
      objs.forEach((o, i) => { if (inb(o.cell) && !seen.has(id(o.cell))) warns.push((ON[o.type] || 'Objective') + ' ' + (i + 1) + ' can\u2019t be reached from the start.' + why(id(o.cell))); });
      br.forEach((b, i) => { if (inb(b.cell) && !seen.has(id(b.cell))) warns.push('Breach ' + (i + 1) + ' is walled off: its Hollow can never reach the squad.'); });
      const sealed = Object.values(map.buildings).filter(b => !b.zones.some(z => seen.has(z)));
      if (sealed.length) warns.push(sealed.length + ' building' + (sealed.length > 1 ? 's have' : ' has') + ' no door the squad can reach.');
    }
    return { errors, warns, map };
  }

  /* ---------- Auto briefing: write the brief and field notes from what's on the map ---------- */
  function autoBrief(op) {
    const C = K(), map = buildMap(op), W = map.w, H = map.h, id = p => p[0] * W + p[1];
    const inb = p => Array.isArray(p) && p[0] >= 0 && p[1] >= 0 && p[0] < H && p[1] < W;
    const list = a => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    const uniq = a => [...new Set(a)];
    const region = p => {
      const v = p[0] < H / 3 ? 'north' : p[0] >= (2 * H) / 3 ? 'south' : '', hz = p[1] < W / 3 ? 'west' : p[1] >= (2 * W) / 3 ? 'east' : '';
      return v && hz ? v + '-' + hz : v || hz || 'middle';
    };
    const edgeOf = p => p[0] === 0 ? 'north' : p[0] === H - 1 ? 'south' : p[1] === 0 ? 'west' : p[1] === W - 1 ? 'east' : null;
    const bOf = p => { const c = map.cells[id(p)]; return c && c.t === 'room' ? map.buildings[c.b] : null; };
    const NOART = /^(Recovery|Security|Reception|Housekeeping|Lost & Found|Holding)$/;
    const the = n => (NOART.test(n) ? n : 'the ' + n);
    const place = p => {
      const c = map.cells[id(p)];
      if (c.t === 'room') return the(map.buildings[c.b].name);
      if (c.t === 'rail') return 'the train';
      if (c.f === 'hall') return 'the ' + region(p) + ' corridor';
      if (c.f === 'platform') return 'the ' + region(p) + ' platform';
      const e = edgeOf(p);
      return e ? 'the ' + e + ' road' : 'the ' + region(p) + ' street';
    };
    const crates = (op.crates || []).filter(inb), need = op.cratesNeeded == null ? crates.length : Math.min(op.cratesNeeded, crates.length);
    const objs = (op.objectives || []).filter(o => inb(o.cell)), keys = objs.filter(o => o.type === 'key' && inb(o.locks));
    const stashes = objs.filter(o => o.type === 'stash'), survs = objs.filter(o => o.type === 'survivor');
    const word = op.crateName || 'supply crate', plural = word.replace(/y$/, 'ie') + 's';
    const lines = map.tracks.map((t, i) => ({ t, i, cfg: trainCfg(op, i), rt: trainRoute(t, trainCfg(op, i)) })).filter(l => !l.rt.none);
    const hasTrain = lines.length > 0, manyT = lines.length > 1;
    const E4 = { N: 'north', S: 'south', E: 'east', W: 'west' };
    const bars = (op.barricades || []).filter(inb), railBars = bars.filter(b => map.cells[id(b)].t === 'rail');
    const sent = [], tips = [];

    // the brief
    if (inb(op.start)) {
      const sb = bOf(op.start);
      sent.push(sb ? 'The squad starts inside ' + the(sb.name) + '.' : 'The squad starts on ' + place(op.start) + '.');
    }
    if (manyT) sent.push(lines.length + ' rail lines cross the map: the only way over a track is through a train, while one is in the station.' + (railBars.length ? ' A barricade blocks a track: no train comes in on that line until someone burns it.' : ''));
    else if (hasTrain) sent.push('A rail line cuts the map in two: the only way across is through a train, while one is in the station.' + (railBars.length ? ' A barricade blocks the track, so no train can come in until someone burns it.' : ''));
    if (crates.length) {
      const where = uniq(crates.map(place));
      sent.push((need === crates.length ? (crates.length === 1 ? 'Grab the ' + word : crates.length === 2 ? 'Grab both ' + plural : 'Grab all ' + crates.length + ' ' + plural) : 'Grab any ' + need + ' of the ' + crates.length + ' ' + plural) +
        ' (' + list(where.map(w => w === 'the train' ? 'one on the train' : w)) + ').');
    }
    keys.forEach(k => { const b = bOf(k.locks); if (b) sent.push(the(b.name).replace(/^t/, 'T') + ' is padlocked; its keycard is in ' + place(k.cell) + '.'); });
    if (inb(op.exit)) {
      const eb = bOf(op.exit), e = edgeOf(op.exit), hall = map.cells[id(op.exit)].f === 'hall';
      sent.push((crates.length ? 'Then get' : 'Get') + ' everyone out through the EXIT ' + (eb ? 'inside ' + the(eb.name) : hall ? 'at the end of ' + place(op.exit) : e ? 'on the ' + e + ' edge of the map' : 'in the ' + region(op.exit) + ' of the map') + '.');
    }

    // field notes
    const lockedB = keys.map(k => bOf(k.locks)).filter(Boolean);
    lockedB.forEach(b => {
      const inside = crates.filter(c => bOf(c) === b).length, exitIn = inb(op.exit) && bOf(op.exit) === b;
      if (exitIn) tips.push('The EXIT is inside the padlocked ' + b.name + ': you can\u2019t finish without its keycard.');
      else if (inside) tips.push((inside > 1 ? inside + ' crates are' : 'A crate is') + ' inside the padlocked ' + b.name + ': get its keycard first.');
    });
    if (hasTrain) {
      lines.forEach(({ t: tk, i, cfg: t, rt: route }) => {
        const first = t.first || 1, ch = t.chance || 4, blk = railBars.some(b => map.cells[id(b)].tk === i);
        const lead = manyT ? 'On the ' + tk.name + ', trains ' : 'Trains ';
        tips.push((route.from === route.to ? lead + 'come in from the ' + E4[route.from] + ' and back out the same way.' : lead + 'run from the ' + E4[route.from] + ' to the ' + E4[route.to] + '.') +
          ' The first ' + (blk ? 'is due' : 'pulls in') + ' at the end of round ' + first + (t.hollow !== false ? ' with Hollow aboard' : '') + '. It stays for two rounds with its doors open, and won\u2019t leave while anyone is on it.' +
          (manyT ? ' After that, every round ends with a roll: ' + ch + '+ brings the next one.' : ''));
        if (blk) tips.push('Burn the barricade on the ' + (manyT ? tk.name : 'track') + ' with a Molotov (throw it from the platform). Until then, no train' + (manyT ? ' on that line.' : '.'));
      });
      if (!manyT) tips.push('Once it leaves, every round ends with a die roll: on ' + (lines[0].cfg.chance || 4) + '+ another train comes in.');
      const onTrain = crates.filter(c => map.cells[id(c)].t === 'rail').length;
      if (onTrain) tips.push((onTrain > 1 ? onTrain + ' crates ride' : 'One crate rides') + ' the train. Grab it while the train is in, or wait for it to come back.');
    }
    (op.breaches || []).forEach(b => {
      if (b.active || !inb(b.cell)) return;
      let what = null;
      const at = p => (map.cells[id(p)].t === 'rail' ? 'on ' : 'in ') + place(p), on = p => (map.cells[id(p)].f === 'hall' ? 'in ' : 'on ') + place(p);
      if (b.activateOnCrate != null && crates[b.activateOnCrate]) what = 'the ' + word + ' ' + at(crates[b.activateOnCrate]);
      if (b.activateOnObj != null && objs[b.activateOnObj]) { const o = objs[b.activateOnObj]; what = (o.type === 'key' ? 'the keycard' : o.type === 'stash' ? 'the ' + (o.name || 'stash') : 'the survivor') + ' in ' + place(o.cell); }
      if (what) tips.push('Taking ' + what + ' opens a new breach ' + on(b.cell) + '.');
    });
    const act = (op.breaches || []).filter(b => b.active && inb(b.cell));
    if (act.length) { const ws = uniq(act.map(b => place(b.cell))); tips.push('The Hollow come in at ' + (act.length === 1 ? 'one breach' : act.length + ' breaches') + (ws.length === 1 ? ' on ' + ws[0] : ': ' + list(ws)) + '.'); }
    const streetBars = bars.length - railBars.length;
    if (streetBars) tips.push((streetBars === 1 ? 'A barricade blocks ' + place(bars.find(b => map.cells[id(b)].t !== 'rail')) : streetBars + ' barricades block the way') + '. Only fire clears one: throw a Molotov at it. The Hollow can batter one down too.');
    const onTrainBr = act.filter(b => map.cells[id(b.cell)].t === 'rail').length;
    if (onTrainBr) tips.push('A breach on the train spawns Hollow every round while the train is in.');
    const spN = (op.spawns || []).map(normSpawn).filter(p => inb(p.cell));
    const spAll = spN.filter(p => spawnWhere(map, id(p.cell)) === 'hall');
    if (op.crowds) tips.push('The streets aren\u2019t empty: small groups of Hollow are already out on the roads, in different places every game.');
    if (spN.some(p => spawnWhere(map, id(p.cell)) === 'open')) tips.push('You\u2019re not alone out there: Hollow are already on the streets when the op begins.');
    const sp = spAll.map(p => p.cell), amb = spAll.filter(p => p.act).length;
    // keep the surprise: say the corridor isn't empty, not where or how many
    if (sp.length) tips.push('Opening a door into ' + (uniq(sp.map(place)).length === 1 ? place(sp[0]) : 'a corridor') + ' wakes whatever is in there. Be ready when it opens.');
    const inside = act.filter(b => map.cells[id(b.cell)].f === 'hall');
    if (inside.length) tips.push('A stairwell inside spills Hollow into the corridors every round.');
    stashes.forEach(o => tips.push('Bonus: the ' + (o.name || 'stash') + ' in ' + place(o.cell) + ' holds ' + list((o.reward || ['shotgun']).map(g => C.gear[g].name)) + '.'));
    survs.forEach(o => { const n = (C.npcs || {})[o.who || 'okafor']; if (n) tips.push('Bonus: ' + n.name + ' (' + n.role.toLowerCase() + ') is hiding in ' + place(o.cell) + '. Rescue them and get them out.'); });
    if (stashes.length + survs.length > 1) tips.push('Finish every bonus and your grade goes up one step.');
    const tags = {};
    Object.values(map.buildings).forEach(b => { const t = (C.loot[b.kind] || {}).tag; if (t === 'Guns' || t === 'Meds' || t === 'Fire') (tags[t] = tags[t] || new Set()).add(b.name); });
    const tagLine = ['Guns', 'Meds', 'Fire'].filter(t => tags[t]).map(t => t.toLowerCase() + ' in ' + list([...tags[t]].slice(0, 3).map(the)));
    if (tagLine.length) tips.push('Worth searching: ' + tagLine.join('; ') + '.');
    if (op.loseOnAnyDeath) tips.push('Nobody can die on this one: a single death fails the op.');
    // the new objects, most important first; the herd's tip never says where it comes from
    const mech = [];
    if (op.herd && op.herd.cell) {
      const hd = op.herd, tr = hd.trigger || {};
      mech.push(hd.mode === 'board' ? 'A herd is already flowing through the streets. Guns do nothing to it; fire and blasts thin it. Stand in its path and it drags you in; inside, it tramples you every time it moves.'
        : 'A herd is coming' + (tr.bridge ? ' once the bridge comes down' : tr.crate != null ? ' once crate #' + (tr.crate + 1) + ' is taken' : tr.obj != null ? ' once ' + (OBJ_NAMES[((op.objectives || [])[tr.obj] || {}).type] || 'an objective') + ' ' + (tr.obj + 1) + ' is taken' : ' in round ' + (tr.round || 3)) + '. Arrows on the board show where, 2 rounds before. Guns do nothing to it; fire and blasts thin it.');
    }
    if (op.bridgeGoal) mech.push('Lowering the bridge is an objective: the EXIT stays shut until it has come down once.');
    if (map.bridges.length) mech.push('The bridge is worked from its terminal' + ((op.generators || []).length ? ', which needs the generator running (1 gas from a can = 3 rounds)' : '') + '. Lowering it takes 2 rounds; raising it drops whatever is on it.');
    if ((op.boats || []).length) mech.push('The boat needs two aboard to row (1 zone per action, from either of them). You get in and out only at a dock, and it stays wherever it was left. Hollow can\u2019t follow onto the water.');
    if ((op.cars || []).length) {
      const blocks = op.cars.filter(c => c.spot && c.spot !== 'C').length;
      mech.push((op.cars.length === 1 ? 'A car' : op.cars.length + ' cars') + ' on the map' + (blocks ? ': ' + blocks + ' parked against an edge, blocking it until two of you push ' + (blocks === 1 ? 'it' : 'them') + ' aside' : '') + '. Shoot one with gas to 0 HP and it blows up on the spot, diagonals included: check who\u2019s close first. Suck gas out of one to spit a wick, then light it with a gunshot.');
    }
    if ((op.terminals || []).some(t => t.bridge == null)) mech.push('A train terminal can hold, call or send off the train, once a round.');
    if ((op.roster || {}).require && op.roster.require.length) mech.push(list(op.roster.require.map(id => ((C.roster.find(r => r.id === id) || (C.npcs || {})[id]) || { name: id }).name)) + ' must come on this op.');
    if (op.deadRise !== false && (op.herd || (op.cars || []).length)) mech.push('The dead rise: put a fallen friend down (1 action) before the round after they died is over.');
    return { brief: sent.join(' '), tips: mech.concat(tips).slice(0, 9) };
  }

  /* ---------- Queries ---------- */
  // "living" = still on the board: not dead and not escaped.
  const living = s => s.scav.filter(x => !x.dead && !x.escaped);
  const scavIn = (s, cell) => s.scav.filter(x => !x.dead && !x.escaped && x.cell === cell);
  const hollowMaxHp = type => K().hollows[type].hp || 1;
  const hollowHp = h => (h.hp == null ? hollowMaxHp(h.type) : h.hp);
  const cratesDone = s => s.crates.filter(c => c.taken).length >= s.cratesNeeded;
  // A bridge objective: the EXIT stays shut until the bridge has come down once (raising it again later is fine).
  const bridgeGoalDone = s => !s.bridgeGoal || (s.bridges || []).every(b => b.wasLowered);
  const exitOpen = s => cratesDone(s) && bridgeGoalDone(s) && keysDone(s);
  const hollowsIn = (s, cell) => s.hollows.filter(h => h.cell === cell);
  const getScav = (s, id) => s.scav.find(x => x.id === id);
  const perkCount = (sc, p) => sc.perks.filter(x => x === p).length;
  const has = (sc, p) => sc.perks.includes(p);
  function tierOf(xp) { const t = K().heat.tiers; let i = 0; t.forEach((x, k) => { if (xp >= x.min) i = k; }); return i; }
  function teamTier(s) { return living(s).reduce((m, x) => Math.max(m, tierOf(x.xp)), 0); }
  const maxActions = sc => K().heat.baseActions + perkCount(sc, 'extraAction');
  const actionsLeft = sc => maxActions(sc) - sc.used;
  function noise(s, cell) { return scavIn(s, cell).length + (s.racket[cell] || 0); }
  function order(s) { const n = s.players.length; return s.players.map((_, i) => (s.point + i) % n); }
  const currentPlayer = s => order(s)[s.turn];
  const slotGet = (sc, k) => (k[0] === 'h' ? sc.hands : sc.pack)[+k[1]];
  const slotSet = (sc, k, v) => { (k[0] === 'h' ? sc.hands : sc.pack)[+k[1]] = v; };
  const inventory = sc => sc.hands.concat(sc.pack);
  const gear = id => K().gear[id] || (isKeycard(id) ? K().gear.keycard : undefined);
  // A keycard in someone's pack is the item 'keycard:<objective index>'; it opens the building that objective locks.
  const isKeycard = id => typeof id === 'string' && id.startsWith('keycard:');
  const keyObj = (s, id) => isKeycard(id) ? (s.objs || [])[+id.split(':')[1]] : null;
  // the building behind a padlocked door, and whether this scavenger carries its keycard
  function lockedBuildingOf(s, k) { const c = k.split('-').map(Number).find(c => s.map.cells[c].t === 'room' && s.map.buildings[s.map.cells[c].b].locked != null); return c == null ? null : s.map.cells[c].b; }
  function carriesKeyFor(s, sc, k) { const b = lockedBuildingOf(s, k); if (b == null) return null; const i = s.map.buildings[b].locked; return inventory(sc).find(id => id === 'keycard:' + i) || null; }
  const keysDone = s => (s.objs || []).filter(o => o.type === 'key' && !o.bonus).every(o => o.done || (o.locks != null && s.map.buildings[o.locks] && s.map.buildings[o.locks].locked == null));

  function log(s, msg, kind) {
    s.log.push({ r: s.round, m: msg, k: kind || '' });
    if (s.log.length > 250) s.log.splice(0, s.log.length - 250);
  }

  /* ---------- Objectives ---------- */
  const OBJ_NAMES = { key: 'keycard', stash: 'stash', survivor: 'survivor' };
  // A door is locked while either side belongs to a building whose keycard hasn't been taken.
  function doorLocked(s, k) {
    return k.split('-').map(Number).some(c => { const cell = s.map.cells[c]; return cell.t === 'room' && s.map.buildings[cell.b].locked != null; });
  }
  const charDef = id => K().roster.find(x => x.id === id) || (K().npcs || {})[id];
  const objAt = (s, cell) => (s.objs || []).find(o => !o.done && !o.taken && o.cell === cell);
  function bonusObjs(s) { return (s.objs || []).filter(o => o.bonus); }
  function bonusDone(s, o) {
    if (o.type === 'survivor') { const x = o.sid && getScav(s, o.sid); return !!(x && x.escaped); }
    return o.done;
  }
  function wakeBreaches(s, test) {
    s.breaches.forEach(b => {
      if (!b.active && test(b)) { b.active = true; log(s, 'An alarm wails \u2014 a new breach tears open!', 'warn'); s.fx.push({ kind: 'breach', cell: b.cell }); }
    });
  }

  /* ---------- New game ---------- */
  function expandDeck(obj) { const a = []; for (const k in obj) for (let i = 0; i < obj[k]; i++) a.push(k); return a; }

  function newGame(o) {
    const C = K();
    // o.opData: a full op object (editor-made or shared). Otherwise look up a built-in op by id.
    const op = o.opData || C.ops.find(x => x.id === o.op) || (C.legacyOps || []).find(x => x.id === o.op) || C.ops[0];
    const seed = (o.seed >>> 0) || ((Math.random() * 4294967295) >>> 0) || 1;
    const s = { v: 1, ver: C.meta.version, rng: seed, seed, opId: op.id, opName: op.name,
      round: 1, phase: 'players', players: o.players, point: 0, turn: 0, map: buildMap(op) };
    const W = s.map.w, cid = ([r, c]) => r * W + c;
    s.exit = cid(op.exit);
    s.crates = op.crates.map((c, i) => ({ cell: cid(c), idx: i, taken: false }));
    s.cratesNeeded = op.cratesNeeded == null ? op.crates.length : Math.min(op.cratesNeeded, op.crates.length);
    s.op = op;
    // Starting inside a building: that building is already open (no surge when the squad is already in it).
    const startCell = s.map.cells[cid(op.start)];
    if (startCell && startCell.t === 'room') s.map.buildings[startCell.b].opened = true;
    if (startCell && startCell.f === 'hall' && s.map.halls[startCell.hn]) s.map.halls[startCell.hn].opened = true;
    s.breaches = op.breaches.map(b => ({ cell: cid(b.cell), active: !!b.active, activateOnCrate: b.activateOnCrate, activateOnObj: b.activateOnObj, note: b.note || '' }));
    // Trains: first one pulls in at the end of round `first`; after each one leaves, every round end rolls a die.
    // One train per track.
    s.trains = s.map.tracks.map((tk, i) => {
      const t = trainCfg(op, i), rt = trainRoute(tk, t);
      return rt.none ? { track: i, none: true, here: false } :
        { track: i, here: false, first: t.first || 1, chance: t.chance || 4, came: false, leaveAfter: null, roll: null, from: rt.from, to: rt.to, riders: t.hollow !== false, blocked: false };
    });
    s.barricades = (op.barricades || []).map(b => ({ cell: cid(b), hp: 4 }));
    s.bridgeGoal = !!op.bridgeGoal;
    // Spawn points fire once. In a corridor: when a door into it first opens. In a room: when its building opens
    // (instead of that room's random draw). In the open, or anywhere already open at the start: on the board from turn one.
    s.spawns = (op.spawns || []).map(normSpawn).map(p => ({ cell: cid(p.cell), act: p.act, mix: p.mix, used: false, where: spawnWhere(s.map, cid(p.cell)) }));
    // Street crowds: small groups of Hollow scattered on the roads at random each game, so the streets feel
    // lived in. Never within 3 zones of the start, nor on the EXIT, a crate or an objective.
    if (op.crowds) {
      const keep = [cid(op.start), cid(op.exit)].concat((op.crates || []).map(cid), (op.objectives || []).map(o => cid(o.cell)));
      const st = cid(op.start), W = s.map.w;
      const far = c => Math.abs(Math.floor(c / W) - Math.floor(st / W)) + Math.abs(c % W - st % W) >= 4;
      const pool = s.map.cells.map((x, i) => i).filter(i => { const x = s.map.cells[i]; return x.t === 'street' && x.f !== 'hall' && x.f !== 'platform' && !keep.includes(i) && far(i) && !(op.breaches || []).some(b => cid(b.cell) === i); });
      const n = Math.min(pool.length, op.crowds);
      for (let k = 0; k < n; k++) {
        const c = pool.splice(Math.floor(rnd(s) * pool.length), 1)[0];
        const size = 1 + Math.floor(rnd(s) * 2) + (rnd(s) < 0.2 ? 1 : 0), mix = { shambler: size };
        if (rnd(s) < 0.18) { mix.shambler = Math.max(0, size - 1); mix.sprinter = 1; }
        if (!mix.shambler) delete mix.shambler;
        s.spawns.push({ cell: c, mix, used: false, where: 'open', crowd: true });
      }
    }
    // Extra objectives: keycards (unlock a building), stashes (bonus gear), survivors (rescue: they join the squad).
    s.objs = (op.objectives || []).map((o, i) => {
      const x = { i, type: o.type, cell: cid(o.cell), done: false, name: o.name || OBJ_NAMES[o.type] || 'objective' };
      if (o.type === 'key' && o.locks) {
        const lc = s.map.cells[cid(o.locks)];
        if (lc && lc.t === 'room') { x.locks = lc.b; s.map.buildings[lc.b].locked = i; }
      }
      if (o.type === 'stash') x.reward = (o.reward || ['shotgun']).slice();
      if (o.type === 'survivor') { x.who = o.who || 'okafor'; x.bonus = true; }
      if (o.type === 'stash') x.bonus = true;
      return x;
    });
    s.scav = o.picks.filter(p => charDef(p.id)).map(p => {
      const r = charDef(p.id);
      return { id: r.id, name: r.name, role: r.role, color: r.color, owner: p.owner, cell: cid(op.start),
        hp: C.heat.maxHp, xp: 0, hands: [r.gear[0] || null, r.gear[1] || null], pack: [null, null, null],
        perks: [r.start], used: 0, done: false, acted: false, freeUsed: {}, scavenged: false, reorg: false,
        toughUsed: false, dead: false, escaped: false, brace: null, bank: 0, pour: null, boat: null };
    });
    // Deal the starter kit on top of signature gear: shuffled, round-robin from a random scavenger.
    s.kitDealt = {};
    if (o.kit !== false && C.startingKit && s.scav.length) {
      const kit = shuffle(s, C.startingKit.slice()), n = s.scav.length, off = ri(s, n);
      kit.forEach((g, i) => {
        const sc = s.scav[(off + i) % n], k = SLOTS.find(k => !slotGet(sc, k));
        if (!k) return;
        slotSet(sc, k, g);
        (s.kitDealt[sc.id] = s.kitDealt[sc.id] || []).push(g);
      });
      // A dealt twin of a dual weapon goes straight into the other hand (two pistols = dual pistols).
      s.scav.forEach(sc => {
        const inv = inventory(sc);
        const twin = inv.find((g, i) => g && C.gear[g].dual && inv.indexOf(g) !== i);
        if (!twin) return;
        const rest = inv.filter(Boolean);
        rest.splice(rest.indexOf(twin), 1); rest.splice(rest.indexOf(twin), 1);
        sc.hands = [twin, twin];
        sc.pack = [rest[0] || null, rest[1] || null, rest[2] || null];
      });
    }
    s.hollows = []; s.nid = 1; s.racket = {};
    s.gearDeck = shuffle(s, expandDeck(C.scavengeDeck)); s.gearDiscard = [];
    s.difficulty = (C.surgeDecks && C.surgeDecks[o.difficulty]) ? o.difficulty : 'standard';
    s.surgeDeck = shuffle(s, surgeCards(s).map((_, i) => i)); s.surgeDiscard = [];
    s.queue = []; s.active = null; s.log = []; s.lastRoll = null; s.fx = []; s.bodies = [];
    s.brief = op.brief; s.tips = op.tips || []; s.kills = 0; s.loseOnAnyDeath = !!op.loseOnAnyDeath; s.result = null; s.hsteps = null;
    // Objects and hazards. Cars sit at a spot in their zone: 'C' (centre, blocks nothing) or a side N/E/S/W (blocks that edge).
    s.cars = (op.cars || []).map((c, i) => ({ id: i, cell: cid(c.cell), spot: c.spot || 'C', hp: c.sabotaged ? 1 : 4, gas: c.gas == null ? 3 : c.gas,
      alarm: c.alarm !== false && !c.sabotaged, sabotaged: !!c.sabotaged, wreck: false, gone: false, burning: false, blowAt: null }));
    s.items = (op.items || []).map((it, i) => ({ id: i, cell: cid(it.cell), item: it.item })); s.nItem = s.items.length;
    s.gas = {}; s.nTrail = 1; s.fires = {};
    s.deadRise = op.deadRise !== false;
    s.bridges = (s.map.bridges || []).map((b, i) => ({ lowered: !!(op.bridges && op.bridges[i] && op.bridges[i].lowered), progress: 0, pending: null, worked: -1 }));
    s.gens = (op.generators || []).map((g, i) => ({ id: i, cell: cid(g), fuel: 0 }));
    s.terminals = (op.terminals || []).map((t, i) => ({ id: i, cell: cid(t.cell), track: t.track, bridge: t.bridge, used: -1 }));
    s.boats = (op.boats || []).map((b, i) => ({ id: i, cell: cid(b.cell || b) }));
    s.docks = (op.docks || []).map(cid);
    s.herd = null; s.herd = newHerd(s, op);
    log(s, op.name + ' begins. ' + op.brief, 'sys');
    const dealt = Object.keys(s.kitDealt).map(id => getScav(s, id).name + ': ' + s.kitDealt[id].map(g => C.gear[g].name).join(' + ')).join('; ');
    if (dealt) log(s, 'Starter kit dealt \u2014 ' + dealt + '.', 'loot');
    // Spawn points in the open, or in a corridor/building the squad starts in: their Hollow are already here.
    const early = s.spawns.filter(p => p.where === 'open' || (p.where === 'hall' && s.map.halls[s.map.cells[p.cell].hn] && s.map.halls[s.map.cells[p.cell].hn].opened) ||
      (p.where === 'room' && s.map.buildings[s.map.cells[p.cell].b].opened));
    if (early.length) {
      log(s, 'The Hollow are already here.', 'warn');
      early.forEach(p => fireSpawn(s, p, false));
      s.fx = [];
    }
    log(s, roundMsg(s), 'round');
    return s;
  }

  /* ---------- Heat, wounds ---------- */
  function gainHeat(s, sc, n) {
    const C = K(), before = tierOf(sc.xp), teamBefore = teamTier(s);
    sc.xp += n;
    const after = tierOf(sc.xp);
    for (let t = before + 1; t <= after; t++) {
      const r = charDef(sc.id);
      const tier = C.heat.tiers[t];
      if (t === 1) {
        sc.perks.push(r.t2);
        log(s, sc.name + ' heats up to ' + tier.label + ' (' + tier.id + '): gains ' + C.perks[r.t2].name + '.', 'heat');
      } else {
        const opts = (t === 2 ? r.t3 : r.t4).filter(p => !has(sc, p) || p === 'extraAction');
        log(s, sc.name + ' heats up to ' + tier.label + ' (' + tier.id + ') \u2014 choose a perk.', 'heat');
        if (opts.length) s.queue.push({ kind: 'perk', sid: sc.id, tier: t, options: opts });
      }
      if (t > teamBefore) log(s,'The surges grow stronger: Heat ' + tier.id + '.', 'warn');
    }
  }

  function wound(s, sc, fromHollow, opts) {
    opts = opts || {};
    if (sc.dead) return;
    if (fromHollow && has(sc, 'tough') && !sc.toughUsed) {
      sc.toughUsed = true;
      log(s, sc.name + ' shrugs off a hit (Tough).');
      return;
    }
    sc.hp--;
    s.fx.push({ kind: 'wound', sid: sc.id, cell: sc.cell });
    if (sc.hp <= 0) {
      sc.dead = true;
      // The body stays where they fell, carrying everything they had. Teammates can search it. Unless it's put
      // down, it rises as a Fallen at the end of the next round. Fire burns the body (the gear survives);
      // the herd swallows body and gear, and the Fallen rides at its tail.
      const items = inventory(sc).filter(Boolean), r = charDef(sc.id);
      sc.hands = [null, null]; sc.pack = [null, null, null]; sc.brace = null; sc.pour = null;
      const left = living(s).length, tail = left && !s.loseOnAnyDeath ? ' ' + left + ' scavenger' + (left > 1 ? 's' : '') + ' left.' : '';
      if (opts.herd && s.herd && s.herd.state === 'moving') {
        s.herd.riders.push({ sid: sc.id, name: sc.name, items, trace: r && K().fallenTraces[r.start] ? r.start : null });
        s.herd.hp++;
        log(s, sc.name + ' is swallowed by the herd.' + tail, 'death');
      } else if (opts.fire) {
        (s.bodies = s.bodies || []).push({ sid: sc.id, name: sc.name, cell: sc.cell, items, downed: true, burned: true });
        log(s, sc.name + ' burns.' + (items.length ? ' Their gear survives the fire.' : '') + tail, 'death');
      } else {
        (s.bodies = s.bodies || []).push({ sid: sc.id, name: sc.name, cell: sc.cell, items, died: s.round, downed: !s.deadRise });
        log(s, sc.name + ' is dragged down by the Hollow.' + (items.length ? ' Their gear lies with the body.' : '') + (s.deadRise ? ' Put the body down, or they rise at the end of next round.' : '') + tail, 'death');
      }
      if (s.active === sc.id) s.active = null;
      if (s.loseOnAnyDeath) lose(s, sc.name + ' died. The op has failed.');
      else if (!living(s).length) { if (s.scav.some(x => x.escaped)) finishOp(s); else lose(s, 'Every scavenger has fallen.'); }
    } else {
      log(s, sc.name + ' is wounded (' + sc.hp + ' left).', 'hurt');
    }
  }
  function lose(s, why) { if (s.phase === 'won' || s.phase === 'lost') return; s.phase = 'lost'; s.result = why; log(s, why, 'death'); }

  function pickVictim(s, list) {
    let best = null;
    list.forEach(x => { if (!best || x.hp > best.hp) best = x; });
    return best;
  }

  /* ---------- Spawning ---------- */
  /* Old saves without a difficulty keep the deck they were dealt (the original 'hard' list). */
  function surgeCards(s) { const C = K(); return (C.surgeDecks && s.difficulty && C.surgeDecks[s.difficulty]) ? C.surgeDecks[s.difficulty].cards : C.surgeDeck; }

  function drawSurge(s) {
    if (!s.surgeDeck.length) { s.surgeDeck = shuffle(s, s.surgeDiscard); s.surgeDiscard = []; log(s, 'The surge deck is reshuffled.'); }
    const i = s.surgeDeck.pop(); s.surgeDiscard.push(i);
    return surgeCards(s)[i];
  }

  function spawn(s, type, n, cell, force) {
    const H = K().hollows[type];
    const onBoard = s.hollows.filter(h => h.type === type).length;
    const room = Math.max(0, H.limit - onBoard);
    const k = force ? n : Math.min(n, room);  // force: a designer's exact spawn ignores the figure limit
    for (let i = 0; i < k; i++) s.hollows.push({ id: s.nid++, type, cell, hp: hollowMaxHp(type) });
    if (k) s.fx.push({ kind: 'spawn', cell });
    if (k) log(s, k + ' ' + H.name + (k > 1 ? 's' : '') + ' emerge' + (k > 1 ? '' : 's') + '.', 'spawn');
    // Out of figures: in the Hollow phase they frenzy instead. During the squad's turn (a building opening,
    // an ambush) the extras just don't come, so the Hollow never act in the middle of a player's turn.
    if (n > k && s.phase === 'players') log(s, 'No ' + H.name + 's left to place.', 'warn');
    else if (n > k) { log(s, 'No ' + H.name + 's left to place \u2014 they frenzy instead!', 'warn'); frenzy(s, type); }
  }

  function frenzy(s, type) {
    const H = K().hollows[type];
    log(s, 'Frenzy! Every ' + H.name + ' acts again.', 'warn');
    for (let a = 0; a < H.acts; a++) s.hollows.filter(h => h.type === type).forEach(h => hollowAct(s, h));
  }

  function resolveSurge(s, cell, building) {
    const card = drawSurge(s), tier = teamTier(s);
    if (card.spawn) {
      const n = card.n[tier];
      if (card.spawn === 'behemoth' && n > 0 && s.hollows.some(h => h.type === 'behemoth')) {
        if (!building) frenzy(s, 'behemoth');
        return;
      }
      if (n > 0) spawn(s, card.spawn, n, cell); else if (!building) log(s, 'The breach stirs, but nothing comes.');
    } else if (card.frenzy) {
      if (building) return;
      if (tier === 0) log(s, 'A frenzy card \u2014 but the Heat is still Cold. Nothing happens.');
      else frenzy(s, card.frenzy);
    } else if (!building) log(s, 'Quiet. Nothing comes through.');
  }

  /* ---------- Hollow AI ---------- */
  function chooseTarget(s, h) {
    const dist = bfs(s, h.cell);
    // On a train: anyone aboard the same train comes first, wherever they are in it.
    if (s.map.cells[h.cell].t === 'rail') {
      const tk = tkOf(s, h.cell);
      const aboard = living(s).map(x => x.cell).filter(c => s.map.cells[c].t === 'rail' && tkOf(s, c) === tk && dist[c] < Infinity);
      if (aboard.length) { const m = Math.min(...aboard.map(c => dist[c])), near = aboard.filter(c => dist[c] === m); return near[ri(s, near.length)]; }
    }
    const cells = new Set(living(s).map(x => x.cell));
    let pool = [...cells].filter(c => los(s, h.cell, c) >= 0 && dist[c] < Infinity);
    if (!pool.length) {
      pool = [];
      for (const c in s.racket) if (s.racket[c] > 0) pool.push(+c);
      cells.forEach(c => pool.push(c));
      pool = [...new Set(pool)].filter(c => dist[c] < Infinity);
    }
    if (!pool.length) return null;
    let best = [], bn = -1, bd = Infinity;
    pool.forEach(c => {
      const n = noise(s, c), d = dist[c];
      if (n > bn || (n === bn && d < bd)) { best = [c]; bn = n; bd = d; }
      else if (n === bn && d === bd) best.push(c);
    });
    return best[ri(s, best.length)];
  }

  function hollowAct(s, h) {
    if (s.phase === 'lost') return;
    if (!s.hollows.includes(h)) return;
    // caught up in the herd: stuck in the crush, no actions until it has gone past
    if (h.type !== 'fallen' && s.herd && s.herd.state === 'moving' && herdZones(s).includes(h.cell)) return;
    if (h.type === 'fallen') { fallenAct(s, h); hollowBurn(s, h); return; }
    const here = scavIn(s, h.cell).filter(x => x.boat == null);
    if (here.length) {
      const v = pickVictim(s, here);
      log(s, 'A ' + K().hollows[h.type].name + ' attacks ' + v.name + '.', 'hurt');
      wound(s, v, true);
      return;
    }
    let t = chooseTarget(s, h);
    if (t === h.cell) return;
    if (t != null) {
      const onTrain = s.map.cells[h.cell].t === 'rail', tk = onTrain && tkOf(s, h.cell);
      const toTrain = onTrain && s.map.cells[t].t === 'rail' && tkOf(s, t) === tk;
      let opts;
      if (onTrain && !toTrain) {
        // Riding a train with nobody aboard to go for: get off by the nearest door and walk the platform,
        // rather than shuffling down the carriages (a step along the train counts double).
        const cost = trainCost(s, t), c0 = cost[h.cell];
        opts = c0 < Infinity ? openNeighbors(s, h.cell).filter(n => cost[n] + stepCost(s, h.cell, n) === c0) : [];
      } else {
        const dist = bfs(s, t);
        opts = openNeighbors(s, h.cell).filter(n => dist[n] === dist[h.cell] - 1);
      }
      if (opts.length) { h.cell = opts[ri(s, opts.length)]; hollowBurn(s, h); return; }
    }
    // No open way to anyone: batter at a barricade in the way.
    if (!(s.barricades || []).length && !(s.cars || []).some(c => !c.gone && c.spot !== 'C')) return;
    const thru = bfsThru(s, h.cell), tgt = t != null && thru[t] < Infinity ? t
      : living(s).map(x => x.cell).concat(Object.keys(s.racket).filter(c => s.racket[c] > 0).map(Number)).filter(c => thru[c] < Infinity).sort((a, b) => thru[a] - thru[b])[0];
    if (tgt == null) return;
    const back = bfsThru(s, tgt);
    const step = neighbors(s, h.cell).filter(n => edgePass(s, h.cell, n) && walkable(s, n) && !carEdge(s, h.cell, n) && back[n] === back[h.cell] - 1);
    const bar = step.map(n => barrAt(s, n)).find(Boolean);
    if (bar) {
      const dmg = { brute: 2, behemoth: 4 }[h.type] || 1;
      bar.hp -= dmg;
      if (bar.hp <= 0) { s.barricades = s.barricades.filter(b => b !== bar); log(s, 'A ' + K().hollows[h.type].name + ' smashes through a barricade!', 'warn'); s.fx.push({ kind: 'breach', cell: bar.cell }); }
      else log(s, 'A ' + K().hollows[h.type].name + ' batters a barricade (' + bar.hp + ' of 4 left).', 'warn');
    } else if (step.length) { h.cell = step[ri(s, step.length)]; hollowBurn(s, h); }
    else {
      // a car (or wreck) parked across the way: batter it like a barricade
      const car = neighbors(s, h.cell).filter(n => edgePass(s, h.cell, n) && back[n] === back[h.cell] - 1).map(n => carEdge(s, h.cell, n)).find(Boolean);
      if (car) { log(s, 'A ' + K().hollows[h.type].name + ' batters a ' + (car.wreck ? 'wreck' : 'car') + '.', 'warn'); carHit(s, car, { brute: 2, behemoth: 4 }[h.type] || 1, {}); }
    }
  }
  // A Hollow that walks into a burning zone dies in it.
  function hollowBurn(s, h) {
    if (s.fires && s.fires[h.cell] && s.hollows.includes(h)) { log(s, 'A ' + K().hollows[h.type].name + ' stumbles into the flames.', 'kill'); killHollows(s, [h], null); }
  }
  /* A sealed corridor wakes when its first door opens: every spawn point placed in it (op.spawns) draws a
     surge. A corridor without spawn points stays quiet. */
  function wakeHall(s, door) {
    const hn = s.map.cells[door].hn, net = s.map.halls && s.map.halls[hn];
    if (!net || net.opened) return;
    net.opened = true;
    const spots = (s.spawns || []).filter(p => !p.used && s.map.cells[p.cell].hn === hn);
    if (!spots.length) return;
    log(s, 'The corridor beyond is not empty \u2014 Hollow stir in the halls.', 'warn');
    spots.forEach(p => fireSpawn(s, p, true));
  }
  /* A spawn point goes off: its exact mix, or a surge card. It always holds at least one Hollow.
     reveal: a door just opened on it, so an ambush gets one activation straight away (a Sprinter's is two). */
  function fireSpawn(s, p, reveal) {
    if (p.used) return;
    p.used = true; s.fx.push({ kind: 'breach', cell: p.cell });
    const before = new Set(s.hollows.map(h => h.id));
    if (p.mix) HTYPES.forEach(t => { if (p.mix[t] > 0) spawn(s, t, p.mix[t], p.cell, true); });
    else resolveSurge(s, p.cell, true);
    if (!s.hollows.some(h => !before.has(h.id))) spawn(s, 'shambler', 1, p.cell, true);
    if (!reveal || !p.act) return;
    const fresh = s.hollows.filter(h => !before.has(h.id));
    if (fresh.length) log(s, 'They\u2019re right there \u2014 the Hollow at the door lunge before anyone can react!', 'warn');
    fresh.forEach(h => { hollowAct(s, h); if (h.type === 'sprinter') hollowAct(s, h); });
  }
  // Walking cost toward a target where a step from one train zone to another costs 2 (see hollowAct).
  const stepCost = (s, a, b) => (s.map.cells[a].t === 'rail' && s.map.cells[b].t === 'rail' ? 2 : 1);
  function trainCost(s, from) {
    const cost = new Array(s.map.cells.length).fill(Infinity), done = new Array(s.map.cells.length).fill(false);
    cost[from] = 0;
    const q = [from];
    while (q.length) {
      let bi = 0; for (let i = 1; i < q.length; i++) if (cost[q[i]] < cost[q[bi]]) bi = i;
      const x = q.splice(bi, 1)[0];
      if (done[x]) continue; done[x] = true;
      for (const n of openNeighbors(s, x)) { const c = cost[x] + stepCost(s, x, n); if (c < cost[n]) { cost[n] = c; q.push(n); } }
    }
    return cost;
  }
  // Distances as if barricades weren't there (they still stop at walls and closed doors).
  function bfsThru(s, from) {
    const dist = new Array(s.map.cells.length).fill(Infinity);
    dist[from] = 0;
    const q = [from];
    while (q.length) { const x = q.shift(); for (const n of neighbors(s, x)) if (dist[n] === Infinity && edgePass(s, x, n) && walkable(s, n)) { dist[n] = dist[x] + 1; q.push(n); } }
    return dist;
  }

  function hollowStep(s) {
    if (!s.trains) migrate(s);
    s.fx = [];
    if (s.phase !== 'hollows') return null;
    if (!s.hsteps) {
      herdArrive(s);
      (s.gens || []).forEach(g => { if (g.fuel > 0) s.racket[g.cell] = (s.racket[g.cell] || 0) + 1; });
      s.hsteps = ['act', 'sprint'];
      if (s.herd && s.herd.state === 'moving') {
        Object.assign(s.herd, { moved: 0, battered: false, burnt: {}, stalled: false });
        for (let i = 0; i < s.herd.speed; i++) s.hsteps.push('herd');
        s.hsteps.push('herdend');
      }
      s.breaches.forEach((b, i) => { if (b.active && (s.map.cells[b.cell].t !== 'rail' || trainHere(s, b.cell))) s.hsteps.push('spawn:' + i); });
      if ((s.cars || []).some(c => c.burning && !c.gone && c.blowAt <= s.round)) s.hsteps.push('blow');
      s.hsteps.push('end');
      s.scav.forEach(x => { x.toughUsed = false; });
      log(s, 'The Hollow move.', 'round');
    }
    const step = s.hsteps.shift();
    if (step === 'act') s.hollows.slice().forEach(h => hollowAct(s, h));
    else if (step === 'sprint') s.hollows.filter(h => h.type === 'sprinter' || h.trace === 'sprint').forEach(h => hollowAct(s, h));
    else if (step === 'herd') herdStep(s);
    else if (step === 'herdend') herdEnd(s);
    else if (step === 'blow') (s.cars || []).filter(c => c.burning && !c.gone && c.blowAt <= s.round).forEach(c => explodeCar(s, c, {}));
    else if (step.startsWith('spawn:')) {
      const b = s.breaches[+step.split(':')[1]];
      s.fx.push({ kind: 'breach', cell: b.cell });
      resolveSurge(s, b.cell, false);
    } else if (step === 'end') endRound(s);
    cleanBraces(s);
    if (s.phase === 'lost') s.hsteps = null;
    return step;
  }

  /* ---------- Trains ---------- */
  function trainTick(s) { (s.trains || []).forEach(t => tickTrain(s, t)); }
  function tickTrain(s, t) {
    const r = s.round, tk = s.map.tracks[t.track] || { cars: s.map.cars }, onRail = c => s.map.cells[c].t === 'rail' && tkOf(s, c) === t.track;
    if (!t || t.none) return;
    const E4 = { N: 'north', S: 'south', E: 'east', W: 'west' }, many = (s.trains || []).filter(x => !x.none).length > 1;
    const A = many ? 'The ' + tk.name + ' train' : 'The train', a = many ? 'A train on the ' + tk.name : 'A train';
    if (t.here) {
      if (r < t.leaveAfter) { log(s, A + ' waits at the platform one more round, doors open.'); return; }
      const aboard = living(s).filter(x => onRail(x.cell));
      if (aboard.length) { t.leaveAfter = r + 1; log(s, A + ' can\u2019t leave: ' + aboard.map(x => x.name).join(', ') + (aboard.length > 1 ? ' are' : ' is') + ' aboard. It waits another round.', 'warn'); return; }
      const gone = s.hollows.filter(h => onRail(h.cell)).length;
      s.hollows = s.hollows.filter(h => !onRail(h.cell));
      t.here = false; t.roll = null;
      log(s, (many ? A + '\u2019s doors close and it' : 'Doors close and the train') + ' pulls out ' + (t.to === t.from ? 'the way it came' : 'to the ' + E4[t.to]) + (gone ? ', taking ' + gone + ' Hollow with it.' : '.') + ' Anything still aboard goes with it.', 'warn');
      return;
    }
    // A barricade on the track: no train can get in until it's burned.
    // A train that was due waits down the line and comes in at the next round end after the track is clear.
    const blocked = (s.barricades || []).some(b => onRail(b.cell)), due = !t.came && r >= t.first;
    if (blocked) {
      if ((due || t.came) && !t.blocked) { log(s, 'A train horn sounds down the ' + (many ? tk.name : 'line') + ', but the barricade on the track stops it. Burn the barricade to let a train in.', 'warn'); t.blocked = true; }
      return;
    }
    let comes = false;
    if (t.blocked) { t.blocked = false; comes = true; }
    else if (t.called) { comes = true; t.called = false; }
    else if (!t.came) comes = due;
    else { const d = d6(s); t.roll = d; comes = d >= t.chance; log(s, (many ? tk.name.replace(/^./, c => c.toUpperCase()) + ' train' : 'Train') + ' check: rolled ' + d + (comes ? ' \u2014 a train is coming in.' : ' \u2014 no train yet (needs ' + t.chance + '+).')); }
    if (!comes) return;
    t.here = true; t.came = true; t.leaveAfter = r + 2;
    log(s, a + ' pulls in from the ' + E4[t.from] + '. The doors slide open' + (t.riders ? ' \u2014 and the Hollow pour out.' : '.'), 'warn');
    if (t.riders) tk.cars.forEach(car => { const z = car[Math.floor(car.length / 2)]; resolveSurge(s, z, true); });
  }

  /* Old saves: one train in s.train, one track in the map. Bring them up to the several-track shape. */
  function migrate(s) {
    if (!s || !s.map) return s;
    const m = s.map;
    if (!m.tracks) {
      m.tracks = m.rail && m.rail.length ? [{ cells: m.rail.slice(), dir: m.railDir === 'v' ? 'v' : 'h', cars: m.cars || [], doors: m.trainDoors || {}, ends: m.railEnds || [], full: true }] : [];
      m.crossings = [];
      (m.rail || []).forEach(i => { m.cells[i].tk = 0; });
    }
    if (!s.trains) { s.trains = s.train ? [Object.assign({ track: 0 }, s.train)] : []; delete s.train; }
    return s;
  }

  function endRound(s) {
    s.hsteps = null;
    trainTick(s);
    bridgeTick(s);
    // Bodies nobody put down rise as Fallen at the end of the round after the death.
    if (s.deadRise) (s.bodies || []).filter(b => !b.downed && !b.burned && b.died != null && s.round >= b.died + 1).forEach(b => riseFallen(s, b));
    // A medic's Fallen patches up a wounded Hollow in its zone.
    s.hollows.filter(h => h.trace === 'medic').forEach(m => { const w = s.hollows.find(h => h !== m && h.cell === m.cell && hollowHp(h) < hollowMaxHp(h.type)); if (w) w.hp = hollowHp(w) + 1; });
    s.hollows.forEach(h => { h.toughUsed = false; });
    Object.keys(s.fires || {}).forEach(c => { if (s.fires[c] <= s.round) delete s.fires[c]; });
    (s.gens || []).forEach(g => { if (g.fuel > 0) { g.fuel--; if (!g.fuel) log(s, 'The generator sputters and dies.', 'warn'); } });
    // Regenerating Hollow (content flag) shrug off their wounds between rounds.
    const healed = s.hollows.filter(h => K().hollows[h.type].regen && hollowHp(h) < hollowMaxHp(h.type));
    healed.forEach(h => { h.hp = hollowMaxHp(h.type); });
    if (healed.length) log(s, healed.length === 1 ? 'The wounded ' + K().hollows[healed[0].type].name + ' heals back to full.' : healed.length + ' wounded Hollow heal back to full.', 'warn');
    s.racket = {};
    s.round++;
    s.point = (s.point + 1) % s.players.length;
    s.turn = 0;
    s.scav.forEach(x => { x.used = 0; x.done = !!x.escaped; x.acted = false; x.freeUsed = {}; x.scavenged = false; x.reorg = false; x.bank = 0; });
    s.active = null;
    s.phase = 'players';
    log(s, roundMsg(s), 'round');
    if (s.herd && s.herd.state === 'due' && s.round === s.herd.due - 2) log(s, 'A herd is coming! It reaches the map in 2 rounds. Get off the roads or get ready.', 'warn');
    skipEmptyPlayers(s);
  }

  function roundMsg(s) { return 'Round ' + s.round + (s.players.length > 1 ? ' \u2014 ' + s.players[currentPlayer(s)].name + ' has the Point.' : '.'); }

  /* ---------- Turn flow ---------- */
  function playerDone(s, p) { return s.scav.every(x => x.owner !== p || x.dead || x.escaped || x.done); }
  function skipEmptyPlayers(s) {
    while (s.phase === 'players' && s.turn < s.players.length && playerDone(s, currentPlayer(s))) s.turn++;
    if (s.phase === 'players' && s.turn >= s.players.length) endPlayerPhase(s);
  }
  function endPlayerPhase(s) {
    s.active = null;
    if (!living(s).length && s.scav.some(x => x.escaped)) return finishOp(s);
    s.phase = 'hollows';
  }

  /* The op ends in a win once nobody is left on the board and at least one scavenger escaped. */
  function finishOp(s) {
    if (s.phase === 'won' || s.phase === 'lost') return;
    const out = s.scav.filter(x => x.escaped), lost = s.scav.filter(x => x.dead);
    const share = out.length / s.scav.length, G = K().grades;
    let gi = G.findIndex(x => share >= x.min); if (gi < 0) gi = G.length - 1;
    // Bonus objectives: finish them all and the grade goes up one step.
    const bonus = bonusObjs(s), got = bonus.filter(o => bonusDone(s, o));
    if (bonus.length && got.length === bonus.length && gi > 0) gi--;
    const g = G[gi];
    s.phase = 'won'; s.grade = g.id; s.active = null;
    s.bonus = bonus.length ? { got: got.length, of: bonus.length } : null;
    s.result = (lost.length ? out.length + ' of ' + s.scav.length + ' got out with the supplies. ' + lost.map(x => x.name).join(', ') + ' didn\u2019t make it.'
      : 'Everyone got out with the supplies.') +
      (bonus.length ? ' Bonus objectives: ' + got.length + ' of ' + bonus.length + (got.length === bonus.length ? ' (grade raised one step).' : '.') : '');
    log(s, 'Op complete \u2014 grade ' + g.id + '. ' + s.result, 'win');
  }

  /* ---------- Action helpers (also used by the UI to show options) ---------- */
  function canControl(s, sc) {
    return s.phase === 'players' && !s.queue.length && sc && !sc.dead && !sc.escaped && !sc.done &&
      sc.owner === currentPlayer(s);  // any of your scavengers, in any order: switching between them is free
  }

  function cost(sc, base, freeKey) {
    return freeKey && has(sc, freeKey) && !sc.freeUsed[freeKey] ? { n: base - 1, free: freeKey } : { n: base, free: null };
  }
  function spend(s, sc, c, isReorg) {
    if (actionsLeft(sc) < c.n) return false;
    sc.used += c.n;
    if (c.free) sc.freeUsed[c.free] = true;
    sc.acted = true;
    // the free-swap window after reorganizing closes once you do something else, including acting with someone else
    if (s.active != null && s.active !== sc.id) { const p = getScav(s, s.active); if (p) p.reorg = false; }
    s.active = sc.id;   // the one that acted last; several can be mid-activation at once
    if (!isReorg) sc.reorg = false;
    return true;
  }

  function moveTargets(s, sc) {
    const out = [];
    if (sc.boat != null) return out;
    const slip = has(sc, 'slippery'), extra = slip ? 0 : hollowsIn(s, sc.cell).length, hz = herdZones(s);
    // Wading into, through or out of the herd costs 2 actions (Slippery: 1).
    const base = n => (hz.includes(sc.cell) || hz.includes(n) ? (slip ? 1 : 2) + extra : 1 + extra);
    openNeighbors(s, sc.cell).forEach(n => {
      const c = cost(sc, base(n), 'freeMove');
      out.push({ cell: n, cost: c.n, fire: !!(s.fires && s.fires[n]) });
      if (has(sc, 'sprint') && !hollowsIn(s, n).length && !hz.includes(n) && !hz.includes(sc.cell) && !(s.fires && s.fires[n]))
        openNeighbors(s, n).forEach(m => { if (m !== sc.cell && !out.some(o => o.cell === m) && !hz.includes(m)) out.push({ cell: m, cost: c.n, via: n, fire: !!(s.fires && s.fires[m]) }); });
    });
    return out.filter(o => o.cost <= actionsLeft(sc));
  }

  function doorTool(sc) {
    if (has(sc, 'locksmith')) return { name: 'Locksmith', loud: false };
    const ws = sc.hands.filter(Boolean).map(gear).filter(w => w.door);
    if (!ws.length) return null;
    const q = ws.find(w => w.door === 'quiet');
    return q ? { name: q.name, loud: false } : { name: ws[0].name, loud: true };
  }

  function doorTargets(s, sc) {
    if (actionsLeft(sc) < 1) return [];
    const tool = !!doorTool(sc);
    return neighbors(s, sc.cell).map(n => ek(sc.cell, n)).filter(k => s.map.doors[k] && !s.map.doors[k].open && (doorLocked(s, k) ? !!carriesKeyFor(s, sc, k) : tool));
  }
  function lockedDoorsNear(s, sc) {
    return neighbors(s, sc.cell).map(n => ek(sc.cell, n)).filter(k => s.map.doors[k] && !s.map.doors[k].open && doorLocked(s, k) && !carriesKeyFor(s, sc, k));
  }

  function rangedTargets(s, sc, hand) {
    const wid = sc.hands[hand], w = wid && gear(wid);
    if (!w || w.kind !== 'ranged') return [];
    if (cost(sc, 1, 'freeRanged').n > actionsLeft(sc)) return [];
    const out = [];
    s.map.cells.forEach((_, c) => {
      const d = los(s, sc.cell, c);
      if (d < w.range[0] || d > w.range[1] || d < 0) return;
      if (w.fire) { if (burnable(s, c)) out.push(c); return; }
      if (!w.lure && !hollowsIn(s, c).length) return;
      out.push(c);
    });
    if (w.fire) (s.barricades || []).forEach(b => { const d = fireReach(s, sc.cell, b.cell); if (d >= w.range[0] && d <= w.range[1] && d >= 0 && !out.includes(b.cell)) out.push(b.cell); });
    return out;
  }

  // Worth throwing fire at: Hollow, a car with gas, gas, a gas can, the herd, a barricade.
  const burnable = (s, c) => hollowsIn(s, c).length || carAt(s, c).some(x => !x.wreck && x.gas > 0) || (s.gas && s.gas[c] != null) ||
    (s.items || []).some(it => it.cell === c && canGas(it.item) > 0) || herdZones(s).includes(c) || !!barrAt(s, c);
  // Shooting objects: cars, dropped gas cans with gas, gas trails. Any gun, in range and sight; your own zone too.
  function objTargets(s, sc, hand) {
    const wid = sc.hands[hand], w = wid && gear(wid);
    if (!w || w.kind !== 'ranged' || w.fire || w.lure) return [];
    if (cost(sc, 1, 'freeRanged').n > actionsLeft(sc)) return [];
    const ok = c => { const d = los(s, sc.cell, c); return d >= 0 && d >= w.range[0] && d <= w.range[1]; };
    const out = [];
    (s.cars || []).forEach(c => { if (!c.gone && !c.wreck && !c.burning && ok(c.cell)) out.push({ kind: 'car', id: c.id, cell: c.cell }); });
    (s.items || []).forEach(it => { if (canGas(it.item) > 0 && ok(it.cell)) out.push({ kind: 'can', id: it.id, cell: it.cell }); });
    Object.keys(s.gas || {}).map(Number).forEach(c => { if (ok(c)) out.push({ kind: 'gas', cell: c }); });
    return out;
  }
  function rollShot(s, sc, hand) {
    const wid = sc.hands[hand], w = gear(wid), dual = w.dual && sc.hands[0] === wid && sc.hands[1] === wid;
    const dice = (w.dice + perkCount(sc, 'rangedDie')) * (dual ? 2 : 1), need = Math.max(2, w.acc - (has(sc, 'steadyAim') ? 1 : 0));
    let rolls = []; for (let i = 0; i < dice; i++) rolls.push(d6(s));
    let first = null;
    if (has(sc, 'lucky') && rolls.some(r => r < need)) { first = rolls.slice(); rolls = rolls.map(r => (r < need ? d6(s) : r)); }
    const hits = rolls.filter(r => r >= need).length;
    return { weapon: w.name + (dual ? ' \u00d72' : ''), dual, dice, baseDice: w.dice, rolls, first, need, baseNeed: w.acc, dmg: w.dmg, baseDmg: w.dmg, hits, misses: dice - hits };
  }

  // How far a Molotov thrown at a barricade travels: a straight clear line, and it can be lobbed over the track's edge.
  function fireReach(s, a, b) {
    if (a === b) return 0;
    const w = s.map.w, ar = Math.floor(a / w), ac = a % w, br = Math.floor(b / w), bc = b % w;
    if (ar !== br && ac !== bc) return -1;
    const step = Math.sign(br - ar) * w + Math.sign(bc - ac);
    let cur = a, d = 0;
    while (cur !== b) {
      const nx = cur + step;
      if (!(edgePass(s, cur, nx) || (nx === b && railFence(s, cur, nx)))) return -1;
      if (cur !== a && barrAt(s, cur)) return -1;
      cur = nx; d++;
    }
    return d;
  }

  /* Loot: each building kind has its own weighted table (C.loot). Draws use the state's RNG. */
  function lootTable(kind) { const C = K(); return C.loot[kind] || C.loot.house; }
  function drawLoot(s, items) {
    const keys = Object.keys(items), tot = keys.reduce((n, k) => n + items[k], 0);
    let x = rnd(s) * tot;
    for (const k of keys) { x -= items[k]; if (x < 0) return k; }
    return keys[keys.length - 1];
  }

  function options(s, sc) {
    if (!canControl(s, sc)) return null;
    const left = actionsLeft(sc);
    const H = hollowsIn(s, sc.cell).length;
    const cell = s.map.cells[sc.cell];
    const crate = s.crates.find(c => !c.taken && c.cell === sc.cell);
    const hurt = scavIn(s, sc.cell).filter(x => x.hp < K().heat.maxHp);
    return {
      left,
      moves: moveTargets(s, sc),
      doors: doorTargets(s, sc),
      melee: [0, 1].filter(h => { const w = sc.hands[h] && gear(sc.hands[h]); return w && w.kind === 'melee' && H && cost(sc, 1, 'freeMelee').n <= left; }),
      ranged: [0, 1].filter(h => rangedTargets(s, sc, h).length),
      scavenge: cell.t === 'room' && !cell.looted && !H && !sc.scavenged && cost(sc, 1, 'freeScavenge').n <= left,
      scavengeWhy: cell.t !== 'room' ? 'Only inside buildings' : cell.looted ? 'This room is picked clean' : H ? 'Hollows in your zone' : sc.scavenged ? 'Once per turn' : left < 1 ? 'No actions left' : '',
      lootTag: cell.t === 'room' ? lootTable(s.map.buildings[cell.b].kind).tag : '',
      crate: !!crate && left >= 1,
      objective: objAt(s, sc.cell) && left >= 1 ? objAt(s, sc.cell) : null,
      locked: lockedDoorsNear(s, sc).map(k => { const c = k.split('-').map(Number).find(c => s.map.cells[c].t === 'room' && s.map.buildings[s.map.cells[c].b].locked != null); const b = s.map.buildings[s.map.cells[c].b]; return { door: k, building: b.name, key: s.objs[b.locked] }; }),
      racket: left >= 1,
      heal: has(sc, 'medic') && left >= 1 ? hurt.map(x => x.id) : [],
      bandage: left >= 1 && inventory(sc).includes('bandage') ? hurt.map(x => x.id) : [],
      medkit: left >= 1 && inventory(sc).includes('medkit') ? hurt.map(x => x.id) : [],
      give: scavIn(s, sc.cell).filter(x => x.id !== sc.id).map(x => x.id),
      bodies: (s.bodies || []).filter(b => b.cell === sc.cell && b.items.length).map(b => ({ sid: b.sid, name: b.name, n: b.items.length })),
      lootOk: !H && left >= 1,
      lootWhy: H ? 'Clear the Hollow out of this zone first' : left < 1 ? 'No actions left' : '',
      reorgCost: sc.reorg ? 0 : 1,
      obj: objOptions(s, sc, left, H),
      hollowsHere: H,
      escape: sc.cell === s.exit && exitOpen(s) && !H,
      escapeWhy: sc.cell !== s.exit ? '' : !cratesDone(s) ? 'Take all ' + s.cratesNeeded + ' crates first' : !bridgeGoalDone(s) ? 'Lower the bridge first' : H ? 'Clear the Hollow off the EXIT first' : ''
    };
  }

  // Everything the new objects let this scavenger do right now, for the action bar.
  function objOptions(s, sc, left, H) {
    const here = carAt(s, sc.cell).filter(c => !c.wreck && !c.burning), inv = inventory(sc);
    const cans = SLOTS.filter(k => isCan(slotGet(sc, k)));
    const o = {
      shoot: [0, 1].map(h => ({ hand: h, targets: objTargets(s, sc, h) })).filter(x => x.targets.length),
      cars: here.map(c => ({ id: c.id, spot: c.spot, gas: c.gas, hp: c.hp, alarm: c.alarm, sabotaged: c.sabotaged,
        sides: braceSides(c), braced: !!(sc.brace && sc.brace.car === c.id) })),
      brace: sc.brace ? { car: sc.brace.car, side: sc.brace.side } : null,
      push: null,
      sabotageCost: has(sc, 'locksmith') ? 1 : 2,
      melee: [0, 1].filter(h => { const w = sc.hands[h] && gear(sc.hands[h]); return w && w.kind === 'melee'; }),
      cans: cans.map(k => ({ slot: k, gas: canGas(slotGet(sc, k)), hand: k[0] === 'h' })),
      pouring: sc.pour ? sc.pour.left : 0,
      items: (s.items || []).filter(it => it.cell === sc.cell).map(it => ({ id: it.id, item: it.item })),
      bodiesUp: (s.bodies || []).filter(b => b.cell === sc.cell && !b.downed).map(b => ({ sid: b.sid, name: b.name })),
      pick: has(sc, 'locksmith') ? lockedDoorsNear(s, sc) : [],
      terminals: (s.terminals || []).filter(t => t.cell === sc.cell).map(t => {
        const n = has(sc, 'locksmith') ? 1 : 2, used = t.used === s.round;
        if (t.bridge != null) { const br = s.bridges[t.bridge] || {}; return { id: t.id, bridge: true, cost: n, used, power: powered(s), lowered: !!br.lowered, pending: br.pending, progress: br.progress || 0 }; }
        const tr = (s.trains || []).find(x => x.track === t.track) || { none: true };
        return { id: t.id, track: t.track, cost: n, used, none: !!tr.none, here: !!tr.here, called: !!tr.called };
      }),
      gens: (s.gens || []).filter(g => g.cell === sc.cell).map(g => ({ id: g.id, fuel: g.fuel })),
      boats: (s.boats || []).filter(b => sc.boat == null && neighbors(s, sc.cell).includes(b.cell) && (s.docks || []).includes(sc.cell)).map(b => ({ id: b.id, full: boatCrew(s, b).length >= 2 })),
      inBoat: sc.boat != null ? { id: sc.boat, rows: neighbors(s, s.boats[sc.boat].cell).filter(n => s.map.cells[n].t === 'water' && !s.boats.some(o => o.cell === n)),
        land: neighbors(s, s.boats[sc.boat].cell).filter(n => (s.docks || []).includes(n) && walkable(s, n) && edge(s, s.boats[sc.boat].cell, n) === 'open' && !barrAt(s, n)),
        crew: boatCrew(s, s.boats[sc.boat]).length,
        pool: boatCrew(s, s.boats[sc.boat]).reduce((t, y) => t + (y === sc ? actionsLeft(y) : poolOf(s, y)), 0) } : null,
      rope: []
    };
    if (sc.brace) {
      const c = getCar(s, sc.brace.car), crew = c ? pushersOf(s, c, sc.brace.side).filter(x => x !== sc && poolOf(s, x) > 0).slice(0, 2) : [];
      o.push = { dir: OPP[sc.brace.side], crew: crew.map(x => ({ name: x.name, left: poolOf(s, x) })), spots: crew.length >= 2 ? 2 : 1,
        ok: !!(c && crew.length && !H && left >= 1 && pushDest(s, c, OPP[sc.brace.side])) };
    }
    return o;
  }

  /* ---------- Combat ---------- */
  /* What a shot into a zone would do, for the UI preview: the order hits land in, and hits needed to clear. */
  function shotPreview(s, sc, hand, target) {
    const C = K(), w = gear(sc.hands[hand]);
    if (!w) return null;
    if (w.lure) return { lure: true, order: [], total: 0, friends: [] };
    if (w.fire && barrAt(s, target)) return { barricade: true, fire: true, order: [], total: 0, friends: [] };
    const melee = w.kind === 'melee', dmg = (w.dmg || 0) + (melee ? perkCount(sc, 'meleeDmg') : 0);
    const list = hollowsIn(s, target).slice().sort((a, b) => hitOrd(a) - hitOrd(b) || hollowHp(a) - hollowHp(b) || a.id - b.id);
    const per = h => (w.fire || dmg >= C.hollows[h.type].tough) ? 1 : Math.ceil(hollowHp(h) / Math.max(1, dmg));
    return { fire: !!w.fire, dmg, order: list.map(h => ({ type: h.type, hp: hollowHp(h), max: hollowMaxHp(h.type), hits: per(h) })),
      total: w.fire ? 1 : list.reduce((n, h) => n + per(h), 0), friends: scavIn(s, target).filter(x => x.id !== sc.id).map(x => x.name) };
  }

  function attack(s, sc, hand, target) {
    const C = K(), wid = sc.hands[hand], w = gear(wid), melee = w.kind === 'melee';
    const H = hollowsIn(s, target);
    const count = list => list.reduce((m, h) => { m[h.type] = (m[h.type] || 0) + 1; return m; }, {});
    let kills = [];
    // Full account of the attack, so the UI can explain exactly what happened.
    const R = { id: (s.rollN = (s.rollN || 0) + 1), who: sc.name, sid: sc.id, weapon: w.name, melee, fire: !!w.fire,
      from: sc.cell, to: target, dist: Math.max(0, los(s, sc.cell, target)), before: count(H), ff: [] };
    if (w.fire) {
      kills = H.slice();
      log(s, sc.name + ' hurls a ' + w.name + ' \u2014 ' + kills.length + ' Hollow burn.', 'kill');
    } else {
      const dual = w.dual && sc.hands[0] === wid && sc.hands[1] === wid;
      let dice = (w.dice + perkCount(sc, melee ? 'meleeDie' : 'rangedDie')) * (dual ? 2 : 1);
      const need = melee ? w.acc : Math.max(2, w.acc - (has(sc, 'steadyAim') ? 1 : 0));
      const dmg = w.dmg + (melee ? perkCount(sc, 'meleeDmg') : 0);
      let rolls = []; for (let i = 0; i < dice; i++) rolls.push(d6(s));
      let first = null;
      if (has(sc, 'lucky') && rolls.some(r => r < need)) { first = rolls.slice(); rolls = rolls.map(r => (r < need ? d6(s) : r)); }
      const hits = rolls.filter(r => r >= need).length, misses = dice - hits;
      const left = H.slice();
      let wasted = 0, blockedBy = null, spare = 0;
      const chips = {};   // id -> { type, from, to }
      // One hit on one Hollow: kill outright if damage >= toughness, otherwise chip HP (and kill at 0).
      const strike = h => {
        const T = C.hollows[h.type], before = hollowHp(h);
        if (h.trace === 'tough' && !h.toughUsed) { h.toughUsed = true; return; }
        if (dmg >= T.tough || before - dmg <= 0) { h.hp = 0; kills.push(h); left.splice(left.indexOf(h), 1); if (chips[h.id]) chips[h.id].to = 0; return; }
        h.hp = before - dmg;
        (chips[h.id] = chips[h.id] || { type: h.type, from: before }).to = h.hp;
      };
      if (melee) {
        // Melee picks targets: finish anything that dies to this hit (most dangerous first), else chip the most wounded big one.
        const pref = ['behemoth', 'sprinter', 'brute', 'shambler'];
        for (let i = 0; i < hits; i++) {
          if (!left.length) { spare++; continue; }
          const fl = left.find(h => h.type === 'fallen');   // melee goes for the Fallen first: it's the one grabbing you
          if (fl) { strike(fl); continue; }
          const dies = left.filter(h => dmg >= C.hollows[h.type].tough || hollowHp(h) <= dmg).sort((a, b) => pref.indexOf(a.type) - pref.indexOf(b.type));
          strike(dies[0] || left.slice().sort((a, b) => hollowHp(a) - hollowHp(b))[0]);
        }
      } else {
        // Ranged follows the hit order; within a rank, the most wounded first.
        const ord = () => left.sort((a, b) => hitOrd(a) - hitOrd(b) || hollowHp(a) - hollowHp(b) || a.id - b.id);
        for (let i = 0; i < hits; i++) {
          if (!left.length) { spare++; continue; }
          ord(); strike(left[0]);
        }
      }
      R.chips = Object.values(chips).filter(c => c.to > 0);
      Object.assign(R, { weapon: w.name + (dual ? ' \u00d72' : ''), dual, dice, baseDice: w.dice, rolls, first, need, baseNeed: w.acc, dmg, baseDmg: w.dmg, hits, misses, wasted, blockedBy, spare });
      log(s, sc.name + ' ' + (melee ? 'swings' : 'fires') + ' the ' + w.name + (dual ? 's' : '') + ': ' +
        hits + '/' + dice + ' hit' + (first ? ' (Lucky reroll)' : '') + ', ' + kills.length + ' down.' +
        (R.chips.length ? ' ' + R.chips.map(c => C.hollows[c.type].name + ' ' + c.from + '\u2192' + c.to + ' HP').join(', ') + '.' : ''), 'kill');
      if (!melee && misses) {
        const ff = scavIn(s, target).filter(x => x.id !== sc.id);
        if (ff.length) {
          log(s, 'Friendly fire! ' + misses + ' stray shot' + (misses > 1 ? 's' : '') + ' into the zone.', 'warn');
          for (let i = 0; i < misses; i++) { const v = pickVictim(s, scavIn(s, target).filter(x => x.id !== sc.id)); if (v) { wound(s, v, false); R.ff.push(v.name); } }
        }
      }
    }
    R.kills = kills.length;
    R.killed = count(kills);
    R.remaining = hollowsIn(s, target).length - kills.length;
    s.lastRoll = R;
    let xp = 0;
    kills.forEach(k => { xp += C.hollows[k.type].heat; s.fx.push({ kind: 'kill', cell: k.cell, type: k.type }); if (k.type === 'fallen') fallenDrops(s, k); });
    s.kills = (s.kills || 0) + kills.length;
    s.hollows = s.hollows.filter(h => !kills.includes(h));
    if (w.loud) addRacket(s, sc.cell);
    if (w.consumed) { sc.hands[hand] = null; s.gearDiscard.push(wid); }
    if (xp) gainHeat(s, sc, xp);
  }
  function addRacket(s, cell) { s.racket[cell] = (s.racket[cell] || 0) + 1; }

  /* =====================================================================
     Objects and hazards: cars, gas, fire, the Fallen, terminals, bridges,
     generators and boats. The herd has its own section below.
     ===================================================================== */
  const carAt = (s, cell) => (s.cars || []).filter(c => !c.gone && c.cell === cell);
  const getCar = (s, id) => (s.cars || []).find(c => c.id === id && !c.gone);
  const canGas = id => (K().gear[id] || {}).gas;           // a gas can's fill, undefined for anything else
  const isCan = id => /^gascan\d$/.test(id || '');
  const hitOrd = h => (h.trace === 'steadyAim' ? 1 : K().hollows[h.type].hitOrder);
  // The zones around a zone that a blast reaches: the 4 beside it, and the 4 diagonals too. Walls and closed
  // doors stop it; a diagonal is reached if the blast can get there round either corner.
  function blastRing(s, cell) {
    const side = neighbors(s, cell).filter(n => edgePass(s, cell, n)), W = s.map.w, H = s.map.h;
    const r = Math.floor(cell / W), c = cell % W, out = side.slice();
    [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([dr, dc]) => {
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= H || cc >= W) return;
      const dg = rr * W + cc;
      if (side.some(a => neighbors(s, a).includes(dg) && edgePass(s, a, dg))) out.push(dg);
    });
    return out;
  }
  const powered = s => (s.gens || []).some(g => g.fuel > 0);
  const boatCrew = (s, b) => s.scav.filter(x => !x.dead && !x.escaped && x.boat === b.id);
  const isLand = (s, c) => { const x = s.map.cells[c]; return x.t === 'street' && x.f !== 'hall'; };

  // One point of damage (or more) on a Hollow: true if it dies. Damage at or above its toughness kills outright.
  function hitHollow(s, h, dmg) {
    const T = K().hollows[h.type];
    if (h.trace === 'tough' && !h.toughUsed) { h.toughUsed = true; return false; }
    const hp = hollowHp(h);
    if (dmg >= T.tough || hp - dmg <= 0) { h.hp = 0; return true; }
    h.hp = hp - dmg;
    return false;
  }

  // Remove dead Hollow: Heat to whoever killed them; a Fallen drops its gear.
  function killHollows(s, list, by) {
    if (!list.length) return;
    let xp = 0;
    list.forEach(h => {
      xp += K().hollows[h.type].heat;
      s.fx.push({ kind: 'kill', cell: h.cell, type: h.type });
      if (h.type === 'fallen') fallenDrops(s, h);
    });
    s.kills = (s.kills || 0) + list.length;
    s.hollows = s.hollows.filter(h => !list.includes(h));
    if (by && xp && !by.dead) gainHeat(s, by, xp);
  }
  function fallenDrops(s, h) {
    const items = (h.items || []).slice();
    if (h.trace === 'scrounger') {
      for (let i = 0; i < 8; i++) { const x = drawLoot(s, lootTable('warehouse').items); if (x !== 'ambush') { items.push(x); break; } }
    }
    (s.bodies = s.bodies || []).push({ sid: h.sid, name: h.name, cell: h.cell, items, downed: true });
    log(s, 'The Fallen ' + h.name + ' goes down for good.' + (items.length ? ' Their gear lies where they fell.' : ''), 'kill');
  }

  /* ---------- Fire ---------- */
  /* Fire in a zone: every Hollow there dies, scavengers take 2 wounds (a death in fire leaves no body, though the
     gear survives), barricades burn away, gas there lights, cars with gas light their fuse (or blow at once if a
     Molotov hit them: ctx.instant), bodies burn so they never rise, and the herd loses ground. */
  function burnZone(s, cell, ctx) {
    ctx = ctx || {};
    const by = ctx.by || null;
    // A Molotov on a car with gas: the explosion is the fire in this zone (no second helping of flames).
    if (ctx.instant) { const car = carAt(s, cell).find(c => !c.wreck && !c.burning && c.gas > 0 && c.id !== ctx.skipCar); if (car) { explodeCar(s, car, { by, duck: ctx.thrower }); return; } }
    s.fx.push({ kind: 'fire', cell });
    if (s.gas && s.gas[cell] != null) lightTrail(s, s.gas[cell], ctx);
    killHollows(s, hollowsIn(s, cell), by);
    scavIn(s, cell).forEach(x => {
      if (ctx.duck === x.id) return;
      wound(s, x, false, { fire: true });
      if (!x.dead) wound(s, x, false, { fire: true });
    });
    const bar = barrAt(s, cell);
    if (bar) { s.barricades = s.barricades.filter(b => b !== bar); log(s, 'The barricade burns down.', 'warn'); }
    (s.bodies || []).forEach(b => { if (b.cell === cell && !b.downed) { b.downed = true; b.burned = true; log(s, b.name + '\u2019s body burns. They won\u2019t rise.'); } });
    (s.items || []).filter(it => it.cell === cell && canGas(it.item) > 0).forEach(it => { s.items = s.items.filter(x => x !== it); log(s, 'A dropped gas can goes up.', 'warn'); });
    carAt(s, cell).forEach(c => {
      if (c.id === ctx.skipCar || c.wreck || c.burning || c.gas <= 0) return;
      explodeCar(s, c, { by, duck: ctx.thrower });
    });
    herdDamageAt(s, cell, ctx.carZone ? 2 : 1);
  }

  // A gas trail lights all at once. It burns through the next Hollow phase and goes out at that round's end.
  // All the gas connected to these zones: trails that touch (side by side, through an open edge or door) are
  // one body of gas, whoever poured them, so lighting any of it lights all of it.
  function gasNetwork(s, starts) {
    const seen = new Set(), q = starts.filter(c => s.gas[c] != null);
    q.forEach(c => seen.add(c));
    while (q.length) {
      const a = q.shift();
      neighbors(s, a).forEach(b => { if (!seen.has(b) && s.gas[b] != null && edgePass(s, a, b)) { seen.add(b); q.push(b); } });
    }
    return [...seen];
  }
  function lightTrail(s, id, ctx) {
    const zones = gasNetwork(s, Object.keys(s.gas).filter(c => s.gas[c] === id).map(Number));
    if (!zones.length) return;
    zones.forEach(c => { delete s.gas[c]; });
    const out = s.phase === 'players' ? s.round : s.round + 1;
    log(s, 'The gas trail goes up in flames (' + zones.length + ' zone' + (zones.length > 1 ? 's' : '') + ').', 'warn');
    zones.forEach(c => { s.fires[c] = Math.max(s.fires[c] || 0, out); });
    zones.forEach(c => burnZone(s, c, Object.assign({}, ctx, { instant: false })));
  }
  function startTrail(s, sc) {
    const id = s.nTrail++;
    s.gas[sc.cell] = id;
    sc.pour = { trail: id, left: 2 };
  }
  // Each zone entered while pouring (or spitting a wick) gets gas, until the trail is 3 zones long.
  function trailStep(s, sc, z) {
    if (!sc.pour || sc.pour.left <= 0) { sc.pour = null; return; }
    s.gas[z] = sc.pour.trail;
    sc.pour.left--;
    if (sc.pour.left <= 0) sc.pour = null;
  }

  /* ---------- Cars ---------- */
  function carAlarm(s, c) {
    if (!c.alarm) return;
    c.alarm = false;
    s.racket[c.cell] = (s.racket[c.cell] || 0) + 3;
    log(s, 'A car alarm starts wailing (3 Racket).', 'warn');
  }
  // Damage to a car or wreck. A car with gas at 0 HP blows up at once; an empty one is
  // demolished, and so is a wreck battered down: the edge it blocked opens.
  function carHit(s, c, dmg, ctx) {
    ctx = ctx || {};
    if (c.gone || c.burning) return;
    if (ctx.gun && !c.wreck) carAlarm(s, c);
    c.hp = Math.max(0, c.hp - dmg);
    if (c.hp > 0) { log(s, (c.wreck ? 'The wreck' : 'The car') + ' takes ' + dmg + ' damage (' + c.hp + ' of 4 left).'); return; }
    if (c.wreck) { c.gone = true; log(s, 'The wreck is smashed apart' + (c.spot !== 'C' ? ': the way is open.' : '.'), 'warn'); return; }
    // a car with gas at 0 HP goes up right away
    if (c.gas > 0) explodeCar(s, c, { by: ctx.by, duck: ctx.duck });
    else { c.gone = true; log(s, 'The empty car is wrecked and shoved aside' + (c.spot !== 'C' ? ': the way is open.' : '.'), 'warn'); }
  }
  // Fuse: it blows at the end of the Hollow phase that follows. Anyone in the blast who has already acted this
  // round gets a free dive of one zone.
  function lightFuse(s, c) {
    if (c.gone || c.wreck || c.burning) return;
    // (cars no longer burn on a fuse: anything that would light one blows it at once)
    if (c.gas > 0) { explodeCar(s, c, {}); return; }
    c.burning = true; c.hp = 0;
    c.blowAt = s.phase === 'players' ? s.round : s.round + 1;
    log(s, 'The car catches fire. It will blow at the end of the ' + (c.blowAt === s.round ? 'Hollow phase.' : 'next Hollow phase.'), 'warn');
    s.fx.push({ kind: 'fire', cell: c.cell });
    if (s.phase !== 'players') return;
    const area = [c.cell].concat(c.gas >= 2 ? blastRing(s, c.cell) : []);
    s.scav.filter(x => !x.dead && !x.escaped && x.done && area.includes(x.cell) && x.boat == null).forEach(x => {
      const clear = openNeighbors(s, x.cell).filter(n => !area.includes(n));
      const cells = clear.length ? clear : openNeighbors(s, x.cell).filter(n => n !== c.cell);
      if (cells.length) s.queue.push({ kind: 'dive', sid: x.id, car: c.id, cells });
    });
  }
  function explodeCar(s, c, ctx) {
    ctx = ctx || {};
    if (c.gone || c.wreck) return;
    const gas = c.gas, cell = c.cell, by = ctx.by || null;
    if (gas <= 0) { c.gone = true; return; }
    c.wreck = true; c.burning = false; c.blowAt = null; c.hp = 4; c.gas = 0; c.alarm = false;
    s.fx.push({ kind: 'boom', cell, ring: gas >= 2 ? blastRing(s, cell) : [] });
    s.racket[cell] = (s.racket[cell] || 0) + 3;
    log(s, gas >= 2 ? 'The car explodes!' : 'The car goes up, but with so little gas the blast stays in its own zone.', 'kill');
    burnZone(s, cell, { by, duck: ctx.duck, carZone: true, skipCar: c.id });
    if (gas < 2) return;
    blastRing(s, cell).forEach(n => {
      s.fx.push({ kind: 'blast', cell: n });
      const dead = hollowsIn(s, n).filter(h => hitHollow(s, h, 1));
      killHollows(s, dead, by);
      scavIn(s, n).forEach(x => { if (ctx.duck !== x.id && x.boat == null) wound(s, x, false); });
      carAt(s, n).forEach(o => carHit(s, o, 2, { by }));
      // the blast lights any gas it reaches
      if (s.gas && s.gas[n] != null) lightTrail(s, s.gas[n], { by });
      const bar = barrAt(s, n);
      if (bar) { bar.hp -= 2; if (bar.hp <= 0) { s.barricades = s.barricades.filter(b => b !== bar); log(s, 'The blast knocks a barricade down.', 'warn'); } }
      herdDamageAt(s, n, 1);
    });
  }
  // Who an explosion of this car would hurt, for the warning on the button.
  function blastPreview(s, c, duck) {
    if (!c || c.gas <= 0) return [];
    const out = [];
    scavIn(s, c.cell).forEach(x => { if (x.id !== duck) out.push({ name: x.name, wounds: 2, dies: x.hp <= 2 }); });
    if (c.gas >= 2) blastRing(s, c.cell).forEach(n => scavIn(s, n).forEach(x => { if (x.id !== duck && x.boat == null) out.push({ name: x.name, wounds: 1, dies: x.hp <= 1 }); }));
    return out;
  }
  // Fire in a zone would hurt these scavengers (2 wounds each).
  const firePreview = (s, cell, skip) => scavIn(s, cell).filter(x => x.id !== skip).map(x => ({ name: x.name, wounds: 2, dies: x.hp <= 2 }));

  // Pushing. The side you brace on is the side of the car you stand at; you push away from yourself.
  const braceSides = c => (c.spot === 'C' ? ['N', 'E', 'S', 'W'] : [OPP[c.spot]]);
  function pushDest(s, c, dir) {
    const others = (s.cars || []).filter(o => o !== c && !o.gone);
    if (c.spot === 'C') {
      if (others.some(o => o.cell === c.cell && o.spot === dir)) return null;
      return { cell: c.cell, spot: dir };
    }
    if (c.spot !== dir) return null;
    const n = neighbors(s, c.cell).find(x => dirTo(s, c.cell, x) === dir);
    if (n == null || !edgePass(s, c.cell, n) || !isLand(s, n) || !walkable(s, n) || barrAt(s, n)) return null;
    if (others.some(o => o.cell === n && o.spot === 'C') || others.some(o => o.cell === n && o.spot === OPP[dir])) return null;
    return { cell: n, spot: 'C' };
  }
  const pushersOf = (s, c, side) => s.scav.filter(x => !x.dead && !x.escaped && x.brace && x.brace.car === c.id && x.brace.side === side && x.cell === c.cell);
  // A braced partner's actions: unspent ones this round, or what they banked when they ended their activation.
  const poolOf = (s, x) => (x.done ? x.bank || 0 : actionsLeft(x));
  function drawFrom(s, x, active) {
    if (x === active) return spend(s, x, { n: 1 });
    if (x.done) { if ((x.bank || 0) < 1) return false; x.bank--; return true; }
    if (actionsLeft(x) < 1) return false;
    x.used++; return true;
  }
  // Braces break when the car's gone or wrecked, the scavenger isn't beside it, or Hollow are in their zone.
  function cleanBraces(s) {
    (s.scav || []).forEach(x => {
      if (!x.brace) return;
      const c = getCar(s, x.brace.car);
      if (!c || c.wreck || c.burning || x.dead || x.escaped || x.cell !== c.cell || hollowsIn(s, x.cell).length || !braceSides(c).includes(x.brace.side)) x.brace = null;
    });
  }

  /* ---------- The Fallen ---------- */
  function riseFallen(s, b) {
    const r = charDef(b.sid), trace = r && K().fallenTraces[r.start] ? r.start : null;
    s.bodies = s.bodies.filter(x => x !== b);
    s.hollows.push({ id: s.nid++, type: 'fallen', cell: b.cell, hp: 2, sid: b.sid, name: b.name, items: b.items || [], trace });
    s.fx.push({ kind: 'spawn', cell: b.cell });
    log(s, b.name + ' rises as a Fallen' + (trace ? ' and ' + K().fallenTraces[trace] : '') + '. Kill it to get their gear back.', 'death');
  }
  // A Fallen hunts by path: the nearest scavenger it can reach, ignoring sight and noise. A Locksmith's Fallen
  // treats closed (unlocked) doors as open and opens them on its way.
  function fallenDist(s, from, doors) {
    const dist = new Array(s.map.cells.length).fill(Infinity);
    dist[from] = 0;
    const q = [from];
    while (q.length) {
      const x = q.shift();
      neighbors(s, x).forEach(n => {
        if (dist[n] !== Infinity) return;
        const ok = passable(s, x, n) || (doors && edge(s, x, n) === 'door' && !doorLocked(s, ek(x, n)) && walkable(s, n) && !barrAt(s, n) && !carEdge(s, x, n));
        if (ok) { dist[n] = dist[x] + 1; q.push(n); }
      });
    }
    return dist;
  }
  function fallenAct(s, h) {
    const doors = h.trace === 'locksmith';
    const here = scavIn(s, h.cell).filter(x => x.boat == null);
    if (here.length) { const v = pickVictim(s, here); log(s, 'The Fallen ' + h.name + ' attacks ' + v.name + '.', 'hurt'); wound(s, v, true); return; }
    const d0 = fallenDist(s, h.cell, doors), tg = living(s).filter(x => x.boat == null && d0[x.cell] < Infinity).map(x => x.cell);
    if (!tg.length) return;
    const m = Math.min(...tg.map(c => d0[c])), near = tg.filter(c => d0[c] === m), t = near[ri(s, near.length)];
    const back = fallenDist(s, t, doors);
    const opts = neighbors(s, h.cell).filter(n => back[n] === back[h.cell] - 1 && (passable(s, h.cell, n) || (doors && edge(s, h.cell, n) === 'door')));
    if (!opts.length) return;
    const n = opts[ri(s, opts.length)];
    if (edge(s, h.cell, n) === 'door') { log(s, 'The Fallen ' + h.name + ' works the lock and opens a door.', 'warn'); openDoorFx(s, ek(h.cell, n)); }
    h.cell = n;
  }

  /* ---------- Doors (shared by scavengers and a Locksmith's Fallen) ---------- */
  function openDoorFx(s, key) {
    const C = K(), d = s.map.doors[key];
    if (!d) return;
    d.open = true;
    key.split('-').map(Number).forEach(c => {
      const cell = s.map.cells[c];
      if (cell.f === 'hall') return wakeHall(s, c);
      if (cell.t !== 'room') return;
      const b = s.map.buildings[cell.b];
      if (b.opened) return;
      b.opened = true;
      // a room with a spawn point gets that instead of a random draw
      const placed = z => (s.spawns || []).filter(p => !p.used && p.cell === z);
      const bn = (b.name || (C.blocks[b.block] || {}).name || 'building').toLowerCase();
      if ((C.loot[b.kind] || {}).safe) {
        if (!b.zones.some(z => placed(z).length)) { log(s, 'The ' + bn + ' is quiet. Nobody home.'); return; }
        log(s, 'The ' + bn + ' should be quiet \u2014 but something was waiting inside.', 'warn');
        b.zones.forEach(z => placed(z).forEach(p => fireSpawn(s, p, true)));
        return;
      }
      log(s, 'The ' + bn + ' is breached \u2014 something stirs in every room.', 'warn');
      b.zones.forEach(z => { const sp = placed(z); if (sp.length) sp.forEach(p => fireSpawn(s, p, true)); else resolveSurge(s, z, true); });
    });
  }

  /* ---------- Bridges, generators, falling ---------- */
  // A scavenger on a bridge when it rises falls into the river: gone, gear and all.
  function fallOff(s, x) {
    x.dead = true; x.hp = 0; x.hands = [null, null]; x.pack = [null, null, null]; x.brace = null;
    log(s, x.name + ' falls with the bridge deck into the river and is gone.', 'death');
    if (s.active === x.id) s.active = null;
    if (s.loseOnAnyDeath) lose(s, x.name + ' died. The op has failed.');
    else if (!living(s).length) { if (s.scav.some(y => y.escaped)) finishOp(s); else lose(s, 'Every scavenger has fallen.'); }
  }
  function bridgeTick(s) {
    (s.bridges || []).forEach((br, i) => {
      const cells = s.map.bridges[i].cells;
      if (br.pending === 'lower') {
        br.lowered = true; br.pending = null; br.progress = 0;
        if (s.bridgeGoal && !br.wasLowered) log(s, 'Objective: the bridge is down.', 'loot');
        br.wasLowered = true;
        log(s, 'The bridge comes down with a long groan of steel. The way across is open.', 'warn');
        cells.forEach(c => s.fx.push({ kind: 'breach', cell: c }));
        herdTrigger(s, 'bridge');
      } else if (br.pending === 'raise') {
        br.lowered = false; br.pending = null;
        const hs = s.hollows.filter(h => cells.includes(h.cell));
        s.hollows = s.hollows.filter(h => !hs.includes(h));
        s.scav.filter(x => !x.dead && !x.escaped && cells.includes(x.cell)).forEach(x => fallOff(s, x));
        cells.forEach(c => herdDamageAt(s, c, 1));
        log(s, 'The bridge rises.' + (hs.length ? ' ' + hs.length + ' Hollow tumble into the river.' : ''), 'warn');
      }
    });
  }

  /* =====================================================================
     The herd: a river of Hollow that flows down the roads.
     It's a run of `hp` body units that follows its head's path, filling both lanes of a 2-wide road where it
     can and squeezing into single file where a lane is blocked. Each step, everyone already inside it takes a
     hit (the head arriving doesn't hit). Guns and blades do nothing: only fire, blasts and the bridge hurt it.
     ===================================================================== */
  const PERP = { N: ['W', 'E'], S: ['E', 'W'], E: ['N', 'S'], W: ['S', 'N'] };
  const stepIn = (s, c, d) => { const w = s.map.w, r = Math.floor(c / w) + DIRS[d][0], cc = c % w + DIRS[d][1]; return r < 0 || cc < 0 || r >= s.map.h || cc >= w ? null : r * w + cc; };
  // Roads only: plain street and a lowered bridge. Never alleys, parks, lots, platforms, track, halls or buildings.
  const roadCell = (s, c) => { const x = s.map.cells[c]; return (x.t === 'street' && !x.f) || (x.t === 'bridge' && bridgeDown(s, c)); };
  const herdOpen = (s, a, b) => b != null && roadCell(s, b) && passable(s, a, b);
  // The other lane beside a body position: the open road zone to its side that runs the same way (a side
  // road's mouth loses to the real second lane).
  function twinOf(s, p) {
    if (p.c == null) return null;
    let best = null, bs = -1;
    for (const d of PERP[p.dir]) {
      const n = stepIn(s, p.c, d);
      if (n == null || !herdOpen(s, p.c, n)) continue;
      const sc = [stepIn(s, n, p.dir), stepIn(s, n, OPP[p.dir])].filter(x => x != null && roadCell(s, x)).length;
      if (sc > bs) { bs = sc; best = n; }
    }
    return best;
  }
  // The zones the herd covers, head first, and its tail zone. Units not yet on the map (still coming in) or
  // already off it (leaving) count toward its size but cover nothing.
  function herdBody(s) {
    const H = s.herd, zones = [];
    if (!H || H.state !== 'moving') return { zones, tail: null };
    let units = 0;
    for (const p of H.trail) {
      if (units >= H.hp) break;
      if (p.c == null) { units += 2; continue; }
      if (!zones.includes(p.c)) { zones.push(p.c); units++; }
      const t = twinOf(s, p);
      if (t != null && units < H.hp && !zones.includes(t)) { zones.push(t); units++; }
    }
    return { zones, tail: zones.length ? zones[zones.length - 1] : null };
  }
  const herdZones = s => herdBody(s).zones;
  // Up to n road zones straight on from c in direction d.
  function roadRay(s, c, d, n) {
    const out = [];
    let cur = c;
    for (let i = 0; i < n; i++) { const nx = stepIn(s, cur, d); if (nx == null || !herdOpen(s, cur, nx)) break; out.push(nx); cur = nx; }
    return out;
  }
  // Where the head goes next. Straight on if it can (squeezing into the other lane if its own is blocked); at a
  // junction it turns toward a scavenger it sees within 3 zones down a road, or failing that toward 3+ Racket
  // within 3 zones, and only once per visit. Blocked straight on with a turn available: it turns. Nowhere: null.
  function herdChoose(s, H, head) {
    const dir = head.dir, opts = [];
    const f = stepIn(s, head.c, dir);
    if (f == null) opts.push({ kind: 's', pos: { c: null, dir }, d: dir });      // straight off the map: it leaves
    else if (herdOpen(s, head.c, f)) opts.push({ kind: 's', pos: { c: f, dir }, d: dir });
    else {
      const tw = twinOf(s, head), tf = tw != null ? stepIn(s, tw, dir) : null;
      if (tf != null && herdOpen(s, tw, tf)) opts.push({ kind: 's', pos: { c: tf, dir }, d: dir, squeeze: true });
    }
    PERP[dir].forEach(d => { const r = roadRay(s, head.c, d, 2); if (r.length >= 2) opts.push({ kind: 't', pos: { c: r[0], dir: d }, d }); });
    if (!opts.length) return null;
    const free = H.steps - H.lastTurn >= 3, seen = new Set(living(s).filter(x => x.boat == null).map(x => x.cell));
    const sees = o => o.pos.c != null && roadRay(s, head.c, o.d, 3).some(c => seen.has(c) && los(s, head.c, c) >= 0);
    const loud = o => o.pos.c != null && roadRay(s, head.c, o.d, 3).reduce((n, c) => n + (s.racket[c] || 0), 0) >= 3;
    let pick = null;
    if (free) pick = opts.find(sees) || opts.find(loud) || null;
    if (!pick) pick = opts.find(o => o.kind === 's') || opts[0];
    if (pick.kind === 't') H.lastTurn = H.steps;
    return pick.pos;
  }
  // Batter whatever blocks the way ahead: 4 damage a phase. A car battered to 0 lights its fuse.
  function herdBatter(s, H, head) {
    if (H.battered || head.c == null) return;
    H.battered = true;
    const lanes = [head.c, twinOf(s, head)].filter(c => c != null);
    for (const c of lanes) {
      const f = stepIn(s, c, head.dir);
      if (f == null) continue;
      const bar = barrAt(s, f);
      if (bar) {
        bar.hp -= 4;
        if (bar.hp <= 0) { s.barricades = s.barricades.filter(b => b !== bar); log(s, 'The herd smashes through a barricade!', 'warn'); s.fx.push({ kind: 'breach', cell: f }); }
        else log(s, 'The herd batters a barricade (' + bar.hp + ' of 4 left).', 'warn');
        return;
      }
      const car = carEdge(s, c, f);
      if (car) { log(s, 'The herd slams into a ' + (car.wreck ? 'wreck' : 'car') + '.', 'warn'); carHit(s, car, 4, {}); return; }
    }
  }
  // One step of the herd. sim: forecast only (counts the hits each zone would take, changes nothing else).
  function herdStep(s, sim) {
    const H = s.herd;
    if (!H || H.state !== 'moving') return;
    if (!H.trail.length) { if (sim) H.trail.unshift({ c: H.entry, dir: H.dir }); else herdEnterStep(s); return; }
    const before = herdZones(s), head = H.trail[0];
    const next = head.c != null ? herdChoose(s, H, head) : { c: null, dir: head.dir };
    if (!next) {
      if (!sim) { H.stalled = true; herdBatter(s, H, head); }
      return;
    }
    H.trail.unshift(next);
    H.steps++;
    if (H.trail.length > H.hp + 6) H.trail.length = H.hp + 6;
    H.moved = (H.moved || 0) + 1;
    if (sim) {
      // inside it: trampled each move; standing where its front arrives: dragged in (1 wound)
      before.forEach(z => { sim[z] = (sim[z] || 0) + 1; });
      herdZones(s).filter(z => !before.includes(z)).forEach(z => { sim[z] = (sim[z] || 0) + 1; });
      return;
    }
    // everyone already inside takes a hit
    s.scav.filter(x => !x.dead && !x.escaped && x.boat == null && before.includes(x.cell)).forEach(x => {
      log(s, 'The herd tramples ' + x.name + '.', 'hurt');
      wound(s, x, true, { herd: true });
    });
    const after = herdZones(s);
    // anyone standing where its front arrives is dragged in: pulled back into the herd behind the front
    // (a zone it already covered, next to theirs) and hurt by the pull. From there it tramples them as it goes.
    after.filter(z => !before.includes(z)).forEach(z => {
      s.scav.filter(x => !x.dead && !x.escaped && x.boat == null && x.cell === z).forEach(x => {
        const into = neighbors(s, z).filter(n => before.includes(n) && after.includes(n) && edgePass(s, z, n));
        if (into.length) { x.cell = into[0]; log(s, 'The herd drags ' + x.name + ' in!', 'hurt'); s.fx.push({ kind: 'wound', cell: x.cell }); }
        else log(s, 'The herd slams into ' + x.name + '!', 'hurt');
        x.brace = null;
        wound(s, x, true, { herd: true });
      });
    });
    // the zones its tail just left: stragglers and anyone it drops fall out here, behind it
    const left = before.filter(z => !after.includes(z));
    if (left.length) H.lastLeft = left;
    // Hollow it flows over are caught up in it: they can't do anything until it has passed, then they're back
    // burning zones it flows into: 1 each, once a phase
    after.forEach(z => { if (s.fires && s.fires[z] && !H.burnt[z]) { H.burnt[z] = true; herdHurt(s, 1, null); } });
    if (H.state !== 'moving') return;
    after.filter(z => !before.includes(z)).forEach(z => herdPeel(s, H, z));
    if (!after.length && H.trail[0].c == null) { H.state = 'gone'; log(s, 'The herd flows off the map and is gone.', 'warn'); }
  }
  // Passing an open door with people seen or heard inside, some of the herd peels off through it.
  function herdPeel(s, H, z) {
    neighbors(s, z).forEach(n => {
      const key = ek(z, n), x = s.map.cells[n];
      if (H.peeled[key] || edge(s, z, n) !== 'door-open' || (x.t !== 'room' && x.f !== 'hall')) return;
      const region = x.t === 'room' ? s.map.buildings[x.b].zones : s.map.cells.map((c, i) => i).filter(i => s.map.cells[i].hn === x.hn);
      const seen = living(s).some(sc => region.includes(sc.cell) && los(s, z, sc.cell) >= 0);
      const noise = region.reduce((t, c) => t + (s.racket[c] || 0), 0);
      const k = Math.min(3, Math.floor(noise / 2) + (seen ? 1 : 0));
      if (!k) return;
      H.peeled[key] = true;
      log(s, 'Some of the herd hears you and peels off through the open door!', 'warn');
      spawn(s, 'shambler', k, n);
    });
  }
  // End of the herd's moves for the phase: stragglers drop off, and a herd that couldn't move churns.
  function herdEnd(s) {
    const H = s.herd;
    if (!H || H.state !== 'moving') return;
    const body = herdBody(s);
    const behind = behindHerd(s, body);
    if (H.moved && behind != null && d6(s) >= (H.straggle || 5)) { log(s, 'A straggler drops off the back of the herd.'); spawn(s, 'shambler', 1, behind); }
    if (!H.moved) s.scav.filter(x => !x.dead && !x.escaped && x.boat == null && body.zones.includes(x.cell)).forEach(x => { log(s, 'The stalled herd churns around ' + x.name + '.', 'hurt'); wound(s, x, true, { herd: true }); });
  }
  // A zone just behind the herd's tail (one it has left and no longer covers), or null.
  function behindHerd(s, body) {
    const H = s.herd, zs = body.zones;
    const c = (H.lastLeft || []).filter(z => !zs.includes(z));
    if (!c.length) return null;
    return c.sort((a, b) => (body.tail == null ? 0 : los(s, a, body.tail) - los(s, b, body.tail)))[0];
  }
  // Damage to the herd: it gets shorter. A scavenger it swallowed drops out behind it as a Fallen.
  function herdHurt(s, n, by) {
    const H = s.herd;
    if (!H || H.state !== 'moving') return;
    for (let i = 0; i < n && H.hp > 0; i++) {
      const tail = herdBody(s).tail;
      H.hp--;
      if (tail != null) s.fx.push({ kind: 'kill', cell: tail, type: 'shambler' });
      if (H.riders.length && tail != null) {
        const r = H.riders.shift(), out = behindHerd(s, herdBody(s));
        s.hollows.push({ id: s.nid++, type: 'fallen', cell: out != null ? out : tail, hp: 2, sid: r.sid, name: r.name, items: r.items || [], trace: r.trace });
        log(s, 'The Fallen ' + r.name + ' tumbles out of the back of the herd.', 'warn');
      }
    }
    if (H.hp <= 0) { H.state = 'gone'; log(s, 'The herd is destroyed!', 'kill'); if (by && !by.dead) gainHeat(s, by, 5); }
    else log(s, 'The herd loses ground (' + H.hp + ' left).');
  }
  function herdDamageAt(s, cell, n, by) {
    if (!s.herd || s.herd.state !== 'moving' || !herdZones(s).includes(cell)) return;
    herdHurt(s, n, by);
  }
  function herdTrigger(s, kind, idx) {
    const H = s.herd;
    if (!H || H.state !== 'idle' || !H.trigger) return;
    const t = H.trigger;
    if ((kind === 'bridge' && t.bridge) || (kind === 'crate' && t.crate === idx) || (kind === 'obj' && t.obj === idx)) {
      H.state = 'due'; H.due = s.round + 2;
      log(s, 'A herd is coming! It reaches the map in 2 rounds. Get off the roads or get ready.', 'warn');
    }
  }
  // What the next Hollow phase would do to each zone, for the hit numbers on the board.
  function herdForecast(s) {
    const H = s.herd;
    if (!H) return {};
    const c = JSON.parse(JSON.stringify(s)), out = {};
    const G = c.herd;
    if (G.state === 'due' && c.round >= G.due) { G.state = 'moving'; }
    if (G.state !== 'moving') return out;
    G.battered = true;
    for (let i = 0; i < G.speed; i++) herdStep(c, out);
    return out;
  }
  // Where the herd's head goes in the next Hollow phase (the zones it will flow into, in order).
  function herdPath(s) {
    const H = s.herd;
    if (!H || H.state !== 'moving') return [];
    const c = JSON.parse(JSON.stringify(s)), G = c.herd, out = [];
    G.battered = true;
    const was = herdZones(c);
    for (let i = 0; i < G.speed; i++) { const n = G.trail.length; herdStep(c, {}); if (G.trail.length === n && G.trail[0] === c.herd.trail[0] && n) { /* blocked */ } }
    const now = herdZones(c);
    G.trail.slice(0, G.speed + 1).forEach(p => { if (p.c != null && !was.includes(p.c) && !out.includes(p.c)) out.push(p.c); });
    now.filter(z => !was.includes(z) && !out.includes(z)).forEach(z => out.push(z));
    return out;
  }
  function newHerd(s, op) {
    const cfg = op.herd;
    if (!cfg || !cfg.cell) return null;
    const W = s.map.w, start = cfg.cell[0] * W + cfg.cell[1];
    const H = { hp: cfg.size || 8, size: cfg.size || 8, speed: cfg.speed || 3, dir: cfg.dir || 'E', trail: [], steps: 0, lastTurn: -9,
      riders: [], peeled: {}, burnt: {}, state: 'idle', due: null, trigger: cfg.trigger || null, mode: cfg.mode || 'enter', entry: start, straggle: cfg.straggle || 5 };
    if (H.mode === 'board') {
      // Lay it out on the roads: run it forward from its tail until the whole body is on the map.
      H.state = 'moving'; H.trail = [{ c: start, dir: H.dir }];
      s.herd = H;
      for (let i = 0; i < 40 && herdZones(s).length < H.hp; i++) { const nx = herdChoose(s, H, H.trail[0]); if (!nx || nx.c == null) break; H.trail.unshift(nx); H.steps++; }
      H.lastTurn = -9;
      return H;
    }
    if (!H.trigger || H.trigger.round != null) { H.state = 'due'; H.due = H.trigger && H.trigger.round != null ? H.trigger.round : 3; }
    return H;
  }
  // The herd arriving: its head appears at the entry zone, and the rest follows over the next steps.
  function herdArrive(s) {
    const H = s.herd;
    if (!H || H.state !== 'due' || s.round < H.due) return;
    H.state = 'moving'; H.trail = [];
    log(s, 'The herd arrives!', 'warn');
    s.fx.push({ kind: 'breach', cell: H.entry });
  }
  // Entering: the first step puts the head on the entry zone.
  function herdEnterStep(s) {
    const H = s.herd;
    if (H && H.state === 'moving' && !H.trail.length) { H.trail.unshift({ c: H.entry, dir: H.dir }); H.steps++; H.moved = (H.moved || 0) + 1; return true; }
    return false;
  }

  /* ---------- Apply an action. Returns null on success, or an error string. ---------- */
  function apply(s, a) {
    if (!s.trains) migrate(s);
    const err = applyAction(s, a);
    if (!err) cleanBraces(s);
    // Whatever happened (a death in the squad's turn, say), move on if the current player has nobody left to act.
    if (!err) autoEnd(s, a.sid);
    if (!err && s.phase === 'players' && !s.queue.length && (s.active == null || !canControl(s, getScav(s, s.active)))) { if (s.active != null && getScav(s, s.active).dead) s.active = null; skipEmptyPlayers(s); }
    return err;
  }
  // Out of actions with nothing free left to do: the activation ends on its own.
  // Free things that keep it open: a free-move/melee/ranged/scavenge perk still unused and usable, escaping
  // through an open EXIT, free swaps right after reorganizing, or rowing on a partner's actions.
  // (Dropping or discarding gear doesn't count.)
  function hasFreeAction(s, sc) {
    const o = options(s, sc);
    if (!o) return false;
    if (o.moves.length || o.melee.length || o.ranged.length || o.scavenge || o.escape || sc.reorg) return true;
    if (sc.boat != null && s.boats[sc.boat]) {
      const b = s.boats[sc.boat];
      if (boatCrew(s, b).length >= 2 && boatCrew(s, b).some(y => y !== sc && poolOf(s, y) > 0) &&
        neighbors(s, b.cell).some(n => s.map.cells[n].t === 'water' && !s.boats.some(x => x.cell === n))) return true;
    }
    return false;
  }
  function autoEnd(s, sid) {
    if (s.phase !== 'players' || s.queue.length || sid == null) return;
    const sc = getScav(s, sid);
    if (!sc || sc.dead || sc.escaped || sc.done || !sc.acted || sc.owner !== currentPlayer(s) || actionsLeft(sc) > 0) return;
    if (hasFreeAction(s, sc)) return;
    sc.bank = 0; sc.done = true; if (s.active === sc.id) s.active = null;
    log(s, sc.name + ' is out of actions. Activation over.');
    skipEmptyPlayers(s);
  }
  function applyAction(s, a) {
    s.fx = [];
    const C = K();
    if (a.type === 'perk' || a.type === 'place' || a.type === 'dive') return resolvePending(s, a);
    if (s.phase !== 'players') return 'Not the scavengers\u2019 phase.';
    if (s.queue.length) return 'Finish the current choice first.';
    const sc = getScav(s, a.sid);
    if (a.type === 'select') {
      if (!sc || sc.dead || sc.done || sc.owner !== currentPlayer(s)) return 'Can\u2019t pick that scavenger now.';
      return null;
    }
    if (!canControl(s, sc)) return 'That scavenger can\u2019t act right now.';
    const left = actionsLeft(sc);

    switch (a.type) {
      case 'move': {
        const t = moveTargets(s, sc).find(o => o.cell === a.to);
        if (!t) return 'Can\u2019t move there.';
        const c = cost(sc, t.cost + (cost(sc, 1, 'freeMove').free ? 1 : 0), 'freeMove');
        if (!spend(s, sc, c)) return 'Not enough actions.';
        sc.brace = null;
        log(s, sc.name + ' moves' + (t.via != null ? ' two zones' : '') + (c.n > 1 ? ' (' + c.n + ' actions)' : '') + '.');
        (t.via != null ? [t.via, a.to] : [a.to]).forEach(z => {
          if (sc.dead) return;
          sc.cell = z;
          trailStep(s, sc, z);
          if (s.fires && s.fires[z]) { log(s, sc.name + ' runs through the flames!', 'hurt'); wound(s, sc, false, { fire: true }); if (!sc.dead) wound(s, sc, false, { fire: true }); }
        });
        return null;
      }
      case 'door': {
        const d = s.map.doors[a.door];
        if (d && !d.open && doorLocked(s, a.door)) {
          // the keycard opens it: the building unlocks for good and the card is used up
          const kid = carriesKeyFor(s, sc, a.door);
          if (!kid || !doorTargets(s, sc).includes(a.door)) return 'That door is locked. Bring its keycard.';
          const b = s.map.buildings[lockedBuildingOf(s, a.door)], o = keyObj(s, kid);
          spend(s, sc, { n: 1 });
          b.locked = null; if (o) o.done = true;
          const slot = SLOTS.find(k2 => slotGet(sc, k2) === kid); if (slot) slotSet(sc, slot, null);
          log(s, sc.name + ' swipes the keycard: the ' + b.name + ' is unlocked.', 'loot');
          openDoorFx(s, a.door);
          return null;
        }
        if (!d || d.open || !doorTargets(s, sc).includes(a.door)) return 'Can\u2019t open that door.';
        const tool = doorTool(sc);
        spend(s, sc, { n: 1 });
        log(s, sc.name + ' opens a door with the ' + tool.name + (tool.loud ? ' \u2014 loudly.' : ', quietly.'));
        if (tool.loud) addRacket(s, sc.cell);
        openDoorFx(s, a.door);
        return null;
      }
      case 'melee': {
        const w = sc.hands[a.hand] && gear(sc.hands[a.hand]);
        if (!w || w.kind !== 'melee') return 'No melee weapon in that hand.';
        if (!hollowsIn(s, sc.cell).length) return 'Nothing to hit here.';
        if (!spend(s, sc, cost(sc, 1, 'freeMelee'))) return 'Not enough actions.';
        attack(s, sc, a.hand, sc.cell);
        return null;
      }
      case 'ranged': {
        if (!rangedTargets(s, sc, a.hand).includes(a.to)) return 'No valid shot there.';
        const lw = gear(sc.hands[a.hand]);
        if (lw.fire) {
          // A Molotov burns the zone: every Hollow dies, scavengers there take 2 wounds, barricades burn, a car
          // with gas blows at once (the thrower ducks its blast), gas lights, the herd loses ground.
          spend(s, sc, cost(sc, 1, 'freeRanged'));
          const H0 = hollowsIn(s, a.to), cnt = l => l.reduce((m, h) => { m[h.type] = (m[h.type] || 0) + 1; return m; }, {});
          const before = cnt(H0), dist = Math.max(0, los(s, sc.cell, a.to));
          s.gearDiscard.push(sc.hands[a.hand]); sc.hands[a.hand] = null;
          addRacket(s, sc.cell);
          log(s, sc.name + ' hurls a ' + lw.name + (H0.length ? ' \u2014 ' + H0.length + ' Hollow burn.' : '.'), 'kill');
          burnZone(s, a.to, { by: sc, instant: true, thrower: sc.id });
          s.lastRoll = { id: (s.rollN = (s.rollN || 0) + 1), who: sc.name, sid: sc.id, weapon: lw.name, melee: false, fire: true, from: sc.cell, to: a.to, dist,
            before, ff: [], kills: H0.length, killed: before, remaining: hollowsIn(s, a.to).length };
          return null;
        }
        const bar = lw.fire && barrAt(s, a.to);
        if (bar) {
          // Fire is the only way through a barricade.
          spend(s, sc, cost(sc, 1, 'freeRanged'));
          s.barricades = s.barricades.filter(b => b !== bar);
          log(s, sc.name + ' hurls a ' + lw.name + ' \u2014 the barricade' + (s.map.cells[bar.cell].t === 'rail' ? ' on the track' : '') + ' goes up in flames and collapses.', 'kill');
          addRacket(s, sc.cell);
          s.gearDiscard.push(sc.hands[a.hand]); sc.hands[a.hand] = null;
          s.fx.push({ kind: 'breach', cell: bar.cell });
          return null;
        }
        if (lw.lure) {
          // A lure isn't an attack: it plants Racket where it lands and is gone.
          spend(s, sc, { n: 1 });
          s.racket[a.to] = (s.racket[a.to] || 0) + lw.lure;
          log(s, sc.name + ' tosses the ' + lw.name + ' \u2014 it starts ringing ' + los(s, sc.cell, a.to) + ' zone' + (los(s, sc.cell, a.to) > 1 ? 's' : '') + ' away.');
          s.gearDiscard.push(sc.hands[a.hand]); sc.hands[a.hand] = null;
          return null;
        }
        spend(s, sc, cost(sc, 1, 'freeRanged'));
        attack(s, sc, a.hand, a.to);
        return null;
      }
      case 'scavenge': {
        const o = options(s, sc);
        if (!o.scavenge) return 'Can\u2019t scavenge: ' + o.scavengeWhy + '.';
        spend(s, sc, cost(sc, 1, 'freeScavenge'));
        sc.scavenged = true;
        const cell = s.map.cells[sc.cell], b = s.map.buildings[cell.b], tab = lootTable(b.kind);
        const n = 1 + (has(sc, 'scrounger') ? 1 : 0) + (inventory(sc).includes('flashlight') ? 1 : 0);
        const found = [];
        let jumped = false;
        for (let i = 0; i < n; i++) {
          const card = drawLoot(s, tab.items);
          if (card === 'ambush') {
            jumped = true;
            log(s, 'Ambush! A Shambler lunges out of the dark at ' + sc.name + '.', 'warn');
            spawn(s, 'shambler', 1, sc.cell);
            break;
          }
          found.push(card);
        }
        // A room is picked clean once it's searched. Get jumped before finding anything and you can try again.
        if (found.length || !jumped) cell.looted = true;
        if (found.length) {
          log(s, sc.name + ' searches the ' + (b.name || 'room').toLowerCase() + ' and finds: ' + found.map(f => C.gear[f].name).join(', ') + '.', 'loot');
          s.queue.push({ kind: 'items', sid: sc.id, items: found });
        } else if (!jumped) log(s, sc.name + ' finds nothing.');
        return null;
      }
      case 'crate': {
        const cr = s.crates.find(c => !c.taken && c.cell === sc.cell);
        if (!cr || left < 1) return 'No crate here.';
        spend(s, sc, { n: 1 });
        cr.taken = true;
        const got = s.crates.filter(c => c.taken).length;
        log(s, sc.name + ' secures the ' + ((s.op && s.op.crateName) || 'supply crate') + ' (' + got + '/' + s.cratesNeeded + ').', 'loot');
        wakeBreaches(s, b => b.activateOnCrate === cr.idx);
        herdTrigger(s, 'crate', cr.idx);
        gainHeat(s, sc, 5);
        return null;
      }
      case 'objective': {
        const o = objAt(s, sc.cell);
        if (!o || left < 1) return 'Nothing to take here.';
        spend(s, sc, { n: 1 });
        if (o.type === 'key') {
          // the keycard goes in a pack: carry it to one of the building's doors to unlock it
          const b = o.locks != null && s.map.buildings[o.locks];
          if (b) {
            o.taken = true;
            log(s, sc.name + ' takes the ' + o.name + '. Carry it to a door of the ' + b.name + ' to unlock it.', 'loot');
            s.queue.push({ kind: 'items', sid: sc.id, items: ['keycard:' + o.i] });
          } else { o.done = true; log(s, sc.name + ' takes the ' + o.name + '.', 'loot'); }
        } else if (o.type === 'stash') {
          o.done = true;
          log(s, sc.name + ' cracks open the ' + o.name + ': ' + o.reward.map(g => C.gear[g].name).join(', ') + '.', 'loot');
          s.queue.push({ kind: 'items', sid: sc.id, items: o.reward.slice() });
        } else if (o.type === 'survivor') {
          o.done = true;
          const r = charDef(o.who);
          const x = { id: o.who, name: r.name, role: r.role, color: r.color, owner: sc.owner, cell: sc.cell, hp: C.heat.maxHp, xp: 0,
            hands: [r.gear[0] || null, r.gear[1] || null], pack: [null, null, null], perks: [r.start], used: 0, done: true, acted: false, freeUsed: {},
            scavenged: false, reorg: false, toughUsed: false, dead: false, escaped: false, rescued: true };
          s.scav.push(x); o.sid = x.id;
          log(s, sc.name + ' finds ' + r.name + ' (' + r.role.toLowerCase() + ') alive. ' + r.name + ' joins the squad and acts from next round. Get them out!', 'loot');
        }
        wakeBreaches(s, b => b.activateOnObj === o.i);
        herdTrigger(s, 'obj', o.i);
        gainHeat(s, sc, 5);
        return null;
      }
      case 'racket': {
        if (left < 1) return 'No actions left.';
        spend(s, sc, { n: 1 });
        addRacket(s, sc.cell);
        log(s, sc.name + ' makes a racket to draw the Hollow.');
        return null;
      }
      case 'heal':
      case 'bandage':
      case 'medkit': {
        const o = options(s, sc);
        if (!o[a.type].includes(a.to)) return 'Can\u2019t heal that scavenger.';
        spend(s, sc, { n: 1 });
        const t = getScav(s, a.to);
        t.hp = a.type === 'medkit' ? C.heat.maxHp : Math.min(C.heat.maxHp, t.hp + 1);
        if (a.type !== 'heal') {
          const k = SLOTS.find(k => slotGet(sc, k) === a.type);
          slotSet(sc, k, null); s.gearDiscard.push(a.type);
        }
        log(s, sc.name + ' patches up ' + (t === sc ? 'their own wounds' : t.name) + '.');
        return null;
      }
      case 'swap': {
        if (!SLOTS.includes(a.from) || !SLOTS.includes(a.to) || a.from === a.to) return 'Bad slots.';
        if (!sc.reorg && !spend(s, sc, { n: 1 }, true)) return 'Reorganizing costs 1 action.';
        sc.reorg = true; s.active = sc.id;
        const x = slotGet(sc, a.from), y = slotGet(sc, a.to);
        slotSet(sc, a.from, y); slotSet(sc, a.to, x);
        return null;
      }
      case 'trade': {
        // One action: rearrange both inventories freely (like the original's Trade action).
        // a.mine / a.theirs are the final 5-slot layouts [h0,h1,p0,p1,p2].
        const t = getScav(s, a.with);
        if (!t || t === sc || t.dead || t.escaped || t.cell !== sc.cell) return 'They need to be in your zone.';
        const norm = arr => Array.isArray(arr) && arr.length === 5 ? arr.map(x => x || null) : null;
        const A = norm(a.mine), B = norm(a.theirs);
        if (!A || !B) return 'Bad trade layout.';
        if ([...A, ...B].some(x => x && !C.gear[x])) return 'Unknown item.';
        const key = list => list.filter(Boolean).sort().join(',');
        if (key(inventory(sc).concat(inventory(t))) !== key(A.concat(B))) return 'Items don\u2019t match what you have.';
        const same = JSON.stringify(inventory(sc)) === JSON.stringify(A) && JSON.stringify(inventory(t)) === JSON.stringify(B);
        if (same) return null;
        if (!spend(s, sc, { n: 1 })) return 'Trading costs 1 action.';
        const diff = (from, to) => { const left = from.filter(Boolean); return to.filter(Boolean).filter(x => { const i = left.indexOf(x); if (i >= 0) { left.splice(i, 1); return false; } return true; }); };
        const gotMe = diff(inventory(sc), A), gotThem = diff(inventory(t), B);
        sc.hands = A.slice(0, 2); sc.pack = A.slice(2);
        t.hands = B.slice(0, 2); t.pack = B.slice(2);
        const nm = l => l.map(x => C.gear[x].name).join(', ');
        log(s, sc.name + ' trades with ' + t.name + (gotMe.length ? ': ' + sc.name + ' takes ' + nm(gotMe) : '') + (gotThem.length ? (gotMe.length ? ',' : ':') + ' ' + t.name + ' takes ' + nm(gotThem) : '') + (gotMe.length || gotThem.length ? '.' : ' (rearranged gear).'), 'loot');
        return null;
      }
      case 'give': {
        const t = getScav(s, a.to), item = slotGet(sc, a.from);
        if (!t || t.dead || t.cell !== sc.cell || t === sc) return 'They need to be in your zone.';
        if (!item) return 'Nothing in that slot.';
        const free = SLOTS.find(k => !slotGet(t, k));
        if (!free) return t.name + ' has no room.';
        if (!sc.reorg && !spend(s, sc, { n: 1 }, true)) return 'Trading costs 1 action.';
        sc.reorg = true; s.active = sc.id;
        slotSet(sc, a.from, null); slotSet(t, free, item);
        log(s, sc.name + ' hands the ' + C.gear[item].name + ' to ' + t.name + '.');
        return null;
      }
      case 'loot': {
        const b = (s.bodies || []).find(x => x.sid === a.body && x.cell === sc.cell && x.items.length);
        if (!b) return 'No body to search here.';
        if (hollowsIn(s, sc.cell).length) return 'Clear the Hollow out of this zone first.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        log(s, sc.name + ' searches ' + b.name + '\u2019s body: ' + b.items.map(i => C.gear[i].name).join(', ') + '.', 'loot');
        s.queue.push({ kind: 'items', sid: sc.id, items: b.items.slice(), body: b.sid });
        b.items = [];
        return null;
      }
      case 'discard': {
        const item = slotGet(sc, a.slot);
        if (!item) return 'Empty slot.';
        slotSet(sc, a.slot, null); s.gearDiscard.push(item);
        log(s, sc.name + ' drops the ' + C.gear[item].name + '.');
        return null;
      }
      case 'escape': {
        const o = options(s, sc);
        if (!o.escape) return o.escapeWhy || 'Stand on the EXIT to escape.';
        sc.escaped = true; sc.done = true; if (s.active === sc.id) s.active = null;
        log(s, sc.name + ' escapes through the EXIT. Safe.', 'win');
        if (!living(s).length) { finishOp(s); return null; }
        skipEmptyPlayers(s);
        return null;
      }
      /* ---------- Objects ---------- */
      case 'shoot': {
        const w = sc.hands[a.hand] && gear(sc.hands[a.hand]);
        const tg = objTargets(s, sc, a.hand).find(o => o.kind === a.kind && (o.kind === 'gas' ? o.cell === a.cell : o.id === a.id));
        if (!w || !tg) return 'No shot at that.';
        if (!spend(s, sc, cost(sc, 1, 'freeRanged'))) return 'Not enough actions.';
        if (w.loud) addRacket(s, sc.cell);
        const R = { id: (s.rollN = (s.rollN || 0) + 1), who: sc.name, sid: sc.id, weapon: w.name, object: tg.kind, from: sc.cell, to: tg.cell,
          dist: Math.max(0, los(s, sc.cell, tg.cell)), ff: [], before: {}, killed: {}, kills: 0, remaining: hollowsIn(s, tg.cell).length };
        if (tg.kind === 'gas') {
          s.lastRoll = Object.assign(R, { auto: true, hits: 1, result: 'The gas lights.' });
          log(s, sc.name + ' fires into the gas trail.', 'kill');
          lightTrail(s, s.gas[tg.cell], { by: sc });
          return null;
        }
        Object.assign(R, rollShot(s, sc, a.hand));
        if (tg.kind === 'car') {
          const c = getCar(s, tg.id);
          log(s, sc.name + ' fires at the car: ' + R.hits + '/' + R.dice + ' hit' + (R.first ? ' (Lucky reroll)' : '') + '.', 'kill');
          R.result = R.hits ? (R.hits * R.dmg) + ' damage to the car.' : 'Missed the car.';
          s.lastRoll = R;
          if (R.hits) { carHit(s, c, R.hits * R.dmg, { gun: true, by: sc }); if (c.wreck) R.result = 'BOOM! The car explodes.'; else if (c.gone) R.result = 'The empty car is wrecked and shoved aside.'; else R.result += ' ' + c.hp + ' HP left.'; }
        } else {
          s.lastRoll = R;
          if (R.hits) {
            s.items = s.items.filter(x => x.id !== tg.id);
            R.result = 'The gas can goes up!';
            log(s, sc.name + ' hits the gas can. It goes up!', 'kill');
            burnZone(s, tg.cell, { by: sc });
          } else { R.result = 'Missed the can.'; log(s, sc.name + ' fires at the gas can and misses.'); }
        }
        return null;
      }
      case 'smash': {
        const c = getCar(s, a.car), w = sc.hands[a.hand] && gear(sc.hands[a.hand]);
        if (!c || c.cell !== sc.cell || c.wreck) return 'No car here.';
        if (!w || w.kind !== 'melee') return 'You need a melee weapon in hand.';
        if (!c.alarm) return 'Its alarm is already gone.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        log(s, sc.name + ' smashes a window with the ' + w.name + '.');
        carAlarm(s, c);
        return null;
      }
      case 'sabotage': {
        const c = getCar(s, a.car), n = has(sc, 'locksmith') ? 1 : 2;
        if (!c || c.cell !== sc.cell || c.wreck || c.burning) return 'No car here.';
        if (c.sabotaged) return 'Already sabotaged.';
        if (!spend(s, sc, { n })) return 'Sabotage takes ' + n + ' actions.';
        c.sabotaged = true; c.alarm = false; c.hp = Math.min(c.hp, 1);
        log(s, sc.name + ' quietly guts the car: alarm cut, 1 HP left. One hit will set it off.');
        return null;
      }
      case 'brace': {
        const c = getCar(s, a.car);
        if (!c || c.cell !== sc.cell || c.wreck || c.burning) return 'No car here to push.';
        if (hollowsIn(s, sc.cell).length) return 'You can\u2019t brace with Hollow on you.';
        if (!braceSides(c).includes(a.side)) return 'You can\u2019t push it from that side.';
        if (sc.brace && sc.brace.car === c.id && sc.brace.side === a.side) return 'Already braced there.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        sc.brace = { car: c.id, side: a.side };
        log(s, sc.name + ' braces against the car, ready to push it ' + ({ N: 'south', S: 'north', E: 'west', W: 'east' })[a.side] + '.');
        return null;
      }
      case 'release': {
        if (!sc.brace) return 'Not braced.';
        sc.brace = null;
        return null;
      }
      case 'push': {
        const c = sc.brace && getCar(s, sc.brace.car);
        if (!c || c.wreck || c.burning) return 'Brace against a car first.';
        if (hollowsIn(s, sc.cell).length) return 'You can\u2019t push with Hollow on you.';
        const side = sc.brace.side, dir = OPP[side];
        if (actionsLeft(sc) < 1) return 'Not enough actions.';
        const crew = pushersOf(s, c, side).filter(x => x !== sc && poolOf(s, x) > 0).slice(0, 2);
        if (!crew.length) return 'It takes two braced on the same side, each with an action to spend.';
        const team = [sc].concat(crew), steps = team.length >= 3 ? 2 : 1;
        let moved = 0;
        for (let i = 0; i < steps; i++) {
          const d = pushDest(s, c, dir);
          if (!d) break;
          const crossed = d.cell !== c.cell;
          c.cell = d.cell; c.spot = d.spot; moved++;
          if (crossed) team.forEach(x => { x.cell = d.cell; trailStep(s, x, d.cell); });
          if (hollowsIn(s, c.cell).length) break;      // pushed in among Hollow: it stops there
        }
        if (!moved) return 'The car won\u2019t budge that way.';
        team.forEach(x => drawFrom(s, x, sc));
        log(s, team.map(x => x.name).join(' and ') + ' push the car ' + ({ N: 'north', S: 'south', E: 'east', W: 'west' })[dir] + (moved > 1 ? ' two spots' : '') + '.');
        return null;
      }
      case 'wick': {
        const c = getCar(s, a.car);
        if (!c || c.cell !== sc.cell || c.wreck || c.burning || c.gas <= 0) return 'No gas to take here.';
        if (sc.pour) return 'Finish the trail you\u2019re laying first.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        c.gas--;
        startTrail(s, sc);
        log(s, sc.name + ' sucks gas out of the car and starts spitting a wick: the next 2 zones they enter get gas.');
        return null;
      }
      case 'fill': {
        const c = getCar(s, a.car), item = slotGet(sc, a.slot);
        if (!c || c.cell !== sc.cell || c.wreck || c.burning || c.gas <= 0) return 'No gas to take here.';
        if (!isCan(item) || canGas(item) >= 2) return 'You need a gas can with room in it.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        c.gas--; slotSet(sc, a.slot, K().canFor(canGas(item) + 1));
        log(s, sc.name + ' siphons 1 gas into the can (' + (canGas(item) + 1) + ' of 2). The car has ' + c.gas + ' left.');
        return null;
      }
      case 'pour': {
        const item = slotGet(sc, a.slot);
        if (a.slot !== 'h0' && a.slot !== 'h1') return 'The can must be in your hand.';
        if (!isCan(item) || canGas(item) < 1) return 'That can is empty.';
        if (sc.pour) return 'Finish the trail you\u2019re laying first.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        slotSet(sc, a.slot, K().canFor(canGas(item) - 1));
        startTrail(s, sc);
        log(s, sc.name + ' starts pouring a gas trail: this zone and the next 2 they enter.');
        return null;
      }
      case 'drop': {
        const item = slotGet(sc, a.slot);
        if (!item) return 'Empty slot.';
        slotSet(sc, a.slot, null);
        s.items.push({ id: s.nItem++, cell: sc.cell, item });
        log(s, sc.name + ' drops the ' + K().gear[item].name + '.');
        return null;
      }
      case 'pickup': {
        const it = (s.items || []).find(x => x.id === a.item && x.cell === sc.cell);
        if (!it) return 'Nothing to pick up here.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        s.items = s.items.filter(x => x !== it);
        log(s, sc.name + ' picks up the ' + K().gear[it.item].name + '.', 'loot');
        s.queue.push({ kind: 'items', sid: sc.id, items: [it.item] });
        return null;
      }
      case 'putdown': {
        const b = (s.bodies || []).find(x => x.sid === a.body && x.cell === sc.cell && !x.downed);
        if (!b) return 'No body to put down here.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        b.downed = true;
        log(s, sc.name + ' makes sure ' + b.name + ' won\u2019t get back up.');
        return null;
      }
      case 'pick': {
        if (!has(sc, 'locksmith')) return 'Only a locksmith can pick that lock.';
        if (!lockedDoorsNear(s, sc).includes(a.door)) return 'No padlocked door there.';
        if (!spend(s, sc, { n: 3 })) return 'Picking the lock takes 3 actions.';
        const c = a.door.split('-').map(Number).find(c => s.map.cells[c].t === 'room' && s.map.buildings[s.map.cells[c].b].locked != null);
        const b = s.map.buildings[s.map.cells[c].b];
        const ko = (s.objs || [])[b.locked];
        b.locked = null; if (ko && ko.type === 'key') ko.done = true;
        log(s, sc.name + ' picks the padlocks on the ' + b.name + '. No keycard needed.', 'loot');
        return null;
      }
      case 'terminal': {
        const t = (s.terminals || []).find(x => x.id === a.t && x.cell === sc.cell);
        if (!t) return 'No terminal here.';
        if (t.used === s.round) return 'That terminal has been worked this round.';
        const n = has(sc, 'locksmith') ? 1 : 2;
        if (actionsLeft(sc) < n) return 'Working the terminal takes ' + n + ' actions.';
        let msg = null;
        if (t.bridge != null) {
          const br = s.bridges[t.bridge];
          if (!br) return 'This terminal isn\u2019t wired to anything.';
          if (!powered(s)) return 'No power. Get the generator running.';
          if (a.op === 'lower') {
            if (br.lowered || br.pending) return 'The bridge is already coming down.';
            br.progress++; t.used = s.round;
            if (br.progress >= 2) { br.pending = 'lower'; msg = 'The bridge comes down at the end of this round.'; }
            else msg = 'The bridge starts to lower (1 of 2). Work the terminal again next round.';
          } else if (a.op === 'raise') {
            if (!br.lowered || br.pending) return 'The bridge isn\u2019t down.';
            br.pending = 'raise'; t.used = s.round; msg = 'The bridge rises at the end of this round. Anything on it falls.';
          } else return 'Unknown terminal command.';
        } else {
          const tr = (s.trains || []).find(x => x.track === t.track);
          if (!tr || tr.none) return 'No train runs on this line.';
          if (a.op === 'hold') { if (!tr.here) return 'No train in the station.'; tr.leaveAfter = Math.max(tr.leaveAfter || s.round, s.round) + 1; msg = 'The train is held one more round.'; }
          else if (a.op === 'call') { if (tr.here) return 'The train is already here.'; if (tr.called) return 'A train is already called.'; tr.called = true; msg = 'A train is called: it pulls in at the end of this round' + ((s.barricades || []).some(b => s.map.cells[b.cell].t === 'rail' && tkOf(s, b.cell) === t.track) ? ', once the track is clear.' : '.'); }
          else if (a.op === 'send') { if (!tr.here) return 'No train in the station.'; tr.leaveAfter = s.round; msg = 'The train will leave at the end of this round (not with anyone aboard).'; }
          else return 'Unknown terminal command.';
          t.used = s.round;
        }
        spend(s, sc, { n });
        log(s, sc.name + ' works the terminal. ' + msg);
        return null;
      }
      case 'fuel': {
        const g = (s.gens || []).find(x => x.id === a.g && x.cell === sc.cell), item = slotGet(sc, a.slot);
        if (!g) return 'No generator here.';
        if (!isCan(item) || canGas(item) < 1) return 'You need a gas can with gas in it.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        slotSet(sc, a.slot, K().canFor(canGas(item) - 1));
        const was = g.fuel; g.fuel += 3;
        log(s, sc.name + (was ? ' tops up the generator (' + g.fuel + ' rounds).' : ' pours gas into the generator. It coughs into life: power for ' + g.fuel + ' rounds, and it\u2019s loud.'), 'warn');
        return null;
      }
      case 'board': {
        const b = (s.boats || [])[a.boat];
        if (!b || !neighbors(s, sc.cell).includes(b.cell) || !isLand(s, sc.cell)) return 'No boat beside you.';
        if (!(s.docks || []).includes(sc.cell)) return 'You can only get in from a dock.';
        if (boatCrew(s, b).length >= 2) return 'The boat only seats two.';
        if (hollowsIn(s, sc.cell).length) return 'You can\u2019t get in with Hollow on you.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        sc.cell = b.cell; sc.boat = b.id; sc.brace = null; sc.pour = null;
        log(s, sc.name + ' climbs into the boat.');
        return null;
      }
      case 'disembark': {
        const b = sc.boat != null && s.boats[sc.boat];
        if (!b) return 'Not in a boat.';
        if (!neighbors(s, b.cell).includes(a.to) || !isLand(s, a.to) || !walkable(s, a.to) || edge(s, b.cell, a.to) !== 'open' || barrAt(s, a.to)) return 'You can\u2019t get out there.';
        if (!(s.docks || []).includes(a.to)) return 'You can only get out onto a dock.';
        if (hollowsIn(s, a.to).length) return 'Hollow are waiting there.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        sc.boat = null; sc.cell = a.to;
        log(s, sc.name + ' climbs out of the boat.');
        return null;
      }
      case 'row': {
        const b = sc.boat != null && s.boats[sc.boat];
        if (!b) return 'Not in a boat.';
        const to = a.to, x = s.map.cells[to];
        if (!neighbors(s, b.cell).includes(to) || !x || x.t !== 'water' || s.boats.some(o => o !== b && o.cell === to)) return 'Can\u2019t row there.';
        // It takes two to row. Each stroke spends an action, yours first, then your partner's.
        const crew = boatCrew(s, b);
        if (crew.length < 2) return 'It takes two to row the boat.';
        if (actionsLeft(sc) >= 1) spend(s, sc, { n: 1 });
        else { const p = crew.find(y => y !== sc && poolOf(s, y) > 0); if (!p) return 'Nobody aboard has an action left.'; drawFrom(s, p, null); s.active = sc.id; sc.acted = true; }
        b.cell = to; crew.forEach(y => { y.cell = to; });
        return null;
      }
      case 'rope': {
        return 'The boat has no rope: it only moves when two people row it.';
        const b = (s.boats || [])[a.boat];
        if (!b || !(s.docks || []).includes(sc.cell)) return 'You need to be on a dock.';
        if (boatCrew(s, b).length) return 'Someone is in the boat.';
        const berth = neighbors(s, sc.cell).find(n => s.map.cells[n].t === 'water');
        if (berth == null) return 'This dock has no water beside it.';
        if (b.cell === berth) return 'The boat is already here.';
        if (!spend(s, sc, { n: 1 })) return 'Not enough actions.';
        b.cell = berth;
        log(s, sc.name + ' hauls the empty boat back to the dock by its rope.');
        return null;
      }
      case 'end': {
        // Braced against a car or in a boat: what you didn't spend stays usable for pushing or rowing this round.
        sc.bank = sc.brace || sc.boat != null ? actionsLeft(sc) : 0;
        sc.done = true; if (s.active === sc.id) s.active = null;
        skipEmptyPlayers(s);
        return null;
      }
    }
    return 'Unknown action.';
  }

  function resolvePending(s, a) {
    const p = s.queue[0];
    if (!p) return 'Nothing to choose.';
    const sc = getScav(s, p.sid);
    if (a.type === 'perk') {
      if (p.kind !== 'perk' || !p.options.includes(a.choice)) return 'Not an option.';
      sc.perks.push(a.choice);
      log(s, sc.name + ' takes ' + K().perks[a.choice].name + '.', 'heat');
      s.queue.shift();
      return null;
    }
    if (a.type === 'dive') {
      if (p.kind !== 'dive') return 'Not a dive.';
      if (a.cell != null) {
        if (!p.cells.includes(a.cell)) return 'Can\u2019t dive there.';
        sc.cell = a.cell; sc.brace = null;
        log(s, sc.name + ' dives clear of the burning car.');
      }
      s.queue.shift();
      return null;
    }
    if (p.kind !== 'items') return 'Not choosing items.';
    const item = p.items[0];
    const body = p.body && (s.bodies || []).find(b => b.sid === p.body);
    const drop = it => { if (body) body.items.push(it); else s.gearDiscard.push(it); };
    if (a.slot === 'discard') { if (isKeycard(item) && !body) return 'Keep the keycard: make room for it in a slot.'; drop(item); }
    else {
      if (!SLOTS.includes(a.slot)) return 'Bad slot.';
      const old = slotGet(sc, a.slot);
      if (isKeycard(old) && !body) return 'That slot holds the keycard. Pick another.';
      if (old) drop(old);
      slotSet(sc, a.slot, item);
    }
    p.items.shift();
    if (!p.items.length) s.queue.shift();
    return null;
  }

  g.DZ = {
    newGame, apply, hollowStep, shotPreview, validateOp, autoBrief, trainHere, trainRoute, trainCfg, migrate, normSpawn, spawnWhere, barrAt, lootTable, doorLocked, objAt, bonusObjs, bonusDone, charDef, rotBlock, tileDef, tileSizeOf, hollowHp, hollowMaxHp, cratesDone, exitOpen, bridgeGoalDone, finishOp, options, canControl, rangedTargets, moveTargets, doorTargets, doorTool,
    los, edge, ek, neighbors, hollowsIn, scavIn, tierOf, teamTier, maxActions, actionsLeft,
    herdBody, herdForecast, herdPath, blastRing, gasNetwork, blastPreview, firePreview, objTargets, getCar, carEdge, walkable, bridgeDown, canGas, isCan, braceSides, burnable, dirTo, roadCell,
    currentPlayer, order, inventory, slotGet, has, getScav, living, SLOTS, buildMap,
    isKeycard, keyObj, carriesKeyFor, keysDone, lockedBuildingOf,
    content: K
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
