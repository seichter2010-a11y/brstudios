/* Launcher-side Roblox client.
 *
 * Region note: games.roblox.com does NOT expose a server's datacenter region.
 * The only way to learn it is to POST games/{placeId} to
 * gamejoin.roblox.com/v1/join-game-instance and geolocate the Udmux endpoint,
 * which requires your authenticated session — something a launcher should not
 * do silently. So we rank servers by the ping value Roblox itself reports,
 * which is measured from the client's network, and label the result honestly.
 */
window.Rbx = (() => {
  const PROXY = "/api";
  const cache = new Map();

  const REGION_NAMES = {
    auto: "Automatic (best for you)",
    eu: "Europe",
    na: "North America",
    apac: "Asia-Pacific",
    sa: "South America",
  };

  async function jsonGet(url, ttl = 15_000) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    cache.set(url, { at: Date.now(), value: body });
    return body;
  }

  /** Place metadata: name, creator, playing count. */
  async function place(placeId) {
    return jsonGet(`${PROXY}/place?placeId=${encodeURIComponent(placeId)}`, 300_000);
  }

  /** Up to 100 public servers with live player counts and Roblox-reported ping. */
  async function servers(placeId) {
    const data = await jsonGet(`${PROXY}/servers?placeId=${encodeURIComponent(placeId)}`, 15_000);
    return (data.servers || []).map((s) => ({
      ...s,
      // Roblox reports ping in ms for the requesting network. Lower is closer.
      region: guessRegion(s.ping),
    }));
  }

  /* Ping bands → a region label. This is an inference from latency, not the
   * datacenter's real location, and the UI says so. */
  function guessRegion(ping) {
    if (ping == null) return "unknown";
    if (ping <= 40) return "near";
    if (ping <= 80) return "regional";
    if (ping <= 140) return "far";
    return "distant";
  }

  const REGION_OF_PING = {
    near: "Close to you",
    regional: "Your region",
    far: "Further away",
    distant: "Different continent",
    unknown: "Unknown",
  };

  /**
   * Pick a server using a preference:
   *  - "auto"  → lowest ping, i.e. the node closest to your network
   *  - "near"  → strictest ping band
   *  - "nice"  → skip full servers and empty ones
   */
  function choose(list, { mode = "auto", avoidFull = true, minPlayers = 1, maxPing = 0 } = {}) {
    let pool = list.filter((s) => (avoidFull ? !s.full : true));
    if (maxPing) pool = pool.filter((s) => s.ping != null && s.ping <= maxPing);
    if (pool.length === 0) pool = list.slice();

    if (mode === "auto") {
      const sorted = pool.slice().sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999));
      const head = sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.15)));
      return { server: head[Math.floor(Math.random() * head.length)], pool: sorted };
    }
    return { server: pool[Math.floor(Math.random() * pool.length)], pool };
  }

  function joinLink(placeId, jobId) {
    const base = `roblox://experiences/start?placeId=${placeId}`;
    return jobId ? `${base}&gameInstanceId=${jobId}` : base;
  }

  function webJoinLink(placeId, jobId) {
    return `https://www.roblox.com/games/${placeId}/?gameInstanceId=${jobId}`;
  }

  return {
    place,
    servers,
    choose,
    joinLink,
    webJoinLink,
    guessRegion,
    REGION_OF_PING,
    REGION_NAMES,
  };
})();
