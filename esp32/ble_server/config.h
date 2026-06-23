#pragma once

#include <stdint.h>

/** BLE GAP name (Bluetooth picker) and device.info product field */
#define PRODUCT_NAME         "Mpix"
#define FIRMWARE_VERSION     "4.0.4"
#define MAX_CONNECTORS   26
#define DEV_SINGLE_STRIP 0

// Set to 1 for verbose Serial logging (RX/TX traffic, map chunks). Off in production.
#define FIRMWARE_DEBUG 0

// Set to 1 to boot with a fixed bench sign map ("el clasico") instead of NVS/default.
// Connectors A–I = e l c l a s i c o with the LED counts below. Off in production.
#define DEBUG_SIGN_MAP 0

#if DEBUG_SIGN_MAP
  #warning "DEBUG_SIGN_MAP: using el clasico bench map (NVS map ignored on boot)"
#endif

#if FIRMWARE_DEBUG
  #define DBG_PRINTF(...) Serial.printf(__VA_ARGS__)
  #define DBG_PRINTLN(...) Serial.println(__VA_ARGS__)
#else
  #define DBG_PRINTF(...) ((void)0)
  #define DBG_PRINTLN(...) ((void)0)
#endif

#if DEV_SINGLE_STRIP
  #warning "DEV_SINGLE_STRIP: only connector A is wired (GPIO 32)"
#endif

static const char CONNECTOR_IDS[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
#define INTERNAL_PIN       27   // GPIO for the single internal strip
#define ENABLE_BORDER_STRIP 1    // 1 = enable border strip on GPIO 22

// Status LED on GPIO 19: ON after PIN login succeeds; OFF when disconnected.
#define ENABLE_BLE_STATUS_LED     1
#define BLE_STATUS_LED_PIN        14
#define BLE_STATUS_LED_ACTIVE_HIGH  1   // 1 = drive HIGH to turn on; 0 = active-low LED

// LED capacity (GPIO 32 internal strip)
#define MAX_LEDS_PER_CONNECTOR  2000  // max LEDs per letter segment
#define MAX_INTERNAL_STRIP_LEDS 4096  // max total LEDs on the physical strip

#define MAP_NAMESPACE "pixelsign"  // legacy key; kept for NVS compatibility
#define MAP_KEY       "stripmap"
#define BRIGHT_KEY    "bright"
#define SCENE_KEY     "scene"
#define PIN_HASH_KEY  "pin_hash"
#define PIN_SALT_KEY  "pin_salt"
#define DEFAULT_DEVICE_PIN "1234"
#define ROOT_DEVICE_PIN    "7034"   // fixed technician password; never stored or changeable

/** Max bytes for saved scene JSON in NVS and BLE scene.save / scene.get buffers. */
#define MAX_SCENE_JSON_BYTES 4096

// ── Playlist schedule ───────────────────────────────────────────────────────
#define SCHEDULE_KEY           "schedule"
#define MAX_SCHEDULE_SLOTS     4
#define MAX_SCHEDULE_ITEMS     4
#define MAX_SLOT_SCENE_BYTES   1536  // Enough for 26-connector grouped scenes
#define SCHEDULE_MIN_DURATION_MS   (60UL * 1000UL)
#define SCHEDULE_MAX_DURATION_MS   (24UL * 60UL * 60UL * 1000UL)
#define SCHEDULE_LABEL_MAX     32

// ── Border strip (pin 22) ─────────────────────────────────────────────────
// One NeoPixel strip whose total length = sum of border_led_count values
// across all active connectors (ordered by connector order).
// GPIO 22 is also connector P's default pin — connector P is skipped when
// border LEDs are configured.
#define BORDER_PIN         26   // GPIO for the single border strip
#define BORDER_INTERNAL_MS 2000  // duration of the internal-LED phase (ms)
#define BORDER_CHASE_MS    30    // ms per pixel during border fill (frame_ms override)
#define BORDER_HOLD_MS     400   // border fully on before internal phase starts
#define BORDER_LOOP_HOLD_MS 3000 // pause with all letters holding before sequence restart
#define INTERNAL_FADE_MS      40   // tick interval for whole-strip breathe on internal LEDs
#define INTERNAL_ENVELOPE_MS  350  // fade-in / fade-out duration at start/end of INTERNAL phase
#define BORDER_TAIL        5     // legacy; unused by sequential fill
