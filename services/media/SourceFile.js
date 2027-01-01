/**
 * @file One file of one torrent, as this proxy reads it.
 *
 * Which torrent, which file inside it, what it is called, what a probe of it
 * said, and the address this proxy's own HTTP serves it at. Every one of those
 * is a fact about the FILE: it is the same for the picture and for every
 * quality step of it, the same for one viewer and for five, and it does not
 * change while anybody is watching.
 *
 * They used to be nine fields copied onto every session, and the copying was
 * visible in the code that read them back: twenty places in the session manager
 * assembled `${sourceKey}:${fileIndex}` by hand, through five different
 * spellings of the same two values, to key the caches that are keyed by a file —
 * the host timings, the download stats, the decode cost, the cut table. A file
 * that knows its own key removes all twenty.
 *
 * **What this is NOT.** It is not the container: a container answers for what
 * the format states about itself and needs bytes to do it. It is not the track:
 * a track is one stream inside a container. This is the file as a HANDLE — how
 * it is named, addressed and identified — plus the facts a probe of it
 * returned, which arrive together and are cheapest to keep where the handle is.
 *
 * It is not the keyframe table either, and that one was here until 2026-09-15.
 * A table has two states a bag of probe results cannot tell apart — read and
 * empty, which makes every picture of this file a re-encode for ever, against
 * not read yet, which is a shortage of bytes off the swarm — so it is an object
 * of its own, `container/KeyframeTable.js`, owned by the layer that reads what a
 * file states about itself.
 *
 * Nothing here reaches outward, the address included: the proxy's own base URL
 * is passed in, because where this proxy listens is not a property of a film.
 */

/**
 * What a source does not state that its decoding cost is priced on, in this
 * order: its `size` (width or height not greater than 0) and its `bitrate`
 * (the picture's rate, {@link sourcePictureRate}, is unknown).
 * Empty when the cost can be priced. A frame rate is not named: no video track
 * the proxy plays is left without one (the container reader, then the complete
 * packet index state it; `read-playback-declarations.js`), so a refusal never
 * says one is missing (torrent-tv/meta#520, part 2). A declaration with no
 * rate, which only a fake can make, still has no decode figures
 * ({@link sourceDecodeCharacteristics}).
 *
 * @param {{ width: number | null, height: number | null, fps: number | null, bitrateKbps: number | null, videoBitrateKbps?: number | null, audioTracks?: Array<{ bitrateKbps?: number | null }> } | null} mediaInfo
 * @returns {string[]}
 */
export function missingDecodeInputs(mediaInfo) {
  const missing = [];
  if (!(Number(mediaInfo?.width) > 0) || !(Number(mediaInfo?.height) > 0)) {
    missing.push("size");
  }
  if (sourcePictureBitrateKbps(mediaInfo) === null) {
    missing.push("bitrate");
  }
  return missing;
}

/**
 * What decoding this source costs per second of it, and which measurement of
 * this host applies.
 *
 * The codec and bit depth travel with the rates because they decide WHICH
 * measurement applies: the model is fitted per codec family, and a video that
 * has to be re-encoded is by definition one the browser could not play — HEVC,
 * 10-bit — which is exactly where H.264 constants are wrong. The rate is the
 * picture's own ({@link sourcePictureRate}): the clips the model is fitted on
 * are read by their video stream's rate.
 *
 * @param {{ width: number | null, height: number | null, fps: number | null, bitrateKbps: number | null, videoBitrateKbps?: number | null, audioTracks?: Array<{ bitrateKbps?: number | null }>, codec?: string | null, bitDepth?: number | null } | null} mediaInfo
 * @returns {{ megapixelsPerSecond: number, megabitsPerSecond: number, codec: string, bitDepth: number | null } | null}
 */
export function sourceDecodeCharacteristics(mediaInfo) {
  if (missingDecodeInputs(mediaInfo).length > 0 || !(Number(mediaInfo.fps) > 0)) {
    return null;
  }
  const width = Number(mediaInfo.width);
  const height = Number(mediaInfo.height);
  const fps = Number(mediaInfo.fps);
  const kbps = sourcePictureBitrateKbps(mediaInfo);
  const depth = Number(mediaInfo?.bitDepth);
  return {
    megapixelsPerSecond: (width * height * fps) / 1e6,
    megabitsPerSecond: kbps / 1000,
    codec: typeof mediaInfo?.codec === "string" ? mediaInfo.codec : "",
    bitDepth: Number.isFinite(depth) && depth > 0 ? depth : null
  };
}

/** Where a picture rate was taken from, most exact first. */
export const PICTURE_RATE_SOURCE = Object.freeze({
  TRACK: "the picture track's own rate",
  FILE_MINUS_AUDIO: "the file's rate minus every soundtrack's",
  FILE_BOUND: "bounded by the whole file's rate"
});

