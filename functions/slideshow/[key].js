// /slideshow/<key> — private photo gallery with a full-screen slideshow (chronological or shuffled).
// Works with the slideshow key (view only, safe to share with family) or the guest list key.
// GET ?list=1 → JSON list; GET ?img=<id>&s=t|f → one image. Photos are added at /upload/<guest list key>.

import { keyRole, notFound, json, listSlides, serveSlide, PRIVATE_HEADERS, FONTS, BASE_CSS } from "../../lib/slides.js";

export async function onRequestGet({ request, env, params }) {
  if (!(await keyRole(params.key))) return notFound();
  const url = new URL(request.url);
  if (url.searchParams.has("img")) return serveSlide(env, url.searchParams.get("img"), url.searchParams.get("s") || "f");
  if (url.searchParams.has("list")) {
    try {
      return json({ photos: (await listSlides(env)).map(({ id, taken, w, h }) => ({ id, taken, w, h })) });
    } catch (e) {
      console.error("Slide list failed", e);
      return json({ error: "Couldn't load the photos." }, 500);
    }
  }
  return new Response(page(), { headers: { "Content-Type": "text/html; charset=utf-8", ...PRIVATE_HEADERS } });
}

export function onRequest() {
  return new Response("Method not allowed", { status: 405 });
}

