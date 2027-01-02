/**
 * @file The input of an encoder from a generated AVI: the product's `EncodeInputs` over its own resolution and containers, whose bytes a
 * test holds (`readerOf`), and the product's input route over loopback HTTP. No torrent.
 */

import http from "node:http";

import { EncodeInputResolution } from "../../../services/encode/EncodeInputResolution.js";
import { EncodeInputs } from "../../../services/encode/EncodeInputs.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { ContainerOrchestrator } from "../../../services/media/ContainerOrchestrator.js";
import { SegmentSourceRanges } from "../../../services/media/SegmentSourceRanges.js";
import { readingInterval, selectTracks, trackFor } from "../../../services/media/segment-reading.js";
import { handleEncodeInputGet } from "../../../routes/encode-input/get.js";
import { matroskaIdOf } from "../support/codec-lookup.js";
import { fmp4Format } from "./closed-piece.js";
import { recordingLogger } from "./logger.js";

export const FILM = "film";

/** An output that makes picture and sound of a film again, in pieces of `each` seconds. */
export function outputOf(seconds, { each = 4, key = "film:picture-and-sound", sound = true } = {}) {
  return { id: key, outputKey: key, file: { sourceKey: FILM, fileIndex: 0, name: "film.avi" },
    spec: { video: { fileIndex: 0, encode: true }, ...(sound ? { audio: { fileIndex: 0, trackIndex: 0, transcode: true } } : {}) },
    timeline: new Timeline({ boundaries: Array.from({ length: Math.ceil(seconds / each) + 1 }, (_, at) => Math.min(seconds, at * each)), cutGrid: "uniform" }),
    segmentFormat: fmp4Format };
}

/** The product's chain from an output's piece to the bytes its encoder reads. */
export function inputsOf(film, reader, { openWholeFile = null, memory = null, capacity, urgent, changed = () => {}, reviseBudget = async () => {} } = {}) {
  const containers = new ContainerOrchestrator();
  const lines = [], answers = [];
  const resolution = new EncodeInputResolution({
    paramsFor: async ({ sourceKey, fileIndex, requestId, signal }) => ({ sourceKey, fileIndex, requestId, signal, label: "film.avi",
      fileSize: film.bytes.length, portionBytes: 64 * 1024, readRange: reader.readRange,
      ...(memory ? { packetMemory: memory.forFile(sourceKey, fileIndex) } : {}) }),
    sourceRanges: new SegmentSourceRanges({ orchestrator: containers }), selectTracks, readingInterval, trackFor,
    declaredTracks: (sourceKey, fileIndex) => containers.tracks.get(`${sourceKey}:${fileIndex}`),
    known: (sourceKey, fileIndex) => containers.known(sourceKey, fileIndex), outputs: () => [], logger: recordingLogger()
  });
  const inputs = new EncodeInputs({
    resolve: async (...args) => {
      const answer = await resolution.resolve(...args);
      answers.push(answer);
      return answer;
    },
    /* test-double: {"collaborator":"the torrent store's readRanges port","reason":"unsafe-external","evidence":"the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"held ranges are answered with the file's bytes, and null is answered when one is not held"} */
    readRanges: async (_source, ranges) => ranges.every(([start, end]) => reader.isHeld(start, end))
      ? ranges.map(([start, end]) => film.bytes.subarray(start, end + 1)) : null,
    openWholeFile, reviseBudget, changed, failed: (_output, error) => { throw error; }, matroskaIdOf,
    ...(capacity ? { capacity } : {}), ...(urgent ? { urgent } : {}),
    logger: recordingLogger(line => lines.push(String(line)))
  });
  inputs.allow(Number.MAX_SAFE_INTEGER);
  /** The input of a piece, each range it names arriving when it is named. */
  const ready = async (output, index) => {
    for (;;) {
      const input = await inputs.acquire(output, index, index);
      if (input) return input;
      const answer = answers.at(-1);
      if (answer?.kind !== "needs-ranges" || answer.ranges.every(([start, end]) => reader.isHeld(start, end))) {
        throw new Error(`no input: ${JSON.stringify(answer)}`);
      }
      reader.hold(answer.ranges);
      inputs.bytesChanged();
    }
  };
  return { inputs, containers, lines, answers, ready };
}

/** The route FFmpeg reads inputs by. `refused` has the range of every read that was not answered. */
export async function inputServer(t, inputOf) {
  const refused = [];
  const server = http.createServer((req, res) => {
    const [, token, fileIndex] = req.url.split("/").filter(Boolean);
    req.params = { token, fileIndex };
    req.raw = req;
    const reply = { raw: res, hijack() { return this; },
      code(status) { if (status >= 400) refused.push(req.headers.range); res.statusCode = status; return this; },
      header(name, value) { res.setHeader(name, value); return this; },
      send(body) {
        if (body?.pipe) body.pipe(res);
        else res.end(Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined);
        return this;
      } };
    void handleEncodeInputGet(req, reply, { inputOf });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { refused, baseUrl: `http://127.0.0.1:${server.address().port}` };
}
