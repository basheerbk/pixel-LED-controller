#include "ble_protocol.h"
#include "strip_map.h"
#include "strip_driver.h"
#include "scene_store.h"
#include "device_auth.h"
#include "scene_slots.h"
#include "schedule_engine.h"
#include "config.h"
#include "fw_safety.h"
#include "status_led.h"
#include <ArduinoJson.h>
#include <Preferences.h>
#include <cstring>
// Note: watchdog feeds removed from this module - main loop handles watchdog

static NimBLECharacteristic* g_tx = nullptr;
static BleReplyFn g_reply = nullptr;
static StripMap g_map;
static RateLimiter g_cmdRateLimiter(FW_BLE_CMD_RATE_LIMIT_MS);

// Large buffers kept as file-scope statics so they live in BSS (DRAM),
// not on the nimble_host task stack (~4 KB). All BLE callbacks are
// serialized on that one task, so no concurrency issue.
static char s_outBuf[2400];  // shared serialisation scratch buffer
static char s_innerBuf[3072];
static char s_sceneBuf[MAX_SCENE_JSON_BYTES];
static char s_slotBuf[MAX_SLOT_SCENE_BYTES];

// JsonDocuments as file-scope statics — never allocate on nimble_host stack.
static JsonDocument s_rxDoc;
static JsonDocument s_chunkDoc;
static JsonDocument s_sceneParseDoc;

// Max bytes per scene.get notification (must fit in TxItem.json[520] minus newline).
#define SCENE_GET_MAX_CHUNK_BYTES 480
// Raw JSON fragment size for chunked scene.get (effect/solid scenes > ~400 B).
#define SCENE_GET_PART_BYTES      300

// ── Grouped-scene accumulator ──────────────────────────────────────────────
// scene.group.add (one group at a time) appends JSON here.
// scene.group.save commits it to NVS without needing any payload, which
// keeps every BLE write well within the 514-byte MTU limit.
static char   s_groupAccum[MAX_SCENE_JSON_BYTES];
static size_t s_groupAccumLen = 0;
static bool   s_groupTxnActive = false;
static bool   s_groupTxnApplyLive = true;

static void groupAccumReset() {
  // Pre-fill the prefix so add() can safely append right away.
  static const char PREFIX[] = "{\"mode\":\"grouped\",\"groups\":[";
  memcpy(s_groupAccum, PREFIX, sizeof(PREFIX) - 1);
  s_groupAccumLen = sizeof(PREFIX) - 1;
}

// Append one serialised group JSON object; returns false if buffer full.
static bool groupAccumAdd(JsonObject groupObj) {
  if (s_groupAccumLen == 0) groupAccumReset();   // auto-init
  
  // Guard: check buffer bounds before any write
  if (s_groupAccumLen >= sizeof(s_groupAccum) - 3) {
    Serial.println("[SCENE] accumulator full (pre-check)");
    return false;
  }
  
  // Insert comma between groups.
  if (s_groupAccum[s_groupAccumLen - 1] != '[') {
    if (s_groupAccumLen + 1 >= sizeof(s_groupAccum) - 3) return false;
    s_groupAccum[s_groupAccumLen++] = ',';
  }
  // Reserve 3 bytes for ']', '}', '\0' at the end.
  size_t avail = sizeof(s_groupAccum) - s_groupAccumLen - 3;
  if (avail < 10) {  // Minimum JSON size sanity check
    Serial.println("[SCENE] accumulator insufficient space");
    return false;
  }
  
  size_t written = serializeJson(groupObj, s_groupAccum + s_groupAccumLen, avail);
  if (written == 0 || written >= avail) {
    Serial.printf("[SCENE] accumulator write failed (written=%u avail=%u)\n", 
                  (unsigned)written, (unsigned)avail);
    return false;
  }
  s_groupAccumLen += written;
  FW_ASSERT(s_groupAccumLen < sizeof(s_groupAccum), "accumulator overflow");
  return true;
}

// Finalize and persist; returns false on error.
static bool groupAccumCommit() {
  if (s_groupAccumLen == 0) return false;  // nothing accumulated
  if (s_groupAccumLen + 3 > sizeof(s_groupAccum)) return false;
  s_groupAccum[s_groupAccumLen++] = ']';
  s_groupAccum[s_groupAccumLen++] = '}';
  s_groupAccum[s_groupAccumLen]   = '\0';
  bool ok = sceneSave(s_groupAccum);
  groupAccumReset();  // reset for next session
  return ok;
}

static void groupTxnBegin(bool applyLive) {
  groupAccumReset();
  s_groupTxnActive = true;
  s_groupTxnApplyLive = applyLive;
}

static void groupTxnEnd() {
  s_groupTxnActive = false;
  s_groupTxnApplyLive = true;
}

void bleProtocolResetState() {
  // Called on disconnect — abandon any incomplete transactions.
  deviceAuthLogout();
  bleStatusLedSetAuthenticated(false);
  if (s_groupTxnActive) {
    Serial.println("[BLE] disconnect during transaction — cleaning up");
    groupTxnEnd();
    groupAccumReset();
  }
}

static void notifyJson(const char* json) {
  if (g_reply) g_reply(json);
}

// ── map.get chunked response ───────────────────────────────────────────────
// BLE ATT notifications are capped at MTU-3 ≈ 514 bytes.  A full 26-connector
// map serialises to ~1000 bytes and would be silently truncated by NimBLE,
// breaking JSON.parse on the web side.
//
// Protocol: firmware sends ceil(N/4) notifications, each carrying 4 connectors.
//   Chunk 0  → includes "version" + "sign_name" + first 4 connectors  (~380 B)
//   Chunk 1+ → carries next 4 connectors only                         (~340 B)
//
// Wire format (each chunk is a complete, valid JSON line):
//   {"ok":true,"cmd":"map.get","id":<reqId>,"chunk":<k>,"chunks":<N>,
//    ["version":1,"sign_name":"HELLO",]          ← only on chunk 0
//    "connectors":[...up to 4...]}
//
// The web client accumulates chunks and resolves the pending Promise only when
// chunk k == chunks-1 (all received).
//
#define MAP_CONN_PER_CHUNK 4

