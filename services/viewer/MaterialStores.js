/**
 * @file What the proxy has read of a file and shows to every viewer of it, each in a store of its own
 * (`material.sync`): the file's chapters, and the lines of each of its text tracks.
 *
 * The proxy is the only writer of a store, and the content is kept nowhere beside it: what is in the store is what was
 * last read, so a connection that comes back gets what it lacks by the library's comparison. Who is attached to a file
 * is said by `ViewerStores`; a store made for a file that has connections is attached to each before it is named,
 * because a page asks for a store the moment it reads its name.
 */

/** The longest `reason` the contract takes, in characters (`name`). */
const REASON_CHARACTERS = 256;
/** Maximum cue records in a native subtitle-publication trace event. */
const MAX_PUBLICATION_RECORDS = 32;

/** Text of others in a log line: it cannot begin a line of its own. */
const escaped = (text) => JSON.stringify(String(text)).slice(1, -1);

const keyOf = ({ sourceKey, fileIndex }) => `${sourceKey}:${fileIndex}`;
const labelOf = ({ sourceKey, fileIndex }) => `${escaped(sourceKey.slice(0, 8))}:${fileIndex}`;

/** Writes a fact when it differs from the value in the store. @returns {boolean} Whether it wrote. */
function writeFact(writer, fact, value) {
  return JSON.stringify(writer.store.getValue(fact)) !== JSON.stringify(value) && writer.set(fact, value);
}

/**
 * Writes a table of a store over what it holds: a value that differs from the store's is written, and a record of the
 * store without a value becomes withdrawn.
 *
 * @param {object} writer - Of the store.
 * @param {string} table
 * @param {string} cell
 * @param {Map<number, object>} values - By record key.
 * @param {(key: number, value: object, isNew: boolean) => boolean} [write] - Writes a record, where the table has bounds
 *   of its own; `isNew`: the store does not have it yet. Answers whether it wrote.
 * @param {(key: number) => void} [accepted] - Observes only accepted writes.
 * @returns {{ added: number, changed: number, withdrawn: number }} What was written.
 */
export function writeRecords(writer, table, cell, values, write = (key, value) => writer.setRecord(table, key, { [cell]: value }), accepted) {
  const written = { added: 0, changed: 0, withdrawn: 0 };
  for (const [key, value] of values) {
    const held = writer.store.getCell(table, String(key), cell);
    if (JSON.stringify(held) === JSON.stringify(value)) continue;
    const isNew = held === undefined;
    if (write(key, value, isNew)) {
      written[isNew ? "added" : "changed"] += 1;
      accepted?.(key);
    }
  }
  for (const row of writer.store.getRowIds(table)) {
    if (values.has(Number(row)) || writer.store.getCell(table, row, cell).withdrawn) continue;
    if (writer.setRecord(table, row, { [cell]: { withdrawn: true } })) {
      written.withdrawn += 1;
      accepted?.(Number(row));
    }
  }
  return written;
}

/** A section as the page reads it: what it does not have is left out, and it has one title. */
function chapterOf({ id, parentId, order, startSeconds, endSeconds, displayEndSeconds, type, titles }) {
  const title = titles.map(({ text }) => text.trim()).find(Boolean) ?? "";
  return { id, ...(parentId != null && { parentId }), order, startSeconds,
    ...(endSeconds != null && { endSeconds }), ...(displayEndSeconds != null && { displayEndSeconds }), type, title };
}

/** The state of a reading as the store has it; a pending one has no reason. */
function stateOf({ state, complete, reason }) {
  const said = state !== "pending" && reason ? [...String(reason)].slice(0, REASON_CHARACTERS).join("") : "";
  return { state, complete, ...(said && { reason: said }) };
}

/**
 * @param {{
 *   createWriter: typeof import("../../contract/replica.js").createWriter,
 *   log: (line: string) => void,
 *   now: () => number,
 *   onNamed: (file: { sourceKey: string, fileIndex: number }) => void,
 *   openingTraceFor?: (sourceKey: string) => object | null,
 *   maxRecords?: number,
 *   maxTextBytes?: number
 * }} parts - `onNamed`: the file has gained or lost a store. `maxRecords` and `maxTextBytes`: the most lines of a track
 *   and the most bytes of one line; without them those that the writer states, which are the contract's.
 */
