/**
 * Long work on one thread, shared with the rest of that thread in equal turns.
 *
 * The returned function is called between steps of the work. It hands the
 * thread back once the work has run, since it last did, as long as the rest
 * of the thread took in its own turn then: the work takes at most about twice
 * its own time, and nothing else waits longer than it took itself. Handed back
 * after every step, the download map's first pass over a two-hour AVI took
 * 14.7-22 s of wall time for about 4 s of its own work, and the start forecast,
 * which needs the whole pass, could not answer meanwhile; held in one stretch
 * it held the thread for that work (Home Assistant 2026-10-12,
 * torrent-tv/meta#178).
 *
 * @param {{ now?: () => number, nextTurn?: () => Promise<void> }} [options]
 * @returns {() => Promise<boolean>} Resolves true when the thread was handed back.
 */
export function takeTurns({ now = () => performance.now(), nextTurn = () => new Promise(resolve => setImmediate(resolve)) } = {}) {
  let workingSince = now();
  let othersTook = 0;
  return async () => {
    if (now() - workingSince < othersTook) return false;
    const handedBackAt = now();
    await nextTurn();
    workingSince = now();
    othersTook = workingSince - handedBackAt;
    return true;
  };
}

/**
 * Work written as a generator that stops where the thread may be handed back, done in turns. Work that ends before its first
 * stop is answered at once, in the caller's own turn; longer work is answered by a promise.
 *
 * @template T
 * @param {Generator<unknown, T>} steps
 * @param {() => Promise<unknown>} [turn]
 * @returns {T | Promise<T>}
 */
export function inTurns(steps, turn = takeTurns()) {
  const first = steps.next();
  return first.done ? first.value : theRest(steps, turn);
}

async function theRest(steps, turn) {
  for (;;) {
    await turn();
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * The same work done in one stretch, for a caller that needs its answer in its own turn.
 *
 * @template T
 * @param {Generator<unknown, T>} steps
 * @returns {T}
 */
export function atOnce(steps) {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
