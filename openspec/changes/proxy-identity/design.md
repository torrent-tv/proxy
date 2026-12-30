# Design: A proxy proves its identity with its own key (proxy side)

Normative with the issue torrent-tv/meta#475 ("How" 1, 3, 6). Read before
coding: `services/identity/installation-id.js`, `services/transport/tunnel-client.js`
(`createTunnelClient`, the `open` and `message` listeners of `connect`),
`bin/cli.js` (`installationId` call, `registerClientSafe`,
`registerWithRetry`, the `createTunnelClient` call and its `onConnect`).

## 1. Key and id: `services/identity/proxy-key.js` (new)

1. `loadProxyKey({ stateDir })` returns `{ id, publicKey, sign(text) }`.
   `publicKey` is the 32-byte raw key in base64url; `sign(text)` returns the
   base64url Ed25519 signature of the UTF-8 text (`crypto.sign(null, ...)`).
   The private `KeyObject` stays inside the closure: nothing returned exposes
   it, so no log line or message can carry it (AC-8).
2. With a state directory: read `<stateDir>/identity-key.pem` when it exists
   (`createPrivateKey`, derive the public key with `createPublicKey`); an
   unreadable or non-Ed25519 file throws naming the file, never replaces it.
   When it does not exist: `generateKeyPairSync("ed25519")`, write the
   PKCS#8 PEM with `writeFileAtomic(path, pem, { mode: 0o600 })` from
   `utils/atomic-json.js:20`. A write failure logs a warning naming the file and keeps
   the key for the process, as `installationId` does for its file today.
3. Raw public key: `publicKey.export({ format: "jwk" }).x` (base64url of the 32
   bytes). `id = "k1-" + sha256(raw bytes).hex`.
4. `proofText(nonce, host)` returns
   `torrent-tv proxy tunnel v1\n<nonce>\n<host>`; the server has the same
   function (copy by contract, no shared package: the two repositories ship
   separately and the text is the wire contract).

## 2. Tunnel client: `services/transport/tunnel-client.js`

1. New option `identity` (`{ publicKey, sign }`). `host` is
   `new URL(serverUrl).host`, lower case (port kept only when not the scheme
   default, which is what the `ws` client puts in its `Host` header).
2. In the `message` listener of `connect`, on an `identity.challenge`
   event with its `nonce`: send an `identity.proof` event with `{ publicKey, signature }`
   on that `connection` (not on `socket`: during a renewal two exist), then call
   `onConnect` again (see 3). Log `Tunnel: identity proof sent` (id prefix, never
   key material). A challenge without a nonce is dropped and logged by `read` (`contract/envelope.js`).
3. Why `onConnect` runs twice against a new server: `onConnect` makes
   `bin/cli.js` send `proxy-state` and `proxy-endpoint` at `open`. A new server
   handles nothing from a `k1-` connection before its proof, so those two
   messages are dropped; they are resent only on change. The proxy never waits
   for a challenge (an older server sends none), so it cannot defer `onConnect`.
   `stateReporter.resend()` is documented as "send whether or not it changed" and
   the endpoint report is idempotent, so calling `onConnect` again after the
   proof restores them. Against an older server the second call never happens.
   Replaced by torrent-tv/meta#574, stage 5: the proxy's facts are in its store `proxy.sync`, which leaves a connection
   only after the server's own store has arrived on it, that is after the proof; `onConnect` is gone
   (`server-stores-own-facts`).
4. `proxyId` stays the `x-proxy-id` header value.

## 3. `bin/cli.js`

1. `const key = loadProxyKey({ stateDir }); const clientId = key.id;`. Pass
   `identity: key` to `createTunnelClient`.
2. `--id`: keep the option declaration (so commander parses it) with the text
   "Refused: the id comes from the key file"; when `options.id !== undefined`
   print an error naming `<stateDir>/identity-key.pem` (or "the state directory
   `identity-key.pem`" when no state directory) and exit 1 before anything
   starts.
3. Remove `registerClientSafe`, `registerWithRetry`, `registrationInProgress`,
   the `registerClient` import, the `onConnect` call of `registerClientSafe`
   and `await registerWithRetry()` at the end of `startProxy`. Delete
   `services/transport/registry-api.js` and `services/identity/installation-id.js`.
4. `README.md` row for `--id` (line 302) is replaced by the key file note.

## 4. Fit with the current code (checked 2026-12-16)

1. `process.on("SIGINT"/"SIGTERM")` are installed at `bin/cli.js:778-784`,
   before `await startProxy()` (`:787`), so on current code a failing register
   call does not block shutdown. The issue's reason for the server answering
   200 concerns proxies released earlier; the server side keeps it.
2. The register route rewrote a bind-all or loopback `baseUrl` to the caller's
   IP; the tunnel upsert stores the header as sent. The only reader of
   `baseUrl` on the page is `proxy-selector.js` (the port), so nothing depends
   on the rewritten host.

## 5. Rollout

Proxy first (new proxy against the current server: no challenge, legacy
tunnel stored by the server from its headers, no HTTP registration). Then the
server. The proxy sends no display name (`remove-proxy-display-name`), so the
server change of that name, which stores a proxy that sends none, is released
before the proxy that sends none.
