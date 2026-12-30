import { PacketIndex } from "./PacketIndex.js";
import { RetainedBytes } from "./RetainedBytes.js";
import { SampleRuns } from "./SampleRuns.js";
import { mpegAudioFrame } from "./mpeg-audio-frame.js";
import { isMp3Codec } from "./mp3-packet-dependencies.js";
import { TEXT_REFUSED, refuseRepeatedText } from "./mp4-sample-table.js";
import { firstWhere } from "./first-where.js";
import { Statement } from "../../../utils/own-words.js";

/** The fields a `trun` may state for each of its samples: duration, size, flags and composition offset, four bytes each. */
const SAMPLE_FIELDS = [0x100, 0x200, 0x400, 0x800];

/** Fragment sample tables retain exact payload addresses and declared clocks. */
export async function readMp4Fragments({ readRange, fileSize, tracks, memory, state, firstTrackIds = null }) {
  if (!state.frames) {
    state.frames = new Map(tracks.map(track => [track.id, new SampleRuns(memory, { scale: track.scale, mediaShift: 0, shift: track.shift,
      hasDependencies: () => isMp3Codec(track.track.codecId) })]));
    state.clocks = new Map();
    state.at = 0;
    state.media = [];
  }
  // The first declared track of each number.
  const declared = new Map(tracks.toReversed().map(track => [track.id, track]));
  let firstTracksRead = 0;
  while (state.at < fileSize) {
    const at = state.at;
    if (fileSize - at < 8) throw new Statement("MP4 ends inside a fragment box header.");
    const header = await readRange(at, at + 7);
    const type = header.toString("latin1", 4, 8);
    const width = header.readUInt32BE() === 1 ? 16 : 8;
    const size = width === 16 ? Number((await readRange(at + 8, at + 15)).readBigUInt64BE()) :
      header.readUInt32BE() || fileSize - at;
    if (!Number.isSafeInteger(size) || size < width || size > fileSize - at) throw new Statement("MP4 fragment box exceeds the file.");
    if (type === "mdat") state.media.push([at + width, at + size]);
    if (type === "moof") {
      const allocation = new RetainedBytes(memory);
      // What the tracks this fragment names held before it.
      const before = new Map();
      try {
        const bytes = await allocation.read(size, () => readRange(at, at + size - 1));
        let precedingEnd = at;
        const fragments = children(bytes, width, bytes.length, "traf");
        if (!fragments.length) throw new Statement("MP4 fragment has no track runs.");
        for (const traf of fragments) {
          const tfhd = child(bytes, traf.dataOffset, traf.end, "tfhd");
          if (!tfhd || tfhd.dataOffset + 8 > tfhd.end) throw new Statement("MP4 fragment has no complete track header.");
          const flags = bytes.readUIntBE(tfhd.dataOffset + 1, 3);
          const id = bytes.readUInt32BE(tfhd.dataOffset + 4);
          const track = declared.get(id);
          if (!track) throw new Statement("MP4 fragment names an undeclared track.");
          if (!before.has(id)) before.set(id, { length: state.frames.get(id).length, clock: state.clocks.get(id) });
          let cursor = tfhd.dataOffset + 8;
          const take = width => {
            if (cursor + width > tfhd.end) throw new Statement("MP4 fragment defaults are truncated.");
            const value = width === 8 ? Number(bytes.readBigUInt64BE(cursor)) : bytes.readUInt32BE(cursor);
            cursor += width;
            if (!Number.isSafeInteger(value)) throw new Statement("MP4 fragment default exceeds its integer range.");
            return value;
          };
          const base = flags & 1 ? take(8) : flags & 0x20000 ? at : precedingEnd;
          const description = flags & 2 ? take(4) : track.description;
          if (description !== 1) throw new Statement("MP4 fragment changes its sample description.");
          const defaultDuration = flags & 8 ? take(4) : track.duration;
          const defaultSize = flags & 16 ? take(4) : track.size;
          const defaultFlags = flags & 32 ? take(4) : track.flags;
          if (cursor !== tfhd.end) throw new Statement("MP4 fragment defaults contain undeclared fields.");
          const tfdt = child(bytes, traf.dataOffset, traf.end, "tfdt");
          let decode = state.clocks.get(id) ?? 0;
          if (tfdt) {
            const wide = bytes[tfdt.dataOffset] === 1;
            if (bytes[tfdt.dataOffset] > 1 || tfdt.dataOffset + (wide ? 12 : 8) > tfdt.end) throw new Statement("MP4 fragment decode clock is truncated.");
            decode = wide ? Number(bytes.readBigUInt64BE(tfdt.dataOffset + 4)) : bytes.readUInt32BE(tfdt.dataOffset + 4);
            if (!Number.isSafeInteger(decode)) throw new Statement("MP4 fragment decode clock exceeds its integer range.");
          }
          let address = base;
          for (const trun of children(bytes, traf.dataOffset, traf.end, "trun")) {
            if (trun.dataOffset + 8 > trun.end || bytes[trun.dataOffset] > 1) throw new Statement("MP4 fragment run header is invalid.");
            const runFlags = bytes.readUIntBE(trun.dataOffset + 1, 3);
            const count = bytes.readUInt32BE(trun.dataOffset + 4);
            let field = trun.dataOffset + 8;
            const read = signed => {
              if (field + 4 > trun.end) throw new Statement("MP4 fragment sample field is truncated.");
              const value = signed ? bytes.readInt32BE(field) : bytes.readUInt32BE(field);
              field += 4;
              return value;
            };
            if (runFlags & 1) address = base + read(true);
            const firstFlags = runFlags & 4 ? read(false) : defaultFlags;
            const sampleBytes = 4 * SAMPLE_FIELDS.filter(flag => runFlags & flag).length;
            if (count * sampleBytes !== trun.end - field) {
              throw new Statement(`MP4 fragment sample count differs from its run size: ${count} of ${sampleBytes} bytes in ${trun.end - field}.`);
            }
            // Samples that state nothing of their own are one run: of those only the first may have other flags.
            const inRun = sampleBytes ? 1 : count;
            for (let sample = 0; sample < count; sample += inRun) {
              const duration = runFlags & 0x100 ? read(false) : defaultDuration;
              const size = runFlags & 0x200 ? read(false) : defaultSize;
              const flags = runFlags & 0x400 ? read(false) : sample === 0 ? firstFlags : defaultFlags;
              const composition = runFlags & 0x800 ? read(bytes[trun.dataOffset] === 1) : 0;
              if (!(duration > 0) || !(size > 0) || !Number.isSafeInteger(address) || address < 0 ||
                  address + inRun * size > fileSize || !Number.isSafeInteger(decode + inRun * duration)) {
                throw new Statement(`MP4 fragment sample timing or address is invalid: ${inRun} of ${size} bytes at ${address} in a file of ${fileSize}.`);
              }
              if (track.track.codecId === "mpeg_audio") {
                if (size < 4) throw new Statement("MP4 MPEG audio first sample header is truncated.");
                const facts = mpegAudioFrame(await readRange(address, address + 3));
                track.track.codecId = facts.codecId;
                track.track.channels = facts.channels;
                track.track.samplingFrequency = facts.sampleRate;
              }
              state.frames.get(id).pushRun({ count: inRun, ticks: decode, duration, composition, address, size,
                keyframe: !(flags & 0x10000), restKeyframe: !(defaultFlags & 0x10000) });
              decode += inRun * duration;
              address += inRun * size;
            }
          }
          state.clocks.set(id, decode);
          precedingEnd = address;
        }
      } catch (error) {
        for (const [id, { length, clock }] of before) {
          state.frames.get(id).length = length;
          if (clock === undefined) state.clocks.delete(id);
          else state.clocks.set(id, clock);
        }
        throw error;
      } finally { allocation.dispose(); }
    }
    state.at += size;
    if (firstTrackIds) {
      while (state.frames.get(firstTrackIds[firstTracksRead])?.length > 0) firstTracksRead++;
      if (firstTracksRead === firstTrackIds.length) return null;
    }
  }
  try {
    for (const track of tracks) refuseFragmentSamples(state.frames.get(track.id), track.track.type, state.media, fileSize);
  } catch (error) {
    // A refused file keeps nothing admitted: its records are let go of, and a later read begins anew.
    for (const frames of state.frames.values()) frames.dispose();
    state.frames = null;
    throw error;
  }
  const index = new PacketIndex({ packetMemory: memory });
  for (const track of tracks) {
    const frames = state.frames.get(track.id);
    index.declareTrack(track.id, { type: track.track.type, codecId: track.track.codecId,
      prerollSeconds: track.track.seekPrerollSeconds ?? 0, reorderDepth: track.track.reorderDepth ?? 0 });
    if (track.track.type === "subtitle") {
      try { refuseRepeatedText(() => frames.runs(), track.id, fileSize); }
      catch (error) {
        index.refuse(track.id, TEXT_REFUSED, error.message);
        frames.dispose();
        continue;
      }
    }
    index.sharePackets(track.id, frames);
    index.complete(track.id);
  }
  return index;
}

