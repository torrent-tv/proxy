/**
 * @file What `ViewerStores` makes of the messages of the viewers' stores (torrent-tv/meta#574, AC 3.2, OpenSpec change
 * `viewer-intents`): which seek is adopted, once, what the page is answered, and what a hostile page can do; and what the
 * proxy says there of itself, the quality advice and the live sessions (AC 4.1, `advice-and-sessions-facts`).
 *
 * The pages are real ones (`support/viewer-page.js`); what an adoption does is a fake here. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { read, write } from "../../contract/envelope.js";
import { createReader, createWriter } from "../../contract/replica.js";
import { BAD_FACTS } from "./helpers/contract-bad-facts.js";
import { rawWriter } from "./helpers/contract-stores.js";
import { NO_MATERIAL } from "./helpers/no-material.js";
import { fullReport, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B, SEEK_C } from "./helpers/viewer-seeks.js";
import { createWire, openPage } from "./support/viewer-page.js";

const FILE = { sourceKey: "torrent:abc", fileIndex: 0 };
const seekTo = (id, positionSeconds) => ({ id, positionSeconds });

/**
 * The stores with a record of everything they hand on.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ adoptSeek?: (viewerId: string, change: object) => object, act?: (fact: string) => void, now?: () => number,
 *   sessionsOf?: (viewerId: string) => string[] }} [options] - What an adoption does, what the effect of a soundtrack, a
 *   picture, a report or a subtitle choice does, and the live sessions of a viewer.
 */
async function storesScene(t, { adoptSeek = () => ({ adopted: true }), act = () => {}, now = Date.now, sessionsOf = () => [] } = {}) {
  const { createViewerStores } = await import("../../services/viewer/ViewerStores.js");
  const lines = [], adoptions = [], reports = [], arrivals = [];
  /** What was handed on and answered, in its order: the name, and for a fact what it says. */
  const steps = [];
  /** Each fact the proxy has put into a store of its own, but the answers and the store it is about. */
  const written = [];
  const wire = createWire();
  // A question that waits for its answer holds a timer, so every connection is ended.
  const ends = [];
  t.after(() => { for (const end of ends) end(); });
  /** The connections that each store the proxy writes or reads is spoken of over, by its side here. */
  const held = new Map();
  const answering = (options) => {
    const writer = createWriter(options), connections = new Set();
    held.set(connections, options.type);
    return Object.assign(Object.create(writer), {
      set(fact, value) {
        if (fact === "seekAnswer") steps.push(["answer", value.id]);
        const isWritten = writer.set(fact, value);
        if (isWritten && (fact === "advice" || fact === "sessions")) written.push([fact, structuredClone(value)]);
        return isWritten;
      },
      attach(connection) { connections.add(connection); writer.attach(connection); },
      detach(connection) { connections.delete(connection); writer.detach(connection); }
    });
  };
  const reading = (options) => {
    const reader = createReader(options), connections = new Set();
    held.set(connections, options.type);
    return Object.assign(Object.create(reader), {
      connected(connection) { connections.add(connection); reader.connected(connection); },
      disconnected(connection) { connections.delete(connection); reader.disconnected(connection); },
      close() { connections.clear(); reader.close(); }
    });
  };
  const stores = createViewerStores({ createReader: reading, createWriter: answering, log: (line) => { lines.push(line); }, now, sessionsOf, material: NO_MATERIAL, intents: {
    adoptSeek(viewerId, change) {
      adoptions.push({ viewerId, ...structuredClone(change) });
      steps.push(["seek", change.seek.id]);
      return adoptSeek(viewerId, change);
    },
    soundtrack(_viewerId, wish) {
      steps.push(["soundtrack", structuredClone(wish)]);
      act("soundtrack");
    },
    picture(_viewerId, picture) {
      steps.push(["picture", structuredClone(picture)]);
      act("picture");
    },
    report(viewerId, report, receivedAt) {
      reports.push({ viewerId, ...structuredClone(report) });
      arrivals.push(receivedAt);
      steps.push(["report", report.positionSeconds]);
      act("report");
    },
    subtitles(_viewerId, choice) {
      steps.push(["subtitles", structuredClone(choice)]);
      act("subtitles");
    }
  } });

  /** One channel of a page, with the proxy's one object for it. */
  function connect(page) {
    let isOpen = true;
    const line = { closedByProxy: 0, connection: null, end };
    const pageEnd = page.connect((text) => wire.carry(() => {
      if (!isOpen) return;
      const { event } = read(text, { source: "/viewers/", types: ["viewer.sync", "viewing.sync"] });
      if (event) stores.receive(line.connection, event);
    }));
    line.connection = {
      send: ({ type, subject, data }) => {
        const { text } = write(type, "/proxies/p1", data, { subject });
        wire.carry(() => { if (isOpen) pageEnd.take(text); });
      },
      close: () => { line.closedByProxy += 1; queueMicrotask(end); }
    };
    function end() {
      if (!isOpen) return;
      isOpen = false;
      pageEnd.end();
      stores.disconnected(line.connection);
    }
    ends.push(end);
    return line;
  }
  return {
    stores, lines, adoptions, reports, arrivals, steps, written, wire, ends, connect, quiet: () => wire.quiet(),
    /** The types of the stores that still have a connection, one for each store. */
    held: () => [...held].filter(([connections]) => connections.size > 0).map(([, type]) => type).sort(),
    adopted: () => adoptions.map(({ viewerId, seek }) => [viewerId, seek.id])
  };
}

/** What the proxy's store says on the page, but the names of the file's stores: `viewer-material` checks those. */
const saidOfTheViewer = ({ told: { material: _names, ...facts } }) => facts;

