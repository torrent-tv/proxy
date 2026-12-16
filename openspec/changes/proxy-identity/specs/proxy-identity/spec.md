# proxy-identity — delta spec (proxy)

## ADDED Requirements

### Requirement: The proxy id comes from the proxy's own key

The proxy SHALL generate an Ed25519 key pair with `node:crypto` on first start
and use `k1-` followed by the hex SHA-256 of the 32-byte raw public key as its
id. With a state directory the private key SHALL be stored as PKCS#8 PEM in
`<stateDir>/identity-key.pem` with file mode 0600 and reused on every later
start; without one the key SHALL live for the process only.

#### Scenario: Restart keeps the id
- **WHEN** a proxy with a state directory starts twice on the same directory
- **THEN** both starts have the same `k1-` id and the key file has mode 0600

#### Scenario: No state directory
- **WHEN** a proxy starts without a state directory
- **THEN** it has a `k1-` id for that process and writes no key file

### Requirement: `--id` does not set the id

The proxy SHALL refuse `--id` at startup with a message that names the key file.

#### Scenario: --id given
- **WHEN** the proxy is started with `--id something`
- **THEN** it prints a message naming `identity-key.pem` and exits non-zero
  before connecting

### Requirement: The tunnel client answers an identity challenge

On a message `{ type: "identity-challenge", nonce }` the tunnel client SHALL
send `{ type: "identity-proof", publicKey, signature }` on the connection the
challenge arrived on: `publicKey` the raw key in base64url, `signature` the
Ed25519 signature, in base64url, of the UTF-8 text
`torrent-tv proxy tunnel v1\n<nonce>\n<host>`, `<host>` being the lower-case
host (with port when not the scheme default) of `--server-url`. The client
SHALL NOT wait for a challenge, and SHALL run its connect actions again after
sending the proof so that state sent before the proof is repeated.

#### Scenario: Challenge answered
- **WHEN** a fake server socket sends a challenge
- **THEN** the proof it receives verifies with the server's verification code
  for that nonce and host

#### Scenario: Server without a challenge
- **WHEN** the server sends no challenge
- **THEN** the proxy starts and serves as before

### Requirement: The private key never leaves the proxy

The private key SHALL NOT appear in any tunnel message or log line.

#### Scenario: Connect captured
- **WHEN** every tunnel message and log line of a connect with a challenge is
  captured
- **THEN** neither the PEM body nor the raw private key bytes occur in them

### Requirement: The proxy does not register over HTTP

The proxy SHALL NOT call `POST /api/proxy-clients/register`; its name and base
URL SHALL travel only in the tunnel headers, and the server stores them after
the proof.

#### Scenario: No caller
- **WHEN** `proxy/bin` and `proxy/services` are searched for
  `proxy-clients/register`
- **THEN** nothing is found
