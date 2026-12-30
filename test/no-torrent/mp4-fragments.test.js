import test from "node:test";
import assert from "node:assert/strict";
import { readMp4Fragments } from "../../services/media/container/mp4-fragments.js";
import { box, u32 } from "./helpers/mp4-file.js";
import { movieFragment } from "./helpers/mp4-fragments.js";
import { assertProportional } from "./helpers/packet-growth.js";

// Fragments built byte by byte; no torrent boundary is imported or constructed.

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A track as `readMp4Fragments` takes it: its declared sample defaults and its clock. */
const declared = (id, extra = {}) => ({ id, track: { type: "audio", codecId: "opus" }, scale: 1000, shift: 0,
  description: 1, duration: 100, size: 2, flags: 0, ...extra });

const readerOf = bytes => async (start, end) => bytes.subarray(start, end + 1);

const read = (bytes, tracks, extra = {}) =>
  readMp4Fragments({ readRange: readerOf(bytes), fileSize: bytes.length, tracks, state: {}, ...extra });

/**
 * A `moof` whose one `traf` of track `id` holds one `trun` of one sample for each
 * `[offset, size]`, the offset counted from the start of the `moof` and signed.
 */
function moofOfSamples(samples, id = 1) {
  const full = (flags, ...parts) => Buffer.concat([u32(flags), ...parts]);
  const tfhd = box("tfhd", full(0x020000, u32(id)));
  const truns = samples.map(([offset, size]) => box("trun", full(0x000201, u32(1, offset, size))));
  return box("moof", box("traf", tfhd, Buffer.concat(truns)));
}

/** Bytes of a `moof` of `count` one-sample runs: its length does not depend on the values. */
const moofLength = count => moofOfSamples(Array.from({ length: count }, () => [0, 1])).length;

/** The rule before this change: a sample is inside the media when one `mdat` holds all of it. */
function insideByRule(media, start, end) {
  return media.some(([from, to]) => from <= start && end < to);
}

const OUTSIDE = "MP4 fragment sample is outside its media data boxes.";

/** A file of `mdat` and other boxes around one `moof`, and samples addressed at and near the boxes' edges. */
function scatteredSamples(seed) {
  const random = numbers(seed);
  const whole = count => Math.floor(random() * count);
  const boxes = Array.from({ length: 1 + whole(6) }, () => ({ type: random() < 0.7 ? "mdat" : "free", payload: whole(13) }));
  const moofAt = whole(boxes.length + 1);
  const count = 1 + whole(3);
  boxes.splice(moofAt, 0, { type: "moof", payload: moofLength(count) - 8 });
  let at = 0;
  const media = [], edges = [];
  for (const one of boxes) {
    one.at = at;
    if (one.type === "mdat") media.push([at + 8, at + 8 + one.payload]);
    if (one.type !== "moof") edges.push(at + 8, at + 8 + one.payload);
    at += 8 + one.payload;
  }
  const fileSize = at;
  const samples = [];
  while (samples.length < count) {
    const size = 1 + whole(4);
    let start;
    if (media.length && random() < 0.7) {
      // In a media data box, or one byte over either of its edges.
      const [from, to] = media[whole(media.length)];
      start = from - 1 + whole(Math.max(1, to - size - from + 3));
    } else {
      // At either edge of any box, the sample beginning or ending there.
      const near = edges.length ? edges[whole(edges.length)] + whole(3) - 1 : whole(fileSize);
      start = random() < 0.5 ? near : near - size + 1;
    }
    if (start >= 0 && start + size <= fileSize) samples.push({ start, size });
  }
  const moofStart = boxes[moofAt].at;
  const bytes = Buffer.concat(boxes.map(one => one.type === "moof"
    ? moofOfSamples(samples.map(sample => [sample.start - moofStart, sample.size]))
    : box(one.type, Buffer.alloc(one.payload))));
  return { bytes, media, samples };
}

