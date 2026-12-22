/**
 * @file The text of a log message cannot forge a record or steer a terminal
 * (torrent-tv/meta#239, log-text-escaped).
 *
 * `write` put the caller's text into the console and the file as it was. A
 * torrent's file name is arbitrary bytes chosen by a stranger, and a viewer's
 * request carries a decoded route parameter (`x%0a%1b%5b2J.m4s` arrives as
 * `"x\n\u001b[2J.m4s"`), so a name could hold a line feed followed by
 * `[proxy-client] [hh:mm:ss.mmm] ...`, an escape sequence, a carriage return or
 * a bidirectional control. The logger writes such characters as visible escapes
 * and marks every physical line after the first of a message with `| `.
 *
 * Each case takes a copy of the logger of its own (`helpers/logger-copy.js`)
 * and the console it reads. The file is a temporary file the case makes, reads
 * and removes. Nothing here reaches a torrent or a network.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import chalk from "chalk";
import { clockAt, consoleOf, loggerCopy } from "./helpers/logger-copy.js";
import { until } from "./helpers/wait.js";

const RECORD = /^\[proxy-client\] \[[0-9:.]+\] /;

/** The physical lines the console received, in order, one entry for each line feed of a text. */
const physicalLines = lines => lines.flatMap(line => line.text.split("\n"));

/** The text of a record without the prefix and the time the logger puts before it. */
const afterPrefix = line => line.replace(RECORD, "");

/** A log file in a directory of the case's own, and the lines it holds once `last` has been written to it. */
async function fileOf(t, log) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "log-text-escaped-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "proxy.log");
  log.logToFile(file);
  // The stream opens the file after `logToFile` returns, so the file may not be there when it is first asked for.
  const held = () => existsSync(file) ? readFileSync(file, "utf8") : "";
  return {
    lines: async last => {
      log.logger.info(last);
      await until(() => held().includes(last), "the file to hold the last line");
      return held().split("\n");
    }
  };
}

/** What the characters of the first test are written as. */
const RAW = "a\u001b[2Jb\rc\u007fd\u0085e\u2028f\u202eg\th";
const ESCAPED = "a\\x1B[2Jb\\x0Dc\\x7Fd\\x85e\\u{2028}f\\u{202E}g\th";
const RAW_CHARACTERS = ["\u001b", "\r", "\u007f", "\u0085", "\u2028", "\u202e"];

for (const [level, method] of [["info", "log"], ["success", "log"], ["warn", "warn"], ["error", "error"]]) {
  test(`a message at ${level} with an escape, a carriage return, DEL, U+0085, U+2028, U+202E and a tab is written to the console and the file with visible escapes and the tab`,
    { timeout: 10_000 }, async t => {
      const log = await loggerCopy();
      const lines = consoleOf(t);
      const file = await fileOf(t, log);
      log.logger[level](`${level} ${RAW}`);
      const inFile = await file.lines("the last line of the case");
      const onConsole = lines.filter(line => line.text.includes(`${level} `)).map(line => line.text);
      assert.equal(onConsole.length, 1);
      assert.equal(lines.find(line => line.text.includes(`${level} `)).method, method);
      assert.equal(afterPrefix(onConsole[0]), `${level} ${ESCAPED}`);
      assert.ok(inFile.some(line => RECORD.test(line) && afterPrefix(line) === `${level} ${ESCAPED}`),
        `the file has no line of the escaped text: ${JSON.stringify(inFile)}`);
      for (const raw of RAW_CHARACTERS) {
        assert.ok(!onConsole[0].includes(raw), `U+${raw.codePointAt(0).toString(16)} reached the console`);
        assert.ok(!inFile.join("\n").includes(raw), `U+${raw.codePointAt(0).toString(16)} reached the file`);
      }
    });
}

const hex = (code, width) => code.toString(16).toUpperCase().padStart(width, "0");

/** What the console received for one message said to a logger of its own, after the prefix and the time. */
async function writtenFor(lines, text) {
  const log = await loggerCopy();
  const before = lines.length;
  log.logger.info(text);
  return afterPrefix(lines[before].text);
}

