# Design: relayed-refusals-logged

Code anchors: proxy `origin/main` ec161784, `services/transport/data-channel-handler.js` unless named.

## 1. Every refusal of a relayed request

| refusal | where | answer | line today |
|---|---|---|---|
| the message does not pass the contract | `:1264-1267` | none | `[contract] dropped`, 20 a connection |
| the id of a request still open | `:1184-1187` | none | `[contract] dropped … reason=duplicate`, the same bound |
| **a path outside the browser routes** | `:1189-1192` | 400 | **none** |
| no room for the body, when its length is stated | `:1197-1201` | 409 | `[body] … refused` (`body-room.js:219`) |
| the body not received in time | `:1203-1209` | 408 | `[dc] … dropped stale partial request <id>` |
| a binary message that is no body frame | `:1221-1224` | none | `[contract] dropped … reason=frame` |
| **the body is not the stated size** | `:1238-1243` | 400 | **none** |
| no room for the body, arriving or whole | `:1246-1255` | 409 | `[body] … refused` |
| the call to the local server fails, its path refusal included | `:1460-1462` | 502 | `[dc] … → error:` |

A frame of an unknown request is ignored without a line, as `link-messages` says: no request is refused by it. An answer
of a route with a status other than 200 and 206 is the route's and is logged as `[dc] <method> <path> → <status>`
(`:1471-1473`).

The line of the 408 is left as it is: it names the request by the first 8 characters of its id.

## 2. The lines

```
[dc] Session <session>: <method> <path> → 400: Invalid request path.
[dc] Session <session>: <method> <path> → 400: Request body size mismatch. (<received>B of <stated>B)
```

`<path>` has `?<query>` when the query is not empty, as `logPath` of `forwardRequest` has. Method and path pass
`escapeLogLine`.

## 3. How much a page can write

One line for one refused request, which is what a served request writes (`[dc] <method> <path>`, `:1433`), no longer than
the message that carried it (`MAX_MESSAGE_BYTES`, `contract/envelope.js:13`), as that line is. The line has no request id,
so the same refusal repeated is folded by the logger and counted (`docs/logs.md`, "Repeated lines and their counts").

`createDropLog` is not used: after 20 lines a connection it only counts, so a later refusal would not be named, and its
line holds neither method nor path.
