/**
 * @file How long a run took to open its original input (torrent-tv/meta#178).
 *
 * Measured from the run's spawn to the name of its first closed piece, less
 * what encoding that piece costs at the run's speed, and less the time
 * FFmpeg's reads waited for the stretch being copied: that wait is the copy's,
 * and the stretch is sized from the open. The input states those waits on the
 * wall clock, so they are taken up to the wall-clock moment the first piece
 * was named — the run's start plus its time to that name, not that time alone,
 * which as a moment lay before every wait and counted none of them.
 *
 * THE SPEED IS ONE THAT DOES NOT CONTAIN THE OPEN: a reading whose baseline is
 * the close of an earlier piece of a run (`fromClosedPiece: true`), else the
 * host's startup speed. A run's first reading does not qualify: its baseline is
 * the run's start, so its working time is the time to the first piece and
 * `pieceSeconds / speed` equals the time subtracted from, and the open comes
 * out about 0 by algebra, of either sign (torrent-tv/meta#481). A negative rest
 * is no open at all: on Home Assistant runs of one piece took 6.0-7.5 s to it
 * for 4 s of film, were priced at a speed of 0.08x that no run had measured,
 * and recorded opens of 0.00 s; the next inputs were sized from them to one
 * piece, and the runs stayed one piece each (r41, torrent-tv/meta#178). A rest
 * below zero says the speed does not describe that piece, and nothing is
 * recorded as the open: the open estimated before stands. What is still known
 * is the most it can have been, the whole time to that piece, and the start
 * forecast falls back to it (`RunCosts.openAtMostOf`, torrent-tv/meta#574).
 */

/**
 * @param {object} params
 * @param {number | null} params.firstNamedMs - Spawn to the first piece's name, pauses left out.
 * @param {number | null} params.firstNamedWallMs - The same on the wall clock, pauses included.
 * @param {number} params.startedAt - The run's spawn on the wall clock, ms.
 * @param {((until: number) => number) | null | undefined} params.waitedBefore - The input's wall-clock waits for its copy before `until`, ms.
 * @param {number} params.pieceSeconds - The first piece's film.
 * @param {number} params.speed - Film seconds per second; 0 when not known.
 * @returns {{ openSeconds: number, waitedMs: number } | null} Null where any term is
 *   unknown, or where the piece's encoding at that speed exceeds the time to it.
 */
export function runOpenOf({ firstNamedMs, firstNamedWallMs, startedAt, waitedBefore, pieceSeconds, speed }) {
  if (!Number.isFinite(firstNamedMs) || !(pieceSeconds > 0) || !(speed > 0)) return null;
  const waitedMs = Number.isFinite(firstNamedWallMs) && startedAt > 0 && typeof waitedBefore === "function"
    ? waitedBefore(startedAt + firstNamedWallMs)
    : 0;
  const openSeconds = (firstNamedMs - waitedMs) / 1000 - pieceSeconds / speed;
  return openSeconds >= 0 ? { waitedMs, openSeconds } : null;
}

/**
 * Which speed measures the encoding of the first piece without the open:
 * the run's own reading from a closed piece, else the newest such reading of
 * the output, else the host's startup speed.
 *
 * @param {object} params
 * @param {{ speed: number, fromClosedPiece?: boolean } | null | undefined} params.runReading - The run's newest reading.
 * @param {Array<{ speed: number, fromClosedPiece?: boolean }> | null | undefined} params.outputReadings - The output's window, in measurement order.
 * @param {number} [params.startupSpeed] - The host's startup speed for the output.
 * @returns {{ speed: number, source: "run" | "output" | "startup" } | null}
 */
export function openSpeedOf({ runReading, outputReadings, startupSpeed }) {
  if (runReading?.fromClosedPiece === true && runReading.speed > 0) {
    return { speed: runReading.speed, source: "run" };
  }
  const own = (outputReadings ?? []).findLast((reading) => reading?.fromClosedPiece === true && reading.speed > 0);
  if (own) return { speed: own.speed, source: "output" };
  if (startupSpeed > 0) return { speed: startupSpeed, source: "startup" };
  return null;
}
