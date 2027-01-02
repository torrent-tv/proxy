import { fixtureClaimOf, unboundedMemory } from "../support/memory-facts.js";
import { packetRunFacts } from "../support/run-facts.js";

/**
 * A `reserve` that counts nothing: its release has the `keep` the product's has (`EncodeInputs`), which the input calls to
 * hold the records of evidence on.
 */
export const uncountedReserve = () => Object.assign(() => {}, { keep: () => () => {} });

/** Prepared input boundary for process/accounting tests; never reads a source. */
export function fakeEncodeInputs() {
  return {
    held: () => 0, wanted: () => 0, required: () => 0, allow() {}, bytesChanged() {}, retain() {}, forget() {}, failureOf: () => null,
    waitOf: () => null,
    // What the forecast reads of this output's input: the packets of the file, nothing to copy.
    admissionOf: () => ({ ...packetRunFacts().input, claimOf: fixtureClaimOf(packetRunFacts().input) }),
    // The ledger and its rule, for the forecast: room without bound, nothing held.
    memoryOf: () => unboundedMemory(),
    acquire: async () => null,
    take(output, index) {
      const originSeconds = output.timeline?.published?.[index] ?? output.timeline?.boundaries?.[index] ?? index * 4;
      return { kind: "result", fingerprint: String(index).padStart(64, "0"), originSeconds, bytes: 1,
        tracks: [], release() {}, stream: async function* () { yield Buffer.alloc(0); } };
    }
  };
}
