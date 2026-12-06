# B_RStudios

A **free** browser extension that enhances **roblox.com itself** — the same shape as
RoPro, but with no subscription. There is no separate launcher app: the extension
adds UI onto Roblox's own game pages, and the site is where you configure it.

Everything ships in one version. No tiers, no account, no Roblox Plus.

```
site/                 product website (overview, features, free, dashboard, download, privacy)
site/B_RStudios-extension.zip   the distributable, built from extension/
extension/            Manifest V3 extension that runs on roblox.com
server.js             static server + Roblox API proxy, identity and presence
index.html, js/, pages/   earlier launcher prototype, kept for reference
```

## Run the site

```bash
node server.js
```

It prints the address it is listening on; open that in a browser. Pages also
resolve under `/site/…`, and the old launcher prototype is still at
`/index.html`.

The proxy is needed locally because `games.roblox.com` only sends
`Access-Control-Allow-Origin: https://www.roblox.com`; a page served from a local
address cannot read that API directly. Inside the extension no proxy is
needed — its background worker has the host permission.

## Install the extension

**Option A — the download page.** Run the site, open `/download.html`, press
*Download ZIP* and follow the four steps on that page. The archive is
`site/B_RStudios-extension.zip` and contains `manifest.json` at its root.

**Option B — load the working folder.**

1. `chrome://extensions` → enable **Developer mode**
2. **Load unpacked** → select the `extension` folder
3. Open any game page, e.g. `https://www.roblox.com/games/3260590327/`

On a game page you get:

- **Random server** and **Best ping** buttons beside Play
- a **server list** under the play area with real ping, occupancy and fps, a
  sort control and a *Skip full* filter, and a Join button per row
- a **city filter** that turns Roblox's reported ping into a distance ceiling,
  so "Best ping" cannot hand you a server on the other side of the planet
- ping bands derived from *your own* measured round trip, not a fixed table
- quick-play buttons on experience thumbnails
- an optional **page background** with a strength slider, and playtime tracking

On a profile page you get:

- **identity badges** inline after the username: Owner, Staff, Member, Verified
  and an Extension mark, each with its own icon and colour
- the owner account carries a **red verification seal**, derived from its
  account id rather than its display name
- an **animated cover** — eight CSS presets or any two colours of your own

Nothing else is added to a profile page, so nothing sits under the header.

On a game page you also get the **online roster** of other installs reporting to
your configured host.

Requires Chrome/Edge 111 or newer (`world: "MAIN"` content scripts).

## Measured latency

There is no good guess for "which city is this server in" — Roblox does not
publish it. So the extension measures the thing that actually matters: the round
trip from *this browser* to Roblox.

`background.js` times five cache-busted requests to
`https://users.roblox.com/v1/users/1`, takes the median, and stores it. The
popup and dashboard show the number, the range and the jitter, and the server
list colours each row against that baseline:

| Band  | Rule                                  |
| ----- | ------------------------------------- |
| green | within `min(40, 0.6 × base)` of base  |
| amber | up to `2.2 × base`                    |
| red   | beyond that                           |

`BASE` is never assumed: until a measurement exists the panel uses fixed
thresholds and says so. City names are a nearest-budget lookup over one shared
`CITY_BUDGETS` table (14 cities, identical in `popup.js`, `content.js`,
`dashboard.html` and `background.js`) and are labelled as estimates, because
they are.

### Why a city filter exists

Roblox's `servers/Public` response carries a `ping` field, and it is tempting to
read it as *your* latency to that instance. It is not: it is the number Roblox
reports for the instance, so sorting by it alone can pick a datacenter on the
wrong continent. Roblox publishes no per-server region to correct that.

So a city choice becomes a **distance budget**: each row in `CITY_BUDGETS` maps
a city to the round trip at which it is the closest plausible match. Choosing
Frankfurt keeps servers at or under 45 ms; *Automatic* derives a ceiling from your
own measurement; *Anywhere* removes it. The filter is **prefer, never empty** —
if no server is inside the ceiling the closest ones are still shown, and the
panel footer states how many were hidden rather than silently returning a short
list.

