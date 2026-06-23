import { EffectType, EFFECTS } from '../data/effects';
import { COLOR_PRESETS } from '../data/colorPresets';
import { BORDER_EFFECTS } from '../data/borderEffects';

/** Must match MAX_GROUP_EFFECTS in firmware. */
export const MAX_SCENE_GROUPS = 26;

/** NVS scene JSON buffer size on ESP32 (firmware 3.7.1+). */
export const MAX_SCENE_JSON_BYTES = 4096;

/** Legacy firmware scene limit. */
export const MAX_SCENE_JSON_BYTES_LEGACY = 2048;

export type SceneSegment = {
  connector: string;
  color: [number, number, number];
};

export type SceneGroup = {
  connectors: string[];
  effect: { type: EffectType } & Record<string, unknown>;
  presetId?: string;
  border?: {
    presetId?: string;
    effect: { type: EffectType } & Record<string, unknown>;
    overlay_effect?: { type: EffectType } & Record<string, unknown>;
    frame_ms?: number;
    hold_ms?: number;
    internal_ms?: number;
    loop_hold_ms?: number;
  };
};

/** Payload stored on the ESP32 and sent via scene.save */
export type ScenePayload =
  | { mode: 'solid'; presetId?: string; segments: SceneSegment[] }
  | {
      mode: 'effect';
      presetId?: string;
      effect: { type: EffectType } & Record<string, unknown>;
      borderPresetId?: string;
      border?: SceneGroup['border'];
    }
  | { mode: 'grouped'; groups: SceneGroup[] }
  | { mode: 'none' };

function presetDisplayName(presetId: string | undefined): string | null {
  if (!presetId) return null;
  if (presetId.startsWith('solid_')) {
    const name = presetId.replace('solid_', '');
    if (name === 'custom') return 'Custom colour';
    const preset = COLOR_PRESETS.find((p) => p.id === name);
    return preset?.name ?? 'Solid';
  }
  const fx = EFFECTS.find((e) => e.id === presetId);
  return fx?.name ?? null;
}

export function sceneLabel(scene: ScenePayload | null): string {
  if (!scene) return 'Nothing selected';
  if (scene.mode === 'none') return 'Off';
  if (scene.mode === 'solid') {
    const named = presetDisplayName(scene.presetId);
    if (named) return named;
    const c = scene.segments[0]?.color;
    if (!c) return 'Custom colours';
    return `Colour ${c[0]},${c[1]},${c[2]}`;
  }
  if (scene.mode === 'grouped') {
    return `${scene.groups.length} legacy group${scene.groups.length === 1 ? '' : 's'}`;
  }
  const named = presetDisplayName(scene.presetId);
  if (named) {
    if (scene.mode === 'effect' && scene.border?.presetId) {
      const borderName = BORDER_EFFECTS.find((b) => b.id === scene.border?.presetId)?.name;
      if (borderName) return `${named} + ${borderName} border`;
    }
    return named;
  }
  const t = scene.effect.type;
  return t.charAt(0).toUpperCase() + t.slice(1) + ' effect';
}

function effectsMatch(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Convert legacy grouped scene with identical effects on all groups to whole-sign effect. */
export function migrateScenePayload(scene: ScenePayload | null): ScenePayload | null {
  if (!scene || scene.mode !== 'grouped' || scene.groups.length === 0) return scene;
  const first = scene.groups[0];
  const sameEffect = scene.groups.every(
    (g) => g.presetId === first.presetId && effectsMatch(g.effect, first.effect),
  );
  if (!sameEffect) return scene;
  return {
    mode: 'effect',
    presetId: first.presetId,
    effect: { ...first.effect },
  };
}

function asRgb(v: unknown): [number, number, number] | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const n = v.map((x) => Number(x));
  if (n.some((x) => !Number.isFinite(x))) return null;
  return [n[0], n[1], n[2]] as [number, number, number];
}

