/* B_RStudios Launcher — state, router, live server search, in-app browser */
const KEY = "brstudios-launcher:v1";

const DEFAULTS = {
  prefs: {
    theme: "dark",
    accent: "#7c5cff",
    motion: "full",
    density: "comfortable",
    glass: true,
    start: "app://discover",
    zoom: 100,
    restore: true,
    regionMode: "auto",
    avoidFull: true,
  },
  profile: {
    display: "B_RStudios",
    group: "B_RStudios",
    tagline: "Building worlds, one part at a time.",
    bio: "Roblox group owner and developer. Obby builder, scripter, occasional artist. Everything here is made by B_RStudios.",
    banner: "aurora",
    accent: "#7c5cff",
  },
  places: [
    { placeId: 3260590327, label: "Tower Defense Simulator" },
    { placeId: 920587237, label: "Adopt Me!" },
  ],
  activePlace: 3260590327,
  lastLaunch: null,
  browser: { url: null, tabs: [] },
};

const ACCENTS = ["#7c5cff", "#19e0c8", "#ff5c8a", "#ffb020", "#4cc2ff", "#a3e635"];

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clone = (v) => JSON.parse(JSON.stringify(v));

function deepMerge(base, patch) {
  const out = clone(base);
  for (const k of Object.keys(patch ?? {})) {
    const pv = patch[k];
    if (pv && typeof pv === "object" && !Array.isArray(pv) && base[k] && typeof base[k] === "object") {
      out[k] = deepMerge(base[k], pv);
    } else if (pv !== undefined) {
      out[k] = pv;
    }
  }
  return out;
}

let state;
try {
  const raw = localStorage.getItem(KEY);
  state = raw ? deepMerge(DEFAULTS, JSON.parse(raw)) : clone(DEFAULTS);
} catch {
  state = clone(DEFAULTS);
}
if (!Array.isArray(state.places) || state.places.length === 0) state.places = clone(DEFAULTS.places);

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage blocked — session still works */
  }
}

/* ---------------- toast ---------------- */
let toastTimer = 0;
function toast(msg, ms = 3000) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), ms);
}