The probe deliberately hits a tiny user endpoint rather than the server list:
`games.roblox.com` rate-limits, and spending that budget just to time a request
would break the real list. Any HTTP status counts as a valid timing sample — the
round trip already happened.

## The page background and Roblox's theme

The backdrop paints its gradient on `<html>` and makes `<body>` transparent,
because measured on a real game page Roblox's own `<body>` is plain white and an
overlay would sit on top of its content.

That exposed a second measured fact: in Roblox's light theme the content panels
have **no background of their own** — the game title resolves to
`rgb(32, 34, 39)` and no ancestor paints anything. With the white body gone, that
near-black text lands directly on the gradient and becomes unreadable.

Rather than recolour Roblox's page element by element (a moving target across
every component it ships), the extension borrows Roblox's own `dark-theme` class
while the backdrop is on. Measured result: the title flips to
`rgb(247, 247, 248)`, and Roblox's tabs, buttons and cookie bar restyle
consistently because they are Roblox's own rules doing it. The extension records
whether the page was already dark and puts it back exactly as it found it when
the backdrop is switched off, so nobody is left in a theme they did not choose.

## Identity and badges

Badges are resolved from public Roblox data, never typed in:

```
users/{id}                         name, display name, hasVerifiedBadge
groups/v1/users/{id}/groups/roles  rank in group 302474615 (B_RStudios)
users/v1/users/authenticated       who the browser is signed in as
```

Rules:

- `owner` — account id `4381172084` (derived, so it cannot be spoofed). Rendered
  as a **red** circular verification seal, the same shape as Roblox's own blue
  one and shown inline next to the name.
- `staff` — group rank ≥ 200
- `member` — any group rank
- `verified` — Roblox's own `hasVerifiedBadge`
- `extension` — seen in the presence list, or it is the signed-in account

Resolved identities are cached for 10 minutes (`idcache:<id>`) and per page load,
so browsing profiles does not hammer Roblox's API.

### Why a stale selector cannot hide the badges

`sel()` returns the signed remote selector when one is published, which is what
makes remote config useful. It is also a single point of failure: the published
config still named `.profile-name`, Roblox had removed it, and because a stale
selector *is still a valid string* every badge silently disappeared — the shipped
defaults were correct and never consulted.

`queryFirst()` fixes that by treating the remote value as a **first attempt, not
an answer**: it runs the remote selector, and if it finds nothing it falls through
to the built-in one. A broken remote selector therefore costs you a wasted lookup,
not the feature. Config stays authoritative whenever it actually matches something.

### Where the chips attach

Roblox has shipped three profile header shapes, and the extension handles each
from measured DOM rather than a guessed class name:

| Header shape | Name node | Chips go |
| --- | --- | --- |
| Modern | `#profile-header-title-container-name` (a truncating `span`) | **After** the name, inside its existing flex row |
| Classic | `.profile-name` / `h1` (block) | **Inside** the name, which becomes a flex row |
| Legacy | `.text-name` | Same as classic |

The modern span carries `overflow: hidden`, so appending inside it would clip the
chips; placing them after it in the same `items-center` row puts them on the
name's line at full size. This is also why the older `[class*='profile-name']`
selector stopped working — Roblox removed every element that matched it, so the
badges silently rendered nowhere and the only visible addition on a profile was
the presence card.

`users/authenticated` is Roblox's own "who am I" endpoint. Asking it with the
browser's existing session is exactly what roblox.com does on load; the response
contains only public identity, and this code never touches the cookie.

## Presence, honestly

Browsers cannot enumerate which extensions another machine has installed. There
is no API for it, and guessing at one would be a lie.

So presence is a shared list with one address: the extension POSTs a heartbeat
(every minute via `chrome.alarms`) to `POST /api/presence` on the configured
host, and reads back everyone currently online.

This is the one feature that needs a backend. The public site is static: it
serves the download and the signed update feed, but `/api/presence` answers 404
there. The extension treats that as "this host has no roster" and says so in the
UI, rather than reporting an empty list as if everyone were offline. Point the
Host setting at a server that implements `server.js` to get a real roster.

The UI says this in plain words rather than pretending the roster is global.

## Settings and the sync code

