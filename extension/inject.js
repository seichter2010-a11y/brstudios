/* MAIN-world bridge: performs joins and theme work using Roblox's own page API.
 * Content scripts are isolated, so this file is injected into the page world. */
(() => {
  if (window.__brsBridge) return;
  window.__brsBridge = true;

  window.addEventListener("brs:join", (e) => {
    const { placeId, serverId } = e.detail || {};
    if (!placeId) return;

    const launcher = window.Roblox && window.Roblox.GameLauncher;
    const ack = () => window.dispatchEvent(new CustomEvent("brs:joined", { detail: { placeId, serverId } }));
    const viaProtocol = () =>
      (window.location.href = serverId
        ? `roblox://experiences/start?placeId=${placeId}&gameInstanceId=${serverId}`
        : `roblox://experiences/start?placeId=${placeId}`);

    if (serverId && launcher && typeof launcher.joinGameInstance === "function") {
      try {
        launcher.joinGameInstance(Number(placeId), String(serverId));
        ack();
        return;
      } catch {
        /* fall through to the protocol handler */
      }
    }

    if (!serverId && launcher && typeof launcher.joinGame === "function") {
      try {
        launcher.joinGame(Number(placeId));
        ack();
        return;
      } catch {
        /* fall through */
      }
    }

    /* No launcher (or it threw). Acknowledge *before* navigating so the
     * content script knows this join was handled and does not double-fire;
     * the navigation itself is the handoff to Roblox. */
    ack();
    viaProtocol();
  });

  /* Roblox exposes the current server id on the page for the running game. */
  window.addEventListener("brs:currentServer", () => {
    let id = null;
    const launcher = window.Roblox?.GameLauncher;
    if (launcher?.gameJoinAttemptId) id = launcher.gameJoinAttemptId;
    const match = document.documentElement.innerHTML.match(/"serverId"\s*:\s*"([0-9a-f-]{36})"/i);
    if (!id && match) id = match[1];
    window.dispatchEvent(new CustomEvent("brs:currentServerResult", { detail: { id } }));
  });
})();
