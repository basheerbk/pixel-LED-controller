import { useEffect, useState } from 'react';
import { SignageClient } from '../ble/SignageClient';

interface Props {
  client: SignageClient;
  connected: boolean;
  onConnect: (name: string) => Promise<void>;
  onDisconnect: () => void;
  onConnectingChange?: (connecting: boolean) => void;
}

export function ConnectionPanel({
  client, connected, onConnect, onDisconnect, onConnectingChange,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('');

  useEffect(() => {
    client.onBusyChange = setBusy;
    return () => {
      client.onBusyChange = null;
    };
  }, [client]);

  const handleConnect = async () => {
    setError(null);
    setConnecting(true);
    onConnectingChange?.(true);
    try {
      // Always allow any Nordic UART device per UX requirement.
      const name = await client.connect('Mpix', true);
      setDeviceName(name);
      await onConnect(name);
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg);
      setDeviceName('');
      // Ensure transport and UI state stay aligned on any connect/hydrate failure.
      await client.disconnect().catch(() => {});
      onDisconnect();
    } finally {
      setConnecting(false);
      onConnectingChange?.(false);
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    await client.disconnect();
    setDeviceName('');
    onDisconnect();
  };

  return (
    <section className="card">
      <h2>Connection</h2>
      <p className="hint">Use Chrome or Edge with Bluetooth on. Pick Mpix in the dialog.</p>
      <div className="actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={connected || busy || connecting}
          onClick={handleConnect}
        >
          {connecting ? 'Connecting' : 'Connect'}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={!connected || connecting}
          onClick={handleDisconnect}
        >
          Disconnect
        </button>
      </div>
      {error && <p className="hint hint--error">{error}</p>}
      <p className="device-label">
        {connected ? deviceName : connecting ? 'Connecting' : 'Not connected'}
      </p>
    </section>
  );
}
