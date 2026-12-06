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
- Choose a preferred city. Roblox's own ping number describes the instance, not
  your distance to it, so "lowest ping" alone can hand you a far server. A city
  turns that number into a distance ceiling, and the server panel says how many
  servers the ceiling hid.
- Press "Detect account" while signed in to roblox.com. Badges are derived
  from public Roblox data (account id, B_RStudios group rank, verified flag).
- To copy settings from the website dashboard, paste its BR1 sync code into
  the popup. Codes carry appearance preferences only.

LOOKS
-----
- Profile cover: eight built-in presets or any two colours of your own. Click a
  swatch, or the "+" swatch to use the two colour pickers below it.
- "Animated cover" turns the drifting blooms on or off.
- "Use it as the page background" paints the same cover behind Roblox itself,
  with a strength slider. It is off by default and can be switched off again
  at any time. While it is on, the extension asks Roblox to use its own dark
  theme, because Roblox's light theme puts near-black text on panels with no
  background of their own — on the gradient that text would be unreadable.
  Switching the backdrop off puts your original theme back.
- Badges appear inline, directly after the profile name, the way Roblox's own
  verified mark does. The B_RStudios account gets a red verification seal; that
  comes from the account id, so typing the name does not fake it.

SEEING OTHER PLAYERS
--------------------
Browsers cannot detect another machine's extensions. Presence therefore goes
through one shared host: set the same Host address in every install
(Settings in the popup) and each player appears in the online list.

The online list belongs to game pages, where there is room for it. A profile
page gets no extra card — the only thing added there is the badges beside the
name, so nothing sits underneath your profile header.

UPDATES
-------
Version 3.5.1 fixes badges never appearing when Roblox renders the profile
content late. The extension used to re-check a page only when the address
changed, so a profile that hydrated after the first paint was never revisited;
it now re-checks whenever the page still has work outstanding.
Version 3.5.0 fixed badges vanishing when the signed remote config published a
stale selector: a remote selector is now a first attempt, and the built-in one
is used if it matches nothing.
Version 3.4.0 moved the badges inline on Roblox's current profile layout and
removed the profile-only online card. Version 3.3.0 made the page background
readable. Version 3.2.0 added animated covers, a choosable page background and
the city-based server filter. The signed release channel from 3.1.0 is unchanged.
The extension cannot rewrite its own files: browsers forbid remote code
execution and writes into an extension's install folder. What it does instead:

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
