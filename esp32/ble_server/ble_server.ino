/*
 * Mpix — ESP32-WROOM BLE signage controller
 */

#include <NimBLEDevice.h>
#include <nvs_flash.h>
#include <esp_task_wdt.h>
#include <soc/rtc_cntl_reg.h>
#include <soc/soc.h>
#include <Arduino.h>
#include "config.h"
#include "fw_safety.h"
#include "ble_protocol.h"
#include "schedule_engine.h"
#include "strip_driver.h"
#include "status_led.h"

static NimBLEUUID UUID_SVC("6E400001-B5A3-F393-E0A9-E50E24DCCA9E");
static NimBLEUUID UUID_RX("6E400002-B5A3-F393-E0A9-E50E24DCCA9E");
static NimBLEUUID UUID_TX("6E400003-B5A3-F393-E0A9-E50E24DCCA9E");

static NimBLECharacteristic* g_txChar = nullptr;
static volatile bool g_connected = false;
static NimBLEServer* g_server = nullptr;
static bool g_wdtEnabled = false;

#define WDT_TIMEOUT_SEC 30
#define HEAP_LOG_INTERVAL_MS 60000

static char   g_notifyBuf[2400];
static char   g_rxBuf[2201];  // receive accumulator — holds partial JSON across BLE writes
static size_t g_rxLen = 0;
static uint32_t g_lastHeapLogMs = 0;

// ── BLE TX notification queue ─────────────────────────────────────────────
// Responses are enqueued here by bleNotify() (nimble_host task) and sent one
// at a time by flushOneTx() from loop() (main task), so the browser receives
// each chunk as a separate characteristicvaluechanged event.
struct TxItem { char json[520]; };
static QueueHandle_t g_txQueue = nullptr;
static uint32_t      g_lastTxMs = 0;
#define TX_MIN_INTERVAL_MS 20

// ── BLE RX command queue ───────────────────────────────────────────────────
// THE KEY FIX: onWrite() (nimble_host task) only accumulates raw bytes and
// posts complete newline-terminated command lines here.  All actual command
// processing — NVS reads/writes, LED updates, JSON parsing — happens in
// drainOneRxCmd() called from loop() (main task), so the NimBLE host task
// is never blocked and the BLE connection stays alive.
struct RxCmdItem { char line[2201]; };
static QueueHandle_t g_rxCmdQueue = nullptr;

static void startMpixAdvertising() {
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  if (!adv) return;
  adv->stop();

  NimBLEAdvertisementData primary;
  primary.setFlags(0x06);
  primary.addServiceUUID(UUID_SVC);

  NimBLEAdvertisementData scanRsp;
  scanRsp.setName(PRODUCT_NAME);

  adv->setAdvertisementData(primary);
  adv->setScanResponseData(scanRsp);
  adv->setMinInterval(32);  // 40 ms
  adv->setMaxInterval(48);  // 60 ms
  adv->start();

  Serial.printf("[BLE] advertising as %s\n", PRODUCT_NAME);
}

static void bleNotify(const char* json) {
  if (!g_connected || !g_txChar || !g_txQueue) return;
  if (!json) return;
  // Static: bleNotify runs on nimble_host task; avoid large stack frames.
  static TxItem s_txItem;
  size_t len = strlen(json);
  if (len == 0) return;
  if (len >= sizeof(s_txItem.json) - 1) {
    Serial.printf("[TX] drop notify %d bytes (max %d)\n", (int)len, (int)sizeof(s_txItem.json) - 2);
    return;
  }
  memcpy(s_txItem.json, json, len);
  s_txItem.json[len] = '\0';
  if (xQueueSend(g_txQueue, &s_txItem, 0) != pdTRUE) {
    Serial.println("[TX] queue full — notification dropped");
  }
}

static void flushOneTx() {
  if (!g_txQueue || !g_connected || !g_txChar) return;
  uint32_t now = millis();
  if (now - g_lastTxMs < TX_MIN_INTERVAL_MS) return;
  TxItem item;
  if (xQueueReceive(g_txQueue, &item, 0) != pdTRUE) return;
  size_t len = strlen(item.json);
  if (len >= sizeof(g_notifyBuf) - 2) len = sizeof(g_notifyBuf) - 2;
  memcpy(g_notifyBuf, item.json, len);
  g_notifyBuf[len++] = '\n';
  g_txChar->setValue((uint8_t*)g_notifyBuf, len);
  g_txChar->notify();
  g_lastTxMs = now;
  DBG_PRINTF("[TX] sent %d bytes (queue)\n", (int)len - 1);
}