static void sendMapGetResponse(uint32_t reqId) {
  // Build the list of non-trivial connector indices (compact mode).
  int active[MAX_CONNECTORS];
  int nActive = 0;
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    const ConnectorMap* c = &g_map.connectors[i];
    if (c->enabled || c->led_count > 0 || c->label[0] != '\0' || (int)c->order != i)
      active[nActive++] = i;
  }

  const int chunks = (nActive == 0) ? 1
                   : (nActive + MAP_CONN_PER_CHUNK - 1) / MAP_CONN_PER_CHUNK;

  DBG_PRINTF("[CMD] map.get: %d active connectors → %d chunk(s)\n", nActive, chunks);

  for (int ch = 0; ch < chunks; ch++) {
    s_chunkDoc.clear();
    JsonDocument& doc = s_chunkDoc;
    doc["ok"]     = true;
    doc["cmd"]    = "map.get";
    if (reqId) doc["id"] = (unsigned long)reqId;
    doc["chunk"]  = ch;
    doc["chunks"] = chunks;

    if (ch == 0) {
      // Sign metadata only in the first chunk.
      doc["version"]   = g_map.version;
      doc["sign_name"] = (const char*)g_map.sign_name;
    }

    JsonArray arr = doc["connectors"].to<JsonArray>();
    int start = ch * MAP_CONN_PER_CHUNK;
    int end   = start + MAP_CONN_PER_CHUNK;
    if (end > nActive) end = nActive;
    for (int j = start; j < end; j++) {
      int idx = active[j];
      const ConnectorMap* c = &g_map.connectors[idx];
      JsonObject o = arr.add<JsonObject>();
      char idStr[2] = {c->id, '\0'};
                  o["id"]               = idStr;
                  o["label"]            = c->label[0] ? (const char*)c->label : nullptr;
                  o["led_count"]        = c->led_count;
                  o["border_led_count"] = c->border_led_count;
                  o["enabled"]          = c->enabled;
                  o["order"]            = c->order;
    }

    size_t written = serializeJson(doc, s_outBuf, sizeof(s_outBuf));
    DBG_PRINTF("[CMD] map.get chunk %d/%d: %d bytes\n", ch + 1, chunks, (int)written);
    notifyJson(s_outBuf);
    // NimBLE queues notifications asynchronously; no blocking delay needed.
  }
}

static void replyOkId(const char* cmd, uint32_t id) {
  char buf[160];
  if (id) {
    snprintf(buf, sizeof(buf), "{\"ok\":true,\"cmd\":\"%s\",\"id\":%lu}", cmd, (unsigned long)id);
  } else {
    snprintf(buf, sizeof(buf), "{\"ok\":true,\"cmd\":\"%s\"}", cmd);
  }
  notifyJson(buf);
}

static void replyErrId(const char* msg, uint32_t id) {
  char buf[192];
  if (id) {
    snprintf(buf, sizeof(buf), "{\"ok\":false,\"err\":\"%.120s\",\"id\":%lu}", msg, (unsigned long)id);
  } else {
    snprintf(buf, sizeof(buf), "{\"ok\":false,\"err\":\"%.120s\"}", msg);
  }
  notifyJson(buf);
}

static int findConnectorIdx(const char* idStr) {
  if (!idStr) return -1;
  size_t len = strlen(idStr);
  if (len != 1) {
    Serial.printf("[PROTO] invalid connector ID length %u\n", (unsigned)len);
    return -1;
  }
  int idx = connectorIndex(idStr[0]);
  if (idx < 0) {
    Serial.printf("[PROTO] connector '%c' out of range\n", idStr[0]);
  }
  return idx;
}

static uint32_t connectorsMaskFromArray(JsonArray arr) {
  uint32_t mask = 0;
  for (JsonVariant v : arr) {
    const char* id = v.as<const char*>();
    int idx = findConnectorIdx(id);
    if (idx < 0) continue;
#if DEV_SINGLE_STRIP
    if (idx != 0) continue;
#endif
    mask |= (1u << idx);
  }
  return mask;
}

static void parseEffectParams(JsonObject data, EffectParams* p) {
  if (!p) return;  // Null safety
  memset(p, 0, sizeof(*p));
  
  const char* typeName = data["type"] | "none";
  if (!typeName) typeName = "none";  // Extra null safety
  
  if      (strcmp(typeName, "wave")    == 0) p->type = EFX_WAVE;
  else if (strcmp(typeName, "comet")   == 0) p->type = EFX_COMET;
  else if (strcmp(typeName, "twinkle") == 0) p->type = EFX_TWINKLE;
  else if (strcmp(typeName, "fire")    == 0) p->type = EFX_FIRE;
  else if (strcmp(typeName, "strobe")  == 0) p->type = EFX_STROBE;
  else if (strcmp(typeName, "letter_chase") == 0) p->type = EFX_LETTER_CHASE;
  else if (strcmp(typeName, "letter_wave") == 0)  p->type = EFX_LETTER_WAVE;
  else                                        p->type = EFX_NONE;

  JsonArray palette = data["palette"].as<JsonArray>();
  p->palette_len = 0;
  if (!palette.isNull()) {
    for (JsonArray stop : palette) {
      if (p->palette_len >= MAX_PALETTE) break;
      if (stop.isNull() || stop.size() < 3) continue;  // Validate stop
      
      // Clamp RGB values to [0, 255]
      p->palette[p->palette_len * 3 + 0] = fwClamp((int)(stop[0] | 0), 0, 255);
      p->palette[p->palette_len * 3 + 1] = fwClamp((int)(stop[1] | 0), 0, 255);
      p->palette[p->palette_len * 3 + 2] = fwClamp((int)(stop[2] | 0), 0, 255);
      p->palette_len++;
    }
  }
  
  if (p->palette_len == 0 && p->type != EFX_FIRE) {
    p->palette[0] = p->palette[1] = p->palette[2] = 200;
    p->palette_len = 1;
  }
  
  // Clamp all parameters to safe ranges
  const int speedMax = (p->type == EFX_LETTER_CHASE || p->type == EFX_LETTER_WAVE) ? 150 : 100;
  const int speedDefault = (p->type == EFX_LETTER_CHASE || p->type == EFX_LETTER_WAVE) ? 78 : 50;
  p->speed     = fwClamp((int)(data["speed"] | speedDefault), 0, speedMax);
  p->width     = fwClamp((int)(data["width"]     | (p->type == EFX_LETTER_CHASE || p->type == EFX_LETTER_WAVE ? 0 : 20)), 0, 255);
  p->tail      = fwClamp((int)(data["tail"]      | 8),  0, 100);
  p->density   = fwClamp((int)(data["density"]   | (p->type == EFX_LETTER_WAVE ? 6 : 3)),  1, 20);
  p->cooling   = fwClamp((int)(data["cooling"]   | 46), 10, 100);
  p->sparking  = fwClamp((int)(data["sparking"]  | 125), 0, 255);
  p->hz        = fwClamp((int)(data["hz"]        | 4),  1, 30);
  p->duty      = fwClamp((int)(data["duty"]      | 20), 0, 100);
  if ((p->type == EFX_LETTER_CHASE || p->type == EFX_LETTER_WAVE) && (data["ping_pong"] | false)) {
    p->direction = 0;  // bounce forward then reverse
  } else {
    p->direction = (data["direction"] | 1) >= 0 ? 1 : -1;
  }
}

