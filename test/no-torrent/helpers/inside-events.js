/**
 * @file The messages inside the programs as a check writes them: those of the
 * proxy's two threads, the answers to each question, those of the server and its
 * cache worker, and the page's own events (torrent-tv/meta#574, OpenSpec change
 * `threads-in-envelopes`, design.md "The kinds", "The server's cache worker" and
 * "The page's events").
 *
 * Written from the specification and without `contract/inside.js`. No thread, no
 * torrent.
 */

import { randomUUID } from "node:crypto";

import { PREFIX } from "./contract-events.js";

export const MAIN_THREAD = "/threads/main";
export const TORRENT_THREAD = "/threads/torrent";
export const CACHE_THREAD = "/threads/cache";

const SOURCE_KEY = "torrent:e62576f738aed82a5b68997264e9f8f3590a5b6b";
const FILE = { sourceKey: SOURCE_KEY, fileIndex: 2 };
const TOKEN = "0b9c1d2e-3f40-4a51-8b62-7c83d94ea5f6";
const CHECKPOINT = { capture: "6d55e226-f34b-4dd7-b2a7-f6287ffeebff", checkpoint: "50325dd2-fc14-4a63-84e8-66f391b42774", page: "page-a", phase: "start" };
const CAPTURE = { owner: "torrent-worker", clock: "performance", clockEpoch: 1766588400000.5, startedAt: 10.5, completedAt: 11, revision: 4, validity: "unknown", unknownReason: "source-not-ready" };

/** The pointers of `names` under `base`. */
const under = (base, ...names) => names.map((name) => `${base}/${name}`);

/**
 * `data`: a valid one with every field. `optional`: pointers of the fields that
 * may be left out. `open`: pointers of the objects that are described elsewhere,
 * whose own fields are not looked into. `any`: pointers of the fields that take
 * every JSON type. `answers`: it names the message it answers, cancels or
 * acknowledges in `causationid`.
 *
 * @typedef {{ data: any, optional?: string[], open?: string[], any?: string[], answers?: boolean }} Sample
 */

/** Main thread to torrent thread. @type {Record<string, Sample>} */
export const FROM_MAIN = {
  "trace-checkpoint": { data: CHECKPOINT },
  "add-source": {
    data: { sourceKey: SOURCE_KEY, sourceType: "torrent", source: "ZDg6YW5ub3VuY2U=", trace: true, actualContexts: [{}], traceSource: TOKEN, openingLink: TOKEN, openingContext: {} },
    optional: under("/data", "trace", "actualContexts", "traceSource", "openingLink", "openingContext"),
    open: under("/data", "actualContexts/0", "openingContext")
  },
  "trace-demand": {
    data: { sourceKey: SOURCE_KEY, contexts: [{}], detach: false, traceSource: TOKEN, opening: {} },
    optional: under("/data", "contexts", "detach", "traceSource", "opening"),
    open: under("/data", "contexts/0", "opening")
  },
  "file-stats": { data: { ...FILE, forecast: true }, optional: ["/data/forecast"] },
  "torrent-totals": { data: {} },
  "held-torrents": { data: {} },
  "priority-map": {
    data: {
      ...FILE,
      zones: [{ byteStart: 0, byteEnd: 4095, priority: 87.5, urgent: true, behind: false, deferred: false, deadlineAt: 1766588400000.5, standing: true, downloadOnly: true, requestId: "encode:1", order: 1 }],
      durationSeconds: 7130.4, postedAt: 12.5, mapWork: { relatedJob: TOKEN, relatedJobOwner: TOKEN }, mapDemands: [{}], observeOnly: true
    },
    optional: [...under("/data", "durationSeconds", "postedAt", "mapWork", "mapDemands", "observeOnly"),
      ...under("/data/zones/0", "priority", "urgent", "behind", "deferred", "deadlineAt", "standing", "downloadOnly", "requestId", "order")],
    open: ["/data/mapDemands/0"]
  },
  "download-rate": { data: { bytesPerSecond: 1e7, because: "two encoders" } },
  "speculative-hold": { data: { held: true, because: "an encoder" } },
  "read-range": { data: { ...FILE, start: 0, end: 99 } },
  "cancel-read": { data: {}, answers: true },
  "held-ranges": { data: { ...FILE } },
  "read-held": { data: { ...FILE, start: 0, end: 99 } },
  "read-held-ranges": { data: { ...FILE, ranges: [[0, 99], [200, 299]], maxBytes: 200 } },
  "acquire-whole-file": { data: { ...FILE } },
  "release-whole-file": { data: { token: TOKEN, isGone: true }, optional: ["/data/isGone"] },
  "spill-allowance": { data: { bytes: 1e9 } },
  "memory-allowance": { data: { bytes: 1e9 } },
  "whole-files-allowance": { data: { bytes: 1e9 } },
  "cpu-profile": { data: { seconds: 20 } },
  "destroy-all": { data: {} },
  "fragment-done": { data: {}, answers: true }
};

