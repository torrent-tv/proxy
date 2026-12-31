# @torrent-tv/proxy

A lightweight Node.js service that streams torrent content to browsers via a direct WebRTC P2P data channel or, when needed, HTTP. It handles torrent fetching, codec detection, and on-demand HLS transcoding with ffmpeg.

## Why this exists

- Browsers cannot consume torrents directly.
- This service exposes torrent files through HTTP (`/stream`) with Range support, and through a WebRTC data channel for NAT-traversed streaming.
- It can transcode audio (or video + audio) to HLS on demand so the browser can always play the content regardless of codec support.
- It registers itself in an external registry server and maintains a persistent tunnel WebSocket so the server can route WebRTC signals to it. Browser requests reach the proxy only over the WebRTC data channel.

## Architecture Overview

```mermaid
graph TB
  subgraph Browser
    WP[WebRtcProxy]
    HLS[HLS.js + WebRtcHlsLoader]
  end

  subgraph Server["Registry Server"]
    API[REST API]
    TS[ProxyTunnelServer]
    SH[Page stores /ws/browser-signal]
  end

  subgraph Proxy["@torrent-tv/proxy (Fastify)"]
    TC[TunnelClient]
    WM[WebRtcManager]
    HC[HealthCollector]
    DCH[DataChannelHandler]
    PP[PlaybackPlanner]
    HLM[HlsSessionManager]
    TP[TorrentPool]
    FF[ffmpeg]
  end

  TC -->|"persistent WebSocket /ws/proxy-tunnel"| TS
  HC -->|metrics: cpu, mem, load| TC

  TS <-->|offers and answers in stores| SH
  SH <-->|WebSocket| WP

  WP <-->|"P2P data channel (STUN)"| WM
  WM --> DCH
  DCH --> TP
  DCH --> HLM
  HLM --> FF

  HLS -->|segment/manifest fetches| WP
```

## Service Internals

### TunnelClient

Opens one persistent WebSocket to the registry server's `/ws/proxy-tunnel` endpoint on startup.
Reconnects automatically with back-off on unexpected close.

Handles these inbound messages from the server; any other is dropped with one `[contract] dropped` line in the log. The types with a dot are events of `contract/asyncapi.json`, written here without their prefix `courses.webauth.`:

| Message type | What the proxy does |
|---|---|
| `identity.challenge` | Answers with an `identity.proof` signed with its key |
| `link.probe` | Counts it as the reply to its keepalive `link.ping` and answers with a `link.echo` |
| `server.sync` | Reads the server's store: the offers of pages go to `WebRtcManager`, each question about a described file is answered from the startup benchmarks, and when it says the server is leaving, a second connection is opened, which reaches the server's successor |
| `proxy.sync` | Answers the server's questions about the proxy's own store |

### WebRtcManager

