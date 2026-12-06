/* Build the Netlify deploy folder.
 *
 * The site was written for `server.js`, which serves three trees at once:
 *   /            -> site/index.html
 *   /site/x.html -> site/x.html
 *   /pages/x.html-> pages/x.html
 *   /dist/...    -> site/dist/...
 *
 * Netlify serves one directory as the root, so this flattens `site/*` to `/`
 * and keeps `pages/` at `/pages/`. Every link in those pages is relative, so no
 * HTML rewriting is needed. The allowlist is deliberate: `extension/`, `keys/`,
 * `tools/`, `config/` and `server.js` must never end up on a public host.
 */
const fs = require("fs");
const path = require("path");

/* Resolve the project root from this file's location rather than hardcoding
 * a Windows path, so the same script works anywhere the repo is checked out. */
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "build", "netlify");

function rm(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function copyTree(fromDir, toDir, filter) {
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const abs = path.join(fromDir, entry.name);
    const rel = path.relative(fromDir, abs);
    if (filter && !filter(abs, entry)) continue;
    if (entry.isDirectory()) copyTree(abs, path.join(toDir, rel), filter);
    else copy(abs, path.join(toDir, rel));
  }
}

rm(OUT);
fs.mkdirSync(OUT, { recursive: true });

/* 1. the product site, flattened */
const siteDir = path.join(ROOT, "site");
const siteFiles = fs
  .readdirSync(siteDir, { withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => e.name);
for (const name of siteFiles) {
  copy(path.join(siteDir, name), path.join(OUT, name));
}

/* 2. the launcher pages keep their folder, because they link to each other
 *    with bare filenames */
copyTree(path.join(ROOT, "pages"), path.join(OUT, "pages"));

/* 3. published artefacts: the signed feed, the version index, every ZIP */
copyTree(path.join(siteDir, "dist"), path.join(OUT, "dist"));

/* 4. CI/Netlify hints */
fs.writeFileSync(
  path.join(OUT, "_headers"),
  [
    "/*",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  X-Frame-Options: SAMEORIGIN",
    "",
    "/dist/release/update.json",
    "  Cache-Control: public, max-age=60",
    "  Access-Control-Allow-Origin: *",
    "",
    "/dist/*.zip",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
  ].join("\n")
);

/* Never let a stray secret ride along. */
const FORBIDDEN = [/release-private\.pem$/i, /\.log$/i, /(^|\\)keys(\\|$)/i, /node_modules/i];
const offenders = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs);
    else if (FORBIDDEN.some((re) => re.test(abs))) offenders.push(abs);
  }
})(OUT);
if (offenders.length) {
  console.error("REFUSING: forbidden files in the bundle:");
  for (const f of offenders) console.error("  " + f);
  process.exit(1);
}

let count = 0;
let bytes = 0;
(function total(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) total(abs);
    else {
      count++;
      bytes += fs.statSync(abs).size;
    }
  }
})(OUT);

console.log(`built ${OUT}`);
console.log(`  files ${count}, ${(bytes / 1024).toFixed(1)} KB`);
for (const e of fs.readdirSync(OUT, { withFileTypes: true })) {
  console.log(`  ${e.isDirectory() ? "dir " : "file"} ${e.name}`);
}
