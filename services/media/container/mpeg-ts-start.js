// The numbers: OpenSpec change `transport-stream-start`, design.md.
const WIDTHS = [188, 192, 204];
/** `CHECK_COUNT` of FFmpeg's `mpegts_probe`. */
const PACKETS = 10;
/** `MAX_RESYNC_SIZE` of FFmpeg: how many sync positions are looked at. */
const REACH = 65_536;
/** The header, the adaptation field length and its flags. */
const HEADER_BYTES = 6;
/** What a stream at byte 0 is found by. */
const FIRST_READ = PACKETS * 204;
/** Up to the header of the last start's last packet. */
const SEARCH_BYTES = REACH - 1 + (PACKETS - 1) * 204 + HEADER_BYTES;

/**
 * Where the packets of a transport stream (ISO/IEC 13818-1) begin, or null.
 * `head` holds the file's first bytes, already read; the search reads on from them.
 *
 * @returns {Promise<{ start: number, width: number, sync: number } | null>}
 */
export async function findTransportStreamStart({ readRange, head, fileSize, portionBytes }) {
  const limit = Math.min(fileSize, SEARCH_BYTES);
  const portion = portionBytes > 0 ? portionBytes : Infinity;
  const bytes = Buffer.alloc(limit);
  let held = head.copy(bytes);
  const holdTo = async (end) => {
    while (held < end) {
      const next = Math.min(held < FIRST_READ ? FIRST_READ : limit, held + portion, limit);
      (await readRange(held, next - 1)).copy(bytes, held);
      held = next;
    }
  };
  for (let position = 0; position < Math.min(REACH, fileSize); position++) {
    if (position >= held) await holdTo(position + 1);
    if (bytes[position] !== 0x47) continue;
    for (const width of WIDTHS) {
      const sync = width === 192 ? 4 : 0;
      const start = position - sync;
      if (start < 0) continue;
      const count = Math.min(PACKETS, Math.floor((fileSize - start) / width));
      // A shorter file is a stream only as whole packets from its first byte to its last.
      if (count < PACKETS && (count === 0 || start !== 0 || fileSize % width !== 0)) continue;
      const counters = new Map();
      let packet = 0;
      for (; packet < count; packet++) {
        const at = position + packet * width;
        if (at + HEADER_BYTES > held) await holdTo(at + HEADER_BYTES);
        if (!packetHolds(bytes, at, counters)) break;
      }
      if (packet === count) return { start, width, sync };
    }
  }
  return null;
}

/** Whether a packet header is at `at` and its counter follows those already seen. */
function packetHolds(bytes, at, counters) {
  const control = (bytes[at + 3] >> 4) & 3;
  if (bytes[at] !== 0x47 || bytes[at + 1] & 0x80 || control === 0 || (control === 2 && bytes[at + 4] !== 183)) return false;
  const pid = ((bytes[at + 1] & 31) << 8) | bytes[at + 2];
  // Null packets and packets without payload do not count.
  if (pid === 0x1fff || control === 2) return true;
  const counter = bytes[at + 3] & 15;
  const before = counters.get(pid);
  const repeated = before?.counter === counter;
  const discontinuity = control === 3 && bytes[at + 4] > 0 && (bytes[at + 5] & 0x80) !== 0;
  if (before && !discontinuity && (repeated ? before.repeated : counter !== ((before.counter + 1) & 15))) return false;
  counters.set(pid, { counter, repeated });
  return true;
}
