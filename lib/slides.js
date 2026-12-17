// Shared helpers for the photo slideshow (/slideshow/<key>) and its private uploader (/upload/<key>).
// Slideshow photos live in the same R2 bucket as guest uploads, under slides/:
//   slides/f/<hash>.jpg  full-screen copy (long edge 2560 px), customMetadata: taken, src, name, w, h
//   slides/t/<hash>.jpg  thumbnail (long edge 480 px)
// <hash> is the SHA-256 of the original file, so uploading the same photo twice is harmless.
// The repo is public, so only SHA-256s of the link keys live here.

export const GUEST_KEY_SHA256 = "90f7200c9b9e8894595fe0f57cd68dfc83a03f94b16f0971a4c2638988d8f055"; // guest list key: can upload
export const SLIDESHOW_KEY_SHA256 = "03797f37e07bccc7a2c23d9345f4906e6344319745a600e8089dfad493451370"; // view only

export const PRIVATE_HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
};

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Returns "upload" for the guest list key, "view" for the slideshow key, or null.
export async function keyRole(key) {
  key = String(key ?? "");
  if (!key || key.length > 100) return null;
  const h = await sha256Hex(key);
  if (sameHex(h, GUEST_KEY_SHA256)) return "upload";
  if (sameHex(h, SLIDESHOW_KEY_SHA256)) return "view";
  return null;
}

export const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain", ...PRIVATE_HEADERS } });

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...PRIVATE_HEADERS } });

export const isHash = (h) => /^[0-9a-f]{24}$/.test(String(h ?? ""));

// All slideshow photos: [{ h, taken, src, name, w, h2 }] sorted oldest first.
export async function listSlides(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.PHOTOS.list({ prefix: "slides/f/", include: ["customMetadata"], limit: 1000, cursor });
    for (const o of page.objects) {
      const m = o.customMetadata || {};
      const hash = o.key.slice("slides/f/".length).replace(/\.jpg$/, "");
      out.push({ id: hash, taken: m.taken || "", src: m.src || "", name: m.name || "", w: +m.w || 0, h: +m.h || 0 });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  out.sort((a, b) => (a.taken || "9999").localeCompare(b.taken || "9999") || a.name.localeCompare(b.name));
  return out;
}

// GET one image (s = "f" full or "t" thumb). Keys are content hashes, so the browser may cache forever.
export async function serveSlide(env, id, s) {
  if (!isHash(id) || (s !== "f" && s !== "t")) return notFound();
  const obj = await env.PHOTOS.get(`slides/${s}/${id}.jpg`);
  if (!obj) return notFound();
  return new Response(obj.body, {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(obj.size),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export const FONTS =
  '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;700&family=Source+Sans+3:wght@400;600&display=swap">';

export const BASE_CSS = `
  :root { --bg:#f3f5f9; --surface:#fff; --ink:#14213a; --muted:#55627a; --navy:#1b2d52; --gold:#b8892b; --line:#d9dfea; --error:#a3271f; --ok:#1f6b45; --on-navy:#fff;
    --display:"Barlow Condensed","Arial Narrow","Helvetica Neue",sans-serif; --body:"Source Sans 3","Segoe UI",system-ui,sans-serif; color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0d1424; --surface:#16213a; --ink:#e8ecf4; --muted:#a2adc2; --navy:#0a1120; --gold:#d9ad55; --line:#2a3756; --error:#f08a80; --ok:#7bd3a2; --on-navy:#f3f5f9; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.55 var(--body); }
  header { background: var(--navy); color: var(--on-navy); padding: 22px 16px; }
  header h1 { font: 700 clamp(28px, 6vw, 40px)/1.05 var(--display); margin: 0; letter-spacing: .01em; }
  header p { margin: 6px 0 0; opacity: .85; }
  main { max-width: 1100px; margin: 0 auto; padding: 20px 16px 48px; }
  button { font: 600 16px/1 var(--body); border-radius: 8px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); padding: 12px 16px; cursor: pointer; }
  button.primary { background: var(--gold); border-color: var(--gold); color: #14213a; }
  button:disabled { opacity: .5; cursor: default; }
  .muted { color: var(--muted); }
`;
