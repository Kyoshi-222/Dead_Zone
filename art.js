/* Dead Zone — board art v0.7.0
   Draws the map as SVG strings from game state. No rules here, no DOM writes.
   Each cell is 100 units. Decoration is seeded by cell index so it never flickers. */
(function (g) {
  'use strict';
  const U = 100;
  const DIRS = { N: [-1, 0], E: [0, 1], S: [1, 0], W: [0, -1] };
  const ANG = { N: 0, E: 90, S: 180, W: 270 };
  const hsh = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7 + 17.3) * 43758.5453; return x - Math.floor(x); };
  const f = n => Math.round(n * 10) / 10;

  function specks(size, n, cols, seed, rmax) {
    let o = '';
    for (let i = 0; i < n; i++) {
      o += '<circle cx="' + f(hsh(seed + i, 1) * size) + '" cy="' + f(hsh(seed + i, 2) * size) + '" r="' + f(0.6 + hsh(seed + i, 3) * (rmax || 1.6)) + '" fill="' + cols[i % cols.length] + '"/>';
    }
    return o;
  }

  /* ---------- shared defs (patterns, gradients) ---------- */
  function defs() {
    return '<defs>' +
      '<pattern id="pAsph" width="64" height="64" patternUnits="userSpaceOnUse"><rect width="64" height="64" fill="#36332f"/>' + specks(64, 40, ['#413d38', '#2c2a27', '#46423c', '#302e2b'], 3) + '</pattern>' +
      '<pattern id="pWalk" width="25" height="25" patternUnits="userSpaceOnUse"><rect width="25" height="25" fill="#5f5a52"/><path d="M0 .5H25M.5 0V25" stroke="#4b4740" stroke-width="1.2"/>' + specks(25, 6, ['#6a655c', '#545049'], 9, 0.8) + '</pattern>' +
      '<pattern id="pGravel" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="22" height="22" fill="#2f2c29"/>' + specks(22, 16, ['#3d3935', '#252321', '#45403a'], 21, 1.1) + '</pattern>' +
      '<pattern id="pChecker" width="25" height="25" patternUnits="userSpaceOnUse"><rect width="25" height="25" fill="#3e3934"/><rect width="12.5" height="12.5" fill="#6a6158"/><rect x="12.5" y="12.5" width="12.5" height="12.5" fill="#6a6158"/></pattern>' +
      '<pattern id="pLino" width="33.4" height="33.4" patternUnits="userSpaceOnUse"><rect width="34" height="34" fill="#5f6862"/><path d="M0 .5H34M.5 0V34" stroke="#4e5651" stroke-width="1.2"/>' + specks(33, 5, ['#6b746e'], 31, 1) + '</pattern>' +
      '<pattern id="pTile" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#4c5d63"/><path d="M0 .5H20M.5 0V20" stroke="#3d4b50" stroke-width="1"/></pattern>' +
      '<pattern id="pPlank" width="100" height="32" patternUnits="userSpaceOnUse"><rect width="100" height="32" fill="#5d4532"/><path d="M0 .5H100M0 16.5H100M32 0V16M78 0V16M14 16V32M58 16V32" stroke="#3f2e21" stroke-width="1.4"/><path d="M5 8H26M40 24H52M84 8H96" stroke="#6b513c" stroke-width="1"/></pattern>' +
      '<pattern id="pConc" width="50" height="50" patternUnits="userSpaceOnUse"><rect width="50" height="50" fill="#4b4945"/><path d="M0 .5H50M.5 0V50" stroke="#3e3c39" stroke-width="1.4"/>' + specks(50, 10, ['#55524d', '#424039'], 41, 1.2) + '</pattern>' +
      '<pattern id="pCarpet" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#3c4251"/><circle cx="2" cy="2" r="1" fill="#464d5e"/><circle cx="6" cy="6" r="1" fill="#353a48"/></pattern>' +
      '<radialGradient id="gRed"><stop offset="0" stop-color="#ff3b2a" stop-opacity=".6"/><stop offset="1" stop-color="#ff3b2a" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gGold"><stop offset="0" stop-color="#f2c14e" stop-opacity=".45"/><stop offset="1" stop-color="#f2c14e" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gHole"><stop offset="0" stop-color="#000"/><stop offset=".7" stop-color="#120505"/><stop offset="1" stop-color="#2a0c08"/></radialGradient>' +
      '<radialGradient id="gLamp"><stop offset="0" stop-color="#000" stop-opacity="1"/><stop offset=".55" stop-color="#000" stop-opacity=".85"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gVig" cx=".5" cy=".5" r=".75"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>' +
      '</defs>';
  }

  /* ---------- helpers on the map ---------- */
  function geo(S) {
    const { w, h, cells } = S.map;
    const rc = i => [Math.floor(i / w), i % w];
    const nb = (i, d) => { const [r, c] = rc(i); const R = r + DIRS[d][0], C = c + DIRS[d][1]; return R < 0 || C < 0 || R >= h || C >= w ? -1 : R * w + C; };
    const isStreet = i => i >= 0 && cells[i].t === 'street';
    const sameB = (a, b) => b >= 0 && cells[a].t === 'room' && cells[b].t === 'room' && cells[a].b === cells[b].b;
    return { w, h, cells, rc, nb, isStreet, sameB };
  }

  /* furniture pieces drawn along the top edge of a 100x100 cell, then rotated to the right wall */
  const PIECES = {
    diner: [
      () => '<rect x="8" y="4" width="84" height="13" rx="5" fill="#8a2c25" stroke="#2a110e" stroke-width="2"/><path d="M14 10H86" stroke="#a5443a" stroke-width="2"/><rect x="20" y="20" width="60" height="13" rx="2" fill="#7b7166" stroke="#2a2420" stroke-width="2"/><circle cx="34" cy="26" r="3" fill="#cfc4b4"/><circle cx="62" cy="27" r="3.5" fill="#cfc4b4"/>',
      () => '<rect x="0" y="3" width="100" height="16" fill="#6e4b33" stroke="#2c1b10" stroke-width="2"/><path d="M0 9H100" stroke="#8a6145" stroke-width="2"/><circle cx="20" cy="30" r="6" fill="#9a2f27" stroke="#2a110e" stroke-width="2"/><circle cx="50" cy="30" r="6" fill="#9a2f27" stroke="#2a110e" stroke-width="2"/><circle cx="80" cy="30" r="6" fill="#9a2f27" stroke="#2a110e" stroke-width="2"/>'
    ],
    pharmacy: [
      () => '<rect x="4" y="3" width="92" height="15" fill="#3b3a38" stroke="#1c1b1a" stroke-width="2"/>' + [0, 1, 2, 3, 4, 5, 6, 7].map(i => '<rect x="' + (8 + i * 11) + '" y="6" width="8" height="9" fill="' + ['#9fc3d4', '#d9a9a4', '#e3d79a', '#a6d4b0'][i % 4] + '"/>').join(''),
      () => '<rect x="10" y="3" width="80" height="18" rx="2" fill="#d8d4cb" stroke="#3a3833" stroke-width="2"/><rect x="18" y="7" width="16" height="10" fill="#3a3f44"/><path d="M60 8h20M60 13h14" stroke="#8a867e" stroke-width="2"/>'
    ],
    laundromat: [
      () => [0, 1, 2].map(i => '<rect x="' + (5 + i * 31) + '" y="3" width="27" height="25" rx="3" fill="#c2c7c9" stroke="#3d4244" stroke-width="2"/><circle cx="' + (18.5 + i * 31) + '" cy="16" r="8" fill="#365563" stroke="#232b2e" stroke-width="2"/><path d="M' + (14 + i * 31) + ' 13q4 -3 8 0" stroke="#8fb4c4" stroke-width="1.5" fill="none"/>').join('')
    ],
    house: [
      () => '<rect x="14" y="3" width="72" height="20" rx="7" fill="#5e4b70" stroke="#241c2d" stroke-width="2"/><path d="M38 6v14M62 6v14" stroke="#4a3b59" stroke-width="2"/><rect x="14" y="3" width="72" height="6" rx="3" fill="#4d3d5c"/>',
      () => '<rect x="8" y="3" width="42" height="40" rx="3" fill="#6c7a93" stroke="#232833" stroke-width="2"/><rect x="12" y="6" width="34" height="10" rx="3" fill="#e2dccf"/><path d="M8 24h42" stroke="#58657c" stroke-width="2"/>',
      () => '<rect x="10" y="3" width="80" height="12" fill="#4d3626" stroke="#22170f" stroke-width="2"/>' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => '<rect x="' + (13 + i * 7.5) + '" y="5" width="5" height="8" fill="' + ['#8a3b2e', '#3f5a74', '#c9a64a', '#557a4a'][i % 4] + '"/>').join('')
    ],
    autoshop: [
      () => '<rect x="6" y="3" width="88" height="15" fill="#5a4b3a" stroke="#221b13" stroke-width="2"/><path d="M16 10h14M40 8l8 6M62 11h18" stroke="#a9aeb2" stroke-width="3" stroke-linecap="round"/><circle cx="20" cy="30" r="8" fill="#1d1d1d" stroke="#444" stroke-width="3"/>'
    ],
    garage: [
      () => '<rect x="6" y="3" width="60" height="14" fill="#5a4b3a" stroke="#221b13" stroke-width="2"/><circle cx="80" cy="14" r="9" fill="#1d1d1d" stroke="#444" stroke-width="3"/><path d="M14 10h12M34 10h10" stroke="#a9aeb2" stroke-width="3" stroke-linecap="round"/>'
    ],
    warehouse: [
      () => '<rect x="4" y="3" width="92" height="18" fill="#3f3832" stroke="#1d1814" stroke-width="2"/>' + [0, 1, 2, 3, 4].map(i => '<rect x="' + (7 + i * 18) + '" y="5" width="15" height="14" fill="#9a7445" stroke="#4a3418" stroke-width="1.5"/>').join('') + '<path d="M0 28H100" stroke="#c9a43a" stroke-width="3" stroke-dasharray="10 8" opacity=".6"/>'
    ],
    office: [
      () => '<rect x="10" y="3" width="54" height="20" fill="#6e5c49" stroke="#2a2219" stroke-width="2"/><rect x="18" y="6" width="16" height="4" fill="#1c1f24"/><rect x="44" y="8" width="12" height="9" fill="#d8d4cb"/><circle cx="37" cy="32" r="7" fill="#2b2f37" stroke="#15171b" stroke-width="2"/>'
    ]
  };
  const CENTER = {
    house: () => '<rect x="28" y="30" width="44" height="40" rx="3" fill="#7a3d33" opacity=".55"/><rect x="33" y="35" width="34" height="30" fill="none" stroke="#c9a46a" stroke-width="2" opacity=".5"/>',
    garage: () => '<g opacity=".7"><rect x="22" y="30" width="56" height="40" rx="12" fill="#5c6e7c" stroke="#1c2226" stroke-width="2.5"/><rect x="30" y="35" width="14" height="30" rx="4" fill="#26323a"/><rect x="58" y="36" width="10" height="28" rx="3" fill="#26323a"/></g>',
    warehouse: () => '<g opacity=".75"><rect x="58" y="58" width="30" height="30" fill="#8e6c40" stroke="#3d2a12" stroke-width="2"/><path d="M58 73h30M73 58v30" stroke="#3d2a12" stroke-width="1.5"/></g>',
    diner: () => '<circle cx="78" cy="78" r="10" fill="#7b7166" stroke="#2a2420" stroke-width="2" opacity=".7"/>',
    office: () => '<rect x="62" y="66" width="26" height="22" fill="#6e5c49" stroke="#2a2219" stroke-width="2" opacity=".6"/>'
  };
  const FLOOR = { diner: 'pChecker', pharmacy: 'pLino', laundromat: 'pTile', house: 'pPlank', autoshop: 'pConc', garage: 'pConc', warehouse: 'pConc', office: 'pCarpet' };

  /* ---------- ground: streets, sidewalks, floors, roofs, furniture, labels ---------- */
  function ground(S) {
    const G = geo(S), { w, h, cells, rc, nb, isStreet, sameB } = G, bs = S.map.buildings;
    let o = '';
    // base fills
    cells.forEach((cell, i) => {
      const [r, c] = rc(i), x = c * U, y = r * U;
      let fill = 'url(#pAsph)';
      if (cell.t === 'room') { const b = bs[cell.b]; fill = b.opened ? 'url(#' + (FLOOR[b.kind] || 'pPlank') + ')' : 'url(#pGravel)'; }
      o += '<rect x="' + x + '" y="' + y + '" width="' + U + '" height="' + U + '" fill="' + fill + '"/>';
    });
    // streets: sidewalks along buildings, decoration
    cells.forEach((cell, i) => {
      if (cell.t !== 'street') return;
      const [r, c] = rc(i), x = c * U, y = r * U;
      for (const d of 'NESW') {
        const n = nb(i, d);
        if (n < 0 || cells[n].t !== 'room') continue;
        const W = 15;
        const R = { N: [x, y, U, W], S: [x, y + U - W, U, W], W: [x, y, W, U], E: [x + U - W, y, W, U] }[d];
        const L = { N: [x, y + W, x + U, y + W], S: [x, y + U - W, x + U, y + U - W], W: [x + W, y, x + W, y + U], E: [x + U - W, y, x + U - W, y + U] }[d];
        o += '<rect x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" fill="url(#pWalk)"/><line x1="' + L[0] + '" y1="' + L[1] + '" x2="' + L[2] + '" y2="' + L[3] + '" stroke="#8a847a" stroke-width="2.5"/>';
      }
      // decoration
      if (hsh(i, 1) < 0.55) {
        let px = x + 20 + hsh(i, 5) * 60, py = y + 20 + hsh(i, 6) * 60, p = 'M' + f(px) + ' ' + f(py);
        for (let k = 0; k < 4; k++) { px += (hsh(i, 10 + k) - 0.5) * 30; py += (hsh(i, 20 + k) - 0.5) * 30; p += 'L' + f(px) + ' ' + f(py); }
        o += '<path d="' + p + '" stroke="#24211e" stroke-width="2" fill="none" stroke-linecap="round"/>';
      }
      if (hsh(i, 2) < 0.14) { const cx = x + 28 + hsh(i, 7) * 44, cy = y + 28 + hsh(i, 8) * 44; o += '<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="11" fill="#2b2926" stroke="#4d4943" stroke-width="2.5"/><path d="M' + f(cx - 7) + ' ' + f(cy) + 'h14M' + f(cx) + ' ' + f(cy - 7) + 'v14" stroke="#45413b" stroke-width="2"/>'; }
      if (hsh(i, 3) < 0.16) { const cx = x + 25 + hsh(i, 9) * 50, cy = y + 25 + hsh(i, 11) * 50; o += '<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="9" ry="6" fill="#4d1511" opacity=".75"/><circle cx="' + f(cx + 10) + '" cy="' + f(cy + 5) + '" r="2.5" fill="#4d1511" opacity=".75"/><circle cx="' + f(cx - 8) + '" cy="' + f(cy - 6) + '" r="1.8" fill="#4d1511" opacity=".7"/>'; }
      if (hsh(i, 4) < 0.4) { const cx = x + 18 + hsh(i, 12) * 64, cy = y + 18 + hsh(i, 13) * 64; o += '<rect x="' + f(cx) + '" y="' + f(cy) + '" width="8" height="6" fill="#8d8476" opacity=".55" transform="rotate(' + f(hsh(i, 14) * 90) + ' ' + f(cx) + ' ' + f(cy) + ')"/>'; }
    });
    // lane lines on two-wide roads, zone seams on streets
    cells.forEach((cell, a) => {
      if (cell.t !== 'street') return;
      const [r, c] = rc(a), x = c * U, y = r * U;
      const s = nb(a, 'S'), e = nb(a, 'E');
      if (isStreet(s)) {
        o += '<line x1="' + (x + 6) + '" y1="' + (y + U) + '" x2="' + (x + U - 6) + '" y2="' + (y + U) + '" stroke="#ffffff" stroke-opacity=".12" stroke-width="1.5" stroke-dasharray="3 7"/>';
        if (!isStreet(nb(a, 'N')) && !isStreet(nb(s, 'S')) && (isStreet(nb(a, 'E')) || isStreet(nb(a, 'W'))))
          o += '<line x1="' + x + '" y1="' + (y + U - 3) + '" x2="' + (x + U) + '" y2="' + (y + U - 3) + '" stroke="#c9a43a" stroke-opacity=".7" stroke-width="3" stroke-dasharray="20 14"/><line x1="' + x + '" y1="' + (y + U + 3) + '" x2="' + (x + U) + '" y2="' + (y + U + 3) + '" stroke="#c9a43a" stroke-opacity=".7" stroke-width="3" stroke-dasharray="20 14"/>';
      }
      if (isStreet(e)) {
        o += '<line x1="' + (x + U) + '" y1="' + (y + 6) + '" x2="' + (x + U) + '" y2="' + (y + U - 6) + '" stroke="#ffffff" stroke-opacity=".12" stroke-width="1.5" stroke-dasharray="3 7"/>';
        if (!isStreet(nb(a, 'W')) && !isStreet(nb(e, 'E')) && (isStreet(nb(a, 'N')) || isStreet(nb(a, 'S'))))
          o += '<line x1="' + (x + U - 3) + '" y1="' + y + '" x2="' + (x + U - 3) + '" y2="' + (y + U) + '" stroke="#c9a43a" stroke-opacity=".7" stroke-width="3" stroke-dasharray="20 14"/><line x1="' + (x + U + 3) + '" y1="' + y + '" x2="' + (x + U + 3) + '" y2="' + (y + U) + '" stroke="#c9a43a" stroke-opacity=".7" stroke-width="3" stroke-dasharray="20 14"/>';
      }
    });
    // rooms: roofs or furnished interiors
    cells.forEach((cell, i) => {
      if (cell.t !== 'room') return;
      const [r, c] = rc(i), x = c * U, y = r * U, b = bs[cell.b];
      const outside = 'NESW'.split('').filter(d => !sameB(i, nb(i, d)));
      if (!b.opened) {
        outside.forEach(d => {
          const R = { N: [x, y, U, 9], S: [x, y + U - 9, U, 9], W: [x, y, 9, U], E: [x + U - 9, y, 9, U] }[d];
          o += '<rect x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" fill="#47413b"/>';
        });
        if (hsh(i, 31) < 0.5) {
          const ax = x + 18 + hsh(i, 32) * 40, ay = y + 18 + hsh(i, 33) * 40;
          o += '<rect x="' + f(ax) + '" y="' + f(ay) + '" width="28" height="22" rx="2" fill="#62666a" stroke="#26282a" stroke-width="2"/><circle cx="' + f(ax + 10) + '" cy="' + f(ay + 11) + '" r="7" fill="#3a3d40"/><path d="M' + f(ax + 4) + ' ' + f(ay + 11) + 'h12M' + f(ax + 10) + ' ' + f(ay + 5) + 'v12" stroke="#55595d" stroke-width="1.5"/><path d="M' + f(ax + 21) + ' ' + f(ay + 4) + 'v14" stroke="#4b4f53" stroke-width="2"/>';
        } else if (hsh(i, 34) < 0.5) {
          const ax = x + 22 + hsh(i, 35) * 30, ay = y + 22 + hsh(i, 36) * 30;
          o += '<rect x="' + f(ax) + '" y="' + f(ay) + '" width="34" height="24" fill="#33414a" stroke="#1b2024" stroke-width="2"/><path d="M' + f(ax + 4) + ' ' + f(ay + 20) + 'l10 -16M' + f(ax + 12) + ' ' + f(ay + 20) + 'l10 -16" stroke="#5f7684" stroke-width="2"/>';
        }
        if (hsh(i, 37) < 0.6) { const vx = x + 20 + hsh(i, 38) * 60, vy = y + 20 + hsh(i, 39) * 60; o += '<circle cx="' + f(vx) + '" cy="' + f(vy) + '" r="4.5" fill="#55585b" stroke="#222" stroke-width="1.5"/>'; }
      } else {
        // walls/doors that face away from this building
        const walls = outside.filter(d => { const n = nb(i, d); return n < 0 || !S.map.doors[DZ.ek(i, n)]; });
        const pieces = PIECES[b.kind] || PIECES.house;
        if (walls.length) {
          const d = walls[Math.floor(hsh(i, 41) * walls.length)];
          o += '<g transform="translate(' + x + ' ' + y + ') rotate(' + ANG[d] + ' 50 50)">' + pieces[Math.floor(hsh(i, 42) * pieces.length)]() + '</g>';
        }
        if (CENTER[b.kind] && hsh(i, 43) < 0.75) o += '<g transform="translate(' + x + ' ' + y + ')">' + CENTER[b.kind]() + '</g>';
        if (hsh(i, 44) < 0.25) { const cx = x + 20 + hsh(i, 45) * 60, cy = y + 20 + hsh(i, 46) * 60; o += '<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="10" ry="6" fill="#4d1511" opacity=".6"/>'; }
        // zone seams inside the building
        ['E', 'S'].forEach(d => {
          const n = nb(i, d);
          if (!sameB(i, n)) return;
          o += d === 'E' ? '<line x1="' + (x + U) + '" y1="' + y + '" x2="' + (x + U) + '" y2="' + (y + U) + '" stroke="#000" stroke-opacity=".35" stroke-width="2" stroke-dasharray="6 6"/>'
            : '<line x1="' + x + '" y1="' + (y + U) + '" x2="' + (x + U) + '" y2="' + (y + U) + '" stroke="#000" stroke-opacity=".35" stroke-width="2" stroke-dasharray="6 6"/>';
        });
      }
    });
    // building names
    for (const id in bs) {
      const b = bs[id], rcs = b.zones.map(rc);
      const r0 = Math.min(...rcs.map(v => v[0])), r1 = Math.max(...rcs.map(v => v[0])), c0 = Math.min(...rcs.map(v => v[1])), c1 = Math.max(...rcs.map(v => v[1]));
      const name = (b.name || '').toUpperCase();
      if (!b.opened) {
        const W = (c1 - c0 + 1) * U, H = (r1 - r0 + 1) * U, vert = H > W * 1.2;
        const cx = c0 * U + W / 2, cy = r0 * U + H / 2, span = (vert ? H : W) - 24;
        const fs = Math.max(13, Math.min(34, span / (name.length * 0.7)));
        o += '<g transform="translate(' + cx + ' ' + cy + ')' + (vert ? ' rotate(-90)' : '') + '" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" text-anchor="middle" paint-order="stroke" stroke="#14110e" stroke-linejoin="round">' +
          '<text y="' + f(fs * 0.25) + '" font-size="' + f(fs) + '" fill="#efe3cb" stroke-width="5" letter-spacing="1.5">' + name + '</text>' +
          '<text y="' + f(fs * 0.25 + 17) + '" font-size="12" fill="#d6392a" stroke-width="4" letter-spacing="2">SEALED</text></g>';
      } else {
        const tw = name.length * 7.2 + 12;
        o += '<g font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700"><rect x="' + (c0 * U + 4) + '" y="' + (r0 * U + 4) + '" width="' + f(tw) + '" height="17" rx="3" fill="#120e0c" opacity=".75"/><text x="' + (c0 * U + 10) + '" y="' + (r0 * U + 17) + '" font-size="13" fill="#e9dcc3">' + name + '</text></g>';
      }
    }
    return o;
  }

  /* ---------- walls and doors ---------- */
  function walls(S) {
    const { w, h, rc, nb } = geo(S);
    let o = '', T = 10;
    const wallSeg = (x1, y1, x2, y2) => {
      const vert = x1 === x2;
      const R = vert ? [x1 - T / 2, Math.min(y1, y2) - T / 2, T, Math.abs(y2 - y1) + T] : [Math.min(x1, x2) - T / 2, y1 - T / 2, Math.abs(x2 - x1) + T, T];
      return '<rect x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" fill="#1a1411"/>' +
        (vert ? '<line x1="' + x1 + '" y1="' + Math.min(y1, y2) + '" x2="' + x1 + '" y2="' + Math.max(y1, y2) + '" stroke="#4d3f35" stroke-width="2"/>'
          : '<line x1="' + Math.min(x1, x2) + '" y1="' + y1 + '" x2="' + Math.max(x1, x2) + '" y2="' + y1 + '" stroke="#4d3f35" stroke-width="2"/>');
    };
    for (let a = 0; a < w * h; a++) {
      const [r, c] = rc(a);
      for (const d of ['E', 'S']) {
        const b = nb(a, d);
        if (b < 0) continue;
        const e = DZ.edge(S, a, b);
        if (e === 'open') continue;
        const vert = d === 'E';
        const x1 = vert ? (c + 1) * U : c * U, y1 = vert ? r * U : (r + 1) * U;
        const x2 = vert ? x1 : x1 + U, y2 = vert ? y1 + U : y1;
        if (e === 'wall') { o += wallSeg(x1, y1, x2, y2); continue; }
        // door: wall stubs + leaf
        const p = t => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
        const [ax, ay] = p(0.2), [bx, by] = p(0.8);
        o += wallSeg(x1, y1, ax, ay) + wallSeg(bx, by, x2, y2);
        const intoB = S.map.cells[b].t === 'room' ? 1 : -1;
        if (e === 'door') {
          o += vert ? '<rect x="' + (x1 - 4.5) + '" y="' + ay + '" width="9" height="' + (by - ay) + '" fill="#9a5c2b" stroke="#2e170a" stroke-width="2"/><path d="M' + x1 + ' ' + (ay + 6) + 'V' + (by - 6) + '" stroke="#b77840" stroke-width="1.5"/><circle cx="' + x1 + '" cy="' + (by - 12) + '" r="2.6" fill="#e2c37a"/>'
            : '<rect x="' + ax + '" y="' + (y1 - 4.5) + '" width="' + (bx - ax) + '" height="9" fill="#9a5c2b" stroke="#2e170a" stroke-width="2"/><path d="M' + (ax + 6) + ' ' + y1 + 'H' + (bx - 6) + '" stroke="#b77840" stroke-width="1.5"/><circle cx="' + (bx - 12) + '" cy="' + y1 + '" r="2.6" fill="#e2c37a"/>';
        } else {
          const L = 58;
          if (vert) {
            const ex = x1 + intoB * L;
            o += '<path d="M' + ex + ' ' + ay + 'A' + L + ' ' + L + ' 0 0 ' + (intoB > 0 ? 1 : 0) + ' ' + x1 + ' ' + by + '" fill="none" stroke="#c0702f" stroke-opacity=".45" stroke-width="2" stroke-dasharray="4 5"/><rect x="' + Math.min(x1, ex) + '" y="' + (ay - 3) + '" width="' + L + '" height="7" fill="#9a5c2b" stroke="#2e170a" stroke-width="2"/>';
          } else {
            const ey = y1 + intoB * L;
            o += '<path d="M' + ax + ' ' + ey + 'A' + L + ' ' + L + ' 0 0 ' + (intoB > 0 ? 0 : 1) + ' ' + bx + ' ' + y1 + '" fill="none" stroke="#c0702f" stroke-opacity=".45" stroke-width="2" stroke-dasharray="4 5"/><rect x="' + (ax - 3) + '" y="' + Math.min(y1, ey) + '" width="7" height="' + L + '" fill="#9a5c2b" stroke="#2e170a" stroke-width="2"/>';
          }
        }
      }
    }
    return o;
  }

  /* ---------- markers: crates, breaches, exit, racket ---------- */
  function crate(x, y, s) {
    s = s || 1;
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><circle cx="15" cy="15" r="26" fill="url(#gGold)"/><rect width="30" height="30" rx="2" fill="#a2722f" stroke="#3a240c" stroke-width="2.5"/><path d="M2 10H28M2 20H28" stroke="#7a521e" stroke-width="1.6"/><path d="M3 3L27 27" stroke="#5a3a12" stroke-width="3"/><rect x="9" y="11" width="12" height="8" fill="#e9dcc3"/><path d="M15 12.5v5M12.5 15h5" stroke="#d6392a" stroke-width="2"/></g>';
  }
  function breach(i, x, y, active) {
    let pts = '';
    for (let k = 0; k < 11; k++) { const a = k / 11 * Math.PI * 2, rr = 20 + hsh(i, 60 + k) * 11; pts += f(50 + Math.cos(a) * rr * 1.15) + ',' + f(46 + Math.sin(a) * rr * 0.85) + ' '; }
    let o = '<g transform="translate(' + x + ' ' + y + ')">';
    if (active) o += '<circle cx="50" cy="46" r="50" fill="url(#gRed)"/>';
    o += '<polygon points="' + pts + '" fill="url(#gHole)" stroke="' + (active ? '#7a2016' : '#3a2a22') + '" stroke-width="3"/>';
    if (active) o += '<path d="M28 30l8 10M33 27l7 10M70 58l-7-9M74 54l-8-8" stroke="#b02a1e" stroke-width="2.5" stroke-linecap="round"/>';
    else o += '<rect x="20" y="34" width="62" height="10" rx="2" fill="#6a4a2c" stroke="#2a1a0c" stroke-width="2" transform="rotate(-8 50 40)"/><rect x="18" y="50" width="64" height="10" rx="2" fill="#73502f" stroke="#2a1a0c" stroke-width="2" transform="rotate(6 50 55)"/>';
    const lab = active ? 'BREACH' : 'DORMANT';
    o += '<rect x="' + (50 - lab.length * 4.2 - 6) + '" y="76" width="' + (lab.length * 8.4 + 12) + '" height="18" rx="4" fill="' + (active ? '#d6392a' : '#3b302a') + '"/><text x="50" y="89.5" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="13" fill="' + (active ? '#fff' : '#b9a99a') + '" letter-spacing="1">' + lab + '</text></g>';
    return o;
  }
  function exit(S, i) {
    const { w, h, rc } = geo(S), [r, c] = rc(i), x = c * U, y = r * U;
    const ready = S.crates.filter(k => k.taken).length >= S.cratesNeeded;
    const ang = c === 0 ? 180 : c === w - 1 ? 0 : r === 0 ? 270 : r === h - 1 ? 90 : 180;
    const ink = ready ? '#ffe08a' : '#e9dcc3';
    return '<g transform="translate(' + x + ' ' + y + ')" opacity="' + (ready ? 1 : 0.7) + '">' + (ready ? '<circle cx="50" cy="50" r="62" fill="url(#gGold)"/><rect x="4" y="4" width="92" height="92" fill="#f2c14e" fill-opacity=".14"/>' : '') +
      '<rect x="4" y="4" width="92" height="92" fill="none" stroke="' + ink + '" stroke-opacity=".7" stroke-width="3" stroke-dasharray="10 7"/>' +
      '<g transform="rotate(' + ang + ' 50 40)" stroke="' + ink + '" stroke-opacity=".85" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M56 26l14 14-14 14M38 26l14 14-14 14"/></g>' +
      '<text x="50" y="80" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="22" fill="' + (ready ? '#ffe08a' : '#efe3cb') + '" letter-spacing="3">EXIT</text>' +
      (ready ? '' : '<text x="50" y="94" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="11" fill="#b9a99a">' + S.crates.filter(k => k.taken).length + '/' + S.cratesNeeded + ' CRATES</text>') + '</g>';
  }
  function body(b, color, x, y) {
    let o = '<g transform="translate(' + x + ' ' + y + ')" opacity=".95"><ellipse cx="0" cy="4" rx="22" ry="12" fill="#4d1511" opacity=".75"/><circle r="12" fill="#2a2220" stroke="' + color + '" stroke-width="2.5"/><path d="M-5 -5l10 10M5 -5l-10 10" stroke="#d6392a" stroke-width="3" stroke-linecap="round"/>' +
      '<text y="26" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="11" fill="#cdbfae" paint-order="stroke" stroke="#120e0c" stroke-width="3">' + b.name + '</text>';
    if (b.items && b.items.length) o += '<g transform="translate(-24 -18)"><circle r="12" fill="url(#gGold)"/><path d="M-8 -3h16l-2.5 12h-11z" fill="#9a7440" stroke="#2a1a0c" stroke-width="1.6" stroke-linejoin="round"/><path d="M-4 -3q4 -7 8 0" stroke="#2a1a0c" fill="none" stroke-width="1.6"/><text y="6.5" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="10" fill="#fff4dc">' + b.items.length + '</text></g>';
    return o + '</g>';
  }
  function marks(S) {
    const { rc } = geo(S);
    let o = '';
    S.breaches.forEach(b => { const [r, c] = rc(b.cell); o += breach(b.cell, c * U, r * U, b.active); });
    o += exit(S, S.exit);
    S.crates.forEach(cr => { if (!cr.taken) { const [r, c] = rc(cr.cell); o += crate(c * U + 64, r * U + 6) + '<g font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700"><rect x="' + (c * U + 56) + '" y="' + (r * U + 39) + '" width="46" height="15" rx="3" fill="#e8b13a"/><text x="' + (c * U + 79) + '" y="' + (r * U + 50.5) + '" text-anchor="middle" font-size="11" fill="#2a1d06" letter-spacing="1">CRATE</text></g>'; } });
    const bodies = S.bodies || S.scav.filter(x => x.dead).map(x => ({ sid: x.id, name: x.name, cell: x.cell, items: [] }));
    bodies.forEach(b => { const [r, c] = rc(b.cell); o += body(b, (S.scav.find(x => x.id === b.sid) || {}).color || '#888', c * U + 70, r * U + 70); });
    for (const k in S.racket) {
      const n = S.racket[k]; if (!n) continue;
      const [r, c] = rc(+k), x = c * U + 4, y = r * U + 72;
      o += '<g transform="translate(' + x + ' ' + y + ')"><rect width="40" height="22" rx="11" fill="#e8b13a" stroke="#3a2a0a" stroke-width="2"/><path d="M8 8h4l5-4v14l-5-4H8z" fill="#2a1d06"/><path d="M21 7q3 4 0 8M24 5q5 6 0 12" stroke="#2a1d06" stroke-width="1.8" fill="none"/><text x="33" y="16" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="14" fill="#2a1d06">' + n + '</text></g>';
    }
    return o;
  }

  /* ---------- darkness with light around scavengers ---------- */
  function light(S) {
    const { w, h, rc } = geo(S);
    let holes = '';
    S.scav.forEach(x => { if (x.dead || x.escaped) return; const [r, c] = rc(x.cell); holes += '<circle cx="' + (c * U + 50) + '" cy="' + (r * U + 50) + '" r="190" fill="url(#gLamp)"/>'; });
    S.breaches.forEach(b => { if (!b.active) return; const [r, c] = rc(b.cell); holes += '<circle cx="' + (c * U + 50) + '" cy="' + (r * U + 46) + '" r="80" fill="url(#gLamp)" opacity=".6"/>'; });
    return '<mask id="mLight"><rect width="' + w * U + '" height="' + h * U + '" fill="#fff"/>' + holes + '</mask>' +
      '<rect width="' + w * U + '" height="' + h * U + '" fill="#06040a" opacity=".5" mask="url(#mLight)"/><rect width="' + w * U + '" height="' + h * U + '" fill="url(#gVig)"/>';
  }

  /* ---------- characters ---------- */
  const HAIR = {
    long: (k) => '<path d="M11 18c0-7 4-11 9-11s9 4 9 11v13h-4v-12c-2-3-8-3-10 0v12h-4z" fill="' + k.hair + '"/>',
    cap: (k) => '<path d="M12.5 15c0-5 3.5-8 7.5-8s7.5 3 7.5 8z" fill="#2f3a3f"/><path d="M27 14.5h6" stroke="#2f3a3f" stroke-width="3" stroke-linecap="round"/><circle cx="20" cy="8.5" r="1.4" fill="#3fb6c8"/>',
    police: (k) => '<path d="M11 14.5c1-6 5-8.5 9-8.5s8 2.5 9 8.5z" fill="#1f2a4a"/><rect x="11" y="13.5" width="18" height="3" fill="#121a30"/><path d="M13 17h14" stroke="#0d1222" stroke-width="2"/><circle cx="20" cy="10.5" r="1.8" fill="#e8c35a"/>',
    beanie: (k) => '<path d="M12 15c0-6 3.5-9 8-9s8 3 8 9z" fill="#3a3a3c"/><rect x="11.5" y="13" width="17" height="4" rx="1.5" fill="#2a2a2c"/><path d="M14.5 19.5h4.5M21 19.5h4.5" stroke="#d8d2c4" stroke-width="1.3"/><circle cx="16.7" cy="19.6" r="2.2" fill="none" stroke="#151313" stroke-width="1.1"/><circle cx="23.3" cy="19.6" r="2.2" fill="none" stroke="#151313" stroke-width="1.1"/>',
    bald: (k) => '<path d="M14 21c1 5 3 7 6 7s5-2 6-7c-1 2-3 3-6 3s-5-1-6-3z" fill="' + k.hair + '"/><path d="M16 12.5q4-3 8 0" stroke="#fff" stroke-opacity=".25" stroke-width="1.5" fill="none"/>',
    ponytail: (k) => '<path d="M12.5 17c0-6.5 3.5-10 7.5-10s7.5 3.5 7.5 10c-2-4-6-5-7.5-5s-5.5 1-7.5 5z" fill="' + k.hair + '"/><path d="M27 12c4 2 5 7 3 11" stroke="' + k.hair + '" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M13 12.5q7-4 14 0" stroke="#7fcf8e" stroke-width="1.8" fill="none"/>'
  };
  function portrait(sc) {
    const r = DZ_CONTENT.roster.find(x => x.id === sc.id) || {};
    const k = r.look || { skin: '#c99a76', hair: '#3a2a20', style: 'long' };
    const col = sc.color || r.color;
    const back = k.style === 'long' ? HAIR.long(k) : '';
    const front = k.style === 'long' ? '<path d="M12.6 16c1.5-5 4-6.5 7.4-6.5S25.9 11 27.4 16c-2-2.5-4.5-3.5-7.4-3.5S14.6 13.5 12.6 16z" fill="' + k.hair + '"/>' : (HAIR[k.style] || HAIR.cap)(k);
    return '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19.5" fill="#1d1714"/><g clip-path="url(#clipTok)">' +
      '<circle cx="20" cy="20" r="18" fill="' + col + '" opacity=".22"/>' + back +
      '<path d="M5 40c0-9 6-13 15-13s15 4 15 13z" fill="' + col + '" stroke="#120e0c" stroke-width="1.2"/><path d="M16 27.5l4 4 4-4" stroke="#120e0c" stroke-opacity=".5" stroke-width="1.3" fill="none"/>' +
      '<rect x="17" y="22" width="6" height="6" fill="' + k.skin + '"/><ellipse cx="20" cy="17.5" rx="7.4" ry="8.2" fill="' + k.skin + '" stroke="#120e0c" stroke-width="1"/>' +
      '<circle cx="17.2" cy="18.6" r="1.1" fill="#16110e"/><circle cx="22.8" cy="18.6" r="1.1" fill="#16110e"/><path d="M18.2 22.6q1.8 1 3.6 0" stroke="#16110e" stroke-width="1" fill="none"/>' + front +
      '</g><circle cx="20" cy="20" r="18.4" fill="none" stroke="' + col + '" stroke-width="2.6"/></svg>';
  }

  /* ---------- map key ---------- */
  function keyItem(kind) {
    const vb = '0 0 100 100';
    const wrap = inner => '<svg viewBox="' + vb + '" aria-hidden="true">' + inner + '</svg>';
    switch (kind) {
      case 'roof': return wrap('<rect width="100" height="100" fill="url(#pGravel)"/><rect width="100" height="10" fill="#47413b"/><rect x="34" y="34" width="32" height="26" rx="2" fill="#62666a" stroke="#26282a" stroke-width="2"/><circle cx="46" cy="47" r="8" fill="#3a3d40"/>');
      case 'floor': return wrap('<rect width="100" height="100" fill="url(#pChecker)"/><g>' + PIECES.diner[0]() + '</g>');
      case 'street': return wrap('<rect width="100" height="100" fill="url(#pAsph)"/><rect width="100" height="16" fill="url(#pWalk)"/><line x1="0" y1="16" x2="100" y2="16" stroke="#8a847a" stroke-width="3"/>');
      case 'door': return wrap('<rect width="100" height="100" fill="#2b2420"/><rect x="0" y="45" width="22" height="10" fill="#1a1411"/><rect x="78" y="45" width="22" height="10" fill="#1a1411"/><rect x="20" y="45" width="60" height="10" fill="#9a5c2b" stroke="#2e170a" stroke-width="2"/><circle cx="68" cy="50" r="3" fill="#e2c37a"/>');
      case 'doorOpen': return wrap('<rect width="100" height="100" fill="#2b2420"/><rect x="0" y="45" width="22" height="10" fill="#1a1411"/><rect x="78" y="45" width="22" height="10" fill="#1a1411"/><path d="M22 95A55 55 0 0 0 78 50" fill="none" stroke="#c0702f" stroke-opacity=".6" stroke-width="3" stroke-dasharray="5 5"/><rect x="18" y="45" width="8" height="52" fill="#9a5c2b" stroke="#2e170a" stroke-width="2"/>');
      case 'crate': return wrap(crate(20, 20, 2));
      case 'breach': return wrap(breach(5, 0, 2, true));
      case 'dormant': return wrap(breach(5, 0, 2, false));
      case 'exit': return wrap('<rect width="100" height="100" fill="url(#pAsph)"/><g stroke="#e9dcc3" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round" transform="rotate(180 50 38)"><path d="M56 24l14 14-14 14M38 24l14 14-14 14"/></g><text x="50" y="82" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="700" font-size="24" fill="#efe3cb">EXIT</text>');
      case 'body': return wrap('<g transform="scale(1.55)">' + body({ name: 'Dex', items: ['a', 'b'] }, '#3fb6c8', 38, 30) + '</g>');
      case 'racket': return wrap('<g transform="translate(18 36) scale(1.6)"><rect width="40" height="22" rx="11" fill="#e8b13a" stroke="#3a2a0a" stroke-width="2"/><path d="M8 8h4l5-4v14l-5-4H8z" fill="#2a1d06"/><path d="M21 7q3 4 0 8M24 5q5 6 0 12" stroke="#2a1d06" stroke-width="1.8" fill="none"/><text x="33" y="16" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="700" font-size="14" fill="#2a1d06">2</text></g>');
    }
    return '';
  }

  g.DZ_ART = { U, defs, ground, walls, marks, light, portrait, keyItem };
})(typeof globalThis !== 'undefined' ? globalThis : this);
