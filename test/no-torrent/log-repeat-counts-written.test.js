/**
 * @file The count of a folded log line is written when its entry ends
 * (torrent-tv/meta#239, log-repeat-counts-written).
 *
 * The logger folds a line that repeats verbatim and says how many it held back
 * when the same line is printed again. Three things end an entry without a next
 * print: the table of 512 keys is full and the oldest entry is dropped, the line
 * is never said again, and the process ends. Reproduced 2026-12-22 with this
 * logger: a line said 4 times, then 600 distinct lines, then the first line once
 * more after its interval gave two printed lines with counts `0, 0`; the three
 * held-back repeats were written nowhere.
 *
 * Each case takes a copy of the logger of its own (`helpers/logger-copy.js`),
 * a clock it moves itself and the console it reads: no timer, no file, no
 * thread. The proxy's shutdown is checked on the shared module, because that is
 * the one it imports. Nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { clockAt, consoleOf, loggerCopy } from "./helpers/logger-copy.js";
import { codeOf, jsFilesUnder } from "./helpers/source-text.js";
import { until } from "./helpers/wait.js";

const FIRST_PRINT_MS = 10_000;
/** Far past the longest interval the repeat rule holds a line for, whatever it is: a day. */
const A_DAY_MS = 24 * 60 * 60 * 1000;

const CLOSING = /^\[proxy-client\] \[[0-9:.]+\] (.*) \[said (\d+) more time\(s\) in the last [0-9.]+s, closed: ([a-z ]+)\]$/;

/** What the console received, as closing lines: the text of the held line, its count and why it was closed. */
const closings = lines => lines.map(line => line.text.match(CLOSING)).filter(Boolean)
  .map(([, text, count, reason]) => ({ text, count: Number(count), reason }));

/** The log lines of `text` whatever their ending: printed on their own, with a count, or closed. */
const aboutText = (lines, text) => lines.filter(line => line.text.includes(text));

/** `count` distinct lines, each said once, the first at `start`. */
function say(log, level, count, name) {
  for (let place = 0; place < count; place += 1) log.logger[level](`${name} ${place}`);
}

for (const [level, method] of [["info", "log"], ["success", "log"], ["warn", "warn"], ["error", "error"]]) {
  test(`a line said at ${level} with three repeats held back is evicted at the cap: it is written once with its count, at ${level}, before the line that evicted it`,
    { timeout: 10_000 }, async t => {
      const log = await loggerCopy();
      const lines = consoleOf(t);
      const clock = clockAt(t, FIRST_PRINT_MS);
      assert.equal(typeof log.REPEAT_KEYS, "number", "the cap of the table is exported for this check (design, section 4 item 6)");
      log.logger[level]("the held line");
      for (let again = 0; again < 3; again += 1) {
        clock.at += 100;
        log.logger[level]("the held line");
      }
      assert.equal(lines.length, 1, "the three repeats are held back");
      // The held line is one key of the table, so the table is full when the line before the last one of `REPEAT_KEYS` is in.
      for (let place = 1; place < log.REPEAT_KEYS; place += 1) log.logger.info(`filler ${place}`);
      assert.deepEqual(closings(lines), [], "nothing is closed while the table has room");
      log.logger.info(`filler ${log.REPEAT_KEYS}`);
      assert.deepEqual(closings(lines), [{ text: "the held line", count: 3, reason: "table full" }]);
      const written = lines.findIndex(line => CLOSING.test(line.text));
      assert.equal(lines[written].method, method, "the closing line keeps the level of the held line");
      assert.match(lines[written].text, /in the last 0\.3s, closed: table full\]$/, "the time is that from the line's print to the moment its entry ended: 300 ms");
      assert.ok(lines[written + 1].text.endsWith(`filler ${log.REPEAT_KEYS}`), "the line that evicted it comes after it");
      assert.equal(lines.length, 1 + log.REPEAT_KEYS + 1, "the held line, every filler and one closing line");
    });
}

test("a line said once is evicted at the cap and writes nothing", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  const lines = consoleOf(t);
  clockAt(t, FIRST_PRINT_MS);
  assert.equal(typeof log.REPEAT_KEYS, "number", "the cap of the table is exported for this check (design, section 4 item 6)");
  log.logger.info("said once");
  say(log, "info", log.REPEAT_KEYS + 1, "filler");
  assert.equal(aboutText(lines, "said once").length, 1, "it was printed once and nothing was written for it later");
  assert.deepEqual(closings(lines), []);
  assert.equal(lines.length, 1 + log.REPEAT_KEYS + 1);
});