/** Torrent thread to main thread. @type {Record<string, Sample>} */
export const FROM_TORRENT = {
  result: { data: { result: true, openingLink: TOKEN }, optional: ["/data/openingLink"], open: ["/data/result"], any: ["/data/result"], answers: true },
  error: { data: { error: "Source retired.", code: "SOURCE_FORGOTTEN", isStated: true, openingLink: TOKEN }, optional: under("/data", "code", "isStated", "openingLink"), answers: true },
  fragment: { data: { pieceIndex: 3, buffer: new SharedArrayBuffer(64), offset: 16, length: 32 }, open: ["/data/buffer"], answers: true },
  "read-end": { data: {}, answers: true },
  log: { data: { level: "warn", message: "whole files: kept" } },
  "wait-trace": { data: { version: 1, clock: "torrent-worker", sourceKey: SOURCE_KEY, process: "W7", phase: "begin", at: 12.5 }, open: ["/data"] },
  "pieces-changed": { data: { sourceKey: SOURCE_KEY, fileIndexes: [2], reason: "verified", arrived: [{ fileIndex: 2, start: 0, end: 4095 }] }, optional: ["/data/arrived"] },
  "source-forgotten": { data: { sourceKey: SOURCE_KEY } },
  "file-complete": { data: { ...FILE } },
  "holdings-changed": { data: {} }
};

const FIGURES = {
  numPeers: 4, downloadSpeed: 1e6, uploadSpeed: 0, selectionLimit: {}, connectedPeers: 4, deliveringPeers: 2, knownPeers: 40, queuedPeers: 3, trackerSeeders: 9, trackerLeechers: 2, trackersAnswered: 1,
  secondsToFirstPeer: 0.4, secondsWaitingForFirstPeer: 0.4, fileProgress: 0.5, fileDownloaded: 2048, fileLength: 4096, fileOffset: 0, pieceLength: 1024, residence: [{ start: 0, end: 1023, location: "memory" }],
  fileAvailable: true, resumeNeededBytes: 10, resumeDownloadedBytes: 5, resumeAnchorByteStart: 0, headerBytes: 10, headerDownloadedBytes: 10
};

/** The `result` of each question. @type {Record<string, Sample>} */
export const ANSWERS = {
  "trace-checkpoint": { data: { ...CHECKPOINT, version: 2, producer: "worker", incarnation: "worker-checkpoint-a", sequence: 2, highWater: 2, at: 405, epoch: "1798811243.5", event: "capture-checkpoint" } },
  "add-source": { data: { infoHash: SOURCE_KEY.slice("torrent:".length), name: "Film", pieceLength: 1024, files: [{ index: 0, name: "film.mkv", path: "Film/film.mkv", length: 4096, offset: 0 }] } },
  "trace-demand": { data: true },
  "file-stats": {
    data: { ...FIGURES, sourceCapture: CAPTURE, forecastMs: 0.5,
      downloadForecast: { measuredAt: 1766588400000, plannedBytes: 1024, global: true, ranges: [{ start: 0, end: 1024, availableAt: 1766588401000.5 }], capture: { ...CAPTURE } },
      supply: { requiredSpeed: 1e6, worstWaitSec: 1.5, medianIntervalSec: 4, samples: 3, minimumBufferSec: 2.5 } },
    optional: [...Object.keys(FIGURES), "downloadForecast", "supply", "forecastMs"].map((name) => `/data/${name}`),
    open: ["/data/selectionLimit"]
  },
  "torrent-totals": { data: { downloaded: 10, uploaded: 1, served: 9, threadCpuSeconds: 1.5, readerMs: 3.5, readerReads: 2, loopP99Ms: 11.5, loopMaxMs: 20.5, selection: { ms: 1, heldBackMs: 0.5, freeBytes: 4, freeMs: 0.5 } } },
  "held-torrents": { data: { held: [{ infoHash: SOURCE_KEY.slice("torrent:".length), progress: 0.5, bytes: 2048, wholeFiles: [2] }] } },
  "priority-map": { data: { appliedMs: 1.5, receivedAt: 1766588400000.5, repliedAt: 1766588400002 } },
  "download-rate": { data: true },
  "speculative-hold": { data: true },
  "read-range": { data: true },
  "cancel-read": { data: true },
  "held-ranges": { data: { ranges: [[0, 99], [200, 299]] } },
  "read-held": { data: { bytes: new Uint8Array(8) }, open: ["/data/bytes"] },
  "read-held-ranges": { data: { buffers: [new Uint8Array(8)] }, open: ["/data/buffers/0"] },
  "acquire-whole-file": { data: { token: TOKEN, path: "/tmp/files/2", length: 4096, name: "film.mkv" } },
  "release-whole-file": { data: true },
  "spill-allowance": { data: true },
  "memory-allowance": { data: true },
  "whole-files-allowance": { data: true },
  "cpu-profile": { data: "{}" },
  "destroy-all": { data: true }
};

