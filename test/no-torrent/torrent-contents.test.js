/**
 * @file What one torrent says is in it: its pictures, what belongs to each, and
 * the order a person reads them in.
 *
 * The fixtures are real releases. `Drifters` ships twelve episodes in the root
 * with a Russian soundtrack per episode under `Rus Sound/` and a subtitle file
 * per episode under `Sub/[group]/`; the single-film shape ships one `.mkv` with
 * a dub whose name has nothing in common with it. Both are the cases the
 * pairing rules beside this were written against, and this file is about what
 * is built ON them — the grouping and the order.
 *
 * Measured on the survey collection, 2026-09-12, and recorded here because it
 * is what says the grouping is not an invention: 134 torrents, 44 of them with
 * more than one picture, 1357 items and 421 files paired to one. Not a single
 * file was paired to two pictures, and in all 1357 the grouping agreed with the
 * per-picture call it replaces.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TorrentContents, contentsOf } from "../../services/torrent/Contents.js";
import {
  AUDIO_SIDECAR_EXTENSIONS,
  IMAGE_SIDECAR_EXTENSIONS,
  SUBTITLE_SIDECAR_EXTENSIONS,
  VIDEO_FILE_EXTENSIONS,
  baseNameOf,
  extensionOf,
  matchSidecarFiles,
  splitTorrentPath
} from "../../services/torrent/files.js";
import { sidecarNaming } from "../../services/torrent/naming.js";
import { assertLinear, forGeneratedTexts } from "./helpers/linear-text.js";

/** What is beside a file that no file belongs to. */
const NOTHING_BESIDE = { audio: [], subtitles: [], images: [] };

test("only exact sample words in video names or folders exclude examples", () => {
  const contents = new TorrentContents({ name: "Film", files: [
    "Film/Film.mkv", "Film/Samples/clip.mkv", "Film/film-sample.mp4",
    "Film/Sampleson.mkv", "Film/Making cash.mkv", "Film/sample2.mkv"
  ].map((path) => ({ path, length: 100 })) });
  assert.deepEqual(contents.items.map((item) => item.fileIndex).sort(), [0, 3, 4, 5]);
  assert.equal(contents.files().find((file) => file.fileIndex === 1).excludedReason, "sample");
});

test("an identified release group excludes only its exact video filename", () => {
  const contents = new TorrentContents({ files: ["Film-GROUP.mkv", "GROUP.mp4", "GROUP extra.mkv"]
    .map((path) => ({ path, length: 100 })) });
  assert.equal(contents.videoCount, 3);
  contents.noteReleaseGroup("GROUP");
  assert.deepEqual(contents.items.map((item) => item.fileIndex).sort(), [0, 2]);
  assert.equal(contents.files().find((file) => file.fileIndex === 1).excludedReason, "release-group-promo");
});

test("track facts revise extension guesses and rebuild the single-film grouping", () => {
  const contents = new TorrentContents({ files: ["Film.mkv", "Music.mp4", "Picture.bin"]
    .map((path) => ({ path, length: 100 })) });
  assert.equal(contents.shape, "undetermined");
  assert.equal(contents.noteVideo(1, false), true);
  assert.equal(contents.shape, "single");
  assert.deepEqual(contents.sidecarsOf(0), NOTHING_BESIDE, "a file that is no sidecar is beside no video");
  assert.equal(contents.noteVideo(2, true), true);
  assert.equal(contents.kindOf(2), "video");
  assert.equal(contents.videoCount, 2);
  assert.equal(contents.noteVideo(2, true), false);
  assert.equal(contents.files().find((file) => file.fileIndex === 2).provisional, false);
});

/**
 * The Drifters torrent, as WebTorrent reports it: every path prefixed with the
 * torrent's own name, and the episodes in the order the tool that made it chose
 * — which is not the order anybody reads them in.
 *
 * @param {number[]} episodes
 * @returns {Array<{ path: string, name: string, length: number }>}
 */
function driftersFiles(episodes) {
  const files = [];
  const push = (relative, length) => {
    const name = relative.slice(relative.lastIndexOf("/") + 1);
    files.push({ path: `Drifters/${relative}`, name, length });
  };
  for (const episode of episodes) {
    const stem = `[HorribleSubs] Drifters - ${String(episode).padStart(2, "0")} [1080p]`;
    push(`Sub/[Stan WarHammer & Nesitach]/${stem}.ass`, 29_000);
    push(`Rus Sound/${stem}.mka`, 30_000_000);
    push(`${stem}.mkv`, 566_000_000);
  }
  return files;
}

