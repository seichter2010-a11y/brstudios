/* Shared site helpers: theme, storage, toasts, glow, sync code */
(function () {
  const KEY = "brstudios:settings:v2";
  const root = document.documentElement;

  const DEFAULTS = {
    theme: "dark",
    accent: "#7c5cff",
    regionCity: "auto",
    /* The public site, matching extension/background.js and popup.js: it serves
     * the download and the signed update feed. It is static, so /api/presence
     * is absent there and the UI says that rather than showing an empty roster.
     * A self-hosted copy that runs server.js is set explicitly in the dashboard. */
    siteUrl: "https://brstudios-app.netlify.app",
    username: "",
    latency: null,
    detectConnection: true,
    avoidFull: true,
    maxPlayers: 0,
    sortMode: "ping",
    hidePrivate: true,
    randomButton: true,
    quickPlay: true,
    badges: true,
    identityBadges: true,
    presence: true,
    maxPing: 0,
    profileTheme: "aurora",
    coverMode: "preset",
    customCoverFrom: "#4c2fa8",
    customCoverTo: "#12b3a8",
    animatedTheme: true,
    globalTheme: false,
    themeOpacity: 100,
    siteBg: "default",
    trackPlaytime: true,
    showLastOnline: true,
    discordTag: "",
    syncCode: "",
    profile: {
      display: "B_RStudios",
      group: "B_RStudios",
      bio: "Roblox group owner and developer. Obby builder, scripter, occasional artist.",
      banner: "aurora",
    },
    playtime: [
      { name: "Tower Defense Simulator", minutes: 412 },
      { name: "Adopt Me!", minutes: 168 },
      { name: "Doors", minutes: 96 },
      { name: "Blox Fruits", minutes: 64 },
    ],
  };

  const clone = (v) => JSON.parse(JSON.stringify(v));

  function merge(base, patch) {
    const out = clone(base);
    for (const k of Object.keys(patch ?? {})) {
      const pv = patch[k];
      if (pv && typeof pv === "object" && !Array.isArray(pv) && base[k] && typeof base[k] === "object") {
        out[k] = merge(base[k], pv);
      } else if (pv !== undefined) {
        out[k] = pv;
      }
    }
    return out;
  }

  let settings;
  try {
    const raw = localStorage.getItem(KEY);
    settings = raw ? merge(DEFAULTS, JSON.parse(raw)) : clone(DEFAULTS);
  } catch {
    settings = clone(DEFAULTS);
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {}
  }

  function applyTheme() {
    root.dataset.theme = settings.theme;
    root.style.setProperty("--accent", settings.accent);
    /* Site backdrop: default keeps the near-black canvas, everything else
     * swaps in an animated CSS gradient. Kept on <html> so the page sits over
     * it. Two colours per preset drive one shared rule, so there is a single
     * place where the look is defined. Custom reuses the profile-cover pair. */
    const bg = settings.siteBg && settings.siteBg !== "default" ? settings.siteBg : "";
    root.dataset.bg = bg;
    if (bg) {
      const pair =
        bg === "custom"
          ? [settings.customCoverFrom, settings.customCoverTo]
          : BG_COLORS[bg] || BG_COLORS.aurora;
      root.style.setProperty("--bg-a", pair[0]);
      root.style.setProperty("--bg-b", pair[1]);
    }
  }

  /* Two accent colours per animated backdrop preset. */
  const BG_COLORS = {
    aurora: ["#5b3fd6", "#12b3a8"],
    dusk: ["#7b2f6f", "#d4556a"],
    ocean: ["#0f6f9c", "#23bfb4"],
    ember: ["#a63a2c", "#e89543"],
    slate: ["#3b4360", "#7b88ad"],
    mono: ["#45454f", "#9a9aa6"],
    candy: ["#a63cb8", "#ff7ab6"],
    lime: ["#3d8a2c", "#b4dd55"],
  };

  /* #rrggbb -> a radial bloom with that hue */
  function bloom(hex, alpha) {
    const v = String(hex || "#4c2fa8").replace("#", "");
    const r = parseInt(v.slice(0, 2), 16) || 76;
    const g = parseInt(v.slice(2, 4), 16) || 47;
    const b = parseInt(v.slice(4, 6), 16) || 168;
    return `radial-gradient(56% 60% at 20% 26%, rgba(${r},${g},${b},${alpha}), transparent 68%)`;
  }

  /* soft animated glow behind everything */
  function glow() {
    const canvas = document.getElementById("glow");
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    let W = 0, H = 0, raf = 0, t0 = 0;
    const hex = (h) => {
      const v = String(h).replace("#", "");
      return [parseInt(v.slice(0, 2), 16) || 124, parseInt(v.slice(2, 4), 16) || 92, parseInt(v.slice(4, 6), 16) || 255];
    };
    let accent = hex(settings.accent);
    const orbs = Array.from({ length: 4 }, (_, i) => ({ p: Math.random() * 6.28, s: 0.15 + Math.random() * 0.2, r: 260 + Math.random() * 220, i }));

    function size() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth || window.innerWidth;
      H = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function frame(ts) {
      if (!t0) t0 = ts;
      const t = (ts - t0) / 1000;
      const light = root.dataset.theme === "light";
      ctx.fillStyle = light ? "#f6f6fb" : "#08080f";
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = light ? "source-over" : "lighter";
      for (const o of orbs) {
        const x = W * (0.5 + 0.42 * Math.sin(t * o.s + o.p));
        const y = H * (0.5 + 0.4 * Math.cos(t * o.s * 0.8 + o.p * 1.7));
        const [r, g, b] = o.i % 2 === 0 ? accent : [25, 224, 200];
        const a = light ? 0.07 : 0.13;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, o.r);
        grad.addColorStop(0, `rgba(${r},${g},${b},${a})`);
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, o.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      raf = requestAnimationFrame(frame);
    }

    size();
    window.addEventListener("resize", size);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      frame(1);
      cancelAnimationFrame(raf);
      return;
    }
    raf = requestAnimationFrame(frame);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
      } else {
        t0 = 0;
        raf = requestAnimationFrame(frame);
      }
    });
  }

  let timer = 0;
  function toast(msg, ms = 2600) {
    const el = document.querySelector(".toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("on");
    clearTimeout(timer);
    timer = setTimeout(() => el.classList.remove("on"), ms);
  }

  /* ---- sync code: BR1.<base64url(compact json)> ----
   * Only settings that differ from the defaults are encoded, with short keys,
   * so a code is usually under 120 characters. No account data is included. */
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

  /* Identity and measurement never travel in a sync code: a code carries
   * appearance preferences only. Badges are re-earned wherever it lands. */

  const pad64 = (s) => s + "=".repeat((4 - (s.length % 4)) % 4);
  const b64url = (str) =>
    btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64url = (str) =>
    decodeURIComponent(escape(atob(pad64(str.replace(/-/g, "+").replace(/_/g, "/")))));

  function makeSyncCode() {
    const out = { v: 2 };
    for (const [key, short] of CODE_MAP) {
      const value = settings[key];
      if (value === undefined || value === DEFAULTS[key]) continue;
      out[short] = typeof value === "boolean" ? (value ? 1 : 0) : value;
    }
    /* fall back to the full set when nothing differs, so an empty code never
     * silently means "keep whatever the extension already had" */
    if (Object.keys(out).length === 1) {
      for (const [key, short] of CODE_MAP) {
        const value = settings[key];
        if (value !== undefined) out[short] = typeof value === "boolean" ? (value ? 1 : 0) : value;
      }
    }
    return "BR1." + b64url(JSON.stringify(out));
  }

  function parseSyncCode(raw) {
    let code = String(raw || "").trim();
    if (!code) throw new Error("empty code");
    if (/^BR1\./i.test(code)) code = code.slice(4);
    const data = JSON.parse(unb64url(code));
    if (!data || typeof data !== "object") throw new Error("bad payload");
    const patch = {};
    for (const [key, short, kind] of CODE_MAP) {
      if (!(short in data)) continue;
      const value = data[short];
      patch[key] = kind === "b" ? !!Number(value) : kind === "n" ? Number(value) : String(value);
    }
    if (!Object.keys(patch).length) throw new Error("no settings in code");
    return patch;
  }

  function nav() {
    const path = location.pathname.split("/").pop() || "index.html";
    document.querySelectorAll(".nav-links a").forEach((a) => {
      const href = a.getAttribute("href");
      a.classList.toggle("on", href === path || (path === "" && href === "index.html"));
    });
  }

  /* ---- shared background picker ----
   * One control, mounted into each page's nav, so the site background can be
   * changed from anywhere rather than only from the dashboard. Everything it
   * writes is the same `siteBg` setting the dashboard uses. */
  const BG_PRESETS = {
    default: ["Default", "linear-gradient(135deg,#0b0b13,#12121d)"],
    aurora: ["Aurora", "linear-gradient(135deg,#221a4d,#4c2fa8 45%,#12b3a8)"],
    dusk: ["Dusk", "linear-gradient(135deg,#2b1440,#6d2a63 50%,#c14a5c)"],
    ocean: ["Ocean", "linear-gradient(135deg,#08243f,#0d5b7a 50%,#1fa9a0)"],
    ember: ["Ember", "linear-gradient(135deg,#2a0d13,#8a2b22 50%,#e08a3c)"],
    slate: ["Slate", "linear-gradient(135deg,#181b26,#333a52 50%,#5f6b8c)"],
    mono: ["Mono", "linear-gradient(135deg,#111114,#3a3a42 55%,#8d8d99)"],
    candy: ["Candy", "linear-gradient(135deg,#3a1050,#8f2d9e 45%,#ff7ab6)"],
    lime: ["Lime", "linear-gradient(135deg,#0e2a12,#2f6b23 50%,#a8d94a)"],
  };

  function mountBgPicker() {
    const menu = document.getElementById("bgPickMenu");
    const btn = document.getElementById("bgPickBtn");
    if (!menu || !btn) return;

    /* Local alias so the picker can write settings before window.Site exists;
     * Site.set below uses the same function, so both paths stay identical. */
    const apply = (patch) => {
      settings = merge(settings, patch);
      save();
      applyTheme();
      document.dispatchEvent(new CustomEvent("site:change", { detail: settings }));
    };

    const paint = () => {
      menu.innerHTML = "";
      for (const [id, [label, grad]] of Object.entries(BG_PRESETS)) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "bgpick-item";
        b.dataset.bg = id;
        const on = (settings.siteBg || "default") === id;
        if (on) b.classList.add("on");
        const sw = document.createElement("i");
        sw.style.background = grad;
        const tx = document.createElement("span");
        tx.textContent = label;
        b.append(sw, tx);
        b.addEventListener("click", () => {
          apply({ siteBg: id });
          paint();
        });
        menu.appendChild(b);
      }
      const custom = document.createElement("button");
      custom.type = "button";
      custom.className = "bgpick-item" + (settings.siteBg === "custom" ? " on" : "");
      const csw = document.createElement("i");
      csw.style.background = `linear-gradient(135deg,${settings.customCoverFrom},${settings.customCoverTo})`;
      custom.append(csw, Object.assign(document.createElement("span"), { textContent: "Custom…" }));
      custom.addEventListener("click", () => {
        apply({ siteBg: "custom" });
        paint();
        toast("Set your two colours in Dashboard → Site background.");
      });
      menu.appendChild(custom);
      menu.appendChild(
        Object.assign(document.createElement("p"), {
          className: "bgpick-note",
          textContent: "Animated, drawn in CSS. Saved in this browser.",
        })
      );
    };

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = menu.hidden;
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", () => {
      if (!menu.hidden) {
        menu.hidden = true;
        btn.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !menu.hidden) menu.hidden = true;
    });

    paint();
    document.addEventListener("site:change", paint);
  }

  window.Site = {
    KEY,
    DEFAULTS,
    get settings() {
      return settings;
    },
    set(patch) {
      settings = merge(settings, patch);
      save();
      applyTheme();
      document.dispatchEvent(new CustomEvent("site:change", { detail: settings }));
    },
    reset() {
      settings = clone(DEFAULTS);
      save();
      applyTheme();
      document.dispatchEvent(new CustomEvent("site:change", { detail: settings }));
    },
    save,
    applyTheme,
    makeSyncCode,
    parseSyncCode,
    toast,
  };

  applyTheme();
  glow();
  nav();
  mountBgPicker();
  document.addEventListener("DOMContentLoaded", nav);
})();
