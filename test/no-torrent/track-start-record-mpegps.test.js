/**
 * @file Where an MPEG program stream's first picture and first sound are, and
 * the timeline start that follows from the picture's (torrent-tv/meta#502,
 * OpenSpec change `track-start-record`, AC-8).
 *
 * MPEG-1/2 video only: the container starts its timeline at the first PES
 * `pts` of any stream. A test marked `todo` fails on `origin/main` for the
 * reason its AC names; one with no marker passes there and says what it keeps
 * unchanged.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MpegPsContainer } from "../../services/media/container/MpegPsContainer.js";
import { mpegSectionCrc } from "../../services/media/container/MpegTsContainer.js";

const VIDEO_ID = 0xe0;
const AUDIO_ID = 0xc0;
const AUDIO_START = 0;
const VIDEO_START = 10800 / 90000;

/** The five bytes of a PES presentation time stamp (prefix 0010) at 90 kHz. */
function timestamp(ticks) {
  return Buffer.from([0x21 | ((ticks / 2 ** 29) & 0x0e), (ticks >>> 22) & 0xff, ((ticks >>> 14) & 0xfe) | 1, (ticks >>> 7) & 0xff, ((ticks << 1) & 0xfe) | 1]);
}

/** A PES packet carrying a presentation time stamp (none when `seconds` is null), then `payload`. */
function packet(id, seconds, payload) {
  const stamp = seconds === null ? Buffer.alloc(0) : timestamp(Math.round(seconds * 90000));
  const optional = Buffer.concat([Buffer.from(seconds === null ? [0x80, 0, 0] : [0x80, 0x80, 5]), stamp, payload]);
  const head = Buffer.alloc(6);
  head.set([0, 0, 1, id]);
  head.writeUInt16BE(optional.length, 4);
  return Buffer.concat([head, optional]);
}

const pack = () => Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0, 0, 3, 0]);
/** MPEG-1 video: a sequence header (64 x 48, 25 Hz), a group of pictures and a picture. */
const picture = Buffer.from([0, 0, 1, 0xb3, 0x04, 0x00, 0x30, 0x13, 0xff, 0xff, 0xe0, 0x00, 0, 0, 1, 0xb8, 0, 8, 0, 0, 0, 0, 1, 0, 0, 0x0f, 0xff, 0xf8]);
const sound = Buffer.from([0xff, 0xfb, 0x90, 0x00]);
const END = Buffer.from([0, 0, 1, 0xb9]);

/**
 * A program map declaring video 0xe0 (MPEG-2) and one audio stream, by default 0xc0 (MPEG-1 audio), so the first scan
 * stops after it.
 */
function programMap(audioType = 3, audioId = AUDIO_ID) {
  const payload = Buffer.from([0xe0, 0xff, 0, 0, 0, 8, 2, VIDEO_ID, 0, 0, audioType, audioId, 0, 0, 0, 0, 0, 0]);
  const bytes = Buffer.concat([Buffer.from([0, 0, 1, 0xbc, 0, payload.length]), payload]);
  bytes.writeUInt32BE(mpegSectionCrc(bytes.subarray(0, bytes.length - 4)), bytes.length - 4);
  return bytes;
}

/** @param {Buffer[]} packets */
function open(...packets) {
  const bytes = Buffer.concat([pack(), ...packets, END]);
  return new MpegPsContainer({ readRange: async (start, end) => bytes.subarray(start, end + 1), fileSize: bytes.length });
}

/** Like `open`, and states the last byte any read asked for. */
function openCounting(...packets) {
  const bytes = Buffer.concat([pack(), ...packets, END]);
  const reads = { lastByte: -1 };
  const container = new MpegPsContainer({ fileSize: bytes.length, readRange: async (start, end) => {
    reads.lastByte = Math.max(reads.lastByte, end);
    return bytes.subarray(start, end + 1);
  } });
  return { container, reads };
}

const entryOf = (info, type) => {
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  return info.trackStarts.find((entry) => entry.type === type);
};

