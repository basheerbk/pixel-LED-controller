import { useEffect, useRef, useState } from 'react';
import { SignageClient } from '../ble/SignageClient';
import { MAX_INTERNAL_STRIP_LEDS, MAX_LEDS_PER_CONNECTOR, totalStripLeds } from '../config/ledLimits';
import { InstallPrompt } from './InstallPrompt';
import { MAX_CONNECTORS, StripMap } from '../types/stripMap';

interface Props {
  client: SignageClient;
  map: StripMap;
  mapVersion: number;
  onChange: (map: StripMap) => void;
  onSave: () => void;
  onLoad: () => Promise<void>;
  disabled?: boolean;
}

type LetterRow = {
  row: string;
  connectorId: string;
  letter: string;
  led_count: number;
  border_led_count: number;
};

const MAX_ROWS = MAX_CONNECTORS;

function buildMapFromEntries(
  base: StripMap,
  entries: Array<{ id: string; led_count: number; border_led_count: number }>,
): StripMap {
  const byId = new Map(entries.map((e) => [e.id, e]));
  return {
    ...base,
    connectors: base.connectors.map((c) => {
      const entry = byId.get(c.id);
      if (entry === undefined) {
        return { ...c, enabled: false, led_count: 0, border_led_count: 0 };
      }
      return {
        ...c,
        enabled: entry.led_count > 0 || entry.border_led_count > 0,
        led_count: entry.led_count,
        border_led_count: entry.border_led_count,
      };
    }),
  };
}

function rowsToEntries(rows: LetterRow[]): Array<{ id: string; led_count: number; border_led_count: number }> {
  return rows.map((r) => ({ id: r.connectorId, led_count: r.led_count, border_led_count: r.border_led_count }));
}

type LoadStatus = 'idle' | 'loading' | 'ok' | 'unconfigured' | 'error';

const TEST_PATTERNS = ['red', 'blue'] as const;

