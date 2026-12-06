/* Shared bridge for pages inside the launcher iframe */
(function () {
  const root = document.documentElement;

  function apply(state) {
    if (!state) return;
    const p = state.prefs || {};
    const prof = state.profile || {};
    root.dataset.theme = p.theme || "dark";
    root.dataset.density = p.density || "comfortable";
    if (prof.accent) root.style.setProperty("--accent", prof.accent);
  }

  try {
    apply(JSON.parse(localStorage.getItem("brstudios-launcher:v1") || "null"));
  } catch (e) {
    /* ignore */
  }

  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "state") {
      apply(d.state);
      document.dispatchEvent(new CustomEvent("launcher:state", { detail: d.state }));
    }
  });

  function send(msg) {
    try {
      parent.postMessage(msg, "*");
    } catch (e) {
      /* standalone page */
    }
  }

  window.Launcher = {
    browse(url) {
      send({ type: "browse", url });
    },
    launch(placeId, jobId, ping) {
      send({ type: "launch", placeId, jobId, ping });
    },
    prefs() {
      send({ type: "view", view: "prefs" });
    },
    view(name) {
      send({ type: "view", view: name });
    },
    toast(message) {
      send({ type: "toast", message });
    },
    state() {
      try {
        return JSON.parse(localStorage.getItem("brstudios-launcher:v1") || "null");
      } catch (e) {
        return null;
      }
    },
  };
})();