test("an MPEG-PS whose sound precedes its picture starts its timeline at the picture's first time stamp", { todo: "AC-8" }, async () => {
  const info = await open(packet(AUDIO_ID, AUDIO_START, sound), packet(VIDEO_ID, VIDEO_START, picture)).readMediaInfo();
  assert.equal(info.startTimeSeconds, VIDEO_START);
  assert.equal(info.startTimeSource, "first-packet");
});

test("an MPEG-PS whose sound precedes its picture records the sound at 0 and the picture at 0.12 s", { todo: "AC-8" }, async () => {
  const info = await open(packet(AUDIO_ID, AUDIO_START, sound), packet(VIDEO_ID, VIDEO_START, picture),
    packet(AUDIO_ID, 0.02, sound), packet(VIDEO_ID, 0.16, sound)).readMediaInfo();
  assert.deepEqual(entryOf(info, "audio"), { trackNumber: AUDIO_ID, type: "audio", startSeconds: AUDIO_START, source: "first-packet" });
  assert.deepEqual(entryOf(info, "video"), { trackNumber: VIDEO_ID, type: "video", startSeconds: VIDEO_START, source: "first-packet" });
});

test("an MPEG-PS whose first packet is the picture's starts its timeline at that time stamp", async () => {
  const info = await open(packet(VIDEO_ID, VIDEO_START, picture), packet(AUDIO_ID, 0.2, sound)).readMediaInfo();
  assert.equal(info.startTimeSeconds, VIDEO_START);
});

test("an MPEG-PS whose first packet is the picture's records the picture at that time stamp", { todo: "AC-8" }, async () => {
  const info = await open(packet(VIDEO_ID, VIDEO_START, picture), packet(AUDIO_ID, 0.2, sound)).readMediaInfo();
  assert.deepEqual(entryOf(info, "video"), { trackNumber: VIDEO_ID, type: "video", startSeconds: VIDEO_START, source: "first-packet" });
  assert.equal(info.startTimeSource, "first-packet");
});

test("an MPEG-PS read from its program map does not stop at the sound's first time stamp before the picture's is read", { todo: "AC-8" }, async () => {
  // The first picture packet carries no time stamp; the picture's first one is in its second packet.
  const info = await open(programMap(), packet(VIDEO_ID, null, picture), packet(AUDIO_ID, AUDIO_START, sound), packet(VIDEO_ID, VIDEO_START, sound)).readMediaInfo();
  assert.equal(info.startTimeSeconds, VIDEO_START);
  assert.equal(info.startTimeSource, "first-packet");
});

const TICKS = 90000;
/** The 33-bit `pts` clock (ISO/IEC 13818-1 §2.4.3.7). */
const WRAP = 2 ** 33;
const ticksOf = (seconds) => Math.round(seconds * TICKS);
const LIMIT = ticksOf(0.7);
const modular = (ticks) => ((ticks % WRAP) + WRAP) % WRAP;
/** The distance between two time stamps on the 33-bit clock: the smaller of the two modular differences. */
const distance = (a, b) => Math.min(modular(a - b), modular(b - a));

/**
 * The program map `map`; `lead` sound PES (`audio(seconds)` makes one), the first at `firstTicks` and `stepTicks` apart; a picture PES with no time
 * stamp that carries the sequence header (`picture`); then `count` more sound PES continuing the run, with a picture PES
 * that has no time stamp and no sequence header after each fifth. No picture PES carries a time stamp. `stopAt` is the
 * index in `parts` of the first PES whose time stamp is more than 0.7 s from the first one read after the sequence
 * header, on the 33-bit clock.
 */
