/**
 * @file The bytes one segment reads, from an index its container already
 * holds, for the download map's pass (torrent-tv/meta#178).
 *
 * The pass works out every segment of every output a viewer watches, one at a
 * time. A segment read from the original file is answered by arithmetic over
 * the index; a soundtrack segment of an AVI needs the sound's packet table,
 * which is built once for the whole film. While that table was being built the
 * pass waited for it, and the picture's segments after the soundtrack's first
 * were not stated to the swarm: field r42 (Home Assistant, 2026-10-14), the
 * picture's next piece was asked for 4.0 s after its input asked for it, 3.2 s
 * of that behind the table.
 */
import { SegmentInputs } from "./SegmentInputs.js";

/**
 * @param {object} container - Has `supportsOriginalSourceRanges`, `readSourceRanges` and `readPacketIndex`;
 *   `packetWalkRanges` where a packet table is read from bytes the container can name in advance.
 * @param {{ interval: object, tracks: object[], mode: (track: object) => string }} segment
 * @param {(built: Promise<void>) => void} whenBuilt - Given a promise that settles when a table
 *   still being built is built or refused, when the answer is "pending".
 * @returns {Promise<{ kind: string, ranges?: Array<[number, number]> }>} `pending` when the
 *   answer waits for a table still being built.
 */
export async function directSegmentInput(container, segment, whenBuilt) {
  const read = () => readDirectly(container, segment, whenBuilt);
  // A read of its own to the memory of indexes: made beside the file's queue, it may hold what a queued read is refused for.
  return container.packetMemory?.reading ? container.packetMemory.reading(read) : read();
}

async function readDirectly(container, { interval, tracks, mode }, whenBuilt) {
  if (await container.supportsOriginalSourceRanges(interval) === true) return container.readSourceRanges(interval);
  // A soundtrack read from its own packets is prepared by walking the
  // clusters that hold them, so those are the bytes it waits for: the map and
  // the start forecast are told them, as for the picture. Told only the
  // packets once the walk had found them, a far piece's bytes were unknown
  // until downloaded, the forecast never stood, and a copied 1080p film did not
  // start in 275 s (r53, torrent-tv/meta#178).
  const walked = await container.packetWalkRanges?.(interval);
  if (walked) return walked;
  // The table is begun, or joined, and not waited for.
  if (container.packetTableWouldWait?.(interval) === true) {
    whenBuilt(container.readPacketIndex(interval).then(() => undefined, () => undefined));
    return { kind: "pending" };
  }
  const index = await container.readPacketIndex(interval);
  try {
    await index.prepareAudioDependencies?.(interval, container.readRange);
    return new SegmentInputs({ index, tracks }).forInterval({ ...interval, mode });
  } finally {
    if (index.disposeAfterUse === true) index.dispose();
  }
}
