import test from "node:test";
import assert from "node:assert/strict";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { CadencedPictureOrder } from "../../services/media/container/CadencedPictureOrder.js";
import { assertProportional } from "./helpers/packet-growth.js";

test("declared cadence ranks nonproportional picture order and preserves decode order", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", reorderDepth: 2 });
  const order = new CadencedPictureOrder({ trackNumber: 1, reorderDepth: 2,
    presentationCadenceSeconds: 0.1, startTimeSeconds: 0 }, index);
  for (const [position, count] of [10, 40, 20, 30].entries()) {
    order.push({ pts: 0, dts: position * 0.1, keyframe: position === 0, ranges: [[position, position]] }, count, position === 0);
  }
  order.finish();
  index.complete(1);
  const input = index.inputFor({ trackId: 1, from: 0, to: 0.4 });
  assert.equal(input.kind, "result");
  assert.deepEqual([...input.packets].map(packet => Math.round(packet.pts * 10)), [0, 3, 1, 2]);
  assert.deepEqual([...input.packets].map(packet => packet.ranges[0][0]), [0, 1, 2, 3]);
});

test("picture order reset completes the preceding interval without resetting presentation time", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", reorderDepth: 1 });
  const order = new CadencedPictureOrder({ trackNumber: 1, reorderDepth: 1,
    presentationCadenceSeconds: 1, startTimeSeconds: 0 }, index);
  for (const [position, count] of [0, 2, 1, 0, 2, 1].entries()) {
    order.push({ pts: 0, dts: position, keyframe: count === 0, ranges: [[position, position]] }, count, count === 0);
  }
  order.finish();
  index.complete(1);
  assert.deepEqual([...index.inputFor({ trackId: 1, from: 0, to: 6 }).packets].map(packet => packet.pts), [0, 2, 1, 3, 5, 4]);
});

// torrent-tv/meta#582: the order is assigned as before, in time proportional to the number of pictures.

/** The class before this change: every push and assignment reads every pending picture. */
class OrderByRule {
  #track;
  #index;
  #pending = [];
  #next;
  #last = null;
  #covered = 0;

  constructor(track, index) {
    this.#track = track;
    this.#index = index;
    this.#next = track.startTimeSeconds;
  }

  push(packet, order, reset) {
    if (!Number.isSafeInteger(order)) throw new Error("A cadenced picture has no declared order.");
    if (reset) { this.finish(); this.#last = null; }
    const depth = this.#track.reorderDepth;
    if (!Number.isSafeInteger(depth) || depth < 0 || depth > 16) throw new Error("A cadenced picture has no bounded reorder declaration.");
    this.#pending.push({ packet, order, assigned: false });
    if (this.#pending.filter(one => !one.assigned).length > depth + 1) this.#assign();
  }

  #assign() {
    const one = this.#pending.filter(one => !one.assigned).reduce((first, next) => !first || next.order < first.order ? next : first, null);
    if (!one) return;
    if (this.#last !== null && one.order <= this.#last) throw new Error("Picture order exceeds its declared reorder bound.");
    one.packet.pts = this.#next;
    one.packet.duration = this.#track.presentationCadenceSeconds;
    this.#next += one.packet.duration;
    this.#last = one.order;
    one.assigned = true;
    while (this.#pending[0]?.assigned) {
      this.#index.append(this.#track.trackNumber, this.#pending.shift().packet);
    }
    const through = Math.min(this.#next, ...this.#pending.filter(entry => entry.assigned).map(entry => entry.packet.pts));
    if (through > this.#covered) {
      this.#index.coverThrough(this.#track.trackNumber, through);
      this.#covered = through;
    }
  }

  finish() { while (this.#pending.length) this.#assign(); }
}

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Runs one generated stream of pictures through `Order`: what it appended and covered, and how it ended. */
function runOf(Order, seed) {
  const random = numbers(seed);
  const whole = count => Math.floor(random() * count);
  const depth = random() < 0.03 ? (random() < 0.5 ? -1 : 17) : whole(random() < 0.8 ? 5 : 17);
  const calls = [];
  const order = new Order({ trackNumber: 7, reorderDepth: depth, presentationCadenceSeconds: 0.04 * (1 + whole(3)),
    startTimeSeconds: whole(3) * 0.5 }, {
    append: (track, packet) => calls.push(["append", track, packet.name, packet.pts, packet.duration]),
    coverThrough: (track, seconds) => calls.push(["cover", track, seconds])
  });
  const count = whole(80);
  // Rising orders shuffled in blocks: mostly of a size the depth allows, else longer. One picture may stay far ahead.
  const orders = Array.from({ length: count }, (_, at) => at * 2);
  const block = random() < 0.8 ? 1 + whole(Math.max(1, depth + 1)) : depth + 2 + whole(6);
  for (let from = 0; from < count; from += block) {
    for (let at = Math.min(count, from + block) - 1; at > from; at--) {
      const other = from + whole(at - from + 1);
      [orders[at], orders[other]] = [orders[other], orders[at]];
    }
  }
  if (count && random() < 0.3) orders[whole(count)] = 1_000_000;
  // Now and then an order that is given twice, or is no integer.
  if (count && random() < 0.1) orders[whole(count)] = random() < 0.7 ? orders[whole(count)] : 1.5;
  try {
    for (let at = 0; at < count; at++) {
      order.push({ name: at }, orders[at], at > 0 && random() < 0.04);
    }
    order.finish();
    return { calls, error: null };
  } catch (error) {
    return { calls, error: error.message };
  }
}

test("generated pictures get the same times, appends, coverage and errors as by the reading of every pending picture", () => {
  const outcomes = { finished: 0, refused: 0 };
  for (let seed = 1; seed <= 20_000; seed++) {
    const expected = runOf(OrderByRule, seed);
    assert.deepEqual(runOf(CadencedPictureOrder, seed), expected, `seed ${seed}`);
    outcomes[expected.error ? "refused" : "finished"]++;
  }
  assert.ok(outcomes.finished > 5000 && outcomes.refused > 3000, `both outcomes were generated: ${JSON.stringify(outcomes)}`);
});

test("n pictures behind one of a very high order are ordered in time proportional to n", { timeout: 90_000 }, async () => {
  await assertProportional(1000, {
    build: n => n,
    work: n => {
      let appended = 0;
      const order = new CadencedPictureOrder({ trackNumber: 1, reorderDepth: 2, presentationCadenceSeconds: 1,
        startTimeSeconds: 0 }, { append: () => { appended++; }, coverThrough: () => {} });
      order.push({}, Number.MAX_SAFE_INTEGER, false);
      for (let at = 0; at < n; at++) order.push({}, at, false);
      order.finish();
      assert.equal(appended, n + 1);
    }
  });
});