function stampless({ firstTicks, stepTicks, lead, count, audio = (seconds) => packet(AUDIO_ID, seconds, sound), map = programMap() }) {
  const parts = [map];
  const stampOf = (at) => modular(firstTicks + at * stepTicks);
  for (let at = 0; at < lead; at++) parts.push(audio(stampOf(at) / TICKS));
  parts.push(packet(VIDEO_ID, null, picture));
  let stopAt = -1;
  for (let at = lead; at < lead + count; at++) {
    if (stopAt < 0 && distance(stampOf(at), stampOf(lead)) > LIMIT) stopAt = parts.length;
    parts.push(audio(stampOf(at) / TICKS));
    if ((at - lead) % 5 === 4) parts.push(packet(VIDEO_ID, null, sound));
  }
  assert.ok(stopAt > 0, "the fixture has no time stamp over 0.7 s from the first after the sequence header");
  return { parts, stopAt, first: stampOf(0) / TICKS };
}

/**
 * Reads the media info of `parts` and checks the scan read the PES at `stopAt` up to its time stamp, and no byte after
 * that PES, and that the picture's width, height and frame rate come from the sequence header the first picture PES holds.
 */
async function readStoppingAt(label, parts, stopAt) {
  const sizes = parts.map((part) => part.length);
  const stopStart = pack().length + sizes.slice(0, stopAt).reduce((sum, size) => sum + size, 0);
  const stopEnd = stopStart + sizes[stopAt];
  const { container, reads } = openCounting(...parts);
  const info = await container.readMediaInfo();
  // The time stamp of the stopping PES is read (its header: 6 bytes, 3 flag bytes, 5 for the stamp); no byte after the PES is.
  assert.ok(reads.lastByte >= stopStart + 6 + 3 + 5 - 1, `${label}: the scan stopped before the time stamp over 0.7 s was read (last byte ${reads.lastByte}, its PES at ${stopStart})`);
  assert.ok(reads.lastByte < stopEnd, `${label}: a read reached byte ${reads.lastByte}, past the end ${stopEnd} of the first PES with a time stamp over 0.7 s from the first one after the sequence header`);
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  assert.equal(entryOf(info, "video"), undefined, `${label}: a picture entry was recorded: ${JSON.stringify(info.trackStarts)}`);
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.deepEqual({ width: video.width, height: video.height, fps: video.fps }, { width: 64, height: 48, fps: 25 }, `${label}: the sequence header of the picture PES was not read`);
  return info;
}

test("an MPEG-PS whose picture has no time stamp stops its scan at the first time stamp over 0.7 s after the first one read after its sequence header, and records no picture", { todo: "AC-8" }, async () => {
  // Sound before the picture PES, which carries the sequence header: the first time stamp read after the header is not the
  // first one of the file (the scenario: sound from 0, the picture PES after the one at 0.2 s, the next at 0.24 s, 0.04 s
  // apart). 0.1 s apart puts one exactly
  // 0.7 s after that first (not "more than" it); a start at 10 s shows the limit counts from the time stamp read, not from 0.
  for (const { firstTicks, stepTicks, lead, label } of [
    { firstTicks: 0, stepTicks: ticksOf(0.04), lead: 6, label: "from 0, 0.04 s apart, picture PES after 0.2 s" },
    { firstTicks: 0, stepTicks: ticksOf(0.1), lead: 3, label: "from 0, 0.1 s apart, picture PES after 0.2 s" },
    { firstTicks: ticksOf(10), stepTicks: ticksOf(0.04), lead: 6, label: "from 10 s, 0.04 s apart, picture PES after 10.2 s" }
  ]) {
    // 60 sound PES after the picture PES: far more than the scan needs, so a scan to the end reads much more.
    const { parts, stopAt, first } = stampless({ firstTicks, stepTicks, lead, count: 60 });
    const info = await readStoppingAt(label, parts, stopAt);
    assert.equal(info.startTimeSeconds, first, `${label}: the start was ${info.startTimeSeconds}`);
  }
});

