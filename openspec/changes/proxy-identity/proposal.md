# Proposal: A proxy proves its identity with its own key (proxy side)

Issue: torrent-tv/meta#475. The server side is the change of the same name in
the `server` repository. The proxy is released first.

## Why

Today a proxy's id is any string the operator or `installationId` picks
(`services/identity/installation-id.js`: a random UUID in
`<stateDir>/proxy-identity.json`, or `--id`), and the server trusts it:
anyone who sends the same `x-proxy-id` replaces the live proxy and receives
its viewers' WebRTC offers. The proxy also registers twice: by
`registerWithRetry` (`bin/cli.js`) through `services/transport/registry-api.js`
and by the tunnel headers (`services/transport/tunnel-client.js`).

Owner decision, 2026-11-20 (quoted in meta#475): "Ключ вместо придуманного
id. - можно так.", "Доказательство при подключении. - отлично.",
"Регистрация только через проверенный туннель. - если что то можно убрать -
мне нравится, делаем."

## What changes

1. A proxy owns an Ed25519 key. With a state directory it is created once and
   kept in `<stateDir>/identity-key.pem` (PKCS#8 PEM, mode 0600); without one it
   lives for the process. The proxy id is `k1-` + hex SHA-256 of the 32-byte
   raw public key.
2. `--id` no longer sets the id: the proxy refuses it, naming the key file.
3. On an `identity-challenge` message the tunnel client answers with an
   `identity-proof` signed over `torrent-tv proxy tunnel v1\n<nonce>\n<host>`,
   `<host>` being the host (and port) of `--server-url`. It never waits for a
   challenge.
4. The proxy stops calling `POST /api/proxy-clients/register`:
   `registerWithRetry`, `registerClientSafe` and `registry-api.js` are removed.
   Name and base URL already travel in the tunnel headers.
5. The private key is never sent and never logged.

## Impact

1. Existing installations get a new id once (the old `proxy-identity.json` is
   left unused). The default display name no longer comes from the first eight
   characters of the id (they would all read `k1-`).
2. Against a server that sends no challenge the proxy starts and serves as
   before; the id is then not proven to anyone.

## Out of scope

Ending legacy acceptance and deleting the register route (server, owner
decision); accounts (#27); the proxy's public IP, per-IP limits and
`proxy-state` validation.
