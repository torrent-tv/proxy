/**
 * @file What the facts of a viewer's page do: its seek, its soundtrack, the picture on its screen, its report, its
 * subtitle choice and the samples of its link.
 *
 * Every fact has been checked against the message contract where it entered (`contract/validators.js`), and
 * `services/viewer/ViewerStores.js` says which are acted on and in what order. A fact of a viewer who is not here makes
 * no viewer and does nothing.
 */

/**
 * @param {object} parts
 * @param {{ get: (id: string) => object | undefined }} parts.outputs - Every live output, by id.
 * @param {import("../viewer/Viewers.js").Viewers} parts.viewers - The registry of viewers.
 * @param {{ viewerPlays: Function, noteViewerReported: Function }} parts.renditions - The steps of a picture.
 * @param {{ noteViewerReported: Function }} parts.quality - The quality budget.
 * @param {{ adoptSeek: Function }} parts.viewerRequests
 * @param {() => void} [parts.planSoon] - Plan the encoders again.
 * @param {(output: object, seconds: number) => number | null} [parts.segmentAt] - The piece of an output a place is in,
 *   null while its pieces are not known.
 * @param {(output: object) => void} [parts.invalidateWaits] - Have the requests held on an output look again.
 * @param {(sourceKey: string, fileIndex: number) => void} [parts.readsChapters] - Read the file's chapters, once.
 * @param {(sourceKey: string, fileIndex: number) => void} [parts.fileSelected] - A seek has made this file the one a viewer
 *   is in, which it was not before.
 */
