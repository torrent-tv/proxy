import { ElementReader } from "./ebml-stream.js";
import { readVint } from "./ebml-reader.js";
import { blockSeconds, readBlockHeader } from "./matroska-clusters.js";
import { PacketIndex } from "./PacketIndex.js";
import { PacketRecords } from "./PacketRecords.js";
import { isMp3Codec } from "./mp3-packet-dependencies.js";
import { followingPacketTime } from "./following-packet-time.js";
import { Statement } from "../../../utils/own-words.js";

const CLUSTER = 0x1f43b675;
const LEVEL_ONE = new Set([CLUSTER, 0x1c53bb6b, 0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1043a770, 0x1941a469, 0x1254c367]);

/** Index frame addresses by reading structural headers, never frame bodies. */
export async function readMatroskaPackets(params) {
  const { tracks, endSeconds, interval, packetMemory, state = {} } = params;
  const outcome = await walkMatroskaPackets({ ...params, state });
  const declared = recordedTracks(tracks, params.trackIds);
  const complete = outcome === "end";
  return buildMatroskaIndex({ declared, streams: state.packets, endSeconds,
    complete: complete ? new Set(declared.keys()) : new Set(), covered: complete ? null : interval, packetMemory });
}

/**
 * The tracks a walk records: every media track, or only those named.
 *
 * @param {object[]} tracks
 * @param {number[]} [trackIds]
 * @returns {Map<number, object>}
 */
function recordedTracks(tracks, trackIds) {
  return new Map(tracks.filter(track => ["video", "audio", "subtitle"].includes(track.type) &&
    (!trackIds || trackIds.includes(track.trackNumber))).map(track => [track.trackNumber, track]));
}

/**
 * Walk the clusters from where `state` stopped, recording the packets of the
 * tracks it records, until the interval is covered (`isCovered`, by default
 * over this state's own records), the walk reaches `until` — where another
 * reading of the same tracks begins — or the segment ends.
 *
 * Only the named tracks are recorded: a soundtrack read on its own kept the
 * picture's table as well, half of 37.9 MB on r47's order (torrent-tv/meta#178).
 *
 * `readsThrough(start)` is one past the last byte the walk will read from
 * `start` on, where the caller knows it: those are read a portion at a time
 * across clusters too.
 *
 * `clusterAt` is a place a Cluster must start at: a walk that comes to it and
 * finds another element, or none, stops there and answers "misplaced". It looks
 * at the header it reads next in any case, through the same reader.
 * `clusterStarts`, when given, is told where each Cluster the walk enters starts.
 *
 * A walk whose `isCurrent` turns false stops at the next cluster, where its
 * state is whole, and answers "obsolete".
 *
 * @returns {Promise<"covered" | "until" | "end" | "obsolete" | "misplaced">}
 */
