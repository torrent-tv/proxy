# Browser–proxy playback contract

This document records the HTTP contract used by the browser playback code and
implemented by this proxy. The same paths and payloads pass through either the
direct HTTP transport or the WebRTC data channel. It is a description of the
current code. Source registration declares the map playback contract; the page
requires that declaration before using event-driven preparation.

## Source and file discovery

| Request | Required input | Successful answer |
|---|---|---|
| `POST /api/sources` | `{ sourceType, source, consumerId }`; older pages may omit `consumerId` | `{ sourceKey, playbackMapVersion: 1 }` identifies the source and declares source viewer reports and event-driven preparation. The page reports an update requirement if the declaration is missing. Of a magnet `source` only the parameters `xt`, `dn`, `tr`, `ws`, `xs`, `as` and `x.pe` are read; any other is left out and does not refuse it. A source that cannot be read, or a `.torrent` whose lengths and piece hashes disagree, answers `500` with the reason in `message` and is not registered. When the free memory does not hold the request body, or the lists of the files a `.torrent` has, the answer is `409` with `outcome: "no-capacity"`, `reason: "memory"`, `figures: null`, and nothing is registered. |
| `GET /api/sources/:sourceKey/files?consumerId=ID&generation=N&linkMbps=M&linkSampleAgeMs=MS` | Registered `sourceKey`; viewer/action identity and separately measured client link and age | Waits for metadata, terminal failure or cancellation without an elapsed deadline. Success returns `{ name, infoHash, files, items, shape }`. Eligible videos carry a scoped `frameForecast` when the request names an action (see below); none carries a numeric first-frame estimate. `items` omits samples and release-group promos, names each video by its index and carries filename-derived `episode` metadata; what belongs to a video is in its playback plan. The visible indices are recorded for the viewer. |
| `GET /api/sources/:sourceKey/stats?fileIndex=N&consumer=ID&generation=N&fileName=NAME&fileLength=BYTES&linkMbps=M&linkSampleAgeMs=MS` | Registered source; viewer/action identity, selected file facts when locally known and separately measured client link and age | Current peer, transfer, header and file progress readings, plus proxy-clock request, worker-read and response timing marks. A reading may not contain every measurement; absent or `null` measurements are unknown. A scoped answer carries `frameForecast`, including when the source or worker statistics are pending; no numeric first-frame estimate is attached. |
| `POST /api/sources/:sourceKey/warm` | Registered source | Compatibility acknowledgement `{ started, swarm, edges: false, fill: false }`. This does not create a download order; present viewers determine preparation. |
| `POST /api/sources/:sourceKey/files/:fileIndex/viewer` | `{ consumerId, positionSeconds, generation, playing, waiting }` and optional seek, buffer and visibility readings | `{ received: true }` records direct playback. An obsolete selection returns `409`, `code: REQUEST_OBSOLETE`, `canRetry: false`. Older generations cannot restore a previous position. |
| `GET /api/sources/:sourceKey/files/:fileIndex/container-metadata` | Registered source; file index | `200` with what the file states about the work: `{ title, otherTitles, segmentTitle, seriesTitle, season, episode, episodeId, episodeTitle, year, itemYear, genres, description, externalIds, trackTitles, chapterTitles, cover, outsideEdges }` (`services/media/container/work-tags.js`). `202 { status: "pending" }` while the first or last piece of the file has not arrived; `404` where the format states nothing this proxy reads. Read only from the edges of the file, which opening it fetches anyway, and from bytes already held; `outsideEdges` says something lay elsewhere and was left out. |
| `GET /api/sources/:sourceKey/files/:fileIndex/cover` | Registered source; file index | `200` with the cover image the file carries (Matroska attachment `cover.*`, MP4 `covr` or QuickTime artwork), typed by its bytes, at most 4 MiB. `202` while it has not arrived; `404` where there is none. Nothing keeps it but the file; the page shows it through a `blob:` address. |
| `GET /api/link-probe?bytes=N` | Positive byte count | A no-store binary body of zero bytes, capped at 2 MiB. The browser measures completed transfer time; an unavailable route leaves link speed unknown. |

### First-frame reference across file, source and active replies

