import { Link } from 'react-router-dom';
import {
  FIRMWARE_VERSION,
  PRODUCT_NAME,
  WEB_APP_VERSION,
} from '../../config/brand';

const FOOTER_LINKS = [
  { href: '#features', label: 'Features' },
  { href: '#gallery', label: 'Gallery' },
  { href: '#about', label: 'About' },
] as const;

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="landing-footer">
      <div className="landing-footer__inner">
        <div className="landing-footer__grid">
          <div className="landing-footer__brand">
            <Link to="/" className="landing-footer__logo-link">
              <span className="landing-footer__logo" aria-hidden="true">◇</span>
              <span className="landing-footer__name">{PRODUCT_NAME}</span>
            </Link>
            <p className="landing-footer__tagline">
              Smart wireless LED signage — internal strip, border lighting, and autoplay playlists.
            </p>
          </div>

          <nav className="landing-footer__col" aria-label="Page navigation">
            <h3 className="landing-footer__heading">Explore</h3>
            <ul className="landing-footer__links">
              {FOOTER_LINKS.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </nav>

          <nav className="landing-footer__col" aria-label="Product">
            <h3 className="landing-footer__heading">Product</h3>
            <ul className="landing-footer__links">
              <li>
                <Link to="/app">Launch Controller</Link>
              </li>
              <li>
                <span className="landing-footer__muted">Web app v{WEB_APP_VERSION}</span>
              </li>
              <li>
                <span className="landing-footer__muted">Firmware v{FIRMWARE_VERSION}</span>
              </li>
            </ul>
          </nav>

          <div className="landing-footer__col landing-footer__cta-col">
            <h3 className="landing-footer__heading">Get started</h3>
            <p className="landing-footer__cta-text">
              Pair your {PRODUCT_NAME} sign over Bluetooth, enter your PIN, and start designing effects in minutes.
            </p>
            <Link to="/app" className="landing-btn landing-btn--primary landing-btn--sm">
              Open Controller
            </Link>
          </div>
        </div>

        <div className="landing-footer__bar">
          <p className="landing-footer__copy">
            &copy; {year} {PRODUCT_NAME}. All rights reserved.
          </p>
          <p className="landing-footer__note">
            Requires Chrome or Edge with Web Bluetooth support.
          </p>
        </div>
      </div>
    </footer>
  );
}
