/**
 * @file What the torrent thread holds, as facts that it alone writes: the files
 * held whole, what they weigh, what the spilled pieces weigh and what the pieces
 * ask of memory. The main thread reads them from its replica of this store
 * (`thread.sync` of `contract/asyncapi.json`) and keeps no copy that it changes.
 *
 * Until 2026-12-31 the main thread had copies, brought up to date by answers and
 * by `file-complete`. Nothing told it that a file had been removed, so it went on
 * answering from files that were gone (torrent-tv/meta#574).
 *
 * Apart from `worker.js` because that file starts the torrent client, and no
 * check may load it.
 */

import { MAX_WHOLE_FILES_BYTES } from "../../../contract/bounds.js";
import { bytesOf } from "../../../contract/envelope.js";
import { createWriter } from "../../../contract/replica.js";
import { FACTS } from "./protocol.js";

/** The braces around the list. */
const EMPTY_LIST_BYTES = 2;

/** One file of the list as the store sends it, JSON text inside JSON text, with the comma beside it. */
function entryBytes(key, file) {
  const text = `${JSON.stringify(key)}:${JSON.stringify(file)},`;
  // The quotes around the text itself are not the entry's.
  return bytesOf(JSON.stringify(text)) - 2;
}

/**
 * The files that one message takes, the most recently wanted of them.
 *
 * @param {Map<string, object>} files - The one wanted longest ago first.
 * @returns {Map<string, object>} In the same order.
 */
function fitting(files) {
  let bytes = EMPTY_LIST_BYTES;
  const kept = [];
  for (const [key, file] of [...files].reverse()) {
    bytes += entryBytes(key, file);
    if (bytes > MAX_WHOLE_FILES_BYTES) break;
    kept.push([key, file]);
  }
  return new Map(kept.reverse());
}

/** Whether two lists have the same files, whatever their order. A file on a list is never changed, only replaced. */
const hasSameFiles = (one, other) => one.size === other.size && [...one].every(([key, file]) => other.get(key) === file);

function hasSameOrder(one, other) {
  const keys = [...other.keys()];
  return [...one.keys()].every((key, at) => key === keys[at]);
}

/**
 * @param {object} side
 * @param {{ wholeFiles: () => Map<string, { path: string, length: number, name: string }>, wholeFileBytes: () => number,
 *   spilledBytes: () => number, memoryClaim: () => { held: number, wanted: number } }} side.readings - What is true now.
 *   `wholeFiles` gives the file wanted longest ago first.
 * @param {(message: { type: string, subject: string, data: unknown[] }) => void} side.send - To the main thread.
 * @param {(line: string) => void} side.log
 * @returns {{ changed: () => void, flush: () => Promise<unknown> | null, receive: (event: object) => void, report: () => string | null }}
 */
export function createTorrentFacts({ readings, send, log }) {
  const writer = createWriter({ type: FACTS, log });
  /** What went to the main thread since the last report. */
  let sent = { messages: 0, bytes: 0 };
  const connection = {
    send(message) {
      sent.messages += 1;
      // The port clones the object and says no size, so this is the only time that it is written as text.
      sent.bytes += bytesOf(JSON.stringify(message.data));
      send(message);
    },
    close() {}
  };
  /** The end of this turn of the event loop, when what `changed` said is written. */
  let turnEnd = null;
  /** All files as they were read last, and those of them that are on the list. */
  let seen = null;
  let listed = null;
  let lastLeftOut = "";

  const setNumber = (fact, value) => {
    if (writer.store.getValue(fact) !== value) writer.set(fact, value);
  };

  function setWholeFiles(files) {
    // Most changes are those of pieces, and the files are the same. Which was wanted last matters once some are left out.
    if (seen && hasSameFiles(files, seen) && (lastLeftOut === "" || hasSameOrder(files, seen))) return;
    seen = new Map(files);
    const kept = fitting(files);
    const leftOut = kept.size === files.size ? "" : `[torrent] whole files left out files=${files.size - kept.size} of=${files.size}`;
    if (leftOut !== lastLeftOut && leftOut !== "") log(leftOut);
    lastLeftOut = leftOut;
    if (listed && hasSameFiles(kept, listed)) return;
    listed = kept;
    writer.set("wholeFiles", Object.fromEntries(kept));
  }

  function write() {
    const claim = readings.memoryClaim();
    writer.together(() => {
      setWholeFiles(readings.wholeFiles());
      setNumber("wholeFileBytes", readings.wholeFileBytes());
      setNumber("spilledBytes", readings.spilledBytes());
      const last = writer.store.getValue("memoryClaim");
      if (last?.held !== claim.held || last.wanted !== claim.wanted) writer.set("memoryClaim", claim);
    });
  }

  function flush() {
    if (turnEnd !== null) {
      clearImmediate(turnEnd);
      turnEnd = null;
      write();
    }
    return writer.unsent();
  }

  write();
  writer.attach(connection);

  return {
    /** Something may have changed: it is read and written once, at the end of this turn of the event loop. */
    changed() {
      turnEnd ??= setImmediate(flush);
    },
    /**
     * Write now what `changed` left for the end of the turn, for a message that must not overtake it. Null when all that
     * was written has been sent; else a promise that ends when it has, and never rejects.
     */
    flush,
    /** A message of the main thread about this store. None of them changes a fact. */
    receive(event) {
      writer.receive(connection, event);
    },
    /** The line about what was sent since the last report, which begins anew here; null when nothing was. */
    report() {
      const { messages, bytes } = sent;
      sent = { messages: 0, bytes: 0 };
      return messages === 0 ? null : `[sync] sent type=${FACTS} messages=${messages} bytes=${bytes}`;
    }
  };
}
