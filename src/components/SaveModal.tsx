import { useEffect } from 'react';

export type SavePhase = 'saving' | 'saved' | 'error';

interface Props {
  phase: SavePhase;
  error?: string;
  onClose: () => void;
  savingLabel?: string;
  savedLabel?: string;
  savedDetail?: string;
}

export function SaveModal({
  phase,
  error,
  onClose,
  savingLabel = 'Saving',
  savedLabel = 'Saved',
  savedDetail = 'Saved on device.',
}: Props) {
  useEffect(() => {
    if (phase !== 'saved') return;
    const t = setTimeout(onClose, 1800);
    return () => clearTimeout(t);
  }, [phase, onClose]);

  return (
    <div className="save-overlay" role="dialog" aria-modal="true" aria-live="assertive">
      <div className={`save-card save-card--${phase}`}>
        <div className="save-icon" aria-hidden="true">
          {phase === 'saving' && <span className="save-spinner" />}
          {phase === 'saved' && <span className="save-icon-ok">OK</span>}
          {phase === 'error' && <span className="save-icon-err">!</span>}
        </div>
        <p className="save-title">
          {phase === 'saving' && savingLabel}
          {phase === 'saved'  && savedLabel}
          {phase === 'error'  && 'Save failed'}
        </p>
        {phase === 'error' && (
          <>
            <p className="save-detail">{error}</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
              Dismiss
            </button>
          </>
        )}
        {phase === 'saved' && (
          <p className="save-detail">{savedDetail}</p>
        )}
      </div>
    </div>
  );
}
