/** Offline replay of sanitized browser and proxy records. Never loads the proxy. */
import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import { isOpeningId, MAX_ACTUAL_TRACE_BYTES, validateActualTrace } from "../contract/actual-trace.js";
import { reconstructDeliveryCut } from "../contract/delivery-trace-replay.js";

const USAGE = "Usage: node scripts/replay-delivery-trace.mjs --browser browser.ndjson --proxy proxy.ndjson " +
  "[--page ID --action ID --revision N --generation N_OR_ID --cut ID]\n";
const OPTIONS = Object.fromEntries(["browser", "proxy", "page", "action", "revision", "generation", "cut"]
  .map(name => [name, { type: "string" }]));
const OWNERS = { browser: new Set(["browser"]), proxy: new Set(["proxy", "worker"]) };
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

function selector(args, records) {
  const { page, action, revision, generation, cut } = args;
  if (revision !== undefined && !/^(0|[1-9][0-9]*)$/.test(revision) ||
      ![page, action, cut].every(value => value === undefined || isOpeningId(value))) throw new Error("invalid selector");
  const selectedRevision = revision === undefined ? undefined : Number(revision);
  const numeric = generation === undefined || !/^(0|[1-9][0-9]*)$/.test(generation) ? undefined : Number(generation);
  if (selectedRevision !== undefined && !Number.isSafeInteger(selectedRevision) ||
      generation !== undefined && (numeric === undefined ? !isOpeningId(generation) : !Number.isSafeInteger(numeric))) throw new Error("invalid selector");
  const selectedGeneration = numeric ?? generation;
  const selected = new Map();
  for (const row of records) {
    if (row.event !== "delivery-cut" || validateActualTrace(row) ||
        page !== undefined && row.scope.page !== page || action !== undefined && row.scope.action !== action ||
        selectedRevision !== undefined && row.scope.revision !== selectedRevision ||
        selectedGeneration !== undefined && row.scope.generation !== selectedGeneration ||
        cut !== undefined && row.cut !== cut) continue;
    const { page: pageId, action: actionId, revision: rev, generation: gen } = row.scope;
    selected.set(JSON.stringify([pageId, actionId, rev, gen, row.cut]), { page: pageId, action: actionId, revision: rev, generation: gen, cut: row.cut });
  }
  if (selected.size === 1) return selected.values().next().value;
  if (!selected.size && page !== undefined && action !== undefined && selectedRevision !== undefined &&
      selectedGeneration !== undefined && cut !== undefined) return { page, action, revision: selectedRevision, generation: selectedGeneration, cut };
  return null;
}

async function main() {
  let args;
  try {
    args = parseArgs({ options: { ...OPTIONS, help: { type: "boolean" } } }).values;
    if (args.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (!args.browser || !args.proxy) throw new Error("missing input");
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  const records = [];
  try {
    await readTape(args.browser, "browser", records);
    await readTape(args.proxy, "proxy", records);
    const selected = selector(args, records);
    if (!selected) {
      process.stderr.write("Choose one delivery cut with --page, --action, --revision, --generation and --cut.\n");
      return 2;
    }
    const result = reconstructDeliveryCut(records, selected);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return result.coverage ? 0 : 1;
  } catch {
    process.stderr.write("Unable to read sanitized delivery evidence or cut selector.\n");
    return 2;
  }
}

process.exitCode = await main();