/** A page that has opened a file and seeked, on a connection, answered. */
async function answeredPage(scene, facts = { file: FILE, seek: seekTo(SEEK_A, 100) }, viewerId = undefined) {
  const page = openPage(viewerId);
  page.say(facts);
  const line = scene.connect(page);
  await scene.quiet();
  return { page, line };
}

// One change of the page is one adoption.

test("the first event of a connection is a store's: file, seek, pause and report are handed on together, and the seek is answered (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const facts = { file: FILE, seek: seekTo(SEEK_A, 100), paused: true, report: reportOf(SEEK_A, 130) };
  const { page, line } = await answeredPage(scene, facts);
  assert.deepEqual(scene.adoptions, [{ viewerId: page.viewerId, ...facts }]);
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true } });
  assert.equal(line.closedByProxy, 0);
});

test("a page that has said neither pause nor report has both handed on as unsaid (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  await answeredPage(scene);
  const [{ paused, report }] = scene.adoptions;
  assert.deepEqual([paused, report], [undefined, undefined]);
});

test("a second seek is adopted after the first and its answer takes the first's place, whatever the order of the ids (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  for (const id of [SEEK_B, SEEK_C]) {
    page.say({ seek: seekTo(id, 900) });
    await scene.quiet();
    assert.deepEqual(page.read.seekAnswer, { id, adopted: true });
  }
  assert.deepEqual(scene.adopted().map(([, id]) => id), [SEEK_A, SEEK_B, SEEK_C]);
  assert.deepEqual(scene.adoptions[1].file, FILE, "the file is the one the store has");
});

test("a seek to the same place is another seek, and the first seek's id again is one too (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  for (const id of [SEEK_B, SEEK_A]) {
    page.say({ seek: seekTo(id, 100) });
    await scene.quiet();
  }
  assert.deepEqual(scene.adopted().map(([, id]) => id), [SEEK_A, SEEK_B, SEEK_A], "an id is compared with the last one only");
});

test("a change that brings no new seek adopts nothing: a pause, a report, a file (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  for (const facts of [{ paused: true }, { report: reportOf(SEEK_A, 101) }, { seek: seekTo(SEEK_A, 100) },
    { file: { ...FILE, fileIndex: 1 } }]) {
    page.say(facts);
    await scene.quiet();
  }
  assert.equal(scene.adoptions.length, 1);
});

test("a seek without a file waits for it, and the change that brings the file adopts it (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene, { seek: seekTo(SEEK_A, 100) });
  assert.deepEqual(scene.adoptions, []);
  assert.equal(page.read.seekAnswer, undefined);
  page.say({ file: FILE });
  await scene.quiet();
  assert.deepEqual(scene.adopted(), [[page.viewerId, SEEK_A]]);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
});

// Reports.

test("a report is handed on when it names the adopted seek, and only then (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  const report = reportOf(SEEK_A, 105);
  page.say({ report });
  await scene.quiet();
  assert.deepEqual(scene.reports, [{ viewerId: page.viewerId, ...report }]);
  page.say({ paused: true });
  await scene.quiet();
  assert.equal(scene.reports.length, 1, "another fact brings no report");
  page.say({ report: reportOf(SEEK_B, 700) });
  await scene.quiet();
  assert.equal(scene.reports.length, 1, "it names a seek this proxy has not adopted");
});

test("a report of the seek before, beside a new seek, is not handed on as a report of the new one (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  const old = reportOf(SEEK_A, 105);
  page.say({ report: old });
  await scene.quiet();
  scene.reports.length = 0;
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(scene.adoptions[1], { viewerId: page.viewerId, file: FILE, seek: seekTo(SEEK_B, 900), paused: undefined, report: old });
  assert.deepEqual(scene.reports, []);
});

test("a report that names a seek not adopted yet is handed on when that seek is adopted (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  const report = reportOf(SEEK_B, 905);
  page.say({ report });
  await scene.quiet();
  assert.deepEqual(scene.reports, []);
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(scene.adoptions[1].report, report);
  assert.deepEqual(scene.reports, [{ viewerId: page.viewerId, ...report }]);
});

test("a report is handed on whole as the page wrote it, and a later one without the fields of the earlier (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  const whole = fullReport(SEEK_A), next = reportOf(SEEK_A, 8, { playing: true, waiting: false });
  for (const report of [whole, next]) {
    page.say({ report });
    await scene.quiet();
  }
  assert.deepEqual(scene.reports, [whole, next].map((report) => ({ viewerId: page.viewerId, ...report })));
});

// The order of one change, and what a change does not bring.

const PICTURE = { mode: "manual", height: 720 }, SUBTITLES = { fileIndex: 0, trackIndex: 3 };
const SOUNDTRACK = { trackIndex: 1, browserPlays: false };

test("one change is acted on in one order, whatever the page wrote first: seek, soundtrack, picture, report, subtitle, answer (AC 3.2, AC 3.6)", async (t) => {
  for (const [name, order] of [["written in that order", (facts) => facts], ["written the other way round", (facts) => Object.fromEntries(Object.entries(facts).reverse())]]) {
    const scene = await storesScene(t);
    const said = (id, at, height, trackIndex) => order({ file: FILE, seek: seekTo(id, at), soundtrack: { ...SOUNDTRACK, trackIndex }, picture: { ...PICTURE, height }, report: reportOf(id, at + 1), subtitles: { ...SUBTITLES, trackIndex } });
    const { page } = await answeredPage(scene, said(SEEK_A, 100, 720, 3));
    const stepsOf = (id, at, height, trackIndex) => [["seek", id], ["soundtrack", { ...SOUNDTRACK, trackIndex }], ["picture", { ...PICTURE, height }], ["report", at + 1], ["subtitles", { ...SUBTITLES, trackIndex }], ["answer", id]];
    assert.deepEqual(scene.steps, stepsOf(SEEK_A, 100, 720, 3), `${name}, in the first synchronization`);
    scene.steps.length = 0;
    page.say(said(SEEK_B, 900, 1080, 4));
    await scene.quiet();
    assert.deepEqual(scene.steps, stepsOf(SEEK_B, 900, 1080, 4), `${name}, after it`);
  }
});

