/* Build the git history: the project import plus one commit per released
 * extension version.
 *
 * Honesty note: only `extension/` has historical snapshots (each released ZIP).
 * Site, pages and tools exist only in their current state, so they land in the
 * import commit. Every version commit after that is byte-exact: checking it out
 * reproduces the ZIP that people actually downloaded, which is what makes the
 * history auditable rather than decorative.
 *
 * Usage:  node tools/build-history.js [--name "X" --email "y"]
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const ROOT = path.resolve(__dirname, "..");
const GIT = "D:\\Git\\cmd\\git.exe";
const TMP = path.join(os.tmpdir(), "brzips");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const AUTHOR_NAME = arg("name", "B_RStudios");
const AUTHOR_EMAIL = arg("email", "B_RStudios@users.noreply.github.com");

function git(args, { date, input } = {}) {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: AUTHOR_NAME,
    GIT_AUTHOR_EMAIL: AUTHOR_EMAIL,
    GIT_COMMITTER_NAME: AUTHOR_NAME,
    GIT_COMMITTER_EMAIL: AUTHOR_EMAIL,
    GIT_TERMINAL_PROMPT: "0",
  };
  if (date) env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = date;
  const r = spawnSync(GIT, args, { cwd: ROOT, env, encoding: "utf8", input });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed:\n${(r.stderr || r.stdout || "").trim()}`);
  }
  return (r.stdout || "").trim();
}

const RELEASES = [
  {
    version: "3.1.0",
    date: "2026-12-06T09:26:36+01:00",
    subject: "3.1.0 — signed release channel",
    body: [
      "Adds the signed update feed. The extension reads a signed release file",
      "from its configured host, verifies it against a public key built into",
      "lib/verify.js, and refuses anything unsigned or signed by another key.",
      "",
      "Remote settings (DOM selectors, feature flags, ping tuning, an",
      "announcement) apply immediately, so a Roblox markup change no longer",
      "needs a new download. The extension cannot rewrite its own files:",
      "browsers forbid remote code execution and writes into an install folder,",
      "so this is data, not code.",
      "",
      "Only the public half of the release key is committed. The private half",
      "lives outside the repository and is never packaged or served.",
    ].join("\n"),
  },
  {
    version: "3.2.0",
    date: "2026-12-06T11:50:14+01:00",
    subject: "3.2.0 — animated covers, page background, city filter",
    body: [
      "Eight CSS cover presets plus any two colours of your own, a choosable",
      "page background behind Roblox, and a city-based server filter driven by",
      "measured ping instead of a fixed table.",
      "",
      "Settings keys stay in parity across popup.js, site.js and background.js,",
      "and the city table order is identical in all four places carrying it.",
    ].join("\n"),
  },
  {
    version: "3.3.0",
    date: "2026-12-06T12:03:56+01:00",
    subject: "3.3.0 — readable page background",
    body: [
      "Roblox's light theme leaves its content panels transparent, so its dark",
      "text sat directly on our gradient and became unreadable. While the",
      "backdrop is on, the extension now uses Roblox's own dark theme and",
      "restores the user's choice when it is switched off.",
    ].join("\n"),
  },
  {
    version: "3.4.0",
    date: "2026-12-06T13:29:38+01:00",
    subject: "3.4.0 — badges inline on the current profile layout",
    body: [
      "Roblox moved the profile name to #profile-header-title-container-name, so",
      "the old selector matched nothing and no badges appeared at all. The name",
      "node is now measured rather than guessed, the chips sit inline beside it",
      "the way Roblox's own marks do, and the profile-only presence card is gone.",
      "",
      "The cover no longer paints a strip across the header on the new layout.",
    ].join("\n"),
  },
  {
    version: "3.5.0",
    date: "2026-12-06T14:32:02+01:00",
    subject: "3.5.0 — a stale remote selector can no longer hide the badges",
    body: [
      "The signed remote config still published the old profile-name selector,",
      "and because a published selector was used even when it matched nothing, it",
      "overrode the corrected built-in one. Every badge silently disappeared",
      "while the shipped defaults were right.",
      "",
      "queryFirst() now treats a remote selector as a first attempt, not an",
      "answer: if it finds nothing, the built-in selector runs. Remote config",
      "stays authoritative whenever it actually matches something, and a broken",
      "one costs a wasted lookup instead of the feature. The published config",
      "also carries the current element.",
    ].join("\n"),
  },
  {
    version: "3.5.1",
    date: "2026-12-06T14:45:06+01:00",
    subject: "3.5.1 — badges attach when the profile renders late",
    body: [
      "The extension re-checked a page only when the address changed, so a",
      "profile that hydrated after the first paint was never revisited and never",
      "got badges — a cold load made it systematic.",
      "",
      "The mutation observer now re-queues one debounced identity render while",
      "the page still has outstanding work, guarded by S.identityPending so a",
      "burst of mutations cannot stack lookups. Verified against a page that",
      "deliberately renders the name 3.5s late: no badges before, all of them",
      "after.",
    ].join("\n"),
  },
];

function installExtension(version, date) {
  const src = path.join(TMP, version);
  if (!fs.existsSync(src)) throw new Error(`missing extracted ${version} at ${src}`);
  const dest = path.join(ROOT, "extension");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });

  /* rel must be relative to the ZIP root, not to whichever directory the walk
   * is currently in — getting that wrong silently flattens lib/verify.js. */
  const stamp = new Date(date);
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(src, abs);
      const target = path.join(dest, rel);
      if (entry.isDirectory()) {
        fs.mkdirSync(target, { recursive: true });
        walk(abs);
      } else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(abs, target);
        /* Stamp the real publish time. This is not cosmetic: git decides a file
         * is unchanged when its size AND mtime match the index, and
         * manifest.json is exactly 1536 bytes in every release — swapping
         * 3.4.0 for 3.5.0 within the same second made git keep the old blob and
         * the v3.5.0 tag shipped 3.4.0's manifest. Distinct mtimes make the
         * stat cache useless as a shortcut, and they are true anyway. */
        fs.utimesSync(target, stamp, stamp);
      }
    }
  })(src);
}

