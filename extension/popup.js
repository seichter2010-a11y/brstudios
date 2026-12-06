/* B_RStudios popup — edits the same settings the content script reads.
 * Shares the BR1 codec with site/site.js so a dashboard code applies 1:1. */

/* The public home of the extension. Kept in step with background.js: a fresh
 * install points at the real site, never at a machine-local address. */
const PUBLIC_SITE = "https://brstudios-app.netlify.app";

const DEFAULTS = {
  theme: "dark",
  accent: "#7c5cff",
  regionCity: "auto",
  siteUrl: PUBLIC_SITE,
  avoidFull: true,
  hidePrivate: true,
  maxPlayers: 0,
  maxPing: 0,
  sortMode: "ping",
  randomButton: true,
  quickPlay: true,
  badges: true,
  identityBadges: true,
  presence: true,
  autoUpdateCheck: true,
  profileTheme: "aurora",
  coverMode: "preset",
  customCoverFrom: "#4c2fa8",
  customCoverTo: "#12b3a8",
  animatedTheme: true,
  globalTheme: false,
  themeOpacity: 100,
  trackPlaytime: true,
  showLastOnline: true,
  discordTag: "",
  username: "",
};

/* Cover presets. Keys must match COVER_PRESETS in content.js and THEMES in
 * site/dashboard.html; only the swatch gradient is duplicated here. */
const THEMES = ["aurora", "dusk", "ocean", "ember", "slate", "mono", "candy", "lime"];
const COVER_LABEL = {
  aurora: "Aurora",
  dusk: "Dusk",
  ocean: "Ocean",
  ember: "Ember",
  slate: "Slate",
  mono: "Mono",
  candy: "Candy",
  lime: "Lime",
};
const SWATCH = {
  aurora: "linear-gradient(135deg,#221a4d,#4c2fa8 45%,#12b3a8)",
  dusk: "linear-gradient(135deg,#2b1440,#6d2a63 50%,#c14a5c)",
  ocean: "linear-gradient(135deg,#08243f,#0d5b7a 50%,#1fa9a0)",
  ember: "linear-gradient(135deg,#2a0d13,#8a2b22 50%,#e08a3c)",
  slate: "linear-gradient(135deg,#181b26,#333a52 50%,#5f6b8c)",
  mono: "linear-gradient(135deg,#111114,#3a3a42 55%,#8d8d99)",
  candy: "linear-gradient(135deg,#3a1050,#8f2d9e 45%,#ff7ab6)",
  lime: "linear-gradient(135deg,#0e2a12,#2f6b23 50%,#a8d94a)",
};

/* Each city is a decision rule over your own measured round trip: the budget
 * is the latency at which that city is the closest plausible match. Roblox
 * does not publish datacenter names, so these are labelled as nearest-city
 * estimates everywhere they show. Keep this table in step with the dashboard
 * and background.js. */
const CITIES = [
  ["auto", "Automatic (best measured)", 0],
  ["ams", "Amsterdam", 75],
  ["fra", "Frankfurt", 45],
  ["lon", "London", 105],
  ["par", "Paris", 90],
  ["sto", "Stockholm", 120],
  ["waw", "Warsaw", 115],
  ["iad", "Virginia", 140],
  ["chi", "Chicago", 165],
  ["lax", "Los Angeles", 215],
  ["dfw", "Dallas", 185],
  ["sgp", "Singapore", 240],
  ["hnd", "Tokyo", 230],
  ["syd", "Sydney", 265],
  ["gru", "São Paulo", 200],
  ["any", "Anywhere", 0],
];

const BADGE_LABEL = {
  owner: "Owner",
  staff: "Staff",
  member: "Member",
  verified: "Verified",
  early: "Early",
  user: "User",
};

