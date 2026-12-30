/**
 * @file What one viewer has chosen, and what is being prepared for them —
 * asked and told as plain values.
 *
 * WHY THIS FILE EXISTS. Encoding needs six things about a person: the mode
 * their size was picked in, what their link measured, which soundtrack they
 * chose, which step is on their screen, which step or soundtrack is being
 * prepared for a switch they have not made yet, and whether they are still
 * here. All six are facts of the VIEWER, and until now encoding read and wrote
 * them by holding the viewer itself: it was handed the registry, took the
 * object out of it and assigned to its fields.
 *
 * That is one fact with two writers, which this codebase has paid for before —
 * the position, written by a seek and by a segment request in turn, made the
 * priority map jump several times a second and cost 77 encoder starts against
 * one normal end (field 2026-09-13). Nothing here changes what is decided or
 * when; it changes who does the writing, so that the viewer layer remains the
 * only place a viewer's record is altered and encoding names people by id and
 * nothing else.
 *
 * Every function takes the registry and gives back a value or nothing. No
 * viewer crosses the boundary.
 */

/**
 * The viewer of this output, or null when nobody of that name watches it.
 *
 * Not exported on purpose: everything below answers in values, and this is the
 * one place the object itself is touched.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {object | null}
 */
function on(viewers, output, consumerId) {
  return consumerId ? viewers.getForOutput(output, consumerId) : null;
}

/**
 * Whether the viewer is in another file than the one this output is made of:
 * what was asked for in that file is not for them any more. A viewer who has
 * named no file is in no other one.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {boolean}
 */
export function isInAnotherFile(viewers, output, consumerId) {
  const source = viewers.get(consumerId)?.source;
  if (!Number.isInteger(source?.selectedFileIndex)) {
    return false;
  }
  return source.sourceKey !== output.file?.sourceKey || source.selectedFileIndex !== output.file?.fileIndex;
}

/**
 * The viewer of this name while the file they are in is the one this output is made of, or null. A file of a
 * soundtrack is asked for, and the load of a link weighed, also before they are on the output named.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {object | null}
 */
function inFileOf(viewers, output, consumerId) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  const source = viewer?.source;
  return source && source.sourceKey === output.file?.sourceKey && source.selectedFileIndex === output.file?.fileIndex
    ? viewer
    : null;
}

/**
 * Whether the size on this viewer's screen was picked by hand.
 *
 * "manual" for a page that has not said, which is what every page was before it
 * could say — see `Viewer.qualityMode`.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {"auto" | "manual"}
 */
export function qualityModeOf(viewers, output, consumerId) {
  return on(viewers, output, consumerId)?.qualityMode ?? "manual";
}

/**
 * What this viewer's link last measured, or null while nothing measurable has
 * crossed it.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {number | null}
 */
export function linkMbpsOf(viewers, output, consumerId) {
  return on(viewers, output, consumerId)?.netReport?.linkMbps ?? null;
}

/**
 * Which soundtrack this viewer is sent and whether it reaches them re-encoded,
 * or null while nothing is recorded.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {{ trackIndex: number, transcode: boolean } | null}
 */
export function audioChoiceOf(viewers, output, consumerId) {
  const viewer = on(viewers, output, consumerId) ?? inFileOf(viewers, output, consumerId);
  return viewer?.audio ? { ...viewer.audio } : null;
}

/**
 * The soundtrack this viewer's page states, for an output of the file they are
 * in, or null. The statement itself and not a copy: what is said about one
 * statement is said once.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {{ trackIndex: number, browserPlays: boolean } | null}
 */
export function soundtrackWishOf(viewers, output, consumerId) {
  return inFileOf(viewers, output, consumerId)?.soundtrackWish ?? null;
}

/**
 * Record what this viewer is sent, made from their page's statement. It puts
 * them on no output.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {{ trackIndex: number, transcode: boolean }} choice
 * @returns {void}
 */
export function noteSoundtrackSent(viewers, consumerId, choice) {
  const viewer = viewers.get(consumerId);
  if (viewer) viewer.audio = { trackIndex: choice.trackIndex, transcode: choice.transcode === true };
}

