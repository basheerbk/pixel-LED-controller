#include "strip_map.h"
#include "config.h"
#include "fw_safety.h"
#include <Preferences.h>
#include <ArduinoJson.h>
#include <cstring>
#include <Arduino.h>

int connectorIndex(char id) {
  if (id < 'A' || id > 'Z') {
    Serial.printf("[MAP] connectorIndex: '%c' out of range [A-Z]\n", id);
    return -1;
  }
  const int idx = id - 'A';
  if (idx >= MAX_CONNECTORS) return -1;
  return idx;
}

#if DEBUG_SIGN_MAP
// Bench map: "el clasico" — connectors A–I in spelling order.
static const struct {
  char     letter;
  uint16_t leds;
} kDebugElClasico[] = {
  { 'e', 49 },
  { 'l', 29 },
  { 'c', 46 },
  { 'l', 30 },
  { 'a', 50 },
  { 's', 52 },
  { 'i', 19 },
  { 'c', 46 },
  { 'o', 55 },
};
static const int kDebugElClasicoCount = (int)(sizeof(kDebugElClasico) / sizeof(kDebugElClasico[0]));

void stripMapDebug(StripMap* map) {
  if (!map) {
    Serial.println("[MAP] stripMapDebug: null map pointer!");
    return;
  }
  memset(map, 0, sizeof(StripMap));
  map->version = 1;
  FW_SAFE_STRNCPY(map->sign_name, "el clasico", sizeof(map->sign_name));

  for (int i = 0; i < MAX_CONNECTORS; i++) {
    ConnectorMap* c = &map->connectors[i];
    c->id               = CONNECTOR_IDS[i];
    c->order            = (uint8_t)i;
    c->border_led_count = 0;
    c->enabled          = false;
    c->led_count        = 0;
    c->label[0]         = '\0';
  }

  uint32_t totalLeds = 0;
  for (int i = 0; i < kDebugElClasicoCount; i++) {
    ConnectorMap* c = &map->connectors[i];
    c->enabled   = true;
    c->led_count = kDebugElClasico[i].leds;
    c->label[0]  = kDebugElClasico[i].letter;
    c->label[1]  = '\0';
    totalLeds += kDebugElClasico[i].leds;
  }

  Serial.printf("[MAP] DEBUG_SIGN_MAP: \"el clasico\" — %d letters, %lu internal LEDs\n",
                kDebugElClasicoCount, (unsigned long)totalLeds);
  for (int i = 0; i < kDebugElClasicoCount; i++) {
    Serial.printf("[MAP]   %c: %s = %u LEDs\n",
                  CONNECTOR_IDS[i], map->connectors[i].label,
                  (unsigned)map->connectors[i].led_count);
  }
}
#endif

void stripMapDefault(StripMap* map) {
  if (!map) {
    Serial.println("[MAP] stripMapDefault: null map pointer!");
    return;
  }
#if DEBUG_SIGN_MAP
  stripMapDebug(map);
  return;
#endif
  memset(map, 0, sizeof(StripMap));
  map->version = 1;
  FW_SAFE_STRNCPY(map->sign_name, "New Sign", sizeof(map->sign_name));
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    map->connectors[i].id           = CONNECTOR_IDS[i];
    map->connectors[i].order        = (uint8_t)i;
    map->connectors[i].enabled      = (i == 0);
    map->connectors[i].led_count    = (i == 0) ? 8 : 0;
    map->connectors[i].border_led_count = 0;
    if (i == 0) FW_SAFE_STRNCPY(map->connectors[i].label, "A", sizeof(map->connectors[i].label));
  }
  Serial.println("[MAP] default map created (A=8 LEDs)");
}

bool stripMapLoad(StripMap* map) {
  if (!map) {
    Serial.println("[MAP] stripMapLoad: null map pointer!");
    return false;
  }

#if DEBUG_SIGN_MAP
  stripMapDebug(map);
  return true;
#endif
  
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, true)) {
    Serial.println("[MAP] NVS open(read) failed – using default");
    stripMapDefault(map);
    return false;
  }
  String json = prefs.getString(MAP_KEY, "");
  prefs.end();

  if (json.length() == 0) {
    Serial.println("[MAP] no saved map – using default");
    stripMapDefault(map);
    return false;
  }
  
  if (json.length() > 2000) {
    Serial.printf("[MAP] WARNING: saved map is %u bytes (unusually large)\n", 
                  (unsigned)json.length());
  }

  Serial.printf("[MAP] NVS raw (%d bytes): %.120s%s\n",
                (int)json.length(), json.c_str(),
                json.length() > 120 ? "…" : "");

  stripMapDefault(map);
  if (!stripMapFromJson(json.c_str(), map)) {
    Serial.println("[MAP] parse failed – using default");
    stripMapDefault(map);
    return false;
  }

  Serial.printf("[MAP] loaded: sign=\"%s\" A(id=%c led=%u enabled=%d)\n",
                map->sign_name,
                map->connectors[0].id,
                (unsigned)map->connectors[0].led_count,
                (int)map->connectors[0].enabled);
  return true;
}

