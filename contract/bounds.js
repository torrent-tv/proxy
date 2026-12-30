/**
 * @file The bounds of the stores that a schema cannot state, because they count the bytes of a JSON text. The page,
 * the server and the proxy read them from here.
 *
 * Runs in Node and in the browser, and imports nothing.
 */

/** The fact `state` of `proxy.sync`: the JSON text of what a proxy says of itself, in bytes. Chosen in the design. */
export const MAX_STATE_BYTES = 65_536;
