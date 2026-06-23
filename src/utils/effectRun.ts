import { SceneGroup, ScenePayload } from '../types/scene';
import { mergeTimingIntoEffect } from './timing';
import { TimingSettings } from '../components/TimingControls';

type EffectScene = Extract<ScenePayload, { mode: 'effect' }>;

function borderToBle(border: NonNullable<SceneGroup['border']>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    effect: border.effect,
    frame_ms: border.frame_ms,
    hold_ms: border.hold_ms,
    internal_ms: border.internal_ms,
    loop_hold_ms: border.loop_hold_ms,
  };
  if (border.presetId) out.presetId = border.presetId;
  if (border.overlay_effect) out.overlay_effect = border.overlay_effect;
  return out;
}

/** Build effect.run JSON payload from a whole-sign effect scene (includes optional border). */
export function effectRunPayload(
  scene: EffectScene,
  timing: TimingSettings,
): Record<string, unknown> {
  const timed = mergeTimingIntoEffect(scene, timing);
  const data: Record<string, unknown> = { ...timed.effect };
  if (timed.border) data.border = borderToBle(timed.border);
  return data;
}
