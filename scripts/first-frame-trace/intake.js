/** Bounded, local, role-preserving intake of first-frame observations. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { actualTraceRecordKey, FORECAST_PREDICTION_EVENTS, isOpeningId, MAX_ACTUAL_TRACE_BYTES, matchesCaptureCheckpointReceipt, readCaptureCheckpointRequest, validateActualTrace } from "../../contract/actual-trace.js";

// Typed captures retain their smaller cap; archived pairs retain up to
// 12,000 physical lines and 8 MiB each (retained evidence provenance).
export const MAX_RECORDS = 36_000;
// The existing physical graph entry ceiling also bounds audit candidates.
export const MAX_AUDIT_RECORDS = 50_000;
const MAX_TYPED_RECORDS = 4096;
const MAX_CAPTURE_BYTES = 24 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_TYPED_LINES = MAX_TYPED_RECORDS * 4;
const MAX_TYPED_LINE_BYTES = 2 * MAX_ACTUAL_TRACE_BYTES;
const MAX_LEGACY_LINES = 12_000;
const MAX_LEGACY_LINE_BYTES = 65_536;
const LEGACY_BROWSER = /^\[Mac\/Chrome batch=\d+\] \d\d:\d\d:\d\d\.\d{3} debug: /;
const LEGACY_PROXY = /^\[proxy-client\] \[\d\d:\d\d:\d\d\.\d{3}\] /;
const LEGACY_ENDPOINT = /^\[evt\] \d\d:\d\d:\d\d\.\d{3} \[frame-endpoint\] /;
const archiveBasename = value => typeof value === "string" && value.length <= 160 &&
  /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.log$/.test(value);
const MAX_ACTIONS = 64;
const MARKER = "[wait-trace] ";
const OWNERS = { browser: new Set(["browser"]), proxy: new Set(["proxy", "worker"]), relay: new Set(["relay"]) };
const ROLES = Object.keys(OWNERS);
const MODES = ["stream", "window", "partial"];
const KINDS = ["open", "playlist", "seek", "switch", "unknown"];
const CONTROLS = ["select-file", "pause", "resume", "cancel", "retry", "reconnect", "switch", "seek"];
const CHOICES = {
  inputKind: ["torrent", "magnet", "unknown"], inputRoute: ["address-payload", "local-file", "magnet-url", "unknown"], connection: ["new", "retained", "unknown"],
  source: ["cold", "retained", "unknown"], route: ["hls", "direct", "webseed", "unknown"],
  audio: ["none", "muxed", "separate", "unknown"], subtitles: ["off", "required", "unknown"],
  seek: ["buffered", "unbuffered", "unknown"]
};
const MAGIC_FIELDS = new Set(["__proto__", "prototype", "constructor"]);
const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const positive = value => Number.isSafeInteger(value) && value > 0;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value, fields) => object(value) && Object.keys(value).every(key => fields.includes(key));
const absent = value => value === undefined || value === null;
const version = value => value === null || typeof value === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value);
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const location = (role, line = null, owner = null, sequence = null) => ({ role, line, owner, sequence });

export function diagnostic(code, details = {}) {
  return { code, row: null, identity: null, source: null, field: null, edge: null, affects: ["logging"], ...details };
}

export class InputError extends Error {
  constructor(code = "invalid-input", details = {}, additional = []) {
    super(code);
    this.diagnostics = [diagnostic(code, details), ...additional];
  }
}

function ensure(condition, details = {}) {
  if (!condition) throw new InputError("invalid-input", details);
}

function safeFieldNames(value, source) {
  // JSON.parse does not execute keys but the parsed object is still untrusted.
  // Inspect by iteration rather than recursion, including nested arrays.
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (item === null || typeof item !== "object") continue;
    for (const [key, child] of Object.entries(item)) {
      ensure(!MAGIC_FIELDS.has(key), { source, field: MAGIC_FIELDS.has(key) ? key : null });
      if (child !== null && typeof child === "object") pending.push(child);
    }
  }
}

function validateLocator(value) {
  return only(value, ["role", "line", "owner", "sequence"]) && ROLES.includes(value.role) &&
    positive(value.line) && (absent(value.owner) || isOpeningId(value.owner)) &&
    (absent(value.sequence) || positive(value.sequence));
}

function validateOwner(owner, checkpoint = false) {
  ensure(only(owner, ["incarnation", "fromSequence", "throughSequence", "start", "end", ...checkpoint ? ["producer", "capture", "page"] : []]) && isOpeningId(owner.incarnation),
    { field: "owners" });
  ensure(["fromSequence", "throughSequence"].every(field => absent(owner[field]) || positive(owner[field])),
    { field: "owners" });
  ensure(["start", "end"].every(field => absent(owner[field]) || validateLocator(owner[field])),
    { field: "owners" });
}

// A declaration names one distinct pair, not a role-common window. All
// native authority still comes from actual emitted records and receipts.
export function checkpointWindowPair(captures) {
  const capture = captures?.proxy;
  if (capture?.mode !== "checkpoint-window" || capture.format !== "typed-v2" || capture.owners?.length !== 2 ||
    captures.browser?.format !== "typed-v2" || !["stream", "partial"].includes(captures.browser.mode)) return null;
  const proxy = capture.owners.find(owner => owner.producer === "proxy");
  const worker = capture.owners.find(owner => owner.producer === "worker");
  if (!proxy || !worker || proxy.incarnation === worker.incarnation || proxy.capture !== worker.capture || proxy.page !== worker.page) return null;
  const { page } = proxy;
  if (!readCaptureCheckpointRequest({ capture: proxy.capture, checkpoint: proxy.capture, page, phase: "start" }) ||
    !captures.browser.owners?.some(owner => owner.incarnation === page)) return null;
  const bound = value => validateLocator(value) && value.role === "browser" && value.owner === page && positive(value.sequence);
  for (const owner of [proxy, worker]) {
    if (!only(owner, ["incarnation", "producer", "capture", "page", "fromSequence", "throughSequence", "start", "end"]) ||
      !isOpeningId(owner.incarnation) || ["proxy", "worker", "browser", "relay", "unknown", page].includes(owner.incarnation) || !positive(owner.fromSequence) ||
      !positive(owner.throughSequence) || owner.fromSequence >= owner.throughSequence || !bound(owner.start) || !bound(owner.end) ||
      owner.start.sequence >= owner.end.sequence || owner.start.line >= owner.end.line) return null;
  }
  if (!["start", "end"].every(phase => ["role", "line", "owner", "sequence"].every(field => proxy[phase][field] === worker[phase][field]))) return null;
  return { page, capture: proxy.capture, proxy, worker };
}

export function checkpointReceiptPair(entry, pair, phase, lookup) {
  const br = entry?.record;
  if (!pair || !br || br.event !== "capture-checkpoint" || br.producer !== "browser" || br.phase !== phase ||
    br.capture !== pair.capture || br.page !== pair.page || br.incarnation !== pair.page || entry.source.role !== "browser" ||
    entry.source.owner !== pair.page || entry.source.sequence !== br.sequence) return null;
  if (phase !== "sample" && !["role", "line", "owner", "sequence"].every(field => entry.source[field] === pair.proxy[phase][field])) return null;
  const targets = {};
  for (const role of ["proxy", "worker"]) {
    const declaration = pair[role], ref = br[role];
    if (!ref || ref.owner !== declaration.incarnation ||
      (phase === "start" ? ref.sequence !== declaration.fromSequence : phase === "end" ? ref.sequence !== declaration.throughSequence :
        ref.sequence <= declaration.fromSequence || ref.sequence >= declaration.throughSequence)) return null;
    const target = lookup(ref.owner, ref.sequence);
    if (!target || target.source.role !== "proxy" || target.source.owner !== ref.owner || target.source.sequence !== ref.sequence ||
      target.record.producer !== role) return null;
    targets[role] = target;
  }
  return matchesCaptureCheckpointReceipt(br, targets.proxy.record, targets.worker.record) ? { browser: entry, ...targets } : null;
}

export const OBSERVATION_EVENTS = new Set(["readiness-observation", "subtitle-observation", "frame-observation", "display-observation"]);
// Independently verified immutable release: contract-v0.19.0 (967f32b9).
const CLOCK_WITNESS_CONTRACTS = new Set(["0.19.0"]);
// Independently verified immutable release: contract-v0.20.0 (ddab32d6).
const SUBTITLE_PROVENANCE_CONTRACTS = new Set(["0.20.0"]);
// Independently verified immutable release: contract-v0.21.0 (e4598826).
const NATIVE_CHECKPOINT_CONTRACTS = new Set(["0.21.0"]);
// Independently verified immutable release: contract-v0.22.0 (d82b55cd).
const FORECAST_PREDICTION_CONTRACTS = new Set(["0.22.0"]);
// Exact versioned source: contract 0.23.0 (7ee48922); publication is a separate release gate.
const PLAYLIST_RETENTION_CONTRACTS = new Set(["0.23.0"]);
const playlistAdapters = new Set(["native-playlist-retention"]);
const forecastAdapters = new Set(["native-forecast", ...playlistAdapters]);
const nativeCheckpointAdapters = new Set(["native-checkpoints", ...forecastAdapters]);
const subtitleAdapters = new Set(["subtitle-provenance", ...nativeCheckpointAdapters]);
const clockAdapters = new Set(["clock-witnesses", ...subtitleAdapters]);
const readinessAdapters = new Set(["readiness-observations", ...clockAdapters]);
export const clockWitnessesForContract = value => clockAdapters.has(contractAdapter(value));
export const readinessObservationsForContract = value => readinessAdapters.has(contractAdapter(value));
export const subtitleProvenanceForContract = value => subtitleAdapters.has(contractAdapter(value));
export const nativeCheckpointsForContract = value => nativeCheckpointAdapters.has(contractAdapter(value));
export const forecastPredictionsForContract = value => forecastAdapters.has(contractAdapter(value));
export const playlistRetentionForContract = value => playlistAdapters.has(contractAdapter(value));

export function contractAdapter(value) {
  if (PLAYLIST_RETENTION_CONTRACTS.has(value)) return "native-playlist-retention";
  if (FORECAST_PREDICTION_CONTRACTS.has(value)) return "native-forecast";
  if (NATIVE_CHECKPOINT_CONTRACTS.has(value)) return "native-checkpoints";
  if (SUBTITLE_PROVENANCE_CONTRACTS.has(value)) return "subtitle-provenance";
  if (CLOCK_WITNESS_CONTRACTS.has(value)) return "clock-witnesses";
  if (value === "0.18.1") return "readiness-observations";
  // Published contract-v0.16.0..0.18.0 share the same actual-trace and delivery-trace source.
  // contract-v0.10.0..0.15.0 differ only by the SessionRetry producer registry entries.
  const match = /^0\.(\d{1,2})\.(\d{1,2})$/.exec(value ?? "");
  if (!match) return null;
  const minor = Number(match[1]);
  const patch = Number(match[2]);
  if ((minor >= 10 && minor <= 18) && (patch === 0 || minor === 14 && patch <= 4 || minor === 10 && patch === 1)) {
    return minor < 16 ? "session-retry" : "current";
  }
  return null;
}

// Only names relative to the manifest directory are accepted. Reject nested
// paths as well as symlink descriptors, without ever resolving attacker paths.
const artifactName = value => typeof value === "string" && value.length <= 160 && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value);
function validateFragments(parts, role, totals) {
  ensure(Array.isArray(parts) && parts.length > 0, { field: "fragments", source: location(role) });
  for (const [index, part] of parts.entries()) {
    const source = location(role);
    ensure(only(part, ["id", "path", "bytes", "records", "sha256", "sourceLineStart"]) &&
      artifactName(part.id) && artifactName(part.path) && positive(part.bytes) && positive(part.records) &&
      typeof part.sha256 === "string" && /^[0-9a-f]{64}$/.test(part.sha256) && positive(part.sourceLineStart),
    { field: "fragments", source });
    ensure(!totals.ids.has(part.id) && !totals.paths.has(part.path), { field: "fragments", source });
    if (part.bytes > MAX_FILE_BYTES || part.records > MAX_TYPED_RECORDS ||
      totals.bytes + part.bytes > MAX_CAPTURE_BYTES || totals.records + part.records > MAX_AUDIT_RECORDS) {
      throw new InputError("limit-exceeded", { field: "fragments", source });
    }
    // A non-final shard must fill the record budget or be byte-limited.
    // The following fragment's first actual line verifies the byte boundary.
    ensure(index === parts.length - 1 || part.records === MAX_TYPED_RECORDS ||
      part.bytes + MAX_TYPED_LINE_BYTES + 1 > MAX_FILE_BYTES, { field: "fragment-boundary", source });
    totals.ids.add(part.id);
    totals.paths.add(part.path);
    totals.bytes += part.bytes;
    totals.records += part.records;
  }
}

function manifest(value, args) {
  safeFieldNames(value, null);
  ensure(only(value, ["version", "producerVersions", "captures", "actions"]), { field: "scenario" });
  ensure(value.version === 1, { field: "version" });
  const published = value.producerVersions;
  ensure(only(published, ["proxy", "contract", "server", "addon"]) &&
    ["proxy", "contract", "server"].every(role => version(published[role])) &&
    (published.addon === undefined || version(published.addon)), { field: "producerVersions" });
  const captures = value.captures;
  ensure(only(captures, ROLES) && object(captures.browser) && object(captures.proxy), { field: "captures" });
  const allOwners = new Set();
  const fragments = { ids: new Set(), paths: new Set(), bytes: 0, records: 0 };
  for (const role of ROLES) {
    const capture = captures[role];
    if (capture === undefined) {
      ensure(args[role] === undefined, { field: "captures" });
      continue;
    }
    ensure(only(capture, args.audit ? ["format", "mode", "owners", "fragments"] : ["format", "mode", "owners"]) &&
      (args.audit ? capture.format === "typed-v2" : ["typed-v2", "legacy"].includes(capture.format)) &&
      (MODES.includes(capture.mode) || nativeCheckpointsForContract(published.contract) && role === "proxy" &&
      capture.format === "typed-v2" && capture.mode === "checkpoint-window") && Array.isArray(capture.owners), { field: "captures" });
    if (args.audit) validateFragments(capture.fragments, role, fragments);
    if (capture.format === "typed-v2") ensure(contractAdapter(published.contract), { field: "contract" });
    if (capture.owners.length > (args.audit ? MAX_AUDIT_RECORDS : MAX_RECORDS) - allOwners.size) throw new InputError("limit-exceeded", { field: "owners" });
    for (const owner of capture.owners) {
      validateOwner(owner, capture.mode === "checkpoint-window");
      ensure(!allOwners.has(owner.incarnation), { field: "incarnation" });
      allOwners.add(owner.incarnation);
    }
  }
  if (captures.proxy.mode === "checkpoint-window") ensure(checkpointWindowPair(captures), { field: "owners" });
  ensure(Array.isArray(value.actions) && value.actions.length > 0, { field: "actions" });
  if (value.actions.length > MAX_ACTIONS) throw new InputError("limit-exceeded", { field: "actions" });
  const selected = new Set();
  const legacy = captures.browser.format === "legacy";
  const localPages = new Set();
  for (const action of value.actions) {
    ensure(only(action, ["page", "action", "kind", "setup"]) && (legacy ? archiveBasename(action.page) : isOpeningId(action.page)) &&
      isOpeningId(action.action) && KINDS.includes(action.kind), { field: "actions" });
    const key = JSON.stringify([action.page, action.action]);
    ensure(!selected.has(key), { field: "actions" });
    selected.add(key);
    localPages.add(action.page);
    const setup = action.setup;
    ensure(only(setup, [...Object.keys(CHOICES), "fileCount", "targetSeconds", "controls"]), { field: "setup" });
    for (const [field, choices] of Object.entries(CHOICES)) ensure(setup[field] === undefined || choices.includes(setup[field]), { field });
    ensure(setup.fileCount === undefined || positive(setup.fileCount), { field: "fileCount" });
    ensure(setup.targetSeconds === undefined || number(setup.targetSeconds), { field: "targetSeconds" });
    ensure(setup.controls === undefined || Array.isArray(setup.controls) && setup.controls.every(control => CONTROLS.includes(control)),
      { field: "controls" });
  }
  // There is just one local browser member in this invocation. Assigning its
  // observations to multiple caller-chosen basenames would manufacture joins.
  if (legacy) ensure(localPages.size === 1, { field: "page" });
  return value;
}

async function regularFile(path, limit, source, consume, inspect = null) {
  let handle;
  try {
    // O_NONBLOCK prevents waiting on a substituted FIFO. Check the opened
    // descriptor, not a path checked separately from the actual read.
    handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    const stat = await handle.stat();
    ensure(stat.isFile(), { source });
    if (stat.size > limit) throw new InputError("limit-exceeded", { source });
    inspect?.(stat);
    const buffer = Buffer.alloc(64 * 1024);
    let read = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, limit - read + 1), null);
      if (!bytesRead) break;
      read += bytesRead;
      if (read > limit) throw new InputError("limit-exceeded", { source });
      consume(buffer.subarray(0, bytesRead));
    }
    return read;
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("invalid-input", { source });
  } finally {
    await handle?.close();
  }
}

async function readManifest(args) {
  const parts = [];
  await regularFile(args.scenario, MAX_MANIFEST_BYTES, null, chunk => parts.push(Buffer.from(chunk)));
  const bytes = Buffer.concat(parts);
  let value;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new InputError("invalid-input", { field: "scenario" });
  }
  const result = manifest(value, args);
  if (args.audit) Object.defineProperty(result, "rawDigest", { value: createHash("sha256").update(bytes).digest("hex") });
  return result;
}

function parseLine(bytes, source) {
  try {
    const clean = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
    if (!clean) return null;
    const wrapped = clean.startsWith(MARKER);
    let record = JSON.parse(wrapped ? clean.slice(MARKER.length) : clean);
    if (!wrapped && typeof record?.msg === "string" && record.msg.startsWith(MARKER)) {
      record = JSON.parse(record.msg.slice(MARKER.length));
    }
    ensure(object(record), { source });
    safeFieldNames(record, source);
    return record;
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("invalid-input", { source });
  }
}

function validateTyped(record, source, adapter) {
  const { producer, incarnation, sequence } = record;
  const safeSource = { ...source, owner: isOpeningId(incarnation) ? incarnation : null,
    sequence: positive(sequence) ? sequence : null };
  ensure(record.version === 2, { source, field: "version" });
  // The newer validator is a superset, not the earlier manifest dictionary.
  ensure(readinessAdapters.has(adapter) || !OBSERVATION_EVENTS.has(record.event), { source: safeSource, field: "event" });
  // The official decoder may be a superset; historical manifests still own
  // the exact old wire fields and cannot opt into the widened clock schema.
  ensure(clockAdapters.has(adapter) || record.event !== "clock-witness" &&
    !(record.event === "clock" && Object.hasOwn(record, "consumer")), { source: safeSource, field: "event" });
  // The newer decoder is a superset; the exact historical dictionaries
  // never accepted publication locators or the widened installation fields.
  ensure(subtitleAdapters.has(adapter) || record.event !== "subtitle-publication" && !(record.event === "subtitle-observation" &&
    (Object.hasOwn(record, "material") || producer === "browser" &&
      ["changedCues", "records", "unlinkedCues", "truncated"].some(field => Object.hasOwn(record, field)))),
  { source: safeSource, field: "event" });
  ensure(nativeCheckpointAdapters.has(adapter) || record.event !== "capture-checkpoint", { source: safeSource, field: "event" });
  ensure(forecastAdapters.has(adapter) || !FORECAST_PREDICTION_EVENTS.includes(record.event), { source: safeSource, field: "event" });
  ensure(playlistAdapters.has(adapter) || !(record.event === "delivery-edge" && record.row === "B6.a.p" && record.kind === "playlist-retained"), { source: safeSource, field: "event" });
  ensure(OWNERS[source.role].has(producer), { source, field: "producer" });
  const bytes = Buffer.byteLength(JSON.stringify(record));
  if (bytes > MAX_ACTUAL_TRACE_BYTES) throw new InputError("limit-exceeded", { source: safeSource });
  const historicalRetry = adapter === "session-retry" && record.event === "delivery-edge" && record.row === "SessionRetry";
  // This changes only the validator input: both row names shared exactly
  // the same producer/kind registry on the published historical validator.
  const error = validateActualTrace(historicalRetry ? { ...record, row: "PlaylistRetry" } : record);
  if (error && !(historicalRetry && error.reason === "size")) {
    const extra = [];
    if (["work-service", "quantity", "opening-work"].includes(record.event) && record.unit === undefined) {
      extra.push(diagnostic("missing-unit", { source: safeSource, field: "unit", affects: ["logging", "measurement", "calculation"] }));
    }
    if (["work-service", "job", "opening-op", "opening-work", "opening-link"].includes(record.event) && record.resource === undefined) {
      extra.push(diagnostic("missing-resource", { source: safeSource, field: "resource", affects: ["logging", "measurement", "calculation", "integration"] }));
    }
    throw new InputError("invalid-input", { source: safeSource, field: error.reason === "invalid-envelope" ? "envelope" : "event" }, extra);
  }
  return { record, source: safeSource };
}

function decodeLine(bytes, source) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  } catch {
    throw new InputError("invalid-input", { source });
  }
}

function legacyPayload(value, source) {
  ensure(object(value) && value.version === 1, { source, field: "version" });
  safeFieldNames(value, source);
  ensure(source.role === "browser" ? value.clock === "browser" :
    source.role === "proxy" && ["proxy-main", "torrent-worker"].includes(value.clock),
  { source, field: "clock" });
  ensure(number(value.at) && Number.isSafeInteger(value.attempt) && value.attempt >= 0 &&
    typeof value.wait === "string" && value.wait.length <= 128 &&
    /^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(value.wait) && typeof value.event === "string",
  { source, field: "legacy" });
  // Only nested, source-recorded browser action coordinates can select an
  // archived action. The wait UUID, action ID and source basename are not
  // process incarnations. Proxy/worker records without that scoped identity
  // do not certify a browser action or share its monotonic clock.
  const action = value.action;
  if (source.role !== "browser" || !object(action) || !isOpeningId(action.id) ||
    !Number.isSafeInteger(action.revision) || action.revision < 0 ||
    typeof value.process !== "string" || !/^[A-Za-z0-9_.-]{1,40}$/.test(value.process) ||
    typeof value.phase !== "string" || !["begin", "end", "event"].includes(value.phase)) return null;
  const safe = { version: 1, clock: "browser", action: action.id, revision: action.revision,
    row: value.process, event: value.phase, at: value.at };
  if (number(action.startedAt)) safe.originAt = action.startedAt;
  // C6/C6a presentation end, C7 readiness, and A0 outcome have different
  // fields. Keep only the reported numbers, never infer missing endpoints.
  for (const field of ["startedAt", "endedAt", "duration", "frameAt", "confirmedAt", "elapsedMs", "firstAdvancingFrameAt", "mediaTime", "presentedFrames"]) {
    if (number(value[field])) safe[field] = value[field];
  }
  for (const field of ["audioReady", "audioRequired"]) if (typeof value[field] === "boolean") safe[field] = value[field];
  if (["ok", "advancing-with-decoded-audio"].includes(value.outcome)) safe.outcome = value.outcome;
  return safe;
}

function legacyFrameEndpoint(text) {
  // Published server loading.js emits these observation fields in this order;
  // "state=pending" diagnostics carry no physical frame mark.
  const field = "([0-9]+(?:\\.[0-9]+)?)";
  const result = new RegExp(`^action=([A-Za-z0-9_-]+) revision=([0-9]+) frameAt=${field} confirmedAt=${field} elapsedMs=${field} mediaTime=${field} audioReady=true$`).exec(text);
  if (!result || !isOpeningId(result[1])) return null;
  const [revision, frameAt, confirmedAt, elapsedMs, mediaTime] = result.slice(2).map(Number);
  if (!Number.isSafeInteger(revision) || ![frameAt, confirmedAt, elapsedMs, mediaTime].every(number) ||
    confirmedAt < frameAt || elapsedMs > frameAt) return null;
  return { version: 1, clock: "browser", action: result[1], revision, row: "C7", event: "frame-endpoint", at: frameAt,
    frameAt, confirmedAt, elapsedMs, mediaTime, audioReady: true };
}

function readLegacyLine(bytes, source, accumulator, page) {
  const clean = decodeLine(bytes, source);
  if (!clean) return;
  const prefix = source.role === "browser" ? LEGACY_BROWSER : LEGACY_PROXY;
  const text = clean.replace(prefix, "");
  const hasPrefix = text !== clean;
  let observed = null;
  if (hasPrefix && text.startsWith(MARKER) || clean.startsWith(MARKER) || clean.startsWith("{")) {
    if (++accumulator.count > accumulator.maxRecords) throw new InputError("limit-exceeded", { source });
    let row;
    try {
      const payload = hasPrefix ? text : clean;
      row = JSON.parse(payload.startsWith(MARKER) ? payload.slice(MARKER.length) : payload);
      if (typeof row?.msg === "string" && row.msg.startsWith(MARKER)) row = JSON.parse(row.msg.slice(MARKER.length));
    } catch {
      // The #262 selected archive exports contain physically truncated
      // wrappers. Keep their original blanked-out neighbors and each exact
      // failure locator; do not repair JSON or discard the surviving tape.
      accumulator.diagnostics.push(diagnostic("truncated-historical-record", { source, affects: ["capture", "logging"] }));
      return;
    }
    observed = legacyPayload(row, source);
  } else if (hasPrefix) {
    if (source.role === "browser" && LEGACY_ENDPOINT.test(text)) {
      if (++accumulator.count > accumulator.maxRecords) throw new InputError("limit-exceeded", { source });
      observed = legacyFrameEndpoint(text.replace(LEGACY_ENDPOINT, ""));
    }
  } else {
    throw new InputError("invalid-input", { source });
  }
  if (observed) accumulator.legacy.push({ page, record: observed, source });
}

async function readTape(path, role, capture, adapter, accumulator, page) {
  let lineNo = 0;
  let line = Buffer.alloc(0);
  const legacy = capture.format === "legacy";
  const lineLimit = legacy ? MAX_LEGACY_LINE_BYTES : MAX_TYPED_LINE_BYTES;
  const linesLimit = legacy ? MAX_LEGACY_LINES : MAX_TYPED_LINES;
  const append = part => {
    if (line.length + part.length > lineLimit) {
      throw new InputError("limit-exceeded", { source: location(role, lineNo + 1) });
    }
    line = Buffer.concat([line, part]);
  };
  const emit = () => {
    if (lineNo >= linesLimit) throw new InputError("limit-exceeded", { source: location(role, lineNo + 1) });
    const source = location(role, ++lineNo);
    if (legacy) {
      readLegacyLine(line, source, accumulator, page);
      line = Buffer.alloc(0);
      return;
    }
    const row = parseLine(line, source);
    line = Buffer.alloc(0);
    if (row === null) return;
    if (++accumulator.count > accumulator.maxRecords || ++accumulator.typedCount > MAX_TYPED_RECORDS) {
      throw new InputError("limit-exceeded", { source });
    }
    accumulator.records.push(validateTyped(row, source, adapter));
  };
  accumulator.bytes += await regularFile(path, Math.min(MAX_FILE_BYTES, MAX_CAPTURE_BYTES - accumulator.bytes), location(role), chunk => {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      append(chunk.subarray(start, end));
      emit();
      start = end + 1;
    }
    append(chunk.subarray(start));
  });
  if (line.length) emit();
}

function ownerFinding(code, role, owner, source, details = {}) {
  return diagnostic(code, { identity: owner === null ? null : { owner }, source: source ?? location(role, null, owner),
    affects: ["capture", "logging"], ...details });
}

export function canonicalRecords(records, diagnostics = [], audit = false) {
  const slots = new Map();
  const disputed = new Set();
  for (const entry of records) {
    const { record, source } = entry;
    const key = JSON.stringify([record.incarnation, record.sequence]);
    const prior = slots.get(key);
    if (!prior) slots.set(key, entry);
    else if (actualTraceRecordKey(record) !== actualTraceRecordKey(prior.record)) {
      disputed.add(key);
      diagnostics.push(ownerFinding("conflicting-duplicate", source.role, record.incarnation, source,
        { affects: ["capture", "logging", "integration"], ...(audit ? { priorSource: prior.source } : {}) }));
    } else {
      diagnostics.push(ownerFinding("duplicate-record", source.role, record.incarnation, source, { affects: [] }));
    }
  }
  return [...slots].filter(([key]) => !disputed.has(key)).map(([, entry]) => entry)
    .sort((a, b) => compareText(a.record.incarnation, b.record.incarnation) || a.record.sequence - b.record.sequence);
}

function validateStream(role, owner, rows, capture, diagnostics, observations) {
  const mark = (code, entry, details = {}) => diagnostics.push(ownerFinding(code, role, owner.incarnation, entry?.source, details));
  if (!rows.length) {
    mark("missing-stream");
    return null;
  }
  const first = rows[0], last = rows.at(-1);
  let continuous = true;
  let prior = first;
  for (const entry of rows) {
    const { record } = entry;
    if (record.producer !== first.record.producer) {
      mark("invalid-order", entry, { field: "producer" });
      continuous = false;
    }
    if (entry !== first && record.sequence !== prior.record.sequence + 1) {
      mark("truncated-stream", entry, { field: "sequence" });
      continuous = false;
    }
    if ((record.observedAt ?? record.at) < (prior.record.observedAt ?? prior.record.at)) {
      mark("invalid-order", entry, { field: "observedAt" });
      continuous = false;
    }
    if (record.event === "loss" || record.event === "discontinuity") {
      mark(record.event === "loss" ? "truncated-stream" : "clock-epoch", entry);
      continuous = false;
    }
    prior = entry;
  }
  if (capture.format === "legacy" || capture.mode === "partial") {
    mark("missing-capture-boundary", first, { field: "mode" });
    return null;
  }
  if (capture.mode === "stream") {
    const begin = first.record.event === "stream" && first.record.phase === "begin" && first.record.sequence === 1;
    const end = last.record.event === "stream" && last.record.phase === "end" && last.record.highWater === last.record.sequence;
    const stray = rows.find(entry => entry.record.event === "stream" &&
      (entry.record.phase === "begin" && entry !== first || entry.record.phase === "end" && entry !== last));
    if (!begin) mark("missing-capture-boundary", first, { field: "begin" });
    if (!end) mark("truncated-stream", last, { field: "end" });
    if (stray) mark("invalid-order", stray, { field: "stream" });
    if (begin && end && continuous && !stray) return {
      role, mode: capture.mode, fromSequence: first.record.sequence, throughSequence: last.record.sequence,
      start: first.source, end: last.source
    };
    return null;
  }
  const { fromSequence, throughSequence, start, end } = owner;
  // The target's own first/last rows only show which rows were supplied.
  // Both external receipt locators must independently name the exact
  // original endpoints and match the actual native delivery scope/identity.
  const beginWitness = windowWitness(start, role, owner.incarnation, fromSequence, first, observations);
  const endWitness = windowWitness(end, role, owner.incarnation, throughSequence, last, observations);
  if (!beginWitness || !endWitness || beginWitness.incarnation !== endWitness.incarnation ||
      beginWitness.sequence > endWitness.sequence || !positive(fromSequence) || !positive(throughSequence) ||
      throughSequence < fromSequence || first.record.sequence !== fromSequence || last.record.sequence !== throughSequence) {
    mark("missing-capture-boundary", first, { field: "window" });
    return null;
  }
  if (!continuous) return null;
  return { role, mode: capture.mode, fromSequence, throughSequence, start, end };
}

export function windowWitness(bound, role, incarnation, sequence, target, observations) {
  if (!bound || bound.role === role || !bound.owner || !positive(bound.sequence) || !positive(sequence)) return null;
  const entry = observations.get(JSON.stringify([bound.role, bound.line]));
  if (!entry || entry.source.owner !== bound.owner || entry.source.sequence !== bound.sequence) return null;
  const witness = entry.record;
  const record = target.record;
  const predecessor = witness.predecessor;
  if (witness.producer !== "browser" || witness.event !== "delivery-edge" ||
    witness.phase !== "receive" || witness.row !== "Drain" || witness.kind !== "done-marker" ||
    witness.reason !== undefined || witness.outcome !== undefined && witness.outcome !== "success" ||
    witness.direction !== "down" || record.event !== "delivery-edge" || record.producer !== "proxy" ||
    record.row !== "Drain" || record.kind !== "done-marker" || record.phase !== "dispatch" ||
    record.direction !== "down" || record.outcome !== undefined && record.outcome !== "success" || record.reason !== undefined ||
    !record.scope || !witness.scope || record.request === undefined || record.wire === undefined ||
    !predecessor || predecessor.owner !== incarnation || predecessor.sequence !== sequence ||
    predecessor.op !== record.op || predecessor.phase !== record.phase ||
    record.incarnation !== incarnation || record.sequence !== sequence ||
    !["request", "wire", "traffic"].every(field => record[field] === witness[field]) ||
    !["page", "action", "revision", "consumer", "generation", "seekId"].every(field => record.scope[field] === witness.scope[field])) return null;
  return witness;
}

// A named loss can describe a source measurement rather than an interrupted
// native stream, but only when both actual owners independently identify that
// same source inside the paired aperture. This census is retrospective only.
function sourceLossWitnesses(captures, pair, workerRows, records, candidates) {
  if (!workerRows.some(({ record: r }) => r.event === "loss" && r.reason === "capture-gap" && r.owner !== undefined)) return new Map();
  const within = (owner, record) => record.sequence >= owner.fromSequence && record.sequence <= owner.throughSequence;
  const nativeOwners = new Set(["browser", "proxy", "worker", "relay", "unknown", pair.page]);
  for (const role of ROLES) for (const owner of captures[role]?.owners ?? []) nativeOwners.add(owner.incarnation);
  for (const { record } of candidates) nativeOwners.add(record.incarnation);

  const proxyBindings = new Map(), foreign = new Set();
  // A conflicting candidate cannot create proof, but its observed foreign
  // native identity is sufficient to refuse an otherwise ambiguous alias.
  for (const { record: r, source } of candidates) {
    if (source.role === "proxy" && r.producer === "proxy" && r.event === "identity" &&
        r.incarnation !== pair.proxy.incarnation && r.source !== undefined) foreign.add(r.source);
  }
  for (const entry of records) {
    const { record: r, source } = entry;
    if (source.role !== "proxy" || r.producer !== "proxy" || r.event !== "identity" || r.source === undefined) continue;
    if (r.incarnation !== pair.proxy.incarnation) continue;
    if (!within(pair.proxy, r)) continue;
    const binding = proxyBindings.get(r.source) ?? { valid: true };
    if (r.page !== pair.page || !isOpeningId(r.action) || !Number.isSafeInteger(r.revision) || r.revision < 0 ||
        !isOpeningId(r.source) || validateActualTrace(r)) binding.valid = false;
    else binding.entry = entry;
    proxyBindings.set(r.source, binding);
  }

  // First census the entire canonical job lifetime and its source statements.
  // A later contrary source statement invalidates that job, but a later
  // positive statement never supplies a prior witness for an earlier loss.
  const jobs = new Map();
  for (const entry of workerRows) {
    const { record: r } = entry;
    if (r.producer !== "worker" || r.incarnation !== pair.worker.incarnation || !within(pair.worker, r) ||
        (r.event !== "job" && (r.event !== "work-link" || r.relation !== "source")) ||
        !isOpeningId(r.job)) continue;
    const job = jobs.get(r.job) ?? { valid: true };
    if (r.jobOwner !== undefined && r.jobOwner !== r.incarnation || validateActualTrace(r)) job.valid = false;
    if (r.event === "job" && r.phase === "start") {
      if (job.start || r.process !== "W7") job.valid = false;
      job.start = r;
    } else if (r.event === "job" && r.phase === "end") {
      if (job.end) job.valid = false;
      job.end = r;
    } else if (r.event === "work-link") {
      if (job.alias !== undefined && job.alias !== r.value) job.valid = false;
      job.alias = r.value;
    }
    jobs.set(r.job, job);
  }

  const latest = new Map(), witnesses = new Map();
  for (const entry of workerRows) {
    const { record: r } = entry;
    if (r.producer !== "worker" || r.incarnation !== pair.worker.incarnation || !within(pair.worker, r)) continue;
    if (r.event === "work-link" && r.relation === "source") {
      const job = jobs.get(r.job);
      if (job?.valid && job.start && job.start.sequence < r.sequence && job.alias === r.value &&
          (!job.end || job.end.sequence > r.sequence && job.end.process === job.start.process &&
            job.end.resource === job.start.resource)) latest.set(r.value, entry);
      continue;
    }
    if (r.event !== "loss" || r.reason !== "capture-gap" || !isOpeningId(r.owner) || nativeOwners.has(r.owner) ||
        foreign.has(r.owner)) continue;
    const proxy = proxyBindings.get(r.owner), worker = latest.get(r.owner);
    if (!proxy?.valid || !proxy.entry || !worker || worker.record.sequence >= r.sequence) continue;
    witnesses.set(entry, { worker, proxy: proxy.entry });
  }
  return witnesses;
}

// Retrospective closure is atomic across both native apertures and the
// completed browser recorder; observational prefix authority is separate.
function checkpointBounds(captures, groups, records, candidates, diagnostics, boundedOwners) {
  const pair = checkpointWindowPair(captures);
  const proxyOwners = captures.proxy.owners;
  const mark = (owner, entry, field = "checkpoint-window") => diagnostics.push(ownerFinding("missing-capture-boundary", "proxy", owner.incarnation, entry?.source, { field }));
  const rowsFor = owner => groups.get(JSON.stringify(["proxy", owner.incarnation])) ?? [];
  if (!pair) { for (const owner of proxyOwners) mark(owner, rowsFor(owner)[0]); return; }
  const relevant = new Set([pair.page, pair.proxy.incarnation, pair.worker.incarnation]);
  const dispute = diagnostics.some(finding => finding.code === "conflicting-duplicate" && relevant.has(finding.source?.owner));
  let valid = !dispute && boundedOwners.get(pair.page)?.mode === "stream";
  const sourceLosses = sourceLossWitnesses(captures, pair, rowsFor(pair.worker), records, candidates);
  const provisional = [];
  const browserRows = records.filter(entry => entry.source.role === "browser" && entry.record.incarnation === pair.page);
  const slot = entry => JSON.stringify([entry.record.incarnation, entry.record.sequence]);
  const slots = new Map(), browserLines = new Map();
  for (const entry of browserRows) browserLines.set(entry.source.line, entry);
  for (const owner of [pair.proxy, pair.worker]) {
    const rows = rowsFor(owner);
    const nonces = new Set();
    let previousAt = -1, epoch;
    if (rows.length !== owner.throughSequence - owner.fromSequence + 1) valid = false;
    for (const [offset, entry] of rows.entries()) {
      const r = entry.record, at = r.observedAt ?? r.at;
      slots.set(slot(entry), entry);
      if (r.producer !== owner.producer || r.sequence !== owner.fromSequence + offset || at < previousAt || r.event === "stream") valid = false;
      previousAt = at;
      if (["loss", "discontinuity"].includes(r.event)) {
        if (sourceLosses.has(entry)) provisional.push(entry);
        else {
          diagnostics.push(ownerFinding(r.event === "loss" ? "truncated-stream" : "clock-epoch", "proxy", owner.incarnation, entry.source));
          valid = false;
        }
      }
      if (r.event !== "capture-checkpoint") continue;
      epoch ??= r.epoch;
      if (r.epoch !== epoch || r.capture !== pair.capture || r.page !== pair.page || nonces.has(r.checkpoint) ||
        r.phase !== (offset === 0 ? "start" : offset === rows.length - 1 ? "end" : "sample")) valid = false;
      nonces.add(r.checkpoint);
    }
  }
  const lookup = (owner, sequence) => slots.get(JSON.stringify([owner, sequence]));
  const start = checkpointReceiptPair(browserLines.get(pair.proxy.start.line), pair, "start", lookup);
  const end = checkpointReceiptPair(browserLines.get(pair.proxy.end.line), pair, "end", lookup);
  if (!start || !end || start.browser.record.checkpoint === end.browser.record.checkpoint || start.browser.record.at > end.browser.record.at) valid = false;
  const receipts = new Set(), used = new Set();
  const prior = new Map();
  for (const entry of browserRows) {
    const r = entry.record;
    if (r.event !== "capture-checkpoint" || r.capture !== pair.capture) continue;
    if (receipts.has(r.checkpoint)) valid = false;
    receipts.add(r.checkpoint);
    const proof = checkpointReceiptPair(entry, pair, r.phase, lookup);
    if (!proof || r.sequence < pair.proxy.start.sequence || r.sequence > pair.proxy.end.sequence) valid = false;
    else for (const role of ["proxy", "worker"]) {
      const marker = proof[role].record;
      if (prior.has(role) && marker.sequence <= prior.get(role)) valid = false;
      prior.set(role, marker.sequence);
      used.add(slot(proof[role]));
    }
  }
  if (slots.size && [...slots.values()].some(entry => entry.record.event === "capture-checkpoint" && !used.has(slot(entry)))) valid = false;
  if (!valid) {
    for (const entry of provisional) diagnostics.push(ownerFinding("truncated-stream", "proxy", pair.worker.incarnation, entry.source));
    for (const owner of [pair.proxy, pair.worker]) mark(owner, rowsFor(owner)[0]);
    return;
  }
  // Aperture continuity does not recover source measurements or establish
  // which action/job lost work. Keep each exact producer loss critical.
  for (const entry of provisional) {
    const { worker, proxy } = sourceLosses.get(entry);
    diagnostics.push(diagnostic("source-capture-gap", { reason: entry.record.reason, field: "source-measurement",
      identity: { owner: pair.worker.incarnation, source: entry.record.owner, page: pair.page },
      source: entry.source, workerSourceWitness: worker.source, proxySourceWitness: proxy.source,
      affects: ["logging", "measurement", "integration"] }));
  }
  for (const owner of [pair.proxy, pair.worker]) boundedOwners.set(owner.incarnation, { role: "proxy", mode: "checkpoint-window",
    fromSequence: owner.fromSequence, throughSequence: owner.throughSequence, start: owner.start, end: owner.end,
    ...(provisional.length ? { measurementComplete: false, sourceMeasurementLosses: owner === pair.worker ? provisional.length : 0 } : {}) });
}

export function captureBounds(scenario, records, diagnostics, { nativeCheckpoints = false, candidates = records } = {}) {
  if (nativeCheckpoints && candidates !== records && scenario.captures.proxy.mode === "checkpoint-window") {
    const seen = new Map();
    const disputed = new Set(diagnostics.filter(row => row.code === "conflicting-duplicate").map(row => JSON.stringify([row.source?.owner, row.source?.sequence])));
    for (const entry of candidates) {
      const key = JSON.stringify([entry.record.incarnation, entry.record.sequence]);
      const prior = seen.get(key);
      if (!prior) seen.set(key, entry);
      else if (!disputed.has(key) && actualTraceRecordKey(prior.record) !== actualTraceRecordKey(entry.record)) {
        disputed.add(key);
        diagnostics.push(ownerFinding("conflicting-duplicate", entry.source.role, entry.record.incarnation, entry.source, { affects: ["capture", "logging", "integration"] }));
      }
    }
  }
  const groups = new Map();
  for (const entry of records) {
    const key = JSON.stringify([entry.source.role, entry.record.incarnation]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const observations = new Map(records.map(entry => [JSON.stringify([entry.source.role, entry.source.line]), entry]));
  const boundedOwners = new Map();
  for (const role of ROLES) {
    const capture = scenario.captures[role];
    if (!capture) continue;
    if (nativeCheckpoints && role === "proxy" && capture.mode === "checkpoint-window") {
      // Browser bounds have already been evaluated in ROLES order.
      checkpointBounds(scenario.captures, groups, records, candidates, diagnostics, boundedOwners);
      for (const owner of capture.owners) groups.delete(JSON.stringify([role, owner.incarnation]));
      continue;
    }
    if (!capture.owners.length) diagnostics.push(ownerFinding("missing-stream", role, null, null));
    for (const owner of capture.owners) {
      const key = JSON.stringify([role, owner.incarnation]);
      const bounds = validateStream(role, owner, groups.get(key) ?? [], capture, diagnostics, observations);
      if (bounds) boundedOwners.set(owner.incarnation, bounds);
      groups.delete(key);
    }
  }
  for (const rows of groups.values()) {
    const { record, source } = rows[0];
    diagnostics.push(ownerFinding("missing-capture-boundary", source.role, record.incarnation, source, { field: "owners" }));
  }
  return boundedOwners;
}

export async function readInputs(args) {
  const maxRecords = args.maxRecords ?? MAX_RECORDS;
  ensure(positive(maxRecords) && maxRecords <= MAX_RECORDS, { field: "max-records" });
  ensure(args.scenario && args.browser && args.proxy, { field: "files" });
  const scenario = await readManifest(args);
  const accumulator = { bytes: 0, count: 0, typedCount: 0, maxRecords, records: [], legacy: [], diagnostics: [] };
  const adapter = contractAdapter(scenario.producerVersions.contract);
  for (const role of ROLES) {
    if (args[role] !== undefined) await readTape(args[role], role, scenario.captures[role], adapter, accumulator, scenario.actions[0].page);
  }
  const records = canonicalRecords(accumulator.records, accumulator.diagnostics);
  const boundedOwners = captureBounds(scenario, records, accumulator.diagnostics, { nativeCheckpoints: nativeCheckpointsForContract(scenario.producerVersions.contract), candidates: accumulator.records });
  return { scenario, records, candidates: accumulator.records, legacy: accumulator.legacy, diagnostics: accumulator.diagnostics, boundedOwners };
}


// A role's logical line is independent of its fragment and native owner. The
// descriptor start maps every physical line back to its saved source line.
async function readAuditFragment(path, role, part, adapter, accumulator, cursor) {
  let lineNo = 0;
  let count = 0;
  let line = Buffer.alloc(0);
  const hash = createHash("sha256");
  const sourceFor = lineNumber => ({ ...location(role, cursor.line + lineNumber), fragment: part.id,
    fragmentLine: lineNumber, sourceLine: part.sourceLineStart + lineNumber - 1 });
  const append = bytes => {
    if (line.length + bytes.length > MAX_TYPED_LINE_BYTES) throw new InputError("limit-exceeded", { source: sourceFor(lineNo + 1) });
    line = Buffer.concat([line, bytes]);
  };
  const emit = newline => {
    const source = sourceFor(++lineNo);
    if (lineNo > MAX_TYPED_LINES || !positive(source.sourceLine)) throw new InputError("limit-exceeded", { source });
    if (lineNo === 1 && cursor.previous?.records < MAX_TYPED_RECORDS) {
      // A shard may end at its byte limit before the record limit only
      // when the next physical line would actually exceed that limit.
      ensure(cursor.previous.bytes + line.length + Number(newline) > MAX_FILE_BYTES,
        { field: "fragment-boundary", source });
    }
    const row = parseLine(line, source);
    line = Buffer.alloc(0);
    if (row === null) return;
    if (++count > MAX_TYPED_RECORDS || ++accumulator.count > MAX_AUDIT_RECORDS) throw new InputError("limit-exceeded", { source });
    ensure(count <= part.records, { field: "fragment-records", source });
    accumulator.records.push(validateTyped(row, source, adapter));
  };
  ensure(part.sourceLineStart > cursor.sourceThrough, { field: "fragment-source-order", source: sourceFor(1) });
  const bytes = await regularFile(path, Math.min(MAX_FILE_BYTES, MAX_CAPTURE_BYTES - accumulator.bytes), sourceFor(1), chunk => {
    hash.update(chunk);
    cursor.hash.update(chunk);
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      append(chunk.subarray(start, end));
      emit(true);
      start = end + 1;
    }
    append(chunk.subarray(start));
  }, stat => {
    ensure(stat.size === part.bytes, { field: "fragment-bytes", source: sourceFor(1) });
    const fileIdentity = JSON.stringify([stat.dev, stat.ino]);
    ensure(!accumulator.files.has(fileIdentity), { field: "fragments", source: sourceFor(1) });
    accumulator.files.add(fileIdentity);
  });
  if (line.length) emit(false);
  const sha256 = hash.digest("hex");
  ensure(bytes === part.bytes && count === part.records && sha256 === part.sha256, { field: "fragment-integrity", source: sourceFor(1) });
  accumulator.bytes += bytes;
  accumulator.fragments.push({ role, id: part.id, bytes, records: count, sha256,
    lines: lineNo, fromLine: cursor.line + 1, throughLine: cursor.line + lineNo, sourceLineStart: part.sourceLineStart });
  cursor.line += lineNo;
  cursor.sourceThrough = part.sourceLineStart + lineNo - 1;
  cursor.previous = part;
}

function auditOwners(scenario, candidates, records, boundedOwners) {
  const owners = new Map();
  const get = (role, owner) => {
    const key = JSON.stringify([role, owner]);
    if (!owners.has(key)) owners.set(key, { owner, role, state: "partial", candidates: 0, records: 0,
      fromSequence: null, throughSequence: null, losses: 0, discontinuities: 0, bounds: null });
    return owners.get(key);
  };
  for (const role of ROLES) for (const owner of scenario.captures[role]?.owners ?? []) get(role, owner.incarnation);
  for (const { record, source } of candidates) get(source.role, record.incarnation).candidates++;
  for (const { record, source } of records) {
    const owner = get(source.role, record.incarnation);
    owner.records++;
    owner.fromSequence ??= record.sequence;
    owner.throughSequence = record.sequence;
    if (record.event === "loss") owner.losses++;
    if (record.event === "discontinuity") owner.discontinuities++;
  }
  for (const owner of owners.values()) {
    const bounds = boundedOwners.get(owner.owner);
    if (bounds?.role === owner.role) {
      owner.state = bounds.mode;
      owner.bounds = bounds;
    }
  }
  return [...owners.values()].sort((a, b) => compareText(a.owner, b.owner) || compareText(a.role, b.role));
}

export async function readAuditInputs(args) {
  ensure(args.scenario && args.page && args.action && ROLES.every(role => args[role] === undefined), { field: "files" });
  const scenario = await readManifest({ ...args, audit: true });
  ensure(scenario.actions.some(action => action.page === args.page && action.action === args.action), { field: "action" });
  const accumulator = { bytes: 0, count: 0, records: [], fragments: [], diagnostics: [], files: new Set() };
  const adapter = contractAdapter(scenario.producerVersions.contract);
  const roleDigests = [];
  for (const role of ROLES) {
    if (!scenario.captures[role]) continue;
    const cursor = { line: 0, sourceThrough: 0, previous: null, hash: createHash("sha256") };
    const startBytes = accumulator.bytes;
    const startCount = accumulator.count;
    for (const part of scenario.captures[role].fragments) {
      await readAuditFragment(join(dirname(args.scenario), part.path), role, part, adapter, accumulator, cursor);
    }
    roleDigests.push({ role, bytes: accumulator.bytes - startBytes, candidates: accumulator.count - startCount,
      physicalLines: cursor.line, sha256: cursor.hash.digest("hex") });
  }
  const candidates = accumulator.records;
  const diagnostics = accumulator.diagnostics;
  const records = canonicalRecords(candidates, diagnostics, true);
  const boundedOwners = captureBounds(scenario, records, diagnostics, { nativeCheckpoints: nativeCheckpointsForContract(scenario.producerVersions.contract), candidates });
  // Even a disputed candidate outside the surviving endpoints bars closure.
  for (const finding of diagnostics) if (finding.code === "conflicting-duplicate") boundedOwners.delete(finding.identity.owner);
  return { scenario, records, candidates, legacy: [], diagnostics, boundedOwners,
    locators: candidates.map(entry => entry.source), owners: auditOwners(scenario, candidates, records, boundedOwners),
    auditInput: { bytes: accumulator.bytes, candidates: accumulator.count, records: records.length, fragments: accumulator.fragments,
      roleDigests, sha256: createHash("sha256").update(JSON.stringify(roleDigests)).digest("hex") } };
}
