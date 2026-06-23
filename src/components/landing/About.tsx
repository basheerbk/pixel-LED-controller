import { Link } from 'react-router-dom';
import {
  formatStripCapacity,
  FIRMWARE_VERSION,
  MAX_LETTERS,
  MAX_PLAYLIST_ITEMS,
  PRODUCT_NAME,
  WEB_APP_VERSION,
} from '../../config/brand';

export function About() {
  return (
    <section className="landing-section" id="about">
      <div className="landing-section__inner landing-about">
        <div className="landing-about__content landing-fade-in">
          <p className="landing-section__eyebrow">About</p>
          <h2>{PRODUCT_NAME}</h2>
          <p className="landing-about__tagline">Professional LED solutions for businesses</p>
          <p>
            {PRODUCT_NAME} is a wireless LED signage controller built for installers and venue operators.
            Map each letter on a single internal strip, add border lighting, pick effects from the web app,
            and save effects that restore after power-off. Enable the playlist and the sign cycles through your
            chosen effects on its own — no phone connected.
          </p>
          <p className="landing-about__versions">
            Web app v{WEB_APP_VERSION} · Firmware v{FIRMWARE_VERSION}
          </p>
          <Link to="/app" className="landing-btn landing-btn--primary">
            Launch Controller
          </Link>
        </div>
        <div className="landing-about__stats landing-fade-in" aria-label="Product highlights">
          <div className="landing-stat">
            <span className="landing-stat__value">{formatStripCapacity()}</span>
            <span className="landing-stat__label">Max strip LEDs</span>
          </div>
          <div className="landing-stat">
            <span className="landing-stat__value">{MAX_LETTERS}</span>
            <span className="landing-stat__label">Letters supported</span>
          </div>
          <div className="landing-stat">
            <span className="landing-stat__value">{MAX_PLAYLIST_ITEMS}</span>
            <span className="landing-stat__label">Playlist effects</span>
          </div>
          <div className="landing-stat">
            <span className="landing-stat__value">BLE</span>
            <span className="landing-stat__label">Wireless control</span>
          </div>
        </div>
      </div>
    </section>
  );
}
