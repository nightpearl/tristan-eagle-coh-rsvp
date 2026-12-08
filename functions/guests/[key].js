// /guests/<key> — private, live guest list for family. Anyone without the exact key gets a plain 404.
// The repo is public, so only the SHA-256 of the key lives here; the key itself is shared by link.
// Shows names, yes/no, party breakdown and messages. Emails are never shown.

const KEY_SHA256 = "90f7200c9b9e8894595fe0f57cd68dfc83a03f94b16f0971a4c2638988d8f055";

const PRIVATE_HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
};

const CATS = [
  { col: "n_scout", label: "Scout / Leader" },
  { col: "n_parent", label: "Scout Parent" },
  { col: "n_family", label: "Family" },
  { col: "n_friend", label: "Friend" },
];

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// D1 stores 'YYYY-MM-DD HH:MM:SS' in UTC; show it in Chicago time.
function when(utc) {
  const d = new Date(String(utc).replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", {
    timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

const notFound = () =>
  new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain", ...PRIVATE_HEADERS } });

export async function onRequestGet({ params, env }) {
  const key = String(params.key ?? "");
  if (!key || key.length > 100 || !sameHex(await sha256Hex(key), KEY_SHA256)) return notFound();

  let rows;
  let followups = [];
  try {
    ({ results: rows } = await env.DB.prepare(
      `SELECT first_name, last_name, attending, guests, n_scout, n_parent, n_family, n_friend,
              message, created_at, updated_at
       FROM rsvps
       ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE`
    ).all());
  } catch (e) {
    console.error("Guest list failed", e);
    return new Response("Couldn't load the guest list. Please try again in a minute.", {
      status: 500, headers: { "Content-Type": "text/plain", ...PRIVATE_HEADERS },
    });
  }

  // Follow-up list is added by hand in D1 (table "followups"); the page still works if it's missing.
  try {
    ({ results: followups } = await env.DB.prepare(
      `SELECT id, name, note, status, grp, created_at, updated_at FROM followups WHERE done = 0 ORDER BY name COLLATE NOCASE`
    ).all());
  } catch (e) {
    console.error("Follow-up list failed", e);
  }

  return new Response(render(rows, followups), {
    headers: { "Content-Type": "text/html; charset=utf-8", ...PRIVATE_HEADERS },
  });
}

const FOLLOW_STATUSES = ["", "pending", "yes", "no", "maybe"];

// POST /guests/<key>  body {"id": 3, "status": "yes"|"no"|"maybe"|""} — sets a follow-up's answer.
export async function onRequestPost({ params, env, request }) {
  const key = String(params.key ?? "");
  if (!key || key.length > 100 || !sameHex(await sha256Hex(key), KEY_SHA256)) return notFound();
  // Only accept saves made from this page.
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return notFound();

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...PRIVATE_HEADERS } });

  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
  const id = Number(body?.id);
  const status = String(body?.status ?? "");
  if (!Number.isInteger(id) || id < 1 || !FOLLOW_STATUSES.includes(status)) return json({ error: "Bad request" }, 400);

  try {
    const r = await env.DB.prepare(
      `UPDATE followups SET status = ?, updated_at = datetime('now') WHERE id = ? AND done = 0`
    ).bind(status, id).run();
    if (!r.meta?.changes) return json({ error: "Not found" }, 404);
  } catch (e) {
    console.error("Follow-up save failed", e);
    return json({ error: "Couldn't save" }, 500);
  }
  return json({ ok: true, status, saved: when(new Date().toISOString().slice(0, 19).replace("T", " ")) });
}

export function onRequest() {
  return notFound();
}

