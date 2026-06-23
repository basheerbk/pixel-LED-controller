#include "scene_store.h"
#include "config.h"
#include "fw_safety.h"
#include <Preferences.h>
#include <Arduino.h>

// NVS operations can transiently fail (e.g. during flash wear-leveling).
// Retry with exponential backoff improves persistence reliability.
#define NVS_MAX_RETRIES 3

bool sceneSave(const char* json) {
  if (!json) {
    Serial.println("[SCENE] save: null json pointer");
    return false;
  }
  
  const size_t len = strlen(json);
  if (len == 0) {
    Serial.println("[SCENE] save: empty json string");
    return false;
  }
  
  if (len > MAX_SCENE_JSON_BYTES - 128) {
    Serial.printf("[SCENE] WARNING: scene size %u bytes is near limit %d\n",
                  (unsigned)len, MAX_SCENE_JSON_BYTES);
  }
  
  for (int attempt = 0; attempt < NVS_MAX_RETRIES; attempt++) {
    Preferences prefs;
    if (!prefs.begin(MAP_NAMESPACE, false)) {
      Serial.printf("[SCENE] NVS open(write) failed (attempt %d/%d)\n", attempt + 1, NVS_MAX_RETRIES);
      if (attempt < NVS_MAX_RETRIES - 1) delay(20 << attempt);  // 20ms, 40ms, 80ms
      continue;
    }
    const size_t written = prefs.putString(SCENE_KEY, json);
    prefs.end();
    if (written > 0) {
      Serial.printf("[SCENE] NVS save OK (%d bytes)\n", (int)len);
      return true;
    }
    Serial.printf("[SCENE] NVS putString failed (attempt %d/%d, len=%u)\n", 
                  attempt + 1, NVS_MAX_RETRIES, (unsigned)len);
    if (attempt < NVS_MAX_RETRIES - 1) delay(20 << attempt);
  }
  Serial.println("[SCENE] NVS save FAILED after retries — may need NVS erase");
  return false;
}

bool sceneLoad(char* buf, size_t buflen) {
  if (!buf) {
    Serial.println("[SCENE] load: null buffer pointer");
    return false;
  }
  if (buflen < 2) {
    Serial.println("[SCENE] load: buffer too small");
    return false;
  }
  
  for (int attempt = 0; attempt < NVS_MAX_RETRIES; attempt++) {
    Preferences prefs;
    if (!prefs.begin(MAP_NAMESPACE, true)) {
      if (attempt < NVS_MAX_RETRIES - 1) delay(10 << attempt);
      continue;
    }
    if (!prefs.isKey(SCENE_KEY)) {
      prefs.end();
      Serial.println("[SCENE] load: no saved scene in NVS");
      return false;  // No scene saved — not a retry case
    }
    const String json = prefs.getString(SCENE_KEY, "");
    prefs.end();
    
    const size_t jsonLen = json.length();
    if (jsonLen == 0) {
      Serial.println("[SCENE] NVS scene key exists but is empty");
      return false;
    }
    if (jsonLen >= buflen) {
      Serial.printf("[SCENE] NVS scene %u bytes exceeds buffer %u bytes\n",
                    (unsigned)jsonLen, (unsigned)buflen);
      return false;
    }
    
    FW_SAFE_STRNCPY(buf, json.c_str(), buflen);
    Serial.printf("[SCENE] NVS load OK (%u bytes)\n", (unsigned)jsonLen);
    return true;
  }
  Serial.println("[SCENE] load: NVS open failed after retries");
  return false;
}