test("a line said three times and not said again is closed by the next line written once the longest interval has passed",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    for (let said = 0; said < 3; said += 1) {
      log.logger.warn("the line not said again");
      clock.at += 100;
    }
    assert.equal(lines.length, 1);
    clock.at += A_DAY_MS;
    log.logger.info("another line");
    assert.deepEqual(closings(lines), [{ text: "the line not said again", count: 2, reason: "not said again" }]);
    assert.equal(lines.length, 3, "the first print, the closing line and the line that was written");
    assert.equal(lines[1].method, "warn", "the closing line keeps the level of the held line");
    assert.ok(lines[2].text.endsWith("another line"), "the line that was written comes after it");
  });

test("a line closed for not being said again starts again without a count when it is said later",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    log.logger.info("the line not said again");
    log.logger.info("the line not said again");
    log.logger.info("the line not said again");
    clock.at += A_DAY_MS;
    log.logger.info("another line");
    const before = lines.length;
    clock.at += 1_000;
    log.logger.info("the line not said again");
    assert.equal(lines.length, before + 1);
    assert.match(lines.at(-1).text, /^\[proxy-client\] \[[0-9:.]+\] the line not said again$/, "no count: it was written when its entry ended");
  });

test("a line said once and not said again writes nothing when the longest interval has passed", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  const lines = consoleOf(t);
  const clock = clockAt(t, FIRST_PRINT_MS);
  log.logger.info("said once");
  clock.at += A_DAY_MS;
  log.logger.info("another line");
  assert.equal(lines.length, 2);
  assert.deepEqual(closings(lines), []);
});

test("a line with held repeats is not closed by another line while it is inside the longest interval",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    for (let said = 0; said < 3; said += 1) log.logger.info("the held line");
    // Five seconds: past the line's own first interval, a fraction of the longest one.
    clock.at += 5_000;
    log.logger.info("another line");
    assert.deepEqual(closings(lines), []);
    assert.equal(lines.length, 2);
  });

/**
 * The longest time the repeat rule holds a line back, measured as a reader of the log sees it: a line said every
 * millisecond is printed again after a hold that doubles with each print and stops growing at the longest one.
 *
 * @param {Awaited<ReturnType<typeof loggerCopy>>} log
 * @param {Array<{ text: string }>} lines
 * @param {{ at: number }} clock
 * @returns {number} Milliseconds.
 */
function longestHold(log, lines, clock) {
  const holds = [];
  let printedAt = clock.at;
  log.logger.info("the measured line");
  while (holds.length < 2 || holds.at(-1) !== holds.at(-2)) {
    const before = lines.length;
    const started = clock.at;
    while (lines.length === before) {
      assert.ok(clock.at - started < A_DAY_MS, "the measured line is printed again within a day");
      clock.at += 1;
      log.logger.info("the measured line");
    }
    holds.push(clock.at - printedAt);
    printedAt = clock.at;
  }
  return holds.at(-1);
}

test("a line with held repeats is closed for not being said again once its last print is older than the longest interval, and not when it is as old",
  { timeout: 30_000 }, async t => {
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    const longest = longestHold(await loggerCopy(), lines, clock);
    const log = await loggerCopy();
    const printedAt = clock.at;
    log.logger.info("the held line");
    log.logger.info("the held line");
    clock.at = printedAt + longest;
    log.logger.info("a line at the edge");
    assert.deepEqual(closings(lines), [], "as old as the longest interval: the entry is kept");
    clock.at += 1;
    log.logger.info("a line past the edge");
    assert.deepEqual(closings(lines), [{ text: "the held line", count: 1, reason: "not said again" }], "older than it: closed");
  });

test("a line printed again, after its own interval and inside the longest one, closes the entries older than the longest interval",
  { timeout: 30_000 }, async t => {
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    const longest = longestHold(await loggerCopy(), lines, clock);
    const log = await loggerCopy();
    const printedAt = clock.at;
    log.logger.info("line A");
    log.logger.info("line A");
    clock.at += 1;
    log.logger.info("line B");
    clock.at = printedAt + longest + 1;
    const before = lines.length;
    log.logger.info("line B");
    assert.deepEqual(closings(lines), [{ text: "line A", count: 1, reason: "not said again" }]);
    assert.equal(lines.length - before, 2, "the closing line and line B, printed again");
    assert.ok(lines.at(-1).text.endsWith("line B"), "line B comes after the closing line");
  });