export function StripMapEditor({ client, map, mapVersion, onChange, onSave, onLoad, disabled }: Props) {
  const [rows, setRows] = useState<LetterRow[]>([]);
  const [genError, setGenError] = useState('');
  const [genWarning, setGenWarning] = useState('');
  const [loadStatus, setLoadStatus] = useState<LoadStatus>('idle');
  const [loadMsg, setLoadMsg] = useState('');
  const [testBusy, setTestBusy] = useState<string | null>(null);
  const [testError, setTestError] = useState('');

  const prevVersionRef = useRef(-1);
  useEffect(() => {
    if (mapVersion === 0 || mapVersion === prevVersionRef.current) return;
    prevVersionRef.current = mapVersion;
    setGenError('');
    setGenWarning('');

    const active = map.connectors
      .filter(
        (c) =>
          (c.enabled || c.border_led_count > 0) &&
          (c.led_count > 0 || c.border_led_count > 0) &&
          typeof c.label === 'string' &&
          c.label.length > 0,
      )
      .sort((a, b) => a.order - b.order);

    if (active.length > 0) {
      setRows(
        active.map((c, i) => ({
          row: `L${i + 1}`,
          connectorId: c.id,
          letter: c.label as string,
          led_count: c.led_count,
          border_led_count: c.border_led_count,
        })),
      );
      setLoadStatus('ok');
      setLoadMsg(`${active.length} connector${active.length !== 1 ? 's' : ''} loaded from device`);
    } else {
      setRows([]);
      setLoadStatus('unconfigured');
      setLoadMsg('Device has no saved configuration yet');
    }
  }, [mapVersion, map.connectors]);

  const applyRowsToMap = (nextRows: LetterRow[]) => {
    const entries = rowsToEntries(nextRows);
    const nextMap = buildMapFromEntries(map, entries);
    const byId = new Map(nextRows.map((r) => [r.connectorId, r.letter]));
    nextMap.connectors = nextMap.connectors.map((c) => ({
      ...c,
      label: byId.get(c.id) ?? null,
    }));
    onChange(nextMap);
  };

  const generateFromName = () => {
    setGenError('');
    setGenWarning('');
    const letters = (map.sign_name || '')
      .toUpperCase()
      .replace(/[^A-Z ]/g, '')
      .split('')
      .filter((ch) => ch !== ' ');

    if (letters.length === 0) {
      setRows([]);
      setGenError('Sign name is empty. Enter letters first.');
      return;
    }

    const ordered = [...map.connectors].sort((a, b) => a.order - b.order);
    const limit = Math.min(letters.length, ordered.length, MAX_ROWS);
    const generated: LetterRow[] = [];
    for (let i = 0; i < limit; i++) {
      const connector = ordered[i];
      generated.push({
        row: `L${i + 1}`,
        connectorId: connector.id,
        letter: letters[i],
        led_count: rows[i]?.led_count ?? 0,
        border_led_count: rows[i]?.border_led_count ?? 0,
      });
    }
    if (letters.length > limit) {
      setGenWarning(`Name has ${letters.length} letters; only first ${limit} mapped.`);
    }
    setRows(generated);
    applyRowsToMap(generated);
  };

  const updateRowLed = (index: number, led: number) => {
    const safe = Number.isFinite(led) ? Math.max(0, Math.min(MAX_LEDS_PER_CONNECTOR, led)) : 0;
    const next = rows.map((r, i) => (i === index ? { ...r, led_count: safe } : r));
    setRows(next);
    applyRowsToMap(next);
  };

  const updateRowBorderLed = (index: number, led: number) => {
    const safe = Number.isFinite(led) ? Math.max(0, Math.min(MAX_LEDS_PER_CONNECTOR, led)) : 0;
    const next = rows.map((r, i) => (i === index ? { ...r, border_led_count: safe } : r));
    setRows(next);
    applyRowsToMap(next);
  };

  const rowCountErrors = rows.filter((r) => r.led_count <= 0 && r.border_led_count <= 0).length;
  const totalLeds = totalStripLeds(
    rows.map((r) => ({ enabled: r.led_count > 0, led_count: r.led_count })),
  );
  const stripTooLong = totalLeds > MAX_INTERNAL_STRIP_LEDS;
  const saveBlocked = rows.length > 0 && (rowCountErrors === rows.length || stripTooLong);

  const runTest = async (connectorId: string, pattern: string) => {
    setTestError('');
    setTestBusy(`${connectorId}:${pattern}`);
    try {
      await client.sendJson({
        cmd: 'test.connector',
        data: { id: connectorId, pattern },
      });
    } catch (e) {
      setTestError((e as Error).message);
    } finally {
      setTestBusy(null);
    }
  };

  const handleLoad = async () => {
    setLoadStatus('loading');
    setLoadMsg('');
    try {
      await onLoad();
    } catch (e) {
      setLoadStatus('error');
      setLoadMsg((e as Error).message ?? 'Unknown error');
    }
  };

  return (
    <section className="card">
      <h2>Strip map</h2>

      <div className="map-load-row">
        <button
          type="button"
          className="btn btn--load"
          disabled={disabled || loadStatus === 'loading'}
          onClick={handleLoad}
        >
          {loadStatus === 'loading' ? (
            <span className="btn-spinner" aria-hidden="true" />
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"
              strokeLinejoin="round" aria-hidden="true">
              <polyline points="23 4 23 10 17 10"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          )}
          Load from device
        </button>

        {loadStatus !== 'idle' && loadStatus !== 'loading' && (
          <span className={`load-status load-status--${loadStatus}`}>
            {loadStatus === 'ok' && '? '}
            {loadStatus === 'unconfigured' && '? '}
            {loadStatus === 'error' && '? '}
            {loadMsg}
          </span>
        )}
      </div>

      <p className="hint">Configure per-letter internal and border LED counts, then save to device.</p>
      <label className="field">
        <span>Sign name</span>
        <input
          value={map.sign_name}
          disabled={disabled}
          onChange={(e) => onChange({ ...map, sign_name: e.target.value })}
        />
      </label>

      <div className="map-generate">
        <button type="button" className="btn btn--secondary" disabled={disabled} onClick={generateFromName}>
          Generate from sign name
        </button>
      </div>
      {genError && <div className="map-errors"><p>{genError}</p></div>}
      {genWarning && <div className="map-warnings"><p>{genWarning}</p></div>}

      {rows.length > 0 && (
        <div className="letter-rows">
          <div className="letter-row letter-row--header">
            <span />
            <span />
            <span className="letter-row__col-label">Internal LEDs</span>
            <span className="letter-row__col-label">Border LEDs</span>
            <span className="letter-row__col-label">Test</span>
          </div>
          {rows.map((r, i) => (
            <div key={r.row} className="letter-row">
              <span className="letter-row__tag">{r.row}</span>
              <span className="letter-row__char">{r.letter}</span>
              <input
                type="number"
                min={0}
                max={MAX_LEDS_PER_CONNECTOR}
                className="letter-row__led"
                value={r.led_count}
                disabled={disabled}
                onChange={(e) => updateRowLed(i, Number(e.target.value))}
              />
              <input
                type="number"
                min={0}
                max={MAX_LEDS_PER_CONNECTOR}
                className="letter-row__led"
                value={r.border_led_count}
                disabled={disabled}
                onChange={(e) => updateRowBorderLed(i, Number(e.target.value))}
              />
              <div className="letter-row__test">
                {TEST_PATTERNS.map((pat) => (
                  <button
                    key={pat}
                    type="button"
                    className={`btn btn--ghost btn--test btn--test-${pat}`}
                    disabled={disabled || (r.led_count <= 0 && r.border_led_count <= 0) || testBusy !== null}
                    title={`Test ${r.letter} ${pat}`}
                    onClick={() => runTest(r.connectorId, pat)}
                  >
                    {testBusy === `${r.connectorId}:${pat}` ? '�' : pat[0].toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {testError && <div className="map-errors"><p>{testError}</p></div>}
          {rowCountErrors > 0 && (
            <div className="map-warnings">
              <p>{rowCountErrors} row(s) have both internal and border counts at 0 — those connectors will be disabled.</p>
            </div>
          )}
          {stripTooLong && (
            <div className="map-errors">
              <p>
                Total internal strip length is {totalLeds} LEDs (max {MAX_INTERNAL_STRIP_LEDS}).
                Reduce per-letter internal counts before saving.
              </p>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="btn btn--primary"
        disabled={disabled || saveBlocked}
        onClick={onSave}
      >
        Save map to device
      </button>

      <InstallPrompt />
    </section>
  );
}
