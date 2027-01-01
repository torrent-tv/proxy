/** Closed dictionary for delivery observations on the existing actual-evidence stream. */
import { isOpeningId } from "./actual-trace.js";

const id = value => isOpeningId(value);
const ordinal = value => Number.isSafeInteger(value) && value >= 0;
const number = value => Number.isFinite(value) && value >= 0;
const locator = value => id(value) || ordinal(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value, fields) => Object.keys(value).every(key => fields.includes(key));
const words = text => text.split(" ");
const within = text => {
  const values = new Set(words(text));
  return value => values.has(value);
};
const optional = (record, field, validate) => record[field] === undefined || validate(record[field]);

const base = words("version producer incarnation sequence at event");
export const DELIVERY_SCOPE_FIELDS = Object.freeze(words("page action revision consumer seekId generation"));
export const DELIVERY_COORDINATES = Object.freeze(words("change request wire player selection stream track output item sn level part cc chunk buffer trackType attempt"));
export const DELIVERY_ROW_IDS = Object.freeze(words("B1 B2 B3 B4.alloc B5 B6.v B6.a.p B6.a.i B7.v B7.a B8.v B8.a B9 B10.v B10.a B11 B12.v B12.a C2 R6 P13.v P13.a P12.v P12.a AudioList AudioChange Quality PlaylistRetry Demand HTTP FileRead Rewrite Drain HlsCancel MediaList MasterList AudioClock"));
const scopeValid = value => object(value) && only(value, DELIVERY_SCOPE_FIELDS) && id(value.page) && id(value.action) &&
  ordinal(value.revision) && id(value.consumer) && (value.seekId === null || id(value.seekId)) && locator(value.generation);
export const hasDeliveryScope = scopeValid;
export const sameDeliveryScope = (a, b) => Boolean(a && b && DELIVERY_SCOPE_FIELDS.every(key => a[key] === b[key]));
const phase = within("begin observe queue block ready dispatch receive release ack end discard");
const outcome = within("success failed cancelled superseded timeout refused no-change");
const terminalEdge = within("end discard ack");
const traffic = within("media init playlist progress report probe control trace-upload unassigned");
const direction = within("up down");
const trackType = within("video audio audiovideo");
const layers = within("body-read application-attempted application-admitted application-received body-received body-accepted native-aggregate");
const reason = within("not-required not-reached unobserved unsupported trace-disabled missing-identity missing-peer missing-request missing-bound missing-publication missing-predecessor capture-gap overflow expired restart wrong-epoch counter-regressed malformed stale aborted replaced failed refused terminal-response retryable-response incomplete-playlist transport-lost retry-timer seek-answer seek-changed generic-notification file-published init-published producer-pending retained-proxy retained-page size-unknown audio-unknown clock-pending clock-mismatch buffer-pending preceding-append video-append append-error quota-retry library-backpressure low-water post-cancel coalesced same-association separate-association not-applicable native-internals unavailable invalid-demand omitted-demand invalid-capture missing-viewer missing-output wrong-output wrong-source wrong-file demand-unavailable no-output non-whole non-servable");
export const isDeliveryEvent = within("delivery-edge delivery-counter delivery-range delivery-cut");
export const DELIVERY_CUT_KINDS = Object.freeze(words("allocation-ready body-accepted page-blocked parsed append-queued buffer-observed terminal"));
const initMode = within("proxy-retained page-retained opening-file first-piece pending-unknown");
const audioState = within("unknown absent muxed separate");
const groups = new Map();
function register(owners, rows, kinds) {
  groups.set([...words(rows)], { owners: within(owners), kinds: within(kinds) });
}
register("browser proxy", "B1", "allocation output-new output-reused output-joined");
register("browser proxy", "B2", "progress-poll progress-adopted");
register("browser", "B3", "playlist-poll playlist-valid master-only");
register("browser proxy", "B4.alloc", "allocation-seek position");
register("browser", "B5", "manifest level-playlist loader-gate body-validated parse-playlist");
register("browser", "B6.v", "level-playlist init-map loader-gate body-validated page-retained parse-playlist");
register("browser", "B6.a.p", "audio-playlist loader-gate body-validated parse-playlist playlist-retained");
register("browser", "B6.a.i", "init-map loader-gate body-validated page-retained");
register("browser", "B7.v B7.a", "fragment loader-gate body-validated page-retained");
register("browser", "B8.v B8.a", "parse-dispatch parse-result parse-bound");
register("browser", "B9", "codec-announced buffer-created buffer-attached buffer-retired");
register("browser", "B10.v B10.a B12.v B12.a", "append-init append-media append-flush");
register("browser", "B11", "metadata");
register("browser proxy", "C2", "report-capture report-published replica-wire report-adopted");
register("browser", "R6", "long-task");
register("browser", "AudioList", "inventory");
register("browser", "AudioChange", "soundtrack");
register("browser", "Quality", "picture-quality");
register("browser", "PlaylistRetry HlsCancel", "retry-timer retry-dispatch loader-cancel loader-refusal");
register("browser proxy", "Demand", "demand-snapshot demand-release");
register("proxy", "P13.v P13.a", "init-lookup init-file init-derived init-retained");
register("proxy", "P12.v P12.a", "fragment-route fragment-held fragment-ready file-released");
register("proxy", "HTTP", "direct-http in-process loopback handler serialize headers local-eof");
register("proxy", "FileRead", "locate read-stream read-file read-held");
register("proxy", "Rewrite", "strip-init judge rewrite passthrough");
register("proxy", "MediaList", "build-media list-retained list-physical");
register("proxy", "MasterList", "build-master master-check list-retained list-physical");
register("browser proxy", "Drain", "request-dispatch request-intake response-ready producer-wait reader-wait native-send native-ambiguous backpressure low-water response-receive done-marker transfer-accepted transfer-cancelled");
register("browser", "AudioClock", "missing-picture-clock clock-available clock-consumed clock-retained");
const dictionary = new Map([...groups].flatMap(([rows, entry]) => rows.map(row => [row, entry])));

