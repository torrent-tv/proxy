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
// The hls.js 1.7.5 stream states the wire names; the page sends any other as `OTHER`.
const STATES = new Set(["IDLE", "FRAG_LOADING", "PARSING", "PARSED", "WAITING_LEVEL", "STOPPED", "ERROR", "ENDED", "OTHER"]);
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
  return { state: STATES.has(value.state) ? value.state : "OTHER", sn: value.sn, releasedAgeMs: value.releasedAgeMs };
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
 * path and attempt. An unknown stream state is `OTHER`.
 *
 * `link` is null for a request the page's ledger has recorded before it chose
 * a channel; the schedule does not read it.
 *
 * @param {unknown} value
 * @returns {object | null} The kept snapshot, `{ available: false, reason }`
 *   when the page says it has none, or null when the report is malformed.
 */
export function requestDemandSnapshot(value) {
  if (!plain(value)) return null;
  if (value.available === false) return PAGE_REASONS.has(value.reason) ? { available: false, reason: value.reason } : null;
  if (value.available !== true || typeof value.epoch !== "string" || value.epoch.length === 0 ||
      value.epoch.length > MAX_ID_LENGTH || !Number.isFinite(value.snapshotAt) || typeof value.truncated !== "boolean" ||
      !(value.forwardLimitSeconds === null || Number.isFinite(value.forwardLimitSeconds) && value.forwardLimitSeconds > 0) ||
      !plain(value.streams)) return null;
  const video = streamOf(value.streams.video);
  const audio = streamOf(value.streams.audio);
  const open = requestsOf(value.open, false);
  const closed = requestsOf(value.closed, true);
  if (video === undefined || audio === undefined || !open || !closed) return null;
  return { available: true, epoch: value.epoch, snapshotAt: value.snapshotAt,
    forwardLimitSeconds: value.forwardLimitSeconds, streams: { video, audio }, open, closed,
    truncated: value.truncated };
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

/**
 * The next fragment the track's stream asks for. The forecast always states it as `requiredIndex`: the first
 * piece, other than one ending within the player's seek tolerance of the position, that its own test of what
 * the page holds does not count as held (`pieceHeld` of `playback-readiness.js`:
 * the piece's served ranges against the page's ranges read with the report's error and the seek tolerance),
 * because a fragment's served timestamps differ from its nominal boundaries. A caller that states none (the
 * unit tests of this module) gets the first fragment that ends after the position and that the page's ranges
 * contain, compared with the nominal bounds in the playlist's own seconds.
 */
function requiredOf(track, positionSeconds) {
  const segments = Array.isArray(track.segments) ? track.segments : [];
  if (track.requiredIndex !== undefined) {
    return track.requiredIndex === null ? null : segments.find(segment => segment.index === track.requiredIndex) ?? null;
  }
  const ranges = Array.isArray(track.clientRanges) ? track.clientRanges : [];
  return segments.find(segment => segment.endSeconds > positionSeconds && !held(ranges, segment)) ?? null;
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
 *   requiredIndex?: number | null, forwardSeconds?: number }>} input.tracks - `requiredIndex` is the index of the
 *   fragment the stream asks for next (null: none) in the forecast's own reading; `forwardSeconds` is what the
 *   page holds ahead without a gap, when the caller reads it in exact time. Without them both are read from
 *   `clientRanges`. `outputIndex` 0 is the
 *   picture's stream, 1 the soundtrack's; absent, the track's position.
 * @param {number} input.positionSeconds
 * @param {number | null} [input.generation] - The viewer's current viewing.
 * @param {number} [input.receivedAtAgeMs] - How long ago the proxy received the report.
 * @returns {{ jobs: object[], streams: object[], unmodeled: object[],
 *   unavailable: { reason: string } | null, summary: object }} A media job's `readyAt` is 0: when
 *   production completes is the caller's to say. `unavailable` names why no demand can be scheduled.
 */
