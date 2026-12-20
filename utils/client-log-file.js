/**
 * @file Where a browser's own log lands: a file beside the proxy's, per session.
 *
 * WHY THIS EXISTS. Both halves of every failure this project investigates live
 * in two places at once — what the proxy did, and what the page saw — and until
 * now the second half went to the SERVER's standard output on the droplet.
 * Every release recreates that container and destroys it. On 2026-09-13 a
 * viewer reported a desync and a frozen picture, and the analysis ran on half
 * the evidence for exactly this reason.
 *
 * Written here instead, next to the proxy's own log, on the same durable
 * directory (`/data` on the addon host). One file per viewing session and
 * torrent, named so the two halves join without guessing: the session's start,
 * then the torrent.
 */

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { escapeLogLine, logger as defaultLogger } from "./logger.js";
import { rotatingAppender } from "./rotating-appender.js";

/**
 * Where a browser's lines go when the proxy was started without `--log-file`.
 *
 * The proxy runs as the Home Assistant addon, from npm, in Docker, on Linux,
 * macOS or Windows; only the addon names a file. Without one these lines were
 * dropped, so on every other host the browser's half of a viewing existed
 * nowhere at all. They go to the proxy's own console instead, beside the
 * proxy's lines, and reach whatever keeps that output on the host: `docker
 * logs`, the journal of a systemd unit, a terminal. Each line carries the
 * session id, which is what the file name carries when there is a file.
 *
 * @param {import("./logger.js").ProxyLogger} logger - The proxy's logger.
 * @returns {{ write: (session: object, lines: string[]) => void, close: () => Promise<void> }}
 */
export function createClientLogConsole(logger) {
  return {
    write(session, lines) {
      const id = safeName(session?.sessionId, 8) || "unknown";
      for (const line of lines) {
        logger.info(`client ${id} ${line}`);
      }
    },
    async close() {}
  };
}

/** One file may reach this before it is rotated. */
const MAX_BYTES = 16 * 1024 * 1024;

/**
 * Make a name safe for a file and short enough to read in a directory listing.
 *
 * Deliberately strict: a torrent name is arbitrary bytes chosen by a stranger,
 * and it is about to become a path.
 *
 * @param {string} value
 * @param {number} max
 * @returns {string}
 */
function safeName(value, max) {
  const cleaned = String(value ?? "")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return cleaned.slice(0, max);
}

/**
 * `2026-09-13T16:05:24.123Z` → `20260913-160524`, which sorts and reads.
 *
 * @param {string} iso
 * @returns {string}
 */
function stamp(iso) {
  const when = new Date(iso);
  const at = Number.isNaN(when.getTime()) ? new Date() : when;
  const pad = (n) => String(n).padStart(2, "0");
  return `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}` +
    `-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`;
}

/**
 * A sink that writes one session's browser lines to its own file.
 *
 * @param {string} proxyLogPath - The proxy's own log file; its directory is
 *   used, so the two halves are always side by side.
 * @param {{ logger?: import("./logger.js").ProxyLogger }} [options]
 * @returns {{ write: (session: object, lines: string[]) => void, close: () => Promise<void> }}
 */
