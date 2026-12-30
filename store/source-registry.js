/**
 * @file In-memory registry of torrent sources.
 *
 * Sources are stored under the torrent infohash, independent of magnet URI
 * names or tracker lists.
 * The registry is bounded: when `maxSources` is exceeded, the oldest entries
 * are evicted to keep memory usage predictable.
 */

import { deriveSourceKey } from "../utils/torrent-source-key.js";

/**
 * @typedef {Object} SourceRecord
 * @property {"magnet" | "torrent"} sourceType - Encoding of the `source` field.
 * @property {string} source      - Magnet URI or base64-encoded .torrent bytes.
 * @property {number} updatedAt   - Unix ms timestamp of the last upsert.
 */

/**
 * Create a bounded in-memory source registry.
 *
 * @param {number} maxSources - Maximum number of entries to retain.
 * @param {object} ports
 * @param {Pick<import("../services/transport/body-room.js").BodyRoom, "takeValues">} ports.bodyRoom - Says whether
 *   there is room for what a torrent states.
 * @returns {{
 *   upsert: (sourceType: string, source: string) => Promise<string>,
 *   get:    (sourceKey: string) => SourceRecord | null
 * }}
 */
export function createSourceRegistry(maxSources = 200, { bodyRoom }) {
  /** @type {Map<string, SourceRecord>} */
  const sources = new Map();

  return {
    /**
     * Insert or refresh a source entry and return its key.
     * Evicts the oldest entries if the map exceeds `maxSources`.
     *
     * @param {string} sourceType
     * @param {string} source
     * @returns {Promise<string>} Canonical `torrent:<infohash>` key.
     * @throws {Error} With the code `NO_MEMORY` when there is no room for what the torrent states.
     */
    async upsert(sourceType, source) {
      // What was promised for what a torrent states is held while it is read, and no longer.
      let giveBack = null;
      try {
        const sourceKey = await deriveSourceKey(sourceType, source, {
          admitValues: (stated) => {
            giveBack = bodyRoom.takeValues(stated, source.length);
            if (!giveBack) {
              throw Object.assign(new Error("No memory for what this torrent states."), { code: "NO_MEMORY" });
            }
          }
        });

        // A link has no metadata: put in place of the file, it would make the next
        // add of this torrent wait for its swarm.
        const known = sources.get(sourceKey);
        const kept = known?.sourceType === "torrent" && sourceType === "magnet" ? known : { sourceType, source };
        sources.set(sourceKey, { sourceType: kept.sourceType, source: kept.source, updatedAt: Date.now() });

        if (sources.size > maxSources) {
          const oldest = Array.from(sources.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
          for (const [key] of oldest.slice(0, sources.size - maxSources)) {
            sources.delete(key);
          }
        }

        return sourceKey;
      } finally {
        giveBack?.();
      }
    },

    /**
     * Look up a source by its key.
     * Returns `null` if the key is not registered.
     *
     * @param {string} sourceKey
     * @returns {SourceRecord | null}
     */
    get(sourceKey) {
      return sources.get(sourceKey) ?? null;
    }
  };
}