test("every picture is an item, with its own sound and subtitles on it", () => {
  const contents = new TorrentContents({ files: driftersFiles([1, 2]), name: "Drifters" });

  assert.equal(contents.videoCount, 2);
  assert.equal(contents.items.length, 2);
  const [first, second] = contents.items;
  assert.match(first.name, / - 01 /);
  assert.match(second.name, / - 02 /);
  const besideFirst = contents.sidecarsOf(first.fileIndex);
  const besideSecond = contents.sidecarsOf(second.fileIndex);
  assert.deepEqual(
    besideFirst.audio.map((file) => file.name),
    ["[HorribleSubs] Drifters - 01 [1080p].mka"]
  );
  assert.deepEqual(
    besideFirst.subtitles.map((file) => file.name),
    ["[HorribleSubs] Drifters - 01 [1080p].ass"]
  );
  // The sound of episode 1 must never appear on the picture of episode 2: the
  // wrong pairing is silent everywhere downstream.
  assert.deepEqual(
    besideSecond.audio.map((file) => file.name),
    ["[HorribleSubs] Drifters - 02 [1080p].mka"]
  );
});

test("items come out in the order a person reads them, not the torrent's own", () => {
  // A real release lists its episodes 08, 06, 07, 01 — the order of whatever
  // tool made the torrent, routinely by size.
  const contents = new TorrentContents({ files: driftersFiles([8, 6, 10, 2]), name: "Drifters" });

  assert.deepEqual(
    contents.items.map((item) => item.name.match(/ - (\d+) /)[1]),
    ["02", "06", "08", "10"]
  );
});

test("runs of digits are compared as numbers, so 2 comes before 10", () => {
  const files = [
    { path: "Show/ep10.mkv", name: "ep10.mkv", length: 9 },
    { path: "Show/ep2.mkv", name: "ep2.mkv", length: 9 }
  ];
  const contents = new TorrentContents({ files, name: "Show" });

  assert.deepEqual(
    contents.items.map((item) => item.name),
    ["ep2.mkv", "ep10.mkv"]
  );
});

test("an item keeps the torrent's own index, whatever order it is read in", () => {
  const contents = new TorrentContents({ files: driftersFiles([8, 2]), name: "Drifters" });

  // Episode 2 is read first and is the fifth file of the torrent.
  assert.equal(contents.items[0].fileIndex, 5);
  assert.equal(contents.items[1].fileIndex, 2);
});

test("what belongs beside one picture is answered for a picture only", () => {
  const contents = new TorrentContents({ files: driftersFiles([1, 2]), name: "Drifters" });
  const [first] = contents.items;

  const beside = contents.sidecarsOf(first.fileIndex);
  assert.deepEqual(beside.audio.map((file) => file.fileIndex), [1]);
  assert.deepEqual(beside.subtitles.map((file) => file.fileIndex), [0]);
  // Asked about a file that is not a picture, the answer is nothing: the question
  // is "what goes beside this picture", and a soundtrack is not one.
  assert.deepEqual(contents.sidecarsOf(beside.audio[0].fileIndex), NOTHING_BESIDE);
});

test("a torrent with one picture takes the dub whose name has nothing in common", () => {
  const files = [
    { path: "Film/Film.2024.1080p.mkv", name: "Film.2024.1080p.mkv", length: 4_000_000_000 },
    { path: "Film/Rus Sound/dub.mka", name: "dub.mka", length: 30_000_000 }
  ];
  const contents = new TorrentContents({ files, name: "Film" });

  assert.equal(contents.items.length, 1);
  assert.deepEqual(
    contents.sidecarsOf(contents.items[0].fileIndex).audio.map((file) => file.name),
    ["dub.mka"]
  );
});

test("a file no rule gives to a video is beside none, and is still listed", () => {
  // `.nfo` is the release's own note and belongs to nothing. A `.txt` would
  // NOT do here: the pairing layer counts it among the subtitle formats, and a
  // torrent with one picture takes every sidecar there is.
  const files = [
    { path: "Film/Film.mkv", name: "Film.mkv", length: 9 },
    { path: "Film/release.nfo", name: "release.nfo", length: 1 },
    { path: "Film/Screens/unrelated.jpg", name: "unrelated.jpg", length: 1 }
  ];
  const contents = new TorrentContents({ files, name: "Film" });

  for (const fileIndex of files.keys()) {
    assert.deepEqual(contents.sidecarsOf(fileIndex), NOTHING_BESIDE, `file ${fileIndex}`);
  }
  assert.deepEqual(
    contents.files().map((file) => file.relativePath),
    ["Film.mkv", "release.nfo", "Screens/unrelated.jpg"]
  );
});