test("a fact that a change does not bring is not acted on again, but for the picture with a report (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), picture: PICTURE, report: reportOf(SEEK_A, 101), subtitles: SUBTITLES });
  for (const [facts, steps] of [
    [{ picture: { mode: "auto", height: 1080 } }, [["picture", { mode: "auto", height: 1080 }]]],
    [{ report: reportOf(SEEK_A, 102) }, [["picture", { mode: "auto", height: 1080 }], ["report", 102]]],
    [{ subtitles: { off: true } }, [["subtitles", { off: true }]]],
    [{ paused: true }, []],
    // The report still names the seek before, and the file is the same, so the choice in it stands.
    [{ seek: seekTo(SEEK_B, 900) }, [["seek", SEEK_B], ["answer", SEEK_B]]],
    // A report of the seek before is not acted on, so the picture does not go with it.
    [{ report: reportOf(SEEK_A, 103) }, []]
  ]) {
    scene.steps.length = 0;
    page.say(facts);
    await scene.quiet();
    assert.deepEqual(scene.steps, steps, JSON.stringify(facts));
  }
});

test("a seek in another file brings the subtitle choice of the store again, as the file before it had its own (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), subtitles: SUBTITLES });
  scene.steps.length = 0;
  page.say({ file: { ...FILE, fileIndex: 1 }, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(scene.steps, [["seek", SEEK_B], ["subtitles", SUBTITLES], ["answer", SEEK_B]]);
});

test("the same file index in another source is another file (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), subtitles: SUBTITLES });
  scene.steps.length = 0;
  page.say({ file: { ...FILE, sourceKey: "torrent:def" }, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(scene.steps, [["seek", SEEK_B], ["subtitles", SUBTITLES], ["answer", SEEK_B]]);
});

test("the first seek of another store brings its subtitle choice, also in the file of the store before (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  page.begins();
  page.say({ subtitles: SUBTITLES });
  await scene.quiet();
  scene.steps.length = 0;
  page.say({ file: FILE, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(scene.steps, [["seek", SEEK_B], ["subtitles", SUBTITLES], ["answer", SEEK_B]]);
});

test("a refused seek in another file brings neither the subtitle choice nor the report of the store (AC 3.2)", async (t) => {
  const scene = await storesScene(t, { adoptSeek: (_viewerId, { seek }) => { if (seek.id === SEEK_B) throw new Error("no place"); } });
  const { page } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), subtitles: SUBTITLES, report: reportOf(SEEK_A, 101) });
  scene.steps.length = 0;
  page.say({ file: { ...FILE, fileIndex: 1 }, seek: seekTo(SEEK_B, 0) });
  page.say({ report: reportOf(SEEK_B, 1) });
  await scene.quiet();
  assert.deepEqual(scene.steps, [["seek", SEEK_B], ["answer", SEEK_B]]);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: false, reason: "failed" });
});

test("a page that begins again, and one that returns after the viewer was let go of, have every fact acted on anew (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const facts = { file: FILE, seek: seekTo(SEEK_A, 100), picture: PICTURE, report: reportOf(SEEK_A, 101), subtitles: SUBTITLES };
  const { page, line } = await answeredPage(scene, facts);
  const all = structuredClone(scene.steps);
  assert.equal(all.length, 5);
  scene.steps.length = 0;
  page.begins();
  page.say(facts);
  await scene.quiet();
  assert.deepEqual(scene.steps, all, "another store");
  scene.steps.length = 0;
  line.end();
  scene.stores.viewerHasGone(page.viewerId);
  scene.connect(page);
  await scene.quiet();
  assert.deepEqual(scene.steps, all, "the same store, after the viewer had gone");
});

for (const [fact, next] of [["soundtrack", { trackIndex: 0, browserPlays: true }], ["picture", { mode: "auto", height: 1080 }], ["report", reportOf(SEEK_A, 102)], ["subtitles", { off: true }]]) {
  test(`the effect of the fact ${fact} throws: the others run, the seek is answered as adopted, one line says it, and the fact is acted on again when it changes (AC 3.2, AC 3.6)`, async (t) => {
    let broken = fact;
    const scene = await storesScene(t, { act: (one) => { if (one === broken) throw new Error("no effect\n[viewing] seek adopted id=forged"); } });
    const { page, line } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), soundtrack: SOUNDTRACK, picture: PICTURE, report: reportOf(SEEK_A, 101), subtitles: SUBTITLES });
    assert.deepEqual(scene.steps, [["seek", SEEK_A], ["soundtrack", SOUNDTRACK], ["picture", PICTURE], ["report", 101], ["subtitles", SUBTITLES], ["answer", SEEK_A]]);
    assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
    const failed = scene.lines.filter((text) => text.includes(" failed "));
    assert.equal(failed.length, 1);
    assert.ok(failed[0].startsWith(`[viewing] fact failed fact=${fact} viewer=${page.viewerId} error=`), failed[0]);
    assert.match(failed[0], /no effect/);
    assert.equal(failed[0].includes("\n"), false, "the text of an error cannot begin a line of its own");

    broken = null;
    scene.steps.length = 0;
    page.say({ paused: true });
    await scene.quiet();
    line.end();
    scene.connect(page);
    await scene.quiet();
    assert.deepEqual(scene.steps, [], "another fact and another connection do not try it again");
    page.say({ [fact]: next });
    await scene.quiet();
    // A report states the picture again before it.
    assert.deepEqual(scene.steps, fact === "report" ? [["picture", PICTURE], ["report", 102]] : [[fact, next]]);
  });
}

