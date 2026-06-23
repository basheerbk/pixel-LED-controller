import { formatStripCapacity, MAX_LETTERS, MAX_PLAYLIST_ITEMS } from '../../config/brand';

const FEATURES = [
  {
    icon: '◈',
    title: 'Wireless Control',
    desc: 'Pair over Bluetooth Low Energy from Chrome or Edge. No Wi‑Fi, no cables — connect, enter your PIN, and control the sign.',
  },
  {
    icon: 'Aa',
    title: `${MAX_LETTERS} Letters · ${formatStripCapacity()} LEDs`,
    desc: 'One continuous strip on GPIO 32 with up to sixteen letter segments. Configure LED counts per letter in the strip map editor.',
  },
  {
    icon: '▣',
    title: 'Internal + Border Strips',
    desc: 'Drive the main sign on GPIO 32 and a shared border outline on GPIO 22. Sync border effects with letter sequences.',
  },
  {
    icon: '✦',
    title: 'Rich Effect Library',
    desc: 'Wave, comet, fire, twinkle, strobe, letter chase, and colour fusion — with live preview and timing controls.',
  },
  {
    icon: '▶',
    title: 'Autoplay Playlist',
    desc: `Save up to ${MAX_PLAYLIST_ITEMS} effects on the device and rotate them on a schedule. Playlist runs standalone and pauses while you connect.`,
  },
  {
    icon: '◉',
    title: 'Saved Effects & PIN',
    desc: 'Scenes and playlists persist in flash across power cycles. PIN-protected access keeps the sign secure in the field.',
  },
] as const;

export function Features() {
  return (
    <section className="landing-section" id="features">
      <div className="landing-section__inner">
        <header className="landing-section__header landing-fade-in">
          <p className="landing-section__eyebrow">Capabilities</p>
          <h2>Everything you need for professional signage</h2>
          <p className="landing-section__lead">
            Mpix pairs an ESP32 controller with a modern web app so installers can map letters,
            design effects, and schedule playlists without proprietary desktop software.
          </p>
        </header>
        <div className="landing-features">
          {FEATURES.map((f) => (
            <article key={f.title} className="landing-feature-card landing-fade-in">
              <span className="landing-feature-card__icon" aria-hidden="true">{f.icon}</span>
              <h3>{f.title}</h3>
              <p>{f.desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
