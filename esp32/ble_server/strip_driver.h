#pragma once
#include "strip_map.h"
#include <stdint.h>

// ── Effect type IDs ───────────────────────────────────────────────────────────
#define EFX_NONE    0   // LEDs off / static colour applied externally
#define EFX_WAVE    1   // scrolling colour-palette wave (also: pulse when width=0)
#define EFX_COMET   2   // moving dot with exponential tail
#define EFX_TWINKLE 3   // random pixel ignition + fade
#define EFX_FIRE    4   // heat-diffusion simulation
#define EFX_STROBE  5   // flash on/off at fixed frequency
#define EFX_LETTER_CHASE 6  // base colour on all letters; one letter highlighted at a time
#define EFX_LETTER_WAVE  7  // two-colour gradient per letter; chaser sync + slow scroll

#define MAX_PALETTE 8            // max colour stops per effect
#define MAX_GROUP_EFFECTS 26     // one group per letter (up to MAX_CONNECTORS)
#define MAX_FIRE_LEDS_PER_CONN 1000  // fire heat-map size per group (rest of strip stays static)

/*
 * EffectParams — fully describes a running effect.
 * Populated by ble_protocol.cpp from the incoming JSON and
 * passed into stripDriverRunEffect().
 *
 * Field meanings by type:
 *   WAVE    → palette, speed, width (0=pulse), direction
 *   COMET   → palette[0]=dim base (optional 2nd colour), palette[1]=head; tail, direction
 *             single colour only → black base (legacy)
 *   TWINKLE → palette[0]=background, palette[1]=spark colour, density
 *   FIRE    → palette (heat→colour map), cooling, sparking
 *   STROBE  → palette[0]=on colour, hz, duty
 *   LETTER_CHASE → speed 0-100 normal, 100-150 turbo (15-35 ms per step);
 *                  width=0 single letter, width>0 trail; direction +1/-1 loop;
 *                  ping_pong in JSON sets direction=0 (bounce forward/reverse)
 *   LETTER_WAVE  → palette[0]=colour A, palette[1]=colour B; per-letter gradient;
 *                  speed=letter step rate; density=gradient scroll (1-20);
 *                  width=0 single letter, width>0 trail; ping_pong via JSON
 */
struct EffectParams {
  uint8_t type;                       // EFX_* constant
  uint8_t palette_len;                // number of valid colours in palette
  uint8_t palette[MAX_PALETTE * 3];   // R,G,B triplets back-to-back
  uint8_t speed;    // 0-100  generic speed (wave scroll, comet chase, etc.)
  uint8_t width;    // wave: pixels per colour-cycle; 0 = whole-strip pulse
  uint8_t tail;     // comet: tail length in pixels
  uint8_t density;  // twinkle: sparks lit per frame (1-20)
  uint8_t cooling;  // fire: COOLING (20-80 typical)
  uint8_t sparking; // fire: SPARKING probability 0-255
  uint8_t hz;       // strobe: flashes per second (1-30)
  uint8_t duty;     // strobe: on-time percentage (0-100)
  int8_t  direction; // +1 forward, -1 reverse (wave / comet)
};

struct GroupEffectParams {
  EffectParams effect;           // internal LEDs (INTERNAL phase)
  EffectParams borderEffect;     // border fill / solid base colour
  EffectParams borderOverlay;    // optional chase on top during HOLD/INTERNAL
  bool         borderOverlayEnabled;
  uint16_t     borderFrameMs;    // ms between border animation frames
  uint16_t     borderHoldMs;     // ms border fully on before internal phase
  uint16_t     borderInternalMs; // ms for internal phase per cycle
  uint16_t     borderLoopHoldMs; // ms all letters hold before sequence restarts
  bool         borderConfigured; // true when JSON included "border"
  bool         wholeSignSync;    // true: continuous strip render + skip border letter gating
  uint32_t     connectorsMask;   // bit i -> connector index i (supports A–Z)
  char         presetId[24];     // metadata only; persisted for UI recall
};

/*
 * All public functions except stripDriverInit() and stripDriverTick() are
 * safe to call from any FreeRTOS task (including BLE callbacks).  They
 * enqueue a command that stripDriverTick() executes on the Arduino main task.
 */

void stripDriverInit(const StripMap* map);   // setup() only
void stripDriverReinit(const StripMap* map); // safe from any task
void stripDriverSetBrightness(uint8_t b);
void stripDriverAllOff(void);
void stripDriverTest(int idx, const char* pattern);
void stripDriverApplySegment(int idx, uint8_t r, uint8_t g, uint8_t b);

// Start a generic effect — safe from any task.
void stripDriverRunEffect(const EffectParams* p);
/** Whole-sign effect with optional border block from JSON (effect.run / scene effect mode). */
void stripDriverRunEffectEx(const GroupEffectParams* gp);
void stripDriverRunGroupEffect(const GroupEffectParams* gp);
void stripDriverApplyGroupBorder(const GroupEffectParams* gp);
/** Update border/breathe timing in place — does not restart sequence or reset phases. */
void stripDriverApplyLiveTiming(uint16_t frameMs, uint16_t holdMs, uint16_t internalMs,
                                uint16_t loopHoldMs, uint8_t breatheSpeed, bool updateBorder);
void stripDriverClearGroupEffects(void);

uint8_t stripDriverBrightness(void);

// Call only from loop() — drains queue and ticks the active effect.
void stripDriverTick(void);

/** Process queued strip commands without animation (safe from setup / after enqueue). */
void stripDriverDrainQueue(void);
