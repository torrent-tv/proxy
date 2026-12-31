/**
 * @file The bounds of the stores that a schema cannot state, because they count the bytes of a JSON text. The page,
 * the server and the proxy read them from here.
 *
 * Runs in Node and in the browser.
 */

import { bytesOf } from "./envelope.js";

/** The fact `state` of `proxy.sync`: the JSON text of what a proxy says of itself, in bytes. Chosen in the design. */
export const MAX_STATE_BYTES = 65_536;

/** The most peer connections of one server process's pages that wait for a connection. Chosen in the design. */
export const MAX_OPEN = 32;
/**
 * An offer, or an answer: its JSON text, in bytes. Chosen in the design: 32 answers of ordinary text fit the one
 * message of a store. A store keeps a fact as JSON text inside JSON, so quotes and backslashes are escaped again and
 * fewer answers full of them fit; accepted (design of `offers-in-stores`).
 */
export const MAX_SIGNAL_BYTES = 4_000;

/**
 * The fact `wholeFiles` of `thread.sync`: its text as the store sends it, JSON text inside JSON text, in bytes. Chosen: a
 * store's first answer takes 258 048 (`replica.js`, `MAX_MESSAGE_BYTES` less `RESERVED_BYTES`), and this leaves 2 048 of
 * them for the store's three numbers.
 */
export const MAX_WHOLE_FILES_BYTES = 256_000;

/**
 * An offer or an answer with as many of its candidates as `MAX_SIGNAL_BYTES` takes. They are left out one after
 * another, the newest of the highest rank first; those that stay keep their order.
 *
 * @template {{ candidates: object[] }} Signal
 * @param {Signal} signal
 * @param {(candidate: object) => number} rankOf - 0 for the last to be left out; a whole number.
 * @returns {{ signal: Signal, leftOut: number[] }} `leftOut[rank]`: how many of that rank were left out; empty when
 *   the signal fits as it is.
 */
export function fitSignal(signal, rankOf) {
  let size = bytesOf(JSON.stringify(signal));
  const leftOut = [];
  if (size <= MAX_SIGNAL_BYTES) return { signal, leftOut };
  const kept = new Set(signal.candidates);
  const lastToFirst = signal.candidates
    .map((candidate, index) => ({ candidate, index, rank: rankOf(candidate) }))
    .sort((a, b) => b.rank - a.rank || b.index - a.index);
  for (const { candidate, rank } of lastToFirst) {
    if (size <= MAX_SIGNAL_BYTES) break;
    kept.delete(candidate);
    // The candidate, and the comma beside it unless it was the only one.
    size -= bytesOf(JSON.stringify(candidate)) + (kept.size > 0 ? 1 : 0);
    leftOut[rank] = (leftOut[rank] ?? 0) + 1;
  }
  return { signal: { ...signal, candidates: signal.candidates.filter((candidate) => kept.has(candidate)) }, leftOut };
}