test("a torrent whose metadata has not arrived says it holds nothing", () => {
  const contents = new TorrentContents({ files: [], name: "" });

  assert.deepEqual(contents.items, []);
  assert.deepEqual(contents.files(), []);
  assert.equal(contents.videoCount, 0);
  assert.deepEqual(contents.sidecarsOf(0), NOTHING_BESIDE);
});

test("the answer is worked out once per torrent, and again when its files arrive", () => {
  const torrent = { name: "Drifters", files: [] };

  const empty = contentsOf(torrent);
  assert.equal(contentsOf(torrent), empty, "asking twice must not work it out twice");

  // A magnet has no files until its metadata lands, which happens exactly once.
  torrent.files = driftersFiles([1]);
  const full = contentsOf(torrent);
  assert.notEqual(full, empty);
  assert.equal(full.items.length, 1);
  assert.equal(contentsOf(torrent), full);
});

test("folders order before names, so seasons stay together", () => {
  const files = [
    { path: "Show/Season 2/ep 1.mkv", length: 9 },
    { path: "Show/Season 10/ep 1.mkv", length: 9 },
    { path: "Show/Season 1/ep 2.mkv", length: 9 },
    { path: "Show/Season 1/ep 1.mkv", length: 9 }
  ];
  const contents = new TorrentContents({ files, name: "Show" });

  assert.deepEqual(
    contents.items.map((item) => item.relativePath),
    ["Season 1/ep 1.mkv", "Season 1/ep 2.mkv", "Season 2/ep 1.mkv", "Season 10/ep 1.mkv"]
  );
});

test("every file is described by what it is, in the order a person reads them", () => {
  // What the browser is given. It used to answer this itself — a list of video
  // extensions in its parser and a second, shorter pair inside its picker —
  // against this one, and the three had already diverged.
  const files = [
    { path: "Film/notes.nfo", length: 1 },
    { path: "Film/cover.jpg", length: 2 },
    { path: "Film/film.mkv", length: 9 },
    { path: "Film/Rus Sound/dub.mka", length: 3 },
    { path: "Film/Sub/film.ass", length: 1 }
  ];
  const contents = new TorrentContents({ files, name: "Film" });

  assert.deepEqual(
    contents.files().map((file) => [file.relativePath, file.kind]),
    [
      ["cover.jpg", "image"],
      ["film.mkv", "video"],
      ["notes.nfo", "other"],
      ["Rus Sound/dub.mka", "audio"],
      ["Sub/film.ass", "subtitle"]
    ]
  );
  assert.deepEqual(
    contents.files().map((file) => file.fileIndex),
    [1, 2, 0, 3, 4],
    "the torrent's own numbers travel with them"
  );
});

/** The release hashes of a name, as they were read when each video was matched on its own. */
function hashesOf(base) {
  return [...base.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1].trim()).filter((token) => /^[0-9a-f]{4,10}$/i.test(token));
}

/**
 * The rule that pairs two names, as it was when each video was matched on its own: what it is called here, or null
 * when the names do not pair.
 */
