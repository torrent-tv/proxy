import { stripTrailingNuls } from "./container-text.js";
import { Container } from "./Container.js";
import { VideoTrack } from "../tracks/VideoTrack.js";
import { AudioTrack } from "../tracks/AudioTrack.js";
import { readAsfData, readAsfPacketTime, readAsfPackets, readAsfWindow, WINDOW_LEAD_SECONDS, WINDOW_SEARCH_SECONDS } from "./asf-packets.js";
import { BytesUnavailable, isUnavailable } from "./unavailable.js";
import { RetainedReads } from "./RetainedReads.js";
import { FPS_SOURCE } from "./picture-rate.js";
import { Statement } from "../../../utils/own-words.js";

const HEADER = "3026b2758e66cf11a6d900aa0062ce6c";
const FILE = "a1dcab8c47a9cf118ee400c00c205365";
const STREAM = "9107dcb7b7a9cf118ee600c00c205365";
const EXTENSION = "b503bf5f2ea9cf118ee300c00c205365";
const EXTENDED_STREAM = "cba5e61472c632438399a96952065b5a";
const LANGUAGES = "7c4346a9efe0fc4bb229393ede415c85";
const AUDIO = "409e69f84d5bcf11a8fd00805f5c442b";
const VIDEO = "c0ef19bc4d5bcf11a8fd00805f5c442b";
const ENCRYPTION = new Set(["fbb3112223bdd211b4b700a0c955fc6e", "14e68a292226174cb935dae07e9e28c9"]);
const VIDEO_CODECS_WITHOUT_COPYABLE_BROWSER_OUTPUT = new Set(["WMV1", "WMV2", "WMV3", "WMVA", "WMVP", "WVC1"]);
const AUDIO_CODECS = new Map([[1, "pcm_s16le"], [0x55, "mp3"], [0xff, "aac"],
  [0x160, "wmav1"], [0x161, "wmav2"], [0x162, "wmapro"], [0x163, "wmalossless"], [0x2000, "ac3"]]);

/** ASF declarations are bounded objects, read without fetching source packets. */
export class AsfContainer extends Container {
  #tracks = null;
  #info = null;
  #header = null;
  #objects = [];
  #offset = 30;
  #packets = null;
  #packetState = {};
  #startRead = false;
  #duration = null;
  #declarations = null;
  /** The fixed-length data packets, false where packets cannot be found by number, null before the Data Object is read. */
  #data = null;
  /** Send times of the packets read by number. @type {Map<number, number>} */
  #sent = new Map();

