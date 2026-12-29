/**
 * @file The seeks of the tests: ids as a page makes them (UUIDs, compared for equality only) and the two ways a test
 * gives a viewer one.
 */

/** In no order: the first adopted is the greater of the two texts, so nothing may compare them by order. */
export const SEEK_A = "f3b1c2d4-0a5e-4f60-8b71-9c2d3e4f5a61";
export const SEEK_B = "1d9e8f70-6b5a-4c3d-92e1-0f1a2b3c4d52";
export const SEEK_C = "7a6b5c4d-3e2f-4a1b-8c0d-e9f8a7b6c543";

/**
 * The viewer's page has seeked, as the facts of its store say it.
 *
 * @param {{ viewerRequests: object }} manager
 * @param {string} viewerId
 * @param {object} facts
 * @param {string} facts.id - The seek's id.
 * @param {number} [facts.positionSeconds]
 * @param {string} [facts.sourceKey]
 * @param {number} [facts.fileIndex]
 * @param {boolean} [facts.paused] - Left out when the page has not said it.
 * @param {{ seekId: string, positionSeconds: number }} [facts.report] - Left out when the page has sent none.
 * @returns {{ adopted: boolean }}
 */
export function adoptSeek(manager, viewerId, { id, positionSeconds = 0, sourceKey = "torrent:abc", fileIndex = 0, paused, report }) {
  return manager.viewerRequests.adoptSeek(viewerId, { file: { sourceKey, fileIndex }, seek: { id, positionSeconds }, paused, report });
}

/**
 * A viewer whose record holds an adopted seek, for a test whose subject is not the adoption.
 *
 * @template {{ seek?: object | null }} V
 * @param {V} viewer
 * @param {string} [id]
 * @param {number} [answeredAt] - Wall clock ms.
 * @returns {V}
 */
export function withSeek(viewer, id = SEEK_A, answeredAt = Date.now()) {
  viewer.seek = { id, answeredAt };
  return viewer;
}
