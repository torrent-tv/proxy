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
    SH[SignalHub /ws/browser-signal]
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

  TS <-->|signal forward| SH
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

Handles these inbound message types from the server (any other type is ignored):

| Message type | What the proxy does |
|---|---|
| `health-request` | Calls `HealthCollector`, sends `health-response` back through tunnel |
| `signal` | Forwards SDP offer or ICE candidate to `WebRtcManager` |

### WebRtcManager

Manages RTCPeerConnection sessions keyed by `sessionId`. On receiving an SDP offer from the server it creates a peer connection using [`node-datachannel`](https://github.com/murat-dogan/node-datachannel), generates an answer, and exchanges ICE candidates through the tunnel. When the data channel opens it hands it off to `DataChannelHandler`.

```mermaid
sequenceDiagram
  participant S as Server (via TunnelClient)
  participant WM as WebRtcManager
  participant DC as DataChannelHandler

  S->>WM: { type:"offer", sessionId, sdp }
  WM->>WM: createPeerConnection(sessionId)
  WM->>WM: setRemoteDescription(offer)
  WM->>WM: createAnswer()
  WM->>S: { type:"answer", sdp }

  loop ICE candidates
    WM->>S: { type:"candidate", candidate, mid }
    S->>WM: { type:"candidate", … }
  end

  Note over WM: data channel opens
  WM->>DC: handleChannel(dataChannel)
```

### DataChannelHandler

Receives JSON `request` messages over the data channel and forwards them to the proxy's local Fastify server through `services/transport/loopback-forward.js`, the one place a relayed request becomes a loopback HTTP call: it refuses paths outside the browser routes (`/api/*`, `/stream`, `/transcode/*`, `/health(z)`) and bodies over 32 MiB before opening a connection. Responses are streamed back as base64 `response-chunk` messages.

**Wire protocol (browser ↔ proxy):**

| Direction | Type | Key fields |
|---|---|---|
| Browser → Proxy | `request` | `requestId`, `method`, `path`, `query`, `headers`, `body` |
| Proxy → Browser | `response-start` | `requestId`, `status`, `headers` |
| Proxy → Browser | `response-chunk` | `requestId`, `data` (base64), `done: true\|false` |
| Proxy → Browser | `response-error` | `requestId`, `error` |
| Browser → Proxy | `ping` | `id` |
| Proxy → Browser | `pong` | `id` |
| Browser → Proxy | `tunnel-unseen` | none read: the page found the server not listing this proxy; the proxy pings the server and replaces the tunnel connection only if it gets no reply |

### HealthCollector

Collects system-level health metrics on every request from the server:

| Metric | Range | Description |
|---|---|---|
| `cpuLoad` | 0 – ∞ | 1-minute load average divided by CPU count (>1 = overloaded) |
| `memFree` | 0 – 1 | Free memory fraction |
| `activeSessions` | 0 – ∞ | Number of active HLS transcode sessions |

The browser uses these metrics together with tunnel RTT to score proxies:

```
score = memFree × 0.4 + (1 - clamp(cpuLoad, 0, 1)) × 0.4 − (rttMs / 2000) × 0.2
```

### PlaybackPlanner

Determines whether a file should be streamed directly or transcoded to HLS, and caches the result per `(sourceKey, fileIndex)`.

Before running ffprobe it calls `TorrentPool.prefetchFileEdges()` which opens WebTorrent read streams for the first 256 KB and last 2 MB of the file. This forces WebTorrent to prioritise those torrent pieces, ensuring the MOOV atom (usually at the end of non-faststart MP4 files) is available before codec detection runs. The timeout is 5 minutes; if it elapses the plan still proceeds with whatever data is available and defaults to `direct` mode when the codec is unknown.

### HlsSessionManager & ffmpeg

Creates and manages ffmpeg-based HLS transcode sessions. Sessions are keyed by `sourceKey:fileIndex:mode:startPosition` and shared across consumers.

**Seek-to-position:** `createOrGetSession` accepts `startPositionSeconds` which allows restarting a transcode from an arbitrary point. ffmpeg is invoked with `-ss <N>` (fast keyframe seek before `-i`) and `-output_ts_offset <N>` (shifts output PTS) so that `video.currentTime` in the browser reflects the original timeline position rather than resetting to zero. Start positions are rounded to 10-second buckets for session reuse.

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
  "fileName": "Episode01.mkv",
  "startPositionSeconds": 300
}
```

`startPositionSeconds` is optional (default `0`). When set, ffmpeg fast-seeks to the specified position and shifts output timestamps accordingly, enabling seek-to-position playback.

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
  S-->>P: identity-challenge (nonce)
  P->>S: identity-proof (public key, signature)

  Note over B,P: Playback start
  B->>S: GET /api/proxy-clients/health
  S->>P: health-request via tunnel
  P-->>S: health-response (cpu, mem, activeSessions)
  S-->>B: scored proxy list

  Note over B,P: WebRTC setup
  B->>S: WebSocket /ws/browser-signal
  B->>B: RTCPeerConnection + DataChannel + createOffer
  B->>S: { type:"offer", proxyId, sdp }
  S->>P: forward via tunnel
  P->>P: createAnswer
  P->>S: { type:"answer", sdp }
  S->>B: forward
  Note over B,P: ICE candidates exchanged same way
  Note over B,P: Data channel opens (P2P, STUN-assisted)

  Note over B,P: Streaming
  B->>P: request via data channel: POST /api/sources
  P-->>B: response-chunk: { sourceKey }
  B->>P: request via data channel: POST /api/playback-plan
  P-->>B: response-chunk: { mode, audioCodec, videoCodec, … }
  B->>P: request via data channel: POST /api/transcode-sessions
  P-->>B: response-chunk: { sessionId, playlistPath }
  B->>P: HLS.js fetches: GET /transcode/:id/index.m3u8
  B->>P: HLS.js fetches: GET /transcode/:id/seg000.ts …
  Note over B,P: All via data channel — no server relay
```

## Messages

The messages between the page, the server and the proxy are described in `contract/asyncapi.json`, with their checks beside it. That folder is published from this repository as its own npm package, `@torrent-tv/contract`, which the server installs; the proxy carries the same files in its own package.

## Notes

- HLS session temp files are in the OS temp directory and cleaned up automatically.
- Transcode sessions are cached by `sourceKey:fileIndex:mode:startPosition` and shared across consumers.
- The source registry is in-memory and bounded (old entries evicted).
- The proxy reconnects to the server automatically on tunnel disconnect.
- `prefetchFileEdges` downloads only the file's head and tail (≈ 2.3 MB total), not the full file, before codec detection runs.
- When `startPositionSeconds > 0`, ffmpeg uses fast seek (`-ss` before `-i`) — it starts from the nearest keyframe at or before the requested position. The first few frames may be slightly before the exact seek time.

## License

GPL-3.0-or-later (see `LICENSE`). Third-party dependencies keep their own licenses.
Bundled ffmpeg binaries (`ffmpeg-static`) are GPL-compatible.