/* ---------------- animated background ---------------- */
const background = (() => {
  const canvas = $("#bg");
  const ctx = canvas.getContext("2d", { alpha: false });
  let W = 0, H = 0, raf = 0, orbs = [], stars = [], running = false, t0 = 0, accent = [124, 92, 255];

  const hexToRgb = (h) => {
    const v = String(h).replace("#", "");
    return [parseInt(v.slice(0, 2), 16) || 124, parseInt(v.slice(2, 4), 16) || 92, parseInt(v.slice(4, 6), 16) || 255];
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.max(1, Math.floor(W * dpr));
    canvas.height = Math.max(1, Math.floor(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
  }

  function build() {
    const calm = document.documentElement.dataset.motion === "calm";
    orbs = Array.from({ length: calm ? 3 : 5 }, (_, i) => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 150 + Math.random() * 190,
      vx: (Math.random() - 0.5) * (calm ? 0.05 : 0.16),
      vy: (Math.random() - 0.5) * (calm ? 0.05 : 0.16),
      cool: i % 2 === 0,
    }));
    stars = Array.from({ length: calm ? 60 : 130 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: Math.random() * 1.2 + 0.3,
      phase: Math.random() * Math.PI * 2,
      speed: 0.4 + Math.random() * 0.9,
    }));
  }

  function draw(ts) {
    if (!t0) t0 = ts;
    const t = (ts - t0) / 1000;
    const light = document.documentElement.dataset.theme === "light";

    ctx.fillStyle = light ? "#f4f4f9" : "#07070d";
    ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = light ? "source-over" : "lighter";
    for (const o of orbs) {
      o.x += o.vx;
      o.y += o.vy;
      if (o.x < -o.r) o.x = W + o.r;
      if (o.x > W + o.r) o.x = -o.r;
      if (o.y < -o.r) o.y = H + o.r;
      if (o.y > H + o.r) o.y = -o.r;
      const [r, g, b] = o.cool ? [25, 224, 200] : accent;
      const a = light ? 0.1 : 0.2;
      const grad = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
      grad.addColorStop(0, `rgba(${r},${g},${b},${a})`);
      grad.addColorStop(0.55, `rgba(${r},${g},${b},${a * 0.3})`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalCompositeOperation = "source-over";
    for (const s of stars) {
      const a = 0.14 + 0.4 * Math.abs(Math.sin(t * s.speed + s.phase));
      ctx.fillStyle = light ? `rgba(40,40,70,${a * 0.5})` : `rgba(255,255,255,${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    raf = requestAnimationFrame(draw);
  }

  function start() {
    if (running) return;
    if (document.documentElement.dataset.motion === "off" || document.hidden) return;
    running = true;
    t0 = 0;
    raf = requestAnimationFrame(draw);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  return {
    resize,
    start,
    stop,
    setAccent(hex) {
      accent = hexToRgb(hex);
    },
  };
})();

/* ---------------- prefs ---------------- */
function applyPrefs() {
  const p = state.prefs;
  const root = document.documentElement;
  root.dataset.theme = p.theme;
  root.dataset.motion = p.motion;
  root.dataset.density = p.density;
  root.dataset.transparency = p.glass ? "on" : "off";
  root.style.setProperty("--accent", p.accent);
  background.setAccent(p.accent);
  p.motion === "off" ? background.stop() : background.start();
  applyZoom(p.zoom);
  broadcastState();
}

function applyZoom(pct) {
  const frame = $("#frame");
  if (frame) frame.style.zoom = String(pct / 100);
}

/* ---------------- router ---------------- */
const VIEWS = {
  home: ["Home", "Find the closest server, then hand it to Roblox."],
  browser: ["Browser", "An in-app browser for the launcher's own pages."],
  servers: ["Servers", "Live public servers for the selected experience."],
  profile: ["Profile", "Your public B_RStudios card."],
  prefs: ["Preferences", "App settings only. Roblox's own files are never touched."],
};

function showView(name) {
  if (!VIEWS[name]) name = "home";
  $$(".nav-btn").forEach((b) => b.classList.toggle("on", b.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("on", v.id === `view-${name}`));
  $("#viewTitle").textContent = VIEWS[name][0];
  $("#viewSub").textContent = VIEWS[name][1];
  if (name === "browser" && !browser.tab()) {
    browser.open(state.prefs.restore && state.browser.url ? state.browser.url : state.prefs.start);
  }
  if (name === "servers") renderServers();
  history.replaceState(null, "", `#${name}`);
}

$$(".nav-btn").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));

/* ---------------- in-app browser ---------------- */
const INTERNAL = {
  "app://discover": { file: "pages/discover.html", title: "Discover" },
  "app://servers": { file: "pages/servers.html", title: "Servers" },
  "app://profile": { file: "pages/profile.html", title: "My profile" },
  "app://about": { file: "pages/about.html", title: "About" },
};

const browser = (() => {
  const frame = $("#frame");
  const extCard = $("#extCard");
  const input = $("#urlInput");
  const schemeEl = $("#urlScheme");
  const tabstrip = $("#tabstrip");
  const status = $("#frameStatus");
  const meta = $("#frameMeta");
  const notice = $("#frameNotice");

  let tabs = [];
  let activeId = null;
  let counter = 0;

  const active = () => tabs.find((t) => t.id === activeId) ?? null;
  const isInternal = (url) => Object.prototype.hasOwnProperty.call(INTERNAL, url);

  function normalise(raw) {
    let v = (raw || "").trim();
    if (!v) return "app://discover";
    if (/^app:\/\//i.test(v)) return v.toLowerCase();
    if (/^https?:\/\//i.test(v)) return v;
    if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(v)) return "https://" + v;
    const hit = Object.keys(INTERNAL).find((k) => k.includes(v.toLowerCase()));
    return hit || "https://" + v;
  }

  function renderTabs() {
    tabstrip.innerHTML = "";
    for (const t of tabs) {
      const el = document.createElement("div");
      el.className = "tab" + (t.id === activeId ? " on" : "");
      el.innerHTML = `<span class="dot"></span><span class="label"></span><button class="x" type="button" aria-label="Close tab">×</button>`;
      el.querySelector(".label").textContent = t.title;
      el.addEventListener("click", (e) => {
        if (!e.target.classList.contains("x")) activate(t.id);
      });
      el.querySelector(".x").addEventListener("click", (e) => {
        e.stopPropagation();
        closeTab(t.id);
      });
      tabstrip.appendChild(el);
    }
    const add = document.createElement("button");
    add.className = "icon-btn";
    add.type = "button";
    add.title = "New tab";
    add.setAttribute("aria-label", "New tab");
    add.style.marginBottom = "4px";
    add.innerHTML = `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`;
    add.addEventListener("click", () => open(state.prefs.start, { newTab: true }));
    tabstrip.appendChild(add);
  }

  function renderBookmarks() {
    const bar = $("#bookmarks");
    bar.innerHTML = "";
    for (const [url, info] of Object.entries(INTERNAL)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "bm" + (active()?.url === url ? " on" : "");
      b.textContent = info.title;
      b.addEventListener("click", () => open(url, { newTab: true }));
      bar.appendChild(b);
    }
  }

  function setStatus(t) {
    status.textContent = isInternal(t.url) ? `Rendering ${t.title} inside the app` : "External page held back";
    meta.textContent = `${state.prefs.zoom}% zoom`;
  }

  function showExternal(url) {
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      /* keep raw */
    }
    frame.hidden = true;
    extCard.hidden = false;
    $("#extHost").textContent = host;
    $("#extOpen").href = url;
    $("#extLoad").onclick = () => {
      extCard.hidden = true;
      frame.hidden = false;
      frame.setAttribute("src", url);
      notice.hidden = false;
      notice.textContent = `${host} controls whether it may be embedded. If the panel stays blank, it refused — that is a security header, not a bug.`;
      status.textContent = "Trying to embed an external page";
    };
    notice.hidden = true;
    status.textContent = "External page — opens outside the app";
    meta.textContent = host;
  }

  function activate(id) {
    activeId = id;
    const t = active();
    if (!t) return;
    renderTabs();
    renderBookmarks();
    input.value = t.url;
    schemeEl.textContent = t.url.startsWith("app://") ? "app" : "web";
    setStatus(t);
    if (isInternal(t.url)) {
      extCard.hidden = true;
      frame.hidden = false;
      const page = INTERNAL[t.url];
      if (frame.getAttribute("src") !== page.file) frame.setAttribute("src", page.file);
      applyZoom(state.prefs.zoom);
    } else {
      showExternal(t.url);
    }
    state.browser.url = t.url;
    state.browser.tabs = tabs.map((x) => ({ url: x.url, title: x.title }));
    save();
  }

  function open(raw, opts = {}) {
    const url = normalise(raw);
    if (opts.newTab || !active()) {
      const id = `t${++counter}`;
      tabs.push({ id, url, title: INTERNAL[url]?.title ?? url });
      activeId = id;
    } else {
      const t = active();
      t.url = url;
      t.title = INTERNAL[url]?.title ?? url.replace(/^https?:\/\//, "").split("/")[0];
    }
    activate(activeId);
    if (opts.view !== false) showView("browser");
  }

  function closeTab(id) {
    const i = tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    tabs.splice(i, 1);
    if (tabs.length === 0) {
      activeId = null;
      open(state.prefs.start, { view: false });
      return;
    }
    if (activeId === id) activeId = tabs[Math.max(0, i - 1)].id;
    activate(activeId);
  }

  function reload() {
    const t = active();
    if (!t) return;
    if (isInternal(t.url)) {
      const page = INTERNAL[t.url].file;
      frame.setAttribute("src", "about:blank");
      requestAnimationFrame(() => frame.setAttribute("src", page));
      status.textContent = "Reloaded";
    } else {
      showExternal(t.url);
    }
  }

  $("#urlForm").addEventListener("submit", (e) => {
    e.preventDefault();
    open(input.value);
  });
  $("#bNewTab").addEventListener("click", () => open(state.prefs.start, { newTab: true }));
  $("#bBack").addEventListener("click", () => {
    const i = tabs.findIndex((t) => t.id === activeId);
    if (i > 0) activate(tabs[i - 1].id);
  });
  $("#bFwd").addEventListener("click", () => {
    const i = tabs.findIndex((t) => t.id === activeId);
    if (i >= 0 && i < tabs.length - 1) activate(tabs[i + 1].id);
  });
  $("#bReload").addEventListener("click", reload);

  frame.addEventListener("load", () => {
    if (!frame.hidden && isInternal(active()?.url)) {
      status.textContent = "Loaded inside the app";
      broadcastState();
      applyZoom(state.prefs.zoom);
    }
  });

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "browse") open(d.url, { newTab: true });
    if (d.type === "view" && VIEWS[d.view]) showView(d.view);
    if (d.type === "launch") launch(d.placeId, d.jobId, d.ping);
    if (d.type === "toast") toast(String(d.message || ""));
  });

  return {
    open,
    tab: active,
    refreshChrome() {
      const t = active();
      if (!t) return;
      renderTabs();
      renderBookmarks();
      input.value = t.url;
      setStatus(t);
      applyZoom(state.prefs.zoom);
    },
  };
})();