function page() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Tristan's Scouting Journey</title>
${FONTS}
<style>${BASE_CSS}
  .controls { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 18px; }
  .seg { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .seg button { border: 0; border-radius: 0; }
  .seg button[aria-pressed="true"] { background: var(--navy); color: var(--on-navy); }
  select { font: 600 16px var(--body); padding: 11px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
  #play { font-size: 18px; padding: 14px 22px; }
  #pre { font-size: 15px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px; }
  .grid button { padding: 0; border: 0; aspect-ratio: 1; background: var(--line); overflow: hidden; border-radius: 6px; }
  .grid img { width: 100%; height: 100%; object-fit: cover; display: block; }

  #show { position: fixed; inset: 0; background: #000; z-index: 10; display: none; cursor: none; touch-action: none; }
  #show.on { display: block; }
  #show.ui { cursor: default; }
  #show img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; opacity: 0; transition: opacity 1.2s ease; }
  #show img.vis { opacity: 1; }
  #bar { position: absolute; left: 0; right: 0; bottom: 0; display: flex; gap: 10px; align-items: center; justify-content: center; flex-wrap: wrap;
    padding: 18px 16px calc(18px + env(safe-area-inset-bottom)); background: linear-gradient(transparent, rgba(0,0,0,.75)); color: #fff;
    opacity: 0; transition: opacity .3s; pointer-events: none; }
  #show.ui #bar { opacity: 1; pointer-events: auto; }
  #bar button { background: rgba(255,255,255,.14); color: #fff; border-color: rgba(255,255,255,.25); }
  #bar .count { font-size: 15px; opacity: .85; min-width: 90px; text-align: center; }
  #wait { position: absolute; top: 50%; left: 0; right: 0; text-align: center; color: #fff8; font-size: 15px; display: none; }
</style></head>
<body>
<header><h1>Tristan's Scouting Journey</h1><p id="sub">Loading photos…</p></header>
<main>
  <div class="controls">
    <button class="primary" id="play" disabled>▶ Play slideshow</button>
    <div class="seg" role="group" aria-label="Order">
      <button id="oChrono" aria-pressed="true">Chronological</button>
      <button id="oShuffle" aria-pressed="false">Shuffle</button>
    </div>
    <label class="muted">Each photo
      <select id="speed"><option value="4">4 sec</option><option value="6" selected>6 sec</option><option value="8">8 sec</option><option value="12">12 sec</option></select>
    </label>
    <button id="pre" disabled>Preload all photos</button>
  </div>
  <div class="grid" id="grid"></div>
</main>

<div id="show" aria-label="Slideshow">
  <img id="a" alt=""><img id="b" alt="">
  <div id="wait">Loading…</div>
  <div id="bar">
    <button id="prev" aria-label="Previous">◀</button>
    <button id="pause">❚❚ Pause</button>
    <button id="next" aria-label="Next">▶</button>
    <span class="count" id="count"></span>
    <button id="exit">Exit</button>
  </div>
</div>

<script>
(() => {
  const base = location.pathname;
  const $ = (id) => document.getElementById(id);
  const full = (id) => base + "?img=" + id + "&s=f";
  let photos = [];
  let shuffle = false;
  let order = [], pos = 0, timer = 0, playing = false, paused = false, front = $("a"), back = $("b");
  try { shuffle = localStorage.getItem("ss-shuffle") === "1"; $("speed").value = localStorage.getItem("ss-speed") || "6"; } catch {}

  const setOrderUi = () => { $("oChrono").setAttribute("aria-pressed", String(!shuffle)); $("oShuffle").setAttribute("aria-pressed", String(shuffle)); };
  setOrderUi();
  $("oChrono").onclick = () => { shuffle = false; setOrderUi(); try { localStorage.setItem("ss-shuffle", "0"); } catch {} };
  $("oShuffle").onclick = () => { shuffle = true; setOrderUi(); try { localStorage.setItem("ss-shuffle", "1"); } catch {} };
  $("speed").onchange = () => { try { localStorage.setItem("ss-speed", $("speed").value); } catch {} };

  async function load() {
    const r = await fetch(base + "?list=1", { cache: "no-store" });
    photos = (await r.json()).photos || [];
    return photos;
  }

  function years() {
    const ys = photos.map((p) => p.taken.slice(0, 4)).filter(Boolean).sort();
    return ys.length ? (ys[0] === ys[ys.length - 1] ? ys[0] : ys[0] + "–" + ys[ys.length - 1]) : "";
  }

  function renderGrid() {
    $("sub").textContent = photos.length ? photos.length + " photos" + (years() ? " · " + years() : "") : "No photos yet.";
    $("play").disabled = $("pre").disabled = !photos.length;
    const g = $("grid");
    g.textContent = "";
    photos.forEach((p, i) => {
      const b = document.createElement("button");
      b.title = p.taken ? p.taken.slice(0, 10) : "";
      const img = document.createElement("img");
      img.loading = "lazy"; img.alt = ""; img.src = base + "?img=" + p.id + "&s=t";
      b.append(img);
      b.onclick = () => start(i, false);
      g.append(b);
    });
  }

  const shuffled = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const makeOrder = (useShuffle) => useShuffle ? shuffled(photos.map((p) => p.id)) : photos.map((p) => p.id);

  // Preload cache of decoded images so each slide appears only once it's ready.
  const cache = new Map();
  function get(id) {
    if (!cache.has(id)) {
      const im = new Image();
      im.src = full(id);
      cache.set(id, im.decode().then(() => im.src, () => im.src));
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    return cache.get(id);
  }
  const ahead = () => { for (let k = 1; k <= 3; k++) if (order.length) get(order[(pos + k) % order.length]); };

  let showSeq = 0;
  async function showAt(p) {
    const seq = ++showSeq;
    pos = (p + order.length) % order.length;
    $("count").textContent = (pos + 1) + " / " + order.length;
    const t = setTimeout(() => { if (seq === showSeq) $("wait").style.display = "block"; }, 800);
    const src = await get(order[pos]);
    clearTimeout(t);
    $("wait").style.display = "none";
    if (seq !== showSeq || !playing) return;
    back.src = src;
    try { await back.decode(); } catch {}
    if (seq !== showSeq) return;
    back.classList.add("vis"); front.classList.remove("vis");
    [front, back] = [back, front];
    ahead();
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (!paused) timer = setTimeout(advance, (+$("speed").value || 6) * 1000);
  }

  async function advance() {
    if (pos + 1 >= order.length) {
      // End of a loop: pick up any newly uploaded photos, then start over (reshuffled if shuffling).
      try { await load(); renderGrid(); } catch {}
      if (!photos.length) return stop();
      order = makeOrder(shuffle);
      return showAt(0);
    }
    showAt(pos + 1);
  }

  let lock = null;
  async function start(i, useShuffle) {
    if (!photos.length) return;
    order = makeOrder(useShuffle);
    playing = true; paused = false;
    $("pause").textContent = "❚❚ Pause";
    front.classList.remove("vis"); back.classList.remove("vis");
    $("show").classList.add("on");
    poke();
    const el = document.documentElement;
    try { if (el.requestFullscreen) await el.requestFullscreen(); else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen(); } catch {}
    try { lock = await navigator.wakeLock?.request("screen"); } catch {}
    showAt(i);
  }

  function stop() {
    playing = false; showSeq++; clearTimeout(timer);
    $("show").classList.remove("on", "ui");
    try { lock?.release(); } catch {} lock = null;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (document.webkitFullscreenElement) document.webkitExitFullscreen?.();
  }

  function togglePause() {
    paused = !paused;
    $("pause").textContent = paused ? "▶ Play" : "❚❚ Pause";
    paused ? clearTimeout(timer) : schedule();
    poke();
  }

  // Show controls and cursor on activity, hide after a few seconds.
  let uiTimer = 0;
  function poke() { $("show").classList.add("ui"); clearTimeout(uiTimer); uiTimer = setTimeout(() => $("show").classList.remove("ui"), 3000); }

  $("play").onclick = () => start(0, shuffle);
  $("prev").onclick = (e) => { e.stopPropagation(); showAt(pos - 1); poke(); };
  $("next").onclick = (e) => { e.stopPropagation(); showAt(pos + 1); poke(); };
  $("pause").onclick = (e) => { e.stopPropagation(); togglePause(); };
  $("exit").onclick = (e) => { e.stopPropagation(); stop(); };
  $("show").addEventListener("mousemove", poke);

  // Touch: swipe left/right to change photo, tap to show controls.
  let tx = null, ty = null;
  $("show").addEventListener("touchstart", (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  $("show").addEventListener("touchend", (e) => {
    if (tx === null || e.target.closest("#bar")) { tx = null; return; }
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    tx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) showAt(pos + (dx < 0 ? 1 : -1));
    poke();
  });

  document.addEventListener("keydown", (e) => {
    if (!playing) return;
    if (e.key === "ArrowRight") { showAt(pos + 1); poke(); }
    else if (e.key === "ArrowLeft") { showAt(pos - 1); poke(); }
    else if (e.key === " ") { e.preventDefault(); togglePause(); }
    else if (e.key === "Escape") stop();
  });
  // Leaving full screen with Esc (or the browser's own control) also ends the slideshow.
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && playing) stop(); });
  document.addEventListener("visibilitychange", async () => {
    if (playing && document.visibilityState === "visible") { try { lock = await navigator.wakeLock?.request("screen"); } catch {} }
  });

  // Download every full-size photo into the browser cache, for a venue with shaky internet.
  $("pre").onclick = async () => {
    const btn = $("pre");
    btn.disabled = true;
    let done = 0, fail = 0, next = 0;
    const ids = photos.map((p) => p.id);
    const worker = async () => {
      while (next < ids.length) {
        const id = ids[next++];
        try { const r = await fetch(full(id)); if (!r.ok) throw 0; await r.blob(); } catch { fail++; }
        done++;
        btn.textContent = "Preloading… " + done + " / " + ids.length;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    btn.textContent = fail ? "Preloaded (" + fail + " failed, tap to retry)" : "✓ All photos preloaded";
    btn.disabled = false;
  };

  load().then(renderGrid).catch(() => { $("sub").textContent = "Couldn't load the photos. Refresh to try again."; });
})();
</script>
</body></html>`;
}