const CODE_MAP = [
  ["theme", "t", "s"],
  ["accent", "a", "s"],
  ["regionCity", "r", "s"],
  ["sortMode", "s", "s"],
  ["profileTheme", "p", "s"],
  ["coverMode", "C", "s"],
  ["customCoverFrom", "c1", "s"],
  ["customCoverTo", "c2", "s"],
  ["discordTag", "d", "s"],
  ["avoidFull", "f", "b"],
  ["hidePrivate", "h", "b"],
  ["randomButton", "b", "b"],
  ["quickPlay", "q", "b"],
  ["badges", "g", "b"],
  ["identityBadges", "I", "b"],
  ["presence", "P", "b"],
  ["animatedTheme", "n", "b"],
  ["globalTheme", "G", "b"],
  ["trackPlaytime", "k", "b"],
  ["showLastOnline", "l", "b"],
  ["maxPlayers", "m", "n"],
  ["maxPing", "x", "n"],
  ["themeOpacity", "o", "n"],
];

const $ = (id) => document.getElementById(id);
const pad64 = (s) => s + "=".repeat((4 - (s.length % 4)) % 4);
const b64url = (str) =>
  btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (str) =>
  decodeURIComponent(escape(atob(pad64(String(str).replace(/-/g, "+").replace(/_/g, "/")))));

let settings = { ...DEFAULTS };
let latency = null;
let identity = null;

/* ---------- codec ---------- */
function encode(settings) {
  const out = { v: 2 };
  for (const [key, short] of CODE_MAP) {
    if (settings[key] === DEFAULTS[key]) continue;
    out[short] = typeof settings[key] === "boolean" ? (settings[key] ? 1 : 0) : settings[key];
  }
  if (Object.keys(out).length === 1) {
    for (const [key, short] of CODE_MAP) {
      const v = settings[key];
      out[short] = typeof v === "boolean" ? (v ? 1 : 0) : v;
    }
  }
  return "BR1." + b64url(JSON.stringify(out));
}

function decode(raw) {
  let code = String(raw || "").trim();
  if (!code) throw new Error("empty");
  if (/^BR1\./i.test(code)) code = code.slice(4);
  const data = JSON.parse(unb64url(code));
  if (!data || typeof data !== "object") throw new Error("bad payload");
  const patch = {};
  for (const [key, short, kind] of CODE_MAP) {
    if (!(short in data)) continue;
    patch[key] = kind === "b" ? !!Number(data[short]) : kind === "n" ? Number(data[short]) : String(data[short]);
  }
  if (!Object.keys(patch).length) throw new Error("no settings");
  return patch;
}

/* ---------- storage ---------- */
const hasChrome = typeof chrome !== "undefined" && !!chrome?.storage?.local;

function load() {
  if (!hasChrome) return Promise.resolve({});
  return new Promise((resolve) => {
    chrome.storage.local.get(["settings", "siteUrl", "latency", "identity"], (stored) => {
      settings = { ...DEFAULTS, ...(stored.settings || {}) };
      latency = stored.latency || null;
      identity = stored.identity && stored.identity.userId ? stored.identity : null;
      resolve(stored);
    });
  });
}

function save(patch) {
  settings = { ...settings, ...patch };
  if (!hasChrome) {
    render();
    return Promise.resolve(settings);
  }
  return new Promise((resolve) => {
    chrome.storage.local.set({ settings }, () => {
      /* let any open roblox.com tab re-apply immediately */
      try {
        chrome.tabs.query({ url: ["https://*.roblox.com/*"] }, (tabs) => {
          for (const t of tabs || []) {
            if (t.id != null) chrome.tabs.sendMessage(t.id, { type: "refresh" }, () => void chrome.runtime.lastError);
          }
        });
      } catch {
        /* tabs permission varies; storage.onChanged still reaches the page */
      }
      render();
      resolve(settings);
    });
  });
}

/* messages to the worker; safe when opened outside an extension context */
function background(msg) {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return resolve({ ok: false });
    try {
      chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false }));
    } catch {
      resolve({ ok: false });
    }
  });
}

/* ---------- measured ping ---------- */
function bandFor(ms) {
  if (ms == null) return "unknown";
  if (ms <= 70) return "good";
  if (ms <= 140) return "mid";
  return "far";
}

function nearestCity(ms) {
  if (ms == null) return null;
  let best = null;
  for (const [id, label, budget] of CITIES) {
    if (!budget) continue;
    const gap = ms - budget;
    if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { id, label, budget, gap };
  }
  return best;
}