The file-list, statistics and progress GETs accept `frameAction=frame-N`,
`frameRevision=N` and `frameRequest=N` alongside their existing consumer and
`generation` parameters. Each `N` is a non-negative, decimal safe integer.
The page names the original action, its attempt and request order before
dispatch. The proxy uses its held viewer, the selection and generation held
when the request entered and the actual file read (for progress, the active
output's source file). It checks that viewer and selection again after deferred
work. A file-list response never selects a video on the viewer's behalf.
Malformed or unscoped requests and responses that lost their original viewer
cannot supply a frame reference.

Each eligible video in `files[]`, and the top level of statistics and progress,
carry this shape for a scoped response:

```js
{ endpoint: "first-advancing-audio-ready-frame",
  action: { id, revision }, requestRevision, sourceKey, fileIndex, generation,
  phase: "file" | "source" | "active", state: "unknown" | "available",
  reason, pointMs: null }
```

`available` means that the active proxy gate has a ready verdict or a finite
stated delay with known subtitle readiness/finish. It does not mean that the
browser's first frame is available. `unknown` names the missing proxy fact,
including a pending source, a worker capture without evidence, an unselected
file, an unavailable or pending forecast, or a failed output. Progress reads
its current picture and selected separate soundtrack after deferred work;
a terminal failure states `output-failed`, the output's error and no warmup.
Both early
phases retain their measured component facts but do not price the remaining
opening or the active gate. `pointMs` is always null here; the browser is the
one owner of the full endpoint. The independent joint fragment completion
support stays in the log. Neither the scope nor the request order measures
elapsed time or changes readiness, and a duplicate cannot start a new
countdown. The page rejects older or superseded answers.

`sourceSnapshotTransport` brackets the actual file-list capture with start and
completion marks on the proxy clock. For statistics its snapshot epoch and
interval belong to the worker's original `sourceCapture`; the two pending
branches keep missing capture marks null, not the request or send time.
Each envelope states the proxy clock epoch and request-received and
response-prepared marks. For progress `snapshotTransport` remains separate
from the reference, with the original snapshot and delay-statement origins;
a kept delay is restated without inventing a new capture. The response's byte
count includes the reference.

The file list waits for metadata instead of returning an elapsed-time pending
answer. Legacy plan responses can still carry `pending: true`, which means
unknown facts rather than no video. File-list answers use proxy file indices;
the browser keeps those indices when opening a file.

## File chapters

`GET /api/sources/:sourceKey/chapters?fileIndex=N` returns an immediate,
no-store snapshot. It is independent of playback preparation. Discovery never
starts a torrent and reads only available file bytes. A missing endpoint on an
older proxy means unsupported chapter metadata, not an absence of chapters.

1. `version: 1`, `sourceKey`, `fileIndex`, `generation` and `revision` identify
   the contract, exact selected file, cache lifetime and snapshot. Revisions
   increase within a generation; recreation or another proxy has a new generation.
2. `state` is `pending`, `available`, `absent`, `unsupported` or `error`.
   `complete: false` means further data can change the answer. `missingRange`
   contains an inclusive byte range when reading needs data. A partial available
   MP4 representation can include `pending` for another representation.
3. `editions` retains file declarations, including ordered Matroska editions.
   `selectedEditionId` follows the file's default edition. Ordered editions are
   reported with reason `ordered-edition-playback`; they are not flattened into
   the physical file timeline and are not replaced silently with another edition.
4. `sections` contains visible, enabled chapter navigation entries, preserving
   stable identifiers, parent identifiers, names and language declarations.
   `startSeconds` and `endSeconds` use the source presentation timeline; MP4
   chapter samples are mapped through the track edit list. Matroska nanoseconds
   and unsigned UIDs are additionally preserved as decimal strings.
5. `endSeconds: null` means the file declares no end. `displayEndSeconds` may
   use the next sibling's start or known duration for navigation;
   `endSource` distinguishes `declared`, `navigation` and `unknown` boundaries.
6. `type` is `chapter`, `opening`, `ending`, `credits` or `post-credits`.
   A recognized title has `classification: "title-hint"` and
   `confidence: "unconfirmed"`; its purpose is inferred from the name alone.
   Other titles remain `unclassified` with `confidence: "declared"`, which
   states only that the file declares a chapter. Every entry has `evidence: "file-chapter"` and
   `automaticSkipAllowed: false`. `tailContent: "unknown"` never proves the
   absence of a later scene. These results cannot authorize automatic skipping.
7. A version 1 endpoint answer has `capability: "supported"`, including an
   unsupported container result. An old proxy without this route yields a
   local browser state of unsupported with `capability: "unsupported"`. A
   known source that returns `404` uses `code: "SOURCE_NOT_FOUND"` and remains
   an error, not a capability result.

WebRTC sends `{ type: "chapters-changed", sourceKey, fileIndex, revision }`
to channels that requested that selected file. The browser obtains a fresh
snapshot, ignores older revisions and discards responses after selection changes.
The browser starts this optional request after the selected video first plays,
so chapter discovery does not delay initial playback preparation.

Chapter reading uses the common media request queue and shared memory budget.
Required metadata ranges enter the common download map at priority 1 without
urgent playback demand. When Matroska does not declare a chapter location and
traversal reaches unavailable headers after media, those headers are passive:
reading retries on availability changes but does not download Clusters to search
for chapters. This remains pending rather than claiming absence. Retained
snapshots are UTF-8 buffers admitted under the shared metadata budget and released
when the source or expired request is forgotten.

Supported representations are Matroska simple chapters, QuickTime `tref/chap`
text chapter tracks (`text` and `tx3g`, internal data references, supported
sample tables and unit-rate edit lists), and the `udta/chpl` extension. The
QuickTime reference takes precedence when both MP4 representations are present;
`representationsDisagree` preserves a difference rather than merging timelines.
External chapter data and other text formats or edit rates return an explicit
unsupported reason. Legacy QuickTime text follows its Macintosh language
encoding; supported Roman languages and Russian are decoded directly, while
other legacy encodings return `chapter-text-encoding:<code>`. `tx3g` uses Unicode.
Unsupported data references and unavailable bytes remain separate states.
Chapter tracks declared in `mvex/trex` return `chapter-fragmented-track`:
the initial sample tables cannot establish the contents of later movie fragments.
Fragmented video with an ordinary chapter track is supported.
Per-read bounds are 4096 chapter entries, depth 64,
8192 bytes per title, 8 MiB of metadata reads and 100000 structure operations.

Format semantics follow [RFC 9559](https://www.rfc-editor.org/rfc/rfc9559.html),
the [Matroska chapter specification](https://www.matroska.org/technical/chapters.html)
and Apple's [QuickTime chapter lists](https://developer.apple.com/documentation/quicktime-file-format/chapter_lists).
`chpl` is an extension, not an ISO chapter structure; its timestamp unit is
one ten-millionth of a second.

## Playback plan and transcode session

`POST /api/playback-plan` takes `{ sourceKey, fileIndex, userAgent, consumerId,
positionSeconds, wantsToPlay, waitForReady }`. With `waitForReady: true`, it
subscribes before checking and waits for facts, a terminal refusal or caller
cancellation; it has no production deadline. Its answer
contains `mode`, `directUrl`, codec and container names, duration and source
dimensions, track inventories, paired sidecar files, `offeredHeights`,
`audioTracksPending`, and `pending`. The browser uses the codec fields to make
the direct-versus-transcode decision itself; `mode` is advisory.

When `audioTracksPending` is `true`, one or more sidecar headers were still
unavailable. The browser may call `POST /api/playback-plan/audio-tracks` with
`{ sourceKey, fileIndex }`; the answer contains the current `audioTracks` and
`pending`. A resolved header updates metadata on the already-published first
track for that sidecar. It never changes track indices or the number of HLS
renditions in the active plan.

Each `audioTracks` entry may carry `bitrateKbps`, the average rate the file
states for the track, and `peakKbps`, the most the track's codec configuration
allows it to carry (AAC-LC with 1024-sample frames, and AC-3; any other
configuration has none). Both may be `null`. The browser does not need them;
the proxy uses them to decide how the track is produced. A late header keeps a
known value and withdraws `peakKbps` only when it contradicts the configuration
it was computed from.

`sidecarSubtitles` lists subtitle files the proxy paired with this video. Each
entry carries the torrent `fileIndex` and the proxy's filename-derived language
and release metadata. `naming.team` is a distinct bracketed team name when the
path establishes one; `naming.title` is the remaining track title. The legacy
`naming.releaser` keeps its existing value for subtitle identity. Older proxies
may omit `team` and `title`; the browser treats both as unknown. The browser
uses these entries to fetch subtitle files and to identify a remembered choice.
`sidecarImages` is returned beside it but
is not needed for playback. Older proxies and plans made with transcoding
disabled may omit these fields; the browser treats a missing or non-array list
as empty.

The browser maps a missing `mode` to `direct`, uses its registered `/stream`
URL when `directUrl` is absent, maps missing codec/container names to empty
strings, maps missing duration or dimensions to `0`, and maps missing audio or
subtitle track arrays to `[]`. It maps missing or non-object `offeredHeights` to
`null`; for an object value, missing or invalid `copy` and `transcode` lists
become empty arrays. `null` means no offer was supplied, while empty lists
explicitly offer no heights for their respective playback branch. Only
`pending: true` asks the browser to poll again.

`POST /api/transcode-sessions` requires `sourceKey`, `fileIndex`, `consumerId`
and `generation`, the page's current generation of the viewing: a JSON number
that is a safe integer of 0 or more. A start without a valid `generation` is
answered `400` with `generation must be a whole number of 0 or more.` before
any output is opened and places no viewer. The viewer a start admits to an
output, placed there or already on it, is held in that generation, never
lowered by it, and no seek answer is recorded for it. The browser also sends the requested audio/video transcode flags,
the visible picture size, whether audio is requested as separate renditions,
the start position, selected audio track, and segment format when known. The
answer contains `sessionId`, `playlistPath`, `offeredHeights`, declared `tracks`,
`soundtrack`, and `lookaheadSeconds`. `masterPath` and `variantHeight` are
present only when the session has quality variants.

`transcodeAudio` states whether the browser can play the selected track as it
is. The proxy decides the actual mode: it copies a track the browser plays
when the track has a `peakKbps` or a `bitrateKbps`, and otherwise re-encodes it
to stereo AAC at 128 kbit/s, including a track the browser could play.
`soundtrack` is `{ trackIndex, transcode }`, the track this viewer is sent and
whether it is re-encoded. Older proxies omit it.

The browser interprets `409` with `outcome: "output-unavailable"` as a refusal
for this viewer's link and `outcome: "no-capacity"` as a proxy capacity
refusal. Other non-success statuses remain errors; an error body only adds
display detail and is not required for status handling. For
`output-unavailable`, `figures.verdict` is `"no safe bound"` when a part of the
load has no figure; `figures.videoClass` and `figures.audioClass` are
`"unknown"` for that part, and `figures.soundtracks` is the number of
soundtracks the viewer can choose from.

## Separate WebRTC control connection

The media SDP answer advertises `separateControl: 2`. A page that sees this
creates a second `RTCPeerConnection` to the same proxy, carrying only the reliable,
ordered `proxy-control` data channel. Its offers, answers and ICE candidates carry
an opaque `connectionId`, unique for each control connection attempt. Signals
without that field retain their existing media meaning. Control uses its own
browser signalling socket through the existing route and proxy tunnel, so its
next connection can be established even after the media signalling socket has
closed during a server release. Established data channels survive signalling
loss. Version `true` was the earlier capability restricted to the media socket;
pages requiring independent signalling treat that value as legacy.

The proxy addresses transport counters by the media signalling session id or, for
control, `<sessionId>/<connectionId>`. Only one control generation per signalling
session is retained. A replacement closes its predecessor; late candidates and
close events from that predecessor cannot affect the replacement or media peer.

Media paths (`/transcode/`, `/stream`, `/media`), speed samples (`/api/link-probe`,
`/api/delivery-sink`), complete subtitle files (`GET /api/subtitles`), embedded
covers and chunked large request bodies use the media association. Small API
requests, including subtitle selection, and their complete responses use control.
The page identifies the same viewer on both associations, using the existing
many-connections-to-one-viewer presence relation. Closing either association alone
does not release a viewer still present on the other. Probes, counters and silence
decisions are separate for each association.

The [delivery probe report specification](../openspec/specs/delivery-probe-report/spec.md)
defines which browser measurements the proxy accepts from a `link.report`.

Once the last connection carrying a viewer closes, their presence ends before
output disposal waits for child processes. Late reports, seeks, media requests
and completed preparations cannot register that viewer again. Reports and seeks
for an absent viewer return `404`; arrival or an explicit source/output opening can
establish a new viewing. An opening already in progress cannot attach to a
different viewing created by a reconnect under the same viewer identifier.

Initial connection preparation waits for both required channels. Established
control loss rejects only requests sent on that channel and starts independent
control connection preparation. Sent actions are never replayed automatically.
Old proxies that omit the capability keep control on the media peer; old pages
continue to work without sending `connectionId`.

## Session control and media files

| Request | Meaning |
|---|---|
| `POST /api/transcode-sessions/:id/seek` | `{ positionSeconds, consumerId, generation }` reports the viewer's seek. A successful answer is `204`; the proxy handles the seek server side. |
| `GET /api/transcode-sessions/:id/progress?consumer=:id&generation=:n` | Reads current session progress and also keeps the viewer's session alive. Scoped answers carry `frameForecast` (see First-frame reference above). The stated generation binds an in-flight forecast to the seek that requested it; a superseded request receives `409`, and the browser discards a reply if a seek happens while it is in transit. `playbackReadiness` is the proxy's versioned forecast used to release the startup wait; missing or unsupported versions do not authorize playback. Its `inputCaptures` record source, link, encoder and browser-buffer owners, intervals, epochs, actions, generations, revisions and validity. Encoder capture may also carry `provenance: "projected"` and `projectionSource: "stored-encode-prediction"` or `"current-cost-projection"`; such a value may seed the numeric forecast rate, but has `validity: "unknown"`, null capture marks and reason `projected-encoder-speed-has-no-capture`. `inputCaptureAgesMs` contains only age bounds reconciled through the same request or the owner's same-clock timestamps; a projected encoder value has no age. An unreadable or failed answer does not imply that playback has ended. The proxy keeps one forecast run per viewer and output, and `playbackReadiness` is one of four answers: the forecast of a fresh run; the last run's `ready: false` result with the wait that remains and `stored: { ageMs }` (how long ago that run began), while the facts that result took as given are the request's own and the wait it stated has not passed; `reason: "forecast-running"` while that viewer's run for the same action is still computing; and `reason: "viewer-not-waiting"` while the viewer plays or has paused (per the phase rule below). The last two carry `ready: false`, `delaySeconds: null` and the `subtitles` term only, no `inputCaptures` and no snapshot marks; only a fresh run's answer can be `ready: true`, so none of the other three releases the wait. When the forecast finds that the stock the start must hold is larger than the room the proxy has for it, the request is not answered with a forecast: the answer is `409` `{ error, outcome: "no-capacity", reason, figures: null }` (the refusal of the opening of an output, `no-capacity`), with no `playbackReadiness`; `reason` says only that the film downloads slower than it plays. Every wait of a viewer the proxy holds and has a link reading for receives it (the start, the seek hold, the stall wait of a viewer that was playing and reports `waiting`), and it is given again on every request that meets the same finding, none being kept. A request that names no viewer, or one the proxy does not hold, has no link reading of a viewer: its forecast ends at `link-rate-unavailable` before the stock, so it is answered `200` with that reason and is not refused. A viewer that is not waiting is never refused (it gets `viewer-not-waiting`). The proxy does not release the viewer at the refusal: its output, its reserve of the room and its run state stay until the page releases the session or closes the connection, so a page that finds no other proxy goes on asking here. No answer or message of the proxy carries a figure of its room. |
| `POST /api/transcode-sessions/:id/net-report` | `{ consumerId, bufferedAheadSec, ... }` reports the viewer's buffer and optional state/link measurements. `consumerId` and non-negative `bufferedAheadSec` are required. `linkMbps` is the smoothed estimate used by the quality budget; `linkSampleMbps` is the newest raw delivery measurement, with `linkSampleStartedAtBrowser`, `linkSampleCompletedAtBrowser`, `linkSampleClockEpoch`, `linkSampleRevision`, and, when available, its producing action and generation. `captureClockEpoch`, `captureEpoch`, `captureEpochStartedAtBrowser`, `captureRevision`, `captureStartedAtBrowser` and `captureCompletedAtBrowser` identify the owner clock, report revision and buffer capture interval; `generation` and the request path identify the report's action. A missing or invalid capture is unknown, not fresh at receipt. A newer invalid sample clears the prior forecast sample, while duplicate or reordered reports cannot replace a newer capture. `requestDemand` is the page's own record of the requests it has released: `{ available: true, epoch, snapshotAt, forwardLimitSeconds, streams: { video, audio }, open, closed, cut: { open, closed } }`, or `{ available: false, reason: "http-transport" | "no-player" }`. `epoch` equals the report's `captureEpoch` (the page sends its `appendEpoch` as both; any other value drops the field); `streams` holds each hls.js stream's `state`, `sn` and `releasedAgeMs` (the state names the proxy keeps are `IDLE`, `FRAG_LOADING`, `PARSING`, `PARSED`, `WAITING_LEVEL`, `WAITING_INIT_PTS`, `WAITING_TRACK`, `STOPPED`, `ERROR` and `ENDED`; any other state name is `OTHER`), and `stoppedFor: "seek-restatement"` on a `STOPPED` stream the page stopped for a seek, from its `stopLoad()` to its `startLoad()` after the `/seek` answer (any other value, or the field on another state, makes the `requestDemand` malformed and it is dropped); the forecast releases such a stream at the time the proxy answered the `/seek` of the viewer's current generation; `open` and `closed` hold at most 64 requests each, a request being `{ id, path, method, link, attempt, releasedAgeMs, receivedBytes }` (`closed` adds `closedAgeMs` and `outcome`: `completed`, `cancelled`, `failed` or `replaced`), its `id` being `<method> <path> #<attempt>` and its `path` at most 200 characters of visible ASCII, without `consumer`. `cut` says what the page left out for want of room: `open` and `closed` count the entries dropped from each list (a field `identity`, which an earlier page also stated, is ignored). A report over a cap, with a wrong type, with a mismatching id or without `cut` (the earlier `truncated` flag alone is not accepted) is dropped. One with `cut.open` above 0, a repeated id or two open media, init or playlist requests of one method and path is kept but makes the forecast unavailable (`request-demand-invalid`); a cut of `closed` is trimmed history and does not, and two open requests of one method and path of a control or probe route are two requests. The forecast does not read the page's own requests of any other kind (its log posts): it reads the report without them and with only the closed requests an open request is sized from, so a repeated id confined to those entries does not make it unavailable; the page still reports every request. It is kept and cleared with the buffered ranges: a newer valid capture replaces it, a stale one leaves it. Missing `playing` becomes `false`; missing `waiting` is derived from the playback and buffer state. The phase rule: a viewer is in the waiting phase while its last report states `waiting`, and also before it has reported in the viewing (a request that states a generation no report of the viewer has stated) and between a seek and the first report of the new viewing. While the viewer is not waiting, a progress request is answered `viewer-not-waiting`: the proxy computes no forecast and reads no statistics for it, and answers the cheap fields of the progress (`outputMbps` is `null`). Missing `positionSeconds` leaves the position unchanged, missing `qualityMode` leaves the prior mode, `onScreen` defaults to `true`, and `inPictureInPicture` defaults to `false`. Success is `204`. |
| `POST /api/transcode-sessions/:id/fragment-far` | Diagnostic fragment and buffer positions; does not change encoding. Best effort, success `204`. |
| `POST /api/transcode-sessions/:id/release` | `{ consumerId, reason }` releases this viewer's session assignment. |
| `GET /transcode/:id/:fileName` | HLS playlist, init, or media segment. A file that is still being produced is held, with no deadline, and never answered `202`: the answer is the file, `409` `request-obsolete` once nobody waits for it any more (a seek has left it behind), `500` when its production failed, or `404` for an output that is gone. |
| `GET /transcode/:id/v/:height/warm` and `/transcode/:id/a/:track/warm` | Prepare the requested video height or audio track at a position. The request is held until the segment at that position can be served, with no deadline: `204` means ready, `500` that it could not be prepared or made, `404` that the session has no such height or track or that the output is no longer wanted. A quality step the viewer's link does not suit is refused at once. Audio warm-up takes an optional `transcode=0\|1`: whether the browser cannot play THAT track's codec as it is. The proxy decides the track's mode by the rule used when a file is opened; without the parameter it assumes the browser needs what it needed for its current track. |
| `GET /stream?sourceKey=…&fileIndex=N` | Direct file bytes with HTTP range support. |

### Viewing advice and session end

The proxy tells the page two things on the control data channel, in addition to the progress answer, which still carries the advice and still answers `404` for a session that has gone, so a page that keeps asking is served as before. Both are JSON messages from the proxy, sent to the channel the viewer named itself on, and neither answers a request:

| Message | Meaning |
|---|---|
| `{ type: "viewing-advice", sessionId, requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict }` | The quality the proxy asks this viewer for, whether it is urgent, the cushion it asks the page to keep and the verdict on the viewer's link, for the session the page addressed (`sessionId`). The values are those the progress answer carries under the same names. `requestedHeight` is `0` when the proxy asks for nothing (no ask, an ask let go, or the manual mode). Sent after each judgement of the viewer's report when, and only when, one of the four values differs from the last sent to that viewer for that session, and once when the viewer is named on a connection, which repeats the standing values for a page that has reconnected. |
| `{ type: "session-gone", sessionId }` | The proxy has disposed this session while the viewer was on it. Sent to each viewer on the session before the proxy drops it, so the page learns it without a request that fails. |

A viewer with no open channel is sent nothing: the advice is repeated when it is next named, and a request to a session that has gone is still answered `404`. The progress answer still carries the four advice fields while the page asks.

### First-frame forecast status

The proxy does not currently return a numeric estimate for time to the first
advancing audio-ready frame. File, statistics and progress responses carry no
`waitEstimate`; the forecast carries no wait estimate. Completed waits and their
stage measurements remain evaluation data only and do not produce a forecast.

`playbackReadiness.delaySeconds` is a different quantity: the current
mathematical continuity calculation's minimum delay before the proxy's measured
service trajectory can sustain playback through the remaining film. It remains
an input to the playback-start gate. It is not the time until the first frame
and must not be displayed as such. On the pre-correction 2026-10-28 Below
S01E01 run, the partial calculation briefly produced 42,053 s, then 1.75 s.
Those values are from that run only. On the later run with proxy 2.107.47,
add-on 0.100.47 and server 0.66.25, the numeric ETA stayed absent and the
first advancing audio-ready frame occurred 18.2228 s after the action. This
single playback confirms the first-frame observation, not model accuracy. The
first-frame ETA stays unavailable until the model includes its actual browser,
subtitle, control, polling and presentation predecessors and a supported
operation-level service uncertainty model.

Progress answers also carry proxy-monotonic request-received, readiness-snapshot
and response-prepared times. The browser combines these with its own same-
request elapsed time to bound snapshot age at response parsing. The resulting
interval does not assume equal upstream and downstream delays. Missing or
inconsistent clock marks leave age unknown; clocks from the browser and proxy
are never directly subtracted.

Source-stat responses bracket the worker read with proxy-monotonic timestamps.
The browser combines that interval with its own request start and response
parse completion to bound the age of the returned source snapshot. The lower
bound assumes the worker sampled at the end of its read; the upper bound
assumes it sampled at the start. The `A5.source-snapshot-age` wait event records
the interval. Pending responses have no source snapshot and no age interval.
These marks describe measurement age; they are not ETA adjustments.

Recent HLS fragment and append samples carry the playlist fragment sequence
and optional part index. These generated playlists use
`#EXT-X-MEDIA-SEQUENCE:0`, so a complete fragment with no part index maps to
the output segment with the same index. The proxy retains that mapping in the
first-required-stage diagnostic as observed work, which is evidence and not an
ETA. The start forecast also uses these samples: it measures the page's
processing rate, one rate for both tracks, as the time during which the page
parsed a buffered fragment after its load ended or executed one of its appends
(`executeMs`, the append's own execution without its queue or block wait;
`null` or absent from a page that does not measure it), counted once where
those spans overlap, over the bytes of the fragments of both tracks, and
charges each fragment still to come its bytes times that rate. It does not use
the completed span of one fragment as that fragment's future service duration.

The progress response may include `playbackReadiness`:

| Field | Meaning |
|---|---|
| `version` | Forecast contract version. The browser releases its startup wait only for version `1` with `ready: true`. |
| `ready` | The measured service model meets the remaining presentation deadlines and real client tracks cover the current position. Browser capacity is not an admission condition. |
| `delaySeconds` | When `ready` is false, the predicted minimum delay to a safe start, counted from `snapshotTransport.delayStatedAtProxyMs`; `null` means the current measurements do not support a finite forecast. It is the later of the media's delay and the finish of a pending chosen subtitle. While `subtitles.unknown` names a fact, it is the media's own delay (`null` when the media are ready), and the time of the start is not known. |
| `measuredAt`, `predictedStartAt` | Proxy-clock observation and conditional start time, in milliseconds. `predictedStartAt` is the media's own start, or, when the finish of a pending chosen subtitle is later, the wall-clock moment `delaySeconds` counts from plus that finish; it is absent or `null` while no finite delay is known or `subtitles.unknown` names a fact. The UI counts down using its own elapsed clock, without comparing clocks across machines. |
| `operations` | Required video/audio output paths, their source/output codecs, current speed and processed position. `sourceFileIndexes` names the torrent files whose urgent source-byte demand contributes to each operation. |
| `preparedUntilSeconds` | Continuous proxy media predicted to be available at the media's own forecast start; a later chosen subtitle does not move it. |
| `bufferedSeconds` | Client buffer reported to the proxy. |
| `reserveSeconds` | Maximum interruption reserve across the required video and selected audio outputs, derived from each output's measured supply waits and next segment duration. |
| `neededSeconds` | Reserve shortfall at the current client buffer. |
| `reason` | Machine-readable result of the forecast. `forecast-running` and `viewer-not-waiting` are the two answers that carry no forecast. A start whose stock does not fit the room has no `reason`: it is refused (the progress row above). |
| `stored` | Present only on an answer given from the last run's result: `{ ageMs }`, how long ago that run began. `delaySeconds` is then the wait that remains of the one it stated. |
| `unavailableSource` | Optional diagnostic for unavailable source service or input ranges. Missing-range reports identify `sourceId`, `trackId`, `segmentIndex` and `phase` (`near` or `tail`); a tail track with no source identity at all is named by `trackId`, `segmentIndex` and `phase: "tail"`, without `sourceId`; these facts explain the unavailable forecast and do not authorize playback. |
| `preparedSegments` | Number of already-produced output segments available across required tracks. |
| `bufferedAtStartSeconds` | `null` in every answer: the forecast does not work it out. |
| `subtitles` | The subtitle this viewer chose for the file, or `null` when none is chosen: `{ fileIndex, trackIndex, ready: true }` once it is read or refused, `{ fileIndex, trackIndex, ready: false, finishSeconds, unknown }` until then. Always present, so the browser can tell a proxy that weighed the choice from one that predates it. The pending form is described below. |

The forecast considers the video output and the selected audio output when audio
is delivered separately. A mixed output can depend on more than one source
file. Repeated source files are counted once; distinct files keep separate
remaining-work estimates and share the measured download rate of their torrent.
The browser reports buffer state and delivery measurements, but does not
calculate or override readiness.

The subtitle the viewer chose (`POST /api/subtitles`) is the last input the
forecast waits for: two segments of that track from the viewer's position, or up
to one segment past the end of the piece the viewer is in when that is later,
read at the picture's urgency. The wait ends with its cues or with the proxy's refusal
to read the track, at any of the reads before them (track table, media info,
packet index, cues). The browser does not decide readiness for subtitles; it
only does not release the startup wait, or a seek's, on a forecast asked for
before the viewer's current choice of an embedded track reached the proxy
(torrent-tv/meta#8, torrent-tv/meta#261).

While that read is pending the answer is never `ready`, and exactly one of
`subtitles.finishSeconds` and `subtitles.unknown` is `null`
(torrent-tv/meta#261). `finishSeconds` counts from the same moment as
`delaySeconds`: the latest forecast arrival of the bytes of the cue packets not
yet decoded, plus those packets at the rate of the last measured read of the
same track. It is 0 when no packet remains, which is a read about to end and
not a ready subtitle. `unknown` is the first missing fact, in this order:

| `unknown` | Fact |
|---|---|
| `subtitle-read-not-started` | The proxy has no current read for this choice at this position |
| `subtitle-tracks-pending`, `subtitle-media-info-pending`, `subtitle-packets-pending` | That read has not ended, so which packets the cues need is not known |
| `subtitle-arrival-not-read` | The answer carries no forecast (`forecast-running`, `viewer-not-waiting`), so no source statistics were read |
| `subtitle-source-measurement-unavailable` | No valid statistics of the file |
| `subtitle-source-not-delivering` | Bytes are missing and no peer delivers |
| `subtitle-source-arrival-unknown` | A missing piece has no forecast arrival |
| `subtitle-cue-service-unmeasured` | Packets remain and no read of this track was measured |

The reason is `subtitles-pending` when the media are ready, or when
`finishSeconds` is known and later than the media's finite delay; otherwise
`delaySeconds` and `reason` are the media's.

`snapshotTransport.delayStatedAtProxyMs` is the proxy's `performance.now()` at
the moment `delaySeconds` and `finishSeconds` count from: the start of the
calculation in a fresh answer (before the source statistics are awaited, so
before `snapshotAtProxyMs`), the moment of serving in an answer with `stored`,
and `null` in an answer without a forecast.

Service work is priced from measurements that are carried on unchanged: no
relaxation, smoothing or trend. A measured zero remains zero until a new
measurement arrives.
The reported loader limit is bounded below by the browser buffer already held.
During startup waiting the browser refreshes stale link samples through the
existing link probe and reports their age to avoid clock-offset errors. The start
forecast reads such a sample only until the viewer's first media transfer is known;
from then on it prices the link by the media transfers
([`playback-start-forecast.md`](playback-start-forecast.md)). The samples still
feed the link figure of the quality offer.

## Subtitles

`GET /api/subtitles` requires `sourceKey` and `fileIndex`. Without `trackIndex`
it reads a paired sidecar file. With `trackIndex`, it reads cues from an
embedded text track and may take `consumerId` to subscribe that viewer to
subsequent cue pushes. `since` asks for cues after a previously received
cursor.

`200` returns WebVTT. Embedded cue answers may include
`X-Subtitle-Cursor`, `X-Subtitle-Covered-Clusters`, and
`X-Subtitle-Indexed-Clusters`; language detection may include
`X-Subtitle-Language` and `X-Subtitle-Language-Name`. While an embedded track
is being extracted, the response is `202` with `{ pending: true }`; the browser
waits and repeats the request. A missing cursor or language header means that
the browser has no value to preserve or display yet. A failed sidecar or
embedded-track request skips that track without failing video playback.

Subtitle cue pushes are delivered through the established proxy connection,
not by a separate browser polling route. After reconnect, the browser repeats
the embedded-track request with `since` to restore the subscription and receive
missed cues.

#### Observation-only actual action correlation

For opt-in wait tracing the page includes `x-ttv-actual-context` alongside the
existing diagnostic request headers. The shared contract validates the bounded
JSON context: page incarnation, current action (provisional input until bound),
frame revision, consumer, generation and request. The acting consumer and
source ownership are checked at the viewer boundary. A rejected diagnostic
context does not reject or change the playback request. The version 2 event
dictionary, bounds and loss semantics are in [logs.md](logs.md#actual-first-frame-action-evidence-wait-trace-version-2).
