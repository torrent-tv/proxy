/**
 * @file Offers of a page and answers of a proxy as the stores hold them
 * (torrent-tv/meta#574, OpenSpec change `offers-in-stores`). Plain data: no
 * peer, no network, no torrent.
 */

import { randomUUID } from "node:crypto";

/** A candidate of a page, as `RTCIceCandidateInit` with the members used. */
export const pageCandidate = (n) => ({ candidate: `candidate:${n} 1 UDP 2122260223 192.168.1.${n % 250} ${40_000 + n} typ host`, sdpMid: "0" });

/** An offer as the page writes it. */
export const offerOf = (role = "media", over = {}) => ({
  id: randomUUID(),
  proxyId: "k1-bench",
  role,
  description: { type: "offer", sdp: "offer-sdp" },
  candidates: [pageCandidate(1)],
  ...over
});

/** An answer as the proxy writes it. */
export const answerOf = (offerId, sdp = "answer-sdp", candidates = []) =>
  ({ offerId, description: { type: "answer", sdp }, candidates });

/** The object that `offers` is: each offer under its id. */
export const byId = (offers) => Object.fromEntries(offers.map((offer) => [offer.id, offer]));

/**
 * What `offers` and `answers` may not be, though each entry alone is one: an entry under an id that is not its own.
 *
 * @type {Array<{ what: string, type: string, fact: string, value: object }>}
 */
export const MISPLACED = [["server.sync", "offers", "id", () => offerOf()], ["proxy.sync", "answers", "offerId", () => answerOf(randomUUID())]]
  .flatMap(([type, fact, own, make]) => {
    const [first, second, third] = [make(), make(), make()];
    return [
      { what: "one entry under another id", value: { [randomUUID()]: first } },
      { what: "the second of three entries under another id", value: { [first[own]]: first, [randomUUID()]: second, [third[own]]: third } },
      { what: "two entries each under the id of the other", value: { [first[own]]: second, [second[own]]: first } }
    ].map((bad) => ({ type, fact, ...bad }));
  });

/** A question of a server as `predictOfferedHeights` reads it (OpenSpec change `questions-in-stores`). */
export const questionOf = (over = {}) =>
  ({ width: 1920, height: 1080, fps: 24, bitrateKbps: 8_000, codec: "h264", bitDepth: 8, sourceKey: "a".repeat(40), fileIndex: 0, ...over });
