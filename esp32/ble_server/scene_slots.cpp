#include "scene_slots.h"
#include "config.h"
#include "fw_safety.h"
#include <Preferences.h>
#include <ArduinoJson.h>
#include <Arduino.h>
#include <cstring>
// Note: watchdog feeds removed from this module - main loop handles watchdog

static void slotKey(uint8_t slot, char* out, size_t outLen) {
  snprintf(out, outLen, "slot%u", (unsigned)slot);
}

bool sceneSlotSave(uint8_t slot, const char* json) {
  if (slot >= MAX_SCHEDULE_SLOTS || !json) {
    Serial.printf("[SLOT] save failed: invalid params (slot=%u)\n", (unsigned)slot);
    return false;
  }
  const size_t len = strlen(json);
  if (len == 0 || len >= MAX_SLOT_SCENE_BYTES) {
    Serial.printf("[SLOT] save failed: bad size (len=%u max=%u)\n", 
                  (unsigned)len, (unsigned)MAX_SLOT_SCENE_BYTES);
    return false;
  }

  // Watchdog feed removed - called from BLE task which may not have watchdog enabled
  
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, false)) {
    Serial.printf("[SLOT] save failed: NVS open error (slot=%u)\n", (unsigned)slot);
    return false;
  }
  
  char key[8];
  slotKey(slot, key, sizeof(key));
  const size_t written = prefs.putString(key, json);
  prefs.end();
  
  if (written == 0) {
    Serial.printf("[SLOT] save failed: NVS write error (slot=%u)\n", (unsigned)slot);
    return false;
  }
  
  Serial.printf("[SLOT] saved slot %u (%u bytes)\n", (unsigned)slot, (unsigned)written);
  return true;
}

bool sceneSlotLoad(uint8_t slot, char* buf, size_t buflen) {
  if (slot >= MAX_SCHEDULE_SLOTS || !buf || buflen < 2) return false;
  buf[0] = '\0';

  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, true)) return false;
  char key[8];
  slotKey(slot, key, sizeof(key));
  if (!prefs.isKey(key)) {
    prefs.end();
    return false;
  }
  const String json = prefs.getString(key, "");
  prefs.end();
  if (json.length() == 0 || json.length() >= buflen) return false;
  FW_SAFE_STRNCPY(buf, json.c_str(), buflen);
  return true;
}

bool sceneSlotClear(uint8_t slot) {
  if (slot >= MAX_SCHEDULE_SLOTS) return false;
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, false)) return false;
  char key[8];
  slotKey(slot, key, sizeof(key));
  const bool ok = prefs.remove(key);
  prefs.end();
  return ok;
}

bool sceneSlotExists(uint8_t slot) {
  if (slot >= MAX_SCHEDULE_SLOTS) return false;
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, true)) return false;
  char key[8];
  slotKey(slot, key, sizeof(key));
  const bool exists = prefs.isKey(key);
  prefs.end();
  return exists;
}

bool sceneSlotExtractScene(const char* wrapperJson, char* outScene, size_t outLen) {
  if (!wrapperJson || !outScene || outLen < 2) return false;
  JsonDocument doc;
  if (deserializeJson(doc, wrapperJson)) return false;
  JsonObject scene = doc["scene"].as<JsonObject>();
  if (scene.isNull()) {
    // Legacy: whole blob is the scene.
    if (doc["mode"].isNull()) return false;
    const size_t len = serializeJson(doc, outScene, outLen);
    return len > 0 && len < outLen - 1;
  }
  const size_t len = serializeJson(scene, outScene, outLen);
  return len > 0 && len < outLen - 1;
}

void sceneSlotMeta(uint8_t slot, char* labelOut, size_t labelLen,
                   char* presetIdOut, size_t presetLen) {
  if (labelOut && labelLen > 0) labelOut[0] = '\0';
  if (presetIdOut && presetLen > 0) presetIdOut[0] = '\0';

  // Use heap allocation to avoid large stack usage
  char* wrapper = (char*)malloc(MAX_SLOT_SCENE_BYTES);
  if (!wrapper) {
    Serial.println("[SLOT] meta: malloc failed");
    return;
  }

  bool loaded = sceneSlotLoad(slot, wrapper, MAX_SLOT_SCENE_BYTES);
  if (!loaded) {
    free(wrapper);
    return;
  }

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, wrapper);
  free(wrapper);  // Free immediately after parsing
  
  if (err) {
    Serial.printf("[SLOT] meta: JSON parse error (slot=%u)\n", (unsigned)slot);
    return;
  }

  const char* label = doc["label"] | "";
  if (labelOut && labelLen > 0 && label[0]) {
    FW_SAFE_STRNCPY(labelOut, label, labelLen);
  }

  JsonObject scene = doc["scene"].as<JsonObject>();
  if (scene.isNull() && !doc["mode"].isNull()) scene = doc.as<JsonObject>();
  if (scene.isNull()) return;

  const char* pid = scene["presetId"] | "";
  if (presetIdOut && presetLen > 0 && pid[0]) {
    FW_SAFE_STRNCPY(presetIdOut, pid, presetLen);
  }
}
