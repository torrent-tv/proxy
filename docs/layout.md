# Proxy layout — modules and their owners

Which module lives where and what it owns. This page owns the module list; the
seven components, their duties and how they talk are in
[`component-architecture.md`](component-architecture.md), and the rules every
change must keep are in [`../AGENTS.md`](../AGENTS.md). What each directory may
import is enforced by the `overrides` in `biome.json`.

## Entry and composition

- `bin/cli.js` — CLI entry. Resolves `ffmpegBin` (`--ffmpeg-bin`, else the
  bundled `ffmpeg-static`, else `ffmpeg` on `PATH`), chooses `ffprobeBin` once
  before `startProxyServer` (`services/media/ffprobe-selection.js`; a host with
  no qualifying ffprobe stops with `FfprobeUnavailableError`), and hands `transport/` the
  memory reading and the rule for which captures are kept. `bin/thread-pool.js`
  sets the size of libuv's thread pool before anything blocks on it.
- `server.js` — the composition root. Creates Fastify and its hooks (through
  `services/server/forwarded-response-log.js` and `services/server/direct-body-room.js`), initialises process-wide
  resources, calls `measureHost` (`services/encode/measure-host.js`), then
  constructs the torrent pool and calls `services/server/wire-outputs.js` for
  the output and encode graph. It constructs every owner with its ports, runs the
  start order in `services/server/start-playback.js`, registers each route and
  calls `listen`.
- `services/server/wire-outputs.js` — the subordinate assembler of the output
  and encode graph. It does not create the HTTP server or register routes. It
  exposes `parts.viewerChanges` (emits `"change"` when a viewer changes) and
  `parts.playedOutputsOf(sourceKey, fileIndex)` (the outputs a present viewer
  plays, with their timeline, choices and segment sizes).

## Routes

`routes/<path>/<method>.js`, one folder per URL path and one file per method,
the same convention as the server repository. Routes translate HTTP to a
controller call and depend on controllers, not services. Examples:

- `routes/stream/get.js` — byte-range streaming of a torrent file (HTTP 206).
- `routes/api/playback-plan/post.js` — the playback plan of a file.
- `routes/transcode/session-file/get.js` — HLS playlist, init and segments. A
  segment that is not ready is held until it is published, the request ends
  otherwise, or the requester goes.

The request and response fields the page relies on:
[`browser-proxy-contract.md`](browser-proxy-contract.md).

## `services/media/`

