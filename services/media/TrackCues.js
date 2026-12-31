/**
 * @file The one owner of the lines of a text track: what the walk and the packet read find of a file is merged here, so that
 * a line both find is one, with one number.
 *
 * A reader hands over all the lines it holds of a track, and what it said before is replaced. A line is one by its start in
 * whole milliseconds and its text; its number is given when it is first seen and stays for as long as the source is here,
 * also while no reader holds it. What is handed on is all lines that either reader holds, finished for a player, after each
 * hand-over that changed them or the clusters read.
 *
 * A pass takes the reading of its source before its first read and hands it over with its lines: what is handed over for a
 * source forgotten meanwhile, also one added again since, is dropped.
 */

import { TextSubtitleTrack } from "./tracks/TextSubtitleTrack.js";
import { detectLanguage } from "./tracks/language-detect.js";

/** Text of others in a log line: it cannot begin a line of its own. */
const escaped = (text) => JSON.stringify(String(text)).slice(1, -1);

const identityOf = ({ startSeconds, text }) => `${Math.round(startSeconds * 1000)} ${text}`;

/** A stated end wins over one that is not stated. */
function addTo(lines, identity, line) {
  const held = lines.get(identity);
  if (!held) lines.set(identity, line);
  else if (held.endSeconds == null && line.endSeconds != null) lines.set(identity, { ...held, endSeconds: line.endSeconds });
}

/** What one reader holds, by identity. */
function heldOf(rawCues) {
  const lines = new Map();
  for (const { startSeconds, endSeconds, text } of rawCues) {
    addTo(lines, identityOf({ startSeconds, text }), { startSeconds, endSeconds, text });
  }
  return lines;
}

function areSameReads(one, other) {
  if (one.size !== other.size) return false;
  for (const [identity, { endSeconds }] of one) {
    if (!other.has(identity) || other.get(identity).endSeconds !== endSeconds) return false;
  }
  return true;
}

function areSameLines(one, other) {
  if (one.size !== other.size) return false;
  for (const [number, { start, end, text }] of one) {
    const held = other.get(number);
    if (!held || held.start !== start || held.end !== end || held.text !== text) return false;
  }
  return true;
}

/**
 * The film begins at 0: a line that begins before it is shown from there, and one that has ended by then is not shown.
 * Asked of the finished lines, whose ends are all stated.
 */
function onTheFilm(line) {
  if (!(line.startSeconds < 0)) return [line];
  return line.endSeconds <= 0 ? [] : [{ ...line, startSeconds: 0 }];
}

/** The lines that both readers hold, merged and finished for a player, by number and in its order. */
function linesOf(entry, codecId) {
  const merged = new Map();
  for (const read of [entry.read.walk, entry.read.packets]) {
    for (const [identity, line] of read) addTo(merged, identity, line);
  }
  const inTime = [...merged]
    .map(([identity, line]) => ({ ...line, seq: entry.numbers.get(identity) }))
    .sort((one, other) => one.startSeconds - other.startSeconds || one.seq - other.seq);
  const finished = TextSubtitleTrack.finalizeCues(inTime, codecId).flatMap(onTheFilm);
  return {
    text: finished.map(({ text }) => text).join("\n"),
    lines: new Map(finished.sort((one, other) => one.seq - other.seq)
      .map(({ seq, startSeconds, endSeconds, text }) => [seq, { start: startSeconds, end: endSeconds, text }]))
  };
}

/**
 * @param {{
 *   onChanged: (file: { sourceKey: string, fileIndex: number }, trackIndex: number, change: {
 *     cues: Map<number, { start: number, end: number, text: string }>, clusters: number, indexed: number | null,
 *     detectedLanguage: { code: string, name: string } | null, from: "walk" | "packets" }) => void,
 *   logger: { info: (line: string) => void }
 * }} parts - `trackIndex` is the number the browser knows, `declaredIndex`.
 */
