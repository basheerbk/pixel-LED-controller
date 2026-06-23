#include "status_led.h"
#include "config.h"
#include <Arduino.h>

#if ENABLE_BLE_STATUS_LED

void bleStatusLedInit(void) {
  pinMode(BLE_STATUS_LED_PIN, OUTPUT);
  digitalWrite(BLE_STATUS_LED_PIN, BLE_STATUS_LED_ACTIVE_HIGH ? LOW : HIGH);
  Serial.printf("[LED] BLE status on GPIO %d (on after PIN login)\n", BLE_STATUS_LED_PIN);
}

void bleStatusLedSetAuthenticated(bool authenticated) {
  const int level = authenticated
    ? (BLE_STATUS_LED_ACTIVE_HIGH ? HIGH : LOW)
    : (BLE_STATUS_LED_ACTIVE_HIGH ? LOW : HIGH);
  digitalWrite(BLE_STATUS_LED_PIN, level);
}

#else

void bleStatusLedInit(void) {}
void bleStatusLedSetAuthenticated(bool) {}

#endif
