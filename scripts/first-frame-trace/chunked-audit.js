import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmdirSync, statfsSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { actualTraceRecordKey } from "../../contract/actual-trace.js";
import { actionLifecycle, scoped } from "./action.js";
import { coverageFor } from "./coverage.js";
import { clockWindowStarts, focusedEvidence, focusedMarkers, focusedProof, subtitleChoiceConflicts, playlistRetentionProofs, retrospectivePlaylistProofs } from "./evidence.js";
import { createIndexedAdmission } from "./indexed-admission.js";
import { createChunkDependencies } from "./chunk-dependencies.js";
import { createAuditBindingBudget, projectOperations, unmappedProducers } from "./operations.js";
import { diagnostic, InputError, MAX_AUDIT_RECORDS } from "./intake.js";
import { buildPhysical, MAX_TRAVERSAL } from "./physical.js";
import { auditCutGraph, auditDisplay, auditDisplayEstimate, auditGraphProjection, graphKey, prepareAudit, projectAuditCut, rejectLimits, sortedDiagnostics, spliceMarkerScope, status, MAX_REPORT_BYTES } from "./report.js";

const CHUNK_SECTIONS = new Set(["journal", "jobs", "nodes", "edges", "resources", "operations", "cuts", "locators", "cut-graph", "diagnostics", "proofs"]);
const chunkHash = bytes => createHash("sha256").update(bytes).digest("hex");
const exactJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sealed = value => ({ ...value, checksum: chunkHash(JSON.stringify(value)) });
function validateSeal(value) {
  const { checksum, ...body } = value ?? {};
  if (typeof checksum !== "string" || checksum !== chunkHash(JSON.stringify(body))) throw badCheckpoint("checkpoint-manifest-checksum");
}
const badCheckpoint = field => new InputError("invalid-input", { field });
const partLimit = section => section === "journal" ? MAX_AUDIT_RECORDS + 1 :
  ["jobs", "nodes", "edges", "locators"].includes(section) ? MAX_AUDIT_RECORDS : MAX_TRAVERSAL;
