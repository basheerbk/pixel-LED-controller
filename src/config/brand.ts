import { EXPECTED_FW_VERSION } from './firmware';
import { MAX_INTERNAL_STRIP_LEDS } from './ledLimits';
import packageJson from '../../package.json';

export const PRODUCT_NAME = 'Mpix';
export const WEB_APP_VERSION = packageJson.version;
export const FIRMWARE_VERSION = EXPECTED_FW_VERSION;
export const MAX_LETTERS = 26;
export const MAX_PLAYLIST_ITEMS = 4;

/** Human-readable strip capacity for marketing copy */
export function formatStripCapacity(): string {
  return MAX_INTERNAL_STRIP_LEDS.toLocaleString();
}
