import { packetRunFacts } from "../support/run-facts.js";

/** Prepared input boundary for process/accounting tests; never reads a source. */
export function fakeEncodeInputs() {
  return {
    held: () => 0, wanted: () => 0, required: () => 0, allow() {}, bytesChanged() {}, retain() {}, forget() {}, failureOf: () => null,
    // What the forecast reads of this output's input: the packets of the file, nothing to copy.
    admissionOf: () => packetRunFacts().input,
    // The allowance and what is held, for the forecast: room without bound, nothing held.
    memoryOf: () => ({ allowedBytes: Number.MAX_SAFE_INTEGER, heldBytes: 0 }),
    acquire: async () => null,
    take(output, index) {
      const originSeconds = output.timeline?.published?.[index] ?? output.timeline?.boundaries?.[index] ?? index * 4;
      return { kind: "result", fingerprint: String(index).padStart(64, "0"), originSeconds, bytes: 1,
        tracks: [], release() {}, stream: async function* () { yield Buffer.alloc(0); } };
    }
  };
}
