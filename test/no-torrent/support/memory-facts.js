/**
 * @file The memory facts the start forecast is given (torrent-tv/meta#257,
 * design 4.2.3): `EncodeInputs.memoryOf()` states a ledger and the pure rule
 * that admits a claim on it and releases a hold from it, and
 * `admissionOf(output).claimOf` states the claim of a stretch. A fixture states
 * the ledger it means (`ledgerOf`, `partOf`) and takes the real rule
 * (`realMemory`); a fixture that means memory without bound and nothing held
 * takes `unboundedMemory`, whose rule is a stand-in that charges what the claim
 * names and frees nothing, and `fixtureClaimOf`, which states a claim from the
 * fixture's own `copySplitAt`.
 *
 * Nothing here reaches a torrent.
 */

/** Room no fixture comes near. */
const UNBOUNDED = Number.MAX_SAFE_INTEGER;

/**
 * A ledger as `EncodeInputs.memoryOf().ledger` states it.
 *
 * @param {object} fields
 * @param {number} fields.allowedBytes
 * @param {number | null} [fields.capacityBytes]
 * @param {Array<{ hold: string, bytes: number }>} [fields.wholes]
 * @param {object[]} [fields.parts]
 * @param {string[]} [fields.ownedFiles]
 * @returns {object}
 */
export function ledgerOf({ allowedBytes, capacityBytes = null, wholes = [], parts = [], ownedFiles = [] }) {
  return { allowedBytes, capacityBytes, wholes, parts, ownedFiles };
}

/** One charged part of the shared store, bytes `first` to `last` inclusive of `file`, pinned by `pins`. */
export function partOf(file, first, last, { common = false, loading = false, pins = [] } = {}) {
  return { file, first, last, common, loading, pins };
}

/** The bytes a ledger holds: every whole reservation and every charged part. */
export function heldOf(ledger) {
  return ledger.wholes.reduce((sum, { bytes }) => sum + bytes, 0) +
    ledger.parts.reduce((sum, { first, last }) => sum + last - first + 1, 0);
}

/**
 * What `EncodeInputs.memoryOf()` answers, with the real rule of
 * `services/encode/memory-ledger.js`, loaded when the fixture is built so that
 * a missing module fails only the tests that need it.
 *
 * @param {object} ledgerFields - Fields of {@link ledgerOf}.
 * @returns {Promise<{ ledger: object, admit: Function, release: Function }>}
 */
export async function realMemory(ledgerFields) {
  const { admitClaim, releaseHold } = await import("../../../services/encode/memory-ledger.js");
  return { ledger: ledgerOf(ledgerFields), admit: admitClaim, release: releaseHold };
}

/** The bytes of inclusive ranges. */
const bytesOf = ranges => ranges.reduce((sum, [first, last]) => sum + last - first + 1, 0);

/**
 * Memory without bound and nothing held, for a fixture that is not about
 * memory. Its rule charges what a claim names, frees nothing, and gives the
 * copy split a claim carries as `fixtureSplit` (see {@link fixtureClaimOf}).
 * It also states the allowance and holdings the code before the ledger read
 * (`allowedBytes`, `heldBytes`), so that a fixture of another subject keeps its
 * meaning until the ledger is read; the ledger rule ignores them.
 *
 * @returns {{ ledger: object, admit: Function, release: Function, allowedBytes: number, heldBytes: number }}
 */
export function unboundedMemory() {
  return { ledger: ledgerOf({ allowedBytes: UNBOUNDED }),
    admit: (ledger, _hold, claim) => {
      const chargedBytes = claim.kind === "whole" ? claim.bytes
        : claim.files.reduce((sum, file) => sum + bytesOf(file.ranges), 0);
      return { ledger, chargedBytes, copy: claim.fixtureSplit ?? { headerBytes: 0, deferredBytes: chargedBytes } };
    },
    release: ledger => ({ ledger, freedBytes: 0 }),
    allowedBytes: UNBOUNDED, heldBytes: 0 };
}

/**
 * `claimOf` of an input that states none, as `EncodeInputs.admissionOf` would:
 * a packets input claims the bytes its piece reads, a copied original the
 * stretch's ranges of each source (the split its own `copySplitAt` gives, for
 * the stand-in rule of {@link unboundedMemory}), a file opened from disk
 * nothing.
 *
 * @param {{ path?: string | null, copySplitAt?: Function | null }} input
 * @returns {(stretch: Array<{ sourceId: string, first: number, last: number }>, sourceBytes: number) => object}
 */
export function fixtureClaimOf(input) {
  return (stretch, sourceBytes) => {
    if (input.path === "packets") return { kind: "whole", bytes: sourceBytes };
    if (input.path === "original-file") return { kind: "shared", files: [] };
    return { kind: "shared", files: stretch.map(({ sourceId, first, last }) =>
      ({ file: sourceId, ranges: [[first, last]], commonRanges: [] })),
    fixtureSplit: input.copySplitAt?.(stretch) ?? null };
  };
}

/**
 * `claimOf` of a copied original whose container states `common` for each
 * file: the stretch's ranges joined with the common ranges, as
 * `EncodeInputs.admissionOf` states them (design 4.2.3, item 3).
 *
 * @param {Array<[number, number]>} [common] - Inclusive common ranges of every file.
 * @returns {(stretch: Array<{ sourceId: string, first: number, last: number }>) => object}
 */
export function sharedClaimOf(common = []) {
  return stretch => ({ kind: "shared", files: stretch.map(({ sourceId, first, last }) => ({ file: sourceId,
    ranges: joined([...common, [first, last]]), commonRanges: common })) });
}

/** Sorted inclusive ranges with overlapping or touching ones joined. */
function joined(ranges) {
  const sorted = ranges.map(range => [...range]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const range of sorted) {
    const last = out.at(-1);
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else out.push(range);
  }
  return out;
}