const validators = { request: locator, stream: within("main alt-audio muxed"), sn: value => ordinal(value) || value === "init",
  level: ordinal, part: ordinal, cc: ordinal, attempt: ordinal, direction, traffic, trackType };
const edgeFields = [...base, ...DELIVERY_COORDINATES, ...words("row op phase kind scope predecessor association lane direction traffic startedAt endedAt dueAt status value sizeBytes readyState width height trackCount audioState codecTrackCount initMode outcome reason frameKind reportMode consumer")];
const validReference = value => object(value) && only(value, words("owner op phase sequence")) &&
  id(value.owner) && id(value.op) && phase(value.phase) && ordinal(value.sequence) && value.sequence > 0;
const playlistRetentionFields = [...base, ...words("scope row kind op phase player selection item stream predecessor outcome reason")];
function validPlaylistRetention(record) {
  const { phase, outcome, reason, predecessor, op, incarnation, sequence } = record;
  if (!only(record, playlistRetentionFields) || record.row !== "B6.a.p" || record.producer !== "browser" ||
      incarnation !== record.scope.page || !["player", "selection", "item"].every(key => optional(record, key, id)) ||
      !optional(record, "stream", value => value === "alt-audio")) return false;
  if (phase === "observe") return outcome === undefined && predecessor === undefined &&
    within("missing-bound missing-predecessor missing-identity unobserved")(reason);
  return phase === "end" && outcome === "success" && reason === "retained-page" &&
    coordinates(record, "player selection item stream") && record.stream === "alt-audio" &&
    validReference(predecessor) && predecessor.owner === incarnation && predecessor.op !== op &&
    predecessor.phase === "end" && predecessor.sequence < sequence;
}
const usableInit = { "init-file": "opening-file", "init-derived": "first-piece", "init-retained": "proxy-retained", "page-retained": "page-retained" };
const httpOutcome = within("observe ready receive ack end discard");
const laneKinds = within("request-dispatch request-intake native-send native-ambiguous response-receive done-marker backpressure low-water");
const frameKinds = within("header body");
const reportModes = within("full reduced");
const directHttp = record => record.producer === "browser" && record.direction === "down" &&
  locator(record.request) && record.wire === undefined && record.association === undefined && record.lane === undefined &&
  record.predecessor !== undefined && ordinal(record.sizeBytes);
