export type LetterChaseMode = 'forward' | 'reverse' | 'ping_pong';

export function letterChaseModeFromEffect(effect: Record<string, unknown>): LetterChaseMode {
  if (effect.ping_pong === true) return 'ping_pong';
  if (Number(effect.direction ?? 1) < 0) return 'reverse';
  return 'forward';
}

export const LETTER_CHASE_SPEED_MAX = 150;

export function letterChaseSpeedFromEffect(effect: Record<string, unknown>): number {
  const s = Number(effect.speed ?? 78);
  return Number.isFinite(s) ? Math.min(LETTER_CHASE_SPEED_MAX, Math.max(0, s)) : 78;
}

export function letterGradientScrollFromEffect(effect: Record<string, unknown>): number {
  const s = Number(effect.density ?? effect.gradient_scroll ?? 6);
  return Number.isFinite(s) ? Math.min(20, Math.max(1, s)) : 6;
}

export function letterChaseModeToParams(mode: LetterChaseMode): {
  ping_pong: boolean;
  direction: 1 | -1;
} {
  if (mode === 'ping_pong') return { ping_pong: true, direction: 1 };
  if (mode === 'reverse') return { ping_pong: false, direction: -1 };
  return { ping_pong: false, direction: 1 };
}

interface Props {
  disabled: boolean;
  speed: number;
  mode: LetterChaseMode;
  gradientScroll?: number;
  showGradientScroll?: boolean;
  showSpeed?: boolean;
  onSpeedChange: (speed: number) => void;
  onModeChange: (mode: LetterChaseMode) => void;
  onGradientScrollChange?: (value: number) => void;
}

const MODES: { id: LetterChaseMode; label: string }[] = [
  { id: 'forward', label: 'Forward' },
  { id: 'reverse', label: 'Reverse' },
  { id: 'ping_pong', label: 'Ping pong' },
];

export function LetterChaseControls({
  disabled,
  speed,
  mode,
  gradientScroll = 6,
  showGradientScroll = false,
  showSpeed = true,
  onSpeedChange,
  onModeChange,
  onGradientScrollChange,
}: Props) {
  return (
    <div className="letter-chase-controls">
      {showSpeed && (
        <label className="letter-chase-controls__field">
          <span>Speed</span>
          <span className="letter-chase-controls__val">{speed}</span>
          <input
            type="range"
            min={0}
            max={LETTER_CHASE_SPEED_MAX}
            step={1}
            disabled={disabled}
            value={speed}
            onChange={(e) => onSpeedChange(Number(e.target.value))}
          />
        </label>
      )}

      {showGradientScroll && onGradientScrollChange && (
        <label className="letter-chase-controls__field">
          <span>Gradient scroll</span>
          <span className="letter-chase-controls__val">{gradientScroll}</span>
          <input
            type="range"
            min={1}
            max={20}
            step={1}
            disabled={disabled}
            value={gradientScroll}
            onChange={(e) => onGradientScrollChange(Number(e.target.value))}
          />
        </label>
      )}

      <div className="letter-chase-controls__direction">
        <span className="letter-chase-controls__direction-label">Direction</span>
        <div className="letter-chase-controls__modes" role="group" aria-label="Direction">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`letter-chase-controls__mode ${mode === m.id ? 'letter-chase-controls__mode--active' : ''}`}
              disabled={disabled}
              aria-pressed={mode === m.id}
              onClick={() => onModeChange(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
