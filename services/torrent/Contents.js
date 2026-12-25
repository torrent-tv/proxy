/**
 * @file WHAT IS IN ONE TORRENT — its files, which of them carry a picture, and
 * which files belong to which picture.
 *
 * The torrent's own statement about itself, held instead of recomputed. The
 * pairing rules already lived beside this file, as functions; what did not
 * exist was anywhere to keep their answer, so every caller worked it out again
 * — the warm-up on one path and the playback plan on another, over the same
 * list, several times per opened film.
 *
 * It is a class rather than a set of functions because the fact it holds passes
 * the test this project uses for that: the composition is born with the file
 * list, dies with the record of the torrent, and is addressed by one name.
 *
 * **What it must NOT hold**, and the boundary is the point:
 *
 *  - nothing about a FILM. A poster, a title, a description are answers from a
 *    third party about an identity, and that identity comes from a file's own
 *    bytes rather than from the torrent's list of names. They are keyed by the
 *    picture's file, arrive late or not at all, and must never delay playback.
 *    What IS held is what the names state — an episode marker in the release's
 *    own numbering — because that is a fact of this list and of nothing else;
 *    which episode of the show a file really is is answered elsewhere;
 *  - no reference to another layer. Not a container, whose life is a file's and
 *    which reads bytes; not a priority map, which is built from viewers and
 *    lives above this; not a viewer. What leaves here is plain values — indices
 *    into the torrent's own list — and whoever takes them holds nothing of this
 *    object.
 *
 * Exact `sample`/`samples` words in a file or folder exclude an example clip.
 * A video named exactly after an identified release group is its promo. Other
 * words such as `making`, file sizes and guessed group names exclude nothing.
 * Extension classifications are provisional until a completed media read
 * reports whether the file carries video. This object owns every revision.
 * Nothing here reads bytes, waits on the swarm or knows about ffmpeg.
 */

import { readEpisodeMarker } from "./episode-naming.js";
import {
  AUDIO_SIDECAR_EXTENSIONS,
  IMAGE_SIDECAR_EXTENSIONS,
  SUBTITLE_SIDECAR_EXTENSIONS,
  VIDEO_FILE_EXTENSIONS,
  extensionOf,
  matchSidecarsOfVideos,
  splitTorrentPath
} from "./files.js";

/**
 * One picture of a torrent, with the files that belong to it.
 *
 * @typedef {object} TorrentItem
 * @property {number} fileIndex - Index of the picture in the torrent's own list.
 * @property {string} name - Its file name, extension included.
 * @property {string[]} folders - The folders above it, relative to the torrent root.
 * @property {string} relativePath - Both of those as one path.
 * @property {number} length - Bytes.
 * @property {import("./files.js").SidecarFile[]} audio - Soundtracks beside it.
 * @property {import("./files.js").SidecarFile[]} subtitles - Subtitle files beside it.
 * @property {import("./files.js").SidecarFile[]} images - Contact sheets and covers.
 * @property {import("./episode-naming.js").EpisodeMarker | null} episode - Which
 *   episode its name says it is, in the release's own numbering.
 */

/**
 * What the pictures of a torrent are, taken together.
 *
 * - `single` — one picture;
 * - `series` — at least two pictures carry an episode marker and every stated
 *   show name agrees. Pictures without a marker stay in it: a special or an
 *   extra is still part of the release, it just cannot be numbered;
 * - `undetermined` — anything else. Pictures without markers are a lack of
 *   information, not proof of a collection of different films, so nothing is
 *   concluded about the release as a whole.
 *
 * @typedef {"single" | "series" | "undetermined"} ContentsShape
 */

/**
 * One file of a torrent that belongs to no picture.
 *
 * @typedef {object} TorrentLeftover
 * @property {number} fileIndex
 * @property {string} name
 * @property {string[]} folders
 * @property {string} relativePath
 * @property {number} length
 */

/**
 * Files in the order a person reads them: by folder, then by name, with runs of
 * digits compared as numbers.
 *
 * A torrent's own order is whatever the tool that made it chose, and it is
 * routinely by size — one measured release lists its episodes 08, 06, 07, 01,
 * 02, 10. Nothing downstream depends on the position: every item carries the
 * torrent's own index, and that is what a file is opened by.
 *
 * `numeric` is what makes 2 come before 10; comparing the strings would put
 * "10" before "2".
 *
 * @param {{ relativePath: string }} left
 * @param {{ relativePath: string }} right
 * @returns {number}
 */
function inReadingOrder(left, right) {
  return left.relativePath.localeCompare(right.relativePath, undefined, {
    numeric: true,
    sensitivity: "base"
  });
}

/**
 * A show name reduced to what two spellings of it share: bracketed tags (the
 * release group) removed, letters and digits only, case folded.
 *
 * @param {string} text
 * @returns {string}
 */
