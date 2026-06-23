// ─────────────────────────────────────────────────────────────────────────────
// effects.ts  — the ONLY file you need to edit to add or change effects.
//
// How it works:
//   Each EffectDef maps to one of the firmware's generic rendering primitives:
//     "wave"    — scrolling colour-gradient (wave / pulse / breathe)
//     "comet"   — moving dot with exponential tail; palette[0]=dim base, palette[1]=head (optional)
//     "twinkle" — random pixel ignition + fade
//     "fire"    — heat-diffusion simulation
//     "strobe"  — binary flash at a fixed frequency
//     "letter_chase" — base colour on all letters; one letter highlighted at a time
//     "letter_wave"  — two-colour gradient per letter; chaser + slow scroll
//
//   The web app sends the full EffectDef.params object to the ESP32 via BLE
//   grouped scene commands ("scene.group.preview"/"scene.group.save").
//   The firmware executes the primitive — it never
//   needs to know the effect's name.
//
// To add a new effect:
//   1. Copy an existing entry below and change id, name, description, gradient
//      and params to taste.
//   2. Rebuild + redeploy the web app (npm run build → vercel --prod).
//   3. No firmware flash required.
// ─────────────────────────────────────────────────────────────────────────────

/** Firmware primitive types (must match EFX_* constants in strip_driver.h) */
export type EffectType = 'wave' | 'comet' | 'twinkle' | 'fire' | 'strobe' | 'letter_chase' | 'letter_wave' | 'none';

export interface EffectParams {
  /** Up to 8 RGB colour stops that define the palette. */
  palette?: [number, number, number][];
  /** Generic speed 0-100 (scroll rate for wave, chase rate for comet, etc.) */
  speed?: number;
  /** wave: pixels per colour cycle; 0 = whole-strip pulse (breathe) */
  /** letter_chase / letter_wave: 0 = single active letter; >0 = trail */
  width?: number;
  /** letter_chase / letter_wave: bounce forward then reverse through letters */
  ping_pong?: boolean;
  /** letter_wave: gradient scroll speed inside lit letter (1=slow, 20=fast) */
  gradient_scroll?: number;
  /** comet: tail length in pixels */
  /** comet: palette[0]=dim base, palette[1]=bright head (omit base → black background) */
  tail?: number;
  /** twinkle: sparks lit per frame (1-20) */
  density?: number;
  /** fire: cooling factor 20-80 (higher = faster cooling = shorter flames) */
  cooling?: number;
  /** fire: sparking probability 0-255 (higher = more sparks) */
  sparking?: number;
  /** strobe: flashes per second 1-30 */
  hz?: number;
  /** strobe: on-time as a percentage 0-100 */
  duty?: number;
  /** wave/comet: +1 forward (default), -1 reverse */
  direction?: 1 | -1;
}