export function createClientLogFiles(proxyLogPath, { logger = defaultLogger } = {}) {
  const directory = typeof proxyLogPath === "string" && proxyLogPath.length > 0
    ? dirname(proxyLogPath)
    : "";
  /**
   * @typedef {object} OpenFile
   * @property {ReturnType<typeof rotatingAppender>} appender
   * @property {string} prefix - `client-<start>-<session>`, the part every file
   *   of one session shares, so they are found together.
   * @property {string} film - Which torrent the name carries; empty while it
   *   still says `no-torrent-yet`.
   */
  /** @type {Map<string, OpenFile>} */
  const open = new Map();
  /**
   * Files taken out of `open` whose last lines are still being flushed: a
   * file of a film the session has moved away from and any rotations it made.
   *
   * @type {Set<Promise<void>>}
   */
  const ending = new Set();

  /**
   * Finish a file that is no longer written to, and remember the wait so that
   * `close()` does not return before its last lines are on disk.
   *
   * @param {OpenFile} record
   * @returns {void}
   */
  function finish(record) {
    const done = record.appender.close();
    ending.add(done);
    void done.then(() => ending.delete(done));
  }

  /**
   * Which torrent a batch names, or empty when none is chosen yet.
   *
   * @param {{ torrentName: string, infoHash: string }} session
   * @returns {string}
   */
  function filmOf(session) {
    if (!session.torrentName) return "";
    return session.infoHash || session.torrentName;
  }

  /**
   * @param {string} prefix
   * @param {{ torrentName: string, infoHash: string }} session
   * @returns {string}
   */
  function pathFor(prefix, session) {
    const film = session.torrentName
      ? `${safeName(session.torrentName, 60)}-${safeName(session.infoHash, 8)}`
      : "no-torrent-yet";
    return join(directory, `${prefix}-${film}.log`);
  }

  /**
   * Open a file for appending.
   *
   * @param {string} key
   * @param {string} prefix
   * @param {{ torrentName: string, infoHash: string }} session
   * @returns {OpenFile | null}
   */
  function openFile(key, prefix, session) {
    const path = pathFor(prefix, session);
    try {
      mkdirSync(directory, { recursive: true });
      const appender = rotatingAppender(path, MAX_BYTES, {
        rotateAfter: true,
        onError(error, phase, failedPath) {
          const failure = phase === "rotate" ? "failed to rotate" : "failed";
          logger.warn(escapeLogLine(`browser log ${failedPath} ${failure}: ${error.message}`));
          if (phase === "active" && open.get(key) === record) {
            open.delete(key);
            finish(record);
          }
        }
      });
      const record = { appender, prefix, film: filmOf(session) };
      open.set(key, record);
      return record;
    } catch (error) {
      logger.warn(escapeLogLine(`cannot open browser log ${path}: ${error.message}`));
      return null;
    }
  }

  /**
   * The file for this session, opened on first use.
   *
   * Keyed by the session's own id rather than by the name. The first batch
   * always arrives before a torrent is chosen, and the lines it carries — the
   * page opening, the proxy being chosen, a connection failing — belong to the
   * film the session goes on to play. So the file is RENAMED when the first
   * torrent arrives, and those lines stay in it.
   *
   * A different torrent chosen later in the same page starts a file of its
   * own under the same prefix: renaming again would leave the first film's
   * lines under the second film's name, where nobody looking for the first
   * film finds them.
   *
   * @param {{ sessionId: string, startedAt: string, torrentName: string, infoHash: string }} session
   * @returns {OpenFile | null}
   */
  function fileFor(session) {
    if (!directory) return null;
    const key = session.sessionId;
    const film = filmOf(session);
    const existing = open.get(key);
    if (!existing) {
      const prefix = `client-${stamp(session.startedAt)}-${safeName(session.sessionId, 8)}`;
      return openFile(key, prefix, session);
    }
    if (film === "" || film === existing.film) return existing;
    if (existing.film === "") {
      const path = pathFor(existing.prefix, session);
      try {
        existing.appender.rename(path);
      } catch (error) {
        logger.warn(escapeLogLine(`cannot rename browser log to ${path}: ${error.message}`));
        // The lines keep going to the file under its old name; a name that
        // cannot change is better than a session's log lost to an exception.
      }
      // Set even when the rename failed, so it is not retried on every batch.
      existing.film = film;
      return existing;
    }
    open.delete(key);
    finish(existing);
    return openFile(key, existing.prefix, session);
  }

  return {
    write(session, lines) {
      const record = fileFor(session);
      if (!record) return;
      record.appender.append(lines.length === 0 ? "" : `${lines.join("\n")}\n`);
    },
    /**
     * Finish every open file.
     *
     * Awaitable, and that is not a convenience: a write stream flushes
     * asynchronously, so a process that ends without waiting loses the last
     * lines of every session — which are the ones a crash is explained by.
     * That includes the files already set aside by a rotation or by a change
     * of film.
     *
     * @returns {Promise<void>}
     */
    async close() {
      for (const record of open.values()) finish(record);
      open.clear();
      await Promise.all([...ending]);
    }
  };
}
