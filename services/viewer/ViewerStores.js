/**
 * @file What each viewer's page says of its viewing, read from the page's store, and what the proxy answers, written
 * to a store of its own.
 *
 * The page is the only writer of `viewer.sync`: the file, the last seek, the pause, the chosen soundtrack, the picture
 * on screen, the chosen subtitle and the last report. The proxy is the only writer of `viewing.sync`: which store of the page it answers, the
 * answer to the last seek, the quality advice (`advice`) and the sessions the viewer's page addresses (`sessions`). What
 * is in the store is what was last said, so nothing remembers it beside. A viewer is the sender of the events, and may be here on several connections at once:
 * they all carry the same two stores.
 *
 * THE STORES OF THE VIEWER'S FILE (`material.sync`, `MaterialStores.js`) are told here which connections are in which
 * file, and named to the page in `material` of its `viewing.sync` store. A connection is attached to a file's stores
 * before `material` names them, and let go of when the viewer is in another file.
 *
 * A SEEK IS KNOWN BY ITS ID, compared with the last one acted on and for equality only: ids have no order. What a
 * seek or another fact does is not decided here; whoever makes the stores hands that in as `intents`.
 *
 * Every fact read here has been checked against the contract by the replica (`contract/replica.js`).
 */

const KIND = "/viewers/";

/** Text of others in a log line: it cannot begin a line of its own. */
const escaped = (text) => JSON.stringify(String(text)).slice(1, -1);

/**
 * @param {{
 *   createReader: typeof import("../../contract/replica.js").createReader,
 *   createWriter: typeof import("../../contract/replica.js").createWriter,
 *   log: (line: string) => void,
 *   now: () => number,
 *   sessionsOf: (viewerId: string) => string[],
 *   material: { attach: Function, detach: Function, receive: Function,
 *     namesOf: (file: { sourceKey: string, fileIndex: number }) => { chapters?: string, tracks: Record<number, string> } },
 *   intents: {
 *     adoptSeek: (viewerId: string, change: { file: object, seek: object, paused?: boolean, report?: object }, arrivedAt: number) => { adopted: boolean },
 *     soundtrack: (viewerId: string, wish: { trackIndex: number, browserPlays: boolean }) => void,
 *     picture: (viewerId: string, picture: object) => void,
 *     report: (viewerId: string, report: object, receivedAt: number | null, evidence?: object) => void,
 *     subtitles: (viewerId: string, choice: object) => void
 *   }
 * }} parts
 */
