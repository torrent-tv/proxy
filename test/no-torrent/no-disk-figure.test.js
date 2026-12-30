/**
 * @file No figure of the proxy's room leaves the proxy (torrent-tv/meta#539, AC-20; spec "No figure of the proxy's room leaves the proxy").
 * "Room" is `sourceStorageBytes`: what the proxy may keep pieces in under its limits minus what other viewers' starts require. The forecast
 * computes with the room (`sourceStorageBytes`, `storageBytes`) and the stock it asks the start to hold (`cushionBytes`, `tail`) and notes
 * the stock reserve; what the proxy sends to the page and to the server carries none of them, whatever the reason of the forecast; no
 * outgoing value is the reason `cushion-exceeds-storage` or `download-slower-than-playback`, and the refusal of a start whose stock does
 * not fit (AC-22, `progress-start-refusal.test.js`) carries none of the words of the room. The forecast function keeps its own reason
 * (`forecast-tail.test.js` holds it); here the stock is seen reaching `PlaybackStorageDemand`, which the forecast noted.
 *
 * The real manager asks the real forecast for a film of twelve pieces of 60 s whose tail (ten pieces) is the stock the start holds
 * (`support/room-scene.js`); the room S, another output's stock reserve R and the film's stock C are distinctive numbers, so a figure that
 * travels under any key is found in the serialised answer by its digits.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { logger } from "../../utils/logger.js";
import { handleHealthGet } from "../../routes/health/get.js";
import { handleHealthzGet } from "../../routes/healthz/get.js";
import { replyNoCapacity, replyOutputUnavailable } from "../../services/server/http-responses.js";
import { collectHealthMetrics } from "../../services/transport/health-collector.js";
import { BodyRoom } from "../../services/transport/body-room.js";
import { DOES_NOT_FIT, FITS, OTHER_OUTPUT, R, ROOM, S, numbersOf, waitingViewer } from "./support/room-scene.js";
import { checkedReply, typeOf } from "./helpers/problem-answers.js";

/** The keys the spec names: the disk room, the stock that bounds it, and the two names a figure of the room is given elsewhere. */
const DISK_KEYS = ["storageBytes", "sourceStorageBytes", "cushionBytes", "tail", "freeBytes", "capacityBytes"];


/**
 * Whether a value under the key `tail` is the forecast's tail stock: a list of per-source parts (design, "No figure of the proxy's free disk
 * space leaves the proxy": `tail` items hold `totalBytes`, `missingBytes`, `bytesPerSecond`), or anything holding those byte fields. Other keys
 * named `tail` are no figure of a disk: `demand.tail` states seconds (`mergedUntilSeconds`, `gatedFromSeconds`) and
 * `inputCaptures.source[].capture.rateReadings.tail` states which capture a rate reading comes from; both stay in the answer.
 */
function isTailStock(value) {
  return Array.isArray(value) || /"(?:totalBytes|missingBytes|bytesPerSecond)"/.test(JSON.stringify(value) ?? "");
}

/**
 * The paths of the keys named in `DISK_KEYS`, at any depth, arrays included.
 *
 * @param {unknown} value
 * @param {string} [at]
 * @returns {string[]} For example `playbackReadiness.tail`.
 */
function diskKeysIn(value, at = "") {
  if (value === null || typeof value !== "object") return [];
  const found = [];
  for (const [key, inner] of Array.isArray(value) ? value.entries() : Object.entries(value)) {
    const where = Array.isArray(value) ? `${at}[${key}]` : at === "" ? key : `${at}.${key}`;
    if (!Array.isArray(value) && DISK_KEYS.includes(key) && (key !== "tail" || isTailStock(inner))) found.push(where);
    found.push(...diskKeysIn(inner, where));
  }
  return found;
}

/**
 * The stated numbers found in the serialised object, each as it stands in the text: whole numbers only, so a longer number that holds the
 * digits (a clock reading, a sum) is no match.
 *
 * @param {unknown} object
 * @param {Record<string, number>} numbers - Name to value.
 * @returns {string[]} For example `S = 15192837465 at ..."room":15192837465,...`.
 */
