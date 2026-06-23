import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { clampByte, hsvToRgb, rgbToHex, rgbToHsv } from '../utils/color';

interface Props {
  disabled: boolean;
  color: [number, number, number];
  isOff: boolean;
  onChange: (color: [number, number, number]) => void;
  onOff: () => void;
}

export function SolidColorPicker({ disabled, color, isOff, onChange, onOff }: Props) {
  const svRef = useRef<HTMLDivElement>(null);
  const [rgb, setRgb] = useState(color);
  const [hsv, setHsv] = useState(() => rgbToHsv(color));

  useEffect(() => {
    setRgb(color);
    setHsv(rgbToHsv(color));
  }, [color[0], color[1], color[2]]);

  const hex = rgbToHex(rgb);

  const emitRgb = useCallback(
    (next: [number, number, number]) => {
      setRgb(next);
      setHsv(rgbToHsv(next));
      onChange(next);
    },
    [onChange],
  );

  const emitHsv = useCallback(
    (next: typeof hsv) => {
      setHsv(next);
      const nextRgb = hsvToRgb(next);
      setRgb(nextRgb);
      onChange(nextRgb);
    },
    [onChange],
  );

  const pickSv = useCallback(
    (clientX: number, clientY: number) => {
      const el = svRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      emitHsv({ h: hsv.h, s: x * 100, v: (1 - y) * 100 });
    },
    [emitHsv, hsv.h],
  );

  const handleSvPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pickSv(e.clientX, e.clientY);
  };

  const handleSvPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    pickSv(e.clientX, e.clientY);
  };

  const handleChannel = (index: 0 | 1 | 2, raw: string) => {
    const n = clampByte(Number(raw));
    if (!Number.isFinite(n)) return;
    const next: [number, number, number] = [...rgb] as [number, number, number];
    next[index] = n;
    emitRgb(next);
  };

  return (
    <div className={`solid-color-picker ${isOff ? 'solid-color-picker--off' : ''}`}>
      <div
        ref={svRef}
        className="solid-color-picker__sv"
        style={{ '--sv-hue': Math.round(hsv.h) } as CSSProperties}
        onPointerDown={handleSvPointerDown}
        onPointerMove={handleSvPointerMove}
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={`${Math.round(hsv.s)}% saturation, ${Math.round(hsv.v)}% brightness`}
      >
        <span
          className="solid-color-picker__sv-thumb"
          style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%` }}
          aria-hidden
        />
      </div>

      <div className="solid-color-picker__hue-row">
        <span
          className="solid-color-picker__preview"
          style={{ background: isOff ? '#1a1a2e' : hex }}
          aria-hidden
        />
        <input
          type="range"
          className="solid-color-picker__hue"
          min={0}
          max={360}
          step={1}
          disabled={disabled}
          value={Math.round(hsv.h)}
          aria-label="Hue"
          onChange={(e) => emitHsv({ ...hsv, h: Number(e.target.value) })}
        />
      </div>

      <div className="solid-color-picker__rgb" role="group" aria-label="RGB values">
        {(['R', 'G', 'B'] as const).map((label, i) => (
          <label key={label} className="solid-color-picker__channel">
            <span>{label}</span>
            <input
              type="number"
              min={0}
              max={255}
              step={1}
              disabled={disabled}
              value={rgb[i]}
              onChange={(e) => handleChannel(i as 0 | 1 | 2, e.target.value)}
            />
          </label>
        ))}
      </div>

      <button
        type="button"
        className={`solid-color-picker__off ${isOff ? 'solid-color-picker__off--active' : ''}`}
        disabled={disabled}
        title="Turn sign off"
        aria-pressed={isOff}
        onClick={onOff}
      >
        Turn off
      </button>
    </div>
  );
}
