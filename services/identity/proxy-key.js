import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../../utils/atomic-json.js";
import { logger } from "../../utils/logger.js";

const KEY_FILE = "identity-key.pem";

/** Keys whose file could not be written, by file: one key for every later call of this process. */
const unsavedKeys = new Map();

/**
 * Read the private key of `file`; a file that is not an Ed25519 private key
 * throws naming the file and is left as it is.
 *
 * @param {string} file
 * @returns {import("node:crypto").KeyObject}
 */
function readPrivateKey(file) {
  let key;
  try {
    key = createPrivateKey(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read the proxy key file ${file}: ${error.message}`, { cause: error });
  }
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error(`The proxy key file ${file} does not hold an Ed25519 private key`);
  }
  return key;
}

/**
 * The text a proxy signs to prove its key on a tunnel connection. The server
 * has the same function: the text is the wire contract.
 *
 * @param {string} nonce - The server's challenge.
 * @param {string} host - The server's host and port as in the `Host` header.
 * @returns {string}
 */
export function proofText(nonce, host) {
  return `torrent-tv proxy tunnel v1\n${nonce}\n${host}`;
}

/**
 * Load this installation's Ed25519 key, creating it on first use. With a state
 * directory the key is a PKCS#8 PEM in `<stateDir>/identity-key.pem` (mode
 * 0600) and survives restarts; without one it lives for the process only.
 * The private key stays inside the returned `sign`: nothing returned exposes it.
 *
 * @param {{ stateDir?: string }} [options]
 * @returns {{ id: string, publicKey: string, sign: (text: string) => string }}
 */
export function loadProxyKey({ stateDir } = {}) {
  let privateKey;
  if (!stateDir) {
    privateKey = generateKeyPairSync("ed25519").privateKey;
  } else {
    const file = path.join(stateDir, KEY_FILE);
    if (existsSync(file)) {
      privateKey = readPrivateKey(file);
    } else if (unsavedKeys.has(file)) {
      privateKey = unsavedKeys.get(file);
    } else {
      privateKey = generateKeyPairSync("ed25519").privateKey;
      try {
        mkdirSync(stateDir, { recursive: true });
        writeFileAtomic(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
      } catch (error) {
        unsavedKeys.set(file, privateKey);
        logger.warn(`Cannot save the proxy key file ${file} (${error.message}); the proxy id lasts only until this process exits`);
      }
    }
  }
  const publicKey = createPublicKey(privateKey).export({ format: "jwk" }).x;
  const id = `k1-${createHash("sha256").update(Buffer.from(publicKey, "base64url")).digest("hex")}`;
  return {
    id,
    publicKey,
    sign: (text) => sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64url")
  };
}
