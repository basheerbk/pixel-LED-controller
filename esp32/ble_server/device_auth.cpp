#include "device_auth.h"
#include "config.h"
#include "fw_safety.h"
#include <Preferences.h>
#include <mbedtls/sha256.h>
#include <Arduino.h>
#include <cstring>

#define PIN_HASH_LEN   32
#define PIN_SALT_LEN   16
#define AUTH_MAX_FAILS 5
#define AUTH_LOCKOUT_MS 30000

static bool     g_authenticated = false;
static bool     g_pinConfigured = false;
static uint8_t  g_storedHash[PIN_HASH_LEN];
static uint8_t  g_storedSalt[PIN_SALT_LEN];
static uint8_t  g_failCount     = 0;
static uint32_t g_lockoutUntil  = 0;

static bool isValidPinFormat(const char* pin) {
  if (!pin) return false;
  const size_t len = strlen(pin);
  if (len < 4 || len > 8) return false;
  for (size_t i = 0; i < len; i++) {
    if (pin[i] < '0' || pin[i] > '9') return false;
  }
  return true;
}

static bool isRootPin(const char* pin) {
  return pin && strcmp(pin, ROOT_DEVICE_PIN) == 0;
}

static void hashPin(const uint8_t* salt, const char* pin, uint8_t out[PIN_HASH_LEN]) {
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, salt, PIN_SALT_LEN);
  mbedtls_sha256_update(&ctx, (const uint8_t*)pin, strlen(pin));
  mbedtls_sha256_finish(&ctx, out);
  mbedtls_sha256_free(&ctx);
}

static bool pinMatchesStored(const char* pin) {
  uint8_t candidate[PIN_HASH_LEN];
  hashPin(g_storedSalt, pin, candidate);
  return memcmp(candidate, g_storedHash, PIN_HASH_LEN) == 0;
}

static bool savePinHash(const uint8_t salt[PIN_SALT_LEN], const uint8_t hash[PIN_HASH_LEN]) {
  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, false)) return false;
  const bool okSalt = prefs.putBytes(PIN_SALT_KEY, salt, PIN_SALT_LEN) == PIN_SALT_LEN;
  const bool okHash = prefs.putBytes(PIN_HASH_KEY, hash, PIN_HASH_LEN) == PIN_HASH_LEN;
  prefs.end();
  if (!okSalt || !okHash) return false;
  memcpy(g_storedSalt, salt, PIN_SALT_LEN);
  memcpy(g_storedHash, hash, PIN_HASH_LEN);
  g_pinConfigured = true;
  return true;
}

static void seedDefaultPin() {
  for (int i = 0; i < PIN_SALT_LEN; i++) {
    g_storedSalt[i] = (uint8_t)(esp_random() & 0xFF);
  }
  hashPin(g_storedSalt, DEFAULT_DEVICE_PIN, g_storedHash);
  if (savePinHash(g_storedSalt, g_storedHash)) {
    Serial.println("[AUTH] default PIN seeded (1234)");
  } else {
    Serial.println("[AUTH] failed to seed default PIN in NVS");
  }
}

static bool isLockedOut(uint32_t now) {
  if (g_lockoutUntil == 0) return false;
  if (fwElapsedMs(g_lockoutUntil, now) < AUTH_LOCKOUT_MS) return true;
  g_lockoutUntil = 0;
  g_failCount = 0;
  return false;
}

static void recordFailedAttempt(uint32_t now) {
  if (g_failCount < 255) g_failCount++;
  if (g_failCount >= AUTH_MAX_FAILS) {
    g_lockoutUntil = now;
    g_failCount = 0;
    Serial.println("[AUTH] lockout after failed attempts");
  }
}

void deviceAuthInit(void) {
  g_authenticated = false;
  g_pinConfigured = false;
  g_failCount = 0;
  g_lockoutUntil = 0;

  Preferences prefs;
  if (!prefs.begin(MAP_NAMESPACE, true)) {
    seedDefaultPin();
    return;
  }
  const size_t saltLen = prefs.getBytesLength(PIN_SALT_KEY);
  const size_t hashLen = prefs.getBytesLength(PIN_HASH_KEY);
  if (saltLen == PIN_SALT_LEN && hashLen == PIN_HASH_LEN) {
    prefs.getBytes(PIN_SALT_KEY, g_storedSalt, PIN_SALT_LEN);
    prefs.getBytes(PIN_HASH_KEY, g_storedHash, PIN_HASH_LEN);
    g_pinConfigured = true;
    prefs.end();
    Serial.println("[AUTH] PIN loaded from NVS");
    return;
  }
  prefs.end();
  seedDefaultPin();
}

void deviceAuthLogout(void) {
  g_authenticated = false;
}

bool deviceAuthIsAuthenticated(void) {
  return g_authenticated;
}

bool deviceAuthIsPinConfigured(void) {
  return g_pinConfigured;
}

int deviceAuthLogin(const char* pin) {
  if (isRootPin(pin)) {
    g_failCount = 0;
    g_lockoutUntil = 0;
    g_authenticated = true;
    Serial.println("[AUTH] root session authenticated");
    return 0;
  }

  const uint32_t now = millis();
  if (isLockedOut(now)) return 2;
  if (!isValidPinFormat(pin)) return 1;
  if (!pinMatchesStored(pin)) {
    recordFailedAttempt(now);
    return 1;
  }
  g_failCount = 0;
  g_lockoutUntil = 0;
  g_authenticated = true;
  Serial.println("[AUTH] session authenticated");
  return 0;
}

int deviceAuthSetPin(const char* currentPin, const char* newPin, bool sessionAuthenticated) {
  if (isRootPin(newPin)) return 2;

  const bool viaRoot = currentPin && isRootPin(currentPin);
  const uint32_t now = millis();
  if (!viaRoot && isLockedOut(now)) return 3;
  if (!isValidPinFormat(newPin)) return 2;

  if (!sessionAuthenticated && !viaRoot) {
    if (!currentPin || !isValidPinFormat(currentPin)) return 1;
    if (!pinMatchesStored(currentPin)) {
      recordFailedAttempt(now);
      return 1;
    }
  }

  uint8_t newHash[PIN_HASH_LEN];
  hashPin(g_storedSalt, newPin, newHash);
  if (!savePinHash(g_storedSalt, newHash)) {
    Serial.println("[AUTH] NVS write failed for new PIN");
    return 2;
  }
  g_failCount = 0;
  g_lockoutUntil = 0;
  g_authenticated = true;
  Serial.println("[AUTH] PIN updated");
  return 0;
}