function renderLatency() {
  const value = $("pingValue");
  const note = $("pingNote");
  if (!value) return;

  if (!latency || latency.median == null) {
    value.textContent = "—";
    value.className = "ping-value";
    note.textContent = "Open a roblox.com tab once and press Measure.";

    /* still show each city's rule, so the list is not blank before measuring */
    const box = $("cityTable");
    if (box) {
      box.innerHTML = "";
      for (const [id, label, budget] of CITIES) {
        if (!budget) continue;
        const row = document.createElement("div");
        row.className = "city-row";
        row.innerHTML = `<span class="city-name"></span><span class="city-bar"><i></i></span><span class="city-ms"></span>`;
        row.querySelector(".city-name").textContent = label;
        row.querySelector(".city-ms").textContent = "≤ " + budget + " ms";
        row.querySelector(".city-bar i").style.width = "14%";
        box.appendChild(row);
      }
    }
    const cityLine = $("cityLine");
    if (cityLine) cityLine.textContent = "";
    return;
  }

  value.textContent = latency.median + " ms";
  value.className = "ping-value " + (latency.band || bandFor(latency.median));

  const bits = [];
  if (latency.min != null && latency.max != null) bits.push(`${latency.min}–${latency.max} ms range`);
  if (latency.jitter != null) bits.push(`±${latency.jitter} jitter`);
  if (latency.host != null) bits.push(`host ${latency.host} ms`);
  note.textContent = bits.join(" · ") || "Measured just now.";

  const city = nearestCity(latency.median);
  const cityLine = $("cityLine");
  if (cityLine) {
    cityLine.textContent = city
      ? `Nearest city for ${latency.median} ms: ${city.label}. Roblox does not publish server datacenter names, so this is an estimate from your own ping.`
      : "";
  }

  /* per-city readings: the rule each city uses, so the numbers are not magic */
  const box = $("cityTable");
  if (box) {
    box.innerHTML = "";
    for (const [id, label, budget] of CITIES) {
      if (!budget) continue;
      const row = document.createElement("div");
      row.className = "city-row" + (city && city.id === id ? " on" : "");
      row.innerHTML = `<span class="city-name"></span><span class="city-bar"><i></i></span><span class="city-ms"></span>`;
      row.querySelector(".city-name").textContent = label;
      row.querySelector(".city-ms").textContent = "≤ " + budget + " ms";
      const pct = Math.max(4, Math.min(100, Math.round((budget / Math.max(1, latency.median)) * 55)));
      row.querySelector(".city-bar i").style.width = pct + "%";
      box.appendChild(row);
    }
  }
}

/* ---------- identity ---------- */
function renderIdentity() {
  const box = $("idBox");
  if (!box) return;

  if (!identity) {
    box.innerHTML = `<span class="id-empty">Not read yet. Sign in to roblox.com, then press Detect account.</span>`;
    return;
  }

  box.innerHTML = "";
  const top = document.createElement("div");
  top.className = "id-top";
  const avatar = document.createElement("span");
  avatar.className = "id-avatar";
  avatar.textContent = (identity.name || "?").slice(0, 2).toUpperCase();
  const who = document.createElement("div");
  who.className = "id-who";
  const name = document.createElement("b");
  name.textContent = identity.displayName || identity.name || "Unknown";
  const handle = document.createElement("span");
  handle.textContent = identity.name ? "@" + identity.name : "";
  who.append(name, handle);
  top.append(avatar, who);

  const chips = document.createElement("div");
  chips.className = "id-chips";
  for (const b of identity.badges || []) {
    const chip = document.createElement("span");
    chip.className = "id-chip id-" + b;
    chip.textContent = BADGE_LABEL[b] || b;
    chips.appendChild(chip);
  }
  box.append(top, chips);

  const why = document.createElement("p");
  why.className = "id-why";
  why.textContent = identity.owner
    ? "This is the B_RStudios owner account, so it carries the owner badge everywhere."
    : identity.groupRank != null
      ? `B_RStudios group rank ${identity.groupRank}.`
      : "No B_RStudios group role found on this account.";
  box.appendChild(why);
}

/* ---------- updates ---------- */
let updateState = null;
let remoteConfig = null;

