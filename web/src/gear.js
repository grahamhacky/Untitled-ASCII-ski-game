// What the rider rides and wears: skis or a snowboard, the grabs each one
// has, and the look built in the customisation screen. Plain data, so the
// physics and the tests can use it without a renderer.

// Grabs. Five buttons give the five base grabs; pressing two at once gives a
// combination grab. The ids 5..10 are the combinations listed in COMBOS.
export const GRAB_NAMES = {
  ski: ['Mute', 'Safety', 'Tail', 'Japan', 'Truck Driver', 'Octograb', 'Blunt', 'Seatbelt', 'Nose', 'Lui Kang', 'Critical'],
  board: ['Indy', 'Melon', 'Tail', 'Nose', 'Method', 'Stalefish', 'Roast Beef', 'Crail', 'Seatbelt', 'Japan', 'Mute'],
};

// [first button, second button, grab id]
export const COMBOS = [
  [0, 1, 5],
  [1, 2, 6],
  [0, 2, 7],
  [2, 3, 8],
  [3, 4, 9],
  [0, 4, 10],
];

// the grab for a set of held buttons (indices 0..4), or -1
export function grabFromButtons(held) {
  if (!held.length) return -1;
  if (held.length >= 2) {
    const [a, b] = held.slice(0, 2).sort((x, y) => x - y);
    for (const [p, q, id] of COMBOS) if (p === a && q === b) return id;
  }
  return held[0];
}

export function grabName(gear, id) {
  const list = GRAB_NAMES[gear === 'board' ? 'board' : 'ski'];
  return list[id] || '';
}

// --- the look ---------------------------------------------------------------------

export const PALETTE = [
  { name: 'Ember', hex: 0xc2401c },
  { name: 'Safety Orange', hex: 0xf06a1e },
  { name: 'Mustard', hex: 0xd6a02a },
  { name: 'Work Leather', hex: 0xc99a2e },
  { name: 'Sage', hex: 0x7f9472 },
  { name: 'Forest', hex: 0x34503a },
  { name: 'Teal', hex: 0x1f6f72 },
  { name: 'Glacier', hex: 0x6f9fc8 },
  { name: 'Cobalt', hex: 0x2447a8 },
  { name: 'Navy', hex: 0x1b2438 },
  { name: 'Midnight', hex: 0x1e2330 },
  { name: 'Grape', hex: 0x5a3a7a },
  { name: 'Bubblegum', hex: 0xe58ab4 },
  { name: 'Maroon', hex: 0x6e2026 },
  { name: 'Sand', hex: 0xcdbb98 },
  { name: 'Khaki', hex: 0x8a7c55 },
  { name: 'Chocolate', hex: 0x4a3326 },
  { name: 'Bone', hex: 0xe8e4da },
  { name: 'Ash', hex: 0x9a9da2 },
  { name: 'Charcoal', hex: 0x34373d },
  { name: 'Black', hex: 0x15161a },
  { name: 'Camo', hex: 0x5e6044, camo: true },
];

export const LENSES = [
  { name: 'Chrome', hex: 0xdfe4ec },
  { name: 'Fire', hex: 0xff8a33 },
  { name: 'Ice', hex: 0x6fb7ff },
  { name: 'Gold', hex: 0xffc04d },
  { name: 'Rose', hex: 0xff6f9a },
  { name: 'Emerald', hex: 0x3fd08a },
  { name: 'Violet', hex: 0x9a7cff },
  { name: 'Silver', hex: 0xc8d2e0 },
  { name: 'Smoke', hex: 0x3a3f48 },
];

