import { usePwaInstall } from '../hooks/usePwaInstall';

export function InstallPrompt() {
  const { canInstall, installed, install } = usePwaInstall();

  if (installed) {
    return (
      <p className="hint hint--ok install-prompt__hint">
        Running as an installed app.
      </p>
    );
  }

  if (!canInstall) return null;

  return (
    <div className="install-prompt">
      <p className="install-prompt__text">
        Install Mpix on this device for quick access from your home screen.
      </p>
      <button type="button" className="btn btn--secondary install-prompt__btn" onClick={() => void install()}>
        Install app
      </button>
    </div>
  );
}
