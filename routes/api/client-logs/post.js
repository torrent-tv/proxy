/**
 * @file Take the browser's own log and keep it beside the proxy's.
 *
 * The page has always forwarded its console somewhere; until now that was the
 * SERVER's standard output on the droplet, which every release destroys. Both
 * halves of a failure are needed to explain one — what the proxy did and what
 * the page saw — and on 2026-09-13 an investigation ran on half of them for
 * exactly that reason.
 *
 * Here the two land in one directory, on the host's durable disk, in files
 * named so they join without guessing.
 *
 * The server's route stays and is not replaced: a page that has no proxy yet,
 * or whose connection to one just failed, still has something to say, and those
 * are the moments that matter most.
 */

import { MAX_ACTUAL_TRACE_BYTES, validateActualTrace } from "../../../contract/envelope.js";

const MAX_LINES = 50;
const MAX_MSG_LEN = 2000;
const MAX_TAG_LEN = 40;
const MAX_SID_LEN = 16;
const MAX_NAME_LEN = 200;

/**
 * @param {unknown} value
 * @param {number} maxLen
 * @returns {string}
 */
function safeString(value, maxLen) {
  return (typeof value === "string" ? value : "").slice(0, maxLen);
}

/**
 * Replace every control character with a space.
 *
 * These lines are written by a stranger's browser into a file a person will
 * later read in a terminal: a newline would forge a log entry and an escape
 * sequence would drive the terminal.
 *
 * @param {string} value
 * @returns {string}
 */
function sanitizeLine(value) {
  let out = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f ? " " : character;
  }
  return out;
}

/** A v2 record is kept whole; an invalid or oversized row is not echoed. */
function traceMessage(value) {
  const prefix = "[wait-trace] ";
  const marker = "[wait-trace]";
  if (typeof value !== "string" || !value.includes(marker)) return safeString(value, MAX_MSG_LEN);
  // Do not let later control-character replacement turn a malformed marker
  // into an apparent valid trace row (e.g. tab in place of its space).
  if (!value.startsWith(prefix)) return "[wait-trace-loss] reason=invalid-record";
  if (value.length > MAX_MSG_LEN) return "[wait-trace-loss] reason=size";
  try {
    const encoded = value.slice(prefix.length);
    const record = JSON.parse(encoded);
    if (record?.version === 1) return safeString(value, MAX_MSG_LEN);
    if (Buffer.byteLength(encoded) > MAX_ACTUAL_TRACE_BYTES) return "[wait-trace-loss] reason=size";
    return validateActualTrace(record) || record.producer !== "browser" ||
      record.page !== undefined && record.page !== record.incarnation
      ? "[wait-trace-loss] reason=invalid-record" : prefix + JSON.stringify(record);
  } catch {
    return "[wait-trace-loss] reason=invalid-json";
  }
}

/**
 * `POST /api/client-logs`
 *
 * Body: `{ sessionId, startedAt, torrentName, infoHash, tag, signalSessionId,
 * seq, lines: [{ level, ts, msg }] }`.
 *
 * `seq` numbers the page's sends and is printed as `batch=<seq>`. The server
 * prints the same number, so a batch that reached neither side shows as a gap,
 * and one taken here whose answer never reached the page — a wedged connection
 * still carries the request — shows on both, because the page then sends it to
 * the server too.
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ clientLogs: { write: (session: object, lines: string[]) => void } | null, viewerRequests?: object }} deps
 * @returns {Promise<unknown>}
 */
export async function handleApiClientLogsPost(req, reply, { clientLogs, viewerRequests }) {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const session = {
    sessionId: safeString(body.sessionId, MAX_SID_LEN) || "unknown",
    startedAt: safeString(body.startedAt, 30),
    torrentName: sanitizeLine(safeString(body.torrentName, MAX_NAME_LEN)),
    infoHash: safeString(body.infoHash, 40)
  };
  const tag = sanitizeLine(safeString(body.tag, MAX_TAG_LEN)) || "Unknown/Unknown";
  const batch = Number.isSafeInteger(body.seq) && body.seq > 0 ? ` batch=${body.seq}` : "";
  const rows = Array.isArray(body.lines) ? body.lines.slice(0, MAX_LINES) : [];

  const lines = rows.map((row) => {
    const entry = row && typeof row === "object" ? row : {};
    const level = safeString(entry.level, 8) || "log";
    const at = sanitizeLine(safeString(entry.ts, 16));
    const message = sanitizeLine(traceMessage(entry.msg));
    return `[${tag}${batch}] ${at} ${level}: ${message}`;
  });

  if (lines.length > 0) {
    clientLogs?.write(session, lines);
  }
  for (const row of rows) {
    const message = row && typeof row.msg === "string" ? row.msg : "";
    const match = /^\[first-frame-observation\] consumer=([^ ]+) seek=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) waitId=([^ ]+) wait=(\d+) audioReady=(true|false) elapsedMs=([\d.]+)(?: coldStartTotalMs=([\d.]+) transportMs=([\d.]+) planMs=([\d.]+) prepareMs=([\d.]+) prebufferMs=([\d.]+) presentationMs=([\d.]+))?$/.exec(message);
    if (match) {
      const elapsedMs = Number(match[6]);
      if (match[1].length <= 64 && match[3].length <= 256 &&
          Number.isSafeInteger(Number(match[4])) && match[5] === "true" &&
          Number.isFinite(elapsedMs) && elapsedMs >= 0) {
        const stageValues = match.slice(7).map(value => value === undefined ? null : Number(value));
        const stages = stageValues.every(value => value !== null && Number.isFinite(value) && value >= 0)
          ? { totalMs: stageValues[0], transportMs: stageValues[1], planMs: stageValues[2],
            prepareMs: stageValues[3], prebufferMs: stageValues[4], presentationMs: stageValues[5] }
          : null;
        viewerRequests?.noteFirstFrameObservation?.({ consumerId: match[1], seekId: match[2],
          waitId: match[3], wait: Number(match[4]), elapsedMs, stages });
      }
    }
  }
  return reply.code(204).send();
}
