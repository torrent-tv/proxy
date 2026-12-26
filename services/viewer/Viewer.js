/**
 * @file One person watching, and everything that is true of them alone.
 *
 * A viewer is not a property of the material. What they are listening to, which
 * quality step they have on screen, what is being prepared for them, where they
 * are and what their link can carry — none of it changes a byte of what any
 * encoder produces, and none of it belongs to a session, which is a description
 * of an OUTPUT.
 *
 * It was six parallel maps hung on the session, each keyed by consumer id:
 * `audioChoiceByConsumer`, `activeVariantByConsumer`,
 * `warmingVariantByConsumer`, `warmingAudioByConsumer`, `consumerHeads`,
 * `netReports`. Six places to remember to update and six to remember to forget,
 * and the forgetting was already wrong — releasing a consumer emptied none of
 * them, so a viewer who had left went on counting as wanting their soundtrack
 * until their head expired, and their entries stayed for the life of the
 * session.
 *
 * One object, one map, one thing to remove.
 *
 * **TWO INDEPENDENT FACTS, NOT ONE.** A viewer is somewhere, and a viewer is
 * either still here or gone. Until 2026-09-05 both were answered by one field —
 * the position, which is written only when a segment is requested — so a viewer
 * who had just arrived counted as absent, and an output all of whose viewers
 * count as absent has every encoder on it stopped. That is exactly what
 * happened on 2026-09-05: a soundtrack's encoder was stopped 1.25 s after it
 * started, having produced nothing, its `init.mp4` was therefore never made,
 * and the picture could not be played without it. The browser could not rescue
 * itself either, because the only thing that would have marked the viewer
 * present was a request for a segment — which needs the `init.mp4` that the
 * stopped encoder was going to make.
 *
 * So: **position is known from the moment a viewer arrives** — it is in the
 * request that created the output, as a time on the source, and it is either
 * zero or what the address bar carried. And **presence is a fact of the
 * connection**, not of the last file asked for.
 *
 * **Nothing here knows about ffmpeg, the disk or the torrent.** A viewer states
 * what they want and where they are; what to make of that is the orchestrator's
 * question, and it reads a union of viewers rather than any one of them.
 */

import { Assignments } from "./Assignments.js";
import { bufferTrend, trendRunStart } from "./buffer-trend.js";
import { LinkTransfers } from "./link-transfers.js";
import { requestDemandSnapshot } from "./request-demand.js";

const APPEND_TRACKS = ["video", "audio"];
const APPEND_KINDS = ["init", "media"];
const FRAGMENT_EVENT_AGES = ["loadStart", "loadFirstByte", "loadEnd", "parseStart", "parseEnd",
  "bufferingStart", "bufferingEnd"];

function fragmentEventAges(value) {
  return Object.fromEntries(FRAGMENT_EVENT_AGES.map(name => [name,
    Number.isFinite(value?.[name]) && value[name] >= 0 ? value[name] : null]));
}

function browserCaptureOf(report, sessionId) {
  const clockEpoch = report.captureClockEpoch;
  const startedAt = report.captureStartedAtBrowser;
  const completedAt = report.captureCompletedAtBrowser;
  const valid = typeof report.captureEpoch === "string" && report.captureEpoch.length > 0 &&
    Number.isFinite(report.captureEpochStartedAtBrowser) && Number.isFinite(report.captureRevision) &&
    Number.isSafeInteger(report.captureRevision) && report.captureRevision > 0 &&
    Number.isFinite(clockEpoch) && Number.isFinite(startedAt) && Number.isFinite(completedAt) &&
    report.captureEpochStartedAtBrowser >= clockEpoch && startedAt >= report.captureEpochStartedAtBrowser &&
    completedAt >= startedAt &&
    Number.isSafeInteger(report.generation) && report.generation >= 0;
  return {
    owner: "browser",
    clock: "performance",
    clockEpoch: Number.isFinite(clockEpoch) ? clockEpoch : null,
    startedAt: Number.isFinite(startedAt) ? startedAt : null,
    completedAt: Number.isFinite(completedAt) ? completedAt : null,
    actionId: typeof sessionId === "string" && sessionId.length > 0 ? sessionId : null,
    generation: Number.isSafeInteger(report.generation) ? report.generation : null,
    revision: Number.isSafeInteger(report.captureRevision) ? report.captureRevision : null,
    epoch: typeof report.captureEpoch === "string" ? report.captureEpoch : null,
    epochStartedAt: Number.isFinite(report.captureEpochStartedAtBrowser)
      ? report.captureEpochStartedAtBrowser : null,
    validity: valid ? "valid" : "unknown",
    unknownReason: valid ? null : "missing-or-invalid-browser-capture"
  };
}

/**
 * Say each request of the page's report once when it first appears and once
 * when it ends, so a field reading joins the page's release of a request to the
 * proxy's own lines for the same path (torrent-tv/meta#259). The ids are
 * validated printable text ({@link requestDemandSnapshot}). The first used report
 * of an epoch says its `closed` records too: the requests that opened and ended
 * before it (the session create, the playlists, the first link probes) are in no
 * other line.
 *
 * @param {import("../../utils/logger.js").ProxyLogger | undefined} logger
 * @param {string} sessionId
 * @param {string} consumerId
 * @param {{ epoch: string, open: Set<string>, closed: Set<string> } | null} before - The ids the
 *   last used report said, with its epoch; null when there is none.
 * @param {{ epoch: string, open: object[], closed: object[] }} current
 * @returns {{ epoch: string, open: Set<string>, closed: Set<string> }} What is said now: the next report's `before`.
 */
function sayRequestDemandEdges(logger, sessionId, consumerId, before, current) {
  const earlier = before?.epoch === current.epoch ? before : null;
  const wasOpen = earlier?.open ?? new Set();
  const wasClosed = earlier?.closed ?? new Set();
  const prefix = `request demand ${sessionId} consumer=${consumerId}:`;
  for (const { id, releasedAgeMs } of current.open) {
    if (!wasOpen.has(id) && !wasClosed.has(id)) logger?.info(`${prefix} opened ${id} releasedAgeMs=${releasedAgeMs}`);
  }
  for (const { id, outcome, receivedBytes, closedAgeMs } of current.closed) {
    if (!wasClosed.has(id)) logger?.info(`${prefix} closed ${id} outcome=${outcome} bytes=${receivedBytes} closedAgeMs=${closedAgeMs}`);
  }
  return { epoch: current.epoch, open: new Set(current.open.map(({ id }) => id)),
    closed: new Set(current.closed.map(({ id }) => id)) };
}

function appendServiceSnapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const snapshot = {};
  for (const track of APPEND_TRACKS) {
    if (!value[track] || typeof value[track] !== "object" || Array.isArray(value[track])) return null;
    snapshot[track] = {};
    for (const kind of APPEND_KINDS) {
      const item = value[track][kind];
      if (!item || !Number.isSafeInteger(item.bytes) || item.bytes < 0 || !Number.isSafeInteger(item.operations) ||
          item.operations < 0 || !Number.isFinite(item.elapsedMs) || item.elapsedMs < 0 ||
          (item.operations === 0 && (item.bytes > 0 || item.elapsedMs > 0)) ||
          (item.operations > 0 && (item.bytes === 0 || item.elapsedMs === 0)) || !Array.isArray(item.samples) ||
          !item.samples.every(sample => Number.isSafeInteger(sample?.bytes) && sample.bytes > 0 &&
            Number.isFinite(sample.elapsedMs) && sample.elapsedMs > 0 &&
            Number.isFinite(sample.ageMs) && sample.ageMs >= 0 &&
            (sample.fragmentId === null || typeof sample.fragmentId === "string" && sample.fragmentId.length <= 128) &&
            (sample.fragmentSequence === undefined || sample.fragmentSequence === null ||
              Number.isSafeInteger(sample.fragmentSequence) && sample.fragmentSequence >= 0) &&
            (sample.partIndex === undefined || sample.partIndex === null ||
              Number.isSafeInteger(sample.partIndex) && sample.partIndex >= 0) &&
            (sample.fragmentStartSeconds === null || Number.isFinite(sample.fragmentStartSeconds)) &&
            // The append's own execution, without its queue or block wait; a page
            // that does not measure it sends none (torrent-tv/meta#260).
            (sample.executeMs === undefined || sample.executeMs === null ||
              Number.isFinite(sample.executeMs) && sample.executeMs >= 0))) return null;
      snapshot[track][kind] = { bytes: item.bytes, elapsedMs: item.elapsedMs, operations: item.operations,
        samples: item.samples.map(({ bytes, elapsedMs, ageMs, fragmentId, fragmentSequence, partIndex,
          fragmentStartSeconds, executeMs }) => ({ bytes, elapsedMs, ageMs, fragmentId,
          fragmentSequence: fragmentSequence ?? null, partIndex: partIndex ?? null, fragmentStartSeconds,
          executeMs: executeMs ?? null })) };
    }
  }
  return snapshot;
}

function fragmentServiceSnapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const snapshot = {};
  for (const track of APPEND_TRACKS) {
    if (!value[track] || typeof value[track] !== "object" || Array.isArray(value[track])) return null;
    snapshot[track] = {};
    for (const kind of APPEND_KINDS) {
      const item = value[track][kind];
      if (!item || typeof item !== "object" || Array.isArray(item) || !Number.isSafeInteger(item.bytes) || item.bytes < 0 ||
          !Number.isFinite(item.elapsedMs) || item.elapsedMs < 0 || !Number.isSafeInteger(item.operations) ||
          item.operations < 0 || (item.operations === 0 && (item.bytes > 0 || item.elapsedMs > 0)) ||
          (item.operations > 0 && (item.bytes === 0 || item.elapsedMs === 0)) || !Array.isArray(item.samples) ||
          !item.samples.every(sample => Number.isSafeInteger(sample?.bytes) && sample.bytes > 0 &&
            Number.isFinite(sample.elapsedMs) && sample.elapsedMs > 0 &&
            Number.isFinite(sample.ageMs) && sample.ageMs >= 0 &&
            (sample.parseElapsedMs === undefined || sample.parseElapsedMs === null ||
              Number.isFinite(sample.parseElapsedMs) && sample.parseElapsedMs >= 0) &&
            (sample.bufferingElapsedMs === undefined || sample.bufferingElapsedMs === null ||
              Number.isFinite(sample.bufferingElapsedMs) && sample.bufferingElapsedMs >= 0) &&
            (sample.bufferingAgeMs === undefined || sample.bufferingAgeMs === null ||
              Number.isFinite(sample.bufferingAgeMs) && sample.bufferingAgeMs >= 0) &&
            (sample.eventAgesMs === undefined || sample.eventAgesMs && typeof sample.eventAgesMs === "object" &&
              !Array.isArray(sample.eventAgesMs) && Object.values(sample.eventAgesMs).every(age =>
                age === null || Number.isFinite(age) && age >= 0)) &&
            (sample.fragmentId === null || typeof sample.fragmentId === "string" && sample.fragmentId.length <= 128) &&
            (sample.fragmentSequence === undefined || sample.fragmentSequence === null ||
              Number.isSafeInteger(sample.fragmentSequence) && sample.fragmentSequence >= 0) &&
            (sample.partIndex === undefined || sample.partIndex === null ||
              Number.isSafeInteger(sample.partIndex) && sample.partIndex >= 0) &&
            (sample.fragmentStartSeconds === null || Number.isFinite(sample.fragmentStartSeconds)))) {
        return null;
      }
      snapshot[track][kind] = { bytes: item.bytes, elapsedMs: item.elapsedMs, operations: item.operations,
        samples: item.samples.map(({ bytes, elapsedMs, ageMs, fragmentId, fragmentSequence, partIndex, fragmentStartSeconds,
          parseElapsedMs, bufferingElapsedMs, bufferingAgeMs, eventAgesMs }) =>
          ({ bytes, elapsedMs, ageMs, fragmentId, fragmentSequence: fragmentSequence ?? null,
            partIndex: partIndex ?? null, fragmentStartSeconds,
            parseElapsedMs: parseElapsedMs ?? null, bufferingElapsedMs: bufferingElapsedMs ?? null,
            bufferingAgeMs: bufferingAgeMs ?? null, eventAgesMs: fragmentEventAges(eventAgesMs) })) };
    }
  }
  return snapshot;
}

function appendServiceIsMonotonic(next, previous) {
  return APPEND_TRACKS.every(track => APPEND_KINDS.every(kind =>
    next[track][kind].bytes >= previous[track][kind].bytes &&
    next[track][kind].elapsedMs >= previous[track][kind].elapsedMs &&
    next[track][kind].operations >= previous[track][kind].operations));
}

function fragmentServiceIsMonotonic(next, previous) {
  return APPEND_TRACKS.every(track => APPEND_KINDS.every(kind =>
    next[track][kind].bytes >= previous[track][kind].bytes &&
    next[track][kind].elapsedMs >= previous[track][kind].elapsedMs &&
    next[track][kind].operations >= previous[track][kind].operations));
}

/**
 * How long a generation this viewer has left behind goes on accepting NEW
 * requests.
 *
 * A CHOSEN NUMBER, and it is named here rather than buried so that it reads as
 * one. It cannot be derived today: it should come from the player's own retry
 * policy, and this product overrides that policy on its own page while the
 * native path in Safari has none at all that can be read. Until the retries a
 * real player actually makes are measured, the value is given and the checks
 * are written against what is given.
 *
 * What it protects: a request made just before a seek, still in flight when the
 * seek lands, is answered by the output it was made against instead of being
 * decided again against a position the viewer has already left.
 */
export const ACCEPT_WINDOW_MS = 30_000;

export class Viewer {
  /** Where the viewer writes what it sees of the page's requests; passed in, as this layer imports nothing above itself. */
  #logger;

  /**
   * The ids the last used report's request demand said and its epoch, apart from the stored report: clearing
   * that report (a report with none, or a dropped one) does not make the next one say its records again.
   */
  #demandSaid = null;

  /** The media transfers on their link, kept from every report (torrent-tv/meta#263). */
  #linkTransfers = new LinkTransfers();

  /** Why the last report's request demand was not used (`invalid`, `epoch-mismatch`), or null; for the edge line. */
  #droppedReason = null;

  /** Told when a report takes this viewer out of the waiting phase; passed in, as this layer imports nothing above itself. */
  #onLeftWaiting;

  /** The size in bytes of the latest progress answer the proxy wrote to this viewer; null before the first. */
  #progressAnswerBytes = null;

  /**
   * The last superseded progress refusal said of this viewer, as `<output id>/<stated>/<held>`; null before one. Kept on
   * the record so it goes with the viewer (torrent-tv/meta#247, AC-30).
   */
  #refusalSaid = null;

  /**
   * The segments this viewer's player waits for: each request held for them, the request object itself being the
   * name. Kept from the start of the hold to the end of the request, and dropped by a seek, after which the request is
   * judged again and kept again if it still stands (torrent-tv/meta#261).
   * @type {Map<object, { outputId: string, segment: number, generation: number }>}
   */
  #waits = new Map();

  /** The held requests this viewer has been counted from, so each is said once. @type {WeakSet<object>} */
  #countedFrom = new WeakSet();