function assertStagedMatches(version) {
  /* The staged blob of extension/manifest.json must be this version's own
   * file. This is the assertion that catches a stale index entry, which is a
   * silent failure otherwise — the tag would simply carry the wrong build. */
  const staged = git(["show", `:extension/manifest.json`]);
  const m = /"version"\s*:\s*"([^"]+)"/.exec(staged);
  const got = m ? m[1] : "(no version)";
  if (got !== version) {
    throw new Error(
      `staged manifest says ${got} but this commit is ${version} — git kept a stale blob`
    );
  }
}

function main() {
  if (!fs.existsSync(GIT)) throw new Error(`git not found at ${GIT}`);
  if (!fs.existsSync(TMP)) throw new Error(`extracted ZIPs not found at ${TMP}`);

  const gitDir = path.join(ROOT, ".git");
  if (fs.existsSync(gitDir)) {
    let remotes = "";
    try {
      remotes = git(["remote"]);
    } catch {
      remotes = "";
    }
    if (remotes) {
      console.error(`Refusing to rewrite history: this repo already has a remote (${remotes}).`);
      process.exit(1);
    }
    fs.rmSync(gitDir, { recursive: true, force: true });
  }

  git(["init", "-b", "main"]);
  git(["config", "user.name", AUTHOR_NAME]);
  git(["config", "user.email", AUTHOR_EMAIL]);
  /* byte-exact files: this repo is verified with a UTF-8 scanner, so no EOL
   * rewriting and no BOM games */
  git(["config", "core.autocrlf", "false"]);
  git(["config", "core.safecrlf", "false"]);
  git(["config", "core.filemode", "false"]);

  /* --- import commit: project plus the first shipped build --- */
  const first = RELEASES[0];
  installExtension(first.version, first.date);
  git(["add", "-A"]);
  assertStagedMatches(first.version);

  const staged = git(["diff", "--cached", "--name-only"]).split("\n").filter(Boolean);
  if (staged.some((f) => /release-private\.pem$/i.test(f))) {
    throw new Error("refusing: the private signing key is staged");
  }

  const importMessage = [
    "Import the project, shipping extension 3.1.0",
    "",
    "The extension UI lives on roblox.com as a content script: measured-ping",
    "server picking, identity badges read from Roblox's own public data,",
    "animated covers and a page background. No client edits, no session cookie",
    "access, no remote code.",
    "",
    "Plus the static site, the launcher pages, the release signer and the small",
    "proxy server. The signing key is deliberately absent.",
    "",
    first.body,
  ].join("\n");
  git(["commit", "-F", "-"], { date: first.date, input: importMessage });
  git(["tag", "-a", `v${first.version}`, "-m", `B_RStudios extension ${first.version}`], { date: first.date });

  /* --- one commit per later version --- */
  for (const rel of RELEASES.slice(1)) {
    installExtension(rel.version, rel.date);
    git(["add", "-A"]);
    assertStagedMatches(rel.version);
    const message = `${rel.subject}\n\n${rel.body}\n`;
    git(["commit", "-F", "-"], { date: rel.date, input: message });
    git(["tag", "-a", `v${rel.version}`, "-m", `B_RStudios extension ${rel.version}`], { date: rel.date });
    console.log(`committed ${rel.version}`);
  }

  console.log("\n--- history ---");
  console.log(git(["log", "--oneline", "--decorate"]));
  console.log(`\n${git(["rev-list", "--count", "HEAD"])} commits, ${git(["tag"]).split("\n").filter(Boolean).length} tags`);
}

main();