/** Lines said so that their entries are in the order A, B, C, with A printed again and held again after its interval. */
function sayThreeLines(log, clock) {
  log.logger.warn("line A");
  log.logger.warn("line A");
  log.logger.warn("line A");
  clock.at += 10;
  log.logger.error("line B");
  log.logger.error("line B");
  clock.at += 10;
  log.logger.info("line C");
  // A is printed again after its first interval, which puts it after B and C; once more at that moment, it is held again.
  clock.at += 1_100;
  log.logger.warn("line A");
  log.logger.warn("line A");
}

test("closeRepeatCounts writes one closing line for each line with held repeats, the one printed longest ago first, at its own level",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    sayThreeLines(log, clock);
    const before = lines.length;
    log.closeRepeatCounts();
    assert.deepEqual(closings(lines.slice(before)), [
      { text: "line B", count: 1, reason: "shutdown" },
      { text: "line A", count: 1, reason: "shutdown" }
    ]);
    assert.deepEqual(lines.slice(before).map(line => line.method), ["error", "warn"], "each at the level of its held line");
    assert.equal(lines.length, before + 2, "line C had no held repeat and writes nothing");
  });

test("a second closeRepeatCounts writes nothing, and a line said after the first is a first print again",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    sayThreeLines(log, clock);
    log.closeRepeatCounts();
    const closed = lines.length;
    log.closeRepeatCounts();
    assert.equal(lines.length, closed, "the second call has nothing to write");
    log.logger.warn("line A");
    assert.equal(lines.length, closed + 1, "the table is empty: the line is printed, not held");
    assert.ok(!lines.at(-1).text.includes("said"), "and it carries no count");
    log.logger.warn("line A");
    assert.equal(lines.length, closed + 1, "it is held now as any first print is");
  });

test("closeRepeatCounts writes nothing when no line has held repeats", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  const lines = consoleOf(t);
  clockAt(t, FIRST_PRINT_MS);
  log.logger.info("said once");
  assert.equal(typeof log.closeRepeatCounts, "function", "the shutdown writer is exported");
  log.closeRepeatCounts();
  assert.equal(lines.length, 1);
});

test("closeRepeatCounts on a thread that forwards its lines hands each closing line to the forwarder at its level, with the time it was held",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    const sent = [];
    log.forwardLogsTo((level, line) => { sent.push({ level, line }); });
    for (let said = 0; said < 3; said += 1) {
      log.logger.warn("the line of the thread");
      clock.at += 100;
    }
    assert.equal(sent.length, 1, "the repeats are held back");
    log.closeRepeatCounts();
    assert.deepEqual(sent.slice(1), [{ level: "warn",
      line: "the line of the thread [said 2 more time(s) in the last 0.3s, closed: shutdown]" }]);
  });

/** A log file in a directory of the case's own, and its text. */
function logFileOf(t, log) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "log-repeat-counts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "proxy.log");
  log.logToFile(file);
  // The stream opens the file after `logToFile` returns, so the file may not be there when it is first asked for.
  return () => existsSync(file) ? readFileSync(file, "utf8") : "";
}

test("closeRepeatCounts writes the closing lines to the file as well as to the console", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  const lines = consoleOf(t);
  const clock = clockAt(t, FIRST_PRINT_MS);
  const held = logFileOf(t, log);
  for (let said = 0; said < 3; said += 1) {
    log.logger.info("the line of the file");
    clock.at += 100;
  }
  log.closeRepeatCounts();
  log.logger.info("the last line of the case");
  await until(() => held().includes("the last line of the case"), "the file to hold the last line");
  const inFile = held().split("\n");
  const closing = inFile.findIndex(line => line.includes("closed: shutdown"));
  assert.ok(closing >= 0, `the file has no closing line: ${JSON.stringify(inFile)}`);
  assert.match(inFile[closing], /^\[proxy-client\] \[[0-9:.]+\] the line of the file \[said 2 more time\(s\) in the last 0\.3s, closed: shutdown\]$/);
  assert.ok(inFile[closing + 1].endsWith("the last line of the case"));
  assert.equal(closings(lines).length, 1, "and the console has it once");
});

test("a thread that forwards its lines does not write them to a file of its own", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  consoleOf(t);
  const held = logFileOf(t, log);
  const sent = [];
  log.forwardLogsTo((level, line) => { sent.push({ level, line }); });
  log.logger.info("the forwarded line");
  log.forwardLogsTo(null);
  log.logger.info("the last line of the case");
  await until(() => held().includes("the last line of the case"), "the file to hold the last line");
  assert.deepEqual(sent, [{ level: "info", line: "the forwarded line" }]);
  assert.ok(!held().includes("the forwarded line"), "the owner of the file writes the line, not the thread that forwarded it");
});