// Fill borderEffect / timing from a JSON "border" object.
static void parseBorderObject(JsonObject borderObj, GroupEffectParams* gp) {
  if (borderObj.isNull()) return;
  JsonObject fx = borderObj["effect"].as<JsonObject>();
  if (!fx.isNull()) parseEffectParams(fx, &gp->borderEffect);
  gp->borderFrameMs    = (uint16_t)(borderObj["frame_ms"]    | BORDER_CHASE_MS);
  gp->borderHoldMs     = (uint16_t)(borderObj["hold_ms"]     | BORDER_HOLD_MS);
  gp->borderInternalMs = (uint16_t)(borderObj["internal_ms"] | BORDER_INTERNAL_MS);
  gp->borderLoopHoldMs = (uint16_t)(borderObj["loop_hold_ms"] | BORDER_LOOP_HOLD_MS);
  gp->borderConfigured = true;
  JsonObject overlayFx = borderObj["overlay_effect"].as<JsonObject>();
  if (!overlayFx.isNull()) {
    parseEffectParams(overlayFx, &gp->borderOverlay);
    gp->borderOverlayEnabled = true;
  } else {
    gp->borderOverlayEnabled = false;
  }
}

// Fill borderEffect / timing from group JSON "border" object, or legacy comet fallback.
static void parseGroupBorder(JsonObject groupObj, GroupEffectParams* gp) {
  parseBorderObject(groupObj["border"].as<JsonObject>(), gp);
  if (gp->borderConfigured) return;
  // Backward compat: comet using internal palette[0].
  memset(&gp->borderEffect, 0, sizeof(gp->borderEffect));
  gp->borderEffect.type      = EFX_COMET;
  gp->borderEffect.speed     = 50;
  gp->borderEffect.tail      = 8;
  gp->borderEffect.direction = 1;
  if (gp->effect.palette_len > 0) {
    const uint8_t n = gp->effect.palette_len;
    memcpy(gp->borderEffect.palette, gp->effect.palette, n * 3);
    gp->borderEffect.palette_len = n;
  } else {
    gp->borderEffect.palette[0] = gp->borderEffect.palette[1] = gp->borderEffect.palette[2] = 255;
    gp->borderEffect.palette_len = 1;
  }
  gp->borderFrameMs    = BORDER_CHASE_MS;
  gp->borderHoldMs     = BORDER_HOLD_MS;
  gp->borderInternalMs = BORDER_INTERNAL_MS;
  gp->borderLoopHoldMs = BORDER_LOOP_HOLD_MS;
  gp->borderConfigured = false;
  gp->borderOverlayEnabled = false;
}

static void applySolidSegments(JsonArray segs) {
  stripDriverClearGroupEffects();
  stripDriverAllOff();
  for (JsonObject seg : segs) {
    int idx = findConnectorIdx(seg["connector"]);
    if (idx < 0) continue;
#if DEV_SINGLE_STRIP
    if (idx != 0) continue;
#endif
    JsonArray col = seg["color"].as<JsonArray>();
    if (col.isNull() || col.size() < 3) continue;
    stripDriverApplySegment(idx, col[0] | 0, col[1] | 0, col[2] | 0);
  }
}

static bool applyGroupedScene(JsonArray groups) {
  stripDriverClearGroupEffects();
  for (JsonObject g : groups) {
    JsonArray connectors = g["connectors"].as<JsonArray>();
    JsonObject fxObj = g["effect"].as<JsonObject>();
    if (connectors.isNull() || fxObj.isNull()) continue;
    GroupEffectParams gp = {};
    gp.connectorsMask = connectorsMaskFromArray(connectors);
    if (gp.connectorsMask == 0) continue;
    parseEffectParams(fxObj, &gp.effect);
    if (ENABLE_BORDER_STRIP) parseGroupBorder(g, &gp);
    const char* presetId = g["presetId"] | "";
    strncpy(gp.presetId, presetId, sizeof(gp.presetId) - 1);
    stripDriverRunGroupEffect(&gp);
  }
  return true;
}

// Apply a saved scene JSON blob (mode: solid | effect | none).
void bleProtocolApplySceneJson(const char* json) {
  s_sceneParseDoc.clear();
  if (deserializeJson(s_sceneParseDoc, json)) {
    Serial.println("[SCENE] apply: invalid JSON");
    return;
  }
  const char* mode = s_sceneParseDoc["mode"] | "none";
  Serial.printf("[SCENE] apply mode=%s\n", mode);

  if (strcmp(mode, "solid") == 0) {
    JsonArray segs = s_sceneParseDoc["segments"].as<JsonArray>();
    if (!segs.isNull()) applySolidSegments(segs);
    return;
  }
  if (strcmp(mode, "effect") == 0) {
    JsonObject fx = s_sceneParseDoc["effect"].as<JsonObject>();
    if (fx.isNull()) fx = s_sceneParseDoc.as<JsonObject>();  // legacy: params at root
    GroupEffectParams gp = {};
    parseEffectParams(fx, &gp.effect);
    if (ENABLE_BORDER_STRIP) {
      parseBorderObject(s_sceneParseDoc["border"].as<JsonObject>(), &gp);
    }
    const char* presetId = s_sceneParseDoc["presetId"] | "";
    strncpy(gp.presetId, presetId, sizeof(gp.presetId) - 1);
    stripDriverRunEffectEx(&gp);
    return;
  }
  if (strcmp(mode, "grouped") == 0) {
    JsonArray groups = s_sceneParseDoc["groups"].as<JsonArray>();
    if (!groups.isNull()) applyGroupedScene(groups);
    return;
  }
  stripDriverAllOff();
}

static bool saveSceneFromData(JsonObject data) {
  size_t len = serializeJson(data, s_sceneBuf, sizeof(s_sceneBuf));
  // ArduinoJson always null-terminates and returns the byte count excluding '\0'.
  // If len == sizeof(buf)-1 the output was silently truncated — treat as error.
  if (len == 0 || len >= sizeof(s_sceneBuf) - 1) {
    Serial.printf("[SCENE] save: JSON too large (%u bytes)\n", (unsigned)len);
    return false;
  }
  return sceneSave(s_sceneBuf);
}

void bleProtocolInit(NimBLECharacteristic* tx, BleReplyFn reply) {
  g_tx = tx;
  g_reply = reply;
  groupAccumReset();
  groupTxnEnd();
  deviceAuthInit();
  bool loaded = stripMapLoad(&g_map);
  Serial.printf("[INIT] map %s – A: led=%u enabled=%d\n",
                loaded ? "loaded from NVS" : "defaulted",
                (unsigned)g_map.connectors[0].led_count,
                (int)g_map.connectors[0].enabled);
  stripDriverInit(&g_map);
  Preferences prefs;
  if (prefs.begin(MAP_NAMESPACE, true)) {
    uint8_t b = prefs.getUChar(BRIGHT_KEY, 255);
    prefs.end();
    stripDriverSetBrightness(b);
    Serial.printf("[INIT] brightness=%u\n", (unsigned)b);
  }
  scheduleEngineInit();
  if (scheduleEngineIsEnabled()) {
    Serial.println("[INIT] starting playlist schedule");
    scheduleEngineStart();
  } else if (sceneLoad(s_sceneBuf, sizeof(s_sceneBuf))) {
    Serial.println("[INIT] restoring saved scene");
    bleProtocolApplySceneJson(s_sceneBuf);
    stripDriverDrainQueue();
    stripDriverTick();
  }
}

void bleProtocolOnBleConnect(void) {
  scheduleEngineOnBleConnect();
}

