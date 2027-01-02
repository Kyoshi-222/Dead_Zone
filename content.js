/* Dead Zone — content pack v0.29.2
   Everything the rules engine plays with lives here as plain data.
   To reskin or expand the game, edit or replace this file: new gear, enemy types,
   perks, scavengers, map blocks and ops need no engine changes unless they bring a
   brand-new rule (then add a hook in engine.js). */
(function (g) {
  const C = {};

  C.meta = { name: 'Dead Zone', version: '0.29.2' };

  /* Heat: one track per scavenger. Kills and objectives raise it; each tier unlocks
     something, and the hottest living scavenger sets how hard the surges hit. */
  /* End-of-op grade by share of the squad that escaped. */
  C.grades = [{ min: 1, id: 'S', label: 'Everyone made it out' }, { min: 0.75, id: 'A', label: 'Light losses' },
    { min: 0.5, id: 'B', label: 'Heavy losses' }, { min: 0.01, id: 'C', label: 'Barely made it' }];

  C.heat = {
    tiers: [
      { id: 'I',   label: 'Cold',    min: 0,  color: '#8fa3ad' },
      { id: 'II',  label: 'Warm',    min: 7,  color: '#e2b33c' },
      { id: 'III', label: 'Hot',     min: 19, color: '#e8742c' },
      { id: 'IV',  label: 'Burning', min: 43, color: '#d8322a' }
    ],
    baseActions: 3,
    maxHp: 3
  };

  /* The Hollow.
     tough: a single hit of at least this damage kills outright.
     hp: smaller hits chip this many points off instead, one point per damage, and the wounds stay
         (Brute: 4 pistol hits or 1 axe hit; Behemoth: 6 hits of damage 1, 3 of damage 2, or 1 of damage 3).
     regen: wounds heal fully at the end of each round, so chipping only counts if you finish it that round.
     hitOrder: lower = takes ranged hits first (Season-1 style: Shamblers, then the big ones, then Sprinters). */
  C.hollows = {
    shambler: { name: 'Shambler', tough: 1, hp: 1, acts: 1, heat: 1, hitOrder: 1, limit: 36, desc: 'Slow and endless.' },
    sprinter: { name: 'Sprinter', tough: 1, hp: 1, acts: 2, heat: 1, hitOrder: 3, limit: 14, desc: 'Acts twice each Hollow phase.' },
    brute:    { name: 'Brute',    tough: 2, hp: 4, regen: true, acts: 1, heat: 1, hitOrder: 2, limit: 8,  desc: 'Damage 2+ kills in one hit. Otherwise chip its 4 HP down in a single round, or it heals.' },
    behemoth: { name: 'Behemoth', tough: 3, hp: 6, regen: true, acts: 1, heat: 5, hitOrder: 2, limit: 1,  desc: 'Damage 3+ or fire kills in one hit. Otherwise chip its 6 HP down in a single round, or it heals. Only one at a time.' },
    // A fallen scavenger, risen. Hunts the squad by path even in silence, carries their gear, keeps a trace of who
    // they were (from their starting perk). Gunfire hits it last, melee first.
    fallen:   { name: 'Fallen',   tough: 2, hp: 2, acts: 1, heat: 1, hitOrder: 4, limit: 99, desc: 'A fallen scavenger, risen. 2 HP that never heal; a damage-2 hit kills it. Hunts the squad even in silence. Kill it to get their gear back.' }
  };
  /* What a Fallen keeps of who it was, by the scavenger's starting perk. */
  C.fallenTraces = {
    sprint: 'moves two zones per phase', tough: 'shrugs off the first hit each round', locksmith: 'opens doors',
    medic: 'heals a wounded Hollow beside it each round', steadyAim: 'is hit first by gunfire', scrounger: 'drops an extra item when killed'
  };

  /* Gear. kind: melee | ranged | util | junk.
     dice / acc (hits on acc+) / dmg / range [min,max] / dual (two in hands = double dice)
     loud: attack makes Racket.  door: 'quiet' | 'loud' (can open doors).  */
  C.gear = {
    skillet:  { name: 'Skillet',      kind: 'melee',  dice: 1, acc: 4, dmg: 1 },
    crowbar:  { name: 'Crowbar',      kind: 'melee',  dice: 1, acc: 4, dmg: 1, door: 'quiet' },
    fire_axe: { name: 'Fire Axe',     kind: 'melee',  dice: 1, acc: 4, dmg: 2, door: 'loud' },
    machete:  { name: 'Machete',      kind: 'melee',  dice: 1, acc: 3, dmg: 1, dual: true },
    bat:      { name: 'Ball Bat',     kind: 'melee',  dice: 2, acc: 5, dmg: 1 },
    katana:   { name: 'Katana',       kind: 'melee',  dice: 2, acc: 4, dmg: 1 },
    sledge:   { name: 'Sledgehammer', kind: 'melee',  dice: 1, acc: 5, dmg: 3, door: 'loud' },
    chainsaw: { name: 'Chainsaw',     kind: 'melee',  dice: 5, acc: 5, dmg: 2, loud: true, door: 'loud' },
    pistol:   { name: 'Pistol',       kind: 'ranged', dice: 1, acc: 4, dmg: 1, range: [0, 1], dual: true, loud: true },
    shotgun:  { name: 'Shotgun',      kind: 'ranged', dice: 2, acc: 4, dmg: 2, range: [0, 1], loud: true },
    rifle:    { name: 'Hunting Rifle',kind: 'ranged', dice: 1, acc: 3, dmg: 1, range: [1, 3], loud: true },
    smg:      { name: 'SMG',          kind: 'ranged', dice: 3, acc: 5, dmg: 1, range: [0, 1], dual: true, loud: true },
    molotov:  { name: 'Molotov',      kind: 'ranged', fire: true, range: [0, 1], loud: true, consumed: true,
                note: 'Burns everything in the zone: every Hollow dies, scavengers there take 2 wounds. Blows a car with gas at once. Lights gas.' },
    flashlight:{ name: 'Flashlight',  kind: 'util',   note: 'Scavenge draws one extra card (anywhere in inventory).' },
    keycard:  { name: 'Keycard',      kind: 'key', note: 'Opens a padlocked building: use it on one of its doors (1 action). If the carrier falls, it stays on their body for someone to fetch.' },
    bandage:  { name: 'Bandage',      kind: 'util',   heal: 1, consumed: true, note: 'Action: heal 1 wound on a scavenger in your zone.' },
    medkit:   { name: 'Medkit',       kind: 'util',   heal: 3, consumed: true, note: 'Action: heal every wound on a scavenger in your zone.' },
    alarm:    { name: 'Alarm Clock',  kind: 'ranged', lure: 3, range: [1, 3], consumed: true,
                note: 'Throw it 1\u20133 zones: it rings (3 Racket) and pulls Hollow that can\u2019t see anyone.' },
    beans:    { name: 'Canned Beans', kind: 'junk',   note: 'Useless. Probably.' },
    // Gas cans: the number is how much gas is in it (holds 2). Fill one from a car, pour it as a trail, fuel a
    // generator, or drop it and shoot it: a can with gas goes up like a Molotov.
    gascan0:  { name: 'Gas Can (empty)', kind: 'util', gas: 0, note: 'Fill it at a car (1 action per gas, holds 2).' },
    gascan1:  { name: 'Gas Can (1 gas)', kind: 'util', gas: 1, note: 'Pour a 3-zone trail, fuel a generator, or drop it and shoot it.' },
    gascan2:  { name: 'Gas Can (full)',  kind: 'util', gas: 2, note: 'Pour a 3-zone trail (uses 1 gas), fuel a generator, or drop it and shoot it.' }
  };
  C.canFor = n => 'gascan' + Math.max(0, Math.min(2, n));
  // a keycard in play is 'keycard:<objective>': every lookup of one finds the Keycard entry
  C.gear = new Proxy(C.gear, { get: (t, k) => (k in t ? t[k] : (typeof k === 'string' && k.startsWith('keycard:') ? t.keycard : undefined)) });

  /* Loot by building kind. Each room (zone) can be scavenged once, drawing from its building's table.
     tag: shown on the roof so players know what's inside. 'ambush' is not an item: a Shambler lunges
     out and the search ends (if nothing was found yet, the room can be tried again).
     safe: opening the building doesn't wake anything. */
  C.loot = {
    police:     { tag: 'Guns',  items: { pistol: 4, shotgun: 3, smg: 2, rifle: 2, flashlight: 1, bandage: 1, ambush: 3 } },
    hospital:   { tag: 'Meds',  items: { bandage: 4, medkit: 3, flashlight: 1, alarm: 1, ambush: 3 } },
    pharmacy:   { tag: 'Meds',  items: { bandage: 5, medkit: 2, flashlight: 1, beans: 1, ambush: 2 } },
    garage:     { tag: 'Tools', items: { crowbar: 3, fire_axe: 2, sledge: 2, chainsaw: 1, molotov: 1, flashlight: 1, gascan0: 2, ambush: 2 } },
    autoshop:   { tag: 'Tools', items: { crowbar: 2, sledge: 2, chainsaw: 2, molotov: 2, flashlight: 1, gascan0: 2, ambush: 2 } },
    warehouse:  { tag: 'Tools', items: { crowbar: 2, fire_axe: 2, machete: 2, sledge: 1, chainsaw: 1, flashlight: 2, gascan0: 1, ambush: 3 } },
    bar:        { tag: 'Fire',  items: { molotov: 4, bat: 2, pistol: 1, shotgun: 1, beans: 1, ambush: 2 } },
    diner:      { tag: 'Lures', items: { alarm: 2, skillet: 2, machete: 2, molotov: 1, beans: 2, ambush: 2 } },
    grocery:    { tag: 'Lures', items: { alarm: 3, bandage: 2, machete: 1, bat: 1, beans: 2, ambush: 2 } },
    house:      { tag: 'Mixed', items: { bat: 2, pistol: 1, rifle: 1, katana: 1, crowbar: 1, bandage: 2, alarm: 1, beans: 2, ambush: 2 } },
    school:     { tag: 'Mixed', items: { bat: 3, alarm: 2, flashlight: 1, bandage: 2, beans: 1, ambush: 2 } },
    church:     { tag: 'Mixed', items: { bandage: 3, katana: 1, flashlight: 1, alarm: 1, beans: 2, ambush: 1 } },
    office:     { tag: 'Junk',  items: { flashlight: 2, alarm: 2, beans: 3, bandage: 1, ambush: 2 } },
    laundromat: { tag: 'Junk',  items: { beans: 3, flashlight: 1, bandage: 1, alarm: 1, ambush: 2 } },
    safehouse:  { tag: 'Safe',  safe: true, items: { bandage: 2, medkit: 1, beans: 2 } }
  };
  C.lootTagInfo = { Guns: 'guns and ammo', Meds: 'bandages and medkits', Tools: 'axes, crowbars, chainsaws, gas cans', Fire: 'Molotovs', Lures: 'alarm clocks to pull the Hollow away',
    Mixed: 'a bit of everything', Junk: 'mostly junk', Safe: 'a quiet place to hole up' };

  /* Legacy shared scavenge deck (only used by old saves). */
  C.scavengeDeck = {
    crowbar: 2, fire_axe: 2, machete: 3, bat: 2, katana: 1, sledge: 1, chainsaw: 1,
    pistol: 3, shotgun: 2, rifle: 2, smg: 2, molotov: 2,
    flashlight: 2, bandage: 3, beans: 2, ambush: 4
  };

  /* Perks. Effects are read by the engine through flags; 'action' perks add a button. */
  C.perks = {
    extraAction:  { name: '+1 Action',       desc: 'One more action every turn.' },
    freeMove:     { name: 'Free Move',       desc: 'Your first Move each turn costs no action.' },
    freeMelee:    { name: 'Free Melee',      desc: 'Your first Melee each turn costs no action.' },
    freeRanged:   { name: 'Free Shot',       desc: 'Your first Ranged attack each turn costs no action.' },
    freeScavenge: { name: 'Free Scavenge',   desc: 'Your Scavenge costs no action.' },
    meleeDie:     { name: '+1 Die: Melee',   desc: 'Melee weapons roll one extra die.' },
    rangedDie:    { name: '+1 Die: Ranged',  desc: 'Ranged weapons roll one extra die.' },
    meleeDmg:     { name: '+1 Damage: Melee',desc: 'Melee hits do one more damage.' },
    steadyAim:    { name: 'Steady Aim',      desc: 'Ranged dice hit on one less (minimum 2+).' },
    lucky:        { name: 'Lucky',           desc: 'Missed dice are rerolled once per attack.' },
    slippery:     { name: 'Slippery',        desc: 'Leaving a zone with Hollows costs no extra actions.' },
    sprint:       { name: 'Sprint',          desc: 'A Move can go up to 2 zones (stops on entering Hollows).' },
    tough:        { name: 'Tough',           desc: 'Ignore the first wound each Hollow phase.' },
    medic:        { name: 'Medic',           desc: 'Action: heal 1 wound on a scavenger in your zone.' },
    locksmith:    { name: 'Locksmith',       desc: 'Key to the city: opens doors without a tool, silently; picks a padlocked building (3 actions); sabotages a car and works a terminal for 1 action.' },
    scrounger:    { name: 'Scrounger',       desc: 'Scavenge draws one extra card.' }
  };

  /* Starter kit: dealt out at random at the start of an op, as evenly as possible, on top of each
     scavenger's signature gear. With fewer scavengers than cards, some get two. */
  C.startingKit = ['fire_axe', 'crowbar', 'bat', 'pistol', 'pistol', 'skillet'];

  /* Scavengers. gear = signature gear they always start with.
     perks: start (tier I), t2, t3 choices, t4 choices */
  C.roster = [
    { id: 'rosa', look: { skin: '#c98d6b', hair: '#3b2419', style: 'long' },    name: 'Rosa',    role: 'ER nurse',        color: '#e0607e', gear: ['skillet'],
      start: 'medic',     t2: 'extraAction', t3: ['lucky', 'meleeDie'],       t4: ['tough', 'freeScavenge', 'meleeDmg'] },
    { id: 'dex', look: { skin: '#8a5a3c', hair: '#1d1714', style: 'cap' },     name: 'Dex',     role: 'Bike courier',    color: '#3fb6c8', gear: ['crowbar'],
      start: 'sprint',    t2: 'extraAction', t3: ['slippery', 'freeMove'],    t4: ['meleeDie', 'lucky', 'freeMelee'] },
    { id: 'marlowe', look: { skin: '#e0b494', hair: '#5a4535', style: 'police' }, name: 'Marlowe', role: 'Off-duty cop',    color: '#6f8cff', gear: ['pistol'],
      start: 'steadyAim', t2: 'extraAction', t3: ['rangedDie', 'freeRanged'], t4: ['tough', 'slippery', 'lucky'] },
    { id: 'jun', look: { skin: '#e3bf98', hair: '#151313', style: 'beanie' },     name: 'Jun',     role: 'Locksmith',       color: '#e8b13a', gear: ['bat'],
      start: 'locksmith', t2: 'extraAction', t3: ['freeScavenge', 'scrounger'],t4: ['slippery', 'sprint', 'lucky'] },
    { id: 'tomas', look: { skin: '#b07a55', hair: '#2a201b', style: 'bald' },   name: 'Tomas',   role: 'Bouncer',         color: '#b07cf0', gear: ['fire_axe'],
      start: 'tough',     t2: 'extraAction', t3: ['meleeDmg', 'meleeDie'],    t4: ['freeMelee', 'lucky', 'slippery'] },
    { id: 'iris', look: { skin: '#edc9a8', hair: '#b5743a', style: 'ponytail' },    name: 'Iris',    role: 'Mountain guide',  color: '#7fcf8e', gear: ['crowbar'],
      start: 'scrounger', t2: 'extraAction', t3: ['sprint', 'rangedDie'],     t4: ['steadyAim', 'freeRanged', 'freeScavenge'] }
  ];

  /* Survivors you can find and rescue on some ops. Once rescued they join the squad like any scavenger
     (same perk tracks), owned by whoever found them. Getting them out counts as a bonus objective. */
  C.npcs = {
    okafor: { id: 'okafor', look: { skin: '#6b4430', hair: '#1a1412', style: 'bald' }, name: 'Dr. Okafor', role: 'Surgeon', color: '#f0f0f0', gear: [null, null],
      start: 'medic', t2: 'extraAction', t3: ['lucky', 'freeScavenge'], t4: ['tough', 'slippery', 'meleeDie'] },
    sal: { id: 'sal', look: { skin: '#d9a982', hair: '#6b6b6b', style: 'cap' }, name: 'Sal', role: 'Line cook', color: '#ff9a5a', gear: ['skillet', null],
      start: 'tough', t2: 'extraAction', t3: ['meleeDmg', 'meleeDie'], t4: ['freeMelee', 'lucky', 'slippery'] },
    nell: { id: 'nell', look: { skin: '#f0d0b4', hair: '#c9c2b8', style: 'long' }, name: 'Nell', role: 'Retired teacher', color: '#c9a7ff', gear: [null, null],
      start: 'scrounger', t2: 'extraAction', t3: ['freeScavenge', 'lucky'], t4: ['slippery', 'sprint', 'tough'] }
  };

  /* Surge decks: each card reads one number per Heat tier (I..IV).
     spawn: put that many of a type at the breach (also used when a building is opened, one card per room).
     frenzy: every Hollow of that type acts again (no effect at tier I).  quiet: nothing comes.
     Like the original's custom piles, difficulty is just which deck you play with. */
  const spawn = (type, n, x) => Array(x || 1).fill({ spawn: type, n });
  C.surgeDecks = {
    easy: {
      name: 'Easy', desc: 'Mostly Shamblers. No Frenzy, no Behemoth, Brutes only once things heat up.',
      cards: [
        ...spawn('shambler', [1, 1, 2, 3], 8), ...spawn('shambler', [0, 1, 2, 4], 4),
        ...spawn('sprinter', [0, 0, 1, 2], 2), ...spawn('brute', [0, 0, 1, 1], 2),
        ...Array(4).fill({ quiet: true })
      ]
    },
    standard: {
      name: 'Standard', desc: 'A steady tide while you\u2019re Cold: Shamblers, the odd Sprinter or Brute. It ramps up hard with Heat.',
      cards: [
        ...spawn('shambler', [1, 2, 4, 6], 6), ...spawn('shambler', [1, 3, 5, 7], 3), ...spawn('shambler', [2, 3, 4, 6], 2),
        ...spawn('shambler', [0, 2, 3, 5], 2),
        ...spawn('sprinter', [0, 1, 2, 3], 2), ...spawn('sprinter', [1, 1, 2, 3], 1),
        ...spawn('brute', [0, 1, 2, 3], 2), ...spawn('brute', [1, 1, 2, 2], 1),
        ...spawn('behemoth', [0, 0, 1, 1], 1),
        { frenzy: 'shambler' }, { frenzy: 'sprinter' },
        ...Array(2).fill({ quiet: true })
      ]
    },
    hard: {
      name: 'Hard', desc: 'The v0.1 deck. Brutes and Sprinters from the first round, the Behemoth from Warm.',
      cards: [
        ...spawn('shambler', [1, 2, 4, 6], 4), ...spawn('shambler', [1, 3, 5, 7], 2), ...spawn('shambler', [2, 3, 4, 6], 2),
        ...spawn('sprinter', [1, 1, 2, 3], 3), ...spawn('sprinter', [1, 2, 2, 3], 2),
        ...spawn('brute', [1, 1, 2, 3], 3), ...spawn('brute', [1, 2, 2, 3], 1),
        ...spawn('behemoth', [0, 1, 1, 1], 1),
        { frenzy: 'shambler' }, ...Array(2).fill({ frenzy: 'sprinter' }), { frenzy: 'brute' },
        ...Array(2).fill({ quiet: true })
      ]
    }
  };
  C.surgeDeck = C.surgeDecks.hard.cards; // for saves made before difficulty existed

  /* Map blocks: 4x4. rooms: letter -> [display name, art kind]. Art kinds the board knows how to
     furnish: diner, pharmacy, laundromat, house, autoshop, garage, warehouse, office., '.' = street, letters = buildings (adjacent same letter = one building,
     open between its rooms). Doors: [row, col, dir] on the edge of that cell.
     Canonical orientation keeps the street along the right column and bottom row. */
  C.blocks = {
    diner: {
      name: 'Diner & Pharmacy',
      rooms: { a: ['Diner', 'diner'], b: ['Pharmacy', 'pharmacy'], c: ['Laundromat', 'laundromat'] },
      grid: ['aab.', 'aab.', 'ccc.', '....'],
      doors: [[1, 2, 'E'], [2, 1, 'S'], [1, 1, 'E'], [2, 0, 'N']]
    },
    rowhouses: {
      name: 'Row Houses',
      rooms: { a: ['Row House', 'house'], b: ['Flat', 'house'] },
      grid: ['a.b.', 'a.b.', 'a...', '....'],
      doors: [[1, 0, 'E'], [0, 2, 'W'], [1, 2, 'S']]
    },
    garages: {
      name: 'Garages',
      rooms: { a: ['Auto Shop', 'autoshop'], b: ['Garage', 'garage'], c: ['Garage', 'garage'] },
      grid: ['aaa.', '....', 'b.c.', '....'],
      doors: [[0, 1, 'S'], [2, 0, 'E'], [2, 2, 'N']]
    },
    warehouse: {
      name: 'Warehouse',
      rooms: { a: ['Warehouse', 'warehouse'], b: ['Site Office', 'office'] },
      grid: ['aaa.', 'aaa.', '..b.', '....'],
      doors: [[1, 0, 'S'], [1, 2, 'E'], [2, 2, 'W']]
    }
  };

  /* Ops (scenarios). Blocks are placed on a grid of blocks with a rotation (0..3, quarter
     turns clockwise). All cell coordinates below are [row, col] on the finished map. */
  /* ======================================================================================
     OLD TILES (v0.11–v0.12): 5×5 tiles with single-lane roads through the edge centres.
     No longer in the editor; kept so ops and saves made with them still load.
     Roads run through the centre of a tile's edges, so tiles join up in any arrangement.
     Grid legend:  .  road    ,  park (walkable)    :  parking lot (walkable)    -  alley (walkable)
                   a–f  buildings (touching zones with the same letter = one building, open between rooms)
     rooms: letter -> [name, art kind].  Doors are worked out automatically (each building gets a door
     onto the nearest road, big buildings get two); extraDoors adds doors on the tile's outer edge.
     ====================================================================================== */
  const T = (code, name, road, grid, rooms, extraDoors) => ({ code, name, road, grid, rooms, extraDoors: extraDoors || [] });
  /* Interior tiles: '_' is a hall (building corridor). Halls that reach the middle of a tile edge get a door
     there, so an interior tile opens onto a street through a door and joins other interior tiles as one corridor. */
  const HALL_EDGES = [[0, 2, 'N'], [2, 4, 'E'], [4, 2, 'S'], [2, 0, 'W']];
  const I = (code, name, grid, rooms) => T(code, name, 'Interior', grid, rooms, HALL_EDGES.filter(([r, c]) => grid[r][c] === '_'));
  const OLD_TILE_LIST = [
    T('1A', 'Crossroads', 'Crossing', ['aa.bb', 'aa.bb', '.....', 'cc.dd', 'cc.dd'],
      { a: ['Diner', 'diner'], b: ['Pharmacy', 'pharmacy'], c: ['Laundromat', 'laundromat'], d: ['Corner Bar', 'bar'] }),
    T('1B', 'Church Square', 'Crossing', [',,.aa', ',,.aa', '.....', 'bb.,,', 'bb.,,'],
      { a: ['Church', 'church'], b: ['Row House', 'house'] }),
    T('2A', 'Main Street', 'Straight', ['aa.bb', 'aa.bb', 'cc.bb', 'cc.dd', 'ee.dd'],
      { a: ['Grocery', 'grocery'], b: ['School', 'school'], c: ['Apartment', 'house'], d: ['Office', 'office'], e: ['Garage', 'garage'] }),
    T('2B', 'Hospital Row', 'Straight', ['::.aa', '::.aa', '::.aa', 'bb.,,', 'bb.,,'],
      { a: ['Clinic', 'hospital'], b: ['Bar', 'bar'] }),
    T('3A', 'Warehouse Junction', 'T-junction', ['aaabb', 'aaabb', '.....', 'cc.dd', 'cc.dd'],
      { a: ['Warehouse', 'warehouse'], b: ['Site Office', 'office'], c: ['Garage', 'garage'], d: ['Auto Shop', 'autoshop'] }),
    T('3B', 'Precinct Junction', 'T-junction', ['aa,bb', 'aa,bb', '.....', 'cc.::', 'cc.::'],
      { a: ['Police Station', 'police'], b: ['Bank', 'office'], c: ['Diner', 'diner'] }),
    T('4A', 'Corner Block', 'Corner', ['aa.bb', 'aa.bb', 'aa...', 'ccddd', 'ccddd'],
      { a: ['Apartment', 'house'], b: ['Bar', 'bar'], c: ['Garage', 'garage'], d: ['Auto Shop', 'autoshop'] }),
    T('4B', 'Corner Lot', 'Corner', ['::.aa', '::.aa', '::...', 'bbbcc', 'bbbcc'],
      { a: ['Pharmacy', 'pharmacy'], b: ['Warehouse', 'warehouse'], c: ['Office', 'office'] }),
    T('5A', 'Cul-de-sac', 'Dead end', ['aa.bb', 'aa.bb', 'c...d', 'ccedd', 'ccedd'],
      { a: ['Corner Store', 'grocery'], b: ['House', 'house'], c: ['House', 'house'], d: ['House', 'house'], e: ['Garage', 'garage'] }),
    T('5B', 'Dead-End Alley', 'Dead end', ['aa-bb', 'aa-bb', 'cc-bb', 'cc-dd', 'ccedd'],
      { a: ['Bar', 'bar'], b: ['Apartment', 'house'], c: ['Pharmacy', 'pharmacy'], d: ['Office', 'office'], e: ['Shed', 'garage'] }),
    T('6A', 'Plaza', 'Crossing', ['aa.bb', 'a,,,b', '.,,,.', 'c,,,d', 'cc.dd'],
      { a: ['Cafe', 'diner'], b: ['Bank', 'office'], c: ['Chapel', 'church'], d: ['Clinic', 'hospital'] }),
    T('6B', 'Market Square', 'Crossing', ['aa.bb', 'a:::b', '.:::.', 'c:::d', 'cc.dd'],
      { a: ['Grocery', 'grocery'], b: ['Pharmacy', 'pharmacy'], c: ['Bar', 'bar'], d: ['Laundromat', 'laundromat'] }),
    T('7A', 'Housing Block', 'Closed block', ['aabbb', 'a,,,b', 'c,,,d', 'c,,,d', 'ccddd'],
      { a: ['House', 'house'], b: ['Apartment', 'house'], c: ['School', 'school'], d: ['Office', 'office'] },
      [[0, 2, 'N'], [2, 4, 'E'], [4, 2, 'S'], [2, 0, 'W']]),
    T('7B', 'City Park', 'Open', [',,,,,', ',,,,,', ',,a,,', ',,,,,', ',,,,,'],
      { a: ['Restrooms', 'house'] }),
    T('8A', 'Shopfronts', 'Straight', ['aa.bb', 'cc.bb', 'cc.dd', 'ee.dd', 'ee.ff'],
      { a: ['Pharmacy', 'pharmacy'], b: ['Police Post', 'police'], c: ['Diner', 'diner'], d: ['Bar', 'bar'], e: ['Laundromat', 'laundromat'], f: ['Garage', 'garage'] }),
    T('8B', 'Supermarket', 'Straight', ['aa.::', 'aa.::', 'bb.cc', 'bb.cc', 'bb.cc'],
      { a: ['Bank', 'office'], b: ['Supermarket', 'grocery'], c: ['Clinic', 'hospital'] }),
    T('9A', 'School Junction', 'T-junction', ['aa.bb', 'aa.bb', '.....', 'ccddd', 'ccddd'],
      { a: ['House', 'house'], b: ['Diner', 'diner'], c: ['Garage', 'garage'], d: ['School', 'school'] }),
    T('9B', 'Gas Station', 'T-junction', ['::.aa', '::.aa', '.....', 'bbbcc', 'bbbcc'],
      { a: ['Gas Station', 'autoshop'], b: ['Warehouse', 'warehouse'], c: ['Garage', 'garage'] }),
    T('10A', 'Twin Towers', 'Straight', ['aabbb', 'aabbb', '.....', 'ccddd', 'ccddd'],
      { a: ['Lobby', 'office'], b: ['Offices', 'office'], c: ['Apartments', 'house'], d: ['Gym', 'school'] }),
    T('10B', 'Railyard', 'Straight', [':::::', 'aa:bb', '.....', 'cc:dd', ':::::'],
      { a: ['Depot', 'warehouse'], b: ['Shed', 'garage'], c: ['Shed', 'garage'], d: ['Yard Office', 'office'] }),
    T('11A', 'Firehouse Corner', 'Corner', ['aaabb', 'aaabb', 'aa...', 'cc.dd', 'cc.dd'],
      { a: ['Fire Station', 'garage'], b: ['Office', 'office'], c: ['House', 'house'], d: ['Bar', 'bar'] }),
    T('11B', 'Back Alleys', 'Corner', ['aa-bb', 'aa-bb', 'aa...', 'cc.dd', 'cc.dd'],
      { a: ['Laundromat', 'laundromat'], b: ['Pharmacy', 'pharmacy'], c: ['Diner', 'diner'], d: ['Apartment', 'house'] }),
    T('12A', 'Hospital', 'T-junction', ['aaabb', 'aaabb', '.....', '::.cc', '::.cc'],
      { a: ['Hospital', 'hospital'], b: ['Pharmacy', 'pharmacy'], c: ['Clinic', 'office'] }),
    T('12B', 'Police HQ', 'T-junction', ['aabbb', 'aabbb', '.....', 'cc.dd', 'cc.dd'],
      { a: ['Bank', 'office'], b: ['Police HQ', 'police'], c: ['Bar', 'bar'], d: ['Diner', 'diner'] }),
    T('13A', 'Avenue Bend', 'Corner', ['aa.bb', 'aa.bb', '...bb', 'cc,dd', 'cc,dd'],
      { a: ['Diner', 'diner'], b: ['Warehouse', 'warehouse'], c: ['House', 'house'], d: ['House', 'house'] }),
    T('13B', 'Parking Garage', 'Corner', ['::.aa', '::.aa', '...aa', 'bbbcc', 'bbbcc'],
      { a: ['Auto Shop', 'autoshop'], b: ['Parking Garage', 'garage'], c: ['Office', 'office'] }),
    T('14A', 'Little Chapel', 'Dead end', ['aaabb', 'aaabb', '...bb', 'cccdd', 'cccdd'],
      { a: ['Church', 'church'], b: ['Rectory', 'house'], c: ['School', 'school'], d: ['Bar', 'bar'] }),
    T('14B', 'Truck Stop', 'Dead end', ['aabbb', 'aabbb', 'aa.::', 'cc.::', 'cc.::'],
      { a: ['Diner', 'diner'], b: ['Warehouse', 'warehouse'], c: ['Garage', 'garage'] }),
    T('15A', 'Suburb', 'Crossing', ['a,.,b', 'a,.,b', '.....', 'c,.,d', 'c,.,d'],
      { a: ['House', 'house'], b: ['House', 'house'], c: ['House', 'house'], d: ['House', 'house'] }),
    T('15B', 'Construction Site', 'Crossing', [':a.b:', '::.::', '.....', '::.::', ':c.d:'],
      { a: ['Site Office', 'office'], b: ['Shed', 'garage'], c: ['Shed', 'garage'], d: ['Porta-john', 'house'] }),
    T('16A', 'Safehouse', 'T-junction', ['aaa.b', 'aaa.b', '.....', 'cc.::', 'cc.::'],
      { a: ['Safehouse', 'safehouse'], b: ['Pawn Shop', 'police'], c: ['Garage', 'garage'] }),
    T('16B', 'Gun Store Row', 'Straight', ['aa.bb', 'aa.bb', 'aa.cc', 'dd.cc', 'dd.cc'],
      { a: ['Gun Store', 'police'], b: ['Hardware', 'garage'], c: ['Liquor Store', 'bar'], d: ['Corner Store', 'grocery'] }),
    I('17A', 'Hospital Ward', ['aa_bb', 'aa_bb', '_____', 'cc_dd', 'cc_dd'],
      { a: ['Ward', 'hospital'], b: ['Ward', 'hospital'], c: ['Supply Room', 'pharmacy'], d: ['Nurses\u2019 Station', 'hospital'] }),
    I('17B', 'Operating Wing', ['aa_bb', 'aa_bb', '_____', 'ccccc', 'ddeee'],
      { a: ['Operating Room', 'hospital'], b: ['Recovery', 'hospital'], c: ['Cafeteria', 'diner'], d: ['Linen Room', 'laundromat'], e: ['Morgue', 'hospital'] }),
    I('18A', 'Office Floor', ['aabbc', 'aabbc', '_____', 'ddeff', 'ddeff'],
      { a: ['Offices', 'office'], b: ['Offices', 'office'], c: ['Server Room', 'office'], d: ['Break Room', 'diner'], e: ['Storage', 'warehouse'], f: ['Security', 'police'] }),
    I('18B', 'Lobby', ['aa_bb', 'aa_bb', 'a____', 'cc___', 'cc_dd'],
      { a: ['Gift Shop', 'grocery'], b: ['Reception', 'office'], c: ['Security Desk', 'police'], d: ['Restrooms', 'house'] })
  ];

  /* Door placement: each building gets a door onto the best walkable neighbour inside the tile
     (roads first, then the tile's centre lines); buildings of 5+ zones get a second door on another side. */
  const isWalk = ch => ch === '.' || ch === ',' || ch === ':' || ch === '-' || ch === '_';
  function autoDoors(grid, extra) {
    const N = grid.length, D4 = [['N', -1, 0], ['E', 0, 1], ['S', 1, 0], ['W', 0, -1]], doors = [];
    const letters = [...new Set(grid.join('').replace(/[.,:\-_]/g, ''))];
    letters.forEach(l => {
      const cells = [];
      grid.forEach((row, r) => [...row].forEach((ch, c) => { if (ch === l) cells.push([r, c]); }));
      const cand = [];
      cells.forEach(([r, c]) => D4.forEach(([d, dr, dc]) => {
        const r2 = r + dr, c2 = c + dc;
        if (r2 < 0 || c2 < 0 || r2 >= N || c2 >= N) return;
        const ch = grid[r2][c2];
        if (!isWalk(ch)) return;
        const mid = (N - 1) / 2;
        const score = (ch === '.' ? 10 : ch === '-' ? 6 : 4) + (r2 === mid || c2 === mid ? 3 : 0) - (Math.abs(r - mid) + Math.abs(c - mid)) * 0.1;
        cand.push({ r, c, d, score });
      }));
      cand.sort((a, b) => b.score - a.score);
      if (cand[0]) doors.push([cand[0].r, cand[0].c, cand[0].d]);
      if (cells.length >= 5) { const two = cand.find(x => x.d !== cand[0].d && x.score >= 4); if (two) doors.push([two.r, two.c, two.d]); }
      if (!cand.length && !extra.some(([r, c]) => grid[r][c] === l)) {
        // landlocked: connect to a neighbouring building inside the tile
        for (const [r, c] of cells) {
          const n = D4.find(([d, dr, dc]) => { const ch = (grid[r + dr] || '')[c + dc]; return ch && ch !== l && !isWalk(ch); });
          if (n) { doors.push([r, c, n[0]]); break; }
        }
      }
    });
    return doors.concat(extra);
  }

  C.oldTiles = {};
  OLD_TILE_LIST.forEach(t => {
    C.oldTiles['t' + t.code.toLowerCase()] = { code: t.code, name: t.name, road: t.road, grid: t.grid, rooms: t.rooms, doors: autoDoors(t.grid, t.extraDoors), size: 5 };
  });

  /* ======================================================================================
     TILES — the map library: 4×4 city blocks, like the original Supply Run.
     Roads run along a tile's edges, one lane per tile, so two tiles side by side make a
     two-lane street between them. Turn tiles so their roads face each other; buildings
     face the map edge. Shown at rotation 0:
       Corner       road on the east and south edges   (most of a map: the four corners)
       Side         road on the south edge
       Through      roads on the north and south edges
       Three sides  roads on the west, south and east edges (the middle of a map edge)
       Island       road all round                      (the middle of a big map)
       Interior     the inside of a big building: halls ('_') on the east and south edges,
                    joining neighbouring interior tiles into one corridor. Doors on those
                    edges open onto a street, or into a neighbour's room.
     Grid legend:  .  road   ,  park   :  parking lot   -  alley   _  hall (indoors)   =  train track   ~  platform
                   a–f  buildings (touching zones with the same letter = one building)
     T4(code, name, road, grid, rooms, explicitDoors?) — doors are worked out automatically
     unless given (the original Supply Run blocks keep their exact doors).
     ====================================================================================== */
  const T4 = (code, name, road, grid, rooms, doors, extra) => ({ code, name, road, grid, rooms, doors, extra });
  const HALL_OUT = [[1, 3, 'E'], [3, 1, 'S']];
  const TILES4 = [
    // The original Supply Run blocks
    T4('1A', 'Diner & Pharmacy', 'Corner', ['aab.', 'aab.', 'ccc.', '....'],
      { a: ['Diner', 'diner'], b: ['Pharmacy', 'pharmacy'], c: ['Laundromat', 'laundromat'] }, [[1, 2, 'E'], [2, 1, 'S'], [1, 1, 'E'], [2, 0, 'N']]),
    T4('1B', 'Row Houses', 'Corner', ['a.b.', 'a.b.', 'a...', '....'],
      { a: ['Row House', 'house'], b: ['Flat', 'house'] }, [[1, 0, 'E'], [0, 2, 'W'], [1, 2, 'S']]),
    T4('2A', 'Garages', 'Corner', ['aaa.', '....', 'b.c.', '....'],
      { a: ['Auto Shop', 'autoshop'], b: ['Garage', 'garage'], c: ['Garage', 'garage'] }, [[0, 1, 'S'], [2, 0, 'E'], [2, 2, 'N']]),
    T4('2B', 'Warehouse', 'Corner', ['aaa.', 'aaa.', '..b.', '....'],
      { a: ['Warehouse', 'warehouse'], b: ['Site Office', 'office'] }, [[1, 0, 'S'], [1, 2, 'E'], [2, 2, 'W']]),
    // Corners
    T4('3A', 'Police Corner', 'Corner', ['aaa.', 'aaa.', 'b-c.', '....'],
      { a: ['Police Station', 'police'], b: ['Bail Bonds', 'office'], c: ['Bodega', 'grocery'] }),
    T4('3B', 'Clinic Corner', 'Corner', ['aa,.', 'aab.', 'ccb.', '....'],
      { a: ['Clinic', 'hospital'], b: ['Pharmacy', 'pharmacy'], c: ['Barber', 'house'] }),
    T4('4A', 'Bar Corner', 'Corner', ['a-b.', 'a-b.', 'a--.', '....'],
      { a: ['Bar', 'bar'], b: ['Liquor Store', 'bar'] }),
    T4('4B', 'Church Corner', 'Corner', ['aa,.', 'aa,.', ',,,.', '....'],
      { a: ['Church', 'church'] }),
    T4('5A', 'Gas Station', 'Corner', ['::a.', '::a.', '::b.', '....'],
      { a: ['Gas Station', 'grocery'], b: ['Service Bay', 'autoshop'] }),
    T4('5B', 'School Corner', 'Corner', ['aaa.', 'aaa.', ',,b.', '....'],
      { a: ['School', 'school'], b: ['Janitor\u2019s Shed', 'garage'] }),
    // One road
    T4('6A', 'Strip Mall', 'Side', ['abcd', 'abcd', 'abcd', '....'],
      { a: ['Grocery', 'grocery'], b: ['Laundromat', 'laundromat'], c: ['Diner', 'diner'], d: ['Pharmacy', 'pharmacy'] }),
    T4('6B', 'Apartments', 'Side', ['aaaa', 'aaaa', 'b--c', '....'],
      { a: ['Apartments', 'house'], b: ['Super\u2019s Office', 'office'], c: ['Bodega', 'grocery'] }),
    T4('7A', 'Warehouse Row', 'Side', ['aaaa', 'aaaa', 'b:::', '....'],
      { a: ['Warehouse', 'warehouse'], b: ['Loading Office', 'office'] }),
    T4('7B', 'Precinct', 'Side', ['aaaa', 'abba', 'ccca', '....'],
      { a: ['Precinct', 'police'], b: ['Armory', 'police'], c: ['Front Desk', 'office'] }),
    // Roads on two opposite edges
    T4('8A', 'Main Street', 'Through', ['....', 'abcd', 'abcd', '....'],
      { a: ['Hardware', 'garage'], b: ['Bar', 'bar'], c: ['Pawn Shop', 'police'], d: ['Clinic', 'pharmacy'] }),
    T4('8B', 'Pocket Park', 'Through', ['....', ',a,,', ',,,,', '....'],
      { a: ['Kiosk', 'grocery'] }),
    // Roads on three edges
    T4('9A', 'Gun Store', 'Three sides', ['.aa.', '.ab.', '.bb.', '....'],
      { a: ['Gun Store', 'police'], b: ['Hardware', 'garage'] }),
    T4('9B', 'Fire Station', 'Three sides', ['.aa.', '.aa.', '.bb.', '....'],
      { a: ['Fire Station', 'garage'], b: ['Bunk Room', 'house'] }),
    T4('10A', 'Motel', 'Three sides', ['.ab.', '.ab.', '.::.', '....'],
      { a: ['Motel Rooms', 'house'], b: ['Motel Office', 'office'] }),
    T4('10B', 'Drugstore', 'Three sides', ['.aa.', '.aa.', '.,,.', '....'],
      { a: ['Drugstore', 'pharmacy'] }),
    // Road all round
    T4('11A', 'Plaza', 'Island', ['....', '.,,.', '.,,.', '....'], {}),
    T4('11B', 'Diner Island', 'Island', ['....', '.aa.', '.aa.', '....'],
      { a: ['24h Diner', 'diner'] }),
    // Open ground
    T4('12A', 'Parking Lot', 'Corner', [':::.', ':::.', ':::.', '....'], {}),
    T4('12B', 'Junkyard', 'Corner', ['--a.', '-,-.', '---.', '....'],
      { a: ['Shack', 'garage'] }),
    // Building interiors: halls on the east and south edges
    T4('13A', 'Ward Wing', 'Interior', ['aab_', 'aab_', 'ccd_', '____'],
      { a: ['Ward', 'hospital'], b: ['Ward', 'hospital'], c: ['Supply Room', 'pharmacy'], d: ['Nurses\u2019 Station', 'hospital'] }, null, HALL_OUT),
    T4('13B', 'Operating Wing', 'Interior', ['abb_', 'acc_', 'ddd_', '____'],
      { a: ['Scrub Room', 'hospital'], b: ['Operating Room', 'hospital'], c: ['Recovery', 'hospital'], d: ['Morgue', 'hospital'] }, null, HALL_OUT),
    T4('14A', 'Office Wing', 'Interior', ['abb_', 'acc_', 'ddd_', '____'],
      { a: ['Offices', 'office'], b: ['Server Room', 'office'], c: ['Break Room', 'diner'], d: ['Security', 'police'] }, null, HALL_OUT),
    // Rail: track ('=') with platforms ('~') either side. Line several up in a row (all at the same
    // rotation) to run the track edge to edge and split the map.
    T4('15A', 'Station Platform', 'Rail', ['....', '~~~~', '====', '~~~~'], {}),
    T4('15B', 'Freight Yard', 'Rail', [':::a', '~~~~', '====', '~~~~'], { a: ['Freight Office', 'warehouse'] }),
    T4('14B', 'Lobby', 'Interior', ['____', '_aa_', '_bb_', '____'],
      { a: ['Gift Shop', 'grocery'], b: ['Reception', 'office'] }, null, [[1, 0, 'W'], [0, 2, 'N'], [2, 3, 'E'], [3, 1, 'S']])
  ];
  C.tiles = {};
  TILES4.forEach(t => {
    C.tiles['k' + t.code.toLowerCase()] = { code: t.code, name: t.name, road: t.road, grid: t.grid, rooms: t.rooms,
      doors: t.doors || autoDoors(t.grid, t.extra || []), size: 4 };
  });
  C.tileRoads = ['Corner', 'Side', 'Through', 'Three sides', 'Island', 'Interior', 'Rail'];

  /* Op-specific tiles: draw a whole map zone by zone, then cut it into 4×4 tiles that travel
     inside the op (op.customBlocks), so the editor can still open and change it.
     spec.grid: rows of the full map; building letters are global (A–Z, a–z) and named in spec.rooms;
     spec.doors: [row, col, dir] on the full map. Tiles are named spec.name + ' ' + position. */
  C.cutMap = function (spec) {
    const H = spec.grid.length, W = spec.grid[0].length, R = H / 4, Cn = W / 4, blocks = [], custom = {};
    const isB = ch => /[A-Za-z]/.test(ch);
    for (let tr = 0; tr < R; tr++) for (let tc = 0; tc < Cn; tc++) {
      const key = spec.id + '_' + tr + tc, map = {}, letters = 'abcdef';
      const grid = [], rooms = {};
      for (let r = 0; r < 4; r++) {
        let row = '';
        for (let c = 0; c < 4; c++) {
          const ch = spec.grid[tr * 4 + r][tc * 4 + c];
          if (isB(ch)) {
            if (!map[ch]) { map[ch] = letters[Object.keys(map).length]; rooms[map[ch]] = spec.rooms[ch]; }
            row += map[ch];
          } else row += ch;
        }
        grid.push(row);
      }
      const doors = spec.doors.filter(([r, c]) => Math.floor(r / 4) === tr && Math.floor(c / 4) === tc).map(([r, c, d]) => [r - tr * 4, c - tc * 4, d]);
      custom[key] = { code: 'Op', name: spec.name + ' ' + (tr * Cn + tc + 1), road: 'Custom', grid, rooms, doors, size: 4 };
      blocks.push({ block: key, rot: 0, at: [tr, tc] });
    }
    return { blocks, customBlocks: custom, size: [R, Cn], tileSize: 4 };
  };

  /* Ops (scenarios), built from the tile library. Tiles are placed on a grid of tile slots with a
     rotation (0..3, quarter turns clockwise). All cell coordinates are [row, col] on the finished map. */
  /* Ops. Maps are tiles placed on a grid (rot = quarter turns clockwise); cell coordinates are
     [row, col] on the finished map. Objectives beyond crates go in `objectives`:
       { type: 'key', cell, locks: [r, c] }        keycard; every door of the building at `locks` is padlocked until it's taken
       { type: 'stash', cell, name, reward: [...] } bonus: gear for whoever opens it
       { type: 'survivor', cell, who }              bonus: rescue (they join the squad), then get them out
     Breaches can wake on a crate (activateOnCrate: index) or an objective (activateOnObj: index). */
  const TTB = {
    id: 'ttb', name: 'Hospital Block',
    grid: [
      '............',
      '............',
      'A___B..LMNNN',
      'A___B..LMNNN',
      'CC_DE.._____',
      'CC_DE..O_PPP',
      '_____..O_PPP',
      'FF_GH..O_QQQ',
      'II_JK..R_SSS',
      'II_JK..R_SSS',
      '............',
      '............'
    ],
    rooms: {
      A: ['Gift Shop', 'grocery'], B: ['Security', 'police'], C: ['Ward', 'hospital'], D: ['Morgue', 'hospital'], E: ['Cold Store', 'hospital'],
      F: ['Operating Room', 'hospital'], G: ['Scrub Room', 'hospital'], H: ['Drug Locker', 'pharmacy'], I: ['Cafeteria', 'diner'], J: ['Recovery', 'hospital'], K: ['Chapel', 'church'],
      L: ['Bunk Room', 'house'], M: ['Locker Room', 'garage'], N: ['Engine Bay', 'garage'], O: ['Station Kitchen', 'diner'], P: ['Gear Room', 'garage'], Q: ['Watch Office', 'office'],
      R: ['Training Room', 'school'], S: ['Workshop', 'autoshop']
    },
    doors: [[2, 0, 'E'], [3, 4, 'W'], [2, 2, 'N'], [4, 1, 'E'], [5, 0, 'S'], [5, 3, 'W'], [4, 3, 'E'], [6, 4, 'E'], [7, 1, 'N'], [7, 3, 'N'], [7, 4, 'N'],
      [8, 1, 'E'], [9, 3, 'W'], [8, 4, 'W'], [3, 7, 'S'], [3, 8, 'S'], [3, 9, 'S'], [4, 7, 'W'], [5, 7, 'E'], [5, 9, 'W'], [7, 9, 'W'], [8, 7, 'E'], [8, 9, 'W'], [9, 8, 'S']]
  };

  const NIGHT = {
    id: 'nt', name: 'Station',
    grid: [
      'AAA_BBBBCCC_',
      'AAA_BBBBCCC_',
      '____________',
      'D_EEFFGGHHII',
      '~~~~~~~~~~~~',
      '============',
      '~~~~~~~~~~~~',
      '............',
      '............',
      'JJJ.KKK.LLLL',
      'JJJ.KKK.LLLL',
      'JJJ.KKK.LLLL'
    ],
    rooms: {
      A: ['Ticket Office', 'office'], B: ['Waiting Room', 'house'], C: ['Newsstand', 'grocery'], D: ['Janitor', 'garage'], E: ['Lost & Found', 'house'],
      F: ['Station Caf\u00e9', 'diner'], G: ['Restrooms', 'laundromat'], H: ['Security Post', 'police'], I: ['Staff Room', 'office'],
      J: ['Hardware Store', 'garage'], K: ['Pharmacy', 'pharmacy'], L: ['Bar', 'bar']
    },
    doors: [[1, 2, 'S'], [1, 5, 'S'], [1, 9, 'S'], [3, 0, 'N'], [3, 2, 'N'], [3, 4, 'N'], [3, 6, 'N'], [3, 8, 'N'], [3, 10, 'N'], [4, 1, 'N'],
      [9, 1, 'N'], [9, 5, 'N'], [9, 9, 'N'], [10, 8, 'W']]
  };

  const GRID = {
    id: 'gl', name: 'Gridlock',
    grid: [
      'AAAA..BBCC::',
      'AAAA..BBCC::',
      'DDDD..BBEE::',
      'DDDD..BBEE::',
      '............',
      '............',
      'FFF:..GGHHHH',
      'FFF:..GGHHHH',
      'III:..JJKKKK',
      'III:..JJKKKK',
      '::::..::::::',
      '::::..::::::'
    ],
    rooms: {
      A: ['Diner', 'diner'], B: ['Auto Shop', 'autoshop'], C: ['Gas & Go', 'grocery'], D: ['Pawn Shop', 'police'], E: ['Tire Shop', 'garage'],
      F: ['Laundromat', 'laundromat'], G: ['Bar', 'bar'], H: ['Warehouse', 'warehouse'], I: ['Garage', 'garage'], J: ['Liquor Store', 'bar'], K: ['Pharmacy', 'pharmacy']
    },
    doors: [[1, 3, 'E'], [1, 6, 'W'], [1, 9, 'E'], [3, 3, 'S'], [3, 9, 'S'], [2, 9, 'E'], [6, 2, 'E'], [6, 6, 'W'], [6, 9, 'N'],
      [8, 2, 'E'], [9, 1, 'S'], [8, 6, 'W'], [9, 7, 'S'], [9, 10, 'S']]
  };
  const SIEGE = {
    id: 'sg', name: 'Siege',
    grid: [
      'AAAABBBB..CC',
      'AAAABBBB..CC',
      'DD........CC',
      'DD........CC',
      'FF..GGGG..EE',
      'FF..GGGG..EE',
      'FF..GGGG..EE',
      'FF..GGGG..EE',
      '..........HH',
      '..........HH',
      'JJKKLLLLMMII',
      'JJKKLLLLMMII'
    ],
    rooms: {
      A: ['Bar', 'bar'], B: ['Corner Store', 'grocery'], C: ['Auto Shop', 'autoshop'], D: ['Pharmacy', 'pharmacy'], E: ['Police Box', 'police'],
      F: ['Laundromat', 'laundromat'], G: ['Apartments', 'house'], H: ['Hardware Store', 'garage'], I: ['Church', 'church'],
      J: ['Diner', 'diner'], K: ['Bookshop', 'house'], L: ['Warehouse', 'warehouse'], M: ['Pawn Shop', 'police']
    },
    doors: [[4, 5, 'N'], [7, 6, 'S'], [5, 4, 'W'], [6, 7, 'E'], [1, 2, 'S'], [1, 6, 'S'], [3, 10, 'W'], [3, 1, 'E'], [5, 10, 'W'],
      [6, 1, 'E'], [8, 10, 'W'], [9, 11, 'S'], [10, 0, 'N'], [10, 2, 'N'], [10, 5, 'N'], [10, 8, 'N']]
  };
  const RIVER = {
    id: 'rv', name: 'Riverside',
    grid: [
      'AAAABB..CCCC',
      'AAAABB..CCCC',
      'DDEEBB..FFFF',
      '............',
      '............',
      '%%%%%%##%%%%',
      '%%%%%%##%%%%',
      '............',
      '............',
      'GGGG::..HHHH',
      'GGGG::..HHHH',
      'GGGG::..HHHH'
    ],
    rooms: {
      A: ['Radio Station', 'office'], B: ['Ferry Office', 'office'], C: ['Boathouse Bar', 'bar'], D: ['Bait Shop', 'grocery'], E: ['Tackle Store', 'garage'],
      F: ['Customs House', 'police'], G: ['Marina Garage', 'garage'], H: ['Fish Market', 'diner']
    },
    doors: [[1, 2, 'S'], [2, 2, 'S'], [2, 0, 'S'], [1, 5, 'E'], [1, 8, 'W'], [2, 9, 'S'], [2, 8, 'W'], [9, 1, 'N'], [10, 3, 'E'], [9, 9, 'N'], [10, 8, 'W']]
  };
  C.ops = [
    {
      id: 'supply-run', name: 'Op 1 \u2014 Supply Run', size: [2, 2], tileSize: 4,
      brief: 'Four supply crates are stashed in the buildings around the crossroads. Grab all four, then get out along the west road.',
      tips: [
        'The crates are in the Diner, the Row House, the Auto Shop and the Warehouse, one in each corner of the map.',
        'Opening a sealed building wakes the Hollow inside: one surge per room. Be ready before you open up.',
        'Taking the Warehouse crate tears open a third breach on the east road. Consider grabbing it last.',
        'Each building\u2019s roof says what it holds. The Auto Shop has tools and fire; the Diner has alarm clocks to lure the Hollow away.'
      ],
      blocks: [{ block: 'k1a', rot: 0, at: [0, 0] }, { block: 'k1b', rot: 1, at: [0, 1] }, { block: 'k2a', rot: 3, at: [1, 0] }, { block: 'k2b', rot: 2, at: [1, 1] }],
      start: [3, 4], exit: [4, 0],
      crates: [[0, 0], [0, 7], [7, 0], [7, 7]], cratesNeeded: 4,
      breaches: [{ cell: [0, 3], active: true }, { cell: [7, 4], active: true }, { cell: [4, 7], active: false, activateOnCrate: 3, note: 'Opens when the warehouse crate is taken' }],
      loseOnAnyDeath: false
    },
    Object.assign({
      id: 'through-the-building', name: 'Op 2 \u2014 Through the Building',
      brief: 'The squad wakes up in the hospital\u2019s Recovery ward with the building overrun. Get the serum case from the Cold Store and the keycard from Security, fight out of the hospital onto the main street, then get across to the fire station: the EXIT is the engine in its padlocked Engine Bay.',
      tips: [
        'You start inside, in Recovery. Halls are open floor: long sight lines, no searching. Every room off them is sealed.',
        'The Cold Store is only reachable through the Morgue. The keycard is in Security, off the lobby.',
        'Two ways out of the hospital: the lobby doors onto the north street, or the ambulance door onto the middle street.',
        'Main street wraps around both buildings. Its breaches feed the middle street you have to cross, and it\u2019s never empty: small groups of Hollow are already out on it, in different places every game.',
        'The fire station\u2019s front door is on the middle street, its back door on the south street. The Engine Bay opens off its inside hall.',
        'Bonus: Dr. Okafor is hiding in the Operating Room, and the Gear Room has a chainsaw and an axe.',
        'Taking the serum trips the alarm: a breach opens at the east end of the north street.'
      ],
      start: [9, 3], exit: [2, 11],
      crates: [[5, 4]], cratesNeeded: 1, crateName: 'serum case',
      objectives: [
        { type: 'key', cell: [2, 4], locks: [2, 9] },
        { type: 'survivor', cell: [7, 0], who: 'okafor' },
        { type: 'stash', cell: [6, 11], name: 'gear locker', reward: ['chainsaw', 'fire_axe'] }
      ],
      breaches: [{ cell: [0, 0], active: true }, { cell: [11, 11], active: true }, { cell: [6, 0], active: true, note: 'Stairwell' },
        { cell: [0, 11], active: false, activateOnCrate: 0 }],
      crowds: 8,
      loseOnAnyDeath: false
    }, C.cutMap(TTB)),
    {
      id: 'lockdown', name: 'Op 3 \u2014 Lockdown', size: [3, 3], tileSize: 4,
      brief: 'The town\u2019s been sealed off and the supply drops landed all over it. Grab any three of the five crates and unlock the gun store, then get out along the west road. The gun store\u2019s shutters are down; its keycard is in the police station.',
      tips: [
        'Five crates, you only need three: pick the ones you can reach. They\u2019re in the Bar, the Fire Station, the Motel, the Church and the Warehouse.',
        'The keycard is in the Police Station (top left). Whoever takes it carries it: walk it to a Gun Store door and use it (1 action). The EXIT stays shut until the Gun Store is open. Inside is a bonus stash: shotgun, rifle, submachine gun.',
        'Taking the keycard trips the police alarm: a breach opens on the west road, right by the EXIT.',
        'Bonus: Sal, the cook, is holed up in the 24h Diner in the middle of town.',
        'Streets are two lanes wide here, like the Supply Run. The Hollow come in at the road ends.'
      ],
      blocks: [
        { block: 'k3a', rot: 0, at: [0, 0] }, { block: 'k9a', rot: 0, at: [0, 1] }, { block: 'k4a', rot: 1, at: [0, 2] },
        { block: 'k9b', rot: 3, at: [1, 0] }, { block: 'k11b', rot: 0, at: [1, 1] }, { block: 'k10a', rot: 1, at: [1, 2] },
        { block: 'k4b', rot: 3, at: [2, 0] }, { block: 'k10b', rot: 2, at: [2, 1] }, { block: 'k2b', rot: 2, at: [2, 2] }
      ],
      start: [8, 4], exit: [3, 0],
      crates: [[0, 10], [5, 1], [5, 10], [10, 0], [11, 11]], cratesNeeded: 3,
      objectives: [
        { type: 'key', cell: [1, 1], locks: [0, 5] },
        { type: 'stash', cell: [1, 5], name: 'gun rack', reward: ['shotgun', 'rifle', 'smg'] },
        { type: 'survivor', cell: [6, 6], who: 'sal' }
      ],
      breaches: [{ cell: [0, 4], active: true }, { cell: [11, 7], active: true }, { cell: [4, 11], active: true },
        { cell: [8, 0], active: false, activateOnObj: 0 }],
      loseOnAnyDeath: false
    },
    Object.assign({
      id: 'night-train', name: 'Op 4 \u2014 Night Train',
      brief: 'The track cuts town in two and the only way north is through a train. Grab the medical supplies from the Pharmacy, then catch the train in and take the cargo crate aboard it. Cross through the cars to the north platform, then fight down the station concourse to the street exit.',
      tips: [
        'The first train pulls in at the end of round 1 with Hollow aboard. It stays two rounds with its doors open, then pulls out, and won\u2019t leave while anyone is aboard.',
        'Once it\u2019s gone, every round ends with a die roll: on 4+ another train comes in. The cargo crate rides with it.',
        'The train\u2019s doors open on both sides every third zone. Step through and out the other side to cross.',
        'The only way off the north platform is the door at its west end, into the concourse. Expect company in there. The EXIT is at the far east end.',
        'Taking the cargo crate sets off the station alarm: Hollow start pouring out of the concourse stairwell.',
        'Bonus: Nell is hiding in the Hardware Store, and the Security Post has a gun locker.'
      ],
      start: [8, 1], exit: [0, 11],
      crates: [[11, 5], [5, 6]], cratesNeeded: 2,
      train: { first: 1, chance: 4, dir: 'E' },
      spawns: [{ cell: [3, 1], act: true }, [2, 6], [1, 11]],
      objectives: [
        { type: 'survivor', cell: [11, 0], who: 'nell' },
        { type: 'stash', cell: [3, 8], name: 'gun locker', reward: ['shotgun', 'smg'] }
      ],
      breaches: [{ cell: [11, 3], active: true }, { cell: [11, 7], active: true }, { cell: [7, 11], active: true }, { cell: [0, 3], active: false, activateOnCrate: 1, note: 'Stairwell' }],
      loseOnAnyDeath: false
    }, C.cutMap(NIGHT)),
    Object.assign({
      id: 'gridlock', name: 'Op 5 \u2014 Gridlock',
      brief: 'Main street is jammed solid. Raid the Auto Shop, the Warehouse and the Pharmacy for supplies, then push through the wall of cars at the west end of main street to the EXIT. Cars are cover, roadblocks and bombs: use all three.',
      tips: [
        'Two cars are parked across both lanes at the west end of main street. Two scavengers braced on the east side of a car can push it out of the way (1 action each per push). A wreck still blocks, so don\u2019t blow them up.',
        'Every car on the street has gas and most have alarms: one gunshot sets an alarm off (3 Racket). Sabotage one quietly (2 actions, Jun 1) or use the noise to pull the Hollow where you want them.',
        'A car with gas blows up the moment it hits 0 HP, burning its zone and blasting the eight around it, diagonals included. Fire or a Molotov sets it off at once too. Check who is standing close before you pull the trigger.',
        'A crowd is waiting in the south lot. Suck gas out of a car to spit a wick through them, or pour a trail from a gas can, then light it with any gunshot.',
        'The Garage, the Tire Shop and the Auto Shop have gas cans; there\u2019s a full one on the Gas & Go forecourt. The Bar and the Liquor Store have Molotovs.',
        'Taking the Warehouse crate opens a breach at the top of the north road.',
        'Bonus: the Pawn Shop has a gun case.'
      ],
      start: [11, 0], exit: [4, 0],
      crates: [[0, 7], [7, 11], [9, 11]], cratesNeeded: 3,
      objectives: [{ type: 'stash', cell: [2, 0], name: 'gun case', reward: ['shotgun', 'rifle'] }],
      cars: [
        { cell: [4, 2], spot: 'W', gas: 2, alarm: false }, { cell: [5, 2], spot: 'W', gas: 1, alarm: false },
        { cell: [2, 10], spot: 'C', gas: 3 }, { cell: [4, 7], spot: 'S', gas: 3 }, { cell: [5, 9], spot: 'C', gas: 3 },
        { cell: [8, 4], spot: 'E', gas: 2 }, { cell: [11, 8], spot: 'C', gas: 3, alarm: false }
      ],
      items: [{ cell: [3, 11], item: 'gascan2' }],
      spawns: [{ cell: [10, 9], mix: { shambler: 5, brute: 1 } }, { cell: [4, 9], mix: { shambler: 2 } }],
      breaches: [{ cell: [4, 11], active: true }, { cell: [11, 5], active: true }, { cell: [0, 4], active: false, activateOnCrate: 1 }],
      loseOnAnyDeath: false
    }, C.cutMap(GRID)),
    Object.assign({
      id: 'the-siege', name: 'Op 6 \u2014 The Siege',
      brief: 'A herd has your apartment block surrounded, flowing round and round the ring road. Both ways out are blocked: a barricade and a parked car on the north road, the same on the west road. Grab the supplies from the Bar and the Warehouse, then get out north. Open a road and the herd will take it too.',
      tips: [
        'The herd circles the block clockwise, 2 zones per Hollow phase. Guns do nothing to it. Fire and blasts take it apart: 1 per burning zone, 2 where a car goes up.',
        'Don\u2019t stand in its way: its front drags you in (1 wound), then it tramples you every time it moves while you\u2019re inside. Wading in, through or out of it costs 2 actions. A red HERD badge over a scavenger shows the hits coming next Hollow phase. Hollow it flows over are stuck in the crush until it passes, then they\u2019re back.',
        'At a corner it turns toward a scavenger it sees within 3 zones down a road, or toward big Racket. Left alone, it goes straight. It only turns because the barricades and the cars stop it going straight out.',
        'To open a road, burn its barricade (Molotov) and push its car aside: two scavengers braced on the ring side push it out into the side road. Open the west road and go quiet, and the herd flows out west and is gone.',
        'Open doors are a risk: when the herd passes an open door with people seen or heard inside, some peel off into the building.',
        'A blown car leaves a wreck that still blocks its lane. The herd squeezes past single file, but it won\u2019t leave by that lane.',
        'The dead rise here. Put a fallen friend down (1 action) before the round after they died is over.',
        'Bonus: Nell is hiding in the Church. The Hardware Store has two Molotovs stashed.'
      ],
      start: [5, 5], exit: [0, 9],
      crates: [[0, 1], [11, 6]], cratesNeeded: 2,
      objectives: [
        { type: 'survivor', cell: [11, 11], who: 'nell' },
        { type: 'stash', cell: [8, 11], name: 'tool chest', reward: ['molotov', 'molotov'] }
      ],
      barricades: [[1, 8], [9, 1]],
      cars: [{ cell: [2, 9], spot: 'N', gas: 2 }, { cell: [8, 2], spot: 'W', gas: 2 }, { cell: [3, 6], spot: 'C', gas: 3, alarm: false }],
      herd: { mode: 'board', cell: [2, 4], dir: 'E', size: 10, speed: 2 },
      breaches: [{ cell: [9, 0], active: true }, { cell: [0, 8], active: false, activateOnCrate: 1 }],
      loseOnAnyDeath: false
    }, C.cutMap(SIEGE)),
    Object.assign({
      id: 'raised-bridge', name: 'Op 7 \u2014 The Raised Bridge',
      brief: 'The bridge north is up and its controls are on the far bank. Get the generator running on this side, row Jun and a partner across, and lower the bridge: the EXIT stays shut until it has come down. Then get everyone over before what\u2019s coming up the south road gets there, grab the radio parts from the Radio Station and get out north.',
      tips: [
        'Lowering the bridge is an objective: the EXIT won\u2019t open until the bridge has come down, even if you raise it again afterwards.',
        'The generator powers the bridge controls. It takes a gas can: 1 gas runs it for 3 rounds, and it makes 1 Racket a round while it runs. There\u2019s an empty can by the cars; siphon gas into it (1 action per gas), then pour it in.',
        'The boat needs two aboard to row, 1 zone per action from either of them. You get in and out only at a dock, and it has no rope: once it\u2019s across, it stays there until two people row it back. Hollow can\u2019t follow you onto the water.',
        'Lowering the bridge takes the terminal worked in 2 different rounds (Jun: 1 action, anyone else: 2). It comes down at the end of the second round.',
        'The moment the bridge is down, a herd starts up the south road. It arrives 2 rounds later, heads for the bridge and crosses if it can. Raise the bridge behind you (1 working, it goes up at the end of the round) and it\u2019s stranded on the south bank. Anyone still on the bridge falls.',
        'Jun has to come on this op: he works the controls fastest.',
        'Bonus: Okafor is holed up in the Customs House on the far bank.'
      ],
      start: [8, 3], exit: [0, 7],
      crates: [[0, 1]], cratesNeeded: 1, crateName: 'radio parts', bridgeGoal: true,
      roster: { require: ['jun'] },
      objectives: [{ type: 'survivor', cell: [2, 11], who: 'okafor' }],
      cars: [{ cell: [7, 4], spot: 'C', gas: 3 }, { cell: [8, 10], spot: 'C', gas: 2 }, { cell: [10, 4], spot: 'C', gas: 3, alarm: false }],
      items: [{ cell: [7, 5], item: 'gascan0' }],
      generators: [[9, 5]],
      terminals: [{ cell: [4, 8], bridge: 0 }],
      boats: [[6, 1]], docks: [[7, 1], [4, 3]],
      herd: { mode: 'enter', cell: [11, 6], dir: 'N', size: 10, speed: 3, trigger: { bridge: true } },
      spawns: [{ cell: [3, 5], mix: { shambler: 2 } }, { cell: [4, 10], mix: { shambler: 1, sprinter: 1 } }],
      breaches: [{ cell: [3, 11], active: true }, { cell: [8, 0], active: true }, { cell: [3, 0], active: false, activateOnCrate: 0 }],
      loseOnAnyDeath: false
    }, C.cutMap(RIVER))
  ];

  /* Retired ops, hidden from the op list; kept so older saved games still load. */
  C.legacyOps = [
    {
      id: 'hospital-run', name: 'Op 3 \u2014 Hospital Run', size: [2, 3], tileSize: 5,
      brief: 'Six blocks between the plaza and the north road. Raid the Hospital, a Pharmacy and a Clinic for medical supplies, then get out north.',
      tips: [
        'The squad starts in the plaza. Parks and parking lots are open ground: you can walk across them.',
        'The Hospital is the big prize, and taking its crate opens a breach on the east road, right beside the way out.',
        'Six blocks is a lot of ground. Split up to cover it, but don\u2019t let anyone get caught alone.'
      ],
      blocks: [
        { block: 't4b', rot: 1, at: [0, 0] }, { block: 't2a', rot: 1, at: [0, 1] }, { block: 't12a', rot: 1, at: [0, 2] },
        { block: 't13a', rot: 0, at: [1, 0] }, { block: 't6a', rot: 0, at: [1, 1] }, { block: 't11b', rot: 3, at: [1, 2] }
      ],
      start: [7, 7], exit: [0, 12],
      crates: [[0, 14], [3, 3], [9, 9]], cratesNeeded: 3,
      breaches: [{ cell: [7, 0], active: true }, { cell: [9, 7], active: true }, { cell: [7, 14], active: false, activateOnCrate: 0 }],
      loseOnAnyDeath: false
    },
    {
      id: 'last-train', name: 'Op 4 \u2014 Last Train', size: [1, 4], tileSize: 5,
      brief: 'A freight train is leaving the railyard at the east end of town. Grab the generator part from the construction site office on the way, and get everyone onto the tracks.',
      tips: [
        'A long, narrow map: the Hollow pour in from the construction site in the middle, right across your path.',
        'Move as a group. Anyone left behind in the cul-de-sac will have a long walk alone.'
      ],
      blocks: [
        { block: 't5a', rot: 1, at: [0, 0] }, { block: 't10a', rot: 0, at: [0, 1] },
        { block: 't15b', rot: 0, at: [0, 2] }, { block: 't10b', rot: 0, at: [0, 3] }
      ],
      start: [2, 2], exit: [2, 19],
      crates: [[0, 11]], cratesNeeded: 1,
      breaches: [{ cell: [0, 12], active: true }, { cell: [4, 12], active: true }],
      loseOnAnyDeath: false
    },
    {
      id: 'supply-run-2', name: 'Supply Run (v0.11)', size: [2, 2], tileSize: 5,
      brief: 'The squad is out of food and medicine. Four supply crates are stashed around these four city blocks. Break in, grab all four, and get out along the west road.',
      tips: [
        'The crates are in the Diner, the Garage, the big Warehouse and the Hospital. You have to open a door and walk to each one.',
        'Opening a sealed building wakes the Hollow inside: one surge per room. Be ready before you open up.',
        'Taking the Hospital crate tears open a third breach on the east road. Consider grabbing it last.',
        'Brutes and the Behemoth heal at the end of every round. Gang up and finish them in one round, or bring a heavy weapon.'
      ],
      blocks: [
        { block: 't1a', rot: 0, at: [0, 0] }, { block: 't3a', rot: 2, at: [0, 1] },
        { block: 't9b', rot: 0, at: [1, 0] }, { block: 't12a', rot: 2, at: [1, 1] }
      ],
      start: [2, 4], exit: [7, 0],
      crates: [[0, 0], [0, 9], [9, 0], [9, 9]], cratesNeeded: 4,
      breaches: [{ cell: [0, 2], active: true }, { cell: [2, 9], active: true }, { cell: [7, 9], active: false, activateOnCrate: 3 }],
      loseOnAnyDeath: false
    }
  ];

  g.DZ_CONTENT = C;
})(typeof globalThis !== 'undefined' ? globalThis : this);
