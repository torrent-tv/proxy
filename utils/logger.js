/**
 * @file Centralised logger for the proxy process — to the console always, and
 * to a file when one is named.
 *
 * All messages are prefixed with `[proxy-client]` and coloured with chalk for
 * consistent, readable terminal output.
 *
 * **Why a file at all.** The console is the container's stdout, and the
 * container does not survive what we most need to read about. On 2026-08-18 the
 * proxy died thirteen times with SIGSEGV; each death had Home Assistant's
 * watchdog RECREATE the container, and every line leading up to the crash went
 * with it. The same day a deploy of ours destroyed the evidence for two field
 * reports that were being investigated at the time. A log that disappears
 * exactly when something goes wrong is not a log, and no amount of care in
 * choosing what to print compensates for it.
 *
 * The file is opt-in and named by the caller (`--log-file`), so nothing here
 * assumes Home Assistant or any other host: the addon points it at `/data`,
 * which survives restarts and updates, and a bare npm or Docker run may point
 * it anywhere or leave it off.
 *
 * **What a line can be made to say.** The text of a message is not always the
 * project's own: a torrent's file name is arbitrary bytes chosen by a
 * stranger, and a viewer's request carries a decoded route parameter
 * (`x%0a%1b%5b2J.m4s` arrives as `"x\n\u001b[2J.m4s"`). So no text of a
 * caller can start a record or steer a terminal: control characters are
 * written as visible escapes (`neutralise`), and every physical line of a
 * message after the first starts with a marker (`framed`), so a line feed
 * followed by `[proxy-client] [hh:mm:ss.mmm]` is one record that holds a
 * continuation, never two records (torrent-tv/meta#239).
 */

import { createWriteStream, renameSync, statSync } from "node:fs";
import chalk from "chalk";

const PREFIX = "[proxy-client]";
/**
 * When the file is rotated, and how many turns are kept.
 *
 * **Why it is this large.** It was 32 MiB, and that erased the beginning of
 * the very failure it was needed for. Field 2026-09-12: a session froze at
 * 17:20 and printed one established fact about 55 times a second, so the file
 * turned over twice before the session ended — 159 000 lines covering
 * 17:51-18:29, then 76 385 covering 18:29-18:52. Sixty-one minutes was all
 * that survived of ninety-two, and the second rotation overwrote the turn that
 * held the onset. The disk it is bounded for had 91.4 GB free at the time.
 *
 * The repetition is a separate fault and is being fixed separately; a log that
 * cannot hold a session either way is the one that has to go first.
 */
const MAX_FILE_BYTES = 1024 * 1024 * 1024;

/** @type {import("node:fs").WriteStream | null} */
let fileStream = null;
/** @type {string} */
let filePath = "";
let writtenBytes = 0;
/**
 * Where lines go when this module is running in a worker thread.
 *
 * A worker thread is a separate instance of the runtime: it loads its own copy
 * of every module, so `fileStream` above is a DIFFERENT variable there, and
 * `logToFile` is only ever called on the main thread. The result was silent:
 * measured 2026-09-02 over a whole log file of 49 938 lines, every line the
 * torrent thread wrote through this module — the piece reader's, including the
 * comparison of the two claim strategies that had been awaited for weeks, and
 * the torrent pool's — was absent, while the same lines were visible in the
 * container's output, which is destroyed by every release.
 *
 * Two threads cannot both write the file: they would race on the rotation and
 * could interleave mid-line. So there is one writer, and a worker sends its
 * lines to it. Set by the worker at startup; unset on the main thread, where
 * the file is written directly.
 *
 * @type {((level: string, message: string) => void) | null}
 */
let forward = null;

/**
 * Send this thread's log lines to the thread that owns the file.
 *
 * Called by a worker at startup. Until it is, a worker's lines reach the
 * console and nothing else — which is what they did for as long as this module
 * has existed.
 *
 * @param {((level: string, message: string) => void) | null} sink
 * @returns {void}
 */
export function forwardLogsTo(sink) {
  forward = typeof sink === "function" ? sink : null;
}

/**
 * Return the current time as a compact ISO-8601 (UTC) string, e.g.
 * `12:34:56.789`. UTC is used deliberately so proxy and browser logs share the
 * same timezone and line up exactly when correlating them.
 *
 * @returns {string}
 */
function ts() {
  return new Date().toISOString().slice(11, 23); // "HH:MM:SS.mmm" (UTC)
}

/**
 * What the logger refuses to write as it is: control characters (C0, DEL, C1),
 * line and paragraph separators, and the bidirectional controls, which
 * reorder how a line reads. Tab and line feed are kept (below).
 */
const UNSAFE_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

