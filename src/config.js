// ---------------------------------------------------------------------------
// VELOCITY — Alpine Grand Prix
// Global game data, tuning and palette.
// ---------------------------------------------------------------------------

export const GAME_TITLE = 'VELOCITY';
export const TOTAL_RACERS = 8;
export const DEFAULT_LAPS = 3;
export const LAP_OPTIONS = [2, 3, 5];

// Track geometry constants (metres)
export const ROAD_HALF = 7.0;        // asphalt half-width
export const SHOULDER_END = 8.55;    // end of gravel shoulder
export const CURB_WIDTH = 0.55;
export const MAX_LAT = 8.42;         // physical barrier half-width
export const FENCE_LAT = 9.25;       // visual fence / advertising boards
export const ROAD_TOP = 0.05;        // road surface height above the centreline y
export const RACER_Y_OFFSET = 0.055; // wheel contact height above centreline y
export const WHEEL_RADIUS = 0.345;
export const WHEELBASE = 1.02;

// Checkpoint fractions around a lap. The finish line (s = 0) is the 4th gate.
export const CHECKPOINTS = [0.25, 0.5, 0.75];

export const PALETTE = {
  ink: '#0a0f14',
  ink2: '#101821',
  lime: '#d4ff3f',
  limeSoft: '#e9ff8a',
  orange: '#ff5b2e',
  cyan: '#42e8ff',
  cream: '#f5f1e6',
  muted: '#8b97a3',
  red: '#ff3b4e',
};

// ---------------------------------------------------------------------------
// Bikes — selectable in the garage. Stats feed directly into the simulation.
// ---------------------------------------------------------------------------
export const BIKES = [
  {
    id: 'aeris',
    name: 'AERIS RS',
    series: 'AERO RACE',
    colorCss: '#c8f53d',
    description:
      'Wind-tunnel sculpted carbon. Cuts through the peloton and holds speed on the long Alpine straights.',
    primary: 0xc4f23c,
    secondary: 0x0c1117,
    accent: 0xf5f1e6,
    tape: 0x0c1117,
    saddle: 0x0b0d10,
    wheelDepth: 0.062,
    frameStyle: 'aero',
    torso: { shoulderY: 1.375, shoulderZ: 0.215, headY: 0.175, headZ: 0.06 },
    stats: {
      topSpeed: 16.45,
      sprint: 1.235,
      accel: 3.0,
      handling: 1.02,
      stamina: 1.0,
      grip: 1.0,
    },
    rating: { speed: 95, accel: 82, handling: 86, stamina: 80 },
    weight: 7.1,
    gear: '54 × 11',
  },
  {
    id: 'vento',
    name: 'VENTO SL',
    series: 'SPRINT',
    colorCss: '#ff6a36',
    description:
      'Stiff, snappy and built for the final 200 metres. Explosive out of the saddle with razor-sharp response.',
    primary: 0xff5b2e,
    secondary: 0x121419,
    accent: 0xfff2df,
    tape: 0xfff2df,
    saddle: 0x0b0d10,
    wheelDepth: 0.044,
    frameStyle: 'sprint',
    torso: { shoulderY: 1.405, shoulderZ: 0.19, headY: 0.18, headZ: 0.055 },
    stats: {
      topSpeed: 16.0,
      sprint: 1.285,
      accel: 3.27,
      handling: 0.97,
      stamina: 0.92,
      grip: 0.99,
    },
    rating: { speed: 89, accel: 96, handling: 82, stamina: 72 },
    weight: 6.9,
    gear: '53 × 11',
  },
  {
    id: 'montis',
    name: 'MONTIS ENDURO',
    series: 'ENDURANCE',
    colorCss: '#2ad9c9',
    description:
      'A composed all-day machine. Effortless stamina recovery and planted cornering make every lap feel controlled.',
    primary: 0x23cfc1,
    secondary: 0x0d1b2b,
    accent: 0xffd166,
    tape: 0xffd166,
    saddle: 0x0b0d10,
    wheelDepth: 0.036,
    frameStyle: 'enduro',
    torso: { shoulderY: 1.445, shoulderZ: 0.165, headY: 0.185, headZ: 0.05 },
    stats: {
      topSpeed: 16.02,
      sprint: 1.232,
      accel: 3.06,
      handling: 1.08,
      stamina: 1.22,
      grip: 1.055,
    },
    rating: { speed: 89, accel: 84, handling: 94, stamina: 95 },
    weight: 7.4,
    gear: '52 × 11',
  },
];

export const BIKE_BY_ID = Object.fromEntries(BIKES.map((b) => [b.id, b]));