void bleProtocolOnBleDisconnect(void) {
  scheduleEngineOnBleDisconnect();
}

static void restoreSavedSceneAfterReinit() {
  if (sceneLoad(s_sceneBuf, sizeof(s_sceneBuf))) {
    Serial.println("[SCENE] re-applying saved scene after map reinit");
    bleProtocolApplySceneJson(s_sceneBuf);
    // Do not pump here — bleProtocolHandleLine runs on the BLE task; loop() drains the queue.
  }
}

static void sendSceneGetResponse(uint32_t reqId) {
  if (!sceneLoad(s_sceneBuf, sizeof(s_sceneBuf))) {
    if (reqId) {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"scene.get\",\"id\":%lu,\"data\":{\"mode\":\"none\"}}",
               (unsigned long)reqId);
    } else {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"scene.get\",\"data\":{\"mode\":\"none\"}}");
    }
    notifyJson(s_outBuf);
    return;
  }

  const size_t sceneLen = strlen(s_sceneBuf);
  const size_t wrappedEst = sceneLen + (reqId ? 48 : 32);
  if (wrappedEst < SCENE_GET_MAX_CHUNK_BYTES) {
    if (reqId) {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"scene.get\",\"id\":%lu,\"data\":%s}",
               (unsigned long)reqId, s_sceneBuf);
    } else {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"scene.get\",\"data\":%s}", s_sceneBuf);
    }
    Serial.printf("[CMD] scene.get: %d bytes (single)\n", (int)strlen(s_outBuf));
    notifyJson(s_outBuf);
    return;
  }

  s_sceneParseDoc.clear();
  if (deserializeJson(s_sceneParseDoc, s_sceneBuf)) {
    Serial.println("[CMD] scene.get: NVS JSON invalid");
    replyErrId("scene parse failed", reqId);
    return;
  }

  const char* mode = s_sceneParseDoc["mode"] | "none";
  if (strcmp(mode, "grouped") == 0) {
    JsonArray groups = s_sceneParseDoc["groups"].as<JsonArray>();
    if (groups.isNull()) {
      replyErrId("bad scene groups", reqId);
      return;
    }

    const int nGroups = (int)groups.size();
    const int chunks  = nGroups > 0 ? nGroups : 1;
    Serial.printf("[CMD] scene.get: %d bytes → %d group chunk(s)\n", (int)sceneLen, chunks);

    for (int ch = 0; ch < chunks; ch++) {
      s_chunkDoc.clear();
      s_chunkDoc["ok"]     = true;
      s_chunkDoc["cmd"]    = "scene.get";
      if (reqId) s_chunkDoc["id"] = (unsigned long)reqId;
      s_chunkDoc["chunk"]  = ch;
      s_chunkDoc["chunks"] = chunks;
      if (ch == 0) s_chunkDoc["mode"] = "grouped";

      JsonArray arr = s_chunkDoc["groups"].to<JsonArray>();
      if (nGroups > 0) arr.add(groups[ch]);

      const size_t written = serializeJson(s_chunkDoc, s_outBuf, sizeof(s_outBuf));
      if (written == 0 || written >= sizeof(s_outBuf) - 1 || written >= SCENE_GET_MAX_CHUNK_BYTES) {
        Serial.printf("[CMD] scene.get chunk %d too large (%u bytes)\n", ch, (unsigned)written);
        replyErrId("scene chunk too large", reqId);
        return;
      }
      Serial.printf("[CMD] scene.get chunk %d/%d: %d bytes\n", ch + 1, chunks, (int)written);
      notifyJson(s_outBuf);
    }
    return;
  }

  // effect / solid / other: stream raw JSON in fixed-size parts.
  const int rawChunks = (int)((sceneLen + SCENE_GET_PART_BYTES - 1) / SCENE_GET_PART_BYTES);
  Serial.printf("[CMD] scene.get: %d bytes → %d raw chunk(s)\n", (int)sceneLen, rawChunks);

  for (int ch = 0; ch < rawChunks; ch++) {
    s_chunkDoc.clear();
    s_chunkDoc["ok"]     = true;
    s_chunkDoc["cmd"]    = "scene.get";
    if (reqId) s_chunkDoc["id"] = (unsigned long)reqId;
    s_chunkDoc["chunk"]  = ch;
    s_chunkDoc["chunks"] = rawChunks;

    const size_t off = (size_t)ch * SCENE_GET_PART_BYTES;
    const size_t len = (off + SCENE_GET_PART_BYTES <= sceneLen)
                     ? SCENE_GET_PART_BYTES
                     : (sceneLen - off);
    char partBuf[SCENE_GET_PART_BYTES + 1];
    memcpy(partBuf, s_sceneBuf + off, len);
    partBuf[len] = '\0';
    s_chunkDoc["part"] = partBuf;

    const size_t written = serializeJson(s_chunkDoc, s_outBuf, sizeof(s_outBuf));
    if (written == 0 || written >= sizeof(s_outBuf) - 1 || written >= SCENE_GET_MAX_CHUNK_BYTES) {
      Serial.printf("[CMD] scene.get raw chunk %d too large (%u bytes)\n", ch, (unsigned)written);
      replyErrId("scene chunk too large", reqId);
      return;
    }
    Serial.printf("[CMD] scene.get raw chunk %d/%d: %d bytes\n", ch + 1, rawChunks, (int)written);
    notifyJson(s_outBuf);
  }
}

static void sendSlotGetResponse(uint8_t slot, uint32_t reqId) {
  if (slot >= MAX_SCHEDULE_SLOTS) {
    replyErrId("bad slot", reqId);
    return;
  }
  if (!sceneSlotLoad(slot, s_slotBuf, sizeof(s_slotBuf))) {
    if (reqId) {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"scene.slot.get\",\"id\":%lu,\"data\":{\"slot\":%u,\"empty\":true}}",
               (unsigned long)reqId, (unsigned)slot);
    } else {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"scene.slot.get\",\"data\":{\"slot\":%u,\"empty\":true}}",
               (unsigned)slot);
    }
    notifyJson(s_outBuf);
    return;
  }

  const size_t slotLen = strlen(s_slotBuf);
  JsonDocument payloadDoc;
  if (deserializeJson(payloadDoc, s_slotBuf)) {
    replyErrId("slot parse failed", reqId);
    return;
  }

  s_chunkDoc.clear();
  s_chunkDoc["ok"]  = true;
  s_chunkDoc["cmd"] = "scene.slot.get";
  if (reqId) s_chunkDoc["id"] = (unsigned long)reqId;
  JsonObject data = s_chunkDoc["data"].to<JsonObject>();
  data["slot"]  = slot;
  data["empty"] = false;
  data["payload"] = payloadDoc;

  const size_t written = serializeJson(s_chunkDoc, s_outBuf, sizeof(s_outBuf));
  if (written == 0 || written >= sizeof(s_outBuf) - 1) {
    // Fall through to chunked raw transfer below.
  } else if (written < SCENE_GET_MAX_CHUNK_BYTES) {
    notifyJson(s_outBuf);
    return;
  }

  const int rawChunks = (int)((slotLen + SCENE_GET_PART_BYTES - 1) / SCENE_GET_PART_BYTES);
  for (int ch = 0; ch < rawChunks; ch++) {
    s_chunkDoc.clear();
    s_chunkDoc["ok"]  = true;
    s_chunkDoc["cmd"] = "scene.slot.get";
    if (reqId) s_chunkDoc["id"] = (unsigned long)reqId;
    s_chunkDoc["slot"]  = slot;
    s_chunkDoc["chunk"] = ch;
    s_chunkDoc["chunks"] = rawChunks;

    const size_t off = (size_t)ch * SCENE_GET_PART_BYTES;
    const size_t len = (off + SCENE_GET_PART_BYTES <= slotLen)
                     ? SCENE_GET_PART_BYTES
                     : (slotLen - off);
    char partBuf[SCENE_GET_PART_BYTES + 1];
    memcpy(partBuf, s_slotBuf + off, len);
    partBuf[len] = '\0';
    s_chunkDoc["part"] = partBuf;

    const size_t written = serializeJson(s_chunkDoc, s_outBuf, sizeof(s_outBuf));
    if (written == 0 || written >= sizeof(s_outBuf) - 1 || written >= SCENE_GET_MAX_CHUNK_BYTES) {
      replyErrId("slot chunk too large", reqId);
      return;
    }
    notifyJson(s_outBuf);
  }
}

