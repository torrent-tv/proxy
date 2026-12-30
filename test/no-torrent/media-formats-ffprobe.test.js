/**
 * @file What the real ffprobe reads and refuses through `probePackets` (torrent-tv/meta#588, OpenSpec change
 * `only-media-formats`): a list of other files or addresses is refused with nothing it names asked for, and a film
 * or a soundtrack is read as before, whatever its name says and however its bytes begin.
 *
 * Every file is generated here and served from 127.0.0.1; no torrent boundary is imported.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import ffmpegBin from "ffmpeg-static";

import { probePackets } from "../../services/media/probe-packets.js";
import { ffprobeForTest } from "./helpers/ffprobe-binary.js";
import { serveFiles } from "./helpers/loopback-files.js";

const LIMIT = { timeout: 60_000 };
const FILM = "film.mkv";
const STATEMENTS = ["streams", "packets"];

let ffprobe, directory;
before(async () => {
  ffprobe = await ffprobeForTest();
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "torrent-tv-formats-"));
});
after(() => fs.rm(directory, { recursive: true, force: true }));

/** Starts ffprobe as `probePackets` asks, with the list of formats taken out: how it read before there was one. */
function spawnWithoutList(binary, args, options) {
  const at = args.indexOf("-format_whitelist");
  return spawn(binary, at < 0 ? args : args.toSpliced(at, 2), options);
}

/** Every record of both statements for a file served under `name`. */
async function recordsOf(t, bytes, name, spawnProcess) {
  const server = await serveFiles({ [name]: bytes });
  try {
    const records = [];
    for (const statement of STATEMENTS) {
      await probePackets({ url: server.urlOf(name), statement, ffprobeBin: ffprobe.binary, signal: t.signal,
        onRecord: (record) => records.push(record), ...(spawnProcess ? { spawnProcess } : {}) });
    }
    return records;
  } finally {
    await server.close();
  }
}

/** The file is read, picture and sound as `codecs` names them, to the same records as without the list. */
async function assertReadAsBefore(t, bytes, name, codecs) {
  const records = await recordsOf(t, bytes, name);
  assert.deepEqual(records.filter((record) => ["video", "audio"].includes(record.codec_type)).map((record) => record.codec_name).toSorted(), codecs.toSorted());
  assert.ok(records.some((record) => record.kind === "packet"), "packets are read");
  assert.deepEqual(records, await recordsOf(t, bytes, name, spawnWithoutList));
}

/** The records of a file, or ffprobe's error without the addresses that differ from run to run. */
const answerOf = (...args) => recordsOf(...args).catch((error) => error.message.replace(/0x[0-9a-f]+/g, "0x").replace(/127\.0\.0\.1:\d+/g, ""));

const PICTURE = ["-f", "lavfi", "-i", "testsrc2=size=64x64:rate=25:duration=1"];
const SOUND = ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1"];
const H264 = ["-c:v", "libx264", "-bf", "2", "-g", "25"];
const PAL = ["-s", "720x576", "-r", "25", "-pix_fmt", "yuv420p"];

const generated = new Map();

/** A file FFmpeg wrote in the format of its own name `format`; each is made once. */
async function make(format, ...args) {
  const key = [format, ...args].join(" ");
  if (!generated.has(key)) {
    const file = path.join(directory, String(generated.size));
    const made = spawnSync(ffmpegBin, ["-v", "error", "-nostdin", ...args, "-f", format, file], { encoding: "utf8", windowsHide: true });
    assert.equal(made.status, 0, made.stderr);
    generated.set(key, await fs.readFile(file));
  }
  return generated.get(key);
}

const film = (format, ...codecs) => () => make(format, ...PICTURE, ...SOUND, ...codecs);
const picture = (format, ...codecs) => () => make(format, ...PICTURE, ...codecs);
const sound = (format, ...codecs) => () => make(format, ...SOUND, ...codecs);

// ---------------------------------------------------------------------------------------------------------------------
// Lists of other files and addresses
// ---------------------------------------------------------------------------------------------------------------------