function updMessage(text, kind) {
  const el = $("updMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "msg" + (kind ? " " + kind : "");
}

function shortHash(hash) {
  if (!hash) return "";
  return hash.slice(0, 12) + "…" + hash.slice(-8);
}

function renderUpdate() {
  const card = $("updateCard");
  if (!card) return;

  const st = updateState;
  const upd = st?.update;
  const current = st?.currentVersion || (typeof chrome !== "undefined" && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : "");

  if ($("verNow")) $("verNow").textContent = current ? "Installed " + current : "";
  if ($("verChecked")) {
    $("verChecked").textContent = st?.checkedAt
      ? "checked " + new Date(st.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "";
  }

  /* The card only appears when there is something to say: a newer build the
   * user has not dismissed, a rejected feed, or a check that could not reach
   * the host. An up-to-date or already-dismissed install gets the quiet
   * version line above. `pending` is what the worker derives from
   * declinedVersion, so "Later" survives closing the popup. */
  const available = !!upd?.available && st.pending !== false;
  const problem = st?.error?.error;
  if (!available && !problem) {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  const pill = $("updPill");
  if (available) {
    pill.textContent = upd.required ? "required" : "available";
    pill.className = "upd-pill " + (upd.required ? "req" : "new");
    if ($("updV")) $("updV").textContent = `${upd.currentVersion} → ${upd.latestVersion}`;
    if ($("updNotes")) {
      $("updNotes").textContent = upd.notes
        ? upd.notes
        : "A newer build is published. Download it, then reload the extension.";
    }
    if ($("updHash")) {
      $("updHash").textContent = upd.sha256
        ? `sha256 ${shortHash(upd.sha256)}` + (upd.bytes ? ` · ${Math.round(upd.bytes / 1024)} KB` : "")
        : "";
    }
    $("updDownload").disabled = false;
    $("updReload").disabled = false;
  } else {
    pill.textContent = "unverified";
    pill.className = "upd-pill";
    if ($("updV")) $("updV").textContent = "Update feed rejected";
    if ($("updNotes")) {
      $("updNotes").textContent = String(problem);
    }
    if ($("updHash")) $("updHash").textContent = "";
    $("updDownload").disabled = true;
    $("updReload").disabled = true;
  }
}

function renderAnnouncement() {
  const card = $("annCard");
  if (!card) return;
  const ann = remoteConfig?.announcement;
  if (!ann || !ann.text) {
    card.hidden = true;
    return;
  }
  const seenKey = "brsSeenAnn:" + (ann.id || ann.text.slice(0, 24));
  let seen = "";
  try {
    seen = window.localStorage.getItem(seenKey) || "";
  } catch {}
  if (seen) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  card.className = "card ann " + (ann.level || "info");
  if ($("annText")) $("annText").textContent = ann.text;
  card.dataset.seenKey = seenKey;
}

async function refreshUpdate(check) {
  const st = await background({ type: "getUpdate", check: !!check });
  if (st && (st.currentVersion || st.update)) updateState = st;
  renderUpdate();
}

async function refreshRemote() {
  const res = await background({ type: "getRemoteConfig" });
  if (res?.ok && res.config) {
    remoteConfig = res.config;
    renderAnnouncement();
  }
}

/* Fetching the release feed from a host the extension was not installed with
 * needs an explicit permission grant, otherwise the request is simply blocked
 * and updates look broken. This turns that into one visible button. */
function originPattern(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.protocol}//${u.host}/*`;
  } catch {
    return null;
  }
}

function hostMessage(text, kind) {
  const el = $("hostMsg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "msg" + (kind ? " " + kind : "");
}

async function hostPermissionState(url) {
  const origin = originPattern(url);
  if (!origin) return { origin: null, granted: false };
  if (typeof chrome === "undefined" || !chrome.permissions?.contains) {
    return { origin, granted: true, unsupported: true };
  }
  return new Promise((resolve) => {
    try {
      chrome.permissions.contains({ origins: [origin] }, (granted) => {
        resolve({ origin, granted: !!granted });
      });
    } catch {
      resolve({ origin, granted: false });
    }
  });
}

async function syncHostButton() {
  const btn = $("grantHost");
  if (!btn) return;
  const raw = $("siteUrl")?.value || settings.siteUrl || "";
  const state = await hostPermissionState(raw);
  if (!state.origin || state.granted) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  btn.dataset.origin = state.origin;
}


/* ---------- render ---------- */

function render() {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.style.setProperty("--accent", settings.accent || "#7c5cff");
  $("themeBtn").textContent = settings.theme === "dark" ? "Light" : "Dark";

  $("regionCity").value = settings.regionCity || "auto";
  if ($("siteUrl")) $("siteUrl").value = settings.siteUrl || DEFAULTS.siteUrl;
  if ($("username")) $("username").value = settings.username || "";
  if ($("autoUpdateCheck")) $("autoUpdateCheck").checked = !!settings.autoUpdateCheck;

  document.querySelectorAll("#sortSeg button").forEach((b) => {
    b.classList.toggle("on", b.dataset.val === settings.sortMode);
  });

  for (const key of [
    "randomButton", "badges", "quickPlay", "avoidFull", "hidePrivate",
    "identityBadges", "presence", "animatedTheme", "globalTheme", "trackPlaytime",
  ]) {
    if ($(key)) $(key).checked = !!settings[key];
  }
  if ($("themeOpacity")) $("themeOpacity").value = settings.themeOpacity ?? 100;

  document.querySelectorAll("#swatches button").forEach((b) => {
    const on =
      b.dataset.theme === "__custom"
        ? settings.coverMode === "custom"
        : settings.coverMode !== "custom" && b.dataset.theme === settings.profileTheme;
    b.classList.toggle("on", on);
  });
  if ($("customCoverFrom")) $("customCoverFrom").value = settings.customCoverFrom || "#4c2fa8";
  if ($("customCoverTo")) $("customCoverTo").value = settings.customCoverTo || "#12b3a8";

  renderLatency();
  renderIdentity();

  const code = $("myCode");
  if (code) code.textContent = encode(settings);
}

function message(text, kind) {
  const el = $("syncMsg");
  if (!el) return;
  el.textContent = text;
  el.className = "msg" + (kind ? " " + kind : "");
}

/* ---------- build ---------- */
async function boot() {
  let stored = await load();

  for (const [value, label] of CITIES) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    $("regionCity").appendChild(o);
  }

  const sw = $("swatches");
  for (const t of THEMES) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.theme = t;
    b.title = COVER_LABEL[t] || t;
    b.setAttribute("aria-label", (COVER_LABEL[t] || t) + " cover");
    b.style.background = SWATCH[t];
    b.addEventListener("click", () => save({ profileTheme: t, coverMode: "preset" }));
    sw.appendChild(b);
  }

  /* custom pair of colours, offered alongside the presets */
  if (sw && $("customCoverFrom") && $("customCoverTo")) {
    const custom = document.createElement("button");
    custom.type = "button";
    custom.dataset.theme = "__custom";
    custom.className = "swatch-custom";
    custom.title = "Custom two-colour cover";
    custom.setAttribute("aria-label", "Custom cover");
    custom.textContent = "+";
    custom.addEventListener("click", () => {
      save({
        coverMode: "custom",
        customCoverFrom: $("customCoverFrom").value,
        customCoverTo: $("customCoverTo").value,
      });
    });
    sw.appendChild(custom);
    const applyCustom = () => {
      save({
        coverMode: "custom",
        customCoverFrom: $("customCoverFrom").value,
        customCoverTo: $("customCoverTo").value,
      });
    };
    $("customCoverFrom").addEventListener("change", applyCustom);
    $("customCoverTo").addEventListener("change", applyCustom);
  }

  render();
  syncHostButton();

  /* ---------- bindings ---------- */
  $("regionCity").addEventListener("change", (e) => save({ regionCity: e.target.value }));

  document.querySelectorAll("#sortSeg button").forEach((b) => {
    b.addEventListener("click", () => save({ sortMode: b.dataset.val }));
  });

  for (const key of [
    "randomButton", "badges", "quickPlay", "avoidFull", "hidePrivate",
    "identityBadges", "presence", "animatedTheme", "globalTheme", "trackPlaytime",
  ]) {
    if ($(key)) $(key).addEventListener("change", (e) => save({ [key]: e.target.checked }));
  }

  if ($("themeOpacity")) {
    const commit = (e) => save({ themeOpacity: Number(e.target.value) });
    $("themeOpacity").addEventListener("input", (e) => {
      /* live feedback without a storage write per pixel */
      document.documentElement.style.setProperty("--strength", e.target.value + "%");
    });
    $("themeOpacity").addEventListener("change", commit);
  }

  if ($("siteUrl")) {
    $("siteUrl").addEventListener("change", (e) => {
      save({ siteUrl: e.target.value.trim() });
      hostMessage("");
      syncHostButton();
    });
  }

  if ($("grantHost")) {
    $("grantHost").addEventListener("click", async () => {
      const origin = $("grantHost").dataset.origin;
      if (!origin) return;
      if (typeof chrome === "undefined" || !chrome.permissions?.request) {
        hostMessage("This browser build does not expose optional permissions.", "bad");
        return;
      }
      try {
        chrome.permissions.request({ origins: [origin] }, async (granted) => {
          if (granted) {
            hostMessage("Host allowed. Checking for updates…", "ok");
            await syncHostButton();
            await refreshUpdate(true);
          } else {
            hostMessage("Not allowed, so updates and presence cannot reach that host.", "bad");
          }
        });
      } catch (err) {
        hostMessage(String(err.message || err), "bad");
      }
    });
  }
  if ($("username")) {
    $("username").addEventListener("change", (e) => save({ username: e.target.value.trim() }));
  }

  if ($("measureBtn")) {
    $("measureBtn").addEventListener("click", async () => {
      const btn = $("measureBtn");
      btn.disabled = true;
      btn.textContent = "Measuring…";
      const res = await background({ type: "measure" });
      btn.disabled = false;
      btn.textContent = "Measure";
      if (res?.ok && res.latency) {
        latency = res.latency;
        renderLatency();
      } else {
        $("pingNote").textContent = "Could not measure — is roblox.com reachable?";
      }
    });
  }

  if ($("detectBtn")) {
    $("detectBtn").addEventListener("click", async () => {
      const btn = $("detectBtn");
      btn.disabled = true;
      btn.textContent = "Checking…";
      const res = await background({ type: "resolveIdentity" });
      btn.disabled = false;
      btn.textContent = "Detect account";
      if (res?.ok && res.identity) {
        identity = res.identity;
        renderIdentity();
      } else {
        $("idBox").innerHTML = `<span class="id-empty">Roblox did not report a signed-in account. Sign in to roblox.com and try again.</span>`;
      }
    });
  }

  if ($("openPresence")) {
    $("openPresence").addEventListener("click", async () => {
      const res = await background({ type: "presence" });
      const count = res?.count ?? (res?.users || []).length;
      if (res?.unsupported) {
        const host = res.base ? res.base.replace(/^https?:\/\//, "") : "this host";
        $("presenceMsg").textContent = `${host} serves the download and update feed but no player roster, so nobody is listed here.`;
        return;
      }
      $("presenceMsg").textContent = res?.ok
        ? `${count} ${count === 1 ? "account" : "accounts"} online on this host.`
        : "Host unreachable — check the host address.";
    });
  }

  $("themeBtn").addEventListener("click", () => {
    save({ theme: settings.theme === "dark" ? "light" : "dark" });
  });

  /* ---------- update card ---------- */
  if ($("autoUpdateCheck")) {
    $("autoUpdateCheck").addEventListener("change", (e) => {
      save({ autoUpdateCheck: e.target.checked });
      if (e.target.checked) refreshUpdate(true);
    });
  }

  if ($("updCheck")) {
    $("updCheck").addEventListener("click", async () => {
      const btn = $("updCheck");
      btn.disabled = true;
      btn.textContent = "Checking…";
      await refreshUpdate(true);
      btn.disabled = false;
      btn.textContent = "Check now";
      if (updateState?.error?.error) updMessage("Could not verify the feed: " + updateState.error.error, "bad");
      else if (updateState?.update?.available) updMessage("A newer build is published.", "ok");
      else updMessage("You are on the latest build.", "ok");
    });
  }

  /* Download goes through the worker so the bytes are hashed before the file
   * is offered. If the hash does not match the signed manifest, the user is
   * told not to install rather than being handed a corrupt archive. */
  if ($("updDownload")) {
    $("updDownload").addEventListener("click", async () => {
      const upd = updateState?.update;
      if (!upd?.downloadUrl) return updMessage("No signed download in the feed.", "bad");

      const btn = $("updDownload");
      btn.disabled = true;
      btn.textContent = "Checking…";
      updMessage("");

      const check = await background({ type: "verifyDownload", url: upd.downloadUrl });
      btn.disabled = false;
      btn.textContent = "Download";

      if (!check?.ok) {
        updMessage(
          check?.error
            ? "Not downloading: " + check.error
            : "Not downloading: the file did not match the signed hash.",
          "bad"
        );
        return;
      }

      updMessage(`Hash matches the signed manifest (${Math.round((check.bytes || 0) / 1024)} KB). Opening the download.`, "ok");
      try {
        if (typeof chrome !== "undefined" && chrome.tabs?.create) chrome.tabs.create({ url: upd.downloadUrl });
        else window.open(upd.downloadUrl, "_blank", "noopener");
      } catch {
        window.open(upd.downloadUrl, "_blank", "noopener");
      }
    });
  }

  /* Reload works because chrome.runtime.reload() re-reads the unpacked folder.
   * It only helps after the new files are in place, which the message says. */
  if ($("updReload")) {
    $("updReload").addEventListener("click", () => {
      if (typeof chrome === "undefined" || !chrome.runtime?.reload) {
        updMessage("Reload from chrome://extensions (Developer mode → Reload).", "bad");
        return;
      }
      updMessage("Reloading…", "ok");
      setTimeout(() => {
        try {
          chrome.runtime.reload();
        } catch {
          updMessage("Reload from chrome://extensions (Developer mode → Reload).", "bad");
        }
      }, 400);
    });
  }

  if ($("updLater")) {
    $("updLater").addEventListener("click", async () => {
      const version = updateState?.update?.latestVersion;
      if (version) await background({ type: "declineUpdate", version });
      if (updateState) updateState.pending = false;
      if (updateState?.update) updateState.update.available = false;
      renderUpdate();
      updMessage("Hidden until the next check.", "ok");
    });
  }

  if ($("annClose")) {
    $("annClose").addEventListener("click", async () => {
      const card = $("annCard");
      const key = card?.dataset?.seenKey;
      if (key) {
        try {
          window.localStorage.setItem(key, "1");
        } catch {}
      }
      if (remoteConfig?.announcement?.id) {
        await background({ type: "dismissAnnouncement", id: remoteConfig.announcement.id });
      }
      card.hidden = true;
    });
  }

  $("copyBtn").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(encode(settings));
      message("Code copied.", "ok");
    } catch {
      message("Select the code and copy manually.", "bad");
    }
  });

  $("applyBtn").addEventListener("click", () => {
    const raw = $("pasteCode").value;
    if (!raw.trim()) return message("Paste a code first.", "bad");
    try {
      const patch = decode(raw);
      save(patch);
      $("pasteCode").value = "";
      message("Applied — reload roblox.com if a game page is open.", "ok");
    } catch {
      message("That is not a valid BR1 code.", "bad");
    }
  });

  $("pasteCode").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("applyBtn").click();
  });

  const siteUrl = stored.siteUrl || settings.siteUrl || DEFAULTS.siteUrl;
  $("dashLink").addEventListener("click", (e) => {
    e.preventDefault();
    if (typeof chrome !== "undefined" && chrome.tabs?.create) chrome.tabs.create({ url: siteUrl + "/dashboard.html" });
    else window.open(siteUrl + "/dashboard.html", "_blank", "noopener");
  });

  /* refresh measurement/identity when the popup opens, without blocking paint */
  if (hasChrome) {
    background({ type: "getLatency" }).then((r) => {
      if (r?.ok && r.latency?.median != null) {
        latency = r.latency;
        renderLatency();
      }
    });
    background({ type: "getIdentity" }).then((r) => {
      if (r?.ok && r.identity?.userId) {
        identity = r.identity;
        renderIdentity();
      }
    });
    refreshRemote();
    refreshUpdate(false);
  }
}

boot();