void bleProtocolHandleLine(const char* line) {
  if (!line || !line[0]) {
    Serial.println("[PROTO] empty command line");
    return;
  }
  
  // Rate limiting — prevent command flooding
  const uint32_t now = millis();
  if (!g_cmdRateLimiter.allowed(now)) {
    Serial.println("[PROTO] rate limit exceeded — dropping command");
    return;
  }
  
  // Heap check before expensive JSON parsing
  if (fwIsHeapCritical()) {
    fwLogHeapStatus("before cmd");
    Serial.println("[PROTO] WARNING: critically low heap — command may fail");
  }
  
  s_rxDoc.clear();
  DeserializationError derr = deserializeJson(s_rxDoc, line);
  if (derr) {
    Serial.printf("[PROTO] JSON parse error: %s\n", derr.c_str());
    notifyJson("{\"ok\":false,\"err\":\"invalid json\"}");
    return;
  }
  
  FW_JSON_CHECK_CAPACITY(s_rxDoc);

  JsonDocument& doc = s_rxDoc;
  const char* cmd = doc["cmd"];
  if (!cmd || !cmd[0]) {
    Serial.println("[PROTO] missing or empty cmd field");
    notifyJson("{\"ok\":false,\"err\":\"missing cmd\"}");
    return;
  }

  uint32_t reqId = doc["id"] | 0;

  // ── ping ──────────────────────────────────────────────────────────────────
  if (strcmp(cmd, "ping") == 0) {
    char buf[120];
    if (reqId) {
      snprintf(buf, sizeof(buf),
               "{\"ok\":true,\"cmd\":\"ping\",\"pong\":true,\"version\":\"%s\",\"id\":%lu}",
               FIRMWARE_VERSION, (unsigned long)reqId);
    } else {
      snprintf(buf, sizeof(buf),
               "{\"ok\":true,\"cmd\":\"ping\",\"pong\":true,\"version\":\"%s\"}",
               FIRMWARE_VERSION);
    }
    notifyJson(buf);
    return;
  }

  // ── device.info ───────────────────────────────────────────────────────────
  if (strcmp(cmd, "device.info") == 0) {
    if (reqId) {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"device.info\",\"id\":%lu,"
               "\"data\":{\"product\":\"%s\",\"version\":\"%s\","
               "\"max_groups\":%d,\"max_scene_bytes\":%d,\"max_schedule_slots\":%d,\"auth_required\":true,\"pin_configured\":%s,"
               "\"features\":[\"grouped_scene\",\"dual_strip\",\"live_timing\",\"running_effects\",\"chunked_map\",\"device_info\",\"border_sequence\",\"border_effects\",\"device_auth\",\"group_scene_txn\",\"whole_sign_sync\",\"letter_chase\",\"letter_wave\",\"large_scene\",\"playlist_schedule\"]}}",
               (unsigned long)reqId, PRODUCT_NAME, FIRMWARE_VERSION, MAX_GROUP_EFFECTS,
               MAX_SCENE_JSON_BYTES, MAX_SCHEDULE_SLOTS,
               deviceAuthIsPinConfigured() ? "true" : "false");
    } else {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"device.info\","
               "\"data\":{\"product\":\"%s\",\"version\":\"%s\","
               "\"max_groups\":%d,\"max_scene_bytes\":%d,\"max_schedule_slots\":%d,\"auth_required\":true,\"pin_configured\":%s,"
               "\"features\":[\"grouped_scene\",\"dual_strip\",\"live_timing\",\"running_effects\",\"chunked_map\",\"device_info\",\"border_sequence\",\"border_effects\",\"device_auth\",\"group_scene_txn\",\"whole_sign_sync\",\"letter_chase\",\"letter_wave\",\"large_scene\",\"playlist_schedule\"]}}",
               PRODUCT_NAME, FIRMWARE_VERSION, MAX_GROUP_EFFECTS,
               MAX_SCENE_JSON_BYTES, MAX_SCHEDULE_SLOTS,
               deviceAuthIsPinConfigured() ? "true" : "false");
    }
    notifyJson(s_outBuf);
    return;
  }

  // ── auth.login ────────────────────────────────────────────────────────────
  if (strcmp(cmd, "auth.login") == 0) {
    if (doc["data"].isNull()) { replyErrId("missing data", reqId); return; }
    const char* pin = doc["data"]["pin"] | "";
    const int rc = deviceAuthLogin(pin);
    if (rc == 2) { replyErrId("locked_out", reqId); return; }
    if (rc != 0) { replyErrId("invalid_pin", reqId); return; }
    bleStatusLedSetAuthenticated(true);
    replyOkId("auth.login", reqId);
    return;
  }

  // ── auth.status ───────────────────────────────────────────────────────────
  if (strcmp(cmd, "auth.status") == 0) {
    if (reqId) {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"auth.status\",\"id\":%lu,"
               "\"data\":{\"authenticated\":%s,\"pin_configured\":%s}}",
               (unsigned long)reqId,
               deviceAuthIsAuthenticated() ? "true" : "false",
               deviceAuthIsPinConfigured() ? "true" : "false");
    } else {
      snprintf(s_outBuf, sizeof(s_outBuf),
               "{\"ok\":true,\"cmd\":\"auth.status\","
               "\"data\":{\"authenticated\":%s,\"pin_configured\":%s}}",
               deviceAuthIsAuthenticated() ? "true" : "false",
               deviceAuthIsPinConfigured() ? "true" : "false");
    }
    notifyJson(s_outBuf);
    return;
  }

  // ── auth.set ──────────────────────────────────────────────────────────────
  if (strcmp(cmd, "auth.set") == 0) {
    if (doc["data"].isNull()) { replyErrId("missing data", reqId); return; }
    const char* currentPin = doc["data"]["current_pin"] | "";
    const char* newPin = doc["data"]["new_pin"] | "";
    const int rc = deviceAuthSetPin(currentPin, newPin, deviceAuthIsAuthenticated());
    if (rc == 3) { replyErrId("locked_out", reqId); return; }
    if (rc == 1) { replyErrId("invalid_pin", reqId); return; }
    if (rc != 0) { replyErrId("bad_pin_format", reqId); return; }
    replyOkId("auth.set", reqId);
    return;
  }

  if (!deviceAuthIsAuthenticated()) {
    replyErrId("auth_required", reqId);
    return;
  }

  // ── map.get ───────────────────────────────────────────────────────────────
  if (strcmp(cmd, "map.get") == 0) {
    Serial.printf("[CMD] map.get – A: led=%u enabled=%d\n",
                  (unsigned)g_map.connectors[0].led_count,
                  (int)g_map.connectors[0].enabled);
    sendMapGetResponse(reqId);
    return;
  }

  // ── map.set ───────────────────────────────────────────────────────────────
  if (strcmp(cmd, "map.set") == 0) {
    if (doc["data"].isNull()) {
      Serial.println("[CMD] map.set: missing data field");
      replyErrId("missing data", reqId);
      return;
    }
    size_t innerLen = serializeJson(doc["data"], s_innerBuf, sizeof(s_innerBuf));
    DBG_PRINTF("[CMD] map.set: inner JSON %d bytes: %.120s%s\n",
                  (int)innerLen, s_innerBuf, innerLen > 120 ? "…" : "");
    if (innerLen == 0 || innerLen >= sizeof(s_innerBuf) - 1) {
      Serial.println("[CMD] map.set: inner JSON truncated or empty!");
      replyErrId("payload too large", reqId);
      return;
    }

    StripMap next;
    // Initialise from defaults so connectors omitted by the compact payload
    // keep proper IDs and disabled/0-LED state rather than all-zero garbage.
    stripMapDefault(&next);
    if (!stripMapFromJson(s_innerBuf, &next)) {
      Serial.println("[CMD] map.set: stripMapFromJson FAILED");
      replyErrId("invalid map", reqId);
      return;
    }

    // Validate total LED counts to prevent overflow and memory issues.
    uint32_t totalInternal = 0;
    uint32_t totalBorder = 0;
    int enabledCount = 0;
    
    for (int i = 0; i < MAX_CONNECTORS; i++) {
      const uint16_t ledCount = next.connectors[i].led_count;
      const uint16_t borderCount = next.connectors[i].border_led_count;
      
      if (ledCount > MAX_LEDS_PER_CONNECTOR) {
        Serial.printf("[MAP] connector %c: %u LEDs exceeds max %u\n",
                      next.connectors[i].id, ledCount, MAX_LEDS_PER_CONNECTOR);
        replyErrId("LED count per connector exceeds limit", reqId);
        return;
      }
      
      // Check for integer overflow in accumulation
      if (next.connectors[i].enabled && ledCount > 0) {
        if (totalInternal + ledCount < totalInternal) {  // Overflow check
          Serial.println("[MAP] total internal LED count would overflow");
          replyErrId("total LED count overflow", reqId);
          return;
        }
        totalInternal += ledCount;
        enabledCount++;
      }
      
      if (borderCount > 0) {
        if (totalBorder + borderCount < totalBorder) {  // Overflow check
          Serial.println("[MAP] total border LED count would overflow");
          replyErrId("border LED count overflow", reqId);
          return;
        }
        totalBorder += borderCount;
      }
    }
    
    if (totalInternal > MAX_INTERNAL_STRIP_LEDS) {
      Serial.printf("[MAP] total internal %lu exceeds max %u\n",
                    (unsigned long)totalInternal, MAX_INTERNAL_STRIP_LEDS);
      replyErrId("total internal LEDs exceeds limit", reqId);
      return;
    }
    
    if (enabledCount == 0) {
      Serial.println("[MAP] WARNING: no connectors enabled");
    }
    
    Serial.printf("[MAP] validation OK: %d connectors, %lu internal LEDs, %lu border LEDs\n",
                  enabledCount, (unsigned long)totalInternal, (unsigned long)totalBorder);

    Serial.printf("[CMD] map.set: parsed OK – A: led=%u enabled=%d\n",
                  (unsigned)next.connectors[0].led_count,
                  (int)next.connectors[0].enabled);

    g_map = next;
    Serial.printf("[CMD] map.set: g_map updated – A: led=%u\n",
                  (unsigned)g_map.connectors[0].led_count);

    bool saved = stripMapSave(&g_map);
    Serial.printf("[CMD] map.set: NVS save %s\n", saved ? "OK" : "FAILED");

    replyOkId("map.set", reqId);
    stripDriverReinit(&g_map);
    restoreSavedSceneAfterReinit();
    Serial.printf("[CMD] map.set: reinit queued, A=%u LEDs\n",
                  (unsigned)g_map.connectors[0].led_count);
    return;
  }

  // ── test.connector ────────────────────────────────────────────────────────
  if (strcmp(cmd, "test.connector") == 0) {
    const char* id = doc["data"]["id"];
    const char* pattern = doc["data"]["pattern"] | "red";
    if (!id) { replyErrId("missing connector id", reqId); return; }
    int idx = findConnectorIdx(id);
    if (idx < 0) { replyErrId("bad connector", reqId); return; }
#if DEV_SINGLE_STRIP
    if (idx != 0) { replyErrId("connector not wired in dev", reqId); return; }
#endif
    if (!g_map.connectors[idx].enabled || g_map.connectors[idx].led_count == 0) {
      replyErrId("connector disabled or 0 LEDs", reqId);
      return;
    }
    stripDriverTest(idx, pattern);
    replyOkId("test.connector", reqId);
    return;
  }

  // ── config.brightness ─────────────────────────────────────────────────────
  if (strcmp(cmd, "config.brightness") == 0) {
    if (doc["data"].isNull()) { replyErrId("missing value", reqId); return; }
    int v = doc["data"]["value"] | 128;
    if (v < 0) v = 0;
    if (v > 255) v = 255;
    stripDriverSetBrightness((uint8_t)v);
    Preferences prefs;
    if (prefs.begin(MAP_NAMESPACE, false)) {
      prefs.putUChar(BRIGHT_KEY, (uint8_t)v);
      prefs.end();
    }
    replyOkId("config.brightness", reqId);
    return;
  }

  // ── effect.run ────────────────────────────────────────────────────────────
  // Generic data-driven effect.  The web app owns the effect definitions;
  // firmware just executes the primitive described by `type` + params.
  // Adding new named effects never requires a firmware flash.
  if (strcmp(cmd, "effect.run") == 0) {
    if (doc["data"].isNull()) { replyErrId("missing data", reqId); return; }
    JsonObject dataObj = doc["data"].as<JsonObject>();
    GroupEffectParams gp = {};
    parseEffectParams(dataObj, &gp.effect);
    if (ENABLE_BORDER_STRIP) parseBorderObject(dataObj["border"].as<JsonObject>(), &gp);
    Serial.printf("[CMD] effect.run: type=%d speed=%u border=%d\n",
                  (int)gp.effect.type, gp.effect.speed, (int)gp.borderConfigured);
    stripDriverRunEffectEx(&gp);
    replyOkId("effect.run", reqId);
    return;
  }

  // ── scene.group.clear ─────────────────────────────────────────────────────
  // Clears all active effect groups visually and resets the accumulator.
  // Send this before a sequence of scene.group.add calls.
  if (strcmp(cmd, "scene.group.clear") == 0) {
    stripDriverClearGroupEffects();
    groupAccumReset();
    groupTxnEnd();
    replyOkId("scene.group.clear", reqId);
    return;
  }

  // ── scene.group.begin ─────────────────────────────────────────────────────
  // Starts an explicit grouped-scene transaction.
  //   apply_live=true  -> clear + repaint live output during add calls
  //   apply_live=false -> build save payload only (no visual reset)
  if (strcmp(cmd, "scene.group.begin") == 0) {
    const bool applyLive = doc["data"]["apply_live"].isNull()
      ? true
      : doc["data"]["apply_live"].as<bool>();
    groupTxnBegin(applyLive);
    if (applyLive) stripDriverClearGroupEffects();
    replyOkId("scene.group.begin", reqId);
    return;
  }

  // ── scene.group.add ───────────────────────────────────────────────────────
  // Adds ONE group (connector set + effect) as part of a grouped-scene flow.
  // Inside scene.group.begin transactions, add() appends into the save
  // accumulator; with apply_live=true it also updates live rendering.
  if (strcmp(cmd, "scene.group.add") == 0) {
    JsonObject groupObj = doc["data"]["group"].as<JsonObject>();
    if (groupObj.isNull()) { replyErrId("bad group object", reqId); return; }
    JsonArray connectors = groupObj["connectors"].as<JsonArray>();
    JsonObject fxObj     = groupObj["effect"].as<JsonObject>();
    if (connectors.isNull() || fxObj.isNull()) { replyErrId("missing connectors/effect", reqId); return; }
    
    // Validate connector array size to prevent overflow.
    const size_t connCount = connectors.size();
    if (connCount == 0) {
      Serial.println("[SCENE] add: empty connectors array");
      replyErrId("empty connectors array", reqId);
      return;
    }
    if (connCount > MAX_CONNECTORS) {
      Serial.printf("[SCENE] add: %u connectors exceeds max %d\n", 
                    (unsigned)connCount, MAX_CONNECTORS);
      replyErrId("invalid connectors count", reqId);
      return;
    }
    
    GroupEffectParams gp = {};
    gp.connectorsMask = connectorsMaskFromArray(connectors);
    if (gp.connectorsMask == 0) { 
      Serial.println("[SCENE] add: no valid connectors in mask");
      replyErrId("no valid connectors", reqId); 
      return; 
    }
    
    parseEffectParams(fxObj, &gp.effect);
    if (ENABLE_BORDER_STRIP) parseGroupBorder(groupObj, &gp);
    
    const char* pid = groupObj["presetId"] | "";
    if (pid && strlen(pid) > 0) {
      FW_SAFE_STRNCPY(gp.presetId, pid, sizeof(gp.presetId));
    }
    
    if (!s_groupTxnActive || s_groupTxnApplyLive) {
      stripDriverRunGroupEffect(&gp);
    }
    if (s_groupTxnActive && !groupAccumAdd(groupObj)) {
      Serial.println("[SCENE] accumulator full");
      groupTxnEnd();  // Transaction failed — reset state
      replyErrId("scene buffer full", reqId);
      return;
    }
    replyOkId("scene.group.add", reqId);
    return;
  }

  // ── scene.group.save ──────────────────────────────────────────────────────
  // Commits the accumulated grouped-scene JSON to NVS.
  // Requires an active scene.group.begin transaction.
  if (strcmp(cmd, "scene.group.save") == 0) {
    if (!s_groupTxnActive) {
      replyErrId("scene.group.save requires scene.group.begin", reqId);
      return;
    }
    if (!groupAccumCommit()) {
      groupTxnEnd();
      replyErrId("scene save failed (empty or buffer full)", reqId);
      return;
    }
    groupTxnEnd();
    Serial.println("[CMD] scene.group.save: committed to NVS");
    scheduleEngineDisable();   // standalone scene now owns boot — disable playlist
    replyOkId("scene.group.save", reqId);
    return;
  }

  // ── scene.timing.update ───────────────────────────────────────────────────
  // Live timing tweak — does not restart border sequence or reset effect phases.
  if (strcmp(cmd, "scene.timing.update") == 0) {
    JsonObject data = doc["data"].as<JsonObject>();
    if (data.isNull()) { replyErrId("missing data", reqId); return; }
    const uint16_t frameMs    = (uint16_t)(data["frame_ms"]    | 0);
    const uint16_t holdMs     = (uint16_t)(data["hold_ms"]     | 0);
    const uint16_t internalMs = (uint16_t)(data["internal_ms"] | 0);
    const uint16_t loopHoldMs = (uint16_t)(data["loop_hold_ms"] | 0);
    const uint8_t breatheSpeed = (uint8_t)(data["breathe_speed"] | 14);
    const bool updateBorder = !data["border"].isNull() && data["border"].as<bool>();
    stripDriverApplyLiveTiming(frameMs, holdMs, internalMs, loopHoldMs, breatheSpeed, updateBorder);
    replyOkId("scene.timing.update", reqId);
    return;
  }

  // ── scene.group.preview (legacy / single-shot small payloads) ─────────────
  // Replaces ALL active groups at once.  Kept for backward compat; only
  // safe for small payloads (≤2 groups with short palettes).
  if (strcmp(cmd, "scene.group.preview") == 0) {
    JsonArray groups = doc["data"]["groups"].as<JsonArray>();
    if (groups.isNull()) { replyErrId("bad groups", reqId); return; }
    applyGroupedScene(groups);
    replyOkId("scene.group.preview", reqId);
    return;
  }

  // ── scene.save ────────────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.save") == 0) {
    if (doc["data"].isNull()) { replyErrId("missing data", reqId); return; }
    if (!saveSceneFromData(doc["data"].as<JsonObject>())) {
      replyErrId("scene save failed", reqId);
      return;
    }
    bleProtocolApplySceneJson(s_sceneBuf);
    Serial.printf("[CMD] scene.save: OK (%d bytes)\n", (int)strlen(s_sceneBuf));
    scheduleEngineDisable();   // standalone scene now owns boot — disable playlist
    replyOkId("scene.save", reqId);
    return;
  }

  // ── scene.get ─────────────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.get") == 0) {
    sendSceneGetResponse(reqId);
    return;
  }

  // ── scene.preview ─────────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.preview") == 0) {
    if (doc["data"].isNull()) { replyErrId("missing segments", reqId); return; }
    JsonArray segs = doc["data"]["segments"].as<JsonArray>();
    if (segs.isNull()) { replyErrId("bad segments", reqId); return; }
    applySolidSegments(segs);
    replyOkId("scene.preview", reqId);
    return;
  }

  // ── schedule.get ──────────────────────────────────────────────────────────
  if (strcmp(cmd, "schedule.get") == 0) {
    s_chunkDoc.clear();
    s_chunkDoc["ok"]  = true;
    s_chunkDoc["cmd"] = "schedule.get";
    if (reqId) s_chunkDoc["id"] = (unsigned long)reqId;
    scheduleEngineWriteJson(s_chunkDoc["data"].to<JsonObject>());
    const size_t written = serializeJson(s_chunkDoc, s_outBuf, sizeof(s_outBuf));
    if (written == 0 || written >= sizeof(s_outBuf) - 1) {
      replyErrId("schedule response too large", reqId);
      return;
    }
    notifyJson(s_outBuf);
    return;
  }

  // ── schedule.set ──────────────────────────────────────────────────────────
  if (strcmp(cmd, "schedule.set") == 0) {
    Serial.println("[BLE] schedule.set received");
    
    if (doc["data"].isNull()) { 
      Serial.println("[BLE] schedule.set: missing data");
      replyErrId("missing data", reqId); 
      return; 
    }
    
    // Watchdog feed removed - main loop handles watchdog
    
    if (!scheduleEngineSetFromJson(doc["data"].as<JsonObject>())) {
      Serial.println("[BLE] schedule.set: bad schedule format");
      replyErrId("bad schedule", reqId);
      return;
    }
    
    // Watchdog feed removed - main loop handles watchdog
    
    if (!scheduleEngineSaveConfig()) {
      Serial.println("[BLE] schedule.set: save failed");
      replyErrId("schedule save failed", reqId);
      return;
    }
    
    scheduleEngineStop();
    if (scheduleEngineIsEnabled()) {
      Serial.println("[BLE] schedule.set: queuing playlist start");
      scheduleEngineRequestStart();
    }
    
    Serial.println("[BLE] schedule.set: OK");
    replyOkId("schedule.set", reqId);
    return;
  }

  // ── scene.slot.save ───────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.slot.save") == 0) {
    if (doc["data"].isNull()) { 
      Serial.println("[BLE] scene.slot.save: missing data");
      replyErrId("missing data", reqId); 
      return; 
    }
    
    const int slot = doc["data"]["slot"] | -1;
    if (slot < 0 || slot >= MAX_SCHEDULE_SLOTS) { 
      Serial.printf("[BLE] scene.slot.save: bad slot %d\n", slot);
      replyErrId("bad slot", reqId); 
      return; 
    }
    
    JsonObject sceneObj = doc["data"]["scene"].as<JsonObject>();
    if (sceneObj.isNull()) { 
      Serial.printf("[BLE] scene.slot.save: missing scene (slot %d)\n", slot);
      replyErrId("missing scene", reqId); 
      return; 
    }

    // Watchdog feed removed - main loop handles watchdog
    
    s_chunkDoc.clear();
    const char* label = doc["data"]["label"] | "";
    if (label && label[0]) s_chunkDoc["label"] = label;
    s_chunkDoc["scene"] = sceneObj;
    
    const size_t len = serializeJson(s_chunkDoc, s_slotBuf, sizeof(s_slotBuf));
    if (len == 0 || len >= sizeof(s_slotBuf) - 1) {
      Serial.printf("[BLE] scene.slot.save: payload too large (slot %d, len %u)\n", 
                    slot, (unsigned)len);
      replyErrId("slot payload too large", reqId);
      return;
    }
    
    Serial.printf("[BLE] scene.slot.save: saving slot %d (%u bytes)\n", 
                  slot, (unsigned)len);
    
    // Watchdog feed removed - main loop handles watchdog
    
    if (!sceneSlotSave((uint8_t)slot, s_slotBuf)) {
      Serial.printf("[BLE] scene.slot.save: NVS save failed (slot %d)\n", slot);
      replyErrId("slot save failed", reqId);
      return;
    }
    
    Serial.printf("[BLE] scene.slot.save: OK (slot %d)\n", slot);
    replyOkId("scene.slot.save", reqId);
    return;
  }

  // ── scene.slot.get ────────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.slot.get") == 0) {
    const int slot = doc["data"]["slot"] | doc["slot"] | -1;
    if (slot < 0 || slot >= MAX_SCHEDULE_SLOTS) { replyErrId("bad slot", reqId); return; }
    sendSlotGetResponse((uint8_t)slot, reqId);
    return;
  }

  // ── scene.slot.clear ──────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.slot.clear") == 0) {
    const int slot = doc["data"]["slot"] | -1;
    if (slot < 0 || slot >= MAX_SCHEDULE_SLOTS) { replyErrId("bad slot", reqId); return; }
    if (!sceneSlotClear((uint8_t)slot)) {
      replyErrId("slot clear failed", reqId);
      return;
    }
    replyOkId("scene.slot.clear", reqId);
    return;
  }

  // ── scene.slots.list ──────────────────────────────────────────────────────
  if (strcmp(cmd, "scene.slots.list") == 0) {
    Serial.println("[BLE] scene.slots.list: building slot list");
    
    s_chunkDoc.clear();
    s_chunkDoc["ok"]  = true;
    s_chunkDoc["cmd"] = "scene.slots.list";
    if (reqId) s_chunkDoc["id"] = (unsigned long)reqId;
    JsonArray slots = s_chunkDoc["data"]["slots"].to<JsonArray>();
    
    for (uint8_t i = 0; i < MAX_SCHEDULE_SLOTS; i++) {
      // Yield to prevent watchdog timeout (each slot can take 500ms+)
      yield();
      
      JsonObject s = slots.add<JsonObject>();
      s["slot"]  = i;
      
      const bool exists = sceneSlotExists(i);
      s["empty"] = !exists;
      
      // Only load metadata for non-empty slots (saves time and memory)
      if (exists) {
        char label[SCHEDULE_LABEL_MAX];
        char preset[24];
        sceneSlotMeta(i, label, sizeof(label), preset, sizeof(preset));
        if (label[0]) s["label"] = label;
        if (preset[0]) s["presetId"] = preset;
      }
      
      Serial.printf("[BLE] scene.slots.list: processed slot %u\n", (unsigned)i);
    }
    
    const size_t written = serializeJson(s_chunkDoc, s_outBuf, sizeof(s_outBuf));
    if (written == 0 || written >= sizeof(s_outBuf) - 1) {
      Serial.println("[BLE] scene.slots.list: response too large");
      replyErrId("slots list too large", reqId);
      return;
    }
    
    Serial.printf("[BLE] scene.slots.list: OK (%u bytes)\n", (unsigned)written);
    notifyJson(s_outBuf);
    return;
  }

  replyErrId("unknown cmd", reqId);
}
