#pragma once

#include <stdint.h>
#include <stdbool.h>

/** Load PIN from NVS (or seed default). Call once during boot. */
void deviceAuthInit(void);

/** Clear BLE session on disconnect. */
void deviceAuthLogout(void);

bool deviceAuthIsAuthenticated(void);
bool deviceAuthIsPinConfigured(void);

/** 0=ok, 1=invalid_pin, 2=locked_out */
int deviceAuthLogin(const char* pin);

/** 0=ok, 1=invalid_pin, 2=bad_format (includes root PIN), 3=locked_out */
int deviceAuthSetPin(const char* currentPin, const char* newPin, bool sessionAuthenticated);
