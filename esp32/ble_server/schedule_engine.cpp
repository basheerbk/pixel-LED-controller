#include "schedule_engine.h"
#include "scene_slots.h"
#include "ble_protocol.h"
#include "strip_driver.h"
#include "fw_safety.h"
#include <Preferences.h>
#include <Arduino.h>
#include <cstring>
// Note: watchdog feeds removed from this module - main loop handles watchdog

static ScheduleConfig  g_config = {};
static ScheduleRuntime g_runtime = {};
static uint32_t        g_item_start_ms = 0;
static uint32_t        g_paused_remaining_ms = 0;
static char            g_slotSceneBuf[MAX_SLOT_SCENE_BYTES];
// Set by scheduleEngineRequestStart(); consumed by scheduleEngineTick() in loop().
// Keeps NeoPixel strip->show() (IRQ-disabling) out of the NimBLE host task.
static volatile bool   g_pendingStart = false;

static void resetRuntime() {
  g_runtime.current_index = -1;
  g_runtime.remaining_ms = 0;
  g_runtime.paused = false;
  g_runtime.active = false;
  g_item_start_ms = 0;
  g_paused_remaining_ms = 0;
}

static bool loadConfigFromNvs() {
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, true)) return false;
  if (!prefs.isKey(SCHEDULE_KEY)) {
    prefs.end();
    return false;
  }
  const String json = prefs.getString(SCHEDULE_KEY, "");
  prefs.end();
  if (json.length() == 0) return false;

  JsonDocument doc;
  if (deserializeJson(doc, json)) return false;
  return scheduleEngineSetFromJson(doc.as<JsonObject>());
}

static bool saveConfigToNvs() {
  // Watchdog feed removed - main loop handles watchdog
  
  JsonDocument doc;
  JsonObject root = doc.to<JsonObject>();
  scheduleEngineWriteJson(root);
  
  static char buf[512];  // schedule config is small (slot indices + durations + labels)
  const size_t len = serializeJson(doc, buf, sizeof(buf));
  if (len == 0 || len >= sizeof(buf) - 1) {
    Serial.printf("[SCHED] save failed: serialization error (len=%u)\n", (unsigned)len);
    return false;
  }

  // Watchdog feed removed - main loop handles watchdog
  
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, false)) {
    Serial.println("[SCHED] save failed: NVS open error");
    return false;
  }
  const size_t written = prefs.putString(SCHEDULE_KEY, buf);
  prefs.end();
  
  if (written == 0) {
    Serial.println("[SCHED] save failed: NVS write error");
    return false;
  }
  
  Serial.printf("[SCHED] config saved (%u bytes)\n", (unsigned)written);
  return true;
}

void scheduleEngineInit(void) {
  memset(&g_config, 0, sizeof(g_config));
  g_config.enabled = true;
  g_config.loop = true;
  g_config.pause_while_connected = true;
  resetRuntime();
  if (!loadConfigFromNvs()) {
    Serial.println("[SCHED] no saved playlist config");
  }
}

const ScheduleConfig* scheduleEngineConfig(void) { return &g_config; }
const ScheduleRuntime* scheduleEngineRuntime(void) { return &g_runtime; }

bool scheduleEngineIsEnabled(void) {
  return g_config.enabled && g_config.item_count > 0;
}

bool scheduleEngineLoadConfig(void) {
  return loadConfigFromNvs();
}

bool scheduleEngineSaveConfig(void) {
  return saveConfigToNvs();
}

bool scheduleEngineSetFromJson(JsonObject data) {
  if (data.isNull()) return false;

  ScheduleConfig next = {};
  next.enabled = data["enabled"] | true;
  next.loop = data["loop"].isNull() ? true : data["loop"].as<bool>();
  next.pause_while_connected = data["pause_while_connected"].isNull()
    ? true : data["pause_while_connected"].as<bool>();

  JsonArray items = data["items"].as<JsonArray>();
  if (!items.isNull()) {
    for (JsonObject item : items) {
      if (next.item_count >= MAX_SCHEDULE_ITEMS) break;
      const int slot = item["slot"] | -1;
      if (slot < 0 || slot >= MAX_SCHEDULE_SLOTS) continue;
      if (!sceneSlotExists((uint8_t)slot)) continue;

      ScheduleItem* dst = &next.items[next.item_count++];
      dst->slot = (uint8_t)slot;
      uint32_t dur = (uint32_t)(item["duration_ms"] | (uint32_t)SCHEDULE_MIN_DURATION_MS);
      if (dur < SCHEDULE_MIN_DURATION_MS) dur = SCHEDULE_MIN_DURATION_MS;
      if (dur > SCHEDULE_MAX_DURATION_MS) dur = SCHEDULE_MAX_DURATION_MS;
      dst->duration_ms = dur;

      const char* label = item["label"] | "";
      FW_SAFE_STRNCPY(dst->label, label, sizeof(dst->label));
    }
  }

  g_config = next;
  return true;
}

