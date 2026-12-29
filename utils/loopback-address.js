/**
 * @file Whether the address of a connection is this machine's own loopback.
 */

/**
 * @param {string | undefined} address - `socket.remoteAddress`.
 * @returns {boolean}
 */
export function isLoopbackAddress(address) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}