const HELD = { key: "tmdb|1", now: 1766588400000.5 };

/** Between the server's main thread and its cache worker, by the type without the prefix. @type {Record<string, Sample>} */
export const CACHE = {
  "cache.get": { data: { ...HELD } },
  "cache.set": { data: { ...HELD, value: { title: "Film" }, ttlMs: 86_400_000 }, open: ["/data/value"], any: ["/data/value"] },
  "cache.close": { data: {} },
  "cache.result": { data: { result: { title: "Film" } }, optional: ["/data/result"], open: ["/data/result"], any: ["/data/result"], answers: true }
};

const PICKED = { selection: 3, fileIndex: 2 };
const OPENED = { file: {}, torrentBytes: new Uint8Array(4), meta: {}, startedAt: 10.5, currentTime: 61.5, fileIndex: 2 };
const OPENED_PARTS = under("/data", "file", "torrentBytes", "meta");
const SCOPE = { id: "a1", revision: 2 };

/**
 * The page's own events, by the name each is dispatched under
 * (`public/shared/events.js` of the server after its OpenSpec changes
 * `page-facts-one-holder` and `page-events-have-names`). `data` is the event's
 * `detail`, `null` for one without.
 *
 * @type {Record<string, Sample>}
 */
export const PAGE = {
  "TORRENT:FILE_DETAILS_READY": { data: OPENED, open: OPENED_PARTS },
  "TORRENT:MAGNET_READY": { data: { magnetUri: "magnet:?xt=urn:btih:e6", currentTime: 61.5, fileIndex: 2, startedAt: 10.5 } },
  "WAITING:STEP": { data: { value: "Preparing" } },
  "LOADING:SHOW": { data: { status: "Switching" } },
  "LOADING:SET_STATUS": { data: { value: "Preparing" } },
  "LOADING:PROCESS_PLAYBACK": { data: OPENED, open: OPENED_PARTS },
  "LOADING:PROCESS_MAGNET": { data: { magnetUri: "magnet:?xt=urn:btih:e6", currentTime: 61.5, fileIndex: 2, startedAt: 10.5 }, optional: ["/data/startedAt"] },
  "LOADING:FILE_CHOICE_READY": { data: null },
  "LOADING:PLAYBACK_READY": { data: { viewerWantsPlayback: true } },
  "LOADING:FILE_CHOSEN": { data: { fileIndex: 2, startedAt: 10.5, originalOpen: true }, optional: under("/data", "startedAt", "originalOpen") },
  "LOADING:PLAYBACK_FAILED": { data: { description: "The connection was lost.", canRetry: true } },
  "MEDIA_INFO:CHAPTERS": { data: {}, open: ["/data"] },
  "MEDIA_INFO:SELECTED": { data: { selection: 3, names: ["Film"], category: "movie", createdAt: 1766588400, record: {}, recordFileIndex: 2 }, optional: under("/data", "createdAt", "record", "recordFileIndex"), open: ["/data/record"] },
  "MEDIA_INFO:CONTENTS": { data: { selection: 3, contents: {} }, open: ["/data/contents"] },
  "MEDIA_INFO:WANT_FILES": { data: { fileIndexes: [2] } },
  "MEDIA_INFO:SUBTITLE_EVIDENCE": { data: { fileIndex: 2, vtt: "WEBVTT" } },
  "MEDIA_INFO:FINGERPRINT": { data: { ...PICKED, fingerprint: { hash: "8e245d9679d31e12", size: 4096 } } },
  "MEDIA_INFO:HASH_IDENTITY": { data: { ...PICKED, identity: {} }, open: ["/data/identity"] },
  "MEDIA_INFO:CONTAINER": { data: { ...PICKED, container: {} }, open: ["/data/container"] },
  "MEDIA_INFO:CONTAINER_COVER": { data: { ...PICKED, cover: {} }, open: ["/data/cover"] },
  "MEDIA_INFO:PROBED": { data: { ...PICKED, durationSeconds: 7130.4, audioLanguages: ["en"] } },
  "ERROR:SHOW": { data: { title: "Error", description: "The connection was lost.", canGoBackToPlaylist: false, canRetry: true } },
  "PLAYER:BUFFER": { data: { bufferedAhead: 12.5, fillSpanMs: 1000, remainingSeconds: 60.5, fillRate: 1.5 } },
  "PLAYER:FIRST_FRAME": { data: { action: SCOPE, frameAt: 11.5, confirmedAt: 12.5, elapsedMs: 900.5, mediaTime: 0.5, presentedFrames: 2, audioRequired: true, audioReady: true }, open: ["/data/action"] },
  "PLAYER:FRAME_ENDPOINT": { data: { action: {}, at: 11.5, state: "pending", forecast: {}, observed: {}, forecastRevision: 4, report: {} }, optional: ["/data/report"], open: under("/data", "action", "forecast", "observed", "report") },
  "PLAYER:FRAME_SAMPLE": { data: { scope: SCOPE, at: 11.5, mediaTime: 0.5, presentedFrames: 2, paused: false, seeking: false, audioDecodedBytes: 900 } },
  "PLAYER:PLAY_PERMISSION": { data: { scope: SCOPE, at: 11.5, state: "external", reason: "play-permission-unavailable" } },
  "PLAYER:BUFFER_CEILING": { data: { attemptId: 4, ceilingSeconds: 60 }, optional: ["/data/attemptId"] },
  "PLAYER:DECLARED_TRACKS": { data: { video: true, audio: false } },
  "PLAYER:SELECT_MEDIA_FILE": { data: { fileIndex: 2 } },
  "PLAYER:READY": { data: { videoElement: {} }, open: ["/data/videoElement"] },
  "PLAYER:REQUEST_READY": { data: null },
  "PLAYER:OPEN_PLAYLIST": { data: null },
  "PLAYER:CLOSE_PLAYLIST": { data: null },
  "PLAYER:SET_PANEL": { data: { panel: "chapters" } },
  "PLAYER:PANEL_CHANGED": { data: { panel: "playlist" } },
  "PLAYER:REQUEST_SEEK": { data: { positionSeconds: 61.5 } },
  "PLAYER:POSITION_CHANGED": { data: { currentTime: 61.5, duration: 7130.4 } },
  "PLAYER:SET_AUDIO_TRACKS": { data: { tracks: [{}], activeIndex: 0 }, open: ["/data/tracks/0"] },
  "PLAYER:SELECT_AUDIO_TRACK": { data: { trackIndex: 1 } },
  "PLAYER:SET_SUBTITLE_TRACKS": { data: { items: [{}] }, open: ["/data/items/0"] },
  "PLAYER:SELECT_SUBTITLE_TRACK": { data: { key: "embedded:3" } },
  "PLAYER:TOGGLE_SUBTITLES": { data: null },
  "PLAYER:SET_SHARE_LINK": { data: { url: "https://webauth.courses/?m=1" } },
  "APP:RESET_TO_PICKER": { data: null },
  "APP:BACK_TO_PLAYLIST": { data: null },
  "APP:RETRY_PLAYBACK": { data: null },
  "APP:SIGNAL": { data: { event: "PAUSED_BY_VIEWER", context: {} }, open: ["/data/context"] },
  "session:gone": { data: { sessionId: "5740000000000574" } },
  "PROXY:MEASURED": {
    data: { downloadStats: {}, transcodeProgress: {}, playbackReadiness: {}, bufferLimitSeconds: 30 },
    optional: under("/data", "downloadStats", "transcodeProgress", "playbackReadiness", "bufferLimitSeconds"),
    open: under("/data", "downloadStats", "transcodeProgress", "playbackReadiness")
  }
};