/** A Magic Lantern header: no stream of its own, its continuation in files beside it. */
function magicLantern() {
  const header = Buffer.alloc(52);
  header.write("MLVI", 0, "latin1");
  header.writeUInt32LE(header.length, 4);
  header.write("v2.0", 8, "latin1");
  header.writeUInt32LE(25, 44);
  header.writeUInt32LE(1, 48);
  return header;
}

/** `everywhere`: every ffprobe build has a reader for it that asks for what it names. */
const LISTS = [
  { format: "concat", everywhere: true, bytes: Buffer.from("ffconcat version 1.0\nfile other.mp4\n") },
  { format: "hls", bytes: Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nother.ts\n#EXT-X-ENDLIST\n") },
  { format: "dash", bytes: Buffer.from(`<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT4S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
<Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"><BaseURL>other.mp4</BaseURL>
<SegmentList duration="4"><SegmentURL media="other.mp4"/></SegmentList></Representation></AdaptationSet></Period></MPD>
`) },
  { format: "imf", bytes: Buffer.from(`<?xml version="1.0"?>
<CompositionPlaylist xmlns="http://www.smpte-ra.org/schemas/2067-3/2016"><Id>urn:uuid:0eb3d1b9-b77b-4d3f-bbe5-7c69b15dca85</Id>
<ContentTitle>film</ContentTitle><EditRate>25 1</EditRate><SegmentList/></CompositionPlaylist>
`) },
  { format: "mlv", everywhere: true, bytes: magicLantern() }
];

/** What is asked for beside the file when ffprobe reads it with no list of formats. */
async function askedWithoutList(t, bytes) {
  const server = await serveFiles({ [FILM]: bytes });
  try {
    await probePackets({ url: server.urlOf(FILM), statement: "streams", ffprobeBin: ffprobe.binary, signal: t.signal,
      spawnProcess: spawnWithoutList }).catch(() => {});
    return server.asked().filter((name) => name !== FILM);
  } finally {
    await server.close();
  }
}

for (const { format, bytes, everywhere } of LISTS) {
  test(`a file of format ${format} under a film's name is refused and nothing it names is asked for`, LIMIT, async (t) => {
    if (ffprobe.skip) return t.skip(ffprobe.skip);
    const followed = await askedWithoutList(t, bytes);
    t.diagnostic(`without the list this ffprobe asks for: ${followed.join(", ") || "nothing else"}`);
    if (everywhere) assert.notDeepEqual(followed, [], "the file does name another one");
    for (const statement of STATEMENTS) {
      const server = await serveFiles({ [FILM]: bytes });
      try {
        // A build without a reader of this format answers with its own error.
        await assert.rejects(probePackets({ url: server.urlOf(FILM), statement, ffprobeBin: ffprobe.binary, signal: t.signal }),
          followed.length ? { message: `the file's bytes are of format "${format}", which is none of the picture and sound formats this proxy reads` } : Error);
        assert.deepEqual(server.asked(), [FILM], statement);
      } finally {
        await server.close();
      }
    }
  });
}

test("a subtitle text under a film's name is refused as format srt", LIMIT, async (t) => {
  if (ffprobe.skip) return t.skip(ffprobe.skip);
  const text = Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nhello\n\n2\n00:00:03,000 --> 00:00:04,000\nyou\n");
  await assert.rejects(recordsOf(t, text, FILM),
    { message: 'the file\'s bytes are of format "srt", which is none of the picture and sound formats this proxy reads' });
});

test("a film cut before its declarations is said to be one that ffprobe could not read", LIMIT, async (t) => {
  if (ffprobe.skip) return t.skip(ffprobe.skip);
  const whole = await film("mp4", ...H264, "-c:a", "aac")();
  await assert.rejects(recordsOf(t, whole.subarray(0, whole.lastIndexOf("moov")), "film.mp4"), { message: "ffprobe could not read the file." });
});

// ---------------------------------------------------------------------------------------------------------------------
// Films and soundtracks
// ---------------------------------------------------------------------------------------------------------------------

for (const [format, name] of [["flv", "film.avi"], ["flv", "film.txt"], ["mov", "film.avi"], ["mov", "film.txt"], ["matroska", "film.m3u8"]]) {
  test(`a film of format ${format} named ${name} is read as before`, LIMIT, async (t) => {
    if (ffprobe.skip) return t.skip(ffprobe.skip);
    await assertReadAsBefore(t, await film(format, ...H264, "-c:a", "aac")(), name, ["h264", "aac"]);
  });
}

/** The first box of a MOV written over as an empty box of `type`, of the same length. */
async function movBeginningWith(type) {
  const bytes = Buffer.from(await film("mov", ...H264, "-c:a", "aac")());
  const length = bytes.readUInt32BE(0);
  bytes.fill(0, 8, length);
  bytes.write(type, 4, "latin1");
  return bytes;
}

/** An ID3v2.3 tag of one title. */
const ID3 = Buffer.from("49443303000000000012545045310000000800000074657374696e67", "hex");
const afterId3 = (make) => async () => Buffer.concat([ID3, await make()]);

/** A Video CD's stream in its CDXA sectors: 2324 bytes of packs in each of 2352. */
async function cdxa() {
  const packs = await film("vcd", "-c:v", "mpeg1video", "-c:a", "mp2")();
  const sectors = [];
  for (let at = 0; at < packs.length; at += 2324) {
    const sector = Buffer.alloc(2352);
    sector.fill(0xff, 1, 11);
    sector[15] = 2;
    packs.copy(sector, 24, at, Math.min(at + 2324, packs.length));
    sectors.push(sector);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(sectors.length * 2352 + 36, 4);
  head.write("CDXAfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(sectors.length * 2352, 40);
  return Buffer.concat([head, ...sectors]);
}

const MP3 = ["-c:a", "libmp3lame", "-id3v2_version", "0", "-write_xing", "0"];
const DTS = ["-c:a", "dca", "-strict", "-2", "-ac", "2"];

const UNUSUAL_STARTS = [
  ["a MOV that begins with a free box", () => movBeginningWith("free"), ["h264", "aac"]],
  ["a MOV that begins with a wide box", () => movBeginningWith("wide"), ["h264", "aac"]],
  ["a FLAC after an ID3 tag", afterId3(sound("flac")), ["flac"]],
  ["an AAC after an ID3 tag", afterId3(sound("adts", "-c:a", "aac")), ["aac"]],
  ["an AC-3 after an ID3 tag", afterId3(sound("ac3")), ["ac3"]],
  ["a DTS after an ID3 tag", afterId3(sound("dts", ...DTS)), ["dts"]],
  ["an MP3 after an ID3 tag", afterId3(sound("mp3", ...MP3)), ["mp3"]],
  ["a Video CD in CDXA sectors", cdxa, ["mpeg1video", "mp2"]],
  ["a program stream after 512 other bytes",
    async () => Buffer.concat([Buffer.alloc(512), await film("vob", "-c:v", "mpeg2video", "-c:a", "ac3")()]), ["mpeg2video", "ac3"]]
];

for (const [what, bytesOf, codecs] of UNUSUAL_STARTS) {
  test(`${what} is read as before`, LIMIT, async (t) => {
    if (ffprobe.skip) return t.skip(ffprobe.skip);
    await assertReadAsBefore(t, await bytesOf(), "film", codecs);
  });
}

/** One generated file for each format of the list that FFmpeg writes, under the format's name in the list. */
const FORMATS = [
  ["mov", film("mp4", ...H264, "-c:a", "aac"), ["h264", "aac"]],
  ["matroska", film("webm", "-c:v", "libvpx", "-c:a", "libopus"), ["vp8", "opus"]],
  ["avi", film("avi", "-c:v", "mpeg4", "-c:a", "libmp3lame"), ["mpeg4", "mp3"]],
  ["mpeg", film("vob", "-c:v", "mpeg2video", "-c:a", "ac3"), ["mpeg2video", "ac3"]],
  ["asf", film("asf", "-c:v", "wmv2", "-c:a", "wmav2"), ["wmv2", "wmav2"]],
  ["flv", film("flv", ...H264, "-c:a", "libmp3lame", "-ar", "44100"), ["h264", "mp3"]],
  ["ogg", film("ogg", "-c:v", "libtheora", "-c:a", "libvorbis"), ["theora", "vorbis"]],
  ["rm", film("rm", "-c:v", "rv10", "-c:a", "ac3"), ["rv10", "ac3"]],
  ["mxf", film("mxf", "-c:v", "mpeg2video", "-c:a", "pcm_s16le", ...PAL), ["mpeg2video", "pcm_s16le"]],
  ["gxf", film("gxf", "-c:v", "mpeg2video", "-c:a", "pcm_s16le", ...PAL), ["mpeg2video", "pcm_s16le"]],
  ["dv", film("dv", "-c:v", "dvvideo", "-c:a", "pcm_s16le", "-ac", "2", ...PAL), ["dvvideo", "pcm_s16le"]],
  ["nut", film("nut", ...H264, "-c:a", "aac"), ["h264", "aac"]],
  ["wtv", film("wtv", "-c:v", "mpeg2video", "-c:a", "mp2"), ["mpeg2video", "mp2"]],
  ["ivf", picture("ivf", "-c:v", "libvpx-vp9"), ["vp9"]],
  ["h264", picture("h264", ...H264), ["h264"]],
  ["hevc", picture("hevc", "-c:v", "libx265", "-x265-params", "log-level=error"), ["hevc"]],
  ["m4v", picture("m4v", "-c:v", "mpeg4"), ["mpeg4"]],
  ["mpegvideo", picture("mpeg2video", "-c:v", "mpeg2video"), ["mpeg2video"]],
  ["aac", sound("adts", "-c:a", "aac"), ["aac"]],
  ["loas", sound("latm", "-c:a", "aac"), ["aac_latm"]],
  ["ac3", sound("ac3"), ["ac3"]],
  ["eac3", sound("eac3"), ["eac3"]],
  ["dts", sound("dts", ...DTS), ["dts"]],
  ["truehd", sound("truehd", "-c:a", "truehd", "-strict", "-2", "-ac", "2"), ["truehd"]],
  ["mlp", sound("mlp", "-c:a", "mlp", "-strict", "-2", "-ac", "2"), ["mlp"]],
  ["flac", sound("flac"), ["flac"]],
  ["mp3", sound("mp3", ...MP3), ["mp3"]],
  ["wav", sound("wav"), ["pcm_s16le"]],
  ["w64", sound("w64"), ["pcm_s16le"]],
  ["spdif", sound("spdif", "-c:a", "ac3"), ["ac3"]],
  ["aiff", sound("aiff"), ["pcm_s16be"]],
  ["au", sound("au"), ["pcm_s16be"]],
  ["caf", sound("caf"), ["pcm_s16be"]],
  ["voc", sound("voc"), ["pcm_s16le"]],
  ["tta", sound("tta"), ["tta"]],
  ["wv", sound("wv"), ["wavpack"]]
];

for (const [format, bytesOf, codecs] of FORMATS) {
  test(`a file of format ${format} is read as before`, LIMIT, async (t) => {
    if (ffprobe.skip) return t.skip(ffprobe.skip);
    await assertReadAsBefore(t, await bytesOf(), "film", codecs);
  });
}

/**
 * Files whose reading by `probePackets` does not always end in records: the lines ffprobe prints for the programs of a
 * transport stream are none it takes, and an ffprobe with no AV1 decoder reports an error beside its records.
 */
const ANSWERED = [
  ["a transport stream", film("mpegts", "-c:v", "mpeg2video", "-c:a", "ac3")],
  ["a transport stream after 77 other bytes",
    async () => Buffer.concat([Buffer.alloc(77, 0xff), await film("mpegts", "-c:v", "mpeg2video", "-c:a", "ac3")()])],
  ["an AV1 stream of format obu", picture("obu", "-c:v", "libaom-av1", "-cpu-used", "8")]
];

for (const [what, bytesOf] of ANSWERED) {
  test(`${what} is answered as before`, LIMIT, async (t) => {
    if (ffprobe.skip) return t.skip(ffprobe.skip);
    const bytes = await bytesOf();
    assert.deepEqual(await answerOf(t, bytes, "film"), await answerOf(t, bytes, "film", spawnWithoutList));
  });
}