/**
 * Write the characters of a text that could steer a terminal or end a record
 * as visible escapes: `\xHH` up to U+00FF, `\u{H}` above it, upper-case
 * hexadecimal. Tab stays, and so does line feed: messages are multi-line on
 * purpose (stack traces, ffmpeg's stderr) and `framed` marks the lines after
 * the first.
 *
 * Applying it to its own output changes nothing: the escapes hold none of the
 * characters it looks for. A backslash is not escaped, so a name that holds
 * the characters `\x1b` as text reads as an escaped ESC; the guard is the line
 * framing and the terminal, and escaping every backslash would change every
 * Windows path in the log.
 *
 * @param {string} text
 * @returns {string}
 */
function neutralise(text) {
  return String(text).replace(UNSAFE_CHARACTER, (character) => {
    if (character === "\t" || character === "\n") {
      return character;
    }
    const code = character.codePointAt(0) ?? 0;
    const hexadecimal = code.toString(16).toUpperCase();
    return code <= 0xff ? `\\x${hexadecimal.padStart(2, "0")}` : `\\u{${hexadecimal}}`;
  });
}

/** Starts every physical line of a message after the first. */
const CONTINUATION = "| ";

/**
 * The record of a message: its prefix and time on the first line, and the
 * marker on every line after it, so that only a line the logger began can start
 * with the prefix.
 *
 * @param {string} message - Already through `neutralise`.
 * @returns {string}
 */
function framed(message) {
  return `${PREFIX} [${ts()}] ${message.replaceAll("\n", `\n${CONTINUATION}`)}`;
}

/**
 * Start writing every message to a file as well as the console.
 *
 * Appends: a restart must not erase what led up to it, which is the entire
 * reason this exists. Failures are reported once and then ignored — a proxy
 * that cannot write its log still has a viewer to serve.
 *
 * @param {string} pathToFile - Empty or absent leaves logging console-only.
 * @returns {void}
 */
export function logToFile(pathToFile) {
  if (typeof pathToFile !== "string" || pathToFile.length === 0) {
    return;
  }
  const shownPath = neutralise(pathToFile);
  try {
    filePath = pathToFile;
    writtenBytes = statSync(pathToFile, { throwIfNoEntry: false })?.size ?? 0;
    fileStream = createWriteStream(pathToFile, { flags: "a" });
    fileStream.on("error", (error) => {
      fileStream = null;
      console.warn(chalk.yellow(`${PREFIX} [${ts()}] log file ${shownPath} stopped: ${neutralise(error?.message)}`));
    });
    console.log(chalk.cyan(`${PREFIX} [${ts()}] logging to ${shownPath} as well as the console`));
  } catch (error) {
    fileStream = null;
    console.warn(chalk.yellow(`${PREFIX} [${ts()}] cannot log to ${shownPath}: ${neutralise(error?.message)}`));
  }
}

/**
 * Write one line to the file, rotating when it has grown past the cap.
 *
 * @param {string} line
 * @returns {void}
 */
function toFile(line) {
  if (!fileStream) {
    return;
  }
  const text = `${line}\n`;
  writtenBytes += Buffer.byteLength(text);
  if (writtenBytes > MAX_FILE_BYTES) {
    try {
      fileStream.end();
      renameSync(filePath, `${filePath}.1`);
      fileStream = createWriteStream(filePath, { flags: "a" });
      writtenBytes = Buffer.byteLength(text);
    } catch {
      // Rotation failed; keep writing to whatever handle still works rather
      // than losing the line that prompted it.
    }
  }
  fileStream.write(text);
}

/**
 * @typedef {Object} ProxyLogger
 * @property {(message: string) => void} info    - Informational message (cyan).
 * @property {(message: string) => void} success - Positive outcome (green).
 * @property {(message: string) => void} warn    - Non-fatal warning (yellow).
 * @property {(message: string) => void} error   - Error condition (red).
 */

/**
 * Shared logger instance used throughout the proxy process.
 *
 * @type {ProxyLogger}
 */
export const logger = {
  info: (message) => write("info", message),
  success: (message) => write("success", message),
  warn: (message) => write("warn", message),
  error: (message) => write("error", message)
};

/**
 * Print one finished line on the console, in the colour and by the method of its level.
 *
 * The method is read when the line is printed, not when the module is loaded:
 * whoever replaces `console.warn` (a test, a host that redirects output) is
 * obeyed.
 *
 * @param {string} level
 * @param {string} line - With its prefix and time.
 * @returns {void}
 */
function printed(level, line) {
  if (level === "error") {
    console.error(chalk.red(line));
  } else if (level === "warn") {
    console.warn(chalk.yellow(line));
  } else {
    console.log((level === "success" ? chalk.green : chalk.cyan)(line));
  }
}