/**
 * The source picture's average rate, and where it came from.
 *
 * 1. the picture track's own rate, where the container states it per track —
 *    MP4 counts it from the sizes of its samples, Matroska carries it in the
 *    track's statistics tags;
 * 2. otherwise the whole file's rate minus every soundtrack's stated rate;
 * 3. otherwise the whole file's rate. The picture is part of the file, so its
 *    average cannot be larger: this is an upper bound, not a guess, and it
 *    errs towards a heavier load. It is used where a soundtrack states no
 *    average — before torrent-tv/meta#169 that made the picture unknown, and
 *    every MP4 and Matroska file with sound was refused on a measured link.
 *
 * @param {{ bitrateKbps?: number | null, videoBitrateKbps?: number | null, audioTracks?: Array<{ bitrateKbps?: number | null }> } | null} mediaInfo
 * @returns {{ kbps: number, source: string } | null} Null when not even the
 *   file's rate is known.
 */
export function sourcePictureRate(mediaInfo) {
  const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
  if (positive(mediaInfo?.videoBitrateKbps)) {
    return { kbps: Math.round(Number(mediaInfo.videoBitrateKbps)), source: PICTURE_RATE_SOURCE.TRACK };
  }
  const totalKbps = Number(mediaInfo?.bitrateKbps);
  if (!positive(totalKbps)) {
    return null;
  }
  const audioTracks = Array.isArray(mediaInfo?.audioTracks) ? mediaInfo.audioTracks : null;
  if (audioTracks && audioTracks.every((track) => positive(track?.bitrateKbps))) {
    const pictureKbps = totalKbps - audioTracks.reduce((sum, track) => sum + Number(track.bitrateKbps), 0);
    if (pictureKbps > 0) {
      return { kbps: Math.round(pictureKbps), source: PICTURE_RATE_SOURCE.FILE_MINUS_AUDIO };
    }
  }
  return { kbps: Math.round(totalKbps), source: PICTURE_RATE_SOURCE.FILE_BOUND };
}

/**
 * The source picture's average rate in kbit/s, or null while not even the
 * file's rate is known ({@link sourcePictureRate}).
 *
 * @param {object | null} mediaInfo
 * @returns {number | null}
 */
export function sourcePictureBitrateKbps(mediaInfo) {
  return sourcePictureRate(mediaInfo)?.kbps ?? null;
}

export class SourceFile {
  /**
   * @param {object} params
   * @param {string} params.sourceKey - The registry's key for the torrent.
   * @param {number} params.fileIndex - Zero-based index of the file in it.
   * @param {string} [params.name] - The file's own name, for log lines.
   */
  constructor({ sourceKey, fileIndex, name = "" }) {
    this.sourceKey = String(sourceKey ?? "");
    this.fileIndex = Number.isFinite(fileIndex) ? Number(fileIndex) : 0;
    this.givenName = typeof name === "string" ? name.trim() : "";
    /**
     * What a probe of this file said. Null until one has answered — a cold
     * torrent has no header yet, and "not read" is not the same as "zero".
     *
     * @type {object | null}
     */
    this.media = null;
  }

  /**
   * The key every cache about this file is keyed by.
   *
   * @returns {string}
   */
  get key() {
    return `${this.sourceKey}:${this.fileIndex}`;
  }

  /**
   * What to call this file in a log line. A file with no name is named by its
   * index, so a line is never about a nameless thing.
   *
   * @returns {string}
   */
  get name() {
    return this.givenName.length > 0 ? this.givenName : `file#${this.fileIndex}`;
  }

  /**
   * Take in what a reading of this file returned.
   *
   * Readings are MERGED rather than replaced, because there is more than one
   * reader and they answer about different things: ffmpeg's banner states the
   * frame size, the frame rate and the bitrate, while the container's own
   * header states where its timeline begins — and a sidecar soundtrack is read
   * for that one field alone. Replacing would mean the second reader erasing
   * what the first found.
   *
   * Called again whenever a fresher reading arrives: on a cold torrent the
   * first answer can be missing the duration, and the second is what has it.
   *
   * @param {object | null} mediaInfo
   * @returns {this}
   */
  learn(mediaInfo) {
    if (mediaInfo && typeof mediaInfo === "object") {
      this.media = { ...(this.media ?? {}), ...mediaInfo };
    }
    return this;
  }