  get formatName() { return "asf"; }
  packetIndexBytes() {
    return (this.#packets?.allocatedBytes() ?? 0) +
      [...(this.#packetState.frames?.values() ?? [])].reduce((sum, records) => sum + records.allocatedBytes, 0);
  }
  static detect(head) { return head.length >= 16 && head.subarray(0, 16).toString("hex") === HEADER; }

  async #readHeader(readRange = this.readRange) {
    if (this.#info) return;
    this.#declarations ??= new RetainedReads(this.packetMemory);
    if (!this.#header) {
      const bytes = await readRange(0, 29);
      if (!AsfContainer.detect(bytes) || bytes[28] !== 1 || bytes[29] !== 2) throw new Statement("ASF header is invalid.");
      const size = Number(bytes.readBigUInt64LE(16));
      const count = bytes.readUInt32LE(24);
      if (!Number.isSafeInteger(size) || size < 30 || size > this.fileSize || count * 24 > size - 30) {
        throw new Statement("ASF header object sizes exceed the file.");
      }
      this.#header = { size, count };
    }
    while (this.#objects.length < this.#header.count) {
      const head = await readRange(this.#offset, this.#offset + 23);
      const size = Number(head.readBigUInt64LE(16));
      if (!Number.isSafeInteger(size) || size < 24 || this.#offset + size > this.#header.size) {
        throw new Statement("ASF child object exceeds its header.");
      }
      const guid = head.subarray(0, 16).toString("hex");
      if (ENCRYPTION.has(guid)) throw new Statement("ASF media is encrypted.");
      const bytes = [FILE, STREAM, EXTENSION, EXTENDED_STREAM, LANGUAGES].includes(guid)
        ? await this.#declarations.read(this.#offset + 24, this.#offset + size - 1, readRange) : null;
      this.#objects.push({ guid, bytes });
      this.#offset += size;
    }
    const objects = [...this.#objects];
    for (const object of this.#objects) {
      if (object.guid !== EXTENSION) continue;
      const bytes = object.bytes;
      if (bytes.length < 22) throw new Statement("ASF header extension is truncated.");
      const end = 22 + bytes.readUInt32LE(18);
      if (end > bytes.length) throw new Statement("ASF header extension length is invalid.");
      for (let at = 22; at < end;) {
        if (at + 24 > end) throw new Statement("ASF extension object is truncated.");
        const size = Number(bytes.readBigUInt64LE(at + 16));
        if (!Number.isSafeInteger(size) || size < 24 || at + size > end) throw new Statement("ASF extension object size is invalid.");
        const guid = bytes.subarray(at, at + 16).toString("hex");
        if (ENCRYPTION.has(guid)) throw new Statement("ASF media is encrypted.");
        objects.push({ guid, bytes: bytes.subarray(at + 24, at + size) });
        at += size;
      }
    }
    const properties = objects.find(object => object.guid === FILE)?.bytes;
    if (!properties || properties.length < 80) throw new Statement("ASF file properties are absent or truncated.");
    const duration = Number(properties.readBigUInt64LE(40)) / 1e7;
    const preroll = Number(properties.readBigUInt64LE(56)) / 1000;
    const streaming = (properties.readUInt32LE(64) & 1) !== 0;
    const tracks = [];
    const counts = { video: 0, audio: 0 };
    for (const object of objects) {
      if (object.guid !== STREAM) continue;
      const bytes = object.bytes;
      if (bytes.length < 54) throw new Statement("ASF stream properties are truncated.");
      const type = bytes.subarray(0, 16).toString("hex");
      const flags = bytes.readUInt16LE(48);
      if (flags & 0x8000) throw new Statement("ASF stream is encrypted.");
      const number = flags & 0x7f;
      if (!number || tracks.some(track => track.trackNumber === number)) throw new Statement("ASF stream number is invalid.");
      const length = bytes.readUInt32LE(40);
      if (54 + length > bytes.length) throw new Statement("ASF codec declaration is truncated.");
      const data = bytes.subarray(54, 54 + length);
      const base = { trackNumber: number, isEnabled: true, isDefault: false, declaresDefault: false };
      if (type === VIDEO) {
        if (data.length < 51) throw new Statement("ASF video format is truncated.");
        const bitmapSize = data.readUInt32LE(11);
        if (bitmapSize < 40 || 11 + bitmapSize > data.length) throw new Statement("ASF bitmap format size is invalid.");
        const codecId = data.toString("latin1", 27, 31);
        const track = new VideoTrack({ ...base, declaredIndex: counts.video++, codecId,
          width: Math.abs(data.readInt32LE(15)), height: Math.abs(data.readInt32LE(19)),
          codecPrivateB64: data.subarray(51, 11 + bitmapSize).toString("base64") });
        track.matroskaCodecId = "V_MS/VFW/FOURCC";
        track.matroskaCodecPrivateB64 = data.subarray(11).toString("base64");
        tracks.push(track);
      } else if (type === AUDIO) {
        if (data.length < 16) throw new Statement("ASF audio format is truncated.");
        const tag = data.readUInt16LE(0);
        const extraLength = data.length >= 18 ? data.readUInt16LE(16) : 0;
        if (extraLength + 18 > data.length && extraLength > 0) throw new Statement("ASF audio codec settings are truncated.");
        const track = new AudioTrack({ ...base, declaredIndex: counts.audio++, codecId: AUDIO_CODECS.get(tag) ?? `wave:${tag}`,
          channels: data.readUInt16LE(2), samplingFrequency: data.readUInt32LE(4),
          codecPrivateB64: data.subarray(18, 18 + extraLength).toString("base64") });
        track.matroskaCodecId = "A_MS/ACM";
        track.matroskaCodecPrivateB64 = (data.length === 16
          ? Buffer.concat([data, Buffer.alloc(2)]) : data).toString("base64");
        tracks.push(track);
      }
    }
    const languages = [];
    for (const object of objects.filter(object => object.guid === LANGUAGES)) {
      const bytes = object.bytes;
      if (bytes.length < 2) throw new Statement("ASF language list is truncated.");
      let at = 2;
      for (let index = 0; index < bytes.readUInt16LE(0); index++) {
        if (at >= bytes.length) throw new Statement("ASF language entry is truncated.");
        const length = bytes[at++];
        if (length % 2 || at + length > bytes.length) throw new Statement("ASF language entry length is invalid.");
        languages.push(stripTrailingNuls(bytes.toString("utf16le", at, at + length)));
        at += length;
      }
    }
    for (const object of objects.filter(object => object.guid === EXTENDED_STREAM)) {
      const bytes = object.bytes;
      if (bytes.length < 64) throw new Statement("ASF extended stream properties are truncated.");
      const track = tracks.find(track => track.trackNumber === bytes.readUInt16LE(48));
      if (!track) throw new Statement("ASF extended properties name an undeclared stream.");
      const durationTicks = Number(bytes.readBigUInt64LE(52));
      if (!Number.isSafeInteger(durationTicks)) throw new Statement("ASF average frame duration exceeds its integer range.");
      if (durationTicks > 0) {
        track.averageFrameDurationSeconds = durationTicks / 1e7;
        if (track.type === "video") {
          track.fps = 1e7 / durationTicks;
          track.fpsSource = FPS_SOURCE.CONTAINER_HEADER;
        }
      }
      const language = languages[bytes.readUInt16LE(50)];
      if (language) {
        track.language = language;
        track.languageBcp47 = language;
        track.declaresLanguage = true;
        track.languageSource = "bcp47";
      }
      let at = 64;
      for (let index = 0; index < bytes.readUInt16LE(60); index++) {
        if (at + 4 > bytes.length) throw new Statement("ASF stream name is truncated.");
        const length = bytes.readUInt16LE(at + 2);
        if (length % 2 || at + 4 + length > bytes.length) throw new Statement("ASF stream name length is invalid.");
        if (!track.name) track.name = stripTrailingNuls(bytes.toString("utf16le", at + 4, at + 4 + length));
        at += 4 + length;
      }
      const extensions = [];
      for (let index = 0; index < bytes.readUInt16LE(62); index++) {
        if (at + 22 > bytes.length) throw new Statement("ASF payload extension declaration is truncated.");
        const length = bytes.readUInt32LE(at + 18);
        if (at + 22 + length > bytes.length) throw new Statement("ASF payload extension information exceeds its object.");
        extensions.push({ id: bytes.subarray(at, at + 16).toString("hex"), size: bytes.readUInt16LE(at + 16) });
        at += 22 + length;
      }
      track.payloadExtensions = extensions;
    }
    this.#tracks = tracks;
    this.#duration = streaming ? null : Math.max(0, duration - preroll);
    this.#info = { format: this.formatName, durationSeconds: streaming ? null : Math.max(0, duration - preroll),
      startTimeSeconds: null, bitrateKbps: properties.readUInt32LE(76) / 1000,
      prerollSeconds: preroll, minimumPacketLength: properties.readUInt32LE(68), packetLength: properties.readUInt32LE(72), dataOffset: this.#header.size };
  }

  async readTracks() { await this.#readHeader(); return this.#tracks; }
  async readMediaInfo() {
    await this.#readHeader();
    if (!this.#startRead && this.#info.dataOffset < this.fileSize && this.#tracks.some(track => track.type === "video")) {
      const first = await readAsfPackets({ readRange: this.readRange, fileSize: this.fileSize,
        tracks: this.#tracks, info: this.#info, firstPicture: true, state: this.#packetState, packetMemory: this.packetMemory });
      this.#info = { ...this.#info, startTimeSeconds: first.startTimeSeconds,
        durationSeconds: this.#duration === null ? null : Math.max(0, this.#duration - (first.startTimeSeconds ?? 0)) };
      this.#startRead = true;
    }
    return this.#info;
  }
  async parseKeyframeIndex() {
    await this.#readHeader();
    const track = this.#tracks.find(track => track.type === "video");
    if (!track) return null;
    // These ASF picture codecs require re-encoding for browser playback. A
    // packet walk cannot help that output, and retaining every packet until the
    // whole file has been scanned competes with the bounded reads that produce
    // its first segments. The output path already places its own keyframes.
    if (VIDEO_CODECS_WITHOUT_COPYABLE_BROWSER_OUTPUT.has(track.codecId.toUpperCase())) {
      return { times: [], tolerance: 0, copyable: false };
    }
    const index = await this.readPacketIndex();
    return { times: index.keyframesOf(track.trackNumber), tolerance: 0 };
  }
  async readPacketIndex(interval, { isCurrent, signal } = {}) {
    const readRange = signal ? (start, end) => this.readRange(start, end, { signal }) : this.readRange;
    if (isCurrent?.() === false) return null;
    await this.#readHeader(readRange);
    if (isCurrent?.() === false) return null;
    if (!this.#packets && Number.isFinite(interval?.from) && Number.isFinite(interval?.to) && interval.to > interval.from) {
      const window = await this.#readWindow(interval, isCurrent, readRange);
      if (isCurrent?.() === false) return null;
      if (window) return window;
    }
    if (isCurrent?.() === false) return null;
    if (!this.#packets) {
      const index = await readAsfPackets({ readRange, fileSize: this.fileSize, tracks: this.#tracks,
        info: { ...this.#info, durationSeconds: this.#duration }, state: this.#packetState, packetMemory: this.packetMemory, isCurrent });
      if (index === null) return null;
      const timeline = this.#tracks.find(track => track.type === "video") ?? this.#tracks.find(track => track.type === "audio");
      const bounds = timeline ? index.boundsOf(timeline.trackNumber) : null;
      if (bounds) {
        this.#info = { ...this.#info, startTimeSeconds: bounds.start,
          durationSeconds: this.#duration === null ? bounds.end - bounds.start : Math.max(0, this.#duration - bounds.start) };
        this.#startRead = true;
      }
      this.#packets = index;
      this.#packetState = {};
    }
    return this.#packets;
  }

  /**
   * The packets of one interval, from a window of the Data Object around it
   * (`readAsfWindow`), or null where its packets cannot be found by number.
   *
   * A payload is presented no earlier than it is sent, and in the files
   * measured a preroll after it (FFmpeg's muxer, 2026-10-23): so the window
   * begins at a packet sent a preroll and `WINDOW_LEAD_SECONDS` before the
   * interval, or up to `WINDOW_SEARCH_SECONDS` earlier. A window that does
   * not reach back to a keyframe of the picture, or to the sound before the
   * interval, is read again from twice as far back, and from the first packet
   * at the latest; which it reaches is checked on what it read, not assumed.
   */
  async #readWindow(interval, isCurrent, readRange = this.readRange) {
    const data = await this.#dataLayout(readRange);
    if (isCurrent?.() === false) return null;
    if (!data) return null;
    const requested = this.#tracks.filter(track => ["video", "audio"].includes(track.type) &&
      (!interval.trackIds?.length || interval.trackIds.includes(track.trackNumber)));
    if (!requested.length) return null;
    const info = { ...this.#info, durationSeconds: this.#duration };
    for (let lead = this.#info.prerollSeconds + WINDOW_LEAD_SECONDS; ; lead *= 2) {
      if (isCurrent?.() === false) return null;
      const sentFrom = interval.from - lead;
      const first = await this.#packetSentBefore(sentFrom, data, interval.to + WINDOW_LEAD_SECONDS, isCurrent, readRange);
      if (isCurrent?.() === false) return null;
      const window = await readAsfWindow({ readRange, data, tracks: this.#tracks, requested, info, first, interval, sentFrom, isCurrent, portionBytes: this.portionBytes });
      if (isCurrent?.() === false) return null;
      if (window.startCovered || first === 0) return window.index;
    }
  }

  /**
   * The Data Object's packets, when each has the length the file declares:
   * the format requires it (the File Properties state one length as both the
   * least and the most), and a packet is then found by its number.
   */
  async #dataLayout(readRange = this.readRange) {
    if (this.#data === null) {
      const data = await readAsfData({ readRange, fileSize: this.fileSize, info: this.#info });
      const length = this.#info.packetLength;
      const fixed = length > 0 && this.#info.minimumPacketLength === length;
      const whole = fixed ? Math.floor((data.end - data.start) / length) : 0;
      const count = data.count > 0 ? Math.min(data.count, whole) : whole;
      this.#data = count > 0 ? { ...data, count, length } : false;
    }
    return this.#data || null;
  }

  /**
   * The number of a packet sent at or before `seconds` and no more than
   * `WINDOW_SEARCH_SECONDS` before it, or of the first packet when that is
   * sent later. Packets are stored in the order they are sent, so the number
   * is guessed between the packets already read on either side, by the file's
   * rate between them, and aimed half that margin early so that a guess near
   * the mark is the answer: a packet is read only where the search stands.
   * After three guesses the search halves what is left.
   *
   * A guessed packet that is not held is said as missing together with the
   * bytes the window from it to `until` is estimated to take, so the swarm is
   * asked for the packet and the window it begins at once.
   */
  async #packetSentBefore(seconds, data, until, isCurrent, readRange = this.readRange) {
    if (isCurrent?.() === false) return null;
    let low = 0, high = data.count, lowSent = await this.#sentAt(0, data, 1, isCurrent, readRange), highSent = this.#duration;
    if (isCurrent?.() === false) return null;
    if (lowSent > seconds) return 0;
    // Past the last packet nothing is sent before the film ends; the last
    // packet itself is read only when the search needs it.
    if (!(highSent > seconds)) {
      high = data.count - 1;
      highSent = await this.#sentAt(high, data, 1, isCurrent, readRange);
      if (highSent <= seconds) return high;
    }
    for (const [number, at] of this.#sent) {
      if (number <= low || number >= high) continue;
      if (at <= seconds) { low = number; lowSent = at; }
      else { high = number; highSent = at; }
    }
    for (let guesses = 0; high - low > 1 && seconds - lowSent > WINDOW_SEARCH_SECONDS; guesses++) {
      if (isCurrent?.() === false) return null;
      const perSecond = (high - low) / (highSent - lowSent);
      const aim = seconds - WINDOW_SEARCH_SECONDS / 2;
      const guess = guesses >= 3 || !(perSecond > 0) ? Math.floor((low + high) / 2) : low + Math.floor((aim - lowSent) * perSecond);
      const probe = Math.min(high - 1, Math.max(low + 1, guess));
      const window = perSecond > 0 ? Math.ceil((until - aim) * perSecond) : 1;
      const at = await this.#sentAt(probe, data, Math.max(1, window), isCurrent, readRange);
      if (isCurrent?.() === false) return null;
      if (at <= seconds) { low = probe; lowSent = at; }
      else { high = probe; highSent = at; }
    }
    return low;
  }

  /**
   * When packet `number` is sent. A packet that is not held is said as
   * missing with the `packets` packets from it.
   */
  async #sentAt(number, data, packets = 1, isCurrent, readRange = this.readRange) {
    if (isCurrent?.() === false) return null;
    if (!this.#sent.has(number)) {
      const at = data.start + number * data.length;
      try {
        this.#sent.set(number, await readAsfPacketTime({ readRange, at, end: data.end, info: this.#info }));
      } catch (error) {
        if (!isUnavailable(error) || packets <= 1) throw error;
        throw new BytesUnavailable(at, Math.min(data.start + data.count * data.length, at + packets * data.length) - 1, 0);
      }
    }
    return isCurrent?.() === false ? null : this.#sent.get(number);
  }
}
