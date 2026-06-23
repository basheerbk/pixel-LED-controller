#include "strip_driver.h"
#include "config.h"
#include <Adafruit_NeoPixel.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <string.h>
#include <math.h>
#include <Arduino.h>

typedef enum : uint8_t {
  SK_REINIT      = 1,
  SK_ALL_OFF     = 2,
  SK_TEST        = 3,
  SK_SEGMENT     = 4,
  SK_BRIGHTNESS  = 5,
  SK_EFFECT      = 6,  // legacy: one implicit group on all connectors
  SK_GROUP_EFFECT = 7, // grouped effect payload
  SK_GROUP_CLEAR  = 8,
  SK_LIVE_TIMING  = 9,
} StripKind;

struct LiveTimingParams {
  uint16_t frameMs;
  uint16_t holdMs;
  uint16_t internalMs;
  uint16_t loopHoldMs;
  uint8_t  breatheSpeed;
  uint8_t  updateBorder;
};

struct SmallParams {
  int     idx;
  uint8_t r, g, b;
  uint8_t brightness;
  char    pattern[11];
};

struct StripCmd {
  StripKind kind;
  union {
    SmallParams       s;
    StripMap          map;
    EffectParams      efx;
    GroupEffectParams gfx;
    LiveTimingParams  timing;
  };
};

struct GroupRuntime {
  bool active;
  GroupEffectParams gp;
  uint32_t phase;
  uint32_t lastTick;
  // Heat map only used by EFX_FIRE on this group's connector(s).
  uint8_t heat[MAX_FIRE_LEDS_PER_CONN];
};

static QueueHandle_t      g_queue;
static Adafruit_NeoPixel* g_internalStrip = nullptr;
static uint16_t           g_internalTotalLeds = 0;
static uint16_t           g_internalStart[MAX_CONNECTORS];
static uint16_t           g_internalCount[MAX_CONNECTORS];
static uint8_t            g_brightness = 255;
static bool               g_dirty = false;
static GroupRuntime       g_groups[MAX_GROUP_EFFECTS];

// ── Border strip (inactive when ENABLE_BORDER_STRIP=0; tick path is a no-op) ─
typedef enum : uint8_t {
  BPHASE_IDLE = 0,
  BPHASE_FILL,
  BPHASE_HOLD,
  BPHASE_INTERNAL,
  BPHASE_HOLDING,  // intro done; border+inner keep running
} BorderPhase;

#define MAX_BORDER_HEAT 128  // fire heat buffer per letter border segment

struct BorderLetterState {
  bool         active;
  BorderPhase  phase;
  uint16_t     fillCount;        // border pixels lit during FILL (0..segLen)
  uint32_t     lastMs;
  uint32_t     holdStartMs;
  uint32_t     internalStartMs;
  uint16_t     segStart;
  uint16_t     segLen;
  EffectParams borderEffect;
  EffectParams overlayEffect;
  bool         overlayEnabled;
  uint32_t     overlayPhase;
  uint32_t     overlayLastMs;
  uint32_t     animPhase;
  uint32_t     animLastMs;
  uint8_t      heat[MAX_BORDER_HEAT];
  uint16_t     frameMs;
  uint16_t     holdMs;
  uint16_t     internalMs;
};

static Adafruit_NeoPixel* g_borderStrip    = nullptr;
static uint16_t           g_borderTotalLeds = 0;
static BorderLetterState  g_borderLetters[MAX_CONNECTORS];
static int                g_seqOrder[MAX_CONNECTORS];
static int                g_seqCount       = 0;
static int                g_seqActive      = -1;  // index into g_seqOrder
static uint16_t           g_loopHoldMs     = BORDER_LOOP_HOLD_MS;
static uint32_t           g_allHoldStartMs = 0;

// Heat 0→255: ember → red → orange → yellow → warm white
static const uint8_t kFirePalette[] = {
  10, 0, 0, 140, 8, 0, 255, 45, 0, 255, 130, 0, 255, 210, 40, 255, 240, 200,
};

static bool connActive(int i) {
#if DEV_SINGLE_STRIP
  return i == 0;
#else
  return true;
#endif
}

static inline bool maskHas(uint32_t mask, int idx) {
  return ((mask >> idx) & 1u) != 0u;
}

static inline uint32_t allConnectorMask() {
  uint32_t m = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) if (connActive(i)) m |= (1u << i);
  return m;
}

static inline bool internalHasSegment(int idx) {
  return g_internalStrip && idx >= 0 && idx < MAX_CONNECTORS && g_internalCount[idx] > 0;
}

static inline uint16_t internalLen(int idx) {
  return internalHasSegment(idx) ? g_internalCount[idx] : 0;
}

// Sum LED counts for connectors in mask (logical continuous span).
static uint16_t totalInternalLedsInMask(uint32_t mask) {
  uint16_t total = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (maskHas(mask, i) && internalHasSegment(i)) total += internalLen(i);
  }
  return total;
}

// Map logical index 0..totalSpan-1 within mask to connector + local pixel.
static bool logicalAbsToConnector(uint16_t logicalAbs, uint32_t mask, int* outConn, uint16_t* outLocal) {
  uint16_t cursor = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!maskHas(mask, i) || !internalHasSegment(i)) continue;
    const uint16_t n = internalLen(i);
    if (logicalAbs < cursor + n) {
      *outConn = i;
      *outLocal = logicalAbs - cursor;
      return true;
    }
    cursor += n;
  }
  return false;
}

static bool useContinuousStrip(uint32_t mask) {
  int segs = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (maskHas(mask, i) && internalHasSegment(i)) segs++;
  }
  return segs > 1;
}

static inline bool isWholeSignMask(uint32_t mask) {
  return mask == allConnectorMask();
}

static inline uint32_t lerpColor(const uint8_t* lo, const uint8_t* hi, float frac) {
  return Adafruit_NeoPixel::Color(
    (uint8_t)(lo[0] + (hi[0] - lo[0]) * frac),
    (uint8_t)(lo[1] + (hi[1] - lo[1]) * frac),
    (uint8_t)(lo[2] + (hi[2] - lo[2]) * frac));
}

// Peak colour for whole-strip breathe (fade in / fade out on one hue).
static void peakColorFromPalette(const EffectParams* e, uint8_t* r, uint8_t* g, uint8_t* b) {
  const uint8_t len = e->palette_len;
  if (len == 0) {
    *r = 200; *g = 200; *b = 200;
    return;
  }
  if (len == 1) {
    *r = e->palette[0]; *g = e->palette[1]; *b = e->palette[2];
    return;
  }
  uint32_t bestLuma = 0;
  for (uint8_t i = 0; i < len; i++) {
    const uint8_t* c = &e->palette[i * 3];
    const uint32_t luma = (uint32_t)c[0] * 3u + (uint32_t)c[1] * 5u + (uint32_t)c[2] * 2u;
    if (luma > bestLuma) {
      bestLuma = luma;
      *r = c[0]; *g = c[1]; *b = c[2];
    }
  }
}

static uint32_t paletteSampleFor(const EffectParams* efx, float t) {
  const uint8_t* pal = efx->palette;
  uint8_t len = efx->palette_len;
  if (len == 0) { pal = kFirePalette; len = sizeof(kFirePalette) / 3; }
  if (len == 1) return Adafruit_NeoPixel::Color(pal[0], pal[1], pal[2]);
  t = t < 0.f ? 0.f : (t > 1.f ? 1.f : t);
  float pos = t * (len - 1);
  int lo = (int)pos;
  float frac = pos - lo;
  int hi = lo + 1;
  if (hi >= len) { lo = len - 1; hi = len - 1; frac = 0.f; }
  return lerpColor(&pal[lo * 3], &pal[hi * 3], frac);
}

static inline uint16_t internalAbsPixel(int idx, uint16_t localPx) {
  return (uint16_t)(g_internalStart[idx] + localPx);
}

static void clearConnector(int idx) {
  if (!internalHasSegment(idx)) return;
  for (uint16_t p = 0; p < g_internalCount[idx]; p++) {
    g_internalStrip->setPixelColor(internalAbsPixel(idx, p), 0, 0, 0);
  }
  g_dirty = true;
}

static void showConnector(int idx) {
  if (internalHasSegment(idx)) g_internalStrip->show();
}

static uint32_t getConnectorPixel(int idx, uint16_t localPx) {
  if (!internalHasSegment(idx) || localPx >= g_internalCount[idx]) return 0;
  return g_internalStrip->getPixelColor(internalAbsPixel(idx, localPx));
}

static void setConnectorPixel(int idx, uint16_t localPx, uint32_t c) {
  if (!internalHasSegment(idx) || localPx >= g_internalCount[idx]) return;
  g_internalStrip->setPixelColor(internalAbsPixel(idx, localPx), c);
  g_dirty = true;
}

static void setConnectorRgb(int idx, uint16_t localPx, uint8_t r, uint8_t g, uint8_t b) {
  if (!internalHasSegment(idx) || localPx >= g_internalCount[idx]) return;
  g_internalStrip->setPixelColor(internalAbsPixel(idx, localPx), r, g, b);
  g_dirty = true;
}

static void flushInternalStrip();

