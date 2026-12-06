/* Release verification.
 *
 * A remote config or update notice is only trusted if it was signed with the
 * B_RStudios release key. The private half lives on the server; only the
 * public half is in this file, so anyone can read it and nobody can forge a
 * payload with it.
 *
 * ECDSA P-256 + SHA-256 via WebCrypto. WebCrypto wants the signature as raw
 * r||s (64 bytes), not DER, which is why the signer uses ieee-p1363.
 *
 * Loaded by background.js through importScripts() and by popup.html with a
 * plain script tag, so it must not depend on `window` or `document`.
 */
var ReleaseCrypto = (function () {
  "use strict";

  /* The public half of keys/release-private.pem. Serving a matching private
   * key would be required to produce a payload this accepts. */
  const PUBLIC_KEY_JWK = {
    kty: "EC",
    crv: "P-256",
    x: "G8UmDi97Pth6Mop8eKtS7zQUUV9NtXD8ZaRTOFA7xLE",
    y: "cr2I2UGUItVGD1BC2-dRopXCQVXMl6MCtr1IK13auSI",
  };

  /* Rotate by publishing a new key id; old payloads simply stop verifying. */
  const KEY_ID = "r1";

  const BITS = 256;
  /* An update file is small. Refuse anything absurd rather than parsing it. */
  const MAX_PAYLOAD_BYTES = 96 * 1024;

  function b64urlToBytes(text) {
    const s = String(text).replace(/-/g, "+").replace(/_/g, "/");
    const padded = s + "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToUtf8(bytes) {
    /* TextDecoder is available in workers and pages */
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }

  function hex(buffer) {
    return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  let keyPromise = null;
  function importKey() {
    if (!keyPromise) {
      keyPromise = crypto.subtle.importKey(
        "jwk",
        PUBLIC_KEY_JWK,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      );
    }
    return keyPromise;
  }

  /* payload is signed as the exact UTF-8 bytes of its JSON text. */
  async function verifyEnvelope(envelope) {
    try {
      if (!envelope || typeof envelope !== "object") return { ok: false, error: "empty" };
      if (envelope.alg && envelope.alg !== "ES256") return { ok: false, error: "unsupported alg" };
      if (envelope.keyid && envelope.keyid !== KEY_ID) return { ok: false, error: "unknown key" };
      if (typeof envelope.payload !== "string" || typeof envelope.sig !== "string") {
        return { ok: false, error: "malformed envelope" };
      }

      const payloadBytes = b64urlToBytes(envelope.payload);
      if (!payloadBytes.length) return { ok: false, error: "empty payload" };
      if (payloadBytes.length > MAX_PAYLOAD_BYTES) return { ok: false, error: "payload too large" };

      const sigBytes = b64urlToBytes(envelope.sig);
      if (sigBytes.length !== 64) return { ok: false, error: "bad signature length" };

      const key = await importKey();
      const valid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        sigBytes,
        payloadBytes
      );
      if (!valid) return { ok: false, error: "signature does not match" };

      const text = bytesToUtf8(payloadBytes);
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return { ok: false, error: "payload is not JSON" };
      }
      if (!data || typeof data !== "object") return { ok: false, error: "payload is not an object" };

      return { ok: true, payload: data, payloadText: text };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  /* Numeric semver compare. Returns -1, 0 or 1. A pre-release suffix sorts
   * below the same triple, which is what you want for "3.1.0-beta" vs "3.1.0". */
  function parseVersion(value) {
    const raw = String(value || "").trim();
    const m = raw.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
    if (!m) return null;
    return {
      nums: [Number(m[1]), Number(m[2]), Number(m[3])],
      pre: m[4] || "",
      raw,
    };
  }

  function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa && !pb) return 0;
    if (!pa) return -1;
    if (!pb) return 1;
    for (let i = 0; i < 3; i++) {
      if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] < pb.nums[i] ? -1 : 1;
    }
    if (pa.pre === pb.pre) return 0;
    if (!pa.pre) return 1;
    if (!pb.pre) return -1;
    return pa.pre < pb.pre ? -1 : 1;
  }

  async function sha256Hex(bytes) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return hex(digest);
  }

  /* Small allowlist so a signed but mistaken config cannot inject selectors
   * that break the page or point somewhere unexpected. */
  const SELECTOR_KEYS = [
    "profileHeader",
    "profileName",
    "playButtonContainer",
    "gameDetailPage",
    "serverListContainer",
    "thumbnailCard",
  ];

  function cleanSelectors(input) {
    const out = {};
    if (!input || typeof input !== "object") return out;
    for (const key of SELECTOR_KEYS) {
      const value = input[key];
      if (typeof value !== "string") continue;
      /* selectors are used with querySelector; cap length and reject anything
       * that could be a script URL or a `javascript:` style payload */
      const trimmed = value.trim();
      if (!trimmed || trimmed.length > 200) continue;
      if (/[;{}]/.test(trimmed) || /javascript:/i.test(trimmed)) continue;
      out[key] = trimmed;
    }
    return out;
  }

  function cleanFeatures(input) {
    const out = {};
    if (!input || typeof input !== "object") return out;
    for (const [key, value] of Object.entries(input)) {
      if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(key)) continue;
      if (typeof value === "boolean") out[key] = value;
      else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    return out;
  }

  /* Validates an update document after its signature checked out. Unknown
   * shapes are dropped rather than trusted. */
  function normaliseUpdate(payload) {
    const out = {
      latestVersion: typeof payload.latestVersion === "string" ? payload.latestVersion : "",
      minVersion: typeof payload.minVersion === "string" ? payload.minVersion : "",
      downloadUrl: typeof payload.downloadUrl === "string" ? payload.downloadUrl : "",
      sha256: typeof payload.sha256 === "string" ? payload.sha256.toLowerCase() : "",
      bytes: Number.isFinite(payload.bytes) ? Number(payload.bytes) : null,
      notes: typeof payload.notes === "string" ? payload.notes.slice(0, 2000) : "",
      notesUrl: typeof payload.notesUrl === "string" ? payload.notesUrl : "",
      publishedAt: typeof payload.publishedAt === "string" ? payload.publishedAt : "",
      selectors: cleanSelectors(payload.selectors),
      features: cleanFeatures(payload.features),
      announcement: null,
    };

    const a = payload.announcement;
    if (a && typeof a === "object" && typeof a.text === "string" && a.text.trim()) {
      out.announcement = {
        id: typeof a.id === "string" ? a.id.slice(0, 60) : "",
        text: a.text.slice(0, 400),
        level: ["info", "warn", "critical"].includes(a.level) ? a.level : "info",
      };
    }

    return out;
  }

  return {
    PUBLIC_KEY_JWK,
    KEY_ID,
    verifyEnvelope,
    compareVersions,
    parseVersion,
    sha256Hex,
    cleanSelectors,
    cleanFeatures,
    normaliseUpdate,
  };
})();

/* Make it usable from plain <script> and from importScripts() alike. */
if (typeof globalThis !== "undefined") globalThis.ReleaseCrypto = ReleaseCrypto;