/** What the document calls a page event: a component's name holds no colon. */
export const pageKeyOf = (name) => name.replace(":", ".");

/** A thread message as an object. `over` replaces attributes; one that is `undefined` is left out. */
export function threadEvent(kind, data = {}, over = {}) {
  const event = { specversion: "1.0", id: randomUUID(), source: kind in FROM_TORRENT || kind === "sync" ? TORRENT_THREAD : MAIN_THREAD, type: `${PREFIX}thread.${kind}`, data, ...over };
  for (const [name, value] of Object.entries(event)) if (value === undefined) delete event[name];
  return event;
}

/** A valid message of a kind with every field; the buffer of a fragment stays shared. */
export function threadSample(kind) {
  const { data, answers } = FROM_MAIN[kind] ?? FROM_TORRENT[kind];
  return threadEvent(kind, structuredClone(data), answers ? { causationid: randomUUID() } : {});
}

/** A valid message between the server and its cache worker, with every field. */
export function cacheSample(type) {
  const { data, answers } = CACHE[type];
  return { specversion: "1.0", id: randomUUID(), source: answers ? CACHE_THREAD : MAIN_THREAD, type: PREFIX + type, data: structuredClone(data), ...(answers ? { causationid: randomUUID() } : {}) };
}

/** The answer to a message of either thread. */
export const answerTo = (question, kind, data) => threadEvent(kind, data, { causationid: question.id });

