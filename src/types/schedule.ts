import { ScenePayload } from './scene';

export const MAX_SCHEDULE_SLOTS = 4;
export const SCHEDULE_MIN_DURATION_MS = 60 * 1000;
export const SCHEDULE_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
export const MAX_SLOT_SCENE_BYTES = 1536;  // Must match MAX_SLOT_SCENE_BYTES in firmware config.h

export type ScheduleItem = {
  slot: number;
  duration_ms: number;
  label?: string;
};

export type ScheduleConfig = {
  enabled: boolean;
  loop: boolean;
  pause_while_connected: boolean;
  items: ScheduleItem[];
};

export type ScheduleRuntime = {
  current_index: number;
  remaining_ms: number;
  paused: boolean;
  active: boolean;
};

export type ScheduleState = ScheduleConfig & ScheduleRuntime;

export type SlotMeta = {
  slot: number;
  empty: boolean;
  label?: string;
  presetId?: string;
};

export const DEFAULT_SCHEDULE: ScheduleConfig = {
  enabled: true,
  loop: true,
  pause_while_connected: true,
  items: [],
};

export const DURATION_PRESETS = [
  { label: '1 min', ms: 1 * 60 * 1000 },
  { label: '2 min', ms: 2 * 60 * 1000 },
  { label: '3 min', ms: 3 * 60 * 1000 },
  { label: '4 min', ms: 4 * 60 * 1000 },
  { label: '5 min', ms: 5 * 60 * 1000 },
  { label: '10 min', ms: 10 * 60 * 1000 },
  { label: '15 min', ms: 15 * 60 * 1000 },
  { label: '30 min', ms: 30 * 60 * 1000 },
  { label: '1 hr', ms: 60 * 60 * 1000 },
  { label: '2 hr', ms: 120 * 60 * 1000 },
] as const;

export function formatDuration(ms: number): string {
  if (ms < 60 * 1000) return `${Math.round(ms / 1000)}s`;
  if (ms < 60 * 60 * 1000) return `${Math.round(ms / (60 * 1000))} min`;
  const h = Math.floor(ms / (60 * 60 * 1000));
  const m = Math.round((ms % (60 * 60 * 1000)) / (60 * 1000));
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function parseScheduleData(data: unknown): ScheduleState | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const itemsRaw = Array.isArray(d.items) ? d.items : [];
  const items: ScheduleItem[] = [];
  for (const raw of itemsRaw) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const slot = Number(o.slot);
    const duration_ms = Number(o.duration_ms);
    if (!Number.isFinite(slot) || slot < 0 || slot >= MAX_SCHEDULE_SLOTS) continue;
    if (!Number.isFinite(duration_ms) || duration_ms < SCHEDULE_MIN_DURATION_MS) continue;
    items.push({
      slot,
      duration_ms: Math.min(SCHEDULE_MAX_DURATION_MS, duration_ms),
      label: typeof o.label === 'string' ? o.label : undefined,
    });
  }

  return {
    enabled: d.enabled === true,
    loop: d.loop !== false,
    pause_while_connected: d.pause_while_connected !== false,
    items,
    current_index: typeof d.current_index === 'number' ? d.current_index : -1,
    remaining_ms: typeof d.remaining_ms === 'number' ? d.remaining_ms : 0,
    paused: d.paused === true,
    active: d.active === true,
  };
}

export function parseSlotMetaList(data: unknown): SlotMeta[] {
  if (!data || typeof data !== 'object') return [];
  const slots = (data as Record<string, unknown>).slots;
  if (!Array.isArray(slots)) return [];
  const result: SlotMeta[] = [];
  for (const raw of slots) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const slot = Number(o.slot);
    if (!Number.isFinite(slot)) continue;
    result.push({
      slot,
      empty: o.empty === true,
      label: typeof o.label === 'string' ? o.label : undefined,
      presetId: typeof o.presetId === 'string' ? o.presetId : undefined,
    });
  }
  return result;
}

export function schedulePayload(config: ScheduleConfig): Record<string, unknown> {
  return {
    enabled: config.enabled,
    loop: config.loop,
    pause_while_connected: config.pause_while_connected,
    items: config.items.map((item) => ({
      slot: item.slot,
      duration_ms: item.duration_ms,
      ...(item.label ? { label: item.label } : {}),
    })),
  };
}

export function sceneByteSize(scene: ScenePayload): number {
  return new TextEncoder().encode(JSON.stringify(scene)).length;
}

export function nextFreeSlot(currentItems: ScheduleItem[]): number | null {
  const used = new Set(currentItems.map((i) => i.slot));
  for (let i = 0; i < MAX_SCHEDULE_SLOTS; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}
