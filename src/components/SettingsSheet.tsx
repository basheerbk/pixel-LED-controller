import { useCallback, useState } from 'react';
import { SignageClient } from '../ble/SignageClient';
import { ConnectionPanel } from './ConnectionPanel';
import { StripMapEditor } from './StripMapEditor';
import { SaveModal, SavePhase } from './SaveModal';
import { LogPanel } from './LogPanel';
import { StripMap } from '../types/stripMap';

interface Props {
  open: boolean;
  onClose: () => void;
  client: SignageClient;
  connected: boolean;
  authenticated: boolean;
  authRequired: boolean;
  map: StripMap;
  mapVersion: number;
  setMap: (m: StripMap) => void;
  saveMap: (m: StripMap) => Promise<void>;
  loadMap: () => Promise<void>;
  changePin: (currentPin: string, newPin: string) => Promise<void>;
  logs: string[];
  log: (s: string) => void;
  clearLogs: () => void;
  onConnect: (name: string) => Promise<void>;
  onDisconnect: () => void;
  onConnectingChange?: (connecting: boolean) => void;
}

export function SettingsSheet({
  open, onClose,
  client, connected, authenticated, authRequired,
  map, mapVersion, setMap, saveMap, loadMap, changePin,
  logs, log: _log, clearLogs, onConnect, onDisconnect, onConnectingChange,
}: Props) {
  const [savePhase, setSavePhase] = useState<SavePhase | null>(null);
  const [saveError, setSaveError] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [logExpanded, setLogExpanded] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMsg, setPinMsg] = useState('');
  const [pinErr, setPinErr] = useState('');

  const canEditMap = connected && authenticated;
  const showPinForm = authRequired && connected && authenticated;

  const handleSave = useCallback(async () => {
    setSavePhase('saving');
    setSaveError('');
    try {
      await saveMap(map);
      setSavePhase('saved');
    } catch (e) {
      setSaveError((e as Error).message);
      setSavePhase('error');
    }
  }, [map, saveMap]);

  const handleChangePin = useCallback(async () => {
    setPinErr('');
    setPinMsg('');
    if (newPin.length < 4 || newPin.length > 8) {
      setPinErr('New PIN must be 4–8 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinErr('New PIN and confirmation do not match.');
      return;
    }
    setPinBusy(true);
    try {
      await changePin(currentPin, newPin);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setPinMsg('PIN updated on the sign.');
    } catch (e) {
      setPinErr((e as Error).message);
    } finally {
      setPinBusy(false);
    }
  }, [changePin, confirmPin, currentPin, newPin]);

  return (
    <>
      <div
        className={`sheet-backdrop ${open ? 'sheet-backdrop--visible' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        className={`sheet ${open ? 'sheet--open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
      >
        <div className="sheet__header">
          <div className="sheet__handle" aria-hidden="true" />
          <span className="sheet__title">Settings</span>
          <button type="button" className="sheet__close" aria-label="Close settings" onClick={onClose}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>

        <div className="sheet__body">
          <div className="sheet__section">
            <ConnectionPanel
              client={client}
              connected={connected}
              onConnect={onConnect}
              onDisconnect={onDisconnect}
              onConnectingChange={onConnectingChange}
            />
          </div>

          <div className="sheet__section">
            <StripMapEditor
              client={client}
              map={map}
              mapVersion={mapVersion}
              disabled={!canEditMap}
              onChange={setMap}
              onSave={handleSave}
              onLoad={loadMap}
            />
          </div>

          <div className="sheet__section">
            <button
              type="button"
              className="log-toggle"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
            >
              <span>Advanced (technician)</span>
              <svg
                width="16" height="16" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.5"
                strokeLinecap="round"
                style={{ transform: advancedOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
                aria-hidden="true"
              >
                <polyline points="6 9 12 15 18 9"/>
              </svg>
            </button>
            {advancedOpen && (
              <div className="advanced-panel">
                {showPinForm && (
                  <div className="pin-settings">
                    <h4 className="sheet__section-title">Change PIN</h4>
                    <label className="pin-settings__label">
                      Current PIN or root password
                      <input
                        className="pin-input"
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        value={currentPin}
                        disabled={pinBusy}
                        onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                      />
                    </label>
                    <label className="pin-settings__label">
                      New PIN
                      <input
                        className="pin-input"
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        value={newPin}
                        disabled={pinBusy}
                        onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                      />
                    </label>
                    <label className="pin-settings__label">
                      Confirm new PIN
                      <input
                        className="pin-input"
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        value={confirmPin}
                        disabled={pinBusy}
                        onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                      />
                    </label>
                    {pinErr && <p className="hint hint--error">{pinErr}</p>}
                    {pinMsg && <p className="hint hint--ok">{pinMsg}</p>}
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={pinBusy || newPin.length < 4}
                      onClick={handleChangePin}
                    >
                      {pinBusy ? 'Saving' : 'Update PIN'}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="log-toggle log-toggle--nested"
                  onClick={() => setLogExpanded((v) => !v)}
                  aria-expanded={logExpanded}
                >
                  <span>Debug log</span>
                  <svg
                    width="16" height="16" viewBox="0 0 24 24"
                    fill="none" stroke="currentColor" strokeWidth="2.5"
                    strokeLinecap="round"
                    style={{ transform: logExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
                    aria-hidden="true"
                  >
                    <polyline points="6 9 12 15 18 9"/>
                  </svg>
                </button>
                {logExpanded && <LogPanel lines={logs} onClear={clearLogs} />}
              </div>
            )}
          </div>
        </div>
      </div>

      {savePhase && (
        <SaveModal
          phase={savePhase}
          error={saveError}
          onClose={() => setSavePhase(null)}
          savedDetail="Map saved."
        />
      )}
    </>
  );
}
