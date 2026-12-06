/* B_RStudios — enhances roblox.com's own surfaces.
 *
 * What it does, on the real site:
 *   1. Random server button beside Play
 *   2. Latency badges + sorting on the native server list
 *   3. Quick-play button on thumbnails
 *   4. Profile banner theme (and optional global theme)
 *   5. Playtime session tracking
 *
 * No client injection, no cookie reads. Joins use Roblox's own launcher.
 */
(() => {
  if (window.__brsLoaded) return;
  window.__brsLoaded = true;

  const S = {
    settings: null,
    servers: [],
    placeId: null,
    placeName: null,
    latency: null,
    identity: null,
    presence: [],
    /* Signed remote config: DOM selectors and feature flags that can change
     * without shipping a new build. Roblox reshuffles its markup often enough
     * that hardcoding every selector means a broken release every time. */
    remote: { selectors: {}, features: {} },
    ids: { blocks: new WeakMap() },
  };

  /* Defaults, overridable by the signed remote config. Each is a group of
   * fallback selectors joined into one, which is what querySelector accepts. */
  const SEL_DEFAULTS = {
    profileHeader: ".profile-header, [class*='profile-header'], #profile-header",
    profileName: ".profile-name, [class*='profile-name'], h1, .text-name",
    playButtonContainer: "#game-details-play-button-container, .game-play-button, button[data-testid='play-button']",
    gameDetailPage: "#game-detail-page, .game-detail-page, #game-details-container, .game-home-page-container",
    serverListContainer: "#game-instances-container, .server-list-container",
    thumbnailCard: ".game-card, .game-tile, .experience-card, [class*='game-card-container']",
  };

  function sel(name) {
    const remote = S.remote?.selectors?.[name];
    if (typeof remote === "string" && remote.trim()) return remote;
    return SEL_DEFAULTS[name] || "";
  }

  function flag(name, fallback) {
    const value = S.remote?.features?.[name];
    /* Tuning numbers (band factors, floors) are part of the same signed config,
     * so accept finite numbers as well as booleans. Restricting this to
     * booleans silently ignored every numeric override. */
    if (typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    return fallback;
  }

  /* Called at boot and whenever the worker pushes a verified config. The
   * worker already dropped anything unsigned, but this is a second pass: it
   * keeps the shapes the renderers assume, so a hostile or mistaken config
   * cannot put a non-string selector into querySelector. */
  function applyRemote(config) {
    if (!config || typeof config !== "object") return;
    const selectors = {};
    const incoming = config.selectors;
    if (incoming && typeof incoming === "object") {
      for (const [key, value] of Object.entries(incoming)) {
        if (!(key in SEL_DEFAULTS)) continue;
        if (typeof value !== "string") continue;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > 200) continue;
        if (/[;{}]/.test(trimmed) || /javascript:/i.test(trimmed)) continue;
        selectors[key] = trimmed;
      }
    }
    const features = {};
    const inFeatures = config.features;
    if (inFeatures && typeof inFeatures === "object") {
      for (const [key, value] of Object.entries(inFeatures)) {
        if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(key)) continue;
        if (typeof value === "boolean") features[key] = value;
        else if (typeof value === "number" && Number.isFinite(value)) features[key] = value;
      }
    }
    S.remote = { selectors, features, announcement: config.announcement || null };
  }



  const PLACE_RE = /\/games\/(\d+)/;
  const USER_RE = /\/users\/(\d+)\/profile/;
  const placeIdFromUrl = () => {
    const m = location.pathname.match(PLACE_RE);
    return m ? Number(m[1]) : null;
  };
  const userIdFromUrl = () => {
    const m = location.pathname.match(USER_RE);
    return m ? Number(m[1]) : null;
  };

  /* ---------------- utilities ---------------- */
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* wait for a selector, then run a callback once */
  function when(selector, cb, { timeout = 12000, root = document } = {}) {
    const found = root.querySelector(selector);
    if (found) {
      cb(found);
      return;
    }
    const obs = new MutationObserver(() => {
      const node = root.querySelector(selector);
      if (node) {
        obs.disconnect();
        cb(node);
      }
    });
    obs.observe(root === document ? document.documentElement : root, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), timeout);
  }

  const api = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false }));
      } catch {
        resolve({ ok: false });
      }
    });

  /* Bands are derived from this browser's own measured round trip, so a
   * "good" server actually means good for this connection rather than for a
   * hardcoded assumption. The step up scales with the baseline so a fast
   * connection is judged more tightly than a slow one. Falls back to absolute
   * values only until a measurement exists.
   *
   * The three tuning numbers can be adjusted remotely if real-world data says
   * the bands are too strict or too loose. */
  function pingBand(ping) {
    if (ping == null) return "";
    const base = S.latency?.median;
    const floor = flag("bandFloorMs", 40);
    const nearFactor = flag("bandNearFactor", 0.6);
    const midFactor = flag("bandMidFactor", 2.2);

    if (base) {
      const good = Math.max(base, base + Math.min(floor, Math.round(base * nearFactor)));
      const mid = Math.max(good, Math.round(base * midFactor));
      if (ping <= good) return "brs-good";
      if (ping <= mid) return "brs-mid";
      return "brs-far";
    }
    if (ping <= 60) return "brs-good";
    if (ping <= 110) return "brs-mid";
    return "brs-far";
  }

  /* ---------------- identity badges ----------------
   * Badge types are earned from public Roblox facts, not typed in:
   *   owner    — the B_RStudios account itself
   *   staff    — a high rank in the B_RStudios group
   *   member   — any rank in the group
   *   verified — Roblox's own verified badge on the account
   *   user     — everyone else using the extension
   * Anything the page shows is rendered from a resolved record, so a name
   * cannot be dressed up as the owner just by typing it. */
  const BADGE_META = {
    owner: { label: "Owner", icon: "★", title: "Creator of the B_RStudios extension" },
    staff: { label: "Staff", icon: "◆", title: "Staff in the B_RStudios group" },
    member: { label: "Member", icon: "●", title: "Member of the B_RStudios group" },
    verified: { label: "Verified", icon: "✓", title: "Verified Roblox account" },
    early: { label: "Early", icon: "✦", title: "Installed before public release" },
    user: { label: "User", icon: "◈", title: "Uses the B_RStudios extension" },
  };

  const BADGE_ORDER = ["owner", "staff", "member", "verified", "early", "user"];

  /* Resolved identities, kept for the life of the page. Roblox pages mutate
   * constantly, and re-asking Roblox on every mutation would be both slow and
   * rude to their API. `null` means "asked and there is nothing to show". */
  const identityCache = new Map();


  function badgeChip(type) {
    const meta = BADGE_META[type];
    if (!meta) return null;
    const chip = el("span", `brs-idbadge brs-idb-${type}`);
    chip.title = meta.title;
    const icon = el("i", null, meta.icon);
    chip.append(icon, el("b", null, meta.label));
    return chip;
  }

  function badgeRow(types, { compact = false } = {}) {
    const row = el("span", "brs-idrow" + (compact ? " brs-idrow-compact" : ""));
    const sorted = [...new Set(types || [])].sort(
      (a, b) => BADGE_ORDER.indexOf(a) - BADGE_ORDER.indexOf(b)
    );
    for (const t of sorted) {
      const chip = badgeChip(t);
      if (chip) row.appendChild(chip);
    }
    return row;
  }


  /* ---------------- join ----------------
   * inject.js is declared as a MAIN-world content script, so the page-world
   * listener is normally present before this runs. These helpers stay as a
   * fallback for browsers without MAIN-world support. */
  S.joined = false;

  /* the declared MAIN-world script covers modern browsers; this only helps
   * older ones, and is wrapped because Roblox's CSP may refuse it */
  function injectBridge() {
    try {
      if (window.__brsBridge) return;
      const s = document.createElement("script");
      s.src = chrome.runtime.getURL("inject.js");
      s.onload = () => s.remove();
      (document.head || document.documentElement).appendChild(s);
    } catch {
      /* CSP-blocked or no runtime; the declared script handles it */
    }
  }

  function join(placeId, serverId) {
    S.joined = false;
    window.dispatchEvent(new CustomEvent("brs:join", { detail: { placeId, serverId } }));

    /* inject.js (MAIN world) acks once it has called the launcher or handed off
     * to the protocol handler. If nothing responds at all — for example on a
     * browser that did not load the MAIN-world script — do the protocol
     * handoff from here so the button is never a no-op. */
    setTimeout(() => {
      if (S.joined) return;
      S.joined = true;
      window.location.href = serverId
        ? `roblox://experiences/start?placeId=${placeId}&gameInstanceId=${serverId}`
        : `roblox://experiences/start?placeId=${placeId}`;
    }, 1200);
  }

  /* page world acknowledges a successful launcher call */
  window.addEventListener("brs:joined", () => {
    S.joined = true;
  });

  /* ---------------- server data ---------------- */
  async function loadServers(placeId) {
    const res = await api({ type: "servers", placeId });
    if (!res.ok) return [];
    S.servers = res.servers || [];
    return S.servers;
  }

  function sortServers(list, mode) {
    const out = list.slice();
    switch (mode) {
      case "smallest":
        return out.sort((a, b) => a.playing - b.playing);
      case "newest":
        return out.reverse();
      case "oldest":
        return out;
      default:
        return out.sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999));
    }
  }

  function filterServers(list) {
    const s = S.settings || {};
    let out = list.slice();
    if (s.avoidFull) {
      const notFull = out.filter((x) => !x.full);
      if (notFull.length) out = notFull;
    }
    if (s.maxPlayers > 0) {
      const capped = out.filter((x) => x.maxPlayers <= s.maxPlayers || x.playing < s.maxPlayers);
      if (capped.length) out = capped;
    }
    return sortServers(out, s.sortMode);
  }

  /* ---------------- 1. Play-area buttons ---------------- */
  function addPlayButtons() {
    const placeId = placeIdFromUrl();
    if (!placeId || !S.settings?.randomButton) return;

    when(sel("gameDetailPage"), (root) => {
      if (root.querySelector(".brs-actions")) return;

      const bar = el("div", "brs-actions");
      const btn = el("button", "brs-btn", "Random server");
      btn.type = "button";
      btn.title = "Join a random instance instead of wherever Roblox would put you";

      const nearby = el("button", "brs-btn brs-btn-ghost", "Best ping");
      nearby.type = "button";
      nearby.title = "Join the lowest-latency server right now";

      bar.appendChild(btn);
      bar.appendChild(nearby);

      const anchor =
        root.querySelector(sel("playButtonContainer")) ||
        root.querySelector(".btn-common-play-game-lg") ||
        root.firstElementChild;

      if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(bar, anchor.nextSibling);
      else root.appendChild(bar);

      async function pick(mode) {
        bar.classList.add("brs-busy");
        btn.disabled = true;
        nearby.disabled = true;
        btn.textContent = "Finding…";
        const list = await loadServers(placeId);
        const pool = filterServers(list);
        bar.classList.remove("brs-busy");
        btn.disabled = false;
        nearby.disabled = false;
        btn.textContent = "Random server";

        if (!pool.length) {
          btn.textContent = "No servers";
          setTimeout(() => (btn.textContent = "Random server"), 2200);
          return;
        }

        const server =
          mode === "best"
            ? pool.slice().sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999))[0]
            : pool[Math.floor(Math.random() * pool.length)];

        btn.textContent = `${server.ping ?? "?"} ms · joining…`;
        join(placeId, server.id);
        api({ type: "sessionStart", placeId });
      }

      btn.addEventListener("click", () => pick("random"));
      nearby.addEventListener("click", () => pick("best"));
    });
  }

  /* ---------------- 2. Server list, built from real data ----------------
   * Roblox's own rows do not expose instance ids, so badging them by position
   * was a guess. Instead we mount our own list beside the play area: every row
   * is a real instance with its real player count and Roblox-reported ping. */
  const ROW_LIMIT = 12;

  function serverRow(server, placeId) {
    const row = el("div", "brs-srv");

    const ping = el("span", "brs-badge " + pingBand(server.ping), server.ping == null ? "—" : `${server.ping} ms`);
    ping.title = "Latency Roblox reports for this instance";

    const players = el("span", "brs-srv-players", `${server.playing}/${server.maxPlayers}`);
    players.title = "Players in this instance";

    const bar = el("span", "brs-srv-bar");
    const fill = el("i");
    fill.style.width = Math.min(100, Math.round((server.playing / Math.max(1, server.maxPlayers)) * 100)) + "%";
    bar.appendChild(fill);

    const fps = el("span", "brs-srv-fps", server.fps == null ? "—" : `${Math.round(server.fps)} fps`);
    fps.title = "Server frame rate";

    const go = el("button", "brs-join", "Join");
    go.type = "button";
    go.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      go.disabled = true;
      go.textContent = "…";
      join(placeId, server.id);
      api({ type: "sessionStart", placeId, serverId: server.id, name: S.placeName });
      setTimeout(() => {
        go.disabled = false;
        go.textContent = "Join";
      }, 2500);
    });

    row.append(ping, players, bar, fps, go);
    if (server.playing >= server.maxPlayers) row.classList.add("brs-srv-full");
    return row;
  }

  function renderServers() {
    const placeId = placeIdFromUrl();
    if (!placeId || !S.settings?.badges) return;

    const anchor =
      document.querySelector(sel("playButtonContainer")) ||
      document.querySelector(sel("gameDetailPage")) ||
      null;
    if (!anchor) return;

    /* mount once, then animate the existing panel open */
    let panel = document.querySelector(".brs-panel-wrap");
    if (!panel) {
      panel = el("div", "brs-panel-wrap");
      panel.innerHTML = `
        <div class="brs-panel-head">
          <span class="brs-toolbar-label">B_RStudios servers</span>
          <span class="brs-count" data-count></span>
          <button class="brs-mini" type="button" data-refresh>Refresh</button>
        </div>
        <div class="brs-panel-controls">
          <select class="brs-select" data-sort>
            <option value="ping">Lowest ping</option>
            <option value="smallest">Smallest first</option>
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
          </select>
          <label class="brs-check"><input type="checkbox" data-full> Skip full</label>
        </div>
        <div class="brs-srv-list" data-list></div>
        <p class="brs-foot" data-foot></p>`;

      /* sit directly under the action buttons when they exist, so the order
       * reads: Play → Random server/Best ping → server list */
      const actions = document.querySelector(".brs-actions");
      const parent = anchor.parentElement || anchor;
      if (actions && actions.parentElement === parent) parent.insertBefore(panel, actions.nextSibling);
      else if (anchor.tagName === "BUTTON" && parent) parent.insertBefore(panel, anchor.nextSibling);
      else parent.insertBefore(panel, anchor.nextSibling || null);
      panel.querySelector("[data-sort]").value = S.settings.sortMode;
      panel.querySelector("[data-full]").checked = !!S.settings.avoidFull;

      panel.querySelector("[data-sort]").addEventListener("change", async (e) => {
        S.settings.sortMode = e.target.value;
        await api({ type: "setSettings", patch: { sortMode: e.target.value } });
        paint();
      });
      panel.querySelector("[data-full]").addEventListener("change", async (e) => {
        S.settings.avoidFull = e.target.checked;
        await api({ type: "setSettings", patch: { avoidFull: e.target.checked } });
        paint();
      });
      panel.querySelector("[data-refresh]").addEventListener("click", () => refresh(true));
    }

    const list = panel.querySelector("[data-list]");
    const foot = panel.querySelector("[data-foot]");
    const count = panel.querySelector("[data-count]");

    function paint(servers) {
      const source = servers || S.servers;
      if (!source.length) {
        list.innerHTML = `<p class="brs-empty">No public servers found for this experience right now.</p>`;
        count.textContent = "";
        foot.textContent = "";
        return;
      }
      const pool = filterServers(source);
      list.innerHTML = "";
      if (!pool.length) {
        list.innerHTML = `<p class="brs-empty">Every server is filtered out by your settings.</p>`;
        count.textContent = `${source.length} total`;
        return;
      }
      for (const server of pool.slice(0, ROW_LIMIT)) list.appendChild(serverRow(server, placeId));

      count.textContent = `${pool.length} match${pool.length === 1 ? "" : "es"}`;
      /* Describe the bands actually in force, including any remote tuning,
       * rather than restating shipped constants that may no longer apply. */
      const base = S.latency?.median;
      if (base) {
        const floor = flag("bandFloorMs", 40);
        const near = flag("bandNearFactor", 0.6);
        const mid = flag("bandMidFactor", 2.2);
        const good = Math.max(base, base + Math.min(floor, Math.round(base * near)));
        const midEdge = Math.max(good, Math.round(base * mid));
        foot.textContent =
          (pool.length > ROW_LIMIT ? `Showing ${ROW_LIMIT} of ${pool.length}. ` : "") +
          `Your measured path: ~${base} ms. Green is within ${good - base} ms of it, amber up to ${midEdge}, red beyond.` +
          " Roblox does not publish server datacenter regions.";
      } else {
        foot.textContent =
          (pool.length > ROW_LIMIT ? `Showing ${ROW_LIMIT} of ${pool.length}. ` : "") +
          "Ping comes from Roblox's own server list. Roblox does not publish server datacenter regions.";
      }
    }

    async function refresh(force) {
      const btn = panel.querySelector("[data-refresh]");
      btn.disabled = true;
      list.classList.add("brs-loading");
      const servers = await loadServers(placeId);
      list.classList.remove("brs-loading");
      btn.disabled = false;
      paint(servers);
    }

    paint();
    if (!panel.dataset.loaded) {
      panel.dataset.loaded = "1";
      refresh(false);
    }
  }

  /* ---------------- 3. Quick play on thumbnails ---------------- */
  function addQuickPlay() {
    if (!S.settings?.quickPlay) return;
    /* The card class is one of the most volatile parts of Roblox's markup,
     * so it comes from remote config too. */
    const cards = document.querySelectorAll(sel("thumbnailCard"));
    cards.forEach((card) => {
      if (card.querySelector(".brs-quick")) return;
      const link = card.querySelector("a[href*='/games/']");
      if (!link) return;
      const match = link.getAttribute("href").match(PLACE_RE);
      if (!match) return;
      const placeId = Number(match[1]);

      const btn = el("button", "brs-quick", "▶");
      btn.type = "button";
      btn.title = "Quick play";
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.textContent = "…";
        const list = await loadServers(placeId);
        const pool = filterServers(list);
        if (!pool.length) {
          btn.textContent = "✕";
          setTimeout(() => (btn.textContent = "▶"), 1800);
          return;
        }
        const best = pool[0];
        join(placeId, best.id);
        api({ type: "sessionStart", placeId, name: link.textContent.trim().slice(0, 40) });
      });
      card.style.position = "relative";
      card.appendChild(btn);
    });
  }

  /* ---------------- 4. Profile theme / global theme ---------------- */
  const THEMES = {
    aurora: "linear-gradient(120deg,#7c5cff,#19e0c8)",
    ember: "linear-gradient(120deg,#ff7a45,#ff3d81)",
    mono: "linear-gradient(120deg,#35354d,#a0a0bb)",
    tide: "linear-gradient(120deg,#2b6cff,#58e1ff)",
    neon: "linear-gradient(120deg,#ff2fd0,#2ff5ff)",
    forest: "linear-gradient(120deg,#1f7a4d,#9be15d)",
  };

  function applyThemes() {
    const s = S.settings;
    if (!s) return;

    document.documentElement.style.setProperty("--brs-accent", s.accent);

    /* global tint behind Roblox pages */
    let tint = document.getElementById("brs-global");
    if (s.globalTheme) {
      if (!tint) {
        tint = document.createElement("div");
        tint.id = "brs-global";
        document.body.appendChild(tint);
      }
      const alpha = Math.max(0.05, s.themeOpacity / 100) * 0.22;
      tint.style.background = THEMES[s.profileTheme] || THEMES.aurora;
      tint.style.opacity = String(alpha);
    } else if (tint) {
      tint.remove();
    }

    /* banner on the profile page */
    const isProfile = /\/users\/\d+\/profile/.test(location.pathname);
    if (!isProfile) return;

    const existing = document.getElementById("brs-banner");
    const header = document.querySelector(sel("profileHeader"));
    if (!header) return;

    if (existing) {
      existing.style.background = THEMES[s.profileTheme] || THEMES.aurora;
      existing.classList.toggle("brs-anim", !!s.animatedTheme);
      return;
    }

    const banner = el("div", "brs-banner" + (s.animatedTheme ? " brs-anim" : ""));
    banner.id = "brs-banner";
    banner.style.background = THEMES[s.profileTheme] || THEMES.aurora;
    header.style.position = "relative";
    /* the banner sits behind the avatar/name block, so give the header room
     * for it rather than letting it cover them */
    header.classList.add("brs-has-banner");
    header.insertBefore(banner, header.firstChild);

    if (s.discordTag) {
      const tag = el("span", "brs-discord", "discord: " + s.discordTag);
      header.appendChild(tag);
    }
  }

  /* ---------------- 4b. identity badges on profiles + presence ----------------
   * On a profile page we resolve that profile's Roblox id against public data
   * and show the badges it actually earned. The owner badge is impossible to
   * fake here because it comes from the account id, not the display name. */
  async function renderProfileIdentity() {
    if (!S.settings?.identityBadges) return;
    const userId = userIdFromUrl();
    if (!userId) return;

    const header = document.querySelector(sel("profileHeader"));
    if (!header) return;

    /* anchor the row under the name, inside the header when possible */
    const nameNode =
      header.querySelector(sel("profileName")) ||
      header.querySelector("h1") ||
      header.querySelector(".text-name");

    let holder = header.querySelector(".brs-idholder");
    if (!holder) {
      holder = el("div", "brs-idholder");
      if (nameNode && nameNode.parentElement) nameNode.parentElement.insertBefore(holder, nameNode.nextSibling);
      else header.appendChild(holder);
    }

    if (holder.dataset.user === String(userId) && holder.childElementCount) return;
    holder.dataset.user = String(userId);

    /* ask once per user per page load */
    if (!identityCache.has(userId)) {
      holder.innerHTML = `<span class="brs-idrow-loading">Checking Roblox…</span>`;
      const res = await api({ type: "identityFor", userId });
      identityCache.set(userId, res.ok && res.identity ? res.identity : null);
    }

    if (holder.dataset.user !== String(userId)) return;
    const id = identityCache.get(userId);

    holder.innerHTML = "";
    if (!id) {
      /* not an extension user, or Roblox did not answer: show nothing rather
       * than inventing a badge */
      holder.remove();
      return;
    }

    holder.appendChild(badgeRow(id.badges));

    /* the "uses this extension" mark: an account is a known user when the
     * presence list has seen it, or when it is the signed-in account */
    const known = S.presence.some((u) => u.userId === id.userId) || S.identity?.userId === id.userId;
    if (known) {
      const chip = badgeChip("early");
      chip.title = "Uses the B_RStudios extension";
      chip.querySelector("b").textContent = "Extension";
      chip.querySelector("i").textContent = "◈";
      holder.appendChild(chip);
    }

    if (id.owner) {
      const note = el("span", "brs-owner-note", "Creator of this extension");
      holder.appendChild(note);
    }
  }

  /* Small roster of who else is online with the extension. It only has data
   * when a shared host is configured; locally it honestly says so. */
  function renderPresenceCard() {
    if (!S.settings?.presence) return;
    const onProfile = /\/users\/\d+\/profile/.test(location.pathname);
    if (!onProfile && !placeIdFromUrl()) return;

    let card = document.getElementById("brs-presence");
    const host = (S.settings.siteUrl || "").replace(/\/+$/, "");
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(host);

    if (!card) {
      card = el("div", "brs-presence");
      card.id = "brs-presence";
      /* on a profile the header supplies a natural slot; on a game page the
       * server panel does. Fall back to the play area container. */
      const anchor =
        (onProfile && document.querySelector(sel("profileHeader"))) ||
        document.querySelector(".brs-panel-wrap") ||
        document.querySelector(sel("gameDetailPage"));
      if (!anchor) return;
      if (anchor.parentElement) anchor.parentElement.insertBefore(card, anchor.nextSibling);
      else anchor.appendChild(card);
    }

    const users = S.presence || [];
    card.innerHTML = "";
    const head = el("div", "brs-presence-head");
    head.append(el("span", "brs-toolbar-label", "B_RStudios online"));
    head.append(el("span", "brs-count", users.length ? `${users.length} seen` : "just this browser"));
    card.appendChild(head);

    if (users.length) {
      const list = el("div", "brs-presence-list");
      for (const u of users) {
        const row = el("a", "brs-presence-row");
        row.href = `https://www.roblox.com/users/${u.userId}/profile`;
        row.target = "_blank";
        row.rel = "noopener";
        const avatar = el("span", "brs-presence-avatar", (u.name || "?").slice(0, 2).toUpperCase());
        const name = el("span", "brs-presence-name", u.displayName || u.name || `User ${u.userId}`);
        /* everyone in this list uses the extension, so the generic "user" chip
         * adds nothing; show only the badges that distinguish someone */
        const shown = (u.badges || []).filter((b) => b !== "user");
        row.append(avatar, name, badgeRow(shown.length ? shown : ["early"], { compact: true }));
        if (S.identity?.userId === u.userId) row.classList.add("brs-me");
        list.appendChild(row);
      }
      card.appendChild(list);
    } else {
      card.appendChild(
        el(
          "p",
          "brs-presence-note",
          isLocal
            ? "Only this machine is reporting in. Point Settings → Host at a shared B_RStudios address so players on other machines appear here."
            : "Nobody else is online right now. Anyone using the extension shows up here within a minute."
        )
      );
    }
    card.appendChild(
      el("p", "brs-presence-foot", isLocal ? "Local host — presence is per-machine." : `Reporting to ${host}`)
    );
  }

  /* ---------------- 5. playtime tracking ---------------- */

  let sessionPlace = null;

  function trackSession() {
    const placeId = placeIdFromUrl();
    if (!placeId || !S.settings?.trackPlaytime) return;
    if (sessionPlace === placeId) return;
    sessionPlace = placeId;
    api({ type: "sessionStart", placeId });
  }

  window.addEventListener("beforeunload", () => {
    if (sessionPlace) api({ type: "sessionEnd", placeId: sessionPlace, name: S.placeName });
  });

  /* ---------------- router ---------------- */
  let lastPath = location.pathname;
  let timers = [];

  function runAll() {
    timers.forEach(clearTimeout);
    timers = [];
    if (!S.settings) return;

    applyThemes();
    renderProfileIdentity();
    renderPresenceCard();

    if (placeIdFromUrl()) {
      addPlayButtons();
      renderServers();
      loadServers(placeIdFromUrl()).then(() => {
        /* re-paint once real data is in, and stash the name for playtime */
        renderServers();
        api({ type: "placeInfo", placeId: placeIdFromUrl() }).then((r) => {
          if (r.ok && r.name) S.placeName = r.name;
        });
        trackSession();
      });
    }

    addQuickPlay();
  }

  function onNavigate() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    sessionPlace = null;
    for (const t of timers) clearTimeout(t);
    timers = [
      setTimeout(runAll, 350),
      setTimeout(runAll, 1200),
      setTimeout(runAll, 2600),
    ];
  }

  /* ---------------- boot ---------------- */
  (async () => {
    try {
      injectBridge();

      /* Remote config first: it can change the selectors the very first paint
       * uses, so loading it later would mean rendering against stale markup
       * and then correcting it. A failure here is harmless — the defaults in
       * SEL_DEFAULTS are what the code shipped with. */
      try {
        const remote = await api({ type: "getRemoteConfig" });
        if (remote?.ok && remote.config) applyRemote(remote.config);
      } catch {}

      const res = await api({ type: "getSettings" });
      S.settings = res.settings || {};
      runAll();

      /* measurement + identity in the background; the UI upgrades when they
       * land instead of blocking the first paint */
      api({ type: "getLatency" }).then((r) => {
        if (!r?.ok || !r.latency?.median) return;
        S.latency = r.latency;
        renderServers();
        applyThemes();
      });

      api({ type: "getIdentity" }).then((r) => {
        if (!r?.ok) return;
        S.identity = r.identity;
        renderPresenceCard();
      });

      api({ type: "presence" }).then((r) => {
        S.presence = Array.isArray(r?.users) ? r.users : [];
        renderPresenceCard();
        renderProfileIdentity();
      });
    } catch (err) {
      /* one bad step must not leave the page without a panel */
      console.warn("[B_RStudios] startup problem", err);
      S.settings = S.settings || {};
      try {
        runAll();
      } catch {}
    }

    /* Roblox is a single-page app; watch history + DOM churn */
    const push = history.pushState;
    history.pushState = function (...args) {
      push.apply(this, args);
      onNavigate();
    };
    window.addEventListener("popstate", onNavigate);

    const mo = new MutationObserver((records) => {
      /* ignore our own writes, otherwise we re-render forever */
      let foreign = false;
      for (const r of records) {
        const t = r.target;
        const node = t.nodeType === 1 ? t : t.parentElement;
        if (node && node.closest && node.closest(".brs-actions, .brs-panel-wrap, .brs-quick")) continue;
        foreign = true;
        break;
      }
      if (!foreign) return;

      onNavigate();
      /* the play area renders late on Roblox; retry the panel without spam */
      if (placeIdFromUrl() && !document.querySelector(".brs-panel-wrap")) {
        clearTimeout(runAll._t);
        runAll._t = setTimeout(() => {
          addPlayButtons();
          renderServers();
        }, 700);
      }
      addQuickPlay();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });

    chrome.storage.onChanged.addListener((changes) => {
      if (!changes.settings) return;
      S.settings = { ...S.settings, ...changes.settings.newValue };
      runAll();
    });

    /* the popup nudges open tabs after applying a sync code */
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg) return;

      /* A freshly verified config arrived from the worker. Re-render in place
       * so new selectors and tuning apply without a page reload. The page is
       * already mounted, so this only repaints what we own. */
      if (msg.type === "remoteConfig") {
        applyRemote(msg.config);
        renderServers();
        renderProfileIdentity();
        renderPresenceCard();
        applyThemes();
        return;
      }

      if (msg.type !== "refresh") return;
      api({ type: "getSettings" }).then((r) => {
        S.settings = r.settings || S.settings;
        sessionPlace = null;
        runAll();
        trackSession();
      });
    });
  })();
})();