function numbersIn(object, numbers) {
  const text = JSON.stringify(object);
  const found = [];
  for (const [name, value] of Object.entries(numbers)) {
    const match = new RegExp(`(?<![0-9])${value}(?![0-9])`).exec(text);
    if (match) found.push(`${name} = ${value} at ...${text.slice(Math.max(0, match.index - 40), match.index + String(value).length + 5)}...`);
  }
  return found;
}

/** The reasons no outgoing object has as a value, at any depth: the forecast's own, and the one this change no longer sends. */
const NO_REASONS = ["cushion-exceeds-storage", "download-slower-than-playback"];

/**
 * The paths of the values equal to `wanted`, at any depth, arrays included.
 *
 * @param {unknown} value
 * @param {string} wanted
 * @param {string} [at]
 * @returns {string[]}
 */
function valuesEqualTo(value, wanted, at = "") {
  if (value === wanted) return [at];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => valuesEqualTo(inner, wanted, Array.isArray(value) ? `${at}[${key}]` : at === "" ? key : `${at}.${key}`));
}

/** Asserts that the object has no key of the disk room, no value that is one of the reasons the proxy does not send and none of the stated numbers; the message names each. */
function assertNoDiskFigure(object, numbers, what) {
  assert.deepEqual(diskKeysIn(object), [], `${what} carries keys of the disk room`);
  for (const reason of NO_REASONS) assert.deepEqual(valuesEqualTo(object, reason), [], `${what} carries the reason ${reason}`);
  assert.deepEqual(numbersIn(object, numbers), [], `${what} carries a number of the disk room`);
}


const AC = {};

/** The words of the room that the refusal does not say. */
const ROOM_WORDS = /storage|disk|room|stock|space|hold|cushion/i;

for (const [name, film] of [["normal answer", FITS], ["start stock that does not fit the room", DOES_NOT_FIT]]) {
  const fits = film === FITS;

  // Holds today for both films: the forecast reads the stock and the room and notes the stock reserve.
  test(`AC-20 the forecast still reads the film's stock and the room: ${name}`, AC, async t => {
    const { manager, ask } = waitingViewer(t, film);
    await ask();
    // PlaybackStorageDemand.bytes() holds the stock C for the viewer and R for the other output, as before.
    assert.equal(manager.playbackStorageDemand.bytesExcept(OTHER_OUTPUT), film.stock, "the stock the forecast noted for this viewer");
    assert.equal(manager.playbackStorageDemand.bytes(), R + film.stock);
  });

  test(`AC-20 the progress answer has no key of the room: ${name}`, AC, async t => {
    const { manager, session } = waitingViewer(t, film);
    const progress = await manager.viewerRequests.getSessionProgress(session.id, "viewer");
    assert.deepEqual(diskKeysIn(progress), [], "the progress answer carries keys of the room");
  });

  test(`AC-20 the progress answer has none of S, S - R, R, C: ${name}`, AC, async t => {
    const { manager, session } = waitingViewer(t, film);
    const progress = await manager.viewerRequests.getSessionProgress(session.id, "viewer");
    assert.deepEqual(numbersIn(progress, numbersOf(film.stock)), [], "the progress answer carries a number of the room");
  });

  test(`AC-20 the body the progress route sends has no key and no number of the room: ${name}`, AC, async t => {
    const { ask } = waitingViewer(t, film);
    const { body } = await ask();
    assertNoDiskFigure(body, numbersOf(film.stock), `the body of the progress route (${fits ? "answer" : "refusal"})`);
  });
}

test("AC-20 no outgoing value of the progress route is a reason the proxy no longer sends, for either film", AC, async t => {
  for (const film of [FITS, DOES_NOT_FIT]) {
    const { ask } = waitingViewer(t, film);
    const { body } = await ask();
    for (const reason of NO_REASONS) assert.deepEqual(valuesEqualTo(body, reason), [], `the body carries the reason ${reason}`);
    assert.equal(JSON.stringify(body).includes("download-slower-than-playback"), false, "the old reason is said nowhere in the body");
  }
});