// When the soundtrack is read.

test("the soundtrack is read when it changes and at a seek adopted in another file or source, not with another fact, a seek in the same file or another connection (AC 3.6)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), soundtrack: SOUNDTRACK });
  const other = { trackIndex: 0, browserPlays: true };
  // A seek the store has no report of: an id seen before would have its report, which still stands, acted on too.
  const fresh = randomUUID();
  for (const [facts, steps] of [
    [{ paused: true }, []],
    [{ report: reportOf(SEEK_A, 101) }, [["report", 101]]],
    [{ soundtrack: other }, [["soundtrack", other]]],
    [{ seek: seekTo(SEEK_B, 900) }, [["seek", SEEK_B], ["answer", SEEK_B]]],
    [{ file: { ...FILE, fileIndex: 1 }, seek: seekTo(SEEK_C, 0) }, [["seek", SEEK_C], ["soundtrack", other], ["answer", SEEK_C]]],
    [{ file: { sourceKey: "torrent:def", fileIndex: 1 }, seek: seekTo(fresh, 0) }, [["seek", fresh], ["soundtrack", other], ["answer", fresh]]]
  ]) {
    scene.steps.length = 0;
    page.say(facts);
    await scene.quiet();
    assert.deepEqual(scene.steps, steps, JSON.stringify(facts));
  }
  scene.steps.length = 0;
  line.end();
  scene.connect(page);
  await scene.quiet();
  assert.deepEqual(scene.steps, [], "another connection");
});

test("a refused seek in another file does not bring the soundtrack again (AC 3.6)", async (t) => {
  const scene = await storesScene(t, { adoptSeek: (_viewerId, { seek }) => { if (seek.id === SEEK_B) throw new Error("no place"); } });
  const { page } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), soundtrack: SOUNDTRACK });
  assert.deepEqual(scene.steps, [["seek", SEEK_A], ["soundtrack", SOUNDTRACK], ["answer", SEEK_A]]);
  scene.steps.length = 0;
  page.say({ file: { ...FILE, fileIndex: 1 }, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(scene.steps, [["seek", SEEK_B], ["answer", SEEK_B]]);
});

test("another store's soundtrack is read when it is written, and a viewer let go of has it read again when they return (AC 3.6)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), soundtrack: SOUNDTRACK });
  scene.steps.length = 0;
  page.begins();
  page.say({ soundtrack: SOUNDTRACK });
  await scene.quiet();
  assert.deepEqual(scene.steps, [["soundtrack", SOUNDTRACK]], "the same value in another store, before its first seek");
  page.say({ file: FILE, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  scene.steps.length = 0;
  line.end();
  scene.stores.viewerHasGone(page.viewerId);
  scene.connect(page);
  await scene.quiet();
  assert.deepEqual(scene.steps, [["seek", SEEK_B], ["soundtrack", SOUNDTRACK], ["answer", SEEK_B]]);
});

// When a report arrived.

test("a report of a first synchronization has no time of arrival, each later one has its own (AC 3.2)", async (t) => {
  const clock = { now: 1_800_000_000_000 };
  const scene = await storesScene(t, { now: () => clock.now });
  const { page, line } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), report: reportOf(SEEK_A, 101) });
  assert.deepEqual(scene.arrivals, [null], "it may have been written long before the connection");
  for (const at of [102, 103]) {
    clock.now += 1_000;
    page.say({ report: reportOf(SEEK_A, at) });
    await scene.quiet();
  }
  assert.deepEqual(scene.arrivals.slice(1), [clock.now - 1_000, clock.now]);

  // The connection breaks, the page reports into its store, and connects again.
  line.end();
  page.say({ report: reportOf(SEEK_A, 104) });
  clock.now += 60_000;
  scene.connect(page);
  await scene.quiet();
  assert.equal(scene.reports.at(-1).positionSeconds, 104);
  assert.equal(scene.arrivals.at(-1), null);
  clock.now += 1_000;
  page.say({ report: reportOf(SEEK_A, 105) });
  await scene.quiet();
  assert.equal(scene.arrivals.at(-1), clock.now);
  assert.equal(scene.arrivals.length, 5);
});

test("a report that waited for its seek has the time at which the report arrived, not the seek (AC 3.2)", async (t) => {
  const clock = { now: 1_800_000_000_000 };
  const scene = await storesScene(t, { now: () => clock.now });
  const { page } = await answeredPage(scene);
  const arrivedAt = clock.now;
  page.say({ report: reportOf(SEEK_B, 905) });
  await scene.quiet();
  assert.deepEqual(scene.reports, []);
  clock.now += 1_000;
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(scene.reports.map(({ positionSeconds }) => positionSeconds), [905]);
  assert.deepEqual(scene.arrivals, [arrivedAt]);
});

test("a report of a first synchronization that waited for its seek still has no time of arrival (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), report: reportOf(SEEK_B, 905) });
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(scene.arrivals, [null]);
});

// Connections.