export async function walkMatroskaPackets({ readRange, fileSize, portionBytes, layout, tracks, trackIds, interval, packetMemory, state, until = null, isCovered = null, readsThrough = null, isCurrent = null, holdsUntil = null, clusterAt = null, clusterStarts = null }) {
  // INSIDE A CLUSTER EVERY BLOCK HEADER IS READ, so its bytes are read a
  // portion at a time up to the cluster's end, and never past it. Read a
  // header at a time, each a read of a few bytes from the torrent thread, the
  // soundtrack's second piece of a copied 1080p film took 29.6 s on Home
  // Assistant while that thread was downloading (r52, torrent-tv/meta#178).
  // A portion not all downloaded is asked for whole and the walk goes on from
  // the same block once it is: read on header by header up to the gap, a walk
  // held the file's reads 50 s and the picture's input waited behind it
  // (r54). The headers lie throughout the portion, so it is all needed.
  // Between clusters only their headers are read.
  let readableUntil = null;
  // `holdsUntil` bounds a portion by what the reader holds, so a walk over a
  // copy reads up to its end what it needs, not a portion past it (r63).
  const reader = new ElementReader({ read: readRange, fileSize, portionBytes, prefetch: true,
    readableUntil: start => {
      const reach = Math.max(readableUntil ?? start, readsThrough?.(start) ?? start);
      const held = holdsUntil?.(start);
      return Number.isFinite(held) ? Math.min(reach, held) : reach;
    } });
  const declared = recordedTracks(tracks, trackIds);
  const declaredNumbers = new Set(tracks.map(track => track.trackNumber));
  if (!state.packets) {
    state.packets = new Map([...declared.keys()].map(id => [id, new PacketRecords(packetMemory)]));
    state.at ??= layout.firstClusterAt ?? layout.segmentEnd;
  }
  const packets = state.packets;
  const closingSyncAt = matroskaClosingSyncAt(interval?.to);
  const covered = isCovered ?? (() => intervalCovered(declared, packets, interval, closingSyncAt));
  const limit = Math.min(until ?? layout.segmentEnd, layout.segmentEnd);
  if (covered()) return "covered";
  let at = state.at;
  while (at < limit) {
    if (!state.cluster && isCurrent?.() === false) return "obsolete";
    if (!state.cluster && at === clusterAt && (await reader.header(at, layout.segmentEnd))?.id !== CLUSTER) return "misplaced";
    const element = state.cluster?.element ?? await validHeader(reader, at, layout.segmentEnd);
    if (element.id !== CLUSTER) {
      if (element.end === null) throw new Statement("An unknown-sized Matroska element is not a Cluster.");
      at = element.end;
      state.at = at;
      continue;
    }
    const limit = element.end ?? layout.segmentEnd;
    if (!state.cluster) {
      state.cluster = { element, cursor: element.dataOffset, clusterTicks: null };
      clusterStarts?.set(at, true);
    }
    readableUntil = limit;
    let { cursor, clusterTicks } = state.cluster;
    while (cursor < limit) {
      const child = await validHeader(reader, cursor, limit);
      if (element.end === null && LEVEL_ONE.has(child.id)) break;
      if (cursor === clusterAt) return "misplaced";
      if (child.end === null) throw new Statement("Matroska Cluster child has unknown size.");
      if (child.id === 0xe7) {
        clusterTicks = await reader.uint(child, limit);
        if (clusterTicks === null) throw new Statement("Matroska Timestamp has an invalid integer size.");
      } else if (child.id === 0xa3 || child.id === 0xa0) {
        if (clusterTicks === null) throw new Statement("Matroska block precedes its Cluster Timestamp.");
        const block = child.id === 0xa3 ? { element: child, duration: null, referenced: false } : await blockGroup(reader, child);
        if (block.element) {
          const first = await reader.bytes(block.element.dataOffset, 1);
          let trackWidth = 1;
          while (trackWidth <= 8 && !(first[0] & (1 << (8 - trackWidth)))) trackWidth++;
          if (trackWidth > 8 || trackWidth + 3 > block.element.size) throw new Statement("Matroska block header is truncated.");
          const head = await reader.bytes(block.element.dataOffset, trackWidth + 3);
          const header = readBlockHeader(head, 0, head.length);
          const track = header && declared.get(header.trackNumber);
          if (!header) throw new Statement("Matroska block header is truncated.");
          if (!track) {
            if (!declaredNumbers.has(header.trackNumber)) throw new Statement("Matroska block names an undeclared media track.");
            cursor = child.end;
            state.cluster.cursor = cursor;
            continue;
          }
          const ranges = await frameRanges(reader, block.element, header);
          const duration = block.duration === null ? track.defaultDurationSeconds ?? 0 : block.duration * layout.secondsPerTick / ranges.length;
          if (ranges.length > 1 && !(duration > 0)) throw new Statement("Matroska laced frames need a declared or codec-derived duration.");
          const pts = blockSeconds(clusterTicks, header.relativeTicks, track, layout.secondsPerTick);
          const records = packets.get(header.trackNumber);
          const previousLength = records.length;
          try {
          for (let frame = 0; frame < ranges.length; frame++) {
            const padding = paddingForFrame(block.discardPaddingSeconds ?? 0, duration, ranges.length, frame);
            records.push({ pts: pts + frame * duration, duration,
              ...(track.type === "audio" && isMp3Codec(track.codecId)
                ? { decodeFromIndex: records.length, decodeDependencyUnknown: true } : {}),
              ...(padding ? { discardPaddingSeconds: padding } : {}),
              keyframe: child.id === 0xa3 ? !!(header.flags & 0x80) : !block.referenced,
              ranges: [ranges[frame]] });
          }
          // Its end is the next line's beginning, which only a reading that goes on to it knows.
          if (track.type === "subtitle" && !(duration > 0)) state.holdsUnended = true;
          } catch (error) {
            records.length = previousLength;
            throw error;
          }
        }
      } else if (child.id === 0xaf) throw new Statement("Matroska media blocks are encrypted.");
      cursor = child.end;
      state.cluster.cursor = cursor;
      state.cluster.clusterTicks = clusterTicks;
      if (covered()) return "covered";
    }
    if (cursor <= at) throw new Error("Matroska packet walk did not advance.");
    at = element.end ?? cursor;
    state.at = at;
    state.cluster = null;
    readableUntil = null;
    // Asked before the next header is read: a caller may need the walk past
    // this cluster and no byte of the one after it.
    if (covered()) return "covered";
  }
  if (at < layout.segmentEnd) return "until";
  state.reachedEnd = true;
  return "end";
}