/**
 * This viewer has chosen a soundtrack: which one, and whether their browser
 * needs it re-encoded.
 *
 * BOTH FIELDS COME FROM THE CALLER. Taking only the track number and keeping
 * the mode this record held looks equivalent and is not: of a viewer for whom
 * nothing is recorded it holds none, while what they are actually being given
 * is the output's own decision about their browser. The rendition is keyed on
 * both, so the difference is a different soundtrack.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {{ trackIndex: number, transcode: boolean }} choice
 * @returns {void}
 */
export function chooseAudioTrack(viewers, output, consumerId, choice) {
  if (!choice) return;
  const viewer = viewers.join(output, consumerId);
  if (viewer) viewer.audio = { trackIndex: choice.trackIndex, transcode: choice.transcode === true };
}

/**
 * Place a viewer at the initial position named by an output opening.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {number} seconds
 * @param {number} [now]
 * @returns {boolean} Whether this call placed the viewer.
 */
export function placeInitially(viewers, output, consumerId, seconds, now = Date.now()) {
  const viewer = viewers.join(output, consumerId, now);
  return viewer?.placeInitially(seconds, now) ?? false;
}

/**
 * The step on this viewer's screen, as a session id, or null for the picture
 * itself.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {string | null}
 */
export function stepOnScreenOf(viewers, output, consumerId) {
  return on(viewers, output, consumerId)?.activeVariantId ?? null;
}

/**
 * The page has said which step it is playing.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {string} stepId
 * @returns {void}
 */
export function noteStepOnScreen(viewers, output, consumerId, stepId) {
  const viewer = viewers.join(output, consumerId);
  if (viewer) viewer.activeVariantId = stepId;
}

/**
 * The step being prepared for a switch this viewer has not made, or null.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {string | null}
 */
export function stepBeingWarmedOf(viewers, output, consumerId) {
  return on(viewers, output, consumerId)?.warmingVariantId ?? null;
}

/**
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {string | null} stepId
 * @returns {void}
 */
export function noteStepBeingWarmed(viewers, output, consumerId, stepId) {
  // Clearing does not make a watcher. Warming one FOR somebody is them
  // watching; saying nothing is being warmed for a person who watches nothing
  // would put them on this output for the sake of a null.
  const viewer = stepId ? viewers.join(output, consumerId) : on(viewers, output, consumerId);
  if (viewer) {
    // When the warming of THIS step began: kept across a repeat of the same
    // step, started afresh for another one, gone with it.
    viewer.warmingSince = stepId
      ? (viewer.warmingVariantId === stepId && Number.isFinite(viewer.warmingSince) ? viewer.warmingSince : Date.now())
      : null;
    viewer.warmingVariantId = stepId;
  }
}

/**
 * When the step being warmed for this viewer began to be warmed, or null.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {number | null}
 */
export function stepBeingWarmedSinceOf(viewers, output, consumerId) {
  const since = on(viewers, output, consumerId)?.warmingSince;
  return Number.isFinite(since) ? since : null;
}

/**
 * The soundtrack being prepared for the same reason, or null.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {string | null}
 */
export function audioBeingWarmedOf(viewers, output, consumerId) {
  return on(viewers, output, consumerId)?.warmingAudioId ?? null;
}

/**
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {string | null} renditionId
 * @returns {void}
 */
export function noteAudioBeingWarmed(viewers, output, consumerId, renditionId) {
  const viewer = renditionId ? viewers.join(output, consumerId) : on(viewers, output, consumerId);
  if (viewer) {
    viewer.warmingAudioId = renditionId;
  }
}

/**
 * A present viewer is watching this output. Asking for its init or a segment
 * adds the output to their viewing; a late request cannot establish presence.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {void}
 */
export function watches(viewers, output, consumerId) {
  viewers.join(output, consumerId);
}

/**
 * This viewer is watching this output, and is here on it.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {number} seconds
 * @returns {void}
 */
export function placeOn(viewers, output, consumerId, seconds) {
  viewers.join(output, consumerId)?.moveTo(seconds);
}

/**
 * Who is watching this output, by name.
 *
 * @param {object} viewers
 * @param {object} output
 * @returns {string[]}
 */
export function consumersOn(viewers, output) {
  return [...viewers.forOutput(output).keys()];
}

