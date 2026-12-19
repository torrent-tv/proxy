import { deferredRangeOf } from "./OriginalInput.js";

/**
 * @file The one rule of encoder-input memory (torrent-tv/meta#257).
 *
 * `EncodeInputs` states its memory as a plain ledger (`memoryOf`): the
 * allowance, the policy's capacity, every whole reservation by its hold, every
 * charged part of the shared store of original inputs in the store's order with
 * the holds that pin it, and the files that have an owner. This rule answers,
 * over that ledger, what an admission is charged and what a hold frees when it
 * ends, so the start forecast reads the memory from its one owner and adds no
 * byte of its own. `OriginalInputStore` takes its missing ranges, the order it
 * trims in and what an unpinned part keeps from here, so the store and the
 * ledger are one code.
 *
 * Pure: a ledger and a claim in, a new ledger and the answer out. The ledger
 * given is never changed.
 */

/**
 * @typedef {{ file: string, first: number, last: number, common: boolean, loading: boolean, pins: string[] }} LedgerPart
 * One charged part of the shared store: bytes `first` to `last` inclusive of
 * `file` (`<sourceKey>:<fileIndex>`), and the holds that pin it; `transient`
 * for a pin no hold names.
 */

/**
 * @typedef {{ allowedBytes: number, capacityBytes: number | null, wholes: Array<{ hold: string, bytes: number }>,
 *   parts: LedgerPart[], ownedFiles: string[] }} MemoryLedger
 */

/**
 * @typedef {{ kind: "whole", bytes: number }
 *   | { kind: "shared", files: Array<{ file: string, ranges: Array<[number, number]>, commonRanges: Array<[number, number]> }> }} MemoryClaim
 */

/**
 * The parts of `ranges` that `covered` does not hold.
 *
 * @param {Array<[number, number]>} ranges - Inclusive, ascending.
 * @param {Array<[number, number]>} covered - Inclusive, ascending by start.
 * @returns {Array<[number, number]>}
 */
export function missingRanges(ranges, covered) {
  const missing = [];
  for (const [start, end] of ranges) {
    let at = start;
    for (const [first, last] of covered) {
      if (last < at) continue;
      if (first > end) break;
      if (at < first) missing.push([at, Math.min(end, first - 1)]);
      at = Math.max(at, last + 1);
      if (at > end) break;
    }
    if (at <= end) missing.push([at, end]);
  }
  return missing;
}

/**
 * The parts a new range of a file is cut into: at the container's common
 * ranges, so a common prefix never keeps the rest of a large media buffer, each
 * marked common when a common range holds it whole.
 *
 * @param {number} start
 * @param {number} end
 * @param {Array<[number, number]>} commonRanges
 * @returns {Array<{ first: number, last: number, common: boolean }>}
 */
export function partsOfRange(start, end, commonRanges) {
  const cuts = new Set([start, end + 1]);
  for (const [first, last] of commonRanges) {
    if (first > start && first <= end) cuts.add(first);
    if (last >= start && last < end) cuts.add(last + 1);
  }
  const offsets = [...cuts].sort((a, b) => a - b);
  const parts = [];
  for (let index = 1; index < offsets.length; index++) {
    const first = offsets[index - 1], last = offsets[index] - 1;
    parts.push({ first, last, common: commonRanges.some(([a, b]) => a <= first && b >= last) });
  }
  return parts;
}

/**
 * Which parts a trim to `limit` bytes discards: in the store's order, every
 * part that nothing pins and that is not loading, until the rest fit.
 *
 * @template P
 * @param {Iterable<P>} parts
 * @param {number} limit
 * @param {{ bytesOf: (part: P) => number, inUse: (part: P) => boolean }} terms
 * @returns {P[]}
 */
export function partsToTrim(parts, limit, { bytesOf, inUse }) {
  const all = [...parts];
  let bytes = all.reduce((sum, part) => sum + bytesOf(part), 0);
  const discarded = [];
  for (const part of all) {
    if (bytes <= limit) break;
    if (inUse(part)) continue;
    bytes -= bytesOf(part);
    discarded.push(part);
  }
  return discarded;
}

/**
 * Whether a part nothing pins stays charged: while it is loading, or when it
 * is a common range that holds its bytes and its file still has an owner, as
 * every start of that file reads it again.
 *
 * @param {{ loading: boolean, common: boolean, whole: boolean, owned: boolean }} part
 * @returns {boolean}
 */
export function keptUnpinned({ loading, common, whole, owned }) {
  return loading || (whole && common && owned);
}

const sizeOf = part => part.last - part.first + 1;
const bytesOfRanges = ranges => ranges.reduce((sum, [first, last]) => sum + last - first + 1, 0);
const heldOf = ledger => ledger.wholes.reduce((sum, { bytes }) => sum + bytes, 0) + ledger.parts.reduce((sum, part) => sum + sizeOf(part), 0);
const copyOf = part => ({ ...part, pins: [...part.pins] });