static void fillStrip(int idx, uint8_t r, uint8_t g, uint8_t b) {
  if (!internalHasSegment(idx)) return;
  for (uint16_t p = 0; p < g_internalCount[idx]; p++) {
    setConnectorRgb(idx, p, r, g, b);
  }
  flushInternalStrip();
}

static void clearGroupRuntime(GroupRuntime* gr) {
  gr->active = false;
  memset(&gr->gp, 0, sizeof(gr->gp));
  gr->phase = 0;
  gr->lastTick = 0;
  memset(gr->heat, 0, sizeof(gr->heat));
}

static void clearAllGroups() {
  for (int i = 0; i < MAX_GROUP_EFFECTS; i++) clearGroupRuntime(&g_groups[i]);
}

static bool anyWholeSignSyncEffect() {
  for (int gi = 0; gi < MAX_GROUP_EFFECTS; gi++) {
    if (g_groups[gi].active && g_groups[gi].gp.wholeSignSync) return true;
  }
  return false;
}

/** Assign a whole-sign effect to slot 0; preserve phase when only params change. */
static void applyWholeSignGroupEffect(const GroupEffectParams* gp) {
  const bool preserve =
    g_groups[0].active &&
    g_groups[0].gp.connectorsMask == gp->connectorsMask &&
    g_groups[0].gp.effect.type == gp->effect.type;
  const uint32_t keepPhase = preserve ? g_groups[0].phase : 0;
  const uint32_t keepLastTick = preserve ? g_groups[0].lastTick : 0;

  clearAllGroups();
  g_groups[0].active = true;
  g_groups[0].gp = *gp;
  g_groups[0].gp.wholeSignSync = true;
  g_groups[0].phase = keepPhase;
  g_groups[0].lastTick = keepLastTick;
  memset(g_groups[0].heat, 0, sizeof(g_groups[0].heat));
}

static void clearAllLeds() {
  if (g_internalStrip) {
    g_internalStrip->clear();
    g_internalStrip->show();
  }
#if ENABLE_BORDER_STRIP
  if (g_borderStrip) {
    g_borderStrip->clear();
    g_borderStrip->show();
  }
#endif
  g_dirty = false;
}

static void flushInternalStrip() {
  if (g_internalStrip) {
    g_internalStrip->show();
    g_dirty = false;
  }
}

static void borderLetterDefaults(BorderLetterState* bl);
static void seqStartLetter(int ci);
static void seqBuildAndStart(const StripMap* map, const int* sorted, int nSorted);

static void doReinit(const StripMap* map) {
  clearAllGroups();

  // Tear down existing shared internal strip.
  delete g_internalStrip;
  g_internalStrip = nullptr;
  g_internalTotalLeds = 0;
  memset(g_internalStart, 0, sizeof(g_internalStart));
  memset(g_internalCount, 0, sizeof(g_internalCount));

  delete g_borderStrip;
  g_borderStrip      = nullptr;
  g_borderTotalLeds = 0;
  g_seqCount        = 0;
  g_seqActive       = -1;
  memset(g_borderLetters, 0, sizeof(g_borderLetters));
  memset(g_seqOrder, 0, sizeof(g_seqOrder));

  uint16_t internalTotal = 0;
  uint16_t borderTotal = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    const ConnectorMap* c = &map->connectors[i];
    if (c->enabled && c->led_count > 0 && connActive(i)) {
      internalTotal += (c->led_count > MAX_LEDS_PER_CONNECTOR ? MAX_LEDS_PER_CONNECTOR : c->led_count);
    }
    if (ENABLE_BORDER_STRIP && c->enabled && c->border_led_count > 0) {
      borderTotal += c->border_led_count;
    }
  }

  if (internalTotal > MAX_INTERNAL_STRIP_LEDS) {
    Serial.printf("[DRV] strip too long: %u LEDs (max %u) — fix strip map\n",
                  (unsigned)internalTotal, (unsigned)MAX_INTERNAL_STRIP_LEDS);
    internalTotal = 0;
  }

  // Initialise shared internal strip on INTERNAL_PIN.
  if (internalTotal > 0) {
    g_internalStrip = new Adafruit_NeoPixel(internalTotal, INTERNAL_PIN, NEO_GRB + NEO_KHZ800);
    if (!g_internalStrip) {
      Serial.println("[DRV] OOM internal strip");
    } else {
      g_internalStrip->begin();
      g_internalStrip->setBrightness(g_brightness);
      g_internalStrip->clear();
      g_internalStrip->show();
      g_internalTotalLeds = internalTotal;
      DBG_PRINTF("[DRV] internal strip: GPIO %d, %u LEDs\n", INTERNAL_PIN, (unsigned)internalTotal);
    }
  }

  if (ENABLE_BORDER_STRIP && borderTotal > 0) {
    g_borderStrip = new Adafruit_NeoPixel(borderTotal, BORDER_PIN, NEO_GRB + NEO_KHZ800);
    if (!g_borderStrip) {
      Serial.println("[DRV] OOM border strip");
    } else {
      g_borderStrip->begin();
      g_borderStrip->setBrightness(g_brightness);
      g_borderStrip->clear();
      g_borderStrip->show();
      g_borderTotalLeds = borderTotal;
    }
  }

  const uint32_t now = millis();
  int sorted[MAX_CONNECTORS];
  int nSorted = MAX_CONNECTORS;
  for (int i = 0; i < MAX_CONNECTORS; i++) sorted[i] = i;
  for (int a = 1; a < nSorted; a++) {
    const int key = sorted[a];
    int b = a - 1;
    while (b >= 0 && map->connectors[sorted[b]].order > map->connectors[key].order) {
      sorted[b + 1] = sorted[b];
      b--;
    }
    sorted[b + 1] = key;
  }

  uint16_t internalOffset = 0;
  uint16_t borderOffset = 0;
  for (int si = 0; si < nSorted; si++) {
    const int ci = sorted[si];
    const ConnectorMap* c = &map->connectors[ci];

    const bool hasInternal = c->enabled && c->led_count > 0 && connActive(ci);
    const bool hasBorder = ENABLE_BORDER_STRIP && c->enabled && c->border_led_count > 0;

    if (hasInternal) {
      const uint16_t n = c->led_count > MAX_LEDS_PER_CONNECTOR ? MAX_LEDS_PER_CONNECTOR : c->led_count;
      g_internalStart[ci] = internalOffset;
      g_internalCount[ci] = n;
      internalOffset += n;
      DBG_PRINTF("[DRV] internal seg %c: start=%u len=%u\n",
                    c->id, (unsigned)g_internalStart[ci], (unsigned)g_internalCount[ci]);
    }

    if (!ENABLE_BORDER_STRIP) continue;

    BorderLetterState* bl = &g_borderLetters[ci];
    if (!hasInternal && !hasBorder) continue;
    bl->active   = true;
    bl->phase    = BPHASE_IDLE;
    bl->fillCount = 0;
    bl->segStart = borderOffset;
    bl->segLen   = hasBorder ? c->border_led_count : 0;
    borderLetterDefaults(bl);
    bl->lastMs = now;
    if (hasBorder) {
      borderOffset += c->border_led_count;
      DBG_PRINTF("[DRV] border seg %c: start=%u len=%u\n",
                    c->id, (unsigned)bl->segStart, (unsigned)bl->segLen);
    }
  }

  if (ENABLE_BORDER_STRIP) {
    seqBuildAndStart(map, sorted, nSorted);
    if (g_borderStrip) {
      DBG_PRINTF("[DRV] border strip: GPIO %d, %u LEDs, seq=%d letters\n",
                    BORDER_PIN, (unsigned)borderTotal, g_seqCount);
    } else {
      DBG_PRINTF("[DRV] no border strip, seq=%d letters\n", g_seqCount);
    }
  }
  g_dirty = false;
}

static bool post(const StripCmd* cmd) {
  if (!g_queue) return false;
  if (xQueueSend(g_queue, cmd, 0) != pdTRUE) {
    Serial.println("[DRV] queue full - command dropped");
    return false;
  }
  return true;
}

// Renderers for one group only (connector-scoped by mask).
static void renderWave(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint32_t mask = gr->gp.connectorsMask;
  const float sr = 0.0005f * (e->speed + 5);
  const float breatheRate = 0.004f * (e->speed + 5);
  uint8_t peakR = 0, peakG = 0, peakB = 0;
  if (e->width == 0) peakColorFromPalette(e, &peakR, &peakG, &peakB);

  const bool continuous = e->width > 0 && useContinuousStrip(mask);
  const uint16_t totalSpan = continuous ? totalInternalLedsInMask(mask) : 0;

  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!internalHasSegment(i) || !maskHas(mask, i)) continue;
    const uint16_t n = internalLen(i);
    for (uint16_t p = 0; p < n; p++) {
      if (e->width == 0) {
        const float t = (1.f - cosf((float)gr->phase * breatheRate)) * 0.5f;
        if (e->palette_len >= 3) {
          setConnectorPixel(i, p, paletteSampleFor(e, t));
        } else {
          setConnectorRgb(i, p, (uint8_t)(peakR * t), (uint8_t)(peakG * t), (uint8_t)(peakB * t));
        }
      } else if (continuous && totalSpan > 0) {
        uint16_t cursor = 0;
        for (int j = 0; j < i; j++) {
          if (maskHas(mask, j) && internalHasSegment(j)) cursor += internalLen(j);
        }
        const uint16_t logicalAbs = cursor + p;
        const uint16_t pp = (e->direction >= 0) ? logicalAbs : (totalSpan - 1 - logicalAbs);
        float t = fmodf((float)pp / (float)e->width + (float)gr->phase * sr, 1.f);
        if (t < 0.f) t += 1.f;
        setConnectorPixel(i, p, paletteSampleFor(e, t));
      } else {
        uint16_t pp = (e->direction >= 0) ? p : (n - 1 - p);
        float t = fmodf((float)pp / (float)e->width + (float)gr->phase * sr, 1.f);
        if (t < 0.f) t += 1.f;
        setConnectorPixel(i, p, paletteSampleFor(e, t));
      }
    }
  }
}

