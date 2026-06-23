import { EFFECTS, EffectDef } from '../data/effects';

interface Props {
  disabled: boolean;
  activeId?: string | null;
  onSelect: (effect: EffectDef) => void;
  effects?: EffectDef[];
}

export function EffectGrid({ disabled, activeId, onSelect, effects = EFFECTS }: Props) {
  return (
    <div className={`preset-grid ${disabled ? 'preset-grid--disabled' : ''}`}>
      {effects.map((fx) => (
        <button
          key={fx.id}
          type="button"
          className={`preset-card effect-card ${activeId === fx.id ? 'preset-card--active' : ''}`}
          disabled={disabled}
          onClick={() => onSelect(fx)}
          aria-pressed={activeId === fx.id}
          aria-label={fx.name}
        >
          <div
            className="preset-card__swatch effect-card__swatch"
            style={{ background: fx.gradient }}
            aria-hidden="true"
          />
          <span className="preset-card__name">{fx.name}</span>
        </button>
      ))}
    </div>
  );
}
