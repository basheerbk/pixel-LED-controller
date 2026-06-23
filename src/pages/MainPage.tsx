import { useCallback, useEffect, useRef, useState } from 'react';
import { SignageClient } from '../ble/SignageClient';
import {
  DeviceInfo,
  EXPECTED_FW_VERSION,
  isFirmwareCompatible,
  maxSceneJsonBytes,
  supportsBorderEffects,
  supportsLetterChase,
  supportsLetterWave,
  supportsPlaylistSchedule,
  supportsRunningEffects,
} from '../config/firmware';
import { BrightnessBar } from '../components/BrightnessBar';
import { SignEffectPanel } from '../components/SignEffectPanel';
import { SchedulePanel } from '../components/SchedulePanel';
import { SaveModal, SavePhase } from '../components/SaveModal';
import { DEFAULT_TIMING, TimingControls, TimingSettings } from '../components/TimingControls';
import { enabledConnectors, StripMap } from '../types/stripMap';
import {
  migrateScenePayload,
  parseScenePayload,
  ScenePayload,
  sceneLabel,
  scenesEqual,
} from '../types/scene';
import { mergeTimingIntoEffect, timingFromEffect } from '../utils/timing';
import { effectRunPayload } from '../utils/effectRun';
import { DEFAULT_SCHEDULE, ScheduleState, SlotMeta, nextFreeSlot } from '../types/schedule';
import { fetchSchedule, fetchSlotMeta, saveSchedule, saveSceneSlot } from '../utils/scheduleBle';

type PageTab = 'effect' | 'schedule';

interface Props {
  client: SignageClient;
  connected: boolean;
  connectHydrated: boolean;
  authenticated: boolean;
  map: StripMap;
  deviceInfo: DeviceInfo | null;
}

const TIMING_DEBOUNCE_MS = 300;
const TIMING_LIVE_ARM_MS = 600;
const EFFECT_APPLY_DEBOUNCE_MS = 250;
const LETTER_CHASE_APPLY_DEBOUNCE_MS = 400;