export interface EffectDef {
  id: string;
  name: string;
  description: string;
  /** CSS gradient string shown as the card swatch — no firmware impact. */
  gradient: string;
  type: EffectType;
  params: EffectParams;
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared palette constants — reuse these in multiple effects.
// ─────────────────────────────────────────────────────────────────────────────

const RAINBOW: [number, number, number][] = [
  [255, 0, 0], [255, 140, 0], [255, 255, 0],
  [0, 255, 0], [0, 80, 255], [140, 0, 255],
];

/** Heat map: ember → red → orange → yellow → warm white */
const FIRE_PALETTE: [number, number, number][] = [
  [10, 0, 0],
  [140, 8, 0],
  [255, 45, 0],
  [255, 130, 0],
  [255, 210, 40],
  [255, 240, 200],
];

const WARM_FIRE_PALETTE: [number, number, number][] = FIRE_PALETTE;

const ICE_PALETTE: [number, number, number][] = [
  [0, 0, 0], [0, 0, 80], [0, 60, 200], [0, 200, 255], [200, 240, 255],
];

const LAVA_PALETTE: [number, number, number][] = [
  [30, 0, 0], [180, 10, 0], [255, 70, 0], [255, 200, 0], [180, 10, 0], [30, 0, 0],
];

const OCEAN_PALETTE: [number, number, number][] = [
  [0, 8, 40], [0, 50, 160], [0, 160, 220], [0, 220, 255], [0, 160, 220], [0, 50, 160],
];

const AURORA_PALETTE: [number, number, number][] = [
  [0, 20, 10], [0, 200, 100], [0, 120, 220], [80, 0, 220], [0, 200, 100], [0, 20, 10],
];

const CANDY_PALETTE: [number, number, number][] = [
  [255, 0, 120], [255, 200, 0], [0, 220, 255], [180, 0, 255], [255, 0, 120],
];

const GOLDEN_WAVES_PALETTE: [number, number, number][] = [
  [20, 8, 0], [120, 50, 0], [255, 160, 0], [255, 220, 120], [255, 255, 200], [255, 160, 0], [120, 50, 0],
];

const NEON_PALETTE: [number, number, number][] = [
  [255, 0, 180], [0, 255, 255], [180, 0, 255], [255, 255, 0], [0, 255, 180], [255, 0, 180],
];

const PLASMA_PALETTE: [number, number, number][] = [
  [20, 0, 40], [180, 0, 255], [255, 0, 120], [0, 200, 255], [120, 0, 200], [20, 0, 40],
];

const SUNSET_PALETTE: [number, number, number][] = [
  [20, 0, 40], [180, 30, 0], [255, 80, 0], [255, 180, 60], [255, 100, 140], [80, 0, 120],
];

const TROPICAL_PALETTE: [number, number, number][] = [
  [0, 80, 60], [0, 220, 140], [255, 220, 0], [255, 100, 0], [255, 40, 120], [0, 180, 255],
];

const SAKURA_PALETTE: [number, number, number][] = [
  [30, 10, 20], [255, 160, 190], [255, 220, 235], [255, 180, 200], [200, 80, 120], [30, 10, 20],
];

const EMERALD_PALETTE: [number, number, number][] = [
  [0, 20, 10], [0, 120, 60], [0, 255, 120], [100, 255, 180], [0, 180, 80], [0, 20, 10],
];

const LAVENDER_PALETTE: [number, number, number][] = [
  [20, 10, 40], [100, 60, 180], [180, 140, 255], [220, 200, 255], [140, 80, 200], [20, 10, 40],
];

const CRIMSON_GOLD_PALETTE: [number, number, number][] = [
  [40, 0, 0], [180, 0, 30], [255, 40, 60], [255, 180, 0], [255, 240, 180], [40, 0, 0],
];

const COASTAL_PALETTE: [number, number, number][] = [
  [0, 30, 50], [0, 140, 200], [0, 220, 255], [180, 240, 255], [0, 160, 220], [0, 30, 50],
];

const HOLO_WINTER_PALETTE: [number, number, number][] = [
  [200, 230, 255], [150, 200, 255], [100, 180, 255], [200, 220, 255], [255, 255, 255], [180, 210, 255],
];

const HOLI_PALETTE: [number, number, number][] = [
  [255, 0, 120], [255, 200, 0], [0, 220, 255], [180, 0, 255], [0, 255, 100], [255, 80, 0],
];

const PATRIOTIC_PALETTE: [number, number, number][] = [
  [255, 153, 51], [255, 255, 255], [19, 136, 8], [255, 153, 51], [255, 255, 255], [19, 136, 8],
];

const MINT_CORAL_PALETTE: [number, number, number][] = [
  [0, 60, 50], [0, 200, 170], [255, 200, 180], [255, 120, 100], [0, 180, 150], [0, 60, 50],
];

const VIOLET_FLAME_PALETTE: [number, number, number][] = [
  [0, 0, 0], [60, 0, 100], [140, 0, 200], [220, 80, 255], [255, 200, 255], [255, 255, 255],
];

const COPPER_PALETTE: [number, number, number][] = [
  [30, 15, 5], [140, 70, 30], [200, 120, 50], [255, 180, 100], [255, 220, 160], [30, 15, 5],
];

// ─────────────────────────────────────────────────────────────────────────────
// Effect catalogue — edit freely, never requires a firmware flash.
// ─────────────────────────────────────────────────────────────────────────────

export const EFFECTS: EffectDef[] = [
  // ── Letter chase (firmware 3.4.2+) ───────────────────────────────────────
  {
    id: 'letter_chase_white_yellow',
    name: 'White · Yellow letter chase',
    description: 'All letters white; one letter yellow at a time',
    gradient: 'linear-gradient(90deg,#ffffff 40%,#ffff00 60%,#ffffff 80%)',
    type: 'letter_chase',
    params: {
      palette: [[255, 255, 255], [255, 255, 0]],
      speed: 73,
      width: 0,
    },
  },
  {
    id: 'letter_chase_white_yellow_trail',
    name: 'Yellow letter build-up',
    description: 'White base; yellow letters stay lit as the chase progresses',
    gradient: 'linear-gradient(90deg,#ffffff,#ffff00,#ffff00,#ffffff)',
    type: 'letter_chase',
    params: {
      palette: [[255, 255, 255], [255, 255, 0]],
      speed: 63,
      width: 1,
    },
  },
  {
    id: 'letter_chase_dark_gold',
    name: 'Dark · Gold letter chase',
    description: 'Dim base with a gold letter stepping through the sign',
    gradient: 'linear-gradient(90deg,#111111,#ffd700,#111111)',
    type: 'letter_chase',
    params: {
      palette: [[20, 20, 30], [255, 200, 0]],
      speed: 68,
      width: 0,
    },
  },
  {
    id: 'letter_chase_blue_cyan',
    name: 'Blue · Cyan letter chase',
    description: 'Cool blue sign with cyan letter highlight',
    gradient: 'linear-gradient(90deg,#001040,#00ffff,#001040)',
    type: 'letter_chase',
    params: {
      palette: [[0, 20, 80], [0, 255, 255]],
      speed: 78,
      width: 0,
    },
  },
  {
    id: 'letter_chase_red_alert',
    name: 'Red alert letter chase',
    description: 'Dark base with red letter stepping through',
    gradient: 'linear-gradient(90deg,#100000,#ff0000,#100000)',
    type: 'letter_chase',
    params: {
      palette: [[10, 0, 0], [255, 0, 0]],
      speed: 88,
      width: 0,
    },
  },
  {
    id: 'letter_chase_warm_white_orange',
    name: 'Warm white · Orange chase',
    description: 'Soft warm white base with orange highlight letter',
    gradient: 'linear-gradient(90deg,#fff8f0,#ff8800,#fff8f0)',
    type: 'letter_chase',
    params: {
      palette: [[255, 240, 220], [255, 120, 0]],
      speed: 70,
      width: 0,
    },
  },
  {
    id: 'letter_chase_purple_pink',
    name: 'Purple · Pink chase',
    description: 'Deep purple sign with hot pink letter stepping through',
    gradient: 'linear-gradient(90deg,#2a0040,#ff44aa,#2a0040)',
    type: 'letter_chase',
    params: {
      palette: [[60, 0, 100], [255, 80, 180]],
      speed: 73,
      width: 0,
    },
  },
  {
    id: 'letter_chase_green_lime',
    name: 'Green · Lime chase',
    description: 'Forest green base with bright lime letter',
    gradient: 'linear-gradient(90deg,#002818,#88ff00,#002818)',
    type: 'letter_chase',
    params: {
      palette: [[0, 50, 30], [180, 255, 0]],
      speed: 76,
      width: 0,
    },
  },
  {
    id: 'letter_chase_navy_gold',
    name: 'Navy · Gold chase',
    description: 'Classic navy base with gold letter highlight',
    gradient: 'linear-gradient(90deg,#001030,#ffd700,#001030)',
    type: 'letter_chase',
    params: {
      palette: [[0, 20, 60], [255, 200, 0]],
      speed: 66,
      width: 0,
    },
  },
  {
    id: 'letter_chase_teal_mint',
    name: 'Teal · Mint chase',
    description: 'Ocean teal base with fresh mint letter',
    gradient: 'linear-gradient(90deg,#003840,#66ffcc,#003840)',
    type: 'letter_chase',
    params: {
      palette: [[0, 80, 90], [100, 255, 200]],
      speed: 72,
      width: 0,
    },
  },
  {
    id: 'letter_chase_black_white',
    name: 'Black · White chase',
    description: 'Letters off/dim with one bright white highlight',
    gradient: 'linear-gradient(90deg,#0a0a0a,#ffffff,#0a0a0a)',
    type: 'letter_chase',
    params: {
      palette: [[8, 8, 12], [255, 255, 255]],
      speed: 68,
      width: 0,
    },
  },
  {
    id: 'letter_chase_ice_blue_white',
    name: 'Ice blue · White chase',
    description: 'Cool ice-blue base with crisp white letter',
    gradient: 'linear-gradient(90deg,#a8d8f0,#ffffff,#a8d8f0)',
    type: 'letter_chase',
    params: {
      palette: [[120, 180, 220], [255, 255, 255]],
      speed: 71,
      width: 0,
    },
  },
  {
    id: 'letter_chase_orange_yellow',
    name: 'Orange · Yellow chase',
    description: 'Sunset orange base with yellow letter',
    gradient: 'linear-gradient(90deg,#cc4400,#ffee00,#cc4400)',
    type: 'letter_chase',
    params: {
      palette: [[200, 60, 0], [255, 230, 0]],
      speed: 74,
      width: 0,
    },
  },
  {
    id: 'letter_chase_indigo_violet',
    name: 'Indigo · Violet chase',
    description: 'Deep indigo with vivid violet letter step',
    gradient: 'linear-gradient(90deg,#1a0060,#aa44ff,#1a0060)',
    type: 'letter_chase',
    params: {
      palette: [[30, 0, 90], [170, 80, 255]],
      speed: 70,
      width: 0,
    },
  },
  {
    id: 'letter_chase_coral_white',
    name: 'Coral · White chase',
    description: 'Soft coral base with white letter highlight',
    gradient: 'linear-gradient(90deg,#ff8866,#ffffff,#ff8866)',
    type: 'letter_chase',
    params: {
      palette: [[255, 120, 90], [255, 255, 255]],
      speed: 68,
      width: 0,
    },
  },
  {
    id: 'letter_chase_emerald_white',
    name: 'Emerald · White chase',
    description: 'Rich emerald base with white letter',
    gradient: 'linear-gradient(90deg,#006633,#ffffff,#006633)',
    type: 'letter_chase',
    params: {
      palette: [[0, 100, 50], [255, 255, 255]],
      speed: 69,
      width: 0,
    },
  },
  {
    id: 'letter_chase_magenta_cyan',
    name: 'Magenta · Cyan chase',
    description: 'Neon magenta base with electric cyan letter',
    gradient: 'linear-gradient(90deg,#880066,#00ffff,#880066)',
    type: 'letter_chase',
    params: {
      palette: [[120, 0, 80], [0, 255, 255]],
      speed: 80,
      width: 0,
    },
  },
  {
    id: 'letter_chase_amber_red',
    name: 'Amber · Red chase',
    description: 'Warm amber base with deep red letter',
    gradient: 'linear-gradient(90deg,#aa6600,#ff2200,#aa6600)',
    type: 'letter_chase',
    params: {
      palette: [[180, 100, 0], [255, 40, 0]],
      speed: 75,
      width: 0,
    },
  },
  {
    id: 'letter_chase_lavender_purple',
    name: 'Lavender · Purple chase',
    description: 'Soft lavender base with royal purple letter',
    gradient: 'linear-gradient(90deg,#ddccff,#8800cc,#ddccff)',
    type: 'letter_chase',
    params: {
      palette: [[200, 180, 255], [140, 0, 220]],
      speed: 67,
      width: 0,
    },
  },
  {
    id: 'letter_chase_sky_blue_white',
    name: 'Sky blue · White chase',
    description: 'Bright sky blue with white letter stepping',
    gradient: 'linear-gradient(90deg,#4488ff,#ffffff,#4488ff)',
    type: 'letter_chase',
    params: {
      palette: [[60, 130, 255], [255, 255, 255]],
      speed: 72,
      width: 0,
    },
  },
  {
    id: 'letter_chase_rose_gold',
    name: 'Rose · Gold chase',
    description: 'Dusty rose base with gold letter highlight',
    gradient: 'linear-gradient(90deg,#aa5566,#ffd700,#aa5566)',
    type: 'letter_chase',
    params: {
      palette: [[140, 60, 70], [255, 200, 80]],
      speed: 65,
      width: 0,
    },
  },
  {
    id: 'letter_chase_blue_pink_trail',
    name: 'Blue build-up trail',
    description: 'Navy base; pink letters stay lit as chase progresses',
    gradient: 'linear-gradient(90deg,#001040,#ff66aa,#ff66aa)',
    type: 'letter_chase',
    params: {
      palette: [[0, 20, 80], [255, 100, 170]],
      speed: 62,
      width: 1,
    },
  },
  {
    id: 'letter_chase_green_white_trail',
    name: 'Green build-up trail',
    description: 'Dark green base; white letters accumulate',
    gradient: 'linear-gradient(90deg,#003020,#ffffff,#ffffff)',
    type: 'letter_chase',
    params: {
      palette: [[0, 40, 25], [255, 255, 255]],
      speed: 61,
      width: 1,
    },
  },
  {
    id: 'letter_chase_purple_pink_pingpong',
    name: 'Purple · Pink ping pong',
    description: 'Purple base; pink letter bounces through the sign',
    gradient: 'linear-gradient(90deg,#2a0040,#ff44aa,#2a0040,#ff44aa)',
    type: 'letter_chase',
    params: {
      palette: [[60, 0, 100], [255, 80, 180]],
      speed: 70,
      width: 0,
      ping_pong: true,
    },
  },
  {
    id: 'letter_chase_gold_white_pingpong',
    name: 'Gold · White ping pong',
    description: 'Dark gold base; white letter bounces forward and back',
    gradient: 'linear-gradient(90deg,#332200,#ffffff,#332200)',
    type: 'letter_chase',
    params: {
      palette: [[40, 30, 0], [255, 255, 240]],
      speed: 68,
      width: 0,
      ping_pong: true,
    },
  },
  {
    id: 'letter_chase_cyan_reverse',
    name: 'Blue · Cyan reverse',
    description: 'Blue base; cyan letter steps last → first',
    gradient: 'linear-gradient(270deg,#001040,#00ffff,#001040)',
    type: 'letter_chase',
    params: {
      palette: [[0, 20, 80], [0, 255, 255]],
      speed: 76,
      width: 0,
      direction: -1,
    },
  },
  {
    id: 'letter_chase_white_yellow_pingpong',
    name: 'White · Yellow ping pong',
    description: 'White base; yellow letter bounces forward and back',
    gradient: 'linear-gradient(90deg,#ffffff,#ffff00,#ffffff,#ffff00,#ffffff)',
    type: 'letter_chase',
    params: {
      palette: [[255, 255, 255], [255, 255, 0]],
      speed: 73,
      width: 0,
      ping_pong: true,
    },
  },
  {
    id: 'letter_chase_white_yellow_reverse',
    name: 'White · Yellow reverse',
    description: 'White base; yellow letter steps last → first',
    gradient: 'linear-gradient(270deg,#ffffff 40%,#ffff00 60%,#ffffff 80%)',
    type: 'letter_chase',
    params: {
      palette: [[255, 255, 255], [255, 255, 0]],
      speed: 73,
      width: 0,
      direction: -1,
    },
  },

  // ── Mesmerising light · dark letter chase ───────────────────────────────
  {
    id: 'letter_chase_void_moonbeam',
    name: 'Void · Moonbeam',
    description: 'Near-black sign; one soft moon-white letter glides through',
    gradient: 'linear-gradient(90deg,#040408,#e8f0ff,#040408)',
    type: 'letter_chase',
    params: {
      palette: [[4, 4, 12], [230, 240, 255]],
      speed: 60,
      width: 0,
    },
  },
  {
    id: 'letter_chase_abyss_glow',
    name: 'Abyss · Bioluminescent glow',
    description: 'Deep ocean dark with a bright teal letter pulse',
    gradient: 'linear-gradient(90deg,#000c16,#50ffd8,#000c16)',
    type: 'letter_chase',
    params: {
      palette: [[0, 12, 22], [80, 255, 220]],
      speed: 58,
      width: 0,
    },
  },
  {
    id: 'letter_chase_shadow_pearl',
    name: 'Shadow · Pearl',
    description: 'Charcoal silence broken by a luminous pearl-white letter',
    gradient: 'linear-gradient(90deg,#0a0a0e,#fffaf5,#0a0a0e)',
    type: 'letter_chase',
    params: {
      palette: [[10, 10, 14], [255, 250, 245]],
      speed: 62,
      width: 0,
    },
  },
  {
    id: 'letter_chase_midnight_starlight',
    name: 'Midnight · Starlight',
    description: 'Purple-black night sky with a soft violet star letter',
    gradient: 'linear-gradient(90deg,#060014,#beaaff,#060014)',
    type: 'letter_chase',
    params: {
      palette: [[6, 0, 20], [190, 170, 255]],
      speed: 61,
      width: 0,
    },
  },
  {
    id: 'letter_chase_ember_flame',
    name: 'Ember dark · Flame',
    description: 'Smouldering dark ember base with a hot flame letter',
    gradient: 'linear-gradient(90deg,#120400,#ff9632,#120400)',
    type: 'letter_chase',
    params: {
      palette: [[18, 4, 0], [255, 150, 50]],
      speed: 64,
      width: 0,
    },
  },
  {
    id: 'letter_chase_deep_sea_light',
    name: 'Deep sea · Surface light',
    description: 'Midnight water depths; one pale aqua letter rises',
    gradient: 'linear-gradient(90deg,#001428,#a0ebff,#001428)',
    type: 'letter_chase',
    params: {
      palette: [[0, 20, 40], [160, 235, 255]],
      speed: 59,
      width: 0,
    },
  },
  {
    id: 'letter_chase_eclipse_corona',
    name: 'Eclipse · Corona',
    description: 'Total dark with a golden solar-corona letter sweep',
    gradient: 'linear-gradient(90deg,#080000,#ffd75a,#080000)',
    type: 'letter_chase',
    params: {
      palette: [[8, 0, 0], [255, 215, 90]],
      speed: 63,
      width: 0,
    },
  },
  {
    id: 'letter_chase_obsidian_crystal',
    name: 'Obsidian · Crystal',
    description: 'Volcanic black glass with an ice-crystal letter flash',
    gradient: 'linear-gradient(90deg,#0c0e16,#aad2ff,#0c0e16)',
    type: 'letter_chase',
    params: {
      palette: [[12, 14, 22], [170, 210, 255]],
      speed: 60,
      width: 0,
    },
  },
  {
    id: 'letter_chase_wine_champagne',
    name: 'Wine dark · Champagne',
    description: 'Deep burgundy hush with a sparkling champagne letter',
    gradient: 'linear-gradient(90deg,#1e040c,#fff2c8,#1e040c)',
    type: 'letter_chase',
    params: {
      palette: [[30, 4, 12], [255, 242, 200]],
      speed: 62,
      width: 0,
    },
  },
  {
    id: 'letter_chase_forest_firefly',
    name: 'Forest night · Firefly',
    description: 'Dark woodland with a glowing firefly-green letter',
    gradient: 'linear-gradient(90deg,#040c06,#beff6e,#040c06)',
    type: 'letter_chase',
    params: {
      palette: [[4, 12, 6], [190, 255, 110]],
      speed: 61,
      width: 0,
    },
  },
  {
    id: 'letter_chase_twilight_dawn',
    name: 'Twilight · Dawn',
    description: 'Dusky violet dark melting into a warm dawn letter',
    gradient: 'linear-gradient(90deg,#160c28,#ffc396,#160c28)',
    type: 'letter_chase',
    params: {
      palette: [[22, 12, 40], [255, 195, 150]],
      speed: 59,
      width: 0,
    },
  },
  {
    id: 'letter_chase_slate_silver',
    name: 'Slate · Silver',
    description: 'Stormy slate grey with a cool silver letter drift',
    gradient: 'linear-gradient(90deg,#1c202a,#d7dce6,#1c202a)',
    type: 'letter_chase',
    params: {
      palette: [[28, 32, 42], [215, 220, 230]],
      speed: 63,
      width: 0,
    },
  },
  {
    id: 'letter_chase_ink_gold',
    name: 'Ink · Liquid gold',
    description: 'Near-black ink with a molten gold letter stroke',
    gradient: 'linear-gradient(90deg,#050505,#ffcc00,#050505)',
    type: 'letter_chase',
    params: {
      palette: [[5, 5, 5], [255, 204, 0]],
      speed: 62,
      width: 0,
    },
  },
  {
    id: 'letter_chase_void_moonbeam_trail',
    name: 'Moonbeam build-up',
    description: 'Void dark base; moon-white letters accumulate in trail',
    gradient: 'linear-gradient(90deg,#040408,#e8f0ff,#e8f0ff)',
    type: 'letter_chase',
    params: {
      palette: [[4, 4, 12], [230, 240, 255]],
      speed: 56,
      width: 1,
    },
  },
  {
    id: 'letter_chase_abyss_glow_trail',
    name: 'Bioluminescent build-up',
    description: 'Abyss dark; glowing letters light up and stay lit',
    gradient: 'linear-gradient(90deg,#000c16,#50ffd8,#50ffd8)',
    type: 'letter_chase',
    params: {
      palette: [[0, 12, 22], [80, 255, 220]],
      speed: 55,
      width: 1,
    },
  },
  {
    id: 'letter_chase_midnight_starlight_pingpong',
    name: 'Starlight ping pong',
    description: 'Midnight dark; star letter bounces through the sign',
    gradient: 'linear-gradient(90deg,#060014,#beaaff,#060014,#beaaff)',
    type: 'letter_chase',
    params: {
      palette: [[6, 0, 20], [190, 170, 255]],
      speed: 60,
      width: 0,
      ping_pong: true,
    },
  },
  {
    id: 'letter_chase_shadow_pearl_slow',
    name: 'Pearl slow drift',
    description: 'Extra-slow shadow · pearl — hypnotic letter glide',
    gradient: 'linear-gradient(90deg,#0a0a0e,#fffaf5,#0a0a0e)',
    type: 'letter_chase',
    params: {
      palette: [[10, 10, 14], [255, 250, 245]],
      speed: 50,
      width: 0,
    },
  },

  // ── Letter wave / colour fusion (firmware 3.4.5+) ─────────────────────────
  {
    id: 'letter_wave_white_yellow',
    name: 'White Yellow fusion',
    description: 'Slow two-tone gradient per letter; chaser sync',
    gradient: 'linear-gradient(90deg,#ffffff,#ffff88,#ffff00)',
    type: 'letter_wave',
    params: {
      palette: [[255, 255, 255], [255, 255, 0]],
      speed: 68,
      width: 0,
      density: 6,
    },
  },
  {
    id: 'letter_wave_blue_cyan',
    name: 'Blue Cyan fusion',
    description: 'Cool gradient wash stepping letter by letter',
    gradient: 'linear-gradient(90deg,#001040,#0088ff,#00ffff)',
    type: 'letter_wave',
    params: {
      palette: [[0, 30, 100], [0, 255, 255]],
      speed: 73,
      width: 0,
      density: 8,
    },
  },
  {
    id: 'letter_wave_sunset',
    name: 'Sunset fusion',
    description: 'Orange-pink gradient fusion with letter chase',
    gradient: 'linear-gradient(90deg,#ff4400,#ff88aa,#ffcc00)',
    type: 'letter_wave',
    params: {
      palette: [[255, 60, 0], [255, 200, 100]],
      speed: 63,
      width: 0,
      density: 5,
    },
  },
  {
    id: 'letter_wave_purple_pink',
    name: 'Purple Pink fusion',
    description: 'Neon gradient bloom on each letter in turn',
    gradient: 'linear-gradient(90deg,#4400aa,#cc44ff,#ff88cc)',
    type: 'letter_wave',
    params: {
      palette: [[80, 0, 180], [255, 100, 200]],
      speed: 68,
      width: 0,
      density: 7,
    },
  },
  {
    id: 'letter_wave_gold_white',
    name: 'Gold White fusion',
    description: 'Warm gold melt into white, letter by letter',
    gradient: 'linear-gradient(90deg,#aa7700,#ffd700,#ffffff)',
    type: 'letter_wave',
    params: {
      palette: [[180, 120, 0], [255, 255, 240]],
      speed: 66,
      width: 0,
      density: 4,
    },
  },
  {
    id: 'letter_wave_fusion_trail',
    name: 'Fusion build-up',
    description: 'Gradient letters stay lit as the chase progresses',
    gradient: 'linear-gradient(90deg,#ffffff,#aaddff,#0088ff)',
    type: 'letter_wave',
    params: {
      palette: [[200, 220, 255], [0, 120, 255]],
      speed: 60,
      width: 1,
      density: 6,
    },
  },
  {
    id: 'letter_wave_pingpong',
    name: 'Fusion ping pong',
    description: 'Gradient fusion bouncing forward and back',
    gradient: 'linear-gradient(90deg,#ffffff,#ffff00,#ffffff)',
    type: 'letter_wave',
    params: {
      palette: [[255, 255, 255], [255, 220, 0]],
      speed: 70,
      width: 0,
      density: 6,
      ping_pong: true,
    },
  },

  // ── Mesmerising dark → light letter fusion ────────────────────────────────
  {
    id: 'letter_wave_void_moon',
    name: 'Void Moon fusion',
    description: 'Dark void melting into moon-white inside each letter',
    gradient: 'linear-gradient(90deg,#080810,#8898aa,#f0f4ff)',
    type: 'letter_wave',
    params: {
      palette: [[8, 8, 20], [240, 245, 255]],
      speed: 58,
      width: 0,
      density: 4,
    },
  },
  {
    id: 'letter_wave_abyss_surface',
    name: 'Abyss Surface fusion',
    description: 'Deep sea dark scrolling into bright bioluminescent light',
    gradient: 'linear-gradient(90deg,#000c18,#008878,#60ffd8)',
    type: 'letter_wave',
    params: {
      palette: [[0, 15, 30], [100, 255, 230]],
      speed: 56,
      width: 0,
      density: 5,
    },
  },
  {
    id: 'letter_wave_ember_haze',
    name: 'Ember Haze fusion',
    description: 'Smouldering ember dark blooming into warm golden haze',
    gradient: 'linear-gradient(90deg,#180600,#cc6622,#ffc878)',
    type: 'letter_wave',
    params: {
      palette: [[25, 8, 0], [255, 200, 120]],
      speed: 60,
      width: 0,
      density: 4,
    },
  },
  {
    id: 'letter_wave_midnight_dawn',
    name: 'Midnight Dawn fusion',
    description: 'Purple midnight gradient opening into soft dawn peach',
    gradient: 'linear-gradient(90deg,#100820,#6644aa,#ffc8a0)',
    type: 'letter_wave',
    params: {
      palette: [[15, 5, 35], [255, 180, 140]],
      speed: 59,
      width: 0,
      density: 5,
    },
  },
  {
    id: 'letter_wave_forest_glow',
    name: 'Forest Glow fusion',
    description: 'Dark forest floor rising into firefly green light',
    gradient: 'linear-gradient(90deg,#060e08,#228844,#b4ff88)',
    type: 'letter_wave',
    params: {
      palette: [[5, 18, 8], [180, 255, 140]],
      speed: 58,
      width: 0,
      density: 4,
    },
  },
  {
    id: 'letter_wave_eclipse_gold',
    name: 'Eclipse Gold fusion',
    description: 'Eclipse black unfolding into radiant corona gold',
    gradient: 'linear-gradient(90deg,#0a0000,#886600,#ffd878)',
    type: 'letter_wave',
    params: {
      palette: [[12, 0, 0], [255, 230, 150]],
      speed: 61,
      width: 0,
      density: 4,
    },
  },
  {
    id: 'letter_wave_obsidian_opal',
    name: 'Obsidian Opal fusion',
    description: 'Black obsidian shifting to opalescent ice-blue light',
    gradient: 'linear-gradient(90deg,#0a0c12,#446688,#c8e8ff)',
    type: 'letter_wave',
    params: {
      palette: [[10, 12, 18], [200, 230, 255]],
      speed: 57,
      width: 0,
      density: 5,
    },
  },
  {
    id: 'letter_wave_ink_gold',
    name: 'Ink Gold fusion',
    description: 'Liquid ink dark flowing into molten gold per letter',
    gradient: 'linear-gradient(90deg,#080808,#886600,#ffcc44)',
    type: 'letter_wave',
    params: {
      palette: [[8, 8, 8], [255, 210, 60]],
      speed: 62,
      width: 0,
      density: 4,
    },
  },
  {
    id: 'letter_wave_void_moon_trail',
    name: 'Void moon build-up',
    description: 'Dark-to-light gradient letters stay lit as chase progresses',
    gradient: 'linear-gradient(90deg,#080810,#c8d4ee,#f0f4ff)',
    type: 'letter_wave',
    params: {
      palette: [[8, 8, 20], [240, 245, 255]],
      speed: 54,
      width: 1,
      density: 4,
    },
  },
  {
    id: 'letter_wave_abyss_pingpong',
    name: 'Abyss glow ping pong',
    description: 'Bioluminescent dark-to-light fusion bouncing back and forth',
    gradient: 'linear-gradient(90deg,#000c18,#60ffd8,#000c18)',
    type: 'letter_wave',
    params: {
      palette: [[0, 15, 30], [100, 255, 230]],
      speed: 58,
      width: 0,
      density: 5,
      ping_pong: true,
    },
  },

  // ── WOW — running (scroll / chase / fire) ────────────────────────────────

  // ── Animation / Lightning Effects ─────────────────────────────────────────
  {
    id: 'anime_lightning',
    name: 'Lightning Strike',
    description: 'Random electric bolts',
    gradient: 'linear-gradient(135deg,#000010,#4488ff,#ffffff,#ffff88)',
    type: 'twinkle',
    params: {
      palette: [[0, 0, 20], [255, 255, 255]],
      density: 12,
    },
  },
  {
    id: 'anime_power_surge',
    name: 'Power Surge',
    description: 'Dark base with explosive yellow energy streak',
    gradient: 'linear-gradient(135deg,#000,#ff0088,#ffff00,#ffffff)',
    type: 'comet',
    params: {
      palette: [[18, 4, 8], [255, 255, 0]],
      speed: 95,
      tail: 8,
      direction: 1,
    },
  },
  {
    id: 'anime_energy_wave',
    name: 'Energy Wave',
    description: 'Fast moving power wave',
    gradient: 'linear-gradient(135deg,#0000cc,#00ffff,#ffffff,#00ffff)',
    type: 'wave',
    params: { palette: [[0, 0, 100], [0, 255, 255], [255, 255, 255], [0, 255, 255]], speed: 85, width: 8, direction: 1 },
  },
  {
    id: 'anime_impact',
    name: 'Impact Flash',
    description: 'Anime-style impact effect',
    gradient: 'linear-gradient(135deg,#000,#ff0000,#ffff00,#ffffff)',
    type: 'strobe',
    params: { palette: [[255, 255, 255]], hz: 8, duty: 15 },
  },
  {
    id: 'anime_thunder',
    name: 'Thunder Bolt',
    description: 'Lightning with afterglow',
    gradient: 'linear-gradient(135deg,#000020,#6600ff,#ffffff,#ccddff)',
    type: 'twinkle',
    params: {
      palette: [[0, 0, 30], [180, 200, 255]],
      density: 8,
    },
  },
  {
    id: 'anime_sparkle_burst',
    name: 'Sparkle Burst',
    description: 'Magical anime sparkles',
    gradient: 'linear-gradient(135deg,#ff00aa,#ffff00,#00ffff,#ffffff)',
    type: 'twinkle',
    params: {
      palette: [[20, 0, 20], [255, 200, 255]],
      density: 10,
    },
  },
  {
    id: 'anime_flash_bang',
    name: 'Flash Bang',
    description: 'Intense strobe burst',
    gradient: 'linear-gradient(135deg,#000,#ffffff)',
    type: 'strobe',
    params: { palette: [[255, 255, 255]], hz: 12, duty: 10 },
  },
  {
    id: 'anime_kamehameha',
    name: 'Energy Beam',
    description: 'Dim navy base with charging cyan energy beam',
    gradient: 'linear-gradient(135deg,#001040,#0066ff,#00ddff,#ffffff)',
    type: 'comet',
    params: {
      palette: [[0, 15, 50], [0, 200, 255]],
      speed: 88,
      tail: 16,
      direction: 1,
    },
  },
  {
    id: 'anime_transformation',
    name: 'Transformation',
    description: 'Magical girl transformation',
    gradient: 'linear-gradient(135deg,#ff00aa,#ffaa00,#ffff88,#ffffff)',
    type: 'twinkle',
    params: {
      palette: [[30, 0, 20], [255, 220, 255]],
      density: 15,
    },
  },
  {
    id: 'anime_speed_lines',
    name: 'Speed Lines',
    description: 'Dim blue sign with a white speed streak racing through',
    gradient: 'linear-gradient(135deg,#001030,#0088ff,#ffffff)',
    type: 'comet',
    params: {
      palette: [[0, 18, 55], [255, 255, 255]],
      speed: 98,
      tail: 8,
      direction: 1,
    },
  },
  {
    id: 'anime_speed_lines_cyan',
    name: 'Speed Lines · Cyan',
    description: 'Dark void base with electric cyan motion streak',
    gradient: 'linear-gradient(135deg,#040810,#00aacc,#88ffff)',
    type: 'comet',
    params: {
      palette: [[6, 12, 22], [80, 240, 255]],
      speed: 96,
      tail: 10,
      direction: 1,
    },
  },
  {
    id: 'anime_speed_lines_gold',
    name: 'Speed Lines · Gold',
    description: 'Deep ink base with molten gold streak',
    gradient: 'linear-gradient(135deg,#0a0800,#886600,#ffcc44)',
    type: 'comet',
    params: {
      palette: [[12, 8, 0], [255, 210, 60]],
      speed: 94,
      tail: 7,
      direction: 1,
    },
  },
  {
    id: 'anime_aura',
    name: 'Power Aura',
    description: 'Intense energy aura',
    gradient: 'linear-gradient(135deg,#000,#ff0000,#ff8800,#ffff00)',
    type: 'fire',
    params: { palette: WARM_FIRE_PALETTE, cooling: 32, sparking: 165 },
  },
  {
    id: 'anime_electric',
    name: 'Electric Shock',
    description: 'Crackling electricity',
    gradient: 'linear-gradient(135deg,#000030,#0066ff,#66ddff,#ffffff)',
    type: 'twinkle',
    params: {
      palette: [[0, 0, 40], [100, 200, 255]],
      density: 14,
    },
  },

  {
    id: 'wow_rainbow_rush',
    name: 'Rainbow Rush',
    description: 'Full spectrum scroll — crowd favourite',
    gradient: 'linear-gradient(135deg,#ff0044,#ffaa00,#44ff00,#0088ff,#cc00ff,#ff0044)',
    type: 'wave',
    params: { palette: RAINBOW, speed: 65, width: 18, direction: 1 },
  },
  {
    id: 'wow_rainbow_reverse',
    name: 'Rainbow Reverse',
    description: 'Rainbow scrolling backward',
    gradient: 'linear-gradient(135deg,#ff0044,#cc00ff,#0088ff,#44ff00,#ffaa00,#ff0044)',
    type: 'wave',
    params: { palette: RAINBOW, speed: 65, width: 18, direction: -1 },
  },
  {
    id: 'wow_neon_storm',
    name: 'Neon Storm',
    description: 'Electric colours racing',
    gradient: 'linear-gradient(135deg,#ff00aa,#00ffff,#aa00ff,#ffff00)',
    type: 'wave',
    params: { palette: NEON_PALETTE, speed: 70, width: 14, direction: 1 },
  },
  {
    id: 'wow_neon_reverse',
    name: 'Neon Rewind',
    description: 'Neon colours rushing backward',
    gradient: 'linear-gradient(135deg,#ffff00,#aa00ff,#00ffff,#ff00aa)',
    type: 'wave',
    params: { palette: NEON_PALETTE, speed: 70, width: 14, direction: -1 },
  },
  {
    id: 'wow_plasma',
    name: 'Plasma',
    description: 'Hypnotic pink-blue flow',
    gradient: 'linear-gradient(135deg,#1a0030,#cc00ff,#00eeff,#ff0088)',
    type: 'wave',
    params: { palette: PLASMA_PALETTE, speed: 45, width: 22, direction: 1 },
  },
  {
    id: 'wow_plasma_reverse',
    name: 'Plasma Rewind',
    description: 'Plasma flowing backward',
    gradient: 'linear-gradient(135deg,#ff0088,#00eeff,#cc00ff,#1a0030)',
    type: 'wave',
    params: { palette: PLASMA_PALETTE, speed: 45, width: 22, direction: -1 },
  },
  {
    id: 'wow_gold_rush',
    name: 'Gold Rush',
    description: 'Luxury gold shimmer',
    gradient: 'linear-gradient(135deg,#1a0800,#cc7700,#ffe066,#fff8dc)',
    type: 'wave',
    params: { palette: GOLDEN_WAVES_PALETTE, speed: 40, width: 20, direction: 1 },
  },
  {
    id: 'wow_gold_reverse',
    name: 'Gold Reverse',
    description: 'Golden shimmer running backward',
    gradient: 'linear-gradient(135deg,#fff8dc,#ffe066,#cc7700,#1a0800)',
    type: 'wave',
    params: { palette: GOLDEN_WAVES_PALETTE, speed: 40, width: 20, direction: -1 },
  },
  {
    id: 'wow_supernova',
    name: 'Supernova',
    description: 'Deep space dim with blazing white streak',
    gradient: 'linear-gradient(135deg,#000010,#6688ff,#ffffff,#aaccff)',
    type: 'comet',
    params: {
      palette: [[5, 8, 25], [255, 255, 255]],
      speed: 90,
      tail: 14,
      direction: 1,
    },
  },
  {
    id: 'wow_supernova_reverse',
    name: 'Supernova Rewind',
    description: 'Dim base; white streak runs backward',
    gradient: 'linear-gradient(135deg,#aaccff,#ffffff,#6688ff,#000010)',
    type: 'comet',
    params: {
      palette: [[5, 8, 25], [255, 255, 255]],
      speed: 90,
      tail: 14,
      direction: -1,
    },
  },
  {
    id: 'wow_laser',
    name: 'Laser Strike',
    description: 'Dark base with sharp cyan laser bolt',
    gradient: 'linear-gradient(135deg,#000818,#00aaff,#66ffff,#ffffff)',
    type: 'comet',
    params: {
      palette: [[0, 20, 35], [0, 255, 255]],
      speed: 85,
      tail: 10,
      direction: 1,
    },
  },
  {
    id: 'wow_laser_reverse',
    name: 'Laser Rewind',
    description: 'Dim base; cyan bolt runs backward',
    gradient: 'linear-gradient(135deg,#ffffff,#66ffff,#00aaff,#000818)',
    type: 'comet',
    params: {
      palette: [[0, 20, 35], [0, 255, 255]],
      speed: 85,
      tail: 10,
      direction: -1,
    },
  },
  {
    id: 'wow_rainbow_comet',
    name: 'Prism Chase',
    description: 'Dark base with hot magenta prism streak',
    gradient: 'linear-gradient(135deg,#ff0088,#ffcc00,#00ffaa,#0088ff)',
    type: 'comet',
    params: {
      palette: [[22, 0, 18], [255, 0, 200]],
      speed: 75,
      tail: 12,
      direction: 1,
    },
  },
  {
    id: 'wow_prism_reverse',
    name: 'Prism Rewind',
    description: 'Dim base; magenta streak runs backward',
    gradient: 'linear-gradient(135deg,#0088ff,#00ffaa,#ffcc00,#ff0088)',
    type: 'comet',
    params: {
      palette: [[22, 0, 18], [255, 0, 200]],
      speed: 75,
      tail: 12,
      direction: -1,
    },
  },
  {
    id: 'wow_fireworks',
    name: 'Fireworks',
    description: 'Glitter explosion inside letter',
    gradient: 'linear-gradient(135deg,#0a0010,#ff4400,#ffee00,#ffffff)',
    type: 'twinkle',
    params: {
      palette: [[4, 0, 12], [255, 220, 100]],
      density: 6,
    },
  },
  {
    id: 'wow_nebula',
    name: 'Nebula',
    description: 'Deep space sparkle',
    gradient: 'linear-gradient(135deg,#000012,#220044,#8888ff,#cc66ff)',
    type: 'twinkle',
    params: {
      palette: [[0, 0, 16], [200, 160, 255]],
      density: 5,
    },
  },
  {
    id: 'wow_warm_fire',
    name: 'Warm Flame',
    description: 'Red → orange → yellow → warm white flicker',
    gradient: 'linear-gradient(135deg,#1a0000,#cc2200,#ff8800,#ffee88,#fff8e8)',
    type: 'fire',
    params: { palette: WARM_FIRE_PALETTE, cooling: 46, sparking: 125 },
  },
  {
    id: 'wow_dragon',
    name: 'Dragon Fire',
    description: 'Roaring intense flame column',
    gradient: 'linear-gradient(135deg,#100000,#ff2200,#ffaa00,#ffffcc)',
    type: 'fire',
    params: {
      palette: [[10, 0, 0], [180, 20, 0], [255, 60, 0], [255, 180, 0], [255, 255, 220]],
      cooling: 28, sparking: 180,
    },
  },
  {
    id: 'wow_arctic',
    name: 'Arctic Blaze',
    description: 'Ice-fire paradox',
    gradient: 'linear-gradient(135deg,#000818,#0044cc,#00ddff,#e8ffff)',
    type: 'fire',
    params: { palette: ICE_PALETTE, cooling: 35, sparking: 140 },
  },
  {
    id: 'wow_aurora_drift',
    name: 'Northern Lights',
    description: 'Slow majestic colour drift',
    gradient: 'linear-gradient(135deg,#001008,#00ff88,#0066ff,#aa00ff,#00ff88)',
    type: 'wave',
    params: { palette: AURORA_PALETTE, speed: 20, width: 35, direction: 1 },
  },

  // ── Wave-based effects ───────────────────────────────────────────────────

  {
    id: 'golden_waves',
    name: 'Golden Waves',
    description: 'Warm gold shimmer scroll',
    gradient: 'linear-gradient(135deg,#140800,#b46400,#ffc850,#fff5d0,#ffc850)',
    type: 'wave',
    params: { palette: GOLDEN_WAVES_PALETTE, speed: 35, width: 28, direction: 1 },
  },
  {
    id: 'rainbow',
    name: 'Rainbow',
    description: 'Full spectrum cycle',
    gradient: 'linear-gradient(135deg,#ff0000,#ffaa00,#ffff00,#00ff00,#0055ff,#8800ff)',
    type: 'wave',
    params: { palette: RAINBOW, speed: 50, width: 30, direction: 1 },
  },
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Deep blue waves',
    gradient: 'linear-gradient(135deg,#001433,#0050cc,#00c8ff)',
    type: 'wave',
    params: { palette: OCEAN_PALETTE, speed: 25, width: 25 },
  },
  {
    id: 'lava',
    name: 'Lava',
    description: 'Molten slow flow',
    gradient: 'linear-gradient(135deg,#200000,#cc2000,#ff7700)',
    type: 'wave',
    params: { palette: LAVA_PALETTE, speed: 18, width: 20 },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Northern lights drift',
    gradient: 'linear-gradient(135deg,#001a08,#00cc66,#0088ff,#6600cc)',
    type: 'wave',
    params: { palette: AURORA_PALETTE, speed: 14, width: 40 },
  },
  {
    id: 'candy',
    name: 'Candy',
    description: 'Vivid neon colours',
    gradient: 'linear-gradient(135deg,#ff0077,#ffcc00,#00ddff,#bb00ff)',
    type: 'wave',
    params: { palette: CANDY_PALETTE, speed: 55, width: 22 },
  },

