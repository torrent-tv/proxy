/**
 * @file The joins of the stores of files and of the reading of chapters as `server.js` states them (torrent-tv/meta#574, AC 4.1). The
 * server cannot be started in a check, so its own statements are taken out of its source and run here, over the real stores,
 * reading and viewer registry, with fakes at the edge: the torrent, the containers, the requests of media bytes, the
 * viewers' stores and the intents. A statement that reads a name this file does not give fails with that name. No server, no
 * torrent.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { createReader, createWriter, MAX_RECORDS, MAX_TEXT_BYTES } from "../../../contract/replica.js";
import { ChapterOrchestrator } from "../../../services/media/ChapterOrchestrator.js";
import { createMaterialStores } from "../../../services/viewer/MaterialStores.js";
import { Viewers } from "../../../services/viewer/Viewers.js";
import { codeOf, sourceOf } from "../helpers/source-text.js";

const SERVER = codeOf(sourceOf("server.js"));

/** The source from `from` up to the first of `ends`, or a closing bracket, that is outside every bracket and every text. */
function upTo(from, ends) {
  let depth = 0;
  for (let at = from; at < SERVER.length; at += 1) {
    const c = SERVER[at];
    if (c === '"' || c === "'" || c === "`") {
      for (at += 1; SERVER[at] !== c; at += SERVER[at] === "\\" ? 2 : 1);
    } else if ("([{".includes(c)) depth += 1;
    else if (")]}".includes(c)) {
      if (depth === 0) return SERVER.slice(from, at);
      depth -= 1;
    } else if (depth === 0 && ends.includes(c)) return SERVER.slice(from, at);
  }
  return assert.fail(`no end of the text at ${from} of server.js`);
}

function placeOf(text) {
  const at = SERVER.indexOf(text);
  assert.ok(at >= 0, `server.js states "${text}"`);
  return at;
}
const statement = (beginning) => `${upTo(placeOf(beginning), ";")};`;
const property = (name) => upTo(placeOf(`${name}:`) + name.length + 1, ",");

/** Stands for a part of the server that no join under test reads anything of. */
const unused = () => new Proxy(function () {}, {
  get: (_target, name) => (name === "then" ? undefined : unused()),
  apply: () => unused()
});

/**
 * @param {import("node:test").TestContext} t
 * @param {object} [options]
 * @param {(order: number) => void | Promise<void>} [options.chapterRead] - Called with the number of each chapter read, which
 *   lasts until it is done; one that throws fails the read.
 */
export function serverJoins(t, { chapterRead = () => {} } = {}) {
  const viewers = new Viewers();
  const viewerChanges = new EventEmitter();
  /** The chapter reads that the containers were asked for, each with what answers it. */
  const chapterReads = [];
  /** The files the viewers' stores were told of. */
  const told = [];
  const withdrawn = [];
  /** The stores of files made, by id. */
  const writers = new Map();
  const sources = ["src", "other"];
  const torrent = { files: [{ name: "a.mkv", length: 1000 }, { name: "b.mkv", length: 1000 }] };
  const given = {
    createWriter: (options) => {
      const writer = createWriter(options);
      writers.set(writer.id, writer);
      return writer;
    },
    createMaterialStores, createReader, MAX_RECORDS, MAX_TEXT_BYTES, ChapterOrchestrator,
    viewers,
    outputParts: { viewerChanges },
    logger: { info() {}, warn() {}, error() {}, success() {} },
    containerOrchestrator: { inspect: async (params) => { await chapterRead(chapterReads.push(params)); } },
    torrentPool: { knownTorrent: (sourceKey) => (sources.includes(sourceKey) ? torrent : null) },
    mediaParams: { paramsFor: async ({ sourceKey, fileIndex }) => ({ sourceKey, fileIndex }) },
    mediaReads: { subscribe: () => () => {}, retain() {}, forget() {} },
    downloadMaps: { withdrawMetadata: async (sourceKey, fileIndex) => { withdrawn.push(`${sourceKey}:${fileIndex}`); }, retire() {} },
    sourceRegistry: { get: (sourceKey) => (sources.includes(sourceKey) ? {} : undefined) },
    createViewerStores: (parts) => ({ parts, materialChanged: (file) => { told.push(`${file.sourceKey}:${file.fileIndex}`); } }),
    createViewerIntents: (parts) => parts,
    ...Object.fromEntries(["outputs", "renditions", "quality", "viewerRequests", "encodeRuns", "outputTimes", "serving", "subtitleWalk",
      "trackCues", "sourcePreparation", "probeReads", "keyframeTables", "playbackPlanner", "indexMemory", "sourceRanges",
      "resolution", "segmentInputs", "encodeInputs"].map((name) => [name, unused()]))
  };
  const released = SERVER.lastIndexOf("outputParts.viewerChanges.on", placeOf("releaseUnwanted("));
  const body = [
    statement("const materialStores ="),
    statement("const chapters ="),
    statement("const isFileWanted ="),
    `${upTo(released, ";")};`,
    statement("const viewerIntents ="),
    statement("const viewerStores ="),
    `return { materialStores, chapters, viewerIntents, viewerStores, onSourceForgotten: ${property("onSourceForgotten")} };`
  ].join("\n");
  const joins = new Function(...Object.keys(given), body)(...Object.values(given));
  t.after(() => { for (const sourceKey of sources) joins.chapters.forget(sourceKey); });
  return {
    ...joins, viewers, chapterReads, told, withdrawn,
    /** The state of a file's chapters in their store; none without a store. */
    chapterStateOf: (sourceKey, fileIndex) =>
      writers.get(joins.materialStores.namesOf({ sourceKey, fileIndex }).chapters)?.store.getValue("state")?.state,
    /** A present viewer who has selected a file of a source. */
    selects(viewerId, sourceKey, fileIndex) {
      viewers.present(viewerId);
      viewers.selectsFile(viewerId, sourceKey, fileIndex);
    },
    /** The registry's relation has changed. */
    viewersChanged: () => viewerChanges.emit("change")
  };
}