test("AC-20 the refusal of a start whose stock does not fit has none of the words of the room, no number and no key", AC, async t => {
  const { ask } = waitingViewer(t, DOES_NOT_FIT);
  const { status, body } = await ask();
  assert.equal(status, 409, "a stock that does not fit is refused");
  assert.equal(body.type, typeOf("no-capacity"));
  assert.equal(body.figures, null);
  assertNoDiskFigure(body, numbersOf(DOES_NOT_FIT.stock), "the refusal");
  for (const [field, value] of [["detail", body.detail], ["reason", body.reason]]) {
    assert.equal(typeof value, "string", `${field} is a text`);
    assert.equal(ROOM_WORDS.exec(value)?.[0] ?? null, null, `the ${field} of the refusal names the room: "${value}"`);
    assert.equal(/\d/.test(value), false, `the ${field} of the refusal has a number: "${value}"`);
  }
});

test("AC-20 the refusal says the same on every request and carries no figure each time", AC, async t => {
  const { ask } = waitingViewer(t, DOES_NOT_FIT);
  for (let turn = 0; turn < 3; turn++) {
    const { status, body } = await ask();
    assert.equal(status, 409, `request ${turn + 1}`);
    assertNoDiskFigure(body, numbersOf(DOES_NOT_FIT.stock), `the refusal of request ${turn + 1}`);
    assert.equal(ROOM_WORDS.test(JSON.stringify(body)), false);
  }
});

// The rest of what the proxy sends. These objects hold no figure of the disk room today; the checks guard that they keep holding none.
test("AC-20 the machine metrics the tunnel's proxy-state carries have no key and no number of the disk room", async t => {
  const { manager } = waitingViewer(t, DOES_NOT_FIT);
  // The proxy's entry point builds the description in a closure that starts the server and the torrent thread, so it is not called here;
  // what it puts in `metrics` is rebuilt from the same three sources: the health collector, the admission's headroom and the largest
  // torrent a room with a fixed free memory states.
  const { uptime: _uptime, ...machine } = collectHealthMetrics({ availableMemory: () => ({ bytes: 3_000_000_000, totalBytes: 8_000_000_000 }) });
  const encode = manager.admission.headroom();
  const room = new BodyRoom({ freeBytes: () => 3_000_000_000, heapBytes: () => 2_000_000_000, logger });
  const { bodyBytes, values } = room.largest();
  const metrics = { ...machine, takesBodyBytes: bodyBytes, takesValues: values,
    encodeSpeedX: encode.encodeSpeedX, encodeOccupiedCostSec: encode.occupiedCostSec };
  assertNoDiskFigure({ metrics, holds: [] }, numbersOf(DOES_NOT_FIT.stock), "the proxy-state description");
});

test("AC-20 collectHealthMetrics has no key and no number of the disk room (holds today)", () => {
  const metrics = collectHealthMetrics({ availableMemory: () => ({ bytes: S - R, totalBytes: S }) });
  assert.deepEqual(Object.keys(metrics).sort(), ["cpuLoad", "memFree", "uptime"]);
  assertNoDiskFigure(metrics, numbersOf(DOES_NOT_FIT.stock), "the health metrics");
});

test("AC-20 the 409 refusals have no key and no number of the disk room (hold today)", () => {
  const figures = { speedX: 0.8, machineSpeedX: 1.2, width: 1920, height: 1080, fps: 24, encoder: "libx264", offeredHeights: [720, 480],
    soundtracks: [{ index: 0, codec: "ac3" }] };
  for (const [reply, refuse] of [["replyOutputUnavailable", replyOutputUnavailable], ["replyNoCapacity", replyNoCapacity]]) {
    let sent;
    const answer = checkedReply({ code() { return this; }, send(value) { sent = value; return value; } });
    refuse(answer, { reason: "speed-below-realtime", figures });
    assert.ok(sent, `${reply} sent nothing`);
    assertNoDiskFigure(sent, numbersOf(DOES_NOT_FIT.stock), `the body of ${reply}`);
  }
});