- Domain: `media/container/` and `media/tracks/`.
  - `media/container/` — `Container` (abstract), `ContainerFactory` (picks the class
    by the signature bytes: `MatroskaContainer`, `Mp4Container`,
    `AviContainer`, `MpegPsContainer`, `AsfContainer`; `MpegTsContainer` for
    a file none of them takes in which `mpeg-ts-start.js` finds transport
    packets; `FfprobeContainer` for other formats when a strict probe reader is given;
    `SubtitleFileContainer` for a plain subtitle document), `KeyframeTable`,
    `ebml-reader.js` (the byte-level grammar of EBML), `container-text.js`
    (shared terminal-NUL normalization, and the decoding of a chapter's text), `Queue.js` (first in, first out, for the
    pictures and stamps that wait), `OrderedMap.js` (integer keys kept in
    order, for the walk of a Matroska file's clusters), `SampleRuns.js` and
    `mp4-sample-table.js` (an MP4's samples by the runs that state them),
    `mp4-movie-bytes.js` (the bytes of an MP4's `moov`, read to their end and no further),
    `PacketExcerpt.js` (the packets of an interval as a view of their table),
    `unavailable.js` (`BytesUnavailable`,
    the strict read). Everything a container states about
    itself lives in its own class: track table, Cues, cluster positions, blocks
    inside a cluster, the MP4 sample table, and the walk of what is downloaded
    (`MatroskaContainer.readHeldCues` over `matroska-clusters.js`, which also
    finds clusters the Cues table does not name; `Mp4Container.readHeldSamples`).
    One Matroska pass reads every text track (`walksEveryTrack`), an MP4 pass one.
    `ContainerFactory` is the one place that decides what a file is.
  - `media/tracks/` — `ContainerTrack` → `VideoTrack` / `AudioTrack` /
    `SubtitleTrack` → `TextSubtitleTrack` / `ImageSubtitleTrack`. Where a
    track's bytes are (inside the file or in a sidecar) is not a kind of track
    and is not known here (`tracks/index.js`). Flags follow the specs:
    FlagForced only on subtitles (RFC 9559 §5.1.4.1), FlagOriginal and
    FlagCommentary only on audio, MP4 `tkhd` track_enabled and alternate_group,
    `elng` as BCP 47.
- Application files beside them:
  - `ContainerOrchestrator` — detection and the one container per file
    (`containerFor`, `getTracks`, `getMediaInfo`, `getKeyframeIndex`). The
    container keeps its own reading of each element once read.
  - `countable-times.js` — the bound on the start, length and end a container
    states.
  - `KeyframeTables` — the only store of a file's keyframe answer and the only
    reader of one. The table (`container/KeyframeTable.js`) is one object per
    file, handed out rather than copied, so a read that lands after a session
    was made still reaches it. It separates `answered` (a reader came back) from
    `readable` (it came back with times): a file that must always be re-encoded
    is not confused with a passing shortage of bytes. One read per file, a
    second asker joins the first, and a read that threw (`BytesUnavailable`
    included) is not recorded; it is read again when pieces of the file arrive
    (`readAgainIfUnanswered`). The second reader is the packet probe
    (`probe-packets.js`, packet records through ffprobe); the fuller answer
    stands (`KeyframeTable`).
  - `SubtitleOrchestrator` — the packet read of an embedded subtitle track and
    the text of a subtitle file, behind `Container`. It is handed the owner of
    the lines; it does not import torrent code.
  - `SubtitleCues` (the plan, one walk of a file at a time, lines taken back),
    `SubtitleWalk` (the walk over held bytes of a file that a viewer has
    selected; every free variable is a port) and `TrackCues` (the one owner of
    a text track's lines: what the walk and the packet read find, merged).
  - `playback-planner.js` — the playback plan from the file's shared container
    declarations (`playback-declarations.js`). `mode` is advisory; the browser
    decides per track.
  - `segment-reading.js` (what a segment reads: `trackFor`, `selectTracks`,
    `readingInterval`, `segmentReading`; pure), `SegmentSourceRanges.js` (the one
    resolver of a segment's source byte ranges, forgotten with its source),
    `WorkTagsReport.js` (the work-tags log, once per file), `ChapterOrchestrator`,
    `audio-inventory.js`, `ffmpeg-banner.js`, `ffprobe-selection.js` (the one
    owner of which ffprobe binary is used: the first candidate, the bundled one
    then `ffprobe` on `PATH`, whose `-sections` names `stream_side_data`;
    `probe-packets.js` takes the chosen binary and never picks one),
    `ffprobe-formats.js` (the one owner of the list of formats ffprobe is
    allowed to read; `probe-packets.js` passes it).

## `services/torrent/`

- `torrent/worker/download-work.js` — observed demand, selection and source capture evidence for the actual trace.
- `torrent/demand/` — what anybody wants, in bytes: `Window` (claimant, file,
  byte range, urgency), `Urgency` (BLOCKED / NEAR / AHEAD / TAIL / BEHIND),
  `DemandRegister` (live windows by claimant), `pieces.js` (the one place bytes
  become piece numbers, and which bytes of which files a piece holds). No
  WebTorrent and no piece store.
- `torrent/download/` — `SwarmSelection`, the only caller of `select`,
  `deselect` and `critical`; `registry.js`, one selection per torrent and the
  cross-torrent rule that withholds the speculative levels while anything urgent
  is missing anywhere; `TailRepeat`, the bounded late-tail decision for
  `requiredPieces()`. See [`download-architecture.md`](download-architecture.md).
- `torrent/worker/` — the torrent thread, assembled in `worker.js`, which hands
  `torrent/` the piece store's class. `client.js` is its face on the main thread, and
  `responder.js` the one place of the torrent thread that receives and sends. Every message is an
  event of the contract (`contract/inside.js`), of a kind that `protocol.js` names; one that is not is dropped with one
  line, and whoever waits for it gets an error. `channel.js` holds the main thread's questions until they are answered. `torrent-facts.js` is the
  one writer of what this thread holds: the files held whole, their weight, the weight of the spilled pieces and the pieces'
  claim on memory, in a store that `client.js` reads. `held-bytes.js` lists which ranges of a
  file are held whole and reads them without fetching (an answer with nothing
  where a range is not whole). `WebTorrentTailRepeatAdapter` owns access to
  private WebTorrent state and wire request queues, including block arrival
  and reservations for the late-tail exception, and compares received metadata
  with its piece hashes before WebTorrent builds from it. A wire takes no more
  metadata from its peer while the received bytes are compared with the
  infohash, so what is taken is what was compared. A wire is asked again once;
  after the last refusal it takes and asks for nothing. A repeated extended
  handshake does not restart a description that is being asked for. It drops a metadata
  message that `ut_metadata` cannot process, so that the wire reads on. It closes a connection that
  states a message longer than any it can be sent, before its bytes are kept, holds the bytes of a
  message on its way in one piece of memory, and keeps of a peer's extended handshake only what is read later. It drops an
  extended handshake that cannot be processed, skips piece numbers that name no piece of the torrent, takes of a `ut_pex`
  message and keeps for a connection at most 100 added and 100 dropped addresses, and holds the pieces of a description
  as they come, taking no memory for the size a peer states. It also points every
  wire whose complete description equals the torrent's at the torrent's own
  bytes; a wire whose bytes differ keeps its own. It makes the library's two requests to web
  servers, a description (`xs`) and a range of a piece (`ws`, `as`, `url-list`), through
  `public-fetch.js`, which connects only to public addresses, judged at each connection and
  redirect. A description is read while `description-room.js` holds it and passes the checks of
  a `.torrent` file; the answer for a piece is read up to the bytes asked for
  (OpenSpec change `web-addresses`).
- `torrent/PlaybackResolution.js` — the segment → bytes projection of a played
  file, handed to `viewer/DownloadMaps` as `resolvePlayback`; reads
  `segment-reading.js` and `SegmentSourceRanges.js` through ports.
- `torrent/piece-store-of.js` — reaches the piece store by what it does;
  `torrent/Contents.js` — what a torrent contains (handed to the planner).

## `services/encode/`

- `encode/input-work.js` — request, memory and physical range copy observations;
  `EncodeInputs` supplies the one completed shared copy-service busy period.
- `encode/run-work.js` — trace-only run membership, input waits, finite stretch
  progress and processing evidence for the selected codec. `OriginalInput`
  observes when `/encode-input` actually has to wait for a deferred range;
  neither this observer nor the overlap evidence feeds `RunClock`.
- `encode/output/` — domain: `OutputSpec`, `VideoOutput`, `AudioOutput`,
  `CutGrid` (all in `OutputSpec.js`), `OutputRetention` (unused period and
  removal order), playlists and the ladder. What a session produces — which
  tracks, in what form, cut and packaged how — and therefore its identity: two
  outputs whose parameters agree are the same output and its result is reused.
  Nothing about a viewer, and nothing about a request that does not change a
  byte of the result. `server/ViewerRequests.js` builds the spec and keys the
  output on it.
- `EncodePlan` — the one authority on where encoders go
  ([`encode-architecture.md`](encode-architecture.md)).
- `OutputOpening` (which output answers a request, made if absent, without
  knowing who asked), `EncodeRuns` (build a run where the plan places it,
  follow it, account for its end and its input), `StoredPieceRanges` (the media
  ranges of stored pieces for the forecast: what the store keeps, and one at a
  time, in turns with other work, the reading of a piece it keeps nothing of),
  `copied-picture-evidence.js`
  (the digest and records of an exceptional copied video slice, taken as it is
  written to the encoder), `copy-boundary-proof.js`
  (compare the closed piece's samples with that evidence), `EncoderSelection` (encoder in
  use and the move to software), `Renditions` (picture steps, soundtracks,
  master playlist, which rung a page plays), `OutputTimes` (where each segment
  begins and how the cut table is corrected), `CushionReport` (film ready in
  front of the viewers), `output-key-format.js`, `EncodeInputResolution.js`
  (original input or packets, and the soundtrack walk; imports nothing),
  `measure-host.js` (startup host measurements, only with transcoding on),
  `AudioReadings` (the host's audio startup readings: the packaged samples'
  and those measured on an opened file for a codec no sample has; built in
  `wire-outputs.js`, the one owner every reader asks).
- `encode/quality/` — quality control, encode cost, `ColdStarts`.
- `encode/segment-formats/` — fMP4 and MPEG-TS behind one interface, including
  the `tfdt` rewrite of fMP4 fragments; `segment-names.js` holds the digits of a
  segment name and so how many an output can have; `closed-samples.js` walks the
  samples of a closed file over its bytes and `SampleTimes.js` orders their times,
  both in steps between which the thread may be handed back; `copy-boundary-record.js`
  validates the durable exceptional copy record against the actual format clock and bytes.
- `encode/hwaccel.js` — hardware encoder detection (NVENC, QSV, VAAPI,
  V4L2M2M) with the strict startup test.

## `services/viewer/`

Every viewer has a name (`Viewers.of` refuses an empty one). A quality request belongs to one viewer and exists only in
AUTO (`Viewer.askQuality`). The playback start forecast
(`playback-readiness.js`) is the viewer's; `ViewerRequests` is handed it by
`wire-outputs.js`. `media-time.js` is exact media time and the rule by which
Media Source engines join buffered ranges
([`playback-start-forecast.md`](playback-start-forecast.md)).
`browser-processing.js` measures, for that forecast, the page's own processing
of its media fragments (parse and append execution over bytes, both tracks
together) from the samples the page reports; it is pure and owned by the
forecast.
`request-demand.js` reads the page's reported requests (`Viewer` keeps what it validates) into the jobs the
forecast puts on that link, or says why it cannot (pure); `forecastReportOf` takes the page's own `other` requests out of the report first, so the forecast and the kept result's marks read the same requests. `link-schedule.js` serves the viewer's transfers on the one link that carries
them (pure; the forecast hands it the jobs and the link's service curve). `link-transfers.js` keeps a viewer's media
transfers from the page's reports (one per `Viewer`) and makes that curve of them (pure).
`completion-support.js` enumerates, over the joint windows the page's reports cut in the observations of the
proxy and the page, the support of the first required fragments' completion (pure; `ViewerRequests` is handed it
with the forecast and the turn of the event loop before each scenario).
`resource-schedule.js` schedules the forecast's chains of work, one per track, on the processor, the copy
service and the memory of encoder inputs they share (pure; the forecast hands it the chains and the facts
`ViewerRequests` reads from their owners).
`continuity-prediction.js` reads a bounded diagnostic projection of the same first-required schedule;
the scheduler continues to own the calculations. The separate `startup-work.js` schedule gives its original
work and lane facts to the opted-in observation as well.
`subtitle-readiness.js` states when the subtitle the viewer chose will be read, or the first fact missing to say so,
and joins it to the forecast (pure; `ViewerRequests` is handed it with the forecast).
`ViewerPlaybackState` keeps, per viewer and output, the rate readings and wait history, the cuts of the page
reports the forecast read, the start forecast's RUN
(the one computation in progress) and its KEPT RESULT (the last not-ready result and the marks it is true of).
`stored-forecast.js` says which result is kept, which facts of the forecast's input are
marks and whether a kept result is still true (pure;
[`playback-start-forecast.md`](playback-start-forecast.md)).
`ViewerStores` reads the store each viewer's page writes (`viewer.sync`: file, seek, pause, soundtrack, picture, subtitle choice, report), writes the
proxy's store for it (`viewing.sync`: the answer to a seek, the quality advice and the sessions the viewer's page
addresses and the stores of the viewer's file), attaches the viewer's connections to the stores of that file, and says
which seek is adopted, once. What each fact
does is `server/viewer-intents.js`, handed in by `server.js`, as are the replicas of `contract/replica.js`: this layer imports nothing
above itself. `MaterialStores` keeps one store of each thing read of a file (`material.sync`), written for all its
viewers: the chapters and the lines of each text track. `Assignments` keeps which output answered an address, with the ids of the requests it answered.
`PriorityMap` and `DownloadMaps` turn viewers into the download map;
`watched-addresses.js` holds prepared and watched addresses.

## `services/storage/`

One component in four places, because the holders differ in lifetime, address
and thread:

- `storage/piece-store/` — the torrent's pieces: memory tier, spill tier and the
  order they leave in (`shared-piece-store.js`, `piece-lru.js`,
  `piece-disk-store.js`). Torrent worker thread.
- `storage/segment-store/SegmentStore.js` — segments an encoder produced,
  addressed by the output key. Main thread. It holds media and copy-proof
  metadata bytes and executes
  publication and deletion but owns no idle or eviction policy: that is
  `encode/output/OutputRetention`, applied by `server/OutputLifecycle` after it
  coordinates viewer demand, writers and reads. Whether a piece is whole is
  decided by `encode/piece-completeness.js`.
- `storage/files/` — files downloaded whole and kept as files
  (`CompletedFiles.js`, `piece-from-whole-file.js`). Worker thread.
- `storage/` — the one budget: `MachineBudget.js` (owner), `allowance.js`
  (rule), `machine-memory.js` and `free.js` (read the machine), `wire.js` (the
  claimants and the resource each takes), `keep.js` and `returns.js` (how long
  unused material is kept, `IDLE_KEEP_MS`), `processor-share.js`. It holds no
  bytes.

The four may import each other and nothing else. Policies and lifetimes:
[`storage-architecture.md`](storage-architecture.md).

## `services/server/`

`ViewerRequests` (open an output of a file and be placed on it, seek,
report progress), `frame-forecast.js` (pure scope validation and
projection of the proxy's contribution to the page's first-frame endpoint), `SegmentServing` (answer a playlist, init or segment
from the store, or hold it until the piece is whole, waiting for the store's
publication event), `OutputLifecycle` (dispose an output nobody is on, all at
shutdown, adopt what an earlier process left), `MediaReadParams.js`,
`proxy-shutdown.js` (latch a worker failure, close the tunnel and resources,
then exit), `startup-process-scope.js` (cancel startup probes and measurements
through their child process handles and release their pipes), `start-playback.js`
(viewer changes are subscribed before segments left behind are adopted),
`PreparationReads.js`, `forecast-stub.js` (the answers of a progress request that
gets no forecast: one that finds its viewer's run computing, and one of a viewer who is not waiting; and the refusal
`no-capacity` the route sends when the forecast finds the start stock larger than the room), `forwarded-response-log.js` (the
`[forecast-http]` and `[http-response]` hooks), `direct-body-room.js` (the hook that asks `transport/body-room.js`, handed
to it, for the body of a request the data channel did not forward: before it is read, while it arrives and when it is
whole), `http-responses.js` (the one place that answers an error, as a problem of `contract/problem.js`: the routes,
Fastify's error and not-found handlers and its `frameworkErrors`), `torrent-pool-ports.js`, and
`controllers/` (`PlaybackController`, `SubtitleController`). Long-lived facts belong to their owners: the init served
for an output to `SegmentStore`, bytes read for an output to `EncodeRuns`, the
cold-start measurement to `ColdStarts`. These modules import no component's
implementation — only the name of an output and its playlist
(`encode/output/index.js`) and the keeping period (`storage/keep.js`).

## `services/transport/`

Tunnel to the server (`tunnel-client.js`, keepalive every 30 s; `tunnel-liveness.js`
holds, for each connection, how long that ping may wait for the server's `link.probe`: the
keepalive interval until a reply is measured, then the larger of the connection's handshake
time and its slowest reply; the client opens a replacement before it terminates a
connection whose ping got none; a viewer's `link.tunnel-unseen` message on a data channel starts
that ping early and replaces nothing itself; `ServerStores.js`, the one place that reads each server process's store
`server.sync` and writes the proxy's `proxy.sync` for it, one pair for a process over all of its connections), WebRTC
(`webrtc-manager.js`, one peer connection for each offer of a page, one UDP port multiplexed for all of them),
`data-channel-handler.js` (data-channel requests forwarded to the local HTTP
server through `loopback-forward.js`, a `GET` under `/transcode/` without a connection), `body-room.js` (whether the free memory holds a request's body, or what a
torrent states, the latter also against the room left in the heap; one object, made in `bin/cli.js`, owns what the requests in progress were promised; a body is
asked for while it arrives and promised its memory when it is whole; it also states the largest body and the most values it would take now), `port-mapper.js` (UPnP/NAT-PMP mapping of the TCP and UDP port,
`--no-port-mapping` opts out), `nat-classifier.js`, `health-collector.js`,
`packet-witness.js`, `delivery-observation.js` (observes application frames and native
queue boundaries without owning send policy). Every text it receives is checked by `contract/envelope.js` before anything uses
it. It imports nothing of another component.

## `contract/`

The form of the messages between page, server and proxy and of those inside each program, and its checks: a second npm package,
`@torrent-tv/contract`, with its own version and changesets, versioned and published by this repository's
workflow. The proxy imports the files from this folder and ships them in its own package, so it never runs
with another version of them.

- `asyncapi.json` — the document: every event and every fact of a synchronized store, with its schema.
- `validators.js` — the checks of what crosses the wire and of every store's facts, generated from it by
  `scripts/build-contract-validators.mjs`; never edited.
- `validators-inside.js` — the checks of the messages that stay inside a program (the channels `torrentThread`, `cacheWorker`
  and `page`) and of the answer to each question of the main thread, generated by the same script; never edited. A file of its
  own, because the page loads `validators.js` before it starts.
- `envelope.js` — writes an event, reads a received text or says why it is refused, and bounds the log
  lines of refused ones.
- `inside.js` — the same event as an object, for a message between two threads: writes one, and reads one or says why it is
  refused. It copies nothing and reads none of the bytes that a message carries.
- `problem.js` — the one form of an error answer, the problem details of RFC 9457: writes one, holds the names of
  the problems somebody acts on, and reads an answer that is not trusted.
- `actual-trace.js` — the bounded observation-only first-frame action evidence contract, emitter and replay reader.
- `opening-trace-replay.js` — causal replay for one opening cut, separate from the closed-window reader. Both packages ship this file; the contract exports `./opening-trace-replay.js` to itself. The proxy separately ships the explicit offline `scripts/replay-opening-trace.mjs` command, not the scripts directory or a new installation hook.
- `delivery-trace.js` — validates the delivery observation records under the actual trace.
- `delivery-trace-replay.js` — projects one exact delivery cut offline. Both packages ship
  the validation and replay modules; the proxy also ships `scripts/replay-delivery-trace.mjs`.
- `forecast-prediction-record.js` and `forecast-prediction-replay.js` — the closed prediction record
  dictionary and independent offline report. The latter uses `forecast-prediction-index.js` for exact
  owner identity, `forecast-prediction-binding.js` for native actuals, `forecast-prediction-attribution.js`
  for error intervals and `forecast-prediction-frame.js` for browser frame/display outcomes. Both
  packages ship these modules; the proxy alone ships `scripts/replay-forecast-predictions.mjs` and
  its bounded local input reader `scripts/forecast-prediction-input.mjs`.
- `replica.js` — a store with one writer and its read-only replica, and TinyBase's plain store for facts that stay in one
  program. The only file that imports TinyBase.

## Other folders

- `utils/work-trace.js` — owner-local shared job lifecycle and service records, used with `utils/wait-trace.js` and the worker emitter.
- `utils/delivery-observation.js` — request-local observation and exact loopback forwarding references for delivery tracing.
- `utils/forecast-prediction.js` — the opted-in proxy forecast publisher, original result references,
  bounded cut rows, and sidecars connecting `PlaybackResolution`'s pending Merge lifetime to its actual demand edge.

- `services/identity/` — the installation key and id, outside the seven components
  ([`component-architecture.md`](component-architecture.md)).
- `store/source-registry.js` — registered sources; `utils/` — logger, units,
  shared helpers. `utils/byte-ranges.js` (the union of inclusive byte ranges and the lookup among them, no
  imports of its own) is the one `utils/` file that `torrent/demand/`
  may import, and one of two for `media/container/` and `media/tracks/`, beside `utils/own-words.js` (`biome.json`).
  `utils/stated-pieces.js` — whether a torrent's lengths and piece hashes agree,
  asked of `.torrent` bytes (`utils/torrent-source-key.js`) and of a magnet's
  metadata (`WebTorrentTailRepeatAdapter`).
  `utils/stated-magnet.js` — a magnet link reduced to the parameters the proxy
  uses, asked where a source key is derived (`utils/torrent-source-key.js`) and
  where a torrent is added (`torrent/torrent-pool.js`).
  `utils/bencoded-values.js` — how many values a `.torrent` states, and the bytes of the names copied into its files,
  read without parsing it (`utils/torrent-source-key.js`).
  `utils/bencoded-strings.js` — a string with a negative stated length is refused by every copy of `bencode` the
  torrent libraries read with; imported by `utils/torrent-source-key.js` and the torrent thread.
  `utils/bencoded-number-keys.js` — a dictionary with number keys takes memory in proportion to its text in the same
  copies (`utils/bencoded-strings.js`).
  `utils/package-folder.js` — the folder of a package as the libraries find it (`utils/bencoded-strings.js`,
  `WebTorrentTailRepeatAdapter`).
  `utils/loopback-address.js` — whether a connection comes from this machine (`routes/encode-input/get.js`,
  `server/direct-body-room.js`).
  `utils/read-whole.js` — a file read whole with one request for its length (`storage/segment-store/SegmentStore.js`).
  `utils/public-address.js` — whether an address is public, by the IANA special-purpose address registries
  (`torrent/worker/public-fetch.js`).
  `utils/body-need.js` — the measured memory a body and what a torrent states need (`transport/body-room.js`,
  `torrent/worker/description-room.js`).
  `utils/logged-value.js` — a value from outside cut to a bounded length for a log line
  (`encode/HostCalibrationStore.js`, `torrent/torrent-pool.js`).
  `utils/log-line.js` — a text from outside as one physical line of the log, with its control characters as escapes;
  no imports, so `encode/` and `viewer/` take it without the logger.
  `utils/own-words.js` — the mark of the proxy's own words: an error's message reaches an answer or a store of the page
  only when the error was marked where it was made; no imports.
- `scripts/` — `check-tests-start-no-torrent.mjs` , `build-contract-validators.mjs`
  (see `contract/`) and build helpers;
  `assets/calibration/` — encode calibration samples.
- `openspec/` — specifications and changes of this repository.