test("every control character below U+0020 except tab and line feed, and DEL, is written as \\xHH, upper-case, two digits",
  { timeout: 10_000 }, async t => {
    const lines = consoleOf(t);
    const codes = [...Array(0x20).keys(), 0x7f].filter(code => code !== 0x09 && code !== 0x0a);
    for (const code of codes) {
      assert.equal(await writtenFor(lines, `<${String.fromCodePoint(code)}>`), `<\\x${hex(code, 2)}>`, `U+${hex(code, 4)}`);
    }
  });

test("every control character of the C1 range is written as \\xHH, upper-case, two digits",
  { timeout: 10_000 }, async t => {
    const lines = consoleOf(t);
    for (let code = 0x80; code <= 0x9f; code += 1) {
      assert.equal(await writtenFor(lines, `<${String.fromCodePoint(code)}>`), `<\\x${hex(code, 2)}>`, `U+${hex(code, 4)}`);
    }
  });

test("a line separator, a paragraph separator and every bidirectional control are written as \\u{H}, upper-case, no padding",
  { timeout: 10_000 }, async t => {
    const lines = consoleOf(t);
    const codes = [0x2028, 0x2029, 0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
    for (const code of codes) {
      assert.equal(await writtenFor(lines, `<${String.fromCodePoint(code)}>`), `<\\u{${hex(code, 1)}}>`, `U+${hex(code, 4)}`);
    }
  });

test("text that is not a control character is written as it is: tab, backslashes, letters of any script, and the characters next to the escaped ranges",
  { timeout: 10_000 }, async t => {
    const lines = consoleOf(t);
    const kept = [
      "tab\there", "C:\\Users\\name\\file.mkv", "a literal \\x1b stays text", "\u00ff\u0100 \u00ffÿĀ", "日本語 Привет",
      // The characters either side of the C0 range, of DEL and of the C1 range, and a joiner inside an emoji sequence.
      "edges \u0020\u007e\u00a0\u00a1", "family \u{1f468}\u200d\u{1f469}"
    ];
    for (const text of kept) assert.equal(await writtenFor(lines, text), text, JSON.stringify(text));
  });

test("an empty message is written as the prefix and the time alone", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  const lines = consoleOf(t);
  log.logger.info("");
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /^\[proxy-client\] \[[0-9:.]+\] $/);
});

test("a message that is not a string is written as the text it stands for, as a template would write it",
  { timeout: 10_000 }, async t => {
    const lines = consoleOf(t);
    const log = await loggerCopy();
    log.logger.info(42);
    log.logger.info(undefined);
    log.logger.info({ toString: () => "an object\u001b[2J" });
    assert.deepEqual(lines.map(line => afterPrefix(line.text)), ["42", "undefined", "an object\\x1B[2J"]);
  });

/** The sequence that starts a colour in the console: `ESC [ <number> m`. */
const colourOf = text => text.match(new RegExp(`^${String.fromCharCode(27)}\\[([0-9;]+)m`))?.[1];

test("each level is printed in the colour of its level through the method of its level: error red, warn yellow, success green, info cyan",
  { timeout: 10_000 }, async t => {
    const colours = chalk.level;
    chalk.level = 1;
    t.after(() => { chalk.level = colours; });
    const raw = [];
    for (const method of ["log", "warn", "error"]) t.mock.method(console, method, text => { raw.push({ method, text: String(text) }); });
    const log = await loggerCopy();
    for (const level of ["error", "warn", "success", "info"]) log.logger[level](`said at ${level}`);
    // Red 31, yellow 33, green 32 and cyan 36 are the colours chalk writes at its basic level.
    assert.deepEqual(raw.map(line => [line.method, colourOf(line.text)]),
      [["error", "31"], ["warn", "33"], ["log", "32"], ["log", "36"]]);
    assert.ok(raw.every(line => /^\[proxy-client\] \[[0-9:.]+\] said at /.test(line.text.replace(/\u001b\[[0-9;]*m/g, ""))));
  });

test("the captured console of a check holds the line without its colour", { timeout: 10_000 }, async t => {
  const colours = chalk.level;
  chalk.level = 1;
  t.after(() => { chalk.level = colours; });
  const lines = consoleOf(t);
  const log = await loggerCopy();
  log.logger.error("said at error");
  assert.match(lines[0].text, /^\[proxy-client\] \[[0-9:.]+\] said at error$/);
});

test("a message with a line feed gives every physical line after the first the marker, and the lines keep their text",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const file = await fileOf(t, log);
    log.logger.error("Error: something failed\n    at one (a.js:1:1)\n    at two (b.js:2:2)");
    const onConsole = physicalLines(lines).slice(-3);
    const inFile = await file.lines("the last line of the case");
    const expected = ["Error: something failed", "|     at one (a.js:1:1)", "|     at two (b.js:2:2)"];
    assert.deepEqual([afterPrefix(onConsole[0]), onConsole[1], onConsole[2]], expected);
    const start = inFile.findIndex(line => line.includes("Error: something failed"));
    assert.deepEqual([afterPrefix(inFile[start]), inFile[start + 1], inFile[start + 2]], expected);
    assert.ok(RECORD.test(onConsole[0]) && RECORD.test(inFile[start]), "the first line has the prefix and the time");
  });