/**
 * Who is watching this output and is still here.
 *
 * @param {object} viewers
 * @param {object} output
 * @returns {string[]}
 */
export function presentOn(viewers, output) {
  const present = [];
  for (const [consumerId, viewer] of viewers.forOutput(output)) {
    if (viewer.isPresent()) {
      present.push(consumerId);
    }
  }
  return present;
}

/**
 * What the links of this output's viewers last measured, as readings.
 *
 * Copies rather than the reports themselves: a reading is a measurement, and
 * whoever is handed one must not be able to alter the record it came from.
 *
 * @param {object} viewers
 * @param {object} output
 * @returns {object[]}
 */
export function linkReportsOn(viewers, output) {
  const readings = [];
  for (const viewer of viewers.forOutput(output).values()) {
    if (viewer.netReport) {
      readings.push({ ...viewer.netReport });
    }
  }
  return readings;
}

/**
 * The height the budget last asked THIS viewer to move to, while it stands.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {{ height: number, at: number, reason: string, urgent: boolean } | null}
 */
export function standingAskOf(viewers, output, consumerId) {
  const ask = on(viewers, output, consumerId)?.qualityAsk ?? null;
  return ask ? { ...ask } : null;
}

/**
 * Ask this viewer's player to move to another height. Only a viewer in AUTO is
 * asked — a size picked by hand is moved by nothing, which is the rule the
 * viewer layer keeps.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {number} height
 * @param {string} reason
 * @param {number} now
 * @param {boolean} [urgent] - Their buffer would run dry before anything else
 *   could arrive, so their page switches without waiting for a cushion.
 * @returns {boolean} Whether the ask was taken.
 */
export function askQualityOf(viewers, output, consumerId, height, reason, now, urgent = false) {
  return on(viewers, output, consumerId)?.askQuality(height, reason, now, urgent) ?? false;
}

/**
 * The picture as this viewer sees it, in physical pixels, or null until their
 * page has said (roadmap item 98).
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {{ width: number, height: number } | null}
 */
export function visiblePictureOf(viewers, output, consumerId) {
  const size = on(viewers, output, consumerId)?.visiblePicture ?? null;
  return size ? { ...size } : null;
}

/**
 * Which way this viewer's buffer is going, and how much film it holds, as their
 * page last said (`viewer/buffer-trend.js`).
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @param {number} spanSec - The segment duration of the output they watch.
 * @returns {{ bufferedSec: number, slope: number | null, reportGapSec: number } | null}
 *   Null for nobody of that name; `slope` null while their reports do not yet
 *   span one segment.
 */
export function bufferOf(viewers, output, consumerId, spanSec) {
  const viewer = on(viewers, output, consumerId);
  if (!viewer) {
    return null;
  }
  const trend = viewer.bufferTrend(spanSec);
  const held = Number.isFinite(viewer.bufferedSeconds) ? Math.max(0, viewer.bufferedSeconds) : 0;
  return { bufferedSec: held, slope: trend?.slope ?? null, reportGapSec: trend?.reportGapSec ?? 0,
    positionSec: viewer.positionSeconds() ?? null };
}

/**
 * Nothing is being asked of this viewer any more.
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {void}
 */
export function dropAskOf(viewers, output, consumerId) {
  on(viewers, output, consumerId)?.dropQualityAsk();
}

/**
 * Which output answered this address for this viewer, or an empty string.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {string} pictureKey
 * @param {number} askedHeight
 * @param {number} segmentIndex - −1 for the init.
 * @returns {string}
 */
export function givenOutputOf(viewers, consumerId, pictureKey, askedHeight, segmentIndex) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer ? viewer.assignments.givenFor(pictureKey, askedHeight, segmentIndex) : "";
}

/**
 * What answered this address under another picture, if anything did: the record
 * that must not answer it.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {string} pictureKey
 * @param {number} askedHeight
 * @param {number} segmentIndex
 * @returns {{ pictureKey: string, outputKey: string } | null}
 */
function givenUnderOtherPictureOf(viewers, consumerId, pictureKey, askedHeight, segmentIndex) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer ? viewer.assignments.givenUnderOtherPicture(pictureKey, askedHeight, segmentIndex) : null;
}