  /**
   * @param {string} id - The consumer id the browser sends with every request
   *   that means "this viewer".
   * @param {number} [now] - When they arrived. Presence starts here, so a
   *   viewer counts as watching from the instant they are known.
   * @param {object} [params]
   * @param {import("../../utils/logger.js").ProxyLogger} [params.logger] - Takes one log line. Without it nothing is written.
   * @param {(viewer: Viewer) => void} [params.onLeftWaiting] - Called once when a report takes the viewer out of
   *   the phase in which the start forecast is needed: it plays, or has paused.
   */
  constructor(id, now = Date.now(), { logger, onLeftWaiting } = {}) {
    this.#logger = logger;
    this.#onLeftWaiting = typeof onLeftWaiting === "function" ? onLeftWaiting : () => {};
    this.id = String(id ?? "");
    /**
     * Which soundtrack this viewer is listening to and whether their browser
     * needs it re-encoded. Theirs alone: two viewers of one picture may have
     * chosen different languages, and one browser may decode a track another
     * cannot.
     * @type {{ trackIndex: number, transcode: boolean }}
     */
    this.audio = { trackIndex: 0, transcode: false };
    /** The quality step on their screen. Null means the base session. @type {string | null} */
    this.activeVariantId = null;
    /** A step being prepared for a switch they have not made yet. @type {string | null} */
    this.warmingVariantId = null;
    /**
     * When the warming of that step began, so the time a move takes to be
     * ready can be kept (roadmap item 97, step 14). @type {number | null}
     */
    this.warmingSince = null;
    /** A soundtrack being prepared for the same reason. @type {string | null} */
    this.warmingAudioId = null;
    /**
     * An output of the height on their screen, at another bitrate limit, being
     * prepared so that their NEXT segments come from it (roadmap item 97, step
     * 12). Not `warmingVariantId`: that is a step their player will switch to,
     * and the page says when it has. Here the address does not change, the
     * player is never told, and the switch is made on this side once the
     * segment they will ask for next is closed on the new output.
     *
     * `askedHeights` are the heights their player asks for under which the
     * output on screen is chosen — a step is chosen under the height asked and
     * named after the height produced, so there can be more than one — and the
     * move replaces the choice under each; `direction` is why it was started.
     *
     * @type {{ askedHeights: number[], outputId: string, outputKey: string, direction: "down" | "up", reason: string, since: number } | null}
     */
    this.sameHeightSwitch = null;
    /**
     * Where their picture stood when they last said so, and when they said it.
     *
     * ONE FACT WITH ONE WRITER: the viewer. It is set when they arrive — from
     * the position their own create request named — and moved only by what they
     * state afterwards, a seek or a report carrying their playhead. Never null
     * for a viewer this process has met, because a viewer arrives by asking for
     * a position.
     *
     * A REQUEST FOR A SEGMENT IS NOT A POSITION and never writes here. It says
     * how far their buffer has reached, which is a different quantity and one
     * the plan takes no place from: a segment either exists and is served, or
     * does not and is waited for. The one held just before the place is kept
     * apart from it (`startsWaiting`), and changes nothing here.
     *
     * Two writers is what this replaced, and the cost is measured. Until
     * 2026-09-13 a seek wrote `seeked` while a request wrote `seconds`, and
     * `positionSeconds` preferred whichever was set — so the two took turns and
     * the priority map jumped back and forth by one or two segments several
     * times a second. Field that day, one output over one second:
     * `p100:#9..#10`, `p100:#18..#20`, `p100:#16..#18`, `p100:#18..#20`, with
     * the second viewer stopped dead at 1673.6 s throughout. The encoder
     * placement followed the map, as it must, and the machine spent six minutes
     * on 77 starts and 141 stops against one normal end.
     *
     * @type {{ seconds: number, at: number } | null}
     */
    this.position = null;
    /**
     * When this viewer was last known to be there.
     *
     * Every piece of evidence refreshes it: a request of any kind, a link
     * report, an echo of a delivery probe. It is NOT the position's timestamp —
     * a viewer with a full buffer legitimately asks for nothing for a minute
     * and is no less present for it.
     *
     * @type {number}
     */
    this.lastSeenAt = now;
    /**
     * Set when something has SAID this viewer is gone — the browser released
     * the session, or their connection closed. Silence never sets it: a
     * paused viewer, a viewer whose tab is hidden and whose timers the browser
     * has throttled, and a viewer holding two minutes of buffer are all silent
     * and all still watching.
     *
     * @type {boolean}
     */
    this.gone = false;
    /** What their link was last measured to carry. @type {object | null} */
    this.netReport = null;
    /**
     * "manual" while the size on their screen was picked by hand, "auto" while
     * it is the automatic choice, null until their page has said.
     *
     * @type {"auto" | "manual" | null}
     */
    this.qualityMode = null;
    /**
     * The height the quality budget last asked THIS viewer's player to move
     * to, while the request stands. Created only in AUTO (`askQuality`), read
     * back only by this viewer's own progress poll, and let go once they are
     * there, once it has run out, or once they are no longer in AUTO.
     *
     * `urgent` when their buffer would run dry before anything else could
     * arrive: their page then switches without waiting for a cushion.
     *
     * @type {{ height: number, at: number, reason: string, urgent: boolean } | null}
     */
    this.qualityAsk = null;
    /**
     * Every output this viewer is watching, by session id: the picture, the
     * quality step on their screen, the soundtrack they chose.
     *
     * THE ONLY STORED FORM of the relation "this person watches this output".
     * The question from the other end — who watches this output — is answered
     * by `Viewers.forOutput`, which derives it from these sets. It used to be a
     * second index kept beside this one, and two stored copies of one relation
     * are two answers that can disagree. The registry is small, so deriving is
     * cheaper than keeping the copies in step.
     *
     * This is what replaced a film object. There is no "film" anywhere in this
     * proxy — its parts are born at different times, die at different times and
     * are addressed separately — and the three link fields that stood in for one
     * could not say how many people were listening to a soundtrack.
     *
     * @type {Set<string>}
     */
    this.outputs = new Set();
    /** Source selection exists before any prepared output. */
    this.source = null;
    /**
     * Which output answers THIS viewer, and for how long that stands.
     *
     * Their own, which is the whole of roadmap item 97: the record it replaces
     * — one entry per file and height, read by everybody — meant a viewer on a
     * thin link decided for a viewer on a thick one. What it holds and why each
     * fact is there is in `Assignments.js`.
     *
     * @type {Assignments}
     */
    this.assignments = new Assignments({ acceptWindowMs: ACCEPT_WINDOW_MS });
    /**
     * On what the output this viewer was last given was judged: the verdict of
     * their own link against its whole load, and the figures. `estimated to
     * fit` is admitted and NOT confirmed — the figure is an average, not a
     * bound — and the page is told so rather than left to assume it.
     * @type {object | null}
     */
    this.servingVerdict = null;
    /**
     * The files this viewer has subtitles switched on for, as
     * `sourceKey:fileIndex`.
     *
     * A subscription is a fact about a PERSON, not about a channel. Held on the
     * channel — as it was until now — it dies with the channel, so a seamless
     * reconnect silently lost subtitles for the rest of the session, and a
     * transport that rotates its association on purpose would lose them every
     * time it rotated. Held here it survives both by construction: whatever
     * channel this viewer is reachable on next, they are still subscribed.
     *
     * @type {Set<string>}
     */
    this.wantsCuesFor = new Set();
    this.subtitle = null;
    // WHETHER THE PICTURE IS MOVING, and separately WHETHER THIS VIEWER IS
    // BLOCKED ON US. Two booleans, because there are three states and one
    // boolean cannot hold them:
    //
    //   playing        the picture advances, a second of film per second;
    //   waiting        it does not advance because we have not delivered;
    //   neither        the viewer stopped it themselves.
    //
    // Collapsed into one, the middle state read as the third: a viewer frozen
    // for want of a segment counted as somebody who had chosen to stop, so
    // nothing in front of them fell due and the work went to whoever was
    // playing. That is backwards — a viewer waiting on us is the most urgent
    // there is. The page tells the two apart exactly (its element says whether
    // the picture advances, and the component owns the viewer's own pause) and
    // states both.
    //
    // `playing` STARTS FALSE, and that is the whole of the fault of
    // 2026-09-14. It used to start true, and the position is carried forward by
    // the clock at that rate, so a viewer who had never said anything walked
    // 146 seconds into a film they had not begun: the tab was hidden, the page
    // deliberately held start-up until it was shown, and this end assumed the
    // film was running the entire time. A statement about somebody else's
    // machine is theirs to make. Until they make it the rate is zero.
    //
    // `waiting` STARTS TRUE, which is what a viewer arriving is: they have
    // asked for a film and hold none of it. So their work is made first from
    // the instant they arrive, without the position ever being invented.
    this.playing = false;
    this.waiting = true;
    // The viewing the report that last stated `playing` and `waiting` was made in. A viewer that has stated them
    // in no viewing, or only in an earlier one, is taken as waiting (`forecastNeeded`).
    this.phaseGeneration = null;
    /** When explicit paused state began; waiting for media is not a pause. */
    this.pausedAt = null;
    // Whether the page carrying this viewer is ON SCREEN, and whether the
    // picture has been pulled out of it.
    //
    // Two facts, not one, and the second is why the first is not enough: a
    // hidden tab has its timers throttled by the browser — 800 ms of event-loop
    // lag measured in the field — so it asks for nothing and looks exactly like
    // a viewer holding a full cushion. Delivery stood still for the last six
    // minutes of the session of 2026-09-08 and nothing anywhere said the tab had
    // gone away. But a picture in picture-in-picture is watched WHILE the tab is
    // hidden, so hiding alone cannot mean "not watching".
    //
    // A page that says nothing is on screen, which is what every page meant
    // before it could say otherwise.
    this.onScreen = true;
    this.inPictureInPicture = false;
    // Seconds of film held ahead of the picture, as the page last said. It is
    // measured at the moment the position beside it was, which is what makes it
    // the bound on carrying that position forward — see `positionSeconds`.
    this.bufferedSeconds = null;
    /**
     * What the page said it held, and when, since this viewer last moved to
     * another place in the film — what the buffer's trend is read from
     * (`buffer-trend.js`). A seek empties the buffer, so what came before it
     * says nothing about what comes after.
     *
     * @type {Array<{ at: number, seconds: number }>}
     */
    this.bufferReadings = [];
    /** The span the trend was last asked over; readings older than its run are let go. @type {number} */
    this.trendSpanSec = 0;
    /**
     * The picture as this viewer sees it, in physical pixels: the frame that
     * would be shown without being enlarged, as their page measured it. The
     * upper bound of the height of a re-encoded output made for them (roadmap
     * item 98). Null until their page has said.
     *
     * @type {{ width: number, height: number } | null}
     */
    this.visiblePicture = null;
  }

