/**
 * @file A proxy's id comes from its own Ed25519 key (torrent-tv/meta#475, AC-1
 * and the key-never-exposed half of AC-8).
 *
 * Wire contract pinned here: `loadProxyKey({ stateDir })` returns
 * `{ id, publicKey, sign(text) }`; `id` is `k1-` + hex SHA-256 of the 32-byte
 * raw public key; `publicKey` is that raw key in base64url; `sign` returns the
 * base64url Ed25519 signature of the UTF-8 text; the key is kept as PKCS#8 PEM
 * in `<stateDir>/identity-key.pem`, mode 0600. `proofText(nonce, host)` is
 * `torrent-tv proxy tunnel v1\n<nonce>\n<host>`.
 */

import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { inspect } from "node:util";
import os from "node:os";
import path from "node:path";
import test, { mock } from "node:test";

import { logger } from "../../utils/logger.js";

const loadModule = () => import("../../services/identity/proxy-key.js");

const tempDir = (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "proxy-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** The id the contract derives from a raw public key in base64url. */
const idOf = (publicKey) => `k1-${createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex")}`;

const verifies = (publicKey, text, signature) => verify(
  null,
  Buffer.from(text, "utf8"),
  createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" }),
  Buffer.from(signature, "base64url")
);

test("a proxy with a state directory keeps the same key and k1- id across restarts", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);

  const first = loadProxyKey({ stateDir });
  const second = loadProxyKey({ stateDir });

  assert.match(first.id, /^k1-[0-9a-f]{64}$/);
  assert.equal(second.id, first.id);
  assert.equal(second.publicKey, first.publicKey);
  assert.deepEqual(readdirSync(stateDir), ["identity-key.pem"]);
});

test("the key file is a PKCS#8 PEM of an Ed25519 key with mode 0600", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);
  const file = path.join(stateDir, "identity-key.pem");

  loadProxyKey({ stateDir });

  assert.equal(statSync(file).mode & 0o777, 0o600);
  const text = readFileSync(file, "utf8");
  assert.match(text, /^-----BEGIN PRIVATE KEY-----\n/);
  assert.equal(createPrivateKey(text).asymmetricKeyType, "ed25519");
});

test("the id is k1- and the hex SHA-256 of the 32-byte raw public key, shown in base64url", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);

  const key = loadProxyKey({ stateDir });

  assert.equal(Buffer.from(key.publicKey, "base64url").length, 32);
  assert.match(key.publicKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(key.id, idOf(key.publicKey));
  // The key in the file is the one the id names.
  const fromFile = createPublicKey(createPrivateKey(readFileSync(path.join(stateDir, "identity-key.pem"), "utf8")));
  assert.equal(fromFile.export({ format: "jwk" }).x, key.publicKey);
});

test("an existing key file gives its own key and id, and is left as it was", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const file = path.join(stateDir, "identity-key.pem");
  writeFileSync(file, pem, { mode: 0o600 });

  const key = loadProxyKey({ stateDir });

  assert.equal(key.publicKey, publicKey.export({ format: "jwk" }).x);
  assert.equal(key.id, idOf(key.publicKey));
  assert.equal(readFileSync(file, "utf8"), pem);
});

test("without a state directory the key lives for the process and no file is written", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  // A working directory of its own: whatever is written to the current directory lands here and nowhere else.
  const working = tempDir(t);
  const previous = process.cwd();
  process.chdir(working);
  t.after(() => process.chdir(previous));
  const warn = mock.method(logger, "warn", () => {});
  t.after(() => warn.mock.restore());

  const key = loadProxyKey({});
  const other = loadProxyKey({});

  assert.match(key.id, /^k1-[0-9a-f]{64}$/);
  assert.notEqual(other.id, key.id, "each start without a state directory is a new key");
  assert.deepEqual(readdirSync(working), []);
  assert.equal(existsSync(path.join(working, "identity-key.pem")), false);
  assert.equal(warn.mock.callCount(), 0, "nothing was to be saved, so nothing failed to save");
});

test("sign returns a base64url Ed25519 signature over the UTF-8 text that the public key verifies", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const key = loadProxyKey({ stateDir: tempDir(t) });
  const text = "torrent-tv proxy tunnel v1\nnonce\nexample.test\nпроверка";

  const signature = key.sign(text);

  assert.match(signature, /^[A-Za-z0-9_-]{86}$/, "64 bytes in base64url");
  assert.equal(verifies(key.publicKey, text, signature), true);
  assert.equal(verifies(key.publicKey, `${text}x`, signature), false);
});

test("proofText is the wire text: the version line, the nonce and the host, one per line", { todo: "AC-6" }, async () => {
  const { proofText } = await loadModule();

  assert.equal(proofText("abc_-", "example.test:8443"), "torrent-tv proxy tunnel v1\nabc_-\nexample.test:8443");
});

test("a key file that is not a private key is reported naming the file and is not replaced", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);
  const file = path.join(stateDir, "identity-key.pem");
  writeFileSync(file, "not a key\n");

  assert.throws(() => loadProxyKey({ stateDir }), (error) => error.message.includes(file));
  assert.equal(readFileSync(file, "utf8"), "not a key\n");
});

test("a key file holding a key of another type is reported naming the file and is not replaced", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);
  const file = path.join(stateDir, "identity-key.pem");
  const pem = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" });
  writeFileSync(file, pem);

  assert.throws(() => loadProxyKey({ stateDir }), (error) => error.message.includes(file));
  assert.equal(readFileSync(file, "utf8"), pem);
});

test("a state directory that cannot be written warns naming the key file and the proxy still gets a working key", { todo: "AC-1" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const root = tempDir(t);
  // A path below a regular file cannot be created, even by root (ENOTDIR).
  const blocker = path.join(root, "blocker");
  writeFileSync(blocker, "not a directory");
  const stateDir = path.join(blocker, "state");
  const warn = mock.method(logger, "warn", () => {});
  t.after(() => warn.mock.restore());

  let key;
  assert.doesNotThrow(() => { key = loadProxyKey({ stateDir }); });

  assert.ok(warn.mock.callCount() >= 1);
  // The warning names the key file itself, not only the temporary file the failed write error mentions.
  assert.match(String(warn.mock.calls[0].arguments[0]), /identity-key\.pem(?!\.)/);
  assert.equal(verifies(key.publicKey, "text", key.sign("text")), true);
  assert.equal(key.id, idOf(key.publicKey));
});

test("what loadProxyKey returns exposes no private key: not as an object, a property or text", { todo: "AC-8" }, async (t) => {
  const { loadProxyKey } = await loadModule();
  const stateDir = tempDir(t);
  const key = loadProxyKey({ stateDir });
  const pem = readFileSync(path.join(stateDir, "identity-key.pem"), "utf8");
  const body = pem.replace(/-----[A-Z ]+-----|\s/g, "");
  const secret = createPrivateKey(pem).export({ format: "jwk" }).d;

  assert.deepEqual(Object.keys(key).sort(), ["id", "publicKey", "sign"]);
  for (const value of Object.values(key)) {
    assert.ok(typeof value === "string" || typeof value === "function", "only strings and the sign function");
  }
  const shown = `${JSON.stringify(key)}${inspect(key, { showHidden: true, depth: 5 })}${key.sign.toString()}`;
  assert.equal(shown.includes(body), false);
  assert.equal(shown.includes(secret), false);
  assert.equal(shown.includes(Buffer.from(secret, "base64url").toString("hex")), false);
});
