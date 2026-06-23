import { useState } from 'react';
import {
  ScheduleItem,
  ScheduleState,
  SlotMeta,
  formatDuration,
} from '../types/schedule';

interface Props {
  disabled: boolean;
  busy: boolean;
  schedule: ScheduleState;
  slots: SlotMeta[];
  onScheduleChange: (next: ScheduleState) => void;
  onSave: () => Promise<void>;
  onAddCurrentLook: () => Promise<void>;
  error: string;
}

export function SchedulePanel({
  disabled,
  busy,
  schedule,
  slots,
  onScheduleChange,
  onSave,
  onAddCurrentLook,
  error,
}: Props) {
  const [addBusy, setAddBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [localErr, setLocalErr] = useState('');

  const setItems = (items: ScheduleItem[]) => {
    onScheduleChange({ ...schedule, items, loop: true });
  };

  const removeItem = (index: number) => {
    setItems(schedule.items.filter((_, i) => i !== index));
  };

  const setDuration = (index: number, duration_ms: number) => {
    setItems(
      schedule.items.map((item, i) => (i === index ? { ...item, duration_ms } : item)),
    );
  };

  const adjustDuration = (index: number, delta: number) => {
    const item = schedule.items[index];
    if (!item) return;
    const currentMin = Math.round(item.duration_ms / 60000);
    const newMin = Math.max(1, Math.min(120, currentMin + delta)); // 1-120 min range
    setDuration(index, newMin * 60000);
  };

  const formatDurationMinutes = (ms: number): string => {
    const minutes = Math.round(ms / 60000);
    if (minutes >= 60) {
      const hours = Math.floor(minutes / 60);
      const mins = minutes % 60;
      return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }
    return `${minutes} min`;
  };

  function itemLabel(item: ScheduleItem, slots: SlotMeta[]): string {
    if (item.label) return item.label;
    const meta = slots.find((s) => s.slot === item.slot);
    if (meta?.label) return meta.label;
    if (meta?.presetId) return meta.presetId.replace(/_/g, ' ');
    return `Effect ${item.slot + 1}`;
  }

  const handleAdd = async () => {
    setLocalErr('');
    setAddBusy(true);
    try {
      await onAddCurrentLook();
    } catch (e) {
      setLocalErr((e as Error).message);
    } finally {
      setAddBusy(false);
    }
  };

  const handleSave = async () => {
    setLocalErr('');
    setSaveBusy(true);
    try {
      await onSave();
    } catch (e) {
      setLocalErr((e as Error).message);
    } finally {
      setSaveBusy(false);
    }
  };

  const combinedErr = error || localErr;
  const working = busy || addBusy || saveBusy;

  const liveStatus =
    schedule.enabled && schedule.active && schedule.items.length > 0 && !schedule.paused
      ? schedule.current_index >= 0 && schedule.current_index < schedule.items.length
        ? `Now: ${itemLabel(schedule.items[schedule.current_index], slots)} · ${formatDuration(schedule.remaining_ms)} left`
        : null
      : schedule.paused && schedule.enabled
        ? 'Paused while connected'
        : null;

  return (
    <div className="schedule-panel">
      <ol className="schedule-panel__steps">
        <li>Pick an effect on the Effects tab</li>
        <li>Tap Add below</li>
        <li>Save to run playlist on the sign</li>
      </ol>

      <button
        type="button"
        className="btn btn--secondary schedule-panel__add"
        disabled={disabled || working}
        onClick={handleAdd}
      >
        {addBusy ? 'Adding…' : '+ Add current effect'}
      </button>

      {schedule.items.length > 0 ? (
        <ul className="schedule-panel__list">
          {schedule.items.map((item, index) => (
            <li key={`${item.slot}-${index}`} className="schedule-panel__row">
              <span className="schedule-panel__name">{itemLabel(item, slots)}</span>
              <div className="schedule-panel__duration">
                <button
                  type="button"
                  className="schedule-panel__btn"
                  disabled={disabled || working}
                  onClick={() => adjustDuration(index, -1)}
                  aria-label="Decrease duration"
                >
                  −
                </button>
                <span className="schedule-panel__value">
                  {formatDurationMinutes(item.duration_ms)}
                </span>
                <button
                  type="button"
                  className="schedule-panel__btn"
                  disabled={disabled || working}
                  onClick={() => adjustDuration(index, 1)}
                  aria-label="Increase duration"
                >
                  +
                </button>
              </div>
              <button
                type="button"
                className="schedule-panel__remove"
                disabled={disabled || working}
                onClick={() => removeItem(index)}
                aria-label={`Remove ${itemLabel(item, slots)}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="schedule-panel__empty">No effects in playlist yet.</p>
      )}

      {liveStatus && (
        <p className="schedule-panel__live" role="status">
          {liveStatus}
        </p>
      )}

      {combinedErr && <p className="hint hint--error">{combinedErr}</p>}

      <button
        type="button"
        className="btn btn--primary schedule-panel__save"
        disabled={disabled || working || schedule.items.length === 0}
        onClick={handleSave}
      >
        {saveBusy ? 'Saving…' : 'Save playlist'}
      </button>
    </div>
  );
}