export function createViewerStores({ createReader, createWriter, log, now, sessionsOf, material, intents, openingTrace }) {
  /**
   * @typedef {object} Entry
   * @property {string} id - The viewer's.
   * @property {object} reader - The replica of the page's store.
   * @property {Set<object>} connections
   * @property {{ store: string, writer: object } | null} answers - The proxy's store, with the page's store it answers.
   * @property {string | null} actedOn - The last seek acted on, adopted or not.
   * @property {string | null} adopted - The last seek adopted.
   * @property {{ sourceKey: string, fileIndex: number } | null} file - The file of that seek.
   * @property {number} arrivedAt - When the last message of the page's store arrived.
   * @property {number | null} reportedAt - When the present report arrived; null for one of a first synchronization,
   *   which may have been written long before.
   */
  /** @type {Map<string, Entry>} */
  const viewers = new Map();
  const arriving = openingTrace ? new WeakMap() : null;
  openingTrace?.deliveryReplica?.bindOwner((viewerId, seek) => {
    const viewer = viewers.get(viewerId);
    return viewer && viewer.adopted === seek ? viewer.reader.subject : undefined;
  });

  function begin(viewerId) {
    /** @type {Entry} */
    const viewer = { id: viewerId, connections: new Set(), answers: null, actedOn: null, adopted: null, file: null, arrivedAt: now(),
      reportedAt: null,
      reader: createReader({ type: "viewer.sync", log, now, onChange: (facts) => { changed(viewer, facts); } }) };
    viewers.set(viewerId, viewer);
    return viewer;
  }

  /**
   * The proxy's store for the page's current one. Another store of the page is another opening of it, which has no
   * answer yet: it gets another store.
   */
  function answersOf(viewer) {
    const store = viewer.reader.subject;
    if (store === null || viewer.answers?.store === store) return viewer.answers?.writer ?? null;
    detachAll(viewer);
    detachFile(viewer);
    const writer = createWriter({ type: "viewing.sync", log, now });
    writer.set("viewing", store);
    writer.set("sessions", sessionsOf(viewer.id));
    Object.assign(viewer, { answers: { store, writer }, actedOn: null, adopted: null, file: null });
    for (const connection of viewer.connections) writer.attach(connection);
    return writer;
  }

  /** Writes a fact of the proxy's store when it differs from the value there. @returns {boolean} Whether it wrote. */
  function say(writer, fact, value) {
    return JSON.stringify(writer.store.getValue(fact)) !== JSON.stringify(value) && writer.set(fact, value);
  }

  function detachAll({ answers, connections }) {
    for (const connection of connections) answers?.writer.detach(connection);
  }

  /** The viewer's connections are in no file's stores any more. */
  function detachFile({ file, connections }) {
    if (!file) return;
    for (const connection of connections) material.detach(file, connection);
  }

  const isSameFile = (one, other) => one?.sourceKey === other.sourceKey && one.fileIndex === other.fileIndex;

  /**
   * The page has written. What stands in its store is acted on in one order, whatever it wrote first: a new seek, the
   * soundtrack, the picture, the report, the subtitle; the seek is answered last, when all that came with it has been
   * acted on. The soundtrack stands before the report: a report that names an output joins the viewer to it, and from
   * then on their soundtrack is read.
   */
  function changed(viewer, facts) {
    const answers = answersOf(viewer);
    const { file, seek, paused, soundtrack, picture, report, subtitles } = viewer.reader.replica.getValues();
    const { reader, file: before } = viewer;
    if (facts.includes("report")) viewer.reportedAt = reader.synchronized ? viewer.arrivedAt : null;
    let answer = null;
    if (file && seek && seek.id !== viewer.actedOn) {
      viewer.actedOn = seek.id;
      answer = { id: seek.id, ...adopt(viewer, { file, seek, paused, report }) };
    }
    const isAdopted = answer?.adopted === true;
    // What the viewer chose was of the file they left, so it is read again in another one.
    const isInAnotherFile = isAdopted && !isSameFile(before, file);
    if (soundtrack && (isInAnotherFile || facts.includes("soundtrack"))) act(viewer, "soundtrack", soundtrack);
    // The report is the page's of one seek: of another than the adopted one it says nothing of where the viewer is now.
    const isReportActed = report?.seekId === viewer.adopted && (isAdopted || facts.includes("report"));
    // A step stated before its output exists has no effect then, and its value does not change afterwards: so each
    // report that is acted on states it again, before the report is read.
    if (picture && (facts.includes("picture") || isReportActed)) act(viewer, "picture", picture);
    const observation = facts.includes("report") && arriving?.get(viewer)?.();
    if (observation) {
      const op = crypto.randomUUID();
      const receipt = observation.mark("C2", op, "replica-wire", "receive");
      let result;
      if (isReportActed) {
        const acted = act(viewer, "report", report, viewer.reportedAt, {
          file: viewer.file,
          observe: value => { result = value; }
        });
        result ??= { reason: acted ? "unobserved" : "failed" };
      } else {
        result = { reason: "stale" };
      }
      const accepted = result.admitted === true;
      const predecessor = observation.reference(receipt);
      const terminal = observation.mark("C2", op, "report-adopted", accepted && predecessor ? "end" : "discard", {
        sizeBytes: undefined, predecessor,
        outcome: accepted && predecessor ? "success" : "refused",
        ...(predecessor ? (accepted ? {} : { reason: result.reason }) : { reason: "missing-predecessor" })
      });
      if (accepted) {
        const reportProof = observation.reference(terminal) ?? predecessor;
        observation.mark("Demand", op, "demand-snapshot", "end", {
          sizeBytes: undefined, predecessor: reportProof,
          ...(reportProof && !result.demandReason ? { outcome: "success" } :
            { outcome: "refused", reason: reportProof ? result.demandReason : "missing-predecessor" })
        });
      }
    } else if (isReportActed) {
      act(viewer, "report", report, viewer.reportedAt);
    }
    if (subtitles && (isInAnotherFile || facts.includes("subtitles"))) act(viewer, "subtitles", subtitles);
    if (isInAnotherFile) {
      detachFile({ file: before, connections: viewer.connections });
      for (const connection of viewer.connections) material.attach(file, connection);
    }
    // Before the answer: a page that has it knows which stores its file has.
    if (isAdopted) say(answers, "material", material.namesOf(file));
    if (answer) answers.set("seekAnswer", answer);
  }

  /**
   * One fact does what it does. One that fails stops nothing after it, and is not tried again until it changes; the
   * picture is also tried again with each report that is acted on.
   */
  function act(viewer, fact, ...said) {
    try {
      intents[fact](viewer.id, ...said);
      return true;
    } catch (error) {
      log(`[viewing] fact failed fact=${fact} viewer=${escaped(viewer.id)} error=${escaped(error?.message ?? error)}`);
      return false;
    }
  }

  /** @returns {{ adopted: boolean, reason?: "failed" }} */
  function adopt(viewer, change) {
    try {
      intents.adoptSeek(viewer.id, change, viewer.arrivedAt);
    } catch (error) {
      log(`[viewing] seek failed id=${change.seek.id} reason=failed viewer=${escaped(viewer.id)} ` +
        `error=${escaped(error?.message ?? error)}`);
      return { adopted: false, reason: "failed" };
    }
    Object.assign(viewer, { adopted: change.seek.id, file: change.file });
    return { adopted: true };
  }

  return {
    /**
     * An event of a store of the viewer's, or of a store of a file, has arrived.
     *
     * @param {{ send: (event: object) => void, close: () => void }} connection - One object per channel.
     * @param {{ source: string, type: string, subject: string, data: unknown[] }} event - Checked by the contract.
     */
    receive(connection, event) {
      const viewerId = decodeURIComponent(event.source.slice(KIND.length));
      const viewer = viewers.get(viewerId) ?? begin(viewerId);
      const isNew = !viewer.connections.has(connection);
      if (isNew) {
        viewer.connections.add(connection);
        viewer.reader.connected(connection);
        if (viewer.file) material.attach(viewer.file, connection);
        viewer.answers?.writer.attach(connection);
      }
      if (event.type === "viewing.sync") {
        viewer.answers?.writer.receive(connection, event);
        return;
      }
      if (event.type === "material.sync") {
        // A page knows a store of a file only by what `viewing.sync` named, so this is never its first event.
        if (!isNew) material.receive(connection, event);
        return;
      }
      viewer.arrivedAt = now();
      const observation = openingTrace?.deliveryReplica?.get(event);
      const earlier = observation && arriving.get(viewer);
      if (observation) arriving.set(viewer, observation);
      try {
        viewer.reader.receive(connection, event);
      } finally {
        if (earlier) arriving.set(viewer, earlier);
        else if (observation) arriving.delete(viewer);
      }
      answersOf(viewer);
    },

    /** A channel has closed. */
    disconnected(connection) {
      for (const viewer of viewers.values()) {
        if (!viewer.connections.delete(connection)) continue;
        if (viewer.file) material.detach(viewer.file, connection);
        viewer.answers?.writer.detach(connection);
        viewer.reader.disconnected(connection);
        // The page's store may now be the one that a connection left open speaks of.
        answersOf(viewer);
      }
    },

    /**
     * The quality advice of a viewer whose page has a store.
     *
     * @param {string} viewerId
     * @param {{ sessionId: string, requestedHeight: number, requestedUrgent: boolean, minimumBufferSeconds?: number,
     *   servingVerdict?: { verdict: string } }} advice
     * @returns {boolean} Whether it was written: false for the value already there.
     */
    advise(viewerId, advice) {
      const writer = viewers.get(viewerId)?.answers?.writer;
      return writer !== undefined && say(writer, "advice", advice);
    },

    /** A file has gained or lost a store: each viewer who is in it is told the names of those it has. */
    materialChanged(file) {
      for (const viewer of viewers.values()) {
        if (viewer.answers && isSameFile(viewer.file, file)) say(viewer.answers.writer, "material", material.namesOf(file));
      }
    },

    /** The viewers have changed: each one's store gets their sessions when those differ. */
    sessionsChanged() {
      for (const { id, answers } of viewers.values()) {
        if (!answers) continue;
        const ids = sessionsOf(id);
        if (say(answers.writer, "sessions", ids)) log(`[viewing] sessions viewer=${escaped(id)} ids=${ids.join(",") || "-"}`);
      }
    },

    /** The viewer was let go of: what they said ends with them, and their page begins anew when it returns. */
    viewerHasGone(viewerId) {
      const viewer = viewers.get(viewerId);
      if (!viewer) return;
      viewers.delete(viewerId);
      detachAll(viewer);
      detachFile(viewer);
      viewer.reader.close();
    }
  };
}
