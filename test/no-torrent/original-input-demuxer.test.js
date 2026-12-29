/**
 * @file FFmpeg is told the container of each original input it opens (torrent-tv/meta#588, OpenSpec change
 * `only-media-formats`): `-f <demuxer>` before each `-i`, the output's own options after the last.
 *
 * Only the arguments are built; no program is run and no torrent is reached.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { buildOriginalCommand } from "../../services/encode/source-command.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { mpegtsFormat } from "../../services/encode/segment-formats/mpegts.js";


const sourceOf = (fileIndex, type, demuxer) => ({ sourceKey: "film", fileIndex, timeShiftSeconds: 0,
  input: { original: true, from: 4, fileLength: 100, ranges: [[0, 99]], streamSearchSeconds: 5, ...(demuxer === null ? {} : { demuxer }), selections: [{ track: { type }, index: 0 }] } });

/** The arguments of a run over the second interval, its picture from an AVI and its sound from a Matroska file unless said. */
function argsOf({ picture = "avi", sound = "matroska", ...params } = {}) {
  return buildOriginalCommand({ admittedInput: { sources: [sourceOf(0, "video", picture), sourceOf(1, "audio", sound)], runTag: "1r1" },
    inputToken: 7, baseUrl: "http://127.0.0.1:9090", timeline: { published: [0, 4, 8, 12], cutGrid: "keyframe" }, startIndex: 1,
    audioOnly: false, audioSeparate: false, transcodeAudio: true, transcodeVideo: false, output: {},
    videoEncoder: { buildVideoArgs: () => ["-c:v", "libx264"] }, segmentFormat: fmp4Format, segmentDurationSec: 4, ...params }).args;
}

/** Each input as the command states it: its address, and every `-f` value given for it. */
function inputsOf(args) {
  const inputs = [];
  let from = 0;
  for (let at = 0; at < args.length; at++) {
    if (args[at] !== "-i") continue;
    const options = args.slice(from, at);
    inputs.push({ url: args[at + 1], formats: options.filter((_, index) => options[index - 1] === "-f") });
    from = at + 2;
  }
  return inputs;
}

for (const [how, readThroughCache, prefix] of [["directly", false, ""], ["through the cache", true, "cache:"]]) {
  const address = (fileIndex) => `${prefix}http://127.0.0.1:9090/encode-input/7/${fileIndex}`;

  test(`a picture and a soundtrack in two files, read ${how}, each have their own container named`, () => {
    assert.deepEqual(inputsOf(argsOf({ readThroughCache })),
      [{ url: address(0), formats: ["avi"] }, { url: address(1), formats: ["matroska"] }]);
  });

  test(`a picture read alone ${how} has its container named`, () => {
    const film = sourceOf(0, "video", "matroska");
    assert.deepEqual(inputsOf(argsOf({ readThroughCache, audioSeparate: true, admittedInput: { sources: [film], runTag: "1r1" } })),
      [{ url: address(0), formats: ["matroska"] }]);
  });

  test(`a soundtrack read alone ${how} has its container named`, () => {
    assert.deepEqual(inputsOf(argsOf({ readThroughCache, audioOnly: true, admittedInput: { sources: [sourceOf(1, "audio", "matroska")], runTag: "1r1" } })),
      [{ url: address(1), formats: ["matroska"] }]);
  });
}

test("a run that seeks its inputs to a keyframe names their containers too", () => {
  const args = argsOf({ transcodeVideo: true, timeline: { published: [0, 4, 8, 12] }, keyframes: { times: [0, 3, 8] } });
  assert.deepEqual(inputsOf(args).map((input) => input.formats), [["avi"], ["matroska"]]);
});

for (const missing of ["picture", "sound"]) {
  for (const [how, demuxer] of [["no container", null], ["an empty container name", ""]]) {
    test(`a run whose ${missing} states ${how} is not built`, () => {
      assert.throws(() => argsOf({ [missing]: demuxer }), Error);
    });
  }
}

for (const [name, segmentFormat] of [["fMP4", fmp4Format], ["MPEG-TS", mpegtsFormat]]) {
  test(`the timestamps of ${name} pieces are kept by an option of the output, before the output's format`, () => {
    const args = argsOf({ segmentFormat });
    const at = args.indexOf("-avoid_negative_ts");
    assert.ok(at > args.lastIndexOf("-i"), args.join(" "));
    assert.deepEqual(args.slice(at, at + 4), ["-avoid_negative_ts", "disabled", "-f", "segment"]);
    assert.equal(args.lastIndexOf("-avoid_negative_ts"), at);
  });
}
