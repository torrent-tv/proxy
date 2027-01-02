/**
 * @file An MP4 whose `moov` is cut at any byte: every reading ends in a result or in the reader's own statement, never in
 * another error (torrent-tv/meta#574, OpenSpec change `mp4-cut-size-table`).
 *
 * The files are built byte by byte: the media lie before the `moov`, so that every sample is there however much of the
 * `moov` is. A box cut away is absent to a reader, so which box can be read while cut depends on their order: each movie
 * is built with its boxes in several orders. No torrent boundary is imported or constructed.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ChapterUnsupported } from "../../services/media/container/chapters.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { isStated } from "../../utils/own-words.js";
import { configuration as avcConfiguration } from "./helpers/avc-configuration.js";
import { box, fullBox, u32 } from "./helpers/mp4-file.js";
import { sparseFile, upTo } from "./helpers/mp4-samples.js";

const FTYP = box("ftyp", "isom", u32(0), "isom");
/** Four samples of four bytes each; each begins as an MPEG-1 layer III frame of 128 kbit/s at 44.1 kHz. */
const MEDIA = box("mdat", ...upTo(4).map(() => Buffer.from([0xff, 0xfb, 0x90, 0x00])));
const MEDIA_AT = FTYP.length + 8;

/** An `esds` that states one object type: `0x6b` is MPEG-1 audio, `0x20` MPEG-4 visual. */
const esds = objectType => fullBox("esds", Buffer.from([3, 18, 0, 1, 0, 4, 13, objectType, 0x15, ...Array(11).fill(0)]));

/** A soundtrack's sample entry: two channels of 16 bits at 48000 Hz. */
const soundEntry = (type, ...boxes) => box(type, Buffer.alloc(16), Buffer.from([0, 2, 0, 16, 0, 0, 0, 0]), u32(48000 * 65536), ...boxes);

/**
 * A `dOps` of two channels (RFC 7845 as ISO/IEC 14496 carries it): with the channel mapping family 0 it ends there, with
 * family 1 the counts of streams and of coupled streams and one byte for each channel follow.
 */
const dOps = (...mapping) => box("dOps", Buffer.from([0, 2, 1, 56, 0, 0, 187, 128, 0, 0, ...mapping]));

const TRACKS = {
  picture: { handler: "vide", entry: box("avc1", Buffer.alloc(78), box("avcC", avcConfiguration())) },
  "MPEG-4 picture": { handler: "vide", entry: box("mp4v", Buffer.alloc(78), esds(0x20)) },
  sound: { handler: "soun", entry: soundEntry("sowt") },
  "MP3 sound": { handler: "soun", entry: soundEntry("mp4a", esds(0x6b)) },
  "Opus sound": { handler: "soun", entry: soundEntry("Opus", dOps(0)) },
  "Opus sound with a channel mapping": { handler: "soun", entry: soundEntry("Opus", dOps(1, 1, 1, 0, 1)) },
  text: { handler: "sbtl", entry: box("tx3g", Buffer.alloc(38)) }
};

/**
 * The orders the children of a box are written in: every turn of the written order and of the reverse one. Seven turns put
 * each of the seven tables of a picture last.
 */
const ORDERS = upTo(14).map(at => children => {
  const written = at < 7 ? children : children.toReversed(), turn = at % 7 % written.length;
  return [...written.slice(turn), ...written.slice(0, turn)];
});

function trackBox({ handler, entry }, { wide, order }) {
  const stbl = box("stbl", ...order([
    fullBox("stsd", Buffer.concat([u32(1), entry])),
    fullBox("stts", u32(1, 4, 100)),
    ...(handler === "vide" ? [fullBox("ctts", u32(1, 4, 0)), fullBox("stss", u32(2, 1, 3))] : []),
    fullBox("stsz", u32(0, 4, 4, 4, 4, 4)),
    fullBox("stsc", u32(1, 1, 4, 1)),
    wide ? fullBox("co64", u32(1, 0, MEDIA_AT)) : fullBox("stco", u32(1, MEDIA_AT))]));
  return box("trak", ...order([
    fullBox("tkhd", Buffer.concat([u32(0, 0, 1, 0, 400), Buffer.alloc(52), u32(64 * 65536, 48 * 65536)])),
    box("edts", fullBox("elst", u32(1, 400, 0, 0x10000))),
    box("mdia", ...order([
      fullBox("mdhd", Buffer.concat([u32(0, 0, 1000, 400), Buffer.from([0x15, 0xc7, 0, 0])])),
      fullBox("hdlr", Buffer.concat([u32(0), Buffer.from(handler), Buffer.alloc(12)])),
      fullBox("elng", Buffer.from("en\0")),
      box("minf", stbl)]))]));
}

