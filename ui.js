/* Dead Zone — UI v0.9.0
   Draws the state from engine.js and turns clicks into DZ.apply() actions.
   Holds no rules of its own. */
{
  const D = DZ, C = DZ_CONTENT;
  const $ = id => document.getElementById(id);
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PCOL = ['#f0c75e', '#5ec8d8', '#f08a6c', '#a98bf0'];
  const FLOORS = ['#5b4635', '#4a3e4b', '#3d4a43', '#5c4a30', '#4b4038', '#3c4553', '#57403e', '#47503a', '#50463a'];
  const SLOTNAME = { h0: 'Left hand', h1: 'Right hand', p0: 'Pack 1', p1: 'Pack 2', p2: 'Pack 3' };
  const HORDER = ['behemoth', 'brute', 'sprinter', 'shambler'];
  const wait = ms => new Promise(r => setTimeout(r, ms));

  let S = null, undo = [];
  const ui = { sel: null, mode: null, slot: null, busy: false, handoff: null, preview: false, handlers: {},
    cfg: { players: [{ name: 'You' }], picks: { rosa: 0, dex: 0, marlowe: 0, tomas: 0 } } };

  /* ---------- persistence ---------- */
  function save() { if (ui.preview) return; try { localStorage.setItem('deadzone.save', JSON.stringify(S)); } catch (e) {} }
  function loadSave() { try { const t = localStorage.getItem('deadzone.save'); const s = t && JSON.parse(t); return s && s.v === 1 && s.phase !== 'won' && s.phase !== 'lost' ? s : null; } catch (e) { return null; } }
  window.claude?.hot?.snapshot?.(() => ({ s: ui.preview ? null : S, undo: undo.slice(-15), cfg: ui.cfg }));

  /* ---------- small helpers ---------- */
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400); }
  function banner(msg) { const b = $('banner'); if (msg) { b.textContent = msg; b.classList.add('show'); } else b.classList.remove('show'); }
  const selScav = () => S && S.scav.find(x => x.id === ui.sel);
  const tierInfo = xp => C.heat.tiers[D.tierOf(xp)];
  function rangeText(g) {
    if (g.kind === 'melee') return 'Range 0 (your zone only)';
    const [lo, hi] = g.range;
    return 'Range ' + (lo === hi ? lo : lo + '\u2013' + hi) + ' (' + (lo === 0 ? 'your zone' + (hi ? ' up to ' + hi + ' away' : '') : lo + (hi > lo ? '\u2013' + hi : '') + ' zones away') + ')';
  }
  const rangeShort = g => g.kind === 'melee' ? 'your zone' : 'range ' + (g.range[0] === g.range[1] ? g.range[0] : g.range[0] + '\u2013' + g.range[1]);
  function gearLine(id) {
    const g = C.gear[id]; if (!g) return '';
    if (g.fire) return 'Thrown \u00b7 ' + rangeText(g) + ' \u00b7 burns every Hollow in the zone \u00b7 single use';
    if (g.kind === 'melee' || g.kind === 'ranged') {
      const door = g.door ? ' \u00b7 opens doors' + (g.door === 'loud' ? ' (loud)' : '') : '';
      return (g.kind === 'melee' ? 'Melee' : 'Ranged') + ' \u00b7 ' + rangeText(g) + ' \u00b7 ' + g.dice + (g.dice > 1 ? ' dice' : ' die') + ', hit on ' + g.acc + '+ \u00b7 damage ' + g.dmg +
        (g.dual ? ' \u00b7 dual' : '') + (g.loud ? ' \u00b7 loud' : '') + door;
    }
    return g.note || '';
  }
  const cellXY = c => ({ r: Math.floor(c / S.map.w), c: c % S.map.w });

  /* ---------- acting ---------- */
  function act(a) {
    if (ui.busy || !S || ui.preview) return false;
    const before = JSON.stringify(S);
    const err = D.apply(S, a);
    if (err) { toast(err); return false; }
    undo.push(before); if (undo.length > 80) undo.shift();
    if (a.type !== 'swap') ui.slot = null;
    ui.mode = null;
    save(); render(); fx();
    if (S.lastRoll && S.lastRoll.id && S.lastRoll.id !== ui.rollId) { ui.rollId = S.lastRoll.id; showCombat(S.lastRoll); }
    flow();
    return true;
  }
  function doUndo() {
    if (ui.busy || !undo.length || ui.preview) return;
    S = JSON.parse(undo.pop());
    ui.rollId = S.lastRoll && S.lastRoll.id;
    ui.mode = null; ui.slot = null; ui.handoff = handoffKey();
    closeModal(); save(); render(); flow();
  }

  function handoffKey() { return S.round + ':' + D.currentPlayer(S); }

  function flow() {
    if (!S || ui.preview) return;
    if (S.phase === 'won' || S.phase === 'lost') { render(); return showOver(); }
    if (S.queue.length) return showChoice();
    if (S.phase === 'hollows') return runHollows();
    const cp = D.currentPlayer(S);
    if (S.players.length > 1 && ui.handoff !== handoffKey()) { ui.handoff = handoffKey(); return showHandoff(cp); }
    autoSelect();
    render();
  }

  function autoSelect() {
    if (S.active != null) { ui.sel = S.active; return; }
    const cur = selScav();
    if (cur && D.canControl(S, cur)) return;
    const cp = D.currentPlayer(S);
    const n = S.scav.find(x => x.owner === cp && !x.dead && !x.done);
    if (n) ui.sel = n.id;
  }

  async function runHollows() {
    if (ui.busy) return;
    ui.busy = true; undo = []; ui.mode = null; ui.slot = null;
    closeModal();
    banner('The Hollow move\u2026');
    render();
    await wait(700);
    while (S.phase === 'hollows') {
      const step = D.hollowStep(S);
      render(); fx();
      await wait(step && step.startsWith('spawn') ? 650 : 520);
    }
    banner(null);
    ui.busy = false;
    save(); render(); flow();
  }

  /* ---------- board ---------- */
  let groundKey = null;
  function renderBoard() {
    const A = DZ_ART, U = A.U, { w, h } = S.map, map = $('map');
    if (map.dataset.wh !== w + 'x' + h) {
      map.setAttribute('viewBox', '0 0 ' + w * U + ' ' + h * U);
      map.innerHTML = A.defs() + '<g id="gGround"></g><g id="gWalls"></g><g id="gLight"></g><g id="gMarks"></g><g id="gHl"></g><g id="gFx"></g>';
      map.dataset.wh = w + 'x' + h; groundKey = null;
    }
    const key = JSON.stringify([S.opId, Object.values(S.map.buildings).map(b => b.opened), Object.values(S.map.doors).map(d => d.open)]);
    if (key !== groundKey) { $('gGround').innerHTML = A.ground(S); $('gWalls').innerHTML = A.walls(S); groundKey = key; }
    $('gLight').innerHTML = A.light(S);
    $('gMarks').innerHTML = A.marks(S);

    const sc = selScav();
    const ctl = sc && !ui.busy && !ui.preview && D.canControl(S, sc);
    const o = ctl ? D.options(S, sc) : null;
    const pc = PCOL[D.currentPlayer(S)];
    let hl = '', labs = '';
    if (o) {
      if (ui.mode && ui.mode.ranged != null) {
        D.rangedTargets(S, sc, ui.mode.ranged).forEach(i => {
          const { r, c } = cellXY(i), x = c * U, y = r * U;
          const P = D.shotPreview(S, sc, ui.mode.ranged, i), lab = previewShort(P);
          hl += '<rect class="tgt pulse" x="' + (x + 4) + '" y="' + (y + 4) + '" width="' + (U - 8) + '" height="' + (U - 8) + '" rx="8" fill="#d6392a" fill-opacity=".2" stroke="#ff5a44" stroke-width="5"><title>' + esc(previewLong(P)) + '</title></rect>' +
            '<g transform="translate(' + (x + 80) + ' ' + (y + 20) + ')" stroke="#ff5a44" stroke-width="3" fill="none"><circle r="10"/><path d="M-16 0h8M8 0h8M0 -16v8M0 8v8"/></g>' ;
          labs += '<span class="plab' + (P.friends.length ? ' warn' : '') + '" style="left:' + (c + 0.5) * 100 / w + '%;top:calc(' + (r + 1) * 100 / h + '% - 24px)">' + esc(lab) + '</span>';
        });
      } else {
        o.moves.forEach(m => {
          const { r, c } = cellXY(m.cell), x = c * U, y = r * U;
          hl += '<rect class="tgt" x="' + (x + 5) + '" y="' + (y + 5) + '" width="' + (U - 10) + '" height="' + (U - 10) + '" rx="8" fill="' + pc + '" fill-opacity=".13" stroke="' + pc + '" stroke-width="3.5"' + (m.via != null ? ' stroke-dasharray="10 7"' : '') + '/>';
          if (m.cost !== 1) hl += '<g><rect x="' + (x + 8) + '" y="' + (y + 8) + '" width="44" height="20" rx="5" fill="' + pc + '"/><text x="' + (x + 30) + '" y="' + (y + 23) + '" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="700" font-size="14" fill="#140f0c">' + (m.cost === 0 ? 'free' : m.cost + ' acts') + '</text></g>';
        });
        o.doors.forEach(k => {
          const [a, b] = k.split('-').map(Number), { r, c } = cellXY(a);
          const R = b === a + 1 ? [(c + 1) * U - 10, r * U + 14, 20, 72] : [c * U + 14, (r + 1) * U - 10, 72, 20];
          hl += '<rect class="door tg tgt pulse" data-k="' + k + '" x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" rx="6" fill="#f6a24f" fill-opacity=".6" stroke="#ffd08a" stroke-width="3"/>';
        });
      }
    }
    $('gHl').innerHTML = hl;
    $('labels').innerHTML = labs;
    renderTokens();
  }

  /* Aim preview text from DZ.shotPreview */
  function previewShort(P) {
    if (P.fire) return 'Burns all ' + P.order.length;
    if (P.friends.length) return 'Friendly fire risk!';
    return P.total + ' hit' + (P.total > 1 ? 's' : '') + ' to clear';
  }
  function previewLong(P) {
    const H = C.hollows;
    if (P.fire) return 'Fire burns everything here: ' + P.order.map(o => H[o.type].name).join(', ') + '.';
    const parts = P.order.map(o => H[o.type].name + (o.max > 1 ? ' (' + o.hp + ' HP, ' + o.hits + ' hit' + (o.hits > 1 ? 's' : '') + ')' : ''));
    return 'Hits land in this order: ' + parts.join(' \u2192 ') + '. About ' + P.total + ' hit' + (P.total > 1 ? 's' : '') + ' to clear the zone' + (P.order.some(o => o.max > 1) ? ' this round (big ones heal at round end)' : '') + '.' + (P.friends.length ? ' Misses wound ' + P.friends.join(', ') + '!' : '');
  }

  function tokenLayout(ss, groups) {
    const out = { s: [], h: [] }, n = ss.length, gN = groups.length;
    let sz, per;
    if (!gN) { sz = n === 1 ? 0.6 : n === 2 ? 0.46 : n <= 4 ? 0.4 : 0.3; per = n <= 4 ? 2 : 3; }
    else { sz = n === 1 ? 0.46 : n === 2 ? 0.42 : 0.3; per = n <= 2 ? 2 : 3; }
    const rows = Math.ceil(n / per), gap = 0.04;
    const yTop = gN ? 0.06 : (1 - (rows * sz + (rows - 1) * gap)) / 2;
    ss.forEach((x, i) => {
      const row = Math.floor(i / per), inRow = Math.min(per, n - row * per), col = i % per;
      const rowW = inRow * sz + (inRow - 1) * 0.03;
      out.s.push({ x: (1 - rowW) / 2 + col * (sz + 0.03), y: yTop + row * (sz + gap), s: sz });
    });
    if (gN) {
      if (!n) {
        const hs = gN === 1 ? 0.62 : gN === 2 ? 0.46 : 0.42;
        groups.forEach((g, i) => {
          if (gN === 1) out.h.push({ x: 0.19, y: 0.16, s: hs });
          else if (gN === 2) out.h.push({ x: 0.04 + i * 0.5, y: 0.27, s: hs });
          else if (gN <= 4) out.h.push({ x: 0.06 + (i % 2) * 0.46, y: 0.06 + Math.floor(i / 2) * 0.46, s: hs });
          else { const cols = 3, z = 0.31; out.h.push({ x: 0.03 + (i % cols) * 0.32, y: 0.03 + Math.floor(i / cols) * 0.32, s: z }); }
        });
      } else {
        const y1 = yTop + rows * (sz + gap) - 0.02, hs = Math.min(0.36, 0.97 - y1), step = Math.min(hs * 0.9, (0.96 - hs) / Math.max(1, gN - 1));
        const total = (gN - 1) * step + hs, x0 = (1 - total) / 2;
        groups.forEach((g, i) => out.h.push({ x: x0 + i * step, y: y1, s: hs }));
      }
    }
    return out;
  }

  function renderTokens() {
    const { w, h } = S.map, cw = 100 / w, ch = 100 / h;
    const want = new Map(), byCell = {};
    const slot = c => (byCell[c] = byCell[c] || { s: [], h: [] });
    S.scav.forEach(x => { if (!x.dead && !x.escaped) slot(x.cell).s.push(x); });
    S.hollows.forEach(x => slot(x.cell).h.push(x));
    for (const k in byCell) {
      const cell = +k, { r, c } = cellXY(cell), ss = byCell[k].s;
      // Stack same-type Hollow; a wounded Brute or Behemoth gets its own token so its HP bar is readable.
      const groups = [];
      HORDER.forEach(t => {
        const all = byCell[k].h.filter(x => x.type === t), max = D.hollowMaxHp(t);
        const hurt = all.filter(x => D.hollowHp(x) < max), fresh = all.filter(x => D.hollowHp(x) >= max);
        hurt.forEach(x => groups.push({ type: t, n: 1, hp: D.hollowHp(x), max, key: 'i' + x.id }));
        if (fresh.length) groups.push({ type: t, n: fresh.length, hp: max, max, key: t });
      });
      const L = tokenLayout(ss, groups);
      ss.forEach((x, i) => { const p = L.s[i]; want.set('s' + x.id, { kind: 'sc', x, l: (c + p.x) * cw, t: (r + p.y) * ch, s: p.s }); });
      groups.forEach((g, i) => { const p = L.h[i]; want.set('h' + g.key + '@' + cell, { kind: 'ho', g, l: (c + p.x) * cw, t: (r + p.y) * ch, s: p.s }); });
    }
    const layer = $('tokens');
    const have = new Map([...layer.children].map(e => [e.dataset.k, e]));
    have.forEach((e, k) => { if (!want.has(k)) e.remove(); });
    want.forEach((v, k) => {
      let e = have.get(k);
      if (!e) {
        e = document.createElement('div');
        e.dataset.k = k;
        if (v.kind === 'sc') { e.className = 'tok sc'; e.dataset.sid = v.x.id; e.style.setProperty('--c', v.x.color); e.title = v.x.name + ' \u2014 ' + v.x.role; }
        else { e.className = 'tok ho new'; e.title = C.hollows[v.g.type].name; requestAnimationFrame(() => requestAnimationFrame(() => e.classList.remove('new'))); }
        e.style.left = v.l + '%'; e.style.top = v.t + '%';
        layer.appendChild(e);
      }
      e.style.left = v.l + '%'; e.style.top = v.t + '%';
      e.style.width = v.s * cw + '%'; e.style.height = v.s * ch + '%';
      if (v.kind === 'ho') {
        const sig = v.g.type + v.g.n + '/' + v.g.hp;
        if (e.dataset.sig !== sig) {
          e.dataset.sig = sig;
          const bar = v.g.max > 1 ? '<span class="hbar" title="' + v.g.hp + ' / ' + v.g.max + ' HP">' + Array.from({ length: v.g.max }, (_, i) => '<i' + (i < v.g.hp ? '' : ' class="x"') + '></i>').join('') + '</span>' : '';
          e.innerHTML = '<svg viewBox="0 0 40 40"><use href="#hv-' + v.g.type + '"/></svg>' + (v.g.n > 1 ? '<b>\u00d7' + v.g.n + '</b>' : '') + bar;
          e.title = v.g.n + ' ' + C.hollows[v.g.type].name + (v.g.n > 1 ? 's' : '') + (v.g.max > 1 ? ' \u2014 ' + v.g.hp + '/' + v.g.max + ' HP' + (v.g.n > 1 ? ' each' : '') : '');
        }
      } else {
        const x = v.x, sig = x.hp + '|' + x.color;
        if (e.dataset.sig !== sig) {
          e.dataset.sig = sig;
          e.innerHTML = DZ_ART.portrait(x) + '<span class="nm">' + esc(x.name) + '</span>' +
            (x.hp < C.heat.maxHp ? '<span class="hp">' + Array.from({ length: C.heat.maxHp }, (_, i) => '<i' + (i < x.hp ? '' : ' class="x"') + '></i>').join('') + '</span>' : '');
        }
        e.classList.toggle('sm', v.s < 0.35);
        e.classList.toggle('act', x.id === ui.sel && !ui.preview);
        e.classList.toggle('done', x.done && S.phase === 'players');
      }
    });
  }

  function fx() {
    if (!S.fx || !S.fx.length) return;
    const { w, h } = S.map, cw = 100 / w, ch = 100 / h;
    S.fx.forEach(f => {
      const { r, c } = cellXY(f.cell);
      const d = document.createElement('div');
      d.className = 'fx ' + f.kind;
      d.style.cssText = 'left:' + c * cw + '%;top:' + r * ch + '%;width:' + cw + '%;height:' + ch + '%';
      $('board').appendChild(d);
      setTimeout(() => d.remove(), 950);
    });
    S.fx = [];
  }

  /* ---------- side panels ---------- */
  function renderHeader() {
    $('hOp').textContent = S.opName.replace(/^Op \d+ \u2014 /, '');
    $('hRound').textContent = 'Round ' + S.round + (S.difficulty && C.surgeDecks[S.difficulty] ? ' \u00b7 ' + C.surgeDecks[S.difficulty].name : '');
    const t = C.heat.tiers[D.teamTier(S)];
    $('hHeat').innerHTML = '<span class="heatchip" style="background:' + t.color + '">' + t.id + ' \u00b7 ' + t.label + '</span>';
    $('hCrates').textContent = S.crates.filter(c => c.taken).length + ' / ' + S.cratesNeeded;
    $('hHol').textContent = S.hollows.length;
    $('bUndo').disabled = ui.busy || !undo.length || ui.preview || S.phase !== 'players';
  }

  function renderTurn() {
    const el = $('turn'), cp = D.currentPlayer(S), p = S.players[cp];
    el.style.setProperty('--pc', PCOL[cp]);
    let h = '', msg = '';
    if (ui.preview) { h = 'Ready when you are'; msg = 'Set up your squad to begin.'; }
    else if (S.phase === 'players') {
      h = S.players.length > 1 ? p.name + '\u2019s turn' : 'Your turn';
      const act = S.active != null && D.getScav(S, S.active);
      const left = S.scav.filter(x => x.owner === cp && !x.dead && !x.escaped && !x.done).map(x => x.name);
      msg = act ? act.name + ' is acting. Spend actions, then press End activation.'
        : 'Pick a scavenger to activate: ' + left.join(', ') + '.';
    } else if (S.phase === 'hollows') { h = 'The Hollow move'; msg = 'Attacks, then movement, then the breaches surge.'; }
    else if (S.phase === 'won') { h = 'Op complete'; msg = S.result; }
    else { h = 'Op failed'; msg = S.result; }
    el.innerHTML = '<h2>' + esc(h) + '</h2><p>' + esc(msg) + '</p>';
  }

  function renderObj() {
    const el = $('obj');
    const got = S.crates.filter(c => c.taken).length, need = S.cratesNeeded, done = got >= need;
    const L = D.living(S), atExit = L.filter(x => x.cell === S.exit).length, holExit = D.hollowsIn(S, S.exit).length;
    const bname = c => { const cell = S.map.cells[c.cell]; return cell.t === 'room' ? S.map.buildings[cell.b].name : 'Street'; };
    let h = '<div class="objhead"><h2>Objective</h2><button data-o="brief">Briefing</button></div><ol class="steps">';
    h += '<li class="' + (done ? 'ok' : 'now') + '"><b>1. Grab the supply crates</b><span class="cnt">' + got + ' / ' + need + '</span><div class="crates">' +
      S.crates.map(c => '<button class="crt' + (c.taken ? ' got' : '') + '" data-cell="' + c.cell + '" title="Show on the map">' + (c.taken ? '\u2713 ' : '') + esc(bname(c)) + '</button>').join('') +
      '</div><small>Each crate is in a corner room. Open the building, walk to the crate and press Grab supply crate. Tap a name to see it on the map.</small></li>';
    const out = S.scav.filter(x => x.escaped);
    h += '<li class="' + (done ? 'now' : 'wait') + '"><b>2. Escape through the EXIT</b><span class="cnt">' + out.length + ' escaped</span><small>' +
      (done ? 'Stand on the EXIT on the west road with no Hollow there and press Escape (free, ends that scavenger\u2019s turn). Escaped scavengers are safe but out of the fight, and no longer count toward Heat. The op ends when nobody is left on the board.' + (holExit ? ' Clear the ' + holExit + ' Hollow standing on it first.' : '') + (atExit ? ' ' + atExit + ' on the EXIT now.' : '') + (out.length ? ' Out: ' + out.map(x => esc(x.name)).join(', ') + '.' : '')
        : 'Unlocks once all ' + need + ' crates are taken. The EXIT is on the west road, at the left edge of the map.') + '</small></li></ol>';
    h += '<p class="hint">' + L.length + ' on the board, ' + S.scav.filter(x => x.escaped).length + ' escaped, ' + S.scav.filter(x => x.dead).length + ' fallen. Your grade depends on how many get out; the op fails only if nobody does.</p>';
    el.innerHTML = h;
  }

  function flashCell(cell) {
    const { w, h } = S.map, { r, c } = cellXY(cell);
    for (let k = 0; k < 2; k++) setTimeout(() => {
      const d = document.createElement('div');
      d.className = 'fx ping';
      d.style.cssText = 'left:' + c * 100 / w + '%;top:' + r * 100 / h + '%;width:' + 100 / w + '%;height:' + 100 / h + '%';
      $('board').appendChild(d); setTimeout(() => d.remove(), 1000);
    }, k * 500);
    $('board').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function showBrief(then) {
    const op = C.ops.find(o => o.id === S.opId) || C.ops[0];
    openModal('<h2>' + esc(S.opName) + '</h2><p>' + esc(S.brief || op.brief) + '</p>' +
      '<h3>To win</h3><ol><li><b>Grab all ' + S.cratesNeeded + ' supply crates</b> from the corner buildings.</li><li><b>Escape through the EXIT</b> on the west road. Once the crates are taken, a scavenger on the EXIT with no Hollow there can Escape for free. The op ends when nobody is left on the board, graded by how many got out.</li></ol>' +
      '<h3>You lose if</h3><p>Nobody escapes. Losing some along the way is allowed, but costs you grade.</p>' +
      '<h3>Loadout</h3><ul>' + S.scav.map(x => { const kit = (S.kitDealt || {})[x.id] || []; const all = D.inventory(x).filter(Boolean); const sig = all.slice(); kit.forEach(k => sig.splice(sig.indexOf(k), 1));
        return '<li><b>' + esc(x.name) + ':</b> ' + (sig.length ? esc(sig.map(g => C.gear[g].name).join(', ')) : 'nothing') + (kit.length ? ' + dealt ' + esc(kit.map(g => C.gear[g].name).join(', ')) : '') + '</li>'; }).join('') +
      '</ul><p class="hint">Trade with Give or Reorganize during play: hand a gun to the cop, an axe to whoever opens doors.</p>' +
      ((S.tips || []).length ? '<h3>Field notes</h3><ul>' + S.tips.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '') +
      '<p class="hint">The Objective panel tracks all of this while you play.</p><div class="btns"><button class="primary" data-m="go">' + (then ? 'Let\u2019s go' : 'Back to the game') + '</button></div>',
      { go: () => { closeModal(); if (then) then(); else if (S.queue.length) showChoice(); } });
  }

  function renderCard() {
    const el = $('card'), sc = selScav();
    if (!sc) { el.innerHTML = '<p class="hint">Select a scavenger.</p>'; return; }
    const ctl = !ui.busy && !ui.preview && D.canControl(S, sc);
    const o = ctl ? D.options(S, sc) : null;
    const tier = tierInfo(sc.xp), ti = D.tierOf(sc.xp), next = C.heat.tiers[ti + 1];
    const maxXp = C.heat.tiers[3].min + 10;
    let h = '<div class="who"><div class="av">' + DZ_ART.portrait(sc) + '</div><div><h2>' + esc(sc.name) + '</h2><small>' + esc(sc.role) +
      (S.players.length > 1 ? ' \u00b7 ' + esc(S.players[sc.owner].name) + '\u2019s' : '') + (sc.dead ? ' \u00b7 dead' : '') + '</small></div></div>';
    h += '<div class="row"><span class="lab">Health</span>' + Array.from({ length: C.heat.maxHp }, (_, i) => '<i class="pip' + (i < sc.hp ? '' : ' x') + '"></i>').join('') + '</div>';
    h += '<div class="row"><span class="lab">Heat</span><span class="heatbar"><i style="width:' + Math.min(100, sc.xp / maxXp * 100) + '%;background:' + tier.color + '"></i>' +
      C.heat.tiers.slice(1).map(t => '<b style="left:' + t.min / maxXp * 100 + '%"></b>').join('') + '</span><small>' + sc.xp + ' \u00b7 ' + tier.label + (next ? ' (' + next.label + ' at ' + next.min + ')' : '') + '</small></div>';
    const max = D.maxActions(sc), left = Math.max(0, max - sc.used);
    const frees = ['freeMove', 'freeMelee', 'freeRanged', 'freeScavenge'].filter(f => sc.perks.includes(f));
    h += '<div class="row"><span class="lab">Actions</span>' + Array.from({ length: max }, (_, i) => '<i class="ap' + (i < left ? '' : ' x') + '"></i>').join('') +
      frees.map(f => '<span class="free' + (sc.freeUsed[f] || (f === 'freeScavenge' && sc.scavenged) ? ' x' : '') + '">' + esc(C.perks[f].name) + '</span>').join('') + '</div>';

    h += '<div class="inv">' + D.SLOTS.map(k => {
      const it = D.slotGet(sc, k), g = it && C.gear[it];
      return '<button class="slot' + (k[0] === 'h' ? ' hand' : '') + (ui.slot === k ? ' pick' : '') + '" data-slot="' + k + '"' + (ctl ? '' : ' disabled') + '><em>' + SLOTNAME[k] + '</em>' +
        (g ? esc(g.name) + '<small>' + esc(gearLine(it)) + '</small>' : '<small>Empty</small>') + '</button>';
    }).join('') + '</div>';
    if (ctl && ui.slot) {
      const it = D.slotGet(sc, ui.slot);
      h += '<div class="slotbar"><span class="hint" style="margin:0;flex-basis:100%">Click another slot to swap' + (sc.reorg ? ' (free now)' : ' \u2014 1 action, then free until you do something else') + '.</span>';
      if (it) {
        h += '<button data-a="discard">Drop</button>';
        o.give.forEach(id => { const t = D.getScav(S, id); h += '<button data-a="give" data-to="' + id + '">Give to ' + esc(t.name) + '</button>'; });
      }
      h += '<button data-a="unslot">Cancel</button></div>';
    }
    if (ctl && !ui.slot) h += '<p class="hint" style="margin:-2px 0 8px">Click two slots to swap them (1 action, then free until you do something else). Only weapons in hand can attack.</p>';
    h += '<div class="perks">' + sc.perks.map(p => '<span class="perk" title="' + esc(C.perks[p].desc) + '">' + esc(C.perks[p].name) + '</span>').join('') + '</div>';

    if (ctl) {
      let b = '';
      [0, 1].forEach(hd => {
        const id = sc.hands[hd], g = id && C.gear[id];
        if (!g || (g.kind !== 'melee' && g.kind !== 'ranged')) return;
        if (sc.hands[0] === sc.hands[1] && hd === 1 && g.dual) return;
        if (g.kind === 'melee') b += '<button data-a="melee" data-h="' + hd + '"' + (o.melee.includes(hd) ? '' : ' disabled title="No Hollow in your zone"') + '>Swing ' + esc(g.name) + '<small style="display:block;font:500 12px Barlow;color:var(--mute);margin-top:2px">your zone</small></button>';
        else b += '<button data-a="aim" data-h="' + hd + '" class="' + (ui.mode && ui.mode.ranged === hd ? 'on' : '') + '"' + (o.ranged.includes(hd) ? '' : ' disabled title="No target in range and sight"') + '>' + (g.fire ? 'Throw ' : 'Shoot ') + esc(g.name) + '<small style="display:block;font:500 12px Barlow;color:var(--mute);margin-top:2px">' + rangeShort(g) + '</small></button>';
      });
      b += '<button data-a="scavenge"' + (o.scavenge ? '' : ' disabled title="' + esc(o.scavengeWhy) + '"') + '>Scavenge</button>';
      b += '<button data-a="racket"' + (o.racket ? '' : ' disabled') + ' title="Draw the Hollow toward you">Make racket</button>';
      if (o.crate) b += '<button data-a="crate" class="wide primary">Grab supply crate</button>';
      if (o.escape) b += '<button data-a="escape" class="wide primary">Escape through the EXIT (free, ends turn)</button>';
      else if (o.escapeWhy) b += '<button class="wide" disabled>Escape \u2014 ' + esc(o.escapeWhy.toLowerCase()) + '</button>';
      o.bodies.forEach(x => { b += '<button data-a="loot" data-to="' + x.sid + '" class="wide"' + (o.lootOk ? '' : ' disabled title="' + esc(o.lootWhy) + '"') + '>Search ' + esc(x.name) + '\u2019s body (' + x.n + ' item' + (x.n > 1 ? 's' : '') + ')' + (o.lootOk ? '' : ' \u2014 ' + esc(o.lootWhy.toLowerCase())) + '</button>'; });
      if (o.heal.includes(sc.id)) b += '<button data-a="heal" data-to="' + sc.id + '">Patch yourself up<small style="display:block;font:500 12px Barlow;color:var(--mute);margin-top:2px">Medic \u00b7 +1 health</small></button>';
      else if (o.bandage.includes(sc.id)) b += '<button data-a="bandage" data-to="' + sc.id + '">Use Bandage on yourself<small style="display:block;font:500 12px Barlow;color:var(--mute);margin-top:2px">+1 health</small></button>';
      b += '<button data-a="end" class="wide primary">End activation (E)</button>';
      h += '<div class="acts">' + b + '</div>';
      const mates = D.scavIn(S, sc.cell).filter(x => x.id !== sc.id);
      if (mates.length) {
        h += '<div class="zone"><div class="lab">In your zone</div>' + mates.map(x => {
          const heal = o.heal.includes(x.id) ? '<button data-a="heal" data-to="' + x.id + '">Patch up <small>Medic, +1</small></button>' :
            o.bandage.includes(x.id) ? '<button data-a="bandage" data-to="' + x.id + '">Bandage <small>+1</small></button>' : '';
          const hurt = x.hp < C.heat.maxHp;
          return '<div class="zrow"><span class="av">' + DZ_ART.portrait(x) + '</span><span class="zn"><b>' + esc(x.name) + '</b><small>' + '\u2665'.repeat(x.hp) + '<span style="opacity:.3">' + '\u2665'.repeat(C.heat.maxHp - x.hp) + '</span>' +
            (hurt && !heal ? ' \u00b7 hurt' + (!sc.perks.includes('medic') && !D.inventory(sc).includes('bandage') ? ' (a Medic or a Bandage can heal)' : '') : '') + '</small></span>' +
            '<button data-a="trade" data-to="' + x.id + '"' + (o.left >= 1 ? '' : ' disabled') + '>Trade <small>1 action</small></button>' + heal + '</div>';
        }).join('') + '</div>';
      }
      let hint = [];
      if (ui.mode && ui.mode.ranged != null) D.rangedTargets(S, sc, ui.mode.ranged).forEach(i => { const d = D.los(S, sc.cell, i); hint.push('<b>' + (d === 0 ? 'Your zone' : d + ' zone' + (d > 1 ? 's' : '') + ' away') + ':</b> ' + esc(previewLong(D.shotPreview(S, sc, ui.mode.ranged, i)))); });
      if (ui.mode && ui.mode.ranged != null) hint.push('Click a zone outlined in red to attack. Range counts zones in a straight line: 0 is your own zone, 1 the next one. Inside buildings you can only see 1 zone. Esc cancels.');
      else {
        if (o.moves.length) hint.push('Click an outlined zone to move' + (o.moves.some(m => m.via != null) ? ' (dashed = Sprint, 2 zones)' : '') + '. A number on a zone is its action cost.');
        if (o.doors.length) hint.push('Click a glowing door to open it with your ' + esc(D.doorTool(sc).name) + (D.doorTool(sc).loud ? ' (loud)' : '') + '.');
        else if (!D.doorTool(sc)) hint.push('No door tool in hand.');
      }
      h += '<p class="hint">' + hint.join('<br>') + '</p>';
    } else if (!ui.preview) {
      let why = sc.dead ? 'Fallen.' : sc.escaped ? 'Escaped. Safe and out of the fight.' : S.phase !== 'players' ? '' : sc.done ? 'Done for this round.' :
        sc.owner !== D.currentPlayer(S) ? 'Waits for ' + S.players[sc.owner].name + '\u2019s turn.' :
        S.active != null ? 'Waiting for ' + D.getScav(S, S.active).name + ' to finish.' : '';
      if (why) h += '<p class="hint">' + esc(why) + '</p>';
    }
    el.innerHTML = h;
  }

  function renderTeam() {
    $('team').innerHTML = S.scav.map(x => {
      const t = tierInfo(x.xp);
      const st = x.dead ? 'dead' : x.escaped ? 'escaped' : S.phase !== 'players' ? '' : x.done ? 'done' : S.active === x.id ? 'acting \u00b7 ' + (D.maxActions(x) - x.used) + ' left' : (D.maxActions(x) - x.used) + ' actions';
      return '<button class="tm' + (x.id === ui.sel ? ' sel' : '') + (x.dead ? ' dead' : '') + '" data-sid="' + x.id + '"><i class="dot">' + DZ_ART.portrait(x) + '</i><span>' + esc(x.name) +
        (S.players.length > 1 ? ' <small>' + esc(S.players[x.owner].name) + '</small>' : '') + '<br><small>' + '\u2665'.repeat(Math.max(0, x.hp)) + ' \u00b7 ' + x.xp + ' heat</small></span>' +
        '<span class="heatchip" style="background:' + t.color + ';font:700 13px Barlow Condensed">' + t.id + '</span><span class="st">' + esc(st) + '</span></button>';
    }).join('');
  }

  function renderLog() {
    const el = $('log');
    el.innerHTML = S.log.slice(-90).map(l => '<p class="' + l.k + '">' + esc(l.m) + '</p>').join('');
    el.scrollTop = el.scrollHeight;
  }

  function combatText(R) {
    const H = C.hollows, nm = (t, n) => n + ' ' + H[t].name + (n > 1 ? 's' : '');
    const list = o => Object.keys(o).map(t => nm(t, o[t])).join(', ');
    const where = R.melee ? 'melee, your zone' : R.dist === 0 ? 'into your own zone' : R.dist + ' zone' + (R.dist > 1 ? 's' : '') + ' away';
    let title, tone, lines = [];
    if (R.fire) { title = R.kills + ' burned'; tone = 'kill'; lines.push('Fire takes everything in the zone: ' + (list(R.killed) || 'nothing') + '.'); }
    else {
      title = !R.hits ? 'Miss' : R.kills ? R.kills + ' down' : (R.chips && R.chips.length) ? 'Wounded' : 'No kill';
      tone = !R.hits ? 'miss' : R.kills ? 'kill' : 'hit';
      const why = [];
      if (R.baseNeed && R.need < R.baseNeed) why.push(R.need + '+ instead of ' + R.baseNeed + '+ thanks to Steady Aim');
      if (R.baseDice && R.dice > R.baseDice) why.push(R.dual ? 'dual-wielding doubles the dice' : 'perks add dice');
      if (R.baseDmg && R.dmg > R.baseDmg) why.push('damage ' + R.dmg + ' with your perk');
      lines.push(R.dice + (R.dice > 1 ? ' dice' : ' die') + ', each needed ' + R.need + '+ to hit' + (why.length ? ' (' + why.join('; ') + ')' : '') + '. ' + (R.hits ? R.hits + ' hit' + (R.hits > 1 ? 's' : '') + (R.misses ? ', ' + R.misses + ' missed.' : '.') : 'Nothing rolled high enough.'));
      if (R.first) lines.push('Lucky rerolled the misses once.');
      if (R.kills) lines.push('Killed ' + list(R.killed) + '.');
      if (R.chips && R.chips.length) lines.push('Wounded ' + R.chips.map(c => 'the ' + H[c.type].name + ' (' + c.from + ' \u2192 ' + c.to + ' HP, ' + Math.ceil(c.to / Math.max(1, R.dmg)) + ' more hit' + (Math.ceil(c.to / Math.max(1, R.dmg)) > 1 ? 's' : '') + ' at this damage, or one hit of damage ' + H[c.type].tough + '+)').join('; ') + '.' + (R.chips.some(c => H[c.type].regen) ? ' Finish it this round: it heals back to full at the end of the round.' : ''));
      if (R.wasted) lines.push(R.wasted + ' hit' + (R.wasted > 1 ? 's' : '') + ' wasted: a ' + H[R.blockedBy].name + ' needs damage ' + H[R.blockedBy].tough + ', the ' + R.weapon.replace(' \u00d72', '') + ' does ' + R.dmg + '.' + (R.melee ? '' : ' Ranged hits go to Brutes and the Behemoth first.'));
      if (R.spare) lines.push(R.spare + ' extra hit' + (R.spare > 1 ? 's' : '') + ' with nothing left to hit.');
    }
    if (R.ff && R.ff.length) lines.push('Friendly fire: ' + R.ff.join(', ') + ' wounded by stray shots.');
    lines.push(R.remaining > 0 ? R.remaining + ' Hollow still in that zone.' : (R.kills ? 'Zone cleared.' : ''));
    return { title, tone, head: R.who + ' \u00b7 ' + R.weapon + ' \u00b7 ' + where, lines: lines.filter(Boolean) };
  }
  const diceHtml = (R, cls) => (R.first ? R.first.map(d => '<span class="die old' + (d >= R.need ? ' hit' : '') + '">' + d + '</span>').join('') + '<span class="arrow">\u2192</span>' : '') +
    (R.rolls || []).map(d => '<span class="die' + (cls || '') + (d >= R.need ? ' hit' : '') + '" data-v="' + d + '">' + d + '</span>').join('');

  function renderDice() {
    const R = S.lastRoll, el = $('dice');
    if (!R || !R.id) { el.textContent = R ? (R.who + ' \u00b7 ' + R.weapon) : 'Dice rolls show here.'; return; }
    const T = combatText(R);
    el.innerHTML = '<b class="dt ' + T.tone + '">' + esc(T.title) + '</b><span>' + esc(T.head) + '</span>' + diceHtml(R) + '<span class="dl">' + esc(T.lines.join(' ')) + '</span>';
  }

  function showCombat(R) {
    const T = combatText(R), { w, h } = S.map, to = cellXY(R.to), fr = cellXY(R.from), U = DZ_ART.U;
    // tracer / slash on the map
    const g = $('gFx');
    if (g) {
      const x1 = fr.c * U + 50, y1 = fr.r * U + 50, x2 = to.c * U + 50, y2 = to.r * U + 50;
      g.innerHTML = R.melee ? '<path class="slash" d="M' + (x2 - 30) + ' ' + (y2 - 25) + 'Q' + (x2 + 5) + ' ' + (y2 - 5) + ' ' + (x2 + 30) + ' ' + (y2 + 28) + '" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round"/>'
        : '<line class="tracer" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + (R.fire ? '#ff8a3a' : '#ffe9a8') + '" stroke-width="5" stroke-linecap="round"/>';
      clearTimeout(showCombat.g); showCombat.g = setTimeout(() => { g.innerHTML = ''; }, 700);
    }
    // floating result over the target zone
    const f = document.createElement('div');
    f.className = 'float ' + T.tone;
    f.textContent = T.tone === 'miss' ? 'MISS' : T.tone === 'hit' ? ((R.chips && R.chips.length) ? '\u2212' + R.chips.reduce((n, c) => n + c.from - c.to, 0) + ' HP' : 'NO KILL') : '\u2212' + R.kills;
    f.style.left = (to.c + 0.5) * 100 / w + '%'; f.style.top = (to.r + 0.45) * 100 / h + '%';
    $('board').appendChild(f); setTimeout(() => f.remove(), 1500);
    // readout card
    let c = $('combat');
    if (!c) { c = document.createElement('div'); c.id = 'combat'; c.className = 'combat'; c.addEventListener('click', () => c.classList.remove('show')); $('board').appendChild(c); }
    c.className = 'combat ' + T.tone;
    c.innerHTML = '<div class="h">' + esc(T.head) + '</div><div class="t">' + esc(T.title) + '</div>' + (R.rolls ? '<div class="dd">' + diceHtml(R, ' spin') + '</div>' : '') +
      '<ul>' + T.lines.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul><div class="h" style="margin-top:6px">Click to close</div>';
    const left = Math.min(78, Math.max(22, (to.c + 0.5) * 100 / w));
    c.style.left = left + '%';
    if (to.r >= h / 2) { c.style.top = 'auto'; c.style.bottom = (100 - to.r * 100 / h + 1) + '%'; } else { c.style.bottom = 'auto'; c.style.top = ((to.r + 1) * 100 / h + 1) + '%'; }
    requestAnimationFrame(() => c.classList.add('show'));
    const spins = [...c.querySelectorAll('.die.spin')];
    let n = 0;
    clearInterval(showCombat.t);
    showCombat.t = setInterval(() => {
      if (++n > 7) { clearInterval(showCombat.t); spins.forEach(d => { d.textContent = d.dataset.v; d.classList.remove('spin'); }); return; }
      spins.forEach(d => { d.textContent = 1 + Math.floor(Math.random() * 6); });
    }, 60);
    spins.forEach(d => d.classList.add('rolling'));
    setTimeout(() => spins.forEach(d => d.classList.remove('rolling')), 480);
    clearTimeout(showCombat.h); showCombat.h = setTimeout(() => c.classList.remove('show'), 5200);
  }

  function renderKey() {
    const A = DZ_ART;
    const items = [['street', 'Street', 'Dashed lines mark zone borders'], ['roof', 'Sealed building', 'Rooftop view. Open a door to go in'],
      ['floor', 'Opened building', 'Interior. Scavenge in here'], ['door', 'Closed door', 'Needs a door tool'], ['doorOpen', 'Open door', 'Free to pass'],
      ['crate', 'Supply crate', 'Grab all four'], ['breach', 'Breach', 'The Hollow pour in here'], ['dormant', 'Dormant breach', 'Opens later'],
      ['exit', 'Exit', 'Escape here once the crates are in'], ['body', 'Fallen scavenger', 'The bag shows gear left to search'], ['racket', 'Racket', 'Noise that draws the Hollow']];
    $('mapkey').innerHTML = '<h3>Map key</h3>' + items.map(([k, a, b]) => '<span>' + A.keyItem(k) + '<span>' + a + '<small>' + b + '</small></span></span>').join('') +
      HORDER.slice().reverse().map(t => { const H = C.hollows[t]; return '<span><svg viewBox="0 0 40 40"><use href="#hv-' + t + '"/></svg><span>' + esc(H.name) + '<small>' + ((H.hp || 1) > 1 ? 'Damage ' + H.tough + '+' + (t === 'behemoth' ? ' or fire' : '') + ' kills in 1 hit, else ' + H.hp + ' HP' + (H.regen ? ', heals each round' : '') : 'Any hit kills' + (H.acts > 1 ? ', acts twice' : '')) + '</small></span></span>'; }).join('');
  }

  function render() {
    if (!S) return;
    renderHeader(); renderBoard(); renderTurn(); renderObj(); renderCard(); renderTeam(); renderLog(); renderDice();
  }

  /* ---------- modals ---------- */
  function openModal(html, handlers, cls) {
    ui.handlers = handlers || {};
    $('mbox').innerHTML = html;
    $('modal').classList.add('show');
    const m = $('mbox'), f = m.querySelector('[autofocus]') || m.querySelector('button.primary') || m.querySelector('button');
    if (f) f.focus({ preventScroll: true });
  }
  function closeModal() { $('modal').classList.remove('show'); ui.handlers = {}; }

  /* Trade window: both inventories side by side. Click one slot, then another (either side) to swap.
     Nothing is spent until Done, and the whole trade costs 1 action. */
  function showTrade(sid, withId, keep) {
    const me = D.getScav(S, sid), them = D.getScav(S, withId);
    if (!keep) ui.trade = { sid, withId, mine: D.inventory(me).slice(), theirs: D.inventory(them).slice(), pick: null };
    const T = ui.trade;
    const changed = JSON.stringify(T.mine) !== JSON.stringify(D.inventory(me)) || JSON.stringify(T.theirs) !== JSON.stringify(D.inventory(them));
    const col = (who, side, list) => '<div class="tcol"><div class="who"><span class="av">' + DZ_ART.portrait(who) + '</span><div><b>' + esc(who.name) + '</b><br><small>' + esc(who.role) + '</small></div></div>' +
      D.SLOTS.map((k, i) => { const it = list[i], g = it && C.gear[it], id = side + ':' + i;
        return '<button class="slot' + (k[0] === 'h' ? ' hand' : '') + (T.pick === id ? ' pick' : '') + '" data-m="tslot" data-v="' + id + '"><em>' + SLOTNAME[k] + '</em>' + (g ? esc(g.name) + '<small>' + esc(gearLine(it)) + '</small>' : '<small>Empty</small>') + '</button>'; }).join('') + '</div>';
    openModal('<h2>Trade</h2><p class="hint">Click an item, then the slot it should go to, on either side. Swap as much as you like: the whole trade costs ' + esc(me.name) + ' 1 action. Only weapons in hand can attack.</p>' +
      '<div class="trade">' + col(me, 'm', T.mine) + '<div class="tmid">\u21c4</div>' + col(them, 't', T.theirs) + '</div>' +
      '<div class="btns"><button class="primary" data-m="tdone"' + (changed ? '' : ' disabled') + '>Done \u2014 trade (1 action)</button><button data-m="treset"' + (changed ? '' : ' disabled') + '>Reset</button><button data-m="tcancel">Cancel</button></div>',
      {
        tslot: v => {
          if (!T.pick) { T.pick = v; return showTrade(sid, withId, true); }
          if (T.pick === v) { T.pick = null; return showTrade(sid, withId, true); }
          const get = id => (id[0] === 'm' ? T.mine : T.theirs), [a, ai] = [get(T.pick), +T.pick.split(':')[1]], [b, bi] = [get(v), +v.split(':')[1]];
          const x = a[ai]; a[ai] = b[bi]; b[bi] = x; T.pick = null;
          showTrade(sid, withId, true);
        },
        treset: () => showTrade(sid, withId),
        tcancel: () => { ui.trade = null; closeModal(); },
        tdone: () => { const m = T.mine.slice(), t = T.theirs.slice(); ui.trade = null; closeModal(); act({ type: 'trade', sid, with: withId, mine: m, theirs: t }); }
      });
  }

  function showChoice() {
    const p = S.queue[0], sc = D.getScav(S, p.sid);
    if (p.kind === 'perk') {
      openModal('<h2>' + esc(sc.name) + ' is running ' + esc(C.heat.tiers[p.tier].label) + '</h2><p>Choose a perk. It lasts for the rest of the op.</p><div class="choice">' +
        p.options.map(o => '<button data-m="perk" data-v="' + o + '"><b>' + esc(C.perks[o].name) + '</b><small>' + esc(C.perks[o].desc) + '</small></button>').join('') + '</div>',
        { perk: v => { closeModal(); act({ type: 'perk', choice: v }); } });
      return;
    }
    const it = p.items[0], g = C.gear[it];
    const free = D.SLOTS.filter(k => !D.slotGet(sc, k));
    const fromBody = p.body && (S.bodies || []).find(b => b.sid === p.body);
    openModal('<h2>' + esc(sc.name) + (fromBody ? ' takes from ' + esc(fromBody.name) + '\u2019s body: ' : ' found: ') + esc(g.name) + '</h2><p>' + esc(gearLine(it)) + '</p>' +
      (p.items.length > 1 ? '<p class="hint">' + (p.items.length - 1) + ' more to sort after this.</p>' : '') +
      '<h3>Where does it go?</h3><p class="hint">Only weapons in hand can attack. Placing it in a full slot ' + (fromBody ? 'leaves what\u2019s there on the body.' : 'drops what\u2019s there.') + '</p><div class="choice">' +
      D.SLOTS.map(k => { const cur = D.slotGet(sc, k); return '<button data-m="place" data-v="' + k + '"' + (k === free[0] ? ' class="primary"' : '') + '><b>' + SLOTNAME[k] + '</b><small>' + (cur ? (fromBody ? 'Swap out ' : 'Drops ') + esc(C.gear[cur].name) : 'Empty') + '</small></button>'; }).join('') +
      '<button data-m="place" data-v="discard"><b>Leave it</b><small>' + (fromBody ? 'It stays on the body for someone else.' : 'Back in the pile.') + '</small></button></div>',
      { place: v => { closeModal(); act({ type: 'place', slot: v }); } });
  }

  function showHandoff(cp) {
    const p = S.players[cp];
    const mine = S.scav.filter(x => x.owner === cp && !x.dead).map(x => x.name).join(', ');
    openModal('<h2 style="color:' + PCOL[cp] + '">Pass to ' + esc(p.name) + '</h2><p>Round ' + S.round + '. ' + esc(p.name) + ' controls ' + esc(mine) + '.</p>' +
      '<div class="btns"><button class="primary" data-m="go">I\u2019m ' + esc(p.name) + ' \u2014 go</button></div>',
      { go: () => { closeModal(); autoSelect(); render(); } });
  }

  function showOver() {
    const won = S.phase === 'won';
    const g = won && S.grade && C.grades.find(x => x.id === S.grade);
    openModal((g ? '<div class="grade">' + g.id + '</div>' : '') + '<h2 style="color:' + (won ? '#b6e39a' : 'var(--blood)') + '">' + (won ? 'Op complete' + (g ? ' \u2014 ' + esc(g.label) : '') : 'Op failed') + '</h2><p>' + esc(S.result) + '</p>' +
      '<p>' + S.round + ' round' + (S.round === 1 ? '' : 's') + ' \u00b7 ' + (S.kills || 0) + ' Hollow put down \u00b7 ' + S.crates.filter(c => c.taken).length + '/' + S.cratesNeeded + ' crates \u00b7 peak Heat ' + C.heat.tiers[D.teamTier(S)].label + '</p>' +
      '<div class="btns"><button class="primary" data-m="again">Play again, same squad</button><button data-m="setup">New setup</button><button data-m="close">Look at the board</button></div>',
      { again: () => startGame(), setup: () => showSetup(), close: closeModal });
  }

  function showSetup() {
    const cfg = ui.cfg, sv = loadSave();
    const op = C.ops[0];
    const owners = cfg.players.map((p, i) => '<option value="' + i + '">' + esc(p.name || 'Player ' + (i + 1)) + '</option>').join('');
    const html = '<h2>Dead Zone</h2><p>A co-op survival game. Your scavengers fight through a city taken by the Hollow. Kills and loot raise your Heat, and Heat makes the surges worse. ' +
      '<a href="#" data-m="rules" style="color:var(--ok)">Rules</a></p>' +
      (sv ? '<div class="btns" style="margin-top:4px"><button class="primary" data-m="cont">Continue saved game (round ' + sv.round + ')</button></div>' : '') +
      '<h3>' + esc(op.name) + '</h3><p>' + esc(op.brief) + '</p>' +
      '<h3>Difficulty</h3><div class="players">' + Object.keys(C.surgeDecks).map(k => '<button data-m="diff" data-v="' + k + '" class="' + ((cfg.difficulty || 'standard') === k ? 'on' : '') + '">' + esc(C.surgeDecks[k].name) + '</button>').join('') + '</div><p class="hint">' + esc(C.surgeDecks[cfg.difficulty || 'standard'].desc) + '</p>' +
      '<h3>Starting gear</h3><div class="players"><button data-m="kit" data-v="1" class="' + (cfg.kit !== false ? 'on' : '') + '">Signature + dealt kit</button><button data-m="kit" data-v="0" class="' + (cfg.kit === false ? 'on' : '') + '">Signature only</button></div>' +
      '<p class="hint">' + (cfg.kit !== false ? 'Everyone keeps their signature gear, then the starter kit (' + C.startingKit.map(g => C.gear[g].name).join(', ') + ') is dealt at random as evenly as possible. With fewer than ' + C.startingKit.length + ' scavengers, some get two.' : 'Each scavenger starts with only their signature gear. Leaner, and harder.') + '</p>' +
      '<h3>Players</h3><div class="players">' + [1, 2, 3, 4].map(n => '<button data-m="np" data-v="' + n + '" class="' + (cfg.players.length === n ? 'on' : '') + '">' + n + (n === 1 ? ' (solo)' : '') + '</button>').join('') + '</div>' +
      (cfg.players.length > 1 ? '<div class="players" style="margin-top:8px">' + cfg.players.map((p, i) => '<input id="pn' + i + '" value="' + esc(p.name) + '" aria-label="Player ' + (i + 1) + ' name" style="border-color:' + PCOL[i] + '">').join('') + '</div><p class="hint">Players take turns on this screen, passing it along. Each one controls their own scavengers.</p>' : '<p class="hint">Solo: you control the whole squad.</p>') +
      '<h3>Squad</h3><p class="hint">Pick 1\u20136 scavengers. Four is the classic size.</p><div class="roster">' +
      C.roster.map(r => {
        const on = r.id in cfg.picks;
        return '<div class="rc' + (on ? ' on' : '') + '" style="--c:' + r.color + '"><label><input type="checkbox" id="pk-' + r.id + '" data-pick="' + r.id + '"' + (on ? ' checked' : '') + '><span class="av">' + DZ_ART.portrait(r) + '</span><span><b>' + esc(r.name) + '</b><br><small>' + esc(r.role) + '</small></span></label>' +
          '<small><b>' + esc(C.perks[r.start].name) + ':</b> ' + esc(C.perks[r.start].desc) + '<br>Signature gear: ' + r.gear.map(g => esc(C.gear[g].name)).join(', ') + '</small>' +
          (cfg.players.length > 1 && on ? '<select id="ow-' + r.id + '" data-own="' + r.id + '" aria-label="Controlled by">' + owners.replace('value="' + cfg.picks[r.id] + '"', 'value="' + cfg.picks[r.id] + '" selected') + '</select>' : '') + '</div>';
      }).join('') + '</div>' +
      '<div class="btns"><button class="primary" data-m="start">Start the op</button>' + (ui.preview ? '' : '<button data-m="close">Back to game</button>') + '</div>';
    openModal(html, {
      np: v => { readNames(); const n = +v; while (cfg.players.length < n) cfg.players.push({ name: 'Player ' + (cfg.players.length + 1) }); cfg.players.length = n; if (n === 1) cfg.players[0].name = cfg.players[0].name === 'Player 1' ? 'You' : cfg.players[0].name; else if (cfg.players[0].name === 'You') cfg.players[0].name = 'Player 1'; let i = 0; for (const k in cfg.picks) cfg.picks[k] = i++ % n; showSetup(); },
      start: () => { readNames(); if (!Object.keys(cfg.picks).length) return toast('Pick at least one scavenger.'); startGame(); },
      cont: () => { S = sv; ui.rollId = S.lastRoll && S.lastRoll.id; ui.preview = false; undo = []; ui.handoff = handoffKey(); closeModal(); render(); flow(); },
      rules: () => showRules(),
      diff: v => { readNames(); cfg.difficulty = v; showSetup(); },
      kit: v => { readNames(); cfg.kit = v === '1'; showSetup(); },
      close: closeModal
    });
  }
  function readNames() { ui.cfg.players.forEach((p, i) => { const e = $('pn' + i); if (e && e.value.trim()) p.name = e.value.trim().slice(0, 20); }); }

  function startGame() {
    const cfg = ui.cfg;
    const picks = C.roster.filter(r => r.id in cfg.picks).map(r => ({ id: r.id, owner: Math.min(cfg.picks[r.id], cfg.players.length - 1) }));
    S = D.newGame({ op: C.ops[0].id, players: cfg.players.map(p => ({ name: p.name })), picks, difficulty: cfg.difficulty || 'standard', kit: cfg.kit !== false, seed: (Math.random() * 4294967295) >>> 0 });
    ui.preview = false; undo = []; ui.sel = null; ui.mode = null; ui.slot = null; ui.handoff = null;
    closeModal(); save(); render();
    showBrief(() => flow());
  }

  function showRules() {
    const gl = [
      ['Scavengers', 'Your squad. Each acts with 3 actions a turn (4 once Warm).'],
      ['The Hollow', 'Shamblers, Sprinters (act twice), Brutes (need damage 2), the Behemoth (damage 3 or fire).'],
      ['Heat', 'Each scavenger\u2019s experience. Kills give 1 (Behemoth 5), crates give 5. Warm 7 = +1 action, Hot 19 and Burning 43 = choose a perk. The hottest living scavenger sets surge strength.'],
      ['Racket', 'Loud weapons, loud door-breaking and the Make racket action leave Racket in a zone. Each scavenger also counts as 1 noise. Hollow that can\u2019t see anyone head for the loudest zone. Racket clears every round.'],
      ['Breaches', 'Where the Hollow pour in. Each active breach draws a surge card every round; the number used depends on Heat.'],
      ['Frenzy', 'A surge card that makes every Hollow of one type act again. Nothing happens while Heat is Cold.'],
      ['Point', 'The player who goes first this round. It passes each round.']
    ];
    openModal('<h2>How to play</h2>' +
      '<p><b>Goal (Op 1):</b> grab all 4 supply crates, then escape through the EXIT one by one (free, when there are no Hollow on it). The op ends when nobody is left on the board and is graded by how many got out: S for everyone. You lose only if nobody escapes. The Objective panel tracks your progress.</p>' +
      '<h3>A round</h3><ol><li><b>Scavengers.</b> Each player, starting with the Point, activates their scavengers one at a time. Finish one before starting the next.</li><li><b>Hollow.</b> Every Hollow attacks a scavenger in its zone (always hits, 1 wound) or moves 1 zone toward the scavengers it can see (the noisiest group), otherwise toward the loudest zone. Sprinters then act again. Then every active breach surges.</li><li><b>End.</b> Racket clears; the Point passes.</li></ol>' +
      '<h3>Actions (1 each)</h3><ul>' +
      '<li><b>Move</b> 1 zone. Leaving a zone with Hollow costs +1 action per Hollow.</li>' +
      '<li><b>Open a door</b> with a door tool in hand. Opening a building for the first time makes the Hollow inside appear: one surge card per room.</li>' +
      '<li><b>Melee</b> Hollow in your zone. <b>Ranged</b>: a zone in range and line of sight (straight streets; only 1 zone into or inside buildings).</li>' +
      '<li><b>Scavenge</b> once per turn inside a building with no Hollow in the zone.</li>' +
      '<li><b>Reorganize/Give</b>: swapping slots or handing gear to someone in your zone costs 1 action, then further swaps are free until you do something else.</li>' +
      '<li><b>Grab crate</b>, <b>Make racket</b>, <b>Patch up</b> (Medic or Bandage).</li>' +
      '<li><b>Trade</b> with a teammate in your zone: open the trade window from the In your zone panel and swap any items between you, all for 1 action. <b>Heal</b> a teammate in your zone with Rosa\u2019s Medic perk or a Bandage (+1 health, 1 action).</li>' +
      '<li><b>Search a body</b>: a fallen scavenger keeps all their gear where they fell. With no Hollow in the zone, spend 1 action to take what you want; whatever you leave stays on the body.</li></ul>' +
      '<h3>Combat</h3><p>Roll the weapon\u2019s dice; each die at or above its number is a hit. Any hit kills a Shambler or Sprinter. <b>Brutes</b> die to one hit of damage 2+; smaller hits chip their 4 HP instead. The <b>Behemoth</b> dies to one hit of damage 3+ or fire; otherwise each hit chips its 6 HP by the weapon\u2019s damage. Both <b>heal back to full at the end of every round</b>, so chip damage only counts if the squad finishes the job that round. Melee hits go where they do the most good. Ranged hits follow the <b>hit order</b>: Shamblers first, then Brutes and the Behemoth, then Sprinters. While aiming, each target zone shows how many hits it will take. Shoot into a zone with other scavengers and every miss wounds one of them. Two identical dual weapons in hand roll double dice.</p>' +
      '<h3>Glossary</h3><dl class="gloss">' + gl.map(([a, b]) => '<dt>' + a + '</dt><dd>' + b + '</dd>').join('') + '</dl>' +
      '<h3>Reading the board</h3><p>Rooftops are sealed buildings; once a door is opened you see the rooms inside. Dashed lines are zone borders. The lit areas follow your scavengers. Hollow of one type in a zone stack into one figure with a count. The map key under the board names everything.</p><h3>Controls</h3><p>Click zones to move, glowing doors to open, red zones to shoot. Click inventory slots to swap. Keys: <b>E</b> end activation, <b>S</b> scavenge, <b>U</b> undo, <b>Esc</b> cancel. Undo restores the dice too, so redoing an attack rolls the same result.</p>' +
      '<p class="hint">Dead Zone v' + C.meta.version + ' \u00b7 rules engine, content pack and UI are separate files, so new ops, gear, enemies and themes are data changes.</p>' +
      '<div class="btns"><button class="primary" data-m="back">Got it</button></div>',
      { back: () => (ui.preview ? showSetup() : (S.queue.length ? showChoice() : closeModal())) });
  }

  /* ---------- input ---------- */
  $('mbox').addEventListener('click', e => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    e.preventDefault();
    const f = ui.handlers[b.dataset.m];
    if (f) f(b.dataset.v);
  });
  $('mbox').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.pick) { readNames(); if (t.checked) ui.cfg.picks[t.dataset.pick] = 0; else delete ui.cfg.picks[t.dataset.pick]; showSetup(); }
    if (t.dataset.own) ui.cfg.picks[t.dataset.own] = +t.value;
  });

  $('board').addEventListener('click', e => {
    if (ui.busy || ui.preview) return;
    const door = e.target.closest('.door.tg');
    if (door) return act({ type: 'door', sid: ui.sel, door: door.getAttribute('data-k') });
    const tok = e.target.closest('.tok.sc');
    const rect = $('map').getBoundingClientRect(), { w, h } = S.map;
    const c = Math.floor((e.clientX - rect.left) / rect.width * w), r = Math.floor((e.clientY - rect.top) / rect.height * h);
    if (c < 0 || r < 0 || c >= w || r >= h) return;
    const i = r * w + c;
    const sc = selScav();
    const ctl = sc && D.canControl(S, sc);
    if (ctl && ui.mode && ui.mode.ranged != null) {
      if (D.rangedTargets(S, sc, ui.mode.ranged).includes(i)) act({ type: 'ranged', sid: sc.id, hand: ui.mode.ranged, to: i });
      return;
    }
    if (tok) {
      const moveInto = ctl && S.active === sc.id && tok.dataset.sid !== sc.id && D.moveTargets(S, sc).some(m => m.cell === i);
      if (!moveInto) return pick(tok.dataset.sid);
    }
    if (ctl && D.moveTargets(S, sc).some(m => m.cell === i)) act({ type: 'move', sid: sc.id, to: i });
  });

  new ResizeObserver(() => { const b = $('board'); if (S) b.classList.toggle('tiny', b.clientWidth / S.map.w < 72); }).observe($('board'));

  function pick(id) {
    const sc = D.getScav(S, id);
    if (!sc) return;
    if (S.active != null && S.active !== id && sc.owner === D.currentPlayer(S) && !sc.done) toast('Finish ' + D.getScav(S, S.active).name + '\u2019s activation first.');
    ui.sel = id; ui.mode = null; ui.slot = null;
    render();
  }

  $('obj').addEventListener('click', e => {
    const b = e.target.closest('[data-cell],[data-o]');
    if (!b || !S) return;
    if (b.dataset.o === 'brief') return showBrief();
    flashCell(+b.dataset.cell);
  });

  $('team').addEventListener('click', e => { const b = e.target.closest('[data-sid]'); if (b) pick(b.dataset.sid); });

  $('card').addEventListener('click', e => {
    const sc = selScav();
    const sl = e.target.closest('[data-slot]');
    if (sl) {
      const k = sl.dataset.slot;
      if (!ui.slot) { ui.slot = k; render(); return; }
      if (ui.slot === k) { ui.slot = null; render(); return; }
      const from = ui.slot;
      if (act({ type: 'swap', sid: sc.id, from, to: k })) { ui.slot = null; render(); }
      return;
    }
    const b = e.target.closest('[data-a]');
    if (!b || b.disabled) return;
    const a = b.dataset.a, hd = +b.dataset.h, to = b.dataset.to;
    switch (a) {
      case 'melee': return act({ type: 'melee', sid: sc.id, hand: hd });
      case 'aim': ui.mode = ui.mode && ui.mode.ranged === hd ? null : { ranged: hd }; return render();
      case 'scavenge': case 'racket': case 'crate': case 'end': case 'escape': return act({ type: a, sid: sc.id });
      case 'heal': case 'bandage': return act({ type: a, sid: sc.id, to });
      case 'loot': return act({ type: 'loot', sid: sc.id, body: to });
      case 'discard': return act({ type: 'discard', sid: sc.id, slot: ui.slot });
      case 'give': return act({ type: 'give', sid: sc.id, from: ui.slot, to });
      case 'trade': return showTrade(sc.id, to);
      case 'unslot': ui.slot = null; return render();
    }
  });

  $('bUndo').addEventListener('click', doUndo);
  $('bRules').addEventListener('click', showRules);
  $('bNew').addEventListener('click', showSetup);

  document.addEventListener('keydown', e => {
    if (e.target.matches('input,select,textarea') || $('modal').classList.contains('show')) return;
    const sc = selScav();
    const k = e.key.toLowerCase();
    if (k === 'escape') { ui.mode = null; ui.slot = null; render(); }
    else if (k === 'u' || (k === 'z' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); doUndo(); }
    else if (k === 'e' && sc && D.canControl(S, sc)) act({ type: 'end', sid: sc.id });
    else if (k === 's' && sc && D.canControl(S, sc)) act({ type: 'scavenge', sid: sc.id });
  });

  window.DZ_DEBUG = { state: () => S, render: () => { render(); flow(); }, set: s => { S = s; ui.preview = false; render(); flow(); } };

  /* ---------- boot ---------- */
  function start(data) {
    renderKey();
    if (data && data.cfg) ui.cfg = data.cfg;
    if (data && data.s) { S = data.s; ui.rollId = S.lastRoll && S.lastRoll.id; undo = data.undo || []; ui.preview = false; ui.handoff = handoffKey(); render(); flow(); return; }
    S = D.newGame({ op: C.ops[0].id, players: [{ name: 'You' }], picks: ['rosa', 'dex', 'marlowe', 'tomas'].map(id => ({ id, owner: 0 })), seed: 7 });
    ui.preview = true;
    render();
    showSetup();
  }
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
