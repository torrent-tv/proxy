/** Check saved, sanitized first-frame evidence without loading the proxy or network. */
import { createHash } from "node:crypto";
import { closeSync, constants, lstatSync, mkdirSync, openSync, readdirSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { diagnostic, InputError, MAX_AUDIT_RECORDS, MAX_RECORDS, readAuditInputs, readInputs } from "./first-frame-trace/intake.js";
import { runChunkedAudit } from "./first-frame-trace/chunked-audit.js";
import { MAX_TRAVERSAL } from "./first-frame-trace/physical.js";
import { checkAudit, checkTrace, invalidReport, MAX_REPORT_BYTES } from "./first-frame-trace/report.js";

const OPTIONS = { ...Object.fromEntries(["scenario", "browser", "proxy", "relay", "page", "action", "max-records", "max-traversal",
  "output-dir", "cut-sequence", "cut-kind", "chunk-markers", "chunk-ms"].map(name => [name, { type: "string" }])), audit: { type: "boolean" }, "all-cuts": { type: "boolean" }, resume: { type: "boolean" } };
const EXIT = { complete: 0, incomplete: 1, invalid: 2 };

function parse(argv) {
  let options;
  try {
    options = parseArgs({ options: OPTIONS, args: argv }).values;
  } catch {
    throw new InputError("invalid-input", { field: "arguments" });
  }
  if (options["all-cuts"]) {
    if (!options.audit || options["cut-sequence"] !== undefined || options["cut-kind"] !== undefined) throw new InputError("invalid-input", { field: "arguments" });
    for (const [field, fallback] of [["chunk-markers", 8], ["chunk-ms", 15000]]) {
      const raw = options[field];
      const value = raw === undefined ? fallback : Number(raw);
      if (raw !== undefined && (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1)) throw new InputError("invalid-input", { field });
      options[field] = value;
    }
  } else if (options.resume || options["chunk-markers"] !== undefined || options["chunk-ms"] !== undefined) throw new InputError("invalid-input", { field: "arguments" });
  if (options.audit) {
    if (["scenario", "page", "action", "output-dir"].some(key => !options[key]) ||
      ["browser", "proxy", "relay", "max-records"].some(key => options[key] !== undefined) ||
      (options["cut-sequence"] === undefined) !== (options["cut-kind"] === undefined)) {
      throw new InputError("invalid-input", { field: "arguments" });
    }
    if (options["cut-sequence"] !== undefined) {
      const sequence = Number(options["cut-sequence"]);
      if (!/^\d+$/.test(options["cut-sequence"]) || !Number.isSafeInteger(sequence) || sequence < 1 ||
        !["intent", "first-second", "render", "evidence-change", "terminal"].includes(options["cut-kind"])) {
        throw new InputError("invalid-input", { field: "cut" });
      }
      options.cutSequence = sequence;
      options.cutKind = options["cut-kind"];
    }
  } else if (["scenario", "browser", "proxy"].some(key => !options[key]) ||
    (options.page === undefined) !== (options.action === undefined) || options.page === "" || options.action === "" ||
    ["output-dir", "cut-sequence", "cut-kind"].some(key => options[key] !== undefined)) {
    throw new InputError("invalid-input", { field: "arguments" });
  }

  const lowerBound = (field, maximum) => {
    const raw = options[field];
    const count = raw === undefined ? maximum : Number(raw);
    if (raw !== undefined && (!/^\d+$/.test(raw) || !Number.isSafeInteger(count) || count < 1 || count > maximum)) {
      throw new InputError("invalid-input", { field });
    }
    return count;
  };
  return { ...options, maxRecords: options.audit ? MAX_AUDIT_RECORDS : lowerBound("max-records", MAX_RECORDS),
    maxTraversal: lowerBound("max-traversal", MAX_TRAVERSAL) };
}

// These are bounded output sections, not a second representation of each
// selected prefix graph. The native candidate/graph and traversal bounds
// already used by the checker also bound the number of serialized entries.
const SECTIONS = new Set(["journal", "jobs", "nodes", "edges", "resources", "operations", "cuts", "locators",
  "cut-graph", "cut-operations", "cut-jobs", "cut-nodes", "cut-edges", "cut-resources", "diagnostics", "proofs"]);
const rowLimit = section => section === "journal" ? MAX_AUDIT_RECORDS + 1 :
  ["jobs", "nodes", "edges", "locators"].includes(section) ? MAX_AUDIT_RECORDS : MAX_TRAVERSAL;

function outputDirectory(path) {
  try {
    try { mkdirSync(path, { mode: 0o700 }); } catch (failure) { if (failure.code !== "EEXIST") throw failure; }
    // Refuse existing content rather than replacing an earlier audit. The
    // part names are checker-owned, never derived from captured identifiers.
    if (!lstatSync(path).isDirectory() || readdirSync(path).length !== 0) throw new InputError("invalid-input", { field: "output-dir" });
  } catch (failure) {
    if (failure instanceof InputError) throw failure;
    throw new InputError("invalid-input", { field: "output-dir" });
  }
}

function writeWhole(fd, bytes) {
  for (let offset = 0; offset < bytes.length;) {
    const written = writeSync(fd, bytes, offset, bytes.length - offset);
    if (written <= 0) throw new InputError("invalid-input", { field: "output-part" });
    offset += written;
  }
}

function writeParts(directory, sections, created) {
  const parts = [];
  for (const [section, entries] of Object.entries(sections)) {
    if (!SECTIONS.has(section)) throw new InputError("invalid-input", { field: "output-section" });
    let fd = null, path, digest, bytes, rows, number = 0, count = 0;
    const start = () => {
      path = `${section}-${++number}.ndjson`;
      const target = join(directory, path);
      fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
      created.push(target);
      digest = createHash("sha256");
      bytes = rows = 0;
    };
    const finish = () => {
      if (fd === null) return;
      closeSync(fd);
      fd = null;
      parts.push({ section, path, rows, bytes, sha256: digest.digest("hex") });
    };
    try {
      start();
      for (const entry of entries) {
        if (++count > rowLimit(section)) throw new InputError("limit-exceeded", { field: `audit-${section}-rows` });
        const row = Buffer.from(JSON.stringify(entry) + "\n");
        if (row.length > MAX_REPORT_BYTES) throw new InputError("limit-exceeded", { field: `audit-${section}-entry-bytes` });
        if (bytes + row.length > MAX_REPORT_BYTES) { finish(); start(); }
        writeWhole(fd, row);
        digest.update(row);
        bytes += row.length;
        rows++;
      }
      finish();
    } finally { if (fd !== null) closeSync(fd); }
  }
  return parts;
}

function removeOwnParts(created) {
  for (const path of created) {
    try { unlinkSync(path); } catch { /* No manifest refers to an incomplete part. */ }
  }
}

// Preserve the already-validated input census when serialization cannot
// produce complete parts. No cut or partial graph is advertised as readable.
function refusedOutput(prior, diagnostics) {
  const report = invalidReport(diagnostics);
  if (!prior?.audit) return report;
  report.inventory = prior.inventory;
  const audit = prior.audit;
  report.audit = { ...audit, parts: [], markers: { total: audit.markers.total, replayed: 0,
    notReplayed: audit.markers.total }, reason: "audit-output-refused" };
  report.actions = prior.actions.map(({ page, action, actual }) => ({ page, action,
    actual: { originAt: actual.originAt, terminal: actual.terminal, outcome: actual.outcome, reason: "audit-output-refused" },
    verdict: report.verdict }));
  return report;
}

async function main(argv) {
  let report;
  const created = [];
  try {
    const args = parse(argv);
    if (args.audit) {
      const inputs = await readAuditInputs(args);
      if (args["all-cuts"]) report = runChunkedAudit(inputs, args);
      else {
        outputDirectory(args["output-dir"]);
        const result = checkAudit(inputs, args);
        report = result.report;
        if (result.sections) report.audit.parts = writeParts(args["output-dir"], result.sections, created);
      }
    } else {
      const inputs = await readInputs(args);
      report = checkTrace(inputs, args);
    }
  } catch (failure) {
    removeOwnParts(created);
    report = refusedOutput(report, failure instanceof InputError ? failure.diagnostics : [diagnostic("invalid-input", { field: "analysis" })]);
  }
  let output = JSON.stringify(report);
  if (Buffer.byteLength(output) > MAX_REPORT_BYTES) {
    removeOwnParts(created);
    const diagnostics = [diagnostic("limit-exceeded", { field: "report-bytes" })];
    report = refusedOutput(report, diagnostics);
    output = JSON.stringify(report);
    if (Buffer.byteLength(output) > MAX_REPORT_BYTES) {
      report = invalidReport(diagnostics);
      output = JSON.stringify(report);
    }
  }
  process.stdout.write(output + "\n");
  return EXIT[report.verdict.logging];
}

process.exitCode = await main(process.argv.slice(2));
