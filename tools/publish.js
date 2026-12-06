/* Publish a release: build the ZIP, hash it, sign the update manifest, and
 * write everything the extension polls.
 *
 *   node tools/publish.js --version 3.1.0 --notes "What changed..."
 *
 * Anything it writes is deterministic apart from the timestamp, so a rebuild
 * with the same inputs produces the same zip hash.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.join(__dirname, "..");
const EXT = path.join(ROOT, "extension");
const SITE = path.join(ROOT, "site");
const DIST = path.join(SITE, "dist");
const PRIVATE_KEY = path.join(ROOT, "keys", "release-private.pem");

/* The public home of the extension. Must stay in step with PUBLIC_SITE in
 * extension/background.js and extension/popup.js — the feed's download URL and
 * the address installs poll have to be the same host. */
const PUBLIC_SITE = "https://brstudios-app.netlify.app";

/* ---------- args ---------- */
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  return process.argv[i + 1] ?? fallback;
}

const version = String(arg("version", "")).trim();
const notes = String(arg("notes", "")).trim();
/* A minimum version is opt-in. Defaulting it to the published version would
 * mark every release "required", which trains users to ignore the flag. */
const minVersion = String(arg("min", "")).trim();
const configPath = arg("config", "");

if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("usage: node tools/publish.js --version 3.1.0 [--notes \"...\"] [--min 3.0.0] [--config config.json]");
  process.exit(1);
}
if (!fs.existsSync(PRIVATE_KEY)) {
  console.error("missing", PRIVATE_KEY, "— run node tools/make-keys.js first");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));

/* The manifest version and the published version must agree, or installs will
 * report an update they already have. */
if (manifest.version !== version) {
  console.error(
    `manifest.json says ${manifest.version} but you are publishing ${version}.\n` +
      `Bump "version" in extension/manifest.json first (Chrome needs it to reload).`
  );
  process.exit(1);
}

/* ---------- zip ---------- */
const FILES = [
  "manifest.json",
  "background.js",
  "content.js",
  "content.css",
  "inject.js",
  "popup.html",
  "popup.js",
  "lib/verify.js",
  "icon16.png",
  "icon32.png",
  "icon48.png",
  "icon128.png",
  "README.txt",
];

let table = null;
function crc32(buf) {
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = -1;
  for (const byte of buf) c = (c >>> 8) ^ table[(c ^ byte) & 0xff];
  return (c ^ -1) >>> 0;
}

/* Fixed timestamp so identical inputs give an identical archive hash. */
const DOS_TIME = ((12 & 31) << 11) | ((0 & 63) << 5) | (0 >> 1);
const DOS_DATE = ((2024 - 1980) & 127) << 9 | ((1 & 15) << 5) | 1;

function buildZip() {
  const entries = [];
  let offset = 0;

  for (const name of FILES) {
    const file = path.join(EXT, name.split("/").join(path.sep));
    if (!fs.existsSync(file)) throw new Error(`missing file: ${name}`);
    const data = fs.readFileSync(file);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const nameBuf = Buffer.from(name, "utf8");

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    entries.push({ nameBuf, payload, data, useDeflate, offset });
    offset += local.length + nameBuf.length + payload.length;
  }

  const locals = [];
  for (const e of entries) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(e.useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc32(e.data), 14);
    local.writeUInt32LE(e.payload.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(e.nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, e.nameBuf, e.payload);
  }

  const central = [];
  let centralSize = 0;
  for (const e of entries) {
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(e.useDeflate ? 8 : 0, 10);
    head.writeUInt16LE(DOS_TIME, 12);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc32(e.data), 16);
    head.writeUInt32LE(e.payload.length, 20);
    head.writeUInt32LE(e.data.length, 24);
    head.writeUInt16LE(e.nameBuf.length, 28);
    head.writeUInt32LE(e.offset, 42);
    central.push(head, e.nameBuf);
    centralSize += head.length + e.nameBuf.length;
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, ...central, end]);
}

/* ---------- sign ---------- */
function signPayload(obj) {
  /* The signature covers these exact bytes. Ordering is fixed by building the
   * object in one place, so verify() and sign() cannot disagree about it. */
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const privateKey = crypto.createPrivateKey(fs.readFileSync(PRIVATE_KEY));
  const sig = crypto.sign("sha256", body, { key: privateKey, dsaEncoding: "ieee-p1363" });
  return {
    alg: "ES256",
    keyid: "r1",
    payload: Buffer.from(body).toString("base64url"),
    sig: Buffer.from(sig).toString("base64url"),
  };
}

/* ---------- run ---------- */
fs.mkdirSync(DIST, { recursive: true });

const zip = buildZip();
const zipName = `B_RStudios-extension-${version}.zip`;
const zipPath = path.join(DIST, zipName);
fs.writeFileSync(zipPath, zip);

/* The plain filename keeps working for the download page. */
fs.writeFileSync(path.join(SITE, "B_RStudios-extension.zip"), zip);

const sha256 = crypto.createHash("sha256").update(zip).digest("hex");

const siteBase = String(arg("host", PUBLIC_SITE)).replace(/\/+$/, "");

/* A published feed is read by other people's browsers, so a machine-local host
 * must never end up in it: to every reader but the publisher, "127.0.0.1" is
 * their own machine, and the download link goes nowhere. */
if (/^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(siteBase)) {
  console.error(
    `refusing to publish with host "${siteBase}".\n` +
      `That address means "the reader's own machine" to everyone else.\n` +
      `Pass a public host, e.g. --host ${PUBLIC_SITE}`
  );
  process.exit(1);
}

const updateDoc = {
  schema: 1,
  latestVersion: version,
  downloadUrl: `${siteBase}/dist/${zipName}`,
  sha256,
  bytes: zip.length,
  notes,
  notesUrl: `${siteBase}/download.html`,
  publishedAt: new Date().toISOString(),
};

/* Only include a minimum when the publisher asked for one. */
if (minVersion) updateDoc.minVersion = minVersion;

/* Optional extra config (selectors, features, announcement) merged in. */
if (configPath && fs.existsSync(configPath)) {
  const extra = JSON.parse(fs.readFileSync(configPath, "utf8"));
  for (const key of ["selectors", "features", "announcement"]) {
    if (key in extra) updateDoc[key] = extra[key];
  }
}

const envelope = signPayload(updateDoc);

const outDir = path.join(DIST, "release");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "update.json"), JSON.stringify(envelope, null, 2) + "\n");

/* A human-readable sidecar, plus a stable unversioned copy for anyone who
 * scripted against the old path. */
fs.writeFileSync(
  path.join(DIST, "latest.json"),
  JSON.stringify(
    {
      version,
      sha256,
      bytes: zip.length,
      file: zipName,
      url: `/dist/${zipName}`,
      publishedAt: updateDoc.publishedAt,
      notes,
    },
    null,
    2
  ) + "\n"
);

console.log("published", version);
console.log("  zip     ", zipName, zip.length, "bytes");
console.log("  sha256  ", sha256);
console.log("  signed  ", `${Math.round(envelope.sig.length * 0.75)} byte signature`);
console.log("  manifest", path.join(outDir, "update.json"));
console.log("");
console.log("Serve /dist/release/update.json from the host the extension points at.");
