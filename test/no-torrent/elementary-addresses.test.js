import test from "node:test";
import assert from "node:assert/strict";
import { ElementaryAddresses } from "../../services/media/container/ElementaryAddresses.js";
import { assertProportional } from "./helpers/packet-growth.js";

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The rule before this change: consumed stamps are taken off the front one at a time. */
function stampsByRule() {
  const stamps = [];
  return {
    stamp(position, pts, dts = pts) { stamps.push({ position, pts, dts }); },
    stampAt(position) {
      let latest = null;
      while (stamps[0]?.position <= position) latest = stamps.shift();
      return latest;
    }
  };
}

test("the stamp at a position is the same, and consumes the same stamps, as by taking them off one at a time", () => {
  let found = 0, none = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const random = numbers(seed);
    const whole = count => Math.floor(random() * count);
    const addresses = new ElementaryAddresses("missing");
    const rule = stampsByRule();
    let position = whole(3);
    for (let step = 0; step < 60; step++) {
      if (random() < 0.6) {
        const pts = random(), dts = random() < 0.5 ? undefined : random();
        addresses.stamp(position, pts, dts);
        rule.stamp(position, pts, dts);
        position += whole(4);
      } else {
        const asked = whole(position + 3) - 1;
        const expected = rule.stampAt(asked);
        assert.deepEqual(addresses.stampAt(asked), expected, `seed ${seed}, step ${step}`);
        if (expected) found++;
        else none++;
      }
    }
    assert.deepEqual(addresses.stampAt(position), rule.stampAt(position), `seed ${seed}, the rest`);
  }
  assert.ok(found > 5000 && none > 5000, `both answers were generated: ${found} found, ${none} not`);
});

test("n stamps and one ask after them take time in proportion to n", { timeout: 90_000 }, async () => {
  await assertProportional(5000, {
    build: n => n,
    work: n => {
      const addresses = new ElementaryAddresses("missing");
      for (let position = 0; position < n; position++) addresses.stamp(position, position);
      assert.equal(addresses.stampAt(n).position, n - 1);
    }
  });
});