const reportWire = record => id(record.wire) && id(record.association) && id(record.lane) &&
  record.direction === "up" && record.traffic === "report";
const coordinates = (record, fields) => words(fields).every(key => (validators[key] ?? id)(record[key]));

function validReport(record) {
  const { row, producer, kind, phase: edge, scope, consumer, reportMode, outcome: result } = record;
  if (reportMode !== undefined && (!reportModes(reportMode) || producer !== "browser" || row !== "C2" ||
      !(kind === "report-published" && edge === "end" && result === "success" ||
        kind === "replica-wire" && edge === "end" && reportWire(record)))) return false;
  if (row === "C2" && producer === "browser") {
    if (consumer !== undefined) return false;
    if (kind === "report-capture") return edge === "begin";
    if (kind === "report-published") return within("end discard")(edge);
    return kind === "replica-wire" && edge === "end" && reportWire(record);
  }
  if (row === "C2" && producer === "proxy" || row === "Demand" && producer === "proxy" && (!scope || consumer !== undefined)) {
    if (!id(consumer) || scope && scope.consumer !== consumer || !reportWire(record)) return false;
    if (row === "Demand") return kind === "demand-snapshot" && within("observe end discard")(edge) && (result !== "success" || record.predecessor);
    if (kind === "replica-wire") return edge === "receive" && ordinal(record.sizeBytes);
    return kind === "report-adopted" && within("end discard")(edge) &&
      (record.predecessor !== undefined || result !== "success" && record.reason === "missing-predecessor");
  }
  return consumer === undefined;
}

function validNativeEdge(record) {
  const { kind, phase: edge, producer, direction, wire, request, frameKind, outcome: result } = record;
  if (frameKind !== undefined && (!frameKinds(frameKind) || !within("native-send response-receive")(kind) ||
      direction !== "down" || !traffic(record.traffic) || !ordinal(record.sizeBytes))) return false;
  if (laneKinds(kind) && (wire !== undefined || (kind === "request-intake" || kind === "response-receive" && !directHttp(record))) &&
      !coordinates(record, "request wire association lane direction")) return false;
  if (kind === "request-intake") return producer === "proxy" && edge === "receive" && direction === "up";
  if (kind === "request-dispatch") return producer === "browser" && edge === "dispatch" &&
    (direction === "up" || wire === undefined && request !== undefined);
  if (kind === "response-receive") return producer === "browser" && edge === "receive" && direction === "down";
  if (kind === "native-send" && frameKind !== undefined) return producer === "proxy" && within("dispatch observe")(edge);
  if (kind === "native-send" || kind === "native-ambiguous") return producer === "proxy" || direction === "up";
  if (kind === "done-marker") return producer === "browser" ? edge === "receive" && direction === "down" :
    within("dispatch end discard")(edge) && direction === "down";
  if (kind === "transfer-accepted" && result === "success") return producer === "browser" && edge === "end" &&
    direction === "down" && ordinal(record.sizeBytes) && (directHttp(record) || coordinates(record, "request wire association lane"));
  return true;
}

