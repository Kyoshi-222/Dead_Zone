/* Dead Zone — UI v0.29.2
   Draws the state from engine.js and turns clicks into DZ.apply() actions.
   Holds no rules of its own. */
{
  const D = DZ, C = DZ_CONTENT;
  const $ = id => document.getElementById(id);
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PCOL = ['#f0c75e', '#5ec8d8', '#f08a6c', '#a98bf0', '#8fd46a', '#f07ab8'];
  const FLOORS = ['#5b4635', '#4a3e4b', '#3d4a43', '#5c4a30', '#4b4038', '#3c4553', '#57403e', '#47503a', '#50463a'];
  const SLOTNAME = { h0: 'Left hand', h1: 'Right hand', p0: 'Pack 1', p1: 'Pack 2', p2: 'Pack 3' };
  const HORDER = ['fallen', 'behemoth', 'brute', 'sprinter', 'shambler'];
  const wait = ms => new Promise(r => setTimeout(r, ms));

  let S = null, undo = [], NR = null;   // NR: the multi-device room this device is in (null = single device)
  const ui = { sel: null, mode: null, slot: null, busy: false, handoff: null, preview: false, handlers: {},
    cfg: { players: [{ name: 'You' }], picks: { rosa: 0, dex: 0, marlowe: 0, tomas: 0 } } };

  /* ---------- persistence ---------- */
  function save() { if (ui.preview || NR) return; try { localStorage.setItem('deadzone.save', JSON.stringify(S)); } catch (e) {} }
  function loadSave() { try { const t = localStorage.getItem('deadzone.save'); const s = t && JSON.parse(t); return s && s.v === 1 && s.phase !== 'won' && s.phase !== 'lost' ? D.migrate(s) : null; } catch (e) { return null; } }
  window.claude?.hot?.snapshot?.(() => ({ s: ui.preview ? null : S, undo: undo.slice(-15), cfg: ui.cfg, ed: window.DZ_EDITOR && DZ_EDITOR.snapshot(), draft: ui.draftOp || null }));

  /* ---------- ops: built-in, saved in the editor, or a playtest draft ---------- */
  function allOps() {
    const mine = (window.DZ_EDITOR ? DZ_EDITOR.myOps() : []).map(o => Object.assign({ mine: true }, o));
    const list = C.ops.concat(mine);
    if (ui.draftOp && !list.some(o => o.id === ui.draftOp.id)) list.push(Object.assign({ draft: true }, ui.draftOp));
    return list;
  }
  const resolveOp = id => allOps().find(o => o.id === id) || C.ops[0];
  const previewGame = op => D.newGame({ op: op.id, opData: C.ops.includes(op) ? null : op, players: [{ name: 'You' }], picks: ['rosa', 'dex', 'marlowe', 'tomas'].map(id => ({ id, owner: 0 })), seed: 7, kit: false });
  function exitWhere() {
    const { w, h } = S.map, r = Math.floor(S.exit / w), c = S.exit % w;
    return c === 0 ? 'at the left edge of the map' : c === w - 1 ? 'at the right edge of the map' : r === 0 ? 'at the top edge of the map' : r === h - 1 ? 'at the bottom edge of the map' : 'in the marked zone';
  }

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
  /* What this op calls its crates ("supply crate" unless the op names them). */
  const crateWord = n => { const w = (S && S.op && S.op.crateName) || 'supply crate'; return n === 1 ? w : w.replace(/y$/, 'ie') + 's'; };
  function gearLine(id) {
    const g = C.gear[id]; if (!g) return '';
    if (g.fire) return 'Thrown \u00b7 ' + rangeText(g) + ' \u00b7 burns every Hollow in the zone \u00b7 single use';
    if (g.lure) return 'Thrown \u00b7 ' + rangeText(g) + ' \u00b7 rings loud (' + g.lure + ' Racket) to pull the Hollow there \u00b7 single use';
    if (g.kind === 'melee' || g.kind === 'ranged') {
      const door = g.door ? ' \u00b7 opens doors' + (g.door === 'loud' ? ' (loud)' : '') : '';
      return (g.kind === 'melee' ? 'Melee' : 'Ranged') + ' \u00b7 ' + rangeText(g) + ' \u00b7 ' + g.dice + (g.dice > 1 ? ' dice' : ' die') + ', hit on ' + g.acc + '+ \u00b7 damage ' + g.dmg +
        (g.dual ? ' \u00b7 dual' : '') + (g.loud ? ' \u00b7 loud' : '') + door;
    }
    return g.note || '';
  }
  const cellXY = c => ({ r: Math.floor(c / S.map.w), c: c % S.map.w });

  /* ---------- acting ---------- */
  // Undo only takes back movement (and ending an activation while the turn is still yours). Any other action,
  // by anyone, is a line in the sand: the undo history is cleared, so you can't undo past an attack, a search,
  // a door, or a move made before someone else acted.
  const UNDOABLE = new Set(['move', 'row', 'board', 'disembark', 'end']);
  function recordUndo(a, before, cpBefore, by) {
    const ok = a && UNDOABLE.has(a.type) && S.phase === 'players' && !S.queue.length && D.currentPlayer(S) === cpBefore;
    if (ok) { undo.push({ st: before, by: by == null ? null : by }); if (undo.length > 80) undo.shift(); } else undo = [];
  }
  function act(a) {
    if (NR && NR.gid) return netAct(a);
    if (ui.busy || !S || ui.preview) return false;
    const before = JSON.stringify(S), cpBefore = D.currentPlayer(S);
    const err = D.apply(S, a);
    if (err) { toast(err); return false; }
    hideCombat();
    recordUndo(a, before, cpBefore);
    if (a.type !== 'swap') ui.slot = null;
    ui.mode = null;
    save(); render(); fx();
    if (S.lastRoll && S.lastRoll.id && S.lastRoll.id !== ui.rollId) { ui.rollId = S.lastRoll.id; showCombat(S.lastRoll); }
    flow();
    return true;
  }
  function doUndo() {
    if (NR && NR.gid) return netUndo();
    if (ui.busy || !undo.length || ui.preview) return;
    S = JSON.parse(undo.pop().st);
    hideCombat();
    ui.rollId = S.lastRoll && S.lastRoll.id;
    ui.mode = null; ui.slot = null; ui.handoff = handoffKey();
    closeModal(); save(); render(); flow();
  }

  function handoffKey() { return S.round + ':' + D.currentPlayer(S); }

  /* ---------- bots: watch the squad play itself ---------- */
  // A player marked as a bot plays its scavengers on a timer. Pause any time, step one action at a time,
  // change the speed, or take over (every player becomes human again).
  const BOT_SPEED = { slow: 1300, normal: 650, fast: 250, max: 70 }, SPEEDS = ['slow', 'normal', 'fast', 'max'];
  const botPlayer = i => !!(S && S.players[i] && S.players[i].bot);
  const anyBots = () => !!(S && S.players.some(p => p.bot));
  function botsTurn() {
    if (NR || !S || ui.preview || S.phase === 'won' || S.phase === 'lost') return false;
    if (S.queue.length) { const sc = D.getScav(S, S.queue[0].sid); return !!sc && botPlayer(sc.owner); }
    return S.phase === 'players' && botPlayer(D.currentPlayer(S));
  }
  function botSchedule(now) {
    clearTimeout(ui.botT);
    if (!botsTurn() || ui.busy || (ui.botPaused && !now)) return;
    ui.botT = setTimeout(botTick, now ? 0 : BOT_SPEED[ui.botSpeed || 'normal']);
  }
  function botTick() {
    if (!botsTurn() || ui.busy) return;
    if ($('modal').classList.contains('show') && !ui.botModalOk) return;
    const mv = DZ_BOT.next(S);
    if (!mv) return;
    if (mv.hollows) return flow();
    const sc = D.getScav(S, mv.sid);
    const line = mv.choice ? mv.why : (sc ? sc.name + ' ' : '') + mv.why;
    const before = JSON.stringify(S), cpBefore = D.currentPlayer(S), L0 = S.log.length;
    const err = DZ_BOT.step(S, mv);
    if (err) { ui.botPaused = true; toast('The bot got stuck: ' + err + ' Paused.'); render(); return; }
    hideCombat();
    S.log.splice(L0, 0, { r: S.round, m: '\u25B8 ' + line, k: 'bot' });
    ui.botWhy = line;
    recordUndo(mv.choice ? null : mv.action, before, cpBefore);
    if (sc && !sc.dead && !sc.escaped) ui.sel = sc.id;
    ui.mode = null; ui.slot = null;
    save(); render(); fx();
    if (S.lastRoll && S.lastRoll.id && S.lastRoll.id !== ui.rollId) { ui.rollId = S.lastRoll.id; showCombat(S.lastRoll); }
    flow();
  }
  // Four small buttons: play/pause, slower, faster, take over. Symbols keep them narrow enough for a phone.
  function botBar() {
    if (NR ? !(netIsAdmin() && netHasBots()) : !anyBots()) return '';
    const sp = SPEEDS.indexOf(ui.botSpeed || 'normal'), nm = ['Slow', 'Normal', 'Fast', 'Max'];
    return '<button data-bot="pause" title="' + (ui.botPaused ? 'Let the bots play' : 'Pause the bots') + '" aria-label="' + (ui.botPaused ? 'Play' : 'Pause') + '" class="pz">' + (ui.botPaused ? '\u25B6' : '\u275A\u275A') + '</button>' +
      '<button data-bot="slower" title="Slower (now ' + nm[sp] + ')" aria-label="Slower"' + (sp <= 0 ? ' disabled' : '') + '>\u00AB</button>' +
      '<button data-bot="faster" title="Faster (now ' + nm[sp] + ')" aria-label="Faster"' + (sp >= SPEEDS.length - 1 ? ' disabled' : '') + '>\u00BB</button>' +
      (NR ? '' : '<button data-bot="take" class="take" title="Every player becomes human again"><span class="lg">Take over</span><span class="sm" aria-label="Take over">\u270B</span></button>');
  }
  function onBotClick(e) {
    const b = e.target.closest('[data-bot]');
    if (!b) return;
    const k = b.dataset.bot;
    if (k === 'pause') { if (NR) return N().update(RP('meta'), { botPaused: !ui.botPaused }); ui.botPaused = !ui.botPaused; render(); if (!ui.botPaused) { if (S.phase === 'hollows') flow(); else botSchedule(); } }
    else if (k === 'slower' || k === 'faster') {
      const i = Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(ui.botSpeed || 'normal') + (k === 'faster' ? 1 : -1)));
      toast('Bot speed: ' + ['Slow', 'Normal', 'Fast', 'Max'][i]);
      if (NR) return N().update(RP('meta'), { botSpeed: SPEEDS[i] });
      ui.botSpeed = SPEEDS[i]; render(); botSchedule();
    }
    else if (k === 'take') { S.players.forEach(p => { p.bot = false; }); ui.botPaused = false; clearTimeout(ui.botT); save(); ui.handoff = handoffKey(); render(); flow(); toast('You have the squad.'); }
  }

  /* ---------- bot test runs: play the op many times and report ---------- */
  function showBotTest(cfgIn, back, forceOp) {
    const cfg = cfgIn || ui.cfg, opData = forceOp || resolveOp(cfg.op);
    const picks = ALLCH().filter(r => r.id in cfg.picks).map(r => ({ id: r.id, owner: 0 }));
    if (!picks.length) return toast('Pick at least one scavenger first.');
    const run = n => {
      openModal('<h2>Bot test: ' + esc(opData.name) + '</h2><p>Playing ' + n + ' games with bots at ' + esc(C.surgeDecks[cfg.difficulty || 'standard'].name) + '\u2026</p><div class="bt-prog"><i id="btp" style="width:0%"></i></div><p class="hint" id="btn">0 / ' + n + '</p>', {});
      DZ_BOT.batch({ op: opData.id, opData: C.ops.includes(opData) ? null : opData, players: [{ name: 'Bot' }], picks, difficulty: cfg.difficulty || 'standard', kit: cfg.kit !== false, seed: (Math.random() * 1e9) >>> 0 }, n,
        (i, t) => { const p = $('btp'), q = $('btn'); if (p) p.style.width = (i * 100 / t) + '%'; if (q) q.textContent = i + ' / ' + t; },
        R => showBotReport(R, cfg, opData, run, back));
    };
    openModal('<h2>Bot test: ' + esc(opData.name) + '</h2><p>Bots play this op over and over with your squad (' + picks.map(p => esc(ALLCH().find(r => r.id === p.id).name)).join(', ') +
      '), difficulty and starting gear. Use it to see how hard an op is and where it goes wrong.</p><p class="hint">The bots play sensibly but simply: they stick together, grab objectives, fight what\u2019s in reach, heal, push cars out of their way, row the boat and burn barricades. They don\u2019t plan tricks like gas wicks, car bombs or the bridge job, so a good player should do better than they do.</p>' +
      '<div class="btns"><button class="primary" data-m="n" data-v="20">Play 20 games</button><button data-m="n" data-v="50">50 games</button><button data-m="n" data-v="100">100 games</button><button data-m="back">Back</button></div>',
      { n: v => run(+v), back: () => back ? back() : closeModal() });
  }
  function showBotReport(R, cfg, opData, run, back) {
    const pct = n => Math.round(n * 100 / Math.max(1, R.games)) + '%', f1 = n => n.toFixed(1);
    const deaths = Object.keys(R.deathBy).sort((a, b) => R.deathBy[b] - R.deathBy[a]);
    const verdict = R.wins / R.games >= 0.8 ? 'Easy for bots.' : R.wins / R.games >= 0.45 ? 'A fair fight.' : R.wins / R.games >= 0.15 ? 'Hard: the bots lose more than they win.' : 'Brutal for bots. A good player should still beat it more often than they do.';
    openModal('<h2>Bot test: ' + esc(opData.name) + '</h2><p><b>' + esc(verdict) + '</b> ' + R.games + ' games at ' + esc(C.surgeDecks[cfg.difficulty || 'standard'].name) + '.</p>' +
      '<div class="bt-grid">' +
      '<div><b>' + pct(R.wins) + '</b><small>won (' + R.wins + ')</small></div>' +
      '<div><b>' + pct(R.fullEscape) + '</b><small>everyone got out</small></div>' +
      '<div><b>' + f1(R.avgRounds) + '</b><small>rounds on average</small></div>' +
      '<div><b>' + f1(R.avgEscaped) + ' / ' + f1(R.avgSize) + '</b><small>escaped per game</small></div>' +
      '<div><b>' + f1(R.avgCrates) + ' / ' + R.cratesNeeded + '</b><small>crates taken</small></div>' +
      (R.bonusN ? '<div><b>' + f1(R.avgBonus) + ' / ' + R.bonusN + '</b><small>bonus objectives</small></div>' : '') +
      '</div>' +
      (R.stalled ? '<p class="hint">' + R.stalled + ' game' + (R.stalled > 1 ? 's' : '') + ' ran past 40 rounds without ending: the bots couldn\u2019t find a way through. That usually means something needs a trick they don\u2019t know.</p>' : '') +
      (deaths.length ? '<h3>Who died most</h3><p>' + deaths.map(n => esc(n) + ' ' + pct(R.deathBy[n])).join(' \u00b7 ') + '</p>' : '<h3>Deaths</h3><p>Nobody died.</p>') +
      (R.worst.length ? '<h3>How some losses ended</h3>' + R.worst.map(w => '<details class="bt-run"><summary>' + (w.stalled ? 'Stalled' : 'Lost') + ' in round ' + w.rounds + ', ' + w.crates + ' crate' + (w.crates === 1 ? '' : 's') + ' taken</summary><ul>' + w.last.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul><button data-m="watch" data-v="' + w.seed + '">Watch this game</button></details>').join('') : '') +
      '<div class="btns"><button class="primary" data-m="again">Run again</button><button data-m="watchnew">Watch a game</button><button data-m="back">Back</button></div>',
      { again: () => run(R.games), back: () => back ? back() : closeModal(), watch: v => watchBots(cfg, +v, opData), watchnew: () => watchBots(cfg, null, opData) });
  }
  // Start a game with every player as a bot (optionally replaying one seed from a test run).
  function watchBots(cfg, seed, forceOp) {
    const opData = forceOp || resolveOp(cfg.op);
    const picks = ALLCH().filter(r => r.id in cfg.picks).map(r => ({ id: r.id, owner: 0 }));
    S = D.newGame({ op: opData.id, opData: C.ops.includes(opData) ? null : opData, players: [{ name: 'Bot', bot: true }], picks, difficulty: cfg.difficulty || 'standard', kit: cfg.kit !== false, seed: seed != null ? seed : (Math.random() * 4294967295) >>> 0 });
    ui.preview = false; undo = []; ui.sel = null; ui.mode = null; ui.slot = null; ui.handoff = handoffKey(); ui.botPaused = false; ui.botWhy = '';
    closeModal(); save();
    if (location.hash === '#editor') location.hash = '';
    setTimeout(() => { render(); flow(); }, 0);
  }

  function flow() {
    if (NR && NR.gid) return flowNet();
    if (!S || ui.preview) return;
    clearTimeout(ui.botT);
    if (S.phase === 'won' || S.phase === 'lost') { render(); return showOver(); }
    if (S.queue.length) { if (botsTurn()) { render(); return botSchedule(); } return showChoice(); }
    if (S.phase === 'hollows') { if (anyBots() && ui.botPaused && botPlayer(0) && S.players.every(p => p.bot)) { render(); return; } return runHollows(); }
    const cp = D.currentPlayer(S);
    if (botPlayer(cp)) { ui.handoff = handoffKey(); autoSelect(); render(); return botSchedule(); }
    if (S.players.length > 1 && ui.handoff !== handoffKey()) { ui.handoff = handoffKey(); return showHandoff(cp); }
    autoSelect();
    render();
  }

  function autoSelect() {
    const cur = selScav();
    if (cur && canCtl(cur)) return;
    const last = S.active != null && D.getScav(S, S.active);
    if (last && canCtl(last)) { ui.sel = last.id; return; }
    const cp = D.currentPlayer(S);
    const n = S.scav.find(x => isMine(x) && !x.dead && !x.escaped && !x.done);
    if (n) ui.sel = n.id;
  }

  async function runHollows() {
    if (ui.busy) return;
    ui.busy = true; undo = []; ui.mode = null; ui.slot = null;
    closeModal();
    banner('The Hollow move\u2026');
    render();
    const k = anyBots() ? { slow: 1.3, normal: 1, fast: 0.4, max: 0.15 }[ui.botSpeed || 'normal'] : 1;
    await wait(700 * k);
    while (S.phase === 'hollows') {
      const step = D.hollowStep(S);
      render(); fx();
      await wait((step && step.startsWith('spawn') ? 650 : 520) * k);
    }
    banner(null);
    ui.busy = false;
    save(); render(); flow();
  }

  /* ---------- board ---------- */
  /* Board size: fit the map to the space, but keep zones readable (scroll on big maps). Zoom buttons override. */
  // The board's scroll box height is set here (not in CSS) so Fit measures exactly the box it has to fit in.
  // The layout viewport height (documentElement.clientHeight) is the visible height on iPad Safari too,
  // toolbars excluded, and it doesn't change when you pinch-zoom.
  function boardBoxH() {
    const vh = document.documentElement.clientHeight || innerHeight, vw = innerWidth;
    if (document.body.classList.contains('tv') || document.body.classList.contains('spect')) {
      // spectators and TVs have no action bar: the board takes the screen, minus the turn line
      const sc = $('boardScroll'), top = sc ? sc.getBoundingClientRect().top + scrollY : 120;
      return Math.round(Math.max(240, vh - top - (document.body.classList.contains('tv') && document.body.classList.contains('tv-noturn') ? 24 : 70)));
    }
    if (vw > 980) {
      // wide: fill the screen below the top bar, leaving room for the action bar under the board
      const sc = $('boardScroll'), top = sc ? sc.getBoundingClientRect().top + scrollY : 120;
      return Math.round(Math.max(260, vh - top - 300)); // room under the map for the turn line and the action bar
    }
    return Math.round(vw > 600 ? vh * 0.62 : vh * 0.54);
  }
  function sizeBoard() {
    if (!S) return;
    const { w, h } = S.map, sc = $('boardScroll'), b = $('board'), BORDER = 16;
    const boxH = boardBoxH();
    sc.style.maxHeight = boxH + 'px';
    const availW = Math.max(200, sc.clientWidth - BORDER - 2), availH = Math.max(120, boxH - BORDER - 2);
    const fit = Math.max(8, Math.min(availW / w, availH / h, 110));
    const cell = ui.zoom === 'fit' ? Math.floor(fit * 100) / 100 : typeof ui.zoom === 'number' ? ui.zoom : Math.max(fit, 54);
    b.style.aspectRatio = w + ' / ' + h;
    b.style.width = (cell * w).toFixed(2) + 'px';
    b.classList.toggle('tiny', cell < 64);
  }
  function scrollToCell(cell, smooth) {
    if (!S) return;
    const sc = $('boardScroll'), b = $('board'), { w, h } = S.map;
    if (sc.scrollWidth <= sc.clientWidth + 2 && sc.scrollHeight <= sc.clientHeight + 2) return;
    const x = (cell % w + 0.5) / w * b.clientWidth, y = (Math.floor(cell / w) + 0.5) / h * b.clientHeight;
    sc.scrollTo({ left: x - sc.clientWidth / 2, top: y - sc.clientHeight / 2, behavior: smooth ? 'smooth' : 'auto' });
  }
  function zoomBy(f) { const b = $('board'); const cur = b.clientWidth / S.map.w; ui.zoom = Math.max(24, Math.min(140, cur * f)); sizeBoard(); const sc = selScav(); if (sc) scrollToCell(sc.cell); }
  $('botctl').addEventListener('click', onBotClick);
  $('zIn').addEventListener('click', () => zoomBy(1.25));
  $('zOut').addEventListener('click', () => zoomBy(0.8));
  $('zFit').addEventListener('click', () => { ui.zoom = ui.zoom === 'fit' ? null : 'fit'; sizeBoard(); });
  new ResizeObserver(() => sizeBoard()).observe($('boardScroll'));
  addEventListener('resize', () => { sizeBoard(); fitTurn(); });
  new ResizeObserver(() => sizeBoard()).observe(document.querySelector('header.top'));
  addEventListener('orientationchange', () => setTimeout(sizeBoard, 250));

  let groundKey = null;
  function renderBoard() {
    const A = DZ_ART, U = A.U, { w, h } = S.map, map = $('map');
    if (map.dataset.wh !== w + 'x' + h) {
      map.setAttribute('viewBox', '0 0 ' + w * U + ' ' + h * U);
      map.innerHTML = '<g id="gGround"></g><g id="gTrain"></g><g id="gWalls"></g><g id="gLight"></g><g id="gMarks"></g><g id="gHl"></g><g id="gFx"></g>';
      map.dataset.wh = w + 'x' + h; groundKey = null;
    }
    sizeBoard();
    const key = JSON.stringify([S.opId, Object.values(S.map.buildings).map(b => [b.opened, b.locked]), Object.values(S.map.doors).map(d => d.open), S.map.cells.map(c => c.looted ? 1 : 0).join(''), (S.trains || []).map(t => t.here), (S.crates || []).map(c => c.taken), (S.objs || []).map(o => o.done), (S.bridges || []).map(b => b.lowered)]);
    if (key !== groundKey) { $('gGround').innerHTML = A.ground(S); $('gWalls').innerHTML = A.walls(S); groundKey = key; }
    renderTrain();
    $('gLight').innerHTML = A.light(S);
    $('gMarks').innerHTML = A.marks(S);

    const sc = selScav();
    const ctl = sc && !ui.busy && !ui.preview && canCtl(sc);
    const o = ctl ? D.options(S, sc) : null;
    const pc = NR ? myColor() : PCOL[D.currentPlayer(S)];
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
    else if (NR && sc && !ui.busy && !ui.preview && S.phase === 'players' && !sc.done && !sc.dead && !sc.escaped && D.actionsLeft(sc) + (sc.free ? 1 : 0) >= 0) {
      // a look, not a control: where this scavenger could move right now (dashed, in its player's colour)
      const pk = colorOf(sc);
      D.moveTargets(S, sc).forEach(m => {
        const { r, c } = cellXY(m.cell), x = c * U, y = r * U;
        hl += '<rect class="tgt peek" x="' + (x + 7) + '" y="' + (y + 7) + '" width="' + (U - 14) + '" height="' + (U - 14) + '" rx="8" fill="' + pk + '" fill-opacity=".08" stroke="' + pk + '" stroke-width="3" stroke-dasharray="9 7"/>';
        if (m.cost !== 1) hl += '<g opacity=".85"><rect x="' + (x + 8) + '" y="' + (y + 8) + '" width="44" height="20" rx="5" fill="' + pk + '"/><text x="' + (x + 30) + '" y="' + (y + 23) + '" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="700" font-size="14" fill="#140f0c">' + (m.cost === 0 ? 'free' : m.cost + ' acts') + '</text></g>';
      });
    }
    $('gHl').innerHTML = hl;
    $('labels').innerHTML = labs;
    renderTokens();
  }

  /* Aim preview text from DZ.shotPreview */
  function previewShort(P) {
    if (P.lure) return 'Lure here';
    if (P.barricade) return 'Burn barricade';
    if (P.fire) return 'Burns all ' + P.order.length;
    if (P.friends.length) return 'Friendly fire risk!';
    return P.total + ' hit' + (P.total > 1 ? 's' : '') + ' to clear';
  }
  function previewLong(P) {
    const H = C.hollows;
    if (P.barricade) return 'The Molotov sets the barricade alight and it collapses. The way is open.';
    if (P.lure) return 'It rings here until the round ends. Hollow that can\u2019t see a scavenger head for the loudest zone.';
    if (P.fire) return 'Fire burns everything here' + (P.order.length ? ': ' + P.order.map(o => H[o.type].name).join(', ') : '') + '.' + (P.friends.length ? ' It burns ' + P.friends.join(', ') + ' too (2 wounds)!' : '');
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

  /* The train slides in from its entry edge and out through its exit edge (back the way it came on a
     track that only reaches one edge). A new or loaded game just shows it where it is. */
  let trainKey = null, trainShown = [];
  function renderTrain() {
    const g = $('gTrain'), T = (S.map.tracks && S.map.tracks.length) ? S.map.tracks : [], key = S.opId + ':' + S.seed + ':' + S.map.w + ':' + T.length;
    if (!T.length) { g.innerHTML = ''; trainKey = key; return; }
    const hereOf = k => { const t = trainOf(k); return !!(t && t.here); };
    // one <g> per track, so each train animates on its own
    if (key !== trainKey || ui.preview || g.children.length !== T.length) {
      trainKey = key;
      g.getAnimations && g.querySelectorAll('g.trk').forEach(x => x.getAnimations().forEach(a => a.cancel()));
      g.innerHTML = T.map((t, k) => '<g class="trk">' + DZ_ART.train(S, false, k) + '</g>').join('');
      trainShown = T.map((t, k) => hereOf(k));
      return;
    }
    const U = DZ_ART.U, E = { N: 'north', S: 'south', E: 'east', W: 'west' };
    T.forEach((tk, k) => {
      const here = hereOf(k), el = g.children[k], tr = trainOf(k);
      if (here === trainShown[k]) return;
      trainShown[k] = here;
      const len = (tk.dir === 'h' ? S.map.w : S.map.h) * U + U, off = { W: [-len, 0], E: [len, 0], N: [0, -len], S: [0, len] };
      const who = multiT() ? 'A train on the ' + lineName(k) : 'A train';
      if (!el.animate) { el.innerHTML = here ? DZ_ART.train(S, false, k) : ''; return; }
      el.getAnimations().forEach(a => a.cancel());
      if (here) {
        const [x, y] = off[tr.from] || [0, 0];
        el.innerHTML = DZ_ART.train(S, true, k);
        el.animate([{ transform: 'translate(' + x + 'px,' + y + 'px)' }, { transform: 'translate(0px,0px)' }], { duration: 2200, easing: 'cubic-bezier(.12,.75,.3,1)' });
        // the Hollow aboard appear once it has stopped
        $('board').classList.add('train-in-' + k); setTimeout(() => $('board').classList.remove('train-in-' + k), 2100);
        toast(who + ' is pulling in from the ' + E[tr.from] + '.');
      } else {
        const [x, y] = off[tr.to] || [0, 0];
        if (!el.innerHTML) el.innerHTML = DZ_ART.train(S, true, k);
        const an = el.animate([{ transform: 'translate(0px,0px)' }, { transform: 'translate(' + x + 'px,' + y + 'px)' }], { duration: 2000, easing: 'cubic-bezier(.55,0,.85,.35)', fill: 'forwards' });
        an.onfinish = () => { if (!hereOf(k)) { el.innerHTML = ''; an.cancel(); } };
        toast(multiT() ? 'The ' + lineName(k) + ' train is pulling out.' : 'The train is pulling out.');
      }
    });
  }

  function renderTokens() {
    const { w, h } = S.map, cw = 100 / w, ch = 100 / h;
    const stuck = new Set(S.herd && S.herd.state === 'moving' ? D.herdBody(S).zones : []);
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
        if (t === 'fallen') { all.forEach(x => groups.push({ type: t, n: 1, hp: D.hollowHp(x), max, key: 'i' + x.id, ids: [x.id], name: x.name })); return; }
        hurt.forEach(x => groups.push({ type: t, n: 1, hp: D.hollowHp(x), max, key: 'i' + x.id, ids: [x.id] }));
        if (fresh.length) groups.push({ type: t, n: fresh.length, hp: max, max, key: t, ids: fresh.map(x => x.id) });
      });
      const L = tokenLayout(ss, groups);
      ss.forEach((x, i) => { const p = L.s[i]; want.set('s' + x.id, { kind: 'sc', x, cell, l: (c + p.x) * cw, t: (r + p.y) * ch, s: p.s }); });
      groups.forEach((g, i) => { const p = L.h[i]; want.set('h' + g.key + '@' + cell, { kind: 'ho', g, cell, l: (c + p.x) * cw, t: (r + p.y) * ch, s: p.s, rail: S.map.cells[cell].t === 'rail', tk: S.map.cells[cell].tk || 0 }); });
    }
    const layer = $('tokens'), prevH = ui.hpos || {}, nextH = {}, alive = new Set(S.hollows.map(x => x.id));
    const have = new Map([...layer.children].filter(e => !e.classList.contains('gone') && !e.classList.contains('ghost')).map(e => [e.dataset.k, e]));
    // Hollow tokens that are no longer wanted: if their Hollow walked off, the new token walks in from here, so just drop
    // this one. If any of them died, fade it out where it stood.
    have.forEach((e, k) => {
      if (want.has(k)) return;
      const ids = (e.dataset.ids || '').split(',').filter(Boolean);
      if (e.classList.contains('ho') && ids.some(id => !alive.has(id))) { e.classList.add('gone'); setTimeout(() => e.remove(), 400); }
      else e.remove();
    });
    want.forEach((v, k) => {
      let e = have.get(k), from = null;
      if (v.kind === 'ho') v.g.ids.forEach(id => { nextH[id] = { l: v.l, t: v.t, s: v.s, cell: v.cell }; });
      if (!e) {
        e = document.createElement('div');
        e.dataset.k = k;
        if (v.kind === 'sc') { e.className = 'tok sc'; e.dataset.sid = v.x.id; e.style.setProperty('--c', v.x.color); e.title = v.x.name + ' \u2014 ' + v.x.role; }
        else {
          e.className = 'tok ho'; e.title = C.hollows[v.g.type].name;
          // came from another zone? walk in from where its Hollow stood. Otherwise it's a spawn: pop in.
          const votes = {};
          v.g.ids.forEach(id => { const p = prevH[id]; if (p && p.cell !== v.cell) { const kk = p.l + ',' + p.t; votes[kk] = votes[kk] || { n: 0, p }; votes[kk].n++; } });
          const best = Object.values(votes).sort((x, y) => y.n - x.n)[0];
          if (best) from = best.p;
          else { e.classList.add('new'); requestAnimationFrame(() => requestAnimationFrame(() => e.classList.remove('new'))); }
        }
        e.style.left = v.l + '%'; e.style.top = v.t + '%';
        layer.appendChild(e);
      } else if (v.kind === 'sc' && e.dataset.cell != null && +e.dataset.cell !== v.cell) {
        from = { l: parseFloat(e.style.left), t: parseFloat(e.style.top), s: parseFloat(e.style.width) / cw, cell: +e.dataset.cell };
      }
      else if (v.kind === 'ho') {
        // Hollow joining a group that's already standing here: a stand-in walks over and folds into it
        const joined = v.g.ids.map(id => prevH[id]).filter(p => p && p.cell !== v.cell);
        if (joined.length) {
          const gh = document.createElement('div');
          gh.className = 'tok ho ghost'; gh.innerHTML = '<svg viewBox="0 0 40 40"><use href="#hv-' + v.g.type + '"/></svg>';
          gh.style.left = v.l + '%'; gh.style.top = v.t + '%'; gh.style.width = v.s * cw + '%'; gh.style.height = v.s * ch + '%';
          layer.appendChild(gh);
          const an = walk(gh, joined[0], v, cw, ch);
          if (an) an.onfinish = an.oncancel = () => gh.remove(); else gh.remove();
        }
      }
      if (v.kind === 'ho') e.dataset.ids = v.g.ids.join(',');
      e.dataset.cell = v.cell;
      if (from) walk(e, from, v, cw, ch);
      e.style.left = v.l + '%'; e.style.top = v.t + '%';
      e.style.width = v.s * cw + '%'; e.style.height = v.s * ch + '%';
      if (v.kind === 'ho') {
        const st = stuck.has(v.cell) && v.g.type !== 'fallen';
        e.classList.toggle('stuck', st); e.title = C.hollows[v.g.type].name + (st ? ' \u2014 stuck in the herd until it passes' : '');
        e.classList.toggle('onrail', !!v.rail); for (let k = 0; k < 6; k++) e.classList.toggle('tk' + k, !!v.rail && v.tk === k);
        const hk = [].concat(...v.g.ids.map(id => { const h = S.hollows.find(y => y.id === id); return h ? (h.items || []).filter(D.isKeycard) : []; }));
        const sig = v.g.type + v.g.n + '/' + v.g.hp + hk.join();
        if (e.dataset.sig !== sig) {
          e.dataset.sig = sig;
          const bar = v.g.max > 1 ? '<span class="hbar" title="' + v.g.hp + ' / ' + v.g.max + ' HP">' + Array.from({ length: v.g.max }, (_, i) => '<i' + (i < v.g.hp ? '' : ' class="x"') + '></i>').join('') + '</span>' : '';
          e.innerHTML = '<svg viewBox="0 0 40 40"><use href="#hv-' + v.g.type + '"/></svg>' + (v.g.n > 1 ? '<b>\u00d7' + v.g.n + '</b>' : '') + bar + (v.g.name ? '<span class="nm">' + esc(v.g.name) + '</span>' : '') + CARRIED(hk, 'The Fallen ' + (v.g.name || '') + ' has');
          e.title = v.g.n + ' ' + C.hollows[v.g.type].name + (v.g.n > 1 ? 's' : '') + (v.g.max > 1 ? ' \u2014 ' + v.g.hp + '/' + v.g.max + ' HP' + (v.g.n > 1 ? ' each' : '') : '');
        }
      } else {
        const x = v.x, xk = D.inventory(x).filter(D.isKeycard), sig = x.hp + '|' + x.color + xk.join();
        if (e.dataset.sig !== sig) {
          e.dataset.sig = sig;
          e.innerHTML = DZ_ART.portrait(x) + '<span class="nm">' + esc(x.name) + '</span>' + CARRIED(xk, x.name + ' carries') +
            (x.hp < C.heat.maxHp ? '<span class="hp">' + Array.from({ length: C.heat.maxHp }, (_, i) => '<i' + (i < x.hp ? '' : ' class="x"') + '></i>').join('') + '</span>' : '');
        }
        e.classList.toggle('sm', v.s < 0.35);
        e.classList.toggle('act', x.id === ui.sel && !ui.preview);
        const st = scState(x);
        e.classList.toggle('done', st === 'done'); e.classList.toggle('acting', st === 'acting'); e.classList.toggle('other', st === 'other');
        e.style.setProperty('--pc', colorOf(x));
      }
    });
    ui.hpos = nextH;
  }

  // the keycard rides on whoever has it: a small blue card on the token
  // Objective items someone carries (keycards) sit around their token's ring, one card per item, clockwise from the top right.
  function CARRIED(ids, who) {
    return ids.map((id, i) => {
      const o = D.keyObj(S, id), b = o && o.locks != null && S.map.buildings[o.locks];
      const a = (40 + i * 52) * Math.PI / 180, l = 50 + 50 * Math.sin(a), t = 50 - 50 * Math.cos(a);
      return KEYBADGE(who + ' the keycard for the ' + (b ? b.name : 'padlocked building'), 'left:' + l.toFixed(1) + '%;top:' + t.toFixed(1) + '%');
    }).join('');
  }
  function KEYBADGE(t, pos) { return '<span class="kc" style="' + (pos || '') + '" title="' + esc(t) + '"><svg viewBox="0 0 24 16"><rect x="1" y="1" width="22" height="14" rx="2.5" fill="#4f8cff" stroke="#0c1a33" stroke-width="1.6"/><rect x="3.5" y="4" width="7" height="5" rx="1" fill="#e9d27a"/><path d="M13 5h7M13 8h7M3.5 12h16" stroke="#dce8ff" stroke-width="1.4"/></svg></span>'; }

  /* A token walks from its old spot to its new one, zone by zone: a Sprint (2 zones) goes through the zone in between
     instead of cutting the corner. The token's left/top jump to the end and a transform carries it from the start. */
  function walk(e, from, to, cw, ch) {
    const layer = $('tokens'), W = layer.clientWidth, H = layer.clientHeight;
    if (!e.animate || !W || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    const pts = [[from.l, from.t]], w = S.map.w;
    const adj = (a, b) => Math.abs(a % w - b % w) + Math.abs(Math.floor(a / w) - Math.floor(b / w)) === 1;
    if (from.cell != null && !adj(from.cell, to.cell)) {
      // the zone in between: a neighbour of both that can be walked
      const via = D.neighbors(S, from.cell).find(n => adj(n, to.cell) && D.edge(S, from.cell, n) !== 'wall' && D.edge(S, n, to.cell) !== 'wall');
      if (via != null) { const { r, c } = cellXY(via), sz = (from.s + to.s) / 2; pts.push([(c + 0.5 - sz / 2) * cw, (r + 0.5 - sz / 2) * ch]); }
    }
    pts.push([to.l, to.t]);
    const px = ([l, t]) => [(l - to.l) / 100 * W, (t - to.t) / 100 * H];
    const legs = pts.length - 1, dur = 300 + 220 * legs;
    const frames = pts.map((p, i) => { const [x, y] = px(p); return { transform: 'translate(' + x + 'px,' + y + 'px)' + (i > 0 && i < pts.length - 1 ? ' scale(1.06)' : ''), offset: i / legs }; });
    if (legs === 1) frames.splice(1, 0, { transform: 'translate(' + px(pts[0])[0] / 2 + 'px,' + px(pts[0])[1] / 2 + 'px) scale(1.08)', offset: 0.5 });
    // no CSS slide underneath: the animation does the moving
    e.style.transition = 'none';
    e.getAnimations().forEach(an => { if (an.id === 'walk') an.cancel(); });
    const an = e.animate(frames, { duration: dur, easing: 'ease-in-out' });
    an.id = 'walk';
    an.onfinish = an.oncancel = () => { e.style.transition = ''; };
    return an;
  }

  function fx() {
    if (!S.fx || !S.fx.length) return;
    const { w, h } = S.map, cw = 100 / w, ch = 100 / h;
    S.fx.forEach(f => {
      const { r, c } = cellXY(f.cell);
      if (f.kind === 'boom') return boomFx(f, r, c, cw, ch);
      const d = document.createElement('div');
      d.className = 'fx ' + f.kind;
      d.style.cssText = 'left:' + c * cw + '%;top:' + r * ch + '%;width:' + cw + '%;height:' + ch + '%';
      $('board').appendChild(d);
      setTimeout(() => d.remove(), 950);
    });
    S.fx = [];
  }

  /* A car going up. Layered like a real fireball: a white-hot core that flares and dies first, a billowing
     orange body (turbulence-distorted, so its edge boils instead of being a clean circle), dark red edges,
     then rolling black smoke that rises and thins. Glowing embers and dark debris fly out, a heat shimmer ring
     rolls past, and the ground lights up orange. It fills the car's zone and rolls about halfway into the zones
     the blast reaches, clipped so nothing spills through a wall into a building. The board shakes. */
  function boomFx(f, r, c, cw, ch) {
    const d = document.createElement('div'), W = S.map.w;
    d.className = 'boomfx';
    d.style.cssText = 'left:' + (c - 1) * cw + '%;top:' + (r - 1) * ch + '%;width:' + 3 * cw + '%;height:' + 3 * ch + '%';
    const zones = [f.cell].concat(f.ring || []);
    const u = Math.random().toString(36).slice(2, 8), seed = 1 + Math.floor(Math.random() * 90);
    const has = (dr, dc) => zones.includes((r + dr) * W + c + dc);
    const clip = zones.map(z => { const zr = Math.floor(z / W) - r + 1, zc = z % W - c + 1; return '<rect x="' + (zc * 100 - 1) + '" y="' + (zr * 100 - 1) + '" width="102" height="102"/>'; }).join('');
    const rnd = (a, b) => a + Math.random() * (b - a), n1 = x => x.toFixed(1);
    // the shape of the blast: a lumpy cluster over the car's zone, plus a lobe into each zone it reaches
    const blobs = [[150, 150, 56]];
    for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2 + rnd(-0.3, 0.3), dd = rnd(22, 36); blobs.push([150 + Math.cos(a) * dd, 150 + Math.sin(a) * dd, rnd(34, 44)]); }
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, dr = Math.round(Math.sin(a)), dc = Math.round(Math.cos(a));
      if (!has(dr, dc)) continue;
      const diag = k % 2 === 1, dist = diag ? 72 : 64, rr = diag ? 27 : 34, j = rnd(-0.15, 0.15);
      blobs.push([150 + Math.cos(a + j) * dist, 150 + Math.sin(a + j) * dist, rr + rnd(0, 5)]);
    }
    const cluster = k => blobs.map(([x, y, rr]) => '<circle cx="' + n1(x) + '" cy="' + n1(y) + '" r="' + n1(rr * k) + '"/>').join('');
    // embers and debris
    let embers = '', debris = '';
    for (let k = 0; k < 22; k++) {
      const a = rnd(0, Math.PI * 2), l = rnd(45, 115);
      embers += '<circle class="be" cx="150" cy="150" r="' + n1(rnd(1.4, 3.2)) + '" style="--dx:' + n1(Math.cos(a) * l) + 'px;--dy:' + n1(Math.sin(a) * l - rnd(0, 18)) + 'px;animation-delay:' + n1(rnd(0, 0.15)) + 's;animation-duration:' + n1(rnd(0.7, 1.3)) + 's"/>';
    }
    for (let k = 0; k < 9; k++) {
      const a = rnd(0, Math.PI * 2), l = rnd(50, 100), sz = rnd(3, 6);
      debris += '<rect class="bd" x="' + n1(150 - sz / 2) + '" y="' + n1(150 - sz / 2) + '" width="' + n1(sz) + '" height="' + n1(sz * rnd(0.5, 1)) + '" style="--dx:' + n1(Math.cos(a) * l) + 'px;--dy:' + n1(Math.sin(a) * l) + 'px;--rot:' + n1(rnd(-540, 540)) + 'deg;animation-delay:' + n1(rnd(0, 0.06)) + 's"/>';
    }
    d.innerHTML = '<svg viewBox="0 0 300 300" preserveAspectRatio="none"><defs>' +
      '<clipPath id="bc' + u + '">' + clip + '</clipPath>' +
      // boiling edges: fractal noise pushes the shapes around, and the noise itself drifts while it burns
      '<filter id="bfF' + u + '" x="-40%" y="-40%" width="180%" height="180%"><feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="3" seed="' + seed + '" result="n"><animate attributeName="baseFrequency" dur="1.8s" values="0.06;0.03" fill="freeze"/></feTurbulence>' +
        '<feDisplacementMap in="SourceGraphic" in2="n" scale="26" xChannelSelector="R" yChannelSelector="G"/></filter>' +
      '<filter id="bfS' + u + '" x="-50%" y="-50%" width="200%" height="200%"><feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="4" seed="' + (seed + 7) + '" result="n"><animate attributeName="baseFrequency" dur="2.6s" values="0.04;0.02" fill="freeze"/></feTurbulence>' +
        '<feDisplacementMap in="SourceGraphic" in2="n" scale="34" xChannelSelector="R" yChannelSelector="G" result="d"/><feGaussianBlur in="d" stdDeviation="2.2"/></filter>' +
      '<filter id="bfG' + u + '" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="9"/></filter>' +
      '<filter id="bfE' + u + '" x="-300%" y="-300%" width="700%" height="700%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<radialGradient id="bgL' + u + '"><stop offset="0" stop-color="#ffb040" stop-opacity=".75"/><stop offset=".55" stop-color="#ff6a1a" stop-opacity=".35"/><stop offset="1" stop-color="#ff4a00" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="bgH' + u + '" cx="150" cy="150" r="90" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#fff2b0"/><stop offset=".8" stop-color="#ffc640"/><stop offset="1" stop-color="#ff9a20"/></radialGradient>' +
      '<radialGradient id="bgO' + u + '" cx="150" cy="150" r="115" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffd860"/><stop offset=".35" stop-color="#ff9a2a"/><stop offset=".7" stop-color="#f0561a"/><stop offset="1" stop-color="#a8200c"/></radialGradient>' +
      '<radialGradient id="bgR' + u + '" cx="150" cy="150" r="120" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#c8401a"/><stop offset=".6" stop-color="#7a1a0a"/><stop offset="1" stop-color="#2a0a06"/></radialGradient>' +
      '<radialGradient id="bgS' + u + '" cx="150" cy="150" r="120" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4a4240"/><stop offset=".6" stop-color="#2c2624"/><stop offset="1" stop-color="#151210"/></radialGradient>' +
      '</defs><g clip-path="url(#bc' + u + ')">' +
        '<circle class="blight" cx="150" cy="150" r="150" fill="url(#bgL' + u + ')"/>' +
        '<g class="bsmoke" filter="url(#bfS' + u + ')" fill="url(#bgS' + u + ')">' + cluster(1.08) + '</g>' +
        '<g class="bdark" filter="url(#bfF' + u + ')" fill="url(#bgR' + u + ')">' + cluster(1.04) + '</g>' +
        '<g class="bfire" filter="url(#bfF' + u + ')" fill="url(#bgO' + u + ')">' + cluster(0.94) + '</g>' +
        '<g class="bhot" filter="url(#bfF' + u + ')" fill="url(#bgH' + u + ')">' + cluster(0.62) + '</g>' +
        '<circle class="bglow" cx="150" cy="150" r="48" fill="#fff4c8" filter="url(#bfG' + u + ')"/>' +
        '<circle class="bring" cx="150" cy="150" r="40" filter="url(#bfG' + u + ')"/>' +
        '<g filter="url(#bfE' + u + ')">' + embers + '</g>' + debris +
      '</g></svg>';
    $('board').appendChild(d);
    const bd = $('board');
    bd.classList.remove('shake'); void bd.offsetWidth; bd.classList.add('shake');
    setTimeout(() => bd.classList.remove('shake'), 550);
    setTimeout(() => d.remove(), 3400);
  }

  /* ---------- side panels ---------- */
  function renderHeader() {
    $('hOp').textContent = S.opName.replace(/^Op \d+ \u2014 /, '');
    $('hRound').textContent = 'Round ' + S.round + (S.difficulty && C.surgeDecks[S.difficulty] ? ' \u00b7 ' + C.surgeDecks[S.difficulty].name : '');
    const t = C.heat.tiers[D.teamTier(S)];
    $('hHeat').innerHTML = '<span class="heatchip" style="background:' + t.color + '">' + t.id + ' \u00b7 ' + t.label + '</span>';
    $('hCrates').textContent = S.crates.filter(c => c.taken).length + ' / ' + S.cratesNeeded;
    $('hHol').textContent = S.hollows.length;
    $('bUndo').disabled = ui.busy || !undo.length || ui.preview || S.phase !== 'players' || (NR && undo[undo.length - 1].by !== NR.uid);
  }

  // At a glance: 'acting' = started its activation and hasn't ended it (glows), 'done' = spent (grey),
  // 'other' = belongs to a player who isn't up right now (faded, dashed ring in its owner's colour).
  function fitTurn() {
    const box = document.querySelector('#turn .tsc'), t = box && box.firstChild;
    if (!t) return;
    t.classList.remove('roll'); t.style.removeProperty('--d');
    const over = t.scrollWidth - box.clientWidth;
    if (over > 2) { t.style.setProperty('--d', -(over + 4) + 'px'); t.style.animationDuration = Math.max(5, 3 + over / 28) + 's'; t.classList.add('roll'); }
  }
  function scState(x) {
    if (ui.preview || S.phase !== 'players' || x.dead || x.escaped) return '';
    if (x.done) return 'done';
    if (x.acted) return 'acting';
    if ((NR || S.players.length > 1) && !isMine(x)) return 'other';
    return '';
  }
  // Under the map: who's up and what to do next, on one line. Text too long for the line slides back and forth.
  function renderTurn() {
    const el = $('turn'), cp = D.currentPlayer(S), p = S.players[cp];
    el.style.setProperty('--pc', NR ? myColor() : PCOL[cp]);
    let h = '', msg = '';
    if (ui.preview) { h = NR ? 'Room: ' + (NR.meta ? NR.meta.name : '') : 'Ready when you are'; msg = NR ? 'Waiting for the admin to start the op.' : 'Set up your squad to begin.'; }
    else if (NR && S.phase === 'players') { const t = netTurnText(); h = t[0]; msg = t[1]; }
    else if (S.phase === 'players') {
      h = S.players.length > 1 ? p.name + '\u2019s turn' : 'Your turn';
      const left = S.scav.filter(x => x.owner === cp && !x.dead && !x.escaped && !x.done).map(x => x.name);
      const mid = S.scav.filter(x => x.owner === cp && x.acted && !x.done && !x.dead && !x.escaped).length;
      msg = left.length + ' scavenger' + (left.length === 1 ? '' : 's') + ' still to act' + (mid ? ' (' + mid + ' mid-activation)' : '') + '. Switch between them freely; press End activation when each is finished.';
      if (botPlayer(cp)) { h = (S.players.length > 1 ? p.name + ' (bot)' : 'Bots') + (ui.botPaused ? ' \u00b7 paused' : ' playing'); msg = ui.botWhy || 'Thinking\u2026'; }
    } else if (S.phase === 'hollows') { h = 'The Hollow move'; msg = 'Attacks, then movement, then the breaches surge.'; }
    else if (S.phase === 'won') { h = 'Op complete'; msg = S.result; }
    else { h = 'Op failed'; msg = S.result; }
    if (el.dataset.txt !== h + '|' + msg) { el.dataset.txt = h + '|' + msg; el.title = h + ': ' + msg; el.innerHTML = '<b>' + esc(h) + '</b><span class="tsc"><span class="tin">' + esc(msg) + '</span></span>'; fitTurn(); }
    const bc = $('botctl'), bb = botBar();
    bc.innerHTML = bb; bc.hidden = !bb; bc.style.setProperty('--pc', NR ? myColor() : PCOL[cp]);
  }

  const trainOf = tk => (S.trains || []).find(t => t.track === (tk || 0));
  const multiT = () => (S.trains || []).length > 1;
  const lineName = tk => { const t = S.map.tracks && S.map.tracks[tk || 0]; return (t && t.name) || 'line ' + ((tk || 0) + 1); };
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1);
  // Where a keycard is right now: still at its spot, in someone's pack, on a body, on a Fallen, or on the ground.
  function keyWhere(k) {
    const id = 'keycard:' + k.i, at = c => { const cl = S.map.cells[c]; return cl.t === 'room' ? S.map.buildings[cl.b].name : 'the street'; };
    if (!k.taken) return { cell: k.cell, text: at(k.cell) };
    const sc = S.scav.find(x => !x.dead && D.inventory(x).includes(id)); if (sc) return { cell: sc.cell, text: 'carried by ' + sc.name };
    const b = (S.bodies || []).find(x => (x.items || []).includes(id)); if (b) return { cell: b.cell, text: 'on ' + b.name + '\u2019s body' };
    const f = S.hollows.find(h => (h.items || []).includes(id)); if (f) return { cell: f.cell, text: 'on the Fallen ' + (f.name || '') };
    const g = (S.items || []).find(x => x.item === id); if (g) return { cell: g.cell, text: 'on the ground' };
    return { cell: k.cell, text: 'lost' };
  }
  function renderObj() {
    const el = $('obj');
    const got = S.crates.filter(c => c.taken).length, need = S.cratesNeeded, done = got >= need;
    const L = D.living(S), atExit = L.filter(x => x.cell === S.exit).length, holExit = D.hollowsIn(S, S.exit).length;
    const bname = c => { const cell = S.map.cells[c.cell]; return cell.t === 'room' ? S.map.buildings[cell.b].name : cell.t === 'rail' ? 'On the ' + (multiT() ? lineName(cell.tk) + ' ' : '') + 'train' + (trainOf(cell.tk) && !trainOf(cell.tk).here ? ' (away)' : '') : 'Street'; };
    let h = '<div class="objhead"><h2>Objective</h2><button data-o="brief">Briefing</button></div><ol class="steps">';
    if (need) h += '<li class="' + (done ? 'ok' : 'now') + '"><b>1. Grab ' + (need < S.crates.length ? 'any ' + need + ' of the ' + S.crates.length + ' ' : 'the ') + crateWord(need < S.crates.length ? S.crates.length : need) + '</b><span class="cnt">' + got + ' / ' + need + '</span><div class="crates">' +
      S.crates.map(c => '<button class="crt' + (c.taken ? ' got' : '') + '" data-cell="' + c.cell + '" title="Show on the map">' + (c.taken ? '\u2713 ' : '') + esc(bname(c)) + '</button>').join('') +
      '</div><small>Walk to each crate (open buildings as needed) and press Grab ' + crateWord(1) + '. Tap a name to see it on the map.</small></li>';
    const objs = S.objs || [], keys = objs.filter(o => o.type === 'key'), bonus = objs.filter(o => o.bonus);
    const where = cell => { const c = S.map.cells[cell]; return c.t === 'room' ? S.map.buildings[c.b].name : 'the street'; };
    let n = need ? 2 : 1;
    keys.forEach(k => {
      const b = k.locks != null ? S.map.buildings[k.locks] : null;
      const kw = keyWhere(k);
      h += '<li class="' + (k.done ? 'ok' : 'now') + '"><b>' + (n++) + '. Unlock the ' + esc(b ? b.name : 'door') + '</b><span class="cnt">' + (k.done ? '\u2713' : 'locked') + '</span><div class="crates"><button class="crt' + (k.done ? ' got' : '') + '" data-cell="' + (k.done ? k.cell : kw.cell) + '" title="Show on the map">' + (k.done ? '\u2713 Keycard used' : 'Keycard: ' + esc(kw.text)) + '</button></div>' +
        '<small>' + (k.done ? 'Unlocked. Its doors open like any other now.' : k.taken ? 'Carry the keycard to one of its doors and use it there (1 action).' : 'Its doors are padlocked. Take the keycard (1 action), then carry it to one of its doors.') + '</small></li>';
    });
    if (S.bridgeGoal) {
      const br = (S.bridges || [])[0] || {}, t = (S.terminals || []).find(x => x.bridge != null), down = D.bridgeGoalDone(S), pw = (S.gens || []).some(g2 => g2.fuel > 0);
      h += '<li class="' + (down ? 'ok' : 'now') + '"><b>' + (n++) + '. Lower the bridge</b><span class="cnt">' + (down ? '\u2713' : br.pending === 'lower' ? 'coming down' : (br.progress || 0) + ' / 2') + '</span>' +
        (t ? '<div class="crates"><button class="crt' + (down ? ' got' : '') + '" data-cell="' + t.cell + '" title="Show on the map">' + (down ? '\u2713 ' : '') + 'Bridge controls</button></div>' : '') +
        '<small>' + (down ? 'Done: the EXIT no longer waits on it. Raising it again won\u2019t undo this.' : br.pending === 'lower' ? 'It comes down at the end of this round.' :
          'Work the bridge controls in 2 different rounds (Locksmith 1 action, others 2). ' + (pw ? 'The generator is running.' : 'They need power: fuel the generator first.')) + '</small></li>';
    }
    const out = S.scav.filter(x => x.escaped);
    const gateOpen = D.exitOpen(S);
    h += '<li class="' + (gateOpen ? 'now' : 'wait') + '"><b>' + n + '. Escape through the EXIT</b><span class="cnt">' + out.length + ' escaped</span><small>' +
      (gateOpen ? 'Stand on the EXIT ' + exitWhere() + ' with no Hollow there and press Escape (free, ends that scavenger\u2019s turn). Escaped scavengers are safe but out of the fight, and no longer count toward Heat. The op ends when nobody is left on the board.' + (holExit ? ' Clear the ' + holExit + ' Hollow standing on it first.' : '') + (atExit ? ' ' + atExit + ' on the EXIT now.' : '') + (out.length ? ' Out: ' + out.map(x => esc(x.name)).join(', ') + '.' : '')
        : 'Unlocks once ' + (need ? need + ' crate' + (need > 1 ? 's are' : ' is') + ' taken' : '') + (S.bridgeGoal && !D.bridgeGoalDone(S) ? (need ? ' and ' : '') + 'the bridge has come down' : '') + '. The EXIT is ' + exitWhere() + '.') + '</small></li></ol>';
    (S.trains || []).forEach(t => {
      const many = multiT(), nm = many ? lineName(t.track) : 'track';
      const aboard = D.living(S).filter(x => S.map.cells[x.cell].t === 'rail' && (S.map.cells[x.cell].tk || 0) === t.track).length;
      const E = { N: 'north', S: 'south', E: 'east', W: 'west' };
      const route = t.none ? '' : t.from === t.to ? 'Trains come in from the ' + E[t.from] + ' and back out the same way. ' : 'Trains run from the ' + E[t.from] + ' to the ' + E[t.to] + '. ';
      const msg = t.none ? 'This ' + nm + ' doesn\u2019t reach the edge of the map: no train will ever come.'
        : t.blocked ? 'Held up: a barricade is on the ' + nm + '. Burn it (Molotov) and the train comes in at the next round end.'
        : t.here ? 'In the station, doors open. Leaves at the end of round ' + t.leaveAfter + (aboard ? ', but not while anyone is aboard (' + aboard + ' now).' : ' unless someone is aboard.')
        : !t.came ? 'Due at the end of round ' + t.first + '.' : 'Gone. Each round end rolls a die: ' + t.chance + '+ brings a train' + (t.roll ? ' (last roll ' + t.roll + ')' : '') + '.';
      h += '<div class="bonus train"><b>' + (many ? esc(cap(nm)) : 'Train') + '</b><span class="cnt">' + (t.none ? 'none' : t.blocked ? 'blocked' : t.here ? 'in' : 'away') + '</span><small>' + esc(route + msg) + (t.none ? '' : ' Board through its doors to cross the tracks; anything on the train rides away with it.') + '</small></div>';
    });
    if (bonus.length) {
      const st = o => {
        if (o.type === 'survivor') { const x = o.sid && D.getScav(S, o.sid); return !o.done ? ['', 'not found yet'] : x && x.escaped ? ['got', 'got out'] : x && x.dead ? ['lost', 'killed'] : ['', 'with you: get them out']; }
        return o.done ? ['got', 'done'] : ['', 'not yet'];
      };
      const label = o => o.type === 'survivor' ? 'Rescue ' + (C.npcs[o.who] || {}).name + ' (' + where(o.cell) + ')' : 'Open the ' + o.name + ' (' + where(o.cell) + '): ' + o.reward.map(g => C.gear[g].name).join(', ');
      const got = bonus.filter(o => D.bonusDone(S, o)).length;
      h += '<div class="bonus"><b>Bonus</b><span class="cnt">' + got + ' / ' + bonus.length + '</span><small>Optional. Finish them all and your grade goes up one step.</small>' +
        bonus.map(o => { const [c, t] = st(o); return '<button class="crt ' + c + '" data-cell="' + o.cell + '" title="Show on the map">' + (c === 'got' ? '\u2713 ' : c === 'lost' ? '\u2715 ' : '') + esc(label(o)) + ' <i>' + t + '</i></button>'; }).join('') + '</div>';
    }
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
    const op = (S.op) || C.ops.find(o => o.id === S.opId) || C.ops[0];
    openModal('<h2>' + esc(S.opName) + '</h2><p>' + esc(S.brief || op.brief) + '</p>' +
      '<h3>To win</h3><ol>' + (S.cratesNeeded ? '<li><b>Grab ' + S.cratesNeeded + ' ' + crateWord(S.cratesNeeded) + '.</b> The Objective panel shows where each one is.</li>' : '') +
      (S.objs || []).filter(o => o.type === 'key').map(k => '<li><b>Unlock the ' + esc(S.map.buildings[k.locks].name) + '.</b> Its doors are padlocked; the keycard is in the ' + esc(S.map.cells[k.cell].t === 'room' ? S.map.buildings[S.map.cells[k.cell].b].name : 'street') + '. Whoever takes it carries it: walk it to a door and use it (1 action). If they fall, the card stays on their body.' + (k.bonus ? '' : ' The EXIT stays shut until it\u2019s unlocked.') + '</li>').join('') +
      '<li><b>Escape through the EXIT</b> ' + exitWhere() + '. ' + (S.cratesNeeded ? 'Once the crates are taken, a' : 'A') + ' scavenger on the EXIT with no Hollow there can Escape for free. The op ends when nobody is left on the board, graded by how many got out.</li></ol>' +
      ((S.objs || []).some(o => o.bonus) ? '<h3>Bonus</h3><ul>' + S.objs.filter(o => o.bonus).map(o => '<li>' + (o.type === 'survivor' ? '<b>Rescue ' + esc(C.npcs[o.who].name) + '</b> (' + esc(C.npcs[o.who].role.toLowerCase()) + ') and get them out. Found survivors join the squad.' : '<b>Open the ' + esc(o.name) + '</b> for ' + esc(o.reward.map(g => C.gear[g].name).join(', ')) + '.') + '</li>').join('') + '</ul><p class="hint">Finish every bonus and your grade goes up one step.</p>' : '') +
      (S.loseOnAnyDeath ? '<h3>You lose if</h3><p>Anyone dies. This op allows no sacrifices.</p>' : '<h3>You lose if</h3><p>Nobody escapes. Losing some along the way is allowed, but costs you grade.</p>') +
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
    const ctl = !ui.busy && !ui.preview && canCtl(sc);
    const o = ctl ? D.options(S, sc) : null;
    const tier = tierInfo(sc.xp), ti = D.tierOf(sc.xp), next = C.heat.tiers[ti + 1];
    const maxXp = C.heat.tiers[3].min + 10;
    let h = '<div class="who"><div class="av">' + DZ_ART.portrait(sc) + '</div><div><h2>' + esc(sc.name) + '</h2><small>' + esc(sc.role) +
      (NR ? ' \u00b7 ' + (ownerName(sc) === 'You' ? 'yours' : ownerName(sc) === 'Bot' ? 'bot' : esc(ownerName(sc)) + '\u2019s') : S.players.length > 1 ? ' \u00b7 ' + esc(S.players[sc.owner].name) + '\u2019s' : '') + (sc.dead ? ' \u00b7 dead' : '') + '</small></div></div>';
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
    if (ctl && !ui.slot) h += '<p class="hint" style="margin:-2px 0 8px">Click two slots to swap them (1 action, then free until you do something else). Only weapons in hand can attack. Actions are under the map.</p>';
    h += '<div class="perks">' + sc.perks.map(p => '<span class="perk" title="' + esc(C.perks[p].desc) + '">' + esc(C.perks[p].name) + '</span>').join('') + '</div>';

    if (!ctl && !ui.preview) { const why = whyIdle(sc); if (why) h += '<p class="hint">' + esc(why) + '</p>'; }
    el.innerHTML = h;
  }

  function whyIdle(sc) {
    return sc.dead ? 'Fallen.' : sc.escaped ? 'Escaped. Safe and out of the fight.' : S.phase !== 'players' ? '' : sc.done ? 'Done for this round.' :
      NR ? (netRole() !== 'player' ? 'You are spectating.' : NR.meta && NR.meta.paused ? 'The admin paused the game.' : !isMine(sc) ? 'Played by ' + ownerName(sc) + '.' : '') :
      sc.owner !== D.currentPlayer(S) ? 'Waits for ' + S.players[sc.owner].name + '\u2019s turn.' : '';
  }

  /* ---------- action bar (under the board) ---------- */
  // Everything you do with the selected scavenger lives here, right under the map, so nobody scrolls away from the board to act.
  function renderActs() {
    const el = $('actbar'), sc = selScav(), cp = D.currentPlayer(S);
    el.style.setProperty('--pc', NR ? myColor() : PCOL[cp]);
    // the turn line above already says what's happening in these states, so the action bar steps aside
    const idle = ui.preview || S.phase === 'hollows' || S.phase === 'won' || S.phase === 'lost' || (botPlayer(cp) && !ui.botPaused) || (NR && netRole() !== 'player');
    el.style.display = idle ? 'none' : '';
    if (idle) { el.innerHTML = ''; return; }
    // quick picker: this player's scavengers still in the fight
    // everyone still in the fight: this player's first, then the rest greyed (still selectable, to check gear and stats)
    const alive = S.scav.filter(x => !x.dead && !x.escaped), mine = alive.filter(x => isMine(x)).concat(alive.filter(x => !isMine(x)));
    const picker = '<div class="pick">' + mine.map(x => {
      let st = !isMine(x) ? esc(ownerName(x)) : x.done ? 'done' : (D.maxActions(x) - x.used) + ' act';
      if (NR && isMine(x) && mySeatIds().length > 1) st = esc(ownerName(x)) + ' \u00b7 ' + st;   // shared device: whose turn to hold it
      return '<button data-sid="' + x.id + '" class="' + (x.id === ui.sel ? 'sel' : '') + ' ' + scState(x) + '" style="--pc:' + colorOf(x) + '" title="Select ' + esc(x.name) + '"><i>' + DZ_ART.portrait(x) + '</i>' + esc(x.name) + ' <small>' + st + '</small></button>';
    }).join('') + '</div>';
    if (!sc) { el.innerHTML = '<div class="ahead">' + picker + '</div>'; return; }
    const ctl = !ui.busy && canCtl(sc), o = ctl ? D.options(S, sc) : null;
    const max = D.maxActions(sc), left = Math.max(0, max - sc.used);
    const frees = ['freeMove', 'freeMelee', 'freeRanged', 'freeScavenge'].filter(f => sc.perks.includes(f));
    let h = '<div class="ahead"><span class="av">' + DZ_ART.portrait(sc) + '</span><div><h2>' + esc(sc.name) + '</h2><small>' + '\u2665'.repeat(Math.max(0, sc.hp)) + '<span style="opacity:.3">' + '\u2665'.repeat(Math.max(0, C.heat.maxHp - sc.hp)) + '</span></small></div>' +
      '<span class="stat2">' + Array.from({ length: max }, (_, i) => '<i class="ap' + (i < left ? '' : ' x') + '"></i>').join('') + '<small style="margin-left:4px">' + left + ' action' + (left === 1 ? '' : 's') + ' left</small></span>' +
      frees.map(f => '<span class="free' + (sc.freeUsed[f] || (f === 'freeScavenge' && sc.scavenged) ? ' x' : '') + '">' + esc(C.perks[f].name) + '</span>').join('') +
      (mine.length > 1 ? picker : '') + '</div>';
    if (!ctl) { const why = whyIdle(sc); el.innerHTML = h + (why ? '<p class="hint">' + esc(why) + '</p>' : ''); return; }
    {
      let b = '';
      [0, 1].forEach(hd => {
        const id = sc.hands[hd], g = id && C.gear[id];
        if (!g || (g.kind !== 'melee' && g.kind !== 'ranged')) return;
        if (sc.hands[0] === sc.hands[1] && hd === 1 && g.dual) return;
        if (g.kind === 'melee') b += '<button data-a="melee" data-h="' + hd + '"' + (o.melee.includes(hd) ? '' : ' disabled title="No Hollow in your zone"') + '>Swing ' + esc(g.name) + '<small>your zone</small></button>';
        else b += '<button data-a="aim" data-h="' + hd + '" class="' + (ui.mode && ui.mode.ranged === hd ? 'on' : '') + '"' + (o.ranged.includes(hd) ? '' : ' disabled title="No target in range and sight"') + '>' + (g.fire || g.lure ? 'Throw ' : 'Shoot ') + esc(g.name) + '<small>' + rangeShort(g) + '</small></button>';
      });
      const sub = o.scavenge ? o.lootTag + ': ' + C.lootTagInfo[o.lootTag] : o.scavengeWhy;
      b += '<button data-a="scavenge"' + (o.scavenge ? '' : ' disabled title="' + esc(o.scavengeWhy) + '"') + '>Scavenge<small>' + esc(sub) + '</small></button>';
      b += '<button data-a="racket"' + (o.racket ? '' : ' disabled') + ' title="Draw the Hollow toward you">Make racket<small>draws the Hollow</small></button>';
      if (o.crate) b += '<button data-a="crate" class="wide primary">Grab ' + crateWord(1) + '</button>';
      if (o.objective) {
        const ob = o.objective, nm = ob.type === 'survivor' ? (C.npcs[ob.who] || {}).name : ob.name;
        b += '<button data-a="objective" class="wide primary">' + (ob.type === 'key' ? 'Take the ' + esc(nm) : ob.type === 'stash' ? 'Open the ' + esc(nm) + ' (' + esc(ob.reward.map(g => C.gear[g].name).join(', ')) + ')' : 'Rescue ' + esc(nm)) + '</button>';
      }
      o.locked.forEach(x => { b += '<button class="wide" disabled>Locked: ' + esc(x.building) + ' \u2014 keycard: ' + esc(x.key ? keyWhere(x.key).text : 'none') + '</button>'; });
      if (o.escape) b += '<button data-a="escape" class="wide primary">Escape through the EXIT (free, ends turn)</button>';
      else if (o.escapeWhy) b += '<button class="wide" disabled>Escape \u2014 ' + esc(o.escapeWhy.toLowerCase()) + '</button>';
      o.bodies.forEach(x => { b += '<button data-a="loot" data-to="' + x.sid + '" class="wide"' + (o.lootOk ? '' : ' disabled title="' + esc(o.lootWhy) + '"') + '>Search ' + esc(x.name) + '\u2019s body (' + x.n + ' item' + (x.n > 1 ? 's' : '') + ')' + (o.lootOk ? '' : ' \u2014 ' + esc(o.lootWhy.toLowerCase())) + '</button>'; });
      if (o.heal.includes(sc.id)) b += '<button data-a="heal" data-to="' + sc.id + '">Patch yourself up<small>Medic \u00b7 +1 health</small></button>';
      else if (o.bandage.includes(sc.id)) b += '<button data-a="bandage" data-to="' + sc.id + '">Use Bandage on yourself<small>+1 health</small></button>';
      if (o.medkit.includes(sc.id)) b += '<button data-a="medkit" data-to="' + sc.id + '">Use Medkit on yourself<small>full health</small></button>';
      b += objButtons(sc, o);
      b += '<button data-a="end" class="primary endb">End activation<small>key E</small></button>';
      h += '<div class="abtns">' + b + '</div>';
      const mates = D.scavIn(S, sc.cell).filter(x => x.id !== sc.id);
      if (mates.length) {
        h += '<div class="amates"><span class="lab">In your zone</span>' + mates.map(x => {
          const heal = o.heal.includes(x.id) ? '<button data-a="heal" data-to="' + x.id + '">Patch up <small>Medic, +1</small></button>' :
            o.bandage.includes(x.id) ? '<button data-a="bandage" data-to="' + x.id + '">Bandage <small>+1</small></button>' : '';
          const kit = o.medkit.includes(x.id) ? '<button data-a="medkit" data-to="' + x.id + '">Medkit <small>full</small></button>' : '';
          const hurt = x.hp < C.heat.maxHp;
          return '<div class="mate"><span class="av">' + DZ_ART.portrait(x) + '</span><span class="zn"><b>' + esc(x.name) + '</b><small>' + '\u2665'.repeat(x.hp) + '<span style="opacity:.3">' + '\u2665'.repeat(C.heat.maxHp - x.hp) + '</span>' +
            (hurt && !heal ? ' \u00b7 hurt' + (!sc.perks.includes('medic') && !D.inventory(sc).includes('bandage') && !D.inventory(sc).includes('medkit') ? ' (a Medic, Bandage or Medkit can heal)' : '') : '') + '</small></span>' +
            '<button data-a="trade" data-to="' + x.id + '"' + (o.left >= 1 ? '' : ' disabled') + '>Trade <small>1 action</small></button>' + heal + kit + '</div>';
        }).join('') + '</div>';
      }
      let hint = [];
      const lureAim = ui.mode && ui.mode.ranged != null && C.gear[sc.hands[ui.mode.ranged]] && C.gear[sc.hands[ui.mode.ranged]].lure;
      if (ui.mode && ui.mode.ranged != null && !lureAim) D.rangedTargets(S, sc, ui.mode.ranged).forEach(i => { const d = D.los(S, sc.cell, i); hint.push('<b>' + (d === 0 ? 'Your zone' : d + ' zone' + (d > 1 ? 's' : '') + ' away') + ':</b> ' + esc(previewLong(D.shotPreview(S, sc, ui.mode.ranged, i)))); });
      if (lureAim) hint.push('Click a zone outlined in red (1\u20133 zones away, in sight) to throw it there. It rings until the round ends, pulling Hollow that can\u2019t see a scavenger. Esc cancels.');
      else if (ui.mode && ui.mode.ranged != null) hint.push('Click a zone outlined in red to attack. Range counts zones in a straight line: 0 is your own zone, 1 the next one. Inside buildings you can only see 1 zone. Esc cancels.');
      else {
        if (o.moves.length) hint.push('Click an outlined zone to move' + (o.moves.some(m => m.via != null) ? ' (dashed = Sprint, 2 zones)' : '') + '. A number on a zone is its action cost.');
        if (o.doors.length) hint.push('Click a glowing door to open it with your ' + esc(D.doorTool(sc).name) + (D.doorTool(sc).loud ? ' (loud)' : '') + '.');
        else if (!D.doorTool(sc)) hint.push('No door tool in hand.');
      }
      h += '<p class="hint">' + hint.join('<br>') + '</p>';
    }
    el.innerHTML = h;
    numberKeys(el);
  }
  /* ---------- the objects in your zone: cars, gas, cans, bodies, terminals, the generator, boats ---------- */
  const DIRNAME = { N: 'north', E: 'east', S: 'south', W: 'west' };
  const hurtLine = list => list.length ? list.map(x => x.name + (x.dies ? ' DIES' : ' \u2212' + x.wounds)).join(', ') : '';
  const objBtn = (label, sub, act, opt) => {
    opt = opt || {};
    return '<button data-a="obj" data-act=\'' + esc(JSON.stringify(act)) + '\'' + (opt.warn ? ' data-warn="' + esc(opt.warn) + '"' : '') + (opt.hl ? ' data-hl="' + opt.hl.join(',') + '"' : '') + (opt.cls ? ' class="' + opt.cls + '"' : '') +
      (opt.off ? ' disabled title="' + esc(opt.off) + '"' : '') + '>' + esc(label) + '<small' + (opt.warn ? ' class="warn"' : '') + '>' + esc(opt.off || (opt.warn ? '\u26a0 ' + opt.warn : sub)) + '</small></button>';
  };
  function shotWarn(sc, t) {
    if (t.kind === 'car') {
      const c = D.getCar(S, t.id);
      if (!c.gas) return '';
      const hit = hurtLine(D.blastPreview(S, c));
      const w = C.gear[sc.hands[t.hand != null ? t.hand : 0]] || {};
      return (c.hp <= 1 || (w.dmg || 1) >= c.hp ? 'One hit can blow it up right now' : 'At 0 HP it blows up at once') + (hit ? ' \u2014 would hit ' + hit : '');
    }
    if (t.kind === 'gas') {
      const cells = D.gasNetwork(S, [t.cell]);
      const hit = [].concat(...cells.map(c => D.firePreview(S, c)));
      // cars sitting in the gas go up with it
      const cars = (S.cars || []).filter(c => !c.gone && !c.wreck && c.gas > 0 && cells.includes(c.cell));
      cars.forEach(c => D.blastPreview(S, c).forEach(x => { if (!hit.some(y => y.name === x.name)) hit.push(x); }));
      const what = cars.length ? 'The gas burns and ' + (cars.length > 1 ? cars.length + ' cars explode' : 'a car explodes') : 'The whole trail burns';
      return hit.length || cars.length ? what + (hit.length ? ': ' + hurtLine(hit) : '') : '';
    }
    const hit = D.firePreview(S, t.cell);
    return hit.length ? 'The zone burns: ' + hurtLine(hit) : '';
  }
  function objButtons(sc, o) {
    const ob = o.obj; if (!ob) return '';
    let b = '';
    const left = o.left, here = (n, extra) => (left >= n ? extra || '' : 'needs ' + n + ' action' + (n > 1 ? 's' : ''));
    const away = c => { const d = D.los(S, sc.cell, c); return d === 0 ? 'your zone' : d + ' zone' + (d > 1 ? 's' : '') + ' away'; };
    // shooting objects (a separate action from shooting Hollow)
    // One button per thing you can shoot, named by where it is; a gas trail is one target however many of its
    // zones are in range (you aim at the nearest). Hover a button to see its target outlined on the map.
    ob.shoot.filter(sh => !(sh.hand === 1 && sc.hands[0] === sc.hands[1] && C.gear[sc.hands[1]].dual)).forEach(sh => {
      const seenGas = new Set(), w = C.gear[sc.hands[sh.hand]].name;
      const gasT = sh.targets.filter(t => t.kind === 'gas').sort((a, b2) => D.los(S, sc.cell, a.cell) - D.los(S, sc.cell, b2.cell));
      const list = sh.targets.filter(t => t.kind !== 'gas').map(t => Object.assign({ hl: [t.cell] }, t));
      gasT.forEach(t => { if (seenGas.has(t.cell)) return; const net = D.gasNetwork(S, [t.cell]); net.forEach(c => seenGas.add(c)); list.push(Object.assign({ hl: net }, t)); });
      list.forEach(t => {
        const nm = t.kind === 'car' ? 'the car' : t.kind === 'can' ? 'the gas can' : 'the gas';
        const where = whereIs(sc.cell, t.cell), many = list.filter(x => x.kind === t.kind).length > 1;
        b += objBtn('Shoot ' + nm + (many || t.cell !== sc.cell ? ' ' + where : '') + ' (' + w + ')', away(t.cell) + (t.kind === 'gas' && t.hl.length > 1 ? ' \u00b7 ' + t.hl.length + ' zones of gas' : ''),
          { type: 'shoot', hand: sh.hand, kind: t.kind, id: t.id, cell: t.cell }, { warn: shotWarn(sc, t), hl: t.hl });
      });
    });
    ob.cars.forEach(c => {
      const nm = 'car (' + c.hp + ' HP, ' + c.gas + ' gas)';
      if (ob.melee.length && c.alarm) b += objBtn('Smash a window', 'sets off its alarm: 3 Racket', { type: 'smash', car: c.id, hand: ob.melee[0] }, { warn: 'Alarm: 3 Racket here', off: here(1) });
      if (!c.sabotaged) b += objBtn('Sabotage the ' + nm, 'cut the alarm, 1 HP left', { type: 'sabotage', car: c.id }, { off: here(ob.sabotageCost) });
      if (c.gas > 0 && !sc.pour) b += objBtn('Suck gas: spit a wick', 'gas here + next 2 zones you enter', { type: 'wick', car: c.id }, { off: here(1) });
      ob.cans.filter(k => k.gas < 2).forEach(k => { if (c.gas > 0) b += objBtn('Fill the gas can (' + k.gas + '/2)', '1 gas from the car', { type: 'fill', car: c.id, slot: k.slot }, { off: here(1) }); });
      c.sides.forEach(sd => { if (!(ob.brace && ob.brace.car === c.id && ob.brace.side === sd)) b += objBtn('Brace to push ' + DIRNAME[OPPD[sd]], 'from its ' + DIRNAME[sd] + ' side', { type: 'brace', car: c.id, side: sd }, { off: here(1) }); });
    });
    if (ob.brace) {
      const p = ob.push;
      if (p) b += objBtn('Push the car ' + DIRNAME[p.dir] + (p.spots > 1 ? ' (2 spots)' : ''), p.crew.length ? 'with ' + p.crew.map(x => x.name + ' (' + x.left + ')').join(', ') : 'needs a second pusher braced', { type: 'push' }, { cls: 'primary', off: p.ok ? '' : (!p.crew.length ? 'Needs a second pusher braced on this side' : left < 1 ? 'needs 1 action' : 'Can\u2019t push that way') });
      b += objBtn('Let go of the car', 'free', { type: 'release' });
    }
    ob.cans.filter(k => k.hand && k.gas > 0 && !sc.pour).forEach(k => { b += objBtn('Pour a gas trail', 'this zone + next 2 you enter', { type: 'pour', slot: k.slot }, { off: here(1) }); });
    if (ob.pouring) b += '<button class="wide" disabled>Laying gas: the next ' + ob.pouring + ' zone' + (ob.pouring > 1 ? 's' : '') + ' you enter</button>';
    ob.cans.forEach(k => { b += objBtn('Drop the gas can (' + k.gas + ')', 'free \u00b7 shoot it later', { type: 'drop', slot: k.slot }); });
    ob.items.forEach(it => { b += objBtn('Pick up the ' + C.gear[it.item].name, '1 action', { type: 'pickup', item: it.id }, { off: here(1) }); });
    ob.bodiesUp.forEach(x => { b += objBtn('Put ' + x.name + ' down', 'so they don\u2019t rise', { type: 'putdown', body: x.sid }, { off: here(1) }); });
    ob.pick.forEach(d => { b += objBtn('Pick the padlock', 'Key to the city \u00b7 3 actions', { type: 'pick', door: d }, { off: here(3) }); });
    ob.terminals.forEach(t => {
      const n = t.cost, used = t.used ? 'Already worked this round' : '';
      if (t.bridge) {
        if (!t.lowered && !t.pending) b += objBtn('Lower the bridge (' + t.progress + '/2)', n + ' action' + (n > 1 ? 's' : '') + ' \u00b7 once a round', { type: 'terminal', t: t.id, op: 'lower' }, { off: used || (!t.power ? 'No power \u2014 fuel the generator' : here(n)) });
        if (t.lowered && !t.pending) b += objBtn('Raise the bridge', 'anything on it falls', { type: 'terminal', t: t.id, op: 'raise' }, { off: used || (!t.power ? 'No power \u2014 fuel the generator' : here(n)), warn: bridgeWarn() });
        if (t.pending) b += '<button class="wide" disabled>The bridge ' + (t.pending === 'lower' ? 'comes down' : 'goes up') + ' at the end of this round</button>';
      } else if (!t.none) {
        if (t.here) { b += objBtn('Hold the train', '+1 round', { type: 'terminal', t: t.id, op: 'hold' }, { off: used || here(n) }); b += objBtn('Send the train off', 'leaves this round', { type: 'terminal', t: t.id, op: 'send' }, { off: used || here(n) }); }
        else b += objBtn('Call the train', t.called ? 'already called' : 'arrives this round\u2019s end', { type: 'terminal', t: t.id, op: 'call' }, { off: used || (t.called ? 'Already called' : here(n)) });
      }
    });
    ob.gens.forEach(gn => { const can = ob.cans.find(k => k.gas > 0); b += objBtn(gn.fuel ? 'Top up the generator (' + gn.fuel + ')' : 'Fuel the generator', '1 gas = 3 rounds \u00b7 1 Racket a round', { type: 'fuel', g: gn.id, slot: can && can.slot }, { off: !can ? 'Needs a gas can with gas' : here(1) }); });
    ob.boats.forEach(bt => { b += objBtn('Get in the boat', 'from the dock \u00b7 2 seats \u00b7 1 action', { type: 'board', boat: bt.id }, { off: bt.full ? 'The boat is full' : o.hollowsHere ? 'Not with Hollow on you' : here(1) }); });
    if (ob.inBoat) {
      const ib = ob.inBoat;
      if (ib.crew >= 2) ib.rows.forEach(n => { b += objBtn('Row ' + DIRNAME[D.dirTo(S, sc.cell, n)], ib.pool + ' action' + (ib.pool === 1 ? '' : 's') + ' aboard', { type: 'row', to: n }, { off: ib.crew < 2 ? 'It takes two to row: wait for a partner' : ib.pool < 1 ? 'Nobody aboard has an action left' : '' }); });
      if (ib.crew < 2) b += '<button class="wide" disabled>Waiting for a second rower. End this activation; a partner can climb in from the dock.</button>';
      ib.land.forEach(n => { b += objBtn('Get out onto the dock', DIRNAME[D.dirTo(S, sc.cell, n)] + ' \u00b7 1 action', { type: 'disembark', to: n }, { off: here(1) }); });
    }
    return b;
  }
  const OPPD = { N: 'S', S: 'N', E: 'W', W: 'E' };
  // "to the north-west", "in your zone"
  function whereIs(from, to) {
    if (from === to) return 'in your zone';
    const a = cellXY(from), b = cellXY(to), dr = b.r - a.r, dc = b.c - a.c;
    const ns = dr < 0 ? 'north' : dr > 0 ? 'south' : '', ew = dc < 0 ? 'west' : dc > 0 ? 'east' : '';
    const d = Math.abs(dr) > 2 * Math.abs(dc) ? ns : Math.abs(dc) > 2 * Math.abs(dr) ? ew : ns + '-' + ew;
    return 'to the ' + d;
  }
  // outline zones on the map while a button that aims at them is hovered
  function showHl(cells) {
    document.querySelectorAll('#board .fx.hl').forEach(x => x.remove());
    if (!cells) return;
    const { w, h } = S.map;
    cells.forEach(cell => {
      const { r, c } = cellXY(cell), d = document.createElement('div');
      d.className = 'fx hl';
      d.style.cssText = 'left:' + c * 100 / w + '%;top:' + r * 100 / h + '%;width:' + 100 / w + '%;height:' + 100 / h + '%';
      $('board').appendChild(d);
    });
  }
  function bridgeWarn() {
    const on = S.scav.filter(x => !x.dead && !x.escaped && S.map.cells[x.cell].t === 'bridge').map(x => x.name);
    return on.length ? on.join(', ') + ' would fall and die' : '';
  }
  function doObj(btn) {
    showHl(null);
    const sc = selScav(), a = Object.assign(JSON.parse(btn.dataset.act), { sid: sc.id });
    const warn = btn.dataset.warn;
    if (!warn) return act(a);
    openModal('<h2>Are you sure?</h2><p>' + esc(warn) + '.</p><div class="btns"><button data-m="go" class="primary">Do it</button><button data-m="no">Cancel</button></div>',
      { go: () => { closeModal(); act(a); }, no: closeModal });
  }
  // 1-9 on the action buttons, so a turn can be played from the keyboard
  function numberKeys(el) {
    let n = 0;
    el.querySelectorAll('.abtns button[data-a]').forEach(b => { if (b.dataset.a === 'end' || n >= 9) return; n++; b.dataset.key = n; b.insertAdjacentHTML('beforeend', '<kbd>' + n + '</kbd>'); });
  }

  function renderTeam() {
    $('team').innerHTML = S.scav.map(x => {
      const t = tierInfo(x.xp);
      const st = x.dead ? 'dead' : x.escaped ? 'escaped' : S.phase !== 'players' ? '' : x.done ? 'done' : x.acted ? 'acting \u00b7 ' + (D.maxActions(x) - x.used) + ' left' : (D.maxActions(x) - x.used) + ' actions';
      return '<button class="tm' + (x.id === ui.sel ? ' sel' : '') + (x.dead ? ' dead' : '') + ' ' + scState(x) + '" style="--pc:' + colorOf(x) + '" data-sid="' + x.id + '"><i class="dot">' + DZ_ART.portrait(x) + '</i><span>' + esc(x.name) +
        (NR || S.players.length > 1 ? ' <small>' + esc(ownerName(x)) + '</small>' : '') + '<br><small>' + '\u2665'.repeat(Math.max(0, x.hp)) + ' \u00b7 ' + x.xp + ' heat</small></span>' +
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
    if (R.object) {
      const nm = { car: 'the car', can: 'the gas can', gas: 'the gas trail' }[R.object];
      title = R.auto ? 'Lit' : R.hits ? 'Hit' : 'Miss'; tone = R.auto || R.hits ? 'kill' : 'miss';
      if (!R.auto) lines.push(R.dice + (R.dice > 1 ? ' dice' : ' die') + ' at ' + nm + ', each needed ' + R.need + '+. ' + (R.hits ? R.hits + ' hit' + (R.hits > 1 ? 's' : '') + '.' : 'Nothing hit.'));
      else lines.push('Any gunshot lights gas. No roll needed.');
      if (R.result) lines.push(R.result);
      return { title, tone, head: R.who + ' \u00b7 ' + R.weapon + ' \u00b7 ' + (R.dist === 0 ? 'your zone' : R.dist + ' zone' + (R.dist > 1 ? 's' : '') + ' away'), lines };
    }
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

  function showCombat(R) {
    // let a car explosion play before the readout covers it
    if (R.object === 'car' && /BOOM/.test(R.result || '') && !R.shown) { R.shown = true; clearTimeout(showCombat.d); showCombat.d = setTimeout(() => showCombat(R), 900); return; }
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
    f.textContent = R.object ? (T.tone === 'miss' ? 'MISS' : R.auto ? 'FWOOSH' : 'HIT') : T.tone === 'miss' ? 'MISS' : T.tone === 'hit' ? ((R.chips && R.chips.length) ? '\u2212' + R.chips.reduce((n, c) => n + c.from - c.to, 0) + ' HP' : 'NO KILL') : '\u2212' + R.kills;
    f.style.left = (to.c + 0.5) * 100 / w + '%'; f.style.top = (to.r + 0.45) * 100 / h + '%';
    $('board').appendChild(f); setTimeout(() => f.remove(), 1500);
    // readout card
    let c = $('combat');
    if (!c) { c = document.createElement('div'); c.id = 'combat'; c.className = 'combat'; c.addEventListener('click', () => hideCombat());
      // hovering holds it open; moving off restarts a short read timer
      c.addEventListener('pointermove', () => clearTimeout(showCombat.h));
      c.addEventListener('mouseleave', () => { if (c.classList.contains('show')) { clearTimeout(showCombat.h); showCombat.h = setTimeout(hideCombat, 2500); } });
      $('board').appendChild(c); }
    c.className = 'combat ' + T.tone;
    c.innerHTML = '<div class="h">' + esc(T.head) + '</div><div class="t">' + esc(T.title) + '</div>' + (R.rolls ? '<div class="dd">' + diceHtml(R, ' spin') + '</div>' : '') +
      '<ul>' + T.lines.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul><div class="h" style="margin-top:6px">Closes on its own \u00b7 click to close now</div>';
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
    // reading time: a base plus a bit per line, so short results go quickly and long ones stay long enough
    clearTimeout(showCombat.h); showCombat.h = setTimeout(hideCombat, Math.min(11000, 4500 + 1100 * T.lines.length));
  }
  // take the readout down: on a timer, on click, or as soon as the next action happens
  function hideCombat() {
    clearTimeout(showCombat.h); clearTimeout(showCombat.d);
    const c = $('combat'); if (c) c.classList.remove('show');
  }

  function renderKey() {
    const A = DZ_ART;
    const items = [['street', 'Street', 'Dashed lines mark zone borders'], ['roof', 'Sealed building', 'The word under the name says what\u2019s inside'],
      ['floor', 'Opened building', 'Scavenge each room once'], ['looted', 'Picked clean', 'Already searched'], ['hall', 'Corridor', 'Inside, but open floor. No searching'], ['door', 'Closed door', 'Needs a door tool'], ['doorOpen', 'Open door', 'Free to pass'],
      ['crate', 'Supply crate', 'Grab them all'], ['key', 'Keycard', 'Unlocks a padlocked building'], ['barricade', 'Barricade', 'Blocks the zone. Burn it, or the Hollow batter it down'], ['rail', 'Track', 'Only crossable through a train'], ['train', 'Train', 'Doors open both sides while it\u2019s in'], ['locked', 'Locked door', 'Needs its keycard'], ['stash', 'Stash', 'Bonus gear'], ['survivor', 'Survivor', 'Bonus: rescue them'], ['breach', 'Breach', 'The Hollow pour in here'], ['dormant', 'Dormant breach', 'Opens later'],
      ['exit', 'Exit', 'Escape here once the crates are in'], ['body', 'Fallen scavenger', 'The bag shows gear left to search. Put it down or it rises'], ['racket', 'Racket', 'Noise that draws the Hollow']];
    // only the things this op actually has
    const has = { car: (S.cars || []).some(c => !c.wreck), wreck: (S.cars || []).length, gas: (S.cars || []).length || (S.items || []).length, fire: 1, gascan: (S.items || []).length || (S.cars || []).length,
      generator: (S.gens || []).length, terminal: (S.terminals || []).length, water: S.map.cells.some(c => c.t === 'water'), boat: (S.boats || []).length, bridge: (S.bridges || []).length, herd: !!S.herd };
    [['car', 'Car', 'Blocks the edge it\u2019s parked against. Push, siphon or blow it'], ['wreck', 'Wreck', 'A blown car. Still blocks'], ['gas', 'Gas', 'Any gunshot or a Molotov lights it'], ['fire', 'Fire', 'Kills Hollow, 2 wounds to scavengers'], ['gascan', 'Gas can', 'Holds 2 gas. Shoot a dropped one and it blows'],
      ['generator', 'Generator', '1 gas = 3 rounds of power. Loud'], ['terminal', 'Terminal', 'Works the bridge or the trains'], ['water', 'River', 'Only boats cross it. Hollow can\u2019t'], ['boat', 'Boat', 'Two must row it. In and out at docks only'], ['bridge', 'Bridge', 'Lowered from its terminal'], ['herd', 'The Herd', 'Guns do nothing. Dashed zones: where it flows next']]
      .forEach(x => { if (has[x[0]]) items.push(x); });
    $('mapkey').innerHTML = items.map(([k, a, b]) => '<span>' + A.keyItem(k) + '<span>' + a + '<small>' + b + '</small></span></span>').join('') +
      HORDER.slice().reverse().filter(t => t !== 'fallen' || S.deadRise !== false).map(t => { const H = C.hollows[t]; return '<span><svg viewBox="0 0 40 40"><use href="#hv-' + t + '"/></svg><span>' + esc(H.name) + '<small>' + ((H.hp || 1) > 1 ? 'Damage ' + H.tough + '+' + (t === 'behemoth' ? ' or fire' : '') + ' kills in 1 hit, else ' + H.hp + ' HP' + (H.regen ? ', heals each round' : '') : 'Any hit kills' + (H.acts > 1 ? ', acts twice' : '')) + '</small></span></span>'; }).join('');
  }

  function render() {
    if (!S) return;
    const kk = S.opId + '|' + (S.cars || []).length + '|' + !!S.herd + '|' + (S.items || []).length;
    if (ui.keyK !== kk) { ui.keyK = kk; renderKey(); }
    if (NR) tvFollow();
    renderHeader(); renderBoard(); renderTurn(); renderObj(); renderCard(); renderActs(); renderTeam(); renderLog(); renderTV();
  }

  /* ---------- modals ---------- */
  function openModal(html, handlers, cls) {
    ui.handlers = handlers || {};
    if (!(cls === 'wide' && ui.roomSetupOpen) && ui.roomModal !== 'members') { ui.roomSetupOpen = false; }
    $('mbox').className = 'mbox' + (cls ? ' ' + cls : '');
    $('mbox').innerHTML = html;
    $('modal').classList.add('show');
    const m = $('mbox'), f = m.querySelector('[autofocus]') || m.querySelector('button.primary') || m.querySelector('button');
    if (f) f.focus({ preventScroll: true });
  }
  function closeModal() { $('modal').classList.remove('show'); ui.handlers = {}; ui.roomSetupOpen = false; ui.roomModal = null; ui.choiceOpen = null; }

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
    if (p.kind === 'dive') {
      openModal('<h2>' + esc(sc.name) + ': the car is about to blow!</h2><p>The fuse is lit. Dive 1 zone clear for free, or stay put.</p><div class="choice">' +
        p.cells.map(c => '<button data-m="dive" data-v="' + c + '" class="primary"><b>Dive ' + DIRNAME[D.dirTo(S, sc.cell, c)] + '</b></button>').join('') +
        '<button data-m="dive" data-v=""><b>Stay put</b><small>Take the blast</small></button></div>',
        { dive: v => { closeModal(); act({ type: 'dive', cell: v === '' ? null : +v }); } });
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
      { go: () => { closeModal(); autoSelect(); render(); const x = selScav(); if (x) scrollToCell(x.cell, true); } });
  }

  function showOver() {
    const won = S.phase === 'won';
    const fresh = won ? (S.objs || []).filter(o => o.type === 'survivor' && o.done && S.scav.some(x => x.id === o.who && x.escaped)).map(o => o.who).filter(unlock) : [];
    const g = won && S.grade && C.grades.find(x => x.id === S.grade);
    openModal((g ? '<div class="grade">' + g.id + '</div>' : '') + '<h2 style="color:' + (won ? '#b6e39a' : 'var(--blood)') + '">' + (won ? 'Op complete' + (g ? ' \u2014 ' + esc(g.label) : '') : 'Op failed') + '</h2><p>' + esc(S.result) + '</p>' +
      '<p>' + S.round + ' round' + (S.round === 1 ? '' : 's') + ' \u00b7 ' + (S.kills || 0) + ' Hollow put down \u00b7 ' + S.crates.filter(c => c.taken).length + '/' + S.cratesNeeded + ' crates \u00b7 peak Heat ' + C.heat.tiers[D.teamTier(S)].label + '</p>' +
      (fresh.length ? '<p style="color:#b6e39a"><b>' + fresh.map(id => esc(C.npcs[id].name)).join(', ') + '</b> joined your roster.</p>' : '') +
      '<div class="btns"><button class="primary" data-m="again">Play again, same squad</button><button data-m="setup">New setup</button><button data-m="close">Look at the board</button></div>',
      { again: () => startGame(), setup: () => showSetup(), close: closeModal });
  }

  /* The roster: the base six plus anyone rescued and brought home on an op (remembered in this browser). */
  const ALLCH = () => C.roster.concat(Object.values(C.npcs || {}));
  function unlocked() { let u = []; try { u = JSON.parse(localStorage.getItem('deadzone.unlocks') || '[]'); } catch (e) {} return new Set(C.roster.map(r => r.id).concat(u)); }
  function unlock(id) { const u = unlocked(); if (u.has(id)) return false; u.add(id); try { localStorage.setItem('deadzone.unlocks', JSON.stringify([...u].filter(x => !C.roster.some(r => r.id === x)))); } catch (e) {} return true; }
  function rosterRule(op) {
    const R = op.roster || {}, ex = new Set(R.exclude || []), req = (R.require || []).filter(id => !ex.has(id)), saved = new Set();
    (op.objectives || []).forEach(o => { if (o.type === 'survivor') { saved.add(o.who || 'okafor'); ex.add(o.who || 'okafor'); } });
    return { ex, req: req.filter(id => !saved.has(id)), saved };
  }
  function showSetup() {
    const cfg = ui.cfg, sv = loadSave();
    const ops = allOps();
    if (!ops.some(o => o.id === cfg.op)) cfg.op = (ui.draftOp && ui.draftOp.id) || C.ops[0].id;
    const op = resolveOp(cfg.op);
    if (ui.preview && S && S.opId !== op.id) { try { S = previewGame(op); render(); } catch (e) {} }
    const RR = rosterRule(op), UL = unlocked();
    for (const k in cfg.picks) if (RR.ex.has(k) || !UL.has(k) || !ALLCH().some(r => r.id === k)) delete cfg.picks[k];
    RR.req.forEach(id => { if (!(id in cfg.picks)) cfg.picks[id] = 0; });
    const owners = cfg.players.map((p, i) => '<option value="' + i + '">' + esc(p.name || 'Player ' + (i + 1)) + '</option>').join('');
    const html = '<h2>Dead Zone</h2><p>A co-op survival game. Your scavengers fight through a city taken by the Hollow. Kills and loot raise your Heat, and Heat makes the surges worse. ' +
      '<a href="#" data-m="rules" style="color:var(--ok)">Rules</a></p>' +
      (sv ? '<div class="btns" style="margin-top:4px"><button class="primary" data-m="cont">Continue saved game (round ' + sv.round + ')</button></div>' : '') +
      '<h3>Op</h3><div class="players">' + ops.map(o => '<button data-m="op" data-v="' + esc(o.id) + '" class="' + (o.id === op.id ? 'on' : '') + '">' + esc(o.name) + (o.draft ? ' (unsaved draft)' : o.mine ? ' \u2605' : '') + '</button>').join('') +
        '<button data-m="editor">Build your own op\u2026</button></div><p>' + esc(op.brief) + '</p>' +
      '<h3>Difficulty</h3><div class="players">' + Object.keys(C.surgeDecks).map(k => '<button data-m="diff" data-v="' + k + '" class="' + ((cfg.difficulty || 'standard') === k ? 'on' : '') + '">' + esc(C.surgeDecks[k].name) + '</button>').join('') + '</div><p class="hint">' + esc(C.surgeDecks[cfg.difficulty || 'standard'].desc) + '</p>' +
      '<h3>Starting gear</h3><div class="players"><button data-m="kit" data-v="1" class="' + (cfg.kit !== false ? 'on' : '') + '">Signature + dealt kit</button><button data-m="kit" data-v="0" class="' + (cfg.kit === false ? 'on' : '') + '">Signature only</button></div>' +
      '<p class="hint">' + (cfg.kit !== false ? 'Everyone keeps their signature gear, then the starter kit (' + C.startingKit.map(g => C.gear[g].name).join(', ') + ') is dealt at random as evenly as possible. With fewer than ' + C.startingKit.length + ' scavengers, some get two.' : 'Each scavenger starts with only their signature gear. Leaner, and harder.') + '</p>' +
      '<h3>Players</h3><div class="players">' + [1, 2, 3, 4, 5, 6].map(n => '<button data-m="np" data-v="' + n + '" class="' + (cfg.players.length === n ? 'on' : '') + '">' + n + (n === 1 ? ' (solo)' : '') + '</button>').join('') + '</div>' +
      (cfg.players.length > 1 ? '<div class="players" style="margin-top:8px">' + cfg.players.map((p, i) => '<input id="pn' + i + '" value="' + esc(p.name) + '" aria-label="Player ' + (i + 1) + ' name" style="border-color:' + PCOL[i] + '">').join('') + '</div><p class="hint">Players take turns on this screen, passing it along. Each one controls their own scavengers.</p>' : '<p class="hint">Solo: you control the whole squad.</p>') +
      '<h3>Bots</h3><div class="players">' + (cfg.players.length === 1
        ? '<button data-m="bot" data-v="0" class="' + (cfg.players[0].bot ? '' : 'on') + '">I play</button><button data-m="bot" data-v="1" class="' + (cfg.players[0].bot ? 'on' : '') + '">Bots play, I watch</button>'
        : cfg.players.map((p, i) => '<button data-m="botp" data-v="' + i + '" class="' + (p.bot ? 'on' : '') + '" style="border-color:' + PCOL[i] + '">' + esc(p.name) + ': ' + (p.bot ? 'bot' : 'human') + '</button>').join('')) +
        '<button data-m="bottest">Bot test: play it 20+ times\u2026</button></div><p class="hint">' + (cfg.players.some(p => p.bot) ? 'Bots play their scavengers on their own; pause, change speed or take over from the top bar.' : 'Let bots play to watch the flow of an op, or run a bot test to see how hard it is.') + '</p>' +
      '<h3>Squad</h3><p class="hint">Pick 1\u20136 scavengers. Four is the classic size.' + (RR.req.length ? ' This op needs ' + RR.req.map(id => esc((ALLCH().find(r => r.id === id) || {}).name || id)).join(', ') + '.' : '') + ' Survivors you rescue and bring home join the roster.</p><div class="roster">' +
      ALLCH().map(r => {
        const on = r.id in cfg.picks, lockd = !UL.has(r.id), why = RR.saved.has(r.id) ? 'You rescue them on this op' : RR.ex.has(r.id) ? 'Not on this op' : lockd ? 'Locked: rescue them on an op to unlock' : '', req = RR.req.includes(r.id);
        return '<div class="rc' + (on ? ' on' : '') + (why ? ' off' : '') + '" style="--c:' + r.color + '"><label><input type="checkbox" id="pk-' + r.id + '" data-pick="' + r.id + '"' + (on ? ' checked' : '') + (why || req ? ' disabled' : '') + '><span class="av">' + DZ_ART.portrait(r) + '</span><span><b>' + esc(r.name) + '</b>' + (req ? ' <em class="req">required</em>' : '') + '<br><small>' + esc(why || r.role) + '</small></span></label>' +
          '<small><b>' + esc(C.perks[r.start].name) + ':</b> ' + esc(C.perks[r.start].desc) + '<br>Signature gear: ' + (r.gear.filter(Boolean).map(g => esc(C.gear[g].name)).join(', ') || 'none') + '</small>' +
          (cfg.players.length > 1 && on ? '<select id="ow-' + r.id + '" data-own="' + r.id + '" aria-label="Controlled by">' + owners.replace('value="' + cfg.picks[r.id] + '"', 'value="' + cfg.picks[r.id] + '" selected') + '</select>' : '') + '</div>';
      }).join('') + '</div>' +
      '<div class="btns"><button class="primary" data-m="start">Start the op</button>' + (ui.preview ? '' : '<button data-m="close">Back to game</button>') + '</div>';
    openModal(html, {
      np: v => { readNames(); const n = +v; while (cfg.players.length < n) cfg.players.push({ name: 'Player ' + (cfg.players.length + 1) }); cfg.players.length = n; if (n === 1) cfg.players[0].name = cfg.players[0].name === 'Player 1' ? 'You' : cfg.players[0].name; else if (cfg.players[0].name === 'You') cfg.players[0].name = 'Player 1'; let i = 0; for (const k in cfg.picks) cfg.picks[k] = i++ % n; showSetup(); },
      start: () => { readNames(); if (!Object.keys(cfg.picks).length) return toast('Pick at least one scavenger.'); startGame(); },
      cont: () => { S = sv; ui.rollId = S.lastRoll && S.lastRoll.id; ui.preview = false; undo = []; ui.handoff = handoffKey(); closeModal(); render(); flow(); },
      rules: () => showRules(),
      diff: v => { readNames(); cfg.difficulty = v; showSetup(); },
      op: v => { readNames(); cfg.op = v; showSetup(); },
      editor: () => { readNames(); closeModal(); location.hash = 'editor'; },
      kit: v => { readNames(); cfg.kit = v === '1'; showSetup(); },
      bot: v => { readNames(); cfg.players[0].bot = v === '1'; showSetup(); },
      botp: v => { readNames(); cfg.players[+v].bot = !cfg.players[+v].bot; showSetup(); },
      bottest: () => { readNames(); showBotTest(cfg, showSetup); },
      close: closeModal
    });
  }
  function readNames() { ui.cfg.players.forEach((p, i) => { const e = $('pn' + i); if (e && e.value.trim()) p.name = e.value.trim().slice(0, 20); }); }

  function startGame() {
    const cfg = ui.cfg;
    const picks = ALLCH().filter(r => r.id in cfg.picks).map(r => ({ id: r.id, owner: Math.min(cfg.picks[r.id], cfg.players.length - 1) }));
    const opData = resolveOp(cfg.op);
    S = D.newGame({ op: opData.id, opData: C.ops.includes(opData) ? null : opData, players: cfg.players.map(p => ({ name: p.name, bot: !!p.bot })), picks, difficulty: cfg.difficulty || 'standard', kit: cfg.kit !== false, seed: (Math.random() * 4294967295) >>> 0 });
    ui.preview = false; undo = []; ui.sel = null; ui.mode = null; ui.slot = null; ui.handoff = null; ui.botPaused = false; ui.botWhy = '';
    closeModal(); save(); render();
    if (S.players.every(p => p.bot)) return flow();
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
      '<p><b>Goal:</b> each op sets its own (see the briefing). In Supply Run you grab all 4 supply crates, then escape through the EXIT one by one (free, when there are no Hollow on it). The op ends when nobody is left on the board and is graded by how many got out: S for everyone. You lose only if nobody escapes. The Objective panel tracks your progress.</p>' +
      '<h3>A round</h3><ol><li><b>Scavengers.</b> Each player, starting with the Point, activates their scavengers in any order, and can switch between them mid-activation: act with one, then another, then back. Each scavenger ends its activation with End activation; the player\u2019s turn ends when all of theirs have.</li><li><b>Hollow.</b> Every Hollow attacks a scavenger in its zone (always hits, 1 wound) or moves 1 zone toward the scavengers it can see (the noisiest group), otherwise toward the loudest zone. Sprinters then act again. Then every active breach surges.</li><li><b>End.</b> Racket clears; the Point passes.</li></ol>' +
      '<h3>Actions (1 each)</h3><ul>' +
      '<li><b>Move</b> 1 zone. Leaving a zone with Hollow costs +1 action per Hollow.</li>' +
      '<li><b>Open a door</b> with a door tool in hand. Opening a building for the first time makes the Hollow inside appear: one surge card per room.</li>' +
      '<li><b>Melee</b> Hollow in your zone. <b>Ranged</b>: a zone in range and line of sight (straight streets; only 1 zone into or inside buildings).</li>' +
      '<li><b>Spawn points</b> are set by the op\u2019s designer and fire once. In a corridor: the first time a door into it opens. In a room: when its building is opened, instead of that room\u2019s random draw (even in a building that would be quiet). Out in the open: the Hollow are on the board from the start. Each one is a surge card or an exact set of Hollow, and never empty. An <b>ambush</b> spawn point\u2019s Hollow act straight away (a Sprinter can reach you and attack). Corridors with no spawn points stay quiet.</li>' +
      '<li><b>Barricades</b> block a zone completely. The only way to clear one is fire: throw a Molotov at it. The Hollow can batter one down if it\u2019s in their way (4 hits; Brutes hit twice as hard). A barricade on the track stops any train coming in until it\u2019s burned.</li>' +
      '<li><b>Trains</b>: a track splits the map. When a train pulls in (with Hollow aboard) its doors open on both sides for two rounds: walk through it to cross. It won\u2019t leave while a scavenger is aboard; Hollow still aboard leave with it. After it goes, every round ends with a die roll to see if another comes.</li>' +
      '<li><b>Objectives</b>: crates, keycards, stashes and survivors each take 1 action in their zone. A keycard goes in your pack: carry it to a door of its padlocked building and use it there (1 action). If the carrier falls, the card stays on their body (a blue card shows who or where has it). Unlocking is part of the op: the EXIT stays shut until it\u2019s done. A stash hands out its gear. A rescued survivor joins the squad (controlled by whoever found them) from the next round. Bonus objectives are optional: finish them all for one grade step.</li>' +
      '<li><b>Scavenge</b> once per turn inside a building with no Hollow in the zone. Each room can only be searched once, and what you find depends on the building: the tag on its roof says what it holds (police: guns, hospitals and pharmacies: meds, garages and warehouses: tools, bars: Molotovs, diners and groceries: alarm clocks). If an ambush jumps you before you find anything, you can search that room again.</li>' +
      '<li><b>Alarm Clock</b>: throw it 1\u20133 zones from a hand. It rings (3 Racket) until the round ends, pulling Hollow that can\u2019t see a scavenger.</li>' +
      '<li><b>Reorganize/Give</b>: swapping slots or handing gear to someone in your zone costs 1 action, then further swaps are free until you do something else.</li>' +
      '<li><b>Grab crate</b>, <b>Make racket</b>, <b>Patch up</b> (Medic or Bandage).</li>' +
      '<li><b>Trade</b> with a teammate in your zone: open the trade window from the In your zone panel and swap any items between you, all for 1 action. <b>Heal</b> a teammate in your zone with Rosa\u2019s Medic perk or a Bandage (+1 health, 1 action).</li>' +
      '<li><b>Search a body</b>: a fallen scavenger keeps all their gear where they fell. With no Hollow in the zone, spend 1 action to take what you want; whatever you leave stays on the body.</li></ul>' +
      '<h3>Objects and hazards</h3><ul>' +
      '<li><b>Shooting objects</b> is its own action with a gun (range and sight, your own zone too). A button with \u26a0 says what it will do to your squad first.</li>' +
      '<li><b>Cars</b> have 4 HP and up to 3 gas. A car parked against a side of its zone blocks that edge for movement (not sight); one in the middle blocks nothing. A gun hit or a smashed window sets off its alarm (3 Racket). <b>Sabotage</b> (2 actions, Locksmith 1) cuts the alarm and leaves 1 HP. At 0 HP with gas it blows up on the spot: everything in its zone burns, and with 2\u20133 gas the blast hits the 8 zones around it, diagonals included (1 damage; walls and closed doors stop it). A Molotov, fire or a blast next to it sets it off too, and one car going up can set off the next. An empty car at 0 HP is wrecked and the edge opens; a blown car leaves a wreck that still blocks.</li>' +
      '<li><b>Pushing</b>: brace against a car (1 action) on the side away from where it should go. A push takes 1 action from each braced pusher, whoever\u2019s turn it is; actions left when you end your activation braced stay usable for pushing. A third pusher moves it 2 spots. Not with Hollow in your zone. Letting go is free.</li>' +
      '<li><b>Gas</b>: suck gas from a car (1 action) and you spit a wick: your zone and the next 2 you enter get gas. A gas can holds 2 (fill 1 action per gas; pour a 3-zone trail from a can in hand). Any gunshot, a Molotov or a car\u2019s blast lights the whole trail, and trails that touch burn as one. Fire kills every Hollow in the zone, wounds scavengers 2 (on the spot and on entering), burns barricades and lights cars. It burns through the next Hollow phase. A dropped can with gas blows when shot.</li>' +
      '<li><b>The Fallen</b>: a dead scavenger rises at the end of the round after they fell, unless someone puts the body down (1 action). A Fallen has 2 HP, hunts the nearest scavenger by path and keeps a trace of who they were. Kill it to get their gear back. Bodies that burn never rise.</li>' +
      '<li><b>The Herd</b>: a river of Hollow on the roads, 2 lanes wide. Warning arrows show where it comes in 2 rounds early. Stand in its path and its front drags you in (1 wound); inside, it tramples you every time it moves. Moving in, through or out of it costs 2 actions. Hollow it flows over are stuck in the crush and can\u2019t act until it has passed. Guns do nothing: only fire and blasts thin it. Block a lane and it squeezes past; block the road and it turns or batters through. Dashed zones show where it flows next Hollow phase, and a red HERD \u2212N badge over your scavengers shows the hits they\u2019ll take.</li>' +
      '<li><b>Locksmith</b> (key to the city): picks a padlocked building in 3 actions, works terminals and sabotages cars for 1.</li>' +
      '<li><b>Terminals</b> (once a round each): a train terminal can hold, call or send off a train; a bridge terminal lowers the bridge over 2 rounds or raises it (whatever is on it falls). Bridge terminals need the <b>generator</b> running: 1 gas from a can = 3 rounds of power, and it makes 1 Racket a round.</li>' +
      '<li><b>Boats</b> seat 2 and need both seats filled to row: 1 zone per action, from either rower. You get in and out only at a dock (1 action). The boat stays wherever it was left: it only comes back if two people row it back. Hollow can\u2019t enter water.</li></ul>' +
      '<h3>Combat</h3><p>Roll the weapon\u2019s dice; each die at or above its number is a hit. Any hit kills a Shambler or Sprinter. <b>Brutes</b> die to one hit of damage 2+; smaller hits chip their 4 HP instead. The <b>Behemoth</b> dies to one hit of damage 3+ or fire; otherwise each hit chips its 6 HP by the weapon\u2019s damage. Both <b>heal back to full at the end of every round</b>, so chip damage only counts if the squad finishes the job that round. Melee hits go where they do the most good. Ranged hits follow the <b>hit order</b>: Shamblers first, then Brutes and the Behemoth, then Sprinters. While aiming, each target zone shows how many hits it will take. Shoot into a zone with other scavengers and every miss wounds one of them. Two identical dual weapons in hand roll double dice.</p>' +
      '<h3>Glossary</h3><dl class="gloss">' + gl.map(([a, b]) => '<dt>' + a + '</dt><dd>' + b + '</dd>').join('') + '</dl>' +
      '<h3>Reading the board</h3><p>Rooftops are sealed buildings; once a door is opened you see the rooms inside. Dashed lines are zone borders. The lit areas follow your scavengers. Hollow of one type in a zone stack into one figure with a count. The Map Legend under the board names everything (click it to open).</p><h3>Controls</h3><p>Click zones to move, glowing doors to open, red zones to shoot. Click inventory slots to swap. Keys: <b>E</b> end activation, <b>S</b> scavenge, <b>U</b> undo, <b>Esc</b> cancel. Undo takes back movement only. It stops at the last real action anyone took (an attack, a search, a door, a trade...), so moves made before that are locked in.</p>' +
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
    if (t.dataset.pick) { readNames(); if (t.checked) { if (Object.keys(ui.cfg.picks).length >= 6) { t.checked = false; return toast('Six scavengers at most.'); } { const cnt = ui.cfg.players.map((_, i) => Object.values(ui.cfg.picks).filter(o => o === i).length); ui.cfg.picks[t.dataset.pick] = cnt.indexOf(Math.min(...cnt)); } } else delete ui.cfg.picks[t.dataset.pick]; showSetup(); }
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
    const ctl = sc && canCtl(sc);
    if (ctl && ui.mode && ui.mode.ranged != null) {
      if (D.rangedTargets(S, sc, ui.mode.ranged).includes(i)) {
        const a = { type: 'ranged', sid: sc.id, hand: ui.mode.ranged, to: i }, w = C.gear[sc.hands[ui.mode.ranged]];
        const car = w.fire && (S.cars || []).find(c => c.cell === i && !c.gone && !c.wreck && c.gas > 0);
        const hurt = w.fire ? (car ? D.blastPreview(S, car, sc.id) : D.firePreview(S, i, sc.id)) : [];
        if (hurt.length) return openModal('<h2>Throw it anyway?</h2><p>' + (car ? 'The car blows at once. ' : 'The zone goes up in flames. ') + esc(hurtLine(hurt)) + '.</p><div class="btns"><button data-m="go" class="primary">Throw</button><button data-m="no">Cancel</button></div>',
          { go: () => { closeModal(); act(a); }, no: closeModal });
        act(a);
      }
      return;
    }
    if (tok) {
      const moveInto = ctl && sc.acted && tok.dataset.sid !== sc.id && D.moveTargets(S, sc).some(m => m.cell === i);
      if (!moveInto) return pick(tok.dataset.sid);
    }
    if (ctl && D.moveTargets(S, sc).some(m => m.cell === i)) act({ type: 'move', sid: sc.id, to: i });
  });



  function pick(id) {
    const sc = D.getScav(S, id);
    if (!sc) return;
    ui.sel = id; ui.mode = null; ui.slot = null;
    render();
    if (!sc.dead && !sc.escaped) scrollToCell(sc.cell, true);
  }

  $('obj').addEventListener('click', e => {
    const b = e.target.closest('[data-cell],[data-o]');
    if (!b || !S) return;
    if (b.dataset.o === 'brief') return showBrief();
    flashCell(+b.dataset.cell);
  });

  $('team').addEventListener('click', e => { const b = e.target.closest('[data-sid]'); if (b) pick(b.dataset.sid); });
  $('tvLeft').addEventListener('click', e => {
    if (e.target.closest('[data-tv=follow]')) { ui.tvPinned = false; tvFollow(); render(); return; }
    const b = e.target.closest('[data-sid]'); if (!b) return;
    ui.tvPinned = NR && netRole() !== 'player' ? true : ui.tvPinned; pick(b.dataset.sid);
  });

  function onActClick(e) {
    const sc = selScav();
    const ps = e.target.closest('[data-sid]');
    if (ps) return pick(ps.dataset.sid);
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
      case 'scavenge': case 'racket': case 'crate': case 'objective': case 'end': case 'escape': return act({ type: a, sid: sc.id });
      case 'heal': case 'bandage': case 'medkit': return act({ type: a, sid: sc.id, to });
      case 'loot': return act({ type: 'loot', sid: sc.id, body: to });
      case 'discard': return act({ type: 'discard', sid: sc.id, slot: ui.slot });
      case 'give': return act({ type: 'give', sid: sc.id, from: ui.slot, to });
      case 'trade': return showTrade(sc.id, to);
      case 'unslot': ui.slot = null; return render();
      case 'obj': return doObj(b);
    }
  }
  $('card').addEventListener('click', onActClick);
  $('actbar').addEventListener('click', onActClick);
  $('actbar').addEventListener('mouseover', e => { const b = e.target.closest('[data-hl]'); showHl(b ? b.dataset.hl.split(',').map(Number) : null); });
  $('actbar').addEventListener('mouseleave', () => showHl(null));

  // the map legend starts minimized, and remembers if you open it
  try { if (localStorage.getItem('deadzone.legendopen') === '1') $('keybox').open = true; } catch (e) {}
  $('keybox').addEventListener('toggle', () => { try { localStorage.setItem('deadzone.legendopen', $('keybox').open ? '1' : '0'); } catch (e) {} });
  $('bUndo').addEventListener('click', doUndo);
  $('bRules').addEventListener('click', showRules);
  $('bNew').addEventListener('click', () => (NR ? null : showTitle()));
  $('bRoom').addEventListener('click', e => { e.stopPropagation(); toggleRoomMenu(); });
  $('roomMenu').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) onRoomMenu(b.dataset.rm); });
  document.addEventListener('click', e => { if (ui.roomMenu && !e.target.closest('#roomMenu,#bRoom')) { $('roomMenu').hidden = true; ui.roomMenu = false; } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.roomMenu) { $('roomMenu').hidden = true; ui.roomMenu = false; $('bRoom').focus(); } });
  $('bEdit').addEventListener('click', () => { location.hash = 'editor'; });

  /* ---------- game <-> editor routing (#editor) ---------- */
  function route() {
    const editing = location.hash === '#editor';
    document.body.classList.toggle('editing', editing);
    if (editing) { closeModal(); if (window.DZ_EDITOR) DZ_EDITOR.open(); }
    else { if (window.DZ_EDITOR) DZ_EDITOR.close(); if (S) { render(); if (ui.preview && !NR && !$('modal').classList.contains('show')) showTitle(); } }
  }
  addEventListener('hashchange', route);

  window.DZ_UI = {
    toast,
    playOp: op => { ui.draftOp = op; ui.cfg.op = op.id; location.hash = ''; setTimeout(showSetup, 0); },
    botTest: op => { ui.draftOp = op; ui.cfg.op = op.id; showBotTest(ui.cfg, null, op); }
  };

  document.addEventListener('keydown', e => {
    if (e.target.matches('input,select,textarea') || $('modal').classList.contains('show')) return;
    const sc = selScav();
    const k = e.key.toLowerCase();
    if (k === 'escape') { ui.mode = null; ui.slot = null; render(); }
    else if (k === 'u' || (k === 'z' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); doUndo(); }
    else if (k === 'e' && sc && canCtl(sc)) act({ type: 'end', sid: sc.id });
    else if (k === 's' && sc && canCtl(sc)) act({ type: 'scavenge', sid: sc.id });
    else if (/^[1-9]$/.test(k)) { const b = $('actbar').querySelector('[data-key="' + k + '"]'); if (b && !b.disabled) b.click(); }
  });

  window.DZ_DEBUG = { state: () => S, render: () => { render(); flow(); }, set: s => { S = s; ui.preview = false; render(); flow(); } };

  /* ---------- multi device: title, lobby, rooms, live play ---------- */
  // Every device in a room runs the same engine. Moves go into one shared, numbered list of actions; each device
  // applies them in the same order, so the boards stay identical (the dice come from the seed in the game state).
  // Nobody's device is "the server": the list lives in the online database (Firebase), or in this browser's
  // storage in local test mode.
  const N = () => DZ_NET.db();
  const NOW = () => Date.now();
  // In local test mode each tab is its own "device", so names and the room to rejoin are kept per tab.
  const ST = () => (DZ_NET.kind === 'local' ? sessionStorage : localStorage);
  const myName = () => { try { return ST().getItem('deadzone.name') || ''; } catch (e) { return ''; } };
  const RP = (p) => 'rooms/' + NR.rid + (p ? '/' + p : '');
  // A device can carry several seats (players passing it around). Seat ids are the device's id, or the device id + "_N".
  const isMySeat = id => !!(NR && id && (id === NR.uid || String(id).startsWith(NR.uid + '_')));
  const mySeatIds = () => (NR ? Object.keys(NR.members || {}).filter(isMySeat) : []);
  const isDevice = id => !String(id).includes('_');
  const netRole = () => (NR && mySeatIds().some(id => NR.members[id].role === 'player') ? 'player' : 'spectator');
  function seatsStored() { try { return JSON.parse(ST().getItem('deadzone.seats') || '[]') || []; } catch (e) { return []; } }
  function seatsSave(a) { try { ST().setItem('deadzone.seats', JSON.stringify(a)); } catch (e) {} }
  const netIsAdmin = () => !!(NR && NR.meta && NR.meta.admin === NR.uid);
  const claimOf = x => (NR && NR.claims && NR.claims[x.id]) || 'bot';
  const netHasBots = () => !!(S && NR && S.scav.some(x => !x.dead && !x.escaped && claimOf(x) === 'bot'));
  function memberColor(uid) { const m = NR && NR.members && NR.members[uid]; return m ? PCOL[(m.c || 0) % PCOL.length] : '#9aa3ad'; }
  function myColor() { return NR ? memberColor(NR.uid) : PCOL[0]; }
  function isMine(x) { if (!NR) return x.owner === D.currentPlayer(S); const c = claimOf(x); return isMySeat(c) && NR.members[c] && NR.members[c].role === 'player'; }
  function canCtl(sc) { return !!sc && D.canControl(S, sc) && (!NR || (isMine(sc) && !(NR.meta && NR.meta.paused))); }
  function colorOf(x) { if (!NR) return PCOL[x.owner] || '#e8b13a'; const c = claimOf(x); return c === 'bot' ? '#9aa3ad' : memberColor(c); }
  function ownerName(x) { if (!NR) return S.players[x.owner].name; const c = claimOf(x); if (c === 'bot') return 'Bot'; const m = NR.members && NR.members[c]; if (isMySeat(c) && mySeatIds().length < 2) return 'You'; return m ? m.name : 'Someone'; }
  function netTurnText() {
    const live = S.scav.filter(x => !x.dead && !x.escaped);
    if (NR.meta && NR.meta.paused) return ['Paused', 'The admin paused the game.'];
    const waiting = [...new Set(live.filter(x => !x.done && !isMine(x)).map(ownerName))];
    if (netRole() !== 'player') return ['Spectating', waiting.length ? 'Waiting on ' + waiting.join(', ') + '.' : 'Everyone is done; the Hollow move next.'];
    const left = live.filter(x => isMine(x) && !x.done), mid = left.filter(x => x.acted).length;
    if (!live.some(isMine)) return ['Watching', 'You have no scavengers in play. The admin can give you one.' + (waiting.length ? ' Waiting on ' + waiting.join(', ') + '.' : '')];
    if (!left.length) return ['Done', 'All yours have ended.' + (waiting.length ? ' Waiting on ' + waiting.join(', ') + '.' : ' The Hollow move next.')];
    return ['Your squad', left.length + ' still to act' + (mid ? ' (' + mid + ' mid-activation)' : '') + '. Everyone plays at once; press End activation when each is finished.' + (waiting.length ? ' Also waiting on ' + waiting.join(', ') + '.' : '')];
  }

  /* --- title screen --- */
  function showTitle() {
    let saved = null; try { saved = JSON.parse(ST().getItem('deadzone.room') || 'null'); } catch (e) {}
    openModal('<div class="title"><h1>DEAD ZONE</h1><p>A co-op survival game in a city taken by the Hollow.</p></div>' +
      '<p class="hint" style="text-align:center;margin:0">v' + esc((C.meta && C.meta.version) || '') + '</p>' +
      '<div class="modes"><button class="primary" data-m="single"><b>Single device</b><small>Play here, alone or passing the screen around.</small></button>' +
      '<button data-m="multi"><b>Multi device</b><small>Everyone on their own phone, tablet or computer. A TV can watch.</small></button>' +
      (saved && saved.rid ? '<button data-m="rejoin"><b>Rejoin ' + esc(saved.name || 'your room') + '</b><small>Go back to the room you were in.</small></button>' : '') + '</div>',
      { single: () => { closeModal(); showSetup(); }, multi: () => showMulti(), rejoin: () => showMulti(saved.rid) }, 'title');
  }

  /* --- connect, then name, then lobby --- */
  async function showMulti(autoRid) {
    openModal('<h2>Multi device</h2><p>Connecting\u2026</p>', {});
    try { NR = null; await DZ_NET.connect(); }
    catch (e) { return openModal('<h2>Multi device</h2><p>Couldn\u2019t reach the online service: ' + esc(e.message || e) + '</p><div class="btns"><button data-m="back">Back</button><button data-m="help">Setup help</button></div>', { back: showTitle, help: showNetHelp }); }
    const go = () => (autoRid ? joinRoom(autoRid) : showLobby());
    if (!myName()) return askName(go);
    go();
  }
  function askName(then) {
    openModal('<h2>Your name</h2><p>Shown to everyone in the room.</p><input id="nmIn" maxlength="20" value="' + esc(myName()) + '" autofocus aria-label="Your name"><div class="btns"><button class="primary" data-m="ok">OK</button><button data-m="back">Back</button></div>',
      { ok: () => { const v = ($('nmIn').value || '').trim().slice(0, 20); if (!v) return toast('Type a name.'); try { ST().setItem('deadzone.name', v); } catch (e) {} then(); }, back: showTitle });
    const i = $('nmIn'); if (i) i.addEventListener('keydown', e => { if (e.key === 'Enter') ui.handlers.ok(); });
  }
  function showNetHelp() {
    openModal('<h2>Setting up multi device</h2><p>Multi device needs a free Firebase project (Google) so devices can reach each other. One-time setup, about 10 minutes:</p><ol class="steps">' +
      '<li>Go to <b>console.firebase.google.com</b>, sign in, and <b>Create a project</b> (Analytics not needed).</li>' +
      '<li><b>Build \u203a Authentication \u203a Get started</b>, then under Sign-in method turn on <b>Anonymous</b>.</li>' +
      '<li><b>Build \u203a Realtime Database \u203a Create database</b>, pick a location, start in <b>locked mode</b>.</li>' +
      '<li>In the database\u2019s <b>Rules</b> tab, paste the contents of <b>firebase-rules.json</b> (it\u2019s next to index.html) and <b>Publish</b>.</li>' +
      '<li><b>Project settings \u203a Your apps \u203a Web (&lt;/&gt;)</b>, register an app, and copy the <code>firebaseConfig</code> object.</li>' +
      '<li>Open <b>firebase-config.js</b> in your GitHub repo and replace <code>null</code> with that object, e.g. <code>window.DZ_FIREBASE = { apiKey: "\u2026", databaseURL: "\u2026", \u2026 };</code> (it must include <code>databaseURL</code>).</li>' +
      '<li>Under Authentication \u203a Settings \u203a <b>Authorized domains</b>, add your GitHub Pages domain (e.g. <code>you.github.io</code>).</li></ol>' +
      '<p class="hint">Until then, Multi device runs in <b>local test mode</b>: rooms are shared only between tabs of this one browser, which is handy for trying it out.</p>' +
      '<div class="btns"><button class="primary" data-m="back">Back</button></div>', { back: () => (NR ? closeModal() : showLobby()) });
  }

  /* --- lobby --- */
  function showLobby() {
    stopLobby();
    const local = DZ_NET.kind === 'local';
    openModal('<h2>Lobby</h2>' + (local ? '<p class="warn">Local test mode: rooms are shared only between tabs of this browser. <a href="#" data-m="help">Set up real multi device</a></p>' : '') +
      '<p>Playing as <b>' + esc([myName()].concat(seatsStored().map(s => s.name)).join(', ')) + '</b> \u00b7 <a href="#" data-m="rename">change name</a> \u00b7 <a href="#" data-m="seats">' + (seatsStored().length ? 'players on this device' : 'more players on this device?') + '</a></p>' +
      '<h3>Rooms</h3><div id="lobbyList" class="rooms"><p class="hint">Looking for rooms\u2026</p></div>' +
      '<h3>New room</h3><div class="newroom"><input id="rmName" maxlength="28" placeholder="Room name" aria-label="Room name" value="' + esc(myName() ? myName() + '\u2019s room' : 'Dead Zone') + '">' +
      '<input id="rmPw" maxlength="28" placeholder="Password (optional)" aria-label="Password (optional)"><button class="primary" data-m="create">Create room</button></div>' +
      '<div class="btns"><button data-m="back">Back</button></div>',
      { create: createRoom, back: () => { stopLobby(); showTitle(); }, help: showNetHelp, rename: () => askName(showLobby), seats: () => { stopLobby(); showSeats(); },
        join: v => joinRoom(v, 'player'), watch: v => joinRoom(v, 'spectator') });
    ui.lobbyOff = N().on('lobby', L => {
      sweepRooms(L);
      const el = $('lobbyList'); if (!el) return;
      const fresh = Object.entries(L || {}).filter(([, r]) => r && NOW() - (r.t || 0) < 20 * 60e3).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
      el.innerHTML = fresh.length ? fresh.map(([rid, r]) => '<div class="room"><div><b>' + esc(r.name) + '</b>' + (r.lock ? ' <span title="Password">\uD83D\uDD12</span>' : '') +
        '<small>' + esc(r.admin || '') + ' \u00b7 ' + (r.np || 0) + ' playing \u00b7 ' + (r.ns || 0) + ' watching \u00b7 ' + (r.status === 'playing' ? 'In game' + (r.op ? ': ' + esc(r.op) : '') : 'Setting up') + '</small></div>' +
        '<button data-m="join" data-v="' + esc(rid) + '"' + (r.status === 'playing' ? ' title="Games in progress start you as a spectator"' : '') + '>' + (r.status === 'playing' ? 'Join (spectate)' : 'Join to play') + '</button><button data-m="watch" data-v="' + esc(rid) + '">Spectate</button></div>').join('')
        : '<p class="hint">No open rooms. Make one below.</p>';
    });
  }
  // Rooms nobody has had open for ROOM_IDLE are deleted by whoever next opens the lobby (the database rules allow that for idle rooms only).
  const ROOM_IDLE = 6 * 3600e3;
  // Something happened in the room (a move, a join, the op starting, setup changes): it isn't idle.
  function touchAct() {
    if (!NR || (NR.actT && NOW() - NR.actT < 60e3)) return;
    NR.actT = NOW();
    N().set(RP('meta/act'), NOW()).catch(() => {}); N().update('lobby/' + NR.rid, { a: NOW() }).catch(() => {});
  }
  function sweepRooms(L) {
    if (ui.swept && NOW() - ui.swept < 60e3) return;
    ui.swept = NOW();
    Object.entries(L || {}).forEach(async ([rid, r]) => {
      if (!r || (NOW() - (r.t || 0) < ROOM_IDLE && NOW() - (r.a || r.t || 0) < ROOM_IDLE)) return;
      try { await N().remove('rooms/' + rid); } catch (e) {}
      try { await N().remove('lobby/' + rid); } catch (e) {}
    });
  }
  function stopLobby() { if (ui.lobbyOff) { ui.lobbyOff(); ui.lobbyOff = null; } }

  async function createRoom() {
    const name = ($('rmName').value || '').trim().slice(0, 28) || 'Dead Zone', pw = ($('rmPw').value || '').trim();
    const rid = DZ_NET.newId(), uid = DZ_NET.uid;
    const room = {
      meta: { name, admin: uid, adminName: myName(), pw: pw ? DZ_NET.hashPw(pw, rid) : '', created: NOW(), seen: NOW(), act: NOW(), status: 'setup' },
      members: Object.assign({ [uid]: { name: myName(), role: 'player', c: 0, online: true, t: NOW() } },
        Object.fromEntries(seatsStored().map((s, i) => [uid + '_' + s.k, { name: s.name, role: 'player', c: i + 1, online: true, t: NOW() + i + 1, dev: uid }]))),
      setup: { op: (ui.cfg && ui.cfg.op) || C.ops[0].id, difficulty: 'standard', kit: true, picks: { rosa: true, dex: true, marlowe: true, tomas: true } }
    };
    stopLobby();
    await N().set('rooms/' + rid, room);
    await N().set('lobby/' + rid, { name, admin: myName(), lock: !!pw, status: 'setup', np: 1, ns: 0, t: NOW(), a: NOW() });
    enterRoom(rid);
  }

  async function joinRoom(rid, role) {
    stopLobby();
    const uid = DZ_NET.uid;
    const meta = await N().get('rooms/' + rid + '/meta');
    if (!meta) { try { ST().removeItem('deadzone.room'); } catch (e) {} toast('That room is gone.'); return showLobby(); }
    const [mem, banned, members] = await Promise.all([N().get('rooms/' + rid + '/members/' + uid), N().get('rooms/' + rid + '/banned/' + uid), N().get('rooms/' + rid + '/members')]);
    if (banned) { toast('You can\u2019t rejoin that room.'); return showLobby(); }
    const doJoin = async () => {
      // mid-game you come in as a spectator (the admin can bring you in); rejoining keeps your old seat
      let r = mem ? mem.role : role || 'player';
      if (!mem && meta.status === 'playing') r = 'spectator';
      const used = new Set(Object.entries(members || {}).filter(([u]) => u !== uid).map(([, m]) => m.c));
      let c = mem && mem.c != null ? mem.c : 0; if (!mem) while (used.has(c) && c < 24) c++;
      await N().set('rooms/' + rid + '/members/' + uid, { name: myName(), role: r, c, online: true, t: mem ? mem.t : NOW() });
      used.add(c);
      for (const s of seatsStored()) {
        const id = uid + '_' + s.k, old = (members || {})[id];
        let sc = old && old.c != null ? old.c : 0; if (!old) while (used.has(sc) && sc < 24) sc++;
        used.add(sc);
        await N().set('rooms/' + rid + '/members/' + id, { name: s.name, role: old ? old.role : r, c: sc, online: true, t: old ? old.t : NOW() + s.k, dev: uid });
      }
      if (!mem && meta.status === 'playing' && role === 'player') toast('The game is already going: you\u2019re spectating. The admin can bring you in.');
      enterRoom(rid);
    };
    if (meta.pw && !mem) {
      openModal('<h2>' + esc(meta.name) + '</h2><p>This room has a password.</p><input id="pwIn" type="password" autofocus aria-label="Password"><div class="btns"><button class="primary" data-m="ok">Join</button><button data-m="back">Back</button></div>',
        { ok: () => { if (DZ_NET.hashPw(($('pwIn').value || '').trim(), rid) !== meta.pw) return toast('Wrong password.'); doJoin(); }, back: showLobby });
      const i = $('pwIn'); if (i) i.addEventListener('keydown', e => { if (e.key === 'Enter') ui.handlers.ok(); });
      return;
    }
    doJoin();
  }

  /* --- inside a room --- */
  function enterRoom(rid) {
    leaveListeners();
    NR = { rid, uid: DZ_NET.uid, meta: null, members: {}, claims: {}, setup: null, game: null, gid: null, next: 0, hi: 0, buf: new Map(), offs: [], bsteps: {} };
    document.body.classList.add('net'); tvClasses();
    try { ST().setItem('deadzone.room', JSON.stringify({ rid, name: '' })); } catch (e) {}
    history.replaceState(null, '', location.pathname + location.search + '#room=' + rid);
    const db = N();
    NR.offs.push(db.onConnected(on => {
      if (!on || !NR) return;
      [NR.uid].concat(seatsStored().map(s => NR.uid + '_' + s.k)).forEach(id => { db.update(RP('members/' + id), { online: true }).catch(() => {}); db.onDisconnect(RP('members/' + id + '/online'), false); });
    }));
    NR.offs.push(db.on(RP('meta'), m => {
      if (!NR) return;
      if (!m) { toast('The room was closed.'); return leaveRoom(true); }
      const was = NR.meta; NR.meta = m;
      ui.botPaused = !!m.botPaused; ui.botSpeed = m.botSpeed || 'normal';
      try { ST().setItem('deadzone.room', JSON.stringify({ rid, name: m.name })); } catch (e) {}
      if (m.status !== 'playing' && NR.gid) { NR.gid = null; stopLog(); }
      // back to setup: drop whatever was on screen (the end-of-op box, a choice) so the setup page can come up
      if (was && was.status === 'playing' && m.status !== 'playing') { hideCombat(); banner(null); closeModal(); }
      if (was && was.paused !== m.paused) toast(m.paused ? 'The admin paused the game.' : 'The game is back on.');
      netChanged();
    }));
    NR.offs.push(db.on(RP('members'), m => {
      if (!NR) return;
      NR.members = m || {};
      if (!NR.members[NR.uid] && NR.meta) { toast('You were removed from the room.'); return leaveRoom(true); }
      adminWatch(); netChanged();
    }));
    NR.offs.push(db.on(RP('claims'), c => { if (!NR) return; NR.claims = c || {}; netChanged(); }));
    NR.offs.push(db.on(RP('setup'), s => { if (!NR) return; NR.setup = s; netChanged(); }));
    NR.offs.push(db.on(RP('game'), g => { if (!NR) return; NR.game = g; if (g && g.gid !== NR.gid && NR.meta && NR.meta.status === 'playing') startNetGame(g); else netChanged(); }));
    // heartbeat: while anyone has the room open, it counts as in use; rooms nobody opens for ROOM_IDLE get cleaned up
    const beat = () => {
      if (!NR) return;
      // open but unplayed for ROOM_IDLE (say a TV left on): close it; warn everyone 15 minutes before
      const idle = NOW() - ((NR.meta && (NR.meta.act || NR.meta.created)) || NOW());
      if (idle > ROOM_IDLE) { const rid = NR.rid; db.remove('rooms/' + rid).catch(() => {}); db.remove('lobby/' + rid).catch(() => {}); return; }
      if (idle > ROOM_IDLE - 15 * 60e3) toast('No moves for a long while: this room closes soon unless someone plays.');
      db.update('lobby/' + NR.rid, { t: NOW() }).catch(() => {}); db.set(RP('meta/seen'), NOW()).catch(() => {});
    };
    beat(); NR.beat = setInterval(beat, 120e3);
    db.update(RP('members/' + NR.uid), { vis: !document.hidden }).catch(() => {});
    NR.dog = setInterval(() => {
      if (!NR || !NR.gid) return;
      if (NR.botPending && NOW() - NR.botPending > 15e3) NR.botPending = false;   // a bot move that never came back
      if (!ui.botT && !ui.busy) { if (NR.buf.size) flowNet(); else netBotSchedule(); }
    }, 3000);
    setTimeout(touchAct, 1500);
    closeModal(); render();
  }
  function leaveListeners() {
    if (!NR) return;
    NR.offs.forEach(f => { try { f(); } catch (e) {} }); NR.offs = [];
    stopLog(); clearInterval(NR.beat); clearInterval(NR.dog); clearTimeout(NR.adminT); clearTimeout(ui.botT); ui.botT = null;
  }
  async function leaveRoom(quiet) {
    if (!NR) return showTitle();
    const r = NR; leaveListeners(); NR = null;
    document.body.classList.remove('net', 'spect', 'tv', 'tv-nosquad', 'tv-noobj', 'tv-nolog', 'tv-noturn', 'tv-noright');
    try { ST().removeItem('deadzone.room'); } catch (e) {}
    history.replaceState(null, '', location.pathname + location.search);
    if (!quiet) {
      try {
        const ids = Object.keys(r.members || {}).filter(id => id === r.uid || id.startsWith(r.uid + '_'));
        for (const id of ids) {
          N().cancelDisconnect('rooms/' + r.rid + '/members/' + id + '/online');
          // between games you leave for good; mid-game your seats (and scavengers) wait for you
          if (r.meta && r.meta.status !== 'playing') await N().remove('rooms/' + r.rid + '/members/' + id);
          else await N().update('rooms/' + r.rid + '/members/' + id, { online: false });
        }
      } catch (e) {}
    }
    S = previewGame(resolveOp(ui.cfg.op)); ui.preview = true; undo = [];
    render(); showTitle();
  }

  // Keeps the lobby card current (the admin's device writes it) and hands admin on if the admin drops out.
  function adminWatch() {
    if (!NR || !NR.meta) return;
    const M = NR.members, on = Object.entries(M).filter(([, m]) => m.online);
    if (netIsAdmin()) {
      const L = { name: NR.meta.name, admin: myName(), lock: !!NR.meta.pw, status: NR.meta.status, np: on.filter(([, m]) => m.role === 'player').length, ns: on.filter(([, m]) => m.role !== 'player').length, t: NOW(), op: NR.meta.opName || '' };
      const k = JSON.stringify(L).replace(/"t":\d+,?/, '');
      if (k !== NR.lobbyK) { NR.lobbyK = k; N().set('lobby/' + NR.rid, L); }
    }
    clearTimeout(NR.adminT);
    const adm = M[NR.meta.admin];
    if (!adm || !adm.online) {
      NR.adminT = setTimeout(() => {
        if (!NR) return;
        const a = NR.members[NR.meta.admin]; if (a && a.online) return;
        const first = Object.entries(NR.members).filter(([u, m]) => m.online && isDevice(u)).sort((x, y) => (x[1].t || 0) - (y[1].t || 0))[0];
        if (first && first[0] === NR.uid) { N().set(RP('meta/admin'), NR.uid).then(() => N().update(RP('meta'), { adminName: myName() })).catch(() => {}); toast('The admin left, so you are the admin now.'); }
      }, 45e3);
    }
  }

  // Something in the room changed: refresh what this device shows.
  function netChanged() {
    if (!NR || !NR.meta) return;
    document.body.classList.toggle('spect', netRole() !== 'player');
    if (NR.meta.status !== 'playing') {
      const op = resolveOp((NR.setup && NR.setup.op) || ui.cfg.op);
      if (!ui.preview || !S || S.opId !== op.id) { S = previewGame(op); ui.preview = true; undo = []; }
      render();
      if (!ui.roomMenu) showRoomSetup();
      return;
    }
    if (!NR.gid) { if (NR.game && NR.game.gid) startNetGame(NR.game); return; }
    render(); netBotSchedule();
    if (!ui.busy) banner(NR.meta.paused ? 'Paused by the admin' : null);
    if (ui.roomModal === 'members') showMembers();
  }

  /* --- room setup (before an op) --- */
  function showRoomSetup() {
    if (!NR || !NR.meta || NR.meta.status === 'playing') return;
    if ($('modal').classList.contains('show') && !ui.roomSetupOpen) return;   // don't cover a help/password box
    const adm = netIsAdmin(), st = NR.setup || {}, picks = st.picks || {}, role = netRole();
    const ops = allOps(), op = resolveOp(st.op || C.ops[0].id), RR = rosterRule(op), UL = unlocked();
    const players = Object.entries(NR.members).filter(([, m]) => m.role === 'player');
    const memRow = ([u, m]) => '<span class="mem' + (m.online ? '' : ' off') + '" style="--pc:' + memberColor(u) + '">' + esc(m.name) + (u === NR.meta.admin ? ' \u2605' : '') + (u === NR.uid ? ' (you)' : '') + '<small>' + (m.role === 'player' ? 'player' : 'spectator') + (m.online ? '' : ' \u00b7 away') + '</small></span>';
    const link = location.href.split('#')[0] + '#room=' + NR.rid;
    let h = '<h2>' + esc(NR.meta.name) + '</h2><p class="hint">Room link: <code>' + esc(link) + '</code> \u00b7 <a href="#" data-m="qr">QR code</a>' + (DZ_NET.kind === 'local' ? ' \u00b7 local test mode' : '') + '</p>' +
      '<h3>People</h3><div class="mems">' + Object.entries(NR.members).sort((a, b) => (a[1].t || 0) - (b[1].t || 0)).map(memRow).join('') + '</div>' +
      '<div class="players" style="margin-top:6px">' + (role === 'player' ? '<button data-m="role" data-v="spectator">Switch to spectator</button>' : '<button data-m="role" data-v="player">Join as a player</button>') +
      '<button data-m="seats">Players on this device (' + mySeatIds().length + ')\u2026</button></div>';
    h += '<h3>Op</h3>' + (adm ? '<div class="players">' + ops.map(o => '<button data-m="op" data-v="' + esc(o.id) + '" class="' + (o.id === op.id ? 'on' : '') + '">' + esc(o.name) + '</button>').join('') + '</div>' : '<p><b>' + esc(op.name) + '</b></p>') + '<p>' + esc(op.brief) + '</p>';
    h += '<h3>Difficulty</h3>' + (adm ? '<div class="players">' + Object.keys(C.surgeDecks).map(k => '<button data-m="diff" data-v="' + k + '" class="' + ((st.difficulty || 'standard') === k ? 'on' : '') + '">' + esc(C.surgeDecks[k].name) + '</button>').join('') + '</div>' : '<p>' + esc(C.surgeDecks[st.difficulty || 'standard'].name) + '</p>') +
      (adm ? '<div class="players" style="margin-top:6px"><button data-m="kit" data-v="1" class="' + (st.kit !== false ? 'on' : '') + '">Signature + dealt kit</button><button data-m="kit" data-v="0" class="' + (st.kit === false ? 'on' : '') + '">Signature only</button></div>' : '');
    h += '<h3>Squad</h3><p class="hint">' + (adm ? 'Pick the scavengers and who plays each. Anyone left to "Bot" is played by the computer.' : 'Claim a scavenger to play it. Unclaimed ones are played by bots.') + '</p><div class="sq">';
    ALLCH().forEach(r => {
      const on = !!picks[r.id] || RR.req.includes(r.id), why = RR.saved.has(r.id) ? 'Rescued on this op' : RR.ex.has(r.id) ? 'Not on this op' : !UL.has(r.id) ? 'Locked' : '';
      if (!adm && !on) return;
      const cl = NR.claims[r.id], who = cl && cl !== 'bot' ? NR.members[cl] : null;
      h += '<div class="sqr' + (on ? ' on' : '') + (why ? ' off' : '') + '" style="--pc:' + (who ? memberColor(cl) : '#9aa3ad') + '"><span class="av">' + DZ_ART.portrait(r) + '</span><span><b>' + esc(r.name) + '</b><small>' + esc(why || r.role) + '</small></span>';
      if (adm) {
        h += '<button data-m="pick" data-v="' + r.id + '" class="' + (on ? 'on' : '') + '"' + (why || RR.req.includes(r.id) ? ' disabled' : '') + '>' + (on ? 'In' : 'Out') + '</button>';
        if (on) h += '<span class="assign">' + players.map(([u, m]) => '<button data-m="assign" data-v="' + r.id + '|' + u + '" class="' + (cl === u ? 'on' : '') + '" style="--pc:' + memberColor(u) + '">' + esc(m.name) + '</button>').join('') +
          '<button data-m="assign" data-v="' + r.id + '|bot" class="' + (!cl || cl === 'bot' ? 'on' : '') + '">Bot</button></span>';
      } else {
        h += '<span class="assign">' + (who ? esc(who.name) : 'Bot') + '</span>';
        const seatsP = mySeatIds().filter(id => NR.members[id].role === 'player');
        if (seatsP.length && (!cl || cl === 'bot')) h += seatsP.map(id => '<button data-m="claim" data-v="' + r.id + '|' + id + '" style="--pc:' + memberColor(id) + '">' + (seatsP.length > 1 ? 'Claim for ' + esc(NR.members[id].name) : 'Claim') + '</button>').join('');
        else if (isMySeat(cl)) h += '<button data-m="release" data-v="' + r.id + '">Release</button>';
      }
      h += '</div>';
    });
    h += '</div><div class="btns">' + (adm ? '<button class="primary" data-m="start">Start the op</button>' : '<p class="hint" style="margin:0">Waiting for ' + esc(NR.meta.adminName || 'the admin') + ' to start.</p>') +
      '<button data-m="rules">Rules</button><button data-m="leave">Leave room</button>' + (adm ? '<button data-m="close">Close room</button>' : '') + '</div>';
    const keep = focusKey();
    ui.roomSetupOpen = true;
    const H = {
      role: v => Promise.all(mySeatIds().map(id => N().update(RP('members/' + id), { role: v }))).then(() => { if (v === 'spectator') Object.keys(NR.claims).forEach(k => { if (isMySeat(NR.claims[k])) N().set(RP('claims/' + k), 'bot'); }); }),
      seats: () => { ui.roomSetupOpen = false; showSeats(); },
      op: v => { const o = resolveOp(v); N().update(RP('setup'), { op: v, opData: null, opJ: C.ops.includes(o) ? null : JSON.stringify(o) }); },
      diff: v => N().update(RP('setup'), { difficulty: v }),
      kit: v => N().update(RP('setup'), { kit: v === '1' }),
      pick: v => N().set(RP('setup/picks/' + v), picks[v] ? null : true),
      assign: v => { const [sid, u] = v.split('|'); N().set(RP('claims/' + sid), u); },
      claim: v => { const [sid, id] = v.split('|'); N().set(RP('claims/' + sid), id || NR.uid); },
      release: v => N().remove(RP('claims/' + v)),
      start: () => netStart(),
      rules: () => { ui.roomSetupOpen = false; showRules(); },
      qr: () => { ui.roomSetupOpen = false; showRoomLink(); },
      leave: () => { ui.roomSetupOpen = false; leaveRoom(); },
      close: () => confirmClose()
    };
    Object.keys(H).forEach(k => { const f = H[k]; H[k] = v => { touchAct(); return f(v); }; });
    openModal(h, H, 'wide');
    restoreFocus(keep);
  }

  // Keep a remote/keyboard user's place when a screen redraws.
  function focusKey() { const a = document.activeElement; return a && a.dataset && (a.dataset.m ? 'm:' + a.dataset.m + '|' + (a.dataset.v || '') : a.id ? 'id:' + a.id : null); }
  function restoreFocus(k) {
    if (!k) return;
    let el = null;
    if (k.startsWith('id:')) el = $(k.slice(3));
    else { const [m, v] = k.slice(2).split('|'); el = [...$('mbox').querySelectorAll('[data-m="' + m + '"]')].find(e => (e.dataset.v || '') === v); }
    if (el) el.focus({ preventScroll: true });
  }

  async function netStart() {
    const st = NR.setup || {}, op = (st.opJ && JSON.parse(st.opJ)) || resolveOp(st.op || C.ops[0].id), RR = rosterRule(op);
    const ids = ALLCH().map(r => r.id).filter(id => (st.picks || {})[id] || RR.req.includes(id)).filter(id => !RR.ex.has(id));
    if (!ids.length) return toast('Pick at least one scavenger.');
    const gid = DZ_NET.newId(), upd = {};
    ids.forEach(id => { const c = NR.claims[id]; if (!c || (c !== 'bot' && (!NR.members[c] || NR.members[c].role !== 'player'))) upd['claims/' + id] = 'bot'; });
    upd.game = { gid, startJ: JSON.stringify({ op: op.id, opData: C.ops.includes(op) ? null : op, players: [{ name: 'Squad' }], picks: ids.map(id => ({ id, owner: 0 })), difficulty: st.difficulty || 'standard', kit: st.kit !== false, seed: (Math.random() * 4294967295) >>> 0 }) };
    upd.logs = null;
    upd['meta/status'] = 'playing'; upd['meta/opName'] = op.name.replace(/^Op \d+ \u2014 /, ''); upd['meta/paused'] = false;
    await N().update(RP(''), upd);
  }

  /* --- the game itself --- */
  function startNetGame(g) {
    stopLog();
    NR.gid = g.gid; NR.next = 0; NR.hi = 0; NR.buf = new Map(); NR.bsteps = {}; NR.botPending = false; ui.pending = false;
    const st = g.startJ ? JSON.parse(g.startJ) : Object.assign({}, g.start);
    if (st.opData) st.opData = JSON.parse(JSON.stringify(st.opData));
    S = D.newGame(st);
    undo = []; ui.preview = false; ui.sel = null; ui.mode = null; ui.slot = null; ui.rollId = null; ui.botWhy = '';
    ui.roomSetupOpen = false; closeModal();
    // catch up on everything already played (fast, no animation), then follow along live
    N().get(RP('logs/' + g.gid)).then(L => {
      if (!NR || NR.gid !== g.gid) return;
      const keys = Object.keys(L || {}).sort();
      keys.forEach(k => { const n = +k.slice(1); if (n === NR.next) { applyEntry(L[k]); NR.next++; while (S.phase === 'hollows') D.hollowStep(S); } });
      NR.hi = NR.next;
      S.fx = []; ui.rollId = S.lastRoll && S.lastRoll.id;
      NR.logOff = N().onChildAdded(RP('logs/' + g.gid), DZ_NET.logKey(NR.next), onEntry);
      render();
      if (NR.next === 0 && netRole() === 'player') showBrief(() => flow()); else flow();
    });
  }
  function stopLog() { if (NR && NR.logOff) { NR.logOff(); NR.logOff = null; } }
  function onEntry(key, e) {
    if (!NR || !e) return;
    const n = +key.slice(1);
    NR.hi = Math.max(NR.hi, n + 1);
    if (n < NR.next) return;
    NR.buf.set(n, e);
    if (!ui.busy) flowNet();
  }
  // Apply one shared entry. Every device does exactly this, in the same order, so they all end up in the same state.
  function applyEntry(e) {
    if (e.aj) { try { e = Object.assign({}, e, { a: JSON.parse(e.aj) }); } catch (x) { return; } }
    const mine = e.by === NR.uid;
    hideCombat();
    if (mine) { ui.pending = false; if (e.k === 'bot') NR.botPending = false; }
    if (e.k === 'bot') NR.lastBot = NOW();
    if (e.k === 'undo') {
      const top = undo[undo.length - 1];
      if (top && top.by === e.by) { S = JSON.parse(undo.pop().st); hideCombat(); ui.rollId = S.lastRoll && S.lastRoll.id; }
      return;
    }
    const before = JSON.stringify(S);
    let err;
    if (e.k === 'bot') {
      const L0 = S.log.length;
      err = DZ_BOT.step(S, { action: e.a, choice: !!e.choice, sid: e.sid });
      if (!err && e.why) { S.log.splice(L0, 0, { r: S.round, m: '\u25B8 ' + e.why, k: 'bot' }); ui.botWhy = e.why; }
    } else err = D.apply(S, e.a);
    if (err) return;   // refused here means refused everywhere: the state didn't change
    recordUndo(e.k === 'bot' && e.choice ? null : e.a, before, 0, e.by);
    if (mine && e.k !== 'bot') { hideCombat(); if (e.a.type !== 'swap') ui.slot = null; ui.mode = null; }
  }
  function flowNet() {
    if (!S || !NR || !NR.gid) return;
    clearTimeout(ui.botT);
    if (ui.busy) return;
    let any = false;
    while (NR.buf.has(NR.next) && !ui.busy) {
      const e = NR.buf.get(NR.next); NR.buf.delete(NR.next); NR.next++;
      applyEntry(e); any = true;
      if (S.phase !== 'players') break;
    }
    if (any) {
      render(); fx();
      if (S.lastRoll && S.lastRoll.id && S.lastRoll.id !== ui.rollId) { ui.rollId = S.lastRoll.id; showCombat(S.lastRoll); }
    }
    if (S.phase === 'won' || S.phase === 'lost') { render(); return showOverNet(); }
    if (S.phase === 'hollows') return runHollows();
    if (S.queue.length) {
      const q = S.queue[0], sc = D.getScav(S, q.sid);
      if (sc && isMine(sc)) { if (!$('modal').classList.contains('show') || ui.choiceOpen !== JSON.stringify(q)) { ui.choiceOpen = JSON.stringify(q); showChoice(); } }
    } else ui.choiceOpen = null;
    autoSelect(); render(); netBotSchedule();
    banner(NR.meta && NR.meta.paused ? 'Paused by the admin' : null);
  }

  // A move from this device: check it against our copy, then put it in the shared list (it comes back to us like everyone else's).
  function netAct(a) {
    if (ui.busy || !S || ui.preview) return false;
    if (netRole() !== 'player') { toast('Spectators can\u2019t act.'); return false; }
    if (NR.meta && NR.meta.paused) { toast('The admin paused the game.'); return false; }
    if (ui.pending) return false;
    const sc = a.sid != null ? D.getScav(S, a.sid) : (S.queue[0] && D.getScav(S, S.queue[0].sid));
    if (sc && !isMine(sc)) { toast(sc.name + ' is played by ' + ownerName(sc) + '.'); return false; }
    const t = JSON.parse(JSON.stringify(S)), err = D.apply(t, a);
    if (err) { toast(err); return false; }
    ui.pending = true; clearTimeout(ui.pendT); ui.pendT = setTimeout(() => { ui.pending = false; }, 6000);
    netPost({ k: 'act', a, by: NR.uid });
    return true;
  }
  function netUndo() {
    const top = undo[undo.length - 1];
    if (!top || top.by !== NR.uid || ui.busy) return toast('Nothing of yours to undo.');
    netPost({ k: 'undo', by: NR.uid });
  }
  // Claim the next free slot in the list. If someone else got there first, try the one after.
  async function netPost(e) {
    const gid = NR.gid;
    const rec = { k: e.k, by: e.by, t: NOW() };
    if (e.a) rec.aj = JSON.stringify(e.a);
    if (e.k === 'bot') { rec.choice = !!e.choice; if (e.sid != null) rec.sid = e.sid; if (e.why) rec.why = String(e.why); }
    try {
      for (let n = Math.max(NR.hi, NR.next), tries = 0; tries < 40; n++, tries++) {
        if (!NR || NR.gid !== gid) return;
        const ok = await N().transaction(RP('logs/' + gid + '/' + DZ_NET.logKey(n)), cur => (cur == null ? rec : undefined));
        if (ok) { touchAct(); return; }
      }
      throw new Error('the list was busy');
    } catch (err) {
      console.error('Dead Zone: move not sent', err, e);
      if (NR) { ui.pending = false; NR.botPending = false; }
      toast('Couldn\u2019t send that move (' + (err && err.message || err) + ').');
    }
  }

  // One device plays the bots' scavengers and everyone else sees the moves arrive. That's the admin while their screen is on;
  // browsers slow or freeze hidden tabs, so if the admin's screen sleeps, the longest-present awake device takes over.
  function botDriver() {
    const M = NR.members || {}, awake = u => M[u] && M[u].online && M[u].vis !== false;
    if (NR.meta && awake(NR.meta.admin)) return NR.meta.admin;
    const e = Object.entries(M).filter(([u]) => awake(u) && isDevice(u)).sort((a, b) => (a[1].t || 0) - (b[1].t || 0))[0];
    return e ? e[0] : NR.meta && NR.meta.admin;
  }
  const isDriver = () => !!(NR && NR.meta && botDriver() === NR.uid && !document.hidden);
  window.DZ_NETDIAG = () => NR && JSON.stringify({ gid: NR.gid, next: NR.next, hi: NR.hi, buf: [...NR.buf.keys()], busy: ui.busy, botT: !!ui.botT, pending: NR.botPending, paused: ui.botPaused, mpaused: NR.meta && NR.meta.paused, driver: botDriver(), me: NR.uid, hidden: document.hidden, phase: S && S.phase, q: S && S.queue.length });
  function netBotSchedule() {
    clearTimeout(ui.botT); ui.botT = null;
    if (!NR || !NR.gid || !isDriver() || ui.botPaused || NR.botPending || ui.busy || (NR.meta && NR.meta.paused)) return;
    if (S.phase !== 'players' || NR.buf.size) return;
    const q = S.queue[0];
    if (q ? claimOf(D.getScav(S, q.sid) || {}) !== 'bot' : !S.scav.some(x => claimOf(x) === 'bot' && D.canControl(S, x))) return;
    ui.botT = setTimeout(netBotTick, BOT_SPEED[ui.botSpeed || 'normal']);
  }
  function netBotTick() {
    ui.botT = null;
    if (!NR || !NR.gid || !isDriver() || ui.busy || NR.botPending || S.phase !== 'players' || NR.buf.size) return;
    const t = JSON.parse(JSON.stringify(S));
    t.scav.forEach(x => { if (!x.acted || x.done) NR.bsteps[x.id] = 0; x.botSteps = NR.bsteps[x.id] || 0; });   // count starts fresh each activation
    const mv = DZ_BOT.next(t, x => claimOf(x) === 'bot');
    t.scav.forEach(x => { NR.bsteps[x.id] = x.botSteps || 0; });
    if (!mv || mv.hollows) return;
    if (mv.choice && claimOf(D.getScav(S, mv.sid) || {}) !== 'bot') return;
    const sc = D.getScav(S, mv.sid);
    NR.botPending = NOW();
    netPost({ k: 'bot', a: mv.action, choice: !!mv.choice, sid: mv.sid, why: mv.choice ? mv.why : (sc ? sc.name + ' ' : '') + mv.why, by: NR.uid });
  }

  function showOverNet() {
    if (ui.overShown === NR.gid) return;
    ui.overShown = NR.gid;
    const won = S.phase === 'won', g = won && S.grade && C.grades.find(x => x.id === S.grade), adm = netIsAdmin();
    openModal((g ? '<div class="grade">' + g.id + '</div>' : '') + '<h2 style="color:' + (won ? '#b6e39a' : 'var(--blood)') + '">' + (won ? 'Op complete' + (g ? ' \u2014 ' + esc(g.label) : '') : 'Op failed') + '</h2><p>' + esc(S.result) + '</p>' +
      '<p>' + S.round + ' round' + (S.round === 1 ? '' : 's') + ' \u00b7 ' + (S.kills || 0) + ' Hollow put down \u00b7 ' + S.crates.filter(c => c.taken).length + '/' + S.cratesNeeded + ' crates</p>' +
      '<div class="btns">' + (adm ? '<button class="primary" data-m="again">Play again, same squad</button><button data-m="setup">New setup</button>' : '<p class="hint" style="margin:0">The admin picks what\u2019s next.</p>') + '<button data-m="close">Look at the board</button></div>',
      { again: () => netStart(), setup: () => N().update(RP(''), { 'meta/status': 'setup', game: null, logs: null }), close: closeModal });
  }

  /* --- players on this device (pass and play inside a room) --- */
  function showSeats() {
    const seats = seatsStored(), inRoom = !!(NR && NR.meta);
    openModal('<h2>Players on this device</h2><p>Sharing this screen? Add everyone who plays on it. Each gets their own name and colour and can be given scavengers; this device can act for all of them, so pass it to whoever\u2019s scavenger is up.</p>' +
      '<div class="mlist"><div class="mrow"><span class="mem" style="--pc:' + (inRoom ? memberColor(NR.uid) : PCOL[0]) + '">' + esc(myName()) + '<small>this device</small></span></div>' +
      seats.map(s => '<div class="mrow"><span class="mem" style="--pc:' + (inRoom && NR.members[NR.uid + '_' + s.k] ? memberColor(NR.uid + '_' + s.k) : '#9aa3ad') + '">' + esc(s.name) + '<small>on this device</small></span><button data-m="del" data-v="' + s.k + '">Remove</button></div>').join('') + '</div>' +
      (seats.length < 5 ? '<div class="newroom" style="margin-top:10px"><input id="seatIn" maxlength="20" placeholder="Another player\u2019s name" aria-label="Another player\u2019s name"><button class="primary" data-m="add">Add player</button></div>' : '') +
      '<div class="btns"><button data-m="done">Done</button></div>', {
      add: async () => {
        const v = ($('seatIn').value || '').trim().slice(0, 20); if (!v) return toast('Type a name.');
        const k = seats.reduce((m, s) => Math.max(m, s.k), 0) + 1; seats.push({ k, name: v }); seatsSave(seats);
        if (inRoom) {
          const used = new Set(Object.values(NR.members).map(m => m.c)); let c = 0; while (used.has(c) && c < 24) c++;
          const id = NR.uid + '_' + k;
          await N().set(RP('members/' + id), { name: v, role: NR.meta.status === 'playing' ? 'spectator' : (netRole() === 'player' ? 'player' : 'spectator'), c, online: true, t: NOW(), dev: NR.uid });
          N().onDisconnect(RP('members/' + id + '/online'), false);
          if (NR.meta.status === 'playing') toast(v + ' joins as a spectator; the admin can bring them in.');
        }
        showSeats();
      },
      del: async k => {
        const s = seats.find(x => String(x.k) === String(k)); if (!s) return;
        seatsSave(seats.filter(x => x !== s));
        if (inRoom) {
          const id = NR.uid + '_' + s.k;
          Object.keys(NR.claims).forEach(c => { if (NR.claims[c] === id) N().set(RP('claims/' + c), 'bot'); });
          N().cancelDisconnect(RP('members/' + id + '/online')); await N().remove(RP('members/' + id));
        }
        showSeats();
      },
      done: () => { closeModal(); if (inRoom) netChanged(); else showLobby(); }
    });
    const i = $('seatIn'); if (i) i.addEventListener('keydown', e => { if (e.key === 'Enter') ui.handlers.add(); });
  }

  /* --- room menu (top bar) --- */
  function toggleRoomMenu() {
    const m = $('roomMenu');
    if (!m.hidden) { m.hidden = true; ui.roomMenu = false; return; }
    const adm = netIsAdmin(), role = netRole(), playing = NR.meta && NR.meta.status === 'playing', tv = document.body.classList.contains('tv');
    const items = [];
    if (adm && playing) items.push(['pause', NR.meta.paused ? 'Resume the game' : 'Pause the game'], ['restart', 'Restart this op'], ['setup', 'New setup']);
    items.push(['members', adm ? 'Players & roles\u2026' : 'Who\u2019s here\u2026']);
    if (!playing) items.push(['roomsetup', 'Room setup']);
    items.push(['seats', 'Players on this device\u2026']);
    if (role === 'player') items.push(['spect', 'Switch to spectator']);
    else if (!playing) items.push(['play', 'Join as a player']);
    items.push(['tv', 'TV layout' + (tv ? ' (on)' : '') + '\u2026'], ['link', 'Room link & QR code'], ['resync', 'Resync the board']);
    if (adm) items.push(['pw', NR.meta.pw ? 'Change password' : 'Set a password'], ['close', 'Close room']);
    items.push(['leave', 'Leave room']);
    m.innerHTML = '<div class="rmh">' + esc(NR.meta ? NR.meta.name : '') + (adm ? ' \u00b7 admin' : '') + '</div>' + items.map(([k, t]) => '<button data-rm="' + k + '">' + esc(t) + '</button>').join('');
    m.hidden = false; ui.roomMenu = true;
    const f = m.querySelector('button'); if (f) f.focus();
  }
  function onRoomMenu(k) {
    $('roomMenu').hidden = true; ui.roomMenu = false;
    const db = N();
    if (k === 'pause') db.update(RP('meta'), { paused: !NR.meta.paused });
    else if (k === 'restart') confirmBox('Restart this op?', 'Everyone starts over with the same squad.', () => netStart());
    else if (k === 'setup') confirmBox('Back to setup?', 'This ends the current game for everyone.', () => db.update(RP(''), { 'meta/status': 'setup', game: null, logs: null }));
    else if (k === 'members') showMembers();
    else if (k === 'roomsetup') showRoomSetup();
    else if (k === 'spect') { mySeatIds().forEach(id => db.update(RP('members/' + id), { role: 'spectator' })); Object.keys(NR.claims).forEach(c => { if (isMySeat(NR.claims[c])) db.set(RP('claims/' + c), 'bot'); }); }
    else if (k === 'play') mySeatIds().forEach(id => db.update(RP('members/' + id), { role: 'player' }));
    else if (k === 'seats') showSeats();
    else if (k === 'tv') showTvSettings();
    else if (k === 'link') showRoomLink();
    else if (k === 'resync') { if (NR.game) startNetGame(NR.game); }
    else if (k === 'pw') showPassword();
    else if (k === 'close') confirmClose();
    else if (k === 'leave') leaveRoom();
  }
  function confirmBox(title, text, yes) {
    openModal('<h2>' + esc(title) + '</h2><p>' + esc(text) + '</p><div class="btns"><button class="primary" data-m="yes">Yes</button><button data-m="no">Cancel</button></div>', { yes: () => { closeModal(); yes(); }, no: () => { closeModal(); netChanged(); } });
  }
  function confirmClose() {
    confirmBox('Close the room?', 'Everyone is sent back to the title screen and the room is deleted.', async () => {
      const rid = NR.rid; await N().remove('lobby/' + rid); await N().remove('rooms/' + rid);
    });
  }
  function showPassword() {
    openModal('<h2>Room password</h2><p>Leave it empty for no password. People already in the room stay in.</p><input id="pwNew" maxlength="28" aria-label="New password"><div class="btns"><button class="primary" data-m="ok">Save</button><button data-m="no">Cancel</button></div>',
      { ok: () => { const v = ($('pwNew').value || '').trim(); N().update(RP('meta'), { pw: v ? DZ_NET.hashPw(v, NR.rid) : '' }); N().update('lobby/' + NR.rid, { lock: !!v }); closeModal(); toast(v ? 'Password set.' : 'Password removed.'); }, no: closeModal });
  }
  function showRoomLink() {
    const link = location.href.split('#')[0] + '#room=' + NR.rid;
    openModal('<h2>Join ' + esc(NR.meta.name) + '</h2><p>Scan with a phone, or open this link:</p><div id="qrBox" class="qr"></div><p><code class="lnk">' + esc(link) + '</code></p>' +
      (DZ_NET.kind === 'local' ? '<p class="warn">Local test mode: the link only works in other tabs of this browser.</p>' : '') +
      '<div class="btns"><button class="primary" data-m="copy">Copy link</button><button data-m="no">Close</button></div>',
      { copy: () => { try { navigator.clipboard.writeText(link); toast('Link copied.'); } catch (e) { toast(link); } }, no: () => { closeModal(); netChanged(); } });
    const draw = () => { const el = $('qrBox'); if (el && window.QRCode) { el.innerHTML = ''; new QRCode(el, { text: link, width: 220, height: 220, colorDark: '#111', colorLight: '#fff' }); } };
    if (window.QRCode) draw();
    else { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; s.onload = draw; s.onerror = () => { const el = $('qrBox'); if (el) el.textContent = '(QR code unavailable offline)'; }; document.head.appendChild(s); }
  }

  // People in the room. The admin can move people between player and spectator, hand over scavengers, pass admin on, or remove someone.
  function showMembers() {
    ui.roomModal = 'members';
    const adm = netIsAdmin(), M = NR.members, playing = NR.meta.status === 'playing';
    const rows = Object.entries(M).sort((a, b) => (a[1].t || 0) - (b[1].t || 0)).map(([u, m]) => {
      const host = !isDevice(u) && M[u.split('_')[0]];
      let r = '<div class="mrow" style="--pc:' + memberColor(u) + '"><span class="mem' + (m.online ? '' : ' off') + '">' + esc(m.name) + (u === NR.meta.admin ? ' \u2605' : '') + (isMySeat(u) ? ' (this device)' : '') + '<small>' + (m.role === 'player' ? 'player' : 'spectator') + (host ? ' \u00b7 on ' + esc(host.name) + '\u2019s device' : '') + (m.online ? '' : ' \u00b7 away') + '</small></span>';
      if (adm) {
        r += '<button data-m="mrole" data-v="' + u + '">' + (m.role === 'player' ? 'Make spectator' : 'Make player') + '</button>';
        if (u !== NR.uid) r += (isDevice(u) ? '<button data-m="madmin" data-v="' + u + '">Make admin</button>' : '') + '<button data-m="kick" data-v="' + u + '">Remove</button>';
      }
      return r + '</div>';
    }).join('');
    let sq = '';
    if (playing && S && !ui.preview) {
      const players = Object.entries(M).filter(([, m]) => m.role === 'player');
      sq = '<h3>Scavengers</h3><div class="sq">' + S.scav.filter(x => !x.dead && !x.escaped).map(x => {
        const cl = claimOf(x);
        return '<div class="sqr on" style="--pc:' + colorOf(x) + '"><span class="av">' + DZ_ART.portrait(x) + '</span><span><b>' + esc(x.name) + '</b><small>' + esc(ownerName(x)) + '</small></span>' +
          (adm ? '<span class="assign">' + players.map(([u, m]) => '<button data-m="give" data-v="' + x.id + '|' + u + '" class="' + (cl === u ? 'on' : '') + '" style="--pc:' + memberColor(u) + '">' + esc(m.name) + '</button>').join('') +
            '<button data-m="give" data-v="' + x.id + '|bot" class="' + (cl === 'bot' ? 'on' : '') + '">Bot</button></span>' : '') + '</div>';
      }).join('') + '</div>';
    }
    const keep = focusKey();
    openModal('<h2>' + (adm ? 'Players & roles' : 'Who\u2019s here') + '</h2><div class="mlist">' + rows + '</div>' + sq + '<div class="btns"><button class="primary" data-m="no">Done</button></div>', {
      mrole: u => { const m = M[u]; const to = m.role === 'player' ? 'spectator' : 'player'; N().update(RP('members/' + u), { role: to }); if (to === 'spectator') Object.keys(NR.claims).forEach(k => { if (NR.claims[k] === u) N().set(RP('claims/' + k), 'bot'); }); },
      madmin: u => confirmBox('Make ' + M[u].name + ' the admin?', 'They get this menu; you become a regular member.', () => N().update(RP('meta'), { admin: u, adminName: M[u].name })),
      kick: u => confirmBox('Remove ' + M[u].name + '?', isDevice(u) ? 'Their device and everyone playing on it leave; their scavengers go to bots. They can\u2019t rejoin this room.' : 'Their scavengers go to bots.', () => {
        const gone = isDevice(u) ? Object.keys(M).filter(id => id === u || id.startsWith(u + '_')) : [u];
        const up = isDevice(u) ? { ['banned/' + u]: true } : {};
        gone.forEach(id => { up['members/' + id] = null; });
        Object.keys(NR.claims).forEach(k => { if (gone.includes(NR.claims[k])) up['claims/' + k] = 'bot'; });
        N().update(RP(''), up);
      }),
      give: v => { const [sid, u] = v.split('|'); N().set(RP('claims/' + sid), u); },
      no: () => { closeModal(); netChanged(); }
    }, 'wide');
    ui.roomModal = 'members';
    restoreFocus(keep);
  }

  /* --- TV layout: squad down one side, objectives down the other, each part optional --- */
  const TV_DEF = { squad: true, card: true, obj: true, log: false, turn: true, follow: true };
  function tvOpts() { if (!ui.tvo) { let o = null; try { o = JSON.parse(localStorage.getItem('deadzone.tv') || 'null'); } catch (e) {} ui.tvo = Object.assign({}, TV_DEF, o || {}); } return ui.tvo; }
  function tvSave() { try { localStorage.setItem('deadzone.tv', JSON.stringify(ui.tvo)); } catch (e) {} tvClasses(); sizeBoard(); render(); }
  function tvClasses() { const o = tvOpts(), b = document.body.classList; ['squad', 'obj', 'log', 'turn'].forEach(k => b.toggle('tv-no' + k, !o[k])); b.toggle('tv-noright', !o.obj && !o.log); }
  // Spectators "follow the action": the squad card and the board show whoever acted last, unless you pinned someone.
  function tvFollow() {
    if (!S || ui.preview || !NR || netRole() === 'player' || !tvOpts().follow || ui.tvPinned) return;
    const a = S.active != null && D.getScav(S, S.active);
    if (a && !a.dead && !a.escaped) ui.sel = a.id;
  }
  function canDo(sc) {
    if (S.phase !== 'players' || sc.done || sc.dead || sc.escaped) return [];
    const o = D.options(S, sc); if (!o) return [];
    const L = [];
    if (o.moves.length) L.push('Move \u00b7 ' + o.moves.length + ' zone' + (o.moves.length === 1 ? '' : 's'));
    if (o.melee.length) L.push('Melee');
    if (o.ranged.length) L.push('Shoot');
    if (o.doors.length) L.push('Open a door');
    if (o.scavenge) L.push('Search');
    if (o.crate) L.push('Grab the crate');
    if (o.objective) L.push(o.objective.label || 'Objective');
    if ((o.heal || []).length || (o.bandage || []).length || (o.medkit || []).length) L.push('Heal');
    if ((o.give || []).length) L.push('Trade');
    if (o.escape) L.push('Escape');
    if (o.racket && L.length < 7) L.push('Make racket');
    return L;
  }
  function renderTV() {
    if (!document.body.classList.contains('tv') || !S) return;
    const o = tvOpts(), spect = NR && netRole() !== 'player';
    let h = '';
    if (o.squad) {
      h += '<div class="box tvsq"><div class="tvh"><h2>Squad</h2>' + (spect && o.card ? (ui.tvPinned ? '<button data-tv="follow" title="Show whoever acts">Follow action</button>' : '<small>following the action</small>') : '') + '</div>';
      S.scav.forEach(x => {
        const t = tierInfo(x.xp), max = D.maxActions(x), left = Math.max(0, max - x.used), open = o.card && x.id === ui.sel && !ui.preview;
        const st = x.dead ? 'dead' : x.escaped ? 'escaped' : S.phase !== 'players' || ui.preview ? '' : x.done ? 'done' : x.acted ? 'acting' : 'ready';
        h += '<button class="tvsc ' + scState(x) + (open ? ' open' : '') + (x.dead || x.escaped ? ' gone' : '') + '" data-sid="' + x.id + '" style="--pc:' + colorOf(x) + '">' +
          '<span class="tvp">' + DZ_ART.portrait(x) + '</span><span class="tvn"><b>' + esc(x.name) + '</b><small>' + esc(NR ? ownerName(x) : S.players[x.owner].name) + (st ? ' \u00b7 ' + st : '') + '</small>' +
          '<span class="tvstat"><span class="hp">' + Array.from({ length: C.heat.maxHp }, (_, i) => '<i class="pip' + (i < x.hp ? '' : ' x') + '"></i>').join('') + '</span>' +
          '<span class="heatchip" style="background:' + t.color + '">' + t.id + '</span><span class="xp">' + x.xp + ' heat</span>' +
          (x.dead || x.escaped ? '' : '<span class="aps">' + Array.from({ length: max }, (_, i) => '<i class="ap' + (i < left ? '' : ' x') + '"></i>').join('') + '</span>') + '</span></span></button>';
        if (open) {
          const inv = D.inventory(x), hands = [0, 1].map(i => x.hands[i] ? C.gear[x.hands[i]].name : 'empty'), pack = inv.slice(2).filter(Boolean).map(g => C.gear[g].name);
          const cd = canDo(x);
          h += '<div class="tvcard" style="--pc:' + colorOf(x) + '"><div><span class="lab">Hands</span> ' + esc(hands.join(' \u00b7 ')) + '</div>' +
            '<div><span class="lab">Pack</span> ' + esc(pack.length ? pack.join(' \u00b7 ') : 'empty') + '</div>' +
            (cd.length ? '<div class="cando">' + cd.map(c => '<span>' + esc(c) + '</span>').join('') + '</div>' : '') + '</div>';
        }
      });
      h += '</div>';
    }
    $('tvLeft').innerHTML = h;
    let r = '';
    if (o.obj) r += '<div class="box tvobj">' + $('obj').innerHTML + '</div>';
    if (o.log) r += '<div class="box tvlog"><h2>Recent</h2>' + S.log.slice(-7).map(l => '<p class="' + l.k + '">' + esc(l.m) + '</p>').join('') + '</div>';
    $('tvRight').innerHTML = r;
  }
  function showTvSettings() {
    const o = tvOpts(), on = document.body.classList.contains('tv');
    const row = (k, label, sub) => '<button data-m="tog" data-v="' + k + '" class="tvopt' + (o[k] ? ' on' : '') + '" aria-pressed="' + !!o[k] + '"><b>' + (o[k] ? '\u2713 ' : '') + esc(label) + '</b><small>' + esc(sub) + '</small></button>';
    openModal('<h2>TV layout</h2><p>For the screen everyone watches. These settings are saved on this device only.</p>' +
      '<div class="players"><button data-m="use" data-v="1" class="' + (on ? 'on' : '') + '">TV layout on</button><button data-m="use" data-v="0" class="' + (!on ? 'on' : '') + '">Off (normal layout)</button></div>' +
      '<h3>Show</h3><div class="tvopts">' + row('squad', 'Squad', 'Everyone\u2019s health, heat and actions, down the left side') + row('card', 'Character details', 'Hands, pack and what they can do, for one scavenger at a time') +
      row('follow', 'Follow the action', 'Details and move zones jump to whoever acts. Pick someone to pin them.') + row('obj', 'Objectives', 'Down the right side') + row('log', 'Recent events', 'The last few log lines, under the objectives') + row('turn', 'Turn line', 'Under the board') + '</div>' +
      '<div class="players" style="margin-top:10px"><button data-m="preset" data-v="board">Board only</button><button data-m="preset" data-v="all">Everything</button><button data-m="preset" data-v="default">Default</button></div>' +
      '<div class="btns"><button class="primary" data-m="done">Done</button></div>', {
      tog: k => { o[k] = !o[k]; if (k === 'follow' && o.follow) ui.tvPinned = false; tvSave(); showTvSettings(); },
      use: v => { document.body.classList.toggle('tv', v === '1'); tvClasses(); sizeBoard(); render(); showTvSettings(); },
      preset: v => { Object.assign(o, v === 'board' ? { squad: false, card: false, obj: false, log: false, turn: false } : v === 'all' ? { squad: true, card: true, obj: true, log: true, turn: true, follow: true } : TV_DEF); ui.tvPinned = false; tvSave(); showTvSettings(); },
      done: () => { closeModal(); netChanged(); }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (!NR) return;
    N().update(RP('members/' + NR.uid), { vis: !document.hidden }).catch(() => {});
    if (!document.hidden && NR.gid) { if (NR.game && NR.buf.size) flowNet(); else netBotSchedule(); }
  });

  /* --- TV remotes and keyboards: arrow keys move between buttons, Enter presses --- */
  document.addEventListener('keydown', e => {
    if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return;
    const a = document.activeElement;
    if (a && (a.matches('input[type=text],input:not([type]),input[type=password],textarea,select') || a.isContentEditable)) return;
    const scope = $('modal').classList.contains('show') ? $('mbox') : !$('roomMenu').hidden ? $('roomMenu') : document;
    const cands = [...scope.querySelectorAll('button:not([disabled]),a[href],input,select,[tabindex="0"]')].filter(el => el.offsetParent !== null);
    if (!cands.length) return;
    e.preventDefault();
    if (!a || a === document.body || !scope.contains(a)) { cands[0].focus(); return; }
    const r = a.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const dir = e.key.slice(5);
    let best = null, bd = Infinity;
    cands.forEach(el => {
      if (el === a) return;
      const q = el.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2, dx = x - cx, dy = y - cy;
      const ok = dir === 'Right' ? dx > 4 : dir === 'Left' ? dx < -4 : dir === 'Down' ? dy > 4 : dy < -4;
      if (!ok) return;
      const main = dir === 'Left' || dir === 'Right' ? Math.abs(dx) : Math.abs(dy), side = dir === 'Left' || dir === 'Right' ? Math.abs(dy) : Math.abs(dx);
      const d = main + side * 2.5;
      if (d < bd) { bd = d; best = el; }
    });
    if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
  });

  /* ---------- boot ---------- */
  function start(data) {
    $('artDefs').innerHTML = DZ_ART.defs();   // shared patterns/gradients, defined once for every board
    if (data && data.cfg) ui.cfg = data.cfg;
    if (data && data.draft) ui.draftOp = data.draft;
    if (data && data.ed && window.DZ_EDITOR) DZ_EDITOR.restore(data.ed);
    if (location.hash === '#editor') {
      if (data && data.s) { S = data.s; undo = data.undo || []; ui.preview = false; ui.handoff = handoffKey(); }
      else { S = previewGame(resolveOp(ui.cfg.op)); ui.preview = true; }
      render(); route(); return;
    }
    if (data && data.s) { S = data.s; ui.rollId = S.lastRoll && S.lastRoll.id; undo = data.undo || []; ui.preview = false; ui.handoff = handoffKey(); render(); flow(); return; }
    S = previewGame(resolveOp(ui.cfg.op));
    ui.preview = true;
    render();
    const m = /^#room=([\w-]+)/.exec(location.hash);
    if (m) showMulti(m[1]); else showTitle();
  }
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
