// /upload/<guest-list key> — private uploader for the slideshow. Only the guest list key works here.
// The browser does the heavy lifting: it hashes each original, reads the date it was taken (EXIF),
// and shrinks it to a 2560 px full-screen copy plus a 480 px thumbnail before uploading those two JPEGs.
// POST multipart (id, full, thumb, taken, src, name, w, h) stores one photo; POST JSON {remove: id} deletes one.
// GET ?list=1 → JSON list; GET ?img=<id>&s=t|f → one image.

import { keyRole, notFound, json, isHash, listSlides, serveSlide, PRIVATE_HEADERS, FONTS, BASE_CSS } from "../../lib/slides.js";

const MAX_FULL = 10 * 1024 * 1024;
const MAX_THUMB = 1024 * 1024;

const isJpeg = async (file) => {
  const b = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
};

export async function onRequestGet({ request, env, params }) {
  if ((await keyRole(params.key)) !== "upload") return notFound();
  const url = new URL(request.url);
  if (url.searchParams.has("img")) return serveSlide(env, url.searchParams.get("img"), url.searchParams.get("s") || "t");
  if (url.searchParams.has("list")) {
    try {
      return json({ photos: await listSlides(env) });
    } catch (e) {
      console.error("Slide list failed", e);
      return json({ error: "Couldn't load the photo list." }, 500);
    }
  }
  return new Response(page(), { headers: { "Content-Type": "text/html; charset=utf-8", ...PRIVATE_HEADERS } });
}

export async function onRequestPost({ request, env, params }) {
  if ((await keyRole(params.key)) !== "upload") return notFound();

  if ((request.headers.get("Content-Type") || "").includes("application/json")) {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
    if (!isHash(body.remove)) return json({ error: "Bad request" }, 400);
    await env.PHOTOS.delete([`slides/f/${body.remove}.jpg`, `slides/t/${body.remove}.jpg`]);
    return json({ ok: true });
  }

  let form;
  try { form = await request.formData(); } catch { return json({ error: "Upload didn't come through." }, 400); }
  const id = String(form.get("id") ?? "");
  const full = form.get("full");
  const thumb = form.get("thumb");
  if (!isHash(id)) return json({ error: "Bad photo id." }, 400);
  if (!full || typeof full === "string" || !thumb || typeof thumb === "string") return json({ error: "Missing image." }, 400);
  if (full.size > MAX_FULL || thumb.size > MAX_THUMB) return json({ error: "Image too large." }, 400);
  if (!(await isJpeg(full)) || !(await isJpeg(thumb))) return json({ error: "Not a JPEG." }, 400);

  const taken = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(String(form.get("taken"))) ? String(form.get("taken")) : "";
  const src = form.get("src") === "exif" ? "exif" : "file";
  const name = String(form.get("name") ?? "").slice(0, 200);
  const w = String(Math.max(0, Math.min(10000, parseInt(form.get("w"), 10) || 0)));
  const h = String(Math.max(0, Math.min(10000, parseInt(form.get("h"), 10) || 0)));

  try {
    await env.PHOTOS.put(`slides/t/${id}.jpg`, thumb.stream(), { httpMetadata: { contentType: "image/jpeg" } });
    await env.PHOTOS.put(`slides/f/${id}.jpg`, full.stream(), {
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { taken, src, name, w, h },
    });
    return json({ ok: true });
  } catch (e) {
    console.error("Slide upload failed", e);
    return json({ error: "Couldn't save that photo." }, 500);
  }
}

export function onRequest() {
  return new Response("Method not allowed", { status: 405 });
}