function pairingRule(sidecarName, videoName, isImage) {
  const sidecar = baseNameOf(sidecarName);
  const video = baseNameOf(videoName);
  const lowerSidecar = sidecar.toLowerCase();
  const lowerVideo = video.toLowerCase();
  if (lowerSidecar.length > 0 && lowerVideo.length > 0) {
    if (lowerSidecar === lowerVideo) return "equal";
    const hashes = hashesOf(lowerVideo);
    if (hashesOf(lowerSidecar).some((token) => hashes.includes(token))) return "hash";
  }
  if (isImage) return lowerSidecar.length > 0 && lowerSidecar === videoName.toLowerCase() ? "whole name" : null;
  if (video.length === 0 || !lowerSidecar.startsWith(lowerVideo)) return null;
  if (sidecar.length < video.length) return null;
  if (sidecar.length === video.length) return "as long as the video";
  const next = sidecar.slice(video.length);
  return /^[._\-\s([]/.test(next) ? `continues with ${JSON.stringify(next[0])}` : null;
}

/** The files beside one video, as they were found when each video was matched on its own. */
function matchedAlone({ files, videoIndex, torrentName, videoCount }, reached = () => {}) {
  const lists = { audio: [], subtitles: [], images: [] };
  if (!files[videoIndex]) return lists;
  const videoName = splitTorrentPath(files[videoIndex].path, torrentName).name;
  for (const [fileIndex, file] of files.entries()) {
    if (fileIndex === videoIndex) continue;
    const { folders, name } = splitTorrentPath(file?.path ?? "", torrentName);
    const extension = extensionOf(name);
    const list = AUDIO_SIDECAR_EXTENSIONS.has(extension) ? "audio"
      : SUBTITLE_SIDECAR_EXTENSIONS.has(extension) ? "subtitles"
        : IMAGE_SIDECAR_EXTENSIONS.has(extension) ? "images" : null;
    if (!list) continue;
    const rule = pairingRule(name, videoName, list === "images");
    const taken = rule ?? (list !== "images" && videoCount === 1 ? "only video" : null);
    if (!taken) continue;
    reached(`${list === "images" ? "image" : "track"}: ${taken}`);
    lists[list].push({
      fileIndex,
      name,
      folders,
      extension,
      length: file.length,
      declaresTracks: [".mka", ".m4a"].includes(extension),
      naming: sidecarNaming({ folders, fileName: name, videoName })
    });
  }
  return lists;
}

/** Names that pair with one another by each rule, that nearly do, and that lowercase to another length. */
const STEMS = [
  "Film", "film", "FILM.2", "Film.20", "İİ", "i̇i̇", "İi̇", "ΑΣ", "ας", "ασ",
  "[ABCD1234] One", "Two [abcd1234]", "[Team] Three [abcd1234][00ff]", "[Team] Three", "[00FF]"
];
const TAILS = ["", "", "", ".rus", "_eng", "-forced", " rus", "\u00a0rus", "(rus)", "[Dub]", "0", "ж", ".", ".a", ".ab", ".a.b"];
const FOLDERS = ["", "", "Sub/", "[Team]/", "Rus Sound/", "Samples/"];

/** The paths of a generated torrent. `=` after a path is a report of a picture in the file, `!` a report of none. */
const PATHS = [
  "",
  ".mkv",
  ...STEMS.flatMap((stem, at) => [
    ...["", "", ".rus", "0"].map((tail) => `${stem}${tail}.mkv`),
    `${stem}.mp4=`,
    `Season 2/${stem}.MKV`,
    `Samples/${stem}.mkv=`,
    `${stem}.avi!`,
    `${stem}=`,
    `${stem}.mka=`,
    `${stem}.rus.srt=`,
    `${stem}.jpg=`,
    `${stem}.srt!`,
    `${stem}.mkv.jpg`,
    `${stem}.mp4.PNG`,
    `${stem}.nfo`,
    ...TAILS.flatMap((tail, position) => [".srt", ".mka", ".jpg"].map((extension) =>
      `${FOLDERS[(at + position) % FOLDERS.length]}${stem}${tail}${extension}`))
  ])
];

test("every video holds the files it held when each video was matched on its own", () => {
  const counts = new Map();
  const reached = (what) => counts.set(what, (counts.get(what) ?? 0) + 1);
  forGeneratedTexts(5824, PATHS.map((path) => `${path}|`), (text) => {
    const written = text.split("|").slice(0, -1);
    const files = written.map((path, at) => (path === "" ? null : { path: `T/${path.replace(/[=!]$/, "")}`, length: at + 1 }));
    const contents = new TorrentContents({ files, name: "T" });
    const facts = new Map();
    for (const [at, path] of written.entries()) {
      if (/[=!]$/.test(path)) {
        facts.set(at, path.endsWith("="));
        assert.equal(contents.noteVideo(at, path.endsWith("=")), true, text);
      }
    }

    const listed = contents.files();
    for (const { fileIndex, name, kind, provisional } of listed) {
      assert.equal(kind === "video", facts.get(fileIndex) ?? VIDEO_FILE_EXTENSIONS.has(extensionOf(name)), text);
      assert.equal(provisional, !facts.has(fileIndex), text);
    }
    const videos = listed.filter((file) => file.kind === "video" && !file.excludedReason).map((file) => file.fileIndex);
    assert.equal(contents.videoCount, videos.length, text);
    reached(videos.length > 2 ? "several videos" : `${videos.length} videos`);
    const expected = videos.map((videoIndex) => ({
      fileIndex: videoIndex,
      ...matchedAlone({ files, videoIndex, torrentName: "T", videoCount: videos.length }, reached)
    }));
    assert.deepEqual(contents.items.map((item) => item.fileIndex), videos, text);
    for (let fileIndex = -1; fileIndex <= files.length; fileIndex += 1) {
      const { fileIndex: _video, ...beside } = expected.find((item) => item.fileIndex === fileIndex) ?? NOTHING_BESIDE;
      assert.deepEqual(contents.sidecarsOf(fileIndex), beside, `${text} asked about ${fileIndex}`);
    }

    const partsOf = (item) => [...item.audio, ...item.subtitles, ...item.images];
    const holders = files.map((_, at) => expected.filter((item) => partsOf(item).some((part) => part.fileIndex === at)));
    for (const [at, held] of holders.entries()) {
      if (held.length > 1) reached("a file of several videos");
      if (held.length > 0 && videos.includes(at)) reached("a video beside another");
      const namings = held.map((item) => JSON.stringify(partsOf(item).find((part) => part.fileIndex === at).naming));
      if (new Set(namings).size > 1) reached("a file read differently beside each video");
    }
    // Asked about any file and about an index that names none, whatever the number of videos it is told.
    for (let videoIndex = -1; videoIndex <= files.length; videoIndex += 1) {
      if (!files[videoIndex]) reached("an index that names no file");
      const question = { files, videoIndex, torrentName: "T", videoCount: videoIndex % 3 };
      assert.deepEqual(matchSidecarFiles(question), matchedAlone(question), text);
    }
  });

  const rules = [
    "0 videos", "1 videos", "2 videos", "several videos", "an index that names no file",
    "a file of several videos", "a video beside another", "a file read differently beside each video",
    "track: only video", "track: equal", "track: hash", "track: as long as the video",
    ...[".", "_", "-", " ", "\u00a0", "(", "["].map((next) => `track: continues with ${JSON.stringify(next)}`),
    "image: equal", "image: hash", "image: whole name"
  ];
  assert.deepEqual([...counts.keys()].sort(), rules.sort());
});

/** `size` videos and as many files beside them, one for each unless said otherwise. */
const MANY_FILES = {
  "with the video's name": (at) => [`Show ${at}.mkv`, `Sub/Show ${at}.srt`],
  "that continue the video's name": (at) => [`Show ${at}.mkv`, `Sub/Show ${at}.rus.srt`],
  "with the video's hash": (at) => {
    const hash = at.toString(16).padStart(8, "0");
    return [`Show ${at} [${hash}].mkv`, `Sub/${at} [${hash}].srt`];
  },
  "that are images with the video's whole name": (at) => [`Show ${at}.mkv`, `Covers/Show ${at}.mkv.jpg`],
  "that begin with the name of every video and continue none": (at) => [`${at}/Show.mkv`, `Sub/Shows ${at}.srt`]
};

for (const [shape, pathsOf] of Object.entries(MANY_FILES)) {
  test(`many videos and files ${shape} are matched in linear time`, () => {
    assertLinear(125, (size) => {
      const files = Array.from({ length: size }, (_, at) => pathsOf(at)).flat().map((path) => ({ path, length: 1 }));
      return () => new TorrentContents({ files }).sidecarsOf(0);
    });
  });
}

/** Two episodes with a file beside each, an example clip and a note. */
function twoEpisodes() {
  return new TorrentContents({ files: ["ep1.mkv", "ep1.srt", "ep2.mkv", "ep2.mka", "Samples/clip.mkv", "notes.nfo"]
    .map((path) => ({ path, length: 1 })) });
}

test("the answers of the chosen videos are kept", () => {
  const contents = new TorrentContents({ files: ["a.mkv", "b.mkv", "c.mkv", "d.mkv", "a.srt", "b.srt"]
    .map((path) => ({ path, length: 1 })) });
  contents.keepFor([0, 1]);
  const [first, second] = [0, 1, 2].map((fileIndex) => contents.sidecarsOf(fileIndex));
  assert.equal(contents.sidecarsOf(0), first, "the first chosen video, after two others");
  assert.equal(contents.sidecarsOf(1), second, "the second chosen video");

  contents.keepFor([1]);
  contents.sidecarsOf(3);
  const found = contents.sidecarsOf(0);
  assert.notEqual(found, first, "a video no longer chosen is found again");
  assert.deepEqual(found, first);
  assert.equal(contents.sidecarsOf(1), second, "the video still chosen");

  contents.keepFor([0, 1]);
  const beside = contents.sidecarsOf(0);
  assert.equal(contents.noteVideo(3, false), true);
  assert.notEqual(contents.sidecarsOf(0), beside, "after a report");
  assert.notEqual(contents.sidecarsOf(1), second, "after a report");
});

test("a report that confirms what a file is matches nothing again", () => {
  const contents = twoEpisodes();
  const { items } = contents;
  const beside = contents.sidecarsOf(0);
  for (const [fileIndex, hasVideo] of [[0, true], [1, false], [2, true], [3, false], [4, true], [5, false]]) {
    contents.noteVideo(fileIndex, hasVideo);
    assert.equal(contents.items, items, `file ${fileIndex}`);
    for (const list of ["audio", "subtitles", "images"]) {
      assert.equal(contents.sidecarsOf(0)[list], beside[list], `${list} after a report on file ${fileIndex}`);
    }
  }
});

test("a report that confirms what a file is ends its provisional mark and changes nothing else", () => {
  const contents = twoEpisodes();
  const besideEach = () => [0, 1, 2, 3, 4, 5].map((fileIndex) => contents.sidecarsOf(fileIndex));
  const before = structuredClone({ items: contents.items, beside: besideEach(), files: contents.files() });
  assert.equal(contents.noteVideo(2, true), true);
  assert.equal(contents.noteVideo(1, false), true);
  assert.equal(contents.noteVideo(4, true), true);
  const confirmed = before.files.map((file) => ({ ...file, provisional: ![1, 2, 4].includes(file.fileIndex) }));
  assert.deepEqual(contents.files(), confirmed);
  assert.deepEqual(contents.items, before.items);
  assert.deepEqual(besideEach(), before.beside);
  assert.equal(contents.videoCount, 2);
  assert.equal(contents.noteVideo(2, true), false, "the same report again");

  contents.noteReleaseGroup("ep9");
  assert.deepEqual(contents.files(), confirmed, "a later match keeps the reports");
});

test("a report that changes what a file is matches again, also after it was confirmed", () => {
  const contents = twoEpisodes();
  contents.noteVideo(2, true);
  assert.equal(contents.noteVideo(2, false), true);
  assert.equal(contents.kindOf(2), "other");
  assert.equal(contents.videoCount, 1);
  assert.deepEqual(contents.items.map((item) => item.fileIndex), [0]);
  assert.deepEqual(contents.sidecarsOf(0).audio.map((file) => file.fileIndex), [3], "the one video left takes every track");
  assert.deepEqual(contents.sidecarsOf(0).subtitles.map((file) => file.fileIndex), [1]);
  assert.deepEqual(contents.sidecarsOf(0).images, []);
  assert.deepEqual(contents.sidecarsOf(2), NOTHING_BESIDE, "a file that is no video any more");
  assert.deepEqual(contents.sidecarsOf(4), NOTHING_BESIDE, "an excluded video");

  assert.equal(contents.noteVideo(2, true), true);
  assert.deepEqual(contents.items.map((item) => item.fileIndex), [0, 2]);
  assert.deepEqual(contents.sidecarsOf(0).audio, []);
  assert.equal(contents.files().find((file) => file.fileIndex === 2).provisional, false);
});

test("a report about no file, or that states nothing, is refused", () => {
  const contents = twoEpisodes();
  for (const [fileIndex, hasVideo] of [[-1, true], [6, true], [0.5, true], ["0", true], [0, undefined], [0, 1]]) {
    assert.equal(contents.noteVideo(fileIndex, hasVideo), false, `${fileIndex}, ${hasVideo}`);
  }
  assert.ok(contents.files().every((file) => file.provisional));
});

test("many videos that are each confirmed by a report take linear time", () => {
  assertLinear(16, (size) => {
    const files = Array.from({ length: size }, (_, at) => ({ path: `Show ${at}.mkv`, length: 1 }));
    return () => {
      const contents = new TorrentContents({ files });
      for (let at = 0; at < size; at += 1) contents.noteVideo(at, true);
    };
  });
});

/** Chosen: the videos of the memory test, each with one file beside it, and the characters of each name. */
const LONG_NAMED = { videos: 100, characters: 10_000 };

/** The smallest object of V8 on a 64-bit machine that points to another one: three words and the pointer. */
const OBJECT_BYTES = 32;

/** Run in its own process, so that the peak of its memory is that of one torrent, whose names are written out first. */
const MATCH_LONG_NAMES = `
  const [moduleUrl, videos, characters] = process.argv.slice(1);
  const { TorrentContents } = await import(moduleUrl);
  const files = [];
  for (let at = 0; at < Number(videos); at += 1) {
    const name = String(at).padStart(5, "0").repeat(characters / 5);
    for (const path of [name + ".mkv", "Sub/" + name + ".rus.srt"]) files.push({ path: Buffer.from(path).toString(), length: 1 });
  }
  const before = process.resourceUsage().maxRSS;
  const contents = new TorrentContents({ files });
  const paired = contents.items.filter((item) => contents.sidecarsOf(item.fileIndex).subtitles.length === 1).length;
  const addedKib = process.resourceUsage().maxRSS - before;
  process.stdout.write(JSON.stringify({ paired, addedKib }));
`;

/** What `script` writes about the contents it builds, run in a process of its own. */
function inOwnProcess(script, ...values) {
  const child = spawnSync(process.execPath, [
    "--require", fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url)),
    "--input-type=module", "--eval", script,
    new URL("../../services/torrent/Contents.js", import.meta.url).href, ...values.map(String)
  ], { encoding: "utf8", timeout: 60_000 });
  assert.equal(child.status, 0, `${child.signal ?? child.status}: ${child.stderr?.slice(-2000)}`);
  return JSON.parse(child.stdout);
}