test("of three seeks made while no connection was open, the last is adopted, once (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene);
  line.end();
  for (const [id, seconds] of [[SEEK_B, 300], [randomUUID(), 600], [SEEK_C, 900]]) page.say({ seek: seekTo(id, seconds) });
  await scene.quiet();
  assert.equal(scene.adoptions.length, 1, "nothing is heard without a connection");
  scene.connect(page);
  await scene.quiet();
  assert.deepEqual(scene.adoptions.slice(1).map(({ seek }) => seek), [seekTo(SEEK_C, 900)]);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_C, adopted: true });
});

test("a connection made again without a new seek adopts nothing, and the page still has its answer (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene);
  line.end();
  await scene.quiet();
  scene.connect(page);
  await scene.quiet();
  assert.equal(scene.adoptions.length, 1);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
});

test("a seek that reaches the proxy on two connections is adopted once, and the page goes on over the one that stays (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene);
  const second = scene.connect(page);
  await scene.quiet();
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(scene.adopted().map(([, id]) => id), [SEEK_A, SEEK_B]);
  line.end();
  page.say({ seek: seekTo(SEEK_C, 1200) });
  await scene.quiet();
  assert.deepEqual(scene.adopted().map(([, id]) => id), [SEEK_A, SEEK_B, SEEK_C]);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_C, adopted: true });
  assert.equal(second.closedByProxy, 0);
});

test("another store of the page gets a store of the proxy that names it and has no answer of the first in it (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  const first = page.store;
  page.begins();
  page.say({ file: { ...FILE, fileIndex: 2 } });
  await scene.quiet();
  assert.notEqual(page.store, first);
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: undefined });
  page.say({ seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_B, adopted: true } });
  assert.deepEqual(scene.adoptions.at(-1).file, { ...FILE, fileIndex: 2 });
});

test("another store of the page: the proxy's store of before is let go of, and one answers in its place (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  assert.deepEqual(scene.held(), ["viewer.sync", "viewing.sync"]);
  page.begins();
  page.say({ file: FILE, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_B, adopted: true } });
  assert.deepEqual(scene.held(), ["viewer.sync", "viewing.sync"]);
});

test("a viewer let go of while their channel is open leaves neither store on it (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  scene.stores.viewerHasGone(page.viewerId);
  assert.deepEqual(scene.held(), []);
});

test("the last seek of the store before, in another store, is answered in the new one, and until then no report of it is handed on (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  page.begins();
  page.say({ file: FILE, report: reportOf(SEEK_A, 500) });
  await scene.quiet();
  assert.deepEqual(scene.reports, []);
  page.say({ seek: seekTo(SEEK_A, 100) });
  await scene.quiet();
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true } });
});

test("the newer of two connections closes: another store of the page is read over the one that stays, for each viewer (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  await answeredPage(scene);
  const { page } = await answeredPage(scene);
  const second = scene.connect(page);
  await scene.quiet();
  second.end();
  page.begins();
  page.say({ file: FILE, seek: seekTo(SEEK_B, 0) });
  await scene.quiet();
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_B, adopted: true } });
});

test("a viewer who was let go of and returns with the same store and seek is adopted again, with their last report (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene);
  const report = reportOf(SEEK_A, 2700);
  page.say({ report });
  await scene.quiet();
  line.end();
  scene.stores.viewerHasGone(page.viewerId);
  await scene.quiet();
  scene.connect(page);
  await scene.quiet();
  assert.deepEqual(scene.adoptions[1], { viewerId: page.viewerId, file: FILE, seek: seekTo(SEEK_A, 100), paused: undefined, report });
  assert.equal(scene.adoptions.length, 2);
  assert.deepEqual(page.read, { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true } });
});

test("a viewer who is not here can be let go of, and nothing is left to answer them (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  scene.stores.viewerHasGone("nobody");
  scene.stores.disconnected({ send() {}, close() {} });
  await answeredPage(scene);
  assert.equal(scene.adoptions.length, 1);
});

// An adoption that throws.

test("an adoption that throws is answered as failed and said in one line, is not tried again, and the next seek is adopted (AC 3.2)", async (t) => {
  let isBroken = true;
  const scene = await storesScene(t, { adoptSeek: () => {
    if (isBroken) throw new Error("no place\n[viewing] seek adopted id=forged");
    return { adopted: true };
  } });
  const { page, line } = await answeredPage(scene);
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: false, reason: "failed" });
  const failed = scene.lines.filter((text) => text.includes("seek failed"));
  assert.equal(failed.length, 1);
  assert.ok(failed[0].startsWith(`[viewing] seek failed id=${SEEK_A} reason=failed viewer=${page.viewerId} error=`), failed[0]);
  assert.match(failed[0], /no place/);
  assert.equal(failed[0].includes("\n"), false, "the text of an error cannot begin a line of its own");

  isBroken = false;
  // The same seek arrives again: with another fact, and on another connection.
  page.say({ paused: true });
  await scene.quiet();
  line.end();
  scene.connect(page);
  await scene.quiet();
  assert.equal(scene.adoptions.length, 1);
  page.say({ report: reportOf(SEEK_A, 500) });
  await scene.quiet();
  assert.deepEqual(scene.reports, [], "a report of the refused seek places nobody");

  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
});

test("the line of a refused seek writes the viewer's name escaped (AC 3.2)", async (t) => {
  const scene = await storesScene(t, { adoptSeek: () => { throw new Error("no place"); } });
  await answeredPage(scene, undefined, "x\n[viewing] seek adopted id=forged");
  assert.equal(scene.lines.filter((text) => text.includes("seek failed")).length, 1);
  assert.equal(scene.lines.some((text) => text.includes("\n")), false);
});