The dashboard stores preferences in `localStorage` under `brstudios:settings:v2`;
the extension stores its own copy in `chrome.storage.local`. They are joined by a
**sync code** — `BR1.` followed by base64url of a compact JSON patch. Only
settings that differ from the defaults are encoded, and a typical code is around
120–200 characters. Paste it into the extension popup; the dashboard's paste box
decodes the same format.

A sync code carries **appearance and preference settings only**. Identity,
measured latency, playtime, recent servers and the public profile never travel
in it — a decoded code cannot leak them, and both codecs are checked against that
in `brcodec3.js`.

Clicking a join in the extension dispatches `brs:join` to the page world, where
`inject.js` calls Roblox's own launcher:

```js
Roblox.GameLauncher.joinGameInstance(placeId, serverId)
```

If that is unavailable it falls back to the `roblox://experiences/start?...`
protocol handler after a 1200 ms ack timeout. The extension never reads
`.ROBLOSECURITY`.

## Remote updates and remote config

A browser will not let an unpacked extension rewrite its own files: MV3 forbids
remote code execution, and an extension cannot write into its install folder.
Chromium only auto-updates extensions installed from a store or a signed CRX. So
this build does not pretend to self-patch. It does two real things instead.

**1. Remote config, applied without reinstalling.** `site/dist/release/update.json`
is a signed envelope carrying DOM selectors, feature flags (including ping-band
tuning) and an optional announcement. Selectors matter most: Roblox reshuffles
its markup, and a changed selector can be pushed without shipping a build. Open
roblox.com tabs get a `remoteConfig` message and re-render in place.

**2. Signed update notices.** Every install checks the feed (every 6 hours, plus
on startup and from the popup), compares versions, and shows a toolbar badge plus
a popup card with the notes and the expected `sha256`. **Download** asks the
worker to fetch the archive and hash it before opening it; a mismatch is refused
rather than offered. **Reload extension** calls `chrome.runtime.reload()` once the
new files are in place.

The feed is ECDSA P-256 / SHA-256 signed. The private key stays in
`keys/release-private.pem` (server-side, never shipped, and no longer reachable
over HTTP — the static handler is an allowlist of `site/`, `js/` and `pages/`).
The public half is embedded in `extension/lib/verify.js`. Anything unsigned, or
signed with another key, is rejected before a single field is read.

### Publishing a release

```bash
# bump "version" in extension/manifest.json first — the tool refuses a mismatch
node tools/publish.js --version 3.1.0 --notes "What changed"
```

The host baked into the feed defaults to the public site. `--host` overrides it,
and a machine-local address is refused outright: in someone else's browser
`127.0.0.1` means *their* computer, so a feed built against it can never
download anything.

That writes:

| Path | What it is |
| ---- | ---------- |
| `site/dist/B_RStudios-extension-<version>.zip` | the archive, byte-identical to `extension/` |
| `site/dist/B_RStudios-extension.zip` | stable name for the download page |
| `site/dist/release/update.json` | the signed envelope the extension polls |
| `site/dist/latest.json` | unsigned sidecar for the download page |

`--min 3.1.0` marks a build as required (red `!` badge). It is opt-in on purpose:
defaulting it would train people to ignore the flag.

Remote config rides the same feed. Point `--config` at a JSON file with
`selectors`, `features` or `announcement` to change behaviour without a build:

```json
{
  "selectors": { "profileHeader": ".new-profile-shell" },
  "features": { "bandFloorMs": 30, "bandNearFactor": 0.45 },
  "announcement": { "id": "2026-12-downtime", "text": "Host maintenance at 22:00 UTC.", "level": "warn" }
}
```

Remote config is stored under `remoteConfig`, never inside `settings`, so it
cannot leak into a BR1 sync code.

## Server endpoints

`server.js` serves the site, the release feed, and the API routes used by the
dashboard and by presence:

| Route | Purpose |
| ----- | ------- |
| `GET /api/ping` | `pong`, for timing the host path |
| `GET /api/identity?userId=\|username=` | public identity + earned badges |
| `GET/POST /api/presence` | online roster with a 5-minute TTL |
| `GET /api/servers?placeId=` | server-list proxy (CORS) |
| `GET /api/place?placeId=` | place → universe id |
| `GET /dist/release/update.json` | signed feed, `no-store` |
| `GET /dist/<zip>` | the release archive, `application/zip` |

