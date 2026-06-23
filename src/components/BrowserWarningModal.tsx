import { getBrowserWarningContent } from '../utils/browserSupport';

interface Props {
  open: boolean;
  onDismiss: () => void;
}

export function BrowserWarningModal({ open, onDismiss }: Props) {
  if (!open) return null;

  const content = getBrowserWarningContent();
  if (!content) return null;

  return (
    <div
      className="save-overlay browser-warn-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="browser-warn-title"
    >
      <div className="save-card save-card--error browser-warn-card">
        <div className="save-icon" aria-hidden="true">
          <span className="save-icon-err">!</span>
        </div>
        <p id="browser-warn-title" className="save-title">
          {content.title}
        </p>
        <p className="save-detail browser-warn-detail">{content.detail}</p>
        {content.note && (
          <p className="save-detail browser-warn-note">{content.note}</p>
        )}
        {content.actionHref && content.actionLabel ? (
          <a
            href={content.actionHref}
            className="btn btn--primary browser-warn-btn"
            target="_blank"
            rel="noopener noreferrer"
          >
            {content.actionLabel}
          </a>
        ) : null}
        <button type="button" className="btn btn--ghost browser-warn-btn" onClick={onDismiss}>
          Got it
        </button>
      </div>
    </div>
  );
}
