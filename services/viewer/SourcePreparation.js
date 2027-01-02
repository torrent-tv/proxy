import { PLAYER_SEEK_TOLERANCE_SECONDS } from "./playback-readiness.js";

/**
 * How many segments ahead of the viewer a chosen embedded subtitle is read at least.
 *
 * A reading window is taken again only when the viewer is planned again, which
 * is when their report says they entered the next segment, and it starts where
 * that report put them. Reports come every 1.5 s, so a window one segment long
 * ended before the next one began whenever that report came later in its
 * segment than the one before: a cue between the two was never read, and a
 * cue just past a window was read only once the viewer had reached it (field
 * 2026-10-22, Drifters 07: 1 of 27 cues missing, 7 late by 0.2-1.6 s,
 * torrent-tv/meta#7). Two segments let each window reach past the start of the
 * next where a piece is a segment long. A longer piece is left later, so there
 * the window reaches a segment past the end of the piece (torrent-tv/meta#588).
 */
const SUBTITLE_SEGMENTS_AHEAD = 2;

/**
 * The stretch of film one preparation read covers from where its viewers stand.
 *
 * @param {string | undefined} role
 * @param {number} from - Seconds on the file's own clock.
 * @param {number} segmentDurationSec
 * @param {number | null} [pieceEnd] - Where the piece the viewer of an embedded
 *   subtitle is in ends, on the same clock; null when nothing says it.
 * @returns {{ from: number, to: number }}
 */
export function preparationInterval(role, from, segmentDurationSec, pieceEnd = null) {
  if (role !== "subtitle-embedded") return { from, to: from + segmentDurationSec };
  const to = from + SUBTITLE_SEGMENTS_AHEAD * segmentDurationSec;
  return { from, to: pieceEnd === null ? to : Math.max(to, pieceEnd + segmentDurationSec) };
}

/** The reads of a chosen embedded subtitle, in the order they are made. */
const SUBTITLE_STATEMENTS = Object.freeze(["tracks", "media-info", "packets", "subtitle-cues"]);

/** One key for two parts: a source and its file, or a sidecar file and the film it belongs to. */
const pairKey = (first, second) => JSON.stringify([first, second]);

/** The videos these viewers have chosen, each once. */
function chosenVideosOf(people) {
  return [...new Set(people.map(viewer => viewer.source.selectedFileIndex).filter(index => index !== null))];
}

/** Source preparation is derived from viewers before any output exists. */
export class SourcePreparation {
  #viewers;
  #candidates;
  #related;
  #subtitleTracksFor;
  #priorityFor;
  #inspect;
  #withdraw;
  #failed;
  #reprice;
  #inputReady;
  #sourceRestNeededFor;
  #readyChanged;
  #playbackAppliedFor;
  #segmentSeconds;
  #pieceEndFor;
  #work = new Map();
  /** The same works by source and file, for the questions about one file; `#keep` and `#drop` hold it in step. */
  #byFile = new Map();
  /** The listed files of a viewer as a set. Their array is replaced when they change, never edited. */
  #visible = new WeakMap();
  /** A read answered during the running pass, so the works are priced again and read from the first torrent once more. */
  #resultWaiting = false;
  /** The running pass is waiting for a torrent's candidates; nothing limits how long that takes. */
  #awaitingCandidates = false;
  #revision = 0;
  #completedRevision = null;
  #pending = null;
  #candidateAbort = new AbortController();