test("an MPEG-PS whose time stamps wrap stops its scan at the first time stamp over 0.7 s from the first one on the 33-bit clock", { todo: "AC-8" }, async () => {
  // The scenario: sound from 2^33 - 0.2 s across the wrap to 0.6 s, 0.04 s apart, after a picture PES with no time
  // stamp that carries the sequence header. The same run downward, from 0.2 s to 2^33 - 0.6 s, crosses the wrap the other way: the distance is the smaller of the two modular differences.
  for (const { firstTicks, stepTicks, label } of [
    { firstTicks: WRAP - ticksOf(0.2), stepTicks: ticksOf(0.04), label: "upward across the wrap" },
    { firstTicks: ticksOf(0.2), stepTicks: -ticksOf(0.04), label: "downward across the wrap" }
  ]) {
    const { parts, stopAt } = stampless({ firstTicks, stepTicks, lead: 0, count: 21 });
    await readStoppingAt(label, parts, stopAt);
  }
});

/** An AC-3 PES in private stream 1: the substream byte 0x80, the frame count and the first access unit pointer, then the sound. */
const privateAudio = (seconds) => packet(0xbd, seconds, Buffer.concat([Buffer.from([0x80, 0, 0, 0]), sound]));

test("an MPEG-PS whose picture has no time stamp stops its scan at the first private-stream sound time stamp over 0.7 s from the first one read after the sequence header", { todo: "AC-8" }, async () => {
  // The scenario: the picture PES carries the sequence header and no time stamp; AC-3 PES (substream 0x80) follow from 0,
  // 0.04 s apart, past 0.7 s. A private-stream sound is a sound stream here (ISO/IEC 13818-1 §2.7.4), as the program map lists it
  // under 0xbd or lists no private stream. Without a program map the first scan reads to the end of the file before the window
  // can close (`readTracks`), so that case shows no difference in the reads: the next test keeps what it records.
  for (const { label, map } of [
    { label: "the program map lists the AC-3 stream under 0xbd", map: programMap(0x81, 0xbd) },
    { label: "the program map lists no private stream", map: programMap() }
  ]) {
    const { parts, stopAt } = stampless({ firstTicks: 0, stepTicks: ticksOf(0.04), lead: 0, count: 21, audio: privateAudio, map });
    await readStoppingAt(label, parts, stopAt);
  }
});

test("an MPEG-PS with no program map and private-stream sound and a picture with no time stamp records that sound and no picture", { todo: "AC-8" }, async () => {
  const { parts, first } = stampless({ firstTicks: 0, stepTicks: ticksOf(0.04), lead: 0, count: 21, audio: privateAudio });
  const info = await open(...parts.slice(1)).readMediaInfo();
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  assert.equal(entryOf(info, "audio")?.startSeconds, first);
  assert.equal(entryOf(info, "audio")?.source, "first-packet");
  assert.equal(entryOf(info, "video"), undefined);
  assert.equal(info.startTimeSeconds, first);
});

test("an MPEG-PS whose program map lists private-stream sound by its substream records it under the substream byte at the first time stamp of its PES", { todo: "AC-8" }, async () => {
  // The scenario: the program map lists an AC-3 stream (type 0x81) under its substream byte 0x80; the picture PES with the
  // sequence header has the time stamp 0.5 s, the first AC-3 PES (substream 0x80) 0.3 s, a second one 0.34 s. The track number
  // is the substream byte, the number the packet index gives the track, not 0xbd.
  const info = await open(programMap(0x81, 0x80), privateAudio(0.3), privateAudio(0.34), packet(VIDEO_ID, 0.5, picture)).readMediaInfo();
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  assert.deepEqual(entryOf(info, "audio"), { trackNumber: 0x80, type: "audio", startSeconds: 0.3, source: "first-packet" }, JSON.stringify(info.trackStarts));
  assert.equal(info.trackStarts.length, 2, JSON.stringify(info.trackStarts));
  assert.equal(info.startTimeSeconds, 0.5);
  assert.equal(info.startTimeSource, "first-packet");
});