export const JACKET_STYLES = [
  ['shell', 'Shell'],
  ['anorak', 'Anorak'],
  ['puffer', 'Puffer'],
  ['hoodie', 'Sweatshirt'],
];
export const PANTS_FITS = [
  ['regular', 'Regular'],
  ['baggy', 'Baggy'],
  ['huge', 'Super baggy'],
  ['balloon', 'Balloon'],
];
export const HEADWEAR = [
  ['skate', 'Skate lid'],
  ['helmet', 'Helmet'],
  ['beanie', 'Beanie'],
];
export const HANDS = [
  ['mitts', 'Leather mitts'],
  ['gloves', 'Gloves'],
];
export const FACES = [
  ['open', 'Open'],
  ['gaiter', 'Neck gaiter'],
];
export const SKINS = [
  { name: 'Porcelain', hex: 0xf0d2bf },
  { name: 'Fair', hex: 0xe6bc9f },
  { name: 'Light', hex: 0xd5a386 },
  { name: 'Medium', hex: 0xb97a55 },
  { name: 'Tan', hex: 0x9a6342 },
  { name: 'Brown', hex: 0x70472f },
  { name: 'Deep', hex: 0x4b2f22 },
];
export const GRAPHICS = [
  ['ink', 'Ink'],
  ['stripe', 'Stripe'],
];

// the default kit: a navy hooded sweatshirt over black balloon pants, a
// matte black skate lid with chrome goggles, leather work mitts and ink-drawn
// skis, face open to the cold
export const DEFAULT_LOOK = {
  jacketStyle: 'hoodie',
  jacket: 0x1e2330,
  jacket2: 0x1e2330,
  pants: 0x15161a,
  fit: 'balloon',
  head: 'skate',
  hood: false,
  headColor: 0x15161a,
  lens: 0xdfe4ec,
  gloves: 0xc99a2e,
  hands: 'mitts',
  pack: false,
  gearColor: 0x1b2438,
  art: 'ink',
  skin: 0xd5a386,
  face: 'open',
};

const OLD = { hands: 'gloves', art: 'stripe' };

export const PRESETS = [
  { name: 'Ink', look: { ...DEFAULT_LOOK } },
  { name: 'Ember', look: { ...OLD, jacketStyle: 'anorak', jacket: 0xc2401c, jacket2: 0x15161a, pants: 0x34373d, fit: 'huge', head: 'helmet', hood: false, headColor: 0xe8e4da, lens: 0xff8a33, gloves: 0x15161a, pack: false, gearColor: 0xf06a1e } },
  { name: 'Glacier', look: { ...OLD, jacketStyle: 'shell', jacket: 0x6f9fc8, jacket2: 0xe8e4da, pants: 0xe8e4da, fit: 'baggy', head: 'helmet', hood: false, headColor: 0x15161a, lens: 0x6fb7ff, gloves: 0xe8e4da, pack: false, gearColor: 0x2447a8 } },
  { name: 'Woods', look: { ...OLD, jacketStyle: 'anorak', jacket: 0x34503a, jacket2: 0xcdbb98, pants: 0x5e6044, fit: 'huge', head: 'beanie', hood: true, headColor: 0xd6a02a, lens: 0xffc04d, gloves: 0x4a3326, pack: true, gearColor: 0xd6a02a } },
  { name: 'Mono', look: { ...OLD, jacketStyle: 'shell', jacket: 0xe8e4da, jacket2: 0x15161a, pants: 0x15161a, fit: 'baggy', head: 'helmet', hood: false, headColor: 0x15161a, lens: 0xc8d2e0, gloves: 0x15161a, pack: false, gearColor: 0xe8e4da } },
  { name: 'Grape Soda', look: { ...OLD, jacketStyle: 'puffer', jacket: 0x5a3a7a, jacket2: 0xe58ab4, pants: 0x1b2438, fit: 'huge', head: 'beanie', hood: false, headColor: 0xe58ab4, lens: 0x9a7cff, gloves: 0x15161a, pack: false, gearColor: 0xe58ab4 } },
  { name: 'Hi-Vis', look: { ...OLD, jacketStyle: 'anorak', jacket: 0xf06a1e, jacket2: 0x1b2438, pants: 0xcdbb98, fit: 'huge', head: 'helmet', hood: true, headColor: 0xf06a1e, lens: 0x3fd08a, gloves: 0x1b2438, pack: true, gearColor: 0x1f6f72 } },
];

// the old outfit index from earlier saves, as a look
export function lookFromOutfit(i) {
  const old = [PRESETS[1], PRESETS[2], PRESETS[3], PRESETS[4]];
  return { ...(old[i % old.length] || PRESETS[0]).look };
}

export function normalizeLook(l) {
  return { ...DEFAULT_LOOK, ...(l || {}) };
}
