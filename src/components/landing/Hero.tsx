import { Link } from 'react-router-dom';
import { formatStripCapacity } from '../../config/brand';

export function Hero() {
  return (
    <section className="landing-hero" id="hero">
      <div className="landing-hero__glow" aria-hidden="true" />
      <div className="landing-hero__content landing-fade-in">
        <p className="landing-hero__eyebrow">Wireless LED Signage</p>
        <h1 className="landing-hero__title">
          Mpix
          <span className="landing-hero__subtitle">Smart LED Signage Control</span>
        </h1>
        <p className="landing-hero__desc">
          Control internal and border LED strips from your browser — design effects, build playlists,
          and let your sign rotate automatically. Up to {formatStripCapacity()} pixels on one wire,
          no desktop software required.
        </p>
        <div className="landing-hero__actions">
          <Link to="/app" className="landing-btn landing-btn--primary landing-btn--lg">
            Launch Controller
          </Link>
          <a href="#features" className="landing-btn landing-btn--ghost">
            Explore Features
          </a>
        </div>
      </div>
    </section>
  );
}