/**
 * Every way to spoil one field below `/data`: each required one left out, each
 * of another JSON type, and one added to each closed object.
 *
 * @param {Sample} sample
 * @returns {Array<{ what: string, path: string, data: any }>} `path`: the pointer of the wrong field.
 */
export function spoiledData({ data, optional = [], open = [], any = [] }) {
  const found = [];
  const spoiled = (what, path, change) => {
    const holder = { data: structuredClone(data) };
    change(holder);
    found.push({ what: `${what} ${path}`, path, data: holder.data });
  };
  const at = (holder, keys) => keys.reduce((inner, key) => inner[key], holder);
  const walk = (value, keys) => {
    const path = `/${keys.join("/")}`;
    const key = keys.at(-1);
    const parent = keys.slice(0, -1);
    if (keys.length > 1 && !Array.isArray(at({ data }, parent)) && !optional.includes(path)) {
      spoiled("without", path, (holder) => { delete at(holder, parent)[key]; });
    }
    if (!any.includes(path)) spoiled("another JSON type in", path, (holder) => { at(holder, parent)[key] = typeof value === "string" ? 7 : "7"; });
    if (value === null || typeof value !== "object" || (open.includes(path) && path !== "/data")) return;
    if (!Array.isArray(value) && !open.includes(path)) spoiled("an added", `${path}/added`, (holder) => { at(holder, keys).added = 1; });
    for (const [name, inner] of Object.entries(value)) walk(inner, [...keys, name]);
  };
  walk(data, ["data"]);
  return found;
}

/**
 * Every way to spoil an attribute of the envelope of a message between threads,
 * but for its type and source. `valid` gives a valid message of the kind.
 */
export function spoiledEnvelopes(kind, valid = () => threadSample(kind)) {
  const answers = "causationid" in valid();
  return [
    ["specversion", { specversion: "2.0" }], ["specversion", { specversion: undefined }], ["id", { id: 7 }], ["id", { id: undefined }], ["id", { id: "7" }],
    ["data", { data: undefined }], ["subject", { subject: randomUUID() }], ["added", { added: 1 }],
    ["causationid", { causationid: answers ? undefined : randomUUID() }], ["causationid", { causationid: 7 }]
  ].map(([name, over]) => {
    const event = { ...valid(), ...over };
    for (const [key, value] of Object.entries(event)) if (value === undefined) delete event[key];
    return { what: `${kind}: ${JSON.stringify(over)}`, path: `/${name}`, event };
  });
}
