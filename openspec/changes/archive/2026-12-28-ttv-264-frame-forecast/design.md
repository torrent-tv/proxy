# Design for the proxy contribution to one frame forecast

## Context

`services/server/ViewerRequests.js` at 0e78f5b4 records file and source features in `noteWaitFileSnapshot` and `noteWaitSourceSnapshot` (lines 360–432). The issue's former wait-estimate functions are gone. `getSessionProgress` rechecks generation and ownership (925–995). Its fresh and retained delay origins differ (1620–1635). `#sayCompletionSupport` (1792–1868) reports the completion of required fragments asynchronously. The current playback-readiness specification explicitly keeps that support in the log.

## Goals / Non-Goals

Give the page a single scoped response for the endpoint in torrent-tv/meta#264. Preserve source features, playback authorization, scheduling, release timing and all service measurements. Avoid caching a second forecast or pricing browser work at the proxy.

## Decisions

Use the existing consumer and generation plus query fields `frameAction` (the page's `frame-<sequence>`), `frameRevision` (attempt) and `frameRequest` (request order assigned before dispatch across all phases). Validate decimal non-negative safe integers and the owner's action format. The response key is `frameForecast` on each eligible video in `files[]`, at the top level of `stats` (including pending) and of `progress`. Its shape is

```js
{ endpoint: "first-advancing-audio-ready-frame",
  action: { id, revision }, requestRevision, sourceKey, fileIndex, generation,
  phase: "file" | "source" | "active",
  state: "unknown" | "available", reason, pointMs: null }
```

`available` means the proxy contribution is available. Only the browser can supply the full point. The reason is null for available evidence and names the missing fact otherwise. The timing references are the sibling `sourceSnapshotTransport` (file list and statistics) and `snapshotTransport` (progress). No file selection is inferred from a list. A discovery request before any action or an unscoped diagnostic request cannot update an action.

1. Share a pure projection behind `ViewerRequests`. Use the source and file index actually read and, for progress, the file of the active output. Capture viewer identity before deferred work, recheck it after awaits and keep the existing refusal paths. A missing or malformed scope cannot make evidence available. Preserve partial measurements even when an endpoint is unavailable.
2. In `routes/api/sources/files/get.js` bracket the actual file snapshot with same-clock marks and set the enclosing request and response marks. File metadata alone leaves source readiness unknown. In `routes/api/sources/stats/get.js` cover both pending branches and the worker answer. Keep unknown captures unknown. In `routes/api/transcode-sessions/progress/get.js` include the projection before serialization and byte accounting. Preserve the existing snapshot, delay-statement and input-capture origins, including retained answers. A pending, failed or unsupported necessary dependency invalidates its contribution.
3. Log changes of phase or availability with scope and reason. Preserve the independent joint-service log and existing refusal semantics. No scenario blocks an answer. HTTP bodies are outside `contract/asyncapi.json` per its description.

## Risks / Trade-offs

A request revision orders answers only. It cannot certify a newer measurement or renew a deadline. Use the existing capture identity and timing for that. A stale proxy or viewer can reuse generation numbers, so the page also checks local attempt and transport ownership. Install this proxy through the add-on before the page consumes the new response. On reversal restore the page first.