test("an empty line inside a message and a carriage return before a line feed keep their place and get the marker",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    log.logger.info("one\n\ntwo");
    log.logger.info("three\r\nfour");
    const written = physicalLines(lines);
    assert.deepEqual([afterPrefix(written[0]), ...written.slice(1, 3)], ["one", "| ", "| two"]);
    assert.deepEqual([afterPrefix(written[3]), ...written.slice(4, 5)], ["three\\x0D", "| four"]);
    assert.equal(written.length, 5);
  });

test("a message that holds a second record writes exactly one physical line that begins with the prefix, in the console and in the file",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const file = await fileOf(t, log);
    log.logger.info('torrent "a\n[proxy-client] [12:00:00.000] forged"');
    const inFile = await file.lines("the last line of the case");
    const startsRecord = line => line.startsWith("[proxy-client] [");
    const forged = physicalLines(lines).filter(line => line.includes("forged"));
    assert.equal(forged.length, 1);
    assert.equal(forged[0], '| [proxy-client] [12:00:00.000] forged"');
    assert.equal(physicalLines(lines).filter(line => line.includes("torrent \"a") || line.includes("forged")).filter(startsRecord).length, 1,
      "one record on the console");
    assert.equal(inFile.filter(line => line.includes("forged")).length, 1);
    assert.equal(inFile.find(line => line.includes("forged")), '| [proxy-client] [12:00:00.000] forged"');
    assert.equal(inFile.filter(line => line.includes("torrent \"a") || line.includes("forged")).filter(startsRecord).length, 1,
      "one record in the file");
  });

test("a repeat count written after a message of several lines is written once, and no line after the first lacks the marker",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const clock = clockAt(t, 10_000);
    for (let said = 0; said < 3; said += 1) log.logger.warn("ffmpeg said\nline two");
    clock.at += 1_100;
    log.logger.warn("ffmpeg said\nline two");
    const written = physicalLines(lines);
    assert.equal(written.filter(line => line.includes("said 2 more time(s)")).length, 1);
    assert.deepEqual(written.filter(line => !RECORD.test(line)).filter(line => !line.startsWith("| ")), [],
      "every physical line is a record or a continuation");
    assert.equal(written.filter(line => RECORD.test(line)).length, 2, "two prints, two records");
  });

test("a line already decided on the torrent thread is written escaped and marked as a line of the main thread",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const file = await fileOf(t, log);
    log.writeAlreadyDecided("warn", "torrent-worker: x\u001b[2J y\n[proxy-client] [12:00:00.000] z");
    const inFile = await file.lines("the last line of the case");
    const written = physicalLines(lines).filter(line => !line.includes("logging to"));
    assert.deepEqual([afterPrefix(written[0]), written[1]], ["torrent-worker: x\\x1B[2J y", "| [proxy-client] [12:00:00.000] z"]);
    assert.equal(lines.find(line => line.text.includes("torrent-worker")).method, "warn");
    const start = inFile.findIndex(line => line.includes("torrent-worker"));
    assert.deepEqual([afterPrefix(inFile[start]), inFile[start + 1]], ["torrent-worker: x\\x1B[2J y", "| [proxy-client] [12:00:00.000] z"]);
    assert.ok(!inFile.join("\n").includes("\u001b"), "no escape character reached the file");
  });