bool stripMapSave(const StripMap* map) {
  // 26 connectors × ~90 bytes each + overhead ≈ 2500 bytes — keep well above that.
  static char buf[3072];
  stripMapToJson(map, buf, sizeof(buf));
  size_t len = strlen(buf);
  if (len == 0 || len >= sizeof(buf) - 1) {
    Serial.printf("[MAP] ERROR: serialized map %u bytes — too large for buffer, NOT saving\n", (unsigned)len);
    return false;
  }

  Serial.printf("[MAP] saving (%d bytes): %.120s%s\n",
                (int)len, buf, len > 120 ? "…" : "");
  Serial.printf("[MAP] A: id=%c led=%u enabled=%d label=%s\n",
                map->connectors[0].id,
                (unsigned)map->connectors[0].led_count,
                (int)map->connectors[0].enabled,
                map->connectors[0].label[0] ? map->connectors[0].label : "(null)");

  // Retry NVS writes with backoff for transient failures.
  for (int attempt = 0; attempt < 3; attempt++) {
    Preferences prefs;
    if (!prefs.begin(MAP_NAMESPACE, false)) {
      Serial.printf("[MAP] NVS open(write) FAILED (attempt %d/3)\n", attempt + 1);
      if (attempt < 2) delay(20 << attempt);
      continue;
    }
    bool ok = prefs.putString(MAP_KEY, buf) > 0;
    prefs.end();

    if (ok) {
      Serial.printf("[MAP] NVS write OK (%d bytes)\n", (int)len);
      return true;
    }
    Serial.printf("[MAP] NVS putString FAILED (attempt %d/3)\n", attempt + 1);
    if (attempt < 2) delay(20 << attempt);
  }
  Serial.println("[MAP] NVS save FAILED after retries");
  return false;
}

void stripMapToJson(const StripMap* map, char* out, size_t outSize) {
  if (!map || !out || outSize < 10) {
    Serial.println("[MAP] toJson: invalid parameters");
    if (out && outSize > 0) out[0] = '\0';
    return;
  }
  
  JsonDocument doc;
  doc["version"]   = map->version;
  doc["sign_name"] = map->sign_name;
  JsonArray arr = doc["connectors"].to<JsonArray>();
  for (int i = 0; i < MAX_CONNECTORS; i++) {
    const ConnectorMap* c = &map->connectors[i];
    // Only write non-trivial connectors (same compact logic as web compactMapForSave).
    // This keeps the saved JSON small regardless of MAX_CONNECTORS.
    const bool trivial = !c->enabled && c->led_count == 0 && c->border_led_count == 0
                         && c->label[0] == '\0' && (int)c->order == i;
    if (trivial) continue;
    JsonObject o = arr.add<JsonObject>();
    char idStr[2] = {c->id, '\0'};
    o["id"]               = idStr;
    o["label"]            = c->label[0] ? (const char*)c->label : nullptr;
    o["led_count"]        = c->led_count;
    o["border_led_count"] = c->border_led_count;
    o["enabled"]          = c->enabled;
    o["order"]            = c->order;
  }
  
  FW_JSON_CHECK_CAPACITY(doc);
  
  size_t written = serializeJson(doc, out, outSize);
  if (written == 0) {
    Serial.println("[MAP] toJson: serialization failed (written=0)");
    out[0] = '\0';
    return;
  }
  if (written >= outSize - 1) {
    Serial.printf("[MAP] toJson truncated! written=%d outSize=%d\n",
                  (int)written, (int)outSize);
    out[outSize - 1] = '\0';  // Ensure null termination
  }
}

bool stripMapFromJson(const char* json, StripMap* map) {
  if (!json || !map) {
    Serial.println("[MAP] fromJson: null pointer");
    return false;
  }
  
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, json);
  if (err) {
    Serial.printf("[MAP] fromJson parse error: %s\n", err.c_str());
    return false;
  }
  
  FW_JSON_CHECK_CAPACITY(doc);

  map->version = fwClamp((int)(doc["version"] | 1), 1, 255);
  const char* name = doc["sign_name"] | "Sign";
  if (name) {
    FW_SAFE_STRNCPY(map->sign_name, name, sizeof(map->sign_name));
  } else {
    FW_SAFE_STRNCPY(map->sign_name, "Sign", sizeof(map->sign_name));
  }

  JsonArray arr = doc["connectors"].as<JsonArray>();
  // A compact map may omit connectors that are trivial/default — still valid.
  // Honour sign_name and version regardless.
  if (!arr.isNull()) {
    int parsed = 0;
    for (JsonObject o : arr) {
      const char* idStr = o["id"];
      if (!idStr || strlen(idStr) != 1) {
        Serial.println("[MAP] fromJson: skipping connector with invalid ID");
        continue;
      }
      int idx = connectorIndex(idStr[0]);
      if (idx < 0) continue;

      ConnectorMap* c = &map->connectors[idx];
      c->id = idStr[0];
      const char* label = o["label"].as<const char*>();
      if (label) {
        FW_SAFE_STRNCPY(c->label, label, sizeof(c->label));
      } else {
        c->label[0] = '\0';
      }

      c->led_count        = fwClamp((int)(o["led_count"] | 0), 0, MAX_LEDS_PER_CONNECTOR);
      c->border_led_count = fwClamp((int)(o["border_led_count"] | 0), 0, MAX_LEDS_PER_CONNECTOR);
      c->enabled          = o["enabled"] | false;
      c->order            = fwClamp((int)(o["order"] | idx), 0, MAX_CONNECTORS - 1);

      if (idx == 0) {
        Serial.printf("[MAP] fromJson A: led=%u enabled=%d label=%s\n",
                      (unsigned)c->led_count, (int)c->enabled,
                      c->label[0] ? c->label : "(null)");
      }
      parsed++;
    }
    Serial.printf("[MAP] fromJson OK: %d connectors parsed, A.led=%u\n",
                  parsed, (unsigned)map->connectors[0].led_count);
  } else {
    Serial.println("[MAP] fromJson: no connectors array (sign_name/version only)");
  }
  return true;
}
