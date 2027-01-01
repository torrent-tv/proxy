# Browser–proxy playback contract

This document records the HTTP contract used by the browser playback code and
implemented by this proxy. The same paths and payloads pass through either the
direct HTTP transport or the WebRTC data channel. It is a description of the
current code. Source registration declares the map playback contract; the page
requires that declaration before using event-driven preparation.

## Requests over the data channel

The proxy makes a new HTTP request to its local server from each relayed one. It
does not pass on a header about a connection or about how a body is framed and
sent: `Connection` and every name it lists, `Proxy-Connection`, `Keep-Alive`,
`TE`, `Transfer-Encoding`, `Upgrade`, `Content-Length`, `Trailer` and `Expect`,
in any letter case. The proxy states the length of the body itself. `Host` and
`x-ttv-forwarded-request-id` have the proxy's value only. This rule leaves out
no other header of the request.

## Error answers

Every answer of 400 or more is `application/problem+json` (RFC 9457), written and read by `contract/problem.js`:
`type`, `title`, `status`, `detail` when there is one, then the further members. `status` is that of the answer. This
holds for each route, for an address without one (404), for a body that is refused and for an address that cannot be
read (400) or whose parameter is too long (414). A `HEAD` gets the headers and no body. A message that is no HTTP
request is refused by Node before there is a request, in Fastify's own form.

1. A problem somebody acts on has a name, and `type` is `tag:webauth.courses,2026:<name>`: `output-unavailable` (no
   output suits this viewer), `no-capacity` (this proxy cannot take this now; another may), `assignment-lost` (an
   address that was given cannot be given again). Any other is `about:blank`.
2. `detail` says what happened, in words for a person; nothing is decided by it.
3. `canRetry` says whether the same request may be repeated, where the proxy knows.
4. `reason` and `figures` belong to the refusals that state them; `ok`, `reason` and `version` to the health answers.
5. `detail`, and the `reason` of a store, hold words only that the proxy stated itself. The message of any other error,
   of a library, the file system, the torrent client or a program the proxy runs, is in its log, and the answer says a
   fixed sentence in its place: metadata that could not be loaded is `502` `Could not load torrent metadata.`, followed
   by the reason only for metadata that disagrees with its piece hashes; an encoder that failed is
   `ffmpeg failed for this transcode session.`; a file ffprobe cannot read is `ffprobe could not read the file.`

## Source and file discovery

| Request | Required input | Successful answer |
|---|---|---|
| `POST /api/sources` | `{ sourceType, source, consumerId }`; older pages may omit `consumerId` | `{ sourceKey, playbackMapVersion: 1 }` identifies the source and declares event-driven preparation. The page reports an update requirement if the declaration is missing. Of a magnet `source` only the parameters `xt`, `dn`, `tr`, `ws`, `xs`, `as` and `x.pe` are read; any other is left out and does not refuse it. A link and a `.torrent` of one content share a `sourceKey`: a `.torrent` takes the place of a link, a link does not take the place of a `.torrent`, and a file list that waits for a link's metadata is answered from the `.torrent` once its files are asked for. A source that cannot be read, or a `.torrent` whose lengths and piece hashes disagree, answers `500`, the reason in the proxy's log, and is not registered. When the free memory does not hold the request body, or, with the room left in the JavaScript heap, what a `.torrent` states, the answer is `409` `no-capacity` with `reason: "memory"` and `figures: null`, and nothing is registered. |
| `GET /api/sources/:sourceKey/files?consumerId=ID` | Registered `sourceKey`; viewer identity | Waits for metadata, terminal failure or cancellation without an elapsed deadline. Success returns `{ name, infoHash, files, items, shape }`. Eligible videos carry a scoped `frameForecast` when the request names an action (see below); none carries a numeric first-frame estimate. `items` omits samples and release-group promos, names each video by its index and carries filename-derived `episode` metadata; what belongs to a video is in its playback plan. The visible indices are recorded for the viewer. |
| `GET /api/sources/:sourceKey/stats?fileIndex=N&consumer=ID&fileName=NAME&fileLength=BYTES` | Registered source; viewer identity and selected file facts when locally known | Current peer, transfer, header and file progress readings, plus proxy-clock request, worker-read and response timing marks. A reading may not contain every measurement; absent or `null` measurements are unknown. A scoped answer carries `frameForecast`, including when the source or worker statistics are pending; no numeric first-frame estimate is attached. |
| `POST /api/sources/:sourceKey/warm` | Registered source | Compatibility acknowledgement `{ started, swarm, edges: false, fill: false }`. This does not create a download order; present viewers determine preparation. |
| `GET /api/sources/:sourceKey/files/:fileIndex/container-metadata` | Registered source; file index | `200` with what the file states about the work: `{ title, otherTitles, segmentTitle, seriesTitle, season, episode, episodeId, episodeTitle, year, itemYear, genres, description, externalIds, trackTitles, chapterTitles, cover, outsideEdges }` (`services/media/container/work-tags.js`). `202 { status: "pending" }` while the first or last piece of the file has not arrived; `404` where the format states nothing this proxy reads. Read only from the edges of the file, which opening it fetches anyway, and from bytes already held; `outsideEdges` says something lay elsewhere and was left out. |
| `GET /api/sources/:sourceKey/files/:fileIndex/cover` | Registered source; file index | `200` with the cover image the file carries (Matroska attachment `cover.*`, MP4 `covr` or QuickTime artwork), typed by its bytes, at most 4 MiB. `202` while it has not arrived; `404` where there is none. Nothing keeps it but the file; the page shows it through a `blob:` address. |
| `GET /api/link-probe?bytes=N` | Positive byte count | A no-store binary body of zero bytes, capped at 2 MiB. The browser measures completed transfer time; an unavailable route leaves link speed unknown. |