/**
 * Write a line that has ALREADY been through the repeat rule on another thread.
 *
 * The worker holds the same rule and applies it before forwarding, so running
 * it again here would be one decision taken twice, on two different histories.
 * It does not lose lines today — a re-printed line carries its held-back count,
 * which makes the text unique — but that is an accident of the wording, and the
 * file's own promise is that a line cannot reach the console and miss the file.
 * It also filled this thread's bounded map with keys that can never repeat.
 *
 * @param {string} level
 * @param {string} message - Already decided; its text is made safe again, because the sender is not trusted to have done it.
 * @returns {void}
 */
export function writeAlreadyDecided(level, message) {
  const line = framed(neutralise(message));
  printed(level, line);
  toFile(line);
}

/**
 * An established fact is said once, then with decreasing frequency.
 *
 * **Why.** A failure that establishes itself and does not change is printed by
 * whatever loop meets it, at that loop's own rate. Field 2026-09-12: one
 * absent piece produced 235 000 lines in 92 minutes — `Error opening input
 * file …` 8514 times, `Error opening input files: End of file` 5712, the same
 * `run-state` transition 2892, the same read failure 2884 — about 55 lines a
 * second, and it turned the log over twice so the beginning of the failure was
 * gone before anyone read it. A log is not vitiated by its size alone; it is
 * vitiated by uniformity, and a bigger file does not fix that.
 *
 * **Matched VERBATIM — the whole line, no normalisation of numbers.** Measured
 * on that log: exact repeats are 52 567 of 76 385 lines, 68.8 %, which is
 * nearly all of the flood and carries no risk at all of merging two different
 * statements. Normalising digits would catch a little more and would also merge
 * the memory series — `rss=327MB`, `rss=726MB` — which exists precisely to
 * catch a runaway, and suppressing it would be worse than the flood.
 */
const REPEAT_FIRST_MS = 1_000;
const REPEAT_MAX_MS = 60_000;
/**
 * How many distinct lines are tracked. Bounded because it is keyed by the full
 * text: a process that logs unique lines for ever must not grow a map of them.
 */
export const REPEAT_KEYS = 512;
/** @type {Map<string, { level: string, suppressed: number, printedAt: number, interval: number }>} */
const recent = new Map();

/**
 * What a count says: how many repeats were held back and over how long.
 *
 * One function because it was written twice, in the places that decide to
 * speak — which is how two statements of one rule drift apart.
 *
 * @param {number} heldBack
 * @param {number} overMs
 * @returns {string}
 */
function countWording(heldBack, overMs) {
  return `said ${heldBack} more time(s) in the last ${(overMs / 1000).toFixed(1)}s`;
}

/**
 * What to append when a line is said again after repeats were held back.
 *
 * @param {number} heldBack
 * @param {number} overMs
 * @returns {string}
 */
function heldBackSuffix(heldBack, overMs) {
  return heldBack > 0 ? ` [${countWording(heldBack, overMs)}]` : "";
}

/**
 * @typedef {Object} ClosedLine
 * @property {string} level - The level the held line was said at.
 * @property {string} line - The held line with its count and why its entry ended.
 */

/**
 * The line that says the count of an entry that is ending, or null when no
 * repeat was held back.
 *
 * THE COUNT IS WRITTEN WHEN THE ENTRY ENDS, not only when the same line is
 * said again: that future print need not happen. Field 2026-12-21: 84 542
 * distinct line texts in 90 919 lines against a table of 512 keys, so after
 * the first 512 nearly every new line dropped an entry and its count with it
 * (torrent-tv/meta#239).
 *
 * @param {string} message
 * @param {{ level: string, suppressed: number, printedAt: number }} entry
 * @param {number} now
 * @param {"table full" | "not said again" | "shutdown"} reason
 * @returns {ClosedLine | null}
 */
function closedLine(message, entry, now, reason) {
  if (entry.suppressed === 0) {
    return null;
  }
  return { level: entry.level, line: `${message} [${countWording(entry.suppressed, now - entry.printedAt)}, closed: ${reason}]` };
}

/**
 * Add the closing line of an entry to a list, when it has one.
 *
 * @param {ClosedLine[]} closed
 * @param {ClosedLine | null} line
 * @returns {void}
 */
function addClosed(closed, line) {
  if (line) {
    closed.push(line);
  }
}

/**
 * Close the entries whose last print is older than the longest interval. They
 * are at the front: a print re-inserts its entry, so the table is in the order
 * of the prints, and the first entry that is not old ends the check.
 *
 * @param {number} now
 * @param {ClosedLine[]} closed - Receives what the entries say.
 * @returns {void}
 */
function closeAged(now, closed) {
  for (const [message, entry] of recent) {
    if (now - entry.printedAt <= REPEAT_MAX_MS) {
      return;
    }
    recent.delete(message);
    addClosed(closed, closedLine(message, entry, now, "not said again"));
  }
}