function paddingForFrame(seconds, duration, count, frame) {
  if (!seconds || count === 1) return seconds;
  const padding = Math.round(seconds * 1e9), frameTime = Math.round(duration * 1e9);
  if (Math.abs(padding) > frameTime * count) throw new Statement("Matroska DiscardPadding exceeds its laced block duration.");
  const preceding = padding < 0 ? frame : count - frame - 1;
  return Math.sign(padding) * Math.max(0, Math.min(frameTime, Math.abs(padding) - preceding * frameTime)) / 1e9;
}

/** The existing reorder-depth proof: all packets before this time have arrived. */
function coveredThrough(track, stream) {
  const depth = track.type === "video" ? track.reorderDepth : 0;
  if (!Number.isSafeInteger(depth) || depth < 0 || stream.length <= depth) return null;
  let through = Infinity;
  for (let position = stream.length - depth - 1; position < stream.length; position++) through = Math.min(through, stream.ptsAt(position));
  return through;
}

/** The packet table retains the active closing-sync search across resumed walks. */
export function matroskaClosingSyncAt(to) {
  return stream => stream.hasSyncAtTime(to);
}

/** Copy needs the closing sync itself, or proof that it is absent. */
export function matroskaTrackCovered(track, stream, interval, closingSync) {
  const through = coveredThrough(track, stream);
  if (through === null || through < interval.to) return false;
  if (track.type !== "video" || interval.modes?.[track.trackNumber] !== "copy") return true;
  return (!interval.endsWithSource && through > interval.to) || closingSync();
}

function intervalCovered(declared, packets, interval, closingSyncAt) {
  if (!interval || !Number.isFinite(interval.to)) return false;
  const requested = [...declared].filter(([id, track]) => interval.trackIds
    ? interval.trackIds.includes(id) : ["video", "audio"].includes(track.type));
  return requested.length > 0 && requested.every(([id, track]) => {
    const stream = packets.get(id);
    return matroskaTrackCovered(track, stream, interval, () => closingSyncAt(stream));
  });
}

/**
 * A packet index over the given streams of the declared tracks.
 *
 * `complete` names the tracks no packet follows; `covered` is the interval
 * the other requested tracks are known to reach. For copied video, the index
 * states the tail's actual frontier, the same proof that stops the walk.
 * A declared track with no stream is declared empty.
 */
export function buildMatroskaIndex({ declared, streams, endSeconds, complete, covered, packetMemory }) {
  const index = new PacketIndex();
  for (const [id, track] of declared) {
    index.declareTrack(id, { type: track.type, codecId: track.codecId, codecRanges: track.codecRanges ?? [], prerollSeconds: track.seekPrerollSeconds ?? 0, reorderDepth: track.reorderDepth ?? 0 });
    const stream = streams.get(id);
    if (!stream) continue;
    let needsFollowing = false;
    for (let position = 0; position < stream.length; position++) {
      if (stream.durationAt(position) === 0 || stream.derivedDurationAt(position)) { needsFollowing = true; break; }
    }
    if (needsFollowing) {
      const endFor = followingPacketTime(stream, complete.has(id) ? endSeconds : null, packetMemory);
      let endFromSegment = false;
      try { for (let position = 0; position < stream.length; position++) {
        if (stream.durationAt(position) !== 0 && !stream.derivedDurationAt(position)) continue;
        const pts = stream.ptsAt(position), end = endFor(pts);
        stream.setDuration(position, Number.isFinite(end) && end > pts ? end - pts : 0, true);
        // A block of the latest time with no duration of its own ends at the
        // segment's declared duration, not at an end the track states
        // (torrent-tv/meta#239).
        if (!(pts < endFor.latest)) endFromSegment = true;
      } } finally { endFor.dispose(); }
      if (endFromSegment && complete.has(id)) index.endNotStated(id);
    }
    index.sharePackets(id, stream);
    if (complete.has(id)) index.complete(id);
    else if (covered && (covered.trackIds ? covered.trackIds.includes(id) : ["video", "audio"].includes(track.type))) {
      const through = track.type === "video" && covered.modes?.[id] === "copy" ? coveredThrough(track, stream) : covered.to;
      if (through !== null) index.coverThrough(id, Math.max(0, through));
    }
  }
  return index;
}