test("the line of a fact that failed writes the viewer's name escaped (AC 3.2)", async (t) => {
  const scene = await storesScene(t, { act: () => { throw new Error("no effect"); } });
  await answeredPage(scene, { file: FILE, seek: seekTo(SEEK_A, 100), picture: { mode: "auto" } }, "x\n[viewing] seek adopted id=forged");
  assert.equal(scene.lines.filter((text) => text.includes("fact failed")).length, 1);
  assert.equal(scene.lines.some((text) => text.includes("\n")), false);
});

// Two viewers, and hostile ones.

test("one viewer's seek, report, choices, store and departure change nothing of another's (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const one = await answeredPage(scene);
  const other = await answeredPage(scene);
  // Two pages may make the same id.
  const before = other.page.read;
  one.page.say({ seek: seekTo(SEEK_B, 900), report: reportOf(SEEK_B, 901), picture: PICTURE, subtitles: SUBTITLES });
  await scene.quiet();
  one.page.begins();
  one.page.say({ file: FILE, seek: seekTo(SEEK_C, 5) });
  await scene.quiet();
  one.line.end();
  scene.stores.viewerHasGone(one.page.viewerId);
  await scene.quiet();
  assert.deepEqual(other.page.read, before);
  assert.deepEqual(scene.adopted().filter(([viewerId]) => viewerId === other.page.viewerId), [[other.page.viewerId, SEEK_A]]);
  assert.deepEqual(scene.reports.filter(({ viewerId }) => viewerId === other.page.viewerId), []);
  other.page.say({ seek: seekTo(SEEK_B, 30) });
  await scene.quiet();
  assert.deepEqual(other.page.read.seekAnswer, { id: SEEK_B, adopted: true }, "and the other is still served");
});

test("a viewer is the sender of the event, by the name the source holds escaped (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const name = "a b/%2F?";
  await answeredPage(scene, undefined, name);
  assert.equal(scene.adoptions[0].viewerId, name);
});

for (const bad of BAD_FACTS.filter(({ type }) => type === "viewer.sync")) {
  test(`a page that writes ${bad.what} (${bad.reason}, ${bad.fact}) loses its connection, adopts nothing more and leaves the other viewer alone (AC 3.2)`, async (t) => {
    const scene = await storesScene(t);
    const other = await answeredPage(scene);
    const clock = { offset: 0 };
    const writer = await rawWriter({ type: "viewer.sync", now: () => Date.now() + clock.offset });
    writer.store.setValues({ file: FILE, seek: seekTo(SEEK_A, 100) });
    const connection = hostileLine(scene, writer);
    await scene.quiet();
    assert.deepEqual(scene.adopted().slice(1), [["hostile", SEEK_A]], "until then it is a page like any other");

    if (bad.tamper) connection.tamper = bad.tamper;
    writer.store.transaction(() => {
      bad.spoil({ store: writer.store, clock });
      if (bad.fact !== "seek") writer.store.setValue("seek", seekTo(SEEK_B, 900));
    });
    await scene.quiet();
    assert.equal(connection.closedByProxy, 1, "the connection is closed");
    assert.equal(scene.lines.filter((line) => line.startsWith("[sync] refused type=viewer.sync")).length, 1);
    assert.equal(scene.adoptions.length, 2, "a seek of the same change is not taken");
    assert.deepEqual(scene.reports, []);
    assert.deepEqual(other.page.read.seekAnswer, { id: SEEK_A, adopted: true });
    other.page.say({ seek: seekTo(SEEK_C, 30) });
    await scene.quiet();
    assert.deepEqual(other.page.read.seekAnswer, { id: SEEK_C, adopted: true });
    assert.equal(other.line.closedByProxy, 0);
  });
}

test("a page cannot write into the proxy's store about it (AC 3.2)", async (t) => {
  const scene = await storesScene(t);
  const { page, line } = await answeredPage(scene);
  const forger = await rawWriter({ type: "viewing.sync", sync: true });
  forger.store.setValue("seekAnswer", { id: SEEK_B, adopted: true });
  const end = { send: ({ type, data }) => {
    const { event } = read(write(type, page.source, data, { subject: page.store }).text, { source: "/viewers/", types: ["viewing.sync"] });
    scene.stores.receive(line.connection, event);
  }, close() {} };
  forger.attach(end);
  scene.ends.push(() => forger.detach(end));
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
  page.say({ seek: seekTo(SEEK_C, 30) });
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_C, adopted: true });
});

// What the proxy says of itself.

const ADVICE = { sessionId: "session-1", requestedHeight: 720, requestedUrgent: true, minimumBufferSeconds: 4, servingVerdict: { verdict: "fits" } };
/** The live sessions of each viewer, as a check sets them. */
function sessionsHeld(held = []) {
  return Object.assign(() => held.slice(), { are: (...ids) => { held = ids; } });
}
const sessionLines = (scene) => scene.lines.filter((line) => line.startsWith("[viewing] sessions "));

test("a new store has the viewer's sessions from its first message on, without an advice and without a line (AC 4.1)", async (t) => {
  const scene = await storesScene(t, { sessionsOf: () => ["session-1", "session-2"] });
  const { page } = await answeredPage(scene, { file: FILE });
  assert.deepEqual(page.arrivals, [{ viewing: page.store, sessions: ["session-1", "session-2"] }]);
  assert.deepEqual(sessionLines(scene), []);
});

