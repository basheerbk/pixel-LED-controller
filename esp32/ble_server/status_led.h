#pragma once

#include <stdbool.h>

/** Init GPIO status LED (off until authenticated). */
void bleStatusLedInit(void);

/** ON when PIN session is active; OFF when logged out or disconnected. */
void bleStatusLedSetAuthenticated(bool authenticated);
