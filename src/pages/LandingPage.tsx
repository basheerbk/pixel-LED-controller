import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Hero } from '../components/landing/Hero';
import { Features } from '../components/landing/Features';
import { Gallery } from '../components/landing/Gallery';
import { About } from '../components/landing/About';
import { Footer } from '../components/landing/Footer';
import '../styles/landing.css';

const NAV_LINKS = [
  { href: '#features', label: 'Features' },
  { href: '#gallery', label: 'Gallery' },
  { href: '#about', label: 'About' },
] as const;

export function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [menuOpen, closeMenu]);

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-nav__inner">
          <Link to="/" className="landing-nav__brand" onClick={closeMenu}>
            <span className="landing-nav__logo" aria-hidden="true">◇</span>
            <span>Mpix</span>
          </Link>

          <nav className="landing-nav__links" aria-label="Page sections">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href}>{link.label}</a>
            ))}
          </nav>

          <Link
            to="/app"
            className="landing-btn landing-btn--primary landing-btn--sm landing-nav__cta"
          >
            <span className="landing-nav__cta-full">Launch Controller</span>
            <span className="landing-nav__cta-short" aria-hidden="true">Launch</span>
          </Link>

          <button
            type="button"
            className="landing-nav__toggle"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="landing-mobile-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="landing-nav__toggle-bar" aria-hidden="true" />
            <span className="landing-nav__toggle-bar" aria-hidden="true" />
            <span className="landing-nav__toggle-bar" aria-hidden="true" />
          </button>
        </div>

        <div
          id="landing-mobile-menu"
          className={`landing-mobile-menu ${menuOpen ? 'landing-mobile-menu--open' : ''}`}
          aria-hidden={!menuOpen}
        >
          <nav className="landing-mobile-menu__nav" aria-label="Mobile navigation">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} onClick={closeMenu}>
                {link.label}
              </a>
            ))}
            <Link to="/app" className="landing-btn landing-btn--primary" onClick={closeMenu}>
              Launch Controller
            </Link>
          </nav>
        </div>

        {menuOpen && (
          <button
            type="button"
            className="landing-mobile-menu__backdrop"
            aria-label="Close menu"
            onClick={closeMenu}
          />
        )}
      </header>

      <main>
        <Hero />
        <Features />
        <Gallery />
        <About />
      </main>

      <Footer />
    </div>
  );
}