### First-frame reference across file, source and active replies

The file-list, statistics and progress GETs accept `frameAction=frame-N`,
`frameRevision=N` and `frameRequest=N` alongside their existing consumer
parameter. Each `N` is a non-negative, decimal safe integer.
The page names the original action, its attempt and request order before
dispatch. The request names no seek: the proxy uses its held viewer, the
selection and the adopted seek they had when the request entered and the actual file read (for progress, the active
output's source file). It checks that viewer, selection and seek again after deferred
work. A file-list response never selects a video on the viewer's behalf.
Malformed or unscoped requests and responses that lost their original viewer
or seek cannot supply a frame reference.

Each eligible video in `files[]`, and the top level of statistics and progress,
carry this shape for a scoped response:

```js
{ endpoint: "first-advancing-audio-ready-frame",
  action: { id, revision }, requestRevision, sourceKey, fileIndex, seekId,
  phase: "file" | "source" | "active", state: "unknown" | "available",
  reason, pointMs: null }
```

`seekId` is that seek, or null before the first one; the page drops a reference
that names another seek than its own.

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

When actual tracing accepts a scoped request, the timing object also carries
`traceClock`: `page`, `action`, `revision`, `consumer`, `seekId`, `request`,
`owner` (the native proxy trace incarnation) and `epoch` (its performance time
origin as a string). This is immutable request evidence, not a forecast input.
An absent or invalid trace context adds no metadata. A different worker
snapshot clock remains distinct from the native proxy clock.

The file list waits for metadata instead of returning an elapsed-time pending
answer. Legacy plan responses can still carry `pending: true`, which means
unknown facts rather than no video. File-list answers use proxy file indices;
the browser keeps those indices when opening a file.

## File chapters

A file's chapters are facts of one `material.sync` store of that file, written for all its viewers
(`services/viewer/MaterialStores.js`); no route or other message says them. `material` of the viewer's `viewing.sync`
store names it ("The viewer's store"). Discovery never starts a torrent and reads only available file bytes.

1. `state` is `{ state, complete, reason? }`. `state` is `pending`, `available`, `absent`, `unsupported` or `error`;
   `complete: false` means further data can change it. `reason` is at most 256 characters and absent while pending.
2. `chapters/<n>` is `{ "chapter": section }`, `n` the section's place in the list from 0. A list that changes is
   written over it, and what is left at its end becomes `{ "withdrawn": true }`. A result equal to the store writes
   nothing. A file has at most 4 096 chapters.
3. A section is `id`, `order`, `startSeconds`, `type` and `title`, with `parentId`, `endSeconds` and
   `displayEndSeconds` where the file has them. `startSeconds` and `endSeconds` use the source presentation timeline;
   MP4 chapter samples are mapped through the track edit list. `title` is the first of the file's names of the section
   that is not blank, trimmed, or empty; it has at most 8 192 bytes in UTF-8. Visible, enabled entries of the default
   edition are listed. Ordered Matroska editions are reported with reason `ordered-edition-playback` and are not
   flattened into the physical file timeline.
4. `endSeconds` absent means the file declares no end. `displayEndSeconds` may use the next sibling's start or the
   known duration for navigation.
5. `type` is `chapter`, `opening`, `ending`, `credits` or `post-credits`, inferred from the title alone. It cannot
   authorize automatic skipping.

The reading begins at the first report of a present viewer that says `playing`, so that it delays no start, and goes on
when bytes of the file arrive. A reading that is not complete is given up, with its demand, when no present viewer has
the file selected or visible; the next report that says `playing` begins it again. A reading that threw (`state`
`error`, its reason the error's message) is begun again by new bytes of the file, and by the next report that says
`playing` after a viewer has selected the file; no report alone and no question of a page begins it. A complete result stays until the
source is forgotten. A store is made at the first result; a source that is forgotten takes its stores with it, and the
next reading makes a store with another id.

Chapter reading uses the common media request queue and shared memory budget.
Required metadata ranges enter the common download map at priority 1 without
urgent playback demand. When Matroska does not declare a chapter location and
traversal reaches unavailable headers after media, those headers are passive:
reading retries on availability changes but does not download Clusters to search
for chapters. This remains pending rather than claiming absence. The size of a
result stays charged to the shared metadata budget until the reading is
forgotten.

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

`POST /api/playback-plan` takes `{ sourceKey, fileIndex, userAgent,
waitForReady }`. It changes neither the file, the place nor the phase of a
viewer: those come from the viewer's store ("The viewer's store"). With `waitForReady: true`, it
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

`POST /api/transcode-sessions` requires `sourceKey`, `fileIndex` and
`consumerId`. It carries no position. The output is opened for the place the
viewer's record has, and the viewer is taken onto it at the place the record
has then, so a seek adopted while the output is being allocated is followed. A
start for a viewer who has no adopted seek in that file is answered `409`, a
problem without a name with `canRetry: false`, before any output is
opened. The browser also sends the requested audio/video transcode flags,
the visible picture size, whether audio is requested as separate renditions,
the selected audio track, and segment format when known. That size judges the
opening; it is written into the viewer's record only when the record has none. The
answer contains `sessionId`, `playlistPath`, `offeredHeights`, declared `tracks`,
`soundtrack`, and `lookaheadSeconds`. `masterPath` and `variantHeight` are
present only when the session has quality variants.

The page fills the selected track and whether audio is transcoded from the
`soundtrack` it states in its store ("The viewer's store" below).
`transcodeAudio` states whether the browser can play the selected track as it
is. The proxy decides the actual mode: it copies a track the browser plays
when the track has a `peakKbps` or a `bitrateKbps`, and otherwise re-encodes it
to stereo AAC at 128 kbit/s, including a track the browser could play.
`soundtrack` is `{ trackIndex, transcode }`, the track this viewer is sent and
whether it is re-encoded. Older proxies omit it.

The browser interprets `409` `output-unavailable` as a refusal
for this viewer's link and `409` `no-capacity` as a proxy capacity
refusal. Other non-success statuses remain errors; their `detail` is for
display and is not required for status handling. For
`output-unavailable`, `figures.verdict` is `"no safe bound"` when a part of the
load has no figure; `figures.videoClass` and `figures.audioClass` are
`"unknown"` for that part, and `figures.soundtracks` is the number of
soundtracks the viewer can choose from.

## Offers and answers

A page reaches a proxy by two `RTCPeerConnection`s: one for the media channels and one that carries only the
reliable, ordered `proxy-control` data channel. Each has an offer of its own, with an id of its own and the role
`media` or `control`, that the page writes into its store. The server writes the offers its pages have open into the
store `server.sync` of the proxy each names, and the proxy writes the answer and the candidates known so far into
`answers` of its store `proxy.sync` (`services/transport/ServerStores.js`, `webrtc-manager.js`). The forms are in
`contract/asyncapi.json`, the bounds in `contract/bounds.js`.

A proxy makes one peer connection for an offer's id. The same offer again, from the same server process or another,
gets the same answer, and only its new candidates are added. An offer that no server lists any more closes nothing:
the page takes its offer back as soon as it is connected. At most 32 peer connections for each server process wait
for a connection; before one more is made, the oldest whose offer no server lists is closed. An answer has at most
4 000 bytes of JSON text: above it candidates are left out, first the predicted ports, then those of the type `host`,
then others, the newest first in each. Established data channels do not depend on the server.

A connection has one open data channel of each name the page uses: `proxy` and
`proxy-fast` on the media connection, `proxy-control` on the control connection.
The proxy closes every other channel at once and makes no store connection, send
queue or probe for it; the connection and the channels it has stay. A name is
free again when its channel has closed.

The proxy names a connection by its offer's id, for its transport counters and for its log lines, whose tag is the
first 8 characters of the id.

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
output disposal waits for child processes. Late media requests
and completed preparations cannot register that viewer again, and a fact or a
link sample of an absent viewer does nothing; arrival or an explicit source/output opening can
establish a new viewing. The two stores of the viewer end with their presence;
a page that returns with the same store is met as after a restart of the proxy:
its last seek is adopted again. An opening already in progress cannot attach to a
different viewing created by a reconnect under the same viewer identifier.

Initial connection preparation waits for both required channels. Established
control loss rejects only requests sent on that channel and starts independent
control connection preparation. Sent actions are never replayed automatically.

## Frames

A binary message of a data channel is `[flags][length of the id][id][bytes]`.

| Bit of `flags` | Name in `contract/envelope.js` | Meaning | Who may send it |
|---|---|---|---|
| 0 | `FRAME_LAST` | the last frame of this id | page and proxy |
| 1 | `FRAME_EVENT` | the bytes are those of an event, not of a body | the proxy only; a page's frame with it is dropped |

A body's frames have the id of the `http.request`. A `material.sync` event above 262 144 bytes goes as frames under the
event's own id, at most 65 536 bytes of it in each (chosen): the bytes of all frames of the id, joined, are the UTF-8
text of the event, which the page reads with `read(text, { framed: true })`, bounded by 4 194 304 bytes.

The `material.sync` events of one channel go one after another, in the order they were made, so a page holds one
unfinished event for each channel. Each message of them, a whole event or a frame, is sent when the channel's queue is
empty. Messages of other types do not wait for them.

A question of a page to a file's store waits in the same queue and is answered when its turn comes, from the store as it
is then, so of the answers a page asks for at most one is in memory for a connection. For one connection and one store two
questions wait at the most, as many as a page that keeps to the library has open at once (`MAX_PAGE_QUESTIONS`,
`contract/replica.js`); one above that is dropped, with one `[sync] left out` line. A question for the hashes is the first of
a page's replica: the questions of that store that still wait are of a replica the page has closed, and are dropped for it.

## The viewer's store

The page is the only writer of the store `viewer.sync`, and the proxy the only
writer of `viewing.sync`; each side reads the other's. Both cross every data
channel the page uses for them as events of `contract/asyncapi.json`
(`contract/replica.js`), and a fact the contract does not allow ends the peer
connections of that viewer. The viewer is the sender of the first valid event on a
peer connection, `/viewers/<consumerId>`; there is no message that names one.

| Fact | Meaning |
|---|---|
| `file` | `{ sourceKey, fileIndex }`: the file the page has open. Its source need not be registered yet. |
| `seek` | `{ id, positionSeconds }`: the last seek, the opening of the file included. `id` is a UUID, compared for equality only. |
| `paused` | Whether the viewer had paused, before the first report of this seek. |
| `soundtrack` | `{ trackIndex, browserPlays }`: the track the viewer listens to, by the number of the proxy's inventory (the one in `/transcode/<id>/a/<track>/`), and whether their browser plays it as it is. Absent until the page has chosen a track. |
| `picture` | `{ mode, height, visible }`: whether the step is chosen automatically or by the viewer (`auto`, `manual`), the step on the screen, and the picture's size there in physical pixels. `height` and `visible` may be absent and then change nothing. |
| `subtitles` | `{ off: true }`, or `{ fileIndex, trackIndex }`: the subtitle the viewer chose. `trackIndex` is `null` for a file beside the video. |
| `report` | What the page says of its playback ("The report" below). |
| `viewing` | Written by the proxy: the id of the page's store it answers. |
| `seekAnswer` | Written by the proxy: `{ id, adopted: true }`, or `{ id, adopted: false, reason: "failed" }` when the adoption threw. |
| `advice` | Written by the proxy: `{ sessionId, requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict: { verdict } }`, the quality it asks this viewer for, for the session their page addressed ("The advice and the sessions" below). |
| `sessions` | Written by the proxy: the ids of the live sessions the viewer's page addresses. |
| `material` | Written by the proxy: the ids of the stores of the viewer's file ("The files' stores" below). |

A `seek` whose id is not the last one acted on is adopted once, as soon as the
store has it and a `file`, with outputs or without. The viewer is placed at the
position of a `report` that names that seek, else at the seek's own. A `report`
is read only when it names the adopted seek: once when it changes, or when that
seek is adopted, if it came before. A refused seek is
not tried again. A new store of the page, one for another `file` or after a
reload, gets a new store of the proxy, without the answers of the last one.

The facts of one change are read in the order seek, soundtrack, picture, report, subtitles.
`soundtrack` and `subtitles` are read when they change, and again when a seek is adopted in another file.
`picture` is read when it changes, and again with every report that is read, so a
step stated before its output exists is taken once the output is there.
Each does its own work: one whose work throws is logged (`[viewing] fact
failed`), is not tried again until it changes (the picture: also with the next
report that is read), and stops none of the others. A
subtitle choice is kept as stated. One that names a track the file's track table
does not have, or has as no text, counts as refused once the table is read, and
playback does not wait for it.

What the proxy sends a viewer is its own record, which `soundtrack` does not replace: a track without a stated
rate is sent as AAC also to a browser that plays it. While there is no record, as after a restart of the proxy or after
the viewer's last connection closed, the proxy makes it from `soundtrack` once, before the first file of a soundtrack
and before it weighs the load of their link. A record changes with the first segment of another track and with a
session start; another file clears the record and the statement. A statement of a track that the file does not have, or
that the browser does not play where nothing is re-encoded, has no effect.

A seek ends no request: the page cancels its own with `http.cancel`. The proxy
notes which output answered an address with the ids of the requests it answered,
drops all of a viewer's notes at an adoption, and the note of a request at its
cancellation, also when that comes after the whole answer. A note keeps at most
64 ids; with one more it keeps none, stands until the next adoption, and the
proxy logs `[assignment] stands until the next seek`.

### The files' stores

`material` of `viewing.sync` is `{ chapters?: <id>, tracks: { <track>: <id> } }`, the stores of the file of the
viewer's last adopted seek. It is written before `seekAnswer` when a seek is adopted in another file, and again when
the file gains or loses a store. An empty one says that nothing is read yet, not that the file has no chapters. Every
connection of the viewer is attached to a store before `material` names it, and detached when the viewer is in another
file, so a page asks for a store the moment it reads its name. A question of a page that names a store it is not
attached to, one of a file left, is ignored.

### The advice and the sessions

Both are facts of `viewing.sync`, so every connection of the viewer brings them to the page, now and after a loss. The
progress answer still carries the advice and still answers `404` for a session that has gone.

`advice` is written after each judgement of the viewer's report, when it differs from what the store has. Its values are
those the progress answer carries under the same names for the session the page addressed (`sessionId`).
`requestedHeight` is `0` when the proxy asks for nothing (no ask, an ask let go, or the manual mode).
`minimumBufferSeconds` and `servingVerdict` are left out when the proxy has none, and of the verdict only the word is
said: `fits`, `estimated to fit`, `does not fit`, `no safe bound` or `no measurement`. A new store begins without it.

`sessions` holds the ids the viewer's starts were answered with or their report names, whichever picture they are a
step of, at most 64 (chosen), sorted. It is written when it changes and into every new store. An id is there before the
start that gives it is answered, and leaves when the session ends, when the page releases it, or when its start ends
without an answer and the page did not have the id. An id says nothing of order (a restarted proxy gives the same
picture the same id), so a session has ended when a value of one store had its id and a later value of that store has
not.

### The report

`report` holds `seekId`, `positionSeconds`, `playing` and `waiting`, and
optionally the rest; a later report replaces the earlier one whole. Its times
are on the page's own clock.

| Field | Meaning |
|---|---|
| `seekId`, `positionSeconds` | Under which seek the page plays, and where the picture is. |
| `playing`, `waiting` | Whether it plays, and whether it stands for want of material. Neither: the viewer has paused. |
| `sessionId` | The output that plays; absent for a file played without one. With it the encoders are planned again when the viewer entered another segment or began or ceased to play or wait, and the steps of the picture and the quality budget judge the report. |
| `onScreen`, `inPictureInPicture` | `true` and `false` when absent. |
| `bufferedAheadSec`, `bufferLimitSeconds`, `bufferedRanges` | What the player holds ahead, the most it will hold, and the ranges of each track with the seconds the browser adds to a track's times (`timestampOffsets`). |
| `captureClockEpoch`, `captureStartedAtBrowser`, `captureCompletedAtBrowser` | Where the page's clock starts and when the buffer was read. Without a valid interval the buffer is unknown to the forecast, not fresh at receipt. |
| `appendEpoch`, `appendSnapshotAt`, `appendService`, `fragmentService` | The measured work of the page on its fragments. Another `appendEpoch` starts the totals again. |
| `requestDemand` | The page's own record of the requests it has released. |

`requestDemand` is `{ available: true, snapshotAt, forwardLimitSeconds, streams:
{ video, audio }, open, closed, cut: { open, closed } }`, or `{ available: false,
reason: "http-transport" | "no-player" }`.

1. `streams` holds each hls.js stream's `state`, `sn` and `releasedAgeMs`. The
   state names the proxy keeps are `IDLE`, `FRAG_LOADING`, `PARSING`, `PARSED`,
   `WAITING_LEVEL`, `WAITING_INIT_PTS`, `WAITING_TRACK`, `STOPPED`, `ERROR` and
   `ENDED`; any other is `OTHER`. `stoppedFor: "seek-restatement"` stands on a
   `STOPPED` stream the page stopped for a seek, from its `stopLoad()` to its
   `startLoad()` after the proxy's answer to the seek; the forecast releases such
   a stream at the time the proxy adopted the seek.
2. `open` and `closed` hold at most 64 requests each: `{ id, path, method, link,
   attempt, releasedAgeMs, receivedBytes }`, and in `closed` also `closedAgeMs`
   and `outcome` (`completed`, `cancelled`, `failed` or `replaced`). `id` is
   `<method> <path> #<attempt>`; `path` is at most 200 characters of visible
   ASCII, without `consumer`.
3. `cut` counts the entries the page left out of each list for want of room.
4. One whose `id` is not its method, path and attempt, or with `stoppedFor` on
   another state, is dropped, and the rest of the report is used. One with
   `cut.open` above 0, a repeated id or two open media, init or playlist requests
   of one method and path is kept but makes the forecast unavailable
   (`request-demand-invalid`); a cut of `closed` is trimmed history and does not.
   Two open requests of one method and path of a control or probe route are two
   requests.
5. The forecast does not read the page's own requests of any other kind (its log
   posts), and reads only the closed requests an open one is sized from.

The phase rule: a viewer is in the waiting phase while their last report states
`waiting`, and also between a seek and the first report that names it. While the viewer is not waiting, a progress request
is answered `viewer-not-waiting`: the proxy computes no forecast and reads no
statistics for it, and answers the cheap fields of the progress (`outputMbps` is
`null`).

### The samples of the link

`link.sample` is an event of its own, sent once for each transfer the page has
measured: `{ mbps, medianMbps, startedAt, completedAt, clockEpoch }`. `mbps` is
that transfer's rate, which the forecast reads; `medianMbps` is the median over
the page's window, which the quality budget reads; while it is `null`, before
the page has enough samples, `mbps` stands for it. Each sample with a rate above
zero and its times in order replaces the viewer's reading, also when it says the
same; any other changes nothing. A sample makes no viewer present and plans nothing by itself, and no
request or report states the link.

## Session control and media files

| Request | Meaning |
|---|---|
| `GET /api/transcode-sessions/:id/progress?consumer=:id` | Reads current session progress and also keeps the viewer's session alive. Scoped answers carry `frameForecast` (see First-frame reference above). `seekId` in the answer is the adopted seek the viewer had when the request came, or `null`: the answer was calculated for it, and the page drops one that names another seek than its last. `playbackReadiness` is the proxy's versioned forecast used to release the startup wait; missing or unsupported versions do not authorize playback. Its `inputCaptures` record source, link, encoder and browser-buffer owners, intervals, epochs, actions, seek ids, revisions and validity. Encoder capture may also carry `provenance: "projected"` and `projectionSource: "stored-encode-prediction"` or `"current-cost-projection"`; such a value may seed the numeric forecast rate, but has `validity: "unknown"`, null capture marks and reason `projected-encoder-speed-has-no-capture`. `inputCaptureAgesMs` contains only age bounds reconciled through the same request or the owner's same-clock timestamps; a projected encoder value has no age. An unreadable or failed answer does not imply that playback has ended. The proxy keeps one forecast run per viewer and output, and `playbackReadiness` is one of four answers: the forecast of a fresh run; the last run's `ready: false` result with the wait that remains and `stored: { ageMs }` (how long ago that run began), while the facts that result took as given are the request's own and the wait it stated has not passed; `reason: "forecast-running"` while that viewer's run for the same action is still computing; and `reason: "viewer-not-waiting"` while the viewer plays or has paused (the phase rule of "The report"). The last two carry `ready: false`, `delaySeconds: null` and the `subtitles` term only, no `inputCaptures` and no snapshot marks; only a fresh run's answer can be `ready: true`, so none of the other three releases the wait. When the forecast finds that the stock the start must hold is larger than the room the proxy has for it, the request is not answered with a forecast: the answer is `409` `no-capacity` with `detail`, `reason` and `figures: null` (the refusal of the opening of an output), with no `playbackReadiness`; `reason` says only that the film downloads slower than it plays. Every wait of a viewer the proxy holds and has a link reading for receives it (the start, the seek hold, the stall wait of a viewer that was playing and reports `waiting`), and it is given again on every request that meets the same finding, none being kept. A request that names no viewer, or one the proxy does not hold, has no link reading of a viewer: its forecast ends at `link-rate-unavailable` before the stock, so it is answered `200` with that reason and is not refused. A viewer that is not waiting is never refused (it gets `viewer-not-waiting`). The proxy does not release the viewer at the refusal: its output, its reserve of the room and its run state stay until the page releases the session or closes the connection, so a page that finds no other proxy goes on asking here. No answer or message of the proxy carries a figure of its room. |
| `POST /api/transcode-sessions/:id/fragment-far` | Diagnostic fragment and buffer positions; does not change encoding. Best effort, success `204`. |
| `POST /api/transcode-sessions/:id/release` | `{ consumerId, reason }` releases this viewer's session assignment. |
| `GET /transcode/:id/:fileName` | HLS playlist, init, or media segment. A file that is still being produced is held, with no deadline, and never answered `202`: the answer is the file, `409` `request-obsolete` for a segment that is in nobody's zone of the priority map, `500` when its production failed, or `404` for an output that is gone. |
| `GET /transcode/:id/v/:height/warm` and `/transcode/:id/a/:track/warm` | Prepare the requested video height or audio track at a position. The request is held until the segment at the viewer's place can be served (the position of the request, and where they are since, when a report or a seek has moved them), with no deadline: `204` means ready, `500` that it could not be prepared or made, `404` that the session has no such height or track or that the output is no longer wanted. A quality step the viewer's link does not suit is refused at once. Audio warm-up takes an optional `transcode=0\|1`: whether the browser cannot play THAT track's codec as it is. The proxy decides the track's mode by the rule used when a file is opened; without the parameter it assumes the browser needs what it needed for its current track. |
| `GET /stream?sourceKey=…&fileIndex=N` | Direct file bytes with HTTP range support. |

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
| `reserveSeconds` | Maximum interruption reserve across the required video and selected audio outputs, derived from each output's measured supply waits and the length of its own piece the viewer is in. |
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

The subtitle the viewer chose (`subtitles` of the viewer's store) is the last input the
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

The lines of a text track inside a film are facts of one `material.sync` store of that track, written for all viewers
of the file (`services/viewer/MaterialStores.js`); no route or other message says them. `material` of the viewer's
`viewing.sync` store names it in `tracks`, by the number the page knows the track by (ffmpeg's `0:s:N`).

1. `cues/<n>` is `{ "cue": { start, end, text } }`, or `{ "cue": { "withdrawn": true } }` for a line that is taken back.
   `n` is given when a line is first seen in this store, from 1: it names the line and orders nothing, and a line that is
   found again has it again. `start` and `end` are in seconds of the source; `text` is without the markup of its codec.
   A line whose end a later read states is written over.
2. `track` is `{ clusters, cut, detectedLanguage? }`. `clusters` is how many clusters of the track the proxy has read,
   by which a page tells when a restarted proxy has read as much as the one before. `cut` says that a line of the track
   was left out. `detectedLanguage` is `{ code, name }` of the language the text of the lines reads as, absent while
   there is too little of it.
3. A line that both the walk over downloaded clusters and the read of indexed packets find is one line
   (`services/media/TrackCues.js`): the same start to a millisecond and the same text. Both take a line's time from one
   statement of it for each container: in MP4 with the edit list and the composition offsets of the track, in Matroska
   with `TrackTimestampScale` and `CodecDelay`. A track whose edit list or composition table the packet index refuses
   has the walk alone, at the times of its media.
4. A line that begins before 0 and ends after it is shown from 0; one that begins before 0 and ends at or before it is
   not shown.
5. A store has at most 10 000 lines, a line at most 8 192 bytes in UTF-8 and a store at most 4 194 304 bytes. What is
   beyond is left out, the lines found first are shown, and `cut` is true for the life of the store. A line that the
   contract refuses for another reason is left out alone, with one `[sync] left out` line, and does not set `cut`.

All text tracks of a file are walked while a present viewer has the file selected, whichever track is chosen: when a
seek makes it the viewer's file, when pieces of it arrive, when its torrent becomes known, and while a pass has left
downloaded clusters for the next. A source that is forgotten takes its stores and lines with it.

`GET /api/subtitles?sourceKey=…&fileIndex=N` serves a subtitle FILE paired with a video: `200` WebVTT, with
`X-Subtitle-Language` and `X-Subtitle-Language-Name` where the language is detected. The request is held until the
bytes of the file are read; `202` `{ pending: true }` while the source is not running yet, `404` for an unknown source
or file, `422` for a file that cannot be read as subtitles, and `400` for a request with `trackIndex`. A failed request
skips that file without failing video playback.

#### Observation-only actual action correlation

For opt-in wait tracing the page includes `x-ttv-actual-context` alongside the
existing diagnostic request headers. The shared contract validates the bounded
JSON context: page incarnation, current action (provisional input until bound),
frame revision, consumer, `seekId` (the id of the seek present in the page when
the request is made, or null) and request. The acting consumer and source
ownership are checked at the viewer boundary. The `seekId` is compared with the
viewer's adopted seek for equality only; a request of another seek is observed
and is no demand of a job. A rejected diagnostic
context does not reject or change the playback request. The version 2 event
dictionary, bounds and loss semantics are in [logs.md](logs.md#actual-first-frame-action-evidence-wait-trace-version-2).

For opt-in opening work, a request to the proxy may also carry
`x-ttv-opening-generation`. Its complete value is a canonical JSON nonnegative
safe integer or bounded opaque generation string captured with that request.
It does not replace the strict actual context or name an adopted seek. After
the normal transport and viewer checks, the observer joins the generation
with the same accepted page, action, revision, consumer and request. Missing,
invalid, or duplicate diagnostic values do not change the playback request or
allow a remote opening scope. Accepting a request and preparing a response are
separate observations; neither makes a plan or progress browser-visible until
the browser accepts that exact return.

An offer may opt into the separate signal witness with `openingTrace: true`. The
proxy then writes that it accepted the offer when it makes the peer and that it
answered it with the first answer, and the offer's id is the `link` that joins
these rows to the page's. An offer without it, or one whose peer was made before
one with it arrived, has no witness, and the signaling is the same. The id
carries no browser request scope or timing and does not mean either browser
channel is open. No new request or message is added.
