/**
 * @file The once-per-file line that says what a file's work tags read.
 *
 * Moved out of `server.js` verbatim (torrent-tv/meta#280).
 */

import { describeWorkTags } from "./ContainerOrchestrator.js";

export class WorkTagsReport {
  #logged = new Set();
  #logger;

  /** @param {{ logger?: import("../../utils/logger.js").ProxyLogger }} ports */
  constructor({ logger }) {
    this.#logger = logger;
  }

  /**
   * @param {{ sourceKey: string, fileIndex: number }} address
   * @param {string} label
   * @param {{ kind: string }} result
   */
  note({ sourceKey, fileIndex }, label, result) {
    const key = `${sourceKey}:${fileIndex}`;
    if (result.kind !== "pending" && result.kind !== "needs-ranges" && !this.#logged.has(key)) {
      this.#logged.add(key);
      this.#logger?.info(`container metadata "${label}": ${describeWorkTags(result)}`);
    }
  }
}
