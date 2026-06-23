/** Shared colour presets for solid fills (group + whole-sign). */
export type ColorPreset = {
  id: string;
  name: string;
  color: [number, number, number];
  gradient: string;
};

export const COLOR_PRESETS: ColorPreset[] = [
  { id: 'white', name: 'White', color: [255, 255, 255], gradient: 'linear-gradient(135deg,#fff,#d0d0d0)' },
  { id: 'warm_white', name: 'Warm white', color: [255, 240, 220], gradient: 'linear-gradient(135deg,#fff8f0,#ffe8d0)' },
  { id: 'red', name: 'Red', color: [255, 40, 0], gradient: 'linear-gradient(135deg,#ff2800,#ff6a00)' },
  { id: 'orange', name: 'Orange', color: [255, 120, 0], gradient: 'linear-gradient(135deg,#ff7800,#ffaa00)' },
  { id: 'amber', name: 'Amber', color: [255, 180, 0], gradient: 'linear-gradient(135deg,#ffb000,#ffd040)' },
  { id: 'gold', name: 'Gold', color: [255, 160, 0], gradient: 'linear-gradient(135deg,#ffa000,#ffe000)' },
  { id: 'yellow', name: 'Yellow', color: [255, 220, 0], gradient: 'linear-gradient(135deg,#ffdd00,#fff060)' },
  { id: 'green', name: 'Green', color: [0, 220, 80], gradient: 'linear-gradient(135deg,#006633,#00ff88)' },
  { id: 'teal', name: 'Teal', color: [0, 200, 170], gradient: 'linear-gradient(135deg,#008870,#40e8c8)' },
  { id: 'cyan', name: 'Cyan', color: [0, 220, 255], gradient: 'linear-gradient(135deg,#00aadd,#66ffff)' },
  { id: 'ocean', name: 'Blue', color: [0, 120, 255], gradient: 'linear-gradient(135deg,#0078ff,#00c2ff)' },
  { id: 'indigo', name: 'Indigo', color: [60, 0, 200], gradient: 'linear-gradient(135deg,#4400cc,#6644ff)' },
  { id: 'purple', name: 'Purple', color: [150, 0, 220], gradient: 'linear-gradient(135deg,#9600dc,#d400ff)' },
  { id: 'magenta', name: 'Magenta', color: [255, 0, 180], gradient: 'linear-gradient(135deg,#ff00aa,#ff66cc)' },
  { id: 'pink', name: 'Pink', color: [255, 100, 160], gradient: 'linear-gradient(135deg,#ff4488,#ffaacc)' },
  { id: 'rose', name: 'Rose', color: [255, 60, 100], gradient: 'linear-gradient(135deg,#ff3060,#ff88aa)' },
  { id: 'coral', name: 'Coral', color: [255, 100, 80], gradient: 'linear-gradient(135deg,#ff6048,#ffaa88)' },
  { id: 'mint', name: 'Mint', color: [100, 255, 200], gradient: 'linear-gradient(135deg,#60ffc8,#aaffee)' },
  { id: 'lavender', name: 'Lavender', color: [180, 140, 255], gradient: 'linear-gradient(135deg,#aa88ff,#ddccff)' },
];

/** Soft breathe on internal strip (5-stop palette → smooth fade in / out). */
export function solidEffectFromColor(color: [number, number, number]) {
  const dim = color.map((c) => Math.round(c * 0.25)) as [number, number, number];
  return {
    type: 'wave' as const,
    palette: [[0, 0, 0], dim, color, dim, [0, 0, 0]] as [number, number, number][],
    speed: 14,
    width: 0,
  };
}

/** Border fill uses palette colour only; comet type is ignored by firmware fill renderer. */
export function borderFromColor(
  color: [number, number, number],
  frameMs: number,
  holdMs: number,
  internalMs: number,
) {
  return {
    presetId: 'border_solid',
    effect: { type: 'comet' as const, palette: [color], tail: 6, speed: 50 },
    frame_ms: frameMs,
    hold_ms: holdMs,
    internal_ms: internalMs,
  };
}
