#pragma once

#include <stddef.h>
#include <stdint.h>
#include "config.h"

struct ConnectorMap {
  char     id;
  char     label[9];
  uint16_t led_count;
  uint16_t border_led_count;   // LEDs on the shared border strip (pin 22)
  bool     enabled;
  uint8_t  order;
};

struct StripMap {
  uint8_t version;
  char sign_name[65];
  ConnectorMap connectors[MAX_CONNECTORS];
};

int connectorIndex(char id);
void stripMapDefault(StripMap* map);
#if DEBUG_SIGN_MAP
void stripMapDebug(StripMap* map);
#endif
bool stripMapLoad(StripMap* map);
bool stripMapSave(const StripMap* map);
// Serialises the full map (all MAX_CONNECTORS) to JSON.
// Used by NVS save.  For BLE responses use sendMapGetResponse() which chunks
// the output across multiple notifications to stay within the ATT MTU limit.
void stripMapToJson(const StripMap* map, char* out, size_t outSize);
bool stripMapFromJson(const char* json, StripMap* map);