test("an advice is written when any of its values differs from the store's, which the call tells (AC 4.1)", async (t) => {
  const scene = await storesScene(t);
  const { page } = await answeredPage(scene);
  let advice = ADVICE;
  const { minimumBufferSeconds: _none, ...withoutCushion } = ADVICE;
  for (const next of [ADVICE, { ...ADVICE, sessionId: "session-2" }, { ...ADVICE, requestedHeight: 0 }, { ...ADVICE, requestedUrgent: false },
    { ...ADVICE, minimumBufferSeconds: 4.5 }, { ...ADVICE, servingVerdict: { verdict: "does not fit" } }, withoutCushion]) {
    advice = next;
    assert.equal(scene.stores.advise(page.viewerId, advice), true, JSON.stringify(advice));
    assert.equal(scene.stores.advise(page.viewerId, structuredClone(advice)), false, "the same again");
    await scene.quiet();
    assert.deepEqual(page.told.advice, advice);
  }
  assert.equal(scene.written.filter(([fact]) => fact === "advice").length, 7);
});

test("the sessions are written and said when they differ from the store's, and only then (AC 4.1)", async (t) => {
  const sessionsOf = sessionsHeld();
  const scene = await storesScene(t, { sessionsOf });
  const { page } = await answeredPage(scene);
  assert.deepEqual(page.told.sessions, []);
  for (const ids of [["a"], ["a"], ["a", "b"], ["a", "b"], [], []]) {
    sessionsOf.are(...ids);
    scene.stores.sessionsChanged();
    await scene.quiet();
    assert.deepEqual(page.told.sessions, ids);
  }
  assert.deepEqual(scene.written, [[], ["a"], ["a", "b"], []].map((ids) => ["sessions", ids]));
  assert.deepEqual(sessionLines(scene), ["a", "a,b", "-"].map((ids) => `[viewing] sessions viewer=${page.viewerId} ids=${ids}`));
});

test("sessions that change for two viewers at once are in both stores, also with a viewer before them who has no store yet (AC 4.1)", async (t) => {
  const held = { early: [], one: ["a"], other: ["b"] };
  const scene = await storesScene(t, { sessionsOf: (viewerId) => held[viewerId] });
  // The first event of this viewer is no word of their page's store.
  const early = { send() {}, close() {} };
  scene.stores.receive(early, { source: "/viewers/early", type: "viewing.sync", subject: randomUUID(), data: [null, 1, ""] });
  t.after(() => scene.stores.disconnected(early));
  const { page } = await answeredPage(scene, undefined, "one");
  const { page: other } = await answeredPage(scene, undefined, "other");
  Object.assign(held, { one: [], other: [] });
  scene.stores.sessionsChanged();
  await scene.quiet();
  assert.deepEqual([page.told.sessions, other.told.sessions], [[], []]);
});

test("each viewer is told of their own sessions and advice, and nothing of another's (AC 4.1)", async (t) => {
  const held = { one: ["a"], other: ["b"] };
  const scene = await storesScene(t, { sessionsOf: (viewerId) => held[viewerId] });
  const { page } = await answeredPage(scene, undefined, "one");
  const { page: other } = await answeredPage(scene, undefined, "other");
  held.one = [];
  scene.stores.sessionsChanged();
  scene.stores.advise("one", ADVICE);
  await scene.quiet();
  assert.deepEqual([page.told.sessions, other.told.sessions], [[], ["b"]]);
  assert.deepEqual([page.told.advice, other.told.advice], [ADVICE, undefined]);
  assert.deepEqual(sessionLines(scene), ["[viewing] sessions viewer=one ids=-"]);
});

test("a viewer who is not here, has no store yet or was let go of is not written to and stops nothing (AC 4.1)", async (t) => {
  const sessionsOf = sessionsHeld(["a"]);
  const scene = await storesScene(t, { sessionsOf });
  const tries = (viewerId) => {
    assert.equal(scene.stores.advise(viewerId, ADVICE), false, viewerId);
    scene.stores.sessionsChanged();
  };
  tries("nobody");
  // The first event of this viewer is no word of their page's store.
  const early = { send() {}, close() {} };
  scene.stores.receive(early, { source: "/viewers/early", type: "viewing.sync", subject: randomUUID(), data: [null, 1, ""] });
  t.after(() => scene.stores.disconnected(early));
  tries("early");
  const { page } = await answeredPage(scene);
  scene.stores.viewerHasGone(page.viewerId);
  sessionsOf.are("a", "b");
  tries(page.viewerId);
  assert.deepEqual(scene.written, [["sessions", ["a"]]], "the one store there was, when it was made");
  assert.deepEqual(sessionLines(scene), []);
});

test("an advice and sessions the contract refuses are left out in one line each: the store keeps what it has, and its page its connection (AC 4.1)", async (t) => {
  const sessionsOf = sessionsHeld(["a"]);
  const scene = await storesScene(t, { sessionsOf });
  const { page, line } = await answeredPage(scene);
  scene.stores.advise(page.viewerId, ADVICE);
  assert.equal(scene.stores.advise(page.viewerId, { ...ADVICE, minimumBufferSeconds: null }), false);
  sessionsOf.are(...Array.from({ length: 65 }, (_, index) => `session-${index}`));
  scene.stores.sessionsChanged();
  await scene.quiet();
  assert.deepEqual(scene.lines.filter((text) => text.startsWith("[sync] left out")),
    ["advice reason=schema", "sessions reason=size"].map((what) => `[sync] left out type=viewing.sync fact=${what}`));
  assert.deepEqual([page.told.advice, page.told.sessions], [ADVICE, ["a"]]);
  assert.deepEqual(sessionLines(scene), []);
  assert.equal(line.closedByProxy, 0);
  page.say({ seek: seekTo(SEEK_B, 900) });
  await scene.quiet();
  assert.deepEqual(page.read.seekAnswer, { id: SEEK_B, adopted: true });
});