function parseGroup(raw: Record<string, unknown>): SceneGroup | null {
  const connectors = raw.connectors;
  if (!Array.isArray(connectors) || connectors.length === 0) return null;
  const ids = connectors.filter((c): c is string => typeof c === 'string');
  if (ids.length === 0) return null;
  const effect = raw.effect;
  if (!effect || typeof effect !== 'object') return null;
  const fx = effect as Record<string, unknown>;
  if (typeof fx.type !== 'string') return null;
  const group: SceneGroup = {
    connectors: ids,
    effect: fx as SceneGroup['effect'],
    presetId: typeof raw.presetId === 'string' ? raw.presetId : undefined,
  };
  const border = raw.border;
  if (border && typeof border === 'object') {
    const b = border as Record<string, unknown>;
    const be = b.effect;
    if (be && typeof be === 'object' && typeof (be as Record<string, unknown>).type === 'string') {
      const overlay = b.overlay_effect;
      group.border = {
        presetId: typeof b.presetId === 'string' ? b.presetId : undefined,
        effect: be as NonNullable<SceneGroup['border']>['effect'],
        frame_ms: typeof b.frame_ms === 'number' ? b.frame_ms : undefined,
        hold_ms: typeof b.hold_ms === 'number' ? b.hold_ms : undefined,
        internal_ms: typeof b.internal_ms === 'number' ? b.internal_ms : undefined,
        loop_hold_ms: typeof b.loop_hold_ms === 'number' ? b.loop_hold_ms : undefined,
      };
      if (overlay && typeof overlay === 'object' && typeof (overlay as Record<string, unknown>).type === 'string') {
        group.border.overlay_effect = overlay as NonNullable<SceneGroup['border']>['overlay_effect'];
      }
    }
  }
  return group;
}

/** Parse scene.get / NVS payload into a typed ScenePayload. */
export function parseScenePayload(data: unknown): ScenePayload | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const mode = d.mode;
  if (mode === 'none') return { mode: 'none' };
  if (mode === 'grouped') {
    const groups = d.groups;
    if (!Array.isArray(groups)) return null;
    const parsed = groups
      .map((g) => (g && typeof g === 'object' ? parseGroup(g as Record<string, unknown>) : null))
      .filter((g): g is SceneGroup => g !== null);
    return { mode: 'grouped', groups: parsed };
  }
  if (mode === 'solid') {
    const segments = d.segments;
    if (!Array.isArray(segments)) return null;
    const parsed: SceneSegment[] = [];
    for (const s of segments) {
      if (!s || typeof s !== 'object') continue;
      const seg = s as Record<string, unknown>;
      if (typeof seg.connector !== 'string') continue;
      const color = asRgb(seg.color);
      if (!color) continue;
      parsed.push({ connector: seg.connector, color });
    }
    if (parsed.length === 0) return null;
    return {
      mode: 'solid',
      presetId: typeof d.presetId === 'string' ? d.presetId : undefined,
      segments: parsed,
    };
  }
  if (mode === 'effect') {
    const effect = d.effect;
    if (!effect || typeof effect !== 'object') return null;
    const fx = effect as Record<string, unknown>;
    if (typeof fx.type !== 'string') return null;
    const out: Extract<ScenePayload, { mode: 'effect' }> = {
      mode: 'effect',
      presetId: typeof d.presetId === 'string' ? d.presetId : undefined,
      effect: fx as Extract<ScenePayload, { mode: 'effect' }>['effect'],
    };
    if (typeof d.borderPresetId === 'string') out.borderPresetId = d.borderPresetId;
    const border = d.border;
    if (border && typeof border === 'object') {
      const b = border as Record<string, unknown>;
      const be = b.effect;
      if (be && typeof be === 'object' && typeof (be as Record<string, unknown>).type === 'string') {
        const overlay = b.overlay_effect;
        out.border = {
          presetId: typeof b.presetId === 'string' ? b.presetId : undefined,
          effect: be as NonNullable<SceneGroup['border']>['effect'],
          frame_ms: typeof b.frame_ms === 'number' ? b.frame_ms : undefined,
          hold_ms: typeof b.hold_ms === 'number' ? b.hold_ms : undefined,
          internal_ms: typeof b.internal_ms === 'number' ? b.internal_ms : undefined,
          loop_hold_ms: typeof b.loop_hold_ms === 'number' ? b.loop_hold_ms : undefined,
        };
        if (overlay && typeof overlay === 'object' && typeof (overlay as Record<string, unknown>).type === 'string') {
          out.border!.overlay_effect = overlay as NonNullable<SceneGroup['border']>['overlay_effect'];
        }
      }
    }
    return out;
  }
  return null;
}

export function sceneToJson(scene: ScenePayload | null): string {
  return JSON.stringify(scene ?? { mode: 'none' });
}

export function scenesEqual(a: ScenePayload | null, b: ScenePayload | null): boolean {
  return sceneToJson(a) === sceneToJson(b);
}

export function estimateSceneBytes(scene: ScenePayload): number {
  return new TextEncoder().encode(sceneToJson(scene)).length;
}