/**
 * Record what answered, so a repeat of the same request is answered by the same
 * output.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {string} pictureKey
 * @param {number} askedHeight
 * @param {number} segmentIndex - −1 for the init.
 * @param {string} outputKey
 * @param {string} [requestId] - Absent or empty for a request that came without
 *   one.
 * @returns {void}
 */
export function noteGivenOutput(viewers, consumerId, pictureKey, askedHeight, segmentIndex, outputKey, requestId) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  viewer?.assignments.give(pictureKey, askedHeight, segmentIndex, outputKey, requestId);
}

/**
 * The output being prepared for this viewer now answers an address the one on
 * their screen was answering. The requests that wait for it stay the same.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {string} pictureKey
 * @param {number} askedHeight
 * @param {number} segmentIndex
 * @param {string} fromKey
 * @param {string} toKey
 * @returns {void}
 */
function moveGivenOutput(viewers, consumerId, pictureKey, askedHeight, segmentIndex, fromKey, toKey) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  viewer?.assignments.moveGiven(pictureKey, askedHeight, segmentIndex, fromKey, toKey);
}

/**
 * A response from this output to this viewer has begun. Until the function
 * returned is called, the output is held whatever seek comes meanwhile.
 *
 * The function may be called any number of times: a response ends with
 * `finish` and then `close`, or with `error` and then `close`, and each of them
 * says so.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {string} outputKey
 * @returns {() => void} Releases the hold.
 */
export function holdForResponse(viewers, consumerId, outputKey) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  if (!viewer || !outputKey) {
    return () => {};
  }
  const assignments = viewer.assignments;
  const token = assignments.accept(outputKey);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    assignments.release(token);
  };
}

/**
 * The output chosen for this viewer at this height, by key, or an empty
 * string.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {number} askedHeight
 * @returns {string}
 */
export function chosenOutputOf(viewers, consumerId, askedHeight) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer ? viewer.assignments.chosenFor(askedHeight) : "";
}

/**
 * The suitability rule has chosen an output for this viewer at this height.
 * Only ever called with an output that suits them: an answer of "nothing
 * suits" is not a choice and is never recorded as one.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {number} askedHeight
 * @param {string} outputKey
 * @returns {void}
 */
export function chooseOutput(viewers, consumerId, askedHeight, outputKey) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  viewer?.assignments.choose(askedHeight, outputKey);
}

/**
 * The asked heights under which this viewer's choice is this output.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {string} outputKey
 * @returns {number[]}
 */
export function heightsChosenAs(viewers, consumerId, outputKey) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer && outputKey ? viewer.assignments.heightsChosenAs(outputKey) : [];
}

/**
 * The highest segment given to this viewer at this height since their last
 * adopted seek, or −1 when none was.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {number} askedHeight
 * @returns {number}
 */
export function highestGivenSegmentOf(viewers, consumerId, pictureKey, askedHeight) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer ? viewer.assignments.highestGiven(pictureKey, askedHeight) : -1;
}

/**
 * The move to another output of the same height being prepared for this
 * viewer, as a copy, or null.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @returns {{ askedHeights: number[], outputId: string, outputKey: string, direction: "down" | "up", reason: string, since: number } | null}
 */
export function sameHeightSwitchOf(viewers, consumerId) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer?.sameHeightSwitch ? { ...viewer.sameHeightSwitch } : null;
}

/**
 * Record, or with null clear, the move being prepared for this viewer.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {{ askedHeights: number[], outputId: string, outputKey: string, direction: "down" | "up", reason: string, since: number } | null} value
 * @returns {void}
 */
export function noteSameHeightSwitch(viewers, consumerId, value) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  if (viewer) {
    viewer.sameHeightSwitch = value ? { ...value } : null;
  }
}

/**
 * Who, among the viewers placed on this output, is having it prepared as the
 * output their next segments come from.
 *
 * Asked of the output's own viewers: a viewer a move is prepared for is placed
 * on the output being prepared, so nobody else can be.
 *
 * @param {object} viewers
 * @param {object} output
 * @returns {string[]}
 */
export function switchingOnto(viewers, output) {
  const found = [];
  for (const [consumerId, viewer] of viewers.forOutput(output)) {
    if (viewer.isPresent() && viewer.sameHeightSwitch?.outputKey === output.outputKey) {
      found.push(consumerId);
    }
  }
  return found;
}

