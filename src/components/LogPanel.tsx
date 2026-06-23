interface Props {
  lines: string[];
  onClear: () => void;
  hidden?: boolean;
}

export function LogPanel({ lines, onClear, hidden }: Props) {
  if (hidden) return null;
  return (
    <section className="card card--log">
      <div className="log-header">
        <h2>Log</h2>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClear}>
          Clear
        </button>
      </div>
      <pre className="log">{lines.join('\n')}</pre>
    </section>
  );
}
