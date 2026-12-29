/** Replay sanitized, opt-in opening evidence without loading the proxy or network. */
import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import { MAX_ACTUAL_TRACE_BYTES, OPENING_CUT_KINDS, validateActualTrace } from "../contract/actual-trace.js";
import { reconstructOpeningCut } from "../contract/opening-trace-replay.js";
import { OPENING_ATOM_IDS } from "../services/viewer/playback-readiness.js";

const USAGE = "Usage: node scripts/replay-opening-trace.mjs --browser browser.ndjson --proxy proxy.ndjson [--relay relay.ndjson]\n" +
  "Optional selectors: --page ID --action ID --revision N --attempt ID --kind CUT --sequence N\n";
const OPTIONS = Object.fromEntries(["browser", "proxy", "relay", "page", "action", "revision", "attempt", "kind", "sequence"]
  .map(name => [name, { type: "string" }]));
const OWNERS = { browser: new Set(["browser"]), proxy: new Set(["proxy", "worker"]), relay: new Set(["relay"]) };
const MARKER = "[wait-trace] ";
const SINK_LINE_LIMIT = 2 * MAX_ACTUAL_TRACE_BYTES; // Allow a JSON string wrapper and reject unbounded input lines.

function lineRecord(line, fileRole) {
  const clean = line.trim();
  if (!clean) return undefined;
  let record;
  if (clean.startsWith(MARKER)) {
    record = JSON.parse(clean.slice(MARKER.length));
  } else {
    record = JSON.parse(clean);
    if (typeof record?.msg === "string" && record.msg.startsWith(MARKER)) {
      record = JSON.parse(record.msg.slice(MARKER.length));
    }
  }
  if (record?.version === 1) return undefined;
  if (!OWNERS[fileRole].has(record?.producer)) throw new Error("record owner does not match input");
  return record;
}

async function readTape(path, fileRole, records) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let line = Buffer.alloc(0);
  const append = part => {
    if (line.length + part.length > SINK_LINE_LIMIT) throw new Error("oversized trace line");
    line = Buffer.concat([line, part]);
  };
  const emit = () => {
    const record = lineRecord(decoder.decode(line), fileRole);
    if (record !== undefined) records.push(record);
    line = Buffer.alloc(0);
  };
  for await (const chunk of createReadStream(path)) {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      append(chunk.subarray(start, end));
      emit();
      start = end + 1;
    }
    append(chunk.subarray(start));
  }
  if (line.length) emit();
}

function integer(value, minimum) {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum) throw new Error("invalid number");
  return Number(value);
}

function selectors(records, args) {
  const revision = integer(args.revision, 0);
  const sequence = integer(args.sequence, 1);
  if (args.kind !== undefined && !OPENING_CUT_KINDS.includes(args.kind) || sequence !== undefined && args.kind === undefined) {
    throw new Error("invalid cut selector");
  }
  const matches = records.filter(record => record.event === "opening-cut" && !validateActualTrace(record) &&
    (args.page === undefined || record.scope.page === args.page) &&
    (args.action === undefined || record.scope.action === args.action) &&
    (revision === undefined || record.scope.revision === revision) &&
    (args.attempt === undefined || record.attempt === args.attempt) &&
    (sequence === undefined || record.sequence === sequence) &&
    (args.kind === undefined || record.kind === args.kind));
  const distinct = new Map();
  for (const cut of matches) {
    const { page, action, revision } = cut.scope;
    distinct.set(JSON.stringify([page, action, revision, cut.attempt]), { page, action, revision, attempt: cut.attempt });
  }
  if (distinct.size !== 1) return { gap: distinct.size ? "ambiguous-cut" : "missing-cut" };
  const [cut] = distinct.values();
  const kinds = args.kind === undefined ? ["early", matches.some(record => record.kind === "no-plan") &&
    !matches.some(record => record.kind === "plan") ? "no-plan" : "plan"] : [args.kind];
  return { cuts: kinds.map(kind => ({ ...cut, kind, sequence, expectedAtomIds: OPENING_ATOM_IDS })) };
}

async function main() {
  let args;
  try {
    args = parseArgs({ options: { ...OPTIONS, help: { type: "boolean" } } }).values;
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!args.browser || !args.proxy) {
    process.stderr.write(USAGE);
    return 2;
  }
  const records = [];
  try {
    for (const role of Object.keys(OWNERS)) if (args[role] !== undefined) await readTape(args[role], role, records);
  } catch {
    process.stderr.write("Unable to read sanitized opening trace input. Use valid NDJSON records or [wait-trace] lines from the named producer.\n");
    return 2;
  }
  let selected;
  try {
    selected = selectors(records, args);
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  const results = selected.cuts?.map(cut => reconstructOpeningCut(records, cut)) ??
    [{ cut: null, coverage: false, gaps: [{ reason: selected.gap }], rows: {} }];
  process.stdout.write(JSON.stringify(results, null, 2) + "\n");
  return results.every(result => result.coverage) ? 0 : 1;
}

process.exitCode = await main();