test("the proxy's shutdown writes the counts after closing its resources and before it exits",
  { timeout: 10_000 }, async () => {
    const { createProxyShutdown } = await import("../../services/server/proxy-shutdown.js");
    const { logger } = await import("../../utils/logger.js");
    const events = [];
    const real = { log: console.log, warn: console.warn, error: console.error };
    for (const method of Object.keys(real)) console[method] = text => events.push(`console: ${String(text)}`);
    try {
      for (let said = 0; said < 3; said += 1) logger.info("said three times before the shutdown");
      const controller = createProxyShutdown({
        disconnectTunnel: () => Promise.resolve(),
        closeResources: async () => { events.push("closeResources"); },
        exit: code => { events.push(`exit ${code}`); }
      });
      await controller.shutdown("SIGTERM");
    } finally {
      Object.assign(console, real);
    }
    const written = events.flatMap((event, place) => event.includes("closed: shutdown") ? [place] : []);
    assert.equal(written.length, 1, "one closing line");
    assert.match(events[written[0]], /said three times before the shutdown \[said 2 more time\(s\) in the last [0-9.]+s, closed: shutdown\]/);
    assert.ok(events.indexOf("closeResources") < written[0], "after the resources are closed");
    assert.ok(written[0] < events.indexOf("exit 0"), "before the process exits");
  });

test("the proxy's shutdown writes the counts also when closing its resources failed, and exits with 1 after them",
  { timeout: 10_000 }, async () => {
    const { createProxyShutdown } = await import("../../services/server/proxy-shutdown.js");
    const { logger } = await import("../../utils/logger.js");
    const events = [];
    const real = { log: console.log, warn: console.warn, error: console.error };
    for (const method of Object.keys(real)) console[method] = text => events.push(`console: ${String(text)}`);
    try {
      for (let said = 0; said < 3; said += 1) logger.info("said three times before the failed shutdown");
      const controller = createProxyShutdown({
        disconnectTunnel: () => Promise.resolve(),
        closeResources: async () => { throw new Error("the resources would not close"); },
        exit: code => { events.push(`exit ${code}`); }
      });
      await controller.shutdown("SIGTERM");
    } finally {
      Object.assign(console, real);
    }
    const written = events.findIndex(event => event.includes("said three times before the failed shutdown [said 2 more time(s)") && event.includes("closed: shutdown"));
    assert.ok(written >= 0, `no closing line: ${JSON.stringify(events)}`);
    assert.ok(written < events.indexOf("exit 1"), "before the process exits with 1");
  });

// WHY SOURCE-LEVEL: the torrent thread's entry file starts a torrent pool when it is imported, which no check here may
// do (AGENTS.md, "NEVER START A REAL TORRENT LOCALLY"), so the file is read as text and never imported. It is found by its
// name in the folder of the thread, not named by path.
test("the torrent thread writes the counts in its exit handler, before its last line", { timeout: 10_000 }, () => {
  const entry = jsFilesUnder("services/torrent/worker").find(file => path.basename(file) === "worker.js");
  assert.ok(entry, "the torrent thread's entry file is in its folder");
  const code = codeOf(readFileSync(entry, "utf8"));
  assert.match(code, /import \{[^}]*\bcloseRepeatCounts\b[^}]*\} from "\.\.\/\.\.\/\.\.\/utils\/logger\.js"/);
  const handler = code.match(/process\.on\("exit", \(code\) => \{([\s\S]*?)\n\}\);/);
  assert.ok(handler, "the thread has an exit handler");
  const body = handler[1];
  assert.match(body, /\bcloseRepeatCounts\(\)/);
  assert.match(body, /(?:^|[;}])\s*closeRepeatCounts\(\);/, "a statement of its own, not the body of a condition");
  assert.ok(body.indexOf("closeRepeatCounts()") < body.indexOf("thread ending with code"), "before its last line");
});

/** How many times a line was said, as the lines written for it say: printed ones, and every count written with any line. */
function accountOf(lines, text) {
  const about = aboutText(lines, text);
  const printed = about.filter(line => !line.text.includes("closed: ")).length;
  const counted = about.reduce((sum, line) => sum + Number(line.text.match(/said (\d+) more time/)?.[1] ?? 0), 0);
  return { printed, counted, said: printed + counted };
}