export function demandJobsOf({ report, capture, tracks = [], positionSeconds = 0, generation = null,
  receivedAtAgeMs = 0 } = {}) {
  const unmodeled = [UNMODELED_CONTROL];
  const summary = { futureDemand: [], unmodeled, init: [], jobs: jobCountsOf([], 0) };
  const unavailable = (reason, detail = {}) => ({ jobs: [], streams: [], unmodeled, summary,
    unavailable: { reason, ...detail } });
  if (!report || report.available !== true) return unavailable("request-demand-unavailable");
  const open = Array.isArray(report.open) ? report.open : [];
  const closed = Array.isArray(report.closed) ? report.closed : [];
  if (report.truncated === true || capture?.epoch !== report.epoch) {
    return unavailable("request-demand-invalid", { detail: report.truncated === true ? "truncated" : "capture-epoch-mismatch" });
  }
  const ids = new Set();
  const routes = new Set();
  for (const request of [...open, ...closed]) {
    if (ids.has(request.id)) return unavailable("request-demand-invalid", { detail: "duplicate-id", id: request.id });
    ids.add(request.id);
  }
  for (const request of open) {
    const route = `${request.method} ${request.path}`;
    if (routes.has(route)) return unavailable("request-demand-invalid", { detail: "open-route-twice", id: request.id });
    routes.add(route);
  }

  const outputs = tracks.map(({ sessionId, audioTrackIndex, segmentFormat }) => ({ sessionId, audioTrackIndex, segmentFormat }));
  const requests = open.map(request => ({ request, path: demandOfPath(request.path, outputs) }));
  const releaseAt = ageMs => 0 - (ageMs + Math.max(0, receivedAtAgeMs)) / 1000;
  const currentViewing = value => value === null || !Number.isSafeInteger(generation) || value >= generation;
  const claimed = new Set();
  const jobs = [];
  const streams = [];
  const trackJobs = [];
  let gated = 0;

  for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
    const track = tracks[trackIndex];
    const name = STREAM_NAMES[track.outputIndex ?? trackIndex] ?? "audio";
    const stream = report.streams?.[name] ?? null;
    const required = requiredOf(track, positionSeconds);
    const facts = track.initFacts ?? null;
    if (facts) {
      summary.init.push({ track: track.id, alternative: facts.alternative, bytes: facts.bytes ?? null,
        readyAtSeconds: facts.readyAtSeconds ?? null });
    }
    const fact = { track: track.id, stream: name, state: stream?.state ?? null, sn: stream?.sn ?? null,
      required: required?.index ?? null, class: "none" };
    streams.push(fact);
    if (!required) continue;
    const named = { track: track.id, state: stream?.state ?? null, segment: required.index };
    const mine = requests.filter(({ path }) => path?.trackIndex === trackIndex);
    const media = mine.filter(({ path }) => path.kind === "media" && currentViewing(path.generation));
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
      if (asked.path.index !== required.index) return unavailable("request-release-unavailable", named);
      claimed.add(asked.request.id);
      requestId = asked.request.id;
      received = asked.request.receivedBytes;
      release = { kind: "released", at: releaseAt(asked.request.releasedAgeMs) };
    } else if (!stream) {
      return unavailable("request-release-unavailable", named);
    } else if (stream.state === "FRAG_LOADING" && stream.sn === required.index && stream.releasedAgeMs !== null) {
      release = { kind: "released", at: releaseAt(stream.releasedAgeMs) };
    } else if ((stream.state === "PARSING" || stream.state === "PARSED") && stream.sn === required.index) {
      // Every byte has arrived: the fragment is on the page's processing queue and is no more link work.
      delivered = true;
      release = { kind: "released", at: 0 };
    } else if ((stream.state === "PARSING" || stream.state === "PARSED") && stream.sn !== null &&
        stream.sn < required.index) {
      release = { kind: "chained", at: 0 };
    } else if (stream.state === "IDLE" && Number.isFinite(report.forwardLimitSeconds)) {
      const forward = Number.isFinite(track.forwardSeconds) ? track.forwardSeconds
        : contiguousForward(Array.isArray(track.clientRanges) ? track.clientRanges : [], positionSeconds);
      release = forward < report.forwardLimitSeconds ? { kind: "now" } : { kind: "gated" };
    } else if (stream.state === "WAITING_LEVEL") {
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
      return unavailable("request-release-unavailable", named);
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
    const kind = path?.kind ?? "other";
    const track = tracks[path?.trackIndex ?? -1] ?? null;
    let bits = null;
    let exact = true;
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
      // The newest completed request of the same route is this one's size, an upper bound.
      const route = `${request.method} ${request.path.split("?")[0]}`;
      const newest = closed.filter(item => item.outcome === "completed" &&
        `${item.method} ${item.path.split("?")[0]}` === route && demandOfPath(item.path, outputs)?.kind === kind)
        .reduce((best, item) => !best || item.closedAgeMs < best.closedAgeMs ? item : best, null);
      // 0 bytes is a measured size: net-report, seek and release answer 204.
      bits = newest ? newest.receivedBytes * 8 : null;
      exact = false;
    }
    const named = { id: request.id, kind, track: track?.id ?? null };
    if (bits === null) return unavailable("competing-demand-size-unavailable", named);
    if (exact && request.receivedBytes * 8 > bits) return unavailable("request-demand-inconsistent", named);
    const remaining = Math.max(0, bits - request.receivedBytes * 8);
    competing.push({ id: request.id, kind, stream: null, track: track?.id ?? null, segment: path?.index ?? null,
      order: 0, sizeBits: remaining, readyAt: 0, release: { kind: "released", at: releaseAt(request.releasedAgeMs) },
      ...(remaining === 0 ? { delivered: true } : {}), competing: true, linkId: LINK_ID, link: request.link });
  }

  jobs.push(...competing, ...trackJobs);
  jobs.forEach((job, order) => { job.order = order; });
  summary.jobs = jobCountsOf(jobs, open.length);
  summary.jobs.gated += gated;
  return { jobs, streams, unmodeled, unavailable: null, summary };
}
