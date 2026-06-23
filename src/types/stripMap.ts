export type ConnectorId = string;

export interface ConnectorMap {
  id: ConnectorId;
  label: string | null;
  led_count: number;
  border_led_count: number;
  enabled: boolean;
  order: number;
}

export interface StripMap {
  version: number;
  sign_name: string;
  connectors: ConnectorMap[];
}

export const CONNECTOR_IDS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const MAX_CONNECTORS = CONNECTOR_IDS.length;

export function defaultStripMap(): StripMap {
  return {
    version: 1,
    sign_name: 'New Sign',
    connectors: CONNECTOR_IDS.map((id, order) => ({
      id,
      label: order === 0 ? 'R' : null,
      led_count: order === 0 ? 8 : 0,
      border_led_count: 0,
      enabled: order === 0,
      order,
    })),
  };
}

export function enabledConnectors(map: StripMap): ConnectorMap[] {
  return [...map.connectors]
    .filter((c) => c.enabled && c.led_count > 0)
    .sort((a, b) => a.order - b.order);
}

/**
 * Returns a compacted copy of the map for map.set BLE writes.
 * Only connectors that differ from the all-defaults state are included,
 * keeping the payload well under the 514-byte BLE MTU limit.
 * The firmware initialises unmentioned connectors from stripMapDefault,
 * so omitting them is safe.
 */
export function compactMapForSave(map: StripMap): StripMap {
  const nonTrivial = map.connectors.filter(
    (c, i) => c.enabled || c.led_count > 0 || c.border_led_count > 0 || c.label !== null || c.order !== i,
  );
  return { ...map, connectors: nonTrivial };
}
