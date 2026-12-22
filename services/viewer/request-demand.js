/**
 * @file What the page's reported requests make of the viewer's link
 * (torrent-tv/meta#259).
 *
 * The page owns which requests it has released, when, and whether it cancelled
 * them (its `requestDemand` in the net report); the proxy owns sizes, the
 * init's alternative and the playlist's bytes. A release is a fact the page
 * reported or it is unknown: nothing here infers one from production being
 * ready, and a required job with no release or no size makes the demand
 * unavailable, named, never zero.
 *
 * The forecast reads the page's report through {@link forecastReportOf}: the page's own `other` requests (its log
 * posts) are no demand of the link and are not in it, so they are neither jobs nor marks of a kept result; `control`
 * and `probe` requests are jobs (torrent-tv/meta#259, criterion 3).
 *
 * Pure: plain values in, jobs for {@link ./link-schedule.js} out.
 */

/** Chosen validation bounds, with no measured basis: the page's request ledger holds the same ones. */
export const MAX_ENTRIES = 64;
export const MAX_PATH_LENGTH = 200;
export const MAX_ID_LENGTH = 240;

/** Every job is on the one path from the viewer to the proxy; two channels are not two links (design, A2). */
export const LINK_ID = "viewer-path";

const OUTCOMES = new Set(["completed", "cancelled", "failed", "replaced"]);
const LINKS = new Set(["media", "control"]);
const PAGE_REASONS = new Set(["http-transport", "no-player"]);
// The hls.js 1.7.5 stream states the wire names (`WAITING_INIT_PTS` and `WAITING_TRACK` are those of the audio stream);
// the page sends any other as `OTHER`.
const STATES = new Set(["IDLE", "FRAG_LOADING", "PARSING", "PARSED", "WAITING_LEVEL", "WAITING_INIT_PTS", "WAITING_TRACK",
  "STOPPED", "ERROR", "ENDED", "OTHER"]);
// Why the page stopped a stream, as it states it: from the `stopLoad()` of a seek to its `startLoad()`, while it waits for
// the proxy's `/seek` answer (torrent-tv/meta#239). No other reason is stated, and none is accepted.
const SEEK_RESTATEMENT = "seek-restatement";
// The first picture stream is hls.js's `main`, the second the separate soundtrack.
const STREAM_NAMES = ["video", "audio"];
// A reported path is what `URL` gives: visible ASCII with no space or control character.
const PATH_PATTERN = /^\/[\x21-\x7e]*$/;
const METHOD_PATTERN = /^[A-Z]{1,16}$/;
const CONTROL_ROUTES = new Set(["progress", "seek", "net-report", "release", "fragment-far"]);
const FMP4_INIT_FILE_NAME = "init.mp4";
const SEGMENT_FILE_PATTERN = /^segment-(\d{5})\.(?:mp4|ts)$/;
const UNMODELED_CONTROL = Object.freeze({ kind: "control-future", reason: "release-by-timer-not-reported" });

const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finiteAtLeastZero = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const count = value => Number.isSafeInteger(value) && value >= 0;

/** What the page left out of its lists for want of room, or null when it does not say so as a count and a flag. */
function cutOf(value) {
  return plain(value) && count(value.open) && count(value.closed) && typeof value.identity === "boolean"
    ? { open: value.open, closed: value.closed, identity: value.identity } : null;
}

/**
 * A segment's size in bytes, or 0 when it is not known.
 *
 * @param {Map<number, number> | object | undefined} sizes
 * @param {number} index
 * @returns {number}
 */
