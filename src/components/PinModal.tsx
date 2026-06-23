import { useCallback, useRef, useState } from 'react';

interface Props {
  open: boolean;
  busy: boolean;
  error: string;
  onSubmit: (pin: string) => void;
}

export function PinModal({ open, busy, error, onSubmit }: Props) {
  const [pin, setPin] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (pin.length < 4 || busy) return;
      onSubmit(pin);
    },
    [pin, busy, onSubmit],
  );

  if (!open) return null;

  return (
    <div className="save-overlay pin-overlay" role="dialog" aria-modal="true" aria-labelledby="pin-title">
      <form className="save-card pin-card" onSubmit={handleSubmit}>
        <p id="pin-title" className="save-title">
          Sign PIN
        </p>
        <input
          ref={inputRef}
          className="pin-input"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          maxLength={8}
          value={pin}
          disabled={busy}
          autoFocus
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          aria-label="Sign PIN"
        />
        {error && <p className="hint hint--error pin-error">{error}</p>}
        <button type="submit" className="btn btn--primary pin-submit" disabled={busy || pin.length < 4}>
          {busy ? 'Checking' : 'Unlock'}
        </button>
      </form>
    </div>
  );
}