function showKey(text) {
  return String(text ?? "")
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export class TorrentContents {
  #files;
  #name;
  #releaseGroup;
  #videoFacts = new Map();
  /** @type {TorrentItem[]} */
  #items = [];

  /** Which item a file belongs to, as its picture or as one of its parts. @type {Map<number, TorrentItem>} */
  #itemByFile = new Map();

  /** How many files carry a picture. @type {number} */
  #videoCount = 0;

  /** @type {TorrentLeftover[]} */
  #leftovers = [];

  /** Every file as this class reads it, in the torrent's own order. @type {object[]} */
  #described = [];

  /**
   * @param {object} params
   * @param {Array<{ path?: string, name?: string, length?: number }>} params.files -
   *   The torrent's own list, in its own order.
   * @param {string} [params.name] - The torrent's name, which WebTorrent
   *   prefixes to every path in a multi-file torrent.
   */
  constructor({ files, name = "", releaseGroup = "" }) {
    this.#files = Array.isArray(files) ? files : [];
    this.#name = name;
    this.#releaseGroup = releaseGroup;
    this.#rebuild();
  }

  /** A completed track read replaces the provisional extension classification. */
  noteVideo(fileIndex, hasVideo) {
    if (!Number.isSafeInteger(fileIndex) || !this.#files[fileIndex] || typeof hasVideo !== "boolean") return false;
    if (this.#videoFacts.get(fileIndex) === hasVideo) return false;
    this.#videoFacts.set(fileIndex, hasVideo);
    const file = this.#described[fileIndex];
    if (file.isVideo === hasVideo) {
      // Items and leftovers follow from what the files are, and that is as it was.
      file.provisional = false;
    } else {
      this.#rebuild();
    }
    return true;
  }

  /** Only an explicitly identified release group may exclude its own promo. */
  noteReleaseGroup(group) {
    if (typeof group !== "string" || this.#releaseGroup === group) return false;
    this.#releaseGroup = group;
    this.#rebuild();
    return true;
  }

  #rebuild() {
    const list = this.#files;
    const name = this.#name;
    this.#items = [];
    this.#itemByFile.clear();
    const described = list.map((file, fileIndex) => {
      const { folders, name: fileName } = splitTorrentPath(file?.path ?? file?.name ?? "", name);
      const stem = fileName.slice(0, fileName.length - extensionOf(fileName).length);
      const sample = [...folders, stem].some((part) => /(?:^|[^\p{L}\p{N}])samples?(?:$|[^\p{L}\p{N}])/iu.test(part));
      const promo = Boolean(this.#releaseGroup) && stem.toLowerCase() === this.#releaseGroup.toLowerCase();
      return {
        fileIndex,
        name: fileName,
        folders,
        relativePath: [...folders, fileName].join("/"),
        length: Number.isFinite(file?.length) ? file.length : 0,
        isVideo: this.#videoFacts.get(fileIndex) ?? VIDEO_FILE_EXTENSIONS.has(extensionOf(fileName)),
        provisional: !this.#videoFacts.has(fileIndex),
        excludedReason: sample ? "sample" : promo ? "release-group-promo" : null
      };
    });
    this.#described = described;
    const videos = described.filter((file) => file.isVideo && !file.excludedReason).sort(inReadingOrder);
    this.#videoCount = videos.length;
    const matched = matchSidecarsOfVideos({
      files: list,
      videoIndices: videos.map((file) => file.fileIndex),
      torrentName: name,
      videoCount: this.#videoCount
    });

    const claimed = new Set();
    for (const [position, file] of videos.entries()) {
      const { audio, subtitles, images } = matched[position];
      /** @type {TorrentItem} */
      const item = {
        fileIndex: file.fileIndex,
        name: file.name,
        folders: file.folders,
        relativePath: file.relativePath,
        length: file.length,
        audio,
        subtitles,
        images,
        episode: readEpisodeMarker({ name: file.name, folders: file.folders })
      };
      this.#items.push(item);
      claimed.add(file.fileIndex);
      this.#itemByFile.set(file.fileIndex, item);
      for (const part of [...audio, ...subtitles, ...images]) {
        claimed.add(part.fileIndex);
        // A part paired with two pictures is answered for by the first that
        // took it, which in this order is the earlier episode. Both items keep
        // it in their own lists, because both genuinely offer it; this map
        // answers the other question — which picture to fetch it beside — and
        // there one answer is what stops it being fetched twice.
        if (!this.#itemByFile.has(part.fileIndex)) {
          this.#itemByFile.set(part.fileIndex, item);
        }
      }
    }

    this.#leftovers = described
      .filter((file) => !claimed.has(file.fileIndex))
      .sort(inReadingOrder)
      .map((file) => ({
        fileIndex: file.fileIndex,
        name: file.name,
        folders: file.folders,
        relativePath: file.relativePath,
        length: file.length
      }));
  }

  /**
   * Every picture of this torrent with what belongs to it, in reading order.
   *
   * @returns {TorrentItem[]}
   */
  get items() {
    return this.#items;
  }

  /**
   * What the pictures are taken together — one film, a series, or not known.
   *
   * @returns {ContentsShape}
   */
  get shape() {
    if (this.#items.length === 1) {
      return "single";
    }
    const marked = this.#items.filter((item) => item.episode !== null);
    if (marked.length < 2) {
      return "undetermined";
    }
    // Two differently named shows under one torrent are two works, whatever
    // their numbers say. Only the names that state a show are compared.
    const shows = new Set(
      marked
        .map((item) => showKey(item.episode.showHint))
        .filter((key) => key.length > 0)
    );
    return shows.size <= 1 ? "series" : "undetermined";
  }

  /**
   * How many files of this torrent carry a picture.
   *
   * @returns {number}
   */
  get videoCount() {
    return this.#videoCount;
  }

  /**
   * Files that belong to no picture: the release's own notes, a screenshot pack
   * matched to nothing, anything a torrent carries beside its films.
   *
   * @returns {TorrentLeftover[]}
   */
  get leftovers() {
    return this.#leftovers;
  }

  /**
   * WHAT THIS FILE IS, by its name alone.
   *
   * The one place the question is answered for the whole product: the browser
   * used to answer it again, twice — a list of extensions in its torrent parser
   * and a second, shorter pair inside its picker — and the three had already
   * diverged.
   *
   * @param {number} fileIndex
   * @returns {"video" | "audio" | "subtitle" | "image" | "other"}
   */
  kindOf(fileIndex) {
    const file = this.#described[fileIndex];
    if (!file) {
      return "other";
    }
    if (file.isVideo) {
      return "video";
    }
    const extension = extensionOf(file.name);
    if (AUDIO_SIDECAR_EXTENSIONS.has(extension)) {
      return "audio";
    }
    if (SUBTITLE_SIDECAR_EXTENSIONS.has(extension)) {
      return "subtitle";
    }
    if (IMAGE_SIDECAR_EXTENSIONS.has(extension)) {
      return "image";
    }
    return "other";
  }

  /**
   * Every file of the torrent, in the order a person reads them, with what each
   * one is and where it sits.
   *
   * What the browser is given: it shows this list and asks nothing about the
   * names itself.
   *
   * @returns {{ fileIndex: number, name: string, relativePath: string, length: number, kind: string }[]}
   */
  files() {
    return [...this.#described]
      .sort(inReadingOrder)
      .map((file) => ({
        fileIndex: file.fileIndex,
        name: file.name,
        relativePath: file.relativePath,
        length: file.length,
        kind: this.kindOf(file.fileIndex),
        provisional: file.provisional,
        excludedReason: file.isVideo ? file.excludedReason : null
      }));
  }

  /**
   * The item this file belongs to — as its picture, or as one of its parts.
   *
   * @param {number} fileIndex
   * @returns {TorrentItem | null}
   */
  itemOf(fileIndex) {
    return this.#itemByFile.get(fileIndex) ?? null;
  }

  /**
   * The files beside one picture that belong to it, in three groups.
   *
   * The shape the warm-up and the playback plan each worked out for themselves,
   * answered from what was decided once, at construction.
   *
   * @param {number} fileIndex - The picture's index in the torrent.
   * @returns {{ audio: import("./files.js").SidecarFile[], subtitles: import("./files.js").SidecarFile[], images: import("./files.js").SidecarFile[] }}
   */
  sidecarsOf(fileIndex) {
    const item = this.#itemByFile.get(fileIndex);
    if (!item || item.fileIndex !== fileIndex) {
      return { audio: [], subtitles: [], images: [] };
    }
    return { audio: item.audio, subtitles: item.subtitles, images: item.images };
  }
}

/** What has been worked out per torrent, and from how many files. @type {WeakMap<object, { contents: TorrentContents, fileCount: number }>} */
const byTorrent = new WeakMap();

/**
 * What is in this torrent, worked out once.
 *
 * Found from the torrent itself, in the shape the piece store and the demand
 * register already use, because the same instance is wanted by callers that
 * have no way to hand it to one another.
 *
 * A torrent added from a magnet has no files until its metadata arrives, so the
 * answer is rebuilt when the list changes size — which it does exactly once,
 * from nothing to everything.
 *
 * @param {{ files?: unknown[], name?: string }} torrent
 * @returns {TorrentContents}
 */
export function contentsOf(torrent) {
  const files = Array.isArray(torrent?.files) ? torrent.files : [];
  const held = byTorrent.get(torrent);
  if (held && held.fileCount === files.length) {
    return held.contents;
  }
  const contents = new TorrentContents({
    files,
    name: typeof torrent?.name === "string" ? torrent.name : "",
    releaseGroup: typeof torrent?.releaseGroup === "string" ? torrent.releaseGroup : ""
  });
  byTorrent.set(torrent, { contents, fileCount: files.length });
  return contents;
}
