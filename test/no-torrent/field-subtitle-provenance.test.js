import assert from "node:assert/strict";
import { test } from "node:test";
import * as replica from "../../contract/replica.js";
import { createActualTrace, reconstructActualTrace, validateActualTrace } from "../../contract/actual-trace.js";
import { createTrackCues } from "../../services/media/TrackCues.js";
import { filmWithSubtitles } from "./support/subtitle-prerequisite.js";
import { materialScene } from "./support/material-scene.js";

const MATERIAL = "25106343-40b6-4c54-9a7a-fbef5b313535";
const OWNER = "75106343-40b6-4c54-9a7a-fbef5b313535";
const OTHER = "85106343-40b6-4c54-9a7a-fbef5b313535";
const STAMP = "A0123456789_BCDE";
const NEXT = "A0123456789_BCDF";
const FILE = { sourceKey: "fixture-source", fileIndex: 0 };
const TRACK = 2;
const cue = (n, over = {}) => ({ start: n, end: n + 0.5, text: `line ${n}`, ...over });
const lines = (...ids) => new Map(ids.map(n => [n, cue(n)]));
const nativeStamp = (store, row) => store.getMergeableContent()[0][0].cues[0][row][0].cue[1];
const writeChange = (scene, cues, over = {}) => scene.materials.cues(FILE, TRACK,
  { cues, clusters: 1, detectedLanguage: null, from: "walk", ...over });

function publication(over = {}) {
  return { version: 2, producer: "proxy", incarnation: OWNER, sequence: 2, at: 2,
    event: "subtitle-publication", material: MATERIAL, track: TRACK, cueRevision: 1,
    cueCount: 1, records: [[1, STAMP]], ...over };
}
function installation(over = {}) {
  return { version: 2, producer: "browser", incarnation: "page-a", sequence: 3, at: 3,
    event: "subtitle-observation", phase: "installed", page: "page-a", action: "frame-a",
    revision: 1, seekId: null, track: TRACK, selection: "local-choice", cueCount: 1,
    changedCues: 1, unlinkedCues: 0, records: [[MATERIAL, 1, STAMP]], ...over };
}
function stream(producer, owner, entries) {
  return [{ event: "stream", phase: "begin" }, ...entries, { event: "stream", phase: "end", highWater: entries.length + 2 }]
    .map((row, i) => ({ ...row, version: 2, producer, incarnation: owner, sequence: i + 1, at: i + 1 }));
}
const browser = install => stream("browser", "page-a", [
  { event: "action", phase: "begin", page: "page-a", action: "frame-a", originAt: 1, revision: 1 }, install,
  { event: "action", phase: "end", page: "page-a", action: "frame-a", originAt: 1, revision: 1, outcome: "success" }
]);
const proxy = (entries, owner = OWNER) => stream("proxy", owner, entries);

async function traced(t, options = {}) {
  const records = [];
  let tick = 0;
  const wire = createActualTrace({ producer: "proxy", incarnation: OWNER, now: () => ++tick, emit: row => records.push(row) });
  const scene = await materialScene(t, { openingTraceFor: key => key === FILE.sourceKey ? { stream: wire, now: () => tick } : null, ...options });
  const page = scene.page(FILE);
  page.connect();
  return { ...scene, page, wire, records, publications: () => records.filter(row => row.event === "subtitle-publication") };
}

test("cue cell stamps are read from the exact synchronized native records, including tombstones", { timeout: 5000 }, async t => {
  const scene = await traced(t);
  writeChange(scene, lines(1, 2));
  await scene.quiet();
  const writer = scene.storeOf(FILE, TRACK);
  const reader = scene.page.material.track(TRACK);
  const expected = new Map([[1, nativeStamp(writer, 1)], [2, nativeStamp(writer, 2)]]);
  assert.deepEqual([...expected.values()], [nativeStamp(reader, 1), nativeStamp(reader, 2)]);
  assert.equal(typeof replica.cueRecordStamps, "function", "AC-2: extract exact native stamps rather than cue text or counts");
  assert.deepEqual(replica.cueRecordStamps(writer), expected);
  assert.deepEqual(replica.cueRecordStamps(reader), expected);
  const changed = lines(1);
  changed.set(1, cue(1, { end: 1.8 }));
  writeChange(scene, changed);
  await scene.quiet();
  assert.deepEqual(reader.getCell("cues", "2", "cue"), { withdrawn: true });
  for (const id of [1, 2]) {
    assert.notEqual(nativeStamp(writer, id), expected.get(id));
    assert.equal(replica.cueRecordStamps(reader).get(id), nativeStamp(writer, id));
  }
  assert.deepEqual(replica.cueRecordStamps({ getMergeableContent: () => [[], []] }), new Map());
});