function validEdge(record) {
  const { row, kind, producer, op, phase: edge, scope, predecessor, request, output, item,
    startedAt, endedAt, at, dueAt, status, value, sizeBytes, readyState, width, height, trackCount,
    codecTrackCount, initMode: mode, outcome: result, reason: why } = record;
  const rule = dictionary.get(row);
  if (!rule?.owners(producer) || !rule.kinds(kind) || !only(record, edgeFields) || !id(op) || !phase(edge) ||
      !(scopeValid(scope) || scope === undefined && producer === "proxy" && within("C2 Demand")(row))) return false;
  if (kind === "playlist-retained") return validPlaylistRetention(record);
  if (!validReport(record) || row === "Drain" && !validNativeEdge(record) || row !== "Drain" && record.frameKind !== undefined) return false;
  if (![...DELIVERY_COORDINATES, "association", "lane", "traffic", "direction"].every(key => optional(record, key, validators[key] ?? id))) return false;
  if (predecessor !== undefined && (!validReference(predecessor) ||
      predecessor.owner === record.incarnation && predecessor.sequence >= record.sequence)) return false;
  if (startedAt !== undefined && (!number(startedAt) || startedAt > at) ||
      endedAt !== undefined && (startedAt === undefined || !number(endedAt) || endedAt < startedAt || endedAt > at)) return false;
  if (dueAt !== undefined && (kind !== "retry-timer" || edge !== "queue" || !number(dueAt))) return false;
  if (status !== undefined && (!(httpOutcome(edge) || row === "Drain" && kind === "native-send" &&
      record.frameKind === "header" && producer === "proxy" && edge === "dispatch") || !(row === "HTTP" || row === "HlsCancel" && kind === "loader-refusal" ||
      row === "Drain" && (record.frameKind === "header" || kind === "response-receive" && directHttp(record))) ||
      !ordinal(status) || status < 100 || status > 599)) return false;
  if (value !== undefined && (kind !== "position" || !number(value))) return false;
  if (sizeBytes !== undefined && !ordinal(sizeBytes)) return false;
  if (kind !== "metadata" && [readyState, width, height].some(field => field !== undefined) ||
      !optional(record, "readyState", value => ordinal(value) && value <= 4) ||
      !optional(record, "width", ordinal) || !optional(record, "height", ordinal)) return false;
  if (trackCount !== undefined && (kind !== "inventory" || !ordinal(trackCount)) ||
      codecTrackCount !== undefined && (kind !== "codec-announced" || !ordinal(codecTrackCount))) return false;
  if (record.audioState !== undefined && (!audioState(record.audioState) || !within("inventory allocation output-new output-reused output-joined soundtrack picture-quality")(kind))) return false;
  if (mode !== undefined && (!initMode(mode) ||
      !(usableInit[kind] === mode || within("init-lookup init-map")(kind) && mode === "pending-unknown") ||
      mode === "pending-unknown" && (sizeBytes !== undefined || result === "success"))) return false;
  if (why !== undefined && !reason(why) || result !== undefined &&
      (!outcome(result) || !terminalEdge(edge) || result === "success" && edge === "discard" ||
        !["success", "no-change"].includes(result) && why === undefined)) return false;
  if (["B1", "B2", "B3", "P12.v", "P12.a", "P13.v", "P13.a"].includes(row) && request === undefined) return false;
  if (producer === "proxy" && ["B1", "P12.v", "P12.a", "P13.v", "P13.a"].includes(row) && result === "success" && !output) return false;
  if ((row.startsWith("P12.") || row.startsWith("P13.")) && (!output || !item)) return false;
  if (kind === "body-validated" && result === "success" && (!item || request === undefined ||
      ((row === "B7.v" || row === "B7.a") && (!record.player || !record.selection || !record.stream) && why !== "missing-identity"))) return false;
  const clockUnknown = edge === "observe" && result === undefined &&
    within("missing-predecessor clock-mismatch unobserved missing-identity")(why);
  if (kind === "clock-available" && !clockUnknown && (edge !== "ready" || !coordinates(record, "player selection item track sn cc"))) return false;
  if (kind === "clock-consumed" && !clockUnknown && (!within("release ack end discard")(edge) ||
      edge !== "discard" && !predecessor)) return false;
  if (kind === "clock-retained" && !clockUnknown && (edge !== "ready" || !predecessor ||
      !coordinates(record, "player selection item track sn cc"))) return false;
  if (kind === "low-water" && why !== "low-water") return false;
  if (kind === "append-media" && result === "success" && edge === "ack" &&
      !coordinates(record, "player selection item chunk trackType buffer attempt")) return false;
  if (row === "Demand" && kind === "demand-release" && (producer !== "browser" ||
      !within("release end discard")(edge) || !coordinates(record, "request attempt"))) return false;
  return true;
}

