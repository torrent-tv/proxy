/**
 * @file The priority map, built once and handed to everybody who acts on it.
 *
 * One map per film, in seconds of film against a number. It is built from where
 * the viewers are, and both of the things that do work — the encoding and the
 * downloading — read it and decide for themselves. They do not talk to each
 * other, and neither of them tells this class anything.
 *
 * A viewer at the end of an output is counted from the start of its last
 * segment. One request changes where a viewer is counted from: the one their player has
 * held for the segment just before their place (`countOf`). No other request
 * ranks anything.
 *
 * **Why it has to be published rather than asked for.** The downloading lives
 * in another thread. Until now it took its orders from the reads themselves:
 * every read declared a window around its own head, so fifteen reads declared
 * fifteen windows on a piece store that holds sixteen pieces. Half of all
 * evictions then took a piece a reader had said it wanted, two thirds of reads
 * came back from disk, and what `/stream` handed out stopped being the file's
 * bytes — twenty-two source-parse errors, a segment the player could not
 * append, and an empty picture for six minutes (field 2026-09-05).
 */

import { emptyMap, mapForViewer, mergeMaps, runsOf, pauseCoefficient, PriorityMap } from "./PriorityMap.js";

/**
 * What a map built from these viewers depends on, as values to compare: the
 * same values build the same map (`mapForViewer`, `mergeMaps`).
 *
 * A viewer's map is a function of the second they stand at, not of the moment
 * it is asked — `mapForViewer` floors the position — and of the time they have
 * paused only while that pause is lowering their priorities. A map built on
 * every pass of the encoders' plan, which is every piece a soundtrack copy
 * closes, was the same map 2.4 times a second (Home Assistant r22,
 * torrent-tv/meta#178).
 *
 * @param {{ durationSeconds: number, allowanceSeconds: number, viewers: object[], viewerCount?: number }} params
 * @returns {number[]}
 */
export function mapInputsOf({ durationSeconds, allowanceSeconds, viewers, viewerCount }) {
  const count = viewerCount ?? new Set((viewers ?? []).map((one, index) => one.id ?? index)).size;
  const inputs = [Number(durationSeconds) || 0, Number(allowanceSeconds) || 0, count];
  for (const viewer of viewers ?? []) {
    const playing = viewer.playing !== false;
    const urgentReady = viewer.urgentReady === true;
    const at = Number.isFinite(viewer.atSeconds) && viewer.atSeconds > 0 ? Math.floor(viewer.atSeconds) : 0;
    const attenuated = !playing && urgentReady && count > 1;
    inputs.push(at, playing ? 1 : 0, urgentReady ? 1 : 0, attenuated ? Number(viewer.pauseSeconds) || 0 : 0);
  }
  return inputs;
}

/** Whether two lists hold the same values in the same order. */
function sameValues(left, right) {
  if (!left || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) if (!Object.is(left[index], right[index])) return false;
  return true;
}

/** The grid the player was told, or undefined for an output without one. */
function publishedGridOf(session) {
  return session.timeline?.published ?? session.timeline?.boundaries;
}

/** The segment that holds this second on the selected output's published grid:
 * the last one for a second at its end or after it, none without a grid. */