/**
 * The present viewers on this output for whom a move onto ANOTHER output is
 * being prepared: the ones a segment closed here may let go.
 *
 * @param {object} viewers
 * @param {object} output
 * @returns {string[]}
 */
export function switchingFrom(viewers, output) {
  const found = [];
  for (const [consumerId, viewer] of viewers.forOutput(output)) {
    const move = viewer.sameHeightSwitch;
    if (viewer.isPresent() && move && move.outputKey !== output.outputKey) {
      found.push(consumerId);
    }
  }
  return found;
}

/**
 * Every output a present viewer is being prepared onto, as ids.
 *
 * @param {object} viewers
 * @returns {Set<string>}
 */
export function outputsBeingPrepared(viewers) {
  return viewers.outputsBeingPrepared();
}

/**
 * What this viewer's own link last reported, as a copy, or null.
 *
 * ONE viewer's reading, never a worst over several: a thin link decides for
 * the person on it and for nobody else (roadmap item 97, step 11).
 *
 * @param {object} viewers
 * @param {object} output
 * @param {string} consumerId
 * @returns {{ linkMbps: number, bufferedAheadSec: number } | null}
 */
export function linkReportOf(viewers, output, consumerId) {
  const report = on(viewers, output, consumerId)?.netReport ?? null;
  return report && Number.isFinite(report.linkMbps) ? { ...report } : null;
}

/**
 * Record on what this viewer's output was judged — verdict, figures, and which
 * output — for their progress report. Called only for an output that suits
 * them; "nothing suits" is answered to the request and never recorded here.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @param {object | null} verdict
 * @returns {void}
 */
export function noteServingVerdict(viewers, consumerId, verdict) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  if (viewer) {
    viewer.servingVerdict = verdict ? { ...verdict } : null;
  }
}

/**
 * On what this viewer's output was judged, as a copy, or null.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @returns {object | null}
 */
export function servingVerdictOf(viewers, consumerId) {
  const viewer = consumerId ? viewers.get(consumerId) : null;
  return viewer?.servingVerdict ? { ...viewer.servingVerdict } : null;
}

/**
 * How much film this viewer's page last said it held, in seconds; zero for
 * nobody of that name.
 *
 * @param {object} viewers
 * @param {string} consumerId
 * @returns {number}
 */
export function bufferedSecondsOf(viewers, consumerId) {
  const held = consumerId ? viewers.get(consumerId)?.bufferedSeconds : null;
  return Number.isFinite(held) ? Math.max(0, held) : 0;
}

/**
 * The viewer relations of the Renditions host: every port of it that is the
 * viewers' records asked and told by name.
 *
 * WHAT ENCODING IS TOLD ABOUT A PERSON, and what it may tell the viewer layer
 * about them: values and names, never the viewer itself. Steps and soundtracks
 * are chosen, warmed and left per person, so this is the widest of the sets
 * encoding reads — and every one of them is a call on the owner, which is what
 * keeps one writer per fact. Production spreads this into the host it builds
 * (`server/wire-outputs.js`), and a check takes the same function
 * (`test/no-torrent/helpers/renditions.js`), so the two cannot drift.
 *
 * @param {object} viewers - The `Viewers` registry the relations answer over.
 * @param {object} [params]
 * @param {(requestId: string) => boolean} [params.isRequestOpen] - Whether a request of the data channel still waits
 *   for its answer. Without it every request is open.
 * @returns {Record<string, Function>}
 */