void scheduleEngineWriteJson(JsonObject out) {
  out["enabled"] = g_config.enabled;
  out["loop"] = g_config.loop;
  out["pause_while_connected"] = g_config.pause_while_connected;

  JsonArray items = out["items"].to<JsonArray>();
  for (uint8_t i = 0; i < g_config.item_count; i++) {
    JsonObject item = items.add<JsonObject>();
    item["slot"] = g_config.items[i].slot;
    item["duration_ms"] = g_config.items[i].duration_ms;
    if (g_config.items[i].label[0]) item["label"] = g_config.items[i].label;
  }

  out["current_index"] = g_runtime.current_index;
  out["remaining_ms"] = g_runtime.remaining_ms;
  out["paused"] = g_runtime.paused;
  out["active"] = g_runtime.active;
}

bool scheduleEngineApplyItem(int index) {
  if (index < 0 || index >= g_config.item_count) return false;
  
  // Watchdog feed removed - main loop handles watchdog
  
  const ScheduleItem* item = &g_config.items[index];
  if (!sceneSlotLoad(item->slot, g_slotSceneBuf, sizeof(g_slotSceneBuf))) {
    Serial.printf("[SCHED] slot %u missing for item %d\n", (unsigned)item->slot, index);
    return false;
  }

  static char sceneJson[MAX_SLOT_SCENE_BYTES];
  if (!sceneSlotExtractScene(g_slotSceneBuf, sceneJson, sizeof(sceneJson))) {
    Serial.printf("[SCHED] slot %u invalid scene JSON\n", (unsigned)item->slot);
    return false;
  }

  Serial.printf("[SCHED] apply item %d slot %u (%s)\n",
                index, (unsigned)item->slot,
                item->label[0] ? item->label : "look");
  
  bleProtocolApplySceneJson(sceneJson);
  stripDriverDrainQueue();
  stripDriverTick();
  
  // Watchdog feed removed - main loop handles watchdog
  return true;
}

bool scheduleEngineStart(void) {
  if (!scheduleEngineIsEnabled()) return false;
  g_runtime.active = true;
  g_runtime.paused = false;
  g_runtime.current_index = 0;
  g_item_start_ms = millis();
  g_paused_remaining_ms = 0;
  if (!scheduleEngineApplyItem(0)) {
    resetRuntime();
    return false;
  }
  g_runtime.remaining_ms = g_config.items[0].duration_ms;
  Serial.println("[SCHED] playlist started");
  return true;
}

void scheduleEngineStop(void) {
  resetRuntime();
  g_pendingStart = false;
}

void scheduleEngineRequestStart(void) {
  g_pendingStart = true;
}

void scheduleEngineDisable(void) {
  g_config.enabled = false;
  scheduleEngineStop();
  saveConfigToNvs();
  Serial.println("[SCHED] playlist disabled (standalone scene saved)");
}

void scheduleEngineTick(uint32_t now) {
  if (g_pendingStart) {
    g_pendingStart = false;
    if (g_config.enabled && g_config.item_count > 0) {
      scheduleEngineStart();
    }
    return;
  }
  if (!g_runtime.active || !g_config.enabled || g_config.item_count == 0) return;
  if (g_runtime.paused) return;
  if (g_runtime.current_index < 0 || g_runtime.current_index >= (int)g_config.item_count) return;

  const ScheduleItem* item = &g_config.items[g_runtime.current_index];
  const uint32_t elapsed = fwElapsedMs(g_item_start_ms, now);
  if (elapsed < item->duration_ms) {
    g_runtime.remaining_ms = item->duration_ms - elapsed;
    return;
  }

  int next = g_runtime.current_index + 1;
  if (next >= (int)g_config.item_count) {
    if (!g_config.loop) {
      g_runtime.remaining_ms = 0;
      return;
    }
    next = 0;
  }

  g_runtime.current_index = next;
  g_item_start_ms = now;
  if (scheduleEngineApplyItem(next)) {
    g_runtime.remaining_ms = g_config.items[next].duration_ms;
  }
}

void scheduleEngineOnBleConnect(void) {
  if (!g_runtime.active || !g_config.pause_while_connected || g_runtime.paused) return;
  if (g_runtime.current_index < 0 || g_runtime.current_index >= (int)g_config.item_count) return;

  const ScheduleItem* item = &g_config.items[g_runtime.current_index];
  const uint32_t elapsed = fwElapsedMs(g_item_start_ms, millis());
  if (elapsed >= item->duration_ms) {
    g_paused_remaining_ms = 0;
  } else {
    g_paused_remaining_ms = item->duration_ms - elapsed;
  }
  g_runtime.paused = true;
  g_runtime.remaining_ms = g_paused_remaining_ms;
  Serial.printf("[SCHED] paused (remaining %lu ms)\n", (unsigned long)g_paused_remaining_ms);
}

void scheduleEngineOnBleDisconnect(void) {
  if (!g_runtime.paused) return;
  g_runtime.paused = false;
  if (g_runtime.current_index < 0 || g_runtime.current_index >= (int)g_config.item_count) return;

  const ScheduleItem* item = &g_config.items[g_runtime.current_index];
  const uint32_t resumeDur = g_paused_remaining_ms > 0 ? g_paused_remaining_ms : item->duration_ms;
  g_item_start_ms = millis() - (item->duration_ms - resumeDur);
  g_runtime.remaining_ms = resumeDur;
  g_paused_remaining_ms = 0;
  Serial.printf("[SCHED] resumed (remaining %lu ms)\n", (unsigned long)g_runtime.remaining_ms);
}
