/** Must match esp32/ble_server/config.h */
export const MAX_LEDS_PER_CONNECTOR = 2000;
export const MAX_INTERNAL_STRIP_LEDS = 4096;

export function totalStripLeds(connectors: { enabled?: boolean; led_count: number }[]): number {
  return connectors
    .filter((c) => c.enabled !== false && c.led_count > 0)
    .reduce((sum, c) => sum + Math.min(c.led_count, MAX_LEDS_PER_CONNECTOR), 0);
}
