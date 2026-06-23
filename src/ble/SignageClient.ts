const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const GATT_BUSY = /already in progress/i;
const GATT_DISCONNECTED = /disconnected|not found|invalid state/i;

export type JsonRecord = Record<string, unknown>;

type PendingRequest = {
  resolve: (msg: JsonRecord) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  cmd: string;
};

const DEFAULT_TIMEOUT = 15000;
const LONG_TIMEOUT = 40000;  // Increased to 40s for slow NVS operations

function timeoutForCmd(cmd: string): number {
  if (
    cmd === 'map.get' ||
    cmd === 'map.set' ||
    cmd === 'scene.get' ||
    cmd === 'scene.save' ||
    cmd === 'schedule.set' ||
    cmd === 'scene.slot.save' ||
    cmd === 'scene.slots.list' ||  // Multiple NVS reads
    cmd === 'scene.group.save'   // NVS write
  ) return LONG_TIMEOUT;
  return DEFAULT_TIMEOUT;
}

// Accumulator for chunked map.get responses.
// Firmware sends up to ceil(N/4) notifications; we reassemble here before
// resolving the pending sendJson Promise so callers see one atomic response.
type MapChunkState = {
  id: number;
  totalChunks: number;
  version: number;
  sign_name: string;
  connectors: unknown[];
};

type SceneChunkState = {
  id: number;
  totalChunks: number;
  mode: string;
  groups: unknown[];
};

type SceneRawChunkState = {
  id: number;
  totalChunks: number;
  parts: string[];
};

type SlotRawChunkState = {
  id: number;
  slot: number;
  totalChunks: number;
  parts: string[];
};

export class SignageClient {
  device: BluetoothDevice | null = null;
  private server: BluetoothRemoteGATTServer | null = null;
  private rxChar: BluetoothRemoteGATTCharacteristic | null = null;
  private txChar: BluetoothRemoteGATTCharacteristic | null = null;
  private writeQueue = Promise.resolve();
  private cmdQueue = Promise.resolve();
  private pendingWrites = 0;
  private reqSeq = 0;
  private pending = new Map<number, PendingRequest>();
  private rxLineBuf = '';
  private msgHandlers: Array<(msg: JsonRecord) => void> = [];
  private mapChunk: MapChunkState | null = null;
  private sceneChunk: SceneChunkState | null = null;
  private sceneRawChunk: SceneRawChunkState | null = null;
  private slotRawChunk: SlotRawChunkState | null = null;

  onBusyChange: ((busy: boolean) => void) | null = null;
  onDisconnect: (() => void) | null = null;

  get isConnected() {
    return Boolean(this.device?.gatt?.connected && this.rxChar && this.txChar);
  }

  get isBusy() {
    return this.pendingWrites > 0 || this.pending.size > 0;
  }

  get deviceName() {
    const name = this.device?.name?.trim();
    if (name) return name;
    const id = this.device?.id;
    if (id) return `Mpix (${id})`;
    return 'Mpix';
  }

  onMessage(handler: (msg: JsonRecord) => void) {
    this.msgHandlers.push(handler);
    return () => {
      this.msgHandlers = this.msgHandlers.filter((h) => h !== handler);
    };
  }

