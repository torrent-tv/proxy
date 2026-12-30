/**
 * @file The stores of files (`services/viewer/MaterialStores.js`) and the pages that read them (torrent-tv/meta#574, AC 4.1). The
 * stores and the replicas are the shipped `contract/replica.js`; a connection is a line in memory, whose messages go
 * through their text, in order, in a later turn of the event loop. No socket, no torrent.
 *
 * Who is attached to which file is said by the check: `ViewerStores` says it in the proxy (`viewer-material.test.js`).
 */

import { createWriter } from "../../../contract/replica.js";
import { createWire, readMaterial } from "./viewer-page.js";

/**
 * @param {import("node:test").TestContext} t
 * @param {object} [options] - Further options of `createMaterialStores`: a clock, bounds.
 */
export async function materialScene(t, options = {}) {
  // Loaded in the check itself, so that a check fails for a missing part and the file does not.
  const { createMaterialStores } = await import("../../../services/viewer/MaterialStores.js");
  const wire = createWire();
  const lines = [];
  /** The files that gained or lost a store, each with the names it had at that moment and who was attached to them. */
  const named = [];
  /** The stores made, by id, each with the connections attached to it. */
  const writers = new Map();
  const pages = [], ends = [];
  const materials = createMaterialStores({
    createWriter: (given) => {
      const writer = createWriter(given);
      const connections = [];
      const made = Object.assign(Object.create(writer), { connections,
        attach(connection) { connections.push(connection); writer.attach(connection); },
        detach(connection) { connections.splice(connections.indexOf(connection), 1); writer.detach(connection); } });
      writers.set(writer.id, made);
      return made;
    },
    log: (line) => { lines.push(line); },
    now: Date.now,
    onNamed: (file) => {
      const names = materials.namesOf(file);
      const ids = [names.chapters, ...Object.values(names.tracks)].filter(Boolean);
      named.push({ file: { sourceKey: file.sourceKey, fileIndex: file.fileIndex }, names, attached: ids.map((id) => writers.get(id).connections.length) });
      for (const page of pages) if (page.isIn(file)) page.material.named(names);
    },
    ...options
  });
  // A question that waits for its answer holds a timer, so every connection is ended.
  t.after(() => {
    for (const end of ends) end();
    for (const page of pages) page.material.close();
  });

  /** A page of a viewer of this file, on no connection yet. */
  function page({ sourceKey, fileIndex }) {
    const material = readMaterial((line) => { lines.push(line); });
    const one = {
      material,
      isIn: (file) => file.sourceKey === sourceKey && file.fileIndex === fileIndex,
      connect(stores = materials) {
        let isOpen = true;
        /** What the proxy sent on it. */
        const sent = [];
        const across = (event) => JSON.parse(JSON.stringify(event));
        /** The stores of which nothing more is to be sent on it. */
        const forgotten = [];
        const connection = { close() {}, forget: (id) => { forgotten.push(id); }, send(event) {
          const message = across({ ...event, source: "/proxies/p1" });
          sent.push(message);
          wire.carry(() => { if (isOpen) material.receive(end, message); });
        } };
        const end = { close() {}, send(event) {
          const message = across({ ...event, source: "/viewers/v" });
          wire.carry(() => { if (isOpen) stores.receive(connection, message); });
        } };
        const line = { connection, sent, forgotten, end() {
          if (!isOpen) return;
          isOpen = false;
          material.disconnected(end);
          stores.detach({ sourceKey, fileIndex }, connection);
        } };
        ends.push(line.end);
        stores.attach({ sourceKey, fileIndex }, connection);
        material.connected(end);
        material.named(stores.namesOf({ sourceKey, fileIndex }));
        return line;
      }
    };
    pages.push(one);
    return one;
  }

  return {
    materials, lines, named, writers, page,
    quiet: () => wire.quiet(),
    /** The proxy's own store of a file: of its chapters, or of a text track. */
    storeOf(file, track) {
      const names = materials.namesOf(file);
      return writers.get(track === undefined ? names.chapters : names.tracks[track])?.store ?? null;
    },
    /** The lines that begin so. */
    said: (start) => lines.filter((line) => line.startsWith(start))
  };
}

/** What a store or a replica holds, without the stamps of the library: equal for a replica that has caught up. */
export const factsOf = (store) => store && { values: store.getValues(), tables: store.getTables() };
