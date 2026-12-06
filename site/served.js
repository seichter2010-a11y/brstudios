/* Static-host guard for panels that need the B_RStudios local server.
 *
 * The site deploys to Netlify as plain files. Nine of the twelve pages need no
 * backend at all, but three do: the dashboard's identity lookup and host test,
 * plus the launcher's Servers and Discover pages. On a static host those calls
 * hit `/api/...`, get a 404, and the browser reports "Unexpected token '<'"
 * because the 404 body is Netlify's HTML page. That reads like a bug in the
 * site rather than a missing local process.
 *
 * So: probe `/api/ping` once, and if it is not there, say so plainly at the top
 * of the page and keep the panel from pretending it is working. Nothing is
 * hidden and nothing is faked — the panels still exist, they just explain
 * themselves.
 *
 * `window.BRS_SERVER` is exposed so page code can word its own errors correctly
 * instead of guessing. `up` is null until the probe finishes.
 */
(function () {
  const CAPTION = "Needs the local server";

  /* Built from parts rather than one string so commands are rendered as real
   * <code> instead of literal backticks, which look like a formatting bug. */
  const TEXT_PARTS = [
    ["text", "The live Roblox panels on this page read from the B_RStudios local server, which is not running here — this copy is hosted as static files, so "],
    ["code", "/api"],
    ["text", " does not exist. The rest of the site, including the download, works. To use these panels, run "],
    ["code", "node server.js"],
    ["text", " and open "],
    ["code", "http://localhost"],
    ["text", " at the port it prints."],
  ];

  const api = {
    up: null,
    ready: null,
  };
  window.BRS_SERVER = api;

  function build() {
    const wrap = document.createElement("div");
    wrap.id = "brs-serverless";
    wrap.setAttribute("role", "status");
    wrap.style.cssText = [
      "position:sticky", "top:0", "z-index:9999",
      "display:flex", "gap:12px", "align-items:flex-start",
      "padding:12px 16px",
      "margin:0 0 2px",
      "font:14px/1.5 system-ui,'Segoe UI',sans-serif",
      "color:#f4f1ff",
      "background:linear-gradient(90deg,#2a1e5c,#3d2a86 55%,#1f3f6b)",
      "border-bottom:1px solid rgba(160,140,255,.45)",
      "box-shadow:0 6px 18px rgba(0,0,0,.35)",
    ].join(";");

    const dot = document.createElement("span");
    dot.setAttribute("aria-hidden", "true");
    dot.style.cssText =
      "flex:0 0 auto;width:9px;height:9px;margin-top:7px;border-radius:50%;background:#ffb648;box-shadow:0 0 0 3px rgba(255,182,72,.22)";

    const body = document.createElement("div");
    body.style.cssText = "flex:1 1 auto;min-width:0";

    const cap = document.createElement("strong");
    cap.textContent = CAPTION + " · ";
    cap.style.cssText = "color:#ffc870;letter-spacing:.02em";

    const note = document.createElement("span");
    note.style.cssText = "opacity:.92";
    for (const [kind, value] of TEXT_PARTS) {
      const node = document.createElement(kind === "code" ? "code" : "span");
      node.textContent = value;
      if (kind === "code") {
        node.style.cssText =
          "font-family:ui-monospace,Consolas,monospace;font-size:13px;" +
          "padding:1px 5px;border-radius:4px;background:rgba(0,0,0,.28);" +
          "border:1px solid rgba(255,255,255,.16)";
      }
      note.appendChild(node);
    }

    body.appendChild(cap);
    body.appendChild(note);

    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Dismiss";
    close.style.cssText = [
      "flex:0 0 auto", "cursor:pointer",
      "font:inherit", "font-size:13px",
      "padding:4px 10px", "border-radius:8px",
      "color:#e9e4ff", "background:rgba(255,255,255,.10)",
      "border:1px solid rgba(255,255,255,.28)",
    ].join(";");
    close.addEventListener("click", () => wrap.remove());

    wrap.appendChild(dot);
    wrap.appendChild(body);
    wrap.appendChild(close);
    return wrap;
  }

  function show() {
    if (document.getElementById("brs-serverless")) return;
    /* A banner at the very top of <body> keeps it out of any layout the page
     * styles control, and it stays visible while the user scrolls. */
    const host = document.body;
    if (!host) return;
    host.insertBefore(build(), host.firstChild);
  }

  function markOffline() {
    /* Panels that are known to be dead here. Buttons stay focusable — disabling
     * them would hide why they exist — but they say what is wrong and the page
     * does not claim live data. */
    document.querySelectorAll("[data-needs-server]").forEach((node) => {
      node.setAttribute("data-server-state", "offline");
      if (node.classList.contains("btn")) {
        node.title = CAPTION + " — start it with `node server.js`";
      }
    });
    /* Replace placeholder "loading" rows so nothing looks stuck. */
    document.querySelectorAll("[data-server-loading]").forEach((node) => {
      node.textContent = "Needs the local server — start it with `node server.js`.";
    });
  }

  api.ready = (async () => {
    let up = false;
    if (location.protocol !== "file:") {
      try {
        const res = await fetch("/api/ping?_=" + Date.now(), {
          cache: "no-store",
          credentials: "omit",
        });
        if (res.ok) {
          const text = (await res.text()).trim();
          up = text === "pong";
        }
      } catch {
        /* a missing route or an offline host both mean "not available" */
      }
    }
    api.up = up;
    document.documentElement.setAttribute("data-server", up ? "up" : "offline");
    if (!up) {
      show();
      markOffline();
    }
    return up;
  })();
})();