static void renderComet(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint32_t mask = gr->gp.connectorsMask;
  const bool hasBase = e->palette_len > 1;
  const uint8_t baseR = hasBase ? e->palette[0] : 0;
  const uint8_t baseG = hasBase ? e->palette[1] : 0;
  const uint8_t baseB = hasBase ? e->palette[2] : 0;
  const uint8_t hr = hasBase ? e->palette[3] : (e->palette_len > 0 ? e->palette[0] : 255);
  const uint8_t hg = hasBase ? e->palette[4] : (e->palette_len > 0 ? e->palette[1] : 255);
  const uint8_t hb = hasBase ? e->palette[5] : (e->palette_len > 0 ? e->palette[2] : 255);
  const uint8_t tl = e->tail > 0 ? e->tail : 6;
  const bool continuous = useContinuousStrip(mask);
  const uint16_t totalSpan = continuous ? totalInternalLedsInMask(mask) : 0;

  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!internalHasSegment(i) || !maskHas(mask, i)) continue;
    if (hasBase) {
      for (uint16_t p = 0; p < internalLen(i); p++) {
        setConnectorRgb(i, p, baseR, baseG, baseB);
      }
    } else {
      clearConnector(i);
    }
  }

  auto paintBright = [&](int ci, uint16_t lp, uint8_t r, uint8_t g, uint8_t b) {
    if (hasBase) {
      setConnectorRgb(ci, lp, r > baseR ? r : baseR, g > baseG ? g : baseG, b > baseB ? b : baseB);
    } else {
      setConnectorRgb(ci, lp, r, g, b);
    }
  };

  if (continuous && totalSpan > 0) {
    const uint16_t absPos = (uint16_t)(gr->phase % totalSpan);
    int ci = 0;
    uint16_t lp = 0;
    if (logicalAbsToConnector(absPos, mask, &ci, &lp)) {
      paintBright(ci, lp, hr, hg, hb);
    }
    for (uint8_t t = 1; t <= tl; t++) {
      const float decay = expf(-(float)t / (tl * 0.5f));
      const uint16_t tailAbs = (e->direction < 0)
        ? (uint16_t)((absPos + t) % totalSpan)
        : (uint16_t)((absPos + (uint16_t)totalSpan * 2u - t) % totalSpan);
      if (logicalAbsToConnector(tailAbs, mask, &ci, &lp)) {
        paintBright(ci, lp, (uint8_t)(hr * decay), (uint8_t)(hg * decay), (uint8_t)(hb * decay));
      }
    }
    return;
  }

  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!internalHasSegment(i) || !maskHas(mask, i)) continue;
    const uint16_t n = internalLen(i);
    const uint16_t pos = (uint16_t)(gr->phase % n);
    paintBright(i, pos, hr, hg, hb);
    for (uint8_t t = 1; t <= tl; t++) {
      const float decay = expf(-(float)t / (tl * 0.5f));
      const uint16_t tp = (e->direction < 0)
        ? (uint16_t)((pos + t) % n)
        : (uint16_t)((pos + (uint16_t)n * 2u - t) % n);
      paintBright(i, tp, (uint8_t)(hr * decay), (uint8_t)(hg * decay), (uint8_t)(hb * decay));
    }
  }
}

static void renderTwinkle(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint8_t bgR = e->palette_len > 0 ? e->palette[0] : 10;
  const uint8_t bgG = e->palette_len > 0 ? e->palette[1] : 10;
  const uint8_t bgB = e->palette_len > 0 ? e->palette[2] : 20;
  const uint8_t spR = e->palette_len > 1 ? e->palette[3] : 255;
  const uint8_t spG = e->palette_len > 1 ? e->palette[4] : 255;
  const uint8_t spB = e->palette_len > 1 ? e->palette[5] : 240;
  const uint8_t den = e->density > 0 ? e->density : 3;
  const uint8_t fade = 12;

  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!internalHasSegment(i) || !maskHas(gr->gp.connectorsMask, i)) continue;
    const uint16_t n = internalLen(i);
    for (uint16_t p = 0; p < n; p++) {
      uint32_t c = getConnectorPixel(i, p);
      uint8_t r = (uint8_t)((c >> 16) & 0xFF);
      uint8_t g = (uint8_t)((c >> 8) & 0xFF);
      uint8_t b = (uint8_t)(c & 0xFF);
      r = (r > bgR + fade) ? r - fade : bgR;
      g = (g > bgG + fade) ? g - fade : bgG;
      b = (b > bgB + fade) ? b - fade : bgB;
      setConnectorRgb(i, p, r, g, b);
    }
    for (uint8_t s = 0; s < den; s++) {
      uint16_t px = (uint16_t)(esp_random() % n);
      setConnectorRgb(i, px, spR, spG, spB);
    }
  }
}

static void simulateFireHeat(uint8_t* heat, uint16_t n, uint8_t cooling, uint8_t sparking) {
  if (n == 0) return;
  const uint8_t C = cooling > 0 ? cooling : 50;
  const uint8_t S = sparking > 0 ? sparking : 120;

  for (uint16_t p = 0; p < n; p++) {
    const int cool = (int)(esp_random() % ((C * 10 / n) + 2));
    heat[p] = heat[p] > cool ? (uint8_t)(heat[p] - cool) : 0;
  }
  for (int p = (int)n - 1; p >= 2; p--) {
    heat[p] = (uint8_t)((heat[p - 1] + heat[p - 2] + heat[p - 3]) / 3);
  }
  const uint16_t sparkBand = n < 7 ? n : 7;
  if (sparkBand > 0 && (uint8_t)(esp_random() & 0xFF) < S) {
    const uint16_t y = (uint16_t)(esp_random() % sparkBand);
    const int v = (int)heat[y] + 150 + (int)(esp_random() % 106);
    heat[y] = (uint8_t)(v > 255 ? 255 : v);
  }
}

static void renderFire(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint32_t mask = gr->gp.connectorsMask;
  const uint8_t C = e->cooling > 0 ? e->cooling : 50;
  const uint8_t S = e->sparking > 0 ? e->sparking : 120;

  if (useContinuousStrip(mask)) {
    const uint16_t totalSpan = totalInternalLedsInMask(mask);
    const uint16_t n = totalSpan < MAX_FIRE_LEDS_PER_CONN
      ? totalSpan : (uint16_t)MAX_FIRE_LEDS_PER_CONN;
    simulateFireHeat(gr->heat, n, C, S);
    for (uint16_t logical = 0; logical < n; logical++) {
      int ci = 0;
      uint16_t lp = 0;
      if (!logicalAbsToConnector(logical, mask, &ci, &lp)) continue;
      setConnectorPixel(ci, lp, paletteSampleFor(e, gr->heat[logical] / 255.f));
    }
    return;
  }

  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!internalHasSegment(i) || !maskHas(mask, i)) continue;
    const uint16_t len = internalLen(i);
    const uint16_t n = len < MAX_FIRE_LEDS_PER_CONN ? len : (uint16_t)MAX_FIRE_LEDS_PER_CONN;
    simulateFireHeat(gr->heat, n, C, S);
    for (uint16_t p = 0; p < n; p++) {
      setConnectorPixel(i, p, paletteSampleFor(e, gr->heat[p] / 255.f));
    }
  }
}

static void renderStrobe(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint8_t hz = e->hz > 0 ? e->hz : 4;
  const uint8_t duty = e->duty < 100 ? e->duty : 20;
  const uint32_t period = 1000 / hz;
  const uint32_t onMs = period * duty / 100;
  const bool on = (millis() % period) < onMs;
  const uint8_t r = on ? e->palette[0] : 0;
  const uint8_t g = on ? e->palette[1] : 0;
  const uint8_t b = on ? e->palette[2] : 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (!internalHasSegment(i) || !maskHas(gr->gp.connectorsMask, i)) continue;
    for (uint16_t p = 0; p < internalLen(i); p++) setConnectorRgb(i, p, r, g, b);
  }
}

// Map chase phase to active letter index (forward, reverse, or ping-pong bounce).
static int letterChaseActiveIndex(uint32_t phase, int nLetters, int8_t direction) {
  if (nLetters <= 1) return 0;
  if (direction == 0) {
    // Ping pong: 0..n-1, n-2..0, repeat (2*n-2 steps when n>1).
    const uint32_t cycle = (uint32_t)(2 * nLetters - 2);
    const uint32_t p = phase % cycle;
    if (p < (uint32_t)nLetters) return (int)p;
    return (int)(2 * nLetters - 2 - p);
  }
  if (direction < 0) {
    return (nLetters - 1) - (int)(phase % (uint32_t)nLetters);
  }
  return (int)(phase % (uint32_t)nLetters);
}