function segmentAt(session, seconds) {
  const grid = publishedGridOf(session);
  if (!Array.isArray(grid) || grid.length < 2 || !Number.isFinite(seconds)) return null;
  let low = 0, high = grid.length - 2;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (grid[middle + 1] <= seconds) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Where a viewer is counted from on one output: their place, or the start of
 * the segment just before it while their player waits for that one.
 *
 * hls.js holds a picture's fragments up to its edit offset later than the
 * playlist states them, so beside a boundary it asks for the segment before the
 * one the published grid puts the place in; ranked behind the viewer, that
 * segment was waited for without an end (torrent-tv/meta#261).
 *
 * ONLY THE SEGMENT JUST BEFORE. A player asks for #0 of a new soundtrack while
 * its viewer is at #354, and holds many requests ahead of its place: two
 * segments that differ by more than one are not two readings of one place.
 *
 * At the end of the output or after it, the player asks for the last segment,
 * while the map takes every second before the place as passed. So the viewer is
 * counted there from the start of that segment, asked for or not, unless the
 * segment before it is waited for.
 *
 * @param {object} session
 * @param {object} viewer
 * @param {number} now
 * @returns {{ seconds: number, segment: number | null, placeSeconds: number, placeSegment: number | null, waitedFor: boolean }}
 */
function countOf(session, viewer, now) {
  const placeSeconds = viewer.positionSeconds(now) ?? 0;
  const placeSegment = segmentAt(session, placeSeconds);
  if (placeSegment === null) {
    return { seconds: placeSeconds, segment: null, placeSeconds, placeSegment, waitedFor: false };
  }
  const grid = publishedGridOf(session);
  const before = placeSegment - 1;
  if (before >= 0 && viewer.waitsForSegment(session.id, before)) {
    return { seconds: grid[before], segment: before, placeSeconds, placeSegment, waitedFor: true };
  }
  const seconds = placeSeconds >= grid.at(-1) ? grid[placeSegment] : placeSeconds;
  return { seconds, segment: placeSegment, placeSeconds, placeSegment, waitedFor: false };
}

export class PriorityOrchestrator {
  /** Where the map goes once it is built. @type {(published: object) => void} */
  #publish;
  #observeWait;

  /**
   * The last map published per film and file, so an unchanged one is not
   * resent — and what it was about, so that a file everybody has left can be
   * published as wanting nothing.
   *
   * @type {Map<string, { shape: string, sourceKey: string, fileIndex: number, durationSeconds: number }>}
   */
  #last = new Map();

  /** The last map BUILT per film and file, for whoever reads instead of being
   * handed it. @type {Map<string, import("./PriorityMap.js").PriorityMap>} */
  #maps = new Map();

  /**
   * The last map built per OUTPUT, from the viewers of that output alone.
   *
   * The same fact answered at two scopes, because the two things that act on it
   * ask at two scopes and both are right. The swarm is asked for bytes of a
   * FILE, and the picture, a quality step and a soundtrack of one film read the
   * same bytes — so every viewer of any of them wants that file's bytes.
   * Encoders are placed per OUTPUT, and a person watching 480p wants nothing of
   * the 1080p output at all.
   *
   * One map for both was the second authority over encoders. Every output of a
   * film was handed the whole film's map, so the plan wanted an encoder on every
   * one of them; what actually stopped the ones nobody was watching was the
   * session manager killing them by its own judgement — and since a viewer
   * moving between steps also announces itself, the plan started them again on
   * the next pass. Two parties answering "should this encoder exist" by different
   * rules, several times a second.
   *
   * @type {Map<string, import("./PriorityMap.js").PriorityMap>}
   */
  #byOutput = new Map();

  /** What the map of each file was built from, with its demands. @type {Map<string, { inputs: number[], demand: string }>} */
  #builtFrom = new Map();

  /** What the map of each output was built from. @type {Map<string, number[]>} */
  #outputBuiltFrom = new Map();

  /** The registry of this component that knows who watches each output. @type {{ forOutput: (output: object) => Map<string, object> }} */
  #viewers;

  /** How wide the first band of one session's file is. @type {(session: object) => number} */
  #allowanceFor;

  /** Whether this output is what that person is consuming, as opposed to one
   * they merely hold a record on. @type {(session: object, viewer: object) => boolean} */
  #watchedBy;
  #urgentReadyFor;
  #openingFor;
  #openingObservationFor;

  /**
   * Who watches an output is this component's own registry, handed in as the
   * registry. What it needs from elsewhere — how wide an interruption this file
   * has shown on this swarm, and which output a person has on screen — is
   * passed in as functions.
   *
   * @param {object} params
   * @param {(published: { sourceKey: string, fileIndex: number, durationSeconds: number,
   *   zones: { from: number, to: number, priority: number }[] }) => void} params.publish
   * @param {{ forOutput: (output: object) => Map<string, object> }} params.viewers - Required:
   *   without it every output would read as unwatched and every encoder would stop.
   * @param {(session: object) => number} [params.allowanceFor]
   * @param {(session: object, viewer: object) => boolean} [params.watchedBy] -
   *   Whether this output is the one that person is consuming. Which of a film's
   *   outputs a person has on screen is a fact about the film's shape, which
   *   this layer does not know; absent, every registered viewer counts, and then
   *   the per-output map says the same as the per-file one.
   */
  constructor({ publish, observeWait, viewers, allowanceFor, watchedBy, urgentReadyFor, openingFor = () => null, openingObservationFor = () => null }) {
    if (typeof viewers?.forOutput !== "function") {
      throw new TypeError("PriorityOrchestrator needs the viewer registry");
    }
    this.#observeWait = observeWait;
    this.#publish = typeof publish === "function" ? publish : () => {};
    this.#viewers = viewers;
    this.#allowanceFor = typeof allowanceFor === "function" ? allowanceFor : () => 0;
    this.#watchedBy = typeof watchedBy === "function" ? watchedBy : () => true;
    this.#urgentReadyFor = typeof urgentReadyFor === "function" ? urgentReadyFor : () => false;
    this.#openingFor = openingFor;
    this.#openingObservationFor = openingObservationFor;
  }

  /** Apply the viewer's same pause attenuation to related source preparation. */
  priorityFor(session, viewer, priority, viewerCount, now = Date.now()) {
    const allowanceSeconds = this.#allowanceFor(session);
    const coefficient = pauseCoefficient({ playing: viewer.playing || viewer.waiting, viewerCount,
      pauseSeconds: viewer.pausedAt === null ? 0 : (now - viewer.pausedAt) / 1000, allowanceSeconds,
      urgentReady: viewer.pausedAt !== null && this.#urgentReadyFor(session, viewer, allowanceSeconds, now) });
    return Math.max(1, 1 + Math.floor((priority - 1) * coefficient));
  }

  /**
   * A map from a set of viewers, and the ONE statement of how one is built.
   *
   * Asked at both scopes — once per film for the swarm, once per output for the
   * encoders — and written once, because two copies of how a viewer's map is
   * built is the same two-owners fault this class was split for.
   *
   * @param {object} params
   * @param {number} params.durationSeconds
   * @param {number} params.allowanceSeconds
   * @param {{ atSeconds: number, playing: boolean }[]} params.viewers
   * @returns {import("./PriorityMap.js").PriorityMap} A map of no length where
   *   nobody is watching or the film's length is unknown, which says the same as
   *   a map with nothing in it.
   */
  #mapFrom({ durationSeconds, allowanceSeconds, viewers, viewerCount }) {
    if (!(durationSeconds > 0) || !(viewers?.length > 0)) {
      return emptyMap(0);
    }
    const count = viewerCount ?? new Set(viewers.map((one, index) => one.id ?? index)).size;
    return mergeMaps(
      viewers.map((viewer) =>
        mapForViewer({
          atSeconds: viewer.atSeconds,
          durationSeconds,
          allowanceSeconds,
          playing: viewer.playing !== false,
          pauseSeconds: viewer.pauseSeconds ?? 0,
          urgentReady: viewer.urgentReady === true,
          viewerCount: count
        })
      )
    );
  }

  /**
   * The map for one film, from everyone watching it.
   *
   * @param {object} params
   * @param {string} params.sourceKey
   * @param {number} params.fileIndex
   * @param {number} params.durationSeconds
   * @param {number} params.allowanceSeconds - The measured depth below which an
   *   interruption reaches a viewer of this file.
   * @param {{ atSeconds: number, playing: boolean }[]} params.viewers
   * @returns {import("./PriorityMap.js").PriorityMap} One number per second of
   *   film, merged over everyone watching it.
   */
  build({ sourceKey, fileIndex, durationSeconds, allowanceSeconds, viewers, demandKey = null, openingDemands = [] }) {
    const key = `${sourceKey}:${fileIndex}`;
    // The same map and the same demands publish nothing new: neither is built
    // again (`mapInputsOf`).
    const inputs = mapInputsOf({ durationSeconds, allowanceSeconds, viewers });
    const demand = JSON.stringify(demandKey);
    const built = this.#builtFrom.get(key);
    const kept = this.#maps.get(key);
    if (kept && built?.demand === demand && sameValues(built.inputs, inputs)) {
      this.#observePurposes(key, sourceKey, fileIndex, viewers, kept);
      return kept;
    }
    this.#builtFrom.set(key, { inputs, demand });
    const map = this.#mapFrom({ durationSeconds, allowanceSeconds, viewers });
    this.#maps.set(key, map);
    // Unchanged maps are not republished: the downloading rebuilds what it asks
    // the swarm for on every one, and a viewer sitting still would otherwise
    // make it do that several times a second. Compared as stretches rather than
    // second by second, which is the same comparison over far fewer values.
    const zones = runsOf(map);
    const shape = JSON.stringify({ zones, demandKey });
    if (this.#last.get(key)?.shape !== shape) {
      // The length is remembered with the shape, so that a file whose viewers
      // have all gone can still be spoken for: what is published then is the
      // same statement with nothing in it, and it has to name the file it is
      // about.
      const last = { shape, sourceKey, fileIndex, durationSeconds };
      this.#last.set(key, last);
      const purposes = this.#purposes(sourceKey, fileIndex, viewers, map);
      last.purposeShape = this.#purposeShape(purposes);
      last.priorityWork = this.#publishMap({ sourceKey, fileIndex, durationSeconds, zones,
        ...(openingDemands.length ? { openingDemands } : {}),
        ...(purposes === undefined ? {} : { mapPurposes: purposes }) }, viewers);
    } else this.#observePurposes(key, sourceKey, fileIndex, viewers, map);
    return map;
  }

  /** Keep the individual maps already constructed before the merge. They are
   * diagnostic purposes only; neither the file's nor the output's map changes. */
  #purposes(sourceKey, fileIndex, viewers, map) {
    if (!this.#observeWait?.(sourceKey, "map-purpose-active")) return undefined;
    const purposes = [];
    for (const [index, viewer] of (viewers ?? []).entries()) {
      if (viewer.watched === false) continue;
      if (purposes.length >= 64) {
        this.#observeWait(sourceKey, "map-purpose-gap", { reason: "capacity" });
        break;
      }
      const demand = map.viewers[index];
      if (!demand || !viewer.outputKey || !viewer.outputId || !viewer.id) return undefined;
      const purpose = this.#observeWait(sourceKey, "map-purpose", { fileIndex, outputId: viewer.outputId,
        viewerFileIndex: viewer.viewerFileIndex, consumerId: viewer.id, seekId: viewer.seekId });
      if (!purpose) return undefined;
      purposes.push({ ...purpose, outputKey: viewer.outputKey, map: new PriorityMap([demand]) });
    }
    return purposes;
  }

  #purposeShape(purposes) {
    return purposes === undefined ? undefined : JSON.stringify(purposes.map(({ job, owner, map }) =>
      [job, owner, runsOf(map)]));
  }

  #observePurposes(key, sourceKey, fileIndex, viewers, map) {
    const last = this.#last.get(key);
    if (!last) return;
    const mapPurposes = this.#purposes(sourceKey, fileIndex, viewers, map);
    const shape = this.#purposeShape(mapPurposes);
    if (last.purposeShape === shape) return;
    last.purposeShape = shape;
    this.#publish({ sourceKey, fileIndex, observeOnly: true, mapPurposes, priorityWork: last.priorityWork });
  }

  /**
   * NOBODY WANTS ANYTHING OF THIS FILE ANY MORE — said, rather than left to be
   * inferred from silence.
   *
   * The map used to be deleted from this class's memory and published nowhere,
   * so what had been stated about that file on the swarm's behalf stood until
   * the torrent itself was removed. Read from the register, a film nobody had
   * watched for an hour was indistinguishable from one being watched now.
   *
   * @param {{ sourceKey: string, fileIndex: number, durationSeconds: number }} what
   * @returns {void}
   */
  #publishNothingFor({ sourceKey, fileIndex, durationSeconds }) {
    const mapPurposes = this.#observeWait?.(sourceKey, "map-purpose-active") ? [] : undefined;
    this.#publishMap({ sourceKey, fileIndex, durationSeconds, zones: [],
      ...(mapPurposes === undefined ? {} : { mapPurposes }) });
  }

  #publishMap(map, viewers = []) {
    let shared;
    if (this.#observeWait) for (const viewer of viewers.length ? viewers : [null]) {
      if (viewer?.watched === false) continue;
      const work = this.#observeWait(map.sourceKey, "work", { boundary: "W7", resource: "priority-map",
        fileIndex: map.fileIndex, viewerFileIndex: viewer?.viewerFileIndex, consumerId: viewer?.id, outputId: viewer?.outputId,
        seekId: viewer?.seekId, shared });
      if (work?.job) shared = work;
    }
    try {
      if (shared) map.priorityWork = { job: shared.job, owner: shared.owner };
      this.#publish(map);
      shared?.end();
      return map.priorityWork;
    } catch (error) {
      shared?.end("failed");
      throw error;
    }
  }

  /**
   * Build and publish the map for every file anybody is watching.
   *
   * One map per FILE, not per output: the picture, a quality step and a
   * soundtrack of one film are three outputs reading the same bytes, and the
   * swarm is asked for bytes. Viewers of all of them merge into one map.
   *
   * @param {object} params
   * @param {Iterable<object[]>} params.sessionGroups - The live sessions, in
   *   whatever grouping the caller holds them; they are regrouped by file here.
   * @param {number} [params.now]
   * @returns {void}
   */
  publishFor({ sessionGroups, now = Date.now() }) {
    /** @type {Map<string, { sourceKey: string, fileIndex: number, durationSeconds: number, allowanceSeconds: number, viewers: object[] }>} */
    const byFile = new Map();
    /** @type {Map<string, { durationSeconds: number, allowanceSeconds: number, viewers: object[] }>} */
    const byOutput = new Map();
    for (const sessions of sessionGroups) {
      for (const session of sessions) {
        const sourceKey = session.file?.sourceKey;
        const fileIndex = session.file?.fileIndex;
        if (typeof sourceKey !== "string" || !sourceKey || !Number.isSafeInteger(fileIndex) || fileIndex < 0) {
          throw new TypeError("A priority map requires its output file's source and file index.");
        }
        const durationSeconds = Number(session.file?.durationSeconds) || 0;
        // The first band is as wide as an interruption this file has actually
        // shown on this swarm, never a chosen number.
        const allowanceSeconds = this.#allowanceFor(session);
        // EVERY FILE THE OUTPUT READS, not only the one it is named after. A
        // soundtrack shipped beside the picture is an output of the picture's
        // film whose bytes live in another file; mapped under the picture's
        // file only, nobody asked the swarm for that file, its encoder waited
        // for pieces for ever and the viewer who chose the soundtrack stood
        // still (Home Assistant 2026-10-09, torrent-tv/meta#8).
        const read = session.spec?.sourceFileIndexes;
        const files = Array.isArray(read) && read.length ? read : [fileIndex];
        const helds = files.map((index) => {
          const fileKey = `${sourceKey}:${index}`;
          let held = byFile.get(fileKey);
          if (!held) {
            held = {
              sourceKey,
              fileIndex: index,
              durationSeconds,
              allowanceSeconds,
              viewers: [],
              demandKey: [],
              openingDemands: []
            };
            byFile.set(fileKey, held);
          }
          return held;
        });
        // Every output anybody holds a session for, whether or not a viewer is
        // consuming it — an output with nobody on it must get a map with
        // nothing in it, which is how the plan is told to stop its encoders.
        // Left out, it would keep the map it had when somebody was watching.
        const address = session.outputKey ?? "";
        let mine = byOutput.get(address);
        if (!mine) {
          // Counted over a file the output itself reads, which is always among
          // the files mapped above; the picture's file is not one for a
          // soundtrack read from a file of its own.
          mine = { durationSeconds, allowanceSeconds, viewers: [], fileKey: `${sourceKey}:${files[0]}` };
          byOutput.set(address, mine);
        }
        for (const viewer of this.#viewers.forOutput(session).values()) {
          if (!viewer.isPresent()) {
            continue;
          }
          const watched = this.#watchedBy(session, viewer);
          const count = countOf(session, viewer, now);
          if (count.waitedFor) {
            viewer.noteCountedFrom({ outputId: session.id, segment: count.segment,
              placeSegment: count.placeSegment, placeSeconds: count.placeSeconds });
          }
          const demand = [session.outputKey, viewer.id, viewer.audio?.trackIndex,
            viewer.audio?.transcode, viewer.activeVariantId, viewer.warmingVariantId,
            viewer.warmingAudioId, watched];
          const stated = {
            outputId: session.id, outputKey: session.outputKey, viewerFileIndex: fileIndex, id: viewer.id,
            watched, seekId: viewer.seek?.id ?? null, atSeconds: count.seconds,
            pauseSeconds: viewer.pausedAt == null ? 0 : Math.max(0, (now - viewer.pausedAt) / 1000),
            // Counted from a segment that is not made, what they need first is not ready.
            urgentReady: viewer.pausedAt != null && !count.waitedFor && this.#urgentReadyFor(session, viewer, allowanceSeconds, now),
            // WATCHING OR WAITING, not merely playing. Three states reach this
            // one question: a viewer whose picture is advancing, a viewer
            // blocked on material we owe them, and a viewer who stopped it
            // themselves. The first two want the film in front of them NOW and
            // share the upper band; only the third can wait. A page that is not
            // on screen has its timers throttled and asks for nothing, which is
            // indistinguishable from a full cushion, so it is not consuming
            // either — told apart on the page, folded into one question here.
            playing: viewer.pausedAt == null && (typeof viewer.wantsFilmNow === "function"
              ? viewer.wantsFilmNow()
              : viewer.playing === true || viewer.waiting === true)
          };
          const opening = watched && stated.playing ? this.#openingFor(session, viewer) : null;
          const firstSegmentIndex = opening ? count.segment : null;
          const observed = opening ? this.#openingObservationFor(opening) : null;
          if (opening) demand.push(opening.openingId, firstSegmentIndex);
          const openingDemand = opening ? {
            consumerId: viewer.id, seekId: opening.seekId, waitId: opening.waitId, actionId: opening.openingId,
            ...(observed ? { openingContext: observed.openingContext,
              openingIsCurrent: observed.isDemandCurrent ?? observed.isCurrent } : {}),
            outputKey: session.outputKey, from: Math.floor(stated.atSeconds), to: durationSeconds, firstSegmentIndex,
            isCurrent: () => viewer.pausedAt == null && viewer.wantsFilmNow() &&
              this.#viewers.forOutput(session).get(viewer.id) === viewer &&
              this.#watchedBy(session, viewer) && this.#openingFor(session, viewer) === opening,
            firstSegmentIsCurrent: () => firstSegmentIndex === countOf(session, viewer, Date.now()).segment
          } : null;
          for (const held of helds) {
            held.demandKey.push(demand);
            held.viewers.push(stated);
            if (openingDemand) held.openingDemands.push(openingDemand);
          }
          if (watched) {
            mine.viewers.push(stated);
          }
        }
      }
    }
    // WHAT THIS PASS SAW IS ALL THERE IS. Everything below is derived from the
    // live sessions, so a file or an output that is not among them is gone —
    // and these maps are the projection of that, never a memory of it. Left to
    // accumulate they were three maps that only grew, which is the shape of half
    // the memory faults recorded in this repository, and `forget` was written
    // for it and called from nowhere.
    for (const key of [...this.#maps.keys()]) {
      if (!byFile.has(key)) {
        const last = this.#last.get(key);
        this.#maps.delete(key);
        this.#last.delete(key);
        this.#builtFrom.delete(key);
        if (last) {
          this.#publishNothingFor(last);
        }
      }
    }
    for (const address of [...this.#byOutput.keys()]) {
      if (!byOutput.has(address)) {
        this.#byOutput.delete(address);
        this.#outputBuiltFrom.delete(address);
      }
    }
    for (const one of byFile.values()) {
      // A file of unknown length cannot be divided into zones at all. A file
      // whose viewers have all gone CAN be spoken for, and must be: `build`
      // with nobody watching produces a map with nothing in it, which is the
      // truth and is what withdraws what was stated for them. Skipped, as it
      // was, the last thing said about that file stood for as long as the
      // torrent did.
      if (one.durationSeconds > 0) {
        this.build(one);
      }
    }
    for (const [address, one] of byOutput) {
      // Competition is per file, even when two viewers use different outputs.
      one.viewerCount = new Set((byFile.get(one.fileKey)?.viewers ?? []).map((viewer, index) => viewer.id ?? index)).size;
      const inputs = mapInputsOf(one);
      if (this.#byOutput.has(address) && sameValues(this.#outputBuiltFrom.get(address), inputs)) continue;
      this.#outputBuiltFrom.set(address, inputs);
      this.#byOutput.set(address, this.#mapFrom(one));
    }
  }

  /**
   * Nobody is watching this file any more.
   *
   * @param {string} sourceKey
   * @param {number} fileIndex
   */
  /**
   * The map this class last built for one file.
   *
   * Read by whoever acts on it and cannot be handed it at the moment it is
   * made — the encoding decides per output, and one file has several. It is the
   * SAME map: built once here, from where the viewers are, and neither read
   * changes it.
   *
   * @param {string} sourceKey
   * @param {number} fileIndex
   * @returns {import("./PriorityMap.js").PriorityMap} A map of no length where
   *   none was built, which says the same as a map with nothing in it.
   */
  mapFor(sourceKey, fileIndex) {
    return this.#maps.get(`${sourceKey}:${fileIndex}`) ?? emptyMap(0);
  }

  /**
   * The map for ONE output, from the viewers consuming that output.
   *
   * What the encoding reads. A map of no length says nobody is on this output,
   * which is what makes an encoder on it unwanted — and it is a statement, not
   * an absence: the walk above writes one for every output a session exists
   * for, including the ones everybody has left.
   *
   * @param {string} address
   * @returns {import("./PriorityMap.js").PriorityMap}
   */
  mapForOutput(address) {
    return this.#byOutput.get(address) ?? emptyMap(0);
  }

}
