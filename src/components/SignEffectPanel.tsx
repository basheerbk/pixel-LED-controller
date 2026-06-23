import { useEffect, useRef, useState } from 'react';
import { EffectGrid } from './EffectGrid';
import {
  EffectDef,
  FADE_EFFECTS,
  LETTER_CHASE_EFFECTS,
  LETTER_WAVE_EFFECTS,
  RUNNING_EFFECTS,
} from '../data/effects';
import { BORDER_EFFECTS, BorderEffectDef, borderPayload } from '../data/borderEffects';
import { ConnectorMap } from '../types/stripMap';
import { ScenePayload } from '../types/scene';
import { TimingSettings } from './TimingControls';
import {
  LetterChaseControls,
  LetterChaseMode,
  letterChaseModeFromEffect,
  letterChaseModeToParams,
  letterChaseSpeedFromEffect,
  letterGradientScrollFromEffect,
} from './LetterChaseControls';
import { SolidColorPicker } from './SolidColorPicker';

type EffectMode = 'color' | 'fade' | 'running' | 'letter_chase' | 'letter_wave';
type BorderMode = 'sync' | 'custom';

interface Props {
  disabled: boolean;
  connectors: ConnectorMap[];
  applyBusy: boolean;
  supportsRunning: boolean;
  supportsLetterChase: boolean;
  supportsLetterWave: boolean;
  hasBorder: boolean;
  supportsBorderEffects: boolean;
  timing: TimingSettings;
  activePresetId: string | null;
  activeEffect: Record<string, unknown> | null;
  activeBorderPresetId: string | null;
  activeSolidColor: [number, number, number] | null;
  onSceneChange: (scene: ScenePayload) => void;
}

function isLetterChaseEffect(effect: Record<string, unknown> | null): boolean {
  return effect?.type === 'letter_chase';
}

function isLetterWaveEffect(effect: Record<string, unknown> | null): boolean {
  return effect?.type === 'letter_wave';
}

