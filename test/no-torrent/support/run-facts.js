/**
 * @file What a forecast track says about the encoder runs of its output and
 * their input, for a fixture whose film is made by runs that cost no opening
 * and copy nothing: the input is the packets of the file.
 */

/** The one copy resource the proxy has: every copy reads through the torrent thread (`EncodeInputs.COPY_SERVICE`). */
export const COPY_RESOURCE = "torrent-thread-reads";

/**
 * @param {object} [overrides] - Fields of the track facts to replace.
 * @returns {{ openSeconds: number, runs: object[], input: object }}
 */
export function packetRunFacts(overrides = {}) {
  return {
    openSeconds: 0,
    runs: [],
    input: { path: "packets", copySplitAt: null, copyBytesPerSecond: null,
      stretchBytes: null, prepared: [], pendingMemory: [], copyResource: COPY_RESOURCE },
    ...overrides
  };
}