export function createViewerIntents({ outputs, viewers, renditions, quality, viewerRequests, planSoon = () => {},
  segmentAt = () => null, invalidateWaits = () => {}, readsChapters = () => {}, fileSelected = () => {} }) {
  /** The viewer, while they are here. */
  const here = viewerId => {
    const viewer = viewers.get(viewerId);
    return viewer?.isPresent() ? viewer : null;
  };

  /** The output the viewer watches of the file they are in, from which `renditions` finds the picture and its steps. */
  const watchedBy = viewer => [...viewer.outputs].map(id => outputs.get(id)).find(output => output &&
    output.file?.sourceKey === viewer.source?.sourceKey && output.file?.fileIndex === viewer.source?.selectedFileIndex);

  return {
    /** @see {@link import("./ViewerRequests.js").ViewerRequests#adoptSeek} */
    adoptSeek(viewerId, change, arrivedAt) {
      // As it was before the seek, which moves the viewer.
      const { sourceKey, selectedFileIndex } = viewers.get(viewerId)?.source ?? {};
      const answer = viewerRequests.adoptSeek(viewerId, change, arrivedAt);
      const { file } = change;
      if (answer.adopted && (file.sourceKey !== sourceKey || file.fileIndex !== selectedFileIndex)) {
        fileSelected(file.sourceKey, file.fileIndex);
      }
      return answer;
    },

    /**
     * The soundtrack their page states. It is kept as their wish and nothing else: what they are sent is the proxy's own
     * record, made from the wish when it is first read (`Renditions`).
     *
     * @param {string} viewerId
     * @param {{ trackIndex: number, browserPlays: boolean }} wish
     */
    soundtrack(viewerId, wish) {
      const viewer = here(viewerId);
      if (viewer) viewer.soundtrackWish = wish;
    },

    /**
     * The picture on their screen: how its step was chosen, which it is and how large they see it. What is not stated
     * stays as it was. Said again with each report, so a step whose output did not exist yet is taken once it does.
     *
     * @param {string} viewerId
     * @param {{ mode: "auto" | "manual", height?: number, visible?: { width: number, height: number } }} picture
     */
    picture(viewerId, { mode, height, visible }) {
      const viewer = here(viewerId);
      if (!viewer) return;
      viewer.qualityMode = mode;
      viewer.noteVisiblePicture(visible);
      const output = height === undefined ? null : watchedBy(viewer);
      if (output) renditions.viewerPlays(output.id, viewerId, height);
    },

    /**
     * What they say of their playback. On an output the encoders are planned again when it changes what they are planned
     * from, and the steps and the quality budget judge it; a file played without an output has neither. A request that
     * prepares a step or a soundtrack for them waits for the segment at their place, so it is woken to look again.
     *
     * @param {string} viewerId
     * @param {object} report - One of the adopted seek.
     * @param {number | null} receivedAt - When it arrived, wall clock ms; null when that says nothing of its age.
     * @param {{ file: object | null, observe: Function }} [evidence] - Report owner evidence, not an intake decision.
     */
    report(viewerId, report, receivedAt, evidence) {
      const viewer = here(viewerId);
      if (!viewer) {
        evidence?.observe({ reason: "missing-viewer" });
        return;
      }
      const now = Date.now();
      // Once their picture plays, so that reading them delays no start.
      const { sourceKey, selectedFileIndex } = viewer.source ?? {};
      if (report.playing === true && Number.isInteger(selectedFileIndex)) readsChapters(sourceKey, selectedFileIndex);
      const { sessionId } = report;
      // A file or seek difference cannot prove admission for the replica's
      // reported viewing, even if existing product intake still uses it.
      const reason = !evidence ? undefined : viewer.seek?.id !== report.seekId ? "stale" :
        !sourceKey || evidence.file?.sourceKey !== sourceKey ? "wrong-source" :
        evidence.file.fileIndex !== selectedFileIndex ? "wrong-file" : undefined;
      const observe = reason ? undefined : evidence?.observe;
      const was = { seconds: viewer.position?.seconds ?? null, playing: viewer.playing, waiting: viewer.waiting };
      const isOnOutput = sessionId !== undefined &&
        viewers.reportOutput({ outputs, sessionId, consumerId: viewerId, report, now, receivedAt, ...(observe ? { observe } : {}) });
      if (!isOnOutput) {
        // The existing fallback still runs. A report that names an output
        // cannot use a fallback side effect as proof of that named viewing.
        if (viewer.source) {
          const direct = sessionId === undefined && observe;
          const source = viewers.reportSource(viewerId, viewer.source.sourceKey, viewer.source.selectedFileIndex, report, now, receivedAt,
            ...(direct ? [direct] : []));
          if (direct && source) return;
        }
        evidence?.observe({ reason: reason ?? (sessionId !== undefined ? "missing-output" : "unavailable") });
        return;
      }
      if (reason) evidence.observe({ reason });
      if (movedForThePlan(was, viewer, outputs.get(sessionId), segmentAt)) planSoon();
      for (const id of [viewer.warmingVariantId, viewer.warmingAudioId]) {
        const prepared = id && outputs.get(id);
        if (prepared) invalidateWaits(prepared);
      }
      // After the report is recorded, so what is judged is what they just said.
      renditions.noteViewerReported(sessionId, viewerId);
      void quality.noteViewerReported(sessionId, viewerId);
    },

    /**
     * The subtitle they chose, or none.
     *
     * @param {string} viewerId
     * @param {{ off: true } | { fileIndex: number, trackIndex: number | null }} choice
     */
    subtitles(viewerId, choice) {
      const sourceKey = here(viewerId)?.source?.sourceKey;
      if (choice.off) viewers.clearsSubtitle(viewerId, sourceKey);
      else viewers.selectsSubtitle(viewerId, sourceKey, choice.fileIndex, choice.trackIndex);
    },

    /**
     * A transfer over their link has ended. It plans and judges nothing: the next start, request or report reads it.
     *
     * @param {string} viewerId
     * @param {{ mbps: number, medianMbps: number | null, startedAt: number, completedAt: number, clockEpoch: number }} sample
     */
    linkSample(viewerId, sample) {
      here(viewerId)?.linkSample(sample, Date.now());
    }
  };
}

/**
 * Whether a report changed what the encoders are planned from: the piece the
 * viewer stands in, or whether they play or wait. Recorded and not planned
 * again, a soundtrack the viewer was stopped for waited 59 s behind a picture
 * that had long left the urgent band, because only the end of that picture's
 * run planned again (Home Assistant 2026-10-12, torrent-tv/meta#178).
 *
 * @param {{ seconds: number | null, playing: boolean, waiting: boolean } | null} was
 * @param {{ position?: { seconds: number } | null, playing: boolean, waiting: boolean }} now
 * @param {object | undefined} output
 * @param {(output: object, seconds: number) => number | null} segmentAt
 * @returns {boolean}
 */
export function movedForThePlan(was, now, output, segmentAt) {
  if (!was) return true;
  if (was.playing !== now.playing || was.waiting !== now.waiting) return true;
  const seconds = now.position?.seconds;
  if (!Number.isFinite(seconds)) return false;
  if (!Number.isFinite(was.seconds)) return true;
  if (!output) return false;
  return segmentAt(output, was.seconds) !== segmentAt(output, seconds);
}