test("AC-20 /health and /healthz have no key and no number of the disk room (hold today)", async () => {
  for (const [route, handle] of [["/health", handleHealthGet], ["/healthz", handleHealthzGet]]) {
    for (const getHealthReason of [() => null, () => "no-disk"]) {
      let sent;
      const reply = checkedReply({ code() { return this; }, send(value) { sent = value; return value; } });
      await handle({}, reply, { version: "1.2.3", getHealthReason });
      assertNoDiskFigure(sent, numbersOf(DOES_NOT_FIT.stock), `the body of ${route}`);
    }
  }
});

test("AC-20 the contract with the page does not name the disk room's keys (holds today)", () => {
  const text = readFileSync(new URL("../../docs/browser-proxy-contract.md", import.meta.url), "utf8");
  for (const key of ["storageBytes", "cushionBytes"]) {
    const line = text.split("\n").findIndex(row => row.includes(key));
    assert.equal(line, -1, `docs/browser-proxy-contract.md names ${key} at line ${line + 1}`);
  }
});

// A kept result holds the stock its run found beside the result (torrent-tv/meta#539, the room is a bound of a kept result): the stock and the
// room are the proxy's own and leave in no answer, no message and no `forecast` log line.
test("AC-20 a kept result served under rooms that moved, and ended by the room and refused, give no key and no number of the room or the stock",
  async t => {
    const { manager, session, ask } = waitingViewer(t, FITS);
    const lines = [];
    logger.info = message => { lines.push(String(message)); };
    const setRoom = room => { manager.machineBudget.storageBytes = () => room + R; };
    const roomsHeld = [ROOM + 987_654_321, FITS.stock + 1_357_913_579, ROOM - 2_468_024_680];
    const roomBelow = FITS.stock - 1_000_003;
    const numbers = { ...numbersOf(FITS.stock), "room below the stock": roomBelow, "capacity below the stock": roomBelow + R };
    roomsHeld.forEach((room, index) => { numbers[`room ${index + 1}`] = room; numbers[`capacity ${index + 1}`] = room + R; });
    assertNoDiskFigure((await ask()).body, numbers, "the answer of the request that computes");
    for (const [index, room] of roomsHeld.entries()) {
      setRoom(room);
      const routed = await ask();
      assert.ok(routed.body.playbackReadiness?.stored, `the request under room ${index + 1} is served from the kept result`);
      assertNoDiskFigure(routed.body, numbers, `the body of the route, served under room ${index + 1}`);
      const direct = await manager.viewerRequests.getSessionProgress(session.id, "viewer");
      assert.ok(direct.playbackReadiness?.stored);
      assertNoDiskFigure(direct, numbers, `the answer of the manager, served under room ${index + 1}`);
    }
    setRoom(roomBelow);
    const refused = await ask();
    assert.equal(refused.status, 409);
    assertNoDiskFigure(refused.body, numbers, "the refusal after the room fell below the stock");
    const said = lines.filter(line => /^forecast (kept|run) /.test(line));
    assert.ok(said.some(line => /: ended after \d+ms and \d+ request\(s\) answered from it; a mark changed: sourceStorageBytes$/.test(line)),
      `the kept result's ending is said: ${said.join(" | ")}`);
    assert.deepEqual(numbersIn(said, numbers), [], "a forecast log line carries a number of the room or the stock");
    for (const line of said) {
      assert.equal(/\b(?:storageBytes|sourceStorageBytes|cushionBytes|tail)\b/i.test(line.replace(/a mark changed: sourceStorageBytes$/, "")), false,
        `a forecast log line names a key of the room: ${line}`);
    }
  });
