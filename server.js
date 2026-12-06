/* B_RStudios Launcher — static file server + Roblox API proxy
 * Run: node server.js   →  http://127.0.0.1:4321
 *
 * The proxy exists because games.roblox.com only sends
 * Access-Control-Allow-Origin: https://www.roblox.com, so a page served
 * from 127.0.0.1 cannot read its responses directly.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4321);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".zip": "application/zip",
  ".md": "text/markdown; charset=utf-8",
};

const proxies = {
  "/api/servers": "https://games.roblox.com/v1/games/%PLACE%/servers/Public?limit=100&excludeFullGames=false&sortOrder=Desc",
  "/api/place": "https://apis.roblox.com/universes/v1/places/%PLACE%/universe",
};

/* The one account that carries the owner badge, and the group that decides
 * the group badge. Both are public Roblox facts, resolved live. */
const OWNER_USER_ID = 4381172084;
const GROUP_ID = 302474615;
const GROUP_NAME = "B_RStudios";

const cache = new Map();
const TTL = 20_000;

async function fetchJson(url, ttl = TTL) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return { ...hit.value, cached: true };
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; BRStudiosLauncher/1.0)",
      Accept: "application/json",
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 400) };
  }
  const value = { status: res.status, body };
  if (res.ok) cache.set(url, { at: Date.now(), value });
  return { ...value, cached: false };
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(data);
}

function readBody(req, limit = 32_000) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        req.destroy();
        resolve("");
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(""));
  });
}

/* ------------------------------------------------------------------
 * Identity + presence
 *
 * Browsers cannot see which extensions another machine has installed, so
 * "who else uses this" needs one shared address. These endpoints are that
 * shared address: run this server anywhere public and every install that
 * points at it sees the others. Locally they only see each other on your
 * own machine, which is the honest limit of a single-host test.
 * ------------------------------------------------------------------ */

/* userId -> { userId, name, displayName, badges, placeId, at, version } */
const presence = new Map();
const PRESENCE_TTL = 5 * 60_000;
const MAX_BADGES = 6;

function cleanBadges(input) {
  const allowed = new Set(["owner", "staff", "member", "verified", "user", "early"]);
  const list = Array.isArray(input) ? input : [];
  return [...new Set(list.filter((b) => allowed.has(String(b))))].slice(0, MAX_BADGES);
}

function prunePresence() {
  const now = Date.now();
  for (const [id, row] of presence) if (now - row.at > PRESENCE_TTL) presence.delete(id);
}

/* Public Roblox facts only: the account, its group roles, its verified flag. */
async function resolveIdentity(rawUserId) {
  const userId = String(rawUserId || "").replace(/\D/g, "");
  if (!userId) return null;

  const userRes = await fetchJson(`https://users.roblox.com/v1/users/${userId}`, 120_000);
  if (userRes.status !== 200) return null;
  const u = userRes.body || {};

  let badges = ["user"];
  if (Number(userId) === OWNER_USER_ID) badges.push("owner");

  let groupRank = null;
  try {
    const roles = await fetchJson(`https://groups.roblox.com/v1/users/${userId}/groups/roles`, 120_000);
    const row = (roles.body?.data || []).find((g) => g?.group?.id === GROUP_ID);
    if (row) {
      groupRank = row.role?.rank ?? null;
      badges.push(groupRank >= 200 ? "staff" : "member");
    }
  } catch {
    /* group lookup is optional */
  }

  if (u.hasVerifiedBadge) badges.push("verified");

  return {
    userId: Number(userId),
    name: u.name ?? null,
    displayName: u.displayName ?? u.name ?? null,
    created: u.created ?? null,
    groupRank,
    badges: [...new Set(badges)],
    owner: Number(userId) === OWNER_USER_ID,
  };
}


