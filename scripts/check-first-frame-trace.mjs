/** Check saved, sanitized first-frame evidence without loading the proxy or network. */
import { parseArgs } from "node:util";
import { diagnostic, InputError, MAX_RECORDS, readInputs } from "./first-frame-trace/intake.js";
import { MAX_TRAVERSAL } from "./first-frame-trace/physical.js";
import { checkTrace, invalidReport, MAX_REPORT_BYTES } from "./first-frame-trace/report.js";

const OPTIONS = Object.fromEntries(["scenario", "browser", "proxy", "relay", "page", "action", "max-records", "max-traversal"]
  .map(name => [name, { type: "string" }]));
const EXIT = { complete: 0, incomplete: 1, invalid: 2 };

function parse(argv) {
  let options;
  try {
    options = parseArgs({ options: OPTIONS, args: argv }).values;
  } catch {
    throw new InputError("invalid-input", { field: "arguments" });
  }
  if (["scenario", "browser", "proxy"].some(key => !options[key]) ||
    (options.page === undefined) !== (options.action === undefined) || options.page === "" || options.action === "") {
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
  return { ...options, maxRecords: lowerBound("max-records", MAX_RECORDS),
    maxTraversal: lowerBound("max-traversal", MAX_TRAVERSAL) };
}

async function main(argv) {
  let report;
  try {
    const args = parse(argv);
    const inputs = await readInputs(args);
    report = checkTrace(inputs, args);
  } catch (failure) {
    report = invalidReport(failure instanceof InputError ? failure.diagnostics : [diagnostic("invalid-input", { field: "analysis" })]);
  }
  let output = JSON.stringify(report);
  if (Buffer.byteLength(output) > MAX_REPORT_BYTES) {
    report = invalidReport([diagnostic("limit-exceeded", { field: "report-bytes" })]);
    output = JSON.stringify(report);
  }
  process.stdout.write(output + "\n");
  return EXIT[report.verdict.logging];
}

process.exitCode = await main(process.argv.slice(2));
