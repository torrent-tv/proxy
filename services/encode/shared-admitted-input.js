/**
 * @file One admitted input written by more than one reader: a packet-fed run
 * and the measurement of its audio codec's startup (torrent-tv/meta#239,
 * design 11 item 3).
 *
 * An admitted input's `release` clears its held buffers for every reader and
 * gives back its memory (`AdmittedInput.js`), and `writeAdmittedInput`
 * releases what it wrote. Each reader is handed a view of its own whose
 * `release` is its share: the input is released once every view is, whichever
 * reader ends last.
 */

/**
 * @param {object} input - An admitted input (`kind: "result"`).
 * @param {number} readers - How many views.
 * @returns {object[]} One view per reader: the input's fields, and a `release` that may be called more than once.
 */
export function shareAdmittedInput(input, readers) {
  let holding = readers;
  return Array.from({ length: readers }, () => {
    let released = false;
    return { ...input, release: () => {
      if (released) return;
      released = true;
      holding -= 1;
      if (holding === 0) input.release();
    } };
  });
}
