import { MAX_SCENE_JSON_BYTES, MAX_SCENE_JSON_BYTES_LEGACY } from '../types/scene';

/** Minimum firmware version the web app expects for full feature support. */
export const EXPECTED_FW_VERSION = '4.0.4';

export const FW_FEATURES = [
  'grouped_scene',
  'dual_strip',
  'live_timing',
  'running_effects',
  'chunked_map',
  'device_info',
  'border_sequence',
  'border_effects',
  'device_auth',
  'whole_sign_sync',
  'letter_chase',
  'letter_wave',
  'large_scene',
  'playlist_schedule',
] as const;

export type FwFeature = (typeof FW_FEATURES)[number];

export type DeviceInfo = {
  version: string;
  product: string;
  features: string[];
  max_groups: number;
  max_scene_bytes?: number;
  max_schedule_slots?: number;
  auth_required?: boolean;
  pin_configured?: boolean;
};

export function parseVersion(v: string): number[] {
  return v.split('.').map((n) => parseInt(n, 10) || 0);
}

/** True when device firmware is at least minVersion (semver-style). */
export function versionAtLeast(info: DeviceInfo | null, minVersion: string): boolean {
  if (!info?.version) return false;
  const got = parseVersion(info.version);
  const min = parseVersion(minVersion);
  for (let i = 0; i < Math.max(got.length, min.length); i++) {
    const g = got[i] ?? 0;
    const m = min[i] ?? 0;
    if (g > m) return true;
    if (g < m) return false;
  }
  return true;
}

export function isFirmwareCompatible(info: DeviceInfo | null): boolean {
  if (!info?.version) return false;
  const got = parseVersion(info.version);
  const want = parseVersion(EXPECTED_FW_VERSION);
  for (let i = 0; i < Math.max(got.length, want.length); i++) {
    const g = got[i] ?? 0;
    const w = want[i] ?? 0;
    if (g > w) return true;
    if (g < w) return false;
  }
  return true;
}

/** True when device advertises running_effects or runs firmware 2.2.0+. */
export function supportsRunningEffects(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('running_effects')) return true;
  return versionAtLeast(info, '2.2.0');
}

/** True when device advertises letter_chase or runs firmware 3.4.2+. */
export function supportsLetterChase(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('letter_chase')) return true;
  return versionAtLeast(info, '3.4.2');
}

/** True when device advertises letter_wave or runs firmware 3.4.5+. */
export function supportsLetterWave(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('letter_wave')) return true;
  return versionAtLeast(info, '3.4.5');
}

/** True when border effects are fully web-driven (wave/fire/twinkle on GPIO 22). */
export function supportsBorderEffects(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('border_effects')) return true;
  return versionAtLeast(info, '3.5.0');
}

/** True when device requires PIN login over BLE before control commands. */
export function supportsDeviceAuth(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('device_auth')) return true;
  return versionAtLeast(info, '3.6.0');
}

export function deviceAuthRequired(info: DeviceInfo | null): boolean {
  if (!supportsDeviceAuth(info)) return false;
  return info?.auth_required === true;
}

/** True when device supports 4 KB saved scenes and chunked scene.get for large payloads. */
export function supportsLargeScene(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('large_scene')) return true;
  return versionAtLeast(info, '3.7.1');
}

/** Max bytes for scene.save JSON — from device.info when available. */
export function maxSceneJsonBytes(info: DeviceInfo | null): number {
  if (typeof info?.max_scene_bytes === 'number' && info.max_scene_bytes > 0) {
    return info.max_scene_bytes;
  }
  if (supportsLargeScene(info)) return MAX_SCENE_JSON_BYTES;
  return MAX_SCENE_JSON_BYTES_LEGACY;
}

/** True when device supports standalone playlist scheduling. */
export function supportsPlaylistSchedule(info: DeviceInfo | null): boolean {
  if (!info) return false;
  if (info.features?.includes('playlist_schedule')) return true;
  return versionAtLeast(info, '3.8.0');
}

export function maxScheduleSlots(info: DeviceInfo | null): number {
  if (typeof info?.max_schedule_slots === 'number' && info.max_schedule_slots > 0) {
    return info.max_schedule_slots;
  }
  if (supportsPlaylistSchedule(info)) return 6;
  return 0;
}
