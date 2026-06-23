// ─────────────────────────────────────────────────────────────────────────────
// borderEffects.ts — border (pin 22) effect catalogue.
//
// Add presets here and redeploy the web app — firmware 3.5.0+ runs any
// wave / comet / twinkle / fire / strobe params on the border strip.
//
// Comet: palette[0] = dim base, palette[1] = bright head (when 2 colours).
// ─────────────────────────────────────────────────────────────────────────────

import type { EffectDef, EffectParams, EffectType } from './effects';
import type { SceneGroup } from '../types/scene';

/** Border preset with optional overlay chase during HOLD/INTERNAL (firmware 2.3.0+). */
export type BorderEffectDef = EffectDef & {
  overlay?: EffectParams & { type: EffectType };
};

export function borderPayload(
  preset: BorderEffectDef,
  timing: { borderFrameMs: number; borderHoldMs: number; borderInternalMs: number; loopHoldMs: number },
): NonNullable<SceneGroup['border']> {
  const border: NonNullable<SceneGroup['border']> = {
    presetId: preset.id,
    effect: { type: preset.type, ...preset.params },
    frame_ms: timing.borderFrameMs,
    hold_ms: timing.borderHoldMs,
    internal_ms: timing.borderInternalMs,
    loop_hold_ms: timing.loopHoldMs,
  };
  if (preset.overlay) {
    const { type, ...overlayRest } = preset.overlay;
    border.overlay_effect = { type, ...overlayRest };
  }
  return border;
}

export const BORDER_EFFECTS: BorderEffectDef[] = [
  {
    id: 'border_white_red_loop',
    name: 'White Red Loop',
    description: 'White fill, then red chase on hold',
    gradient: 'linear-gradient(135deg,#ffffff,#ff2222,#ffffff)',
    type: 'comet',
    params: {
      palette: [[20, 20, 28], [255, 255, 255]],
      speed: 55,
      tail: 7,
      direction: 1,
    },
    overlay: { type: 'comet', palette: [[40, 0, 0], [255, 0, 0]], speed: 65, tail: 8, direction: 1 },
  },
  {
    id: 'border_wow_gold',
    name: 'Royal Gold',
    description: 'Luxury gold outline chase',
    gradient: 'linear-gradient(135deg,#1a1000,#cc8800,#ffe566,#fff8c0)',
    type: 'comet',
    params: {
      palette: [[26, 16, 0], [255, 200, 50]],
      speed: 55,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_wow_electric',
    name: 'Electric',
    description: 'Neon cyan pop on border',
    gradient: 'linear-gradient(135deg,#001018,#00ccff,#66ffff,#ffffff)',
    type: 'comet',
    params: {
      palette: [[0, 18, 55], [0, 255, 255]],
      speed: 60,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_wow_hotpink',
    name: 'Hot Pink',
    description: 'Bold magenta frame',
    gradient: 'linear-gradient(135deg,#180010,#ff0088,#ff66bb,#ffccee)',
    type: 'comet',
    params: {
      palette: [[40, 0, 24], [255, 0, 160]],
      speed: 58,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_wow_purple',
    name: 'Purple Reign',
    description: 'Royal violet glow',
    gradient: 'linear-gradient(135deg,#0a0018,#6600cc,#bb44ff,#eeccff)',
    type: 'comet',
    params: {
      palette: [[24, 0, 40], [160, 0, 255]],
      speed: 55,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_wow_sunset',
    name: 'Sunset Blaze',
    description: 'Fiery orange outline',
    gradient: 'linear-gradient(135deg,#180000,#ff4400,#ffaa00,#ffee88)',
    type: 'comet',
    params: {
      palette: [[40, 8, 0], [255, 90, 0]],
      speed: 55,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_wow_emerald',
    name: 'Emerald',
    description: 'Vivid green shine',
    gradient: 'linear-gradient(135deg,#001008,#00aa44,#00ff88,#aaffcc)',
    type: 'comet',
    params: {
      palette: [[0, 28, 14], [0, 255, 120]],
      speed: 55,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_wow_diamond',
    name: 'Diamond',
    description: 'Pure white brilliance',
    gradient: 'linear-gradient(135deg,#0a0a12,#aaaaaa,#ffffff,#f0f8ff)',
    type: 'comet',
    params: {
      palette: [[18, 18, 28], [255, 255, 255]],
      speed: 60,
      tail: 7,
      direction: 1,
    },
  },
  {
    id: 'border_wow_rainbow',
    name: 'Rainbow',
    description: 'Vivid magenta frame',
    gradient: 'linear-gradient(135deg,#ff0044,#ffaa00,#00ff88,#0088ff,#cc00ff)',
    type: 'comet',
    params: {
      palette: [[30, 0, 24], [255, 0, 200]],
      speed: 62,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_chase',
    name: 'Border Chase',
    description: 'Blue comet on border',
    gradient: 'linear-gradient(135deg,#001020,#0066ff,#00ddff)',
    type: 'comet',
    params: {
      palette: [[0, 12, 40], [0, 180, 255]],
      speed: 60,
      tail: 6,
      direction: 1,
    },
  },
  {
    id: 'border_meteor',
    name: 'Border Meteor',
    description: 'White shooting star',
    gradient: 'linear-gradient(135deg,#050510,#9999ff,#ffffff)',
    type: 'comet',
    params: {
      palette: [[8, 8, 20], [255, 255, 255]],
      speed: 80,
      tail: 8,
      direction: 1,
    },
  },
  {
    id: 'border_pulse',
    name: 'Border Pulse',
    description: 'Soft breathe on border',
    gradient: 'linear-gradient(135deg,#060c18,#1a5fb4,#d0e8ff)',
    type: 'wave',
    params: {
      palette: [[0, 0, 0], [0, 80, 220], [200, 230, 255], [0, 80, 220], [0, 0, 0]],
      speed: 18,
      width: 0,
    },
  },
  {
    id: 'border_strobe',
    name: 'Border Strobe',
    description: 'Quick border flash',
    gradient: 'linear-gradient(135deg,#111,#fff)',
    type: 'strobe',
    params: {
      palette: [[255, 255, 255]],
      hz: 4,
      duty: 25,
    },
  },
  {
    id: 'border_ember',
    name: 'Border Ember',
    description: 'Warm red comet',
    gradient: 'linear-gradient(135deg,#100000,#cc0000,#ff4444)',
    type: 'comet',
    params: {
      palette: [[30, 0, 0], [255, 40, 0]],
      speed: 55,
      tail: 5,
      direction: 1,
    },
  },
  {
    id: 'border_fire',
    name: 'Border Fire',
    description: 'Heat diffusion on outline',
    gradient: 'linear-gradient(135deg,#100000,#ff4400,#ffcc00,#fff8e0)',
    type: 'fire',
    params: {
      palette: [[10, 0, 0], [140, 8, 0], [255, 45, 0], [255, 130, 0], [255, 240, 200]],
      cooling: 46,
      sparking: 125,
    },
  },
  {
    id: 'border_twinkle',
    name: 'Border Twinkle',
    description: 'Sparkle on letter frame',
    gradient: 'linear-gradient(135deg,#060818,#4466aa,#aaccff,#ffffff)',
    type: 'twinkle',
    params: {
      palette: [[8, 12, 28], [200, 220, 255]],
      density: 4,
    },
  },
];

/** Default timing sent with border presets (overridable in Timing controls). */
export const BORDER_DEFAULT_FRAME_MS = 30;
export const BORDER_DEFAULT_INTERNAL_MS = 2000;