test("the lines printed for a line plus the counts written for it are the times it was said, over an eviction, an age and a shutdown",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, FIRST_PRINT_MS);
    assert.equal(typeof log.REPEAT_KEYS, "number", "the cap of the table is exported for this check (design, section 4 item 6)");
    const text = "the line counted";
    // 1. Said four times, then dropped for room.
    for (let said = 0; said < 4; said += 1) log.logger.info(text);
    say(log, "info", log.REPEAT_KEYS, "filler");
    assert.equal(accountOf(lines, text).said, 4, "after the eviction");
    // 2. Said three times, then not said again for longer than the longest interval.
    for (let said = 0; said < 3; said += 1) log.logger.info(text);
    clock.at += A_DAY_MS;
    log.logger.info("another line");
    assert.equal(accountOf(lines, text).said, 7, "after the age");
    // 3. Said twice, then the process ends.
    log.logger.info(text);
    log.logger.info(text);
    assert.equal(typeof log.closeRepeatCounts, "function", "the shutdown writer is exported");
    log.closeRepeatCounts();
    assert.deepEqual(accountOf(lines, text), { printed: 3, counted: 6, said: 9 });
    assert.deepEqual(closings(lines).map(({ reason }) => reason), ["table full", "not said again", "shutdown"]);
  });

test("a line of the torrent thread evicted from its table reaches the forwarder at its level, and the main thread writes it as it is, once each time",
  { timeout: 10_000 }, async t => {
    const thread = await loggerCopy();
    const main = await loggerCopy();
    const lines = consoleOf(t);
    clockAt(t, FIRST_PRINT_MS);
    assert.equal(typeof thread.REPEAT_KEYS, "number", "the cap of the table is exported for this check (design, section 4 item 6)");
    const sent = [];
    thread.forwardLogsTo((level, line) => { sent.push({ level, line }); });
    for (let said = 0; said < 3; said += 1) thread.logger.warn("the line of the thread");
    say(thread, "info", thread.REPEAT_KEYS, "filler");
    const closing = sent.filter(({ line }) => line.includes("closed: table full"));
    assert.equal(closing.length, 1);
    assert.equal(closing[0].level, "warn", "the held line's level travels with its closing line");
    assert.match(closing[0].line, /^the line of the thread \[said 2 more time\(s\) in the last [0-9.]+s, closed: table full\]$/);
    assert.ok(sent[sent.indexOf(closing[0]) + 1].line.endsWith(`filler ${thread.REPEAT_KEYS - 1}`), "it comes before the line that evicted it");
    const before = lines.length;
    for (const { level, line } of sent) main.writeAlreadyDecided(level, `torrent-worker: ${line}`);
    assert.equal(lines.length - before, sent.length, "every line the thread decided is written, none folded");
    main.writeAlreadyDecided("warn", `torrent-worker: ${closing[0].line}`);
    main.writeAlreadyDecided("warn", `torrent-worker: ${closing[0].line}`);
    assert.deepEqual(lines.slice(-2).map(line => line.method), ["warn", "warn"], "the same closing line twice is two lines");
    const untimed = line => line.text.replace(/^\[proxy-client\] \[[0-9:.]+\] /, "");
    assert.equal(untimed(lines.at(-1)), `torrent-worker: ${closing[0].line}`);
    assert.equal(untimed(lines.at(-2)), untimed(lines.at(-1)));
  });

// Seam: `createProxyShutdown({ exit })` is the one the code offers. `bin/cli.js` passes `process.exit`, and the logger's
// file is an asynchronous `fs.WriteStream`, so the file holds a line only once the stream has finished. The spec
// names no function that ends the stream; the check reads the file at the moment `exit` is called.
test("the proxy's shutdown has the closing lines in the log file before it exits",
  { timeout: 10_000 }, async t => {
    const { createProxyShutdown } = await import("../../services/server/proxy-shutdown.js");
    const shared = await import("../../utils/logger.js");
    consoleOf(t);
    const directory = mkdtempSync(path.join(os.tmpdir(), "log-repeat-counts-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const file = path.join(directory, "proxy.log");
    shared.logToFile(file);
    for (let said = 0; said < 3; said += 1) shared.logger.info("said three times before the file shutdown");
    await until(() => existsSync(file) && readFileSync(file, "utf8").includes("said three times before the file shutdown"), "the file to hold the first print");
    let inFileAtExit = null;
    const controller = createProxyShutdown({
      disconnectTunnel: () => Promise.resolve(),
      closeResources: async () => {},
      exit: () => { inFileAtExit = readFileSync(file, "utf8"); }
    });
    await controller.shutdown("SIGTERM");
    assert.notEqual(inFileAtExit, null, "exit was called");
    assert.match(inFileAtExit, /said three times before the file shutdown \[said 2 more time\(s\) in the last [0-9.]+s, closed: shutdown\]/,
      "the closing line is in the file when the process is told to exit");
  });