export function sizeOf(sizes, index) {
  const value = Number(sizes instanceof Map ? sizes.get(index) : sizes?.[index]);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function streamOf(value) {
  if (value === null || value === undefined) return null;
  if (!plain(value) || typeof value.state !== "string" || !(value.sn === null || count(value.sn)) ||
      !(value.releasedAgeMs === null || finiteAtLeastZero(value.releasedAgeMs))) return undefined;
  if (value.stoppedFor !== undefined && !(value.state === "STOPPED" && value.stoppedFor === SEEK_RESTATEMENT)) return undefined;
  const stream = { state: STATES.has(value.state) ? value.state : "OTHER", sn: value.sn, releasedAgeMs: value.releasedAgeMs };
  return value.stoppedFor === undefined ? stream : { ...stream, stoppedFor: value.stoppedFor };
}

function requestOf(value, closed) {
  if (!plain(value) || typeof value.method !== "string" || !METHOD_PATTERN.test(value.method) ||
      typeof value.path !== "string" || value.path.length > MAX_PATH_LENGTH || !PATH_PATTERN.test(value.path) ||
      !Number.isSafeInteger(value.attempt) || value.attempt < 1 ||
      value.id !== `${value.method} ${value.path} #${value.attempt}` || value.id.length > MAX_ID_LENGTH ||
      !(value.link === null || LINKS.has(value.link)) || !finiteAtLeastZero(value.releasedAgeMs) ||
      !count(value.receivedBytes)) return null;
  const request = { id: value.id, path: value.path, method: value.method, link: value.link,
    attempt: value.attempt, releasedAgeMs: value.releasedAgeMs, receivedBytes: value.receivedBytes };
  if (!closed) return value.outcome === undefined && value.closedAgeMs === undefined ? request : null;
  return OUTCOMES.has(value.outcome) && finiteAtLeastZero(value.closedAgeMs)
    ? { ...request, closedAgeMs: value.closedAgeMs, outcome: value.outcome } : null;
}

function requestsOf(list, closed) {
  if (!Array.isArray(list) || list.length > MAX_ENTRIES) return null;
  const requests = list.map(value => requestOf(value, closed));
  return requests.every(Boolean) ? requests : null;
}

/**
 * The page's `requestDemand` of a net report, validated where it enters: types,
 * ranges, the caps on entries and path length, and an id that is its method,
 * path and attempt. An unknown stream state is `OTHER`. A stream's `stoppedFor` is kept only as
 * `seek-restatement` on a `STOPPED` stream; any other value, or the field on another state, is malformed.
 *
 * `link` is null for a request the page's ledger has recorded before it chose
 * a channel; the schedule does not read it. `cut` is what the page left out of
 * its lists for want of room (entries dropped from `open` and from `closed`, and
 * whether an `id` could repeat); a report that does not state it is malformed.
 *
 * @param {unknown} value
 * @returns {object | null} The kept snapshot, `{ available: false, reason }`
 *   when the page says it has none, or null when the report is malformed.
 */
export function requestDemandSnapshot(value) {
  if (!plain(value)) return null;
  if (value.available === false) return PAGE_REASONS.has(value.reason) ? { available: false, reason: value.reason } : null;
  if (value.available !== true || typeof value.epoch !== "string" || value.epoch.length === 0 ||
      value.epoch.length > MAX_ID_LENGTH || !Number.isFinite(value.snapshotAt) || cutOf(value.cut) === null ||
      !(value.forwardLimitSeconds === null || Number.isFinite(value.forwardLimitSeconds) && value.forwardLimitSeconds > 0) ||
      !plain(value.streams)) return null;
  const video = streamOf(value.streams.video);
  const audio = streamOf(value.streams.audio);
  const open = requestsOf(value.open, false);
  const closed = requestsOf(value.closed, true);
  if (video === undefined || audio === undefined || !open || !closed) return null;
  return { available: true, epoch: value.epoch, snapshotAt: value.snapshotAt,
    forwardLimitSeconds: value.forwardLimitSeconds, streams: { video, audio }, open, closed, cut: cutOf(value.cut) };
}

/** The segment names of an output that states none of its own (production passes `output.segmentFormat`; the grammar's owner is the format). */
const DEFAULT_FORMAT = Object.freeze({
  initFileName: FMP4_INIT_FILE_NAME,
  isSegmentFileName: name => SEGMENT_FILE_PATTERN.test(name),
  segmentIndexFromName: name => Number(SEGMENT_FILE_PATTERN.exec(name)?.[1] ?? -1)
});

const decoded = text => { try { return decodeURIComponent(text); } catch { return text; } };

function integerParam(params, name) {
  const text = params.get(name);
  return text !== null && /^\d{1,15}$/.test(text) ? Number(text) : null;
}

/**
 * Classify a reported path by the proxy's own route grammar
 * (`/transcode/:sessionId/:fileName`, `/transcode/:sessionId/v/:height/:fileName`,
 * `/transcode/:sessionId/a/:trackIndex/:fileName`, `/api/link-probe`,
 * `/api/transcode-sessions/:id/...`).
 *
 * @param {string} path - Pathname and query, as the page reports it.
 * @param {Array<{ sessionId: string, audioTrackIndex?: number | null,
 *   segmentFormat?: { initFileName: string | null, isSegmentFileName: (name: string) => boolean,
 *     segmentIndexFromName: (name: string) => number } }>} [outputs] - The forecast's outputs in track
 *   order. A soundtrack's files are under its picture's session id and `a/<audioTrackIndex>/`; a
 *   quality variant's files stand for the picture.
 * @returns {{ kind: "media" | "init" | "playlist" | "probe" | "control" | "other",
 *   trackIndex: number | null, index: number | null, generation: number | null, bytes?: number | null } | null}
 *   Null for a path that is not absolute.
 */
export function demandOfPath(path, outputs = []) {
  if (typeof path !== "string" || !path.startsWith("/")) return null;
  const at = path.indexOf("?");
  const parts = (at === -1 ? path : path.slice(0, at)).split("/").slice(1);
  const params = new URLSearchParams(at === -1 ? "" : path.slice(at + 1));
  const other = { kind: "other", trackIndex: null, index: null, generation: null };
  if (parts[0] === "api" && parts[1] === "link-probe" && parts.length === 2) {
    return { ...other, kind: "probe", bytes: integerParam(params, "bytes") };
  }
  if (parts[0] === "api" && parts[1] === "transcode-sessions" && parts.length === 4) {
    return CONTROL_ROUTES.has(parts[3]) ? { ...other, kind: "control" } : other;
  }
  if (parts[0] !== "transcode" || parts.length !== 3 && !(parts.length === 5 && (parts[2] === "v" || parts[2] === "a"))) {
    return other;
  }
  const sessionId = decoded(parts[1]);
  const audio = parts[2] === "a" && parts.length === 5 ? Number(parts[3]) : null;
  const fileName = decoded(parts.at(-1));
  const trackIndex = outputs.findIndex(output => output.sessionId === sessionId &&
    (audio === null ? output.audioTrackIndex === undefined || output.audioTrackIndex === null
      : output.audioTrackIndex === audio));
  const format = outputs[trackIndex]?.segmentFormat ?? DEFAULT_FORMAT;
  const known = trackIndex === -1 ? null : trackIndex;
  const generation = integerParam(params, "generation");
  if (format.initFileName !== null && fileName === format.initFileName) return { ...other, kind: "init", trackIndex: known };
  if (format.isSegmentFileName(fileName)) {
    return { kind: "media", trackIndex: known, index: format.segmentIndexFromName(fileName), generation };
  }
  if (fileName.endsWith(".m3u8")) return { ...other, kind: "playlist", trackIndex: known };
  return fileName === "warm" ? { ...other, kind: "control" } : other;
}

// Control routes whose answer the proxy writes with no body (204): `seek` (`routes/api/transcode-sessions/seek/post.js`),
// `net-report` (`net-report/post.js`) and `fragment-far` (`fragment-far/post.js`). Their size is 0 bytes (RFC 9110,
// 15.3.5), not a fact the page has to report. `release` answers `{ ok: true }` and is not in the set.
const NO_CONTENT_ROUTES = new Set(["seek", "net-report", "fragment-far"]);

/**
 * The route name of a control request's path, `/api/transcode-sessions/<id>/<route>` (a query is ignored); null for
 * any other shape, `/transcode/<id>/warm` included.
 *
 * @param {string} path
 * @returns {string | null}
 */
export function controlRouteOf(path) {
  if (typeof path !== "string") return null;
  const parts = path.split("?")[0].split("/");
  return parts.length === 5 && parts[0] === "" && parts[1] === "api" && parts[2] === "transcode-sessions" &&
    parts[3] !== "" && parts[4] !== "" ? parts[4] : null;
}

/**
 * The completed closed request a competing open request of `kind` is sized from: the newest (smallest
 * `closedAgeMs`) of its method, path without its query and kind. The one selection of {@link demandJobsOf}'s
 * final sizing branch and of {@link forecastReportOf}, so the closed request kept is the one the forecast takes.
 *
 * @param {object[]} closed - The report's closed requests.
 * @param {{ method: string, path: string }} request - The open request.
 * @param {string} kind - The open request's kind.
 * @param {object[]} outputs - The forecast's outputs, for the kind of each closed request.
 * @returns {object | null}
 */
export function newestCompletedTwin(closed, request, kind, outputs) {
  const route = `${request.method} ${request.path.split("?")[0]}`;
  return closed.filter(item => item.outcome === "completed" &&
    `${item.method} ${item.path.split("?")[0]}` === route && demandOfPath(item.path, outputs)?.kind === kind)
    .reduce((best, item) => !best || item.closedAgeMs < best.closedAgeMs ? item : best, null);
}

/**
 * The page's report as the forecast reads it (torrent-tv/meta#539, "kept-result-page-traffic"): without the open
 * requests of kind `other` (the page's log posts and any path the proxy's grammar does not name), and with, of the
 * closed requests, only the newest completed twin of each retained open request that {@link demandJobsOf} sizes
 * from the closed list (kind `control` of a route the proxy does not size itself, or `media` of a session that is none
 * of the outputs). A request whose
 * kind cannot be told stays: the forecast answers it as invalid. Pure: a new report, the argument unchanged, so the
 * stored report and the lines that log it keep every request.
 *
 * @param {object} report - A report as {@link requestDemandSnapshot} kept it.
 * @param {Array<{ sessionId: string, audioTrackIndex?: number | null, segmentFormat?: object }>} outputs - The
 *   forecast's outputs in track order, as {@link demandOfPath} reads them.
 * @returns {object} The report as it is when it is not available, else a report of the same fields with the cut
 *   `open` and `closed`.
 */
export function forecastReportOf(report, outputs = []) {
  if (report?.available !== true) return report;
  const open = report.open.filter(request => demandOfPath(request.path, outputs)?.kind !== "other");
  const twins = new Set();
  for (const request of open) {
    const path = demandOfPath(request.path, outputs);
    // The proxy sizes `seek`, `net-report`, `fragment-far` and `progress` itself (`demandJobsOf`): no twin is read.
    const route = path?.kind === "control" ? controlRouteOf(request.path) : null;
    const sizedByProxy = route !== null && (NO_CONTENT_ROUTES.has(route) || route === "progress");
    if (!sizedByProxy && (path?.kind === "control" || path?.kind === "media" && path.trackIndex === null)) {
      twins.add(newestCompletedTwin(report.closed, request, path.kind, outputs));
    }
  }
  return { ...report, open, closed: report.closed.filter(item => twins.has(item)) };
}

/**
 * Jobs per release class, for the forecast's `demand.jobs`.
 *
 * @param {Array<{ delivered?: boolean, release: { kind: string } }>} jobs
 * @param {number} open - Requests the page reports open.
 */
export function jobCountsOf(jobs, open) {
  const counts = { open, released: 0, chained: 0, now: 0, dependency: 0, gated: 0, unknown: 0, completed: 0 };
  for (const job of jobs) counts[job.delivered ? "completed" : job.release.kind] += 1;
  return counts;
}

function contiguousForward(ranges, position) {
  let end = position;
  const sorted = ranges.filter(range => Number.isFinite(range?.start) && Number.isFinite(range?.end))
    .sort((left, right) => left.start - right.start);
  for (const range of sorted) {
    if (range.start <= end && range.end > end) end = range.end;
  }
  return end - position;
}

const held = (ranges, segment) => ranges.some(range => range.start <= segment.startSeconds && range.end >= segment.endSeconds);

/** Whether a request of viewing `value` is of the current viewing: an earlier viewing's is competing demand. */
const currentViewing = (value, generation) => value === null || !Number.isSafeInteger(generation) || value >= generation;

/** The stream states in which the page's loader has a fragment (`sn`) it is loading or has received. */
const LOADING_STATES = new Set(["FRAG_LOADING", "PARSING", "PARSED"]);

/**
 * The fragment each track's stream loads next, and who says so (design, section 5, "Who owns k"). The page's
 * loader owns it whenever the page names a fragment: the index of the stream's open media request of the
 * current viewing, else the `sn` of a stream that is `FRAG_LOADING`, `PARSING` or `PARSED`. The forecast's held
 * test (`heldTestIndex` of the track) names it only for a stream the page names none for. When the open request
 * and a `FRAG_LOADING` stream's `sn` name different fragments the page contradicts itself and neither is chosen.
 *
 * @param {object} input
 * @param {object | undefined} input.report - The viewer's `requestDemand` as {@link requestDemandSnapshot} kept it;
 *   one that is not available names nothing, so the held test's reading stands.
 * @param {Array<{ outputIndex?: number, sessionId: string, audioTrackIndex?: number | null, segmentFormat?: object,
 *   heldTestIndex?: number | null }>} input.tracks - The tracks as {@link demandJobsOf} reads them.
 * @param {number | null} [input.generation] - The viewer's current viewing.
 * @returns {Array<{ index: number | null, source: "page" | "held-test", state: string | null, sn: number | null,
 *   openIndex: number | null } | { unavailable: { detail: "loader-disagrees", pageSn: number, openIndex: number,
 *   state: string, sn: number } }>} One entry per track.
 */
export function loaderFragmentOf({ report, tracks = [], generation = null } = {}) {
  const usable = report?.available === true;
  const outputs = tracks.map(({ sessionId, audioTrackIndex, segmentFormat }) => ({ sessionId, audioTrackIndex, segmentFormat }));
  const paths = usable && Array.isArray(report.open) ? report.open.map(request => demandOfPath(request.path, outputs)) : [];
  return tracks.map((track, trackIndex) => {
    const stream = usable ? report.streams?.[STREAM_NAMES[track.outputIndex ?? trackIndex] ?? "audio"] ?? null : null;
    const state = stream?.state ?? null;
    const sn = stream?.sn ?? null;
    const asked = paths.find(path => path?.trackIndex === trackIndex && path.kind === "media" &&
      currentViewing(path.generation, generation));
    const openIndex = asked ? asked.index : null;
    const said = { state, sn, openIndex };
    if (openIndex !== null) {
      return state === "FRAG_LOADING" && sn !== null && sn !== openIndex
        ? { unavailable: { detail: "loader-disagrees", pageSn: sn, openIndex, state, sn } }
        : { index: openIndex, source: "page", ...said };
    }
    return sn !== null && LOADING_STATES.has(state) ? { index: sn, source: "page", ...said }
      : { index: track.heldTestIndex ?? null, source: "held-test", ...said };
  });
}

/**
 * The next fragment the track's stream asks for: the page's loader's (`loader`, from {@link loaderFragmentOf}),
 * else the forecast's held-test reading. The forecast always states that as `heldTestIndex`: the first piece,
 * other than one ending within the player's seek tolerance of the position, that its own test of what the page
 * holds does not count as held (`pieceHeld` of `playback-readiness.js`: the piece's served ranges against the
 * page's ranges read with the report's error and the seek tolerance), because a fragment's served timestamps
 * differ from its nominal boundaries. A caller that states neither (the unit tests of this module) gets the first
 * fragment that ends after the position and that the page's ranges contain, compared with the nominal bounds in
 * the playlist's own seconds.
 */
function requiredOf(track, positionSeconds) {
  const segments = Array.isArray(track.segments) ? track.segments : [];
  const named = track.loader ? track.loader.index : track.heldTestIndex;
  if (named !== undefined) {
    return named === null ? null : segments.find(segment => segment.index === named) ?? null;
  }
  const ranges = Array.isArray(track.clientRanges) ? track.clientRanges : [];
  return segments.find(segment => segment.endSeconds > positionSeconds && !held(ranges, segment)) ?? null;
}

/**
 * The jobs numbered in the order the page released them. The link serves, of the jobs eligible together, the one
 * with the lowest `order`; a release before the report is eligible at 0 whatever its age, so the age must be in
 * `order`: the link serves the earliest released request when it becomes free. A job with no reported release
 * (`chained`, `now`, `dependency`, `gated`) comes after the released ones, and ties keep the order given, so
 * the jobs of one stream keep theirs.
 *
 * @param {Array<{ release: { kind: string, at?: number }, order: number }>} jobs
 * @returns {object[]} The same jobs, sorted, each with its new `order`.
 */
export function inReleaseOrder(jobs) {
  const releasedAt = job => job.release.kind === "released" ? job.release.at : Number.POSITIVE_INFINITY;
  const given = new Map(jobs.map((job, index) => [job, index]));
  jobs.sort((left, right) => releasedAt(left) === releasedAt(right) ? given.get(left) - given.get(right)
    : releasedAt(left) < releasedAt(right) ? -1 : 1);
  jobs.forEach((job, order) => { job.order = order; });
  return jobs;
}

/** A fragment's size in bits and whether it is the file's own figure; null when neither it nor a rate is known. */
function fragmentBitsOf(track, segment) {
  const bytes = sizeOf(track.segmentSizesBytes, segment.index);
  if (bytes > 0) return { bits: bytes * 8, exact: true };
  const bits = Number(track.bitsPerMediaSecond) * (segment.endSeconds - segment.startSeconds);
  return bits > 0 ? { bits, exact: false } : null;
}

const positiveBytes = value => Number.isFinite(value) && value > 0 ? value : null;
// A playlist the proxy synthesises as empty text has a size of zero bytes: a known size, not a missing one.
const knownBytes = value => Number.isFinite(value) && value >= 0 ? value : null;

/**
 * The jobs the page's reported requests make of the link, and what its
 * release facts say of each stream's next fragment.
 *
 * Release classes of a stream's next required fragment: `released` (an open
 * request for it), `chained` (the stream is still processing its previous
 * fragment), `now` (the stream is idle below the forward limit and asks at
 * once), `dependency` (the stream waits for its playlist), `gated` (idle at the
 * forward limit: not asked for until playback advances, so not placed and
 * named). A release the page did not report is unknown and the demand is
 * unavailable.
 *
 * @param {object} input
 * @param {object | undefined} input.report - The viewer's `requestDemand` as {@link requestDemandSnapshot} kept it.
 * @param {{ epoch?: string }} [input.capture] - The buffer capture the report came with.
 * @param {Array<{ id: string, outputIndex?: number, sessionId: string, audioTrackIndex?: number | null,
 *   segmentFormat?: object, initFacts: { alternative: string, bytes: number | null, readyAtSeconds: number | null } | null,
 *   playlistBytes: number | null, segmentSizesBytes: Map<number, number> | object,
 *   segments: Array<{ index: number, startSeconds: number, endSeconds: number }>,
 *   clientRanges?: Array<{ start: number, end: number }> | null, bitsPerMediaSecond?: number,
 *   loader?: ReturnType<typeof loaderFragmentOf>[number], heldTestIndex?: number | null,
 *   forwardSeconds?: number }>} input.tracks - `loader` is what {@link loaderFragmentOf} said of the track: the
 *   fragment the stream asks for next, named by the page or by the held test. `heldTestIndex` is the index of
 *   the fragment the forecast's own test of what the page holds names (null: none); without a `loader` it is the
 *   fragment taken, and it is said beside every release that cannot be placed. `forwardSeconds` is what the page
 *   holds ahead without a gap, when the caller reads it in exact time. Without `loader` and `heldTestIndex` the
 *   fragment and `forwardSeconds` are read from `clientRanges`. `outputIndex` 0 is the picture's stream, 1 the
 *   soundtrack's; absent, the track's position.
 * @param {number} input.positionSeconds
 * @param {number | null} [input.generation] - The viewer's current viewing.
 * @param {number} [input.receivedAtAgeMs] - How long ago the proxy received the report.
 * @param {number | null} [input.seekAnsweredAgeMs] - How long ago the proxy answered the `/seek` of the viewer's
 *   current generation; null when it answered none. A stream the page stopped for that seek is released then.
 * @param {{ progress?: number | null }} [input.controlAnswerBytes] - The size in bytes of the proxy's latest progress
 *   answer to the viewer, null before the first: an open progress request is sized by it.
 * @returns {{ jobs: object[], streams: object[], unmodeled: object[],
 *   unavailable: { reason: string } | null, summary: object }} A media job's `readyAt` is 0: when
 *   production completes is the caller's to say. `unavailable` names why no demand can be scheduled.
 */
export function demandJobsOf({ report, capture, tracks = [], positionSeconds = 0, generation = null,
  receivedAtAgeMs = 0, seekAnsweredAgeMs = null, controlAnswerBytes = {} } = {}) {
  const unmodeled = [UNMODELED_CONTROL];
  const summary = { futureDemand: [], unmodeled, init: [], jobs: jobCountsOf([], 0), report: null, overlap: [] };
  const unavailable = (reason, detail = {}) => ({ jobs: [], streams: [], unmodeled, summary,
    unavailable: { reason, ...detail } });
  if (!report || report.available !== true) return unavailable("request-demand-unavailable");
  const open = Array.isArray(report.open) ? report.open : [];
  const closed = Array.isArray(report.closed) ? report.closed : [];
  const cut = report.cut;
  summary.report = { open: open.length, closed: closed.length, cut: { ...cut } };
  // The page says what it left out per list. A cut of `open` may hide a live request and a cut of the identity map
  // may repeat an `id`; a cut of `closed` is history trimmed, which can only remove a size (design, "What a cut means").
  if (cut.open > 0) return unavailable("request-demand-invalid", { detail: "open-cut", entries: open.length, cut: cut.open });
  if (cut.identity) return unavailable("request-demand-invalid", { detail: "identity-cut" });
  if (capture?.epoch !== report.epoch) return unavailable("request-demand-invalid", { detail: "capture-epoch-mismatch" });
  const ids = new Set();
  for (const request of [...open, ...closed]) {
    if (ids.has(request.id)) return unavailable("request-demand-invalid", { detail: "duplicate-id", id: request.id });
    ids.add(request.id);
  }

  const outputs = tracks.map(({ sessionId, audioTrackIndex, segmentFormat }) => ({ sessionId, audioTrackIndex, segmentFormat }));
  const requests = open.map(request => ({ request, path: demandOfPath(request.path, outputs) }));
  // Two open requests of one method and path: a media, init or playlist request is made again only after the
  // earlier attempt ended, so two open are a capture that contradicts itself; the page's independent loops make
  // two control or probe requests at once, each its own job (design, section 14, D3). An `other` request is no
  // job: the forecast's report has none (`forecastReportOf`), and one that arrives is said, after the route check.
  const openByRoute = new Map();
  for (const { request, path } of requests) {
    const route = `${request.method} ${request.path}`;
    const kind = path?.kind ?? "other";
    const seen = openByRoute.get(route);
    if (!seen) {
      openByRoute.set(route, { kind, open: 1 });
    } else if (kind === "control" || kind === "probe") {
      seen.open += 1;
    } else {
      return unavailable("request-demand-invalid", { detail: "open-route-twice", id: request.id });
    }
  }
  const unread = requests.find(({ path }) => (path?.kind ?? "other") === "other");
  if (unread) return unavailable("request-demand-invalid", { detail: "other-in-report", id: unread.request.id });
  summary.overlap = [...openByRoute].filter(([, row]) => row.open > 1).map(([route, { kind, open: count }]) =>
    ({ kind, route, open: count }));
  const releaseAt = ageMs => 0 - (ageMs + Math.max(0, receivedAtAgeMs)) / 1000;
  const claimed = new Set();
  const jobs = [];
  const streams = [];
  const trackJobs = [];
  let gated = 0;

  for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
    const track = tracks[trackIndex];
    const name = STREAM_NAMES[track.outputIndex ?? trackIndex] ?? "audio";
    const stream = report.streams?.[name] ?? null;
    const heldTest = track.heldTestIndex === undefined ? {} : { heldTestIndex: track.heldTestIndex };
    if (track.loader?.unavailable) {
      return unavailable("request-release-unavailable", { track: track.id, ...track.loader.unavailable, ...heldTest });
    }
    const required = requiredOf(track, positionSeconds);
    const facts = track.initFacts ?? null;
    if (facts) {
      summary.init.push({ track: track.id, alternative: facts.alternative, bytes: facts.bytes ?? null,
        readyAtSeconds: facts.readyAtSeconds ?? null });
    }
    const fact = { track: track.id, stream: name, state: stream?.state ?? null, sn: stream?.sn ?? null,
      required: required?.index ?? null, class: "none", ...(stream?.stoppedFor ? { stoppedFor: stream.stoppedFor } : {}) };
    streams.push(fact);
    if (!required) {
      // A fragment the page names that the playlist does not list cannot be sized or placed: said, never skipped.
      if (track.loader && Number.isInteger(track.loader.index)) {
        return unavailable("request-release-unavailable", { track: track.id, state: stream?.state ?? null,
          sn: stream?.sn ?? null, segment: track.loader.index, detail: "loader-fragment-unknown", ...heldTest });
      }
      continue;
    }
    const named = { track: track.id, state: stream?.state ?? null, segment: required.index };
    // What the page and the held test said, beside a release that cannot be placed: the line says which stopped it.
    const releaseNamed = { ...named, sn: stream?.sn ?? null, openIndex: track.loader?.openIndex ?? null, ...heldTest };
    const mine = requests.filter(({ path }) => path?.trackIndex === trackIndex);
    const media = mine.filter(({ path }) => path.kind === "media" && currentViewing(path.generation, generation));
    if (media.length > 1) {
      return unavailable("request-demand-invalid", { detail: "two-media-open-on-stream", track: track.id });
    }
    const size = fragmentBitsOf(track, required);
    if (!size) return unavailable("segment-size-unavailable", named);

    // The fragment's own request, or the stream state that says when it will ask.
    let release;
    let waitsFor = null;
    let received = 0;
    let delivered = false;
    let requestId = null;
    const [asked] = media;
    if (asked) {
      if (asked.path.index !== required.index) return unavailable("request-release-unavailable", releaseNamed);
      claimed.add(asked.request.id);
      requestId = asked.request.id;
      received = asked.request.receivedBytes;
      release = { kind: "released", at: releaseAt(asked.request.releasedAgeMs) };
    } else if (!stream) {
      return unavailable("request-release-unavailable", releaseNamed);
    } else if (stream.state === "FRAG_LOADING" && stream.sn === required.index && stream.releasedAgeMs !== null) {
      release = { kind: "released", at: releaseAt(stream.releasedAgeMs) };
    } else if ((stream.state === "PARSING" || stream.state === "PARSED") && stream.sn === required.index) {
      // Every byte has arrived: the fragment is on the page's processing queue and is no more link work.
      delivered = true;
      release = { kind: "released", at: 0 };
    } else if (stream.state === "WAITING_INIT_PTS" && stream.sn === required.index) {
      // The fragment's bytes arrived before the picture's first timestamps: the page holds them and demuxes them when the
      // picture is parsed. It is no link work; the picture's own job is scheduled as it is.
      delivered = true;
      release = { kind: "released", at: 0 };
    } else if ((stream.state === "PARSING" || stream.state === "PARSED") && stream.sn !== null &&
        stream.sn < required.index) {
      release = { kind: "chained", at: 0 };
    } else if (stream.state === "STOPPED" && stream.stoppedFor === SEEK_RESTATEMENT) {
      // The page stopped the stream for a seek and starts it again when the proxy's `/seek` answer arrives: it asks
      // then, not gated by the forward limit. The proxy owns when it answered; the page owns why it stopped.
      if (!Number.isFinite(seekAnsweredAgeMs)) {
        return unavailable("request-release-unavailable", { ...releaseNamed, detail: "seek-answer-unknown" });
      }
      release = { kind: "released", at: -(seekAnsweredAgeMs / 1000) };
    } else if (stream.state === "IDLE" && Number.isFinite(report.forwardLimitSeconds)) {
      const forward = Number.isFinite(track.forwardSeconds) ? track.forwardSeconds
        : contiguousForward(Array.isArray(track.clientRanges) ? track.clientRanges : [], positionSeconds);
      release = forward < report.forwardLimitSeconds ? { kind: "now" } : { kind: "gated" };
    } else if (stream.state === "WAITING_LEVEL" || stream.state === "WAITING_TRACK") {
      const playlist = mine.find(({ path }) => path.kind === "playlist");
      const bytes = knownBytes(track.playlistBytes);
      if (!playlist || bytes === null) return unavailable("playlist-release-unavailable", named);
      if (playlist.request.receivedBytes > bytes) {
        return unavailable("request-demand-inconsistent", { id: playlist.request.id, kind: "playlist", track: track.id });
      }
      claimed.add(playlist.request.id);
      waitsFor = { id: playlist.request.id, kind: "playlist", stream: null, track: track.id, segment: null, order: 0,
        sizeBits: (bytes - playlist.request.receivedBytes) * 8, readyAt: 0,
        release: { kind: "released", at: releaseAt(playlist.request.releasedAgeMs) }, competing: false,
        linkId: LINK_ID, link: playlist.request.link };
      release = { kind: "dependency", after: waitsFor.id };
    } else {
      return unavailable("request-release-unavailable", releaseNamed);
    }
    fact.class = delivered ? "completed" : release.kind;
    if (release.kind === "gated") {
      gated += 1;
      summary.futureDemand.push({ kind: "playback-gated-release", track: track.id, fromSeconds: required.startSeconds });
      continue;
    }
    if (size.exact && received * 8 > size.bits) {
      return unavailable("request-demand-inconsistent", { id: requestId, kind: "media", track: track.id });
    }

    // The init is requested with the first fragment, outside the stream's chain, and shares the link.
    let init = null;
    if (facts && facts.alternative !== "retained" && !delivered) {
      const bytes = positiveBytes(facts.bytes);
      if (bytes === null) {
        return unavailable("init-size-unavailable", { track: track.id, alternative: facts.alternative,
          readyAtSeconds: facts.readyAtSeconds ?? null });
      }
      const initAsked = mine.find(({ path }) => path.kind === "init");
      const initReceived = initAsked?.request.receivedBytes ?? 0;
      if (initReceived > bytes) {
        return unavailable("request-demand-inconsistent", { id: initAsked.request.id, kind: "init", track: track.id });
      }
      if (initAsked) claimed.add(initAsked.request.id);
      init = { id: initAsked?.request.id ?? `init ${track.id}`, kind: "init", stream: null, track: track.id,
        segment: null, order: 0, sizeBits: (bytes - initReceived) * 8, readyAt: facts.readyAtSeconds ?? 0,
        release: initAsked ? { kind: "released", at: releaseAt(initAsked.request.releasedAgeMs) } : release,
        ...(waitsFor && !initAsked ? { after: [waitsFor.id] } : {}),
        competing: false, linkId: LINK_ID, link: initAsked?.request.link ?? null };
    }
    const job = { id: requestId ?? `media ${track.id} #${required.index}`, kind: "media", stream: track.id,
      track: track.id, segment: required.index, order: 0, sizeBits: delivered ? 0 : Math.max(0, size.bits - received * 8),
      readyAt: 0, release, ...(waitsFor ? { after: [waitsFor.id] } : {}),
      ...(init ? { completeAfter: [init.id] } : {}), ...(delivered ? { delivered: true } : {}),
      competing: false, linkId: LINK_ID, link: asked?.request.link ?? null };
    trackJobs.push(...[waitsFor, init, job].filter(Boolean));
  }

  // Every other open request is the viewer's traffic on the same link, whichever channel it left on.
  const competing = [];
  for (const { request, path } of requests) {
    if (claimed.has(request.id)) continue;
    const kind = path.kind;
    const track = tracks[path.trackIndex ?? -1] ?? null;
    let bits = null;
    let exact = true;
    let fromClosed = false;
    if (kind === "media" && track) {
      const segment = (track.segments ?? []).find(candidate => candidate.index === path.index);
      const known = segment ? fragmentBitsOf(track, segment) : null;
      bits = known?.bits ?? null;
      exact = known?.exact ?? true;
    } else if (kind === "init") {
      bits = positiveBytes(track?.initFacts?.bytes) === null ? null : track.initFacts.bytes * 8;
    } else if (kind === "playlist") {
      bits = knownBytes(track?.playlistBytes) === null ? null : track.playlistBytes * 8;
    } else if (kind === "probe") {
      bits = positiveBytes(path.bytes) === null ? null : path.bytes * 8;
    } else {
      const route = kind === "control" ? controlRouteOf(request.path) : null;
      exact = false;
      if (route !== null && NO_CONTENT_ROUTES.has(route)) {
        bits = 0;
      } else if (route === "progress") {
        // The proxy's own latest answer to this viewer: the proxy owns its size.
        const bytes = controlAnswerBytes?.progress;
        bits = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes * 8 : null;
      } else {
        // The newest completed request of the same route is this one's size, an upper bound. 0 bytes is a measured size.
        const newest = newestCompletedTwin(closed, request, kind, outputs);
        bits = newest ? newest.receivedBytes * 8 : null;
        fromClosed = true;
      }
    }
    const named = { id: request.id, kind, track: track?.id ?? null };
    // The record this size was to come from may be one the page cut from its `closed` list: said, so the line says why.
    if (bits === null) {
      return unavailable("competing-demand-size-unavailable", { ...named, ...(fromClosed && cut.closed > 0 ? { closedCut: cut.closed } : {}) });
    }
    if (exact && request.receivedBytes * 8 > bits) return unavailable("request-demand-inconsistent", named);
    const remaining = Math.max(0, bits - request.receivedBytes * 8);
    competing.push({ id: request.id, kind, stream: null, track: track?.id ?? null, segment: path.index ?? null,
      order: 0, sizeBits: remaining, readyAt: 0, release: { kind: "released", at: releaseAt(request.releasedAgeMs) },
      ...(remaining === 0 ? { delivered: true } : {}), competing: true, linkId: LINK_ID, link: request.link });
  }

  jobs.push(...competing, ...trackJobs);
  inReleaseOrder(jobs);
  summary.jobs = jobCountsOf(jobs, open.length);
  summary.jobs.gated += gated;
  return { jobs, streams, unmodeled, unavailable: null, summary };
}
