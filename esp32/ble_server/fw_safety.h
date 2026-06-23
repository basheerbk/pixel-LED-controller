#pragma once

#include <Arduino.h>
#include <esp_system.h>

// Forward declare MAX_CONNECTORS if not already defined
#ifndef MAX_CONNECTORS
#define MAX_CONNECTORS 26
#endif

// ── Memory Monitoring ──────────────────────────────────────────────────────
/** Get free heap size in bytes */
inline uint32_t fwGetFreeHeap() {
  return ESP.getFreeHeap();
}

/** Get minimum free heap ever reached (useful for watermark tracking) */
inline uint32_t fwGetMinFreeHeap() {
  return ESP.getMinFreeHeap();
}

/** Get heap fragmentation percentage (0-100) */
inline uint8_t fwGetHeapFragmentation() {
  uint32_t free = ESP.getFreeHeap();
  uint32_t maxAlloc = ESP.getMaxAllocHeap();
  if (free == 0) return 100;
  return (uint8_t)(100 - (maxAlloc * 100 / free));
}

/** Log heap status to Serial (for diagnostics) */
inline void fwLogHeapStatus(const char* context) {
  Serial.printf("[HEAP] %s: free=%lu min=%lu frag=%u%%\n",
                context,
                (unsigned long)fwGetFreeHeap(),
                (unsigned long)fwGetMinFreeHeap(),
                fwGetHeapFragmentation());
}

// Minimum safe heap threshold — trigger warnings if free heap drops below this
#define FW_MIN_SAFE_HEAP_BYTES 8192

/** Check if heap is critically low */
inline bool fwIsHeapCritical() {
  return fwGetFreeHeap() < FW_MIN_SAFE_HEAP_BYTES;
}

// ── Safe String Operations ─────────────────────────────────────────────────
/** Safe strncpy that always null-terminates */
#define FW_SAFE_STRNCPY(dst, src, size) do { \
  if ((dst) && (src) && (size) > 0) { \
    strncpy((dst), (src), (size) - 1); \
    (dst)[(size) - 1] = '\0'; \
  } \
} while(0)

/** Safe snprintf that guarantees null termination and returns success */
#define FW_SAFE_SNPRINTF(buf, size, ...) \
  (snprintf((buf), (size), __VA_ARGS__) > 0 && (size) > 0 ? ((buf)[(size)-1] = '\0', true) : false)

// ── Bounds Checking ────────────────────────────────────────────────────────
/** Check if index is within valid range [0, max) */
#define FW_IN_RANGE(idx, max) ((idx) >= 0 && (idx) < (max))

/** Check if pointer is non-null and buffer size is sufficient */
#define FW_VALID_BUFFER(ptr, size) ((ptr) != nullptr && (size) > 0)

// ── Time Handling (millis() wraparound-safe) ──────────────────────────────
/** Safe elapsed time calculation that handles millis() wraparound */
inline uint32_t fwElapsedMs(uint32_t start, uint32_t now) {
  return now - start;  // Unsigned subtraction handles wraparound correctly
}

/** Check if timeout has elapsed (wraparound-safe) */
inline bool fwTimeoutElapsed(uint32_t start, uint32_t now, uint32_t timeoutMs) {
  return fwElapsedMs(start, now) >= timeoutMs;
}

// ── ArduinoJson Safety ─────────────────────────────────────────────────────
/** Check if JsonDocument has enough capacity after an operation */
#define FW_JSON_CHECK_CAPACITY(doc) do { \
  if ((doc).overflowed()) { \
    Serial.println("[JSON] ERROR: Document overflowed — increase capacity"); \
  } \
} while(0)

// ── Queue Operations (FreeRTOS) ────────────────────────────────────────────
/** Try to send to queue with timeout, log on failure */
#define FW_QUEUE_SEND_CHECKED(queue, item, ticksToWait, context) do { \
  if (xQueueSend((queue), (item), (ticksToWait)) != pdTRUE) { \
    Serial.printf("[QUEUE] %s: send failed (full)\n", (context)); \
  } \
} while(0)

// ── Watchdog Hints ─────────────────────────────────────────────────────────
/** Inline hint for operations that might take time */
#define FW_YIELD_HINT() taskYIELD()

// ── Assertions (debug builds) ──────────────────────────────────────────────
#if FIRMWARE_DEBUG
  #define FW_ASSERT(cond, msg) do { \
    if (!(cond)) { \
      Serial.printf("[ASSERT] %s:%d: %s\n", __FILE__, __LINE__, (msg)); \
      abort(); \
    } \
  } while(0)
#else
  #define FW_ASSERT(cond, msg) ((void)0)
#endif

// ── Input Validation Helpers ───────────────────────────────────────────────
/** Clamp a value to a range [min, max] */
template<typename T>
inline T fwClamp(T val, T minVal, T maxVal) {
  if (val < minVal) return minVal;
  if (val > maxVal) return maxVal;
  return val;
}

/** Validate connector index (A–Z) */
inline bool fwIsValidConnectorIndex(int idx) {
  return idx >= 0 && idx < MAX_CONNECTORS;
}

// ── Rate Limiting ──────────────────────────────────────────────────────────
struct RateLimiter {
  uint32_t lastMs;
  uint32_t minIntervalMs;
  
  RateLimiter(uint32_t intervalMs = 100) : lastMs(0), minIntervalMs(intervalMs) {}
  
  bool allowed(uint32_t nowMs) {
    if (fwElapsedMs(lastMs, nowMs) >= minIntervalMs) {
      lastMs = nowMs;
      return true;
    }
    return false;
  }
};

// ── Constants ──────────────────────────────────────────────────────────────
#define FW_BLE_CMD_RATE_LIMIT_MS 10  // Minimum ms between BLE command processing
