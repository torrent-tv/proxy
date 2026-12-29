/**
 * @file Which output answers THIS viewer, and for how long that stands.
 *
 * Until roadmap item 97 the answer was one record per (file, asked height),
 * shared by everybody watching the file: a viewer on a thin link moved the
 * output of a viewer on a thick one, because both read the same entry. So the
 * answer belongs to the viewer, and this is where a viewer keeps it.
 *
 * FOUR FACTS, and each is here because something reads it:
 *
 * 1. **the chosen output** per asked height — what the suitability rule
 *    decided, and the only thing that may change it;
 * 2. the output being PREPARED — `Viewer.warmingVariantId`, which stays where
 *    it is;
 * 3. **what was given**: which output answered an address, and the ids of the
 *    requests it answered. This is what makes a repeat of a request get the
 *    same output rather than being decided again;
 * 4. **what was accepted**: the assignments whose response has already begun.
 *
 * HOW LONG EACH STANDS, by events and by no clock:
 *
 * 1. an entry of `given` lives with the requests it answered. A cancellation
 *    takes its request away and the entry with its last one
 *    (`requestCancelled`). An adopted seek takes every entry away
 *    (`forgetGiven`): the page stops its loader and cancels what it asked for,
 *    and what it asks for afterwards is decided anew;
 * 2. a request that came without an id (plain HTTP on the host) can be named
 *    by no cancellation: its entry stands until the next adopted seek. So does
 *    an entry asked for by more than `MAX_ENTRY_REQUEST_IDS` ids, which keeps
 *    none of them, so that a page repeating one address does not grow it;
 * 3. an ACCEPTED request keeps its output until its response finishes or is
 *    released, whatever seek came meanwhile and however long that takes;
 * 4. the departure of the viewer ends all of it (`clear`).
 *
 * An output is kept while any assignment of it stands: `heldKeys()` is asked
 * before an output is let go, rather than the assignments being discovered
 * afterwards.
 *
 * AN ADDRESS NAMES THE PICTURE. A viewer outlives the picture: a page that
 * opens a second file keeps its consumer id. What `given` holds for the first
 * picture must never answer a request that names the second, so the address of
 * a given piece is the picture key (`pictureKeyOf`, the material identity
 * `isSameMaterial` compares: the same for a base and every step of it), the
 * height asked for and the segment. A request names the picture
 * (`/transcode/<base>/…`), and so does the address. `chosen` is per height only
 * and stays so: its reader, `servingOutputFor`, already filters by
 * `#interchangeableWith`, so a chosen output of another picture is never
 * served.
 *
 * LIMIT, stated rather than left to be found: within one picture an assignment
 * is keyed by the HEIGHT asked for, so it speaks for the picture and its steps.
 * A soundtrack is not a height and records nothing in `given`; item 97 is about
 * the picture. A soundtrack's response is still held by `accept` while it is
 * being sent.
 *
 * WHERE EACH FACT IS READ AND WRITTEN (roadmap item 97, step 9):
 *
 * 1. `given` — written and read by the step route
 *    (`Renditions.resolveVariantFile`) under the height asked for and the
 *    segment, −1 for the init; written by the picture's own route under the
 *    height that output is named after (`ViewerRequests.noteAnsweredDirectly`);
 *    emptied by an adopted seek (`ViewerRequests.adoptSeek`);
 * 2. `accepted` — held from the start of a response to its `finish`, `close`
 *    or `error` (`serveSessionFile`);
 * 3. `heldKeys` — asked before an output is disposed (`Viewers.stillNeeded`,
 *    `Viewers.assignmentsHold`);
 * 4. `chosen` — written only by the suitability rule, for an output that suits
 *    this viewer (`Renditions`, through `viewer/choices.js`), and read first
 *    for every NEW address after `given` (step 11). An answer of "nothing
 *    suits" is never recorded here — it is answered to the request as
 *    `output-unavailable`.
 *
 * ORDER OF ANSWERING, and why: `given` before `chosen` before the rule. A
 * repeat of an address must get what answered it, even after `chosen` has
 * moved to another output of the same height — the player holds that output's
 * header for it. When the output behind `given` has gone, the address is not
 * decided again as if new: it is served from the stored piece, or by an output
 * whose header is proven compatible, or answered `assignment-lost`.
 */

/**
 * The most request ids one entry keeps. Chosen: as many as a report may list
 * open requests (`contract/asyncapi.json`, `requestDemand.open`, `maxItems`).
 */
const MAX_ENTRY_REQUEST_IDS = 64;