  async connect(namePrefix = 'Mpix', acceptAll = false): Promise<string> {
    if (!navigator.bluetooth) {
      throw new Error('Web Bluetooth is not available. Use Chrome or Edge on desktop.');
    }

    await this.disconnect();

    const filters: BluetoothLEScanFilter[] = acceptAll
      ? [{ services: [NUS_SERVICE] }]
      : [{ services: [NUS_SERVICE], namePrefix }, { namePrefix }];

    try {
      this.device = await navigator.bluetooth.requestDevice({
        filters,
        optionalServices: [NUS_SERVICE],
      });
    } catch (err) {
      const msg = (err as Error)?.message ?? '';
      if (msg.includes('User cancelled')) {
        throw new Error('Device selection cancelled');
      }
      throw new Error('No Mpix devices found — check ESP32 is powered on and advertising');
    }

    if (!this.device) {
      throw new Error('No device selected');
    }

    const deviceName = this.device.name || this.device.id || 'Mpix';
    console.log(`[BLE] Selected device: ${deviceName}`);

    this.device.addEventListener('gattserverdisconnected', this.handleDisconnect);

    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.connectGattSession();
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        console.error(`[BLE] Connection attempt ${attempt + 1}/3 failed:`, lastErr.message);
        await this.resetGattSession();
        if (attempt < 2) await delay(400 * (attempt + 1));
      }
    }
    
    // Connection failed after all retries - clean up and throw descriptive error
    const deviceInfo = deviceName ? ` (${deviceName})` : '';
    await this.disconnect();
    
    // Enhance error message with troubleshooting guidance
    const errMsg = lastErr?.message ?? 'Unknown error';
    if (errMsg.includes('GATT Server is disconnected') || errMsg.includes('GATT operation')) {
      throw new Error(
        `Cannot connect to device${deviceInfo}. Try:\n` +
        '1. Power cycle ESP32 (unplug & replug)\n' +
        '2. Forget device in Windows Bluetooth settings\n' +
        '3. Clear browser cache: chrome://bluetooth-internals → Forget all devices\n' +
        '4. Restart Chrome browser'
      );
    }
    if (errMsg.includes('ping')) {
      throw new Error(
        `Device${deviceInfo} connected but not responding. Check:\n` +
        '1. Firmware is running (serial monitor shows "Mpix...")\n' +
        '2. ESP32 not crashed (reboot if needed)\n' +
        '3. Try disconnecting and reconnecting'
      );
    }
    throw new Error(`Bluetooth connection to device${deviceInfo} failed: ${errMsg}`);
  }

  private async connectGattSession(): Promise<string> {
    if (!this.device) throw new Error('No device selected — try Connect again');
    if (!this.device.gatt) {
      throw new Error(
        'No GATT server on device — forget Mpix in Windows Bluetooth and chrome://bluetooth-internals, then retry',
      );
    }

    this.server = await this.connectGattWithRetry();
    await delay(400);

    const svc = await this.gattStep(() => this.server!.getPrimaryService(NUS_SERVICE));
    this.rxChar = await this.gattStep(() => svc.getCharacteristic(NUS_RX));
    this.txChar = await this.gattStep(() => svc.getCharacteristic(NUS_TX));
    await this.gattStep(() => this.txChar!.startNotifications());
    this.txChar.addEventListener('characteristicvaluechanged', this.onNotify);

    await delay(600);
    await this.sendJson({ cmd: 'ping' }, { timeout: 10000 });

    return this.deviceName;
  }

  private async connectGattWithRetry(): Promise<BluetoothRemoteGATTServer> {
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!this.device?.gatt) {
        throw new Error('No GATT server on device');
      }
      try {
        if (!this.device.gatt.connected) {
          console.log(`[BLE] Attempting GATT connect (${attempt + 1}/4)...`);
          const server = await this.device.gatt.connect();
          console.log(`[BLE] GATT connected successfully`);
          await delay(300 + attempt * 150);
          return server;
        }
        return this.device.gatt;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        const msg = lastErr.message;
        console.error(`[BLE] GATT connect attempt ${attempt + 1}/4 failed: ${msg}`);
        const gone = GATT_DISCONNECTED.test(msg);
        if (!gone && attempt === 3) throw lastErr;
        await delay(250 * (attempt + 1));
      }
    }
    throw lastErr ?? new Error('GATT connect failed');
  }

  private async resetGattSession() {
    if (this.txChar) {
      try {
        this.txChar.removeEventListener('characteristicvaluechanged', this.onNotify);
        await this.txChar.stopNotifications();
      } catch {
        /* ok */
      }
    }
    this.server = null;
    this.rxChar = null;
    this.txChar = null;
    this.rxLineBuf = '';
    if (this.device?.gatt?.connected) {
      try {
        this.device.gatt.disconnect();
      } catch {
        /* ok */
      }
    }
  }

  /** Run one GATT step with a short retry if the link drops during setup. */
  private async gattStep<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!this.device?.gatt?.connected) {
        throw new Error('GATT Server is disconnected. (Re)connect first with device.gatt.connect');
      }
      try {
        return await fn();
      } catch (err) {
        const msg = (err as Error)?.message ?? '';
        const gone = GATT_DISCONNECTED.test(msg);
        if (!gone || attempt === 2) throw err;
        await delay(120 * (attempt + 1));
      }
    }
    throw new Error('GATT setup failed');
  }

  private onNotify = (e: Event) => {
    const ch = e.target as BluetoothRemoteGATTCharacteristic;
    if (!ch.value) return;
    this.rxLineBuf += new TextDecoder().decode(ch.value);
    const lines = this.rxLineBuf.split('\n');
    this.rxLineBuf = lines.pop() ?? '';

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as JsonRecord;
        this.dispatchMessage(msg);
      } catch {
        this.msgHandlers.forEach((h) => h({ ok: false, err: 'non-json', raw: line }));
      }
    }
  };

  // ── map.get chunked reassembly ──────────────────────────────────────────
  //
  // Firmware sends up to ceil(N / 4) notifications per map.get.
  // Each carries:  { cmd:"map.get", chunk:<k>, chunks:<N>, connectors:[...4...],
  //                  [version, sign_name on chunk 0] }
  //
  // We accumulate until chunk k === chunks-1, then synthesise a single
  // { ok, cmd, id, data:{version,sign_name,connectors} } and resolve the waiter.
  //
  // Edge-cases handled:
  //   • chunk 0 always resets the accumulator (handles retries / stale state)
  //   • unknown later chunks (missing chunk 0) are silently dropped — timeout fires
  //   • chunks === 1 → resolved immediately on the first (only) notification
  //   • mapChunk cleared on disconnect so no stale state bleeds into next session
  //
  private handleSceneChunk(msg: JsonRecord) {
    const chunkIdx = msg.chunk as number;
    const totalChunks = msg.chunks as number;
    const msgId = typeof msg.id === 'number' ? msg.id : 0;

    // Raw JSON fragments (large effect/solid scenes).
    if (typeof msg.part === 'string') {
      if (chunkIdx === 0) {
        this.sceneRawChunk = {
          id: msgId,
          totalChunks,
          parts: [msg.part],
        };
      } else {
        if (!this.sceneRawChunk) {
          console.warn(`[BLE] scene.get raw chunk ${chunkIdx}/${totalChunks} arrived without chunk 0 — dropped`);
          return;
        }
        this.sceneRawChunk.parts.push(msg.part);
      }

      if (this.sceneRawChunk && chunkIdx === totalChunks - 1) {
        const json = this.sceneRawChunk.parts.join('');
        this.sceneRawChunk = null;
        try {
          const data = JSON.parse(json) as unknown;
          const assembled: JsonRecord = {
            ok: true,
            cmd: 'scene.get',
            id: msgId,
            data,
          };
          this.resolveByIdOrCmd(assembled);
        } catch (e) {
          console.error('[BLE] scene.get raw reassembly failed:', e);
        }
      }
      return;
    }

    if (chunkIdx === 0) {
      this.sceneChunk = {
        id: msgId,
        totalChunks,
        mode: typeof msg.mode === 'string' ? msg.mode : 'grouped',
        groups: Array.isArray(msg.groups) ? [...(msg.groups as unknown[])] : [],
      };
    } else {
      if (!this.sceneChunk) {
        console.warn(`[BLE] scene.get chunk ${chunkIdx}/${totalChunks} arrived without chunk 0 — dropped`);
        return;
      }
      if (Array.isArray(msg.groups)) {
        this.sceneChunk.groups.push(...(msg.groups as unknown[]));
      }
    }

    if (this.sceneChunk && chunkIdx === totalChunks - 1) {
      const assembled: JsonRecord = {
        ok: true,
        cmd: 'scene.get',
        id: this.sceneChunk.id,
        data: {
          mode: this.sceneChunk.mode,
          groups: this.sceneChunk.groups,
        },
      };
      this.sceneChunk = null;
      this.resolveByIdOrCmd(assembled);
    }
  }

  private handleMapChunk(msg: JsonRecord) {
    const chunkIdx   = msg.chunk  as number;
    const totalChunks = msg.chunks as number;
    const msgId       = typeof msg.id === 'number' ? msg.id : 0;

    if (chunkIdx === 0) {
      // Always reset on the first chunk (safe for retries).
      this.mapChunk = {
        id: msgId,
        totalChunks,
        version:   typeof msg.version   === 'number' ? msg.version   : 1,
        sign_name: typeof msg.sign_name === 'string' ? msg.sign_name : '',
        connectors: Array.isArray(msg.connectors) ? [...(msg.connectors as unknown[])] : [],
      };
    } else {
      if (!this.mapChunk) {
        // Received a mid-stream chunk with no prior chunk-0 — drop it; timeout will fire.
        console.warn(`[BLE] map.get chunk ${chunkIdx}/${totalChunks} arrived without chunk 0 — dropped`);
        return;
      }
      // Append connectors from this chunk.
      if (Array.isArray(msg.connectors)) {
        this.mapChunk.connectors.push(...(msg.connectors as unknown[]));
      }
    }

    // When the last chunk arrives, assemble the full response and deliver.
    if (this.mapChunk && chunkIdx === totalChunks - 1) {
      const assembled: JsonRecord = {
        ok:  true,
        cmd: 'map.get',
        id:  this.mapChunk.id,
        data: {
          version:    this.mapChunk.version,
          sign_name:  this.mapChunk.sign_name,
          connectors: this.mapChunk.connectors,
        },
      };
      this.mapChunk = null;
      this.resolveByIdOrCmd(assembled);
    }
  }

  private handleSlotChunk(msg: JsonRecord) {
    const chunkIdx = msg.chunk as number;
    const totalChunks = msg.chunks as number;
    const msgId = typeof msg.id === 'number' ? msg.id : 0;
    const slot = typeof msg.slot === 'number' ? msg.slot : 0;

    if (typeof msg.part !== 'string') return;

    if (chunkIdx === 0) {
      this.slotRawChunk = {
        id: msgId,
        slot,
        totalChunks,
        parts: [msg.part],
      };
    } else {
      if (!this.slotRawChunk) return;
      this.slotRawChunk.parts.push(msg.part);
    }

    if (this.slotRawChunk && chunkIdx === totalChunks - 1) {
      const json = this.slotRawChunk.parts.join('');
      const slotNum = this.slotRawChunk.slot;
      this.slotRawChunk = null;
      try {
        const payload = JSON.parse(json) as unknown;
        const assembled: JsonRecord = {
          ok: true,
          cmd: 'scene.slot.get',
          id: msgId,
          data: { slot: slotNum, empty: false, payload },
        };
        this.resolveByIdOrCmd(assembled);
      } catch (e) {
        console.error('[BLE] scene.slot.get raw reassembly failed:', e);
      }
    }
  }

  // Deliver a fully-formed message to the matching pending waiter.
  private resolveByIdOrCmd(msg: JsonRecord) {
    const id = typeof msg.id === 'number' ? msg.id : undefined;
    if (id !== undefined && this.pending.has(id)) {
      const p = this.pending.get(id)!;
      clearTimeout(p.timer);
      this.pending.delete(id);
      if (msg.ok === false) p.reject(new Error(String(msg.err ?? `${p.cmd} failed`)));
      else p.resolve(msg);
      this.syncBusy();
      return;
    }

    if (msg.event === 'connected') return;

    const cmd = typeof msg.cmd === 'string' ? msg.cmd : undefined;
    if (cmd) {
      for (const [pid, p] of this.pending) {
        if (p.cmd === cmd) {
          clearTimeout(p.timer);
          this.pending.delete(pid);
          if (msg.ok === false) p.reject(new Error(String(msg.err ?? `${cmd} failed`)));
          else p.resolve(msg);
          this.syncBusy();
          return;
        }
      }
    }
  }

  private dispatchMessage(msg: JsonRecord) {
    // Intercept map.get chunks before broadcasting to msgHandlers.
    // Intermediate chunks are internal plumbing — callers see one resolved response.
    if (msg.cmd === 'map.get' && typeof msg.chunks === 'number') {
      this.handleMapChunk(msg);
      return;
    }
    if (msg.cmd === 'scene.get' && typeof msg.chunks === 'number') {
      this.handleSceneChunk(msg);
      return;
    }
    if (msg.cmd === 'scene.slot.get' && typeof msg.chunks === 'number') {
      this.handleSlotChunk(msg);
      return;
    }

    this.msgHandlers.forEach((h) => h(msg));
    this.resolveByIdOrCmd(msg);
  }

  private syncBusy() {
    if (this.pendingWrites === 0 && this.pending.size === 0) {
      this.onBusyChange?.(false);
    }
  }

  async sendJson(payload: JsonRecord, opts?: { timeout?: number }): Promise<JsonRecord> {
    if (!this.isConnected) {
      throw new Error('Not connected to device');
    }

    const cmd = String(payload.cmd ?? '');
    if (!cmd) throw new Error('Missing cmd in payload');

    // Pre-flight validation: ensure GATT is truly connected before attempting.
    // This catches stale connections that haven't triggered onDisconnect yet.
    if (!this.device?.gatt?.connected) {
      this.handleDisconnect();  // Force cleanup
      throw new Error('Device disconnected — reconnect first');
    }

    const id = ++this.reqSeq;
    const timeout = opts?.timeout ?? timeoutForCmd(cmd);
    const body = { ...payload, id };
    const line = JSON.stringify(body);

    if (line.length > 480) {
      console.warn(`[BLE] sendJson "${cmd}": payload ${line.length} bytes will be chunked (480-byte chunks)`);
    } else {
      console.debug(`[BLE] sendJson "${cmd}": ${line.length} bytes`);
    }

    return this.enqueueCmd(async () => {
      return new Promise<JsonRecord>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pending.delete(id)) {
            this.syncBusy();
            const isConnected = this.device?.gatt?.connected ?? false;
            const reason = isConnected
              ? `${cmd} timed out after ${timeout / 1000}s — try reconnecting`
              : `${cmd} timed out — device disconnected`;
            reject(new Error(reason));
          }
        }, timeout);

        this.pending.set(id, { resolve, reject, timer, cmd });
        this.onBusyChange?.(true);

        this.sendRaw(line, { preferResponse: true }).catch((err) => {
          if (this.pending.delete(id)) {
            clearTimeout(timer);
            reject(this.wrapBleError(err, cmd));
          }
        });
      });
    });
  }

  /** Fire-and-forget command (no response wait). */
  async sendJsonFireAndForget(payload: JsonRecord): Promise<void> {
    if (!this.isConnected) throw new Error('Not connected');
    await this.sendRaw(JSON.stringify({ ...payload, id: ++this.reqSeq }), { preferResponse: false });
  }

  private enqueueCmd<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.cmdQueue.then(fn);
    this.cmdQueue = run.then(() => undefined).catch(() => undefined);
    return run;
  }

  async sendRaw(line: string, opts?: { preferResponse?: boolean }) {
    if (!this.rxChar) throw new Error('Not connected');
    
    // Additional disconnect guard: catch stale connections before attempting write.
    if (!this.device?.gatt?.connected) {
      this.handleDisconnect();
      throw new Error('GATT disconnected');
    }

    const fullLine = line.endsWith('\n') ? line : `${line}\n`;
    const encoded = new TextEncoder().encode(fullLine);

    // The Web Bluetooth API hard-limits every writeValue / writeValueWithoutResponse
    // call to 512 bytes. Split large payloads into chunks so the firmware
    // accumulator can reassemble them before processing the complete JSON line.
    // Use 480-byte chunks to stay safely under the 512 BLE ATT limit with overhead.
    const CHUNK_SIZE = 480;
    const preferResponse = opts?.preferResponse ?? false;

    this.pendingWrites += 1;
    this.onBusyChange?.(true);

    const job = this.writeQueue.then(async () => {
      if (encoded.length <= CHUNK_SIZE) {
        // Common case — single write, unchanged behaviour.
        await this.writePayload(encoded, preferResponse);
      } else {
        // Large payload: send N-1 chunks without GATT-level response (faster),
        // then the final chunk with the configured preference so the transport
        // signals completion cleanly.
        const total = Math.ceil(encoded.length / CHUNK_SIZE);
        for (let i = 0; i < total; i++) {
          // Check connection health before each chunk.
          if (!this.device?.gatt?.connected) {
            throw new Error('Device disconnected mid-write');
          }
          const chunk = encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
          const isLast = i === total - 1;
          await this.writePayload(chunk, isLast ? preferResponse : false);
        }
      }
    });
    this.writeQueue = job.catch(() => {});

    try {
      await job;
    } finally {
      this.pendingWrites -= 1;
      this.syncBusy();
    }
  }

  private async writePayload(payload: BufferSource, preferResponse: boolean) {
    const props = this.rxChar!.properties;
    const canWrite = props.write;
    const canWriteNr = props.writeWithoutResponse;

    const writeFn =
      preferResponse && canWrite
        ? (d: BufferSource) => this.rxChar!.writeValue(d)
        : canWriteNr
          ? (d: BufferSource) => this.rxChar!.writeValueWithoutResponse(d)
          : (d: BufferSource) => this.rxChar!.writeValue(d);

    for (let attempt = 0; attempt < 8; attempt++) {
      if (!this.device?.gatt?.connected) {
        throw new Error('Device disconnected during write');
      }
      try {
        await writeFn(payload);
        return;
      } catch (err) {
        const msg = (err as Error)?.message ?? '';
        const busy = GATT_BUSY.test(msg);
        const gone = GATT_DISCONNECTED.test(msg);
        if (gone) throw err;
        if (!busy || attempt === 7) throw err;
        await delay(50 * (attempt + 1));
      }
    }
  }

  private wrapBleError(err: unknown, cmd: string): Error {
    const msg = (err as Error)?.message ?? String(err);
    if (GATT_DISCONNECTED.test(msg)) return new Error('Bluetooth disconnected');
    if (GATT_BUSY.test(msg)) return new Error(`Bluetooth busy during ${cmd} — retry`);
    return err instanceof Error ? err : new Error(msg);
  }

  private rejectAllPending(reason: string) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
    this.onBusyChange?.(false);
  }

  async disconnect() {
    this.rejectAllPending('Disconnected');

    if (this.txChar) {
      try {
        this.txChar.removeEventListener('characteristicvaluechanged', this.onNotify);
        await this.txChar.stopNotifications();
      } catch {
        /* ok */
      }
    }

    if (this.device?.gatt?.connected) {
      try {
        this.device.gatt.disconnect();
      } catch {
        /* ok */
      }
    }

    this.reset();
  }

  private handleDisconnect = () => {
    this.rejectAllPending('Device disconnected');
    this.reset();
    this.onDisconnect?.();
  };

  private reset() {
    if (this.device) {
      this.device.removeEventListener('gattserverdisconnected', this.handleDisconnect);
    }
    if (this.txChar) {
      this.txChar.removeEventListener('characteristicvaluechanged', this.onNotify);
    }
    this.device = null;
    this.server = null;
    this.rxChar = null;
    this.txChar = null;
    this.rxLineBuf = '';
    this.mapChunk = null;
    this.sceneChunk = null;
    this.sceneRawChunk = null;
    this.slotRawChunk = null;
    this.writeQueue = Promise.resolve();
    this.cmdQueue = Promise.resolve();
    this.pendingWrites = 0;
    this.onBusyChange?.(false);
  }
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