test("an MPEG-PS whose sound leads its picture by more than 0.7 s starts at the picture's first time stamp and reads its sequence header", { todo: "AC-8" }, async () => {
  // Sound from 0, 0.04 s apart, for 1.0 s; the first picture PES carries the sequence header and the time stamp 1.0 s.
  const lead = Array.from({ length: 25 }, (_, at) => packet(AUDIO_ID, at * 0.04, sound));
  const parts = [programMap(), ...lead, packet(VIDEO_ID, 1, picture), packet(AUDIO_ID, 1.04, sound)];
  const sizes = parts.map((part) => part.length);
  const videoEnd = pack().length + sizes.slice(0, 1 + lead.length + 1).reduce((sum, size) => sum + size, 0);
  const { container, reads } = openCounting(...parts);
  const info = await container.readMediaInfo();
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  assert.deepEqual(entryOf(info, "video"), { trackNumber: VIDEO_ID, type: "video", startSeconds: 1, source: "first-packet" });
  assert.equal(info.startTimeSeconds, 1);
  assert.equal(info.startTimeSource, "first-packet");
  assert.ok(reads.lastByte < videoEnd, `a read reached byte ${reads.lastByte}, past the end ${videoEnd} of the first picture PES`);
  // What origin/main reads from the same bytes (it stops after the first picture PES): the sequence header of the picture constant.
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.deepEqual({ width: video.width, height: video.height, fps: video.fps }, { width: 64, height: 48, fps: 25 });
});

test("an MPEG-PS whose sequence header comes after its first picture PES starts at the picture's first time stamp and reads that header", { todo: "AC-8" }, async () => {
  // The first picture PES carries neither a sequence header nor a time stamp; sound from 0, 0.04 s apart, for 1.0 s; then a
  // picture PES with the sequence header and the time stamp 1.0 s. A window opened at the first picture PES would count
  // from the sound at 0 and stop the scan before that header.
  const lead = Array.from({ length: 25 }, (_, at) => packet(AUDIO_ID, at * 0.04, sound));
  const parts = [programMap(), packet(VIDEO_ID, null, sound), ...lead, packet(VIDEO_ID, 1, picture), packet(AUDIO_ID, 1.04, sound)];
  const sizes = parts.map((part) => part.length);
  const videoEnd = pack().length + sizes.slice(0, 1 + 1 + lead.length + 1).reduce((sum, size) => sum + size, 0);
  const { container, reads } = openCounting(...parts);
  const info = await container.readMediaInfo();
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  assert.deepEqual(entryOf(info, "video"), { trackNumber: VIDEO_ID, type: "video", startSeconds: 1, source: "first-packet" });
  assert.equal(info.startTimeSeconds, 1);
  assert.equal(info.startTimeSource, "first-packet");
  assert.ok(reads.lastByte < videoEnd, `a read reached byte ${reads.lastByte}, past the end ${videoEnd} of the picture PES with the sequence header`);
  // What origin/main (80b2d565) reads from the same bytes: the sequence header of the later picture PES.
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.deepEqual({ width: video.width, height: video.height, fps: video.fps }, { width: 64, height: 48, fps: 25 });
});

/** MPEG-1 video: an I, P or B picture (type 1, 2 or 3) with the given `temporal_reference`, in the order shown. */
const shown = (reference, type) => Buffer.from([0, 0, 1, 0, reference >> 2, ((reference & 3) << 6) | (type << 3) | 7, 0xff, 0xf8]);

