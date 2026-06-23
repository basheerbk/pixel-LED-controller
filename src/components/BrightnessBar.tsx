import { useRef, useState } from 'react';

export const BRIGHTNESS_PERCENT_MAX = 100;
const BRIGHTNESS_DEFAULT = BRIGHTNESS_PERCENT_MAX;

/** Map UI percent (0–100) to firmware brightness (0–255). */
export function percentToBrightness(percent: number): number {
  return Math.round((Math.max(0, Math.min(100, percent)) / 100) * 255);
}

interface Props {
  disabled: boolean;
  onBrightness: (value: number) => Promise<void>;
}

export function BrightnessBar({ disabled, onBrightness }: Props) {
  const [value, setValue] = useState(BRIGHTNESS_DEFAULT);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = Number(e.target.value);
    setValue(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      onBrightness(percentToBrightness(next)).catch(() => {/* silent */});
    }, 150);
  };

  return (
    <div className={`brightness-bar ${disabled ? 'brightness-bar--disabled' : ''}`}>
      <div className="brightness-bar__row">
        <svg className="brightness-bar__icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="5"/>
          <line x1="12" y1="1" x2="12" y2="3"/>
          <line x1="12" y1="21" x2="12" y2="23"/>
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
          <line x1="1" y1="12" x2="3" y2="12"/>
          <line x1="21" y1="12" x2="23" y2="12"/>
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
        </svg>
        <span className="brightness-bar__label">Brightness</span>
      </div>
      <input
        type="range"
        className="brightness-bar__slider"
        min={0}
        max={BRIGHTNESS_PERCENT_MAX}
        step={1}
        value={value}
        disabled={disabled}
        onChange={handleChange}
        aria-label="Brightness"
        aria-valuemin={0}
        aria-valuemax={BRIGHTNESS_PERCENT_MAX}
        aria-valuenow={value}
        aria-valuetext={`${value} percent`}
        style={{ '--val': `${value}%` } as React.CSSProperties}
      />
    </div>
  );
}
