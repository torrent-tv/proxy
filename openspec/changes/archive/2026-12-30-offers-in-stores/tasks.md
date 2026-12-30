# Tasks: Offers and answers of a connection are in the stores (proxy)

Issue torrent-tv/meta#574, stage 5. One commit (changesets: contract `minor`, proxy `minor`) after `server-stores-own-facts`; it builds, runs and passes the repository's full command. `rtc` is a fake in every test.
This commit can be dropped only newest first: `read-takes-events-only`, then `questions-in-stores`, then `offers-in-stores`, then `server-stores-own-facts`, each with its counterpart in the server repository.

## 1. The contract

- [x] 1.1 `contract/asyncapi.json`: channel `pageSocket`, `connecting.sync`, `signalling.sync`, `offers`, `answers`; run `node scripts/build-contract-validators.mjs`. AC 5.1.
- [x] 1.2 `contract/bounds.js`: `MAX_OPEN`, `MAX_SIGNAL_BYTES`, `fitSignal`. AC 5.1.

## 2. The proxy

- [x] 2.1 `services/transport/webrtc-manager.js`: `design.md`, "The peers" and "The opening trace". AC 5.4.
- [x] 2.2 `services/transport/ServerStores.js`: "The stores". AC 5.1, 5.4.
- [x] 2.3 `services/transport/tunnel-client.js`: `signal` (l.389-416), `sendSignal` (l.782-787), `signalRoutes`, `openingRoutes` (l.214-216, 466-471) and `onSignal` go. `bin/cli.js:641-643, 715-731`: the wiring. AC 5.5.
- [x] 2.4 `services/transport/data-channel-handler.js`: comments and names that say "session" and `<sessionId>/<connectionId>`; the key is the peer's id as before.
- [x] 2.5 `git grep -nE "separateControl|connectionId|controlPeers|handleSignal|signalRoutes|openingTraceId|nonceOwners" -- bin services contract docs README.md` finds nothing. AC 5.5.

## 3. Documents

- [x] 3.1 `docs/browser-proxy-contract.md:218-262, 627-637` ("Separate WebRTC control connection" and the signal witness), `README.md:41, 66, 361-368` and its diagram.
- [x] 3.2 `docs/first-frame-wait-model.md:154, 312, 324, 765, 1070, 1217, 1362, 1527`: `separateControl: 2` and the exchange of candidates. `docs/logs.md:817`: the tag is the offer's id; the new line.
- [x] 3.3 Archive this change in the same commit.
- [ ] 3.4 Repository meta, its own pull request after the release: `stand/wedge/driver.mjs:150-260` speaks the old signalling and opens the three channels on one connection. It makes two offers, `media` and `control`, through the contract's
      stores, and pins that contract version.

## Tests that change

- `webrtc-control-connection.test.js` (roles in place of `connectionId` and `separateControl`), `opening-signal-observation.test.js` (the offer's id as the link; the cases of a crossed identifier go), `tunnel-move.test.js` (an answer after a move),
  `tunnel-request-ignored.test.js`, `contract-messages-tunnel.test.js`, `helpers/contract-events.js`, `helpers/contract-bad-facts.js`, all in `test/no-torrent/`.

## Acceptance

| AC | Check |
|---|---|
| 5.1, an answer above its bound | 6 real and 32 predicted candidates: at most 4 000 bytes, all 6 real ones in it, one line with the number left out |
| 5.1, one place | an offer whose candidates change 1 000 times has one entry in `answers` and one peer |
| 5.4, a hand-over | the offer in the pairs of two processes: one peer, the same answer in both stores; the older pair is dropped and the peer stays |
| 1 000 offers with different ids, one after another, none connected | at most 32 peers open at any time; a connected one stays |
| Several candidates in one turn | one write of `answers` |
| The same offer after its peer has ended | no second peer, the last answer |
| The offer leaves while the peer is open | the peer stays; `answers` loses the id |
| The offer leaves before the peer is connected, and its peer ends | no record is left |
| A candidate of the page that comes twice | it is added once |
| `openingTrace` | the witnesses `signal-accept` and `signal-answer` have the offer's id; without it none is written |
