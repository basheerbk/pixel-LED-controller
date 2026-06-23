const INSTALLATIONS = [
  { title: 'Retail Storefront', location: 'Mumbai, India', gradient: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)' },
  { title: 'Restaurant Sign', location: 'Pune, India', gradient: 'linear-gradient(135deg, #f59e0b 0%, #ef4444 100%)' },
  { title: 'Office Reception', location: 'Bangalore, India', gradient: 'linear-gradient(135deg, #10b981 0%, #3dd6c6 100%)' },
  { title: 'Event Venue', location: 'Delhi, India', gradient: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)' },
  { title: 'Hotel Entrance', location: 'Hyderabad, India', gradient: 'linear-gradient(135deg, #06b6d4 0%, #3b82f6 100%)' },
  { title: 'Showroom Display', location: 'Chennai, India', gradient: 'linear-gradient(135deg, #a855f7 0%, #f43f5e 100%)' },
] as const;

export function Gallery() {
  return (
    <section className="landing-section landing-section--alt" id="gallery">
      <div className="landing-section__inner">
        <header className="landing-section__header landing-fade-in">
          <p className="landing-section__eyebrow">Installations</p>
          <h2>Built for real-world signage</h2>
          <p className="landing-section__lead">
            From storefronts to venues — Mpix drives each letter on one strip, outlines with border
            lighting, and keeps your playlist running after you leave.
          </p>
        </header>
        <div className="landing-gallery">
          {INSTALLATIONS.map((item) => (
            <figure key={item.title} className="landing-gallery__card landing-fade-in">
              <div
                className="landing-gallery__image"
                style={{ background: item.gradient }}
                role="img"
                aria-label={`${item.title} installation placeholder`}
              />
              <figcaption>
                <strong>{item.title}</strong>
                <span>{item.location}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
