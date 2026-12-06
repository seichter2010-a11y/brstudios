/* Background service worker.
 *
 * Roblox API traffic goes through here so the page's own origin/CORS rules
 * never matter, and so results can be cached across tabs.
 *
 * Four jobs beyond caching:
 *   1. Measure the real round trip from this browser to Roblox (latency)
 *   2. Resolve who the signed-in Roblox account is, using Roblox's own
 *      `users/authenticated` endpoint — the cookie stays in the browser and
 *      is never read by this code
 *   3. Heartbeat to the B_RStudios host so installs can see each other
 *   4. Check a signed release feed and fetch signed remote config
 */
importScripts("lib/verify.js");

/* A browser cannot replace an unpacked extension's code by itself: MV3 forbids
 * remote code execution, and an extension cannot write into its own folder.
 * Chromium only auto-updates extensions installed from a store or a signed
 * CRX. So "updating" here means: tell the user precisely that a newer version
 * exists, prove the download matches the signed manifest, and reload the
 * extension once they have replaced the files. Remote *config* is the part
 * that genuinely changes behaviour without reinstalling. */
const RELEASE_PATH = "/dist/release/update.json";

/* The public home of this extension. Shipped installs read the signed release
 * feed and post presence here, so a fresh install never has to be pointed at
 * anything — and never reaches for a machine-local address. */
const PUBLIC_SITE = "https://brstudios-app.netlify.app";

const SERVERS = (placeId, cursor) =>
  `https://games.roblox.com/v1/games/${placeId}/servers/Public?limit=100&excludeFullGames=false&sortOrder=Desc` +
  (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");

const DETAILS = (universeIds) => `https://games.roblox.com/v1/games?universeIds=${universeIds}`;
const UNIVERSE = (placeId) => `https://apis.roblox.com/universes/v1/places/${placeId}/universe`;
const USER = (id) => `https://users.roblox.com/v1/users/${id}`;
const USER_ROLES = (id) => `https://groups.roblox.com/v1/users/${id}/groups/roles`;
const AUTHENTICATED = "https://users.roblox.com/v1/users/authenticated";

/* Public Roblox facts that decide the owner + group badge. */
const OWNER_ID = 4381172084;
const GROUP_ID = 302474615;
const GROUP_NAME = "B_RStudios";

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
  profile: { display: "B_RStudios", group: "B_RStudios", bio: "", banner: "aurora" },
  playtime: [],
  recentServers: [],
};

const cache = new Map();
const TTL = 20000;

