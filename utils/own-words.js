/**
 * @file The mark of the proxy's own words (OpenSpec `http-errors`).
 *
 * The message of an error reaches an answer, or a store that a page reads, only when the proxy made the error and marked
 * it there. Everything else is unexpected, whatever its class or its `code`: its message is for the log.
 */

const OWN = new WeakSet();

/**
 * @template {object} T
 * @param {T} error - An error the proxy has just made, with a message written for whoever asked.
 * @returns {T} The same error, marked.
 */
export function stated(error) {
  OWN.add(error);
  return error;
}

/**
 * @param {unknown} error
 * @returns {boolean} Whether the error's message is the proxy's own statement.
 */
export function isStated(error) {
  return OWN.has(/** @type {object} */ (error));
}

/** An `Error` that is the proxy's own statement. */
export class Statement extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    stated(this);
  }
}