/**
 * Refuse a track whose samples lie outside the media boxes, and a picture or sound whose samples of all fragments together
 * state more bytes than the file; text is judged by {@link refuseRepeatedText}.
 */
function refuseFragmentSamples(frames, type, media, fileSize) {
  let stated = 0;
  // A run has no gap and two boxes have a header between them: a run lies in one box when each of its samples does.
  for (const { address, count, size } of frames.runs()) {
    stated += count * size;
    if (!insideMedia(media, address, address + count * size - 1)) throw new Statement("MP4 fragment sample is outside its media data boxes.");
  }
  if (type !== "subtitle" && stated > fileSize) {
    throw new Statement(`MP4 fragment sample sizes exceed the file: ${frames.length} samples of ${stated} bytes in ${fileSize}.`);
  }
}

/** Whether one media data box holds bytes `start` to `end`; the boxes are in file order and do not overlap. */
function insideMedia(media, start, end) {
  const after = firstWhere(0, media.length, at => media[at][0] > start);
  return after > 0 && end < media[after - 1][1];
}

function children(bytes, start, end, wanted) {
  const found = [];
  for (let at = start; at < end;) {
    if (end - at < 8) throw new Statement("MP4 fragment child header is truncated.");
    const stated = bytes.readUInt32BE(at);
    const width = stated === 1 ? 16 : 8;
    if (end - at < width) throw new Statement("MP4 fragment extended child header is truncated.");
    const size = stated === 1 ? Number(bytes.readBigUInt64BE(at + 8)) : stated || end - at;
    if (!Number.isSafeInteger(size) || size < width || size > end - at) {
      throw new Statement("MP4 fragment child exceeds its parent.");
    }
    if (bytes.toString("latin1", at + 4, at + 8) === wanted) found.push({ dataOffset: at + width, end: at + size });
    at += size;
  }
  return found;
}

function child(bytes, start, end, wanted) {
  const found = children(bytes, start, end, wanted);
  if (found.length > 1) throw new Statement(`MP4 fragment repeats ${wanted}.`);
  return found[0] ?? null;
}