export function createTrackCues({ onChanged, logger }) {
  /**
   * The present reading of each source, with what is held of its tracks by `fileIndex:declaredIndex`.
   *
   * @type {Map<string, { tracks: Map<string, object> }>}
   */
  const sources = new Map();

  /**
   * Say once when the text reads as another language than the format's default the container fell back to. The label does
   * not move: RFC 8794 §11.1.19 makes the default the file's own statement. A disagreement is a muxer that left the element
   * out for a track that is not English, and this line is what counts how often that happens.
   */
  function noteDisagreement(entry, file, track) {
    const { detectedLanguage } = entry;
    if (track.languageSource !== "default" || !detectedLanguage?.code || entry.isDisagreementSaid) return;
    const stated = String(track.language || "").toLowerCase();
    const read = String(detectedLanguage.code).toLowerCase();
    if (stated === read || stated.startsWith(`${read}-`) || (stated === "eng" && read === "en")) return;
    entry.isDisagreementSaid = true;
    logger.info(
      `subtitles: "${escaped(String(file.name ?? "").slice(0, 40))}" track ${track.trackNumber} has no Language element, ` +
        `so the file states ${escaped(track.language)} by default, and its text reads as ${detectedLanguage.code}`
    );
  }

  /**
   * @param {object} reading - What the pass took with `readingOf` before its first read.
   * @param {{ sourceKey: string, fileIndex: number, name?: string }} file
   * @param {object} track - With its `declaredIndex` and `codecId`.
   * @param {object[]} rawCues - All lines this reader holds of the track.
   * @param {"walk" | "packets"} from
   * @param {{ clusters: number, indexed?: number }} [walk] - What the walk has read of the track.
   */
  function take(reading, file, track, rawCues, from, walk, published) {
    const { sourceKey, fileIndex } = file;
    if (sources.get(sourceKey) !== reading) {
      logger.info(`[material] dropped file=${escaped(sourceKey.slice(0, 8))}:${fileIndex} track=${track.declaredIndex} ` +
        `from=${from} reason=source-forgotten`);
      published?.({ phase: "rejected" });
      return;
    }
    const key = `${fileIndex}:${track.declaredIndex}`;
    let entry = reading.tracks.get(key);
    if (!entry) {
      reading.tracks.set(key, entry = { read: { walk: new Map(), packets: new Map() }, numbers: new Map(), lines: new Map(),
        clusters: 0, indexed: null, detectedLanguage: null, isDisagreementSaid: false });
    }
    const hasMoreClusters = walk !== undefined && walk.clusters !== entry.clusters;
    if (walk) {
      entry.clusters = walk.clusters;
      entry.indexed = walk.indexed ?? null;
    }
    const held = heldOf(rawCues);
    let hasNewLines = false;
    if (!areSameReads(entry.read[from], held)) {
      entry.read[from] = held;
      for (const identity of held.keys()) {
        if (!entry.numbers.has(identity)) entry.numbers.set(identity, entry.numbers.size + 1);
      }
      const { lines, text } = linesOf(entry, track.codecId);
      hasNewLines = !areSameLines(entry.lines, lines);
      if (hasNewLines) {
        entry.lines = lines;
        entry.detectedLanguage = detectLanguage(text);
        noteDisagreement(entry, file, track);
      }
    }
    if (!hasNewLines && !hasMoreClusters) {
      published?.({ phase: "unchanged" });
      return;
    }
    const accepted = onChanged({ sourceKey, fileIndex }, track.declaredIndex, { cues: entry.lines, clusters: entry.clusters,
      indexed: entry.indexed, detectedLanguage: entry.detectedLanguage, from });
    if (published) {
      // The material owner knows which writes it accepted. Some injected owners
      // accept the hand-over as a whole and return no separate store verdict.
      const observation = accepted ?? (hasNewLines && entry.lines.size
        ? { phase: "published", cues: entry.lines.size, cueRevision: (entry.cueRevision ?? 0) + 1 }
        : { phase: "unchanged" });
      if (observation.cueRevision !== undefined) entry.cueRevision = observation.cueRevision;
      published(observation);
    }
  }

  return {
    /** The present reading of a source: one object for as long as the source is here. */
    readingOf(sourceKey) {
      let reading = sources.get(sourceKey);
      if (!reading) sources.set(sourceKey, reading = { tracks: new Map() });
      return reading;
    },

    /** All lines the walk holds of a track, after a pass that found, took back or covered something. */
    walked(reading, file, track, rawCues, clusters, indexed) {
      take(reading, file, track, rawCues, "walk", { clusters, indexed });
    },

    /** All lines the packet read holds of a track. */
    packets(reading, file, track, rawCues, published) {
      take(reading, file, track, rawCues, "packets", undefined, typeof published === "function" ? published : undefined);
    },

    /** The source is gone: its lines and their numbers are dropped, and so is what a pass still running hands over. */
    forget(sourceKey) {
      sources.delete(sourceKey);
    }
  };
}