test("matching long names keeps no object for each of their characters", () => {
  const { videos, characters } = LONG_NAMED;
  const { paired, addedKib } = inOwnProcess(MATCH_LONG_NAMES, videos, characters);
  assert.equal(paired, videos);
  assert.ok(addedKib * 1024 < 2 * videos * characters * OBJECT_BYTES, `matching added ${Math.round(addedKib / 1024)} MiB`);
});

/** Chosen: videos and subtitle files all of one name, so that every subtitle file belongs to every video. */
const ONE_NAME = { videos: 1000, subtitles: 1000 };

const ASK_ABOUT_ONE_OF_ONE_NAME = `
  const [moduleUrl, videos, subtitles] = process.argv.slice(1);
  const { TorrentContents } = await import(moduleUrl);
  const files = [];
  const add = (path) => files.push({ path: Buffer.from(path).toString(), length: 1 });
  for (let at = 0; at < Number(videos); at += 1) add("v" + at + "/Film.mkv");
  for (let at = 0; at < Number(subtitles); at += 1) add("s" + at + "/Film.srt");
  const before = process.resourceUsage().maxRSS;
  const contents = new TorrentContents({ files });
  const beside = contents.sidecarsOf(0).subtitles.length;
  const addedKib = process.resourceUsage().maxRSS - before;
  process.stdout.write(JSON.stringify({ beside, addedKib }));
`;