/**
 * Whether this line is a repeat to hold back, what to say if it is not, and the
 * counts of the entries this line ended, to be said before it.
 *
 * @param {string} level
 * @param {string} message
 * @returns {{ hold: true } | { hold: false, suffix: string, closed: ClosedLine[] }}
 */
function repeatCheck(level, message) {
  const now = Date.now();
  const seen = recent.get(message);
  /** @type {ClosedLine[]} */
  const closed = [];
  // Unseen, or not seen for longer than the longest interval — which makes it
  // news again rather than a continuing fact.
  if (!seen || now - seen.printedAt > REPEAT_MAX_MS) {
    // WHAT WAS HELD BACK IS STILL SAID. A stale entry can carry repeats that
    // were never reported — a line said just under its interval and then not
    // again for a while — and dropping the count here would be the quiet lie
    // this whole rule exists to avoid.
    const heldBack = seen?.suppressed ?? 0;
    const overMs = seen ? now - seen.printedAt : 0;
    recent.delete(message);
    if (recent.size >= REPEAT_KEYS) {
      // The least recently printed goes: `Map` keeps insertion order and every
      // print re-inserts, so the first key is the oldest.
      const oldest = recent.entries().next();
      if (!oldest.done) {
        const [oldestMessage, oldestEntry] = oldest.value;
        recent.delete(oldestMessage);
        addClosed(closed, closedLine(oldestMessage, oldestEntry, now, "table full"));
      }
    }
    recent.set(message, { level, suppressed: 0, printedAt: now, interval: REPEAT_FIRST_MS });
    closeAged(now, closed);
    return { hold: false, suffix: heldBackSuffix(heldBack, overMs), closed };
  }
  if (now - seen.printedAt < seen.interval) {
    seen.suppressed += 1;
    return { hold: true };
  }
  const heldBack = seen.suppressed;
  const overMs = now - seen.printedAt;
  recent.delete(message);
  recent.set(message, {
    level,
    suppressed: 0,
    printedAt: now,
    interval: Math.min(REPEAT_MAX_MS, seen.interval * 2)
  });
  closeAged(now, closed);
  // SAID, not merely hidden: the rate is the fact here, and a log that quietly
  // drops repeats reports a healthy proxy where a loop was spinning.
  return { hold: false, suffix: heldBackSuffix(heldBack, overMs), closed };
}

/**
 * Write one line, decided, to the console and then to the file or to the
 * thread that owns it.
 *
 * @param {string} level
 * @param {string} line - Without the prefix and the time, already through `neutralise`. The thread that owns the file
 *   gets it as it is and frames it itself.
 * @returns {void}
 */
function emit(level, line) {
  const stamped = framed(line);
  printed(level, stamped);
  if (forward) {
    try {
      forward(level, line);
    } catch {
      // silent-ok: a thread whose channel has closed is shutting down, and a
      // failed log line must not be what ends it.
    }
    return;
  }
  toFile(stamped);
}

/**
 * Write the count of every line that still has held-back repeats, the one
 * printed longest ago first, and empty the table.
 *
 * Called when the process or the thread ends: the counts live only here, and
 * nothing else would write them. A second call finds nothing to write.
 *
 * @returns {void}
 */
export function closeRepeatCounts() {
  const now = Date.now();
  const closed = [];
  for (const [message, entry] of recent) {
    addClosed(closed, closedLine(message, entry, now, "shutdown"));
  }
  recent.clear();
  for (const { level, line } of closed) {
    emit(level, line);
  }
}

/**
 * End the log file's stream and wait until it has written everything.
 *
 * The file is an asynchronous stream: a process that exits right after its last
 * line can lose that line, and the last lines are the closing ones. Resolves at
 * once when there is no file, or when the stream failed.
 *
 * @returns {Promise<void>}
 */
export function closeLogFile() {
  const stream = fileStream;
  fileStream = null;
  if (!stream || stream.destroyed) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    stream.once("close", resolve);
    stream.once("error", resolve);
    stream.end();
  });
}

/**
 * One path for every level, so a line cannot reach the console and miss the
 * file depending on which method was called or which thread called it.
 *
 * @param {string} level
 * @param {string} message
 * @returns {void}
 */
function write(level, message) {
  // THE REPEAT TABLE'S KEY IS THE SAFE TEXT, so a key never holds a control character.
  const text = neutralise(message);
  const repeat = repeatCheck(level, text);
  if (repeat.hold) {
    return;
  }
  // The counts of the entries this line ended come first: they are older.
  for (const { level: closedLevel, line } of repeat.closed) {
    emit(closedLevel, line);
  }
  emit(level, `${text}${repeat.suffix}`);
}