function broadcastState() {
  const frame = $("#frame");
  const win = frame?.contentWindow;
  if (!win || frame.hidden) return;
  try {
    win.postMessage({ type: "state", state }, "*");
  } catch {
    /* not ready */
  }
}

/* ---------------- places ---------------- */
const placeCache = new Map();

async function loadPlace(placeId) {
  if (placeCache.has(placeId)) return placeCache.get(placeId);
  const info = await Rbx.place(placeId);
  placeCache.set(placeId, info);
  return info;
}

function renderPlaceSelect() {
  const sel = $("#placeSelect");
  sel.innerHTML = "";
  for (const p of state.places) {
    const o = document.createElement("option");
    o.value = String(p.placeId);
    o.textContent = p.label || `Place ${p.placeId}`;
    sel.appendChild(o);
  }
  if (!state.places.some((p) => p.placeId === state.activePlace)) {
    state.activePlace = state.places[0]?.placeId ?? null;
  }
  sel.value = String(state.activePlace);
}

async function refreshPlaceHeader() {
  const placeId = state.activePlace;
  if (!placeId) return;
  $("#placeName").textContent = "Loading…";
  $("#placeCreator").textContent = "";
  $("#placePlayers").textContent = "";
  $("#placeThumb").textContent = "?";
  try {
    const info = await loadPlace(placeId);
    $("#placeName").textContent = info.name ?? `Place ${placeId}`;
    $("#placeCreator").textContent = info.creator ? `by ${info.creator}` : "";
    $("#placePlayers").textContent = info.playing != null ? `${info.playing.toLocaleString()} playing` : "";
    if (info.thumbnail) {
      const img = document.createElement("img");
      img.src = info.thumbnail;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.onload = () => {
        $("#placeThumb").textContent = "";
        $("#placeThumb").appendChild(img);
      };
    }
  } catch {
    $("#placeName").textContent = `Place ${placeId}`;
    $("#placeCreator").textContent = "details unavailable";
  }
}