// Process at most one queued RX command per loop() call.
// All NVS I/O, LED updates and JSON parsing happen here on the main task.
static void drainOneRxCmd() {
  if (!g_rxCmdQueue) return;
  static RxCmdItem s_item;
  if (xQueueReceive(g_rxCmdQueue, &s_item, 0) != pdTRUE) return;
  bleProtocolHandleLine(s_item.line);
}

class ServerCallbacks : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* srv, NimBLEConnInfo& info) override {
    g_connected = true;
    Serial.printf("[BLE] client connected: interval=%dms, latency=%d, timeout=%dms\n",
                  (int)(info.getConnInterval() * 1.25),
                  info.getConnLatency(),
                  info.getConnTimeout() * 10);
    bleProtocolOnBleConnect();
    (void)srv;
  }

  void onDisconnect(NimBLEServer*, NimBLEConnInfo&, int reason) override {
    g_connected = false;
    bleStatusLedSetAuthenticated(false);
    g_rxLen = 0;

    // Drain any stale commands queued during the session so they are not
    // processed after reconnect with a different client context.
    if (g_rxCmdQueue) {
      RxCmdItem tmp;
      while (xQueueReceive(g_rxCmdQueue, &tmp, 0) == pdTRUE) {}
    }

    Serial.printf("[BLE] disconnected (reason %d), restarting adv\n", reason);
    bleProtocolOnBleDisconnect();
    bleProtocolResetState();
    startMpixAdvertising();
  }

  void onMTUChange(uint16_t mtu, NimBLEConnInfo& info) override {
    Serial.printf("[BLE] MTU changed to %d\n", mtu);
    (void)info;
  }
};

class RxCallbacks : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* ch, NimBLEConnInfo&) override {
    if (!g_connected || !ch) return;
    const std::string& val = ch->getValue();
    if (val.empty()) return;

    const size_t incomingSize = val.size();
    if (g_rxLen + incomingSize + 1 >= sizeof(g_rxBuf)) {
      Serial.printf("[RX] overflow: dropping %u bytes (buf=%u/%u), flushing\n",
                    (unsigned)incomingSize, (unsigned)g_rxLen, (unsigned)sizeof(g_rxBuf));
      g_rxLen = 0;
      return;
    }

    memcpy(g_rxBuf + g_rxLen, val.data(), incomingSize);
    g_rxLen += incomingSize;
    g_rxBuf[g_rxLen] = '\0';

    DBG_PRINTF("[RX] +%u bytes (buf=%u)\n", (unsigned)incomingSize, (unsigned)g_rxLen);

    // Find complete newline-terminated lines and post each to the RX command
    // queue.  Do NOT call bleProtocolHandleLine() here — that would block the
    // NimBLE host task on NVS writes and drop the BLE connection.
    char* start = g_rxBuf;
    char* nl;
    while ((nl = strchr(start, '\n')) != nullptr) {
      *nl = '\0';
      if (nl > start && g_rxCmdQueue) {
        static RxCmdItem s_rxItem;
        const size_t len = (size_t)(nl - start);
        if (len < sizeof(s_rxItem.line)) {
          memcpy(s_rxItem.line, start, len);
          s_rxItem.line[len] = '\0';
          if (xQueueSend(g_rxCmdQueue, &s_rxItem, 0) != pdTRUE) {
            Serial.println("[RX] cmd queue full — command dropped");
          }
        } else {
          Serial.printf("[RX] line too long (%u bytes) — dropped\n", (unsigned)len);
        }
      }
      start = nl + 1;
    }

    size_t remaining = (size_t)(g_rxBuf + g_rxLen - start);
    if (remaining > 0 && start != g_rxBuf) memmove(g_rxBuf, start, remaining);
    g_rxLen = remaining;
    g_rxBuf[g_rxLen] = '\0';
  }
};

static ServerCallbacks g_srvCb;
static RxCallbacks g_rxCb;