test("accepted cue publication records only changed native rows, never metadata-only or unchanged rows", { timeout: 5000 }, async t => {
  const scene = await traced(t);
  const initial = writeChange(scene, lines(1, 2, 3));
  await scene.quiet();
  const material = scene.materials.namesOf(FILE).tracks[TRACK];
  const store = scene.storeOf(FILE, TRACK);
  assert.deepEqual(initial, { phase: "published", cues: 3, cueRevision: 1, material });
  assert.deepEqual(scene.publications().map(row => [row.material, row.track, row.cueRevision, row.cueCount, row.records]),
    [[material, TRACK, 1, 3, [1, 2, 3].map(n => [n, nativeStamp(store, n)])]]);
  assert.equal(validateActualTrace(scene.publications()[0]), null);
  assert.deepEqual(writeChange(scene, lines(1, 2, 3), { clusters: 2 }), { phase: "unchanged" });
  assert.equal(scene.publications().length, 1);
  const oldStamp = nativeStamp(store, 2);
  const changed = lines(1, 2, 4);
  changed.set(1, cue(1, { end: 1.8 }));
  assert.deepEqual(writeChange(scene, changed, { from: "packets" }), { phase: "published", cues: 3, cueRevision: 2, material });
  await scene.quiet();
  const last = scene.publications().at(-1);
  assert.deepEqual(last.records.toSorted((a, b) => a[0] - b[0]), [1, 3, 4].map(n => [n, nativeStamp(store, n)]));
  assert.deepEqual([last.incarnation, last.cueRevision, last.cueCount], [OWNER, 2, 3]);
  assert.equal(nativeStamp(store, 2), oldStamp);
  const page = scene.page.material.track(TRACK);
  assert.deepEqual(page.getCell("cues", "3", "cue"), { withdrawn: true });
  for (const [id, stamp] of last.records) assert.equal(nativeStamp(page, id), stamp);
});

test("publication count is accepted mutations, not refused cue rows, and captured locators are bounded", { timeout: 5000 }, async t => {
  const scene = await traced(t, { maxRecords: 40 });
  const next = lines(...Array.from({ length: 41 }, (_, i) => i + 1));
  writeChange(scene, next);
  const result = scene.publications()[0];
  assert.ok(result, "AC-2: actual accepted publication exists");
  const store = scene.storeOf(FILE, TRACK);
  assert.equal(result.cueCount, 40);
  assert.equal(result.records.length, 32);
  assert.equal(result.truncated, true);
  assert.equal(new Set(result.records.map(([row]) => row)).size, 32);
  for (const [row, stamp] of result.records) assert.equal(nativeStamp(store, row), stamp);
  assert.equal(store.hasRow("cues", "41"), false);
  assert.equal(validateActualTrace(result), null);
});

test("publication and installed proof have strict bounded shape and do not expose cue material", () => {
  assert.equal(validateActualTrace(publication()), null, "AC-2: native owner publication is valid");
  for (const over of [{ material: "other" }, { producer: "browser" }, { cueRevision: 0 }, { cueCount: 0 },
    { records: [[1, STAMP], [1, STAMP]], cueCount: 2 }, { records: [[1, STAMP], [1, NEXT]], cueCount: 2 },
    { records: [["1", STAMP]] }, { records: [[-1, STAMP]] }, { records: [[1, "raw text"]] },
    { records: [], truncated: undefined }, { truncated: true }, { cueCount: 2 },
    { records: Array.from({ length: 33 }, (_, n) => [n, STAMP]), cueCount: 33 }, { source: "fixture" }]) {
    assert.ok(validateActualTrace(publication(over))?.reason, JSON.stringify(over));
  }
  assert.equal(validateActualTrace(publication({ records: [], truncated: true, cueCount: 2 })), null);
  assert.equal(validateActualTrace(installation()), null);
  for (const over of [{ changedCues: undefined }, { unlinkedCues: undefined }, { records: undefined }, { changedCues: 0 },
    { unlinkedCues: 1 }, { truncated: true }, { records: [[MATERIAL, 1, STAMP], [MATERIAL, 1, STAMP]], changedCues: 2 },
    { records: [["different", 1, STAMP]] }, { records: [[MATERIAL, 1, "cueText"]] }, { cueText: "private" },
    { records: Array.from({ length: 17 }, (_, n) => [MATERIAL, n, STAMP]), changedCues: 17 }]) {
    assert.ok(validateActualTrace(installation(over))?.reason, JSON.stringify(over));
  }
  assert.equal(validateActualTrace(installation({ changedCues: 2, unlinkedCues: 1, truncated: true })), null);
  const { changedCues, records, unlinkedCues, ...local } = installation();
  assert.equal(validateActualTrace(local), null, "untagged installed records still valid but unlinked");
});

