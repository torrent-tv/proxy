/**
 * @file The packets of an interval as a check gives them: tables of a long soundtrack, one of each kind the index reads, and a
 * stand-in of the view an input holds that counts what is asked of it (torrent-tv/meta#588).
 */

import { PacketIndex } from "../../../services/media/container/PacketIndex.js";
import { PacketRecords } from "../../../services/media/container/PacketRecords.js";
import { PacketRecordsChain } from "../../../services/media/container/PacketRecordsChain.js";
import { SampleRuns } from "../../../services/media/container/SampleRuns.js";
import { asView } from "./packet-views.js";

/** Packets in a second. */
export const RATE = 48000;
/** Where the first packet lies; each has one byte, and the next adjoins it. */
export const FIRST_BYTE = 1000;

/** Packet `at` of the soundtrack, as records state it; a table of runs gives its decode time too. */
export const soundPacket = at => ({ pts: at / RATE, duration: 1 / RATE, keyframe: true, ranges: [[FIRST_BYTE + at, FIRST_BYTE + at]] });

function recordsOf(first, end, memory) {
  const records = new PacketRecords(memory);
  for (let at = first; at < end; at++) records.push(soundPacket(at));
  return records;
}

/** Per kind of table a soundtrack of `count` packets, and the tables to let go of when its source is forgotten. */
export const SOUND_TABLES = {
  "runs of an MP4": (count, memory) => {
    const table = new SampleRuns(memory, { scale: RATE, mediaShift: 0, shift: 0 });
    table.pushRun({ count, ticks: 0, duration: 1, composition: 0, address: FIRST_BYTE, size: 1, keyframe: true, restKeyframe: true });
    return { table, parts: [table] };
  },
  "single records": (count, memory) => {
    const table = recordsOf(0, count, memory);
    return { table, parts: [table] };
  },
  "joined readings of a Matroska track": (count, memory) => {
    const cuts = [0, Math.floor(count / 3), Math.floor(count / 2), count];
    const parts = cuts.slice(1).map((end, part) => recordsOf(cuts[part], end, memory));
    return { table: new PacketRecordsChain(parts), parts };
  }
};

export const SOUND_TRACK = { type: "audio", trackNumber: 1, codecId: "pcm_u8", samplingFrequency: RATE, channels: 1, bitDepth: 8 };

/** The index of a soundtrack that is known to its end. */
export function indexOf(table) {
  const index = new PacketIndex();
  index.declareTrack(SOUND_TRACK.trackNumber, { type: "audio", codecId: SOUND_TRACK.codecId });
  index.sharePackets(SOUND_TRACK.trackNumber, table);
  index.complete(SOUND_TRACK.trackNumber);
  return index;
}

/**
 * The view of `packets` with what was asked of it: `asked.made` packets were given, and `asked.listed` lists of them were made.
 * A place outside it gives `undefined`.
 */
export function countedPackets(packets) {
  const asked = { made: 0, listed: 0 };
  const give = packet => { asked.made++; return { ...packet }; };
  const listed = name => (...rest) => { asked.listed++; return packets.map(packet => ({ ...packet }))[name](...rest); };
  // The bytes of its packets are stated without one being given, as a view states them.
  const view = { length: packets.length, bytesOf: (first, last) => asView([...packets]).bytesOf(first, last),
    at: place => place >= 0 && place < packets.length ? give(packets[place]) : undefined,
    *[Symbol.iterator]() { for (const packet of packets) yield give(packet); },
    *runs() { for (const packet of packets) yield { count: 1, address: packet.ranges[0][0], size: 0, at: () => give(packet) }; },
    ...Object.fromEntries(["map", "reduce", "filter", "slice", "forEach", "some", "every"].map(name => [name, listed(name)])) };
  return { view, asked };
}