export function MainPage({ client, connected, connectHydrated, authenticated, map, deviceInfo }: Props) {
  const segs = enabledConnectors(map);
  const signLabel = segs.map((s) => s.label || s.id).join('') || map.sign_name;

  const [lastScene, setLastScene] = useState<ScenePayload | null>(null);
  const [savedScene, setSavedScene] = useState<ScenePayload | null>(null);
  const [savePhase, setSavePhase] = useState<SavePhase | null>(null);
  const [saveError, setSaveError] = useState('');
  const [applyBusy, setApplyBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [timingBusy, setTimingBusy] = useState(false);
  const [timing, setTiming] = useState<TimingSettings>(DEFAULT_TIMING);
  const [hydrateStatus, setHydrateStatus] = useState<'idle' | 'loading' | 'ok' | 'empty'>('idle');
  const sceneHydratedRef = useRef(false);
  const timingLiveArmedRef = useRef(false);
  const timingDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const effectApplyDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timingPushGenRef = useRef(0);

  const fwOk = isFirmwareCompatible(deviceInfo);
  const supportsRunning = supportsRunningEffects(deviceInfo);
  const supportsLiveTiming = fwOk && (deviceInfo?.features?.includes('live_timing') ?? false);
  const supportsLetterChaseFw = supportsLetterChase(deviceInfo);
  const supportsLetterWaveFw = supportsLetterWave(deviceInfo);
  const hasBorder = fwOk && (deviceInfo?.features?.includes('border_sequence') ?? false);
  const supportsBorderFx = supportsBorderEffects(deviceInfo);
  const supportsSchedule = supportsPlaylistSchedule(deviceInfo);
  const isDirty = !scenesEqual(lastScene, savedScene);
  const canControl = connected && authenticated;

  const [pageTab, setPageTab] = useState<PageTab>('effect');
  const [schedule, setSchedule] = useState<ScheduleState>({
    ...DEFAULT_SCHEDULE,
    current_index: -1,
    remaining_ms: 0,
    paused: false,
    active: false,
  });
  const [slots, setSlots] = useState<SlotMeta[]>([]);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const scheduleHydratedRef = useRef(false);

  const activePresetId =
    lastScene?.mode === 'effect' || lastScene?.mode === 'solid'
      ? (lastScene.presetId ?? null)
      : lastScene?.mode === 'none'
        ? 'off'
        : null;

  const sceneByteLimit = maxSceneJsonBytes(deviceInfo);
  const [legacyGrouped, setLegacyGrouped] = useState(false);

  useEffect(() => {
    if (!connected || !connectHydrated) {
      if (!connected) scheduleHydratedRef.current = false;
      return;
    }
    if (!supportsSchedule || scheduleHydratedRef.current) return;
    scheduleHydratedRef.current = true;
    (async () => {
      try {
        const [s, sl] = await Promise.all([fetchSchedule(client), fetchSlotMeta(client)]);
        setSchedule(s);
        setSlots(sl);
      } catch (e) {
        setScheduleError((e as Error).message);
      }
    })();
  }, [client, connected, connectHydrated, supportsSchedule]);

  const refreshSchedule = useCallback(async () => {
    const s = await fetchSchedule(client);
    setSchedule(s);
  }, [client]);

  const handleSavePlaylist = useCallback(async () => {
    setScheduleError('');
    for (const item of schedule.items) {
      const meta = slots.find((s) => s.slot === item.slot);
      if (!meta || meta.empty) {
        setScheduleError(`Step ${item.slot + 1} has no saved effect. Add current effect first.`);
        throw new Error(`Slot ${item.slot + 1} is empty.`);
      }
    }
    setScheduleBusy(true);
    try {
      await saveSchedule(client, {
        enabled: true,
        loop: true,
        pause_while_connected: true,
        items: schedule.items,
      });
      await refreshSchedule();
    } catch (e) {
      setScheduleError((e as Error).message);
      throw e;
    } finally {
      setScheduleBusy(false);
    }
  }, [client, refreshSchedule, schedule, slots]);

  const handleAddToPlaylist = useCallback(async () => {
    if (!lastScene || lastScene.mode === 'grouped') {
      throw new Error('Pick an effect first.');
    }
    const free = nextFreeSlot(schedule.items);
    if (free === null) throw new Error('All playlist slots are full (max 4).');
    const savePayload =
      lastScene.mode === 'effect' ? mergeTimingIntoEffect(lastScene, timing) : lastScene;
    const label = sceneLabel(savePayload);
    await saveSceneSlot(client, free, savePayload, label);
    const updatedMeta = await fetchSlotMeta(client);
    setSlots(updatedMeta);
    setSchedule((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { slot: free, duration_ms: 1 * 60 * 1000, label },  // Default: 1 minute
      ],
    }));
  }, [client, lastScene, timing, schedule.items]);

  const applySceneToFirmware = useCallback(
    async (scene: ScenePayload) => {
      if (scene.mode === 'grouped') {
        throw new Error('Legacy scene. Pick a new effect and save.');
      }
      if (scene.mode === 'effect') {
        await client.sendJson({ cmd: 'effect.run', data: effectRunPayload(scene, timing) });
        return;
      }
      if (scene.mode === 'solid') {
        await client.sendJson({ cmd: 'effect.run', data: { type: 'none' } });
        await client.sendJson({
          cmd: 'scene.preview',
          data: {
            segments: scene.segments.map(({ connector, color }) => ({
              connector,
              effect: 'solid',
              color,
            })),
          },
        });
        return;
      }
      await client.sendJson({ cmd: 'effect.run', data: { type: 'none' } });
    },
    [client, timing],
  );

  const pushLiveTiming = useCallback(
    async (nextTiming: TimingSettings, gen: number) => {
      if (!connected || applyBusy || !lastScene || lastScene.mode !== 'effect') return;
      if (!supportsLiveTiming) return;
      if (gen !== timingPushGenRef.current) return;

      setTimingBusy(true);
      try {
        const isBreathe =
          lastScene.effect.type === 'wave' && Number(lastScene.effect.width ?? 0) === 0;
        if (isBreathe) {
          await client.sendJson({
            cmd: 'effect.run',
            data: { ...lastScene.effect, speed: nextTiming.breatheSpeed },
          });
        } else if (hasBorder) {
          await client.sendJson({
            cmd: 'scene.timing.update',
            data: {
              border: true,
              frame_ms: nextTiming.borderFrameMs,
              hold_ms: nextTiming.borderHoldMs,
              internal_ms: nextTiming.borderInternalMs,
              loop_hold_ms: nextTiming.loopHoldMs,
              breathe_speed: nextTiming.breatheSpeed,
            },
          });
        }
      } finally {
        if (gen === timingPushGenRef.current) setTimingBusy(false);
      }
    },
    [client, connected, applyBusy, lastScene, supportsLiveTiming, hasBorder],
  );

  const handleTimingChange = useCallback(
    (nextTiming: TimingSettings) => {
      setTiming(nextTiming);
      if (!lastScene || lastScene.mode !== 'effect') return;

      const timed = mergeTimingIntoEffect(lastScene, nextTiming);
      setLastScene(timed);

      if (!timingLiveArmedRef.current || !connected || applyBusy) return;

      const gen = ++timingPushGenRef.current;
      if (timingDebounceRef.current) clearTimeout(timingDebounceRef.current);
      timingDebounceRef.current = setTimeout(() => {
        pushLiveTiming(nextTiming, gen);
      }, TIMING_DEBOUNCE_MS);
    },
    [lastScene, connected, applyBusy, pushLiveTiming],
  );

  const loadSceneFromDevice = useCallback(async () => {
    setHydrateStatus('loading');
    try {
      const res = await client.sendJson({ cmd: 'scene.get' });
      const parsed = migrateScenePayload(parseScenePayload(res.data));
      if (!parsed || parsed.mode === 'none') {
        setLastScene(null);
        setSavedScene(null);
        setLegacyGrouped(false);
        setTiming(DEFAULT_TIMING);
        setHydrateStatus('empty');
        return;
      }
      setLegacyGrouped(parsed.mode === 'grouped');
      setLastScene(parsed);
      setSavedScene(parsed);
      if (parsed.mode === 'effect') {
        setTiming(timingFromEffect(parsed));
      } else {
        setTiming(DEFAULT_TIMING);
      }
      setHydrateStatus('ok');
    } catch {
      setHydrateStatus('idle');
    }
  }, [client]);

  useEffect(() => {
    if (!connected || !connectHydrated) {
      if (!connected) {
        sceneHydratedRef.current = false;
        timingLiveArmedRef.current = false;
        setHydrateStatus('idle');
        if (timingDebounceRef.current) clearTimeout(timingDebounceRef.current);
      }
      return;
    }
    if (sceneHydratedRef.current) return;
    sceneHydratedRef.current = true;
    loadSceneFromDevice();
  }, [connected, connectHydrated, loadSceneFromDevice]);

  useEffect(() => {
    if (!connected) {
      timingLiveArmedRef.current = false;
      return;
    }
    if (hydrateStatus !== 'ok' && hydrateStatus !== 'empty') {
      timingLiveArmedRef.current = false;
      return;
    }
    timingLiveArmedRef.current = false;
    const id = setTimeout(() => {
      timingLiveArmedRef.current = true;
    }, TIMING_LIVE_ARM_MS);
    return () => clearTimeout(id);
  }, [connected, hydrateStatus]);

  useEffect(() => {
    return () => {
      if (timingDebounceRef.current) clearTimeout(timingDebounceRef.current);
      if (effectApplyDebounceRef.current) clearTimeout(effectApplyDebounceRef.current);
    };
  }, []);

  const handleSceneChange = useCallback(
    (scene: ScenePayload) => {
      if (timingDebounceRef.current) clearTimeout(timingDebounceRef.current);
      if (effectApplyDebounceRef.current) clearTimeout(effectApplyDebounceRef.current);
      setLastScene(scene);
      if (!connected || applyBusy || saveBusy) return;

      const debounceMs =
        scene.mode === 'effect' &&
        (scene.effect.type === 'letter_chase' || scene.effect.type === 'letter_wave')
          ? LETTER_CHASE_APPLY_DEBOUNCE_MS
          : EFFECT_APPLY_DEBOUNCE_MS;

      effectApplyDebounceRef.current = setTimeout(async () => {
        setApplyBusy(true);
        setSaveError('');
        try {
          await applySceneToFirmware(scene);
        } catch (e) {
          const msg = (e as Error).message;
          setSaveError(msg.includes('disconnected') ? 'Disconnected. Reconnect and try again.' : msg);
        } finally {
          setApplyBusy(false);
        }
      }, debounceMs);
    },
    [connected, applyBusy, saveBusy, applySceneToFirmware],
  );

  const handleApply = useCallback(async () => {
    if (!lastScene || !connected) return;
    if (applyBusy || saveBusy) return;

    setApplyBusy(true);
    setSaveError('');
    try {
      await applySceneToFirmware(lastScene);
    } catch (e) {
      const msg = (e as Error).message;
      setSaveError(msg.includes('disconnected') ? 'Disconnected. Reconnect and try again.' : msg);
    } finally {
      setApplyBusy(false);
    }
  }, [lastScene, connected, applyBusy, saveBusy, applySceneToFirmware]);

  const handleSave = useCallback(async () => {
    if (!lastScene || !isDirty) return;
    if (applyBusy || saveBusy) return;

    const savePayload =
      lastScene.mode === 'effect' ? mergeTimingIntoEffect(lastScene, timing) : lastScene;
    const bytes = new TextEncoder().encode(JSON.stringify(savePayload)).length;
    if (bytes > sceneByteLimit) {
      setSaveError(`Scene too large (${bytes} bytes). Max ${sceneByteLimit}.`);
      setSavePhase('error');
      return;
    }

    setSavePhase('saving');
    setSaveBusy(true);
    setSaveError('');

    try {
      await applySceneToFirmware(savePayload);
      await client.sendJson({ cmd: 'scene.save', data: savePayload });
      if (!client.isConnected) {
        throw new Error('Device disconnected during save');
      }
      const verify = await client.sendJson({ cmd: 'scene.get' });
      const loaded = migrateScenePayload(parseScenePayload(verify.data));
      if (!loaded || !scenesEqual(loaded, savePayload)) {
        throw new Error('Save not confirmed. Try again.');
      }
      setLastScene(savePayload);
      setSavedScene(savePayload);
      setSavePhase('saved');
    } catch (e) {
      const msg = (e as Error).message;
      setSaveError(msg.includes('disconnected') ? 'Disconnected. Reconnect and try again.' : msg);
      setSavePhase('error');
    } finally {
      setSaveBusy(false);
    }
  }, [client, lastScene, isDirty, timing, applyBusy, saveBusy, applySceneToFirmware, sceneByteLimit]);

  const canLivePreview = connected && lastScene?.mode === 'effect' && supportsLiveTiming;

  return (
    <main className="main-page">
      {!connected && (
        <div className="banner banner--warn" role="status">
          Connect to your sign to get started.
        </div>
      )}

      {connected && deviceInfo && !fwOk && (
        <div className="banner banner--warn" role="status">
          Update firmware to {EXPECTED_FW_VERSION} for full features.
        </div>
      )}

      {connected && legacyGrouped && (
        <div className="banner banner--warn" role="status">
          Old scene format. Pick a new effect and save.
        </div>
      )}

      <div className="sign-row">
        <div className="sign-row__titles">
          <h2 className="sign-name">{signLabel}</h2>
          {map.sign_name && map.sign_name !== signLabel && (
            <p className="sign-row__subtitle">{map.sign_name}</p>
          )}
        </div>
        {connected && (
          <span className={`sync-badge ${isDirty ? 'sync-badge--dirty' : 'sync-badge--saved'}`}>
            {isDirty ? 'Unsaved changes' : savedScene ? 'Saved on device' : 'Not saved yet'}
          </span>
        )}
      </div>

      <BrightnessBar
        disabled={!canControl}
        onBrightness={async (value) => {
          await client.sendJson({ cmd: 'config.brightness', data: { value } });
        }}
      />

      {supportsSchedule && (
        <div className="page-tabs" role="tablist" aria-label="Main sections">
          <button
            type="button"
            role="tab"
            aria-selected={pageTab === 'effect'}
            className={`page-tabs__tab ${pageTab === 'effect' ? 'page-tabs__tab--active' : ''}`}
            onClick={() => setPageTab('effect')}
          >
            Effects
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={pageTab === 'schedule'}
            className={`page-tabs__tab ${pageTab === 'schedule' ? 'page-tabs__tab--active' : ''}`}
            onClick={() => setPageTab('schedule')}
          >
            Playlist
          </button>
        </div>
      )}

      {(!supportsSchedule || pageTab === 'effect') && (
      <section className="section">
        <h3 className="section__title">Effect</h3>
        <TimingControls
          disabled={!canControl || applyBusy}
          timing={timing}
          onChange={handleTimingChange}
          livePreview={canLivePreview}
          busy={timingBusy}
        />
        <SignEffectPanel
          disabled={!canControl}
          connectors={segs}
          applyBusy={applyBusy}
          supportsRunning={supportsRunning}
          supportsLetterChase={supportsLetterChaseFw}
          supportsLetterWave={supportsLetterWaveFw}
          hasBorder={hasBorder}
          supportsBorderEffects={supportsBorderFx}
          timing={timing}
          activePresetId={activePresetId}
          activeEffect={lastScene?.mode === 'effect' ? lastScene.effect : null}
          activeBorderPresetId={
            lastScene?.mode === 'effect' ? (lastScene.borderPresetId ?? (lastScene.border ? 'custom' : 'sync')) : null
          }
          activeSolidColor={lastScene?.mode === 'solid' ? (lastScene.segments[0]?.color ?? null) : null}
          onSceneChange={handleSceneChange}
        />
      </section>
      )}

      {supportsSchedule && pageTab === 'schedule' && (
      <section className="section section--flat">
        <SchedulePanel
          disabled={!canControl}
          busy={scheduleBusy}
          schedule={schedule}
          slots={slots}
          error={scheduleError}
          onScheduleChange={setSchedule}
          onSave={handleSavePlaylist}
          onAddCurrentLook={handleAddToPlaylist}
        />
      </section>
      )}

      {(!supportsSchedule || pageTab === 'effect') && (
      <div className="save-bar">
        <p className="save-bar__hint">
          {connected
            ? isDirty
              ? 'Save to keep this effect after power-off.'
              : savedScene
                ? sceneLabel(lastScene ?? { mode: 'none' })
                : 'Choose an effect above.'
            : 'Not connected.'}
        </p>
        {saveError && <p className="hint hint--error save-bar__error">{saveError}</p>}
        <div className="save-bar__actions">
          <button
            type="button"
            className="btn btn--secondary btn--save-action"
            disabled={!canControl || !lastScene || applyBusy || saveBusy}
            onClick={handleApply}
          >
            {applyBusy ? 'Applying' : 'Apply'}
          </button>
          <button
            type="button"
            className="btn btn--primary btn--save-action"
            disabled={!canControl || !lastScene || !isDirty || applyBusy || saveBusy}
            onClick={handleSave}
          >
            {saveBusy ? 'Saving' : 'Save'}
          </button>
        </div>
      </div>
      )}

      {savePhase && (
        <SaveModal
          phase={savePhase}
          error={saveError}
          onClose={() => setSavePhase(null)}
          savingLabel="Saving"
          savedLabel="Saved!"
          savedDetail="Your effect is stored on the sign and restores after power-on."
        />
      )}
    </main>
  );
}