const counterFields = [...base, ...words("layer mark counter bytes direction association lane scope request wire op traffic totalBytes backlogBytes reason")];
function validCounter(record) {
  const { layer, mark, counter, bytes, association, lane, scope, request, wire, op, totalBytes, backlogBytes, producer } = record;
  if (!only(record, counterFields) || !layers(layer) || !within("first sample last terminal")(mark) || !id(counter) || !ordinal(bytes) ||
      !direction(record.direction) || !id(association) || !optional(record, "lane", id) || !optional(record, "traffic", traffic) ||
      !optional(record, "reason", reason) || !optional(record, "totalBytes", ordinal) || totalBytes < bytes ||
      !optional(record, "backlogBytes", ordinal) || backlogBytes !== undefined && !within("application-attempted application-admitted")(layer)) return false;
  if (layer === "body-read" && producer !== "proxy" || layer === "body-received" && producer !== "browser" || layer === "body-accepted" && (producer !== "browser" ||
      !["last", "terminal"].includes(mark) || totalBytes !== bytes)) return false;
  if (layer === "native-aggregate") return [scope, request, wire, op].every(value => value === undefined);
  if (!id(lane)) return false;
  if ([scope, request, wire, op].every(value => value === undefined)) return layer.startsWith("application-");
  return scopeValid(scope) && locator(request) && id(wire) && id(op);
}

const rangeFields = [...base, ...words("scope op player selection buffer trackType snapshot phase ranges item chunk track attempt slice slices reason targetPosition")];
function validRange(record) {
  const { scope, op, player, selection, buffer, snapshot, phase: edge, ranges, slice, slices } = record;
  if (!only(record, rangeFields) || !scopeValid(scope) || ![op, player, selection, buffer, snapshot].every(id) ||
      !trackType(record.trackType) || !within("created ack removed retained")(edge) || !optional(record, "reason", reason) ||
      !["item", "chunk", "track", "attempt"].every(key => optional(record, key, validators[key] ?? id))) return false;
  if (record.targetPosition !== undefined && (edge !== "retained" || !number(record.targetPosition) ||
      !coordinates(record, "item track"))) return false;
  if ((slice !== undefined || slices !== undefined) && (!ordinal(slice) || !ordinal(slices) || slices > 128 || slice >= slices)) return false;
  return Array.isArray(ranges) && ranges.length <= 32 && ranges.every((range, index) =>
    Array.isArray(range) && range.length === 2 && range.every(number) && range[0] < range[1] &&
    (index === 0 || range[0] >= ranges[index - 1][1]));
}

const cutFields = [...base, ...words("scope cut kind originAt op item player selection request")];
export function validateDeliveryRecord(record) {
  const { scope, producer } = record;
  if (!["browser", "proxy"].includes(producer) || scope !== undefined && producer === "browser" && scope?.page !== record.incarnation) return false;
  switch (record.event) {
    case "delivery-edge": return validEdge(record);
    case "delivery-counter": return validCounter(record);
    case "delivery-range": return producer === "browser" && validRange(record);
    case "delivery-cut": return producer === "browser" && only(record, cutFields) && scopeValid(scope) &&
      id(record.cut) && DELIVERY_CUT_KINDS.includes(record.kind) && number(record.originAt) && record.originAt <= record.at &&
      id(record.op) && ["item", "player", "selection", "request"].every(key => optional(record, key, validators[key] ?? id));
    default: return false;
  }
}