Static serving is an allowlist: `site/`, `js/`, `pages/`, plus `/index.html` and
`/styles.css`. `keys/`, `tools/` and `server.js` return 404 over HTTP.

Presence is in memory, so a restart clears it. Badges in a heartbeat are
whitelisted server-side, so a client cannot invent an arbitrary badge string.

## Publishing the site as static files

The site deploys to Netlify. `server.js` was written to serve three trees at
once (`/` → `site/index.html`, `/site/x.html`, `/pages/x.html`, `/dist/...`), while
Netlify serves one directory as the root — so a build step flattens it:

```bash
node tools/build-netlify.js     # -> build/netlify, 25 files, ~645 KB
```

`site/*` becomes `/`, `pages/` stays at `/pages/`, and `site/dist/` is copied
verbatim so the signed feed and every ZIP keep their paths. Every link in those
pages is relative, so no HTML is rewritten.

The build refuses to run if the output would contain `keys/`, any `.pem`, a log
or `node_modules/`. That is deliberate: the allowlist is a security boundary, and
`server.js` returning 404 for `keys/` and `tools/` protects nothing once those
files sit in a public directory.

### What a static host cannot do

Nine of the twelve pages need no backend. Three do — the dashboard's identity
lookup and host test, and the launcher's Servers and Discover pages — because
they read `/api/...`, which only exists inside `server.js`. Netlify answers those
with its own 404 HTML page, and the browser then reports a JSON parse error,
which reads like a broken site rather than a missing local process.

So `site/served.js` probes `/api/ping` once on load. If it is absent it shows a
**"Needs the local server"** banner naming the cause and the fix, and the panels
word their own errors to match instead of echoing a parse failure. Nothing is
hidden and nothing is faked: the pages still render, the commands are shown as
real code, and the banner is dismissible. On `node server.js` the probe succeeds
and not one of these messages appears.

## Repository layout and history

```
extension/   the loadable extension (unpacks to a folder)
site/        the product site, served at /
pages/       launcher pages, served at /pages/
tools/       publish.js, build-netlify.js, build-history.js
config/      release-config.json (remote selectors and flags)
keys/        public verification key only
server.js    static server + Roblox proxy
```

`node tools/build-history.js` rebuilds the history: an import commit carrying the
project, then one commit per released version. Each version commit swaps
`extension/` for the exact bytes of that version's signed ZIP, so `git show
v3.5.1 -- extension/` reproduces the artifact people downloaded. Every tag is
checked against its ZIP after building — that check caught a real bug, where
git's stat cache saw a same-size `manifest.json` with an unchanged mtime and
silently kept the previous version's file.

Only `extension/` has historical snapshots, because only it was archived per
version. Site and tooling exist in their current state and land in the import
commit. Saying so is better than implying a history that does not exist.

`keys/release-private.pem` is never committed, packaged or served. The public key
is, on purpose: it is what makes an update verifiable.


## About "region", honestly

Roblox's public server API returns `id`, `playing`, `maxPlayers`, `fps` and
`ping` per server. It does **not** return the datacenter or region.

The only way to learn a server's real region is to POST to
`gamejoin.roblox.com/v1/join-game-instance` and geolocate the returned endpoint,
which requires your authenticated session. This extension does not do that, so
the UI ranks and filters by the **ping Roblox itself reports**, measured against
your own baseline, and says plainly that city names are estimates rather than
inventing them.

## Limits

No client injection, no anti-cheat workarounds, no `ClientAppSettings.json`, no
in-game overlay, no trade or Robux automation. It is additive UI on the website
only.

The ZIP is not on a store yet. It cannot silently replace its own code — a new
build takes the one reload the popup offers — but remote config does apply
without reinstalling. Chrome shows the standard "unpacked extension" warning for
every file-installed extension.

**It cannot unlock Roblox Plus** or add anything that normally requires a
purchase. "Free" here means the extension itself is free — every feature, no
subscription, no ads — not that Roblox's own paid features become free. Unofficial
fan tool; not affiliated with Roblox Corporation.
