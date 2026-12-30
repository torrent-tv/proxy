/**
 * @file A `fetch` that connects only to public addresses, for the web addresses of a link and of a torrent file
 * (torrent-tv/meta#588, OpenSpec change `web-addresses`, design.md, "Where it is asked").
 */

import dns from "node:dns";
import { isIP } from "node:net";
import { Agent, buildConnector, fetch } from "undici";

import { isPublicAddress } from "../../../utils/public-address.js";

class NotPublicError extends Error {
  /** @type {string} The origin that was asked for, which after a redirect is not the named one. */
  origin = "";

  /** @param {string} address */
  constructor(address) {
    super(`${address} is not public`);
    this.address = address;
  }
}

/**
 * @param {unknown} error - As `fetch` rejects with it.
 * @returns {NotPublicError | null} The refusal of an address among its causes.
 */
export function refusalOf(error) {
  for (let each = error; each; each = each.cause ?? each.errors?.[0]) {
    if (each instanceof NotPublicError) return each;
  }
  return null;
}

/**
 * @param {object} [ports]
 * @param {typeof dns.lookup} [ports.lookup]
 * @param {(address: string) => boolean} [ports.isPublic]
 * @returns {(url: string | URL, options?: object) => Promise<Response>}
 */
export function createPublicFetch({ lookup = dns.lookup, isPublic = isPublicAddress } = {}) {
  // The connection is made to what is handed on here, so what is judged is what is connected to.
  const publicLookup = (name, options, callback) => {
    lookup(name, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const open = addresses.filter(({ address }) => isPublic(address));
      if (open.length === 0) return callback(new NotPublicError(addresses[0].address));
      if (options.all) return callback(null, open);
      return callback(null, open[0].address, open[0].family);
    });
  };
  const connector = buildConnector({ lookup: publicLookup });
  const agent = new Agent({
    connect(options, callback) {
      const answer = (error, socket) => {
        if (error instanceof NotPublicError) error.origin = `${options.protocol}//${options.host}`;
        callback(error, socket);
      };
      // An address asks no resolver, so `publicLookup` does not see it.
      if (isIP(options.hostname) && !isPublic(options.hostname)) {
        process.nextTick(answer, new NotPublicError(options.hostname), null);
        return;
      }
      connector(options, answer);
    }
  });
  return (url, options) => fetch(url, { ...options, dispatcher: agent });
}