/**
 * What an admission of `claim` under `hold` is charged, and the ledger after
 * it. A whole reservation first discards unused shared parts until the rest fit
 * beside it, and keeps that trim when it is refused, as `EncodeInputs#hold`
 * does. A shared claim is charged the bytes of its ranges no part of its file
 * holds, against the room the policy's capacity and the allowance leave, with
 * no trim; its copy reads before the answer every missing byte but those inside
 * the largest range of a file's claim (`copySplitOf`), which are read after.
 *
 * @param {MemoryLedger} ledger
 * @param {string} hold
 * @param {MemoryClaim} claim
 * @returns {{ ledger: MemoryLedger, chargedBytes: number, copy: { headerBytes: number, deferredBytes: number } }
 *   | { ledger: MemoryLedger, refused: true }}
 */
export function admitClaim(ledger, hold, claim) {
  if (claim.kind === "whole") {
    const wholeBytes = ledger.wholes.reduce((sum, entry) => sum + entry.bytes, 0);
    const discarded = new Set(partsToTrim(ledger.parts, ledger.allowedBytes - wholeBytes - claim.bytes,
      { bytesOf: sizeOf, inUse: part => part.pins.length > 0 || part.loading }));
    const trimmed = { ...ledger, parts: ledger.parts.filter(part => !discarded.has(part)).map(copyOf), wholes: [...ledger.wholes] };
    if (ledger.allowedBytes - heldOf(trimmed) < claim.bytes) return { ledger: trimmed, refused: true };
    return { ledger: { ...trimmed, wholes: [...trimmed.wholes, { hold, bytes: claim.bytes }] },
      chargedBytes: claim.bytes, copy: { headerBytes: 0, deferredBytes: 0 } };
  }
  const coveredOf = file => ledger.parts.filter(part => part.file === file)
    .sort((left, right) => left.first - right.first).map(part => [part.first, part.last]);
  const missing = claim.files.map(entry => missingRanges(entry.ranges, coveredOf(entry.file)));
  const chargedBytes = missing.reduce((sum, ranges) => sum + bytesOfRanges(ranges), 0);
  const room = Math.min(ledger.capacityBytes ?? Number.POSITIVE_INFINITY, ledger.allowedBytes - heldOf(ledger));
  if (chargedBytes > room) return { ledger, refused: true };
  const parts = ledger.parts.map(copyOf);
  const ownedFiles = [...ledger.ownedFiles];
  const copy = { headerBytes: 0, deferredBytes: 0 };
  claim.files.forEach((entry, index) => {
    for (const [start, end] of missing[index]) {
      for (const cut of partsOfRange(start, end, entry.commonRanges)) {
        parts.push({ file: entry.file, ...cut, loading: false, pins: [] });
      }
    }
    for (const part of parts) {
      if (part.file === entry.file && entry.ranges.some(([first, last]) => first <= part.last && last >= part.first)) part.pins.push(hold);
    }
    if (!ownedFiles.includes(entry.file)) ownedFiles.push(entry.file);
    // Only the missing bytes are read: those inside the range the copy defers
    // after the answer, and the rest before it.
    const deferred = deferredRangeOf(entry.ranges);
    const laterBytes = deferred ? bytesOfRanges(missing[index].map(([first, last]) =>
      [Math.max(first, deferred[0]), Math.min(last, deferred[1])]).filter(([first, last]) => first <= last)) : 0;
    copy.deferredBytes += laterBytes;
    copy.headerBytes += bytesOfRanges(missing[index]) - laterBytes;
  });
  return { ledger: { ...ledger, wholes: [...ledger.wholes], parts, ownedFiles }, chargedBytes, copy };
}

/**
 * What ending `hold` frees, and the ledger after it: its whole reservation, and
 * each part it pinned that is left with no pin and is not kept
 * ({@link keptUnpinned}). A hold the ledger does not name frees 0.
 *
 * @param {MemoryLedger} ledger
 * @param {string} hold
 * @returns {{ ledger: MemoryLedger, freedBytes: number }}
 */
export function releaseHold(ledger, hold) {
  let freedBytes = 0;
  const wholes = ledger.wholes.filter(entry => {
    if (entry.hold !== hold) return true;
    freedBytes += entry.bytes;
    return false;
  });
  const parts = [];
  for (const part of ledger.parts) {
    const at = part.pins.indexOf(hold);
    if (at < 0) {
      parts.push(copyOf(part));
      continue;
    }
    const pins = part.pins.filter(pin => pin !== hold);
    if (pins.length === 0 && !keptUnpinned({ loading: part.loading, common: part.common, whole: !part.loading,
      owned: ledger.ownedFiles.includes(part.file) })) {
      freedBytes += sizeOf(part);
      continue;
    }
    parts.push({ ...part, pins });
  }
  return { ledger: { ...ledger, wholes, parts, ownedFiles: [...ledger.ownedFiles] }, freedBytes };
}
