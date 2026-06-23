import { SignageClient } from '../ble/SignageClient';
import {
  DEFAULT_SCHEDULE,
  MAX_SLOT_SCENE_BYTES,
  ScheduleConfig,
  ScheduleState,
  SlotMeta,
  parseScheduleData,
  parseSlotMetaList,
  schedulePayload,
} from '../types/schedule';
import { ScenePayload } from '../types/scene';

export async function fetchSchedule(client: SignageClient): Promise<ScheduleState> {
  const res = await client.sendJson({ cmd: 'schedule.get' });
  return (
    parseScheduleData(res.data) ?? {
      ...DEFAULT_SCHEDULE,
      current_index: -1,
      remaining_ms: 0,
      paused: false,
      active: false,
    }
  );
}

export async function saveSchedule(client: SignageClient, config: ScheduleConfig): Promise<void> {
  const res = await client.sendJson({
    cmd: 'schedule.set',
    data: schedulePayload(config),
  });
  if (res.ok === false) throw new Error(String(res.err ?? 'schedule.set failed'));
}

export async function fetchSlotMeta(client: SignageClient): Promise<SlotMeta[]> {
  const res = await client.sendJson({ cmd: 'scene.slots.list' });
  return parseSlotMetaList(res.data);
}

export async function saveSceneSlot(
  client: SignageClient,
  slot: number,
  scene: ScenePayload,
  label?: string,
): Promise<void> {
  const bytes = new TextEncoder().encode(JSON.stringify(scene)).length;
  if (bytes > MAX_SLOT_SCENE_BYTES) {
    throw new Error(`Effect too large for playlist slot (${bytes} bytes). Max ${MAX_SLOT_SCENE_BYTES}.`);
  }
  const res = await client.sendJson({
    cmd: 'scene.slot.save',
    data: {
      slot,
      ...(label ? { label } : {}),
      scene,
    },
  });
  if (res.ok === false) throw new Error(String(res.err ?? 'scene.slot.save failed'));
}

export async function clearSceneSlot(client: SignageClient, slot: number): Promise<void> {
  const res = await client.sendJson({
    cmd: 'scene.slot.clear',
    data: { slot },
  });
  if (res.ok === false) throw new Error(String(res.err ?? 'scene.slot.clear failed'));
}