test("the line of the sessions writes the viewer's name escaped (AC 4.1)", async (t) => {
  const sessionsOf = sessionsHeld();
  const scene = await storesScene(t, { sessionsOf });
  await answeredPage(scene, undefined, "x\n[viewing] sessions viewer=forged");
  sessionsOf.are("a");
  scene.stores.sessionsChanged();
  assert.deepEqual(sessionLines(scene), ["[viewing] sessions viewer=x\\n[viewing] sessions viewer=forged ids=a"]);
});

test("advice and sessions that change while the page is away are in its replica after it connects again, in one change (AC 4.1)", async (t) => {
  const sessionsOf = sessionsHeld(["a", "b"]);
  const scene = await storesScene(t, { sessionsOf });
  const { page, line } = await answeredPage(scene);
  const second = scene.connect(page);
  scene.stores.advise(page.viewerId, ADVICE);
  await scene.quiet();
  assert.deepEqual([page.told.advice, page.told.sessions], [ADVICE, ["a", "b"]]);
  for (const one of [line, second]) one.end();
  const next = { ...ADVICE, requestedHeight: 0, requestedUrgent: false };
  scene.stores.advise(page.viewerId, next);
  sessionsOf.are("b");
  scene.stores.sessionsChanged();
  await scene.quiet();
  assert.deepEqual([page.told.advice, page.told.sessions], [ADVICE, ["a", "b"]], "nothing is heard without a connection");
  const heard = page.arrivals.length;
  scene.connect(page);
  await scene.quiet();
  assert.deepEqual(page.arrivals.slice(heard), [{ advice: next, sessions: ["b"] }]);
  assert.deepEqual(saidOfTheViewer(page), { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true }, advice: next, sessions: ["b"] });
});

test("one of two connections closes: advice and sessions go on over the other (AC 4.1)", async (t) => {
  const sessionsOf = sessionsHeld();
  const scene = await storesScene(t, { sessionsOf });
  const { page } = await answeredPage(scene);
  const second = scene.connect(page);
  await scene.quiet();
  second.end();
  sessionsOf.are("a");
  scene.stores.sessionsChanged();
  scene.stores.advise(page.viewerId, ADVICE);
  await scene.quiet();
  assert.deepEqual([page.told.advice, page.told.sessions], [ADVICE, ["a"]]);
});

test("a restarted proxy whose clock is 10 minutes behind: the page has its advice and sessions, and nothing of the process before (AC 4.1)", async (t) => {
  const before = await storesScene(t, { sessionsOf: () => ["old-1", "old-2"] });
  const { page, line } = await answeredPage(before);
  before.stores.advise(page.viewerId, ADVICE);
  await before.quiet();
  assert.deepEqual([page.told.advice, page.told.sessions], [ADVICE, ["old-1", "old-2"]]);
  line.end();

  const after = await storesScene(t, { now: () => Date.now() - 600_000, sessionsOf: () => ["new"] });
  after.connect(page);
  await after.quiet();
  assert.deepEqual(saidOfTheViewer(page), { viewing: page.store, seekAnswer: { id: SEEK_A, adopted: true }, sessions: ["new"] }, "no advice until a report is judged");
  const next = { sessionId: "new", requestedHeight: 0, requestedUrgent: false };
  after.stores.advise(page.viewerId, next);
  await after.quiet();
  assert.deepEqual(page.told.advice, next);
});

test("another store of the page: the sessions are in the proxy's new one, the advice of the file before is not, and the same advice is written again (AC 4.1)", async (t) => {
  const scene = await storesScene(t, { sessionsOf: () => ["a"] });
  const { page } = await answeredPage(scene);
  assert.equal(scene.stores.advise(page.viewerId, ADVICE), true);
  page.begins();
  page.say({ file: { ...FILE, fileIndex: 1 } });
  await scene.quiet();
  assert.deepEqual({ ...page.told }, { viewing: page.store, sessions: ["a"] });
  assert.equal(scene.stores.advise(page.viewerId, ADVICE), true);
  await scene.quiet();
  assert.deepEqual(page.told.advice, ADVICE);
});

/**
 * A connection of a page made of the library alone, which checks nothing it writes.
 *
 * @param {object} scene
 * @param {object} writer - A `rawWriter`.
 */
function hostileLine({ stores, wire, ends }, writer) {
  let isOpen = true;
  const line = {
    closedByProxy: 0,
    /** Changes what crosses from now on. @type {(data: any[]) => any[]} */
    tamper: (data) => data
  };
  const end = {
    send: ({ type, subject, data }) => wire.carry(() => {
      const text = write(type, "/viewers/hostile", line.tamper(JSON.parse(JSON.stringify(data))), { subject }).text;
      const { event } = read(text, { source: "/viewers/", types: ["viewer.sync"] });
      if (isOpen && event) stores.receive(connection, event);
    }),
    close() {}
  };
  const cut = () => {
    if (!isOpen) return;
    isOpen = false;
    writer.detach(end);
    stores.disconnected(connection);
  };
  const connection = {
    send: ({ type, data }) => wire.carry(() => {
      if (isOpen && type === "viewer.sync") writer.receive(end, { data: JSON.parse(JSON.stringify(data)) });
    }),
    close() {
      line.closedByProxy += 1;
      queueMicrotask(cut);
    }
  };
  ends.push(cut);
  writer.attach(end);
  return line;
}
