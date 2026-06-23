interface Props {
  prefix?: string;
}

export function ConnectModal({ prefix = 'Mpix' }: Props) {
  return (
    <div className="save-overlay connect-overlay" role="dialog" aria-modal="true" aria-live="polite">
      <div className="save-card save-card--saving connect-card">
        <div className="save-icon" aria-hidden="true">
          <span className="save-spinner" />
        </div>
        <p className="save-title">Connecting</p>
        <p className="save-detail">Select <strong>{prefix}</strong> in the Bluetooth dialog.</p>
      </div>
    </div>
  );
}