test("replay resolves only the unique exact material row and version, independent of local selection", () => {
  const install = installation();
  const exact = proxy([publication(), publication({ cueRevision: 2, records: [[1, NEXT]] })]);
  const result = reconstructActualTrace([...exact, ...browser(install)]);
  assert.equal(result.complete, true, `AC-2: unique exact join resolves: ${result.reasons.join(", ")}`);
  const wrongTrack = proxy([publication({ track: TRACK + 1 })]);
  const wrongMaterial = proxy([publication({ material: OTHER })]);
  const wrongStamp = proxy([publication({ records: [[1, NEXT]] })]);
  for (const rows of [wrongTrack, wrongMaterial, wrongStamp, [...exact, ...proxy([publication()], OTHER)]]) {
    assert.ok(reconstructActualTrace([...rows, ...browser(install)]).reasons.includes("unresolved-subtitle-publication"));
  }
  const partial = installation({ changedCues: 2, unlinkedCues: 1, truncated: true });
  assert.ok(reconstructActualTrace([...exact, ...browser(partial)]).reasons.includes("unresolved-subtitle-publication"));
  const { changedCues, records, unlinkedCues, ...local } = install;
  assert.ok(reconstructActualTrace([...exact, ...browser(local)]).reasons.includes("unresolved-subtitle-publication"));
});

test("trace off and another source keep the material wire and count-only result unchanged", { timeout: 5000 }, async t => {
  const scene = await traced(t, { openingTraceFor: () => null });
  assert.deepEqual(writeChange(scene, lines(1, 2)), { phase: "published", cues: 2, cueRevision: 1 });
  await scene.quiet();
  assert.deepEqual(scene.publications(), []);
  assert.deepEqual(scene.page.material.track(TRACK).getCell("cues", "1", "cue"), cue(1));
});

test("a packet publication may name the native store, without inventing it on other phases", () => {
  const record = { version: 2, producer: "proxy", incarnation: OWNER, sequence: 2, at: 2,
    event: "subtitle-observation", phase: "published", page: "page-a", action: "frame-a", revision: 1,
    consumer: "consumer-a", seekId: null, request: "request-a", track: TRACK, selection: "read-a", cues: 1, cueRevision: 1 };
  assert.equal(validateActualTrace(record), null);
  assert.equal(validateActualTrace({ ...record, material: MATERIAL }), null, "AC-2: scoped packet observation can link the genuine store");
  assert.ok(validateActualTrace({ ...record, material: "not-native" })?.reason);
  assert.ok(validateActualTrace({ ...record, material: MATERIAL, phase: "unchanged" })?.reason);
});


test("real packet read names exactly the accepted material publication, not a local count-only fallback", { timeout: 5000 }, async t => {
  const scene = await traced(t);
  const trackCues = createTrackCues({ onChanged: (...args) => scene.materials.cues(...args),
    logger: { info() {}, warn() {}, error() {}, success() {} } });
  const film = filmWithSubtitles({ sourceKey: FILE.sourceKey, tracks: { 2: [[31, 93_000_000, 93_000_099], [33, 93_000_100, 93_000_199]] },
    trackCues, advance() {} });
  await film.readCues(TRACK, { from: 30, to: 38, msPerPacket: 125, observation: {
    openingTrace: { stream: scene.wire, now: () => 0 },
    openingContext: { page: "page-a", action: "frame-a", revision: 1, consumer: "consumer-a", generation: 1, request: "request-a" }, seekId: null
  } });
  const observation = scene.records.find(row => row.event === "subtitle-observation" && row.phase === "published");
  assert.ok(observation, "accepted packet read produces its scoped observation");
  const material = scene.materials.namesOf(FILE).tracks[TRACK];
  assert.equal(observation.material, material, "AC-2: scoped observation names the native accepted store");
  const [native] = scene.publications();
  assert.deepEqual([native.material, native.cueRevision, native.cueCount], [observation.material, observation.cueRevision, observation.cues]);
  assert.equal(native.request, undefined, "shared publication is not attributed to the caller's request");
});
