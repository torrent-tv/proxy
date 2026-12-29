# Design: Chunked request bodies (proxy side)

Written to be executed as specified — the wire format, constants, limits
and do-NOT list are normative. Read before coding:

- `services/transport/data-channel-handler.js`: the whole file — the wire-protocol
  doc comment (~lines 9–37), `handleChannel` (onMessage string handling),
  `handleRequest`, `sendChunk` (the response frame writer whose layout the
  request frames mirror), `send`.

## Wire protocol (additions)

The names and the form of the messages are those of the change
`message-contract`, which carries every request body as frames:

    Browser → Proxy, announcing a request:
      http.request { method, path, query, headers, bodyBytes }
                             // bodyBytes = exact total body size in bytes, 0 for none

    Browser → Proxy, body frames (BINARY messages; everything else is
    text, so binary is unambiguous):
      byte 0        flags     bit 0: done (last frame); no other bit
      byte 1        idLen     length of the request's id in bytes
      bytes 2..2+N  the id of the http.request (ASCII)
      bytes 2+N..   payload   raw body bytes (may be empty on a done frame)

    Browser → Proxy, dropping a request without a reply:
      http.cancel            // causationid = the request's id

Identical layout to the response frames (`sendChunk`) — one mental model,
and the browser already has a parser for it (its builder mirrors it).

No capability negotiation: POC, single-proxy pool, lockstep releases
(proxy first, then server). The 16 MB `maxMessageSize` advertisement in
webrtc-manager.js (pending 2.9.35) stays as a one-line transition cover
for tabs still running the single-send bundle.

## Constants

    PARTIAL_REQUEST_TTL_MS = 60_000

Whether a body is taken is the memory rule of `request-body-room`.

## Assembly (all state per channel, inside `handleChannel`'s closure)

    const partials = new Map(); // requestId → { meta, chunks: [], receivedBytes, timer }

- `http.request` with a body: validate the path before accepting the body;
  answer 400 immediately on a bad path. Answer a body that the
  memory rule of `request-body-room` does not take with its 409 and
  do NOT create state. Otherwise store `{ meta, chunks: [],
  receivedBytes: 0 }` and arm the TTL timer.
- Binary frame: parse header; unknown requestId → ignore (stale/aborted).
  Append payload, add to receivedBytes; receivedBytes > bodyBytes →
  400 "Request body size mismatch." + drop. bit 0 (done): concat chunks;
  receivedBytes !== bodyBytes → the same 400 and drop; else clear
  timer, delete entry, and execute through the SAME code path a request
  without a body takes (`handleRequest`).
- `http.cancel`: clear timer, delete entry, no reply.
- TTL fire: delete entry, answer 408, log
  `[dc] Session …: dropped stale partial request <id8> (<receivedBytes>B)`.
- `channel.onClosed`: clear ALL timers and the map (extend the existing
  handler — do not replace its logging).

## Logging

A request with a body logs the SAME `[dc] <method> <path>` line as one
without, with `body=<bytes> bytes`.

## Rules — do NOT

- Do NOT change the response framing, `link.ping` and `link.echo`, or the
  path allowlist semantics.
- Do NOT add capability/version negotiation — POC decision, revisit only
  when the pool has independently-updated proxies.
- Do NOT revert the 16 MB `maxMessageSize` advertisement (pending 2.9.35).
- Do NOT hold partial bodies beyond the TTL or channel lifetime; no global
  (cross-channel) state.
- Do NOT create a new proxy version: fold into the pending 2.9.35
  CHANGELOG entry (accumulate bullets, per the versioning rules) and the
  pending addon 0.2.56 entry.