/* ---------------- servers ---------------- */
let currentServers = [];
let currentPlace = null;

async function scanServers(placeId) {
  currentPlace = placeId;
  $("#slotRegion").textContent = "Scanning…";
  $("#slotMeta").textContent = "Fetching public servers";
  try {
    const list = await Rbx.servers(placeId);
    currentServers = list;
    const best = list.slice().sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999))[0];
    if (best) {
      $("#slotRegion").textContent = `${best.ping} ms`;
      $("#slotMeta").textContent = `closest of ${list.length} servers · ${best.playing}/${best.maxPlayers} players`;
    } else {
      $("#slotRegion").textContent = "No servers";
      $("#slotMeta").textContent = "Nobody is hosting this place publicly right now";
    }
    $("#spinBtn").disabled = list.length === 0;
    renderClosest(list);
    if ($("#view-servers").classList.contains("on")) renderServers(list);
    return list;
  } catch (err) {
    currentServers = [];
    $("#slotRegion").textContent = "API offline";
    $("#slotMeta").textContent = "Start server.js to read live servers";
    $("#spinBtn").disabled = true;
    $("#closestList").innerHTML = `<p class="muted small">${String(err.message || err)}</p>`;
    $("#proxyState").textContent = "API unavailable";
    $("#proxyNote").textContent = "The launcher needs the tiny local proxy in server.js to read Roblox's server API.";
    return [];
  }
}

function renderClosest(list) {
  const box = $("#closestList");
  box.innerHTML = "";
  let pool = list.slice();
  if (state.prefs.avoidFull) {
    const notFull = pool.filter((s) => !s.full);
    if (notFull.length) pool = notFull;
  }
  const top = pool.sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999)).slice(0, 4);
  if (top.length === 0) {
    box.innerHTML = `<p class="muted small">No public servers.</p>`;
    return;
  }
  const allFull = list.length > 0 && list.every((s) => s.full);
  if (allFull && state.prefs.avoidFull) {
    const note = document.createElement("p");
    note.className = "muted small";
    note.style.marginBottom = "8px";
    note.textContent = `Every server is full right now — showing them so you can still pick one.`;
    box.appendChild(note);
  }
  for (const s of top) {
    const row = document.createElement("button");
    row.className = "mini";
    row.type = "button";
    row.innerHTML = `<b></b><span></span>`;
    row.querySelector("b").textContent = `${s.ping} ms`;
    row.querySelector("span").textContent = `${s.playing}/${s.maxPlayers} players`;
    row.addEventListener("click", () => launch(state.activePlace, s.id, s.ping));
    box.appendChild(row);
  }
}

