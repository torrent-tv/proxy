/**
 * @file What a check hands to the admission in place of the view and the call the product has (torrent-tv/meta#588): a list of
 * packets that answers `bytesOf` as a view does, and the input's stream asked for as the writer asks for it.
 */

/** `packets` answering `bytesOf(first, last)`, places in the list, both inclusive; a view that answers it is left as it is. */
export function asView(packets) {
  if (packets.bytesOf) return packets;
  return Object.defineProperty(packets, "bytesOf", { value: (first, last) => packets.slice(first, last + 1)
    .reduce((total, packet) => total + packet.ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0), 0) });
}

/** `source` with the packets of each of its tracks answering as a view does. */
export function viewed(source) {
  for (const track of source.input.tracks) asView(track.packets);
  return source;
}

/** The bytes of an admitted input's first stream, with the options the writer passes. */
export const streamOf = admitted => admitted.stream({ originSeconds: admitted.originSeconds, includeHeader: true, written: null });