  /**
   * @param {object} ports - The reads and the orchestrators, as functions, and among them:
   * @param {(sourceKey: string, ownerFileIndex: number, selected: number[]) => object[]} [ports.relatedFilesFor] - The
   *   files beside a chosen video, `selected` being every chosen video of the source, each once.
   * @param {(sourceKey: string, fileIndex: number) => object[] | null} [ports.subtitleTracksFor] - The subtitle tracks
   *   inside a file, null before its track table is read.
   * @param {number} ports.segmentSeconds - With `pieceEndFor`, for a chosen embedded subtitle; neither has a default.
   * @param {(viewer: object, fileIndex: number, seconds: number) => number | null} ports.pieceEndFor - The end of the
   *   piece of that file the viewer is in, null without one.
   */
  constructor({ viewers, candidatesFor, relatedFilesFor = () => [], subtitleTracksFor = () => null, priorityFor = (_viewer, priority) => priority,
    inputReady = async () => false, readyChanged = () => {}, playbackAppliedFor = () => true,
    sourceRestNeededFor = () => true, segmentSeconds, pieceEndFor, inspect, withdraw, reprice = () => {}, failed }) {
    this.#viewers = viewers;
    this.#candidates = candidatesFor;
    this.#related = relatedFilesFor;
    this.#subtitleTracksFor = subtitleTracksFor;
    this.#priorityFor = priorityFor;
    this.#inspect = inspect;
    this.#withdraw = withdraw;
    this.#failed = failed;
    this.#reprice = reprice;
    this.#inputReady = inputReady;
    this.#sourceRestNeededFor = sourceRestNeededFor;
    this.#readyChanged = readyChanged;
    this.#playbackAppliedFor = playbackAppliedFor;
    this.#segmentSeconds = segmentSeconds;
    this.#pieceEndFor = pieceEndFor;
  }

