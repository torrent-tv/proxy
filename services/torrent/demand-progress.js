import { piecesOf, pieceSpanInFile } from "./demand/pieces.js";

/** Count exact wanted bytes and their available residence without a read window. */
export function demandProgress({ windows, file, pieceLength, locationOf }) {
  if (!Number.isSafeInteger(pieceLength) || pieceLength <= 0 || typeof locationOf !== "function") return null;
  const ordered = windows.map(window => [Math.max(0, window.byteStart), Math.min(file.length - 1, window.byteEnd)])
    .filter(([from, to]) => to >= from).sort((left, right) => left[0] - right[0]);
  const ranges = [];
  for (const range of ordered) {
    const previous = ranges.at(-1);
    if (previous && range[0] <= previous[1] + 1) previous[1] = Math.max(previous[1], range[1]);
    else ranges.push(range);
  }
  if (!ranges.length) return null;
  let totalBytes = 0, downloadedBytes = 0;
  for (const [from, to] of ranges) {
    totalBytes += to - from + 1;
    const pieces = piecesOf({ fileOffset: file.offset, byteStart: from, byteEnd: to, pieceLength });
    if (!pieces) continue;
    for (let index = pieces.from; index <= pieces.to; index++) {
      if (locationOf(index) === "missing") continue;
      const span = pieceSpanInFile({ index, fileOffset: file.offset, fileLength: file.length, pieceLength });
      if (!span) break;
      downloadedBytes += Math.min(to + 1, span.end) - Math.max(from, span.start);
    }
  }
  return { totalBytes, downloadedBytes };
}
