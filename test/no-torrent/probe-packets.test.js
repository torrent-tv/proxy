import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { probePackets } from "../../services/media/probe-packets.js";
import { ffprobeRecord } from "../../services/media/container/ffprobe-record.js";
import { assertProportional } from "./helpers/packet-growth.js";

// A fake child process: its output is emitted by the check, and no program is run.

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdout.setEncoding = child.stderr.setEncoding = () => {};
  child.killed = false;
  child.kill = () => { child.killed = true; };
  return child;
}

/** Runs one probe whose process writes `chunks` and then ends with `code`. */
async function probe({ chunks, statement = "streams", code = 0, onRecord }) {
  const child = fakeChild();
  const seen = [];
  const answer = probePackets({ url: "http://127.0.0.1:9/none", statement, ffprobeBin: "ffprobe-chosen",
    spawnProcess: () => child, onRecord: record => { seen.push(record); onRecord?.(record); } });
  for (const chunk of chunks) child.stdout.emit("data", chunk);
  // What ffprobe says of a file it cannot read, so that the failure is one of the file.
  if (code !== 0) child.stderr.emit("data", "http://127.0.0.1:9/none: Invalid data found when processing input\n");
  child.emit("close", code);
  try {
    return { seen, killed: child.killed, records: await answer };
  } catch (error) {
    return { seen, killed: child.killed, error: error.message };
  }
}

/**
 * The rule before this change: the open line is appended to and cut from its
 * start at every newline; a failed line stops everything after it.
 */
function splitByRule({ chunks, statement, code, onRecord }) {
  const seen = [], records = [];
  let remainder = "", failure = null, killed = false;
  const consume = record => { seen.push(record); onRecord?.(record); };
  consume({ kind: "scan-start" });
  const accept = line => {
    if (!line || failure) return;
    const record = ffprobeRecord(line);
    consume(record);
    if (statement === "streams") records.push(record);
  };
  for (const chunk of chunks) {
    if (failure) continue;
    remainder += chunk;
    try {
      let newline;
      while ((newline = remainder.indexOf("\n")) >= 0) {
        accept(remainder.slice(0, newline));
        remainder = remainder.slice(newline + 1);
      }
    } catch (error) { failure = error; killed = true; }
  }
  try {
    if (!failure && remainder) accept(remainder);
    if (!failure && code === 0) consume({ kind: "scan-end" });
  } catch (error) { failure = error; }
  if (failure) return { seen, killed, error: failure.message };
  if (code !== 0) return { seen, killed, error: "ffprobe could not read the file." };
  return { seen, killed, records };
}

/** ffprobe's compact output, some of it wrong, cut into chunks at any place. */
function generatedOutput(seed) {
  const random = numbers(seed);
  const whole = count => Math.floor(random() * count);
  const words = ["", "a", "value", "x|y", "éж", "a\\|b", "a\\nb", "=", "\r"];
  const line = () => {
    const which = random();
    if (which < 0.15) return "";
    if (which < 0.18) return "packet|noequals";
    if (which < 0.20) return "packet|key=1|key=2";
    if (which < 0.22) return "packet|key=value\\";
    if (which < 0.24) return "boom|key=1";
    const fields = Array.from({ length: whole(4) }, (_, at) => `key${at}=${words[whole(words.length)]}`);
    return [random() < 0.5 ? "packet" : "stream", ...fields].join("|") + (random() < 0.2 ? "\r" : "");
  };
  let text = Array.from({ length: whole(12) }, line).join("\n");
  if (random() < 0.7) text += "\n";
  const chunks = [];
  const widest = random() < 0.3 ? 3 : 40;
  for (let at = 0; at < text.length;) {
    const size = whole(widest);
    chunks.push(text.slice(at, at + size));
    at += size;
  }
  return { chunks, statement: random() < 0.5 ? "streams" : "packets", code: random() < 0.9 ? 0 : 1,
    onRecord: record => { if (record.kind === "boom") throw new Error("The record was refused."); } };
}

test("probe output is split into the same records, in order, and fails at the same line as the splitting of the whole open line", async () => {
  const outcomes = { resolved: 0, refused: 0 };
  for (let seed = 1; seed <= 3000; seed++) {
    const output = generatedOutput(seed);
    const expected = splitByRule(output);
    const actual = await probe(output);
    assert.deepEqual(actual, expected, `seed ${seed}: ${JSON.stringify(output.chunks)}`);
    outcomes[expected.error ? "refused" : "resolved"]++;
  }
  assert.ok(outcomes.resolved > 500 && outcomes.refused > 300, `both outcomes were generated: ${JSON.stringify(outcomes)}`);
});

// Small chunks: the splitter's work is by the chunk, and the line stays short enough to hold.
const CHUNK_CHARACTERS = 64;

// The process fails before the line ends, so the line is split and never parsed:
// the parser of the record would otherwise take most of the time.
test("one unfinished line arriving in n chunks is split in time proportional to n", { timeout: 90_000 }, async () => {
  await assertProportional(1000, {
    build: count => Array.from({ length: count }, () => "a".repeat(CHUNK_CHARACTERS)),
    work: async chunks => {
      const child = fakeChild();
      const answer = probePackets({ url: "http://127.0.0.1:9/none", statement: "streams", ffprobeBin: "ffprobe-chosen",
        spawnProcess: () => child });
      for (const chunk of chunks) child.stdout.emit("data", chunk);
      child.emit("error", new Error("The process failed."));
      child.emit("close", 1);
      await assert.rejects(answer, /The process failed/);
    }
  });
});
