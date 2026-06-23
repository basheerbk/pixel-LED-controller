import { DEFAULT_TIMING, TimingSettings } from '../components/TimingControls';
import { SceneGroup, ScenePayload } from '../types/scene';

/** Apply global timing sliders to one scene group (legacy migration only). */
export function mergeTimingIntoGroup(g: SceneGroup, timing: TimingSettings): SceneGroup {
  const isBreathe = g.effect.type === 'wave' && Number(g.effect.width ?? 0) === 0;
  const effect = isBreathe ? { ...g.effect, speed: timing.breatheSpeed } : { ...g.effect };
  const border = g.border
    ? {
        ...g.border,
        frame_ms: timing.borderFrameMs,
        hold_ms: timing.borderHoldMs,
        internal_ms: timing.borderInternalMs,
        loop_hold_ms: timing.loopHoldMs,
      }
    : undefined;
  return { ...g, effect, border };
}

export function mergeTimingIntoGroups(groups: SceneGroup[], timing: TimingSettings): SceneGroup[] {
  return groups.map((g) => mergeTimingIntoGroup(g, timing));
}

export function timingFromGroups(groups: SceneGroup[]): TimingSettings {
  const timing: TimingSettings = { ...DEFAULT_TIMING };
  const breathe = groups.find((g) => g.effect.type === 'wave' && Number(g.effect.width ?? 0) === 0);
  if (breathe && typeof breathe.effect.speed === 'number') {
    timing.breatheSpeed = breathe.effect.speed;
  }
  const withBorder = groups.find((g) => g.border);
  if (withBorder?.border) {
    const b = withBorder.border;
    if (typeof b.frame_ms === 'number') timing.borderFrameMs = b.frame_ms;
    if (typeof b.hold_ms === 'number') timing.borderHoldMs = b.hold_ms;
    if (typeof b.internal_ms === 'number') timing.borderInternalMs = b.internal_ms;
    if (typeof b.loop_hold_ms === 'number') timing.loopHoldMs = b.loop_hold_ms;
  }
  return timing;
}

type EffectScene = Extract<ScenePayload, { mode: 'effect' }>;

/** Apply global timing sliders to a whole-sign effect scene. */
export function mergeTimingIntoEffect(scene: EffectScene, timing: TimingSettings): EffectScene {
  const isBreathe = scene.effect.type === 'wave' && Number(scene.effect.width ?? 0) === 0;
  const effect = isBreathe ? { ...scene.effect, speed: timing.breatheSpeed } : { ...scene.effect };
  const border = scene.border
    ? {
        ...scene.border,
        frame_ms: timing.borderFrameMs,
        hold_ms: timing.borderHoldMs,
        internal_ms: timing.borderInternalMs,
        loop_hold_ms: timing.loopHoldMs,
      }
    : undefined;
  return { ...scene, effect, border };
}

export function timingFromEffect(scene: EffectScene): TimingSettings {
  const timing: TimingSettings = { ...DEFAULT_TIMING };
  if (scene.effect.type === 'wave' && Number(scene.effect.width ?? 0) === 0) {
    if (typeof scene.effect.speed === 'number') timing.breatheSpeed = scene.effect.speed;
  }
  if (scene.border) {
    const b = scene.border;
    if (typeof b.frame_ms === 'number') timing.borderFrameMs = b.frame_ms;
    if (typeof b.hold_ms === 'number') timing.borderHoldMs = b.hold_ms;
    if (typeof b.internal_ms === 'number') timing.borderInternalMs = b.internal_ms;
    if (typeof b.loop_hold_ms === 'number') timing.loopHoldMs = b.loop_hold_ms;
  }
  return timing;
}

export function timingSettingsEqual(a: TimingSettings, b: TimingSettings): boolean {
  return (
    a.breatheSpeed === b.breatheSpeed &&
    a.borderFrameMs === b.borderFrameMs &&
    a.borderHoldMs === b.borderHoldMs &&
    a.borderInternalMs === b.borderInternalMs &&
    a.loopHoldMs === b.loopHoldMs
  );
}