async function getJson(url, ttl = TTL) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return { ...hit.value, cached: true };
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Roblox returned ${res.status}`);
  const body = await res.json();
  const value = { body };
  cache.set(url, { at: Date.now(), value });
  return { ...value, cached: false };
}

/* ---------- settings ---------- */
async function getSettings() {
  const stored = await chrome.storage.local.get("settings");
  return { ...DEFAULTS, ...(stored.settings || {}) };
}

async function setSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

/* ---------------- 1. measured latency ----------------
 * A real round trip from this browser to Roblox over the network, not a
 * guess from a fixed table. Requests are cache-busted and the median of the
 * samples is used so one slow retransmit does not skew the result.
 *
 * The probe deliberately hits a tiny user endpoint rather than the server
 * list: that API is rate-limited, and burning it just to time a request
 * would break the actual server list. Any HTTP status counts as a valid
 * sample — the round trip already happened by the time it arrives. */
const PROBE_URL = "https://users.roblox.com/v1/users/1?_brs=1";
const PROBE_SAMPLES = 5;

const median = (list) => {
  const sorted = list.slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

/* The band only decides colour; the number is the measurement. */
function bandFor(ms) {
  if (ms == null) return "unknown";
  if (ms <= 70) return "good";
  if (ms <= 140) return "mid";
  return "far";
}

/* City is inferred from the measured round trip, and the inference is
 * labelled as such everywhere it surfaces. Roblox does not publish which
 * datacenter an instance runs in, so the honest signal is the ping.
 *
 * One table, shared by the popup, the dashboard and this worker, so the
 * suggested city never disagrees between surfaces. The budget is the round
 * trip at which that city is the closest plausible match. */
const CITY_BUDGETS = [
  ["ams", 75],
  ["fra", 45],
  ["lon", 105],
  ["par", 90],
  ["sto", 120],
  ["waw", 115],
  ["iad", 140],
  ["chi", 165],
  ["lax", 215],
  ["dfw", 185],
  ["sgp", 240],
  ["hnd", 230],
  ["syd", 265],
  ["gru", 200],
];

function cityFor(ms) {
  if (ms == null) return "auto";
  let best = null;
  for (const [id, budget] of CITY_BUDGETS) {
    const gap = Math.abs(ms - budget);
    if (!best || gap < best.gap) best = { id, gap };
  }
  return best ? best.id : "auto";
}

async function probeOnce(url) {
  const t0 = performance.now();
  try {
    /* no-store keeps a service-worker cache from faking a fast reply */
    const res = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
    await res.text().catch(() => "");
    return performance.now() - t0;
  } catch {
    return null;
  }
}

async function measureLatency(settings) {
  const s = settings || (await getSettings());
  const samples = [];
  for (let i = 0; i < PROBE_SAMPLES; i++) {
    const ms = await probeOnce(`${PROBE_URL}&_brs=${Date.now()}-${i}`);
    if (ms != null) samples.push(ms);
  }

  /* The B_RStudios host is a second, independent path worth showing. It only
   * answers if this install points at a reachable server. */
  let hostMs = null;
  if (s.siteUrl && /^https?:/i.test(s.siteUrl)) {
    const base = s.siteUrl.replace(/\/+$/, "");
    const hostSamples = [];
    for (let i = 0; i < 3; i++) {
      const ms = await probeOnce(`${base}/api/ping?_brs=${Date.now()}-${i}`);
      if (ms != null) hostSamples.push(ms);
    }
    hostMs = median(hostSamples);
  }

  const value = median(samples);
  const result = {
    at: Date.now(),
    samples: samples.map((n) => Math.round(n)),
    median: value == null ? null : Math.round(value),
    min: samples.length ? Math.round(Math.min(...samples)) : null,
    max: samples.length ? Math.round(Math.max(...samples)) : null,
    jitter: samples.length > 1 ? Math.round(Math.max(...samples) - Math.min(...samples)) : null,
    host: hostMs == null ? null : Math.round(hostMs),
    band: bandFor(value),
    city: cityFor(value),
    ok: samples.length > 0,
  };

  /* Servers far above your own best round trip are the ones that feel bad.
   * Two and a bit times the measured baseline is a reasonable ceiling, and it
   * is derived from the measurement rather than hardcoded. */
  result.ceiling = value == null ? null : Math.min(500, Math.max(70, Math.round(value * 2.2)));

  if (result.ok) await chrome.storage.local.set({ latency: result });
  return result;
}

async function getLatency(maxAge = 10 * 60_000) {
  const stored = (await chrome.storage.local.get("latency")).latency;
  if (stored && Date.now() - stored.at < maxAge) return stored;
  return measureLatency();
}

/* ---------------- 2. identity + badges ----------------
 * `users/authenticated` is Roblox's own "who am I" endpoint. Asking it with
 * the browser's existing session is the same thing roblox.com does on load;
 * the response body contains only the public identity, and this code never
 * touches the cookie itself. */
function badgesFor(userId, { hasVerifiedBadge, groupRank } = {}) {
  const out = ["user"];
  if (Number(userId) === OWNER_ID) out.push("owner");
  if (groupRank != null) out.push(groupRank >= 200 ? "staff" : "member");
  if (hasVerifiedBadge) out.push("verified");
  return [...new Set(out)];
}

async function identityDirect(userId) {
  const u = await getJson(USER(userId), 120_000);
  const user = u.body || {};
  let groupRank = null;
  try {
    const roles = await getJson(USER_ROLES(userId), 120_000);
    const row = (roles.body?.data || []).find((g) => g?.group?.id === GROUP_ID);
    if (row) groupRank = row.role?.rank ?? null;
  } catch {
    groupRank = null;
  }
  return {
    userId: Number(userId),
    name: user.name ?? null,
    displayName: user.displayName ?? user.name ?? null,
    created: user.created ?? null,
    groupRank,
    owner: Number(userId) === OWNER_ID,
    badges: badgesFor(userId, { hasVerifiedBadge: !!user.hasVerifiedBadge, groupRank }),
    source: "roblox",
    at: Date.now(),
  };
}

async function detectOwnAccount() {
  try {
    const res = await fetch(AUTHENTICATED, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.id ? Number(body.id) : null;
  } catch {
    return null;
  }
}

async function resolveIdentity(settings) {
  const s = settings || (await getSettings());

  /* An explicitly chosen username wins, so a user can show a different
   * account than whatever happens to be signed in. */
  let userId = null;
  if (s.username) {
    const resolved = await resolveUsername(s.username);
    userId = resolved?.userId ?? null;
  }
  if (!userId) userId = await detectOwnAccount();

  if (!userId) {
    return { ok: false, error: "not signed in to roblox.com", at: Date.now() };
  }

  const identity = await identityDirect(userId);
  await chrome.storage.local.set({ identity });
  return { ok: true, identity };
}

async function resolveUsername(username) {
  try {
    const res = await fetch("https://users.roblox.com/v1/usernames/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ usernames: [String(username)], excludeBannedUsers: true }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const hit = body?.data?.[0];
    return hit ? { userId: Number(hit.id), name: hit.name, displayName: hit.displayName } : null;
  } catch {
    return null;
  }
}

async function getIdentity(maxAge = 30 * 60_000) {
  const stored = (await chrome.storage.local.get("identity")).identity;
  if (stored && stored.ok !== false && Date.now() - stored.at < maxAge) return stored;
  const res = await resolveIdentity();
  return res.identity || { ok: false, at: Date.now() };
}

/* ---------------- 3. presence ----------------
 * Browsers cannot enumerate another machine's extensions, so "who else uses
 * this" has to be a shared list. This posts a heartbeat to the configured
 * B_RStudios host and reads back everyone currently online there.
 *
 * The default host is the public site, which serves the signed update feed but
 * has no /api routes. Presence is therefore optional by design: when the host
 * answers 404 for /api/presence, the UI says the roster is not hosted there
 * rather than reporting an empty list as if everyone were offline. */
const HEARTBEAT_MS = 60_000;

function siteBase(settings) {
  const raw = String(settings?.siteUrl || "").trim();
  if (!/^https?:/i.test(raw)) return null;
  return raw.replace(/\/+$/, "");
}

/* The signed release feed is static, so a host can serve updates without
 * serving presence. A 404 (or 501) on /api/presence means exactly that: the
 * host is not broken, it just has no roster. Recorded so the UI can say so
 * instead of claiming nobody is online. */
async function markPresenceSupport(base, supported) {
  try {
    if (supported) await chrome.storage.local.remove("presenceUnsupported");
    else await chrome.storage.local.set({ presenceUnsupported: { at: Date.now(), base } });
  } catch {}
}

const NO_ENDPOINT = new Set([404, 405, 501]);

async function pushPresence(settings) {
  const s = settings || (await getSettings());
  if (!s.presence) return { ok: false, skipped: true };
  const base = siteBase(s);
  if (!base) return { ok: false, skipped: true };

  const identity = await getIdentity();
  if (!identity?.userId) return { ok: false, skipped: true };

  try {
    const res = await fetch(`${base}/api/presence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: identity.userId,
        name: identity.name,
        displayName: identity.displayName,
        badges: identity.badges,
        version: chrome.runtime.getManifest().version,
      }),
    });
    if (!res.ok) {
      const unsupported = NO_ENDPOINT.has(res.status);
      await markPresenceSupport(base, !unsupported);
      return { ok: false, status: res.status, unsupported, base };
    }
    const body = await res.json();
    await chrome.storage.local.set({ presenceAt: Date.now() });
    await markPresenceSupport(base, true);
    return { ok: true, online: body?.online ?? null };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