function renderServers(list = currentServers) {
  const body = $("#srvBody");
  body.innerHTML = "";
  const place = state.places.find((p) => p.placeId === currentPlace) ?? { label: `Place ${currentPlace}` };
  $("#srvPlace").textContent = `· ${place.label}`;

  const band = $("#fBand").value;
  const filtered = list
    .slice()
    .sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999))
    .filter((s) => (state.prefs.avoidFull ? !s.full : true))
    .filter((s) => band === "all" || (s.ping != null && s.ping <= Number(band)));

  if (filtered.length === 0) {
    const tr = document.createElement("tr");
    const allFull = list.length > 0 && list.every((s) => s.full);
    const msg =
      list.length === 0
        ? "No public servers are hosting this experience right now."
        : allFull && state.prefs.avoidFull
          ? `All ${list.length} public servers are at capacity. Turn off “Skip full servers” to see them anyway.`
          : "No servers match that latency limit. Choose a higher limit.";
    tr.innerHTML = `<td colspan="6" class="muted" style="padding:16px 10px"></td>`;
    tr.querySelector("td").textContent = msg;
    body.appendChild(tr);
    return;
  }

  filtered.forEach((s, i) => {
    const tr = document.createElement("tr");
    const cls = s.ping == null ? "" : s.ping <= 40 ? "good" : s.ping <= 80 ? "mid" : "";
    tr.innerHTML = `
      <td class="muted">${i + 1}</td>
      <td><span class="pill ${cls}"></span></td>
      <td></td>
      <td></td>
      <td><code class="muted" style="font-size:10px"></code></td>
      <td style="text-align:right"><button class="btn ghost small" type="button">Join</button></td>`;
    tr.querySelector(".pill").textContent = s.ping == null ? "?" : `${s.ping} ms`;
    tr.children[2].textContent = `${s.playing}/${s.maxPlayers}`;
    tr.children[3].textContent = s.fps == null ? "—" : String(s.fps);
    tr.querySelector("code").textContent = s.id.slice(0, 10) + "…";
    tr.querySelector("button").addEventListener("click", () => launch(state.activePlace, s.id, s.ping));
    body.appendChild(tr);
  });
}

/* ---------------- launch ---------------- */
let launching = false;

function launch(placeId, jobId, ping) {
  if (launching || !placeId) return;
  launching = true;
  const chip = $("#statusChip");
  const text = $("#statusText");
  const place = state.places.find((p) => p.placeId === placeId) ?? { label: `Place ${placeId}` };

  const link = Rbx.joinLink(placeId, jobId);
  state.lastLaunch = {
    label: place.label,
    placeId,
    jobId: jobId || null,
    ping: ping ?? null,
    link,
    at: Date.now(),
  };
  save();
  renderLastLaunch();
  chip.classList.add("live");
  text.textContent = "Deep link ready";
  toast(`${place.label}${ping != null ? ` · ${ping} ms` : ""} — open it or copy the link.`, 4200);
  setTimeout(() => chip.classList.remove("live"), 2500);
  launching = false;
}

function renderLastLaunch() {
  const l = state.lastLaunch;
  const on = !!l;
  for (const id of ["#openRoblox", "#openWeb", "#copyLink"]) $("#" + id.slice(1)).disabled = !on;
  if (!l) {
    $("#lastRegion").textContent = "Nothing yet";
    $("#lastMeta").textContent = "Your first launch lands here.";
    $("#lastJob").textContent = "";
    return;
  }
  $("#lastRegion").textContent = l.label || `Place ${l.placeId}`;
  $("#lastMeta").textContent = [l.ping != null ? `${l.ping} ms` : null, l.jobId ? "specific server" : "default server"]
    .filter(Boolean)
    .join(" · ");
  $("#lastJob").textContent = l.link;
}

$("#openRoblox").addEventListener("click", () => {
  if (!state.lastLaunch) return;
  toast("Attempting roblox:// handoff — your browser may ask for permission.", 3600);
  window.location.href = state.lastLaunch.link;
});
$("#openWeb").addEventListener("click", () => {
  const l = state.lastLaunch;
  if (!l) return;
  window.open(Rbx.webJoinLink(l.placeId, l.jobId), "_blank", "noreferrer");
});
$("#copyLink").addEventListener("click", async () => {
  if (!state.lastLaunch) return;
  try {
    await navigator.clipboard.writeText(state.lastLaunch.link);
    toast("Deep link copied");
  } catch {
    toast(state.lastLaunch.link, 6000);
  }
});

/* ---------------- spin ---------------- */
let spinning = false;