// Whole-sign base colour; highlights one connector (letter) at a time in index order.
static void renderLetterChase(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint32_t mask = gr->gp.connectorsMask;
  const uint8_t baseR = e->palette_len > 0 ? e->palette[0] : 255;
  const uint8_t baseG = e->palette_len > 0 ? e->palette[1] : 255;
  const uint8_t baseB = e->palette_len > 0 ? e->palette[2] : 255;
  const uint8_t hiR   = e->palette_len > 1 ? e->palette[3] : 255;
  const uint8_t hiG   = e->palette_len > 1 ? e->palette[4] : 255;
  const uint8_t hiB   = e->palette_len > 1 ? e->palette[5] : 0;

  int order[MAX_CONNECTORS];
  int nLetters = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (maskHas(mask, i) && internalHasSegment(i)) order[nLetters++] = i;
  }
  if (nLetters == 0) return;

  for (int li = 0; li < nLetters; li++) {
    const int ci = order[li];
    for (uint16_t p = 0; p < internalLen(ci); p++) {
      setConnectorRgb(ci, p, baseR, baseG, baseB);
    }
  }

  const int activeIdx = letterChaseActiveIndex(gr->phase, nLetters, e->direction);
  const int trailStart = e->width > 0 ? 0 : activeIdx;
  const int trailEnd   = activeIdx;
  for (int li = trailStart; li <= trailEnd; li++) {
    const int ci = order[li];
    for (uint16_t p = 0; p < internalLen(ci); p++) {
      setConnectorRgb(ci, p, hiR, hiG, hiB);
    }
  }
}

// Paint one letter with a slow-scrolling two-colour gradient (A→B across pixel span).
static void paintLetterGradient(int ci, const uint8_t* c0, const uint8_t* c1, float scrollT) {
  const uint16_t n = internalLen(ci);
  if (n == 0) return;
  for (uint16_t p = 0; p < n; p++) {
    float t = (n > 1) ? (float)p / (float)(n - 1) : 0.5f;
    t += scrollT;
    t -= floorf(t);
    setConnectorRgb(ci, p,
      (uint8_t)(c0[0] + (c1[0] - c0[0]) * t),
      (uint8_t)(c0[1] + (c1[1] - c0[1]) * t),
      (uint8_t)(c0[2] + (c1[2] - c0[2]) * t));
  }
}

// Dim solid fill for inactive letters during letter-wave chase.
static void paintLetterDim(int ci, const uint8_t* c0, uint8_t dim) {
  const uint8_t d = dim > 0 ? dim : 1;
  const uint8_t r = (uint8_t)((uint16_t)c0[0] * d / 255u);
  const uint8_t g = (uint8_t)((uint16_t)c0[1] * d / 255u);
  const uint8_t b = (uint8_t)((uint16_t)c0[2] * d / 255u);
  for (uint16_t p = 0; p < internalLen(ci); p++) {
    setConnectorRgb(ci, p, r, g, b);
  }
}

// Two-colour gradient within each active letter; letters step in chaser order.
static void renderLetterWave(GroupRuntime* gr) {
  const EffectParams* e = &gr->gp.effect;
  const uint32_t mask = gr->gp.connectorsMask;
  const uint8_t c0[3] = {
    e->palette_len > 0 ? e->palette[0] : 40,
    e->palette_len > 0 ? e->palette[1] : 40,
    e->palette_len > 0 ? e->palette[2] : 80,
  };
  const uint8_t c1[3] = {
    e->palette_len > 1 ? e->palette[3] : 255,
    e->palette_len > 1 ? e->palette[4] : 220,
    e->palette_len > 1 ? e->palette[5] : 80,
  };

  int order[MAX_CONNECTORS];
  int nLetters = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    if (maskHas(mask, i) && internalHasSegment(i)) order[nLetters++] = i;
  }
  if (nLetters == 0) return;

  const int activeIdx = letterChaseActiveIndex(gr->phase, nLetters, e->direction);
  const int trailStart = e->width > 0 ? 0 : activeIdx;
  const int trailEnd   = activeIdx;

  // density 1-20 → slow gradient scroll inside the lit letter(s)
  const uint8_t dens = e->density > 0 ? e->density : 6;
  const float scrollT = fmodf((float)millis() * (0.00012f + (float)dens * 0.00008f), 1.f);

  for (int li = 0; li < nLetters; li++) {
    const int ci = order[li];
    if (li >= trailStart && li <= trailEnd) {
      paintLetterGradient(ci, c0, c1, scrollT);
    } else {
      paintLetterDim(ci, c0, 36);
    }
  }
}

static uint32_t intervalFor(uint8_t type) {
  return (type == EFX_WAVE) ? 25 :
         (type == EFX_COMET) ? 50 :
         (type == EFX_TWINKLE) ? 35 :
         (type == EFX_FIRE) ? 40 :
         (type == EFX_STROBE) ? 8 : 25;
}

static uint32_t groupTickInterval(const EffectParams* e) {
  if (e->type == EFX_WAVE && e->width == 0) return INTERNAL_FADE_MS;
  if (e->type == EFX_LETTER_CHASE || e->type == EFX_LETTER_WAVE) {
    // speed 0-100 → 400-35 ms; 100-150 turbo → 35-15 ms per letter step
    if (e->speed <= 100) {
      const int ms = 400 - ((int)e->speed * 365) / 100;
      return (uint32_t)(ms < 35 ? 35 : ms);
    }
    const int turbo = (int)e->speed - 100;
    const int ms = 35 - (turbo * 20) / 50;
    return (uint32_t)(ms < 15 ? 15 : ms);
  }
  if (e->type == EFX_COMET) {
    const uint32_t base = intervalFor(EFX_COMET);
    if (e->speed == 0) return base;
    const int scaled = (int)base - (int)e->speed / 2;
    return (uint32_t)(scaled < 12 ? 12 : scaled);
  }
  return intervalFor(e->type);
}

static uint32_t overlayTickMs(const EffectParams* e) {
  const uint32_t base = intervalFor(e->type);
  if (e->speed == 0) return base;
  const int scaled = (int)base - (int)e->speed / 3;
  return (uint32_t)(scaled < 12 ? 12 : scaled);
}

static void renderGroupEffect(GroupRuntime* gr) {
  switch (gr->gp.effect.type) {
    case EFX_WAVE:    renderWave(gr); break;
    case EFX_COMET:   renderComet(gr); break;
    case EFX_TWINKLE: renderTwinkle(gr); break;
    case EFX_FIRE:    renderFire(gr); break;
    case EFX_STROBE:  renderStrobe(gr); break;
    case EFX_LETTER_CHASE: renderLetterChase(gr); break;
    case EFX_LETTER_WAVE:  renderLetterWave(gr); break;
    default: break;
  }
}

// Smooth brightness envelope during INTERNAL phase (border builds only).
static float internalEnvelope(int ci) {
  if (ci < 0 || ci >= MAX_CONNECTORS) return 0.f;
  BorderLetterState* bl = &g_borderLetters[ci];
  if (bl->phase != BPHASE_INTERNAL) return 0.f;
  const uint32_t elapsed = millis() - bl->internalStartMs;
  const uint32_t total = bl->internalMs > 0 ? bl->internalMs : (uint32_t)BORDER_INTERNAL_MS;
  uint32_t fadeMs = (uint32_t)INTERNAL_ENVELOPE_MS;
  if (fadeMs * 2 > total) fadeMs = total / 4;
  if (fadeMs < 80) fadeMs = 80;
  if (elapsed < fadeMs) {
    const float t = (float)elapsed / (float)fadeMs;
    return (1.f - cosf(t * 3.14159265f)) * 0.5f;
  }
  if (elapsed + fadeMs > total) {
    float t = (float)(total - elapsed) / (float)fadeMs;
    if (t < 0.f) t = 0.f;
    return (1.f - cosf(t * 3.14159265f)) * 0.5f;
  }
  return 1.f;
}

static void applyEnvelopeToConnector(int idx, float env) {
  if (env >= 0.999f || !internalHasSegment(idx)) return;
  const uint16_t n = internalLen(idx);
  for (uint16_t p = 0; p < n; p++) {
    const uint32_t c = getConnectorPixel(idx, p);
    setConnectorRgb(idx, p,
      (uint8_t)(((c >> 16) & 0xFF) * env),
      (uint8_t)(((c >> 8) & 0xFF) * env),
      (uint8_t)((c & 0xFF) * env));
  }
}

static void resetGroupPhasesForConnector(int ci) {
  if (anyWholeSignSyncEffect()) return;
  const uint32_t mask = (1u << ci);
  for (int gi = 0; gi < MAX_GROUP_EFFECTS; gi++) {
    if (g_groups[gi].active && maskHas(g_groups[gi].gp.connectorsMask, ci))
      g_groups[gi].phase = 0;
  }
}

