#pragma once

#include "config.h"
#include <ArduinoJson.h>
#include <stdint.h>
#include <stdbool.h>

struct ScheduleItem {
  uint8_t  slot;
  uint32_t duration_ms;
  char     label[SCHEDULE_LABEL_MAX];
};

struct ScheduleConfig {
  bool     enabled;
  bool     loop;
  bool     pause_while_connected;
  uint8_t  item_count;
  ScheduleItem items[MAX_SCHEDULE_ITEMS];
};

struct ScheduleRuntime {
  int      current_index;
  uint32_t remaining_ms;
  bool     paused;
  bool     active;
};

void scheduleEngineInit(void);

const ScheduleConfig* scheduleEngineConfig(void);
const ScheduleRuntime* scheduleEngineRuntime(void);

bool scheduleEngineIsEnabled(void);
bool scheduleEngineLoadConfig(void);
bool scheduleEngineSaveConfig(void);

/** Replace config from JSON object (schedule.set data). */
bool scheduleEngineSetFromJson(JsonObject data);

/** Serialize config + runtime into JSON object. */
void scheduleEngineWriteJson(JsonObject out);

bool scheduleEngineStart(void);
void scheduleEngineStop(void);
/** Queue a start for the next scheduleEngineTick() (safe to call from BLE task). */
void scheduleEngineRequestStart(void);
void scheduleEngineTick(uint32_t now);

void scheduleEngineOnBleConnect(void);
void scheduleEngineOnBleDisconnect(void);

/** Disable playlist and persist the change (call when user saves a standalone scene). */
void scheduleEngineDisable(void);
