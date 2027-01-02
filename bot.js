/* Dead Zone — bots v0.29.2
   Simple, readable bots for watching the flow of an op and for testing ops in bulk.
   A bot never cheats: it only uses DZ.options() and the same actions a player can take, and it says why it
   did each thing. It plays sensibly but simply — it grabs objectives, fights what's in reach, heals, keeps
   out of fire and the herd's path, pushes a car out of its way with a friend, rows the boat, burns barricades
   that block its road, and heads for the EXIT once the crates are in. It doesn't plan multi-step tricks
   (gas wicks, car bombs, the generator-and-bridge job). */
(function (g) {
  'use strict';
  const D = () => g.DZ, C = () => g.DZ_CONTENT;
  const INF = 1e9;
  const TUNE = (typeof process !== 'undefined' && process.env && process.env.BOT_TUNE) ? JSON.parse(process.env.BOT_TUNE) : {};
  const DIRN = { N: 'north', E: 'east', S: 'south', W: 'west' };
  const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };

  /* ---------- reading the board ---------- */
  const gear = id => id && C().gear[id];
  const herdSet = s => new Set(s.herd && s.herd.state === 'moving' ? D().herdBody(s).zones : []);
  const squadHas = (s, pred) => s.scav.some(x => !x.dead && !x.escaped && D().inventory(x).some(i => pred(gear(i) || {})));
  const weaponScore = w => {
    if (!w || (w.kind !== 'melee' && w.kind !== 'ranged') || w.lure) return 0;
    if (w.fire) return 3;
    const p = Math.max(0, 7 - (w.acc || 6)) / 6;
    return (w.dice || 1) * p * (w.dmg || 1) * (w.kind === 'ranged' ? 1.25 : 1) + ((w.dmg || 1) >= 2 ? 0.8 : 0);
  };

  // Cost of standing in / stepping into a zone: Hollow, the herd, fire and the herd's next hits all weigh in.
  function danger(s, c, hz, fc) {
    return D().hollowsIn(s, c).length * 3 + (hz.has(c) ? 8 : 0) + (s.fires && s.fires[c] ? 25 : 0) + (fc[c] || 0) * 4;
  }

  /* ---------- threat: what a zone costs you if you end your activation there ----------
     Every Hollow in the zone bites once in the Hollow phase. Shamblers next door only walk in (no bite this
     phase), but Sprinters next door walk in AND bite. Fire and the herd add their own. */
  function threatAt(s, sc, c, fc) {
    const d = D();
    let t = d.hollowsIn(s, c).filter(h => h.type !== 'fallen' || true).length;
    d.neighbors(s, c).forEach(n => {
      if (d.edge(s, c, n) === 'wall' || d.edge(s, c, n) === 'door') return;
      d.hollowsIn(s, n).forEach(h => { if (h.type === 'sprinter' || (h.type === 'fallen' && h.trace === 'sprint')) t += 1; });
    });
    if (s.fires && s.fires[c]) t += 2;
    if (fc && fc[c]) t += fc[c];
    return t;
  }
  // How many of a zone's Hollow this weapon can kill at all (a damage-1 weapon only chips a Brute).
  function killableBy(s, sc, h, cell) {
    const d = D(), w = gear(sc.hands[h]);
    if (!w) return 0;
    const melee = w.kind === 'melee', dmg = w.fire ? 9 : w.dmg + (melee && d.perkCount ? d.perkCount(sc, 'meleeDmg') : 0);
    return d.hollowsIn(s, cell).filter(x => x.type === 'behemoth' ? dmg >= 3 : (dmg >= C().hollows[x.type].tough || d.hollowHp(x) <= dmg)).length;
  }
  // What's still standing in a zone after spending `acts` actions fighting there with the best weapon in hand.
  function afterFight(s, sc, cell, acts) {
    const d = D(), fake = Object.assign({}, sc, { cell });
    const n = d.hollowsIn(s, cell).length;
    let best = { left: n, unk: n };
    [0, 1].forEach(h => {
      const w = gear(sc.hands[h]);
      if (!w || w.lure || w.fire || !(w.kind === 'melee' || (w.kind === 'ranged' && (w.range || [0])[0] === 0))) return;
      const k = killableBy(s, fake, h, cell), e = expKills(s, fake, h, cell);
      const left = (n - k) + Math.max(0, k - e * Math.max(0, acts));
      if (left < best.left) best = { left, unk: n - k };
    });
    return best;
  }
  // Expected kills from one attack with this hand on this zone's Hollow.
  function expKills(s, sc, h, cell) {
    const d = D(), w = gear(sc.hands[h]);
    if (!w || w.lure) return 0;
    const H = d.hollowsIn(s, cell);
    if (!H.length) return 0;
    if (w.fire) return H.filter(x => x.type !== 'behemoth' || true).length;
    const dual = w.dual && sc.hands[0] === sc.hands[1];
    const melee = w.kind === 'melee';
    const dice = (w.dice + (d.perkCount ? d.perkCount(sc, melee ? 'meleeDie' : 'rangedDie') : 0)) * (dual ? 2 : 1);
    const acc = melee ? w.acc : Math.max(2, w.acc - (d.has(sc, 'steadyAim') ? 1 : 0));
    const p = Math.max(0, 7 - acc) / 6, dmg = w.dmg + (melee && d.perkCount ? d.perkCount(sc, 'meleeDmg') : 0);
    const killable = H.filter(x => dmg >= C().hollows[x.type].tough || d.hollowHp(x) <= dmg).length;
    const chip = H.length - killable;
    return Math.min(killable, dice * p) + (killable ? 0 : Math.min(chip, dice * p * 0.25));
  }
  function bestHit(s, sc, o, cell) {
    const d = D(), hands = [];
    if (cell === sc.cell) o.melee.forEach(h => hands.push(h));
    o.ranged.forEach(h => { const w = gear(sc.hands[h]); if (!w.lure && d.rangedTargets(s, sc, h).includes(cell)) hands.push(h); });
    let best = null;
    hands.forEach(h => {
      const w = gear(sc.hands[h]);
      if (w.fire && d.firePreview(s, cell, sc.id).length) return;
      if (!w.fire && w.kind === 'ranged') { const P = d.shotPreview(s, sc, h, cell); if (!P || P.friends.length) return; }
      const e = expKills(s, sc, h, cell);
      if (!best || e > best.e) best = { h, e, w };
    });
    return best;
  }

  /* Distance to a goal from every zone, as the bot sees the map: walls stop it, closed doors cost an extra
     action (only if it can open them), a parked car's blocked edge or a barricade costs extra if they can be
     dealt with (a friend to push / a Molotov in the squad), and the river is crossable where there's a boat. */
  function distMap(s, sc, goals, opt) {
    opt = opt || {};
    const m = s.map, n = m.cells.length, dist = new Array(n).fill(INF), hz = opt.hz || herdSet(s), fc = opt.fc || {};
    const opener = x => !!D().doorTool(x) || D().inventory(x).some(i => (gear(i) || {}).door);
    // keycards this bot (or, in team view, anyone in the squad) carries: their buildings' padlocked doors open for them
    const keyHolders = opt.team ? s.scav.filter(x => !x.dead && !x.escaped) : [sc];
    const keys = new Set([].concat(...keyHolders.map(x => D().inventory(x).filter(D().isKeycard))).map(id => +id.split(':')[1]));
    const tool = opt.team ? s.scav.some(x => !x.dead && !x.escaped && opener(x)) : opener(sc), anyTool = s.scav.some(x => !x.dead && !x.escaped && opener(x)), molotov = squadHas(s, w => w.fire), boats = (s.boats || []).length > 0 && (opt.boat != null ? opt.boat : canBoat(s, sc));
    const q = [];
    goals.forEach(c => { dist[c] = 0; q.push(c); });
    while (q.length) {
      // tiny maps: a linear scan for the smallest is plenty fast
      let bi = 0; for (let i = 1; i < q.length; i++) if (dist[q[i]] < dist[q[bi]]) bi = i;
      const a = q.splice(bi, 1)[0];
      D().neighbors(s, a).forEach(b => {
        const step = stepCost(s, b, a, { tool, anyTool, molotov, boats, hz, fc, keys });
        if (step >= INF) return;
        if (dist[a] + step < dist[b]) { dist[b] = dist[a] + step; q.push(b); }
      });
    }
    return dist;
  }
  // Cost of stepping from a to b (distMap runs it backwards from the goal).
  function stepCost(s, a, b, k) {
    const m = s.map, ca = m.cells[a], cb = m.cells[b];
    const water = c => m.cells[c].t === 'water';
    if (water(a) || water(b)) {
      if (!k.boats) return INF;
      if (D().edge(s, a, b) !== 'open') return INF;
      if (water(a) && water(b)) return 2;
      // you only get in or out of the boat at a dock
      return (s.docks || []).includes(water(a) ? b : a) ? 3 : INF;
    }
    if (!D().walkable(s, a) || !D().walkable(s, b)) return INF;
    const e = D().edge(s, a, b);
    let c = 1;
    if (e === 'wall') return INF;
    if (e === 'door') {
      const dk = D().ek(a, b);
      if (D().doorLocked(s, dk)) { const lb = D().lockedBuildingOf(s, dk); if (lb == null || !k.keys || !k.keys.has(m.buildings[lb].locked)) return INF; c += 1; }
      else { if (!k.anyTool) return INF; c += k.tool ? 1 : 4; }
    }
    if (D().carEdge(s, a, b)) c += 10;
    if (D().barrAt(s, b) || D().barrAt(s, a)) { if (!k.molotov) return INF; c += 6; }
    if (ca.t === 'rail' || cb.t === 'rail') { const tr = (s.trains || []).some(t => t.here); if (!tr) return INF; }
    return c + danger(s, b, k.hz, k.fc) * 0.5;
  }

  /* ---------- the bridge job ----------
     When an op needs the bridge lowered, the squad splits up: an operator (the Locksmith if there is one) and a
     partner row across to the terminal, someone fetches gas for the generator, and the rest wait at the bridge. */
  function job(s) {
    const d = D();
    if (!s.bridgeGoal || d.bridgeGoalDone(s) || !(s.terminals || []).some(t => t.bridge != null)) return null;
    const alive = s.scav.filter(x => !x.dead && !x.escaped);
    if (alive.length < 2) return null;
    const J = s.botJob = s.botJob || {};
    const ok = id => alive.some(x => x.id === id);
    const term = s.terminals.find(t => t.bridge != null);
    if (!ok(J.op)) J.op = (alive.find(x => d.has(x, 'locksmith')) || alive[0]).id;
    if (!ok(J.mate) || J.mate === J.op) {
      const op = d.getScav(s, J.op);
      J.mate = alive.filter(x => x.id !== J.op).sort((a, b) => (d.los(s, a.cell, op.cell) < 0 ? 99 : d.los(s, a.cell, op.cell)) - (d.los(s, b.cell, op.cell) < 0 ? 99 : d.los(s, b.cell, op.cell)))[0].id;
    }
    const gen = (s.gens || [])[0];
    const needFuel = !!gen && gen.fuel < 4;
    if (needFuel && !ok(J.fuel)) {
      const rest = alive.filter(x => x.id !== J.op && x.id !== J.mate);
      J.fuel = (rest.find(x => d.inventory(x).some(i => d.isCan(i))) || rest[0] || d.getScav(s, J.mate)).id;
    }
    return { J, term, gen, needFuel };
  }
  const far = (s, a, b) => { const w = s.map.w; return Math.abs(Math.floor(a / w) - Math.floor(b / w)) + Math.abs(a % w - b % w); };
  const canBoat = (s, sc) => { const j = job(s); return !j || sc.id === j.J.op || sc.id === j.J.mate || sc.boat != null; };
  // This scavenger's part in the bridge job, as a goal (or null: play normally).
  function jobGoal(s, sc) {
    const j = job(s), d = D();
    if (!j) return null;
    const { J, term, gen, needFuel } = j;
    if (sc.id === J.op || sc.id === J.mate) return { cell: term.cell, kind: 'terminal', name: 'the bridge controls', w: 0 };
    if (sc.id === J.fuel && needFuel && gen) {
      const can = d.inventory(sc).find(i => d.isCan(i));
      if (can && d.canGas(can) > 0) return { cell: gen.cell, kind: 'fuel', name: 'the generator', w: 0 };
      if (can) {
        const car = (s.cars || []).filter(c => !c.gone && !c.wreck && !c.burning && c.gas > 0).sort((a, b) => far(s, sc.cell, a.cell) - far(s, sc.cell, b.cell) || a.id - b.id)[0];
        if (car) return { cell: car.cell, kind: 'gas', name: 'a car with gas', w: 0 };
      }
      const item = (s.items || []).filter(it => d.isCan(it.item)).sort((a, b) => d.canGas(b.item) - d.canGas(a.item))[0];
      if (item) return { cell: item.cell, kind: 'can', name: 'the gas can', w: 0 };
    }
    // everyone else: wait at the near end of the bridge
    const br = s.map.bridges[term.bridge];
    if (br) {
      const ends = [...new Set([].concat(...br.cells.map(c => d.neighbors(s, c))))].filter(c => s.map.cells[c].t === 'street');
      const reach = ends.map(c => ({ c, d: distMap(s, sc, [c])[sc.cell] })).filter(x => x.d < INF).sort((a, b) => a.d - b.d)[0];
      if (reach) return { cell: reach.c, kind: 'wait', name: 'the bridge', w: 0 };
    }
    return null;
  }

  /* ---------- what is this bot going for? ---------- */
  function keyTargets(s) {
    const t = [], d = D();
    (s.objs || []).filter(o => o.type === 'key' && !o.done && o.locks != null).forEach(o => {
      const id = 'keycard:' + o.i, name = 'the ' + (o.name || 'keycard');
      if (!o.taken) { if (o.cell != null) t.push({ cell: o.cell, kind: 'key', name, w: o.bonus ? 0 : -4 }); return; }   // a required keycard comes first: the EXIT needs it
      const carrier = s.scav.find(x => !x.dead && !x.escaped && d.inventory(x).includes(id));
      if (carrier) {
        const inside = s.map.cells.map((c, i) => i).filter(i => s.map.cells[i].t === 'room' && s.map.cells[i].b === o.locks);
        inside.forEach(c => t.push({ cell: c, kind: 'unlock', name: 'the ' + s.map.buildings[o.locks].name, w: 0, carrier: carrier.id }));
        return;
      }
      const body = (s.bodies || []).find(x => (x.items || []).includes(id));
      if (body) t.push({ cell: body.cell, kind: 'body', name: body.name + '\u2019s body (the keycard)', w: 0 });
      const fa = s.hollows.find(h => (h.items || []).includes(id));
      if (fa) t.push({ cell: fa.cell, kind: 'fallen', name: 'the Fallen ' + (fa.name || '') + ' (it has the keycard)', w: 0 });
      const gr = (s.items || []).find(x => x.item === id);
      if (gr) t.push({ cell: gr.cell, kind: 'pickup', name: 'the dropped keycard', w: 0 });
    });
    return t;
  }
  function targets(s) {
    const t = [];
    if (D().exitOpen(s)) {
      t.push({ cell: s.exit, kind: 'exit', name: 'the EXIT', w: 0 });
      // a bonus keycard may still be needed to reach the EXIT (it's only picked if the EXIT can't be reached)
      keyTargets(s).forEach(k => t.push(Object.assign(k, { w: 30 })));
      return t;
    }
    s.crates.filter(c => !c.taken).forEach(c => t.push({ cell: c.cell, kind: 'crate', name: 'a crate', w: 0 }));
    keyTargets(s).forEach(k => t.push(k));
    (s.objs || []).filter(o => !o.done && !o.taken && o.type !== 'key' && o.cell != null).forEach(o => t.push({ cell: o.cell, kind: o.type, name: o.type === 'survivor' ? 'the survivor' : 'the ' + (o.name || 'stash'), w: 3 }));
    return t;
  }
  // The squad sticks together: everyone goes for the target that is nearest the squad as a whole (keys and
  // crates before bonus objectives). Splitting up gets scavengers killed one at a time.
  function pickGoal(s, sc, cache) {
    const jg = jobGoal(s, sc);
    if (jg) { const dm = distMap(s, sc, [jg.cell]); if (dm[sc.cell] < INF) return Object.assign({ d: dm[sc.cell], dm }, jg); }
    // carrying a keycard: take it to its building (only the carrier can open those doors)
    const myKey = keyTargets(s).filter(t => t.kind === 'unlock' && t.carrier === sc.id);
    if (myKey.length) { const dm = distMap(s, sc, myKey.map(t => t.cell)); if (dm[sc.cell] < INF) return Object.assign({ d: dm[sc.cell], dm }, myKey[0]); }
    const ts = targets(s).filter(t => t.kind !== 'unlock');
    if (!ts.length) return null;
    const team = s.scav.filter(x => !x.dead && !x.escaped && x.boat == null);
    // plan with the squad's view of the map (a door counts as openable if anyone can open it), so both members
    // of a pair agree on where they're going
    const dmOf = t => cache[t.cell] || (cache[t.cell] = distMap(s, sc, [t.cell], { team: true }));
    const valueFor = (group, t) => {
      const dm = dmOf(t), reach = group.filter(x => dm[x.cell] < INF);
      if (!reach.length) return INF;
      return reach.reduce((a, x) => a + dm[x.cell], 0) / reach.length + t.w * 2;
    };
    // The squad works in pairs (in roster order; an odd one out joins the last pair). Each pair takes the target
    // nearest to it that an earlier pair hasn't claimed, so two pairs clear two corners of the map at once.
    // Everyone heads for the EXIT together once it's open.
    const pairs = TUNE.pairs === 0 || ts.length < 2 || ts[0].kind === 'exit' ? [team] : (() => {
      const out = [];
      const size = TUNE.team || teamSize(s, team);
      for (let i = 0; i < team.length; i += size) out.push(team.slice(i, i + size));
      if (out.length > 1 && out[out.length - 1].length === 1) out[out.length - 2].push(out.pop()[0]);
      return out;
    })();
    const claimed = new Set();
    let mine = null;
    for (const grp of pairs) {
      let best = null;
      ts.forEach(t => {
        if (claimed.has(t.cell) && ts.some(u => !claimed.has(u.cell) && valueFor(grp, u) < INF)) return;
        const v = valueFor(grp, t);
        if (v >= INF) return;
        if (!best || v < best.v) best = { v, t };
      });
      if (best) claimed.add(best.t.cell);
      if (grp.includes(sc)) { mine = best; break; }
    }
    if (!mine) {
      // its pair has nothing it can reach: fall back to whatever it can reach itself
      ts.forEach(t => { const dm = dmOf(t); if (dm[sc.cell] < INF && (!mine || dm[sc.cell] < mine.v)) mine = { v: dm[sc.cell], t }; });
      if (!mine) return null;
    }
    const dm = dmOf(mine.t);
    return Object.assign({ v: mine.v, d: dm[sc.cell], dm }, mine.t);
  }
  // How big the teams are: solo runners while it's quiet (everyone grabs a different objective fast, and the
  // Heat from each crate lands on a different person), pairs once the board fills up.
  function teamSize(s, team) {
    if (TUNE.teamFixed) return TUNE.teamFixed;
    // enough separate objectives for everyone: split up and work them in parallel; otherwise go in pairs
    const need = targets(s).filter(t => t.kind === 'crate' || t.kind === 'key').length;
    return need >= 3 && team.length <= need + 1 ? 1 : 2;
  }
  // Heat: kills and objectives heat you up, and the squad's hottest member sets how hard every surge hits.
  // A kill that tips someone into the next tier is expensive; a kill well short of it is cheap.
  function heatCost(s, sc, n) {
    const d = D(), tiers = C().heat.tiers, t = tiers.findIndex((x, i) => !tiers[i + 1] || sc.xp < tiers[i + 1].min);
    const next = tiers[t + 1];
    if (!next) return 0;
    const teamTop = Math.max(...s.scav.filter(x => !x.dead && !x.escaped).map(x => x.xp));
    const raises = sc.xp + n >= next.min && sc.xp + n > teamTop - 0 && tiers.findIndex(x => x.min > teamTop) <= t + 1;
    return raises ? 6 : 0.15 * n;
  }
  // Is it running ahead of the squad? Then it waits for the slowest one to catch up a little.
  function aheadOfSquad(s, sc, goal) {
    const dm = goal.dm, team = s.scav.filter(x => x !== sc && !x.dead && !x.escaped && x.boat == null && dm[x.cell] < INF);
    if (!team.length || goal.kind === 'exit') return false;
    const slow = Math.max(...team.map(x => dm[x.cell]));
    return !!TUNE.wait && slow - dm[sc.cell] > TUNE.wait && slow < 16;
  }

  /* ---------- choosing an action ---------- */
  const A = (action, why) => ({ action, why });

  function decide(s, sc) {
    const d = D(), o = d.options(s, sc);
    if (!o) return null;
    const left = o.left, here = d.hollowsIn(s, sc.cell), hz = herdSet(s);
    const fc = s.herd && s.herd.state === 'moving' ? d.herdForecast(s) : {};
    const end = why => A({ type: 'end', sid: sc.id }, why);
    if (o.escape) return A({ type: 'escape', sid: sc.id }, 'escapes through the EXIT');
    if (left <= 0 && !(o.obj.push && o.obj.push.ok)) return end('is out of actions');

    // Choices that only make sense right where it stands
    if (sc.boat != null) return boatMove(s, sc, o);
    if (o.obj.push && o.obj.push.ok) return A({ type: 'push', sid: sc.id }, 'pushes the car ' + DIRN[o.obj.push.dir] + ' with ' + o.obj.push.crew.map(x => x.name).join(', '));

    // 1. Hollow in the zone: fight or get out, whichever leaves it better off at the end of its turn
    if (here.length && !hz.has(sc.cell)) {
      const ff = fightOrFlight(s, sc, o, hz, fc);
      if (ff) return ff;
    }
    // 2. Standing in the herd, in fire, or where the herd hits next: move out
    if (hz.has(sc.cell) || (fc[sc.cell] || 0) > 0 || (s.fires && s.fires[sc.cell])) {
      const out = fleeMove(s, sc, o, hz, fc);
      if (out) return out;
    }
    // 3. Patch up anyone badly hurt here
    for (const k of ['heal', 'medkit', 'bandage']) {
      const tgt = o[k].map(id => d.getScav(s, id)).filter(x => x.hp <= (k === 'medkit' ? 1 : 2)).sort((a, b) => a.hp - b.hp)[0];
      if (tgt) return A({ type: k, sid: sc.id, to: tgt.id }, (k === 'heal' ? 'treats ' : 'patches up ') + (tgt === sc ? 'their own wounds' : tgt.name));
    }
    // 4. Objectives underfoot
    if (o.crate) return A({ type: 'crate', sid: sc.id }, 'grabs the crate');
    if (o.objective) return A({ type: 'objective', sid: sc.id }, o.objective.type === 'survivor' ? 'frees the survivor' : 'takes the ' + (o.objective.name || o.objective.type));
    if (o.obj.bodiesUp.length && !here.length) return A({ type: 'putdown', sid: sc.id, body: o.obj.bodiesUp[0].sid }, 'puts ' + o.obj.bodiesUp[0].name + ' down so they don\u2019t rise');
    const worth = o.bodies.find(b => {
      const body = s.bodies.find(x => x.sid === b.sid), weak = Math.min(...sc.hands.map(h => weaponScore(gear(h)))), room = SLOTS_FREE(sc);
      return body && body.items.some(i => D().isKeycard(i) || weaponScore(gear(i)) > weak + 0.3 || (room && ['medkit', 'bandage', 'molotov'].includes(i)) || (room && (gear(i) || {}).kind === 'key'));
    });
    if (worth && o.lootOk) return A({ type: 'loot', sid: sc.id, body: worth.sid }, 'searches ' + worth.name + '\u2019s body for something useful');
    if (o.obj.pick.length && left >= 3) return A({ type: 'pick', sid: sc.id, door: o.obj.pick[0] }, 'picks the padlock');
    // machinery, if it happens to be right here
    for (const t of o.obj.terminals) {
      if (t.bridge && !t.lowered && !t.pending && !t.used && t.power && left >= t.cost) return A({ type: 'terminal', sid: sc.id, t: t.id, op: 'lower' }, 'works the bridge controls (' + (t.progress + 1) + '/2)');
    }
    for (const gn of o.obj.gens) { const can = o.obj.cans.find(k => k.gas > 0); if (gn.fuel < 4 && can && s.bridgeGoal && !d.bridgeGoalDone(s)) return A({ type: 'fuel', sid: sc.id, g: gn.id, slot: can.slot }, gn.fuel ? 'tops up the generator (' + gn.fuel + ' rounds left)' : 'pours gas into the generator to power the bridge'); }
    const jg = jobGoal(s, sc);
    if (jg && jg.kind === 'gas' && jg.cell === sc.cell && !here.length) {
      const car = o.obj.cars.find(c => c.gas > 0), can = o.obj.cans.find(k => k.gas < 2);
      if (car && can) return A({ type: 'fill', sid: sc.id, car: car.id, slot: can.slot }, 'siphons gas from the car into the can');
    }
    if (o.obj.items.length && !here.length) { const it = o.obj.items[0]; if (SLOTS_FREE(sc)) return A({ type: 'pickup', sid: sc.id, item: it.id }, 'picks up the ' + C().gear[it.item].name); }

    // 5. Traps: light a gas trail with Hollow on it, or lay one from a car when Hollow are closing in
    const trap = gasTrap(s, sc, o);
    if (trap) return trap;
    // Shoot Hollow that are close and clear of friends
    const goal = pickGoal(s, sc, {});
    const shot = bestRanged(s, sc, o, goal);
    if (shot) return shot;

    // 6. Search the room when short of a weapon
    const armed = Math.max(...sc.hands.map(h => weaponScore(gear(h))));
    const calm = !d.neighbors(s, sc.cell).some(n => d.hollowsIn(s, n).length && d.edge(s, sc.cell, n) !== 'wall');
    if (o.scavenge && calm && !d.cratesDone(s) && (armed < (TUNE.scav != null ? TUNE.scav : 0.5) || (TUNE.emptyHand !== 0 && (!sc.hands[0] || !sc.hands[1])))) return A({ type: 'scavenge', sid: sc.id }, 'searches the ' + (s.map.buildings[s.map.cells[sc.cell].b].name || 'room'));

    // 7. Head for the goal, without running off ahead of everyone
    if (goal && aheadOfSquad(s, sc, goal) && !here.length) return end('waits for the squad to catch up');
    if (goal) {
      const go = stepToward(s, sc, o, goal, hz, fc);
      if (go) return go;
    }
    // the way on is a door it can't open: wait there for a friend with a tool rather than wander off
    if (goal) {
      const dmG = distMap(s, sc, [goal.cell], { team: true });
      const door = d.neighbors(s, sc.cell).find(n => dmG[n] < dmG[sc.cell] && s.map.doors[d.ek(sc.cell, n)] && !s.map.doors[d.ek(sc.cell, n)].open && !d.doorLocked(s, d.ek(sc.cell, n)));
      if (door != null) return end('waits at the door for someone with a tool to open it');
    }
    // nothing it can reach on its own: stick with the nearest friend who can open doors
    const buddy = s.scav.filter(x => x !== sc && !x.dead && !x.escaped && (d.doorTool(x) || d.inventory(x).some(i => (gear(i) || {}).door)) && x.cell !== sc.cell).sort((a, b) => d.los(s, sc.cell, a.cell) - d.los(s, sc.cell, b.cell))[0];
    if (buddy) { const go = stepToward(s, sc, o, { cell: buddy.cell, name: buddy.name }, hz, fc); if (go) { go.why = go.why.replace(/toward .*$/, 'to stay with ' + buddy.name); return go; } }
    if (goal && goal.cell === sc.cell) return end(goal.kind === 'wait' ? 'waits at the bridge for it to come down' : goal.kind === 'terminal' ? 'waits at the bridge controls to work them again next round' : 'holds at ' + goal.name);
    return end(goal ? 'can\u2019t get any closer to ' + goal.name + ' right now' : 'has nothing left to do');
  }
  /* Gas as a trap. Lighting: any gun reaches a trail with 2+ Hollow (or a Brute) on it and no friends on it.
     Laying: standing at a car with gas, a gun in hand and 3+ Hollow within 2 zones, spit a wick and walk off:
     the trail lies between you and them, and the lighting rule does the rest. A Molotov into a car zone full of
     Hollow blows it at once. */
  function gasTrap(s, sc, o) {
    const d = D(), ob = o.obj;
    for (const sh of ob.shoot) {
      for (const t of sh.targets) {
        if (t.kind !== 'gas') continue;
        const cells = d.gasNetwork(s, [t.cell]);
        const H = [].concat(...cells.map(c => d.hollowsIn(s, c)));
        if (H.length < 2 && !H.some(h => h.type === 'brute' || h.type === 'behemoth')) continue;
        if (cells.some(c => d.firePreview(s, c, sc.id).length) || cells.includes(sc.cell)) continue;
        return A({ type: 'shoot', sid: sc.id, hand: sh.hand, kind: 'gas', cell: t.cell }, 'shoots the gas trail: ' + H.length + ' Hollow go up in flames');
      }
    }
    // a Molotov into a car zone: the car blows at once
    for (const h of o.ranged) {
      const w = gear(sc.hands[h]);
      if (!w.fire) continue;
      for (const c of (s.cars || []).filter(c => !c.gone && !c.wreck && c.gas >= 2 && d.rangedTargets(s, sc, h).includes(c.cell))) {
        const hurt = d.blastPreview(s, c, sc.id);
        if (hurt.length) continue;
        const ring = [c.cell].concat(d.blastRing(s, c.cell));
        const n = ring.reduce((t, z) => t + d.hollowsIn(s, z).length, 0);
        if (n >= 4) return A({ type: 'ranged', sid: sc.id, hand: h, to: c.cell }, 'throws the ' + w.name + ' at a car in the middle of ' + n + ' Hollow');
      }
    }
    // lay a wick: needs a gun to light it afterwards, and Hollow coming
    const gun = sc.hands.some(id => { const w = gear(id); return w && w.kind === 'ranged' && !w.fire && !w.lure; });
    if (gun && !sc.pour && o.left >= 2 && !d.hollowsIn(s, sc.cell).length) {
      const car = ob.cars.find(c => c.gas > 0);
      if (car) {
        const near = d.neighbors(s, sc.cell).concat([].concat(...d.neighbors(s, sc.cell).map(n => d.neighbors(s, n)))).filter((c, i, a) => a.indexOf(c) === i && c !== sc.cell);
        const coming = near.reduce((t, z) => t + (d.los(s, z, sc.cell) >= 0 ? d.hollowsIn(s, z).length : 0), 0);
        if (coming >= 3) return A({ type: 'wick', sid: sc.id, car: car.id }, 'sucks gas from the car to spit a trail in front of ' + coming + ' Hollow');
      }
    }
    return null;
  }
  const SLOTS_FREE = sc => sc.pack.some(x => !x) || sc.hands.some(x => !x);

  // The best hit on a zone: melee first in its own zone (no stray hits), then guns that won't hit friends.
  function bestAttack(s, sc, o, cell) {
    const d = D();
    if (cell === sc.cell && o.melee.length) {
      const h = o.melee.slice().sort((a, b) => weaponScore(gear(sc.hands[b])) - weaponScore(gear(sc.hands[a])))[0];
      return A({ type: 'melee', sid: sc.id, hand: h }, 'swings the ' + gear(sc.hands[h]).name + ' at the Hollow in its zone');
    }
    for (const h of o.ranged) {
      const w = gear(sc.hands[h]);
      if (w.lure || !d.rangedTargets(s, sc, h).includes(cell)) continue;
      if (w.fire) {
        if (d.firePreview(s, cell, sc.id).length) continue;
        return A({ type: 'ranged', sid: sc.id, hand: h, to: cell }, 'throws the ' + w.name);
      }
      const P = d.shotPreview(s, sc, h, cell);
      if (P && !P.friends.length) return A({ type: 'ranged', sid: sc.id, hand: h, to: cell }, 'fires the ' + w.name + (cell === sc.cell ? ' point-blank' : ''));
    }
    return null;
  }
  function bestRanged(s, sc, o, goal) {
    const d = D();
    let best = null;
    o.ranged.forEach(h => {
      const w = gear(sc.hands[h]);
      if (w.lure) return;
      d.rangedTargets(s, sc, h).forEach(c => {
        const H = d.hollowsIn(s, c);
        if (!H.length) return;
        const near = d.los(s, sc.cell, c);
        if (w.fire) {
          const big = H.length >= 3 || H.some(x => x.type === 'brute' || x.type === 'behemoth');
          if (!big || d.firePreview(s, c, sc.id).length) return;
          const v = H.length * 2 + 4;
          if (!best || v > best.v) best = { v, a: A({ type: 'ranged', sid: sc.id, hand: h, to: c }, 'throws the ' + w.name + ' into ' + H.length + ' Hollow') };
          return;
        }
        const P = d.shotPreview(s, sc, h, c);
        if (!P || P.friends.length) return;
        // only worth the noise when they're in the way, or about to reach someone
        const onPath = goal && goal.dm[c] < goal.dm[sc.cell] && near <= 1;
        const comes = near === 1 && d.edge(s, sc.cell, c) !== 'wall' && d.edge(s, sc.cell, c) !== 'door';
        const threat = near <= 1 && (H.some(x => x.type === 'sprinter') || s.scav.some(x => !x.dead && !x.escaped && x !== sc && x.cell === c) || (TUNE.shootAdj && comes));
        if (!onPath && TUNE.heat !== 0 && heatCost(s, sc, 1) >= 6) return;
        if (!onPath && !threat) return;
        const v = H.length + (onPath ? 3 : 0) + (threat ? 2 : 0);
        if (!best || v > best.v) best = { v, a: A({ type: 'ranged', sid: sc.id, hand: h, to: c }, 'shoots the ' + w.name + ' at ' + H.length + ' Hollow ' + near + ' zone' + (near === 1 ? '' : 's') + ' away') };
      });
    });
    return best && best.a;
  }
  /* Fight or flight. Compares, for the rest of this activation:
     - fighting: the Hollow expected to be left in the zone after spending every action on the best attack
       (each one left bites in the Hollow phase), plus Sprinters nearby;
     - each move it can afford: what's waiting where it ends up (Sprinters it leaves behind follow and bite;
       Shamblers only follow), how much closer it gets to its goal, and whether it can escape through the EXIT.
     Wounds count most, then dying, then progress. */
  function fightOrFlight(s, sc, o, hz, fc) {
    const d = D(), here = d.hollowsIn(s, sc.cell), left = o.left;
    const goal = pickGoal(s, sc, {}), dm = goal ? distMap(s, sc, [goal.cell], { hz, fc }) : null;
    const sprintersHere = here.filter(h => h.type === 'sprinter').length;
    const hit = bestHit(s, sc, o, sc.cell);
    const plans = [];
    if (hit) {
      const F = afterFight(s, sc, sc.cell, left);
      const kills = here.length - F.left;
      // what's left bites, and whatever it can't kill will still be on it next turn (leaving gets dearer)
      const rest = F.left + threatAt(s, sc, sc.cell, fc) - here.length + F.unk * 1.5;
      plans.push({ kind: 'fight', wounds: rest, prog: 0, kills, a: A({ type: hit.w.kind === 'melee' ? 'melee' : 'ranged', sid: sc.id, hand: hit.h, to: hit.w.kind === 'melee' ? undefined : sc.cell },
        (hit.w.kind === 'melee' ? 'swings the ' : 'fires the ') + hit.w.name + ' at the ' + here.length + ' Hollow on it') });
    }
    o.moves.filter(m => !m.fire).forEach(m => {
      const c = m.cell, rem = left - m.cost;
      let w = threatAt(s, sc, c, fc) + sprintersHere * (d.neighbors(s, c).includes(sc.cell) || m.via != null ? 1 : 0);
      // with actions left at the new spot, it can fight there too
      if (rem > 0 && d.hollowsIn(s, c).length) { const b = bestHit(Object.assign({}, s), Object.assign({}, sc, { cell: c }), d.options(s, sc), c); if (b) w = Math.max(0, w - b.e * rem); }
      const exitNow = goal && goal.kind === 'exit' && c === s.exit && !d.hollowsIn(s, c).length;
      const prog = dm ? Math.max(-5, Math.min(5, dm[sc.cell] - dm[c])) : 0;
      plans.push({ kind: 'move', wounds: exitNow ? 0 : w, prog, exitNow, m,
        a: A({ type: 'move', sid: sc.id, to: c }, exitNow ? 'breaks away from the Hollow and makes for the EXIT' : (prog > 0 ? 'breaks away from ' + here.length + ' Hollow, toward ' + goal.name : 'backs off ' + DIRN[d.dirTo(s, sc.cell, m.via != null ? m.via : c)] + ' away from ' + here.length + ' Hollow')) });
    });
    if (!plans.length) return null;
    const score = p => p.wounds * 10 + (p.wounds >= sc.hp ? 40 : 0) - p.prog * 1.5 - (p.exitNow ? 100 : 0) + (p.kills ? (TUNE.heat === 0 ? -0.5 * p.kills : heatCost(s, sc, p.kills)) : 0);
    plans.sort((a, b) => score(a) - score(b));
    return plans[0].a;
  }

  // Out of trouble: the neighbouring zone with the least danger (and closest to its goal as a tie-break).
  function fleeMove(s, sc, o, hz, fc) {
    const now = danger(s, sc.cell, hz, fc);
    const goal = pickGoal(s, sc, {}), dm = goal ? distMap(s, sc, [goal.cell], { hz, fc }) : null;
    const opts = o.moves.filter(m => !m.fire).map(m => ({ m, v: danger(s, m.cell, hz, fc) + m.cost * 0.5 + (dm ? Math.min(dm[m.cell], 50) * 0.05 : 0) }));
    opts.sort((a, b) => a.v - b.v);
    if (!opts.length || opts[0].v >= now) return null;
    return A({ type: 'move', sid: sc.id, to: opts[0].m.cell }, 'backs off ' + DIRN[D().dirTo(s, sc.cell, opts[0].m.via != null ? opts[0].m.via : opts[0].m.cell)] + ' out of danger');
  }

  /* One step toward the goal: open a door, burn a barricade, brace on a car, board the boat or simply move. */
  function stepToward(s, sc, o, goal, hz, fc, inner) {
    const d = D(), dm = distMap(s, sc, [goal.cell], { hz, fc }), cur = dm[sc.cell];
    if (cur >= INF) return null;
    const label = goal.name + ' (' + Math.round(cur) + ' away)';
    // the neighbour the path runs through
    const nb = d.neighbors(s, sc.cell).filter(n => dm[n] < cur).sort((a, b) => dm[a] - dm[b]);
    for (const n of nb) {
      const k = d.ek(sc.cell, n), door = s.map.doors[k];
      if (door && !door.open) {
        if (o.doors.includes(k)) return A({ type: 'door', sid: sc.id, door: k }, 'opens the door ' + DIRN[d.dirTo(s, sc.cell, n)] + ', heading for ' + label);
        if (!d.doorTool(sc) && !d.doorLocked(s, k)) {
          const pk = ['p0', 'p1', 'p2'].find(k2 => (gear(d.slotGet(sc, k2)) || {}).door);
          if (pk && (!sc.reorg ? o.left >= 2 : o.left >= 1)) {
            const h = [0, 1].map(h => ({ h, v: weaponScore(gear(sc.hands[h])) })).sort((a, b) => a.v - b.v)[0].h;
            return A({ type: 'swap', sid: sc.id, from: pk, to: 'h' + h }, 'gets the ' + gear(d.slotGet(sc, pk)).name + ' out to open the door');
          }
        }
        continue;
      }
      if (d.barrAt(s, n)) {
        const h = o.ranged.find(h => { const w = gear(sc.hands[h]); return w.fire && d.rangedTargets(s, sc, h).includes(n); });
        if (h != null) return A({ type: 'ranged', sid: sc.id, hand: h, to: n }, 'burns the barricade in its way');
        continue;
      }
      if (d.carEdge(s, sc.cell, n)) {
        const dir = d.dirTo(s, sc.cell, n), car = (s.cars || []).find(c => c.cell === sc.cell && !c.gone && c.spot === dir && !c.wreck);
        if (car && !o.hollowsHere) {
          if (!(sc.brace && sc.brace.car === car.id)) return A({ type: 'brace', sid: sc.id, car: car.id, side: OPP[dir] }, 'braces against the car blocking the way ' + DIRN[dir]);
          return A({ type: 'end', sid: sc.id }, 'holds the car and waits for a second pusher');
        }
        continue;
      }
      if (s.map.cells[n].t === 'water') {
        const b = o.obj.boats.find(b => !b.full);
        if (b && !o.hollowsHere) return A({ type: 'board', sid: sc.id, boat: b.id }, 'gets in the boat to cross the river');
        continue;
      }
    }
    // a friend is braced on a car in this zone and needs a second pusher
    const helping = (s.cars || []).find(c => c.cell === sc.cell && s.scav.some(x => x !== sc && x.brace && x.brace.car === c.id));
    if (helping && !sc.brace) { const side = s.scav.find(x => x !== sc && x.brace && x.brace.car === helping.id).brace.side; return A({ type: 'brace', sid: sc.id, car: helping.id, side }, 'joins the push on the car'); }
    // otherwise walk: the legal move that gets closest, without walking into a fight it can't take
    // A zone is too crowded to walk into if, after spending what's left on fighting there, more would still be
    // standing than it can take.
    const crowd = c => {
      const H = d.hollowsIn(s, c);
      if (!H.length) return false;
      const m = o.moves.find(x => x.cell === c), rem = o.left - (m ? m.cost : 1);
      const F = afterFight(s, sc, c, rem);
      // anything it can't kill there (a Brute with only a damage-1 weapon) pins it down round after round
      if (F.unk > 0) return true;
      const left = F.left + (threatAt(s, sc, c, fc) - H.length);
      return left >= Math.max(1, sc.hp - 1);
    };
    const all = o.moves.filter(m => !m.fire && dm[m.cell] < cur);
    const last = m => o.left - m.cost <= 0;
    const moves = all.filter(m => !crowd(m.cell) && !(m.via != null && crowd(m.via))).map(m => ({ m, t: threatAt(s, sc, m.cell, fc), v: dm[m.cell] + m.cost + danger(s, m.cell, hz, fc) + threatAt(s, sc, m.cell, fc) * (last(m) ? 6 : 2) }));
    moves.sort((a, b) => a.v - b.v);
    // its last action would leave it somewhere worse than here: better to stop short and let them come
    if (moves.length && last(moves[0].m) && moves[0].t > 0 && moves[0].t > threatAt(s, sc, sc.cell, fc) && !(goal.kind === 'exit' && moves[0].m.cell === s.exit && !d.hollowsIn(s, s.exit).length))
      return A({ type: 'end', sid: sc.id }, 'stops short rather than end its turn next to Hollow');
    if (!moves.length && all.length && !inner) {
      // the way on is full of Hollow: hold here and let them come (melee in its own zone beats wading in)
      return A({ type: 'end', sid: sc.id }, 'holds position: the way to ' + goal.name + ' is crowded with Hollow');
    }
    if (moves.length) {
      const m = moves[0].m, dir = DIRN[d.dirTo(s, sc.cell, m.via != null ? m.via : m.cell)];
      return A({ type: 'move', sid: sc.id, to: m.cell }, (m.via != null ? 'sprints ' : 'moves ') + dir + ' toward ' + label);
    }
    // the way is blocked by a car a friend could help with: go stand by it
    return null;
  }

  function boatMove(s, sc, o) {
    const d = D(), ib = o.obj.inBoat, goal = pickGoal(s, sc, {});
    if (!goal) return A({ type: 'end', sid: sc.id }, 'sits in the boat');
    const dm = distMap(s, sc, [goal.cell], { boat: true }), b = s.boats[ib.id], cur = dm[b.cell];
    if (ib.crew < 2 && !ib.land.some(n => dm[n] < cur)) return A({ type: 'end', sid: sc.id }, 'waits in the boat for a second rower');
    const land = ib.land.filter(n => dm[n] < cur).sort((x, y) => dm[x] - dm[y])[0];
    if (land != null && o.left >= 1) return A({ type: 'disembark', sid: sc.id, to: land }, 'climbs out onto the bank');
    const row = ib.rows.filter(n => dm[n] < cur).sort((x, y) => dm[x] - dm[y])[0];
    if (row != null && ib.pool >= 1 && ib.crew >= 2) return A({ type: 'row', sid: sc.id, to: row }, 'rows ' + DIRN[d.dirTo(s, b.cell, row)]);
    return A({ type: 'end', sid: sc.id }, 'waits in the boat for someone with actions to row');
  }

  const doorTools = s => s.scav.filter(x => !x.dead && !x.escaped).reduce((n, x) => n + (D().has(x, 'locksmith') ? 9 : 0) + D().inventory(x).filter(i => (gear(i) || {}).door).length, 0);
  const keepScore = (s, id) => weaponScore(gear(id)) + ((gear(id) || {}).door && doorTools(s) <= 1 ? 5 : 0);

  /* ---------- choices that pop up (new gear, perks, diving clear of a car) ---------- */
  function choose(s) {
    const d = D(), p = s.queue[0], sc = d.getScav(s, p.sid);
    if (p.kind === 'perk') return A({ type: 'perk', choice: p.options[0] }, sc.name + ' takes ' + C().perks[p.options[0]].name);
    if (p.kind === 'dive') {
      const best = p.cells.slice().sort((a, b) => d.hollowsIn(s, a).length - d.hollowsIn(s, b).length)[0];
      return A({ type: 'dive', cell: best == null ? null : best }, sc.name + (best == null ? ' stays put' : ' dives clear of the car'));
    }
    const it = p.items[0], gi = gear(it), ws = weaponScore(gi);
    if (d.isKeycard(it)) {
      const free = ['p0', 'p1', 'p2', 'h0', 'h1'].find(k => !d.slotGet(sc, k));
      const slot = free || ['p0', 'p1', 'p2', 'h0', 'h1'].filter(k => !d.isKeycard(d.slotGet(sc, k))).sort((a, b) => keepScore(s, d.slotGet(sc, a)) - keepScore(s, d.slotGet(sc, b)))[0];
      return A({ type: 'place', slot }, sc.name + ' pockets the keycard');
    }
    if (ws > 0) {
      const hands = [0, 1].map(h => ({ h, v: keepScore(s, sc.hands[h]) })).sort((a, b) => a.v - b.v);
      if (hands[0].v < ws) {
        // keep the weaker weapon in the pack if there's room
        const free = ['p0', 'p1', 'p2'].find(k => !d.slotGet(sc, k));
        if (sc.hands[hands[0].h] && free) return A({ type: 'place', slot: free }, sc.name + ' stows the ' + gi.name + ' to swap in later');
        return A({ type: 'place', slot: 'h' + hands[0].h }, sc.name + ' takes the ' + gi.name + ' in hand');
      }
    }
    const free = ['p0', 'p1', 'p2', 'h0', 'h1'].find(k => !d.slotGet(sc, k));
    if (!free && gi.door && doorTools(s) === 0) return A({ type: 'place', slot: 'p0' }, sc.name + ' keeps the ' + gi.name + ' to open doors');
    if (free && (gi.kind !== 'junk')) return A({ type: 'place', slot: free }, sc.name + ' packs the ' + gi.name);
    return A({ type: 'place', slot: 'discard' }, sc.name + ' leaves the ' + gi.name);
  }

  // Pack weapons that beat what's in hand get swapped in (the bot's version of tidying its kit).
  function tidy(s, sc) {
    const d = D(), o = d.options(s, sc);
    if (!o || !o.left || o.reorgCost > 0 && o.left < 2) return null;
    const best = ['p0', 'p1', 'p2'].map(k => ({ k, v: weaponScore(gear(d.slotGet(sc, k))) })).sort((a, b) => b.v - a.v)[0];
    const weak = [0, 1].map(h => ({ h, v: keepScore(s, sc.hands[h]) })).sort((a, b) => a.v - b.v)[0];
    if (best && best.v > weak.v + 0.3 && !d.hollowsIn(s, sc.cell).length) return A({ type: 'swap', sid: sc.id, from: best.k, to: 'h' + weak.h }, 'swaps the ' + gear(d.slotGet(sc, best.k)).name + ' into hand');
    return null;
  }

  /* The next thing to do in this state, for whoever's turn it is: {action, why, sid} or {hollows:true}. */
  // only (optional): a test for which scavengers the bot may play (multi-device rooms give some to bots, some to people)
  function next(s, only) {
    const d = D(), may = x => !!x && d.canControl(s, x) && (!only || only(x));
    if (s.phase === 'won' || s.phase === 'lost') return null;
    if (s.queue.length) return Object.assign(choose(s), { sid: s.queue[0].sid, choice: true });
    if (s.phase === 'hollows') return { hollows: true };
    const P = d.currentPlayer(s);
    let sc = s.active != null && may(d.getScav(s, s.active)) ? d.getScav(s, s.active) : null;
    if (!sc) {
      // braced pushers go last so their friends can come and join them; then whoever is in the most danger
      const ready = s.scav.filter(may);
      ready.sort((a, b) => (a.brace ? 1 : 0) - (b.brace ? 1 : 0) || d.hollowsIn(s, b.cell).length - d.hollowsIn(s, a.cell).length);
      sc = ready[0];
      if (!sc) return null;
    }
    sc.botSteps = (sc.botSteps || 0) + 1;
    if (sc.botSteps > 14) { sc.botSteps = 0; return { action: { type: 'end', sid: sc.id }, why: 'stops (step limit)', sid: sc.id }; }
    const r = tidy(s, sc) || decide(s, sc) || A({ type: 'end', sid: sc.id }, 'ends its activation');
    if (r.action.type === 'end') sc.botSteps = 0;
    return Object.assign(r, { sid: sc.id, player: P });
  }

  /* Apply a bot's move; if the rules refuse it, end the activation instead so a bot never stalls the game. */
  function step(s, mv) {
    const d = D();
    let err = d.apply(s, mv.action);
    // the rules can end an activation on their own (out of actions): start the step count fresh next time
    const me = mv.sid != null && d.getScav(s, mv.sid);
    if (me && me.done) me.botSteps = 0;
    if (err && !mv.choice && mv.action.type !== 'end') {
      const sc = d.getScav(s, mv.sid);
      if (sc) { sc.botSteps = 0; err = d.apply(s, { type: 'end', sid: sc.id }); }
    }
    if (err && mv.choice) {
      // a refused pick: drop the item instead
      err = d.apply(s, { type: 'place', slot: 'discard' }) || (s.queue.length && s.queue[0].kind === 'perk' ? d.apply(s, { type: 'perk', choice: s.queue[0].options[0] }) : err);
    }
    return err;
  }

  /* ---------- whole games, for batch testing ---------- */
  function playOut(s, maxRounds) {
    const d = D();
    let guard = 0;
    while (s.phase !== 'won' && s.phase !== 'lost' && s.round <= maxRounds && guard++ < 40000) {
      const mv = next(s);
      if (!mv) break;
      if (mv.hollows) { s.hsteps = null; let g2 = 0; while (s.phase === 'hollows' && g2++ < 400) d.hollowStep(s); continue; }
      const err = step(s, mv);
      if (err) {
        // last resort: end everyone so the round moves on
        const sc = d.getScav(s, mv.sid);
        if (sc && !sc.done) sc.done = true;
        s.active = null;
        if (s.phase === 'players' && s.scav.every(x => x.dead || x.escaped || x.done || x.owner !== d.currentPlayer(s))) { s.turn++; if (s.turn >= s.players.length) s.phase = 'hollows'; }
      }
    }
    return s;
  }

  // Run n games of an op with bots and summarise them. Runs in small slices so the page stays responsive.
  function batch(cfg, n, onProgress, onDone) {
    const d = D(), res = [];
    const maxRounds = cfg.maxRounds || 40;
    let i = 0;
    const one = () => {
      const s = d.newGame(Object.assign({}, cfg, { seed: ((cfg.seed || 1) + i * 7919) >>> 0 }));
      playOut(s, maxRounds);
      const names = {};
      s.scav.forEach(x => { names[x.id] = x.name; });
      const deaths = s.scav.filter(x => x.dead);
      res.push({ seed: s.seed, won: s.phase === 'won', lost: s.phase === 'lost', stalled: s.phase !== 'won' && s.phase !== 'lost', rounds: s.round,
        escaped: s.scav.filter(x => x.escaped).length, size: s.scav.length, dead: deaths.map(x => x.id), names,
        crates: s.crates.filter(c => c.taken).length, cratesNeeded: s.cratesNeeded, bonus: (s.objs || []).filter(o => o.done).length, bonusN: (s.objs || []).length,
        herd: s.herd ? s.herd.state : null, killed: s.log.filter(l => /dies|is killed|falls/.test(l.m) && l.k === 'hurt').length,
        lastLog: s.log.slice(-6).map(l => l.m) });
    };
    const tick = () => {
      const t0 = Date.now();
      while (i < n && Date.now() - t0 < 40) { one(); i++; }
      if (onProgress) onProgress(i, n);
      if (i < n) setTimeout(tick, 0); else onDone(summary(res));
    };
    if (typeof setTimeout === 'function' && onProgress) setTimeout(tick, 0);
    else { while (i < n) { one(); i++; } return onDone ? onDone(summary(res)) : summary(res); }
  }
  function summary(res) {
    const n = res.length || 1, avg = f => res.reduce((t, r) => t + f(r), 0) / n;
    const deathBy = {};
    res.forEach(r => r.dead.forEach(id => { deathBy[r.names[id] || id] = (deathBy[r.names[id] || id] || 0) + 1; }));
    return {
      games: res.length, wins: res.filter(r => r.won).length, losses: res.filter(r => r.lost).length, stalled: res.filter(r => r.stalled).length,
      avgRounds: avg(r => r.rounds), avgEscaped: avg(r => r.escaped), avgSize: avg(r => r.size), avgDead: avg(r => r.dead.length),
      avgCrates: avg(r => r.crates), cratesNeeded: res[0] ? res[0].cratesNeeded : 0, avgBonus: avg(r => r.bonus), bonusN: res[0] ? res[0].bonusN : 0,
      fullEscape: res.filter(r => r.escaped === r.size).length, deathBy,
      worst: res.filter(r => !r.won).slice(0, 3).map(r => ({ seed: r.seed, rounds: r.rounds, stalled: r.stalled, crates: r.crates, last: r.lastLog })),
      runs: res
    };
  }

  g.DZ_BOT = { next, step, playOut, batch, summary, decide, choose };
})(typeof window !== 'undefined' ? window : globalThis);