test("a file that belongs to every video is not kept for each of them", () => {
  const { videos, subtitles } = ONE_NAME;
  const { beside, addedKib } = inOwnProcess(ASK_ABOUT_ONE_OF_ONE_NAME, videos, subtitles);
  assert.equal(beside, subtitles);
  assert.ok(addedKib * 1024 < videos * subtitles * OBJECT_BYTES, `the question added ${Math.round(addedKib / 1024)} MiB`);
});

/** Chosen: the files of the test, videos and subtitle files in turn, and the hash-like groups of each name. */
const MANY_GROUPS = { files: 100, groups: 10_000 };

const ASK_ABOUT_ONE_OF_MANY_GROUPS = `
  const [moduleUrl, fileCount, groups] = process.argv.slice(1);
  const { TorrentContents } = await import(moduleUrl);
  const files = [];
  for (let at = 0; at < Number(fileCount); at += 1) {
    let name = "";
    for (let group = at * groups; group < (at + 1) * groups; group += 1) name += "[" + group.toString(16).padStart(8, "0") + "]";
    files.push({ path: Buffer.from(name + (at % 2 === 0 ? ".mkv" : ".srt")).toString(), length: 1 });
  }
  const before = process.resourceUsage().maxRSS;
  const contents = new TorrentContents({ files });
  const { audio, subtitles, images } = contents.sidecarsOf(0);
  const addedKib = process.resourceUsage().maxRSS - before;
  process.stdout.write(JSON.stringify({ beside: audio.length + subtitles.length + images.length, addedKib }));
`;

