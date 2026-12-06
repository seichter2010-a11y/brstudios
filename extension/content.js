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
    /* true when the configured host answers 404 for /api/presence: it serves
     * the download and update feed, but hosts no roster */
    presenceUnsupported: false,
    presenceHost: null,
    /* Signed remote config: DOM selectors and feature flags that can change
     * without shipping a new build. Roblox reshuffles its markup often enough
     * that hardcoding every selector means a broken release every time. */
    remote: { selectors: {}, features: {} },
    ids: { blocks: new WeakMap() },
    /* set while an identity lookup is in flight, so the DOM observer does not
     * queue a second render for the same profile */
    identityPending: false,
  };

  /* Defaults, overridable by the signed remote config. Each is a group of
   * fallback selectors joined into one, which is what querySelector accepts. */
  const SEL_DEFAULTS = {
    /* Roblox's current profile header is `.user-profile-header`, which sits
     * inside `#user-profile-header-bg` and `.profile-header-overlay`.
     * `[class*='profile-header']` was a trap twice over: querySelector returns
     * the first match in DOCUMENT order, not selector order, and the overlay
     * (which also holds the 3D avatar view) comes first. It also wrapped the
     * `.user-profile-header` itself, so the cover plus its 150px padding landed
     * across the avatar. Match the specific blocks instead, and exclude the
     * overlay by name. */
    profileHeader:
      ".user-profile-header, #user-profile-header-bg, .profile-header:not(.profile-header-overlay), #profile-header",
    /* Measured on a live profile: the display name is
     * `#profile-header-title-container-name.text-heading-large`, and there is
     * no `h1` and no `.profile-name` on the page at all. The old list matched
     * nothing, so badges silently never appeared. */
    profileName:
      "#profile-header-title-container-name, [id*='title-container-name'], .profile-name, [class*='profile-name'], .text-heading-large, h1, .text-name",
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

  /* Selector resolution that cannot take the UI down.
   * The signed remote config can override a selector, which is the point — but
   * that also means a published override can go stale when Roblox renames an
   * element. A stale `profileName` matched nothing, so `sel()` returned it and
   * every badge silently disappeared even though the shipped defaults were
   * correct. So: try the remote selector, and if it finds nothing, fall through
   * to the built-in one. Remote config stays authoritative when it works. */
  function queryFirst(name, root) {
    const scope = root || document;
    const remote = S.remote?.selectors?.[name];
    if (typeof remote === "string" && remote.trim()) {
      try {
        const hit = scope.querySelector(remote);
        if (hit) return hit;
      } catch {
        /* an unusable selector must not throw away the defaults */
      }
    }
    const fallback = SEL_DEFAULTS[name];
    if (!fallback) return null;
    try {
      return scope.querySelector(fallback);
    } catch {
      return null;
    }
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
    owner: { label: "Owner", icon: "✓", title: "Creator of the B_RStudios extension" },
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

  /* The same city table the popup, dashboard and worker use. `budget` is the
   * round trip at which that city is the closest plausible match; it is an
   * estimate, because Roblox never says which datacenter an instance runs in.
   *
   * Why this exists: Roblox's `ping` field is the latency *Roblox* reports for
   * an instance. It is not this browser's ping to that instance, so sorting by
   * it alone can happily hand you a server on the other side of the planet.
   * Picking a location turns that number into a filter with a stated ceiling. */
  const CITIES = [
    ["auto", "Automatic", 0],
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

  function cityRow(id) {
    return CITIES.find((c) => c[0] === id) || null;
  }

  /* Ceiling for "acceptably near", in Roblox-reported ms.
   *  - an explicit city uses that city's budget
   *  - Automatic derives one from this browser's own measurement
   *  - Anywhere means no ceiling at all */
  function pingCeiling() {
    const s = S.settings || {};
    if (s.regionCity === "any") return 0;
    const row = cityRow(s.regionCity);
    if (row && row[2]) return row[2];
    const base = S.latency?.median;
    if (!base) return 0;
    const factor = flag("autoCeilingFactor", 3.2);
    return Math.max(160, Math.round(base * factor));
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

  /* Remembers how many servers the location rule hid, so the panel can say so
   * instead of silently showing a short list. */
  let lastHidden = { hidden: 0, ceiling: 0 };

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

    /* Location filter. Kept as "prefer, never empty": if every server is
     * outside the ceiling we show the closest ones and say so, because an
     * empty list would be worse than an honest short one. */
    const ceiling = pingCeiling();
    let hidden = 0;
    if (ceiling) {
      const near = out.filter((x) => x.ping == null || x.ping <= ceiling);
      hidden = out.length - near.length;
      if (near.length) out = near;
      else hidden = 0;
    }
    lastHidden = { hidden, ceiling };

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

      /* Say where the pick is aimed instead of pretending the number is
       * geography. Updated whenever the location changes. */
      function refreshNearbyLabel() {
        const s = S.settings || {};
        const row = cityRow(s.regionCity);
        if (s.regionCity === "any") {
          nearby.title = "Join the instance Roblox reports the lowest ping for. No location limit.";
          nearby.textContent = "Best ping";
        } else if (row && row[2]) {
          nearby.title = `Join the lowest-ping instance within ${row[2]} ms — your ${row[1]} ceiling. Server regions are estimated from that budget.`;
          nearby.textContent = `Best near ${row[1]}`;
        } else {
          const ceiling = pingCeiling();
          nearby.title = ceiling
            ? `Join the lowest-ping instance within ${ceiling} ms, derived from your measured connection.`
            : "Join the lowest-ping instance. Measure your connection once for a distance limit.";
          nearby.textContent = "Best ping";
        }
      }
      refreshNearbyLabel();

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
        const randomLabel = "Random server";
        btn.textContent = "Finding…";
        const list = await loadServers(placeId);
        const pool = filterServers(list);
        bar.classList.remove("brs-busy");
        btn.disabled = false;
        nearby.disabled = false;
        btn.textContent = randomLabel;
        refreshNearbyLabel();

        if (!pool.length) {
          btn.textContent = "No servers";
          setTimeout(() => (btn.textContent = randomLabel), 2200);
          return;
        }

        const server =
          mode === "best"
            ? pool.slice().sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999))[0]
            : pool[Math.floor(Math.random() * pool.length)];

        const where = cityRow(S.settings?.regionCity);
        const tag = where && where[2] ? ` · ${where[1]} ~` : "";
        btn.textContent = `${server.ping ?? "?"} ms${tag} · joining…`;
        join(placeId, server.id);
        api({ type: "sessionStart", placeId });
      }

      btn.addEventListener("click", () => pick("random"));
      nearby.addEventListener("click", () => pick("best"));
      /* location changes elsewhere must show up on this button */
      bar.dataset.nearby = "1";
      S.refreshNearbyLabel = refreshNearbyLabel;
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
          <label class="brs-field">
            <span class="brs-field-label">Near</span>
            <select class="brs-select" data-city></select>
          </label>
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

      const citySelect = panel.querySelector("[data-city]");
      for (const [id, label] of CITIES) {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = label;
        citySelect.appendChild(o);
      }
      citySelect.value = S.settings.regionCity || "auto";

      panel.querySelector("[data-sort]").addEventListener("change", async (e) => {
        S.settings.sortMode = e.target.value;
        await api({ type: "setSettings", patch: { sortMode: e.target.value } });
        paint();
      });
      citySelect.addEventListener("change", async (e) => {
        S.settings.regionCity = e.target.value;
        await api({ type: "setSettings", patch: { regionCity: e.target.value } });
        if (S.refreshNearbyLabel) S.refreshNearbyLabel();
        paint();
      });
      panel.querySelector("[data-full]").addEventListener("change", async (e) => {
        S.settings.avoidFull = e.target.checked;
        await api({ type: "setSettings", patch: { avoidFull: e.target.checked } });
        paint();
      });
      panel.querySelector("[data-refresh]").addEventListener("click", () => refresh(true));
    } else {
      /* a settings change may have moved the location while this panel was
       * already mounted; keep the control honest without a re-render */
      const citySelect = panel.querySelector("[data-city]");
      if (citySelect && citySelect.value !== (S.settings.regionCity || "auto")) {
        citySelect.value = S.settings.regionCity || "auto";
      }
      panel.querySelector("[data-sort]").value = S.settings.sortMode;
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
      /* Describe the rule actually in force, including any remote tuning,
       * rather than restating shipped constants that may no longer apply. */
      const base = S.latency?.median;
      const where = cityRow(S.settings?.regionCity);
      const hiddenNote = lastHidden.hidden
        ? ` ${lastHidden.hidden} further-away server${lastHidden.hidden === 1 ? "" : "s"} hidden by your location.`
        : "";
      const ceilingNote = lastHidden.ceiling
        ? where && where[2]
          ? ` Your ${where[1]} pick accepts up to ${lastHidden.ceiling} ms.`
          : ` Automatic accepts up to ${lastHidden.ceiling} ms from your measured ${base ?? "—"} ms.`
        : "";

      foot.textContent =
        (pool.length > ROW_LIMIT ? `Showing ${ROW_LIMIT} of ${pool.length}. ` : "") +
        "Roblox reports each instance's ping; it does not publish server regions, so distance here is an estimate." +
        ceilingNote +
        hiddenNote;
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

  /* ---------------- 4. Profile cover / page background ----------------
   * Presets are pure CSS: a base gradient plus two soft blooms that drift at
   * different speeds. Nothing is fetched, so an animated cover cannot break
   * when a CDN is down, and no third-party image is rehosted. */
  const COVER_PRESETS = {
    aurora: {
      label: "Aurora",
      grad: "linear-gradient(135deg,#221a4d 0%,#4c2fa8 38%,#12b3a8 100%)",
      bloom: "radial-gradient(60% 75% at 18% 22%, rgba(160,132,255,.85), transparent 68%)",
      bloom2: "radial-gradient(55% 65% at 82% 74%, rgba(46,236,212,.72), transparent 70%)",
    },
    dusk: {
      label: "Dusk",
      grad: "linear-gradient(135deg,#2b1440 0%,#6d2a63 45%,#c14a5c 100%)",
      bloom: "radial-gradient(58% 70% at 22% 30%, rgba(255,138,180,.7), transparent 68%)",
      bloom2: "radial-gradient(50% 62% at 78% 72%, rgba(255,190,120,.6), transparent 70%)",
    },
    ocean: {
      label: "Ocean",
      grad: "linear-gradient(135deg,#08243f 0%,#0d5b7a 48%,#1fa9a0 100%)",
      bloom: "radial-gradient(62% 74% at 20% 26%, rgba(72,196,255,.7), transparent 68%)",
      bloom2: "radial-gradient(52% 66% at 80% 74%, rgba(64,240,208,.55), transparent 70%)",
    },
    ember: {
      label: "Ember",
      grad: "linear-gradient(135deg,#2a0d13 0%,#8a2b22 46%,#e08a3c 100%)",
      bloom: "radial-gradient(58% 72% at 24% 24%, rgba(255,140,90,.72), transparent 68%)",
      bloom2: "radial-gradient(52% 64% at 76% 76%, rgba(255,214,120,.55), transparent 70%)",
    },
    slate: {
      label: "Slate",
      grad: "linear-gradient(135deg,#181b26 0%,#333a52 50%,#5f6b8c 100%)",
      bloom: "radial-gradient(60% 72% at 22% 30%, rgba(190,205,255,.5), transparent 68%)",
      bloom2: "radial-gradient(54% 64% at 78% 72%, rgba(150,170,220,.45), transparent 70%)",
    },
    mono: {
      label: "Mono",
      grad: "linear-gradient(135deg,#111114 0%,#3a3a42 55%,#8d8d99 100%)",
      bloom: "radial-gradient(58% 70% at 20% 28%, rgba(255,255,255,.42), transparent 68%)",
      bloom2: "radial-gradient(52% 64% at 80% 72%, rgba(255,255,255,.24), transparent 70%)",
    },
    candy: {
      label: "Candy",
      grad: "linear-gradient(135deg,#3a1050 0%,#8f2d9e 44%,#ff7ab6 100%)",
      bloom: "radial-gradient(58% 70% at 22% 26%, rgba(255,168,232,.7), transparent 68%)",
      bloom2: "radial-gradient(52% 66% at 78% 74%, rgba(140,190,255,.55), transparent 70%)",
    },
    lime: {
      label: "Lime",
      grad: "linear-gradient(135deg,#0e2a12 0%,#2f6b23 46%,#a8d94a 100%)",
      bloom: "radial-gradient(58% 70% at 22% 28%, rgba(206,255,130,.6), transparent 68%)",
      bloom2: "radial-gradient(54% 66% at 78% 72%, rgba(120,235,190,.5), transparent 70%)",
    },
  };
  const COVER_KEYS = Object.keys(COVER_PRESETS);

  /* Custom covers are hex colours only: no `url()`, no `var()`, no semicolons,
   * so a value pasted into the settings cannot smuggle CSS or a remote fetch
   * into a content script running on roblox.com. */
  const COVER_CUSTOM_RE = /^#[0-9a-f]{6}$/i;

  function customCover(from, to) {
    if (!COVER_CUSTOM_RE.test(from || "") || !COVER_CUSTOM_RE.test(to || "")) return null;
    return {
      label: "Custom",
      grad: `linear-gradient(135deg,${from} 0%,${to} 100%)`,
      bloom: "radial-gradient(60% 72% at 20% 26%, rgba(255,255,255,.34), transparent 68%)",
      bloom2: "radial-gradient(54% 66% at 80% 74%, rgba(255,255,255,.2), transparent 70%)",
    };
  }

  /* Which preset a visitor actually sees: their own choice when the extension
   * allows per-user covers, the profile's public pick otherwise. */
  function coverFor(s, userId) {
    if (s.coverMode === "custom") {
      const c = customCover(s.customCoverFrom, s.customCoverTo);
      if (c) return c;
    }
    const chosen = COVER_PRESETS[s.profileTheme];
    if (chosen) return chosen;
    if (userId != null) return COVER_PRESETS[COVER_KEYS[userId % COVER_KEYS.length]];
    return COVER_PRESETS.aurora;
  }

  function setCoverVars(node, cover, staticMotion) {
    node.style.setProperty("--brs-grad", cover.grad);
    node.style.setProperty("--brs-bloom", cover.bloom);
    node.style.setProperty("--brs-bloom2", cover.bloom2);
    node.classList.toggle("brs-static", !!staticMotion);
  }

  /* Roblox ships a light theme by default, and its light theme paints text
   * near-black while leaving the containers transparent — measured on a real
   * game page: the title resolves to rgb(32,34,39) and no ancestor has a
   * background. Our backdrop therefore shows through and the text disappears.
   * Roblox's own `dark-theme` class flips that text to rgb(247,247,248), so
   * borrowing it is both the smallest change and the one that keeps Roblox's
   * own components (tabs, buttons, cookie bar) internally consistent.
   * We remember whether the page was already dark so turning the backdrop off
   * never leaves someone stuck in a theme they did not choose. */
  let themeBefore = null;

  function syncRobloxTheme(on) {
    const body = document.body;
    if (!body) return;
    if (on) {
      if (themeBefore === null) themeBefore = body.classList.contains("dark-theme");
      if (themeBefore) return;
      body.classList.add("dark-theme");
      body.classList.remove("light-theme");
      body.classList.remove("color-mode-light");
      body.classList.add("color-mode-dark");
    } else if (themeBefore !== null) {
      if (!themeBefore) {
        body.classList.remove("dark-theme");
        body.classList.remove("color-mode-dark");
        body.classList.add("light-theme");
        body.classList.add("color-mode-light");
      }
      themeBefore = null;
    }
  }

  function applyThemes() {
    const s = S.settings;
    if (!s) return;

    document.documentElement.style.setProperty("--brs-accent", s.accent);

    /* Page background. Roblox paints its own <body> white (measured), so an
     * overlay at z-index 0 would sit on top of text. Instead the gradient is
     * painted as the real page background and <body> is made transparent for
     * the duration, with a negative-z layer carrying the drifting blooms.
     * Turning it off restores the class and Roblox's own background. */
    const root = document.documentElement;
    const wantsBackdrop = !!s.globalTheme;
    root.classList.toggle("brs-has-bg", wantsBackdrop);
    syncRobloxTheme(wantsBackdrop);

    let backdrop = document.getElementById("brs-global");
    if (wantsBackdrop) {
      const cover = coverFor(s, S.identity?.userId ?? null);
      if (!backdrop) {
        backdrop = el("div");
        backdrop.id = "brs-global";
        backdrop.setAttribute("aria-hidden", "true");
        document.body.insertBefore(backdrop, document.body.firstChild);
      }
      setCoverVars(backdrop, cover, !s.animatedTheme);
      root.style.setProperty("--brs-page-grad", cover.grad);
      const alpha = Math.max(0.06, Math.min(1, s.themeOpacity / 100));
      backdrop.style.opacity = String(alpha);
    } else {
      if (backdrop) backdrop.remove();
      root.style.removeProperty("--brs-page-grad");
    }

    /* cover on the profile page.
     * Only mount it where a cover can actually sit behind the name. Roblox's
     * current header block is 176px tall and already below the 3D avatar view,
     * so a 140px banner there is just a bar across the middle of the header.
     * `data-testid="avatar-card-container"` marks the modern layout. */
    const isProfile = /\/users\/\d+\/profile/.test(location.pathname);
    const existing = document.getElementById("brs-banner");
    const modernHeader = !!document.querySelector("[data-testid='avatar-card-container']");
    if (!isProfile || modernHeader) {
      if (existing) {
        const oldHeader = existing.parentElement;
        existing.remove();
        if (oldHeader) oldHeader.classList.remove("brs-has-banner");
      }
      return;
    }
    const header = queryFirst("profileHeader");
    if (!header) {
      if (existing) existing.remove();
      return;
    }

    const cover = coverFor(s, userIdFromUrl());
    if (existing) {
      setCoverVars(existing, cover, !s.animatedTheme);
    } else {
      const banner = el("div", "brs-banner");
      banner.id = "brs-banner";
      setCoverVars(banner, cover, !s.animatedTheme);
      header.style.position = "relative";
      /* the cover sits behind the avatar/name block, so the header reserves
       * room for it rather than letting artwork cover the text */
      header.classList.add("brs-has-banner");
      header.insertBefore(banner, header.firstChild);
    }

    if (s.discordTag) {
      /* The cover is skipped on the modern profile layout, but the Discord tag
       * is not: it belongs next to the name wherever that is. */
      const tagHost = header || queryFirst("profileHeader");
      let tag = tagHost ? tagHost.querySelector(".brs-discord") : null;
      if (!tag && tagHost) {
        tag = el("span", "brs-discord");
        tagHost.appendChild(tag);
      }
      if (tag) tag.textContent = "discord: " + s.discordTag;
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

    const header = queryFirst("profileHeader");
    if (!header) return;

    /* The name node is the anchor: badges follow it inline, the way Roblox's
     * own Verified and Plus marks do, instead of stacking a row underneath. */
    const nameNode =
      queryFirst("profileName", header) ||
      header.querySelector("h1") ||
      header.querySelector(".text-name");
    if (!nameNode || !nameNode.parentElement) return;

    let holder = header.querySelector(".brs-idholder");
    if (!holder) {
      holder = el("span", "brs-idholder");
    }
    /* Put the chips directly beside the name. Two shapes exist in the wild:
     * a block-level h1 (chips must go inside it and it becomes a flex row), and
     * Roblox's current span with `text-truncate-end` + `overflow:hidden` — where
     * appending inside would clip the chips. For that shape the name already
     * sits in a flex row (`items-center gap-xsmall flex`), so the holder is
     * inserted after the name and the row lays it out inline for us. */
    const isBlockName = /^(H1|H2|H3)$/.test(nameNode.tagName);
    if (isBlockName) {
      if (holder.parentElement !== nameNode) nameNode.appendChild(holder);
      nameNode.classList.add("brs-name-line");
    } else {
      const row = nameNode.parentElement;
      if (holder.parentElement !== row || holder.previousElementSibling !== nameNode) {
        row.insertBefore(holder, nameNode.nextSibling);
      }
      row.classList.add("brs-name-row");
    }

    /* The render key includes the presence flag: the "Extension" chip depends
     * on the presence list, which usually arrives *after* the profile has
     * already been painted. Keying only on the user id meant that late change
     * was ignored and the chip never appeared. */
    const known =
      S.presence.some((u) => u.userId === userId) || S.identity?.userId === userId;
    const key = `${userId}:${known ? "k" : "-"}`;
    if (holder.dataset.key === key && holder.childElementCount) return;
    holder.dataset.key = key;
    holder.dataset.user = String(userId);

    /* ask once per user per page load */
    if (!identityCache.has(userId)) {
      holder.innerHTML = `<span class="brs-idrow-loading">checking…</span>`;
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

    /* If Roblox already renders its own verification next to this name,
     * ours would be a duplicate blue tick. Detect it rather than guessing. */
    const nativeBadge = header.querySelector(
      "[class*='verified'], [class*='verification'], img[alt*='erified' i], [aria-label*='erified' i]"
    );
    header.classList.toggle("brs-has-native-badge", !!nativeBadge);

    /* Order matters visually: the seal-like marks first, then group/role
     * chips. `user` is implied by the Extension chip, so it is dropped. */
    const shown = id.badges.filter((b) => b !== "user");
    if (id.owner) holder.appendChild(badgeChip("owner"));

    const rest = shown.filter((b) => b !== "owner");
    if (rest.length) holder.appendChild(badgeRow(rest));

    /* the "uses this extension" mark, using the `known` computed above */
    if (known) {
      const chip = badgeChip("early");
      chip.title = "Uses the B_RStudios extension";
      chip.querySelector("b").textContent = "Extension";
      chip.querySelector("i").textContent = "◈";
      holder.appendChild(chip);
    }
  }

  /* Small roster of who else is online with the extension. It only has data
   * when a shared host is configured; locally it honestly says so.
   * Profiles deliberately get no card: the only profile addition is the badges
   * beside the name, so there is nothing extra sitting under the header. */
  function renderPresenceCard() {
    const onProfile = /\/users\/\d+\/profile/.test(location.pathname);
    const existing = document.getElementById("brs-presence");
    if (onProfile || !S.settings?.presence) {
      if (existing) existing.remove();
      return;
    }
    if (!placeIdFromUrl()) return;

    let card = existing;
    const host = (S.settings.siteUrl || "").replace(/\/+$/, "");
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(host);

    if (!card) {
      card = el("div", "brs-presence");
      card.id = "brs-presence";
      /* the server panel supplies the natural slot on a game page; the play
       * area is the fallback when the panel has not mounted yet */
      const anchor =
        document.querySelector(".brs-panel-wrap") ||
        document.querySelector(sel("gameDetailPage"));
      if (!anchor) return;
      if (anchor.parentElement) anchor.parentElement.insertBefore(card, anchor.nextSibling);
      else anchor.appendChild(card);
    }

    const users = S.presence || [];
    card.innerHTML = "";
    const hostLabel = (S.presenceHost || host).replace(/^https?:\/\//, "");
    const head = el("div", "brs-presence-head");
    head.append(el("span", "brs-toolbar-label", "B_RStudios online"));
    head.append(
      el(
        "span",
        "brs-count",
        users.length
          ? `${users.length} seen`
          : S.presenceUnsupported
            ? "no roster"
            : isLocal
              ? "just this browser"
              : "nobody yet"
      )
    );
    card.appendChild(head);

    /* A static host can serve the download and update feed without hosting a
     * roster. Say that plainly instead of implying everyone is offline. */
    if (S.presenceUnsupported && !users.length) {
      card.appendChild(
        el(
          "p",
          "brs-presence-note",
          `${hostLabel} serves the download and update feed but no player roster, so this list stays empty by design. Set a host with a presence API in Settings to share who is online.`
        )
      );
      card.appendChild(el("p", "brs-presence-foot", `Updates from ${hostLabel}`));
      return;
    }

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
            ? "Only this machine is reporting in. Clear the Host field in Settings to use the public B_RStudios site so players on other machines appear here."
            : "Nobody else is online right now. Anyone using the extension shows up here within a minute."
        )
      );
    }
    card.appendChild(
      el("p", "brs-presence-foot", isLocal ? "Local host — presence is per-machine." : `Reporting to ${hostLabel}`)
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

  /* Debounced profile badge retry. The mutation observer fires in bursts while
   * Roblox renders, so this coalesces them into one render attempt instead of
   * one per mutation. `S.identityPending` stops the observer from stacking
   * more attempts while an identity lookup for this user is already in flight. */
  function queueProfileIdentity() {
    if (S.identityPending) return;
    clearTimeout(queueProfileIdentity._t);
    queueProfileIdentity._t = setTimeout(() => {
      S.identityPending = true;
      renderProfileIdentity().finally(() => {
        S.identityPending = false;
      });
    }, 250);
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
        S.presenceUnsupported = !!r?.unsupported;
        S.presenceHost = r?.base || null;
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

      /* Roblox hydrates profile content well after an SPA navigation, and a
       * cold profile load can take seconds. `onNavigate` returns early when the
       * pathname has not changed, so waiting solely on it meant a late-rendered
       * name never received its badges. Re-render whenever the page still has
       * work outstanding instead of only on path changes. */
      const pathChanged = location.pathname !== lastPath;
      if (pathChanged) onNavigate();

      if (!S.identityPending) {
        const onProfile = /\/users\/\d+\/profile/.test(location.pathname);
        if (onProfile && !document.querySelector(".brs-idholder")) {
          queueProfileIdentity();
        }
      }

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