static void borderLetterDefaults(BorderLetterState* bl) {
  memset(&bl->borderEffect, 0, sizeof(bl->borderEffect));
  bl->borderEffect.palette[0] = bl->borderEffect.palette[1] = bl->borderEffect.palette[2] = 255;
  bl->borderEffect.palette_len = 1;
  memset(&bl->overlayEffect, 0, sizeof(bl->overlayEffect));
  bl->overlayEnabled = false;
  bl->overlayPhase   = 0;
  bl->overlayLastMs  = 0;
  bl->animPhase      = 0;
  bl->animLastMs     = 0;
  memset(bl->heat, 0, sizeof(bl->heat));
  bl->frameMs     = BORDER_CHASE_MS;
  bl->holdMs      = BORDER_HOLD_MS;
  bl->internalMs  = BORDER_INTERNAL_MS;
  bl->phase       = BPHASE_IDLE;
  bl->fillCount   = 0;
}

static int seqActiveConnector() {
  if (g_seqActive < 0 || g_seqActive >= g_seqCount) return -1;
  return g_seqOrder[g_seqActive];
}

static int nextUnrevealedSeqIndex() {
  for (int si = 0; si < g_seqCount; si++) {
    if (g_borderLetters[g_seqOrder[si]].phase != BPHASE_HOLDING) return si;
  }
  return -1;
}

static bool allSeqLettersHolding() {
  if (g_seqCount == 0) return false;
  for (int si = 0; si < g_seqCount; si++) {
    if (g_borderLetters[g_seqOrder[si]].phase != BPHASE_HOLDING) return false;
  }
  return true;
}

static bool connectorShowsInternal(int ci) {
  if (g_seqCount == 0) return true;
  if (ci < 0 || ci >= MAX_CONNECTORS) return false;
  // Whole-sign sync: all letters show internal effect immediately.
  for (int gi = 0; gi < MAX_GROUP_EFFECTS; gi++) {
    if (g_groups[gi].active && g_groups[gi].gp.wholeSignSync
        && maskHas(g_groups[gi].gp.connectorsMask, ci)) {
      return true;
    }
  }
  BorderLetterState* bl = &g_borderLetters[ci];
  if (!bl->active) return false;
  return bl->phase == BPHASE_INTERNAL || bl->phase == BPHASE_HOLDING;
}

// Skip letter-by-letter border reveal — all letters show internal effect at once.
static void enableWholeSignSyncBorder(uint32_t mask) {
  if (!ENABLE_BORDER_STRIP || g_seqCount == 0) return;
  for (int ci = 0; ci < MAX_CONNECTORS; ci++) {
    if (!maskHas(mask, ci) || !g_borderLetters[ci].active) continue;
    BorderLetterState* bl = &g_borderLetters[ci];
    bl->phase = BPHASE_HOLDING;
    bl->fillCount = bl->segLen;
  }
  g_seqActive = -1;
  g_allHoldStartMs = millis();
}

static void seqClearLetterLeds(int ci) {
  if (ci < 0 || ci >= MAX_CONNECTORS) return;
  // Border letter-gating must not wipe pixels while a whole-sign effect runs.
  if (anyWholeSignSyncEffect()) return;
  clearConnector(ci);
  if (g_internalStrip) g_internalStrip->show();
}

static void seqStartLetter(int ci) {
  if (ci < 0 || ci >= MAX_CONNECTORS || !g_borderLetters[ci].active) return;
  BorderLetterState* bl = &g_borderLetters[ci];
  const uint32_t now = millis();
  bl->phase      = BPHASE_FILL;
  bl->fillCount  = 0;
  bl->lastMs     = now;
  bl->holdStartMs = 0;
  bl->internalStartMs = 0;
  bl->overlayPhase  = 0;
  bl->overlayLastMs = now;
  seqClearLetterLeds(ci);
}

static void seqBuildAndStart(const StripMap* map, const int* sorted, int nSorted) {
  if (!ENABLE_BORDER_STRIP) {
    g_seqCount = 0;
    g_seqActive = -1;
    return;
  }
  g_seqCount  = 0;
  g_seqActive = -1;
  for (int si = 0; si < nSorted; si++) {
    const int ci = sorted[si];
    const ConnectorMap* c = &map->connectors[ci];
    if (!g_borderLetters[ci].active) continue;
    if (c->led_count > 0 && !internalHasSegment(ci)) continue;
    g_seqOrder[g_seqCount++] = ci;
    g_borderLetters[ci].phase = BPHASE_IDLE;
  }
  if (g_seqCount > 0) {
    g_seqActive = 0;
    seqStartLetter(g_seqOrder[0]);
    Serial.printf("[DRV] border sequence: %d letters, first connector %c\n",
                  g_seqCount, map->connectors[g_seqOrder[0]].id);
  }
}

static void borderColourFromEffect(const EffectParams* e, uint8_t* r, uint8_t* g, uint8_t* b) {
  if (e->palette_len > 0) {
    *r = e->palette[0];
    *g = e->palette[1];
    *b = e->palette[2];
  } else {
    *r = *g = *b = 255;
  }
}

// Comet on border: palette[0]=dim base (solid fill), palette[1]=bright head when 2+ stops.
static void cometHeadFromEffect(const EffectParams* e, uint8_t* r, uint8_t* g, uint8_t* b) {
  const bool hasBase = e->palette_len > 1;
  if (hasBase) {
    *r = e->palette[3];
    *g = e->palette[4];
    *b = e->palette[5];
  } else if (e->palette_len > 0) {
    *r = e->palette[0];
    *g = e->palette[1];
    *b = e->palette[2];
  } else {
    *r = *g = *b = 255;
  }
}

#if ENABLE_BORDER_STRIP
static void setupWholeSignBorderFromEffect(GroupEffectParams* gp) {
  if (gp->effect.type == EFX_LETTER_CHASE || gp->effect.type == EFX_LETTER_WAVE) return;
  gp->borderEffect.type      = EFX_COMET;
  gp->borderEffect.tail      = gp->effect.tail > 0 ? gp->effect.tail : 8;
  gp->borderEffect.speed     = gp->effect.speed;
  gp->borderEffect.direction = gp->effect.direction != 0 ? gp->effect.direction : 1;
  if (gp->effect.palette_len > 0) {
    memcpy(gp->borderEffect.palette, gp->effect.palette, gp->effect.palette_len * 3);
    gp->borderEffect.palette_len = gp->effect.palette_len;
  } else {
    gp->borderEffect.palette[0] = gp->borderEffect.palette[1] = gp->borderEffect.palette[2] = 255;
    gp->borderEffect.palette_len = 1;
  }
  gp->borderFrameMs    = BORDER_CHASE_MS;
  gp->borderInternalMs = BORDER_INTERNAL_MS;
}

#endif

static void renderBorderFillSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                    const EffectParams* e, uint16_t fillCount) {
  uint8_t r, g, b;
  borderColourFromEffect(e, &r, &g, &b);
  for (uint16_t p = 0; p < segLen; p++) {
    if (p < fillCount) strip->setPixelColor(segStart + p, r, g, b);
    else               strip->setPixelColor(segStart + p, 0, 0, 0);
  }
}

static void renderBorderSolidSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                     const EffectParams* e) {
  uint8_t r, g, b;
  borderColourFromEffect(e, &r, &g, &b);
  for (uint16_t p = 0; p < segLen; p++) {
    strip->setPixelColor(segStart + p, r, g, b);
  }
}

static void compositeBorderPixel(Adafruit_NeoPixel* strip, uint16_t idx,
                                 uint8_t r, uint8_t g, uint8_t b) {
  const uint32_t c = strip->getPixelColor(idx);
  const uint8_t er = (uint8_t)((c >> 16) & 0xFF);
  const uint8_t eg = (uint8_t)((c >> 8) & 0xFF);
  const uint8_t eb = (uint8_t)(c & 0xFF);
  strip->setPixelColor(idx,
    r > er ? r : er,
    g > eg ? g : eg,
    b > eb ? b : eb);
}

static void renderBorderCometOverlay(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                     const EffectParams* e, uint32_t phase) {
  if (segLen == 0 || e->type != EFX_COMET) return;
  const bool hasBase = e->palette_len > 1;
  const uint8_t baseR = hasBase ? e->palette[0] : 0;
  const uint8_t baseG = hasBase ? e->palette[1] : 0;
  const uint8_t baseB = hasBase ? e->palette[2] : 0;
  uint8_t hr, hg, hb;
  cometHeadFromEffect(e, &hr, &hg, &hb);
  const uint8_t tl = e->tail > 0 ? e->tail : 6;
  const uint16_t n = segLen;
  const uint16_t pos = (uint16_t)(phase % n);

  auto paint = [&](uint16_t idx, uint8_t r, uint8_t g, uint8_t b) {
    if (hasBase) {
      compositeBorderPixel(strip, idx,
        r > baseR ? r : baseR, g > baseG ? g : baseG, b > baseB ? b : baseB);
    } else {
      compositeBorderPixel(strip, idx, r, g, b);
    }
  };

  paint(segStart + pos, hr, hg, hb);
  for (uint8_t t = 1; t <= tl; t++) {
    const float decay = expf(-(float)t / (tl * 0.5f));
    const uint16_t tp = (e->direction < 0)
      ? (uint16_t)((pos + t) % n)
      : (uint16_t)((pos + (uint16_t)n * 2u - t) % n);
    paint(segStart + tp,
      (uint8_t)(hr * decay), (uint8_t)(hg * decay), (uint8_t)(hb * decay));
  }
}