  // ── WOW — breathe (whole-letter glow) ──────────────────────────────────

  {
    id: 'breathe_neon',
    name: 'Neon Dream',
    description: 'Electric pink-cyan glow',
    gradient: 'linear-gradient(135deg,#0a0018,#ff00aa,#00ffff,#aa00ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [255, 0, 160], [0, 255, 255], [255, 0, 160], [0, 0, 0]],
      speed: 15, width: 0,
    },
  },
  {
    id: 'breathe_sunset',
    name: 'Sunset',
    description: 'Warm sky at dusk',
    gradient: 'linear-gradient(135deg,#180020,#ff4400,#ffaa44,#cc2288)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [180, 30, 0], [255, 120, 40], [200, 40, 100], [0, 0, 0]],
      speed: 13, width: 0,
    },
  },
  {
    id: 'breathe_heartbeat',
    name: 'Heartbeat',
    description: 'Dramatic red pulse',
    gradient: 'linear-gradient(135deg,#0a0000,#aa0020,#ff3355,#ff8899)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [120, 0, 20], [255, 30, 50], [120, 0, 20], [0, 0, 0]],
      speed: 17, width: 0,
    },
  },
  {
    id: 'breathe_diamond',
    name: 'Diamond',
    description: 'Brilliant white dazzle',
    gradient: 'linear-gradient(135deg,#080810,#8888aa,#ffffff,#e8f0ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [80, 90, 120], [255, 255, 255], [80, 90, 120], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_cosmic',
    name: 'Cosmic',
    description: 'Deep space purple-blue',
    gradient: 'linear-gradient(135deg,#000010,#4400aa,#0088ff,#cc44ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [30, 0, 80], [0, 160, 255], [160, 0, 220], [0, 0, 0]],
      speed: 12, width: 0,
    },
  },
  {
    id: 'breathe_holo',
    name: 'Hologram',
    description: 'Iridescent colour shift',
    gradient: 'linear-gradient(135deg,#00ffaa,#0088ff,#cc00ff,#ffaa00)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 200, 180], [100, 80, 255], [255, 180, 0], [0, 0, 0]],
      speed: 11, width: 0,
    },
  },

  // ── Pulse / breathe (width=0 → whole-strip fade in / out) ───────────────

  {
    id: 'breathe_blue',
    name: 'Breathe',
    description: 'Slow blue pulse',
    gradient: 'linear-gradient(135deg,#060c18,#1a5fb4,#d0e8ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 80, 220], [200, 230, 255], [0, 80, 220], [0, 0, 0]],
      speed: 16, width: 0,
    },
  },
  {
    id: 'breathe_red',
    name: 'Ember',
    description: 'Warm amber pulse',
    gradient: 'linear-gradient(135deg,#100200,#c44000,#ffcc88)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [180, 40, 0], [255, 200, 80], [180, 40, 0], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_gold',
    name: 'Gold',
    description: 'Warm gold breathe',
    gradient: 'linear-gradient(135deg,#140800,#b46400,#ffc850)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [80, 40, 0], [255, 180, 0], [80, 40, 0], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_white',
    name: 'Soft white',
    description: 'Gentle white glow',
    gradient: 'linear-gradient(135deg,#0a0a12,#888,#fff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [60, 60, 70], [255, 255, 255], [60, 60, 70], [0, 0, 0]],
      speed: 12, width: 0,
    },
  },
  {
    id: 'breathe_purple',
    name: 'Violet',
    description: 'Purple breathe',
    gradient: 'linear-gradient(135deg,#0a0014,#6600aa,#cc66ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [40, 0, 80], [180, 60, 255], [40, 0, 80], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_green',
    name: 'Green',
    description: 'Fresh green pulse',
    gradient: 'linear-gradient(135deg,#001408,#006633,#00ff88)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 80, 40], [0, 220, 100], [0, 80, 40], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_cyan',
    name: 'Cyan',
    description: 'Cool cyan glow',
    gradient: 'linear-gradient(135deg,#001018,#0088aa,#66ffff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 100, 140], [0, 220, 255], [0, 100, 140], [0, 0, 0]],
      speed: 15, width: 0,
    },
  },
  {
    id: 'breathe_rose',
    name: 'Rose',
    description: 'Soft pink pulse',
    gradient: 'linear-gradient(135deg,#180008,#cc4488,#ffb0d0)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [120, 20, 60], [255, 100, 160], [120, 20, 60], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_rainbow',
    name: 'Rainbow',
    description: 'Colour-shifting breathe',
    gradient: 'linear-gradient(135deg,#ff0000,#ffaa00,#00ff88,#0088ff,#aa00ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [255, 0, 0], [255, 200, 0], [0, 200, 255], [180, 0, 255], [0, 0, 0]],
      speed: 12, width: 0,
    },
  },
  {
    id: 'breathe_ocean',
    name: 'Deep ocean',
    description: 'Blue-teal breathe',
    gradient: 'linear-gradient(135deg,#000820,#0044aa,#00c8ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 40, 100], [0, 180, 255], [0, 40, 100], [0, 0, 0]],
      speed: 13, width: 0,
    },
  },
  {
    id: 'breathe_aurora',
    name: 'Aurora',
    description: 'Green-violet breathe',
    gradient: 'linear-gradient(135deg,#001a08,#00cc88,#6600cc)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 120, 80], [0, 255, 180], [100, 0, 200], [0, 0, 0]],
      speed: 12, width: 0,
    },
  },
  {
    id: 'breathe_slow',
    name: 'Slow pulse',
    description: 'Very gentle white',
    gradient: 'linear-gradient(135deg,#080810,#444,#ccc)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [40, 40, 50], [180, 180, 200], [40, 40, 50], [0, 0, 0]],
      speed: 10, width: 0,
    },
  },
  {
    id: 'breathe_valentine',
    name: 'Valentine',
    description: 'Romantic pink pulse',
    gradient: 'linear-gradient(135deg,#200010,#ff4488,#ffc0d8)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [180, 20, 80], [255, 100, 160], [180, 20, 80], [0, 0, 0]],
      speed: 13, width: 0,
    },
  },
  {
    id: 'breathe_wedding',
    name: 'Wedding ivory',
    description: 'Soft warm white glow',
    gradient: 'linear-gradient(135deg,#f8f4ee,#fff8f0,#ffffff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [200, 190, 175], [255, 250, 240], [200, 190, 175], [0, 0, 0]],
      speed: 11, width: 0,
    },
  },
  {
    id: 'breathe_diwali',
    name: 'Diwali gold',
    description: 'Warm festival glow',
    gradient: 'linear-gradient(135deg,#1a0800,#ffaa00,#fff5cc)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [180, 100, 0], [255, 200, 80], [180, 100, 0], [0, 0, 0]],
      speed: 12, width: 0,
    },
  },
  {
    id: 'breathe_sakura',
    name: 'Sakura',
    description: 'Cherry blossom breathe',
    gradient: 'linear-gradient(135deg,#200818,#ffb0c8,#ffe8f0)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [200, 100, 130], [255, 190, 210], [200, 100, 130], [0, 0, 0]],
      speed: 13, width: 0,
    },
  },
  {
    id: 'breathe_lavender',
    name: 'Lavender mist',
    description: 'Calm purple fade',
    gradient: 'linear-gradient(135deg,#100820,#9966cc,#e8d0ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [80, 40, 140], [180, 140, 255], [80, 40, 140], [0, 0, 0]],
      speed: 12, width: 0,
    },
  },
  {
    id: 'breathe_mint',
    name: 'Fresh mint',
    description: 'Cool green breathe',
    gradient: 'linear-gradient(135deg,#001810,#00cc88,#a0ffe0)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 120, 80], [0, 255, 180], [0, 120, 80], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },
  {
    id: 'breathe_teal',
    name: 'Teal calm',
    description: 'Deep teal pulse',
    gradient: 'linear-gradient(135deg,#001820,#008878,#40e8c8)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 100, 90], [0, 220, 190], [0, 100, 90], [0, 0, 0]],
      speed: 13, width: 0,
    },
  },
  {
    id: 'breathe_amber',
    name: 'Amber glow',
    description: 'Honey warmth',
    gradient: 'linear-gradient(135deg,#180800,#cc7700,#ffcc66)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [140, 70, 0], [255, 180, 60], [140, 70, 0], [0, 0, 0]],
      speed: 13, width: 0,
    },
  },
  {
    id: 'breathe_halloween',
    name: 'Halloween',
    description: 'Orange and violet pulse',
    gradient: 'linear-gradient(135deg,#ff6600,#220044,#ff8800)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [255, 100, 0], [140, 0, 200], [255, 100, 0], [0, 0, 0]],
      speed: 14, width: 0,
    },
  },

  // ── Theme running waves (whole-sign scroll) ─────────────────────────────

  {
    id: 'theme_sunset',
    name: 'Sunset',
    description: 'Dusk orange to violet scroll',
    gradient: 'linear-gradient(135deg,#ff6600,#ffcc00,#ff4488,#6600cc)',
    type: 'wave',
    params: { palette: SUNSET_PALETTE, speed: 38, width: 24, direction: 1 },
  },
  {
    id: 'theme_tropical',
    name: 'Tropical',
    description: 'Jungle green to coral',
    gradient: 'linear-gradient(135deg,#00cc88,#ffff00,#ff6600,#ff0088)',
    type: 'wave',
    params: { palette: TROPICAL_PALETTE, speed: 55, width: 16, direction: 1 },
  },
  {
    id: 'theme_sakura',
    name: 'Sakura wave',
    description: 'Pink blossom scroll',
    gradient: 'linear-gradient(135deg,#ffb0c8,#ffe0ec,#ff88aa)',
    type: 'wave',
    params: { palette: SAKURA_PALETTE, speed: 32, width: 22, direction: 1 },
  },
  {
    id: 'theme_emerald',
    name: 'Emerald stream',
    description: 'Rich green flow',
    gradient: 'linear-gradient(135deg,#004422,#00ff88,#88ffcc)',
    type: 'wave',
    params: { palette: EMERALD_PALETTE, speed: 42, width: 20, direction: 1 },
  },
  {
    id: 'theme_lavender',
    name: 'Lavender dream',
    description: 'Soft purple drift',
    gradient: 'linear-gradient(135deg,#6644aa,#cc99ff,#eeddff)',
    type: 'wave',
    params: { palette: LAVENDER_PALETTE, speed: 30, width: 26, direction: 1 },
  },
  {
    id: 'theme_crimson_gold',
    name: 'Crimson & gold',
    description: 'Luxury red and gold',
    gradient: 'linear-gradient(135deg,#aa0020,#ff4060,#ffcc00)',
    type: 'wave',
    params: { palette: CRIMSON_GOLD_PALETTE, speed: 45, width: 18, direction: 1 },
  },
  {
    id: 'theme_coastal',
    name: 'Coastal',
    description: 'Ocean blue and foam',
    gradient: 'linear-gradient(135deg,#003366,#00aadd,#cceeff)',
    type: 'wave',
    params: { palette: COASTAL_PALETTE, speed: 35, width: 24, direction: 1 },
  },
  {
    id: 'theme_holi',
    name: 'Holi festival',
    description: 'Vivid festival colours',
    gradient: 'linear-gradient(135deg,#ff0077,#ffcc00,#00ddff,#aa00ff)',
    type: 'wave',
    params: { palette: HOLI_PALETTE, speed: 60, width: 14, direction: 1 },
  },
  {
    id: 'theme_tricolor',
    name: 'Tricolor',
    description: 'Saffron white green scroll',
    gradient: 'linear-gradient(135deg,#ff9933,#ffffff,#138808)',
    type: 'wave',
    params: { palette: PATRIOTIC_PALETTE, speed: 40, width: 20, direction: 1 },
  },
  {
    id: 'theme_mint_coral',
    name: 'Mint & coral',
    description: 'Fresh mint meets warm coral',
    gradient: 'linear-gradient(135deg,#00c8a8,#ffd0c0,#ff7860)',
    type: 'wave',
    params: { palette: MINT_CORAL_PALETTE, speed: 48, width: 18, direction: 1 },
  },
  {
    id: 'theme_copper',
    name: 'Copper shimmer',
    description: 'Warm metallic copper',
    gradient: 'linear-gradient(135deg,#8c5030,#c87830,#ffcc88)',
    type: 'wave',
    params: { palette: COPPER_PALETTE, speed: 36, width: 22, direction: 1 },
  },
  {
    id: 'theme_winter',
    name: 'Winter frost',
    description: 'Icy blue-white scroll',
    gradient: 'linear-gradient(135deg,#a0c8ff,#e8f4ff,#ffffff)',
    type: 'wave',
    params: { palette: HOLO_WINTER_PALETTE, speed: 28, width: 28, direction: 1 },
  },
  {
    id: 'theme_halloween_wave',
    name: 'Halloween wave',
    description: 'Orange and purple chase',
    gradient: 'linear-gradient(135deg,#ff6600,#220044,#ff8800,#6600aa)',
    type: 'wave',
    params: {
      palette: [[40, 0, 0], [255, 100, 0], [80, 0, 120], [255, 140, 0], [60, 0, 100], [40, 0, 0]],
      speed: 50, width: 16, direction: 1,
    },
  },
  {
    id: 'theme_reverse_sunset',
    name: 'Sunset reverse',
    description: 'Sunset scrolling backward',
    gradient: 'linear-gradient(135deg,#6600cc,#ff4488,#ffcc00,#ff6600)',
    type: 'wave',
    params: { palette: SUNSET_PALETTE, speed: 38, width: 24, direction: -1 },
  },

  // ── Comet (dim base + bright streak — firmware 3.4.7+) ───────────────────

  {
    id: 'chase',
    name: 'Chase',
    description: 'Dim blue base with cyan comet streak',
    gradient: 'linear-gradient(135deg,#001020,#0066ff,#00ddff)',
    type: 'comet',
    params: {
      palette: [[0, 25, 55], [0, 180, 255]],
      speed: 60,
      tail: 8,
      direction: 1,
    },
  },
  {
    id: 'meteor',
    name: 'Meteor',
    description: 'Night sky dim with white shooting star',
    gradient: 'linear-gradient(135deg,#050510,#9999ff,#ffffff)',
    type: 'comet',
    params: {
      palette: [[8, 8, 18], [255, 255, 255]],
      speed: 80,
      tail: 12,
      direction: 1,
    },
  },
  {
    id: 'bloodshot',
    name: 'Bloodshot',
    description: 'Dark crimson base with red reverse streak',
    gradient: 'linear-gradient(135deg,#100000,#cc0000,#ff4444)',
    type: 'comet',
    params: {
      palette: [[25, 0, 0], [255, 10, 0]],
      speed: 70,
      tail: 10,
      direction: -1,
    },
  },
  {
    id: 'comet_emerald',
    name: 'Emerald comet',
    description: 'Dark green base with emerald shooting star',
    gradient: 'linear-gradient(135deg,#001810,#00ff88,#a0ffcc)',
    type: 'comet',
    params: {
      palette: [[0, 35, 22], [0, 255, 140]],
      speed: 75,
      tail: 10,
      direction: 1,
    },
  },
  {
    id: 'comet_magenta',
    name: 'Magenta streak',
    description: 'Dark base with hot pink bolt',
    gradient: 'linear-gradient(135deg,#200010,#ff00aa,#ff88cc)',
    type: 'comet',
    params: {
      palette: [[25, 0, 12], [255, 0, 180]],
      speed: 82,
      tail: 9,
      direction: 1,
    },
  },
  {
    id: 'comet_gold',
    name: 'Gold meteor',
    description: 'Deep shadow base with golden shooting star',
    gradient: 'linear-gradient(135deg,#1a0800,#ffaa00,#fff5cc)',
    type: 'comet',
    params: {
      palette: [[20, 12, 0], [255, 200, 60]],
      speed: 78,
      tail: 11,
      direction: 1,
    },
  },
  {
    id: 'comet_orange',
    name: 'Orange blaze',
    description: 'Dark ember base with fiery orange streak',
    gradient: 'linear-gradient(135deg,#200800,#ff6600,#ffcc00)',
    type: 'comet',
    params: {
      palette: [[30, 10, 0], [255, 120, 0]],
      speed: 72,
      tail: 10,
      direction: 1,
    },
  },
  {
    id: 'comet_violet',
    name: 'Violet rush',
    description: 'Deep purple dim with violet bolt',
    gradient: 'linear-gradient(135deg,#100020,#8800ff,#cc88ff)',
    type: 'comet',
    params: {
      palette: [[15, 0, 35], [160, 0, 255]],
      speed: 80,
      tail: 8,
      direction: 1,
    },
  },
  {
    id: 'comet_teal',
    name: 'Teal streak',
    description: 'Dark aqua base with teal comet trail',
    gradient: 'linear-gradient(135deg,#001820,#00ccaa,#88ffee)',
    type: 'comet',
    params: {
      palette: [[0, 30, 35], [0, 220, 190]],
      speed: 76,
      tail: 9,
      direction: -1,
    },
  },

  // ── Twinkle ───────────────────────────────────────────────────────────────

  {
    id: 'sparkle',
    name: 'Sparkle',
    description: 'Warm white glitter',
    gradient: 'linear-gradient(135deg,#0a0a15,#111130,#fffacc)',
    type: 'twinkle',
    params: {
      palette: [[8, 8, 18], [255, 255, 240]],
      density: 3,
    },
  },
  {
    id: 'galaxy',
    name: 'Galaxy',
    description: 'Deep space stars',
    gradient: 'linear-gradient(135deg,#000008,#0a0020,#8888ff)',
    type: 'twinkle',
    params: {
      palette: [[0, 0, 8], [180, 180, 255]],
      density: 2,
    },
  },
  {
    id: 'xmas',
    name: 'Christmas',
    description: 'Red & green sparks',
    gradient: 'linear-gradient(135deg,#0a0000,#cc0000,#00aa00)',
    type: 'twinkle',
    params: {
      palette: [[5, 0, 0], [220, 0, 0]],
      density: 4,
    },
  },
  {
    id: 'twinkle_fireflies',
    name: 'Fireflies',
    description: 'Soft green summer sparks',
    gradient: 'linear-gradient(135deg,#001008,#44ff88,#aaffcc)',
    type: 'twinkle',
    params: { palette: [[0, 20, 10], [80, 255, 120]], density: 4 },
  },
  {
    id: 'twinkle_snow',
    name: 'Snowfall',
    description: 'Gentle white snow sparks',
    gradient: 'linear-gradient(135deg,#000818,#88aacc,#ffffff)',
    type: 'twinkle',
    params: { palette: [[0, 10, 30], [220, 240, 255]], density: 3 },
  },
  {
    id: 'twinkle_champagne',
    name: 'Champagne',
    description: 'Warm gold celebration sparks',
    gradient: 'linear-gradient(135deg,#1a1000,#ffcc66,#fff8e0)',
    type: 'twinkle',
    params: { palette: [[20, 15, 0], [255, 220, 140]], density: 5 },
  },
  {
    id: 'twinkle_holi',
    name: 'Holi sparks',
    description: 'Colourful festival glitter',
    gradient: 'linear-gradient(135deg,#ff0088,#ffcc00,#00ddff)',
    type: 'twinkle',
    params: { palette: [[20, 0, 30], [255, 200, 255]], density: 8 },
  },
  {
    id: 'twinkle_gold_star',
    name: 'Gold starburst',
    description: 'Bright golden sparks',
    gradient: 'linear-gradient(135deg,#1a0800,#ffaa00,#ffffff)',
    type: 'twinkle',
    params: { palette: [[15, 8, 0], [255, 220, 100]], density: 6 },
  },
  {
    id: 'twinkle_rose',
    name: 'Rose petals',
    description: 'Soft pink sparkles',
    gradient: 'linear-gradient(135deg,#200010,#ff88aa,#ffd0e0)',
    type: 'twinkle',
    params: { palette: [[25, 5, 15], [255, 150, 180]], density: 5 },
  },
  {
    id: 'twinkle_cyan',
    name: 'Cyber sparks',
    description: 'Electric cyan glitter',
    gradient: 'linear-gradient(135deg,#000818,#00ccff,#88ffff)',
    type: 'twinkle',
    params: { palette: [[0, 15, 25], [0, 220, 255]], density: 7 },
  },

  // ── Fire simulation ───────────────────────────────────────────────────────

  {
    id: 'fire',
    name: 'Fire',
    description: 'Natural flame — red, orange, yellow, warm white',
    gradient: 'linear-gradient(135deg,#1a0000,#cc2200,#ff8800,#ffee88,#fff8e8)',
    type: 'fire',
    params: { palette: FIRE_PALETTE, cooling: 46, sparking: 125 },
  },
  {
    id: 'fire_warm',
    name: 'Warm Hearth',
    description: 'Gentle campfire glow with soft warm tips',
    gradient: 'linear-gradient(135deg,#120000,#aa3300,#ff9900,#ffe8c8)',
    type: 'fire',
    params: {
      palette: [[12, 0, 0], [120, 20, 0], [220, 70, 0], [255, 160, 20], [255, 220, 160], [255, 245, 220]],
      cooling: 52, sparking: 95,
    },
  },
  {
    id: 'ice_fire',
    name: 'Ice',
    description: 'Frozen blue fire',
    gradient: 'linear-gradient(135deg,#000010,#0000cc,#00aaff,#ccffff)',
    type: 'fire',
    params: { palette: ICE_PALETTE, cooling: 40, sparking: 100 },
  },
  {
    id: 'inferno',
    name: 'Inferno',
    description: 'Intense hot fire',
    gradient: 'linear-gradient(135deg,#200000,#ff0000,#ffaa00,#ffffff)',
    type: 'fire',
    params: {
      palette: [[0, 0, 0], [120, 0, 0], [255, 0, 0], [255, 160, 0], [255, 255, 255]],
      cooling: 30, sparking: 160,
    },
  },
  {
    id: 'fire_violet',
    name: 'Violet flame',
    description: 'Mystic purple fire',
    gradient: 'linear-gradient(135deg,#100020,#8800cc,#ff88ff,#ffffff)',
    type: 'fire',
    params: { palette: VIOLET_FLAME_PALETTE, cooling: 35, sparking: 140 },
  },
  {
    id: 'fire_emerald',
    name: 'Emerald ember',
    description: 'Green mystical flames',
    gradient: 'linear-gradient(135deg,#001008,#00aa44,#88ffaa,#ccffee)',
    type: 'fire',
    params: {
      palette: [[0, 0, 0], [0, 60, 30], [0, 200, 80], [150, 255, 180], [255, 255, 255]],
      cooling: 38, sparking: 130,
    },
  },
  {
    id: 'fire_sunset',
    name: 'Sunset blaze',
    description: 'Orange-pink evening fire',
    gradient: 'linear-gradient(135deg,#200010,#ff4400,#ffaa88,#ffffcc)',
    type: 'fire',
    params: {
      palette: [[0, 0, 0], [120, 20, 0], [255, 80, 40], [255, 180, 120], [255, 240, 200]],
      cooling: 42, sparking: 150,
    },
  },
  {
    id: 'fire_candle',
    name: 'Candle',
    description: 'Gentle warm flicker',
    gradient: 'linear-gradient(135deg,#100800,#cc6600,#ffcc88)',
    type: 'fire',
    params: {
      palette: [[0, 0, 0], [80, 30, 0], [200, 100, 20], [255, 200, 100], [255, 240, 200]],
      cooling: 60, sparking: 80,
    },
  },

  // ── Strobe ────────────────────────────────────────────────────────────────

  {
    id: 'strobe',
    name: 'Strobe',
    description: 'Fast white flash',
    gradient: 'linear-gradient(135deg,#111,#fff)',
    type: 'strobe',
    params: { palette: [[255, 255, 255]], hz: 5, duty: 20 },
  },
  {
    id: 'strobe_red',
    name: 'Red alert',
    description: 'Red warning flash',
    gradient: 'linear-gradient(135deg,#200000,#ff0000)',
    type: 'strobe',
    params: { palette: [[255, 0, 0]], hz: 4, duty: 25 },
  },
  {
    id: 'strobe_blue',
    name: 'Blue pulse',
    description: 'Cool blue flash',
    gradient: 'linear-gradient(135deg,#000820,#0088ff)',
    type: 'strobe',
    params: { palette: [[0, 120, 255]], hz: 4, duty: 25 },
  },
  {
    id: 'strobe_party',
    name: 'Party pink',
    description: 'Hot pink strobe',
    gradient: 'linear-gradient(135deg,#200010,#ff00aa)',
    type: 'strobe',
    params: { palette: [[255, 0, 160]], hz: 6, duty: 18 },
  },
  {
    id: 'strobe_amber',
    name: 'Amber blink',
    description: 'Warm amber caution',
    gradient: 'linear-gradient(135deg,#1a0800,#ffaa00)',
    type: 'strobe',
    params: { palette: [[255, 160, 0]], hz: 3, duty: 35 },
  },
  {
    id: 'strobe_soft',
    name: 'Soft blink',
    description: 'Gentle slow pulse',
    gradient: 'linear-gradient(135deg,#080810,#8888aa,#cccccc)',
    type: 'strobe',
    params: { palette: [[200, 200, 220]], hz: 2, duty: 45 },
  },

  // ── Off ───────────────────────────────────────────────────────────────────

  {
    id: 'none',
    name: 'Stop',
    description: 'Stop all effects',
    gradient: 'linear-gradient(135deg,#0c0f14,#1b2433)',
    type: 'none',
    params: {},
  },
];