/** Text of others in a log line: it cannot begin a line of its own. */
const escaped = (text) => JSON.stringify(String(text)).slice(1, -1);

/**
 * The address of one thing asked for: a picture, a height of it and a segment.
 *
 * @param {string} pictureKey
 * @param {number} askedHeight
 * @param {number} segmentIndex
 * @returns {string}
 */
function addressOf(pictureKey, askedHeight, segmentIndex) {
  return `${addressPrefix(pictureKey, askedHeight)}${segmentIndex}`;
}

/**
 * What every address of one picture and height begins with.
 *
 * @param {string} pictureKey
 * @param {number} askedHeight
 * @returns {string}
 */
function addressPrefix(pictureKey, askedHeight) {
  return `${pictureKey}#${askedHeight}:`;
}

export class Assignments {
  /** Chosen output per asked height. @type {Map<number, string>} */
  #chosen = new Map();
  /**
   * Address → what answered it, with the ids of the requests it answered; null
   * among them stands for every request that came without one. No set at all
   * once there were too many: the entry stands until the next seek.
   *
   * @type {Map<string, { outputKey: string, requestIds: Set<string | null> | null }>}
   */
  #given = new Map();
  /** Accepted responses, by their own token. @type {Map<string, { outputKey: string }>} */
  #accepted = new Map();
  #nextToken = 0;
  /** @type {string} */
  #viewerId;
  /** @type {{ info: (line: string) => void } | undefined} */
  #logger;

  /**
   * @param {object} [params]
   * @param {string} [params.viewerId] - Named in the log lines.
   * @param {{ info: (line: string) => void }} [params.logger] - Without it
   *   nothing is written.
   */
  constructor({ viewerId = "", logger } = {}) {
    this.#viewerId = viewerId;
    this.#logger = logger;
  }

  /** The output chosen for this height, or an empty string. @returns {string} */
  chosenFor(askedHeight) {
    return this.#chosen.get(askedHeight) ?? "";
  }

  /**
   * The suitability rule has decided. This is the ONLY thing that moves a
   * choice: a request never decides one for itself.
   *
   * @param {number} askedHeight
   * @param {string} outputKey
   * @returns {void}
   */
  choose(askedHeight, outputKey) {
    if (!(askedHeight > 0) || !outputKey) {
      return;
    }
    this.#chosen.set(askedHeight, outputKey);
  }

  /**
   * The asked heights whose choice is this output.
   *
   * A step is NAMED after the height it produces and CHOSEN under the height
   * the player asked for, and the two can differ. A move to another output of
   * the same height has to replace the choice under the height the player
   * asks for, so it is read back from the choice rather than from the name.
   *
   * @param {string} outputKey
   * @returns {number[]}
   */
  heightsChosenAs(outputKey) {
    const heights = [];
    for (const [askedHeight, key] of this.#chosen) {
      if (key === outputKey) {
        heights.push(askedHeight);
      }
    }
    return heights;
  }

  /**
   * The highest segment given at this height, or −1 when nothing but perhaps
   * the init was.
   *
   * What the player asks for next is the segment after it: hls.js fetches a
   * level's segments in order between two seeks. Nothing given yet is the
   * state straight after a seek, and then the next is where the viewer stands,
   * which only the caller can turn into a number.
   *
   * @param {string} pictureKey
   * @param {number} askedHeight
   * @returns {number}
   */
  highestGiven(pictureKey, askedHeight) {
    const prefix = addressPrefix(pictureKey, askedHeight);
    let highest = -1;
    for (const address of this.#given.keys()) {
      if (!address.startsWith(prefix)) {
        continue;
      }
      const index = Number(address.slice(prefix.length));
      if (Number.isInteger(index) && index > highest) {
        highest = index;
      }
    }
    return highest;
  }

  /**
   * What answered this segment, or an empty string.
   *
   * @param {string} pictureKey
   * @param {number} askedHeight
   * @param {number} segmentIndex
   * @returns {string}
   */
  givenFor(pictureKey, askedHeight, segmentIndex) {
    return this.#given.get(addressOf(pictureKey, askedHeight, segmentIndex))?.outputKey ?? "";
  }

