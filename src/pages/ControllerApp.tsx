import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SignageClient } from '../ble/SignageClient';
import { DeviceInfo, deviceAuthRequired } from '../config/firmware';
import { MainPage } from './MainPage';
import { SettingsSheet } from '../components/SettingsSheet';
import { ConnectModal } from '../components/ConnectModal';
import { PinModal } from '../components/PinModal';
import { BrowserWarningModal } from '../components/BrowserWarningModal';
import { compactMapForSave, defaultStripMap, StripMap } from '../types/stripMap';
import { supportsMpixBrowser } from '../utils/browserSupport';

const client = new SignageClient();

function parseDeviceInfo(data: unknown): DeviceInfo | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.version !== 'string') return null;
  return {
    version: d.version,
    product: typeof d.product === 'string' ? d.product : 'Mpix',
    features: Array.isArray(d.features) ? d.features.filter((f): f is string => typeof f === 'string') : [],
    max_groups: typeof d.max_groups === 'number' ? d.max_groups : 26,
    max_scene_bytes: typeof d.max_scene_bytes === 'number' ? d.max_scene_bytes : undefined,
    max_schedule_slots: typeof d.max_schedule_slots === 'number' ? d.max_schedule_slots : undefined,
    auth_required: d.auth_required === true,
    pin_configured: d.pin_configured === true,
  };
}

