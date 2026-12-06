/* Generates the release signing keypair.
 *
 * ECDSA P-256 + SHA-256 because that is what WebCrypto supports everywhere
 * (Ed25519 in browsers is too new to rely on). The private key stays on the
 * server and never ships; the public key is embedded in the extension so every
 * install can verify that a config or update came from us.
 *
 * Run once: node tools/make-keys.js
 * Re-running does NOT overwrite an existing private key.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "..", "keys");
const privPath = path.join(dir, "release-private.pem");
const pubPath = path.join(dir, "release-public.jwk.json");

fs.mkdirSync(dir, { recursive: true });

if (fs.existsSync(privPath)) {
  console.log("private key already exists, leaving it alone:", privPath);
} else {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  fs.writeFileSync(privPath, pem, { mode: 0o600 });
  console.log("wrote", privPath);

  const jwk = publicKey.export({ format: "jwk" });
  /* Only kty/crv/x/y are needed to verify; keep the shape explicit so the
   * embedded constant is readable and stable. */
  const clean = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
  fs.writeFileSync(pubPath, JSON.stringify(clean, null, 2) + "\n");
  console.log("wrote", pubPath);
  console.log("\npublic key (embed in extension/lib/release-key.js):");
  console.log(JSON.stringify(clean));
}

if (fs.existsSync(pubPath)) {
  console.log("\npublic JWK on disk:");
  console.log(fs.readFileSync(pubPath, "utf8").trim());
}