/** What the file states about the work: a title, a cover and one chapter. */
function userData() {
  const item = (name, type, value) => box(name, box("data", u32(type, 0), value));
  return box("udta",
    fullBox("meta", Buffer.concat([fullBox("hdlr", Buffer.concat([u32(0), Buffer.from("mdir"), Buffer.alloc(12)])),
      box("ilst", item("©nam", 1, "Title"), item("covr", 13, Buffer.from([0xff, 0xd8, 0xff, 0xd9])))])),
    fullBox("chpl", Buffer.concat([Buffer.from([1]), Buffer.alloc(8), Buffer.from([3]), Buffer.from("One")])));
}

/** @returns {{ bytes: Buffer, moovAt: number }} */
function movie(track, { wide = false, fragmented = false, order }) {
  const moov = box("moov", ...order([
    fullBox("mvhd", Buffer.concat([u32(0, 0, 1000, 400), Buffer.alloc(80)])),
    trackBox(track, { wide, order }),
    userData(),
    ...(fragmented ? [box("mvex", fullBox("trex", u32(1, 1, 100, 4, 0)))] : [])]));
  return { bytes: Buffer.concat([FTYP, MEDIA, moov]), moovAt: FTYP.length + MEDIA.length };
}

/** A movie in every order of its boxes. */
const layouts = (track, options) => ORDERS.map(order => movie(track, { ...options, order }));

const MOVIES = [
  ...Object.entries(TRACKS).map(([name, track]) => [`${name} track`, layouts(track)]),
  ["picture track with 64-bit chunk addresses", layouts(TRACKS.picture, { wide: true })],
  ["MP3 sound track with 64-bit chunk addresses", layouts(TRACKS["MP3 sound"], { wide: true })],
  ["fragmented picture track", layouts(TRACKS.picture, { fragmented: true })],
  ["fragmented MP3 sound track", layouts(TRACKS["MP3 sound"], { fragmented: true })]
];

const READINGS = {
  tracks: container => container.readTracks(),
  "media info": container => container.readMediaInfo(),
  packets: container => container.readPacketIndex(),
  keyframes: container => container.parseKeyframeIndex(),
  subtitles: async container => {
    for (const track of (await container.readSubtitlePlan())?.tracks ?? []) Array.from(track.samples);
  },
  "work tags": container => container.readWorkTags(),
  cover: container => container.readCover(),
  chapters: container => container.readChapters({ read: container.readRange, isCurrent: () => true })
};

const containerOf = ({ bytes }, size) => {
  const owner = new IndexMemory({});
  owner.allow(Infinity);
  return new Mp4Container({ ...sparseFile([[0, bytes]], size), packetMemory: owner.forFile("source", 0) });
};

/** The first cut of each order at which a reading ends in anything but a result or the reader's own statement. */
async function otherErrors(built, reading) {
  const found = [];
  for (const [order, file] of built.entries()) {
    for (let size = file.moovAt; size <= file.bytes.length; size++) {
      try {
        await reading(containerOf(file, size));
      } catch (error) {
        if (isStated(error) || error instanceof ChapterUnsupported) continue;
        found.push({ order, cut: size - file.moovAt, error: error.name });
        break;
      }
    }
  }
  return found;
}

for (const [name, built] of MOVIES) {
  // The sample that declares the codec of a fragmented movie's MP3 sound is in a fragment, which these files have none of.
  const unreadable = name === "fragmented MP3 sound track";
  test(`a whole movie of a ${name} ${unreadable ? "is read or refused with a statement" : "is read without an error"}`, async () => {
    for (const [order, file] of built.entries()) {
      for (const [what, reading] of Object.entries(READINGS)) {
        try {
          await reading(containerOf(file, file.bytes.length));
        } catch (error) {
          assert.ok(unreadable && isStated(error), `${what}, order ${order}: ${error.message}`);
        }
      }
    }
  });

  for (const [what, reading] of Object.entries(READINGS)) {
    test(`a ${name} cut at any byte of its moov: ${what} ends in a result or a statement`, async () => {
      assert.deepEqual(await otherErrors(built, reading), []);
    });
  }
}

test("an Opus soundtrack is read with the 11 bytes of its dOps and refused with 10", async () => {
  // The written order of the boxes: what follows the sample entry is what the cut takes away.
  const file = movie(TRACKS["Opus sound"], { order: ORDERS[0] });
  const payload = file.bytes.indexOf("dOps") + 4;
  const [track] = await containerOf(file, payload + 11).readTracks();
  assert.equal(track.codecId, "Opus");
  await assert.rejects(containerOf(file, payload + 10).readTracks(), error => isStated(error) && /Opus/.test(error.message));
});