  /**
   * What answered this height and segment under ANOTHER picture, if anything
   * did. Asked only to say so in the log when an address of this picture found
   * no record while one of another picture exists.
   *
   * @param {string} pictureKey - The picture asked about; its own records are skipped.
   * @param {number} askedHeight
   * @param {number} segmentIndex
   * @returns {{ pictureKey: string, outputKey: string } | null}
   */
  givenUnderOtherPicture(pictureKey, askedHeight, segmentIndex) {
    const suffix = `#${askedHeight}:${segmentIndex}`;
    for (const [address, { outputKey }] of this.#given) {
      if (address.endsWith(suffix)) {
        const other = address.slice(0, -suffix.length);
        if (other !== pictureKey) {
          return { pictureKey: other, outputKey };
        }
      }
    }
    return null;
  }

  /**
   * Record what answered, so a repeat of the same request is answered the same
   * way rather than decided again. An address answered again by another output
   * stands for the later one, with the requests it had.
   *
   * @param {string} pictureKey
   * @param {number} askedHeight
   * @param {number} segmentIndex
   * @param {string} outputKey
   * @param {string} [requestId] - Absent or empty for a request that came
   *   without one.
   * @returns {void}
   */
  give(pictureKey, askedHeight, segmentIndex, outputKey, requestId) {
    if (!outputKey || !pictureKey || !(askedHeight > 0) || !Number.isInteger(segmentIndex)) {
      return;
    }
    const address = addressOf(pictureKey, askedHeight, segmentIndex);
    const entry = this.#given.get(address);
    let requestIds = entry ? entry.requestIds : new Set();
    const id = requestId || null;
    if (requestIds && !requestIds.has(id) && requestIds.size >= MAX_ENTRY_REQUEST_IDS) {
      requestIds = null;
      this.#logger?.info(`[assignment] stands until the next seek viewer=${escaped(this.#viewerId)} ` +
        `address=${escaped(address)} requests=${MAX_ENTRY_REQUEST_IDS}`);
    }
    requestIds?.add(id);
    this.#given.set(address, { outputKey, requestIds });
  }

  /**
   * Another output now answers an address, for the requests that wait for it.
   * Nothing changes when it was not given to `fromKey`.
   *
   * @param {string} pictureKey
   * @param {number} askedHeight
   * @param {number} segmentIndex
   * @param {string} fromKey
   * @param {string} toKey
   * @returns {void}
   */
  moveGiven(pictureKey, askedHeight, segmentIndex, fromKey, toKey) {
    const entry = this.#given.get(addressOf(pictureKey, askedHeight, segmentIndex));
    if (entry && toKey && entry.outputKey === fromKey) {
      entry.outputKey = toKey;
    }
  }

  /**
   * The page has cancelled a request: it answers for no entry any more, and an
   * entry goes with its last request.
   *
   * @param {string} requestId
   * @returns {void}
   */
  requestCancelled(requestId) {
    if (!requestId) {
      return;
    }
    for (const [address, { requestIds }] of this.#given) {
      if (requestIds?.delete(requestId) && requestIds.size === 0) {
        this.#given.delete(address);
      }
    }
  }

  /**
   * The viewer has seeked: what was given for the place they left answers
   * nothing any more. The chosen outputs and the responses being sent stay.
   *
   * @returns {void}
   */
  forgetGiven() {
    this.#given.clear();
  }

  /**
   * A response has begun. The token returned releases it, and until it is
   * released this output is held whatever seek comes meanwhile.
   *
   * @param {string} outputKey
   * @returns {string} token
   */
  accept(outputKey) {
    this.#nextToken += 1;
    const token = `a${this.#nextToken}`;
    this.#accepted.set(token, { outputKey });
    return token;
  }

  /**
   * The response is finished or cancelled.
   *
   * @param {string} token
   * @returns {void}
   */
  release(token) {
    this.#accepted.delete(token);
  }

  /** Whether a response from this output has begun and has not finished. */
  responseHolds(outputKey) {
    return [...this.#accepted.values()].some(accepted => accepted.outputKey === outputKey);
  }

  /**
   * Every output this viewer's assignments hold, asked BEFORE one is let go.
   *
   * Three sources, and each is a reason on its own: a choice that stands, a
   * response still being sent, and what was given to a request that may be
   * repeated.
   *
   * @returns {Set<string>}
   */
  heldKeys() {
    const held = new Set(this.#chosen.values());
    for (const { outputKey } of this.#accepted.values()) {
      held.add(outputKey);
    }
    for (const { outputKey } of this.#given.values()) {
      held.add(outputKey);
    }
    return held;
  }

  /**
   * This viewer has gone: nothing they asked for holds anything any more.
   *
   * An accepted response is dropped with the rest, because the connection it
   * was being sent over is what went.
   *
   * @returns {void}
   */
  clear() {
    this.#chosen.clear();
    this.#given.clear();
    this.#accepted.clear();
  }
}
