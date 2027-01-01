/** Offline forecast replay. Only reads local sanitized trace files. */
import { parseArgs } from "node:util";
import { isOpeningId } from "../contract/actual-trace.js";
import { isPredictionKind } from "../contract/forecast-prediction-record.js";
import { replayForecastPredictions } from "../contract/forecast-prediction-replay.js";
import { readPredictionTape } from "./forecast-prediction-input.mjs";

const USAGE = "Usage: node scripts/replay-forecast-predictions.mjs [--browser FILE] [--proxy FILE]\n" +
  "Optional selectors: --page ID --action ID --revision N --consumer ID --seek-id ID_OR_NULL\n" +
  "                    --generation JSON --attempt ID --producer ROLE --owner ID --kind KIND\n" +
  "                    --cut ID --forecast-revision N\n";
const OPTIONS = Object.fromEntries(
  ["browser", "proxy", "page", "action", "revision", "consumer", "seek-id", "generation",
    "attempt", "producer", "owner", "kind", "cut", "forecast-revision"].map(name => [name, { type: "string" }])
);

function unsigned(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function decimal(text) {
  if (text === undefined) return undefined;
  if (!/^(?:0|[1-9][0-9]{0,15})$/.test(text) || !unsigned(Number(text))) throw new Error("invalid selector");
  return Number(text);
}

function generation(text) {
  if (text === undefined) return undefined;
  if (text.length > 130) throw new Error("invalid selector");
  const parsed = JSON.parse(text);
  if (!isOpeningId(parsed) && !unsigned(parsed)) throw new Error("invalid selector");
  return parsed;
}

function seek(text) {
  if (text === undefined) return undefined;
  if (text.length > 130) throw new Error("invalid selector");
  if (text === "null") return null;
  const parsed = text.startsWith('"') ? JSON.parse(text) : text;
  if (!isOpeningId(parsed)) throw new Error("invalid selector");
  return parsed;
}

function selection(options) {
  const { page, action, consumer, attempt, producer, owner, kind, cut } = options;
  if (![page, action, consumer, attempt, owner, cut].every(value => value === undefined || isOpeningId(value)) ||
      producer !== undefined && !["browser", "proxy", "worker"].includes(producer) ||
      kind !== undefined && !isPredictionKind(kind)) throw new Error("invalid selector");
  return { page, action, revision: decimal(options.revision), consumer, seekId: seek(options["seek-id"]),
    generation: generation(options.generation), attempt, producer, owner, kind, cut,
    forecastRevision: decimal(options["forecast-revision"]) };
}

async function main() {
  let args;
  let selector;
  try {
    const parsed = parseArgs({ options: { ...OPTIONS, help: { type: "boolean" } }, tokens: true });
    args = parsed.values;
    if (args.help) {
      process.stdout.write(USAGE);
      return 0;
    }
    const names = parsed.tokens.map(token => token.name);
    if (new Set(names).size !== names.length || !args.browser && !args.proxy) throw new Error("invalid options");
    selector = selection(args);
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    const tape = { records: [], count: 0, bytes: 0 };
    for (const role of ["browser", "proxy"]) {
      if (args[role] !== undefined) await readPredictionTape(args[role], role, tape);
    }
    const report = replayForecastPredictions(tape.records, selector);
    process.stdout.write(JSON.stringify(report) + "\n");
    return report.counts.completeCuts > 0 && report.counts.completeCuts === report.counts.cuts ? 0 : 1;
  } catch {
    process.stderr.write("Unable to read sanitized forecast evidence.\n");
    return 2;
  }
}

process.exitCode = await main();