test("writing the text of a line that was written a second time changes nothing", { timeout: 10_000 }, async t => {
  const log = await loggerCopy();
  const lines = consoleOf(t);
  log.logger.info(`name ${RAW}`);
  const first = afterPrefix(lines[0].text);
  assert.equal(first, `name ${ESCAPED}`);
  log.writeAlreadyDecided("info", first);
  assert.equal(afterPrefix(lines[1].text), first, "the text that is already written out is written as it is");
});

test("the repeat table's key is the escaped text: the raw text and the text written for it are one line",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    log.logger.info(`name ${RAW}`);
    log.logger.info(`name ${ESCAPED}`);
    assert.equal(lines.length, 1, "the second is a repeat of the first: their escaped text is the same");
  });

test("a multi-line line of the torrent thread is marked once on the main thread: the thread forwards the line without the marker",
  { timeout: 10_000 }, async t => {
    const thread = await loggerCopy();
    const main = await loggerCopy();
    const lines = consoleOf(t);
    const sent = [];
    thread.forwardLogsTo((level, line) => { sent.push({ level, line }); });
    thread.logger.info("first line\nsecond line");
    assert.equal(sent.length, 1);
    const before = lines.length;
    main.writeAlreadyDecided(sent[0].level, `torrent-worker: ${sent[0].line}`);
    assert.deepEqual(physicalLines(lines.slice(before)).map((line, place) => place === 0 ? afterPrefix(line) : line),
      ["torrent-worker: first line", "| second line"]);
  });

// `logToFile` writes the path and the message of an error into three console lines of its own, outside `write`.
const FORGED_DIRECTORY = "no-such-directory-\u001b[2J-\u202E";

test("logToFile writes a path with a control character escaped in the line that says it logs there",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const directory = mkdtempSync(path.join(os.tmpdir(), "log-text-escaped-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    log.logToFile(path.join(directory, "proxy-\u001b[2J.log"));
    const said = lines.map(line => line.text).filter(text => text.includes("logging to"));
    assert.equal(said.length, 1);
    assert.ok(said[0].includes("proxy-\\x1B[2J.log"), `the path is written escaped: ${JSON.stringify(said[0])}`);
    assert.ok(!said[0].includes("\u001b"), "no escape character of the path is in the line");
  });

test("logToFile writes the stopped line with the path and the error message escaped",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    const directory = mkdtempSync(path.join(os.tmpdir(), "log-text-escaped-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    // The directory does not exist, so the stream's error says so, with the path, after `logToFile` returns.
    log.logToFile(path.join(directory, FORGED_DIRECTORY, "proxy.log"));
    // An earlier case's stream may still report its own stop into this capture; only this case's directory counts.
    const ours = text => text.includes("stopped") && text.includes("no-such-directory-");
    await until(() => lines.some(line => ours(line.text)), "the stopped line");
    const stopped = lines.map(line => line.text).filter(ours);
    assert.equal(stopped.length, 1);
    assert.ok(stopped[0].includes("-\\x1B[2J-\\u{202E}"), `the path is written escaped: ${JSON.stringify(stopped[0])}`);
    assert.ok(!/[\u001b\u202e]/.test(stopped[0]), "no raw control character is in the line");
  });

test("logToFile writes a path the system refuses with its control character escaped in the cannot-log line",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    log.logToFile("proxy-\u001b[2J\u0000.log");
    const refused = lines.map(line => line.text).filter(text => text.includes("cannot log to"));
    assert.equal(refused.length, 1);
    assert.ok(refused[0].includes("cannot log to proxy-\\x1B[2J\\x00.log:"), `the path is written escaped: ${JSON.stringify(refused[0])}`);
    assert.ok(!/[\u001b\u0000]/.test(refused[0]), "no raw control character is in the line");
  });

test("logToFile writes the system's error message escaped in the cannot-log line",
  { timeout: 10_000 }, async t => {
    const log = await loggerCopy();
    const lines = consoleOf(t);
    // A name past the limit of a file name makes `stat` throw at once; its message repeats the name as it was given.
    log.logToFile(`proxy-\u001b[2J-${"a".repeat(300)}.log`);
    const refused = lines.map(line => line.text).filter(text => text.includes("cannot log to"));
    assert.equal(refused.length, 1);
    assert.ok(refused[0].includes("ENAMETOOLONG"), `the system's message is in the line: ${JSON.stringify(refused[0])}`);
    assert.ok(!/[\u001b]/.test(refused[0]), "no raw control character is in the line");
  });