  refresh() {
    this.#restartPass();
    this.#applyDemand();
    if (!this.#pending) {
      let succeeded = false;
      this.#pending = this.#run().then(() => { succeeded = true; }).catch(error => this.#failed?.(error)).finally(() => {
        this.#pending = null;
        if (this.#resultWaiting || (succeeded && this.#completedRevision !== this.#revision)) void this.refresh();
      });
    }
    return this.#pending;
  }

  /** Current owners determine priority; old work never restores a withdrawn read. */
  demandFor(work) {
    if (work.role === "source-rest" && (!this.#playbackAppliedFor(work.sourceKey, work.fileIndex) ||
      !this.#sourceRestNeededFor(work.sourceKey, work.fileIndex))) return null;
    const handoffFileIndex = work.selected || (work.role === "source-rest" && work.ownerFileIndex === work.fileIndex)
      ? work.fileIndex : null;
    const opening = Number.isInteger(handoffFileIndex) && this.#viewers.forSource(work.sourceKey).some(viewer =>
      (work.ownerId === undefined || viewer.id === work.ownerId) && viewer.source.selectedFileIndex === handoffFileIndex &&
      viewer.outputs.size > 0 && !this.#playbackAppliedFor(work.sourceKey, handoffFileIndex));
    if (work.selected && work.statement === "packets" &&
      work.positions !== this.#positionsFor(work.sourceKey, work.fileIndex, work.ownerId, opening)) return null;
    if (work.role === "subtitle-embedded" && ["packets", "subtitle-cues"].includes(work.statement) &&
      !this.#windowHoldsViewer(work)) return null;
    const owners = this.#viewers.forSource(work.sourceKey).filter(viewer => {
      if (work.ownerId !== undefined && viewer.id !== work.ownerId) return false;
      if (work.role === "subtitle-embedded" && (viewer.subtitle?.fileIndex !== work.fileIndex ||
        viewer.subtitle.trackIndex !== work.trackIndex)) return false;
      const selected = viewer.source.selectedFileIndex;
      if (work.ownerFileIndex !== undefined) return selected === work.ownerFileIndex &&
        (work.role !== "source-rest" || viewer.outputs.size === 0 || opening);
      if (work.statement !== "packets") return selected === null || selected === work.fileIndex;
      if (selected !== null) return selected === work.fileIndex && (viewer.outputs.size === 0 || opening) && work.selected;
      return !work.selected && this.#visibleSet(viewer.source.visibleFileIndices).has(work.fileIndex);
    });
    if (!owners.length) return null;
    const selected = work.ownerFileIndex === undefined && owners.some(viewer => viewer.source.selectedFileIndex !== null);
    const base = work.role === "source-rest" ? 1 : work.role === "next-episode" ? 5 : work.ownerFileIndex !== undefined ? 10 : 100;
    const demands = owners.map(viewer => {
      const chosenSubtitle = ["subtitle", "subtitle-embedded"].includes(work.role) && viewer.subtitle?.fileIndex === work.fileIndex;
      const ownBase = chosenSubtitle ? 100 : base;
      const priority = this.#priorityFor(viewer, ownBase, work);
      return { priority, urgent: (selected || chosenSubtitle) && priority === ownBase };
    });
    const priority = Math.max(...demands.map(demand => demand.priority));
    const urgent = demands.some(demand => demand.urgent);
    return { priority,
      urgent, deadlineAt: urgent ? 0 : Infinity, order: work.order ?? 0 };
  }

  accepts(work) { return this.#work.get(work.key) === work && this.demandFor(work) !== null; }

  /** A retired torrent cannot retain completed preparation or accept late reads. */
  forget(sourceKey) {
    this.#restartPass();
    for (const work of this.#work.values()) {
      if (work.sourceKey === sourceKey) this.#drop(work);
    }
  }

  urgentReadyFor(viewer) {
    if (!this.subtitleReadyFor(viewer)) return false;
    return [...this.#worksOf(viewer.source?.sourceKey, viewer.source?.selectedFileIndex)].some(work => work.selected &&
      work.ownerId === viewer.id && work.urgentReady === true && viewer.outputs.size === 0 &&
      work.positions === this.#positionsFor(work.sourceKey, work.fileIndex, viewer.id));
  }

  /**
   * Whether the subtitle this viewer chose has been read in a window that holds them.
   *
   * Playback readiness waits on this (`subtitle-readiness.js`), so every way
   * the read can END must answer it, and a refusal is one of them. The cues
   * are the last of four reads — the track table, the media info, the packet
   * index, then the cues — and a refusal at an earlier step means the later
   * ones are never asked. Counting only the cues' own answer left a track the
   * proxy cannot read waiting for ever.
   *
   * A choice is kept as the page states it, so it can name what the film does
   * not have. That is known once the film's track table is read, and is a
   * refusal too.
   */
  subtitleReadyFor(viewer) {
    const selection = viewer.subtitle;
    if (!selection || this.#isRefusedSubtitle(viewer)) return true;
    return [...this.#worksOf(selection.sourceKey, selection.fileIndex)].some(work =>
      ["result", "terminal"].includes(work.result) &&
      (selection.trackIndex === null ? work.statement === "subtitle-file" && work.ownerFileIndex === viewer.source.selectedFileIndex
        : work.role === "subtitle-embedded" && work.ownerId === viewer.id && work.trackIndex === selection.trackIndex &&
          (work.positions === undefined || this.#windowHoldsViewer(work)) &&
          (work.statement === "subtitle-cues" || work.result === "terminal")));
  }

  /** Whether the chosen subtitle is neither a text track of the played film nor a file beside it, as far as is known. */
  #isRefusedSubtitle({ source, subtitle: { sourceKey, fileIndex, trackIndex } }) {
    const played = source?.selectedFileIndex;
    const tracks = this.#subtitleTracksFor(sourceKey, played);
    if (tracks === null) return false;
    if (trackIndex === null) {
      const chosen = chosenVideosOf(this.#viewers.forSource(sourceKey));
      return !this.#related(sourceKey, played, chosen).some(file => file.role === "subtitle" && file.fileIndex === fileIndex);
    }
    return fileIndex !== played || !tracks.some(track => track.declaredIndex === trackIndex && track.isTextBased?.() === true);
  }

  /**
   * The read that the subtitle this viewer chose waits for, where they stand.
   *
   * Only works accepted now are considered, so a read of another track or of the
   * position before a seek is never stated. `step` is the first statement that has
   * no result; it is `not-started` when the preparation holds no work for it.
   *
   * @param {object} viewer
   * @returns {{ operationId: string | null, step: string, sourceKey: string, fileIndex: number,
   *   trackIndex: number | null, packets: { count: number, ranges: number[][], runs: () => Iterable<object> } | null } | null}
   *   Null when nothing is chosen, or the subtitle was read or refused. `packets` is what the cues need, null until the
   *   packet read says it.
   */
  subtitleReadOf(viewer) {
    const selection = viewer.subtitle;
    if (!selection || this.subtitleReadyFor(viewer)) return null;
    const { sourceKey, fileIndex, trackIndex } = selection;
    const works = new Map([...this.#worksOf(sourceKey, fileIndex)].filter(work => work.role === "subtitle-embedded" &&
      work.ownerId === viewer.id && work.trackIndex === trackIndex && this.accepts(work))
      .map(work => [work.statement, work]));
    const statement = SUBTITLE_STATEMENTS.find(name => works.get(name)?.result !== "result");
    const current = works.get(statement);
    return { operationId: current?.key ?? null, step: current ? statement : "not-started", sourceKey, fileIndex, trackIndex,
      packets: current?.statement === "subtitle-cues" ? works.get("packets").cuePackets ?? null : null };
  }

  async bytesChanged(sourceKey, fileIndex) {
    let changed = false;
    for (const work of this.#worksOf(sourceKey, fileIndex)) {
      if (!work.selected || !work.inputRanges) continue;
      const revision = work.readinessRevision = (work.readinessRevision ?? 0) + 1;
      const ready = await this.#inputReady(work);
      if (revision !== work.readinessRevision || !this.accepts(work)) continue;
      if (work.urgentReady !== ready) {
        work.urgentReady = ready;
        changed = true;
        this.#readyChanged(work, ready);
      }
    }
    if (changed) for (const work of this.#work.values()) {
      const demand = this.demandFor(work);
      if (demand) this.#reprice(work, demand);
    }
  }

  ownsFile(sourceKey, fileIndex) {
    return [...this.#worksOf(sourceKey, fileIndex)].some(work => this.demandFor(work));
  }

  /** The running pass, if any, is out of date: its wait for candidates ends and it starts again from the first torrent. */
  #restartPass() {
    this.#revision++;
    this.#candidateAbort.abort();
    this.#candidateAbort = new AbortController();
  }

  /** Every work is priced or withdrawn by its demand now, which takes in all the results so far. */
  #applyDemand() {
    this.#resultWaiting = false;
    for (const work of this.#work.values()) {
      const demand = this.demandFor(work);
      if (demand) this.#reprice(work, demand);
      else this.#drop(work);
    }
  }

  #worksOf(sourceKey, fileIndex) { return this.#byFile.get(pairKey(sourceKey, fileIndex)) ?? []; }

  #keep(work) {
    this.#work.set(work.key, work);
    const file = pairKey(work.sourceKey, work.fileIndex);
    const works = this.#byFile.get(file);
    if (works) works.add(work);
    else this.#byFile.set(file, new Set([work]));
  }

  #drop(work) {
    this.#work.delete(work.key);
    const file = pairKey(work.sourceKey, work.fileIndex);
    const works = this.#byFile.get(file);
    works.delete(work);
    if (!works.size) this.#byFile.delete(file);
    this.#withdraw(work);
  }

  #visibleSet(indices) {
    let visible = this.#visible.get(indices);
    if (!visible) {
      visible = new Set(indices);
      this.#visible.set(indices, visible);
    }
    return visible;
  }

  #positionsFor(sourceKey, fileIndex, ownerId, includeOutputs = false) {
    return JSON.stringify(this.#viewers.forSource(sourceKey)
      .filter(viewer => viewer.source.selectedFileIndex === fileIndex && (includeOutputs || viewer.outputs.size === 0) &&
        (ownerId === undefined || viewer.id === ownerId))
      .map(viewer => [viewer.id, viewer.position?.seconds ?? 0]).sort((left, right) => left[0].localeCompare(right[0])));
  }

  #viewerOf(sourceKey, fileIndex, viewerId) {
    return this.#viewers.forSource(sourceKey)
      .find(person => person.id === viewerId && person.source.selectedFileIndex === fileIndex);
  }

  /**
   * Where the viewer of a chosen embedded subtitle stands: the identity of a read made now,
   * and the window it covers. The packet read asks once, when it is made, and the cue read
   * takes the answer from it, so that both are read in one window.
   *
   * The end of their piece is part of the identity only when more than one segment of the
   * piece is left, which is when it makes the window longer. Whether a read still counts is
   * not asked of the identity but of the window (`#windowHoldsViewer`).
   *
   * @returns {{ positions: string, pieceEnd: number | null, window?: { from: number, to: number } }}
   */
  #subtitlePlaceOf(sourceKey, fileIndex, viewerId) {
    const viewer = this.#viewerOf(sourceKey, fileIndex, viewerId);
    if (!viewer) return { positions: "[]", pieceEnd: null };
    const seconds = viewer.position?.seconds ?? 0;
    const end = this.#pieceEndFor(viewer, fileIndex, seconds);
    const pieceEnd = end !== null && end - seconds > this.#segmentSeconds ? end : null;
    return { positions: JSON.stringify(pieceEnd === null ? [viewer.id, seconds] : [viewer.id, seconds, pieceEnd]), pieceEnd,
      window: preparationInterval("subtitle-embedded", seconds, this.#segmentSeconds, end) };
  }

  /**
   * Whether the viewer of a read of a chosen embedded subtitle stands in its window and the
   * window reaches a segment past the end of the piece they are in, or past them where no
   * piece is known. The page reports the place of a seek again in microseconds, so the
   * position a read was made for is not compared exactly (torrent-tv/meta#634). An output
   * with long pieces that appears later can end the piece past the window, which then asks
   * for a new read of a viewer who has not moved.
   */
  #windowHoldsViewer({ sourceKey, fileIndex, ownerId, window }) {
    const viewer = this.#viewerOf(sourceKey, fileIndex, ownerId);
    if (!viewer || !window) return false;
    const seconds = viewer.position?.seconds ?? 0;
    return seconds >= window.from - PLAYER_SEEK_TOLERANCE_SECONDS &&
      window.to >= (this.#pieceEndFor(viewer, fileIndex, seconds) ?? seconds) + this.#segmentSeconds;
  }

  /** The kept read of this statement for the same viewer and track whose window still holds them. */
  #heldSubtitleRead({ sourceKey, fileIndex, statement, ownerId, trackIndex }) {
    return [...this.#worksOf(sourceKey, fileIndex)].find(work => work.role === "subtitle-embedded" &&
      work.statement === statement && work.ownerId === ownerId && work.trackIndex === trackIndex &&
      this.#windowHoldsViewer(work));
  }

  result(work, result) {
    const current = this.#work.get(work.key);
    if (current !== work || !this.demandFor(work)) return;
    current.result = result.kind;
    if (["needs-ranges", "needs-memory"].includes(result.kind)) return;
    if (!this.#pending) {
      void this.refresh();
      return;
    }
    // A torrent that is being read is read to its end: breaking off for every answer costs files times files.
    // One that waits for candidates starts again, because the reads this answer allows must not wait with it.
    this.#resultWaiting = true;
    if (this.#awaitingCandidates) this.#restartPass();
  }

  async #run() {
    let revision;
    do {
      revision = this.#revision;
      if (this.#resultWaiting) this.#applyDemand();
      for (const sourceKey of this.#viewers.sourceKeys()) {
        if (revision !== this.#revision) break;
        // No read is asked twice, so the results that start the pass again here come to an end.
        if (this.#resultWaiting) {
          this.#revision++;
          break;
        }
        let candidates;
        this.#awaitingCandidates = true;
        try { candidates = await this.#availableCandidates(sourceKey, this.#candidateAbort.signal); }
        catch (error) {
          if (error?.name === "AbortError") break;
          throw error;
        } finally { this.#awaitingCandidates = false; }
        if (revision !== this.#revision) break;
        const people = this.#viewers.forSource(sourceKey);
        const chosen = chosenVideosOf(people);
        const listed = new Set([...candidates, ...chosen]);
        const files = [...listed];
        const related = chosen.flatMap(ownerFileIndex =>
          this.#related(sourceKey, ownerFileIndex, chosen).map(file => ({ ...file, ownerFileIndex })));
        for (const viewer of people) {
          if (viewer.subtitle?.trackIndex !== null && viewer.subtitle?.trackIndex !== undefined &&
            viewer.subtitle.fileIndex === viewer.source.selectedFileIndex) {
            related.push({ fileIndex: viewer.subtitle.fileIndex, ownerFileIndex: viewer.source.selectedFileIndex,
              ownerId: viewer.id, trackIndex: viewer.subtitle.trackIndex, role: "subtitle-embedded" });
          }
        }
        const sidecars = new Set(related.map(file => pairKey(file.fileIndex, file.ownerFileIndex)));
        for (const work of this.#work.values()) {
          if (work.sourceKey === sourceKey && !listed.has(work.fileIndex) &&
            !sidecars.has(pairKey(work.fileIndex, work.ownerFileIndex))) this.#drop(work);
        }
        const metadata = [];
        for (const [order, fileIndex] of files.entries()) {
          for (const statement of ["tracks", "media-info"]) {
            if (revision !== this.#revision) break;
            const work = this.#request({ sourceKey, fileIndex, statement, order });
            if (!this.demandFor(work)) continue;
            metadata.push(work);
            await this.#read(work);
          }
        }
        if (revision !== this.#revision || metadata.some(work => !["result", "terminal"].includes(work.result))) continue;
        for (const [order, fileIndex] of files.entries()) {
          if (revision !== this.#revision) break;
          const selections = [{ selected: false }, ...people
            .filter(viewer => viewer.source.selectedFileIndex === fileIndex && viewer.outputs.size === 0)
            .map(viewer => ({ selected: true, ownerId: viewer.id }))];
          for (const selection of selections) {
            const work = this.#request({ sourceKey, fileIndex, statement: "packets", ...selection, order });
            if (this.demandFor(work)) await this.#read(work);
          }
        }
        for (const [order, file] of related.entries()) {
          if (revision !== this.#revision) break;
          if (file.role === "subtitle") {
            await this.#read(this.#request({ sourceKey, ...file, statement: "subtitle-file", order: files.length + order }));
            continue;
          }
          const declarations = [];
          for (const statement of ["tracks", "media-info"]) {
            const work = this.#request({ sourceKey, ...file, statement, order: files.length + order });
            declarations.push(work);
            await this.#read(work);
          }
          if (declarations.some(work => work.result !== "result")) continue;
          const packets = this.#request({ sourceKey, ...file, statement: "packets", order: files.length + order });
          await this.#read(packets);
          if (file.role === "subtitle-embedded" && packets.result === "result") {
            const { positions, window } = packets;
            await this.#read(this.#request({ sourceKey, ...file, statement: "subtitle-cues", order: files.length + order,
              positions, window }));
          }
        }
      }
    } while (revision !== this.#revision);
    this.#completedRevision = revision;
  }

  #request(address) {
    if (address.selected && address.statement === "packets") {
      address = { ...address, positions: this.#positionsFor(address.sourceKey, address.fileIndex, address.ownerId) };
    }
    const windowed = address.role === "subtitle-embedded" && ["packets", "subtitle-cues"].includes(address.statement);
    // The cue read states the place of the packet read it follows; a packet read states none and gets one here.
    if (windowed && !address.window) {
      address = { ...address, ...this.#subtitlePlaceOf(address.sourceKey, address.fileIndex, address.ownerId) };
    }
    const key = JSON.stringify([address.sourceKey, address.fileIndex, address.statement, address.selected ?? null,
      address.ownerFileIndex ?? null, address.role ?? null, address.positions ?? null, address.ownerId ?? null, address.trackIndex ?? null]);
    let work = this.#work.get(key) ?? (windowed ? this.#heldSubtitleRead(address) : undefined);
    if (work && work.order !== address.order) {
      work.order = address.order;
      const demand = this.demandFor(work);
      if (demand) this.#reprice(work, demand);
    }
    if (!work) {
      work = { ...address, key, requestId: `prepare:${key}`, result: null };
      if (this.demandFor(work)) this.#keep(work);
    }
    return work;
  }

  #availableCandidates(sourceKey, signal) {
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, value) => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", aborted);
        if (error) reject(error); else resolve(value);
      };
      const aborted = () => finish(new DOMException("Source preparation was cancelled.", "AbortError"));
      signal.addEventListener("abort", aborted, { once: true });
      if (signal.aborted) { aborted(); return; }
      Promise.resolve().then(() => {
        if (signal.aborted) throw new DOMException("Source preparation was cancelled.", "AbortError");
        return this.#candidates(sourceKey);
      }).then(value => finish(null, value), error => finish(error));
    });
  }

  async #read(work) {
    if (work.result !== null || !this.demandFor(work)) return;
    const result = await this.#inspect(work);
    // A source that is not here yet is no result: the pass its registration starts asks again.
    if (this.#work.get(work.key) === work && this.demandFor(work) && result.kind !== "needs-source") work.result = result.kind;
    if (work.selected && work.inputRanges) await this.bytesChanged(work.sourceKey, work.fileIndex);
  }
}