export function SignEffectPanel({
  disabled,
  connectors,
  applyBusy,
  supportsRunning,
  supportsLetterChase,
  supportsLetterWave,
  hasBorder,
  supportsBorderEffects,
  timing,
  activePresetId,
  activeEffect,
  activeBorderPresetId,
  activeSolidColor,
  onSceneChange,
}: Props) {
  const [mode, setMode] = useState<EffectMode>(supportsRunning ? 'running' : 'color');
  const [fadeEffect, setFadeEffect] = useState<EffectDef | null>(FADE_EFFECTS[0] ?? null);
  const [runningEffect, setRunningEffect] = useState<EffectDef | null>(RUNNING_EFFECTS[0] ?? null);
  const [letterChaseEffect, setLetterChaseEffect] = useState<EffectDef | null>(
    LETTER_CHASE_EFFECTS[0] ?? null,
  );
  const [letterWaveEffect, setLetterWaveEffect] = useState<EffectDef | null>(
    LETTER_WAVE_EFFECTS[0] ?? null,
  );
  const [chaseSpeed, setChaseSpeed] = useState(78);
  const [chaseMode, setChaseMode] = useState<LetterChaseMode>('forward');
  const [gradientScroll, setGradientScroll] = useState(6);
  const [solidColor, setSolidColor] = useState<[number, number, number]>([255, 255, 255]);
  const [borderMode, setBorderMode] = useState<BorderMode>('sync');
  const [borderEffect, setBorderEffect] = useState<BorderEffectDef | null>(BORDER_EFFECTS[0] ?? null);
  const skipChaseSyncRef = useRef(false);

  useEffect(() => {
    if (activeSolidColor) setSolidColor(activeSolidColor);
  }, [activeSolidColor]);

  useEffect(() => {
    if (!supportsRunning && mode === 'running') setMode('fade');
  }, [supportsRunning, mode]);

  useEffect(() => {
    if (!supportsLetterChase && mode === 'letter_chase') setMode(supportsLetterWave ? 'letter_wave' : 'fade');
  }, [supportsLetterChase, supportsLetterWave, mode]);

  useEffect(() => {
    if (!supportsLetterWave && mode === 'letter_wave') setMode(supportsLetterChase ? 'letter_chase' : 'fade');
  }, [supportsLetterWave, supportsLetterChase, mode]);

  useEffect(() => {
    if (activePresetId && LETTER_CHASE_EFFECTS.some((e) => e.id === activePresetId)) {
      setMode('letter_chase');
    } else if (activePresetId && LETTER_WAVE_EFFECTS.some((e) => e.id === activePresetId)) {
      setMode('letter_wave');
    }
  }, [activePresetId]);

  useEffect(() => {
    if (!activeEffect) return;
    if (!isLetterChaseEffect(activeEffect) && !isLetterWaveEffect(activeEffect)) return;
    if (skipChaseSyncRef.current) {
      skipChaseSyncRef.current = false;
      return;
    }
    setChaseSpeed(letterChaseSpeedFromEffect(activeEffect));
    setChaseMode(letterChaseModeFromEffect(activeEffect));
    if (isLetterWaveEffect(activeEffect)) {
      setGradientScroll(letterGradientScrollFromEffect(activeEffect));
    }
  }, [activeEffect]);

  useEffect(() => {
    if (!activeBorderPresetId || activeBorderPresetId === 'sync') {
      setBorderMode('sync');
      return;
    }
    setBorderMode('custom');
    const preset = BORDER_EFFECTS.find((b) => b.id === activeBorderPresetId);
    if (preset) setBorderEffect(preset);
  }, [activeBorderPresetId]);

  const attachBorder = (
    base: Extract<ScenePayload, { mode: 'effect' }>,
  ): Extract<ScenePayload, { mode: 'effect' }> => {
    if (!hasBorder || !supportsBorderEffects || borderMode === 'sync' || !borderEffect) {
      return { ...base, borderPresetId: 'sync' };
    }
    return {
      ...base,
      borderPresetId: borderEffect.id,
      border: borderPayload(borderEffect, timing),
    };
  };

  const connectorIds = connectors.map((c) => c.id);

  const emitEffectScene = (base: Extract<ScenePayload, { mode: 'effect' }>) => {
    onSceneChange(attachBorder(base));
  };

  const buildLetterEffect = (
    effect: EffectDef,
    speed: number,
    directionMode: LetterChaseMode,
    scroll: number,
  ) => {
    const dir = letterChaseModeToParams(directionMode);
    const base = {
      type: effect.type,
      ...effect.params,
      speed,
      ping_pong: dir.ping_pong,
      direction: dir.direction,
    };
    if (effect.type === 'letter_wave') {
      return { ...base, density: scroll };
    }
    return base;
  };

  const emitLetterEffect = (
    effect: EffectDef,
    speed: number,
    directionMode: LetterChaseMode,
    scroll: number,
  ) => {
    skipChaseSyncRef.current = true;
    emitEffectScene({
      mode: 'effect',
      presetId: effect.id,
      effect: buildLetterEffect(effect, speed, directionMode, scroll),
    });
  };

  const pickSolidColor = (color: [number, number, number]) => {
    setSolidColor(color);
    onSceneChange({
      mode: 'solid',
      presetId: 'solid_custom',
      segments: connectorIds.map((id) => ({ connector: id, color })),
    });
  };

  const pickAnimated = (effect: EffectDef, isFade: boolean) => {
    if (effect.type === 'letter_chase' || effect.type === 'letter_wave') {
      const params = effect.params as Record<string, unknown>;
      const speed = letterChaseSpeedFromEffect(params);
      const directionMode = letterChaseModeFromEffect(params);
      const scroll = letterGradientScrollFromEffect(params);
      setChaseSpeed(speed);
      setChaseMode(directionMode);
      setGradientScroll(scroll);
      if (effect.type === 'letter_chase') setLetterChaseEffect(effect);
      else setLetterWaveEffect(effect);
      emitLetterEffect(effect, speed, directionMode, scroll);
      return;
    }
    const effectParams = isFade
      ? { type: effect.type, ...effect.params, speed: timing.breatheSpeed }
      : { type: effect.type, ...effect.params };
    emitEffectScene({
      mode: 'effect',
      presetId: effect.id,
      effect: effectParams,
    });
  };

  const pickBorderEffect = (effect: BorderEffectDef) => {
    setBorderMode('custom');
    setBorderEffect(effect);
    if (!activeEffect || activePresetId === 'off') return;
    emitEffectScene({
      mode: 'effect',
      presetId: activePresetId ?? undefined,
      effect: activeEffect as Extract<ScenePayload, { mode: 'effect' }>['effect'],
    });
  };

  const setBorderSync = () => {
    setBorderMode('sync');
    if (!activeEffect || activePresetId === 'off') return;
    emitEffectScene({
      mode: 'effect',
      presetId: activePresetId ?? undefined,
      effect: activeEffect as Extract<ScenePayload, { mode: 'effect' }>['effect'],
    });
  };

  const currentLetterPreset =
    mode === 'letter_wave'
      ? LETTER_WAVE_EFFECTS.find((e) => e.id === activePresetId) ?? letterWaveEffect
      : LETTER_CHASE_EFFECTS.find((e) => e.id === activePresetId) ?? letterChaseEffect;

  const handleChaseSpeedChange = (speed: number) => {
    setChaseSpeed(speed);
    if (!currentLetterPreset) return;
    emitLetterEffect(currentLetterPreset, speed, chaseMode, gradientScroll);
  };

  const handleChaseModeChange = (directionMode: LetterChaseMode) => {
    setChaseMode(directionMode);
    if (!currentLetterPreset) return;
    emitLetterEffect(currentLetterPreset, chaseSpeed, directionMode, gradientScroll);
  };

  const handleGradientScrollChange = (scroll: number) => {
    setGradientScroll(scroll);
    if (!currentLetterPreset || currentLetterPreset.type !== 'letter_wave') return;
    emitLetterEffect(currentLetterPreset, chaseSpeed, chaseMode, scroll);
  };

  if (connectors.length === 0) {
    return <p className="group-assign__hint">Configure letters in Settings first.</p>;
  }

  const activeLetterChaseId =
    activePresetId && LETTER_CHASE_EFFECTS.some((e) => e.id === activePresetId)
      ? activePresetId
      : letterChaseEffect?.id ?? null;

  const activeLetterWaveId =
    activePresetId && LETTER_WAVE_EFFECTS.some((e) => e.id === activePresetId)
      ? activePresetId
      : letterWaveEffect?.id ?? null;

  return (
    <div className="group-assign">
      <div className="group-assign__whole">
        <span className="group-assign__whole-label">Solid colour</span>
        <SolidColorPicker
          disabled={disabled || applyBusy}
          color={solidColor}
          isOff={activePresetId === 'off'}
          onChange={pickSolidColor}
          onOff={() => onSceneChange({ mode: 'none' })}
        />
      </div>

      <div className="group-assign__modes" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'fade'}
          className={`group-assign__mode ${mode === 'fade' ? 'group-assign__mode--active' : ''}`}
          disabled={disabled}
          onClick={() => setMode('fade')}
        >
          Fade
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'running'}
          className={`group-assign__mode ${mode === 'running' ? 'group-assign__mode--active' : ''}`}
          disabled={disabled || !supportsRunning}
          onClick={() => setMode('running')}
        >
          Running
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'letter_chase'}
          className={`group-assign__mode ${mode === 'letter_chase' ? 'group-assign__mode--active' : ''}`}
          disabled={disabled || !supportsLetterChase}
          onClick={() => setMode('letter_chase')}
        >
          Chase
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'letter_wave'}
          className={`group-assign__mode ${mode === 'letter_wave' ? 'group-assign__mode--active' : ''}`}
          disabled={disabled || !supportsLetterWave}
          onClick={() => setMode('letter_wave')}
          title={supportsLetterWave ? 'Gradient fusion per letter' : 'Requires firmware 3.4.5+'}
        >
          Fusion
        </button>
      </div>

      {mode === 'fade' && (
        <div className="group-assign__picker" role="tabpanel">
          <EffectGrid
            disabled={disabled || applyBusy}
            effects={FADE_EFFECTS}
            activeId={mode === 'fade' ? activePresetId : fadeEffect?.id ?? null}
            onSelect={(effect) => {
              setFadeEffect(effect);
              if (effect) pickAnimated(effect, true);
            }}
          />
        </div>
      )}

      {mode === 'running' && (
        <div className="group-assign__picker" role="tabpanel">
          <EffectGrid
            disabled={disabled || applyBusy}
            effects={RUNNING_EFFECTS}
            activeId={mode === 'running' ? activePresetId : runningEffect?.id ?? null}
            onSelect={(effect) => {
              setRunningEffect(effect);
              if (effect) pickAnimated(effect, false);
            }}
          />
        </div>
      )}

      {mode === 'letter_chase' && (
        <div className="group-assign__picker" role="tabpanel">
          <LetterChaseControls
            disabled={disabled || applyBusy}
            speed={chaseSpeed}
            mode={chaseMode}
            onSpeedChange={handleChaseSpeedChange}
            onModeChange={handleChaseModeChange}
          />
          <EffectGrid
            disabled={disabled || applyBusy}
            effects={LETTER_CHASE_EFFECTS}
            activeId={activeLetterChaseId}
            onSelect={(effect) => {
              if (effect) pickAnimated(effect, false);
            }}
          />
        </div>
      )}

      {mode === 'letter_wave' && (
        <div className="group-assign__picker" role="tabpanel">
          <LetterChaseControls
            disabled={disabled || applyBusy}
            speed={chaseSpeed}
            mode={chaseMode}
            gradientScroll={gradientScroll}
            showGradientScroll
            showSpeed={false}
            onSpeedChange={handleChaseSpeedChange}
            onModeChange={handleChaseModeChange}
            onGradientScrollChange={handleGradientScrollChange}
          />
          <EffectGrid
            disabled={disabled || applyBusy}
            effects={LETTER_WAVE_EFFECTS}
            activeId={activeLetterWaveId}
            onSelect={(effect) => {
              if (effect) pickAnimated(effect, false);
            }}
          />
        </div>
      )}

      {hasBorder && supportsBorderEffects && (
        <div className="group-assign__border">
          <span className="group-assign__border-label">Border</span>
          <div className="group-assign__border-modes">
            <button
              type="button"
              className={`group-assign__border-mode ${borderMode === 'sync' ? 'group-assign__border-mode--active' : ''}`}
              disabled={disabled || applyBusy}
              onClick={setBorderSync}
            >
              Match sign
            </button>
            <button
              type="button"
              className={`group-assign__border-mode ${borderMode === 'custom' ? 'group-assign__border-mode--active' : ''}`}
              disabled={disabled || applyBusy}
              onClick={() => setBorderMode('custom')}
            >
              Custom border
            </button>
          </div>
          {borderMode === 'custom' && (
            <EffectGrid
              disabled={disabled || applyBusy}
              effects={BORDER_EFFECTS}
              activeId={borderEffect?.id ?? null}
              onSelect={(effect) => {
                if (effect) pickBorderEffect(effect as BorderEffectDef);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