async function fetchPresence(settings) {
  const s = settings || (await getSettings());
  if (!s.presence) return { ok: false, skipped: true, users: [] };
  const base = siteBase(s);
  if (!base) return { ok: false, skipped: true, users: [] };

  try {
    const res = await fetch(`${base}/api/presence?_=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) {
      const unsupported = NO_ENDPOINT.has(res.status);
      await markPresenceSupport(base, !unsupported);
      return { ok: false, status: res.status, unsupported, base, users: [] };
    }
    const body = await res.json();
    const users = Array.isArray(body?.users) ? body.users : [];
    await chrome.storage.local.set({ presenceCache: { at: Date.now(), users } });
    await markPresenceSupport(base, true);
    return { ok: true, users, count: users.length };
  } catch (err) {
    const cached = (await chrome.storage.local.get("presenceCache")).presenceCache;
    return { ok: false, error: String(err.message || err), users: cached?.users || [] };
  }
}

/* ---------------- 4. releases + remote config ----------------
 * The host serves a signed envelope at /dist/release/update.json. This worker
 * verifies the signature with the public key baked into lib/verify.js, and
 * refuses anything that does not check out. That matters: the feed carries
 * download URLs and DOM selectors, so an unsigned or spoofed one could point
 * at the wrong file or break the page.
 *
 * Two different things ride on the same feed:
 *   - update notices (a newer version exists; the user must act)
 *   - remote config (selectors, feature flags, an announcement) which takes
 *     effect immediately, because it is data rather than code
 */
const UPDATE_ALARM = "brs-update";
const UPDATE_CHECK_MS = 6 * 60 * 60_000; /* every six hours */
const UPDATE_REMIND_MS = 24 * 60 * 60_000; /* do not nag more than once a day */

let updatePromise = null;

function releaseUrl(settings) {
  const base = siteBase(settings);
  if (!base) return null;
  return base + RELEASE_PATH;
}

async function fetchSignedFeed(settings) {
  const url = releaseUrl(settings);
  if (!url) return { ok: false, error: "no host configured" };

  let res;
  try {
    res = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
  } catch (err) {
    return { ok: false, error: `could not reach host: ${String(err.message || err)}` };
  }
  if (!res.ok) return { ok: false, status: res.status, error: `host returned ${res.status}` };

  let envelope;
  try {
    envelope = await res.json();
  } catch {
    return { ok: false, error: "feed is not JSON" };
  }

  /* Signature first. Nothing in the payload is read before this passes. */
  const verified = await ReleaseCrypto.verifyEnvelope(envelope);
  if (!verified.ok) {
    const reason = String(verified.error || "signature rejected");
    await chrome.storage.local.set({
      updateError: { at: Date.now(), error: reason, url },
    });
    return { ok: false, error: reason, rejected: true };
  }

  const doc = ReleaseCrypto.normaliseUpdate(verified.payload);
  if (!doc.latestVersion) return { ok: false, error: "feed has no version" };

  return { ok: true, doc, raw: verified.payloadText };
}

/* Compares the signed feed against this build. */
function describeUpdate(currentVersion, doc) {
  const newer = ReleaseCrypto.compareVersions(doc.latestVersion, currentVersion) > 0;
  const belowMinimum = doc.minVersion
    ? ReleaseCrypto.compareVersions(currentVersion, doc.minVersion) < 0
    : false;

  return {
    currentVersion,
    latestVersion: doc.latestVersion,
    available: newer,
    required: belowMinimum,
    downloadUrl: doc.downloadUrl,
    sha256: doc.sha256,
    bytes: doc.bytes,
    notes: doc.notes,
    notesUrl: doc.notesUrl,
    publishedAt: doc.publishedAt,
  };
}

async function checkForUpdate(settings, { force = false } = {}) {
  const s = settings || (await getSettings());
  if (!force && !s.autoUpdateCheck) return { ok: false, skipped: true };

  const feed = await fetchSignedFeed(s);
  if (!feed.ok) {
    /* Record the failure so the popup can explain it, and keep the last known
     * good update on screen rather than blanking it because the network
     * hiccuped. A rejected signature must also clear the badge: we cannot
     * trust anything from that host. */
    await chrome.storage.local.set({
      updateCheckedAt: Date.now(),
      updateError: { at: Date.now(), error: feed.error || "check failed", rejected: !!feed.rejected },
    });
    if (feed.rejected) {
      await chrome.storage.local.remove("update");
      await paintBadge(null);
    }
    return feed;
  }

  const currentVersion = chrome.runtime.getManifest().version;
  const update = describeUpdate(currentVersion, feed.doc);

  /* Remote config is applied whether or not a newer version exists: it is
   * signed data, so it is safe to use immediately. */
  await applyRemoteConfig(feed.doc, s);

  await chrome.storage.local.set({
    update,
    updateCheckedAt: Date.now(),
    updateError: null,
  });

  await paintBadge(update);
  if (update.available) await notifyOnce(update, s);

  return { ok: true, update };
}

/* Remote config lives beside settings, never inside them: it is not a
 * user preference and a sync code must not carry it. */
async function applyRemoteConfig(doc, settings) {
  const current = (await chrome.storage.local.get("remoteConfig")).remoteConfig || {};
  const next = {
    at: Date.now(),
    version: doc.latestVersion,
    selectors: { ...(current.selectors || {}), ...doc.selectors },
    features: { ...(current.features || {}), ...doc.features },
    announcement: doc.announcement || null,
  };
  await chrome.storage.local.set({ remoteConfig: next });

  /* Tell open roblox.com tabs so selectors take effect without a reload.
   * chrome.tabs.query with a url filter normally needs the "tabs" permission;
   * it works here because roblox.com is already a declared host permission —
   * narrow host access buys exactly the pages the extension actually runs on.
   * If the browser still refuses, storage.onChanged in the page picks it up
   * and the next page load reads the stored config anyway. */
  try {
    const tabs = await chrome.tabs.query({ url: ["https://*.roblox.com/*", "https://web.roblox.com/*"] });
    for (const t of tabs || []) {
      if (t.id != null) {
        chrome.tabs.sendMessage(t.id, { type: "remoteConfig", config: next }, () => void chrome.runtime.lastError);
      }
    }
  } catch {
    /* push is a fast path; the content script also reads on boot */
  }

  return next;
}

async function getRemoteConfig() {
  const stored = (await chrome.storage.local.get("remoteConfig")).remoteConfig;
  return stored || { selectors: {}, features: {}, announcement: null };
}

/* The toolbar badge is the only always-visible signal, so it carries the
 * update state and clears itself. */
async function paintBadge(update) {
  try {
    if (update && update.available) {
      await chrome.action.setBadgeBackgroundColor({ color: update.required ? "#e5484d" : "#7c5cff" });
      await chrome.action.setBadgeText({ text: update.required ? "!" : "↑" });
      await chrome.action.setTitle({
        title: `B_RStudios ${update.currentVersion} → ${update.latestVersion} available`,
      });
      return;
    }
    await chrome.action.setBadgeText({ text: "" });
    await chrome.action.setTitle({ title: "B_RStudios" });
  } catch {
    /* action API can be unavailable during startup */
  }
}

/* One notification per version, and never more than once a day. */
async function notifyOnce(update, settings) {
  try {
    const stored = await chrome.storage.local.get(["notifiedVersion", "notifiedAt"]);
    if (stored.notifiedVersion === update.latestVersion) return;
    if (stored.notifiedAt && Date.now() - stored.notifiedAt < UPDATE_REMIND_MS) return;

    await chrome.storage.local.set({
      notifiedVersion: update.latestVersion,
      notifiedAt: Date.now(),
    });
  } catch {
    /* storage blip; the popup still shows the update */
  }
}

async function getUpdateState() {
  const currentVersion = chrome.runtime.getManifest().version;
  const stored = await chrome.storage.local.get([
    "update",
    "updateCheckedAt",
    "updateError",
    "declinedVersion",
    "update",
  ]);
  const update = stored.update || null;
  return {
    currentVersion,
    update,
    checkedAt: stored.updateCheckedAt || null,
    error: stored.updateError || null,
    declined: stored.declinedVersion || null,
    /* an update the user already dismissed should not badge again */
    pending: !!update && update.available && stored.declinedVersion !== update.latestVersion,
  };
}

/* Coalesce concurrent checks: the alarm, the popup and startup can all ask. */
function scheduleUpdateCheck(options) {
  if (!updatePromise) {
    updatePromise = checkForUpdate(null, options).finally(() => {
      updatePromise = null;
    });
  }
  return updatePromise;
}

/* Validates a downloaded archive against the signed sha256 before the user is
 * told it is safe to install. This is what makes the download link checkable
 * rather than merely clickable. */
async function verifyDownload(url) {
  const stored = await chrome.storage.local.get("update");
  const update = stored.update;
  if (!update || !update.sha256) return { ok: false, error: "no signed update to check" };

  let res;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
  if (!res.ok) return { ok: false, error: `download returned ${res.status}`, status: res.status };

  const buffer = await res.arrayBuffer();
  const digest = await ReleaseCrypto.sha256Hex(buffer);
  const matches = digest === update.sha256;
  return {
    ok: matches,
    matches,
    bytes: buffer.byteLength,
    expected: update.sha256,
    actual: digest,
    expectedBytes: update.bytes,
    error: matches ? null : "downloaded file does not match the signed hash",
  };
}

/* ---------- messages ---------- */
chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  const type = msg?.type;

  if (type === "getSettings") {
    getSettings().then((s) => respond({ ok: true, settings: s }));
    return true;
  }

  if (type === "setSettings") {
    setSettings(msg.patch || {}).then((s) => respond({ ok: true, settings: s }));
    return true;
  }

  if (type === "servers") {
    const key = String(msg.placeId);
    getJson(SERVERS(key))
      .then((r) => {
        const servers = (r.body.data || []).map((s) => ({
          id: s.id,
          playing: s.playing,
          maxPlayers: s.maxPlayers,
          fps: typeof s.fps === "number" ? Math.round(s.fps * 10) / 10 : null,
          ping: s.ping ?? null,
          full: s.playing >= s.maxPlayers,
        }));
        respond({ ok: true, servers, cached: r.cached, at: Date.now() });
      })
      .catch((err) => respond({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (type === "placeInfo") {
    (async () => {
      try {
        const uni = await getJson(UNIVERSE(msg.placeId), 600000);
        const universeId = uni.body?.universeId;
        if (!universeId) return respond({ ok: false, error: "unknown place" });
        const d = await getJson(DETAILS(universeId), 300000);
        const g = d.body?.data?.[0] ?? null;
        respond({
          ok: true,
          placeId: Number(msg.placeId),
          universeId,
          name: g?.name ?? null,
          creator: g?.creator?.name ?? null,
          playing: g?.playing ?? null,
        });
      } catch (err) {
        respond({ ok: false, error: String(err.message || err) });
      }
    })();
    return true;
  }

  /* ---- measurement ---- */
  if (type === "measure") {
    measureLatency()
      .then((latency) => respond({ ok: latency.ok, latency }))
      .catch((err) => respond({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (type === "getLatency") {
    getLatency(msg.maxAge ?? 10 * 60_000)
      .then((latency) => respond({ ok: true, latency }))
      .catch((err) => respond({ ok: false, error: String(err.message || err) }));
    return true;
  }

  /* ---- identity ---- */
  if (type === "getIdentity") {
    getIdentity(msg.maxAge ?? 30 * 60_000)
      .then((identity) => respond({ ok: !!identity?.userId, identity }))
      .catch((err) => respond({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (type === "resolveIdentity") {
    resolveIdentity()
      .then((r) => respond(r))
      .catch((err) => respond({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (type === "lookupUser") {
    (async () => {
      try {
        const found = await resolveUsername(msg.username);
        if (!found) return respond({ ok: false, error: "no such username" });
        const identity = await identityDirect(found.userId);
        respond({ ok: true, identity });
      } catch (err) {
        respond({ ok: false, error: String(err.message || err) });
      }
    })();
    return true;
  }

  /* Identity for whatever profile is on screen. Cached per user so clicking
   * through profiles does not re-hit Roblox for the same account. */
  if (type === "identityFor") {
    (async () => {
      const userId = String(msg.userId || "").replace(/\D/g, "");
      if (!userId) return respond({ ok: false, error: "userId is required" });
      const key = `idcache:${userId}`;
      try {
        const stored = await chrome.storage.local.get(key);
        const hit = stored[key];
        if (hit && Date.now() - hit.at < 10 * 60_000) return respond({ ok: true, identity: hit.identity, cached: true });
        const identity = await identityDirect(userId);
        await chrome.storage.local.set({ [key]: { at: Date.now(), identity } });
        respond({ ok: true, identity, cached: false });
      } catch (err) {
        const stored = await chrome.storage.local.get(key);
        const hit = stored[key];
        if (hit) return respond({ ok: true, identity: hit.identity, cached: true });
        respond({ ok: false, error: String(err.message || err) });
      }
    })();
    return true;
  }

  /* ---- presence ---- */
  if (type === "presence") {
    (async () => {
      const [pushed, listed] = await Promise.all([pushPresence(), fetchPresence()]);
      respond({
        ok: listed.ok,
        pushed,
        users: listed.users || [],
        count: listed.count ?? 0,
        unsupported: !!listed.unsupported || !!pushed?.unsupported,
        base: listed.base || pushed?.base || null,
      });
    })();
    return true;
  }

  if (type === "getPresence") {
    fetchPresence().then((r) => respond(r));
    return true;
  }

  /* ---- releases + remote config ---- */
  if (type === "getUpdate") {
    (async () => {
      if (msg.check) await scheduleUpdateCheck({ force: true });
      respond(await getUpdateState());
    })();
    return true;
  }

  if (type === "declineUpdate") {
    (async () => {
      await chrome.storage.local.set({ declinedVersion: msg.version || null });
      const update = (await chrome.storage.local.get("update")).update;
      await paintBadge(update && msg.version !== update.latestVersion ? update : null);
      respond({ ok: true });
    })();
    return true;
  }

  if (type === "verifyDownload") {
    verifyDownload(msg.url)
      .then((r) => respond(r))
      .catch((err) => respond({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (type === "getRemoteConfig") {
    getRemoteConfig().then((config) => respond({ ok: true, config }));
    return true;
  }

  if (type === "dismissAnnouncement") {
    (async () => {
      await chrome.storage.local.set({ dismissedAnnouncement: String(msg.id || "") });
      respond({ ok: true });
    })();
    return true;
  }

  /* playtime + recent servers */
  if (type === "sessionStart") {
    (async () => {
      const s = await getSettings();
      if (!s.trackPlaytime) return respond({ ok: true, skipped: true });
      const key = `session:${msg.placeId}`;
      await chrome.storage.local.set({ [key]: Date.now() });
      respond({ ok: true });
    })();
    return true;
  }

  if (type === "sessionEnd") {
    (async () => {
      const s = await getSettings();
      if (!s.trackPlaytime) return respond({ ok: true, skipped: true });
      const key = `session:${msg.placeId}`;
      const stored = await chrome.storage.local.get(key);
      const started = stored[key];
      if (!started) return respond({ ok: true, skipped: true });

      const minutes = Math.max(1, Math.round((Date.now() - started) / 60000));
      const list = s.playtime.slice();
      const found = list.find((p) => p.placeId === msg.placeId);
      if (found) found.minutes += minutes;
      else list.push({ placeId: msg.placeId, name: msg.name || `Place ${msg.placeId}`, minutes });

      const recent = [{ placeId: msg.placeId, name: msg.name || "", serverId: msg.serverId || null, at: Date.now() }, ...s.recentServers].slice(0, 12);

      await chrome.storage.local.remove(key);
      await setSettings({ playtime: list, recentServers: recent });
      respond({ ok: true, minutes });
    })();
    return true;
  }

  return false;
});

/* Maintain the heartbeat even while the worker sleeps between events. */
chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get("settings");
  if (!stored.settings) await chrome.storage.local.set({ settings: DEFAULTS });
  try {
    chrome.alarms.create("brs-heartbeat", { periodInMinutes: 1 });
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 360, delayInMinutes: 2 });
  } catch {}
  measureLatency().catch(() => {});
  scheduleUpdateCheck().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  try {
    chrome.alarms.create("brs-heartbeat", { periodInMinutes: 1 });
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 360, delayInMinutes: 2 });
  } catch {}
  measureLatency().catch(() => {});
  scheduleUpdateCheck().catch(() => {});
});

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "brs-heartbeat") pushPresence().catch(() => {});
    if (alarm.name === UPDATE_ALARM) scheduleUpdateCheck().catch(() => {});
  });
}

/* Re-paint the badge when the worker wakes, so it survives a browser restart. */
if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.update) return;
    paintBadge(changes.update.newValue).catch(() => {});
  });
}