async function validHeader(reader, at, limit) {
  const element = await reader.header(at, limit);
  if (!element || (element.end !== null && element.end > limit)) throw new Statement("Matroska element exceeds its parent.");
  return element;
}

async function blockGroup(reader, parent) {
  const result = { element: null, duration: null, referenced: false };
  for (let at = parent.dataOffset; at < parent.end;) {
    const child = await validHeader(reader, at, parent.end);
    if (child.end === null) throw new Statement("Matroska BlockGroup child has unknown size.");
    if (child.id === 0xa1) {
      if (result.element) throw new Statement("Matroska BlockGroup declares multiple Blocks.");
      result.element = child;
    }
    if (child.id === 0x9b) {
      result.duration = await reader.uint(child, parent.end);
      if (result.duration === null) throw new Statement("Matroska BlockDuration has an invalid integer size.");
    }
    if (child.id === 0x75a2) {
      if (child.size < 1 || child.size > 8) throw new Statement("Matroska DiscardPadding has an invalid integer size.");
      const bytes = await reader.bytes(child.dataOffset, child.size);
      const signed = Buffer.alloc(8, bytes[0] & 128 ? 255 : 0);
      bytes.copy(signed, 8 - bytes.length);
      const nanoseconds = Number(signed.readBigInt64BE());
      if (!Number.isSafeInteger(nanoseconds)) throw new Statement("Matroska DiscardPadding exceeds its exact time range.");
      result.discardPaddingSeconds = nanoseconds / 1e9;
    }
    if (child.id === 0xfb) result.referenced = true;
    if (child.id === 0xa4) throw new Statement("Matroska packet changes CodecState; its packet configuration must be indexed.");
    at = child.end;
  }
  return result;
}

/** Decode all lacing forms without copying a frame to inspect its length. */
async function frameRanges(reader, element, header) {
  let at = element.dataOffset + header.dataOffset;
  const lacing = header.flags & 6;
  if (!lacing) return [[at, element.end - 1]];
  const count = (await reader.bytes(at++, 1))[0] + 1;
  const sizes = [];
  if (lacing === 2) {
    for (let frame = 0; frame < count - 1; frame++) {
      let size = 0, byte;
      do {
        if (at >= element.end) throw new Statement("Matroska Xiph lace is truncated.");
        byte = (await reader.bytes(at++, 1))[0];
        size += byte;
      } while (byte === 255);
      sizes.push(size);
    }
  } else if (lacing === 6) {
    for (let frame = 0; frame < count - 1; frame++) {
      const bytes = await reader.bytes(at, Math.min(8, element.end - at));
      const size = readVint(bytes, 0, false);
      if (!size || size.value === null) throw new Statement("Matroska EBML lace is truncated.");
      at += size.length;
      sizes.push(frame === 0 ? Number(size.value) : sizes.at(-1) + Number(size.value) - (2 ** (7 * size.length - 1) - 1));
    }
  } else {
    if ((element.end - at) % count !== 0) throw new Statement("Matroska fixed lace does not divide its payload.");
    for (let frame = 0; frame < count - 1; frame++) sizes.push((element.end - at) / count);
  }
  sizes.push(element.end - at - sizes.reduce((sum, size) => sum + size, 0));
  return sizes.map(size => {
    if (!Number.isSafeInteger(size) || size <= 0 || at + size > element.end) throw new Statement("Matroska lace exceeds its frame data.");
    const range = [at, at + size - 1];
    at += size;
    return range;
  });
}
