B_RStudios — Roblox extension
=============================

Free. No account, no subscription, no Roblox Plus needed.

INSTALL (Chrome, Edge, Brave)
-----------------------------
1. Unzip this archive somewhere permanent. You should see manifest.json here.
2. Open chrome://extensions  (Edge: edge://extensions)
3. Turn on "Developer mode" in the top-right corner.
4. Click "Load unpacked" and choose this folder.
5. Open any roblox.com game page or profile to see the added UI.

Chrome warns that unpacked extensions can access your data. Every extension
loaded from a file gets that warning; it is not specific to this one.

FIRST RUN
---------
- Open the extension popup and press "Measure". It times real round trips
  from your browser to Roblox, then colours server rows against your result.
- Press "Detect account" while signed in to roblox.com. Badges are derived
  from public Roblox data (account id, B_RStudios group rank, verified flag).
- To copy settings from the website dashboard, paste its BR1 sync code into
  the popup. Codes carry appearance preferences only.

SEEING OTHER PLAYERS
--------------------
Browsers cannot detect another machine's extensions. Presence therefore goes
through one shared host: set the same Host address in every install
(Settings in the popup) and each player appears in the online list.

UPDATES
-------
Version 3.1.0 adds a signed release channel. It cannot rewrite its own files:
browsers forbid remote code execution and writes into an extension's install
folder. What it does instead:

- It reads a signed release file from your host (every 6 hours, plus on startup
  and when you press "Check now"), and verifies the signature with a public key
  built into lib/verify.js. Anything unsigned or signed by another key is
  refused and shown as unverified.
- Remote settings (DOM selectors, feature flags, ping tuning, announcements)
  apply straight away, so a Roblox markup change does not need a new download.
- When a new build exists, the popup shows the version, notes and expected
  sha256. "Download" hashes the archive before opening it; a mismatch is refused.
  "Reload extension" then picks up the replaced files.

If your host needs permission, the popup shows an "Allow" button next to Host.
Publishing a release is one command: node tools/publish.js --version <x.y.z>

WHAT THIS NEVER DOES
--------------------
- No changes to the Roblox client, no ClientAppSettings.json, no anti-cheat
  workarounds, no downloaded-and-executed code.
- No reading of the .ROBLOSECURITY cookie. Sign-in state is requested through
  Roblox's own users/authenticated endpoint.
- No unlocking of Roblox Plus, Robux, or anything that normally costs money.
  "Free" means this extension is free.

Unofficial fan tool. Not affiliated with Roblox Corporation.