export function viewerRelationsFor(viewers, { isRequestOpen = () => true } = {}) {
  return {
    viewerCountOn: (output) => viewers.forOutput(output).size,
    // Whether anything still stands on it — somebody watching, or an
    // assignment not yet released. See `Viewers.stillNeeded`.
    outputStillNeeded: (output) => viewers.stillNeeded(output),
    consumersOn: (output) => consumersOn(viewers, output),
    presentOn: (output) => presentOn(viewers, output),
    isInAnotherFile: (output, consumerId) => isInAnotherFile(viewers, output, consumerId),
    qualityModeOf: (output, consumerId) => qualityModeOf(viewers, output, consumerId),
    linkMbpsOf: (output, consumerId) => linkMbpsOf(viewers, output, consumerId),
    audioChoiceOf: (output, consumerId) => audioChoiceOf(viewers, output, consumerId),
    chooseAudioTrack: (output, consumerId, choice) => chooseAudioTrack(viewers, output, consumerId, choice),
    soundtrackWishOf: (output, consumerId) => soundtrackWishOf(viewers, output, consumerId),
    noteSoundtrackSent: (consumerId, choice) => noteSoundtrackSent(viewers, consumerId, choice),
    stepOnScreenOf: (output, consumerId) => stepOnScreenOf(viewers, output, consumerId),
    noteStepOnScreen: (output, consumerId, stepId) => noteStepOnScreen(viewers, output, consumerId, stepId),
    stepBeingWarmedOf: (output, consumerId) => stepBeingWarmedOf(viewers, output, consumerId),
    stepBeingWarmedSinceOf: (output, consumerId) => stepBeingWarmedSinceOf(viewers, output, consumerId),
    noteStepBeingWarmed: (output, consumerId, stepId) => noteStepBeingWarmed(viewers, output, consumerId, stepId),
    audioBeingWarmedOf: (output, consumerId) => audioBeingWarmedOf(viewers, output, consumerId),
    noteAudioBeingWarmed: (output, consumerId, renditionId) =>
      noteAudioBeingWarmed(viewers, output, consumerId, renditionId),
    watches: (output, consumerId) => watches(viewers, output, consumerId),
    placeOn: (output, consumerId, seconds) => placeOn(viewers, output, consumerId, seconds),
    // A viewer's own assignments: which output answered a height and segment,
    // so a repeat is answered the same way.
    givenOutputOf: (consumerId, pictureKey, askedHeight, segmentIndex) =>
      givenOutputOf(viewers, consumerId, pictureKey, askedHeight, segmentIndex),
    givenUnderOtherPictureOf: (consumerId, pictureKey, askedHeight, segmentIndex) =>
      givenUnderOtherPictureOf(viewers, consumerId, pictureKey, askedHeight, segmentIndex),
    // A request cancelled while its output was being resolved records nothing:
    // its cancellation has passed and would never take the entry away.
    noteGivenOutput: (consumerId, pictureKey, askedHeight, segmentIndex, outputKey, requestId) => {
      if (requestId && !isRequestOpen(requestId)) return;
      noteGivenOutput(viewers, consumerId, pictureKey, askedHeight, segmentIndex, outputKey, requestId);
    },
    moveGivenOutput: (consumerId, pictureKey, askedHeight, segmentIndex, fromKey, toKey) =>
      moveGivenOutput(viewers, consumerId, pictureKey, askedHeight, segmentIndex, fromKey, toKey),
    // The output this viewer was chosen at a height, and the rule's choice of
    // it — the viewer's own record, never one per file.
    chosenOutputOf: (consumerId, askedHeight) => chosenOutputOf(viewers, consumerId, askedHeight),
    chooseOutput: (consumerId, askedHeight, outputKey) => chooseOutput(viewers, consumerId, askedHeight, outputKey),
    noteServingVerdict: (consumerId, verdict) => noteServingVerdict(viewers, consumerId, verdict),
    heightsChosenAs: (consumerId, outputKey) => heightsChosenAs(viewers, consumerId, outputKey),
    highestGivenSegmentOf: (consumerId, pictureKey, askedHeight) =>
      highestGivenSegmentOf(viewers, consumerId, pictureKey, askedHeight),
    // A move between two limits of the height on a viewer's screen: the segment
    // they were last given, the move being prepared, and the outputs it is
    // between.
    sameHeightSwitchOf: (consumerId) => sameHeightSwitchOf(viewers, consumerId),
    noteSameHeightSwitch: (consumerId, value) => noteSameHeightSwitch(viewers, consumerId, value),
    switchingOnto: (output) => switchingOnto(viewers, output),
    switchingFrom: (output) => switchingFrom(viewers, output),
    // What a viewer holds.
    bufferedSecondsOf: (consumerId) => bufferedSecondsOf(viewers, consumerId)
  };
}
