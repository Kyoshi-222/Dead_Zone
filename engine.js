/* Dead Zone — rules engine v0.19.0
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
    return { w, h, cells, doors, buildings, tile: B, rail, railDir, cars, trainDoors, railEnds, tracks, crossings, halls };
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
    const d = m.doors[ek(a, b)];
    if (d) return d.open ? 'door-open' : 'door';
    // Halls (building corridors) are open to each other, walled off from the outdoors except through doors.
    if (A.t === 'street' && B.t === 'street') return (A.f === 'hall') === (B.f === 'hall') ? 'open' : 'wall';
    if (A.t === 'room' && B.t === 'room' && A.b === B.b) return 'open';
    return 'wall';
  }
  const edgePass = (s, a, b) => { const e = edge(s, a, b); return e === 'open' || e === 'door-open'; };
  // Barricades block a zone completely until they're burned or battered down.
  const passable = (s, a, b) => edgePass(s, a, b) && !barrAt(s, a) && !barrAt(s, b);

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
    return { brief: sent.join(' '), tips: tips.slice(0, 8) };
  }

  /* ---------- Queries ---------- */
  // "living" = still on the board: not dead and not escaped.
  const living = s => s.scav.filter(x => !x.dead && !x.escaped);
  const scavIn = (s, cell) => s.scav.filter(x => !x.dead && !x.escaped && x.cell === cell);
  const hollowMaxHp = type => K().hollows[type].hp || 1;
  const hollowHp = h => (h.hp == null ? hollowMaxHp(h.type) : h.hp);
  const cratesDone = s => s.crates.filter(c => c.taken).length >= s.cratesNeeded;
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
  const gear = id => K().gear[id];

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
  const objAt = (s, cell) => (s.objs || []).find(o => !o.done && o.cell === cell);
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
    // Spawn points fire once. In a corridor: when a door into it first opens. In a room: when its building opens
    // (instead of that room's random draw). In the open, or anywhere already open at the start: on the board from turn one.
    s.spawns = (op.spawns || []).map(normSpawn).map(p => ({ cell: cid(p.cell), act: p.act, mix: p.mix, used: false, where: spawnWhere(s.map, cid(p.cell)) }));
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
    s.scav = o.picks.map(p => {
      const r = C.roster.find(x => x.id === p.id);
      return { id: r.id, name: r.name, role: r.role, color: r.color, owner: p.owner, cell: cid(op.start),
        hp: C.heat.maxHp, xp: 0, hands: [r.gear[0] || null, r.gear[1] || null], pack: [null, null, null],
        perks: [r.start], used: 0, done: false, acted: false, freeUsed: {}, scavenged: false, reorg: false,
        toughUsed: false, dead: false, escaped: false };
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
    log(s, op.name + ' begins. ' + op.brief, 'sys');
    const dealt = Object.keys(s.kitDealt).map(id => getScav(s, id).name + ': ' + s.kitDealt[id].map(g => C.gear[g].name).join(' + ')).join('; ');
    if (dealt) log(s, 'Starter kit dealt \u2014 ' + dealt + '.', 'loot');
    // Spawn points in the open, or in a corridor/building the squad starts in: their Hollow are already here.
    const early = s.spawns.filter(p => p.where === 'open' || (p.where === 'hall' && s.map.halls[s.map.cells[p.cell].hn] && s.map.halls[s.map.cells[p.cell].hn].opened) ||
      (p.where === 'room' && s.map.buildings[s.map.cells[p.cell].b].opened));
    if (early.length) { log(s, 'The Hollow are already here.', 'warn'); early.forEach(p => fireSpawn(s, p, false)); s.fx = []; }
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

  function wound(s, sc, fromHollow) {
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
      // The body stays where they fell, carrying everything they had. Teammates can search it.
      const items = inventory(sc).filter(Boolean);
      (s.bodies = s.bodies || []).push({ sid: sc.id, name: sc.name, cell: sc.cell, items });
      sc.hands = [null, null]; sc.pack = [null, null, null];
      const left = living(s).length;
      log(s, sc.name + ' is dragged down by the Hollow.' + (items.length ? ' Their gear lies with the body.' : '') + (left && !s.loseOnAnyDeath ? ' ' + left + ' scavenger' + (left > 1 ? 's' : '') + ' left.' : ''), 'death');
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
    let pool = [...cells].filter(c => los(s, h.cell, c) >= 0);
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
    const here = scavIn(s, h.cell);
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
      if (opts.length) { h.cell = opts[ri(s, opts.length)]; return; }
    }
    // No open way to anyone: batter at a barricade in the way.
    if (!(s.barricades || []).length) return;
    const thru = bfsThru(s, h.cell), tgt = t != null && thru[t] < Infinity ? t
      : living(s).map(x => x.cell).concat(Object.keys(s.racket).filter(c => s.racket[c] > 0).map(Number)).filter(c => thru[c] < Infinity).sort((a, b) => thru[a] - thru[b])[0];
    if (tgt == null) return;
    const back = bfsThru(s, tgt);
    const step = neighbors(s, h.cell).filter(n => edgePass(s, h.cell, n) && back[n] === back[h.cell] - 1);
    const bar = step.map(n => barrAt(s, n)).find(Boolean);
    if (bar) {
      const dmg = { brute: 2, behemoth: 4 }[h.type] || 1;
      bar.hp -= dmg;
      if (bar.hp <= 0) { s.barricades = s.barricades.filter(b => b !== bar); log(s, 'A ' + K().hollows[h.type].name + ' smashes through a barricade!', 'warn'); s.fx.push({ kind: 'breach', cell: bar.cell }); }
      else log(s, 'A ' + K().hollows[h.type].name + ' batters a barricade (' + bar.hp + ' of 4 left).', 'warn');
    } else if (step.length) h.cell = step[ri(s, step.length)];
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
    while (q.length) { const x = q.shift(); for (const n of neighbors(s, x)) if (dist[n] === Infinity && edgePass(s, x, n)) { dist[n] = dist[x] + 1; q.push(n); } }
    return dist;
  }

  function hollowStep(s) {
    if (!s.trains) migrate(s);
    s.fx = [];
    if (s.phase !== 'hollows') return null;
    if (!s.hsteps) {
      s.hsteps = ['act', 'sprint'];
      s.breaches.forEach((b, i) => { if (b.active && (s.map.cells[b.cell].t !== 'rail' || trainHere(s, b.cell))) s.hsteps.push('spawn:' + i); });
      s.hsteps.push('end');
      s.scav.forEach(x => { x.toughUsed = false; });
      log(s, 'The Hollow move.', 'round');
    }
    const step = s.hsteps.shift();
    if (step === 'act') s.hollows.slice().forEach(h => hollowAct(s, h));
    else if (step === 'sprint') s.hollows.filter(h => h.type === 'sprinter').forEach(h => hollowAct(s, h));
    else if (step.startsWith('spawn:')) {
      const b = s.breaches[+step.split(':')[1]];
      s.fx.push({ kind: 'breach', cell: b.cell });
      resolveSurge(s, b.cell, false);
    } else if (step === 'end') endRound(s);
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
    // Regenerating Hollow (content flag) shrug off their wounds between rounds.
    const healed = s.hollows.filter(h => K().hollows[h.type].regen && hollowHp(h) < hollowMaxHp(h.type));
    healed.forEach(h => { h.hp = hollowMaxHp(h.type); });
    if (healed.length) log(s, healed.length === 1 ? 'The wounded ' + K().hollows[healed[0].type].name + ' heals back to full.' : healed.length + ' wounded Hollow heal back to full.', 'warn');
    s.racket = {};
    s.round++;
    s.point = (s.point + 1) % s.players.length;
    s.turn = 0;
    s.scav.forEach(x => { x.used = 0; x.done = !!x.escaped; x.acted = false; x.freeUsed = {}; x.scavenged = false; x.reorg = false; });
    s.active = null;
    s.phase = 'players';
    log(s, roundMsg(s), 'round');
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
      sc.owner === currentPlayer(s) && (s.active == null || s.active === sc.id);
  }

  function cost(sc, base, freeKey) {
    return freeKey && has(sc, freeKey) && !sc.freeUsed[freeKey] ? { n: base - 1, free: freeKey } : { n: base, free: null };
  }
  function spend(s, sc, c, isReorg) {
    if (actionsLeft(sc) < c.n) return false;
    sc.used += c.n;
    if (c.free) sc.freeUsed[c.free] = true;
    sc.acted = true;
    s.active = sc.id;
    if (!isReorg) sc.reorg = false;
    return true;
  }

  function moveTargets(s, sc) {
    const out = [];
    const extra = has(sc, 'slippery') ? 0 : hollowsIn(s, sc.cell).length;
    const c = cost(sc, 1 + extra, 'freeMove');
    openNeighbors(s, sc.cell).forEach(n => {
      out.push({ cell: n, cost: c.n });
      if (has(sc, 'sprint') && !hollowsIn(s, n).length)
        openNeighbors(s, n).forEach(m => { if (m !== sc.cell && !out.some(o => o.cell === m)) out.push({ cell: m, cost: c.n, via: n }); });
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
    if (!doorTool(sc) || actionsLeft(sc) < 1) return [];
    return neighbors(s, sc.cell).map(n => ek(sc.cell, n)).filter(k => s.map.doors[k] && !s.map.doors[k].open && !doorLocked(s, k));
  }
  function lockedDoorsNear(s, sc) {
    return neighbors(s, sc.cell).map(n => ek(sc.cell, n)).filter(k => s.map.doors[k] && !s.map.doors[k].open && doorLocked(s, k));
  }

  function rangedTargets(s, sc, hand) {
    const wid = sc.hands[hand], w = wid && gear(wid);
    if (!w || w.kind !== 'ranged') return [];
    if (cost(sc, 1, 'freeRanged').n > actionsLeft(sc)) return [];
    const out = [];
    s.map.cells.forEach((_, c) => {
      const d = los(s, sc.cell, c);
      if (d < w.range[0] || d > w.range[1] || d < 0) return;
      if (!w.lure && !hollowsIn(s, c).length) return;
      if (w.fire && scavIn(s, c).length) return;
      out.push(c);
    });
    if (w.fire) (s.barricades || []).forEach(b => { const d = fireReach(s, sc.cell, b.cell); if (d >= w.range[0] && d <= w.range[1] && d >= 0 && !out.includes(b.cell)) out.push(b.cell); });
    return out;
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
      escape: sc.cell === s.exit && cratesDone(s) && !H,
      escapeWhy: sc.cell !== s.exit ? '' : !cratesDone(s) ? 'Take all ' + s.cratesNeeded + ' crates first' : H ? 'Clear the Hollow off the EXIT first' : ''
    };
  }

  /* ---------- Combat ---------- */
  /* What a shot into a zone would do, for the UI preview: the order hits land in, and hits needed to clear. */
  function shotPreview(s, sc, hand, target) {
    const C = K(), w = gear(sc.hands[hand]);
    if (!w) return null;
    if (w.lure) return { lure: true, order: [], total: 0, friends: [] };
    if (w.fire && barrAt(s, target)) return { barricade: true, fire: true, order: [], total: 0, friends: [] };
    const melee = w.kind === 'melee', dmg = (w.dmg || 0) + (melee ? perkCount(sc, 'meleeDmg') : 0);
    const list = hollowsIn(s, target).slice().sort((a, b) => C.hollows[a.type].hitOrder - C.hollows[b.type].hitOrder || hollowHp(a) - hollowHp(b) || a.id - b.id);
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
        if (dmg >= T.tough || before - dmg <= 0) { h.hp = 0; kills.push(h); left.splice(left.indexOf(h), 1); if (chips[h.id]) chips[h.id].to = 0; return; }
        h.hp = before - dmg;
        (chips[h.id] = chips[h.id] || { type: h.type, from: before }).to = h.hp;
      };
      if (melee) {
        // Melee picks targets: finish anything that dies to this hit (most dangerous first), else chip the most wounded big one.
        const pref = ['behemoth', 'sprinter', 'brute', 'shambler'];
        for (let i = 0; i < hits; i++) {
          if (!left.length) { spare++; continue; }
          const dies = left.filter(h => dmg >= C.hollows[h.type].tough || hollowHp(h) <= dmg).sort((a, b) => pref.indexOf(a.type) - pref.indexOf(b.type));
          strike(dies[0] || left.slice().sort((a, b) => hollowHp(a) - hollowHp(b))[0]);
        }
      } else {
        // Ranged follows the hit order; within a rank, the most wounded first.
        const ord = () => left.sort((a, b) => C.hollows[a.type].hitOrder - C.hollows[b.type].hitOrder || hollowHp(a) - hollowHp(b) || a.id - b.id);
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
    kills.forEach(k => { xp += C.hollows[k.type].heat; s.fx.push({ kind: 'kill', cell: k.cell, type: k.type }); });
    s.kills = (s.kills || 0) + kills.length;
    s.hollows = s.hollows.filter(h => !kills.includes(h));
    if (w.loud) addRacket(s, sc.cell);
    if (w.consumed) { sc.hands[hand] = null; s.gearDiscard.push(wid); }
    if (xp) gainHeat(s, sc, xp);
  }
  function addRacket(s, cell) { s.racket[cell] = (s.racket[cell] || 0) + 1; }

  /* ---------- Apply an action. Returns null on success, or an error string. ---------- */
  function apply(s, a) {
    if (!s.trains) migrate(s);
    const err = applyAction(s, a);
    // Whatever happened (a death in the squad's turn, say), move on if the current player has nobody left to act.
    if (!err && s.phase === 'players' && !s.queue.length && (s.active == null || !canControl(s, getScav(s, s.active)))) { if (s.active != null && getScav(s, s.active).dead) s.active = null; skipEmptyPlayers(s); }
    return err;
  }
  function applyAction(s, a) {
    s.fx = [];
    const C = K();
    if (a.type === 'perk' || a.type === 'place') return resolvePending(s, a);
    if (s.phase !== 'players') return 'Not the scavengers\u2019 phase.';
    if (s.queue.length) return 'Finish the current choice first.';
    const sc = getScav(s, a.sid);
    if (a.type === 'select') {
      if (!sc || sc.dead || sc.done || sc.owner !== currentPlayer(s)) return 'Can\u2019t pick that scavenger now.';
      if (s.active != null && s.active !== sc.id) return 'Finish ' + getScav(s, s.active).name + '\u2019s activation first.';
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
        sc.cell = a.to;
        log(s, sc.name + ' moves' + (t.via != null ? ' two zones' : '') + (c.n > 1 ? ' (fought free, ' + c.n + ' actions)' : '') + '.');
        return null;
      }
      case 'door': {
        const d = s.map.doors[a.door];
        if (d && !d.open && doorLocked(s, a.door)) return 'That door is locked. Find the keycard.';
        if (!d || d.open || !doorTargets(s, sc).includes(a.door)) return 'Can\u2019t open that door.';
        const tool = doorTool(sc);
        spend(s, sc, { n: 1 });
        d.open = true;
        log(s, sc.name + ' opens a door with the ' + tool.name + (tool.loud ? ' \u2014 loudly.' : ', quietly.'));
        if (tool.loud) addRacket(s, sc.cell);
        a.door.split('-').map(Number).forEach(c => {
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
        gainHeat(s, sc, 5);
        return null;
      }
      case 'objective': {
        const o = objAt(s, sc.cell);
        if (!o || left < 1) return 'Nothing to take here.';
        spend(s, sc, { n: 1 });
        o.done = true;
        if (o.type === 'key') {
          const b = o.locks != null && s.map.buildings[o.locks];
          if (b) { b.locked = null; log(s, sc.name + ' takes the ' + o.name + '. The ' + b.name + ' is unlocked.', 'loot'); }
          else log(s, sc.name + ' takes the ' + o.name + '.', 'loot');
        } else if (o.type === 'stash') {
          log(s, sc.name + ' cracks open the ' + o.name + ': ' + o.reward.map(g => C.gear[g].name).join(', ') + '.', 'loot');
          s.queue.push({ kind: 'items', sid: sc.id, items: o.reward.slice() });
        } else if (o.type === 'survivor') {
          const r = charDef(o.who);
          const x = { id: o.who, name: r.name, role: r.role, color: r.color, owner: sc.owner, cell: sc.cell, hp: C.heat.maxHp, xp: 0,
            hands: [r.gear[0] || null, r.gear[1] || null], pack: [null, null, null], perks: [r.start], used: 0, done: true, acted: false, freeUsed: {},
            scavenged: false, reorg: false, toughUsed: false, dead: false, escaped: false, rescued: true };
          s.scav.push(x); o.sid = x.id;
          log(s, sc.name + ' finds ' + r.name + ' (' + r.role.toLowerCase() + ') alive. ' + r.name + ' joins the squad and acts from next round. Get them out!', 'loot');
        }
        wakeBreaches(s, b => b.activateOnObj === o.i);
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
        sc.escaped = true; sc.done = true; s.active = null;
        log(s, sc.name + ' escapes through the EXIT. Safe.', 'win');
        if (!living(s).length) { finishOp(s); return null; }
        skipEmptyPlayers(s);
        return null;
      }
      case 'end': {
        sc.done = true; s.active = null;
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
    if (p.kind !== 'items') return 'Not choosing items.';
    const item = p.items[0];
    const body = p.body && (s.bodies || []).find(b => b.sid === p.body);
    const drop = it => { if (body) body.items.push(it); else s.gearDiscard.push(it); };
    if (a.slot === 'discard') drop(item);
    else {
      if (!SLOTS.includes(a.slot)) return 'Bad slot.';
      const old = slotGet(sc, a.slot);
      if (old) drop(old);
      slotSet(sc, a.slot, item);
    }
    p.items.shift();
    if (!p.items.length) s.queue.shift();
    return null;
  }

  g.DZ = {
    newGame, apply, hollowStep, shotPreview, validateOp, autoBrief, trainHere, trainRoute, trainCfg, migrate, normSpawn, spawnWhere, barrAt, lootTable, doorLocked, objAt, bonusObjs, bonusDone, charDef, rotBlock, tileDef, tileSizeOf, hollowHp, hollowMaxHp, cratesDone, finishOp, options, canControl, rangedTargets, moveTargets, doorTargets, doorTool,
    los, edge, ek, neighbors, hollowsIn, scavIn, tierOf, teamTier, maxActions, actionsLeft,
    currentPlayer, order, inventory, slotGet, has, getScav, living, SLOTS, buildMap,
    content: K
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
