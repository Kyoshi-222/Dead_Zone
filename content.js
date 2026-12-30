/* Dead Zone — content pack v0.8.0
   Everything the rules engine plays with lives here as plain data.
   To reskin or expand the game, edit or replace this file: new gear, enemy types,
   perks, scavengers, map blocks and ops need no engine changes unless they bring a
   brand-new rule (then add a hook in engine.js). */
(function (g) {
  const C = {};

  C.meta = { name: 'Dead Zone', version: '0.8.0' };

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
    behemoth: { name: 'Behemoth', tough: 3, hp: 6, regen: true, acts: 1, heat: 5, hitOrder: 2, limit: 1,  desc: 'Damage 3+ or fire kills in one hit. Otherwise chip its 6 HP down in a single round, or it heals. Only one at a time.' }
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
                note: 'Burns every Hollow in the zone. Can\u2019t be thrown where scavengers stand.' },
    flashlight:{ name: 'Flashlight',  kind: 'util',   note: 'Scavenge draws one extra card (anywhere in inventory).' },
    bandage:  { name: 'Bandage',      kind: 'util',   heal: 1, consumed: true, note: 'Action: heal 1 wound on a scavenger in your zone.' },
    beans:    { name: 'Canned Beans', kind: 'junk',   note: 'Useless. Probably.' }
  };

  /* Scavenge deck. 'ambush' is not an item: a Shambler lunges out and the scavenge ends. */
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
    locksmith:    { name: 'Locksmith',       desc: 'Open doors without a tool, silently.' },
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
  C.ops = [
    {
      id: 'supply-run',
      name: 'Op 1 \u2014 Supply Run',
      brief: 'The squad is out of food and medicine. Four supply crates are stashed in the corner buildings around the crossroads. Break in, grab all four, and get out through the exit on the west road.',
      tips: [
        'The crates sit in the far corner rooms of the Diner, Row House, Auto Shop and Warehouse. You have to open a door and walk to them.',
        'Opening a sealed building wakes the Hollow inside: one surge per room. Be ready before you open up.',
        'Taking the Warehouse crate tears open a third breach on the east road. Consider grabbing it last.',
        'Brutes and the Behemoth heal at the end of every round. Gang up and finish them in one round, or bring a heavy weapon.',
        'Once all four crates are taken, any scavenger standing on the EXIT with no Hollow there can Escape for free. They are safe, but out of the fight.',
        'Scavengers can be sacrificed. The op only fails if the whole squad falls. Your grade depends on how many get out.',
        'A fallen scavenger\u2019s gear stays on their body. Clear the zone and search it to take it back.'
      ],
      blocks: [
        { block: 'diner',     rot: 0, at: [0, 0] },
        { block: 'rowhouses', rot: 1, at: [0, 1] },
        { block: 'garages',   rot: 3, at: [1, 0] },
        { block: 'warehouse', rot: 2, at: [1, 1] }
      ],
      start: [3, 4],
      exit: [4, 0],
      crates: [[0, 0], [0, 7], [7, 0], [7, 7]],
      cratesNeeded: 4,
      breaches: [
        { cell: [0, 3], active: true },
        { cell: [7, 4], active: true },
        { cell: [4, 7], active: false, activateOnCrate: 3, note: 'Opens when the warehouse crate is taken' }
      ],
      loseOnAnyDeath: false
    }
  ];

  g.DZ_CONTENT = C;
})(typeof globalThis !== 'undefined' ? globalThis : this);