export function ControllerApp() {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectHydrated, setConnectHydrated] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState('');
  const [map, setMap] = useState<StripMap>(defaultStripMap());
  const [mapVersion, setMapVersion] = useState(0);
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [browserWarnDismissed, setBrowserWarnDismissed] = useState(false);
  const hydratedRef = useRef(false);

  const showBrowserWarning = !supportsMpixBrowser() && !browserWarnDismissed;

  const authRequired = deviceAuthRequired(deviceInfo);
  const showPinModal = connected && authRequired && !authenticated;

  const log = useCallback((line: string) => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev.slice(-199), `[${time}] ${line}`]);
  }, []);

  const loadDeviceInfo = useCallback(async (): Promise<DeviceInfo | null> => {
    try {
      const res = await client.sendJson({ cmd: 'device.info' });
      const info = parseDeviceInfo(res.data);
      if (info) {
        setDeviceInfo(info);
        log(`← device ${info.product} fw ${info.version}`);
        return info;
      }
    } catch {
      // Older firmware without device.info — fall back to ping
    }
    try {
      const res = await client.sendJson({ cmd: 'ping' });
      if (typeof res.version === 'string') {
        const info: DeviceInfo = {
          version: res.version,
          product: 'Mpix',
          features: [],
          max_groups: 4,
        };
        setDeviceInfo(info);
        log(`← firmware ${res.version} (legacy ping)`);
        return info;
      }
    } catch (e) {
      log(`ERROR device info: ${(e as Error).message}`);
    }
    return null;
  }, [log]);

  const loadMap = useCallback(async () => {
    const defaults = defaultStripMap();
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await client.sendJson({ cmd: 'map.get' });
        if (!res.data || typeof res.data !== 'object') {
          throw new Error('map.get returned invalid payload');
        }
        const raw = res.data as Partial<StripMap>;
        const incomingConnectors = Array.isArray(raw.connectors) ? raw.connectors : [];
        const merged: StripMap = {
          version: typeof raw.version === 'number' ? raw.version : defaults.version,
          sign_name: typeof raw.sign_name === 'string' ? raw.sign_name : defaults.sign_name,
          connectors: defaults.connectors.map((base, i) => {
            const fromDevice = incomingConnectors[i];
            return {
              id: typeof fromDevice?.id === 'string' ? fromDevice.id : base.id,
              label: typeof fromDevice?.label === 'string' ? fromDevice.label : null,
              led_count: typeof fromDevice?.led_count === 'number' ? fromDevice.led_count : base.led_count,
              border_led_count: typeof fromDevice?.border_led_count === 'number' ? fromDevice.border_led_count : base.border_led_count,
              enabled: typeof fromDevice?.enabled === 'boolean' ? fromDevice.enabled : base.enabled,
              order: typeof fromDevice?.order === 'number' ? fromDevice.order : base.order,
            };
          }),
        };
        setMap(merged);
        setMapVersion((v) => v + 1);
        log('← map loaded from ESP32 NVS');
        return;
      } catch (e) {
        lastErr = e as Error;
        if (lastErr.message.includes('auth_required')) throw lastErr;
        if (attempt < 2) await delay(220 * (attempt + 1));
      }
    }
    log(`ERROR map.get: ${lastErr?.message ?? 'unknown error'}`);
    throw lastErr ?? new Error('map.get failed');
  }, [log]);

  const hydrateAfterAuth = useCallback(async () => {
    await delay(150);
    await loadMap();
    setConnectHydrated(true);
  }, [loadMap]);

  const saveMap = useCallback(async (mapToSave: StripMap) => {
    const compact = compactMapForSave(mapToSave);
    log(`→ map.set ${JSON.stringify({ cmd: 'map.set', data: compact }).length} bytes`);
    try {
      await client.sendJson({ cmd: 'map.set', data: compact });
      log('← map saved OK');
      await loadMap();
    } catch (e) {
      log(`ERROR map.set: ${(e as Error).message}`);
      throw e;
    }
  }, [log, loadMap]);

  const handlePinSubmit = useCallback(
    async (pin: string) => {
      setPinBusy(true);
      setPinError('');
      try {
        const res = await client.sendJson({ cmd: 'auth.login', data: { pin } });
        if (res.ok === false) {
          const err = typeof res.err === 'string' ? res.err : 'invalid_pin';
          if (err === 'locked_out') setPinError('Wait 30 seconds and try again.');
          else setPinError('Wrong PIN.');
          return;
        }
        setAuthenticated(true);
        log('← PIN accepted');
        await hydrateAfterAuth();
      } catch (e) {
        const msg = (e as Error).message;
        if (msg.includes('locked_out')) setPinError('Wait 30 seconds and try again.');
        else if (msg.includes('invalid_pin')) setPinError('Wrong PIN.');
        else setPinError(msg);
      } finally {
        setPinBusy(false);
      }
    },
    [hydrateAfterAuth, log],
  );

  const handleAuthLost = useCallback(() => {
    setAuthenticated(false);
    setConnectHydrated(false);
    hydratedRef.current = false;
    setPinError('');
  }, []);

  useEffect(() => {
    const unsub = client.onMessage((msg) => {
      if (msg.event) log(`← ${String(msg.event)}`);
      if (msg.ok === false && msg.err === 'auth_required') {
        handleAuthLost();
      }
    });
    client.onDisconnect = () => {
      setConnected(false);
      setConnectHydrated(false);
      setAuthenticated(false);
      setDeviceInfo(null);
      hydratedRef.current = false;
      setPinError('');
      log('← disconnected');
    };
    return unsub;
  }, [handleAuthLost, log]);

  useEffect(() => {
    if (!connected) {
      hydratedRef.current = false;
      setConnectHydrated(false);
      setAuthenticated(false);
      return;
    }
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    (async () => {
      try {
        const info = await loadDeviceInfo();
        if (deviceAuthRequired(info)) {
          setAuthenticated(false);
          setConnectHydrated(false);
          return;
        }
        setAuthenticated(true);
        await hydrateAfterAuth();
      } catch (e) {
        log(`ERROR auto-hydrate: ${(e as Error).message}`);
        setConnectHydrated(true);
      }
    })();
  }, [connected, hydrateAfterAuth, loadDeviceInfo, log]);

  const onConnect = async (name: string) => {
    setConnected(true);
    setConnectHydrated(false);
    setAuthenticated(false);
    setSettingsOpen(false);
    hydratedRef.current = false;
    setPinError('');
    log(`← connected ${name}`);
  };

  const onDisconnect = () => {
    hydratedRef.current = false;
    setConnectHydrated(false);
    setConnected(false);
    setAuthenticated(false);
    setDeviceInfo(null);
    setPinError('');
  };

  const changePin = useCallback(
    async (currentPin: string, newPin: string) => {
      const res = await client.sendJson({
        cmd: 'auth.set',
        data: { current_pin: currentPin, new_pin: newPin },
      });
      if (res.ok === false) {
        const err = typeof res.err === 'string' ? res.err : 'failed';
        if (err === 'invalid_pin') throw new Error('Current PIN or root password is incorrect.');
        if (err === 'bad_pin_format') throw new Error('New PIN must be 4–8 digits (not the root password).');
        if (err === 'locked_out') throw new Error('Too many attempts — wait 30 seconds.');
        throw new Error(err);
      }
      setAuthenticated(true);
      log('← PIN changed');
    },
    [log],
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__brand">
          <Link to="/" className="topbar__home-link" aria-label="Back to home">
            <span className="topbar__logo" aria-hidden="true">◇</span>
          </Link>
          <span className="topbar__name">Mpix</span>
        </div>
        <div className="topbar__actions">
          <button
            type="button"
            className="topbar__bt-btn"
            aria-label={connected ? 'Connected' : 'Not connected — open settings'}
            onClick={() => setSettingsOpen(true)}
          >
            <span className={`bt-dot ${connected ? 'bt-dot--on' : 'bt-dot--off'}`} />
            <span className="bt-label">{connected ? 'Connected' : 'Connect'}</span>
          </button>
          <button
            type="button"
            className="topbar__settings-btn"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3"/>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
          </button>
        </div>
      </header>

      {connected && authRequired && !authenticated && (
        <div className="banner banner--warn" role="status">
          Enter PIN to unlock.
        </div>
      )}

      <MainPage
        client={client}
        connected={connected}
        connectHydrated={connectHydrated}
        authenticated={authenticated}
        map={map}
        deviceInfo={deviceInfo}
      />

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        client={client}
        connected={connected}
        authenticated={authenticated}
        authRequired={authRequired}
        map={map}
        mapVersion={mapVersion}
        setMap={setMap}
        saveMap={saveMap}
        loadMap={loadMap}
        changePin={changePin}
        logs={logs}
        log={log}
        clearLogs={() => setLogs([])}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        onConnectingChange={setConnecting}
      />

      {connecting && <ConnectModal />}
      <PinModal open={showPinModal} busy={pinBusy} error={pinError} onSubmit={handlePinSubmit} />
      <BrowserWarningModal
        open={showBrowserWarning}
        onDismiss={() => setBrowserWarnDismissed(true)}
      />
    </div>
  );
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