static void initNvs() {
  esp_err_t err = nvs_flash_init();
  if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    Serial.println("[NVS] corrupt or full — erasing and reinitializing");
    esp_err_t eraseErr = nvs_flash_erase();
    if (eraseErr != ESP_OK) {
      Serial.printf("[NVS] erase failed (error %d) — system may be unstable\n", (int)eraseErr);
      return;
    }
    err = nvs_flash_init();
  }
  if (err != ESP_OK) {
    Serial.printf("[NVS] init failed (error %d) — map/scene save will not work\n", (int)err);
  } else {
    Serial.println("[NVS] init OK");
  }
}

void setup() {
  WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);

  Serial.begin(115200);
  delay(200);
  Serial.printf("\n\n");
  Serial.printf("========================================\n");
  Serial.printf("Mpix (FW %s)\n", FIRMWARE_VERSION);
  Serial.printf("========================================\n");
  Serial.println("[INFO] Brownout detector disabled");

  bleStatusLedInit();
  fwLogHeapStatus("boot");

  initNvs();
  fwLogHeapStatus("after NVS init");

  Serial.println("[BLE] initializing NimBLE...");
  NimBLEDevice::init(PRODUCT_NAME);
  NimBLEDevice::setDeviceName(PRODUCT_NAME);

  NimBLEDevice::setSecurityAuth(false, false, false);
  NimBLEDevice::deleteAllBonds();
  Serial.println("[BLE] security: open (no bond)");

  NimBLEDevice::setPower(ESP_PWR_LVL_P7);
  NimBLEDevice::setMTU(512);

  g_server = NimBLEDevice::createServer();
  if (!g_server) { Serial.println("[BLE] FATAL: no server"); while (1) delay(1000); }
  g_server->setCallbacks(&g_srvCb);

  NimBLEService* svc = g_server->createService(UUID_SVC);
  if (!svc)     { Serial.println("[BLE] FATAL: no service"); while (1) delay(1000); }

  g_txChar = svc->createCharacteristic(UUID_TX, NIMBLE_PROPERTY::NOTIFY);
  if (!g_txChar) { Serial.println("[BLE] FATAL: no TX char"); while (1) delay(1000); }

  NimBLECharacteristic* rx = svc->createCharacteristic(
      UUID_RX, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  if (!rx) { Serial.println("[BLE] FATAL: no RX char"); while (1) delay(1000); }
  rx->setCallbacks(&g_rxCb);
  svc->start();

  startMpixAdvertising();

  g_txQueue = xQueueCreate(32, sizeof(TxItem));
  if (!g_txQueue) { Serial.println("[BLE] FATAL: no TX queue"); while (1) delay(1000); }

  // RX command queue: up to 4 pending commands, each up to 2200 bytes.
  // Commands are posted here by onWrite() and consumed by drainOneRxCmd()
  // in loop() so NVS / LED work never blocks the NimBLE host task.
  g_rxCmdQueue = xQueueCreate(4, sizeof(RxCmdItem));
  if (!g_rxCmdQueue) { Serial.println("[BLE] FATAL: no RX queue"); while (1) delay(1000); }

  bleProtocolInit(g_txChar, bleNotify);
  fwLogHeapStatus("after init");

  Serial.println("[WDT] configuring watchdog...");
  esp_err_t wdtErr = esp_task_wdt_init(WDT_TIMEOUT_SEC, true);
  if (wdtErr != ESP_OK) {
    Serial.printf("[WDT] init failed (%d) - no watchdog\n", (int)wdtErr);
  } else {
    if (esp_task_wdt_add(NULL) == ESP_OK) {
      g_wdtEnabled = true;
      Serial.printf("[WDT] enabled (%ds timeout)\n", WDT_TIMEOUT_SEC);
    }
  }

  Serial.println("[BLE] ready");
  Serial.printf("========================================\n\n");
}

void loop() {
  if (g_wdtEnabled) esp_task_wdt_reset();
  drainOneRxCmd();   // process one BLE command per loop tick (NVS-safe)
  flushOneTx();
  stripDriverTick();
  scheduleEngineTick(millis());

  const uint32_t now = millis();
  if (fwTimeoutElapsed(g_lastHeapLogMs, now, HEAP_LOG_INTERVAL_MS)) {
    g_lastHeapLogMs = now;
    fwLogHeapStatus("periodic");
    if (fwIsHeapCritical()) {
      Serial.println("[WARN] Heap critically low — consider reducing scene complexity");
    }
  }
}