static bool borderEffectIsAnimated(uint8_t type) {
  return type == EFX_COMET || type == EFX_WAVE || type == EFX_TWINKLE ||
         type == EFX_FIRE || type == EFX_STROBE;
}

static uint32_t borderEffectPhaseForLetter(const BorderLetterState* bl) {
  if (anyWholeSignSyncEffect() && g_groups[0].active) {
    const uint8_t bt = bl->borderEffect.type;
    const uint8_t it = g_groups[0].gp.effect.type;
    if (bt == EFX_COMET && it == EFX_COMET) return g_groups[0].phase;
    if (bt == EFX_WAVE && it == EFX_WAVE) return g_groups[0].phase;
  }
  return bl->animPhase;
}

static void tickBorderLetterAnim(BorderLetterState* bl, uint32_t now) {
  const EffectParams* e = &bl->borderEffect;
  if (!borderEffectIsAnimated(e->type) || e->type == EFX_STROBE) return;
  if (anyWholeSignSyncEffect() && g_groups[0].active) {
    const uint8_t bt = e->type;
    const uint8_t it = g_groups[0].gp.effect.type;
    if (bt == it && (bt == EFX_COMET || bt == EFX_WAVE)) return;
  }
  const uint32_t ms = groupTickInterval(e);
  if (!bl->animLastMs || now - bl->animLastMs >= ms) {
    bl->animLastMs = now;
    bl->animPhase++;
  }
}

static void renderBorderCometSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                     const EffectParams* e, uint32_t phase) {
  if (segLen == 0 || e->type != EFX_COMET) return;
  const bool hasBase = e->palette_len > 1;
  const uint8_t baseR = hasBase ? e->palette[0] : 0;
  const uint8_t baseG = hasBase ? e->palette[1] : 0;
  const uint8_t baseB = hasBase ? e->palette[2] : 0;
  uint8_t hr, hg, hb;
  cometHeadFromEffect(e, &hr, &hg, &hb);
  const uint8_t tl = e->tail > 0 ? e->tail : 6;
  const uint16_t n = segLen;
  const uint16_t pos = (uint16_t)(phase % n);

  for (uint16_t p = 0; p < segLen; p++) {
    strip->setPixelColor(segStart + p, baseR, baseG, baseB);
  }

  auto paint = [&](uint16_t idx, uint8_t r, uint8_t g, uint8_t b) {
    if (hasBase) {
      compositeBorderPixel(strip, idx,
        r > baseR ? r : baseR, g > baseG ? g : baseG, b > baseB ? b : baseB);
    } else {
      strip->setPixelColor(idx, r, g, b);
    }
  };

  paint(segStart + pos, hr, hg, hb);
  for (uint8_t t = 1; t <= tl; t++) {
    const float decay = expf(-(float)t / (tl * 0.5f));
    const uint16_t tp = (e->direction < 0)
      ? (uint16_t)((pos + t) % n)
      : (uint16_t)((pos + (uint16_t)n * 2u - t) % n);
    paint(segStart + tp,
      (uint8_t)(hr * decay), (uint8_t)(hg * decay), (uint8_t)(hb * decay));
  }
}

static void renderBorderWaveSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                    const EffectParams* e, uint32_t phase) {
  if (segLen == 0 || e->type != EFX_WAVE) return;
  const float breatheRate = 0.004f * (e->speed + 5);
  const float sr = 0.0005f * (e->speed + 5);
  uint8_t peakR = 0, peakG = 0, peakB = 0;
  if (e->width == 0) peakColorFromPalette(e, &peakR, &peakG, &peakB);

  for (uint16_t p = 0; p < segLen; p++) {
    if (e->width == 0) {
      const float t = (1.f - cosf((float)phase * breatheRate)) * 0.5f;
      if (e->palette_len >= 3) {
        const uint32_t c = paletteSampleFor(e, t);
        strip->setPixelColor(segStart + p, (uint8_t)((c >> 16) & 0xFF),
                             (uint8_t)((c >> 8) & 0xFF), (uint8_t)(c & 0xFF));
      } else {
        strip->setPixelColor(segStart + p,
          (uint8_t)(peakR * t), (uint8_t)(peakG * t), (uint8_t)(peakB * t));
      }
    } else {
      float t = fmodf((float)phase * sr + (float)p / (float)(segLen > 0 ? segLen : 1), 1.f);
      if (t < 0.f) t += 1.f;
      const uint32_t c = paletteSampleFor(e, t);
      strip->setPixelColor(segStart + p, (uint8_t)((c >> 16) & 0xFF),
                           (uint8_t)((c >> 8) & 0xFF), (uint8_t)(c & 0xFF));
    }
  }
}

static void renderBorderStrobeSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                      const EffectParams* e) {
  if (segLen == 0 || e->type != EFX_STROBE) return;
  const uint8_t hz = e->hz > 0 ? e->hz : 4;
  const uint8_t duty = e->duty < 100 ? e->duty : 20;
  const uint32_t period = 1000 / hz;
  const uint32_t onMs = period * duty / 100;
  const bool on = (millis() % period) < onMs;
  const uint8_t r = on && e->palette_len > 0 ? e->palette[0] : 0;
  const uint8_t g = on && e->palette_len > 0 ? e->palette[1] : 0;
  const uint8_t b = on && e->palette_len > 0 ? e->palette[2] : 0;
  for (uint16_t p = 0; p < segLen; p++) {
    strip->setPixelColor(segStart + p, r, g, b);
  }
}

static void renderBorderTwinkleSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                       const EffectParams* e) {
  if (segLen == 0 || e->type != EFX_TWINKLE) return;
  const uint8_t bgR = e->palette_len > 0 ? e->palette[0] : 10;
  const uint8_t bgG = e->palette_len > 0 ? e->palette[1] : 10;
  const uint8_t bgB = e->palette_len > 0 ? e->palette[2] : 20;
  const uint8_t spR = e->palette_len > 1 ? e->palette[3] : 255;
  const uint8_t spG = e->palette_len > 1 ? e->palette[4] : 255;
  const uint8_t spB = e->palette_len > 1 ? e->palette[5] : 240;
  const uint8_t den = e->density > 0 ? e->density : 3;
  const uint8_t fade = 12;

  for (uint16_t p = 0; p < segLen; p++) {
    const uint32_t c = strip->getPixelColor(segStart + p);
    uint8_t r = (uint8_t)((c >> 16) & 0xFF);
    uint8_t g = (uint8_t)((c >> 8) & 0xFF);
    uint8_t b = (uint8_t)(c & 0xFF);
    r = (r > bgR + fade) ? (uint8_t)(r - fade) : bgR;
    g = (g > bgG + fade) ? (uint8_t)(g - fade) : bgG;
    b = (b > bgB + fade) ? (uint8_t)(b - fade) : bgB;
    strip->setPixelColor(segStart + p, r, g, b);
  }
  for (uint8_t s = 0; s < den; s++) {
    const uint16_t px = (uint16_t)(esp_random() % segLen);
    strip->setPixelColor(segStart + px, spR, spG, spB);
  }
}

static void renderBorderFireSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                    const EffectParams* e, uint8_t* heat) {
  if (segLen == 0 || e->type != EFX_FIRE || !heat) return;
  const uint16_t n = segLen > MAX_BORDER_HEAT ? MAX_BORDER_HEAT : segLen;
  const uint8_t C = e->cooling > 0 ? e->cooling : 50;
  const uint8_t S = e->sparking > 0 ? e->sparking : 120;
  simulateFireHeat(heat, n, C, S);
  for (uint16_t p = 0; p < segLen; p++) {
    const uint16_t hi = p < n ? p : (n > 0 ? n - 1 : 0);
    const uint32_t c = paletteSampleFor(e, heat[hi] / 255.f);
    strip->setPixelColor(segStart + p, (uint8_t)((c >> 16) & 0xFF),
                         (uint8_t)((c >> 8) & 0xFF), (uint8_t)(c & 0xFF));
  }
}

static void renderBorderEffectSegment(Adafruit_NeoPixel* strip, uint16_t segStart, uint16_t segLen,
                                      const EffectParams* e, uint32_t phase, uint8_t* heat) {
  if (segLen == 0) return;
  switch (e->type) {
    case EFX_COMET:   renderBorderCometSegment(strip, segStart, segLen, e, phase); break;
    case EFX_WAVE:    renderBorderWaveSegment(strip, segStart, segLen, e, phase); break;
    case EFX_STROBE:  renderBorderStrobeSegment(strip, segStart, segLen, e); break;
    case EFX_TWINKLE: renderBorderTwinkleSegment(strip, segStart, segLen, e); break;
    case EFX_FIRE:    renderBorderFireSegment(strip, segStart, segLen, e, heat); break;
    case EFX_NONE:
      for (uint16_t p = 0; p < segLen; p++) strip->setPixelColor(segStart + p, 0, 0, 0);
      break;
    default:
      renderBorderSolidSegment(strip, segStart, segLen, e);
      break;
  }
}