test("a fragment's sample is accepted or refused as by the search of every media data box, over generated layouts", async () => {
  const outcomes = { accepted: 0, refused: 0 };
  for (let seed = 1; seed <= 4000; seed++) {
    const { bytes, media, samples } = scatteredSamples(seed);
    const expected = samples.every(({ start, size }) => insideByRule(media, start, start + size - 1));
    if (expected) {
      const index = await read(bytes, [declared(1)]);
      assert.equal(index.frameCountOf(1), samples.length, `seed ${seed}`);
      outcomes.accepted++;
    } else {
      await assert.rejects(read(bytes, [declared(1)]), { message: OUTSIDE }, `seed ${seed}`);
      outcomes.refused++;
    }
  }
  assert.ok(outcomes.accepted > 200 && outcomes.refused > 200, `both answers were generated: ${JSON.stringify(outcomes)}`);
});

const trafFragments = () => {
  const first = movieFragment({ runs: [{ id: 1, samples: 2, decodeTime: 500 }, { id: 2, samples: 1, decodeTime: 70 }] });
  // Track 1 twice, track 3 for the first time and track 2, then a track that is not declared.
  const runs = [{ id: 1, samples: 2, decodeTime: 900 }, { id: 3, samples: 1, decodeTime: 40 },
    { id: 1, samples: 1, decodeTime: 1200 }, { id: 2, samples: 3, decodeTime: 300 }];
  return { first, good: movieFragment({ runs }), bad: movieFragment({ runs: [...runs, { id: 9, samples: 1 }] }) };
};
const threeTracks = () => [declared(1), declared(2), declared(3)];

test("a moof that throws leaves every track's records, clock and the read position as before it", async () => {
  const { first, bad } = trafFragments();
  const bytes = Buffer.concat([first, bad]);
  const state = {};
  await assert.rejects(readMp4Fragments({ readRange: readerOf(bytes), fileSize: bytes.length, tracks: threeTracks(), state }),
    /names an undeclared track/);
  assert.deepEqual([1, 2, 3].map(id => state.frames.get(id).length), [2, 1, 0]);
  assert.deepEqual([...state.clocks], [[1, 700], [2, 170]]);
  assert.equal(state.at, first.length);
});

test("a reading that goes on after a moof that threw holds the records of a reading that never threw", async () => {
  const { first, good, bad } = trafFragments();
  const whole = Buffer.concat([first, good]);
  const state = {};
  const broken = Buffer.concat([first, bad]);
  await assert.rejects(readMp4Fragments({ readRange: readerOf(broken), fileSize: broken.length, tracks: threeTracks(), state }));
  const resumed = await readMp4Fragments({ readRange: readerOf(whole), fileSize: whole.length, tracks: threeTracks(), state });
  const once = await read(whole, threeTracks());
  for (const id of [1, 2, 3]) {
    assert.deepEqual(resumed.boundsOf(id), once.boundsOf(id), `track ${id}`);
    assert.equal(resumed.frameCountOf(id), once.frameCountOf(id), `track ${id}`);
    const { start, end } = once.boundsOf(id);
    assert.deepEqual([...resumed.inputFor({ trackId: id, from: start, to: end }).packets],
      [...once.inputFor({ trackId: id, from: start, to: end }).packets], `track ${id}`);
  }
});

test("a reading asked for the first records of named tracks stops after the moof that gives the last of them one", async () => {
  const one = movieFragment({ runs: [{ id: 1, samples: 1 }] });
  const two = movieFragment({ runs: [{ id: 2, samples: 1 }] });
  const three = movieFragment({ runs: [{ id: 1, samples: 1, decodeTime: 100 }] });
  const bytes = Buffer.concat([one, two, three]);
  const state = {};
  const params = { readRange: readerOf(bytes), fileSize: bytes.length, tracks: [declared(1), declared(2)], state };
  assert.equal(await readMp4Fragments({ ...params, firstTrackIds: [2, 1] }), null);
  // The reading stops after the second `moof`, before its media data.
  assert.equal(state.at, one.length + two.readUInt32BE(0));
  assert.equal(await readMp4Fragments({ ...params, firstTrackIds: [1, 1] }), null);
  assert.equal(state.at, one.length + two.length, "tracks already read stop the reading after one more box");
});

