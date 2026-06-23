#pragma once

#include <NimBLEDevice.h>

typedef void (*BleReplyFn)(const char* json);

void bleProtocolInit(NimBLECharacteristic* tx, BleReplyFn reply);
void bleProtocolHandleLine(const char* line);
void bleProtocolResetState(void);  // Clean up transaction state on disconnect
void bleProtocolApplySceneJson(const char* json);
void bleProtocolOnBleConnect(void);
void bleProtocolOnBleDisconnect(void);