const sortWowFirst = (a: EffectDef, b: EffectDef) => {
  const aWow = a.id.startsWith('wow_');
  const bWow = b.id.startsWith('wow_');
  if (aWow && !bWow) return -1;
  if (!aWow && bWow) return 1;
  return 0;
};

const WOW_BREATHE_IDS = new Set([
  'breathe_neon', 'breathe_sunset', 'breathe_heartbeat',
  'breathe_diamond', 'breathe_cosmic', 'breathe_holo',
]);

/** Whole-letter breathe presets (width=0). WOW picks listed first. */
export const FADE_EFFECTS: EffectDef[] = EFFECTS.filter(
  (e) => e.type === 'wave' && (e.params.width === 0 || e.params.width === undefined) && e.id.startsWith('breathe_'),
).sort((a, b) => {
  const aF = WOW_BREATHE_IDS.has(a.id);
  const bF = WOW_BREATHE_IDS.has(b.id);
  if (aF && !bF) return -1;
  if (!aF && bF) return 1;
  return 0;
});

/** Letter-by-letter highlight chase (firmware 3.4.2+). */
export const LETTER_CHASE_EFFECTS: EffectDef[] = EFFECTS.filter((e) => e.type === 'letter_chase');

/** Per-letter colour gradient fusion + chaser (firmware 3.4.5+). */
export const LETTER_WAVE_EFFECTS: EffectDef[] = EFFECTS.filter((e) => e.type === 'letter_wave');

/** Running / motion effects — WOW picks listed first. */
export const RUNNING_EFFECTS: EffectDef[] = EFFECTS.filter(
  (e) =>
    e.type !== 'none' &&
    e.type !== 'strobe' &&
    e.type !== 'letter_chase' &&
    e.type !== 'letter_wave' &&
    ((e.type === 'wave' && (e.params.width ?? 0) > 0) ||
      e.type === 'comet' ||
      e.type === 'twinkle' ||
      e.type === 'fire'),
).sort(sortWowFirst);