test("an empty list of first tracks stops after the first box, and a track with no record lets the reading finish", async () => {
  const bytes = movieFragment({ runs: [{ id: 1, samples: 1 }] });
  const state = {};
  assert.equal(await readMp4Fragments({ readRange: readerOf(bytes), fileSize: bytes.length, tracks: [declared(1), declared(2)],
    state, firstTrackIds: [] }), null);
  assert.equal(state.at, bytes.readUInt32BE(0));
  const index = await read(bytes, [declared(1), declared(2)], { firstTrackIds: [1, 2] });
  assert.equal(index.frameCountOf(1), 1);
  assert.equal(index.frameCountOf(2), 0);
});

test("two declared tracks of one number use the first one's sample defaults and are refused as one declared twice", async () => {
  const bytes = movieFragment({ runs: [{ id: 1, samples: 1 }] });
  const state = {};
  await assert.rejects(readMp4Fragments({ readRange: readerOf(bytes), fileSize: bytes.length,
    tracks: [declared(1), declared(1, { duration: 200 })], state }), /Packet track 1 was already declared/);
  assert.equal(state.frames.get(1).at(0).duration, 0.1);
});

/** `n` media data boxes of two bytes each, and one `moof` with a sample in each. */
function manyMediaBoxes(n) {
  const boxes = Buffer.concat(Array.from({ length: n }, () => box("mdat", Buffer.alloc(2))));
  const samples = Array.from({ length: n }, (_, at) => [at * 10 + 8 - boxes.length, 2]);
  return Buffer.concat([boxes, moofOfSamples(samples)]);
}

test("a file of n media data boxes and n samples is read in time proportional to n", { timeout: 60_000 }, async () => {
  await assertProportional(1500, {
    build: manyMediaBoxes,
    work: async (bytes, n) => assert.equal((await read(bytes, [declared(1)])).frameCountOf(1), n)
  });
});

/** One media data box and `n` fragments, each of one sample of a track of its own, all addressing that box. */
function fragmentPerTrack(n) {
  const media = box("mdat", Buffer.alloc(2));
  let at = media.length;
  const fragments = Array.from({ length: n }, (_, place) => {
    const fragment = moofOfSamples([[8 - at, 2]], place + 1);
    at += fragment.length;
    return fragment;
  });
  return { bytes: Buffer.concat([media, ...fragments]), tracks: Array.from({ length: n }, (_, place) => declared(place + 1)) };
}

test("n fragments of n declared tracks are read in time proportional to n", { timeout: 60_000 }, async () => {
  await assertProportional(250, {
    build: fragmentPerTrack,
    work: async ({ bytes, tracks }, n) => assert.equal((await read(bytes, tracks)).frameCountOf(n), 1)
  });
});

/** A `moof` giving every track but the last a record, then `n` other boxes, with the first records of all `n` asked. */
function firstTracksNeverAllRead(n) {
  const media = box("mdat", Buffer.alloc(2));
  const runs = Array.from({ length: n - 1 }, (_, place) => {
    const tfhd = box("tfhd", Buffer.concat([u32(0x020000, place + 1)]));
    return box("traf", tfhd, box("trun", u32(0x000201, 1, 8 - media.length, 2)));
  });
  const bytes = Buffer.concat([media, box("moof", Buffer.concat(runs)), ...Array.from({ length: n }, () => box("free"))]);
  return { bytes, tracks: Array.from({ length: n }, (_, place) => declared(place + 1)),
    firstTrackIds: Array.from({ length: n }, (_, place) => place + 1) };
}

test("n boxes are read in time proportional to n while the first records of n tracks are awaited",
  { timeout: 60_000 }, async () => {
    await assertProportional(500, {
      build: firstTracksNeverAllRead,
      work: async ({ bytes, tracks, firstTrackIds }, n) => {
        const index = await read(bytes, tracks, { firstTrackIds });
        assert.equal(index.frameCountOf(n), 0);
      }
    });
  });
