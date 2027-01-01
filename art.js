/* Dead Zone — board art v0.19.0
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
      '<pattern id="pGrass" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#34432c"/>' + specks(40, 22, ['#3d4f33', '#2c3a25', '#45583a'], 51, 1.4) + '</pattern>' +
      '<pattern id="pLot" width="64" height="64" patternUnits="userSpaceOnUse"><rect width="64" height="64" fill="#3a3734"/>' + specks(64, 30, ['#45413c', '#312f2c'], 61) + '</pattern>' +
      '<pattern id="pAlley" width="48" height="48" patternUnits="userSpaceOnUse"><rect width="48" height="48" fill="#2b2825"/>' + specks(48, 26, ['#34302c', '#24211f'], 71) + '</pattern>' +
      '<pattern id="pTact" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="1.6" fill="#7a5a10"/></pattern>' +
      '<pattern id="pStone" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#5b5550"/><path d="M0 .5H40M0 20.5H40M.5 0V20M20.5 20V40" stroke="#48433f" stroke-width="1.4"/></pattern>' +
      '<pattern id="pMint" width="25" height="25" patternUnits="userSpaceOnUse"><rect width="25" height="25" fill="#56635f"/><path d="M0 .5H25M.5 0V25" stroke="#4a5652" stroke-width="1"/></pattern>' +
      '<radialGradient id="gRed"><stop offset="0" stop-color="#ff3b2a" stop-opacity=".6"/><stop offset="1" stop-color="#ff3b2a" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gGold"><stop offset="0" stop-color="#f2c14e" stop-opacity=".45"/><stop offset="1" stop-color="#f2c14e" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gHole"><stop offset="0" stop-color="#000"/><stop offset=".7" stop-color="#120505"/><stop offset="1" stop-color="#2a0c08"/></radialGradient>' +
      '<radialGradient id="gLamp"><stop offset="0" stop-color="#000" stop-opacity="1"/><stop offset=".55" stop-color="#000" stop-opacity=".85"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="gVig" cx=".5" cy=".5" r=".75"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>' +
      '</defs>';
  }

  /* ---------- helpers on the map ---------- */
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function geo(S) {
    const { w, h, cells } = S.map;
    const rc = i => [Math.floor(i / w), i % w];
    const nb = (i, d) => { const [r, c] = rc(i); const R = r + DIRS[d][0], C = c + DIRS[d][1]; return R < 0 || C < 0 || R >= h || C >= w ? -1 : R * w + C; };
    const isStreet = i => i >= 0 && cells[i].t === 'street' && cells[i].f !== 'hall' && cells[i].f !== 'platform';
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
  Object.assign(PIECES, {
    police: [
      () => '<rect x="8" y="3" width="50" height="18" fill="#4d5560" stroke="#1d2126" stroke-width="2"/><rect x="14" y="6" width="14" height="9" fill="#1c1f24"/><circle cx="40" cy="30" r="6" fill="#2b2f37"/>' +
        '<rect x="64" y="2" width="32" height="34" fill="none" stroke="#9aa3ad" stroke-width="2.5"/>' + [70, 77, 84, 91].map(x => '<path d="M' + x + ' 2v34" stroke="#9aa3ad" stroke-width="2"/>').join(''),
      () => '<rect x="10" y="3" width="80" height="16" fill="#3b4a66" stroke="#1d2433" stroke-width="2"/><path d="M18 11h20M48 11h12" stroke="#c9d3e0" stroke-width="2"/><circle cx="76" cy="11" r="4" fill="#e8c35a"/>'
    ],
    school: [
      () => [0, 1, 2].map(i => '<rect x="' + (10 + i * 28) + '" y="6" width="20" height="13" fill="#a87d4d" stroke="#3d2a14" stroke-width="1.6"/><rect x="' + (14 + i * 28) + '" y="22" width="12" height="7" rx="2" fill="#4d6a8a"/>').join('') + '<rect x="8" y="1" width="84" height="3" fill="#2b4a33"/>',
      () => '<rect x="6" y="2" width="88" height="8" fill="#2f4f3a" stroke="#1a2a1f" stroke-width="1.5"/><path d="M16 6h18M44 6h8" stroke="#dfe8dc" stroke-width="1.6"/><rect x="36" y="16" width="28" height="12" fill="#8a6a45" stroke="#3d2a14" stroke-width="1.5"/>'
    ],
    church: [
      () => '<rect x="10" y="6" width="80" height="9" rx="2" fill="#6b4a30" stroke="#2a1a0c" stroke-width="1.6"/><rect x="10" y="22" width="80" height="9" rx="2" fill="#6b4a30" stroke="#2a1a0c" stroke-width="1.6"/>',
      () => '<rect x="30" y="3" width="40" height="16" fill="#e4dccb" stroke="#4a4236" stroke-width="1.6"/><path d="M50 5v12M45 9h10" stroke="#b08a3a" stroke-width="2"/><circle cx="24" cy="12" r="3" fill="#f2c14e"/><circle cx="76" cy="12" r="3" fill="#f2c14e"/>'
    ],
    hospital: [
      () => '<rect x="10" y="3" width="34" height="42" rx="3" fill="#e6e8ea" stroke="#5a6066" stroke-width="2"/><rect x="13" y="6" width="28" height="9" rx="2" fill="#fafafa"/><rect x="10" y="22" width="34" height="23" fill="#7fa6c9"/><path d="M58 4v30M52 6h12" stroke="#9aa3ad" stroke-width="2"/><rect x="54" y="10" width="8" height="10" rx="2" fill="#bfe0f0"/>',
      () => '<rect x="8" y="3" width="84" height="14" fill="#d8dcdf" stroke="#4a5056" stroke-width="2"/><path d="M20 10h10M25 5v10" stroke="#d6392a" stroke-width="3"/><rect x="60" y="6" width="22" height="8" fill="#7fa6c9"/>'
    ],
    bar: [
      () => '<rect x="0" y="3" width="100" height="14" fill="#5a3826" stroke="#24160d" stroke-width="2"/>' + [12, 22, 32, 46, 58, 70, 84].map((x, i) => '<rect x="' + x + '" y="1" width="4" height="9" rx="1" fill="' + ['#4f7a52', '#8a3b2e', '#c9a64a', '#6a8aa8'][i % 4] + '"/>').join('') +
        [20, 50, 80].map(x => '<circle cx="' + x + '" cy="27" r="5" fill="#3a2418" stroke="#1a0e08" stroke-width="1.5"/>').join(''),
      () => '<circle cx="30" cy="22" r="12" fill="#2a5a3a" stroke="#1a2a1f" stroke-width="2"/><circle cx="70" cy="22" r="10" fill="#5a3826" stroke="#24160d" stroke-width="2"/>'
    ],
    grocery: [
      () => '<rect x="4" y="3" width="92" height="15" fill="#3b3a38" stroke="#1c1b1a" stroke-width="2"/>' + Array.from({ length: 14 }, (_, i) => '<circle cx="' + (10 + i * 6.3) + '" cy="10" r="2.6" fill="' + ['#d6392a', '#e8b13a', '#7fcf8e', '#e8742c'][i % 4] + '"/>').join(''),
      () => '<rect x="12" y="4" width="30" height="20" fill="#9aa3ad" stroke="#3d4248" stroke-width="2"/><path d="M16 9h22M16 15h22" stroke="#6a7178" stroke-width="2"/><rect x="58" y="6" width="30" height="12" fill="#c9a64a" stroke="#4a3418" stroke-width="1.6"/>'
    ]
  });
  const CENTER = {
    house: () => '<rect x="28" y="30" width="44" height="40" rx="3" fill="#7a3d33" opacity=".55"/><rect x="33" y="35" width="34" height="30" fill="none" stroke="#c9a46a" stroke-width="2" opacity=".5"/>',
    garage: () => '<g opacity=".7"><rect x="22" y="30" width="56" height="40" rx="12" fill="#5c6e7c" stroke="#1c2226" stroke-width="2.5"/><rect x="30" y="35" width="14" height="30" rx="4" fill="#26323a"/><rect x="58" y="36" width="10" height="28" rx="3" fill="#26323a"/></g>',
    warehouse: () => '<g opacity=".75"><rect x="58" y="58" width="30" height="30" fill="#8e6c40" stroke="#3d2a12" stroke-width="2"/><path d="M58 73h30M73 58v30" stroke="#3d2a12" stroke-width="1.5"/></g>',
    diner: () => '<circle cx="78" cy="78" r="10" fill="#7b7166" stroke="#2a2420" stroke-width="2" opacity=".7"/>',
    office: () => '<rect x="62" y="66" width="26" height="22" fill="#6e5c49" stroke="#2a2219" stroke-width="2" opacity=".6"/>',
    church: () => '<rect x="22" y="60" width="56" height="8" rx="2" fill="#6b4a30" opacity=".6"/><rect x="22" y="76" width="56" height="8" rx="2" fill="#6b4a30" opacity=".6"/>',
    school: () => '<g opacity=".6">' + [0, 1].map(i => '<rect x="' + (24 + i * 30) + '" y="64" width="20" height="13" fill="#a87d4d"/>').join('') + '</g>',
    grocery: () => '<rect x="60" y="62" width="10" height="26" fill="#3b3a38" opacity=".6"/>'
  };
  const FLOOR = { diner: 'pChecker', pharmacy: 'pLino', laundromat: 'pTile', house: 'pPlank', autoshop: 'pConc', garage: 'pConc', warehouse: 'pConc', office: 'pCarpet',
    police: 'pTile', school: 'pPlank', church: 'pStone', hospital: 'pMint', bar: 'pPlank', grocery: 'pLino', safehouse: 'pPlank' };
  const TERRAIN_FILL = { park: 'pGrass', lot: 'pLot', alley: 'pAlley', hall: 'pLino', platform: 'pStone' };
  const lootTag = kind => { const L = g.DZ_CONTENT && g.DZ_CONTENT.loot; return L ? (L[kind] || L.house).tag : ''; };
  const TAGCOL = { Guns: '#6f8cff', Meds: '#e0607e', Tools: '#e8b13a', Fire: '#e8742c', Lures: '#7fcf8e', Mixed: '#c9bfae', Junk: '#8d8476', Safe: '#7fcf8e' };

  /* ---------- ground: streets, sidewalks, floors, roofs, furniture, labels ---------- */
  function ground(S) {
    const G = geo(S), { w, h, cells, rc, nb, isStreet, sameB } = G, bs = S.map.buildings;
    let o = '';
    // base fills
    cells.forEach((cell, i) => {
      const [r, c] = rc(i), x = c * U, y = r * U;
      let fill = 'url(#' + (TERRAIN_FILL[cell.f] || 'pAsph') + ')';
      if (cell.t === 'room') { const b = bs[cell.b]; fill = b.opened ? 'url(#' + (FLOOR[b.kind] || 'pPlank') + ')' : 'url(#pGravel)'; }
      if (cell.t === 'rail') fill = 'url(#pGravel)';
      o += '<rect x="' + x + '" y="' + y + '" width="' + U + '" height="' + U + '" fill="' + fill + '"/>';
    });
    // streets: sidewalks along buildings, decoration
    cells.forEach((cell, i) => {
      if (cell.t !== 'street') return;
      const [r, c] = rc(i), x = c * U, y = r * U;
      if (cell.f === 'park') {
        // grass with a tree or two and the odd bench
        const nT = 1 + (hsh(i, 90) < 0.45 ? 1 : 0);
        for (let k = 0; k < nT; k++) {
          const tx = x + 22 + hsh(i, 91 + k) * 56, ty = y + 22 + hsh(i, 93 + k) * 56, tr = 15 + hsh(i, 95 + k) * 8;
          o += '<circle cx="' + f(tx + 5) + '" cy="' + f(ty + 6) + '" r="' + f(tr) + '" fill="#000" opacity=".3"/><circle cx="' + f(tx) + '" cy="' + f(ty) + '" r="' + f(tr) + '" fill="#2d4a2a" stroke="#1c2e1a" stroke-width="2"/>' +
            '<circle cx="' + f(tx - tr * 0.3) + '" cy="' + f(ty - tr * 0.3) + '" r="' + f(tr * 0.45) + '" fill="#3f6339"/>';
        }
        if (hsh(i, 97) < 0.3) o += '<rect x="' + f(x + 30) + '" y="' + f(y + 78) + '" width="40" height="8" rx="2" fill="#6b4a30" stroke="#2a1a0c" stroke-width="1.5"/>';
        return;
      }
      if (cell.f === 'platform') {
        // platform: yellow tactile strip along the track edge, the odd bench
        for (const d of 'NESW') {
          const n = nb(i, d);
          if (n < 0 || cells[n].t !== 'rail') continue;
          const R = { N: [x, y, U, 12], S: [x, y + U - 12, U, 12], W: [x, y, 12, U], E: [x + U - 12, y, 12, U] }[d];
          o += '<rect x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" fill="#d9b23a"/><rect x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" fill="url(#pTact)" opacity=".5"/>';
        }
        if (hsh(i, 60) < 0.35) { const rn = 'NESW'.split('').map(d => nb(i, d)).find(n => n >= 0 && cells[n].t === 'rail'), vert = rn != null && tkDir(S, rn) === 'v'; o += vert ? '<rect x="' + (x + 40) + '" y="' + (y + 24) + '" width="14" height="52" rx="3" fill="#4a5560" stroke="#1d242a" stroke-width="2"/>' : '<rect x="' + (x + 24) + '" y="' + (y + 44) + '" width="52" height="14" rx="3" fill="#4a5560" stroke="#1d242a" stroke-width="2"/>'; }
        return;
      }
      if (cell.f === 'hall') {
        // corridor: skirting shadow along walls, the odd gurney or chair, scuffs
        for (const d of 'NESW') {
          const n = nb(i, d);
          if (n >= 0 && cells[n].f === 'hall') continue;
          const R = { N: [x, y, U, 7], S: [x, y + U - 7, U, 7], W: [x, y, 7, U], E: [x + U - 7, y, 7, U] }[d];
          o += '<rect x="' + R[0] + '" y="' + R[1] + '" width="' + R[2] + '" height="' + R[3] + '" fill="#000" opacity=".22"/>';
        }
        if (hsh(i, 70) < 0.3) { const gx = x + 18 + hsh(i, 71) * 40, gy = y + 30 + hsh(i, 72) * 30; o += '<g transform="rotate(' + f(hsh(i, 73) * 40 - 20) + ' ' + f(gx + 22) + ' ' + f(gy + 10) + ')"><rect x="' + f(gx) + '" y="' + f(gy) + '" width="46" height="20" rx="3" fill="#c9cfd2" stroke="#3a4045" stroke-width="2"/><rect x="' + f(gx + 3) + '" y="' + f(gy + 3) + '" width="14" height="14" rx="2" fill="#e9eef0"/><circle cx="' + f(gx + 4) + '" cy="' + f(gy + 22) + '" r="2.5" fill="#222"/><circle cx="' + f(gx + 42) + '" cy="' + f(gy + 22) + '" r="2.5" fill="#222"/></g>'; }
        else if (hsh(i, 74) < 0.25) { const cx = x + 25 + hsh(i, 75) * 50, cy = y + 25 + hsh(i, 76) * 50; o += '<rect x="' + f(cx) + '" y="' + f(cy) + '" width="14" height="14" rx="2" fill="#5a6a72" stroke="#22292d" stroke-width="2" transform="rotate(' + f(hsh(i, 77) * 90) + ' ' + f(cx + 7) + ' ' + f(cy + 7) + ')"/>'; }
        if (hsh(i, 3) < 0.25) { const cx = x + 25 + hsh(i, 9) * 50, cy = y + 25 + hsh(i, 11) * 50; o += '<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="10" ry="6" fill="#4d1511" opacity=".6"/><path d="M' + f(cx + 8) + ' ' + f(cy + 2) + 'l18 6" stroke="#4d1511" stroke-width="3" opacity=".5" stroke-linecap="round"/>'; }
        return;
      }
      if (cell.f === 'lot') {
        // parking bays and the odd abandoned car
        const vert = hsh(i, 80) < 0.5;
        for (let k = 1; k < 4; k++) o += vert ? '<line x1="' + (x + k * 25) + '" y1="' + (y + 6) + '" x2="' + (x + k * 25) + '" y2="' + (y + 40) + '" stroke="#d8d2c4" stroke-opacity=".55" stroke-width="2.5"/>'
          : '<line x1="' + (x + 6) + '" y1="' + (y + k * 25) + '" x2="' + (x + 40) + '" y2="' + (y + k * 25) + '" stroke="#d8d2c4" stroke-opacity=".55" stroke-width="2.5"/>';
        if (hsh(i, 81) < 0.35) {
          const col = ['#5c6e7c', '#7a3d33', '#c9a64a', '#4f6b4f', '#8a8a8a'][Math.floor(hsh(i, 82) * 5)];
          o += vert ? '<g transform="translate(' + (x + 27) + ' ' + (y + 46) + ')"><rect width="22" height="44" rx="6" fill="' + col + '" stroke="#14110e" stroke-width="2"/><rect x="3" y="8" width="16" height="9" rx="2" fill="#26323a"/><rect x="3" y="30" width="16" height="7" rx="2" fill="#26323a"/></g>'
            : '<g transform="translate(' + (x + 46) + ' ' + (y + 27) + ')"><rect width="44" height="22" rx="6" fill="' + col + '" stroke="#14110e" stroke-width="2"/><rect x="8" y="3" width="9" height="16" rx="2" fill="#26323a"/><rect x="30" y="3" width="7" height="16" rx="2" fill="#26323a"/></g>';
        }
        return;
      }
      if (cell.f === 'alley' && hsh(i, 84) < 0.4) o += '<rect x="' + f(x + 58) + '" y="' + f(y + 14) + '" width="28" height="18" rx="2" fill="#2f4a3a" stroke="#14110e" stroke-width="2"/><path d="M' + f(x + 58) + ' ' + f(y + 20) + 'h28" stroke="#1d2e24" stroke-width="2"/>';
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
    // single-lane roads: dashed yellow centre line along straight stretches
    const isRoad = i => i >= 0 && cells[i].t === 'street' && !cells[i].f;
    const roadOrEdge = i => i < 0 || isRoad(i);
    cells.forEach((cell, a) => {
      if (!isRoad(a)) return;
      const [r, c] = rc(a), x = c * U, y = r * U;
      const N = nb(a, 'N'), S2 = nb(a, 'S'), E = nb(a, 'E'), W = nb(a, 'W');
      if (roadOrEdge(E) && roadOrEdge(W) && !isRoad(N) && !isRoad(S2) && (isRoad(E) || isRoad(W)))
        o += '<line x1="' + x + '" y1="' + (y + 50) + '" x2="' + (x + U) + '" y2="' + (y + 50) + '" stroke="#c9a43a" stroke-opacity=".75" stroke-width="3.5" stroke-dasharray="18 14"/>';
      if (roadOrEdge(N) && roadOrEdge(S2) && !isRoad(E) && !isRoad(W) && (isRoad(N) || isRoad(S2)))
        o += '<line x1="' + (x + 50) + '" y1="' + y + '" x2="' + (x + 50) + '" y2="' + (y + U) + '" stroke="#c9a43a" stroke-opacity=".75" stroke-width="3.5" stroke-dasharray="18 14"/>';
    });
    // lane lines on two-wide roads (legacy 4×4 blocks), zone seams on streets
    cells.forEach((cell, a) => {
      if (cell.t !== 'street') return;
      const [r, c] = rc(a), x = c * U, y = r * U;
      const s = nb(a, 'S'), e = nb(a, 'E'), hallSeam = n => cell.f === 'hall' && n >= 0 && cells[n].f === 'hall';
      if (cell.f === 'hall') {
        if (hallSeam(s)) o += '<line x1="' + (x + 6) + '" y1="' + (y + U) + '" x2="' + (x + U - 6) + '" y2="' + (y + U) + '" stroke="#000" stroke-opacity=".25" stroke-width="1.5" stroke-dasharray="3 7"/>';
        if (hallSeam(e)) o += '<line x1="' + (x + U) + '" y1="' + (y + 6) + '" x2="' + (x + U) + '" y2="' + (y + U - 6) + '" stroke="#000" stroke-opacity=".25" stroke-width="1.5" stroke-dasharray="3 7"/>';
        return;
      }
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
    // track: sleepers and two rails
    cells.forEach((cell, i) => {
      if (cell.t !== 'rail') return;
      const [r, c] = rc(i), x = c * U, y = r * U, v = tkDir(S, i) === 'v';
      for (let k = 0; k < 5; k++) o += v ? '<rect x="' + (x + 14) + '" y="' + (y + 6 + k * 20) + '" width="72" height="9" fill="#4a3826" stroke="#20160c" stroke-width="1.5"/>' : '<rect x="' + (x + 6 + k * 20) + '" y="' + (y + 14) + '" width="9" height="72" fill="#4a3826" stroke="#20160c" stroke-width="1.5"/>';
      o += v ? '<rect x="' + (x + 30) + '" y="' + y + '" width="6" height="' + U + '" fill="#9aa3ab"/><rect x="' + (x + 64) + '" y="' + y + '" width="6" height="' + U + '" fill="#9aa3ab"/>'
        : '<rect x="' + x + '" y="' + (y + 30) + '" width="' + U + '" height="6" fill="#9aa3ab"/><rect x="' + x + '" y="' + (y + 64) + '" width="' + U + '" height="6" fill="#9aa3ab"/>';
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
    // rooms already searched: dimmed, with an emptied box
    cells.forEach((cell, i) => {
      if (cell.t !== 'room' || !cell.looted) return;
      const [r, c] = rc(i), x = c * U, y = r * U;
      o += '<rect x="' + x + '" y="' + y + '" width="' + U + '" height="' + U + '" fill="#000" opacity=".28"/>' + emptied(x + U - 34, y + U - 30);
    });
    return o;
  }

  /* ---------- the train ---------- */
  // Several tracks: each has its own cars and doors. Old states with one track keep the map-wide fields.
  const tracksOf = S => (S.map.tracks && S.map.tracks.length ? S.map.tracks : S.map.cars && S.map.cars.length ? [{ cars: S.map.cars, doors: S.map.trainDoors || {}, dir: S.map.railDir }] : []);
  const tkOf = (S, c) => (S.map.cells[c] && S.map.cells[c].tk != null ? S.map.cells[c].tk : 0);
  const tkDir = (S, c) => { const t = tracksOf(S)[tkOf(S, c)]; return t ? t.dir : S.map.railDir; };
  // Is the train for this rail zone's track out of the station?
  const trainAway = (S, c) => {
    if (S.map.cells[c].t !== 'rail') return false;
    const tk = tkOf(S, c);
    if (S.trains) { const t = S.trains.find(x => x.track === tk); return !t || !t.here; }
    if (S.train) return !S.train.here;
    return S.noTrainTracks ? S.noTrainTracks.includes(tk) : !!S.noTrain;
  };
  function trainCars(S, tk) {
    const { rc } = geo(S), T = tracksOf(S)[tk] || { cars: [], doors: {} }, v = T.dir === 'v', doors = T.doors || {};
    let o = '';
    T.cars.forEach((car, k) => {
      const a = rc(car[0]), b = rc(car[car.length - 1]);
      const x = a[1] * U, y = a[0] * U, L = car.length * U;
      const X = v ? x + 10 : x + 5, Y = v ? y + 5 : y + 10, Wd = v ? U - 20 : L - 10, Ht = v ? L - 10 : U - 20;
      o += '<rect x="' + (X + 4) + '" y="' + (Y + 5) + '" width="' + Wd + '" height="' + Ht + '" rx="12" fill="#000" opacity=".35"/>' +
        '<rect x="' + X + '" y="' + Y + '" width="' + Wd + '" height="' + Ht + '" rx="12" fill="#8c98a2" stroke="#1d242a" stroke-width="3"/>' +
        (v ? '<rect x="' + (X + 22) + '" y="' + (Y + 8) + '" width="' + (Wd - 44) + '" height="' + (Ht - 16) + '" rx="6" fill="#a9b4bc"/><rect x="' + (X + 4) + '" y="' + Y + '" width="6" height="' + Ht + '" fill="#c0392b"/><rect x="' + (X + Wd - 10) + '" y="' + Y + '" width="6" height="' + Ht + '" fill="#c0392b"/>'
          : '<rect x="' + (X + 8) + '" y="' + (Y + 22) + '" width="' + (Wd - 16) + '" height="' + (Ht - 44) + '" rx="6" fill="#a9b4bc"/><rect x="' + X + '" y="' + (Y + 4) + '" width="' + Wd + '" height="6" fill="#c0392b"/><rect x="' + X + '" y="' + (Y + Ht - 10) + '" width="' + Wd + '" height="6" fill="#c0392b"/>');
      car.forEach(i => {
        const [r, c] = rc(i), cx = c * U, cy = r * U;
        if (doors[i]) {
          // open doors on both sides
          o += v ? '<rect x="' + (cx + 4) + '" y="' + (cy + 30) + '" width="14" height="40" fill="#14110e" stroke="#e8b13a" stroke-width="3"/><rect x="' + (cx + U - 18) + '" y="' + (cy + 30) + '" width="14" height="40" fill="#14110e" stroke="#e8b13a" stroke-width="3"/>'
            : '<rect x="' + (cx + 30) + '" y="' + (cy + 4) + '" width="40" height="14" fill="#14110e" stroke="#e8b13a" stroke-width="3"/><rect x="' + (cx + 30) + '" y="' + (cy + U - 18) + '" width="40" height="14" fill="#14110e" stroke="#e8b13a" stroke-width="3"/>';
        } else {
          o += v ? '<rect x="' + (cx + 26) + '" y="' + (cy + 20) + '" width="48" height="22" rx="3" fill="#2b3a44"/><rect x="' + (cx + 26) + '" y="' + (cy + 58) + '" width="48" height="22" rx="3" fill="#2b3a44"/>'
            : '<rect x="' + (cx + 20) + '" y="' + (cy + 26) + '" width="22" height="48" rx="3" fill="#2b3a44"/><rect x="' + (cx + 58) + '" y="' + (cy + 26) + '" width="22" height="48" rx="3" fill="#2b3a44"/>';
        }
      });
      if (k < T.cars.length - 1) o += v ? '<rect x="' + (x + 38) + '" y="' + (y + L - 8) + '" width="24" height="16" fill="#3b444b"/>' : '<rect x="' + (x + L - 8) + '" y="' + (y + 38) + '" width="16" height="24" fill="#3b444b"/>';
    });
    return o;
  }

  /* ---------- building names ----------
     Each name goes in the biggest clear rectangle inside its building (so it never crosses into a
     neighbour or under a wall), sized to fit, on one or two lines, turned upright when that fits better.
     Drawn above the walls. */
  const CW = 0.6; // average width of a capital, in em, plus letter spacing below
  function fitName(name, span, perp, spacing) {
    const words = name.split(' ');
    const lines1 = [name];
    let best = { lines: lines1, fs: Math.min(34, span / (name.length * CW + name.length * spacing / 20)) };
    if (words.length > 1) {
      // best two-line split
      let bestSplit = null;
      for (let k = 1; k < words.length; k++) {
        const l = [words.slice(0, k).join(' '), words.slice(k).join(' ')], m = Math.max(l[0].length, l[1].length);
        if (!bestSplit || m < bestSplit.m) bestSplit = { l, m };
      }
      const fs2 = Math.min(30, span / (bestSplit.m * CW + bestSplit.m * spacing / 20));
      if (fs2 > best.fs * 1.25) best = { lines: bestSplit.l, fs: fs2 };
    }
    // keep room across for the lines plus the loot tag
    best.fs = Math.min(best.fs, (perp - 24) / (best.lines.length * 1.05 + 0.5));
    return best;
  }
  function names(S) {
    const { rc } = geo(S), bs = S.map.buildings;
    const marked = new Set();
    (S.crates || []).forEach(c => { if (!c.taken) marked.add(c.cell); });
    (S.objs || []).forEach(x => { if (!x.done) marked.add(x.cell); });
    if (S.exit >= 0) marked.add(S.exit);
    let o = '';
    for (const id in bs) {
      const b = bs[id], zs = new Set(b.zones), pts = b.zones.map(rc), W = S.map.w;
      const R0 = Math.min(...pts.map(p => p[0])), R1 = Math.max(...pts.map(p => p[0])), C0 = Math.min(...pts.map(p => p[1])), C1 = Math.max(...pts.map(p => p[1]));
      const name = (b.name || '').toUpperCase(), tag = lootTag(b.kind).toUpperCase(), tc = TAGCOL[lootTag(b.kind)] || '#c9bfae';
      // score each clear rectangle by how big the name can be drawn in it; rectangles with a crate,
      // objective or the EXIT in them count for less, so the name moves out of the marker's way
      let rect = null;
      for (let r0 = R0; r0 <= R1; r0++) for (let c0 = C0; c0 <= C1; c0++) for (let r1 = r0; r1 <= R1; r1++) for (let c1 = c0; c1 <= C1; c1++) {
        let okR = true, mk = 0;
        for (let r = r0; r <= r1 && okR; r++) for (let c = c0; c <= c1; c++) { const i = r * W + c; if (!zs.has(i)) { okR = false; break; } if (marked.has(i)) mk++; }
        if (!okR) continue;
        const rw = (c1 - c0 + 1) * U, rh = (r1 - r0 + 1) * U;
        const fs = Math.max(fitName(name, rw - 28, rh, 1.5).fs, fitName(name, rh - 28, rw, 1.5).fs * 0.87);
        const sc = Math.min(fs, 30) * (mk ? 0.55 : 1) + (rw * rh) / 1e5;
        if (!rect || sc > rect.sc) rect = { r0, c0, r1, c1, sc };
      }
      if (!rect) continue;
      const Wd = (rect.c1 - rect.c0 + 1) * U, Ht = (rect.r1 - rect.r0 + 1) * U;
      if (!b.opened) {
        const hz = fitName(name, Wd - 28, Ht, 1.5), vt = fitName(name, Ht - 28, Wd, 1.5);
        const vert = vt.fs > hz.fs * 1.15, F = vert ? vt : hz, fs = Math.max(11, F.fs);
        const cx = rect.c0 * U + Wd / 2, cy = rect.r0 * U + Ht / 2, lh = fs * 1.05, top = -((F.lines.length - 1) * lh) / 2 - 7;
        o += '<g transform="translate(' + f(cx) + ' ' + f(cy) + ')' + (vert ? ' rotate(-90)' : '') + '" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" text-anchor="middle" paint-order="stroke" stroke="#14110e" stroke-linejoin="round">' +
          F.lines.map((l, k) => '<text y="' + f(top + k * lh + fs * 0.35) + '" font-size="' + f(fs) + '" fill="#efe3cb" stroke-width="5" letter-spacing="1.5">' + esc(l) + '</text>').join('') +
          '<text y="' + f(top + (F.lines.length - 1) * lh + fs * 0.35 + 17) + '" font-size="13" stroke-width="4" letter-spacing="2" fill="' + tc + '">' + tag + '</text></g>';
      } else {
        // a small chip in the top-left zone of the clear rectangle; drop the tag, then shrink, to stay inside
        const room = Wd - 12;
        let txt = name, withTag = true, fs = 13;
        const width = (t, n) => (t.length * 0.6 * n) + 12;
        if (width(name + ' \u00b7 ' + tag, fs) > room) withTag = false;
        while (!withTag && width(txt, fs) > room && fs > 10) fs -= 1;
        while (width(txt, fs) > room && txt.length > 4) txt = txt.slice(0, -2) + '\u2026';
        const tw = width(withTag ? name + ' \u00b7 ' + tag : txt, fs), x = rect.c0 * U + 6, y = rect.r0 * U + 6;
        o += '<g font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700"><rect x="' + x + '" y="' + y + '" width="' + f(tw) + '" height="' + (fs + 5) + '" rx="3" fill="#120e0c" opacity=".78"/><text x="' + (x + 6) + '" y="' + f(y + fs + 0.5) + '" font-size="' + fs + '" fill="#e9dcc3">' + esc(txt) + (withTag ? '<tspan fill="' + tc + '"> \u00b7 ' + tag + '</tspan>' : '') + '</text></g>';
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
        if (S.map.cells[a].t === 'rail' || S.map.cells[b].t === 'rail') continue; // the track and train draw their own edges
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
        if (e === 'door' && DZ.doorLocked && DZ.doorLocked(S, DZ.ek(a, b))) {
          // locked: steel shutter with a padlock
          const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
          o += (vert ? '<rect x="' + (x1 - 5.5) + '" y="' + ay + '" width="11" height="' + (by - ay) + '" fill="#5d6670" stroke="#1b2026" stroke-width="2"/>'
            : '<rect x="' + ax + '" y="' + (y1 - 5.5) + '" width="' + (bx - ax) + '" height="11" fill="#5d6670" stroke="#1b2026" stroke-width="2"/>') + lock(mx, my);
        } else if (e === 'door') {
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
    return o + names(S);
  }

  // Spawn point in a corridor: wakes once, when a door into that corridor first opens.
  // label: SPAWN / AMBUSH / START (on the board from turn one); sub: the exact mix, e.g. "5 SH 2 BR"
  function spawnPt(x, y, act, label, sub) {
    label = label || (act ? 'AMBUSH' : 'SPAWN');
    const lw = Math.max(52, label.length * 8 + 12), sw = sub ? sub.length * 6.2 + 10 : 0;
    return '<g><circle cx="' + (x + 50) + '" cy="' + (y + 46) + '" r="26" fill="#d6392a" fill-opacity=".14" stroke="#ff5a44" stroke-width="3" stroke-dasharray="7 6"/>' +
      '<path d="M' + (x + 41) + ' ' + (y + 58) + 'v-22h18v22" fill="none" stroke="#ff8d7a" stroke-width="3" stroke-linejoin="round"/><circle cx="' + (x + 55) + '" cy="' + (y + 48) + '" r="2" fill="#ff8d7a"/>' +
      '<rect x="' + (x + 50 - lw / 2) + '" y="' + (y + 78) + '" width="' + lw + '" height="14" rx="3" fill="#120e0c" opacity=".85"/><text x="' + (x + 50) + '" y="' + (y + 89) + '" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="11" fill="#ff8d7a" letter-spacing="1">' + label + '</text>' +
      (sub ? '<rect x="' + (x + 50 - sw / 2) + '" y="' + (y + 4) + '" width="' + sw + '" height="14" rx="3" fill="#120e0c" opacity=".85"/><text x="' + (x + 50) + '" y="' + (y + 15) + '" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="11" fill="#ffd0c4">' + sub + '</text>' : '') + '</g>';
  }
  // Barricade: planks and a wrecked car door across the zone, HP pips under it. On the track: a heap of sleepers across the rails.
  function barricade(x, y, hp, onRail, vert) {
    const pips = '<g>' + [0, 1, 2, 3].map(k => '<rect x="' + (x + 28 + k * 12) + '" y="' + (y + 82) + '" width="9" height="7" rx="1.5" fill="' + (k < hp ? '#e8742c' : '#3a2f27') + '" stroke="#14110e" stroke-width="1.2"/>').join('') + '</g>';
    const planks = '<g transform="translate(' + (x + 50) + ' ' + (y + 46) + ')' + (onRail && vert ? ' rotate(90)' : '') + '">' +
      '<rect x="-40" y="-20" width="80" height="13" rx="2" fill="#8a5a2b" stroke="#2a170a" stroke-width="2.5" transform="rotate(-14)"/>' +
      '<rect x="-42" y="-6" width="84" height="13" rx="2" fill="#9a6a35" stroke="#2a170a" stroke-width="2.5" transform="rotate(10)"/>' +
      '<rect x="-38" y="8" width="76" height="13" rx="2" fill="#7b4f24" stroke="#2a170a" stroke-width="2.5" transform="rotate(-6)"/>' +
      '<circle cx="-24" cy="-10" r="2.4" fill="#c9bfae"/><circle cx="20" cy="4" r="2.4" fill="#c9bfae"/><circle cx="-8" cy="15" r="2.4" fill="#c9bfae"/>' +
      (onRail ? '' : '<rect x="-30" y="-36" width="22" height="16" rx="2" fill="#5d6670" stroke="#1b2026" stroke-width="2" transform="rotate(-20)"/>') + '</g>';
    return '<g><rect x="' + (x + 4) + '" y="' + (y + 4) + '" width="' + (U - 8) + '" height="' + (U - 8) + '" rx="6" fill="#e8742c" opacity=".14"/>' + planks +
      (onRail ? '<rect x="' + (x + 16) + '" y="' + (y + 4) + '" width="68" height="14" rx="3" fill="#120e0c" opacity=".85"/><text x="' + (x + 50) + '" y="' + (y + 15) + '" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="11" fill="#ff9a5a" letter-spacing="1">TRACK BLOCKED</text>' : pips) + '</g>';
  }

  function lock(x, y) {
    return '<g transform="translate(' + (x - 9) + ' ' + (y - 11) + ')"><path d="M4 9V6a5 5 0 0 1 10 0v3" fill="none" stroke="#e9dcc3" stroke-width="2.6"/><rect x="1" y="8.5" width="16" height="13" rx="2.5" fill="#4f8cff" stroke="#0c1a33" stroke-width="2"/><circle cx="9" cy="14" r="2" fill="#0c1a33"/></g>';
  }
  const OBJ_STYLE = { key: ['#4f8cff', '#0c1a33', 'KEYCARD'], stash: ['#7fcf8e', '#0e2a14', 'STASH'], survivor: ['#f2f2f2', '#2a2a2a', 'SURVIVOR'] };
  function objIcon(type, x, y) {
    if (type === 'key') return '<g transform="translate(' + x + ' ' + y + ')"><circle cx="15" cy="15" r="24" fill="#4f8cff" opacity=".22"/><rect x="2" y="5" width="26" height="19" rx="3" fill="#4f8cff" stroke="#0c1a33" stroke-width="2.5" transform="rotate(-12 15 15)"/><rect x="5" y="10" width="8" height="6" rx="1" fill="#e8c35a" transform="rotate(-12 15 15)"/><path d="M16 11h9M16 15h7" stroke="#0c1a33" stroke-width="2" transform="rotate(-12 15 15)"/></g>';
    if (type === 'stash') return '<g transform="translate(' + x + ' ' + y + ')"><circle cx="15" cy="15" r="24" fill="#7fcf8e" opacity=".2"/><rect x="2" y="3" width="26" height="25" rx="2" fill="#3f6b48" stroke="#0e2a14" stroke-width="2.5"/><path d="M15 3v25" stroke="#0e2a14" stroke-width="2"/><path d="M6 8h5M6 12h5M19 8h5M19 12h5" stroke="#9fd8a9" stroke-width="1.6"/><circle cx="12.5" cy="18" r="1.6" fill="#e8c35a"/><circle cx="17.5" cy="18" r="1.6" fill="#e8c35a"/></g>';
    return '<g transform="translate(' + x + ' ' + y + ')"><circle cx="15" cy="15" r="24" fill="#fff" opacity=".16"/><circle cx="15" cy="15" r="15" fill="#2a2a2a" stroke="#f2f2f2" stroke-width="2.5"/><circle cx="15" cy="10.5" r="4.2" fill="#f2f2f2"/><path d="M7 24c1-5 4-7 8-7s7 2 8 7" fill="#f2f2f2"/><text x="15" y="-4" text-anchor="middle" font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700" font-size="11" fill="#ff6a5a">SOS</text></g>';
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
    const railAway = c => !S.editor && trainAway(S, c);
    const rg = (cell, svg) => (S.map.cells[cell].t === 'rail' ? '<g class="onrail tk' + tkOf(S, cell) + '">' + svg + '</g>' : svg);
    S.breaches.forEach(b => { if (railAway(b.cell)) return; const [r, c] = rc(b.cell); o += rg(b.cell, breach(b.cell, c * U, r * U, b.active)); });
    // Spawn points are a surprise: only the editor shows them.
    if (S.editor) (S.spawns || []).forEach(p => {
      if (p.used) return;
      const [r, c] = rc(p.cell), AB = { shambler: 'SH', sprinter: 'SP', brute: 'BR', behemoth: 'BH' };
      const sub = p.mix ? Object.keys(AB).filter(t => p.mix[t] > 0).map(t => p.mix[t] + ' ' + AB[t]).join(' ') : '';
      o += spawnPt(c * U, r * U, p.act, p.where === 'open' ? 'START' : p.act ? 'AMBUSH' : 'SPAWN', sub);
    });
    (S.barricades || []).forEach(b => { const [r, c] = rc(b.cell); o += barricade(c * U, r * U, b.hp, S.map.cells[b.cell].t === 'rail', S.map.cells[b.cell].t === 'rail' ? tkDir(S, b.cell) === 'v' : S.map.railDir === 'v'); });
    if (S.exit >= 0) o += exit(S, S.exit);
    const away = railAway; // rode off with the train
    S.crates.forEach(cr => { if (!cr.taken && !away(cr.cell)) { const [r, c] = rc(cr.cell); o += rg(cr.cell, crate(c * U + 64, r * U + 6) + '<g font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700"><rect x="' + (c * U + 56) + '" y="' + (r * U + 39) + '" width="46" height="15" rx="3" fill="#e8b13a"/><text x="' + (c * U + 79) + '" y="' + (r * U + 50.5) + '" text-anchor="middle" font-size="11" fill="#2a1d06" letter-spacing="1">CRATE</text></g>'); } });
    (S.objs || []).forEach(ob => {
      if (ob.done || away(ob.cell)) return;
      const [r, c] = rc(ob.cell), st = OBJ_STYLE[ob.type] || OBJ_STYLE.stash, lab = st[2], wd = lab.length * 7 + 10;
      o += rg(ob.cell, objIcon(ob.type, c * U + 64, r * U + 6) + '<g font-family="Barlow Condensed,Arial Narrow,sans-serif" font-weight="700"><rect x="' + (c * U + 96 - wd) + '" y="' + (r * U + 39) + '" width="' + wd + '" height="15" rx="3" fill="' + st[0] + '"/><text x="' + (c * U + 96 - wd / 2) + '" y="' + (r * U + 50.5) + '" text-anchor="middle" font-size="11" fill="' + st[1] + '" letter-spacing="1">' + lab + '</text></g>');
    });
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
    const r = DZ_CONTENT.roster.find(x => x.id === sc.id) || (DZ_CONTENT.npcs || {})[sc.id] || {};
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

  function emptied(x, y) {
    return '<g transform="translate(' + x + ' ' + y + ')" opacity=".85"><path d="M2 8h22v14H2z" fill="#4a3a2a" stroke="#1a120b" stroke-width="2"/><path d="M2 8l-2 -7h14l10 7" fill="#6b5338" stroke="#1a120b" stroke-width="2" stroke-linejoin="round"/><path d="M7 15h12" stroke="#1a120b" stroke-width="2"/></g>';
  }

  /* ---------- map key ---------- */
  function keyItem(kind) {
    const vb = '0 0 100 100';
    const wrap = inner => '<svg viewBox="' + vb + '" aria-hidden="true">' + inner + '</svg>';
    switch (kind) {
      case 'roof': return wrap('<rect width="100" height="100" fill="url(#pGravel)"/><rect width="100" height="10" fill="#47413b"/><rect x="34" y="34" width="32" height="26" rx="2" fill="#62666a" stroke="#26282a" stroke-width="2"/><circle cx="46" cy="47" r="8" fill="#3a3d40"/>');
      case 'hall': return wrap('<rect width="100" height="100" fill="url(#pLino)"/><rect width="100" height="8" fill="#000" opacity=".22"/><rect y="92" width="100" height="8" fill="#000" opacity=".22"/><rect x="0" y="0" width="100" height="5" fill="#1a1411"/><rect x="0" y="95" width="100" height="5" fill="#1a1411"/><rect x="24" y="38" width="46" height="20" rx="3" fill="#c9cfd2" stroke="#3a4045" stroke-width="2"/>');
      case 'looted': return wrap('<rect width="100" height="100" fill="url(#pChecker)"/><rect width="100" height="100" fill="#000" opacity=".3"/><g transform="translate(26 30) scale(1.9)">' + emptied(0, 0).replace('opacity=".85"', '') + '</g>');
      case 'floor': return wrap('<rect width="100" height="100" fill="url(#pChecker)"/><g>' + PIECES.diner[0]() + '</g>');
      case 'street': return wrap('<rect width="100" height="100" fill="url(#pAsph)"/><rect width="100" height="16" fill="url(#pWalk)"/><line x1="0" y1="16" x2="100" y2="16" stroke="#8a847a" stroke-width="3"/>');
      case 'key': return wrap('<rect width="100" height="100" fill="#2b2420"/>' + objIcon('key', 35, 30).replace('translate(', 'translate(') );
      case 'stash': return wrap('<rect width="100" height="100" fill="#2b2420"/>' + objIcon('stash', 35, 32));
      case 'survivor': return wrap('<rect width="100" height="100" fill="#2b2420"/>' + objIcon('survivor', 35, 38));
      case 'spawn': return wrap('<rect width="100" height="100" fill="url(#pLino)"/>' + spawnPt(0, 0));
      case 'barricade': return wrap('<rect width="100" height="100" fill="url(#pAsph)"/>' + barricade(0, 0, 4, false, false));
      case 'rail': return wrap('<rect width="100" height="100" fill="url(#pGravel)"/>' + [0, 1, 2, 3, 4].map(k => '<rect x="' + (6 + k * 20) + '" y="14" width="9" height="72" fill="#4a3826"/>').join('') + '<rect y="30" width="100" height="6" fill="#9aa3ab"/><rect y="64" width="100" height="6" fill="#9aa3ab"/>');
      case 'train': return wrap('<rect width="100" height="100" fill="#2b2420"/><rect x="5" y="14" width="90" height="72" rx="12" fill="#8c98a2" stroke="#1d242a" stroke-width="3"/><rect x="5" y="18" width="90" height="6" fill="#c0392b"/><rect x="30" y="16" width="40" height="14" fill="#14110e" stroke="#e8b13a" stroke-width="3"/><rect x="30" y="70" width="40" height="14" fill="#14110e" stroke="#e8b13a" stroke-width="3"/>');
      case 'locked': return wrap('<rect width="100" height="100" fill="#2b2420"/><rect x="0" y="45" width="22" height="10" fill="#1a1411"/><rect x="78" y="45" width="22" height="10" fill="#1a1411"/><rect x="20" y="44" width="60" height="12" fill="#5d6670" stroke="#1b2026" stroke-width="2"/>' + lock(50, 50));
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

  // The trains on their own layer, so the page can slide each one in and out. tk: just that track's train
  // (undefined: every train that's in). force: draw it even if it's away (pulling out).
  function train(S, force, tk) {
    const T = tracksOf(S);
    if (!T.length) return '';
    const draw = k => (force || !trainAway(S, T[k].cars[0] && T[k].cars[0][0] != null ? T[k].cars[0][0] : 0) ? trainCars(S, k) : '');
    if (tk != null) return T[tk] ? draw(tk) : '';
    return T.map((t, k) => draw(k)).join('');
  }
  g.DZ_ART = { U, defs, ground, walls, marks, light, portrait, keyItem, train };
})(typeof globalThis !== 'undefined' ? globalThis : this);