static void applyLiveTimingInPlace(uint16_t frameMs, uint16_t holdMs, uint16_t internalMs,
                                    uint16_t loopHoldMs, uint8_t breatheSpeed, bool updateBorder) {
  if (ENABLE_BORDER_STRIP && updateBorder && g_borderTotalLeds > 0) {
    if (loopHoldMs > 0) g_loopHoldMs = loopHoldMs;
    for (int ci = 0; ci < MAX_CONNECTORS; ci++) {
      BorderLetterState* bl = &g_borderLetters[ci];
      if (!bl->active) continue;
      if (frameMs > 0) bl->frameMs = frameMs;
      if (holdMs > 0) bl->holdMs = holdMs;
      if (internalMs > 0) bl->internalMs = internalMs;
    }
  }
  for (int gi = 0; gi < MAX_GROUP_EFFECTS; gi++) {
    if (!g_groups[gi].active) continue;
    EffectParams* e = &g_groups[gi].gp.effect;
    if (e->type == EFX_WAVE && e->width == 0) {
      e->speed = breatheSpeed;
    }
  }
}

void stripDriverApplyLiveTiming(uint16_t frameMs, uint16_t holdMs, uint16_t internalMs,
                                uint16_t loopHoldMs, uint8_t breatheSpeed, bool updateBorder) {
  StripCmd cmd = {};
  cmd.kind = SK_LIVE_TIMING;
  cmd.timing.frameMs      = frameMs;
  cmd.timing.holdMs       = holdMs;
  cmd.timing.internalMs   = internalMs;
  cmd.timing.loopHoldMs   = loopHoldMs;
  cmd.timing.breatheSpeed = breatheSpeed;
  cmd.timing.updateBorder = updateBorder ? 1 : 0;
  if (!post(&cmd)) {
    applyLiveTimingInPlace(frameMs, holdMs, internalMs, loopHoldMs, breatheSpeed, updateBorder);
  }
}

void stripDriverApplyGroupBorder(const GroupEffectParams* gp) {
  if (!ENABLE_BORDER_STRIP || !gp || g_borderTotalLeds == 0) return;
  if (gp->borderLoopHoldMs > 0) g_loopHoldMs = gp->borderLoopHoldMs;
  if (gp->wholeSignSync || isWholeSignMask(gp->connectorsMask)) {
    for (int ci = 0; ci < MAX_CONNECTORS; ci++) {
      if (!g_borderLetters[ci].active || !maskHas(gp->connectorsMask, ci)) continue;
      BorderLetterState* bl = &g_borderLetters[ci];
      bl->borderEffect   = gp->borderEffect;
      bl->overlayEffect  = gp->borderOverlay;
      bl->overlayEnabled = gp->borderOverlayEnabled;
      bl->frameMs      = gp->borderFrameMs > 0 ? gp->borderFrameMs : BORDER_CHASE_MS;
      bl->holdMs       = gp->borderHoldMs > 0 ? gp->borderHoldMs : BORDER_HOLD_MS;
      bl->internalMs   = gp->borderInternalMs > 0 ? gp->borderInternalMs : BORDER_INTERNAL_MS;
    }
    enableWholeSignSyncBorder(gp->connectorsMask);
    return;
  }
  for (int ci = 0; ci < MAX_CONNECTORS; ci++) {
    if (!g_borderLetters[ci].active || !maskHas(gp->connectorsMask, ci)) continue;
    BorderLetterState* bl = &g_borderLetters[ci];
    bl->borderEffect   = gp->borderEffect;
    bl->overlayEffect  = gp->borderOverlay;
    bl->overlayEnabled = gp->borderOverlayEnabled;
    bl->frameMs      = gp->borderFrameMs > 0 ? gp->borderFrameMs : BORDER_CHASE_MS;
    bl->holdMs       = gp->borderHoldMs > 0 ? gp->borderHoldMs : BORDER_HOLD_MS;
    bl->internalMs   = gp->borderInternalMs > 0 ? gp->borderInternalMs : BORDER_INTERNAL_MS;
    if (ci == seqActiveConnector() && bl->phase != BPHASE_HOLDING) {
      seqStartLetter(ci);
    }
  }
}

static void resetAllBorderLetters() {
  for (int si = 0; si < g_seqCount; si++) {
    seqClearLetterLeds(g_seqOrder[si]);
  }
  for (int ci = 0; ci < MAX_CONNECTORS; ci++) {
    BorderLetterState* bl = &g_borderLetters[ci];
    if (!bl->active) continue;
    borderLetterDefaults(bl);
    bl->phase = BPHASE_IDLE;
  }
  g_allHoldStartMs = 0;
  g_seqActive = g_seqCount > 0 ? 0 : -1;
  if (g_seqActive >= 0) seqStartLetter(g_seqOrder[0]);
}

void stripDriverInit(const StripMap* map) {
  if (!g_queue) g_queue = xQueueCreate(12, sizeof(StripCmd));
  doReinit(map);
}

void stripDriverReinit(const StripMap* map) {
  StripCmd cmd = {};
  cmd.kind = SK_REINIT;
  cmd.map = *map;
  post(&cmd);
}

void stripDriverSetBrightness(uint8_t b) {
  StripCmd cmd = {};
  cmd.kind = SK_BRIGHTNESS;
  cmd.s.brightness = b;
  if (!post(&cmd)) g_brightness = b;
}

void stripDriverAllOff() {
  StripCmd cmd = {};
  cmd.kind = SK_ALL_OFF;
  post(&cmd);
}

void stripDriverClearGroupEffects() {
  StripCmd cmd = {};
  cmd.kind = SK_GROUP_CLEAR;
  post(&cmd);
}

void stripDriverTest(int idx, const char* pattern) {
  StripCmd cmd = {};
  cmd.kind = SK_TEST;
  cmd.s.idx = idx;
  strncpy(cmd.s.pattern, pattern, sizeof(cmd.s.pattern) - 1);
  post(&cmd);
}

void stripDriverApplySegment(int idx, uint8_t r, uint8_t g, uint8_t b) {
  StripCmd cmd = {};
  cmd.kind = SK_SEGMENT;
  cmd.s.idx = idx;
  cmd.s.r = r;
  cmd.s.g = g;
  cmd.s.b = b;
  post(&cmd);
}

void stripDriverRunEffect(const EffectParams* p) {
  GroupEffectParams gp = {};
  gp.effect = *p;
  strncpy(gp.presetId, "legacy_global", sizeof(gp.presetId) - 1);
  stripDriverRunEffectEx(&gp);
}

void stripDriverRunEffectEx(const GroupEffectParams* gpIn) {
  if (!gpIn) return;
  GroupEffectParams gp = *gpIn;
  if (!gp.connectorsMask) gp.connectorsMask = allConnectorMask();
  gp.wholeSignSync = true;
#if ENABLE_BORDER_STRIP
  if (!gp.borderConfigured) setupWholeSignBorderFromEffect(&gp);
#endif
  stripDriverRunGroupEffect(&gp);
}

void stripDriverRunGroupEffect(const GroupEffectParams* gp) {
  StripCmd cmd = {};
  cmd.kind = SK_GROUP_EFFECT;
  cmd.gfx = *gp;
  post(&cmd);
}

uint8_t stripDriverBrightness() { return g_brightness; }

static void tickBorderLetterOverlay(BorderLetterState* bl, uint32_t now) {
  if (!bl->overlayEnabled) return;
  const uint32_t oMs = overlayTickMs(&bl->overlayEffect);
  if (!bl->overlayLastMs || now - bl->overlayLastMs >= oMs) {
    bl->overlayLastMs = now;
    bl->overlayPhase++;
  }
}

static void renderBorderLetterSegment(BorderLetterState* bl, uint32_t now) {
  if (!g_borderStrip) return;
  if (bl->phase == BPHASE_IDLE) return;
  if (bl->phase == BPHASE_FILL && bl->fillCount > 0) {
    renderBorderFillSegment(g_borderStrip, bl->segStart, bl->segLen, &bl->borderEffect, bl->fillCount);
    return;
  }
  if (bl->phase == BPHASE_HOLD || bl->phase == BPHASE_INTERNAL || bl->phase == BPHASE_HOLDING) {
    if (borderEffectIsAnimated(bl->borderEffect.type)) {
      tickBorderLetterAnim(bl, now);
      renderBorderEffectSegment(g_borderStrip, bl->segStart, bl->segLen, &bl->borderEffect,
                                borderEffectPhaseForLetter(bl), bl->heat);
      if (bl->overlayEnabled && bl->borderEffect.type != EFX_COMET) {
        tickBorderLetterOverlay(bl, now);
        renderBorderCometOverlay(g_borderStrip, bl->segStart, bl->segLen,
                                 &bl->overlayEffect, bl->overlayPhase);
      }
    } else {
      renderBorderSolidSegment(g_borderStrip, bl->segStart, bl->segLen, &bl->borderEffect);
      if (bl->overlayEnabled) {
        tickBorderLetterOverlay(bl, now);
        renderBorderCometOverlay(g_borderStrip, bl->segStart, bl->segLen,
                                 &bl->overlayEffect, bl->overlayPhase);
      }
    }
  }
}