test("the groups of every name are not kept", () => {
  const { files, groups } = MANY_GROUPS;
  const { beside, addedKib } = inOwnProcess(ASK_ABOUT_ONE_OF_MANY_GROUPS, files, groups);
  assert.equal(beside, 0);
  assert.ok(addedKib * 1024 < files * groups * OBJECT_BYTES, `the question added ${Math.round(addedKib / 1024)} MiB`);
});

test("the last question is answered from what was found", () => {
  const contents = twoEpisodes();
  const first = contents.sidecarsOf(0);
  assert.equal(contents.sidecarsOf(0), first, "the same question again");
  contents.sidecarsOf(2);
  assert.deepEqual(contents.sidecarsOf(0), first, "after a question about another video");

  assert.deepEqual(contents.sidecarsOf(0).audio, [], "while there are two videos");
  contents.noteVideo(2, false);
  assert.deepEqual(contents.sidecarsOf(0).audio.map((file) => file.fileIndex), [3], "the one video left");

  assert.deepEqual(contents.sidecarsOf(0).subtitles.map((file) => file.fileIndex), [1], "before the video is excluded");
  contents.noteReleaseGroup("ep1");
  assert.deepEqual(contents.sidecarsOf(0), NOTHING_BESIDE, "after it is excluded");
});