async function spin() {
  if (spinning) return;
  const placeId = state.activePlace;
  if (!placeId) return;
  spinning = true;

  const btn = $("#spinBtn");
  const top = $("#topSpin");
  btn.disabled = true;
  top.disabled = true;
  btn.textContent = "Scanning…";

  const list = await scanServers(placeId);
  const mode = state.prefs.regionMode;
  const maxPing = mode === "close" ? 60 : mode === "nearby" ? 120 : 0;
  const sorted = list.slice().sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999));

  let pool = sorted;
  if (mode !== "any") pool = sorted.filter((s) => s.ping != null && s.ping <= maxPing);
  if (pool.length === 0) pool = sorted;
  if (state.prefs.avoidFull) {
    const notFull = pool.filter((s) => !s.full);
    if (notFull.length) pool = notFull;
  }

  if (pool.length === 0) {
    btn.textContent = "Find & join";
    btn.disabled = false;
    top.disabled = false;
    spinning = false;
    toast("No servers available for this place.");
    return;
  }

  /* Automatic = random inside the best-latency slice, so repeat spins do not
   * always land in the same instance. */
  let chosen;
  if (mode === "auto") {
    const slice = pool.slice(0, Math.max(1, Math.ceil(pool.length * 0.15)));
    chosen = slice[Math.floor(Math.random() * slice.length)];
    $("#regionHint").textContent = `Automatic: picked from the ${slice.length} lowest-latency server(s) of ${pool.length}.`;
  } else {
    chosen = pool[Math.floor(Math.random() * pool.length)];
    $("#regionHint").textContent = `Picked from ${pool.length} server(s) matching “${mode}”.`;
  }

  $("#slotRegion").textContent = `${chosen.ping} ms`;
  $("#slotMeta").textContent = `${chosen.playing}/${chosen.maxPlayers} players · ${chosen.fps ?? "?"} fps · ${chosen.id.slice(0, 8)}`;

  btn.textContent = "Find & join";
  btn.disabled = false;
  top.disabled = false;
  spinning = false;

  launch(placeId, chosen.id, chosen.ping);
}

$("#spinBtn").addEventListener("click", spin);
$("#topSpin").addEventListener("click", () => {
  showView("home");
  spin();
});

/* ---------------- place controls ---------------- */
$("#placeSelect").addEventListener("change", async (e) => {
  state.activePlace = Number(e.target.value);
  save();
  await refreshPlaceHeader();
  await scanServers(state.activePlace);
});

$("#placeCustomBtn").addEventListener("click", async () => {
  const raw = prompt("Paste a Roblox place ID or a roblox.com/games/… URL:");
  if (!raw) return;
  const match = String(raw).match(/(\d{3,})/);
  const placeId = match ? Number(match[1]) : null;
  if (!placeId) {
    toast("That does not look like a place ID.");
    return;
  }
  try {
    const info = await loadPlace(placeId);
    if (!info?.universeId) {
      toast("Roblox has no experience with that place ID.");
      return;
    }
    const label = info.name ?? `Place ${placeId}`;
    if (!state.places.some((p) => p.placeId === placeId)) {
      state.places.push({ placeId, label });
    }
    state.activePlace = placeId;
    save();
    renderPlaceSelect();
    $("#placeSelect").value = String(placeId);
    await refreshPlaceHeader();
    await scanServers(placeId);
    toast(`Added ${label}`);
  } catch {
    toast("Roblox could not resolve that place ID.");
  }
});

/* ---------------- servers view controls ---------------- */
$("#srvRefresh").addEventListener("click", async () => {
  await scanServers(state.activePlace);
  toast("Server list refreshed");
});
$("#fBand").addEventListener("change", () => renderServers());
$("#srvRandom").addEventListener("click", () => {
  showView("home");
  spin();
});

/* ---------------- profile ---------------- */
function initials(name) {
  const clean = String(name || "").replace(/[^A-Za-z0-9_ ]/g, "");
  const parts = clean.split(/[_ ]+/).filter(Boolean);
  if (!parts.length) return "BR";
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  const w = parts[0];
  const camel = w.slice(1).search(/[A-Z]/);
  if (camel >= 0) return (w[0] + w[camel + 1]).toUpperCase();
  return w.slice(0, 2).toUpperCase();
}

function renderProfile() {
  const p = state.profile;
  $("#pDisplay").value = p.display;
  $("#pGroup").value = p.group;
  $("#pTagline").value = p.tagline;
  $("#pBio").value = p.bio;
  $("#pBanner").value = p.banner;

  const sw = $("#pSwatches");
  sw.innerHTML = "";
  for (const c of ACCENTS) {
    const b = document.createElement("button");
    b.type = "button";
    b.style.background = c;
    b.className = c === p.accent ? "on" : "";
    b.title = c;
    b.setAttribute("aria-label", `Accent ${c}`);
    b.addEventListener("click", () => {
      state.profile.accent = c;
      state.prefs.accent = c;
      save();
      applyPrefs();
      renderProfile();
      renderPrefs();
    });
    sw.appendChild(b);
  }

  $("#pubName").textContent = p.display || "player";
  $("#pubGroup").textContent = `Group · ${p.group || "none"}`;
  $("#pubBio").textContent = p.bio;
  $("#pubAvatar").textContent = initials(p.display);
  $("#pubCover").dataset.banner = p.banner;
  $("#pubLink").textContent = `brstudios.app/@${(p.display || "player").replace(/[^A-Za-z0-9_]/g, "")}`;
  renderSidebar();
}

