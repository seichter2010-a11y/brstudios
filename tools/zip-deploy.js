/* Zip the built static bundle for a Netlify "deploy manually" drop.
 *
 * Netlify's drop zone accepts a folder or a zip of the site root. A zip is the
 * only shape the browser tools can upload, because they send files, not folders,
 * so entries must sit at the archive root (no leading folder name).
 *
 * Relative paths are computed here and handed over as a file, rather than doing
 * string math inside a PowerShell -Command string: backslashes get escaped on
 * the way through and silently shifted the substring offset, which produced
 * entries named "hboard.html" instead of "dashboard.html".
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "build", "netlify");
const OUT = path.join(ROOT, "build", "netlify-deploy.zip");
const MANIFEST = path.join(os.tmpdir(), "brzip-manifest.txt");
const SCRIPT = path.join(os.tmpdir(), "brzip.ps1");

if (!fs.existsSync(SRC)) {
  console.error("build/netlify is missing — run node tools/build-netlify.js first");
  process.exit(1);
}

const pairs = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs);
    else pairs.push([abs, path.relative(SRC, abs).split(path.sep).join("/")]);
  }
})(SRC);

fs.writeFileSync(MANIFEST, pairs.map(([a, r]) => `${a}\t${r}`).join("\n"), "utf8");
fs.writeFileSync(
  SCRIPT,
  [
    "param([string]$Out, [string]$Manifest)",
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    "if (Test-Path $Out) { Remove-Item $Out -Force }",
    "$zip = [System.IO.Compression.ZipFile]::Open($Out, 'Create')",
    "try {",
    "  foreach ($line in Get-Content -LiteralPath $Manifest -Encoding UTF8) {",
    "    if (-not $line) { continue }",
    "    $tab = $line.IndexOf([char]9)",
    "    $abs = $line.Substring(0, $tab)",
    "    $rel = $line.Substring($tab + 1)",
    "    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(",
    "      $zip, $abs, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null",
    "  }",
    "} finally { $zip.Dispose() }",
    "Write-Output ('entries: ' + ((Get-Item $Out).Length))",
  ].join("\n"),
  "utf8"
);

if (fs.existsSync(OUT)) fs.rmSync(OUT, { force: true });

const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, "-Out", OUT, "-Manifest", MANIFEST], { encoding: "utf8" });
if (r.status !== 0 || !fs.existsSync(OUT)) {
  console.error(r.stderr || r.stdout || "zip failed");
  process.exit(1);
}

/* Verify by reading the archive back: a zip whose entries are mangled is worse
 * than no zip, because the deploy "succeeds" and the site 404s. */
const verify = spawnSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
      `$z=[System.IO.Compression.ZipFile]::OpenRead('${OUT}'); ` +
      `$n=$z.Entries | ForEach-Object { $_.FullName }; ` +
      `$c=($n | Measure-Object).Count; $z.Dispose(); ` +
      `Write-Output $c; $n`,
  ],
  { encoding: "utf8" }
);
const lines = verify.stdout.split(/\r?\n/).filter(Boolean);
const count = Number(lines[0]);
const names = lines.slice(1);

const expected = pairs.map(([, r]) => r).sort();
const got = names.slice().sort();
const missing = expected.filter((n) => !got.includes(n));
const kb = (fs.statSync(OUT).size / 1024).toFixed(1);

console.log(`wrote ${path.relative(ROOT, OUT)}  ${kb} KB  ${count} entries`);
if (missing.length || count !== expected.length) {
  console.error("archive contents do not match the build folder:");
  console.error("  missing:", missing.slice(0, 8).join(", ") || "none");
  console.error("  got:", got.slice(0, 8).join(", "));
  process.exit(1);
}
console.log("archive matches the build folder exactly");
console.log(names.slice(0, 6).map((n) => "  " + n).join("\n"));