  /** @returns {number | null} */
  get width() {
    const value = Number(this.media?.width);
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /** @returns {number | null} */
  get height() {
    const value = Number(this.media?.height);
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /** @returns {number | null} */
  get fps() {
    const value = Number(this.media?.fps);
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /** @returns {boolean} */
  get isHdr() {
    return this.media?.isHdr === true;
  }

  /**
   * Where this file's own timeline begins. Zero when nothing said otherwise —
   * which is what a container that states no start time means.
   *
   * @returns {number}
   */
  get startTime() {
    const value = Number(this.media?.startTime);
    return Number.isFinite(value) ? value : 0;
  }

  /** @returns {number | null} */
  get durationSeconds() {
    const value = Number(this.media?.durationSeconds);
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  /** @returns {boolean} */
  get hasDuration() {
    return this.durationSeconds !== null;
  }

  /**
   * How many streams of each kind ffmpeg's own banner said this file carries.
   * The one place the file says what it has, and what tells a failed run whose
   * fault it was: an audio index past the end of the list is ours, no streams
   * at all is the file's.
   *
   * @returns {object | null}
   */
  get streamCounts() {
    return this.media?.streamCounts ?? null;
  }

  /**
   * What decoding this file costs per second, or null while its facts are
   * incomplete.
   *
   * @returns {{ megapixelsPerSecond: number, megabitsPerSecond: number, codec: string, bitDepth: number | null } | null}
   */
  get decode() {
    return sourceDecodeCharacteristics(this.media);
  }

  /**
   * What this file does not state that its decoding cost is priced on
   * (`missingDecodeInputs`): empty exactly when {@link SourceFile#decode} is not null.
   *
   * @returns {string[]}
   */
  get missingDecode() {
    return missingDecodeInputs(this.media);
  }

  /** The measured source rate does not require decoded-frame characteristics. */
  get megabitsPerSecond() {
    const kbps = Number(this.media?.bitrateKbps);
    return Number.isFinite(kbps) && kbps > 0 ? kbps / 1000 : null;
  }

  /** The source picture's average rate, or null until the file's rate is known. */
  get pictureKbps() {
    return sourcePictureBitrateKbps(this.media);
  }

  /**
   * The source picture's average rate with where it came from, for log lines.
   *
   * @returns {{ kbps: number, source: string } | null}
   */
  get pictureRate() {
    return sourcePictureRate(this.media);
  }

  /**
   * The address this proxy's own HTTP serves this file at.
   *
   * The base URL is a parameter because where this proxy listens is not a
   * property of a film. `session` travels with it so the stream route can count
   * the bytes it delivers against a session — that count is what tells a
   * waiting browser the proxy is alive while nothing has been encoded yet,
   * since the encoder's own progress cannot move before its first frame is
   * decoded.
   *
   * @param {string} baseUrl - This proxy's own base, e.g. `http://127.0.0.1:9090`.
   * @param {{ sessionId?: string }} [options]
   * @returns {URL}
   */
  streamUrl(baseUrl, { sessionId = "" } = {}) {
    const url = new URL("/stream", `${baseUrl}/`);
    url.searchParams.set("sourceKey", this.sourceKey);
    if (sessionId.length > 0) {
      url.searchParams.set("session", sessionId);
    }
    url.searchParams.set("fileIndex", String(this.fileIndex));
    return url;
  }
}

/**
 * The source files this proxy holds, one per file.
 *
 * Keyed by the torrent and the index inside it, which is the only pair that
 * identifies a file — and the same key every cache about a file already used,
 * spelled once here instead of at twenty call sites.
 */
export class SourceFiles {
  /** @type {Map<string, SourceFile>} */
  #byKey = new Map();

  /**
   * @param {string} sourceKey
   * @param {number} fileIndex
   * @returns {string}
   */
  static keyFor(sourceKey, fileIndex) {
    return `${sourceKey}:${fileIndex}`;
  }

  /**
   * The file with this key, made if it is not held yet.
   *
   * @param {string} sourceKey
   * @param {number} fileIndex
   * @param {string} [name]
   * @returns {SourceFile}
   */
  get(sourceKey, fileIndex, name = "") {
    const key = SourceFiles.keyFor(sourceKey, fileIndex);
    let file = this.#byKey.get(key);
    if (!file) {
      file = new SourceFile({ sourceKey, fileIndex, name });
      this.#byKey.set(key, file);
    } else if (name.length > 0 && file.givenName.length === 0) {
      // A name learned later is still this file's name. The first caller is
      // sometimes a route that has an index and no name.
      file.givenName = name.trim();
    }
    return file;
  }

  /**
   * @param {string} key
   * @returns {SourceFile | null}
   */
  peek(key) {
    return this.#byKey.get(key) ?? null;
  }

  /**
   * Drop every file nobody names any more.
   *
   * A file holds a handle and one probe result — a few dozen numbers — so it is
   * kept for as long as anything refers to it and dropped in one sweep rather
   * than reference-counted. What must NOT happen is dropping one while a
   * session still points at it: the facts would be read again, and a cold
   * torrent would answer differently the second time.
   *
   * Held by the OBJECT rather than by its key, the same way the timelines and
   * the outputs are swept: what must survive is what a live session points at,
   * and that is a reference, not a string that happens to match one.
   *
   * @param {Set<SourceFile>} filesInUse
   * @returns {number} How many were dropped.
   */
  forgetUnused(filesInUse) {
    let dropped = 0;
    for (const [key, file] of [...this.#byKey.entries()]) {
      if (!filesInUse.has(file)) {
        this.#byKey.delete(key);
        dropped += 1;
      }
    }
    return dropped;
  }

  /** @returns {number} */
  get size() {
    return this.#byKey.size;
  }
}
