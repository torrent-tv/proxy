/**
 * @file How a check waits. `until` waits for an event it proves DID happen;
 * `settle` lets everything already queued run before a check looks for
 * something that did NOT happen. A check never sleeps a fixed time and hopes.
 */

/**
 * CHOSEN, not measured: the period at which `until` asks its check again. The
 * check is any caller-supplied predicate (a file on disk, a counter), so no
 * single event can express the fact in general. The period only bounds how
 * late the answer is noticed.
 */
const POLL_MS = 5;

/**
 * Asks `check` until it answers true (it may answer with a promise).
 *
 * @param {() => boolean | Promise<boolean>} check
 * @param {string} what - named in the error when the limit passes
 * @param {{ limitMs?: number }} [options]
 * @returns {Promise<void>}
 */
export async function until(check, what, { limitMs = 10_000 } = {}) {
  const deadline = Date.now() + limitMs;
  while (!(await check())) {
    if (Date.now() >= deadline) {
      throw new Error(`gave up after ${limitMs} ms waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * What a wait that must end is given: it ends, or this check fails and names it.
 * A promise that never settles otherwise holds the whole run, because the run
 * has no limit of its own (`node --test` passes `--test-timeout=0`).
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} limitMs
 * @param {string} what - named in the error when the limit passes
 * @returns {Promise<T>}
 */
export function within(promise, limitMs, what) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`gave up after ${limitMs} ms waiting for ${what}`)), limitMs); // BACKSTOP: a limit that only rejects, so a wait that never ends fails; nothing waits for it
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Lets queued microtasks and immediates run, `turns` times over.
 *
 * @param {number} [turns]
 * @returns {Promise<void>}
 */
export async function settle(turns = 1) {
  for (let turn = 0; turn < turns; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Lets the loop turn until `check` answers true, for a check that holds the
 * clock: neither `setTimeout` nor `Date` is used, which such a check replaces.
 *
 * @param {() => boolean} check
 * @param {string} what - named in the error when the limit passes
 * @param {{ limitMs?: number }} [options]
 * @returns {Promise<void>}
 */
export async function turnsUntil(check, what, { limitMs = 3_000 } = {}) {
  const deadline = performance.now() + limitMs;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error(`gave up after ${limitMs} ms waiting for ${what}`);
    await settle();
  }
}
