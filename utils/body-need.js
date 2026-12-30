/**
 * @file The memory a body needs, and what the parser builds from what a torrent states (torrent-tv/meta#588): the
 * measured points and the arithmetic over them. Asked by the main thread for the bodies of requests
 * (`services/transport/body-room.js`) and by the torrent thread for a description from a web server
 * (`services/torrent/worker/description-room.js`).
 */

/*
 * Max size of a single data-channel message the proxy advertises (SDP
 * `a=max-message-size`) and will accept: libdatachannel's own default.
 *
 * It was 16 MiB so that a page could send a large .torrent in one message
 * (Poirot: ~560 KB base64). The page has cut every request body above 128 KiB
 * into 64 KiB frames since server 0.8.58 (`REQUEST_CHUNK_BYTES`), and the
 * proxy's responses go in reader-sized frames, so no message needs more.
 *
 * What 16 MiB also did: libdatachannel sizes usrsctp's send buffer to at least
 * this value (`SctpTransport`, v0.24.2), and its queue is shared by every
 * channel of a connection. A forecast answer or a probe then waited behind up
 * to 16 MiB of video: 2.8-5.1 s on Home Assistant while copied 1080p pieces
 * crossed (r46, torrent-tv/meta#178). At the default the buffer is the 1 MiB
 * libdatachannel gives usrsctp (`SctpTransport::SetSettings`).
 */
export const MAX_DC_MESSAGE_BYTES = 256 * 1024;

/*
 * The measured points of openspec change `body-by-free-memory`, design.md, "Measurements": Node 24.23.0, 2026-12-29,
 * the median growth of the highest resident memory of the main thread and of the torrent thread, added.
 */

/** [body bytes, memory it needs]: the largest real `.torrent` of 574, then built one-film torrents. */
export const BODY_POINTS = [
  [925_204, 139_587_596],
  [2_097_064, 231_493_928],
  [5_592_316, 411_379_420],
  [11_184_716, 690_371_892],
  [16_777_120, 912_101_832],
  [32_156_240, 1_263_336_280]
];

/*
 * The points of openspec change `torrent-room-by-values`, design.md, "The need": [values stated, memory they need
 * besides the body]. The first is the largest real `.torrent`, whose values are in the need of a body already; then
 * two real ones and built ones.
 */
export const VALUE_POINTS = [
  [2_355, 0],
  [34_141, 217_140_958],
  [64_741, 380_736_485],
  [105_011, 560_755_702],
  [180_011, 746_016_857],
  [600_013, 2_209_600_012],
  [2_000_013, 4_059_352_421]
];

/** The heap of a thread that one value needs: the same design, "The heap". */
export const HEAP_PER_VALUE = 594;

/*
 * What is not in proportion to the values: the same design, "What is not in proportion to the values". The bytes of
 * names copied into the files.
 */
const MEMORY_PER_NAME_BYTE = 16.04;
const HEAP_PER_NAME_BYTE = 2.16;
/** The bytes of names of the torrent with 2355 values, which are in the need of a body: the same section. */
const MEASURED_NAME_BYTES = 3_330;

/**
 * The need at `x`: between two points on their line, below the first and above the last by the ratio of that point.
 *
 * @param {number[][]} points - [size, need], by size.
 * @param {number} x
 * @returns {number}
 */
export function needOf(points, x) {
  const above = points.findIndex(([size]) => size >= x);
  if (above <= 0) {
    const [size, need] = points.at(above);
    return (x * need) / size;
  }
  const [lowSize, lowNeed] = points[above - 1];
  const [highSize, highNeed] = points[above];
  return lowNeed + (highNeed - lowNeed) * ((x - lowSize) / (highSize - lowSize));
}

/** @param {number} bytes */
export const bodyNeed = (bytes) => Math.ceil(needOf(BODY_POINTS, bytes));
/** @param {number} values */
export const valuesNeed = (values) => Math.ceil(needOf(VALUE_POINTS, values));

/**
 * What a torrent needs besides its body, to be asked of the free memory and the heap. Nothing is asked of a torrent
 * that needs nothing besides its body, nor of one that needs, body included, no more than a body that is always taken.
 *
 * @param {{ values: number, nameBytes: number }} stated - As `readStated` returns it.
 * @param {number} sourceBytes - The length of the torrent's text as it came.
 * @returns {{ need: number, heapNeed: number, names: number } | null} `names`: the bytes of names that add to the need.
 */
export function statedNeed({ values, nameBytes }, sourceBytes) {
  const names = Math.max(0, nameBytes - MEASURED_NAME_BYTES);
  const need = Math.ceil(valuesNeed(values) + names * MEMORY_PER_NAME_BYTE);
  if (need === 0 || bodyNeed(sourceBytes) + need <= bodyNeed(MAX_DC_MESSAGE_BYTES)) return null;
  return { need, heapNeed: Math.ceil(values * HEAP_PER_VALUE + names * HEAP_PER_NAME_BYTE), names };
}