export function createMaterialStores({ createWriter, log, now, onNamed, maxRecords, maxTextBytes, openingTraceFor }) {
  /**
   * @typedef {object} Entry
   * @property {{ sourceKey: string, fileIndex: number }} file
   * @property {object | null} chapters - The writer of the chapters' store.
   * @property {Map<number, { writer: object, isCut: boolean, isFull: boolean, refused: Set<number> }>} tracks - The stores
   *   of text tracks, by the track's number for the browser. `isCut`: a line of it was left out for size. `isFull`: its
   *   store takes no new line. `refused`: the numbers of the lines refused for what they hold, which have been said.
   * @property {Set<object>} connections
   */
  /** @type {Map<string, Entry>} By `sourceKey:fileIndex`. */
  const files = new Map();
  /** @type {Map<string, { entry: Entry, writer: object }>} By the id of the store. */
  const stores = new Map();

  function entryOf({ sourceKey, fileIndex }) {
    const key = keyOf({ sourceKey, fileIndex });
    let entry = files.get(key);
    if (!entry) files.set(key, entry = { file: { sourceKey, fileIndex }, chapters: null, tracks: new Map(), connections: new Set() });
    return entry;
  }

  const writersOf = (entry) => [entry.chapters, ...[...entry.tracks.values()].map(({ writer }) => writer)].filter(Boolean);

  /** A new store of a file, attached to each connection of it. */
  function make(entry) {
    const writer = createWriter({ type: "material.sync", log, now });
    stores.set(writer.id, { entry, writer });
    for (const connection of entry.connections) writer.attach(connection);
    return writer;
  }

  /** The connection is sent nothing more of the store: not even what waits for its turn. */
  function letGo(writer, connection) {
    writer.detach(connection);
    connection.forget(writer.id);
  }

  /**
   * Writes a line of a track. A line that the contract refuses for what it holds is left out alone, and said once. The
   * count and the length of a line that has no record yet are looked at before the writer is asked, so that it says
   * nothing of the lines beyond them; what it refuses then is what its whole store has no room for, and after that no new
   * line is tried.
   *
   * @returns {"written" | "refused" | "no-room"}
   */
  function writeLine(track, n, cue, isNew) {
    const { writer } = track;
    const record = { cue };
    const reason = writer.refusalOf("cues", n, record);
    if (reason !== null && reason !== "size") {
      // The writer says it; the pass that comes next hands the same line over again.
      if (!track.refused.has(n)) writer.setRecord("cues", n, record);
      track.refused.add(n);
      return "refused";
    }
    if (isNew && (track.isFull || writer.store.getRowCount("cues") >= (maxRecords ?? writer.maxRecords) ||
      Buffer.byteLength(cue.text) > (maxTextBytes ?? writer.maxTextBytes))) return "no-room";
    if (writer.setRecord("cues", n, record)) return "written";
    if (isNew) track.isFull = true;
    return "no-room";
  }

  return {
    /**
     * @param {{ sourceKey: string, fileIndex: number }} file
     * @param {{ send: Function, forget: (subject: string) => void, close: Function }} connection
     */
    attach(file, connection) {
      const entry = entryOf(file);
      if (entry.connections.has(connection)) return;
      entry.connections.add(connection);
      for (const writer of writersOf(entry)) writer.attach(connection);
    },

    detach(file, connection) {
      const entry = files.get(keyOf(file));
      if (!entry?.connections.delete(connection)) return;
      for (const writer of writersOf(entry)) letGo(writer, connection);
      if (entry.connections.size === 0 && writersOf(entry).length === 0) files.delete(keyOf(file));
    },

    /** The ids of the file's stores. @returns {{ chapters?: string, tracks: Record<number, string> }} */
    namesOf(file) {
      const entry = files.get(keyOf(file));
      return {
        ...(entry?.chapters && { chapters: entry.chapters.id }),
        tracks: Object.fromEntries([...entry?.tracks ?? []].map(([index, { writer }]) => [index, writer.id]))
      };
    },

    /**
     * A question to a store. One to an unknown store, or to one the connection is not attached to, is of a store left
     * meanwhile, and is ignored.
     */
    receive(connection, event) {
      const store = stores.get(event.subject);
      if (store?.entry.connections.has(connection)) store.writer.receive(connection, event);
    },

    /**
     * What is read of the file's chapters.
     *
     * @param {{ sourceKey: string, fileIndex: number }} file
     * @param {{ state: string, complete: boolean, reason?: string, sections: object[] }} result - `chapterResult`.
     */
    chapters(file, result) {
      const entry = entryOf(file);
      if (!entry.chapters) {
        entry.chapters = make(entry);
        onNamed(entry.file);
      }
      const writer = entry.chapters;
      const state = stateOf(result);
      const records = new Map(result.sections.map((section, place) => [place, chapterOf(section)]));
      let isChanged = false;
      writer.together(() => {
        const isStateChanged = writeFact(writer, "state", state);
        const { added, changed, withdrawn } = writeRecords(writer, "chapters", "chapter", records);
        isChanged = isStateChanged || added + changed + withdrawn > 0;
      });
      if (!isChanged) return;
      log(`[material] chapters file=${labelOf(file)} state=${state.state} complete=${state.complete} ` +
        `records=${records.size} reason=${state.reason ? escaped(state.reason) : "-"}`);
    },

    /**
     * The lines a text track has now.
     *
     * @param {{ sourceKey: string, fileIndex: number }} file
     * @param {number} trackIndex - The number the browser knows.
     * @param {{ cues: Map<number, { start: number, end: number, text: string }>, clusters: number, indexed?: number | null,
     *   detectedLanguage: { code: string, name: string } | null, from: "walk" | "packets" }} change - All lines of the
     *   track, by their number and in its order (`TrackCues.js`).
     */
    cues(file, trackIndex, { cues, clusters, indexed, detectedLanguage, from }) {
      const entry = entryOf(file);
      let track = entry.tracks.get(trackIndex);
      if (!track) {
        track = { writer: make(entry), isCut: false, isFull: false, refused: new Set() };
        entry.tracks.set(trackIndex, track);
        onNamed(entry.file);
      }
      const { writer } = track;
      let trace;
      try { trace = openingTraceFor?.(file.sourceKey); } catch { /* Evidence must not affect publication. */ }
      const accepted = trace ? [] : null;
      let written, left = 0, refused = 0, isTrackChanged = false;
      writer.together(() => {
        written = writeRecords(writer, "cues", "cue", cues, (n, cue, isNew) => {
          const outcome = writeLine(track, n, cue, isNew);
          // `cut` says that the track has more than its store can take.
          if (outcome === "no-room" && isNew) left += 1;
          if (outcome !== "written") refused += 1;
          return outcome === "written";
        }, accepted ? row => { if (accepted.length < MAX_PUBLICATION_RECORDS) accepted.push(row); } : undefined);
        const isCutNow = left > 0 && !track.isCut;
        if (isCutNow) track.isCut = true;
        isTrackChanged = writeFact(writer, "track",
          { clusters, cut: track.isCut, ...(detectedLanguage && { detectedLanguage }) });
        if (!isCutNow) return;
        log(`[material] cut file=${labelOf(file)} track=${trackIndex} records=${writer.store.getRowCount("cues")} ` +
          `bytes=${Buffer.byteLength(JSON.stringify(writer.store.getTable("cues")))} left=${left}`);
      });
      const count = written.added + written.changed + written.withdrawn;
      if (!isTrackChanged && count === 0) return { phase: refused ? "rejected" : "unchanged" };
      log(`[material] cues file=${labelOf(file)} track=${trackIndex} new=${written.added} changed=${written.changed} ` +
        `withdrawn=${written.withdrawn} records=${writer.store.getRowCount("cues")} clusters=${clusters}/${indexed ?? "-"} ` +
        `from=${from}`);
      if (count === 0) return { phase: refused ? "rejected" : "unchanged" };
      track.cueRevision = (track.cueRevision ?? 0) + 1;
      const result = { phase: "published", cues: count, cueRevision: track.cueRevision };
      if (accepted) {
        try {
          const stamps = writer.cueRecordStamps();
          const records = accepted.filter(row => stamps.has(row)).map(row => [row, stamps.get(row)]);
          const recorded = trace.stream.write("subtitle-publication", { material: writer.id, track: trackIndex,
            cueRevision: track.cueRevision, cueCount: count, records, ...(records.length < count && { truncated: true }) });
          if (recorded) result.material = writer.id;
        } catch { /* The actual material publication remains accepted. */ }
      }
      return result;
    },

    /** The source is gone: its stores end, and a connection still in one of its files waits for the next. */
    forget(sourceKey) {
      for (const [key, entry] of files) {
        if (entry.file.sourceKey !== sourceKey) continue;
        const writers = writersOf(entry);
        for (const writer of writers) {
          for (const connection of entry.connections) letGo(writer, connection);
          stores.delete(writer.id);
        }
        entry.chapters = null;
        entry.tracks.clear();
        if (entry.connections.size === 0) files.delete(key);
        else if (writers.length > 0) onNamed(entry.file);
      }
    }
  };
}
