/**
 * @file The once-a-minute line of the start forecasts' cost (torrent-tv/meta#259,
 * AC-11): how many were made in the minute and the longest one, in whole
 * milliseconds. A fake clock and a recording logger; nothing reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ForecastDiagnostics } from "../../services/server/ForecastDiagnostics.js";

const START = 1_800_000_000_000;
const MINUTE = 60_000;

function diagnostics(t) {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const lines = [];
  return { lines, forecasts: new ForecastDiagnostics({ logger: { info: line => lines.push(String(line)) } }),
    wait: ms => t.mock.timers.tick(ms) };
}

test("no line is logged until a minute has passed since the first forecast of the window", t => {
  const { lines, forecasts, wait } = diagnostics(t);
  forecasts.note(100.4, ["a"]);
  wait(MINUTE - 1);
  forecasts.note(2500.6, ["a"]);
  assert.deepEqual(lines, []);
});

test("the line logged after a minute gives the forecasts made and the longest cost in whole milliseconds", t => {
  const { lines, forecasts, wait } = diagnostics(t);
  forecasts.note(100.4, ["a"]);
  wait(1_000);
  forecasts.note(2500.6, ["a", "b"]);
  wait(MINUTE - 1_000);
  forecasts.note(40, ["b"]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^start forecasts in 60\.0s: 3, .*, longest 2501ms; times of a track's pieces: a 2, b 2$/);
});

test("the next minute's line counts only the forecasts made in it", t => {
  const { lines, forecasts, wait } = diagnostics(t);
  forecasts.note(2500.6, ["a"]);
  wait(MINUTE);
  forecasts.note(30, ["a"]);
  assert.equal(lines.length, 1);
  forecasts.note(70.4, ["b"]);
  wait(MINUTE);
  forecasts.note(20, ["b"]);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^start forecasts in 60\.0s: 2, .*, longest 70ms; times of a track's pieces: b 2$/);
});