export function render(rows, followups = []) {
  const yes = rows.filter((r) => r.attending === 1);
  const no = rows.filter((r) => r.attending !== 1);
  const total = yes.reduce((t, r) => t + (r.guests || 0), 0);
  const byCat = CATS.map((c) => ({ ...c, n: yes.reduce((t, r) => t + (r[c.col] || 0), 0) }));
  const asOf = new Date().toLocaleString("en-US", {
    timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });

  const replied = (r) => {
    const changed = r.updated_at && r.updated_at !== r.created_at;
    return `${changed ? "Updated" : "Replied"} ${esc(when(changed ? r.updated_at : r.created_at))}`;
  };
  const msg = (r) => (r.message ? `<p class="msg">“${esc(r.message)}”</p>` : "");
  const search = (r) => esc(`${r.first_name} ${r.last_name} ${r.message ?? ""}`.toLowerCase());

  const yesCards = yes.map((r) => {
    const parts = CATS.filter((c) => r[c.col] > 0).map((c) => `<span class="chip" data-cat="${c.col}">${r[c.col]} ${esc(c.label)}</span>`).join("");
    const cats = CATS.filter((c) => r[c.col] > 0).map((c) => c.col).join(" ");
    return `<li class="card" data-s="${search(r)}" data-c="${cats}">
      <div class="top"><span class="name">${esc(r.first_name)} ${esc(r.last_name)}</span><span class="n" title="People in party">${r.guests}</span></div>
      <div class="chips">${parts}</div>${msg(r)}
      <p class="meta">${replied(r)}</p></li>`;
  }).join("");

  const noCards = no.map((r) => `<li class="card" data-s="${search(r)}">
      <div class="top"><span class="name">${esc(r.first_name)} ${esc(r.last_name)}</span></div>${msg(r)}
      <p class="meta">${replied(r)}</p></li>`).join("");

  const fCount = (s) => followups.filter((f) => (f.status || "") === s).length;
  const answeredSummary = `${fCount("yes")} yes · ${fCount("no")} no · ${fCount("maybe")} maybe`;
  const statusLabel = { "": "Not asked yet", pending: "Pending", yes: "Yes", no: "No", maybe: "Maybe" };
  const followCard = (f) => {
    const st = f.status || "";
    const opts = FOLLOW_STATUSES.map((s) => `<option value="${s}"${s === st ? " selected" : ""}>${statusLabel[s]}</option>`).join("");
    return `<li class="card follow" data-st="${st}" data-g="${f.grp === "leader" ? "leader" : ""}" data-s="${esc(`${f.name} ${f.note ?? ""}`.toLowerCase())}">
      <div class="top"><span class="name">${esc(f.name)}</span>
        <select class="fsel" data-id="${f.id}" aria-label="Answer for ${esc(f.name)}">${opts}</select></div>
      ${f.note ? `<p class="note">${esc(f.note)}</p>` : ""}
      <p class="meta fmeta">${f.updated_at && st ? `Marked ${esc(statusLabel[st])} ${esc(when(f.updated_at))}` : ""}</p></li>`;
  };
  // Once someone has an answer they drop off the to-ask list into a collapsed "Answered" list.
  // "Pending" = reminder emailed, waiting to hear back. They get their own visible group.
  const openFollow = followups.filter((f) => !f.status);
  const pending = followups.filter((f) => f.status === "pending");
  const answered = followups.filter((f) => f.status && f.status !== "pending");
  const pendingCards = pending.map(followCard).join("");
  // Troop leaders from the save-the-date email get their own group.
  const openLeaders = openFollow.filter((f) => f.grp === "leader");
  const openOthers = openFollow.filter((f) => f.grp !== "leader");
  const openCards = openOthers.map(followCard).join("");
  const leaderCards = openLeaders.map(followCard).join("");
  const answeredCards = answered.map(followCard).join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title>Guest List · Tristan's Eagle Court of Honor</title>
<link rel="icon" href="/favicon-32.png">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;700&family=Source+Sans+3:wght@400;600&display=swap">
<style>
  :root {
    --bg:#f3f5f9; --surface:#fff; --ink:#14213a; --muted:#55627a; --navy:#1b2d52; --gold:#b8892b;
    --gold-soft:#f2e4c2; --line:#d9dfea; --on-navy:#fff;
    --display:"Barlow Condensed","Arial Narrow",sans-serif; --body:"Source Sans 3","Segoe UI",system-ui,sans-serif;
    color-scheme: light;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0d1424; --surface:#16213a; --ink:#e8ecf4; --muted:#a2adc2; --navy:#0a1120; --gold:#d9ad55;
      --gold-soft:#3a3020; --line:#2a3756; --on-navy:#f3f5f9; color-scheme: dark; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.5 var(--body); -webkit-text-size-adjust:100%; }
  .wrap { max-width:720px; margin:0 auto; padding-inline:max(16px, env(safe-area-inset-left, 0px)); }
  header { background:var(--navy); color:var(--on-navy); border-bottom:6px solid var(--gold); }
  header .wrap { padding-block:28px 24px; }
  .eyebrow { font:600 12px/1 var(--body); letter-spacing:.16em; text-transform:uppercase; color:var(--gold); margin:0 0 10px; }
  h1 { font:700 clamp(32px,8vw,48px)/1 var(--display); text-transform:uppercase; margin:0; }
  .sub { margin:8px 0 0; opacity:.8; font-size:14px; }
  main .wrap { padding-block:20px 48px; display:grid; gap:24px; }
  .stats { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
  .stat { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
  .stat .v { font:700 30px/1 var(--display); }
  .stat .k { font-size:13px; color:var(--muted); margin-top:4px; }
  .stat.big { background:var(--gold-soft); border-color:transparent; }
  .cats { display:flex; flex-wrap:wrap; gap:8px; margin:-12px 0 0; }
  .cat { font:600 14px/1 var(--body); color:var(--ink); background:var(--surface); border:1px solid var(--line);
    border-radius:999px; padding:9px 14px; cursor:pointer; min-height:36px; }
  .cat b { font-weight:700; margin-left:4px; }
  .cat[aria-pressed=true] { background:var(--navy); border-color:var(--navy); color:var(--on-navy); }
  .cat:focus-visible { outline:2px solid var(--gold); outline-offset:2px; }
  .chip.on { background:var(--gold); color:#14213a; font-weight:600; }
  input[type=search] { width:100%; font:inherit; padding:10px 12px; border-radius:8px; border:1px solid var(--line);
    background:var(--surface); color:var(--ink); }
  h2 { font:700 24px/1.1 var(--display); text-transform:uppercase; letter-spacing:.03em; margin:0 0 10px; }
  h2 small { font:600 15px var(--body); color:var(--muted); text-transform:none; letter-spacing:0; margin-left:6px; }
  ul { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
  .top { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
  .name { font-weight:600; font-size:17px; }
  .n { flex:none; min-width:32px; text-align:center; font:700 18px/1.6 var(--display); background:var(--navy);
    color:var(--on-navy); border-radius:999px; padding:0 8px; }
  .chips { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
  .chip { font-size:13px; background:var(--gold-soft); border-radius:999px; padding:2px 10px; }
  .msg { margin:8px 0 0; font-style:italic; overflow-wrap:anywhere; white-space:pre-line; }
  .meta { margin:6px 0 0; font-size:12px; color:var(--muted); }
  .empty { color:var(--muted); }
  .follow { border-left:4px solid var(--gold); }
  .note { margin:6px 0 0; font-size:15px; color:var(--muted); overflow-wrap:anywhere; }
  .fsel { flex:none; font:600 15px var(--body); color:var(--ink); background:var(--surface); border:1px solid var(--line);
    border-radius:8px; padding:6px 8px; min-height:36px; }
  .follow[data-st=yes] { border-left-color:#2f8f4e; } .follow[data-st=yes] .fsel { background:#2f8f4e; color:#fff; border-color:#2f8f4e; }
  .follow[data-st=no] { border-left-color:#b23b3b; } .follow[data-st=no] .fsel { background:#b23b3b; color:#fff; border-color:#b23b3b; }
  .follow[data-st=pending] { border-left-color:var(--muted); border-style:dashed solid dashed dashed; }
  .follow[data-st=pending] .fsel { background:var(--gold-soft); border-color:var(--gold); }
  #follow-sec h3.pend-h { margin-top:24px; color:var(--ink); }
  .follow[data-st=maybe] { border-left-color:var(--navy); } .follow[data-st=maybe] .fsel { background:var(--navy); color:var(--on-navy); border-color:var(--navy); }
  .fmeta:empty { display:none; }
  #follow-sec h3 { font:600 13px/1 var(--body); letter-spacing:.12em; text-transform:uppercase; color:var(--muted); margin:16px 0 8px; }
  #follow-sec h3 small { font-size:13px; letter-spacing:0; margin-left:4px; }
  #follow-sec h2 + h3 { margin-top:4px; }
  .answered { margin-top:16px; }
  .answered summary { cursor:pointer; font:700 18px/1.2 var(--display); text-transform:uppercase; letter-spacing:.03em;
    color:var(--muted); padding:8px 0; }
  .answered summary small { font:600 14px var(--body); text-transform:none; letter-spacing:0; margin-left:6px; }
  .answered ul { margin-top:8px; }
  .fmeta.err { color:#b23b3b; }
  footer { color:var(--muted); font-size:13px; }
  @media print { input[type=search] { display:none; } .card { break-inside:avoid; } header { border-bottom-width:2px; } }
</style>
</head>
<body>
<header><div class="wrap">
  <p class="eyebrow">Family only · please don't share</p>
  <h1>Guest List</h1>
  <p class="sub">Tristan's Eagle Court of Honor · Sat Dec 19, 1:00–3:00 PM · Skokie Devonshire Theatre<br>As of ${esc(asOf)} Central. Refresh for the latest.</p>
</div></header>
<main><div class="wrap">
  <section class="stats" aria-label="Headcount">
    <div class="stat big"><div class="v">${total}</div><div class="k">People coming</div></div>
    <div class="stat"><div class="v">${yes.length}</div><div class="k">Households coming</div></div>
    <div class="stat"><div class="v">${no.length}</div><div class="k">Can't make it</div></div>
  </section>
  <div class="cats" role="group" aria-label="Filter by group">
    <button type="button" class="cat" data-cat="" aria-pressed="true">All <b>${total}</b></button>
    ${byCat.map((c) => `<button type="button" class="cat" data-cat="${c.col}" aria-pressed="false">${esc(c.label)} <b>${c.n}</b></button>`).join("")}
  </div>
  <input type="search" id="q" placeholder="Search names or messages" aria-label="Search names or messages">
  <section><h2>Coming <small id="yes-sum" data-all="${yes.length} households · ${total} people">${yes.length} households · ${total} people</small></h2>
    ${yes.length ? `<ul>${yesCards}</ul>` : `<p class="empty">No one yet.</p>`}</section>
  <section id="no-sec"><h2>Can't make it <small>${no.length}</small></h2>
    ${no.length ? `<ul>${noCards}</ul>` : `<p class="empty">No declines.</p>`}</section>
  <section id="follow-sec"><h2>Follow up <small id="f-open">${openFollow.length} to ask</small></h2>
    <h3>Family &amp; friends <small id="f-n-other">${openOthers.length}</small></h3>
    <ul id="f-list">${openCards}</ul>
    <h3>Troop leaders <small id="f-n-leader">${openLeaders.length}</small></h3>
    <ul id="f-list-leader">${leaderCards}</ul>
    <p class="empty" id="f-empty"${openFollow.length ? " hidden" : ""}>No one left to follow up with.</p>
    <h3 class="pend-h">Pending · emailed, waiting to hear back <small id="f-n-pend">${pending.length}</small></h3>
    <ul id="f-pend-list">${pendingCards}</ul>
    <details class="answered"${answered.length ? "" : " hidden"} id="f-ans">
      <summary>Answered <small id="f-sum">${answeredSummary}</small></summary>
      <ul id="f-ans-list">${answeredCards}</ul>
    </details></section>
  <footer>Live from the RSVP site. Emails are kept private and not shown here.</footer>
</div></main>
<script>
  const q = document.getElementById("q");
  const btns = document.querySelectorAll(".cat");
  const sum = document.getElementById("yes-sum");
  const noSec = document.getElementById("no-sec");
  let cat = "";
  function apply() {
    const t = q.value.trim().toLowerCase();
    document.querySelectorAll(".card").forEach((c) => {
      const inCat = !cat || (c.dataset.c || "").split(" ").includes(cat);
      c.hidden = !inCat || (t && !c.dataset.s.includes(t));
    });
    // Declines have no group, so hide them while a group is picked.
    noSec.hidden = !!cat;
    document.getElementById("follow-sec").hidden = !!cat;
    const b = document.querySelector('.cat[data-cat="' + cat + '"]');
    document.querySelectorAll(".chip").forEach((ch) => ch.classList.toggle("on", !!cat && ch.dataset.cat === cat));
    if (!cat) { sum.textContent = sum.dataset.all; return; }
    const n = document.querySelectorAll('.card[data-c~="' + cat + '"]').length;
    sum.textContent = n + (n === 1 ? " household · " : " households · ") + b.querySelector("b").textContent + " " + b.firstChild.textContent.trim();
  }
  btns.forEach((b) => b.addEventListener("click", () => {
    cat = b.dataset.cat === cat ? "" : b.dataset.cat;
    btns.forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.cat === cat)));
    apply();
  }));
  q.addEventListener("input", apply);

  // Follow-up answers save as soon as one is picked.
  const fLabel = { "": "Not asked yet", pending: "Pending", yes: "Yes", no: "No", maybe: "Maybe" };
  function fSummary() {
    const n = (s) => document.querySelectorAll('.follow[data-st="' + s + '"]').length;
    document.getElementById("f-open").textContent = n("") + " to ask";
    document.getElementById("f-n-other").textContent = document.getElementById("f-list").children.length;
    document.getElementById("f-n-leader").textContent = document.getElementById("f-list-leader").children.length;
    document.getElementById("f-n-pend").textContent = n("pending");
    document.getElementById("f-empty").hidden = n("") > 0;
    document.getElementById("f-sum").textContent = n("yes") + " yes · " + n("no") + " no · " + n("maybe") + " maybe";
    document.getElementById("f-ans").hidden = n("yes") + n("no") + n("maybe") === 0;
  }
  // Move a card to the right list, keeping each list in name order.
  function place(card) {
    const st = card.dataset.st;
    const list = document.getElementById(st === "pending" ? "f-pend-list" : st ? "f-ans-list" : card.dataset.g === "leader" ? "f-list-leader" : "f-list");
    const name = card.querySelector(".name").textContent.toLowerCase();
    const after = [...list.children].find((c) => c !== card && c.querySelector(".name").textContent.toLowerCase() > name);
    list.insertBefore(card, after || null);
  }
  document.querySelectorAll(".fsel").forEach((sel) => {
    let prev = sel.value;
    sel.addEventListener("change", async () => {
      const card = sel.closest(".follow");
      const meta = card.querySelector(".fmeta");
      meta.classList.remove("err");
      meta.textContent = "Saving…";
      sel.disabled = true;
      try {
        const res = await fetch(location.pathname, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: Number(sel.dataset.id), status: sel.value }),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.ok) throw new Error(out.error || "Couldn't save");
        prev = sel.value;
        card.dataset.st = sel.value;
        meta.textContent = sel.value ? "Marked " + fLabel[sel.value] + " " + out.saved : "";
        place(card);
        fSummary();
      } catch (e) {
        sel.value = prev;
        meta.classList.add("err");
        meta.textContent = "Couldn't save. Check your connection and try again.";
      } finally {
        sel.disabled = false;
      }
    });
  });
</script>
</body>
</html>`;
}