function renderSidebar() {
  $("#sideName").textContent = state.profile.display || "player";
  $("#sideGroup").textContent = `Group · ${state.profile.group || "none"}`;
  $("#sideAvatar").textContent = initials(state.profile.display);
}

function bindProfileInputs() {
  for (const [id, key] of Object.entries({ pDisplay: "display", pGroup: "group", pTagline: "tagline", pBio: "bio" })) {
    $("#" + id).addEventListener("input", () => {
      state.profile[key] = $("#" + id).value;
      $("#pubName").textContent = state.profile.display || "player";
      $("#pubGroup").textContent = `Group · ${state.profile.group || "none"}`;
      $("#pubAvatar").textContent = initials(state.profile.display);
      $("#pubBio").textContent = state.profile.bio;
      $("#pubLink").textContent = `brstudios.app/@${(state.profile.display || "player").replace(/[^A-Za-z0-9_]/g, "")}`;
      renderSidebar();
    });
  }
  $("#pBanner").addEventListener("change", (e) => {
    state.profile.banner = e.target.value;
    $("#pubCover").dataset.banner = state.profile.banner;
  });
}

$("#pSave").addEventListener("click", () => {
  state.profile.display ||= "player";
  save();
  broadcastState();
  toast("Profile saved to this browser");
});
$("#pRevert").addEventListener("click", () => {
  state.profile = clone(DEFAULTS.profile);
  save();
  renderProfile();
  renderPrefs();
  toast("Profile reverted");
});
$("#pDownload").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state.profile, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "brstudios-profile.json";
  a.click();
  URL.revokeObjectURL(a.href);
  toast("Profile JSON downloaded");
});
$("#pCopy").addEventListener("click", async () => {
  const link = $("#pubLink").textContent;
  try {
    await navigator.clipboard.writeText(link);
    toast("Profile link copied");
  } catch {
    toast(link);
  }
});

/* ---------------- preferences ---------------- */
function renderPrefs() {
  const p = state.prefs;
  $$("[data-seg]").forEach((group) => {
    const key = group.dataset.seg;
    group.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.val === p[key]));
  });

  $("#prefGlass").checked = p.glass;
  $("#prefRestore").checked = p.restore;
  $("#prefStart").value = p.start;
  $("#prefZoom").value = p.zoom;
  $("#prefZoomVal").textContent = `${p.zoom}%`;
  $("#prefAvoidFull").checked = p.avoidFull;
  $("#prefAvoidFull2").checked = p.avoidFull;

  const sw = $("#appSwatches");
  sw.innerHTML = "";
  for (const c of ACCENTS) {
    const b = document.createElement("button");
    b.type = "button";
    b.style.background = c;
    b.className = c === p.accent ? "on" : "";
    b.title = c;
    b.setAttribute("aria-label", `Accent ${c}`);
    b.addEventListener("click", () => {
      state.prefs.accent = c;
      state.profile.accent = c;
      save();
      applyPrefs();
      renderPrefs();
      renderProfile();
    });
    sw.appendChild(b);
  }

  const saved = $("#savedPlaces");
  saved.innerHTML = "";
  for (const place of state.places) {
    const row = document.createElement("div");
    row.className = "mini";
    row.innerHTML = `<b></b><span></span>`;
    row.querySelector("b").textContent = place.label || `Place ${place.placeId}`;
    const del = document.createElement("button");
    del.className = "btn ghost small";
    del.type = "button";
    del.textContent = "Remove";
    del.addEventListener("click", () => {
      if (state.places.length <= 1) {
        toast("Keep at least one experience.");
        return;
      }
      state.places = state.places.filter((p) => p.placeId !== place.placeId);
      if (state.activePlace === place.placeId) state.activePlace = state.places[0].placeId;
      save();
      renderPlaceSelect();
      renderPrefs();
      refreshPlaceHeader();
      scanServers(state.activePlace);
    });
    row.querySelector("span").appendChild(del);
    saved.appendChild(row);
  }
}

