# Tristan's Eagle Court of Honor — RSVP

RSVP page for Tristan Marcus Bond's Eagle Scout Court of Honor, Saturday, December 19, 2026, 1:00–3:00 PM at the Skokie Devonshire Theatre.

- `public/index.html` — the page guests see
- `functions/api/rsvp.js` — saves each RSVP (one per email; resubmitting updates it)
- `wrangler.toml` — Cloudflare Pages config, binds the D1 database `tristan-eagle-coh-rsvp` as `DB`
- `schema.sql` — the `rsvps` table (already created)

Hosted on Cloudflare Pages, deployed automatically from the `main` branch.

## Headcount

```sql
SELECT COUNT(*) AS replies, SUM(guests) AS attending FROM rsvps;
```

## Photo slideshow

- `/slideshow/<slideshow key>` — gallery plus full-screen slideshow (chronological or shuffled, 4–12 s per photo, preload button for shaky venue internet). The slideshow key is view-only and safe to share with family; the guest list key also works.
- `/upload/<guest list key>` — private uploader. The browser shrinks each photo to a 2560 px copy and a 480 px thumbnail, reads the date taken from EXIF, and uploads both to R2 under `slides/`. Re-uploading the same photo is skipped; ✕ removes one.
- No D1 table: the list comes from R2 object metadata (`lib/slides.js`).