const ordinalName = (kind, ordinal) => `${kind}-${String(ordinal).padStart(6, "0")}`;
const fileFlags = constants.O_RDONLY | constants.O_NOFOLLOW;
const createFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
const regular = filename => lstatSync(filename).isFile();
const found = filename => {
  try { return lstatSync(filename); } catch (error) { if (error.code !== "ENOENT") throw error; return null; }
};
function syncDir(directory) {
  const fd = openSync(directory, fileFlags | constants.O_DIRECTORY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
function writeBytes(fd, bytes) {
  for (let offset = 0; offset < bytes.length;) {
    const n = writeSync(fd, bytes, offset, bytes.length - offset);
    if (n <= 0) throw badCheckpoint("checkpoint-write");
    offset += n;
  }
}
function createFile(filename, bytes) {
  const fd = openSync(filename, createFlags, 0o600);
  try { writeBytes(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
}
function readManifest(filename) {
  const fd = openSync(filename, fileFlags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_REPORT_BYTES) throw badCheckpoint("checkpoint-manifest");
    const bytes = readFileSync(fd);
    return { value: JSON.parse(bytes.toString("utf8")), digest: chunkHash(bytes) };
  } finally { closeSync(fd); }
}
function manifestBytes(value) {
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  if (bytes.length > MAX_REPORT_BYTES) throw new InputError("limit-exceeded", { field: "checkpoint-manifest-bytes" });
  return bytes;
}
function atomicManifest(dir, name, value) {
  const staging = join(dir, name + ".pending");
  createFile(staging, manifestBytes(value));
  renameSync(staging, join(dir, name));
  syncDir(dir);
}
function ownPartName(name) {
  const match = /^([a-z-]+)-([1-9]\d*)\.ndjson$/.exec(name);
  return match && CHUNK_SECTIONS.has(match[1]);
}
// All staging paths are fixed checker-owned names; refuse anything unknown,
// including directory links, rather than recursively deleting user's files.
function clearStage(directory) {
  const stat = found(directory);
  if (!stat) return;
  if (!stat.isDirectory()) throw badCheckpoint("checkpoint-staging");
  const names = readdirSync(directory);
  for (const name of names) if (!(ownPartName(name) || name === "descriptor.json") || !regular(join(directory, name))) {
    throw badCheckpoint("checkpoint-staging-file");
  }
  for (const name of names) unlinkSync(join(directory, name));
  rmdirSync(directory);
}
function writeChunkParts(directory, sections, prefix = "") {
  const parts = [];
  for (const [section, entries] of Object.entries(sections)) {
    if (!CHUNK_SECTIONS.has(section)) throw badCheckpoint("checkpoint-section");
    let fd = null, name, digest, bytes, rows, number = 0, count = 0;
    function start() {
      name = `${section}-${++number}.ndjson`;
      fd = openSync(join(directory, name), createFlags, 0o600);
      digest = createHash("sha256"); bytes = rows = 0;
    }
    function finish() {
      fsyncSync(fd); closeSync(fd); fd = null;
      parts.push({ section, path: prefix + name, rows, bytes, sha256: digest.digest("hex") });
    }
    try {
      start();
      for (const entry of entries) {
        if (++count > partLimit(section)) throw new InputError("limit-exceeded", { field: `audit-${section}-rows` });
        const row = Buffer.from(JSON.stringify(entry) + "\n");
        if (row.length > MAX_REPORT_BYTES) throw new InputError("limit-exceeded", { field: `audit-${section}-entry-bytes` });
        if (bytes + row.length > MAX_REPORT_BYTES) { finish(); start(); }
        writeBytes(fd, row); digest.update(row); bytes += row.length; rows++;
      }
      finish();
    } finally { if (fd !== null) closeSync(fd); }
  }
  return parts;
}
// Stream each immutable part, holding at most one bounded serialized entry.
function scanPart(filename, part, consume) {
  const fd = openSync(filename, fileFlags);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== part.bytes) throw badCheckpoint("checkpoint-part-bytes");
    const digest = createHash("sha256"), block = Buffer.allocUnsafe(64 * 1024);
    let rows = 0, actualBytes = 0, fragments = [], length = 0, n;
    while ((n = readSync(fd, block, 0, block.length, null)) > 0) {
      const bytes = block.subarray(0, n); digest.update(bytes); actualBytes += n;
      if (actualBytes > part.bytes) throw badCheckpoint("checkpoint-part-bytes");
      let start = 0;
      for (let end = bytes.indexOf(10, start); end !== -1; end = bytes.indexOf(10, start)) {
        const last = bytes.subarray(start, end);
        if (length + last.length >= MAX_REPORT_BYTES) throw badCheckpoint("checkpoint-part-row");
        const line = fragments.length ? Buffer.concat([...fragments, last], length + last.length) : last;
        const value = JSON.parse(line.toString("utf8"));
        consume?.(value); rows++; fragments = []; length = 0; start = end + 1;
      }
      if (start < n) { const rest = Buffer.from(bytes.subarray(start)); fragments.push(rest); length += rest.length; }
      if (length >= MAX_REPORT_BYTES || rows > part.rows) throw badCheckpoint("checkpoint-part-row");
    }
    if (length || rows !== part.rows || actualBytes !== part.bytes || digest.digest("hex") !== part.sha256) throw badCheckpoint("checkpoint-part-digest");
  } finally { closeSync(fd); }
}
function validateParts(directory, descriptor, prefix = "", names = null) {
  if (!Array.isArray(descriptor.parts)) throw badCheckpoint("checkpoint-parts");
  const seen = new Set(), counts = new Map(), ordinals = new Map();
  for (const part of descriptor.parts) {
    if (!part || !CHUNK_SECTIONS.has(part.section) || !Number.isSafeInteger(part.rows) || part.rows < 0 ||
      !Number.isSafeInteger(part.bytes) || part.bytes < 0 || part.bytes > MAX_REPORT_BYTES ||
      typeof part.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(part.sha256)) throw badCheckpoint("checkpoint-part-descriptor");
    const next = (ordinals.get(part.section) ?? 0) + 1;
    const name = `${part.section}-${next}.ndjson`;
    if (part.path !== prefix + name || seen.has(name)) throw badCheckpoint("checkpoint-part-path");
    seen.add(name); ordinals.set(part.section, next);
    const count = (counts.get(part.section) ?? 0) + part.rows;
    if (count > partLimit(part.section)) throw badCheckpoint("checkpoint-part-rows");
    counts.set(part.section, count);
    scanPart(join(directory, name), part);
  }
  if (names && names.some(name => name !== "descriptor.json" && !seen.has(name))) throw badCheckpoint("checkpoint-unknown-part");
}
function acquireChunkLock(directory) {
  const filename = join(directory, "lock.json");
  let recovered = false;
  try { createFile(filename, manifestBytes({ pid: process.pid })); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    // Exclusive recovery ownership prevents two dead-owner reclaimers from
    // unlinking one another's newly acquired lock. If recovery itself is
    // interrupted, fail closed rather than removing an unknown lock guard.
    const recovery = join(directory, "lock-recovery");
    try { mkdirSync(recovery, { mode: 0o700 }); } catch { throw badCheckpoint("checkpoint-locked"); }
    try {
      const stat = lstatSync(filename);
      if (!stat.isFile()) throw badCheckpoint("checkpoint-lock");
      const { value } = readManifest(filename);
      if (!Number.isSafeInteger(value.pid) || value.pid < 1) throw badCheckpoint("checkpoint-lock");
      try { process.kill(value.pid, 0); throw badCheckpoint("checkpoint-locked"); }
      catch (failure) { if (failure.code !== "ESRCH") throw failure; }
      const current = lstatSync(filename);
      if (current.ino !== stat.ino || current.dev !== stat.dev) throw badCheckpoint("checkpoint-locked");
      unlinkSync(filename);
      createFile(filename, manifestBytes({ pid: process.pid }));
      recovered = true;
    } finally { rmdirSync(recovery); }
  }
  const held = lstatSync(filename);
  syncDir(directory);
  const release = () => {
    const current = found(filename);
    if (current?.ino === held.ino && current.dev === held.dev) { unlinkSync(filename); syncDir(directory); }
  };
  return { release, recovered };
}

/** A directory's immutable rename/descriptor chain is authoritative. The
 * checkpoint pointer is advisory and may lag one complete rename. */
export function openChunkStore(directory, { resume, identity }) {
  if (!resume && !found(directory)) mkdirSync(directory, { mode: 0o700 });
  if (!found(directory)?.isDirectory()) throw badCheckpoint("checkpoint-directory");
  if (!resume && readdirSync(directory).length) throw badCheckpoint("output-dir");
  const { release: unlock, recovered } = acquireChunkLock(directory);
  try {
    const commits = { cut: [], proof: [] };
    let session = null, final = null, checkpoint = null, lastDigest = null;
    let closed = false;
    const finalPath = join(directory, "final.json");
    const getChain = () => [...commits.cut, ...commits.proof];
    const cleanupManifest = name => {
      const path = join(directory, name + ".pending");
      if (found(path)) { if (!regular(path)) throw badCheckpoint("checkpoint-staging"); unlinkSync(path); }
    };
    function bundle(name, manifest, fields, sections) {
      const staging = join(directory, name + "-pending"), target = join(directory, name);
      mkdirSync(staging, { mode: 0o700 });
      const parts = writeChunkParts(staging, sections, name + "/");
      const descriptor = sealed({ ...fields, parts });
      const bytes = manifestBytes(descriptor);
      createFile(join(staging, "descriptor.json"), bytes); syncDir(staging);
      renameSync(staging, target); syncDir(directory);
      atomicManifest(directory, manifest, descriptor);
      return { value: descriptor, digest: chunkHash(bytes) };
    }
    function openBundle(name, manifest) {
      const root = join(directory, name), path = join(directory, manifest);
      if (!found(root)?.isDirectory()) throw badCheckpoint("checkpoint-bundle");
      const stored = readManifest(join(root, "descriptor.json"));
      validateSeal(stored.value);
      validateParts(root, stored.value, name + "/", readdirSync(root));
      const published = found(path) ? readManifest(path) : null;
      if (published && published.digest !== stored.digest) throw badCheckpoint("checkpoint-bundle-descriptor");
      return { ...stored, unpublished: !published };
    }
    // Persist the session identity before expensive global initialization.
    // An old interrupted invocation may have acquired only its lock; the
    // verified dead PID is then its sole ownership evidence. No committed
    // global bundle, cut or proof can enter this recovery branch.
    const initializationPath = join(directory, "initialization.json");
    const initial = found(initializationPath);
    if (initial) {
      const { value } = readManifest(initializationPath);
      validateSeal(value);
      if (!exactJson(identity, value.identity)) throw badCheckpoint("checkpoint-initialization-identity");
    }
    if (resume && !found(join(directory, "global-parts")) && !found(join(directory, "session.json"))) {
      const allowed = ["lock.json", "initialization.json", "initialization.json.pending", "global-parts-pending", "session.json.pending"];
      if (readdirSync(directory).some(name => !allowed.includes(name)) ||
          !(recovered || initial || found(join(directory, "initialization.json.pending")) || found(join(directory, "global-parts-pending")) || found(join(directory, "session.json.pending")))) throw badCheckpoint("checkpoint-initialization");
      clearStage(join(directory, "global-parts-pending"));
      cleanupManifest("session.json");
      cleanupManifest("initialization.json");
    } else if (resume) {
      // Validate before reconciling recognized staging. Never overwrite a
      // conflicting published manifest, even if a private bundle is intact.
      const global = openBundle("global-parts", "session.json");
      if (!exactJson(identity, global.value.identity)) throw badCheckpoint("checkpoint-session-identity");
      session = global.value; lastDigest = global.digest;
      const names = readdirSync(directory);
      const staged = [];
      const allowed = new Set(["lock.json", "initialization.json", "initialization.json.pending", "session.json", "global-parts", "checkpoint.json", "final.json", "final-parts", "status.json",
        "session.json.pending", "checkpoint.json.pending", "final.json.pending", "status.json.pending"]);
      for (const name of names) {
        if (allowed.has(name)) continue;
        if (name === "global-parts-pending" || name === "final-parts-pending" || /^pending-\d{6}$/.test(name) || /^proof-pending-\d{6}$/.test(name)) { staged.push(name); continue; }
        if (!/^(cut|proof)-\d{6}$/.test(name) || !found(join(directory, name))?.isDirectory()) throw badCheckpoint("checkpoint-unknown-file");
      }
      for (const kind of ["cut", "proof"]) {
        const matching = names.filter(name => new RegExp(`^${kind}-\\d{6}$`).test(name)).sort();
        for (const [index, name] of matching.entries()) {
          const ordinal = index + 1;
          if (name !== ordinalName(kind, ordinal)) throw badCheckpoint("checkpoint-ordinal");
          const child = join(directory, name);
          const { value: descriptor, digest } = readManifest(join(child, "descriptor.json"));
          validateSeal(descriptor);
          if (descriptor.ordinal !== ordinal || descriptor.kind !== kind || descriptor.previousDigest !== lastDigest) throw badCheckpoint("checkpoint-chain");
          validateParts(child, descriptor, "", readdirSync(child));
          commits[kind].push({ directory: child, ordinal, descriptor, digest }); lastDigest = digest;
        }
      }
      if (found(join(directory, "checkpoint.json"))) {
        checkpoint = readManifest(join(directory, "checkpoint.json")).value;
        validateSeal(checkpoint);
        if (!["pending", "blocked", "finished"].includes(checkpoint.runStatus) || !checkpoint.progress || !checkpoint.counters || !Array.isArray(checkpoint.diagnostics)) throw badCheckpoint("checkpoint-status");
        const chain = getChain();
        if (!Number.isSafeInteger(checkpoint.committed) || checkpoint.committed < 0 || checkpoint.committed > chain.length ||
          chain.length - checkpoint.committed > 1 || checkpoint.lastDigest !== (checkpoint.committed ? chain[checkpoint.committed - 1].digest : global.digest)) {
          throw badCheckpoint("checkpoint-pointer");
        }
      } else if (getChain().length > 1) throw badCheckpoint("checkpoint-pointer");
      if (found(join(directory, "final-parts"))) {
        const saved = openBundle("final-parts", "final.json");
        if (saved.value.previousDigest !== lastDigest) throw badCheckpoint("checkpoint-final-chain");
        final = saved.value;
        if (saved.unpublished) { cleanupManifest("final.json"); atomicManifest(directory, "final.json", final); }
      } else if (found(finalPath)) throw badCheckpoint("checkpoint-final");
      for (const name of staged) clearStage(join(directory, name));
      for (const name of ["initialization.json", "session.json", "checkpoint.json", "final.json", "status.json"]) cleanupManifest(name);
      if (global.unpublished) atomicManifest(directory, "session.json", session);
    }
    if (!session && !initial) atomicManifest(directory, "initialization.json", sealed({ identity }));
    return {
      get session() { return session; }, commits,
      get final() { return final; }, get checkpoint() { return checkpoint; },
      initialize(sessionMetadata, sections) {
        if (session) throw badCheckpoint("checkpoint-already-initialized");
        const saved = bundle("global-parts", "session.json", { ...sessionMetadata, identity }, sections);
        session = saved.value; lastDigest = saved.digest; return session;
      },
      commit(kind, ordinal, fields, sections) {
        if (!session || final || !commits[kind] || ordinal !== commits[kind].length + 1 || kind === "cut" && commits.proof.length) throw badCheckpoint("checkpoint-commit-order");
        const staging = join(directory, ordinalName(kind === "cut" ? "pending" : "proof-pending", ordinal));
        const target = join(directory, ordinalName(kind, ordinal));
        mkdirSync(staging, { mode: 0o700 });
        const parts = writeChunkParts(staging, sections);
        const descriptor = sealed({ ...fields, ordinal, kind, previousDigest: lastDigest, parts });
        const bytes = manifestBytes(descriptor);
        createFile(join(staging, "descriptor.json"), bytes); syncDir(staging);
        if (found(target)) throw badCheckpoint("checkpoint-existing-commit");
        renameSync(staging, target); syncDir(directory);
        lastDigest = chunkHash(bytes);
        const record = { directory: target, ordinal, descriptor, digest: lastDigest };
        commits[kind].push(record);
        return record;
      },
      finish(fields, sections) {
        if (!session || final) throw badCheckpoint("checkpoint-already-finished");
        const saved = bundle("final-parts", "final.json", { ...fields, previousDigest: lastDigest }, sections);
        final = saved.value; return final;
      },
      updateCheckpoint(fields) {
        checkpoint = sealed({ ...fields, committed: getChain().length, lastDigest });
        atomicManifest(directory, "checkpoint.json", checkpoint); return checkpoint;
      },
      readRows(descriptor, section, base = directory) {
        const values = [];
        for (const part of descriptor.parts.filter(part => part.section === section)) scanPart(join(base, part.path), part, value => values.push(value));
        return values;
      },
      diskFree() { const stat = statfsSync(directory); return stat.bavail * stat.bsize; },
      close() { if (!closed) { closed = true; unlock(); } }
    };
  } catch (error) {
    unlock();
    if (error instanceof InputError) throw error;
    throw badCheckpoint("checkpoint-io");
  }
}

const stamp = ({ kind, at, sequence }) => ({ kind, at, sequence });
const jsonDigest = value => chunkHash(JSON.stringify(value));
const markerDigest = marker => jsonDigest([stamp(marker), marker.entry ? actualTraceRecordKey(marker.entry.record) : null, marker.entry?.source ?? null]);
const partsBytes = descriptor => descriptor.parts.reduce((sum, part) => sum + part.bytes, 0);
const graphSections = ["jobs", "nodes", "edges", "resources"];
const incomplete = { logging: "incomplete", readiness: "incomplete" };
const invalid = { logging: "invalid", readiness: "incomplete" };
const significant = item => item.affects?.some(axis => ["logging", "integration", "outcome", "capture"].includes(axis));

// The installed analyzer bytes, not a mutable version label, define exact
// checkpoint semantics. Include all shipped contract reducer dependencies.
function analyzerDigest() {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const hash = createHash("sha256");
  for (const name of pkg.files.filter(name => /^contract\/.*\.js$|^scripts\/first-frame-trace\/.*\.js$|^scripts\/check-first-frame-trace\.mjs$/.test(name)).sort()) {
    hash.update(JSON.stringify(name)); hash.update(readFileSync(join(root, name)));
  }
  return hash.digest("hex");
}
function compactProof(value) {
  return { event: value.event, marker: value.marker, proof: { rows: Object.fromEntries(Object.entries(value.proof.rows).map(([key, row]) => [key, {
    state: row.state, reason: row.reason, ownerFacts: row.ownerFacts, browserFacts: row.browserFacts, operations: row.operations
  }])) } };
}
function compactLife(life) {
  const { scope, first, latest, end, begins, ends, input, inputBegin, inputEnd, originAt, terminal, outcome, diagnostics } = life;
  return { scope, first, latest, end, begins: [...begins], ends: [...ends], input, inputBegin, inputEnd, originAt, terminal, outcome, diagnostics };
}
function hydrateLife(life, deps, selected) {
  const native = entry => {
    if (!entry) return entry;
    const found = deps.nativeEntry(entry.record.incarnation, entry.record.sequence);
    if (!found || !exactJson(found, entry)) throw badCheckpoint("checkpoint-lifecycle-entry");
    return found;
  };
  // Continuation checks use the admitted declarations of this action. The
  // indexed view is already in owner sequence order; keep it ephemeral, not
  // another copy of the native prefix in the checkpoint descriptor.
  const own = deps.lifecycleEntries().filter(({ record }) => record.producer === "browser" &&
    record.incarnation === selected.page && scoped(record, selected));
  return { ...life, own, first: native(life.first), latest: native(life.latest), end: native(life.end), input: life.input.map(native),
    inputBegin: native(life.inputBegin), inputEnd: native(life.inputEnd),
    begins: new Map(life.begins.map(([revision, entry]) => [revision, native(entry)])),
    ends: new Map(life.ends.map(([revision, entry]) => [revision, native(entry)])) };
}
function rawPhysical(exported) {
  return { ...exported, jobs: exported.jobs.map(job => {
    if (!Object.hasOwn(job, "currentDependants")) return job;
    const { currentDependants, ...value } = job;
    return { ...value, dependants: currentDependants };
  }) };
}
const graphIndex = graph => new Map(graphSections.map(section => [section, new Map(graph[section].map(row => [graphKey(section, row), row]))]));
function restoreGraph(store, commit, global) {
  const exported = Object.fromEntries(graphSections.map(section => [section, []]));
  for (const row of store.readRows(commit.descriptor, "cut-graph", commit.directory)) {
    const value = row.value ?? global.get(row.section)?.get(row.key);
    if (!value || graphKey(row.section, value) !== row.key || !Object.hasOwn(exported, row.section)) throw badCheckpoint("checkpoint-graph-reference");
    exported[row.section].push(value);
  }
  return { exported, physical: rawPhysical(exported) };
}
const stage = (key, previous, dirtyKeys, visits = 0, batchCalls = 0) => ({ token: key,
  status: key === previous?.token ? "reused" : "dirty-recomputed", dirtyKeys: key === previous?.token ? [] : dirtyKeys,
  batchCalls, rawVisits: visits, deferredDifferential: batchCalls > 0 });

/** A single bounded offline chunk. Completed queries are immutable. Rebuild
 * only intake/admission indexes on resume, not earlier contract reducers. */
export function runChunkedAudit(input, args) {
  const invocationStart = performance.now();
  const ctx = prepareAudit(input, args, { allCuts: true });
  const { action, markers, input: { records, boundedOwners }, producerVersions, currentInventory, lifecycle, clockWitnesses, subtitleProvenance, nativeCheckpoints } = ctx;
  const retrospectiveMarkers = focusedMarkers(records, action);
  const identity = { format: 1, analyzerDigest: analyzerDigest(), scenarioDigest: input.scenario.rawDigest,
    selectedAction: ctx.selectedAction, input: input.auditInput, maxTraversal: args.maxTraversal,
    maxRecords: MAX_AUDIT_RECORDS, journalDigest: jsonDigest(ctx.journal),
    markerDigest: jsonDigest(markers.map(markerDigest)), retrospectiveDigest: jsonDigest(retrospectiveMarkers.map(entry => [actualTraceRecordKey(entry.record), entry.source])) };
  const store = openChunkStore(args["output-dir"], { resume: Boolean(args.resume), identity });
  let counters, admission, deps, currentMarker = null;
  const initialDiskFree = store.diskFree();
  let startingPartsBytes = 0, startingProcessed = 0;
  const previous = () => store.commits.proof.at(-1) ?? store.commits.cut.at(-1);
  const progress = () => ({ processed: store.commits.cut.length + store.commits.proof.length + Number(Boolean(store.final)),
    total: markers.length + retrospectiveMarkers.length + 1, prospectiveProcessed: store.commits.cut.length, prospectiveTotal: markers.length,
    retrospectiveProofProcessed: store.commits.proof.length, retrospectiveProofTotal: retrospectiveMarkers.length,
    nextMarker: markers[store.commits.cut.length] ? stamp(markers[store.commits.cut.length]) : null });
  const summary = (runStatus, verdict, diagnostics) => ({ version: 1, runStatus, verdict, inventory: currentInventory,
    progress: progress(), counters: { ...counters, admission: admission?.counters ?? counters?.admission }, diagnostics,
    telemetry: { elapsedMs: performance.now() - invocationStart, peakRssKiB: process.resourceUsage().maxRSS,
      initialDiskFree, diskFree: store.diskFree(), totalPartBytes: counters?.outputBytes ?? 0,
      chunkPartBytes: (counters?.outputBytes ?? 0) - startingPartsBytes, chunkCompletedTasks: progress().processed - startingProcessed,
      tasksPerSecond: (progress().processed - startingProcessed) / Math.max((performance.now() - invocationStart) / 1000, Number.EPSILON) } });
  const pointer = (runStatus = "pending", diagnostics = []) => store.updateCheckpoint({ runStatus, diagnostics, progress: progress(), counters });
  const addCounter = (key, count = 1) => { counters[key] = (counters[key] ?? 0) + count; };
  try {
    if (!store.session) {
      counters = { globalGraphBuilds: 1, globalGraphRebuilds: 0, completedCutReducerReplays: 0, immutableIndexBuilds: 0,
        admissionFastForwardMarkers: 0, physicalBatchCalls: 0, physicalResolverRehydrations: 0, operationBatchCalls: 0,
        coverageBatchCalls: 0, focusedBatchCalls: 0, retrospectiveBatchCalls: 0, nativeMaterializations: 0, outputBytes: 0 };
      const model = buildPhysical(records, { boundedOwners, clockWitnesses, maxTraversal: args.maxTraversal, audit: true });
      rejectLimits(model.diagnostics);
      store.initialize({ inventory: currentInventory, selectedAction: ctx.selectedAction, diagnostics: sortedDiagnostics([...ctx.global, ...model.diagnostics]),
        prospectiveTotal: markers.length, retrospectiveProofTotal: retrospectiveMarkers.length }, { journal: ctx.journal, locators: input.locators, ...auditGraphProjection(model.physical) });
      addCounter("outputBytes", partsBytes(store.session));
      pointer();
    } else {
      const committed = store.commits.cut.length + store.commits.proof.length;
      const aligned = store.checkpoint?.committed === committed && (store.final ? store.checkpoint.runStatus === "finished" : true);
      counters = { ...(aligned ? store.checkpoint.counters : store.final?.counters ?? previous()?.descriptor.counters ?? store.checkpoint?.counters),
        globalGraphBuilds: 1, completedCutReducerReplays: 0 };
      // Derive exact byte census from immutable descriptors; a process can
      // have died after publication but before advancing the advisory pointer.
      counters.outputBytes = partsBytes(store.session) + [...store.commits.cut, ...store.commits.proof].reduce((sum, commit) => sum + partsBytes(commit.descriptor), 0) + (store.final ? partsBytes(store.final) : 0);
      startingPartsBytes = counters.outputBytes; startingProcessed = progress().processed;
    }
    if (store.commits.cut.length > markers.length || store.commits.proof.length > retrospectiveMarkers.length ||
      store.commits.proof.length && store.commits.cut.length !== markers.length || store.final &&
      (store.commits.cut.length !== markers.length || store.commits.proof.length !== retrospectiveMarkers.length)) throw badCheckpoint("checkpoint-phase");
    const global = graphIndex(Object.fromEntries(graphSections.map(section => [section, store.readRows(store.session, section)])));
    admission = createIndexedAdmission(ctx.index, action, input.scenario.captures);
    deps = createChunkDependencies(action);
    addCounter("immutableIndexBuilds");
    const prior = new Map();
    let last = null, lastDeps = null, liveGraph = null, liveExport = null, lastCut = null, baseLife = null, activeDisplay = null;
    // Validate the immutable frontier using native deltas only. No prior
    // graph/lifecycle/operations/focused/coverage query is invoked here.
    for (const commit of store.commits.cut) {
      const marker = markers[commit.ordinal - 1], descriptor = commit.descriptor;
      const delta = admission.advance(marker);
      lastDeps = deps.advance(delta);
      if (!exactJson(descriptor.marker, stamp(marker)) || descriptor.markerDigest !== markerDigest(marker) ||
        descriptor.membershipDigest !== delta.membershipDigest || descriptor.orderDigest !== delta.orderDigest ||
        !exactJson(descriptor.ownerOrder, delta.ownerOrder) || !exactJson(descriptor.dependencyTokens,
          [lastDeps.physicalToken, lastDeps.operationToken, lastDeps.lifecycleToken, lastDeps.displayToken])) throw badCheckpoint("checkpoint-admission-frontier");
      if (descriptor.newProof !== !prior.has(marker.sequence)) throw badCheckpoint("checkpoint-proof-order");
      const origin = descriptor.newProof ? commit : prior.get(marker.sequence).commit;
      if (!exactJson(descriptor.proofOrigin, { ordinal: origin.ordinal, marker: origin.descriptor.marker, orderDigest: origin.descriptor.orderDigest })) throw badCheckpoint("checkpoint-proof-origin");
      for (const [name, value] of Object.entries(descriptor.stages)) if (value.status === "reused") {
        if (!last || !exactJson(value.reusedFrom, { ordinal: last.ordinal, descriptorDigest: last.digest }) || value.token !== last.descriptor.stages[name]?.token || value.batchCalls !== 0 || value.rawVisits !== 0) throw badCheckpoint("checkpoint-stage-reference");
      }
      if (descriptor.newProof) prior.set(marker.sequence, { commit, proofDigest: descriptor.proofDigest, proofEvaluationCoverage: descriptor.proofEvaluationCoverage });
      last = commit;
      addCounter("admissionFastForwardMarkers");
    }
    for (const commit of store.commits.proof) {
      const entry = retrospectiveMarkers[commit.ordinal - 1];
      if (commit.descriptor.nativeDigest !== jsonDigest([actualTraceRecordKey(entry.record), entry.source])) throw badCheckpoint("checkpoint-retrospective-order");
    }
    if (store.checkpoint && (store.checkpoint.progress.total !== progress().total ||
      store.checkpoint.progress.processed !== store.checkpoint.committed + Number(store.checkpoint.runStatus === "finished") ||
      store.checkpoint.runStatus === "finished" && !store.final || store.checkpoint.runStatus === "blocked" && store.final)) throw badCheckpoint("checkpoint-progress");
    if (store.final) return summary("finished", store.final.verdict, store.final.diagnostics);
    if (store.checkpoint?.runStatus === "blocked") return summary("blocked", invalid, store.checkpoint.diagnostics);
    if (last) {
      const cached = store.readRows(last.descriptor, "cuts", last.directory);
      if (cached.length !== 1 || !exactJson(stamp(cached[0]), last.descriptor.marker)) throw badCheckpoint("checkpoint-cut-cache");
      lastCut = cached[0];
      baseLife = hydrateLife(last.descriptor.cache.lifecycle, deps, action);
      liveExport = restoreGraph(store, last, global).exported;
      const savedDisplay = last.descriptor.cache.activeDisplay;
      if (savedDisplay) {
        activeDisplay = deps.nativeEntry(savedDisplay.record.incarnation, savedDisplay.record.sequence);
        if (!exactJson(savedDisplay, activeDisplay)) throw badCheckpoint("checkpoint-display-entry");
      }
    }
    // Reconcile an advisory pointer that lagged the last atomic rename.
    pointer();
    const readyAt = performance.now();
    let done = 0;
    const room = () => done < args["chunk-markers"] && (done === 0 || performance.now() - readyAt < args["chunk-ms"]);
    while (store.commits.cut.length < markers.length && room()) {
      const ordinal = store.commits.cut.length + 1, marker = markers[ordinal - 1];
      currentMarker = stamp(marker);
      const started = performance.now(), stageMeta = {}, prev = last?.descriptor;
      const delta = admission.advance(marker), state = deps.advance(delta);
      let admitted;
      const members = () => {
        if (!admitted) { admitted = admission.materialize().entries; addCounter("nativeMaterializations"); addCounter("materializedNativeRows", admitted.length); }
        return admitted;
      };
      const lifeKey = state.lifecycleToken;
      if (lifeKey !== prev?.stages.lifecycle.token) {
        const entries = deps.lifecycleEntries();
        baseLife = hydrateLife(compactLife(actionLifecycle(entries, action, { prospective: true })), deps, action);
        stageMeta.lifecycle = stage(lifeKey, prev?.stages.lifecycle, state.dirtyKeys.lifecycle, entries.length, 1);
      } else stageMeta.lifecycle = stage(lifeKey, prev.stages.lifecycle, []);
      // The marker scope splice is an independent exact native-slot lookup.
      const prefix = spliceMarkerScope(baseLife, marker, deps.markerPresent(marker) ? [marker.entry] : []);
      const physicalKey = jsonDigest([state.physicalToken, prefix.scope]);
      const physicalDirty = physicalKey !== prev?.stages.physical.token;
      const build = () => {
        const rows = members();
        const model = buildPhysical(rows, { scope: prefix.scope, prospective: true, clockWitnesses,
          ...(clockWitnesses ? { boundedOwners: clockWindowStarts(ctx.index, input.scenario.captures, rows) } : {}), maxTraversal: args.maxTraversal, audit: true });
        rejectLimits(model.diagnostics);
        return model;
      };
      if (physicalDirty) {
        liveGraph = build(); liveExport = auditGraphProjection(liveGraph.physical);
        addCounter("physicalBatchCalls");
        stageMeta.physical = stage(physicalKey, prev?.stages.physical, [...state.dirtyKeys.physical, "current-physical-scope"], members().length, 1);
      } else stageMeta.physical = stage(physicalKey, prev.stages.physical, []);
      const newProof = !prior.has(marker.sequence);
      const proofs = newProof && deps.hasProof(marker.sequence) ? focusedEvidence(members(), action, marker.sequence) : [];
      if (newProof && deps.hasProof(marker.sequence)) addCounter("focusedBatchCalls");
      const proofDigest = proofs.length ? jsonDigest(proofs.map(compactProof)) : null;
      if (newProof) prior.set(marker.sequence, { proofs, proofDigest, proofEvaluationCoverage: deps.hasProof(marker.sequence) ? proofs.length > 0 && proofs.every(value => value.proof.coverage === true) : null });
      const available = [...prior.entries()].filter(([sequence, value]) => sequence <= marker.sequence && value.proofDigest !== null);
      const proofContext = available.map(([sequence, value]) => [sequence, value.proofDigest]);
      const focused = { *[Symbol.iterator]() {
        for (const [, ref] of available) {
          const rows = ref.proofs ?? store.readRows(ref.commit.descriptor, "proofs", ref.commit.directory);
          addCounter("cachedProofReads", rows.length);
          for (const proof of rows) yield compactProof(proof);
        }
      } };
      const terminal = marker.kind === "terminal";
      const disputedChoices = subtitleChoiceConflicts(ctx.index, action, delta.diagnostics, marker);
      // A disputed choice can become visible without any admitted slot
      // changing. Its exact retraction therefore belongs to the operation
      // dependency token, not physical membership or the focused proof.
      // Immutable input and original gate continuation also depend on
      // earlier admitted action declarations, even when the current scope
      // and the physical projection have not changed.
      const opKey = jsonDigest([state.operationToken, state.lifecycleToken, physicalKey, prefix.scope, prefix.first, prefix.input, prefix.outcome, terminal, proofContext,
        ...subtitleProvenance ? [disputedChoices.map(entry => [actualTraceRecordKey(entry.record), entry.source])] : []]);
      const pathKey = jsonDigest([physicalKey, terminal, terminal ? prefix.terminal : null, prefix.originAt]);
      const operationDirty = opKey !== prev?.stages.operations.token;
      const pathDirty = pathKey !== prev?.cache.pathKey;
      let liveQuery;
      function resolver() {
        if (!liveGraph) {
          liveGraph = build();
          const rebuilt = auditGraphProjection(liveGraph.physical);
          for (const section of graphSections) if (!exactJson(rebuilt[section], liveExport[section])) throw badCheckpoint("checkpoint-physical-resolver");
          addCounter("physicalResolverRehydrations");
          stageMeta.physical.rehydrations = 1;
          stageMeta.physical.rawVisits = members().length;
          stageMeta.physical.batchCalls = 1;
          stageMeta.physical.status = "dirty-recomputed";
          stageMeta.physical.dirtyKeys = ["exact-model-resolver-required-by-dirty-query"];
        }
        return liveQuery ??= liveGraph.createQuery();
      }
      let projection;
      if (operationDirty) {
        const budget = createAuditBindingBudget();
        projection = projectOperations(members(), action, prefix, resolver(), focused, { marker, producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints, disputedChoices, audit: true, bindingBudget: budget,
          playlistProofs: playlistRetentionProofs(ctx.index, members(), prefix, charge => admission.playlistApertures(charge), budget, marker.sequence) });
        rejectLimits(projection.diagnostics);
        addCounter("operationBatchCalls"); addCounter("bindingExpansions", budget.used);
        stageMeta.operations = stage(opKey, prev?.stages.operations, [...state.dirtyKeys.operations, "scope-model-or-focused-proof"], members().length, 1);
      } else {
        projection = { operations: lastCut.facts.operations, diagnostics: prev.cache.operationDiagnostics };
        stageMeta.operations = stage(opKey, prev.stages.operations, []);
      }
      const path = !terminal ? null : pathDirty ? resolver().criticalPath({ ...action, originAt: prefix.originAt, terminal: prefix.terminal }) : prev.cache.path;
      const graph = liveQuery ?? liveGraph ?? { physical: rawPhysical(liveExport), diagnostics: prev.cache.graphDiagnostics };
      rejectLimits(graph.diagnostics);
      const coverageKey = jsonDigest([opKey, physicalKey, pathKey]);
      const coverageDirty = coverageKey !== prev?.stages.coverage.token;
      const coverage = coverageDirty ? coverageFor(projection.operations, graph.physical, terminal ? [path] : null, currentInventory) : lastCut.facts.coverage;
      if (coverageDirty) addCounter("coverageBatchCalls");
      stageMeta.coverage = stage(coverageKey, prev?.stages.coverage, ["operation-or-graph-path"], coverageDirty ? projection.operations.length + graph.physical.nodes.length + graph.physical.edges.length + (path?.edges.length ?? 0) : 0, Number(coverageDirty));
      const unmapped = state.operationToken !== lastDeps?.operationToken || !prev ? unmappedProducers(members(), producerVersions, { clockWitnesses, subtitleProvenance, nativeCheckpoints }) : prev.cache.unmapped;
      const displayEntries = deps.displayEntries();
      const maxDisplaySequence = displayEntries.at(-1)?.record.sequence ?? -1;
      const displayBound = marker.sequence >= maxDisplaySequence ? "all-admitted-displays" : marker.sequence;
      const displayKey = jsonDigest([state.displayToken, prefix.scope, displayBound]);
      const displayDirty = displayKey !== prev?.stages.display?.token;
      if (displayDirty) activeDisplay = auditDisplay(displayEntries, action, prefix, marker);
      stageMeta.display = stage(displayKey, prev?.stages.display, ["display-scope-or-native-window"], displayDirty ? displayEntries.length : 0, Number(displayDirty));
      // Deadline/visibility changes alone never revisit earlier display rows.
      const estimate = auditDisplayEstimate(activeDisplay, marker);
      const projected = projectAuditCut(ctx, marker, [], delta.diagnostics, focused, args, { prefix, graph, operations: projection,
        path, exportedGraph: liveExport, coverage, estimate, unmapped, admittedSources: deps.remoteSources() });
      const nativeMarker = ["opening-cut", "delivery-cut"].includes(marker.entry?.record.event);
      const markerNative = marker.entry && deps.nativeEntry(marker.entry.record.incarnation, marker.entry.record.sequence);
      const markerAdmitted = Boolean(markerNative && actualTraceRecordKey(markerNative.record) === actualTraceRecordKey(marker.entry.record));
      const nativeMissing = nativeMarker && !markerAdmitted;
      const firstProof = prior.get(marker.sequence);
      const selectorAdmitted = deps.hasProof(marker.sequence);
      const proofOmitted = !nativeMissing && (nativeMarker || selectorAdmitted) && firstProof.proofDigest === null;
      const proofStatus = nativeMissing ? "native-marker-not-admitted" : proofOmitted ? "proof-omitted" :
        newProof ? selectorAdmitted ? "proof-evaluated" : "not-native" : "prior-sequence-proof";
      const proofCoverage = nativeMissing || proofOmitted ? false : firstProof.proofEvaluationCoverage;
      for (const value of Object.values(stageMeta)) if (value.status === "reused") value.reusedFrom = { ordinal: last.ordinal, descriptorDigest: last.digest };
      const cache = { activeDisplay, lifecycle: compactLife(baseLife), graphDiagnostics: graph.diagnostics, operationDiagnostics: projection.diagnostics, pathKey, path, unmapped };
      const fields = { marker: currentMarker, markerDigest: markerDigest(marker), membershipDigest: delta.membershipDigest, orderDigest: delta.orderDigest,
        ownerOrder: delta.ownerOrder, ownerOrderRevision: delta.ownerOrderRevision, membershipCount: delta.membershipCount,
        admissionTelemetry: delta.perMarker, largestAdmissionGroup: delta.largestDirtyGroup, classificationVisits: state.classificationVisits,
        focusedTelemetry: { batchCalls: Number(newProof && deps.hasProof(marker.sequence)), rawVisits: newProof && deps.hasProof(marker.sequence) ? members().length : 0 },
        dependencyTokens: [state.physicalToken, state.operationToken, state.lifecycleToken, state.displayToken], stages: stageMeta, newProof, proofDigest,
        proofStatus, proofCoverage, proofEvaluationCoverage: firstProof.proofEvaluationCoverage, proofOrigin: newProof ? { ordinal, marker: currentMarker, orderDigest: delta.orderDigest } : { ordinal: prior.get(marker.sequence).commit.ordinal, marker: prior.get(marker.sequence).commit.descriptor.marker, orderDigest: prior.get(marker.sequence).commit.descriptor.orderDigest },
        cache, sourceIncomplete: nativeMissing || proofOmitted || delta.diagnostics.some(significant) || prev?.sourceIncomplete === true,
        counters: { ...counters }, telemetry: { elapsedMs: performance.now() - started, peakRssKiB: process.resourceUsage().maxRSS, diskFree: store.diskFree() } };
      last = store.commit("cut", ordinal, fields, { cuts: [projected.cut], "cut-graph": auditCutGraph(global, [{ marker, physical: liveExport }]), proofs });
      if (newProof) prior.set(marker.sequence, { commit: last, proofDigest, proofEvaluationCoverage: firstProof.proofEvaluationCoverage });
      addCounter("outputBytes", partsBytes(last.descriptor));
      lastCut = projected.cut; lastDeps = state; done++; pointer();
    }
    // The full-record native selector phase is never sourced from prospective
    // cached proofs, even for an identical native marker.
    let raw;
    while (store.commits.cut.length === markers.length && store.commits.proof.length < retrospectiveMarkers.length && room()) {
      const ordinal = store.commits.proof.length + 1, entry = retrospectiveMarkers[ordinal - 1];
      currentMarker = { kind: "retrospective-proof", sequence: entry.record.sequence, at: entry.record.observedAt ?? entry.record.at };
      raw ??= records.map(row => row.record);
      const proof = focusedProof(raw, entry.record);
      addCounter("retrospectiveBatchCalls");
      const commit = store.commit("proof", ordinal, { marker: currentMarker, nativeDigest: jsonDigest([actualTraceRecordKey(entry.record), entry.source]),
        proofStatus: proof ? "proof-evaluated" : "proof-omitted", proofCoverage: proof?.proof.coverage === true, counters: { ...counters } }, { proofs: proof ? [proof] : [] });
      addCounter("outputBytes", partsBytes(commit.descriptor)); done++; pointer();
    }
    if (store.commits.cut.length === markers.length && store.commits.proof.length === retrospectiveMarkers.length && room()) {
      currentMarker = { kind: "retrospective-final" };
      liveGraph = null; liveExport = null; lastCut = null;
      const model = buildPhysical(records, { boundedOwners, clockWitnesses, maxTraversal: args.maxTraversal, audit: true });
      addCounter("globalGraphRebuilds");
      rejectLimits(model.diagnostics);
      const exported = auditGraphProjection(model.physical);
      for (const section of graphSections) if (!exactJson(exported[section], [...global.get(section).values()])) throw badCheckpoint("checkpoint-global-model");
      const focused = { *[Symbol.iterator]() {
        for (const commit of store.commits.proof) for (const value of store.readRows(commit.descriptor, "proofs", commit.directory)) yield compactProof(value);
      } };
      const budget = createAuditBindingBudget();
      const projected = projectOperations(records, action, lifecycle, model, focused, { producerVersions, clockWitnesses, subtitleProvenance, nativeCheckpoints,
        disputedChoices: subtitleChoiceConflicts(ctx.index, action, input.diagnostics), audit: true, bindingBudget: budget,
        playlistProofs: retrospectivePlaylistProofs(ctx.index, action, lifecycle, input.scenario.captures, budget, true) });
      const path = model.criticalPath({ ...action, originAt: lifecycle.originAt, terminal: lifecycle.terminal });
      const diagnostics = sortedDiagnostics([...ctx.global, ...lifecycle.diagnostics, ...model.diagnostics, ...projected.diagnostics,
        ...(ctx.omittedProof ? [diagnostic("focused-cut-proof-not-evaluated", { identity: ctx.selectedAction, source: ctx.omittedProof.source,
          affects: ["logging", "measurement", "calculation", "integration"] })] : [])]);
      rejectLimits(diagnostics);
      const coverage = coverageFor(projected.operations, model.physical, [path], currentInventory);
      const verdict = last?.descriptor.sourceIncomplete || store.commits.proof.some(commit => commit.descriptor.proofStatus === "proof-omitted") || ctx.journal.some(row => row.reason === "native-marker-not-admitted") ? incomplete :
        status(diagnostics, { outcome: lifecycle.outcome, operations: projected.operations }, coverage);
      store.finish({ verdict, diagnostics, coverage, actual: { originAt: lifecycle.originAt, outcome: lifecycle.outcome, terminal: lifecycle.terminal, criticalPath: path }, counters: { ...counters } },
        { operations: projected.operations });
      addCounter("outputBytes", partsBytes(store.final)); pointer("finished");
      return summary("finished", verdict, diagnostics);
    }
    return summary("pending", incomplete, store.session.diagnostics);
  } catch (error) {
    if (error instanceof InputError && error.diagnostics.some(row => row.code === "limit-exceeded") && store.session) {
      const diagnostics = error.diagnostics.map(row => ({ ...row, marker: currentMarker }));
      pointer("blocked", diagnostics);
      return summary("blocked", invalid, diagnostics);
    }
    throw error;
  } finally { store.close(); }
}