// ---------------------------------------------------------------------------
// Rivals. Values are tuned around "PRO" and scaled by difficulty.
// ---------------------------------------------------------------------------
export const RIVALS = [
  {
    id: 'lukas',
    name: 'LUKAS BRANDT',
    short: 'BRANDT',
    country: 'GER',
    number: 2,
    team: 'ALPENWERK',
    primary: 0xdd3a32,
    secondary: 0x11151b,
    accent: 0xf5f1e6,
    bikeId: 'aeris',
    skin: 0xd7a37c,
    base: { cruise: 15.72, sprint: 18.32, accel: 3.1, grip: 0.95, stamina: 1.04, aggression: 0.74 },
  },
  {
    id: 'mateo',
    name: 'MATEO SILVA',
    short: 'SILVA',
    country: 'BRA',
    number: 11,
    team: 'SOLARIS',
    primary: 0xf4c32e,
    secondary: 0x1d7a45,
    accent: 0x0b1117,
    bikeId: 'vento',
    skin: 0x8a583a,
    base: { cruise: 15.48, sprint: 18.72, accel: 3.34, grip: 0.9, stamina: 0.92, aggression: 0.92 },
  },
  {
    id: 'kenji',
    name: 'KENJI TANAKA',
    short: 'TANAKA',
    country: 'JPN',
    number: 17,
    team: 'KAZE',
    primary: 0xf4f4ef,
    secondary: 0xd7263d,
    accent: 0x1d222e,
    bikeId: 'aeris',
    skin: 0xd8ad8a,
    base: { cruise: 15.64, sprint: 18.28, accel: 3.18, grip: 0.94, stamina: 0.98, aggression: 0.82 },
  },
  {
    id: 'elin',
    name: 'ELIN VOSS',
    short: 'VOSS',
    country: 'SWE',
    number: 23,
    team: 'NORDLYS',
    primary: 0x2f80e8,
    secondary: 0x0b1830,
    accent: 0xf2f5fa,
    bikeId: 'montis',
    skin: 0xe5b697,
    base: { cruise: 15.8, sprint: 18.1, accel: 3.04, grip: 0.96, stamina: 1.08, aggression: 0.64 },
  },
  {
    id: 'marco',
    name: 'MARCO ROSSI',
    short: 'ROSSI',
    country: 'ITA',
    number: 29,
    team: 'AZZURRO',
    primary: 0x2354d8,
    secondary: 0xf4f4ef,
    accent: 0x1f9d55,
    bikeId: 'vento',
    skin: 0xd6a078,
    base: { cruise: 15.6, sprint: 18.3, accel: 3.14, grip: 0.925, stamina: 0.98, aggression: 0.74 },
  },
  {
    id: 'amara',
    name: 'AMARA OKAFOR',
    short: 'OKAFOR',
    country: 'NGR',
    number: 36,
    team: 'ONYX',
    primary: 0x7a3fe0,
    secondary: 0xff7a2f,
    accent: 0xf5f1e6,
    bikeId: 'aeris',
    skin: 0x5d3a28,
    base: { cruise: 15.56, sprint: 18.42, accel: 3.22, grip: 0.9, stamina: 0.96, aggression: 0.86 },
  },
  {
    id: 'theo',
    name: 'THEO MARTIN',
    short: 'MARTIN',
    country: 'FRA',
    number: 44,
    team: 'BLEU CIEL',
    primary: 0x1f52bd,
    secondary: 0xf2efe6,
    accent: 0xe23e3e,
    bikeId: 'montis',
    skin: 0xe0b18f,
    base: { cruise: 15.68, sprint: 18.2, accel: 3.08, grip: 0.945, stamina: 1.02, aggression: 0.62 },
  },
];

export const PLAYER_IDENTITY = {
  id: 'player',
  name: 'YOU',
  short: 'YOU',
  country: 'DSH',
  number: 7,
  team: 'VELOCITY FACTORY',
  skin: 0xc98e66,
};

// Grid order: two columns, four rows. The player lines up 6th on the grid.
export const GRID_ORDER = ['lukas', 'mateo', 'kenji', 'elin', 'marco', 'player', 'amara', 'theo'];
export const PLAYER_GRID_INDEX = GRID_ORDER.indexOf('player');
export const GRID_FIRST_S_BACK = 7.2;   // metres behind the finish line for row 1
export const GRID_ROW_GAP = 4.5;
export const GRID_COLUMN = 2.35;

export const DIFFICULTIES = {
  rookie: {
    id: 'rookie',
    label: 'ROOKIE',
    blurb: 'A friendlier peloton. Learn the racing line.',
    cruise: 0.94,
    sprint: 0.93,
    accel: 0.95,
    grip: 0.88,
    corner: 0.93,
    rubberBand: 0.9,
  },
  pro: {
    id: 'pro',
    label: 'PRO',
    blurb: 'The real Alpine Grand Prix. Earn every place.',
    cruise: 1.0,
    sprint: 1.0,
    accel: 1.0,
    grip: 1.0,
    corner: 0.93,
    rubberBand: 0.55,
  },
  elite: {
    id: 'elite',
    label: 'ELITE',
    blurb: 'Relentless pace. No mistakes tolerated.',
    cruise: 1.022,
    sprint: 1.03,
    accel: 1.04,
    grip: 1.05,
    corner: 0.93,
    rubberBand: 0.3,
  },
};

export function buildRiderVisualSpec({ primary, secondary, accent, skin, bikeId = 'aeris' }) {
  const bike = BIKE_BY_ID[bikeId] || BIKES[0];
  return {
    primary,
    secondary,
    accent,
    skin,
    tape: accent,
    saddle: 0x0b0d10,
    wheelDepth: bike.wheelDepth,
    frameStyle: bike.frameStyle,
    torso: bike.torso,
  };
}
