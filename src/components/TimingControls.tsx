export type TimingSettings = {
  borderFrameMs: number;
  borderHoldMs: number;
  borderInternalMs: number;
  loopHoldMs: number;
  breatheSpeed: number;
};

export const DEFAULT_TIMING: TimingSettings = {
  borderFrameMs: 30,
  borderHoldMs: 400,
  borderInternalMs: 2000,
  loopHoldMs: 3000,
  breatheSpeed: 14,
};

interface Props {
  disabled: boolean;
  timing: TimingSettings;
  onChange: (t: TimingSettings) => void;
  livePreview?: boolean;
  busy?: boolean;
}

export function TimingControls({ disabled, timing, onChange, busy }: Props) {
  const set = (patch: Partial<TimingSettings>) => onChange({ ...timing, ...patch });

  return (
    <div className="timing-controls">
      <p className="timing-controls__label">
        Timing
        {busy && <span className="timing-controls__busy"> Updating</span>}
      </p>
      <div className="timing-controls__grid">
        <label className="timing-controls__field">
          <span>Border fill</span>
          <span className="timing-controls__val">{timing.borderFrameMs} ms</span>
          <input
            type="range"
            min={10}
            max={80}
            step={1}
            disabled={disabled}
            value={timing.borderFrameMs}
            onChange={(e) => set({ borderFrameMs: Number(e.target.value) })}
          />
        </label>
        <label className="timing-controls__field">
          <span>Border hold</span>
          <span className="timing-controls__val">{timing.borderHoldMs} ms</span>
          <input
            type="range"
            min={100}
            max={2000}
            step={50}
            disabled={disabled}
            value={timing.borderHoldMs}
            onChange={(e) => set({ borderHoldMs: Number(e.target.value) })}
          />
        </label>
        <label className="timing-controls__field">
          <span>Internal</span>
          <span className="timing-controls__val">{timing.borderInternalMs} ms</span>
          <input
            type="range"
            min={400}
            max={6000}
            step={100}
            disabled={disabled}
            value={timing.borderInternalMs}
            onChange={(e) => set({ borderInternalMs: Number(e.target.value) })}
          />
        </label>
        <label className="timing-controls__field">
          <span>Loop hold</span>
          <span className="timing-controls__val">{timing.loopHoldMs} ms</span>
          <input
            type="range"
            min={500}
            max={8000}
            step={100}
            disabled={disabled}
            value={timing.loopHoldMs}
            onChange={(e) => set({ loopHoldMs: Number(e.target.value) })}
          />
        </label>
        <label className="timing-controls__field">
          <span>Breathe</span>
          <span className="timing-controls__val">{timing.breatheSpeed}</span>
          <input
            type="range"
            min={8}
            max={20}
            step={1}
            disabled={disabled}
            value={timing.breatheSpeed}
            onChange={(e) => set({ breatheSpeed: Number(e.target.value) })}
          />
        </label>
      </div>
    </div>
  );
}