/* one shared regionMode binding: both segmented control and store stay in sync */
function setRegionMode(val) {
  state.prefs.regionMode = val;
  save();
  $$('[data-seg="regionMode"]').forEach((group) =>
    group.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.val === val))
  );
  updateRegionHint();
}

function updateRegionHint() {
  const mode = state.prefs.regionMode;
  const text = {
    auto: "Automatic picks among the lowest-latency servers, so you get the best region for your connection without always hitting the same instance.",
    close: "Closest keeps to servers under 60 ms — usually your own datacenter.",
    nearby: "Wider allows up to 120 ms, which can find a fuller or less crowded server nearby.",
    any: "Anywhere ignores latency and can place you on another continent. Expect lag.",
  }[mode];
  $("#regionHint").textContent = text;
}

$$('[data-seg="regionMode"]').forEach((group) => {
  group.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => setRegionMode(b.dataset.val));
  });
});

const SEG_APPLY = { theme: applyPrefs, motion: () => { applyPrefs(); background.resize(); }, density: applyPrefs };
for (const [key, after] of Object.entries(SEG_APPLY)) {
  $$(`[data-seg="${key}"]`).forEach((group) => {
    group.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        state.prefs[key] = b.dataset.val;
        save();
        group.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        after();
      });
    });
  });
}

$("#prefGlass").addEventListener("change", (e) => {
  state.prefs.glass = e.target.checked;
  save();
  applyPrefs();
});
$("#prefRestore").addEventListener("change", (e) => {
  state.prefs.restore = e.target.checked;
  save();
});
$("#prefStart").addEventListener("change", (e) => {
  state.prefs.start = e.target.value;
  save();
  toast(`Start page: ${INTERNAL[state.prefs.start]?.title ?? e.target.value}`);
});
$("#prefZoom").addEventListener("input", (e) => {
  state.prefs.zoom = Number(e.target.value);
  $("#prefZoomVal").textContent = `${state.prefs.zoom}%`;
  applyZoom(state.prefs.zoom);
  broadcastState();
});
$("#prefZoom").addEventListener("change", save);

for (const id of ["prefAvoidFull", "prefAvoidFull2"]) {
  $("#" + id).addEventListener("change", (e) => {
    state.prefs.avoidFull = e.target.checked;
    save();
    $("#prefAvoidFull").checked = state.prefs.avoidFull;
    $("#prefAvoidFull2").checked = state.prefs.avoidFull;
    renderClosest(currentServers);
    renderServers();
  });
}

$("#prefExport").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "brstudios-launcher-settings.json";
  a.click();
  URL.revokeObjectURL(a.href);
  toast("Settings exported");
});
$("#prefImportBtn").addEventListener("click", () => $("#prefImport").click());
$("#prefImport").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    state = deepMerge(DEFAULTS, parsed);
    save();
    applyPrefs();
    renderPrefs();
    renderProfile();
    renderLastLaunch();
    renderPlaceSelect();
    browser.refreshChrome();
    await refreshPlaceHeader();
    await scanServers(state.activePlace);
    toast("Settings imported");
  } catch {
    toast("That file is not valid JSON");
  } finally {
    e.target.value = "";
  }
});
$("#prefReset").addEventListener("click", async () => {
  if (!confirm("Reset every preference, the profile and the last launch? This cannot be undone.")) return;
  state = clone(DEFAULTS);
  save();
  applyPrefs();
  renderPrefs();
  renderProfile();
  renderLastLaunch();
  renderPlaceSelect();
  browser.refreshChrome();
  await refreshPlaceHeader();
  await scanServers(state.activePlace);
  toast("Everything reset");
});

/* ---------------- boot ---------------- */
async function boot() {
  bindProfileInputs();
  renderPrefs();
  renderProfile();
  renderLastLaunch();
  renderPlaceSelect();
  applyPrefs();
  updateRegionHint();
  background.resize();
  background.start();

  const hash = location.hash.replace("#", "");
  showView(VIEWS[hash] ? hash : "home");
  if (state.prefs.restore && state.browser.url) browser.open(state.browser.url, { view: false });

  await refreshPlaceHeader();
  await scanServers(state.activePlace).then((list) => {
    if (list.length) {
      $("#proxyState").textContent = "Live API connected";
      $("#proxyNote").textContent = `Reading real public servers${currentServers.length ? ` · ${currentServers.length} found` : ""}.`;
    }
  });
}

document.addEventListener("visibilitychange", () => {
  document.hidden ? background.stop() : background.start();
});
window.addEventListener("blur", () => background.stop());
window.addEventListener("focus", () => background.start());
window.addEventListener("resize", () => background.resize());

boot();