/** Runs `work` and counts the comparisons that bring their own collator, and the collators made. */
function collatorsDuring(work) {
  const localeCompare = String.prototype.localeCompare;
  const Collator = Intl.Collator;
  const counts = { localeCompare: 0, constructed: 0 };
  String.prototype.localeCompare = function (...args) {
    counts.localeCompare += 1;
    return localeCompare.apply(this, args);
  };
  Intl.Collator = function (...args) {
    counts.constructed += 1;
    return new Collator(...args);
  };
  try {
    return { result: work(), counts };
  } finally {
    String.prototype.localeCompare = localeCompare;
    Intl.Collator = Collator;
  }
}

const manyVideos = () => Array.from({ length: 2000 }, (_, index) => ({ path: `ep${(index * 7) % 2000}.mkv`, length: 1 }));

test("the file list of many files is sorted without a collator for each comparison", () => {
  const contents = new TorrentContents({ files: manyVideos() });
  const { result, counts } = collatorsDuring(() => contents.files());
  assert.equal(result.length, 2000);
  assert.deepEqual(counts, { localeCompare: 0, constructed: 0 });
});

test("the pictures of many files are sorted without a collator for each comparison", () => {
  const files = manyVideos();
  const { result, counts } = collatorsDuring(() => new TorrentContents({ files }).items);
  assert.equal(result.length, 2000);
  assert.deepEqual(counts, { localeCompare: 0, constructed: 0 });
});

test("generated names are listed in the order of a numeric comparison by base letters", () => {
  // Names equal by base (case, accents, leading zeros) keep the torrent's order.
  const folders = ["", "Season 2/", "Season 10/", "season 2/", "Séason 2/", "Extras/"];
  const stems = ["ep", "Ep", "ép", "EP", "e p", "ep-", "ep_", "Ω", "я", "a", "Ä", "z"];
  const numbers = ["", "1", "01", "001", "2", "9", "10", "100", "12345678901234567890"];
  const paths = [];
  for (let index = 0; index < folders.length * stems.length * numbers.length; index += 1) {
    // A step with no divisor in common with the count visits every combination out of order.
    const mixed = (index * 331) % (folders.length * stems.length * numbers.length);
    paths.push(folders[mixed % folders.length]
      + stems[Math.floor(mixed / folders.length) % stems.length]
      + numbers[Math.floor(mixed / (folders.length * stems.length))] + ".mkv");
  }
  const expected = [...paths].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }));
  const contents = new TorrentContents({ files: paths.map((path) => ({ path, length: 1 })) });

  assert.deepEqual(contents.files().map((file) => file.relativePath), expected);
  assert.deepEqual(contents.items.map((item) => item.relativePath), expected);
});
