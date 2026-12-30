# Design: relayed-call-framing

Code anchors: proxy `origin/main` ec161784.

## 1. Root cause

One fact, the framing of the local message, has two writers. The proxy knows the body's length (it is `bodyBytes`, checked
at `data-channel-handler.js:1238`) and owns the connection (`loopbackDispatcher`, `loopback-forward.js:24`). The call
also believes the headers the page wrote: `headers` of `http.request` is any set of names with string values
(`contract/asyncapi.json`), and only `host` and `x-ttv-forwarded-request-id`, in that spelling, are written over
(`loopback-forward.js:93-97`).

## 2. Measured

2026-12-30, Node 24.23.0 `fetch` with an `Agent` of undici 7.30.5, Fastify 5.12.10 and light-my-request 6.8.4 behind a
plain server, no proxy code. The `.node-version` of the repository is 24.22.2; the tests show the fault there.

| what the page states | over a connection | by an in-process call (`fragment-answer-in-process`, `GET`) |
|---|---|---|
| a body length that disagrees with the body | the call fails (502), or stays pending | the route receives the statement |
| a header about transfer, continuation or upgrade, or an unreadable length | the call fails (502) | the route receives it |
| other headers about a connection, or a name `Connection` lists | reach the route | reach the route |
| the proxy's request-id name in other letter case | reaches the route joined to the proxy's value | replaced by the proxy's |

Why a pending call does not settle inside undici was not traced. The rule does not depend on it: no stated length
reaches the call.

## 3. The rule

Before the request leaves `forwardToLoopback`, by either way, these are left out, names compared in lower case:

| names | why |
|---|---|
| `connection` and every name it lists | RFC 9110 section 7.6.1, an intermediary MUST remove them |
| `proxy-connection`, `keep-alive`, `te`, `transfer-encoding`, `upgrade` | the same section, SHOULD remove |
| `content-length`, `trailer`, `expect` | they frame the body the page sent (8.6, 6.6.2) or ask the next recipient about receiving it (10.1.1); the proxy sends the body itself |
| `host`, `x-ttv-forwarded-request-id` | the proxy writes them |

Every other header passes `forwardToLoopback` unchanged. Before it, the data channel handler itself removes or rewrites
the trace headers `x-ttv-actual-context` and `x-ttv-opening-generation` (`data-channel-handler.js`, the `http.request`
case). A string body is sent as bytes, because `fetch` adds a `Content-Type` of its own to text.

Why the set is complete:

1. A header about one hop is either in the list of section 7.6.1 or named by `Connection`, which is the way the RFC gives a
   sender to add one.
2. The framing and sending of a body are `content-length`, `transfer-encoding`, `trailer` and `expect`.
3. The names that `Request` of undici 7.30.5 treats specially (`lib/core/request.js`, from line 439) are `host`,
   `content-length`, `content-type`, `transfer-encoding`, `keep-alive`, `upgrade`, `connection` and `expect`. All are left
   out but `content-type`, which describes the content.
4. With the rule applied, none of the measured cases left a call pending or changed the framing. What still fails a call
   is a name or value that is no header text; that fails at once, with a 502 and a log line, and is no length or transfer
   header.

The page sets `Content-Type`, `X-Client-Session` and `x-ttv-*` names (server `origin/main` 3ca15c60,
`public/shared/request-headers.js`, `public/domain/torrent-session.js`, `public/domain/wait-trace.js`); a search of
`public/` finds none of the removed names set by it.

## 4. Alternatives

| way | effect | cost |
|---|---|---|
| **leave out what is about the hop or the framing** | the cause is gone for both ways | one function |
| pass only a list of the page's names | complete by construction | every new header of the page needs a proxy release first |
| leave out only the two length and transfer headers | meets the criterion | the page still decides about the local connection |
| a timeout on the call | the call ends later | cuts held segment requests (`loopback-forward.js:20-24`); the cause stays |
| refuse such a request | the page learns of it | the request fails though the proxy can serve it |

## 5. Failure paths

| case | result |
|---|---|
| no headers | an empty set, then the proxy's two |
| `Connection` lists `content-type` | left out, as the RFC says |
| `Connection` lists `host` or the request id | the proxy's own are written after the removal |
| the same name in two spellings, both removed names | both left out |
| a `GET` with a stated length | left out; the call sends no body and no length |

## 6. Merging with `fragment-answer-in-process`

The removal is done once, after the refusals and before the ways split, and both ways receive the result. Whichever of the
two changes merges second keeps that order.