Manages one RTCPeerConnection for each offer of a page, keyed by the offer's id. For an offer in a server's store it creates a peer connection using [`node-datachannel`](https://github.com/murat-dogan/node-datachannel); the answer and its candidates go into the proxy's store for that server. When a data channel opens it hands it off to `DataChannelHandler`.

```mermaid
sequenceDiagram
  participant S as ServerStores
  participant WM as WebRtcManager
  participant DC as DataChannelHandler

  S->>WM: takeOffer(offer), when a server's store lists it
  WM->>WM: createPeerConnection(offer id)
  WM->>WM: setRemoteDescription(offer), add its candidates
  WM->>S: onAnswer(offer id, answer), again as candidates are gathered
  S->>WM: takeOffer(offer), with the page's new candidates
  S->>WM: offerGone(offer id), when no server lists it

  Note over WM: data channel opens
  WM->>DC: handleChannel(dataChannel)
```

### DataChannelHandler

Receives requests over the data channel and forwards them to the proxy's local Fastify server through `services/transport/loopback-forward.js`, the one place a relayed request becomes an HTTP call: it refuses paths outside the browser routes (`/api/*`, `/stream`, `/transcode/*`, `/health(z)`) before calling the server. A `GET` under `/transcode/` is answered by the web server's in-process call, with no connection; every other request is a loopback HTTP call. Neither way passes on the headers about a connection or about how a body is framed and sent; the call states its own.

A request body longer than one data-channel message (256 KiB) is taken only when the memory free at that moment holds what it needs, less what the requests in progress were promised (`services/transport/body-room.js`). The question is asked when the length is stated, again each time a further 256 KiB have arrived, and when the body is whole; only then is its memory promised. A body with no room is answered `409` with the problem `no-capacity`, `reason: "memory"`. What a `.torrent` states is judged too, once, before it is parsed, against the free memory and the room left in the JavaScript heap: its values (strings, keys, integers, lists and dictionaries, and each `/` or `\` inside its name and paths), and the names the parser copies into every file. It is taken without the question when this adds nothing to the need of its body, or when body and torrent together need no more than a body of 256 KiB. A request sent straight to the HTTP server follows the same rule. The only fixed size is the longest string Node.js holds, 536 870 888 bytes.

**Wire protocol (browser ↔ proxy).** Text messages are events of `contract/asyncapi.json`, checked before anything uses them; the types stand here without their prefix `courses.webauth.`. Bodies, in both directions, are binary frames: a flags byte (bit 0: last frame), the length of the request's id, the id, the bytes. A `material.sync` event above 256 KiB goes from the proxy as frames of the same form under the event's id, with bit 1 set.

| Direction | Type | Meaning |
|---|---|---|
| Browser → Proxy | `http.request` | `method`, `path`, `query`, `headers`, `bodyBytes`; the event's `id` names the request |
| Proxy → Browser | `http.response` | `status`, `headers`; `causationid` is the request's id. A request that fails before the local server answers gets a status too, with an `application/problem+json` body |
| both | `http.cancel` | `causationid` is the request's id: the page no longer wants the answer, or the proxy's answer broke off after its status |
| Browser → Proxy | `link.ping` | answered by a `link.echo` with the ping's id |
| Proxy → Browser | `link.probe` | numbered, on every channel every 500 ms |
| Browser → Proxy | `link.report` | the newest probe seen on each channel, and what the page received |
| Browser → Proxy | `link.sample` | the rate of one transfer over the viewer's link, and the median of the last ones |
| Browser → Proxy | `link.tunnel-unseen` | the page found the server not listing this proxy; the proxy pings the server and replaces the tunnel connection only if it gets no reply |
| both | `viewer.sync` | the store the page writes: the open file, the last seek, the pause, the picture on the screen, the subtitle choice, the report of the playback |
| both | `viewing.sync` | the store the proxy writes for that viewer: the answer to the seek, the quality advice, the sessions the viewer's page addresses and the stores of the viewer's file |
| both | `material.sync` | a store of a file (its chapters or one text track), written by the proxy, in frames when it is long; the page sends its questions about it |

The sender of the first valid event on a peer connection is its viewer.

### HealthCollector

Reads the machine's load and free memory. The proxy puts them, with what else is below, into `metrics` of `state`, its description of itself in its store for the server (`proxy.sync`, `services/transport/ServerStores.js`). It describes itself when the torrents or files it holds change, when its encoders or viewers change, and every 5 s. The store sends what differs from what it holds, and a connection that comes back gets what changed meanwhile. The address the router mapped is the fact `endpoint` of the same store.

| Metric | Range | Description |
|---|---|---|
| `cpuLoad` | 0 – ∞ | 1-minute load average divided by CPU count (>1 = overloaded) |
| `memFree` | 0 – 1 | Memory the proxy can still obtain, as a fraction of the most it could hold |
| `takesBodyBytes` | bytes | Longest request body taken now |
| `takesValues` | count | Most values in a torrent file's text taken now |
| `encodeSpeedX` | 0 – ∞ or `null` | Speed, relative to playback, of the encodes that hold a place now; 0 when the cost of one is unknown, `null` when there is none |
| `encodeOccupiedCostSec` | 0 – ∞ | Seconds of encoding work per second of film for the encodes whose cost is known |

The server chooses the proxy. It prefers one whose `takesBodyBytes` and `takesValues` hold the torrent, and one with `encodeSpeedX` above 1 or `null`. It orders proxies by a score of two metrics and the tunnel round trip:

```
score = clamp(memFree, 0, 1) × 0.4 + (1 - clamp(cpuLoad, 0, 1)) × 0.4 − min(rttMs / 2000, 1) × 0.2
```

A round trip not measured yet counts as 1000 ms. A proxy whose description has not arrived scores 0.1 less the round-trip term.

### PlaybackPlanner

Determines whether a file should be streamed directly or transcoded to HLS, and caches the result per `(sourceKey, fileIndex)`.

Before running ffprobe it calls `TorrentPool.prefetchFileEdges()` which opens WebTorrent read streams for the first 256 KB and last 2 MB of the file. This forces WebTorrent to prioritise those torrent pieces, ensuring the MOOV atom (usually at the end of non-faststart MP4 files) is available before codec detection runs. The timeout is 5 minutes; if it elapses the plan still proceeds with whatever data is available and defaults to `direct` mode when the codec is unknown.

### HlsSessionManager & ffmpeg

Creates and manages ffmpeg-based HLS transcode sessions. Sessions are keyed by `sourceKey:fileIndex:mode:startPosition` and shared across consumers.

**Seek-to-position:** a session is opened for the place of its viewer, which their last seek or report has set, so a transcode can start from an arbitrary point. ffmpeg is invoked with `-ss <N>` (fast keyframe seek before `-i`) and `-output_ts_offset <N>` (shifts output PTS) so that `video.currentTime` in the browser reflects the original timeline position rather than resetting to zero. Start positions are rounded to 10-second buckets for session reuse.

```mermaid
sequenceDiagram
  participant B as Browser (via DataChannel)
  participant H as HlsSessionManager
  participant F as ffmpeg

  B->>H: POST /api/transcode-sessions (consumerId, mode)
  H->>F: start (or reuse) ffmpeg process
  H-->>B: { sessionId, playlistPath }

  loop segment requests
    B->>H: GET /transcode/:sessionId/seg000.ts
    H-->>B: MPEG-TS segment (via data channel chunk)
  end

  B->>H: GET /api/transcode-sessions/:id/progress
  H-->>B: { percent, speed, remainingSeconds, … }

  B->>H: POST /api/transcode-sessions/:id/release (consumerId)
  H->>H: remove consumer
  alt last consumer released
    H->>F: kill process + cleanup segments
  end
```

## HTTP API

Base URL examples use `http://127.0.0.1:9090`.

### Health

```bash
GET /health
GET /healthz
```

### Register a source

```bash
POST /api/sources
Content-Type: application/json

{
  "sourceType": "magnet",         # or "torrent" (base64-encoded bytes)
  "source": "magnet:?xt=urn:btih:…"
}
```

Response: `{ "sourceKey": "…" }`

### Build playback plan

```bash
POST /api/playback-plan
Content-Type: application/json

{
  "sourceKey": "<sourceKey>",
  "fileIndex": 0,
  "userAgent": "Mozilla/5.0 …"
}
```

Response:

```json
{
  "mode": "direct",
  "directUrl": "http://127.0.0.1:9090/stream?sourceKey=…&fileIndex=0",
  "reason": "audio-codec-supported",
  "audioCodec": "aac",
  "videoCodec": "h264"
}
```

`mode` is `"direct"` or `"hls"`.

### Direct stream

```bash
GET /stream?sourceKey=<key>&fileIndex=0
```

Supports HTTP Range requests.

### Source stats

```bash
GET /api/sources/:sourceKey/stats?fileIndex=0
```

Returns live torrent statistics for polling during the metadata wait phase:

```json
{
  "numPeers": 4,
  "downloadSpeed": 1258291,
  "uploadSpeed": 0,
  "fileProgress": 0.008,
  "fileDownloaded": 10485760,
  "fileLength": 1299000000
}
```

`fileProgress` is 0–1 and reflects only the pieces that have been downloaded so far (initially the prefetched head + tail). `downloadSpeed` and `uploadSpeed` are in bytes/s.

### Create HLS transcode session

```bash
POST /api/transcode-sessions
Content-Type: application/json

{
  "sourceKey": "<key>",
  "fileIndex": 0,
  "transcodeVideo": false,
  "consumerId": "uuid",
  "fileName": "Episode01.mkv"
}
```

The request carries no position: the session is opened for the place the viewer's own store has given them (`viewer.sync`, [docs/browser-proxy-contract.md](docs/browser-proxy-contract.md)). A viewer who has no adopted seek in that file is answered `409` with `canRetry: false`. For a place after the start ffmpeg fast-seeks to it and shifts the output timestamps accordingly.

Response: `{ "sessionId": "…", "playlistPath": "/transcode/<id>/index.m3u8" }`

### Poll transcode progress

```bash
GET /api/transcode-sessions/:sessionId/progress
```

Returns: `percent`, `processedSeconds`, `startPositionSeconds`, `totalSeconds`, `remainingSeconds`, `speed`, `warmupPercent`, `warmupRemainingSeconds`.

### Release consumer

```bash
POST /api/transcode-sessions/:sessionId/release
Content-Type: application/json

{ "consumerId": "uuid", "reason": "pagehide" }
```

When the last consumer is released, the transcode session stops and temp files are cleaned up.

## Requirements

- Node.js 18+ (ESM, built-in `fetch`).
- ffmpeg is required only when transcoding is enabled (bundled via `ffmpeg-static` by default).

## Run

```bash
npm install
npm start -- --server-url http://localhost:3000
```

### CLI Options

| Option | Default | Description |
|--------|---------|-------------|
| `--server-url` | — | **(Required)** Base URL of the registry server |
| `--host` | `127.0.0.1` | Bind host |
| `--port` | `9090` | Preferred local port (auto-increments if taken) |
| `--strict-port` | off | Fail startup if the requested local port is unavailable |
| `--public-base-url` | — | Externally reachable base URL advertised to registry |
| `--id` | refused | Not accepted: the proxy id is `k1-` and the SHA-256 of its own Ed25519 public key, kept in `identity-key.pem` in the state directory (mode 0600) |
| `--token` | — | Auth token sent in the headers of the tunnel connection |
| `--ffmpeg-bin` | bundled | Path to custom ffmpeg binary |
| `--log-file` | — | Also write the log to this file, and the browser's lines to `client-*.log` beside it; without it everything goes to the console only. See `docs/logs.md` |
| `--no-transcode-audio` | — | Disable HLS audio transcoding |
| `--help` | — | Print all options and exit |

## Docker

The image holds the npm package (built from `npm pack`, so `files` in
`package.json` decides its contents), its production dependencies, node and
ffmpeg. It starts the proxy on port 9090 with the image's ffmpeg and keeps its
state in `/data`; arguments after the image name are passed to the proxy.

```bash
docker build -t torrent-tv-proxy .
docker run --network host -v ttv-proxy:/data torrent-tv-proxy --server-url https://webauth.courses
```

WebRTC uses UDP port 9090 beside the HTTP API on TCP 9090, and UPnP mapping
needs the host's own address, so host networking is the supported setup.

Without `--log-file` the log is only in `docker logs`, which recreating the
container deletes. To keep it, write it to the volume:

```bash
docker run --network host -v ttv-proxy:/data torrent-tv-proxy --server-url https://webauth.courses --log-file /data/proxy.log
```

The image has no tcpdump and no gdb, and it runs as an unprivileged user, so
packet captures and `--usrsctp-state` readings are not taken there.

## Full End-to-End Flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Registry Server
  participant P as Proxy

  Note over P,S: Startup
  P->>S: WebSocket /ws/proxy-tunnel (persistent; name and base URL in the headers)
  S-->>P: identity.challenge (nonce)
  P->>S: identity.proof (public key, signature)
  S-->>P: server.sync (the server's store: leaving)
  P->>S: proxy.sync (the proxy's store: state (load, room for one more encode, largest torrent taken now, films held) and endpoint), what changes

  Note over B,P: Playback start
  B->>S: POST /api/proxy-clients/choose
  S-->>B: chosen proxy

  Note over B,P: WebRTC setup
  B->>S: WebSocket /ws/browser-signal
  B->>B: RTCPeerConnection + DataChannel + createOffer
  B->>S: connecting.sync (the page's store: its offer and candidates)
  S->>P: server.sync (offers)
  P->>P: createAnswer
  P->>S: proxy.sync (answers, again as candidates are gathered)
  S->>B: signalling.sync (answer)
  Note over B,P: Data channel opens (P2P, STUN-assisted)

  Note over B,P: Streaming
  B->>P: request via data channel: POST /api/sources
  P-->>B: http.response and body frames: { sourceKey }
  B->>P: request via data channel: POST /api/playback-plan
  P-->>B: http.response and body frames: { mode, audioCodec, videoCodec, … }
  B->>P: request via data channel: POST /api/transcode-sessions
  P-->>B: http.response and body frames: { sessionId, playlistPath }
  B->>P: HLS.js fetches: GET /transcode/:id/index.m3u8
  B->>P: HLS.js fetches: GET /transcode/:id/seg000.ts …
  Note over B,P: All via data channel — no server relay
```

## Messages

The messages between the page, the server and the proxy, and those that stay inside a program (between the threads of the proxy, between the server and its cache worker, and the page's own events), are described in `contract/asyncapi.json`, with their checks beside it. That folder is published from this repository as its own npm package, `@torrent-tv/contract`, which the server installs; the proxy carries the same files in its own package.

## Notes

- HLS session temp files are in the OS temp directory and cleaned up automatically.
- Transcode sessions are cached by `sourceKey:fileIndex:mode:startPosition` and shared across consumers.
- The source registry is in-memory and bounded (old entries evicted).
- The proxy reconnects to the server automatically on tunnel disconnect.
- `prefetchFileEdges` downloads only the file's head and tail (≈ 2.3 MB total), not the full file, before codec detection runs.
- When a session starts after the beginning of the file, ffmpeg uses fast seek (`-ss` before `-i`) — it starts from the nearest keyframe at or before the requested position. The first few frames may be slightly before the exact seek time.

## License

GPL-3.0-or-later (see `LICENSE`). Third-party dependencies keep their own licenses.
Bundled ffmpeg binaries (`ffmpeg-static`) are GPL-compatible.