  /**
   * Where they are, in SECONDS of film, and nothing else.
   *
   * A segment number cannot live here: the picture and the soundtrack of one
   * film are cut independently and into different numbers of pieces — 454
   * against 401 on the field file of 2026-09-05 — so piece 48 of one is not the
   * same moment as piece 48 of the other. Whoever holds a cut grid turns these
   * seconds into their own numbers.
   *
   * @param {number} seconds
   * @param {number} [now]
   */
  moveTo(seconds, now = Date.now()) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return;
    }
    this.#place(seconds, now);
    // What was waited for was waited for at the place they left: each request
    // still held is judged again against the new one.
    this.#waits.clear();
    if (this.pausedAt !== null) this.pausedAt = now;
    // The buffer's history belongs to the place they left.
    this.bufferReadings = [];
    // WHAT THEY HELD AT THE PLACE THEY LEFT SAYS NOTHING ABOUT THE PLACE THEY
    // ARRIVED AT. A seek empties the buffer by construction — the player
    // discards what it holds and fetches from the new position — so carrying
    // the old cushion over would license the position to run forward again from
    // material that no longer exists. Zero is the truthful floor until they say
    // otherwise, and a viewer who has just seeked says so within a tick.
    this.bufferedSeconds = 0;
  }

  /**
   * Place this viewer at the position supplied by their first output opening.
   * An opening that reuses an output must not reset a position already stated
   * by this viewer. Initial placement has none of the buffer or pause effects
   * of an explicit seek.
   *
   * @param {number} seconds
   * @param {number} [now]
   * @returns {boolean} Whether this call placed the viewer.
   */
  placeInitially(seconds, now = Date.now()) {
    if (this.position !== null) return false;
    this.#place(Number.isFinite(seconds) && seconds > 0 ? seconds : 0, now);
    return true;
  }

  /**
   * Where they are, stated — without anything a move to another place means.
   *
   * @param {number} seconds
   * @param {number} now
   * @returns {void}
   */
  #place(seconds, now) {
    this.position = { seconds, at: now };
    this.lastSeenAt = now;
  }

  /**
   * Which way their buffer is going, over the shortest run of their reports
   * that spans `spanSec`, and the interval between their last two reports.
   * Readings older than that run are let go: the run only ever moves forward.
   *
   * @param {number} spanSec - The segment duration of the output they watch.
   * @returns {{ slope: number, reportGapSec: number } | null}
   */
  bufferTrend(spanSec) {
    this.trendSpanSec = spanSec;
    const start = trendRunStart(this.bufferReadings, spanSec);
    if (start > 0) {
      this.bufferReadings = this.bufferReadings.slice(start);
    }
    return bufferTrend(this.bufferReadings, spanSec);
  }

  /**
   * Everything a viewer says about itself, in one statement.
   *
   * The page sends four things together — how fast its link measured, how much
   * film it holds, where the picture is, and whether the picture is moving —
   * and all four are facts about this viewer. Taking them apart and assigning
   * them one by one somewhere else is how they came to be spread over five
   * places, two of them on a session shared with other people.
   *
   * @param {object} report
   * @param {number} [report.linkMbps] - What their link last measured. Absent
   *   until something measurable has crossed it, and then the rest of the
   *   report still stands: this is a statement about a viewer, not about a link.
   * @param {number} [report.linkSampleAgeMs] - How old the newest raw link
   *   sample was when this report was made.
   * @param {string} [report.appendSessionId] - Which output the page measured appends for.
   * @param {string} [report.appendEpoch] - Counter identity; a new page reporter starts a new epoch.
   * @param {number} [report.appendEpochStartedAt] - Browser epoch start clock used to reject delayed reports from an older reporter.
   * @param {object} [report.appendService] - Cumulative append totals and recent per-operation byte/time samples.
   * @param {object} [report.fragmentService] - Cumulative fragment parse totals and recent per-fragment samples.
   * @param {object} [report.requestDemand] - The page's open and recently closed requests and the state of its
   *   streams ({@link requestDemandSnapshot}); kept like the buffered ranges, with the capture it came in.
   * @param {number} report.bufferedAheadSec
   * @param {number} [report.bufferLimitSeconds] - The largest forward buffer
   *   this browser accepted for the current player.
   * @param {number | null} [report.positionSeconds] - Null from a page that
   *   does not say; then the position stands as it was.
   * @param {boolean} [report.playing] - Whether the picture is advancing.
   *   Absent means it was not stated, and nothing may be assumed about somebody
   *   else's machine: the rate is then zero.
   * @param {boolean} [report.waiting] - Whether this viewer is blocked on
   *   material we owe them. Absent from a page one release behind; then it is
   *   derived from the two facts that page does state.
   * @param {boolean} [report.onScreen] - Whether the page is visible, or the
   *   picture is in picture-in-picture. Absent means on screen.
   * @param {boolean} [report.inPictureInPicture] - Whether the picture has been
   *   pulled out of the page, which is watching it with the tab hidden.
   * @param {number} [report.generation] - Which of this viewer's viewings the
   *   page made the report in (`Assignments`). Absent from a page one release
   *   behind; then the report is taken as current.
   * @param {number} [now]
   */
  report(
    {
      linkMbps,
      linkSampleMbps = null,
      linkSampleAt = null,
      linkSampleAgeMs = null,
      appendSessionId = null,
      appendEpoch = null,
      appendEpochStartedAt = null,
      appendSnapshotAt = null,
      captureClockEpoch = null,
      captureEpoch = null,
      captureEpochStartedAtBrowser = null,
      captureRevision = null,
      captureStartedAtBrowser = null,
      captureCompletedAtBrowser = null,
      linkSampleStartedAtBrowser = null,
      linkSampleCompletedAtBrowser = null,
      linkSampleActionId = null,
      linkSampleGeneration = null,
      linkSampleClockEpoch = null,
      linkSampleRevision = null,
      appendService: appendServiceReading = null,
      fragmentService: fragmentServiceReading = null,
      requestDemand: requestDemandReading = null,
      bufferedAheadSec,
      bufferedRanges,
      timestampOffsets,
      bufferLimitSeconds,
      positionSeconds = null,
      playing,
      waiting,
      onScreen,
      inPictureInPicture,
      qualityMode,
      visiblePicture,
      generation
    },
    now = Date.now()
  ) {
    this.noteVisiblePicture(visiblePicture);
    // A REPORT MADE BEFORE THE VIEWER'S LAST SEEK says where they were, not
    // where they are: sent just before the seek and answered after it, it
    // would place them back in the viewing they left, and the deadlines worked
    // out from their position would follow it (torrent-tv/meta#178 review).
    // What it measured of the link is still a measurement of the link.
    const stale = this.isOfAnEarlierViewing(generation);
    // Whether the size on their screen was picked by hand or is the automatic
    // choice. Kept only when stated: a page one release behind says nothing,
    // and is taken as picking, which is what every page was before.
    if (qualityMode === "auto" || qualityMode === "manual") {
      this.qualityMode = qualityMode;
    }
    const held = Number.isFinite(bufferedAheadSec) && bufferedAheadSec > 0 ? bufferedAheadSec : 0;
    // A LINK FIGURE IS ONE FIELD OF THIS REPORT AND NOT ITS TICKET. A page that
    // has transferred nothing measurable has nothing to say about its link and
    // everything to say about its viewer, and that is the cold open exactly —
    // the moment the position matters most. Held as a precondition, in three
    // places at once, it silenced every statement of the session of 2026-09-14.
    const hasLinkMeasurement = Number.isFinite(linkMbps) && linkMbps > 0;
    const lastLinkMbps = hasLinkMeasurement ? linkMbps : this.netReport?.linkMbps ?? null;
    const linkMeasuredAt = hasLinkMeasurement ? now : this.netReport?.linkMeasuredAt ?? null;
    const sampleMbps = Number(linkSampleMbps);
    const sampleAt = Number(linkSampleAt);
    const previous = this.netReport;
    const browserCapture = browserCaptureOf({ captureClockEpoch, captureEpoch, captureEpochStartedAtBrowser,
      captureRevision, captureStartedAtBrowser, captureCompletedAtBrowser, generation }, appendSessionId);
    const previousCapture = previous?.bufferCapture ?? null;
    const captureOrderKnown = browserCapture.clockEpoch !== null && browserCapture.epoch !== null &&
      browserCapture.epochStartedAt !== null && browserCapture.revision !== null && browserCapture.revision > 0;
    const sameCaptureClock = captureOrderKnown && browserCapture.clockEpoch === previousCapture?.clockEpoch;
    const sameCaptureEpoch = sameCaptureClock && browserCapture.epoch === previousCapture?.epoch;
    const newerCapture = captureOrderKnown && (!previousCapture || !previousCapture.clockEpoch ||
      !sameCaptureClock && browserCapture.epochStartedAt > (previousCapture.epochStartedAt ?? 0) ||
      sameCaptureClock && (sameCaptureEpoch && browserCapture.revision > previousCapture.revision ||
        !sameCaptureEpoch && browserCapture.epochStartedAt > (previousCapture.epochStartedAt ?? 0)));
    const staleCapture = captureOrderKnown && previousCapture && !newerCapture;
    const incomingAppendService = typeof appendEpoch === "string" && appendEpoch.length > 0
      ? appendServiceSnapshot(appendServiceReading) : null;
    const incomingFragmentService = typeof appendEpoch === "string" && appendEpoch.length > 0
      ? fragmentServiceSnapshot(fragmentServiceReading) : null;
    const sameAppendEpoch = appendSessionId === previous?.appendSessionId && appendEpoch === previous?.appendEpoch;
    const validAppendEpochTime = Number.isFinite(appendEpochStartedAt) && appendEpochStartedAt > 0;
    const validAppendSnapshotTime = Number.isFinite(appendSnapshotAt) && appendSnapshotAt >= appendEpochStartedAt;
    const useBrowserService = !stale && typeof appendSessionId === "string" && appendSessionId.length > 0 &&
      incomingAppendService && incomingFragmentService &&
      validAppendEpochTime && validAppendSnapshotTime && (sameAppendEpoch
        ? appendEpochStartedAt === previous?.appendEpochStartedAt && appendSnapshotAt > (previous?.appendSnapshotAt ?? 0) &&
          (!previous?.appendService || appendServiceIsMonotonic(incomingAppendService, previous.appendService)) &&
          (!previous?.fragmentService || fragmentServiceIsMonotonic(incomingFragmentService, previous.fragmentService))
        : appendEpochStartedAt > (previous?.appendEpochStartedAt ?? 0));
    const preserveBrowserService = sameAppendEpoch && incomingAppendService && incomingFragmentService;
    const hasPlaybackSample = Number.isFinite(sampleMbps) && sampleMbps > 0 &&
      Number.isFinite(sampleAt) && sampleAt > 0 && Number.isFinite(captureClockEpoch) &&
      Number.isFinite(linkSampleClockEpoch) && linkSampleClockEpoch === captureClockEpoch &&
      Number.isSafeInteger(linkSampleRevision) && linkSampleRevision > 0 &&
      Number.isFinite(linkSampleStartedAtBrowser) && Number.isFinite(linkSampleCompletedAtBrowser) &&
      linkSampleStartedAtBrowser >= captureClockEpoch && linkSampleCompletedAtBrowser === sampleAt &&
      linkSampleStartedAtBrowser <= linkSampleCompletedAtBrowser &&
      Number.isFinite(captureCompletedAtBrowser) && sampleAt <= captureCompletedAtBrowser &&
      Number.isFinite(linkSampleAgeMs) && linkSampleAgeMs >= 0;
    const oldLinkEpoch = this.netReport?.linkCapture?.epoch !== String(linkSampleClockEpoch) &&
      Number.isFinite(this.netReport?.linkCapture?.epochStartedAt) &&
      Number.isFinite(linkSampleClockEpoch) &&
      linkSampleClockEpoch <= this.netReport.linkCapture.epochStartedAt;
    const newerPlaybackSample = hasPlaybackSample && !oldLinkEpoch &&
      (linkSampleClockEpoch !== this.netReport?.linkCapture?.clockEpoch ||
        linkSampleRevision > (this.netReport?.linkCapture?.revision ?? 0));
    const linkClockEpochChanged = Number.isFinite(captureClockEpoch) &&
      Number.isFinite(this.netReport?.linkCapture?.clockEpoch) &&
      captureClockEpoch !== this.netReport.linkCapture.clockEpoch;
    const newerInvalidPlaybackSample = !stale && newerCapture && !hasPlaybackSample &&
      (Number.isSafeInteger(linkSampleRevision) || linkSampleAt !== null && linkSampleAt !== undefined ||
        linkClockEpochChanged);
    const preserveCapture = stale || staleCapture;
    const linkCapture = newerPlaybackSample ? {
      owner: "browser", clock: "performance", clockEpoch: linkSampleClockEpoch,
      startedAt: linkSampleStartedAtBrowser, completedAt: linkSampleCompletedAtBrowser,
      actionId: typeof linkSampleActionId === "string" ? linkSampleActionId : null,
      generation: Number.isSafeInteger(linkSampleGeneration) ? linkSampleGeneration : null,
      epoch: String(linkSampleClockEpoch), epochStartedAt: linkSampleClockEpoch,
      revision: linkSampleRevision, validity: "valid", unknownReason: null
    } : newerInvalidPlaybackSample ? {
      owner: "browser", clock: "performance", clockEpoch: Number.isFinite(captureClockEpoch) ? captureClockEpoch : null,
      startedAt: null, completedAt: null, actionId: appendSessionId,
      generation: Number.isSafeInteger(generation) ? generation : null,
      epoch: Number.isFinite(captureClockEpoch) ? String(captureClockEpoch) : null,
      epochStartedAt: captureClockEpoch,
      revision: linkSampleRevision, validity: "invalid", unknownReason: "invalid-link-sample-capture"
    } : this.netReport?.linkCapture ?? {
      owner: "browser", clock: "performance", clockEpoch: null, startedAt: null, completedAt: null,
      actionId: appendSessionId, generation: Number.isSafeInteger(generation) ? generation : null,
      epoch: null, epochStartedAt: null, revision: null, validity: "unknown",
      unknownReason: "missing-link-sample-capture"
    };
    const useCapture = !stale && !staleCapture && newerCapture && browserCapture.validity === "valid";
    // The page's ages and counts mean something only with the capture they came with: the same epoch.
    const incomingRequestDemand = requestDemandReading === null ? null : requestDemandSnapshot(requestDemandReading);
    const epochMismatch = incomingRequestDemand?.available === true && incomingRequestDemand.epoch !== browserCapture.epoch;
    const requestDemand = epochMismatch ? null : incomingRequestDemand;
    const droppedReason = requestDemandReading === null ? null
      : incomingRequestDemand === null ? "invalid" : epochMismatch ? "epoch-mismatch" : null;
    this.netReport = {
      linkMbps: lastLinkMbps,
      linkMeasuredAt,
      linkSampleAt: newerPlaybackSample ? sampleAt : newerInvalidPlaybackSample ? null : this.netReport?.linkSampleAt ?? null,
      linkSampleMbps: newerPlaybackSample ? sampleMbps : newerInvalidPlaybackSample ? null : this.netReport?.linkSampleMbps ?? null,
      linkSampleMeasuredAt: newerPlaybackSample ? now : newerInvalidPlaybackSample ? null : this.netReport?.linkSampleMeasuredAt ?? null,
      linkCapture,
      bufferCapture: preserveCapture ? previousCapture ?? browserCapture : useCapture ? browserCapture : {
        ...browserCapture,
        validity: "unknown",
        unknownReason: browserCapture.unknownReason ?? "missing-or-invalid-browser-capture"
      },
      // When the capture above was received: with the page's time of the capture, one cut of both clocks
      // (torrent-tv/meta#263).
      bufferCaptureReceivedAt: preserveCapture && previousCapture ? previous.bufferCaptureReceivedAt ?? null : now,
      appendSessionId: useBrowserService ? appendSessionId : previous?.appendSessionId ?? null,
      appendEpoch: useBrowserService ? appendEpoch : preserveBrowserService ? previous?.appendEpoch ?? null
        : useCapture ? null : previous?.appendEpoch ?? null,
      appendEpochStartedAt: useBrowserService ? appendEpochStartedAt : previous?.appendEpochStartedAt ?? null,
      appendSnapshotAt: useBrowserService ? appendSnapshotAt : previous?.appendSnapshotAt ?? null,
      appendService: useBrowserService ? incomingAppendService : preserveBrowserService ? previous?.appendService ?? null
        : useCapture ? null : previous?.appendService ?? null,
      fragmentService: useBrowserService ? incomingFragmentService : preserveBrowserService ? previous?.fragmentService ?? null
        : useCapture ? null : previous?.fragmentService ?? null,
      appendServiceReceivedAt: useBrowserService ? now : preserveBrowserService ? previous?.appendServiceReceivedAt ?? null
        : useCapture ? null : previous?.appendServiceReceivedAt ?? null,
      bufferedAheadSec: preserveCapture ? previous?.bufferedAheadSec ?? 0 : useCapture ? held : 0,
      timestampOffsets: Object.fromEntries(["video", "audio"].filter((key) =>
        Number.isFinite(timestampOffsets?.[key])).map((key) => [key, timestampOffsets[key]])),
      bufferedRanges: preserveCapture ? previous?.bufferedRanges ?? null : useCapture && bufferedRanges && typeof bufferedRanges === "object" ?
        Object.fromEntries(["video", "audio", "media"].filter((key) => Array.isArray(bufferedRanges[key]))
          .map((key) => [key, bufferedRanges[key].slice(0, 256).filter((range) =>
            Number.isFinite(range?.start) && Number.isFinite(range?.end) && range.start >= 0 && range.end > range.start)
            .map(({ start, end }) => ({ start, end }))])) : null,
      requestDemand: preserveCapture ? previous?.requestDemand ?? null : useCapture ? requestDemand : null,
      requestDemandReceivedAt: preserveCapture ? previous?.requestDemandReceivedAt ?? null
        : useCapture && requestDemand ? now : null,
      bufferLimitSeconds: preserveCapture ? previous?.bufferLimitSeconds ?? null : useCapture && Number.isFinite(bufferLimitSeconds) && bufferLimitSeconds > 0
        ? bufferLimitSeconds
        : useCapture ? null : this.netReport?.bufferLimitSeconds ?? null,
      positionSeconds:
        Number.isFinite(positionSeconds) && positionSeconds >= 0 ? positionSeconds : null,
      at: now
    };
    if (useBrowserService) {
      this.#linkTransfers.noteFragments({ clockEpoch: browserCapture.clockEpoch, epoch: appendEpoch,
        snapshotAt: appendSnapshotAt, service: incomingFragmentService });
    }
    if (useCapture && requestDemand?.available === true) {
      this.#demandSaid = sayRequestDemandEdges(this.#logger, appendSessionId, this.id, this.#demandSaid, requestDemand);
      this.#linkTransfers.noteRequests({ clockEpoch: browserCapture.clockEpoch, epoch: requestDemand.epoch,
        snapshotAt: requestDemand.snapshotAt, open: requestDemand.open, closed: requestDemand.closed });
    }
    // A report the proxy does not use is said once when it turns from used to dropped or its reason changes,
    // so a forecast without demand is not left to read as a page that sent none.
    if (useCapture && droppedReason !== this.#droppedReason) {
      this.#droppedReason = droppedReason;
      if (droppedReason !== null) this.#logger?.info(`request demand ${appendSessionId} consumer=${this.id}: dropped reason=${droppedReason}`);
    }
    // Where the picture is now. A report states a place the viewer has played
    // to, not a place they moved to: their buffer's history stands.
    if (stale) {
      this.netReport = { ...this.netReport, positionSeconds: previous?.positionSeconds ?? null,
        bufferedAheadSec: previous?.bufferedAheadSec ?? 0, bufferedRanges: previous?.bufferedRanges ?? null,
        timestampOffsets: previous?.timestampOffsets ?? {}, at: previous?.at ?? now };
      this.seen(now);
      return;
    }
    if (Number.isFinite(positionSeconds) && positionSeconds >= 0) {
      this.#place(/** @type {number} */ (positionSeconds), now);
    }
    this.bufferedSeconds = held;
    this.bufferReadings.push({ at: now, seconds: held });
    // Kept only as far back as the last trend asked needs: its run only moves
    // forward. Before a trend has been asked for, nothing is let go.
    if (this.trendSpanSec > 0) {
      const start = trendRunStart(this.bufferReadings, this.trendSpanSec);
      if (start > 0) {
        this.bufferReadings = this.bufferReadings.slice(start);
      }
    }
    const neededBefore = this.forecastNeeded(this.assignments.generation);
    this.playing = playing === true;
    this.phaseGeneration = Number.isInteger(generation) ? generation : this.assignments.generation;
    // A page that states `playing` and not `waiting` is one release behind this
    // proxy, which is the ordinary state of a rolling pool — the proxy ships
    // first by rule. It says `false` for both a viewer who stopped the picture
    // and a viewer starved of material, so the two are told apart by the one
    // quantity it does state: a stopped viewer holding film chose to stop, a
    // stopped viewer holding nothing is waiting on us. It errs toward making
    // material, which is the direction that costs an encoder rather than a
    // viewer.
    this.waiting = waiting === undefined ? this.playing === false && held === 0 : waiting === true;
    if (!this.playing && !this.waiting) {
      if (this.pausedAt === null) this.pausedAt = now;
    } else {
      this.pausedAt = null;
    }
    this.inPictureInPicture = inPictureInPicture === undefined ? false : Boolean(inPictureInPicture);
    this.onScreen = onScreen === undefined ? true : Boolean(onScreen);
    this.seen(now);
    if (neededBefore && !this.forecastNeeded(this.assignments.generation)) this.#onLeftWaiting(this);
  }

  /**
   * Whether the start forecast is needed for this viewer: it is while they wait
   * (the start, a seek landing, a stall) and while they have not stated their
   * phase in the viewing `generation`, which is the case before their first
   * report and after a seek until the first report of the new viewing. While
   * they play or have paused nothing reads the forecast. The phase is the
   * viewer's own statement and can be one report old.
   *
   * @param {number | null} generation - The viewing the request is made in.
   * @returns {boolean}
   */
  forecastNeeded(generation) {
    return this.waiting === true || this.phaseGeneration !== generation;
  }

  /**
   * Whether something the page stated in viewing `generation` was stated
   * before this viewer's last seek. A page that names no viewing is taken as
   * current, as every page was before it could name one.
   *
   * @param {number | undefined} generation
   * @returns {boolean}
   */
  isOfAnEarlierViewing(generation) {
    return Number.isInteger(generation) && generation < this.assignments.generation;
  }

  /**
   * Whether a request made in viewing `generation` is of the viewing now
   * current. One that names no viewing is.
   *
   * @param {number | undefined} generation
   * @returns {boolean}
   */
  isOfThisViewing(generation) {
    return !Number.isInteger(generation) || generation === this.assignments.generation;
  }

  /**
   * A request of this viewer's player is held for a segment.
   *
   * WHICH SEGMENT A PLAYER NEEDS IS A FACT OF THE PLAYER, and its open request
   * states it: beside a boundary the player and the published grid can name
   * different segments for one place (torrent-tv/meta#261). It is not a
   * position, and what follows from it is decided where the map is built
   * (`PriorityOrchestrator`).
   *
   * @param {object} request - The held request itself, the same object until it ends.
   * @param {{ outputId: string, segment: number, generation: number }} wait -
   *   `generation` is the viewing the request was made in, NaN when it names none.
   * @returns {boolean} Whether this is new: false for a request already kept.
   */
  startsWaiting(request, wait) {
    if (this.#waits.has(request)) return false;
    this.#waits.set(request, wait);
    return true;
  }

  /**
   * That request has ended, whichever way it did.
   *
   * @param {object} request
   * @returns {boolean} Whether this viewer was counted from it until now.
   */
  stopsWaiting(request) {
    return this.#waits.delete(request) && this.#countedFrom.has(request);
  }

  /** The held requests of the current viewing for one segment of one output. @returns {object[]} */
  #waitsFor(outputId, segment) {
    return [...this.#waits].filter(([, wait]) => wait.outputId === outputId && wait.segment === segment &&
      this.isOfThisViewing(wait.generation)).map(([request]) => request);
  }

  /**
   * Whether their player waits for this segment of this output in the viewing
   * now current.
   *
   * @param {string} outputId
   * @param {number} segment
   * @returns {boolean}
   */
  waitsForSegment(outputId, segment) {
    return this.#waitsFor(outputId, segment).length > 0;
  }

  /**
   * This viewer is counted from the segment their player waits for instead of
   * from their place. Said once per held request, however often the map is built.
   *
   * @param {{ outputId: string, segment: number, placeSegment: number, placeSeconds: number }} count
   * @returns {void}
   */
  noteCountedFrom({ outputId, segment, placeSegment, placeSeconds }) {
    for (const request of this.#waitsFor(outputId, segment)) {
      if (this.#countedFrom.has(request)) continue;
      this.#countedFrom.add(request);
      this.#logger?.info(`viewer ${JSON.stringify(this.id).slice(1, -1)} on ${outputId} is counted from #${segment}, ` +
        `which their player waits for: their place ${placeSeconds.toFixed(3)}s is in #${placeSegment}`);
    }
  }

  /**
   * Whether this viewer is here.
   *
   * PRESENCE IS THE CONNECTION, AND ONLY THE CONNECTION. They are here from the
   * moment they are known until something SAYS they are gone: the browser
   * releasing the session, or their connection closing. Nothing else, and in
   * particular not silence.
   *
   * Silence used to end it, after an interval longer than "any silence a
   * watching viewer can produce" — and there is no such interval. A viewer who
   * has paused, whose tab is hidden and whose timers the browser has throttled,
   * or who holds two minutes of cushion, all say nothing for as long as they
   * like and are all still watching. Deciding presence from that made it a
   * guess with a threshold; deciding it from the connection makes it a fact
   * with an owner.
   *
   * @returns {boolean}
   */
  /**
   * What this viewer's link was last measured to carry, or null when it has
   * never been measured.
   *
   * IT DOES NOT EXPIRE, and the reasoning is the correction of 2026-09-14. A
   * reading older than a chosen thirty seconds used to be discarded here, which
   * put two facts under one number: how fast the link is, and whether we are
   * still hearing from this page.
   *
   * The speed persists. A link does not stop being what it was measured to be
   * because nobody measured it for a minute, and the page says as much by
   * keeping its own last figure for ever rather than reporting nothing. It is
   * measured once when the connection comes up and corrected by every transfer
   * afterwards — one estimate, continuously refined, never a fact with a
   * deadline.
   *
   * Whether the reading is still somebody's is PRESENCE, which has its own
   * owner: a viewer who has gone is removed from the output, and the readings
   * walked for a decision are only those of people still there. Answering both
   * questions in one place is what stopped a soundtrack's encoder on
   * 2026-09-05.
   *
   * @returns {{ linkMbps: number | null, bufferedAheadSec: number, bufferLimitSeconds: number | null, positionSeconds: number | null, at: number } | null}
   */
  linkReading() {
    return this.netReport;
  }

  /**
   * The media transfers on their link, finished and open, as their reports have shown them.
   *
   * @returns {Array<{ startedAt: number, endedAt: number, bytes: number, open: boolean }>}
   */
  linkTransfers() {
    return this.#linkTransfers.readings();
  }

  /**
   * Keep the size of the progress answer the proxy has just written to this viewer: the forecast sizes an open progress
   * request by it, as the proxy owns the answer (torrent-tv/meta#239). A value that is not a count of bytes is ignored.
   *
   * @param {number} bytes
   * @returns {void}
   */
  noteProgressAnswer(bytes) {
    if (Number.isSafeInteger(bytes) && bytes >= 0) this.#progressAnswerBytes = bytes;
  }

  /**
   * A superseded progress refusal of this viewer is about to be said: whether it differs from the last one said, which
   * it then becomes. A page polls every few hundred milliseconds, so the line is said once per change of the pair.
   *
   * @param {string} refusal - `<output id>/<stated>/<held>`.
   * @returns {boolean} True when the refusal is to be said.
   */
  saysRefusal(refusal) {
    if (this.#refusalSaid === refusal) return false;
    this.#refusalSaid = refusal;
    return true;
  }

  /**
   * @returns {number | null} The size in bytes of the latest progress answer written to this viewer, null before the first.
   */
  progressAnswerBytes() {
    return this.#progressAnswerBytes;
  }

  /**
   * Whether this viewer wants film NOW — either watching it or waiting for it.
   *
   * The one predicate every reading about urgency asks, and it is a union of
   * two states rather than the negation of a pause:
   *
   *   playing        consuming, and will run dry when their cushion does;
   *   waiting        consuming nothing only because we have delivered nothing;
   *   neither        they stopped the picture themselves.
   *
   * A viewer who has stopped it keeps their place in the priority map — they
   * are still there and will want the film in front of them again — but nothing
   * of theirs falls due, so the work goes to whoever is watching or waiting.
   *
   * A page that is not on screen is not consuming: its timers are throttled and
   * it asks for nothing, which is indistinguishable from a full cushion.
   * Picture-in-picture is watching with the tab hidden, and the page folds that
   * into `onScreen` before saying it, so it needs no case of its own here.
   *
   * @returns {boolean}
   */
  wantsFilmNow() {
    return (this.playing === true || this.waiting === true) && this.onScreen !== false;
  }

  isPresent() {
    return this.gone !== true;
  }

  /**
   * This viewer has gone, and everything that means.
   *
   * ONE STATEMENT rather than a field three callers set, because it is no
   * longer only a field: the outputs their assignments were holding must stop
   * being held, and a caller that set `gone` alone would leave an output alive
   * with nobody left to serve. A response still in flight goes with them —
   * the connection it was being sent over is what went.
   *
   * @returns {void}
   */
  markGone() {
    this.gone = true;
    this.assignments.clear();
    this.#waits.clear();
  }

  /**
   * Ask this viewer's player to move to another height.
   *
   * Refused outside AUTO, and that refusal is the rule itself rather than a
   * check at each caller: a height picked by hand is never moved by the budget,
   * and a page that has not said its mode is treated as a manual one.
   *
   * @param {number} height
   * @param {string} reason
   * @param {number} now
   * @param {boolean} [urgent] - Their buffer would run dry before anything else
   *   could arrive.
   * @returns {boolean} Whether a request now stands.
   */
  askQuality(height, reason, now, urgent = false) {
    if (this.qualityMode !== "auto") {
      this.qualityAsk = null;
      return false;
    }
    this.qualityAsk = { height, at: now, reason, urgent: urgent === true };
    return true;
  }

  /**
   * Take the picture as their page measured it. A size that is not a positive
   * width and height leaves the one they had.
   *
   * @param {unknown} value
   * @returns {boolean} Whether it changed.
   */
  noteVisiblePicture(value) {
    const width = Math.round(Number(/** @type {{ width?: unknown }} */ (value)?.width));
    const height = Math.round(Number(/** @type {{ height?: unknown }} */ (value)?.height));
    if (!(width > 0 && height > 0)) {
      return false;
    }
    if (this.visiblePicture && this.visiblePicture.width === width && this.visiblePicture.height === height) {
      return false;
    }
    this.visiblePicture = { width, height };
    return true;
  }

  /**
   * Let the standing request go.
   *
   * @returns {void}
   */
  dropQualityAsk() {
    this.qualityAsk = null;
  }

  /**
   * Note that this viewer has been heard from.
   *
   * @param {number} [now]
   * @returns {void}
   */
  seen(now = Date.now()) {
    this.lastSeenAt = now;
  }

  /**
   * Where this viewer is NOW, in seconds of film.
   *
   * A FUNCTION OF TIME, not a stored number. A viewer whose picture is moving
   * covers a second of film every second, so between the moments they speak
   * their position is known exactly — it is where they last were plus the time
   * since. A viewer whose picture is stopped covers nothing and stays where
   * they are, which is the same formula with the rate at zero.
   *
   *   position(now) = stated + rate * min(now - statedAt, held),
   *                                              rate = playing ? 1 : 0
   *
   * **THE SECOND TERM IS BOUNDED BY WHAT THEY HELD**, and the bound is stated
   * by the viewer rather than chosen here: nobody can play past the end of what
   * they have. A viewer who said "I hold thirty seconds" and has said nothing
   * for two minutes has played at most thirty of those seconds; the rest of the
   * silence is a viewer who ran dry, or one we are no longer hearing from, and
   * in both cases they are not where the clock alone would put them.
   *
   * Unbounded, it walks a viewer off the end of a film they never started. On
   * 2026-09-14 the tab was hidden for 145 seconds while the page deliberately
   * held start-up until it was shown, the rate was assumed to be one, and this
   * end placed the viewer at 145.979 s — the exact `-ss` the soundtrack's
   * encoder was given, while the browser was asking for segment #0 and getting
   * 503 for sixty seconds. Their cushion was 0.0 s throughout, so this bound
   * alone would have held them at zero whatever the rate said.
   *
   * The bound binds only where the clock has outrun the cushion — a report lost,
   * or a viewer starving — and there it under-states the position. That is the
   * safe direction and deliberately so: under-stating makes material a viewer
   * has already passed, which costs an encoder; over-stating skips material
   * they are about to need, which costs the viewer the picture.
   *
   * Held as a stored number instead, it was a staircase: flat for the ten
   * seconds between reports and then a jump, so everything derived from it —
   * the priority map, and through the map every encoder — changed in steps for
   * a viewer who was moving smoothly. And because two writers were filling that
   * number in turn, the steps went backwards as often as forwards.
   *
   * There is nothing to tune here and no state to keep: one reading, one clock,
   * one rate the page itself states.
   *
   * @param {number} [now]
   * @returns {number | null} Null only for a viewer never placed, which for one
   *   created through `Viewers.of` cannot happen.
   */
  positionSeconds(now = Date.now()) {
    if (this.position === null) {
      return null;
    }
    const rate = this.playing === true ? 1 : 0;
    const elapsedSec = Math.max(0, (now - this.position.at) / 1000);
    const held = Number.isFinite(this.bufferedSeconds) ? Math.max(0, this.bufferedSeconds) : 0;
    return this.position.seconds + rate * Math.min(elapsedSec, held);
  }
}