/* Resolve a placeId to an experience name through the universe id. */
async function placeInfo(placeId) {
  const uni = await fetchJson(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`, 600_000);
  const universeId = uni.body?.universeId;
  if (!universeId) return { placeId, universeId: null, name: null, error: "unknown place" };

  const d = await fetchJson(`https://games.roblox.com/v1/games?universeIds=${universeId}`, 300_000);
  const g = d.body?.data?.[0] ?? null;

  /* The legacy /asset-thumbnail endpoint now returns 404; the modern
   * thumbnails API resolves the icon by place id. */
  let iconUrl = null;
  try {
    const t = await fetchJson(
      `https://thumbnails.roblox.com/v1/places/gameicons?placeIds=${placeId}&size=150x150&format=Png&isCircular=false`,
      600_000
    );
    iconUrl = t.body?.data?.[0]?.imageUrl ?? null;
  } catch {
    iconUrl = null;
  }

  return {
    placeId: Number(placeId),
    universeId,
    name: g?.name ?? null,
    creator: g?.creator?.name ?? null,
    playing: g?.playing ?? null,
    visits: g?.visits ?? null,
    thumbnail: iconUrl,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Bad request");
  }
  const headOnly = req.method === "HEAD";

  /* A dropped connection mid-response must not take the whole process down.
   * Browsers abort requests routinely (cancelled navigations, closed tabs). */
  res.on("error", () => {});
  req.on("error", () => {});

  /* ---- API ---- */
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Max-Age": "600",
    });
    return res.end();
  }

  if (pathname.startsWith("/api/")) {
    /* Latency probe: answers with the smallest possible body so a client can
     * time a real round trip to this host. Used to measure the server path. */
    if (pathname === "/api/ping") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end("pong");
    }

    /* Resolve a Roblox user to public identity facts + earned badges. */    if (pathname === "/api/identity") {
      const raw = url.searchParams.get("userId") || url.searchParams.get("username");
      if (!raw) return json(res, 400, { error: "userId or username is required" });
      try {
        let userId = raw;
        if (!/^\d+$/.test(String(raw))) {
          const lookup = await fetch("https://users.roblox.com/v1/usernames/users", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ usernames: [String(raw)], excludeBannedUsers: true }),
          });
          const body = await lookup.json().catch(() => ({}));
          userId = body?.data?.[0]?.id || "";
        }
        const identity = await resolveIdentity(userId);
        if (!identity) return json(res, 404, { error: "no such Roblox user" });
        return json(res, 200, identity);
      } catch (err) {
        return json(res, 502, { error: "identity lookup failed", detail: String(err.message || err) });
      }
    }

    /* Presence: POST a heartbeat, GET everyone currently online. */
    if (pathname === "/api/presence") {
      if (req.method === "POST") {
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return json(res, 400, { error: "invalid JSON" });
        }
        const userId = String(body?.userId || "").replace(/\D/g, "");
        if (!userId) return json(res, 400, { error: "userId is required" });

        const previous = presence.get(userId);
        const name = String(body?.name || previous?.name || "").slice(0, 40);
        presence.set(userId, {
          userId: Number(userId),
          name,
          displayName: String(body?.displayName || previous?.displayName || name).slice(0, 40),
          badges: cleanBadges(body?.badges ?? previous?.badges),
          placeId: body?.placeId ? Number(body.placeId) : previous?.placeId ?? null,
          version: String(body?.version || previous?.version || "").slice(0, 12),
          at: Date.now(),
        });
        prunePresence();
        return json(res, 200, { ok: true, online: presence.size });
      }

      prunePresence();
      const list = [...presence.values()]
        .sort((a, b) => b.at - a.at)
        .map(({ userId, name, displayName, badges, placeId, version, at }) => ({
          userId, name, displayName, badges, placeId, version,
          ago: Math.max(0, Math.round((Date.now() - at) / 1000)),
        }));
      return json(res, 200, { count: list.length, users: list, at: Date.now() });
    }

    const placeId = String(url.searchParams.get("placeId") || "").replace(/\D/g, "");
    if (!placeId) return json(res, 400, { error: "placeId is required" });

    try {
      if (pathname === "/api/servers") {
        const r = await fetchJson(`https://games.roblox.com/v1/games/${placeId}/servers/Public?limit=100&excludeFullGames=false&sortOrder=Desc`);
        if (r.status !== 200) {
          return json(res, r.status, { error: "Roblox rejected the request", detail: r.body, placeId: Number(placeId) });
        }
        const data = (r.body.data || []).map((s) => ({
          id: s.id,
          playing: s.playing,
          maxPlayers: s.maxPlayers,
          fps: typeof s.fps === "number" ? Math.round(s.fps * 10) / 10 : null,
          ping: s.ping ?? null,
          full: s.playing >= s.maxPlayers,
        }));
        return json(res, 200, {
          placeId: Number(placeId),
          count: data.length,
          servers: data,
          cached: r.cached,
          fetchedAt: Date.now(),
        });
      }

      if (pathname === "/api/place") {
        const info = await placeInfo(placeId);
        return json(res, info.universeId ? 200 : 404, info);
      }

      return json(res, 404, { error: "unknown endpoint" });
    } catch (err) {
      return json(res, 502, { error: "upstream failed", detail: String(err.message || err) });
    }
  }

  /* ---- release feed + downloads ----
   * The extension polls /dist/release/update.json. It is signed, but it must
   * never be cached: a stale copy would hide a real update or, worse, mask a
   * revoked one. The archives can be cached briefly because the sha256 in the
   * signed feed is what actually guards them. */
  if (pathname.startsWith("/dist/")) {
    const distRoot = path.join(ROOT, "site", "dist");
    const distFile = path.normalize(path.join(ROOT, "site", pathname));
    if (!distFile.startsWith(distRoot + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    fs.readFile(distFile, (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(headOnly ? undefined : "Not published yet");
        return;
      }
      const isFeed = pathname.startsWith("/dist/release/");
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(distFile).toLowerCase()] || "application/octet-stream",
        "Content-Length": data.length,
        "Cache-Control": isFeed ? "no-store, must-revalidate" : "public, max-age=300",
        /* the extension's service worker fetches this cross-origin; the
         * allow-origin header covers the case where host permission is
         * narrower than the page origin */
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(headOnly ? undefined : data);
    });
    return;
  }

  /* ---- static files ----
   * Only these trees are servable. This is an allowlist, not a denylist:
   * the project root also holds keys/release-private.pem and the tools that
   * sign releases, and a blanket `path.join(ROOT, pathname)` would hand the
   * signing key to anyone who asked for it. Public asset folders are listed
   * explicitly; everything else (keys/, tools/, server.js, README.md) 404s. */
  const PUBLIC_DIRS = ["site", "js", "pages"];
  const PUBLIC_FILES = new Set(["/index.html", "/styles.css"]);

  function resolvePublic(urlPath) {
    const normal = path.posix.normalize(urlPath);
    if (normal.includes("..")) return null;

    if (PUBLIC_FILES.has(normal)) {
      return path.normalize(path.join(ROOT, normal));
    }
    const first = normal.split("/").filter(Boolean)[0];
    if (!first || !PUBLIC_DIRS.includes(first)) return null;

    const full = path.normalize(path.join(ROOT, normal));
    const root = path.join(ROOT, first) + path.sep;
    return full === path.join(ROOT, first) || full.startsWith(root) ? full : null;
  }

  /* Pages work at both /features.html and /site/features.html; the newer
   * product site is the default, the older launcher UI stays at /index.html. */
  const target = pathname === "/" ? "/site/index.html" : pathname;
  const candidates = [...new Set([target, path.posix.join("/site", target)])]
    .map(resolvePublic)
    .filter(Boolean);

  const pickFile = () =>
    candidates.find((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });

  let filePath = pickFile();
  if (!filePath) {
    /* allow directory URLs such as /site/ or /pages/ */
    const dir = candidates.find((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
    if (dir) filePath = path.join(dir, "index.html");
  }
  if (!filePath) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(headOnly ? undefined : "Read error");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": "no-cache",
    });
    res.end(headOnly ? undefined : data);
  });
});

/* Last-resort guards: a stray rejection should log, not kill the host that
 * every install depends on for presence and updates. */
process.on("uncaughtException", (err) => {
  console.error("[server] uncaught", err && err.message);
});
process.on("unhandledRejection", (err) => {
  console.error("[server] unhandled", err && err.message);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`B_RStudios → http://127.0.0.1:${PORT}`);
  console.log("Site:  /  (site/index.html)   Dashboard: /dashboard.html");
  console.log("Proxy: /api/servers?placeId=…  /api/place?placeId=…");
});