// Sequential border: FILL → HOLD → INTERNAL → HOLDING (stays on) → next letter → loop pause → restart.
static void stripDriverBorderTick() {
  if (!ENABLE_BORDER_STRIP) return;
  if (g_seqCount == 0) return;
  const uint32_t now = millis();

  if (g_seqActive < 0) {
    if (allSeqLettersHolding() && g_allHoldStartMs > 0
        && now - g_allHoldStartMs >= (uint32_t)g_loopHoldMs) {
      resetAllBorderLetters();
    }
  } else {
    const int ci = seqActiveConnector();
    if (ci >= 0) {
      BorderLetterState* bl = &g_borderLetters[ci];

      if (bl->phase == BPHASE_FILL) {
        if (now - bl->lastMs >= (uint32_t)bl->frameMs) {
          bl->lastMs = now;
          if (bl->fillCount < bl->segLen) bl->fillCount++;
          if (bl->fillCount >= bl->segLen) {
            bl->phase         = BPHASE_HOLD;
            bl->holdStartMs   = now;
            bl->overlayPhase  = 0;
            bl->overlayLastMs = now;
          }
        }
      } else if (bl->phase == BPHASE_HOLD) {
        if (now - bl->holdStartMs >= (uint32_t)bl->holdMs) {
          bl->phase           = BPHASE_INTERNAL;
          bl->internalStartMs = now;
          resetGroupPhasesForConnector(ci);
        }
      } else if (bl->phase == BPHASE_INTERNAL) {
        if (now - bl->internalStartMs >= (uint32_t)bl->internalMs) {
          bl->phase = BPHASE_HOLDING;
          const int nextIdx = nextUnrevealedSeqIndex();
          if (nextIdx >= 0) {
            g_seqActive = nextIdx;
            seqStartLetter(g_seqOrder[g_seqActive]);
          } else {
            g_seqActive = -1;
            g_allHoldStartMs = now;
          }
        }
      }
    }
  }

  if (g_borderStrip && g_borderTotalLeds > 0) {
    g_borderStrip->clear();
    for (int si = 0; si < g_seqCount; si++) {
      renderBorderLetterSegment(&g_borderLetters[g_seqOrder[si]], now);
    }
    g_borderStrip->show();
  }
}

static void processStripCommands(int maxCmds) {
  StripCmd cmd;
  for (int n = 0; n < maxCmds && xQueueReceive(g_queue, &cmd, 0) == pdTRUE; n++) {
    switch (cmd.kind) {
      case SK_REINIT:
        doReinit(&cmd.map);
        break;
      case SK_ALL_OFF:
        clearAllGroups();
        clearAllLeds();
        break;
      case SK_GROUP_CLEAR:
        clearAllGroups();
        clearAllLeds();
        resetAllBorderLetters();
        break;
      case SK_TEST: {
        clearAllGroups();
        const int i = cmd.s.idx;
        if (i < 0 || i >= MAX_CONNECTORS || !connActive(i)) break;
        if      (strcmp(cmd.s.pattern, "red") == 0)   fillStrip(i, 255, 0, 0);
        else if (strcmp(cmd.s.pattern, "green") == 0) fillStrip(i, 0, 255, 0);
        else if (strcmp(cmd.s.pattern, "blue") == 0)  fillStrip(i, 0, 0, 255);
        else { clearConnector(i); showConnector(i); }
        break;
      }
      case SK_SEGMENT:
        clearAllGroups();
        if (cmd.s.idx >= 0 && cmd.s.idx < MAX_CONNECTORS) fillStrip(cmd.s.idx, cmd.s.r, cmd.s.g, cmd.s.b);
        break;
      case SK_BRIGHTNESS:
        g_brightness = cmd.s.brightness;
        if (g_internalStrip) {
          g_internalStrip->setBrightness(cmd.s.brightness);
          flushInternalStrip();
        }
#if ENABLE_BORDER_STRIP
        if (g_borderStrip) {
          g_borderStrip->setBrightness(cmd.s.brightness);
          g_borderStrip->show();
        }
#endif
        break;
      case SK_EFFECT: {
        GroupEffectParams gp = {};
        gp.effect = cmd.efx;
        gp.connectorsMask = allConnectorMask();
        gp.wholeSignSync = true;
        strncpy(gp.presetId, "legacy_global", sizeof(gp.presetId) - 1);
#if ENABLE_BORDER_STRIP
        setupWholeSignBorderFromEffect(&gp);
#endif
        applyWholeSignGroupEffect(&gp);
        stripDriverApplyGroupBorder(&gp);
        break;
      }
      case SK_LIVE_TIMING:
        applyLiveTimingInPlace(cmd.timing.frameMs, cmd.timing.holdMs, cmd.timing.internalMs,
                               cmd.timing.loopHoldMs, cmd.timing.breatheSpeed,
                               cmd.timing.updateBorder != 0);
        break;
      case SK_GROUP_EFFECT: {
        GroupEffectParams gfx = cmd.gfx;
        if (isWholeSignMask(gfx.connectorsMask)) {
          gfx.wholeSignSync = true;
#if ENABLE_BORDER_STRIP
          if (!gfx.borderConfigured) setupWholeSignBorderFromEffect(&gfx);
#endif
          applyWholeSignGroupEffect(&gfx);
          stripDriverApplyGroupBorder(&gfx);
          DBG_PRINTF("[DRV] whole-sign effect slot=0 type=%d preset=%s\n",
                        g_groups[0].gp.effect.type, g_groups[0].gp.presetId);
          break;
        }
        int slot = -1;
        for (int i = 0; i < MAX_GROUP_EFFECTS; i++) {
          if (g_groups[i].active && g_groups[i].gp.connectorsMask == gfx.connectorsMask) { slot = i; break; }
          if (!g_groups[i].active && slot < 0) slot = i;
        }
        if (slot < 0) {
          Serial.println("[DRV] group slots full — add rejected");
          break;
        }
        const bool preserve =
          g_groups[slot].active &&
          g_groups[slot].gp.connectorsMask == gfx.connectorsMask &&
          g_groups[slot].gp.effect.type == gfx.effect.type;
        const uint32_t keepPhase = preserve ? g_groups[slot].phase : 0;
        const uint32_t keepLastTick = preserve ? g_groups[slot].lastTick : 0;
        g_groups[slot].active = true;
        g_groups[slot].gp = gfx;
        g_groups[slot].phase = keepPhase;
        g_groups[slot].lastTick = keepLastTick;
        memset(g_groups[slot].heat, 0, sizeof(g_groups[slot].heat));
        stripDriverApplyGroupBorder(&gfx);
        DBG_PRINTF("[DRV] group effect slot=%d mask=0x%04X type=%d preset=%s\n",
                      slot, g_groups[slot].gp.connectorsMask, g_groups[slot].gp.effect.type,
                      g_groups[slot].gp.presetId);
        break;
      }
    }
  }
}

void stripDriverDrainQueue() {
  processStripCommands(32);
}

void stripDriverTick() {
  processStripCommands(6);

  // Group effects: internal-only runs all letters continuously.
  const uint32_t now = millis();
#if ENABLE_BORDER_STRIP
  const int activeCi = seqActiveConnector();
  const bool borderless = (g_seqCount == 0);
#else
  const int activeCi = -1;
  const bool borderless = true;
#endif

  bool anyEffect = false;
  for (int gi = 0; gi < MAX_GROUP_EFFECTS; gi++) {
    GroupRuntime* gr = &g_groups[gi];
    if (!gr->active || gr->gp.effect.type == EFX_NONE) continue;
    anyEffect = true;

    const EffectParams* efx = &gr->gp.effect;
    const uint32_t tickMs = groupTickInterval(efx);
    const bool isLetterStep =
      efx->type == EFX_LETTER_CHASE || efx->type == EFX_LETTER_WAVE;

    // Letter chase / wave: repaint every loop tick; advance step only on interval.
    if (isLetterStep) {
      if (efx->type == EFX_LETTER_WAVE) renderLetterWave(gr);
      else renderLetterChase(gr);
      if (!gr->lastTick || (now - gr->lastTick) >= tickMs) {
        gr->lastTick = now;
        gr->phase++;
      }
      continue;
    }

    if (gr->lastTick && (now - gr->lastTick) < tickMs) continue;
    gr->lastTick = now;

    renderGroupEffect(gr);
    gr->phase++;

#if ENABLE_BORDER_STRIP
    const bool isBreathe = gr->gp.effect.type == EFX_WAVE && gr->gp.effect.width == 0;
    if (!borderless && !gr->gp.wholeSignSync) {
      for (int i = 0; i < MAX_CONNECTORS; i++) {
        if (!internalHasSegment(i) || !maskHas(gr->gp.connectorsMask, i)) continue;
        if (!connectorShowsInternal(i)) continue;
        if (g_borderLetters[i].phase == BPHASE_INTERNAL && i == activeCi) {
          const float env = internalEnvelope(activeCi);
          const bool applyEnv = !isBreathe && env < 0.999f;
          if (applyEnv) applyEnvelopeToConnector(i, env);
        }
      }
    }
#endif
  }

  if (anyEffect && g_dirty) flushInternalStrip();
  stripDriverBorderTick();
}