test("an MPEG-PS whose pictures are presented before its first picture PES's time stamp counts its duration from that time stamp", { todo: "AC-8" }, async () => {
  // The scenario: the first picture PES holds the sequence header, a group of pictures and an I picture shown third
  // (`temporal_reference` 3) with the time stamp 0.12 s; the next PES, with none, holds the two B pictures shown
  // before it, from 0.04 s. The earliest picture shown is at 0.04 s, the last one shown ends at 0.12 + 0.04 s.
  const head = picture.subarray(0, 20);
  const container = open(packet(VIDEO_ID, 0.12, Buffer.concat([head, shown(3, 1)])), packet(VIDEO_ID, null, Buffer.concat([shown(1, 3), shown(2, 3)])));
  const scanned = await container.readMediaInfo();
  assert.equal(scanned.startTimeSeconds, 0.12);
  const index = await container.readPacketIndex();
  assert.ok(Math.abs(index.boundsOf(VIDEO_ID).start - 0.04) < 1e-9, `the earliest picture shown starts at ${index.boundsOf(VIDEO_ID).start}`);
  const full = await container.readMediaInfo();
  assert.equal(full.startTimeSeconds, 0.12);
  const end = 0.12 + 1 / 25;
  assert.ok(Math.abs(full.startTimeSeconds + full.durationSeconds - end) < 1e-9,
    `start ${full.startTimeSeconds} + duration ${full.durationSeconds} is ${full.startTimeSeconds + full.durationSeconds}, not the end ${end} of the last picture shown`);
});

test("an MPEG-PS whose first picture time stamp is not before the end of its indexed pictures has no duration", { todo: "AC-8" }, async () => {
  // The scenario: the first picture PES carries the time stamp 90000 s and no picture (an empty payload, so the packet
  // index reads no time stamp from it); the indexed pictures run from 0 to 10 s. The second case ends exactly at the start:
  // a difference of 0 is not greater than 0.
  const head = picture.subarray(0, 20);
  for (const { label, first } of [{ label: "a start at 90000 s", first: 90000 }, { label: "a start at 10 s, the end of the indexed pictures", first: 10 }]) {
    const container = open(packet(VIDEO_ID, first, Buffer.alloc(0)), packet(VIDEO_ID, 0, Buffer.concat([head, shown(0, 1)])), packet(VIDEO_ID, 9.96, Buffer.concat([head, shown(0, 1)])));
    const scanned = await container.readMediaInfo();
    assert.equal(scanned.startTimeSeconds, first, `${label}: the scan started the timeline at ${scanned.startTimeSeconds}`);
    const bounds = (await container.readPacketIndex()).boundsOf(VIDEO_ID);
    assert.ok(Math.abs(bounds.start) < 1e-9 && Math.abs(bounds.end - 10) < 1e-9, `${label}: the indexed pictures run from ${bounds.start} to ${bounds.end}`);
    const full = await container.readMediaInfo();
    assert.equal(full.startTimeSeconds, first, `${label}: the start was ${full.startTimeSeconds}`);
    assert.equal(full.durationSeconds, null, `${label}: the duration was ${full.durationSeconds}`);
  }
});

test("an MPEG-PS whose subtitle time stamps run past 0.7 s neither stops the scan for the picture's first time stamp nor stands as its reference", { todo: "AC-8" }, async () => {
  // Only the time stamps of video and audio streams open, measure and close the 0.7 s window (ISO/IEC 13818-1 §2.7.4).
  // A subtitle (private stream 1, substream 0x20) is muxed ahead of the sound it shows with, so its time stamps run ahead
  // of the audio's. The picture PES with the sequence header has none; the picture's first time stamp is 0.6 s.
  const subtitle = (seconds) => packet(0xbd, seconds, Buffer.from([0x20, 0, 0, 0]));
  const audioRun = (from, to) => Array.from({ length: Math.round((to - from) / 0.04) + 1 }, (_, at) => packet(AUDIO_ID, from + at * 0.04, sound));
  for (const { label, parts } of [
    // The first time stamp read after the header is the sound's, at 0; the subtitle at 0.8 s is over 0.7 s from it.
    { label: "a subtitle 0.8 s after the sound's first", parts: [packet(VIDEO_ID, null, picture), packet(AUDIO_ID, 0, sound), subtitle(0.8), ...audioRun(0.04, 0.56)] },
    // The subtitle's 5 s is the first time stamp read after the header; the sound's 0 and the picture's 0.6 s are over 0.7 s from it.
    { label: "a subtitle 5 s from the sound read after it", parts: [packet(VIDEO_ID, null, picture), subtitle(5), ...audioRun(0, 0.56)] }
  ]) {
    const all = [programMap(), ...parts, packet(VIDEO_ID, 0.6, sound), packet(AUDIO_ID, 0.6, sound), packet(AUDIO_ID, 0.64, sound)];
    const sizes = all.map((part) => part.length);
    const videoEnd = pack().length + sizes.slice(0, all.length - 2).reduce((sum, size) => sum + size, 0);
    const { container, reads } = openCounting(...all);
    const info = await container.readMediaInfo();
    assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
    assert.deepEqual(entryOf(info, "video"), { trackNumber: VIDEO_ID, type: "video", startSeconds: 0.6, source: "first-packet" }, `${label}: ${JSON.stringify(info.trackStarts)}`);
    assert.equal(info.startTimeSeconds, 0.6, `${label}: the start was ${info.startTimeSeconds}`);
    assert.equal(info.startTimeSource, "first-packet");
    assert.ok(reads.lastByte < videoEnd, `${label}: a read reached byte ${reads.lastByte}, past the end ${videoEnd} of the picture PES with the time stamp`);
    const video = (await container.readTracks()).find((track) => track.type === "video");
    assert.deepEqual({ width: video.width, height: video.height, fps: video.fps }, { width: 64, height: 48, fps: 25 }, `${label}: the sequence header was not read`);
  }
});