function page() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Upload slideshow photos</title>
${FONTS}
<style>${BASE_CSS}
  .drop { border: 2px dashed var(--line); border-radius: 12px; background: var(--surface); padding: 28px 16px; text-align: center; }
  .drop.over { border-color: var(--gold); }
  .drop .btns { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; margin-top: 14px; }
  .bar { height: 12px; background: var(--line); border-radius: 6px; overflow: hidden; margin: 18px 0 8px; }
  .bar > div { height: 100%; width: 0; background: var(--gold); transition: width .2s; }
  #status { font-weight: 600; }
  #problems { color: var(--error); font-size: 15px; white-space: pre-line; }
  h2 { font: 700 26px/1.1 var(--display); margin: 32px 0 10px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 6px; }
  .cell { position: relative; aspect-ratio: 1; background: var(--line); border-radius: 6px; overflow: hidden; }
  .cell img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .cell button { position: absolute; top: 4px; right: 4px; padding: 4px 8px; font-size: 14px; background: rgba(0,0,0,.6); color: #fff; border: 0; }
  .cell .d { position: absolute; left: 0; right: 0; bottom: 0; font-size: 11px; padding: 2px 5px; background: rgba(0,0,0,.55); color: #fff; }
  .cell .d.file { background: rgba(163,39,31,.75); }
</style></head>
<body>
<header><h1>Upload slideshow photos</h1><p>Private page. Photos are shrunk on this computer before they upload.</p></header>
<main>
  <div class="drop" id="drop">
    <div>Drag photos or an unzipped folder here, or</div>
    <div class="btns">
      <button class="primary" id="pickFiles">Choose photos</button>
      <button id="pickFolder">Choose a folder</button>
    </div>
    <input type="file" id="files" accept="image/*,.heic,.heif" multiple hidden>
    <input type="file" id="folder" webkitdirectory multiple hidden>
    <p class="muted" style="margin:14px 0 0;font-size:15px">Videos are skipped. Photos already uploaded are skipped, so it's safe to run again.
    HEIC (iPhone) photos only work in Safari.</p>
  </div>
  <div class="bar"><div id="fill"></div></div>
  <div id="status" class="muted">Nothing uploading.</div>
  <div id="problems"></div>

  <h2 id="countHead">Uploaded photos</h2>
  <p class="muted" style="font-size:15px;margin-top:0">Oldest first. A red date means the photo had no "date taken" and was placed by file date. Tap ✕ to remove one.</p>
  <div class="grid" id="grid"></div>
</main>
<script>
(() => {
  const base = location.pathname;
  const $ = (id) => document.getElementById(id);
  let existing = new Set();
  let busy = false;

  // ---------- list ----------
  async function refresh() {
    const r = await fetch(base + "?list=1", { cache: "no-store" });
    const { photos = [] } = await r.json();
    existing = new Set(photos.map((p) => p.id));
    $("countHead").textContent = "Uploaded photos (" + photos.length + ")";
    const g = $("grid");
    g.textContent = "";
    for (const p of photos) {
      const c = document.createElement("div");
      c.className = "cell";
      const img = document.createElement("img");
      img.loading = "lazy"; img.alt = p.name; img.src = base + "?img=" + p.id + "&s=t";
      const x = document.createElement("button");
      x.textContent = "✕"; x.title = "Remove " + p.name;
      x.onclick = async () => {
        if (!confirm("Remove " + (p.name || "this photo") + " from the slideshow?")) return;
        await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ remove: p.id }) });
        existing.delete(p.id); c.remove();
        $("countHead").textContent = "Uploaded photos (" + existing.size + ")";
      };
      const d = document.createElement("div");
      d.className = "d" + (p.src === "file" ? " file" : "");
      d.textContent = p.taken ? p.taken.slice(0, 10) : "no date";
      c.append(img, x, d);
      g.append(c);
    }
  }

  // ---------- EXIF date taken ----------
  function exifDate(buf) {
    const u = new Uint8Array(buf);
    const n = Math.min(u.length, 4 * 1024 * 1024);
    for (let i = 0; i < n - 14; i++) {
      if (u[i] !== 0x45 || u[i+1] !== 0x78 || u[i+2] !== 0x69 || u[i+3] !== 0x66 || u[i+4] !== 0 || u[i+5] !== 0) continue;
      const t = i + 6;
      const le = u[t] === 0x49 && u[t+1] === 0x49, be = u[t] === 0x4d && u[t+1] === 0x4d;
      if (!le && !be) continue;
      try {
        const dv = new DataView(buf);
        const u16 = (o) => dv.getUint16(t + o, le), u32 = (o) => dv.getUint32(t + o, le);
        const str = (o, len) => { let s = ""; for (let k = 0; k < len; k++) { const ch = u[t + o + k]; if (!ch) break; s += String.fromCharCode(ch); } return s; };
        const readIfd = (off) => {
          const tags = {};
          const cnt = u16(off);
          for (let k = 0; k < cnt; k++) {
            const e = off + 2 + k * 12;
            const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
            tags[tag] = type === 2 ? str(count > 4 ? u32(e + 8) : e + 8, count) : u32(e + 8);
          }
          return tags;
        };
        const ifd0 = readIfd(u32(4));
        const ex = ifd0[0x8769] ? readIfd(ifd0[0x8769]) : {};
        const raw = ex[0x9003] || ex[0x9004] || ifd0[0x0132];
        const m = /^(\\d{4}):(\\d{2}):(\\d{2}) (\\d{2}):(\\d{2}):(\\d{2})/.exec(raw || "");
        if (m && m[1] !== "0000") return m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":" + m[6];
      } catch (e) {}
      return "";
    }
    return "";
  }
  const localIso = (ms) => { const d = new Date(ms); const p = (x) => String(x).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth()+1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()); };

  // ---------- resize ----------
  async function decode(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  function shrink(img, maxEdge, q) {
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    const s = Math.min(1, maxEdge / Math.max(w0, h0));
    const w = Math.round(w0 * s), h = Math.round(h0 * s);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    return new Promise((res, rej) => c.toBlob((b) => { c.width = c.height = 0; b ? res({ blob: b, w, h }) : rej(new Error("encode")); }, "image/jpeg", q));
  }

  async function hashOf(buf) {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
    return [...d.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function send(fd) {
    let last = new Error("upload failed");
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
      let r;
      try { r = await fetch(base, { method: "POST", body: fd }); }
      catch (e) { last = new Error("network error"); continue; }
      if (r.ok) return;
      if (r.status < 500) throw new Error((await r.json().catch(() => ({}))).error || "rejected");
      last = new Error("server error " + r.status);
    }
    throw last;
  }

  async function processOne(file) {
    const buf = await file.arrayBuffer();
    const id = await hashOf(buf);
    if (existing.has(id)) return "skip";
    let taken = exifDate(buf), src = "exif";
    if (!taken) { taken = localIso(file.lastModified || Date.now()); src = "file"; }
    let img;
    try { img = await decode(file); }
    catch { throw new Error(/\\.hei[cf]$/i.test(file.name) ? "HEIC photo — open this page in Safari to upload it" : "couldn't read this image"); }
    const full = await shrink(img, 2560, 0.85);
    const thumb = await shrink(img, 480, 0.75);
    const fd = new FormData();
    fd.append("id", id); fd.append("taken", taken); fd.append("src", src);
    fd.append("name", file.webkitRelativePath || file.name);
    fd.append("w", full.w); fd.append("h", full.h);
    fd.append("full", full.blob, "full.jpg"); fd.append("thumb", thumb.blob, "thumb.jpg");
    await send(fd);
    existing.add(id);
    return "ok";
  }

  const isImage = (f) => (f.type && f.type.startsWith("image/")) || /\\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name);

  async function run(fileList) {
    if (busy) return;
    const all = [...fileList].filter((f) => !f.name.startsWith("."));
    const files = all.filter(isImage);
    const skippedOther = all.length - files.length;
    if (!files.length) { $("status").textContent = "No photos found in that selection."; return; }
    busy = true;
    let lock = null;
    try { lock = await navigator.wakeLock?.request("screen"); } catch {}
    $("problems").textContent = "";
    let done = 0, ok = 0, skip = 0;
    const problems = [];
    const show = () => {
      $("fill").style.width = (100 * done / files.length) + "%";
      $("status").textContent = (done < files.length ? "Uploading… " : "Done. ") + done + " of " + files.length +
        " · " + ok + " uploaded · " + skip + " already there" + (problems.length ? " · " + problems.length + " problems" : "") +
        (skippedOther ? " · " + skippedOther + " non-photos skipped" : "");
    };
    show();
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const f = files[next++];
        try { (await processOne(f)) === "skip" ? skip++ : ok++; }
        catch (e) { problems.push((f.webkitRelativePath || f.name) + ": " + e.message); }
        done++; show();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    $("problems").textContent = problems.join("\\n");
    try { await lock?.release(); } catch {}
    busy = false;
    refresh();
  }

  window.addEventListener("beforeunload", (e) => { if (busy) { e.preventDefault(); e.returnValue = ""; } });
  $("pickFiles").onclick = () => $("files").click();
  $("pickFolder").onclick = () => $("folder").click();
  $("files").onchange = (e) => { run(e.target.files); e.target.value = ""; };
  $("folder").onchange = (e) => { run(e.target.files); e.target.value = ""; };

  // Drag & drop, including whole folders.
  const drop = $("drop");
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = async (e) => {
    e.preventDefault(); drop.classList.remove("over");
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!entries.length) return run(e.dataTransfer.files);
    const out = [];
    const walk = async (entry, path) => {
      if (entry.isFile) {
        const f = await new Promise((res, rej) => entry.file(res, rej));
        out.push(f);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do {
          batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          for (const b of batch) await walk(b, path + entry.name + "/");
        } while (batch.length);
      }
    };
    for (const en of entries) await walk(en, "");
    run(out);
  };

  refresh();
})();
</script>
</body></html>`;
}