test("an MPEG-PS whose program map lists 0xbd takes a subtitle in private stream 1 neither as sound nor as a track of 0xbd", { todo: "AC-8" }, async () => {
  // The scenario: the program map lists 0xbd as AC-3 (type 0x81); the picture PES with the sequence header has no time stamp; a
  // DVD subtitle PES (private stream 1, substream 0x20) has the time stamp 5 s; the picture's first time stamp is 0.6 s. AC-3
  // PES (substream 0x80, a sound stream here although the map lists no 0x80) run from 0 to 0.56 s between them. A subtitle
  // counted as sound (the map's 0xbd) would be the window's reference, and the sound at 0 would stop the scan before the picture's
  // time stamp; the subtitle's time stamp is not a time stamp of the track 0xbd the map lists.
  const subtitle = packet(0xbd, 5, Buffer.from([0x20, 0, 0, 0]));
  const sounds = Array.from({ length: 15 }, (_, at) => privateAudio(at * 0.04));
  const all = [programMap(0x81, 0xbd), packet(VIDEO_ID, null, picture), subtitle, ...sounds, packet(VIDEO_ID, 0.6, sound), privateAudio(0.6), privateAudio(0.64)];
  const sizes = all.map((part) => part.length);
  const videoEnd = pack().length + sizes.slice(0, all.length - 2).reduce((sum, size) => sum + size, 0);
  const { container, reads } = openCounting(...all);
  const info = await container.readMediaInfo();
  assert.ok(Array.isArray(info.trackStarts), "readMediaInfo states no trackStarts");
  assert.deepEqual(entryOf(info, "video"), { trackNumber: VIDEO_ID, type: "video", startSeconds: 0.6, source: "first-packet" }, JSON.stringify(info.trackStarts));
  assert.equal(info.startTimeSeconds, 0.6);
  assert.equal(info.startTimeSource, "first-packet");
  assert.equal(entryOf(info, "audio"), undefined, `the track the map lists as 0xbd has an entry: ${JSON.stringify(info.trackStarts)}`);
  assert.ok(reads.lastByte < videoEnd, `a read reached byte ${reads.lastByte}, past the end ${videoEnd} of the picture PES with the time stamp`);
  const video = (await container.readTracks()).find((track) => track.type === "video");
  assert.deepEqual({ width: video.width, height: video.height, fps: video.fps }, { width: 64, height: 48, fps: 25 }, "the sequence header was not read");
});

test("an MPEG-PS with no picture keeps the first time stamp of any stream as its start", async () => {
  const info = await open(packet(AUDIO_ID, 0.2, sound), packet(AUDIO_ID, 0.22, sound)).readMediaInfo();
  assert.equal(info.startTimeSeconds, 0.2);
});
