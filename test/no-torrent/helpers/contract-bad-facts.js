/**
 * @file What a faulty or hostile writer can put into a store, one case for each
 * reason a reader refuses a fact (torrent-tv/meta#574, AC 2.3).
 *
 * `spoil(writer)` puts the bad fact into a raw writer's store; `tamper` changes
 * the library's message on its way. `first` tells whether the case is tried in
 * the first synchronization as well as after it. `carried(line)` shows that the
 * bad fact did cross, so that a refusal is for that and nothing else. `fact` is
 * what the refusal names.
 */

import { randomUUID } from "node:crypto";

import { DAY_MS } from "./contract-stores.js";
import { answerOf, byId, MISPLACED, offerOf, questionOf } from "./offers.js";
import { fullReport, reportOf } from "./viewer-reports.js";
import { SEEK_A } from "./viewer-seeks.js";

const cue = (text = "line") => ({ start: 1, end: 2, text });
/** A chapter as a record of a file's store has it; what is `undefined` is left out. */
const sectionOf = (over = {}) => JSON.parse(JSON.stringify({ id: "1", order: 0, startSeconds: 0, type: "chapter", title: "Part", ...over }));

/** Each chapter that is none, with the reason (AC 4.1). */
export const BAD_SECTIONS = [
  { what: "without a title", section: sectionOf({ title: undefined }) },
  { what: "without an id", section: sectionOf({ id: undefined }) },
  { what: "without its place", section: sectionOf({ order: undefined }) },
  { what: "that starts before the film", section: sectionOf({ startSeconds: -1 }) },
  { what: "that ends before the film", section: sectionOf({ endSeconds: -1 }) },
  { what: "whose end is null", section: sectionOf({ endSeconds: null }) },
  { what: "of a type outside the list", section: sectionOf({ type: "intro" }) },
  { what: "with a further field", section: sectionOf({ titles: [] }) },
  { what: "both there and taken back", section: sectionOf({ withdrawn: true }) },
  { what: "whose title has 8193 bytes in 4097 characters", section: sectionOf({ title: `${"é".repeat(4096)}a` }), reason: "size" },
  { what: "whose title has 8193 characters", section: sectionOf({ title: "a".repeat(8193) }), reason: "size" }
].map((bad) => ({ reason: "schema", ...bad }));

/** Each state of a reading that is none, with the reason (AC 4.1). */
export const BAD_STATES = [
  { what: "a state outside the list", state: { state: "done", complete: true } },
  { what: "a state that does not say whether it is complete", state: { state: "absent" } },
  { what: "a state with a revision", state: { state: "available", complete: true, revision: 1 } },
  { what: "a state with an empty reason", state: { state: "error", complete: true, reason: "" } },
  { what: "a state with a reason of 257 characters", state: { state: "error", complete: true, reason: "k".repeat(257) }, reason: "size" }
].map((bad) => ({ reason: "schema", ...bad }));

/** A message with every stamp of the library replaced by a text that is none. */
const withoutStamps = (data) => (data[1] === 0 || data[1] === 3
  ? JSON.parse(JSON.stringify(data).replace(/"[-\w]{16}"/g, '"no stamp"'))
  : data);
/** A message whose content is no content; the hashes and the changes only, which start a pull or are one. */
const withoutBody = (data) => (data[1] === 2 || data[1] === 3 ? [data[0], data[1], "x"] : data);
/** Each foreign table of a message loses its rows. */
const emptyTable = (name) => (data) => {
  const strip = (value) => {
    if (value === null || typeof value !== "object") return;
    if (Array.isArray(value[name])) value[name][0] = {};
    for (const inner of Object.values(value)) strip(inner);
  };
  strip(data);
  return data;
};

/** Record 2 of a message loses its cells. */
const withoutCells = (data) => {
  const strip = (value) => {
    if (value === null || typeof value !== "object") return;
    if (!Array.isArray(value) && Array.isArray(value["2"])) value["2"][0] = {};
    for (const inner of Object.values(value)) strip(inner);
  };
  strip(data);
  return data;
};

const crossed = (pattern) => (line) => line.toReader.some(({ data }) => pattern.test(JSON.stringify(data)));

/** The message of the library's error, without the error's name, measured with tinybase 10.1.0. */
const MALFORMED = "tinybase:14";
const TOO_FAR_AHEAD = "tinybase:18";

/** A valid fact that a case starts from, by type. */
export const GOOD = {
  "viewer.sync": (store) => store.setValue("file", { sourceKey: "torrent:abc", fileIndex: 0 }),
  "viewing.sync": (store) => store.setValue("viewing", randomUUID()),
  "material.sync": (store) => store.setCell("cues", "1", "cue", cue()),
  "server.sync": (store) => store.setValue("leaving", false),
  "proxy.sync": (store) => store.setValue("endpoint", { externalIp: null, externalPort: 9090, protocol: "TCP" }),
  "connecting.sync": (store) => store.setValue("offer", {}),
  "signalling.sync": (store) => store.setValue("proxyConnected", true)
};

const advice = (over = {}) => ({ sessionId: "session-1", requestedHeight: 720, requestedUrgent: true, ...over });
const sessionIds = (count) => Array.from({ length: count }, (_, index) => `session-${index}`);
/** What is said of a track in a form the contract does not have, each with why. */
export const BAD_TRACKS = [
  { what: "a track without the clusters read", track: { cut: false }, reason: "schema" },
  { what: "a track that does not say whether it is cut", track: { clusters: 1 }, reason: "schema" },
  { what: "a track with fewer clusters than none", track: { clusters: -1, cut: false }, reason: "schema" },
  { what: "a track with the language of the plan", track: { clusters: 1, cut: false, language: "en" }, reason: "schema" },
  { what: "a track whose detected language is null", track: { clusters: 1, cut: false, detectedLanguage: null }, reason: "schema" },
  { what: "a track whose detected language is its code alone", track: { clusters: 1, cut: false, detectedLanguage: "fr" }, reason: "schema" },
  { what: "a track whose detected language has no name", track: { clusters: 1, cut: false, detectedLanguage: { code: "fr" } }, reason: "schema" },
  { what: "a track whose detected language has an empty code", track: { clusters: 1, cut: false, detectedLanguage: { code: "", name: "French" } }, reason: "schema" },
  { what: "a track whose detected language has a field too many", track: { clusters: 1, cut: false, detectedLanguage: { code: "fr", name: "French", sure: true } }, reason: "schema" },
  { what: "a track whose detected language has a name of 257 characters", track: { clusters: 1, cut: false, detectedLanguage: { code: "fr", name: "k".repeat(257) } }, reason: "size" }
];

/**
 * @type {Array<{ what: string, type: string, reason: string, fact: string | RegExp,
 * spoil: (writer: { store: any, clock: { offset: number } }) => void, tamper?: (data: any[]) => any[],
 *   carried: (line: object) => boolean }>}
 */
export const BAD_FACTS = [
  { what: "a foreign fact", type: "viewer.sync", reason: "foreign", fact: "seekAnswer",
    spoil: ({ store }) => store.setValue("seekAnswer", { id: randomUUID(), adopted: true }), carried: crossed(/seekAnswer/) },
  { what: "a foreign fact named as a property every object has", type: "viewer.sync", reason: "foreign", fact: "constructor",
    spoil: ({ store }) => store.setValue("constructor", 1), carried: crossed(/constructor/) },
  { what: "a foreign fact", type: "viewing.sync", reason: "foreign", fact: "seek",
    spoil: ({ store }) => store.setValue("seek", { id: randomUUID(), positionSeconds: 1 }), carried: crossed(/"seek"/) },
  { what: "a foreign table without a row", type: "viewer.sync", reason: "foreign", fact: "extras",
    spoil: ({ store }) => store.setCell("extras", "1", "x", 1), tamper: emptyTable("extras"), carried: crossed(/"extras":\[\{\}/) },
  { what: "a foreign table with a row", type: "viewing.sync", reason: "foreign", fact: "cues",
    spoil: ({ store }) => store.setCell("cues", "1", "cue", cue()), carried: crossed(/"cues"/) },
  { what: "a value of a wrong type", type: "viewer.sync", reason: "schema", fact: "paused",
    spoil: ({ store }) => store.setValue("paused", "yes"), carried: crossed(/"yes"/) },
  { what: "a value with a field too many", type: "viewer.sync", reason: "schema", fact: "seek",
    spoil: ({ store }) => store.setValue("seek", { id: randomUUID(), positionSeconds: 1, by: "x" }), carried: crossed(/positionSeconds/) },
  { what: "a text longer than its bound", type: "viewer.sync", reason: "size", fact: "file",
    spoil: ({ store }) => store.setValue("file", { sourceKey: "k".repeat(257), fileIndex: 0 }), carried: crossed(/k{257}/) },
  ...[
    { what: "a report with a generation", fact: "report", value: reportOf(SEEK_A, 1, { generation: 7 }) },
    { what: "a report with the number of its capture", fact: "report", value: reportOf(SEEK_A, 1, { captureRevision: 7 }) },
    { what: "a report whose phase is no truth value", fact: "report", value: reportOf(SEEK_A, 1, { playing: "yes" }) },
    { what: "a report without a phase", fact: "report", value: { seekId: SEEK_A, positionSeconds: 1 } },
    { what: "a picture chosen in no way there is", fact: "picture", value: { mode: "max", height: 720 } },
    { what: "a picture of no height", fact: "picture", value: { mode: "auto", height: 0 } },
    { what: "a subtitle both off and chosen", fact: "subtitles", value: { off: true, fileIndex: 0, trackIndex: 1 } },
    { what: "a subtitle of a file before the first", fact: "subtitles", value: { fileIndex: -1, trackIndex: 0 } }
  ].map(({ what, fact, value }) => ({ what, type: "viewer.sync", reason: "schema", fact,
    spoil: ({ store }) => store.setValue(fact, value), carried: crossed(new RegExp(`"${fact}":`)) })),
  ...[
    { what: "a soundtrack with a field too many", value: { trackIndex: 1, browserPlays: true, language: "eng" } },
    { what: "a soundtrack that does not say what the browser plays", value: { trackIndex: 1 } },
    { what: "a soundtrack that names no track", value: { browserPlays: true } },
    { what: "a soundtrack of a track before the first", value: { trackIndex: -1, browserPlays: true } },
    { what: "a soundtrack of a fraction of a track", value: { trackIndex: 1.5, browserPlays: true } },
    { what: "a soundtrack whose answer is no truth value", value: { trackIndex: 1, browserPlays: "yes" } }
  ].map(({ what, value }) => ({ what, type: "viewer.sync", reason: "schema", fact: "soundtrack",
    spoil: ({ store }) => store.setValue("soundtrack", value), carried: crossed(/"soundtrack":/) })),
  ...[
    { what: "a report with 129 samples", value: () => ({ ...fullReport(SEEK_A), appendService: fullReport(SEEK_A, { samples: 129 }).appendService }) },
    { what: "a report with 257 ranges", value: () => fullReport(SEEK_A, { ranges: 257 }) },
    { what: "a report with 65 requests", value: () => fullReport(SEEK_A, { requests: 65 }) }
  ].map(({ what, value }) => ({ what, type: "viewer.sync", reason: "size", fact: "report",
    spoil: ({ store }) => store.setValue("report", value()), carried: crossed(/"report":/) })),
  ...[
    { what: "an advice that names no session", fact: "advice", value: { requestedHeight: 720, requestedUrgent: true } },
    { what: "an advice that asks for a height below 0", fact: "advice", value: advice({ requestedHeight: -1 }) },
    { what: "an advice whose buffer is null", fact: "advice", value: advice({ minimumBufferSeconds: null }) },
    { what: "an advice with a verdict there is none of", fact: "advice", value: advice({ servingVerdict: { verdict: "perhaps" } }) },
    { what: "an advice with a field too many", fact: "advice", value: advice({ reason: "machine-bound" }) },
    { what: "65 sessions", fact: "sessions", reason: "size", value: sessionIds(65) },
    { what: "a session without a name", fact: "sessions", value: ["session-1", ""] }
  ].map(({ what, fact, value, reason = "schema" }) => ({ what, type: "viewing.sync", reason, fact,
    spoil: ({ store }) => store.setValue(fact, value), carried: crossed(new RegExp(`"${fact}":`)) })),
  { what: "a deletion", type: "viewer.sync", reason: "deleted", fact: "paused",
    spoil: ({ store }) => store.setValue("paused", true).delValue("paused"), carried: crossed(/"paused":\[null/) },
  { what: "a malformed change, its stamps no stamps", type: "viewer.sync", reason: "library", fact: MALFORMED,
    spoil: ({ store }) => store.setValue("paused", true), tamper: withoutStamps, carried: crossed(/no stamp/) },
  { what: "a malformed change, its content no content", type: "viewer.sync", reason: "library", fact: MALFORMED,
    spoil: ({ store }) => store.setValue("paused", true), tamper: withoutBody, carried: crossed(/"x"\]$/) },
  { what: "a change stamped 91 days ahead", type: "viewer.sync", reason: "library", fact: TOO_FAR_AHEAD,
    spoil: ({ store, clock }) => { clock.offset = 91 * DAY_MS; store.setValue("paused", true); }, carried: crossed(/"paused":\[true/) },
  { what: "a foreign fact", type: "material.sync", reason: "foreign", fact: "seek",
    spoil: ({ store }) => store.setValue("seek", 1), carried: crossed(/"seek"/) },
  { what: "a foreign table without a row", type: "material.sync", reason: "foreign", fact: "extras",
    spoil: ({ store }) => store.setCell("extras", "1", "x", 1), tamper: emptyTable("extras"), carried: crossed(/"extras":\[\{\}/) },
  { what: "a foreign fact named as a table with a slash, its value a row", type: "material.sync", reason: "foreign", fact: "cues/",
    spoil: ({ store }) => store.setValue("cues/", { cue: cue() }), carried: crossed(/"cues\/":/) },
  ...["x", "1.5", "9007199254740992", "", " 1", "0x1"].map((key) => ({
    what: `the record key "${key}"`, type: "material.sync", reason: "schema", fact: "cues",
    spoil: ({ store }) => store.setCell("cues", key, "cue", cue()), carried: crossed(new RegExp(`"${key.replace(".", "\\.")}":`))
  })),
  { what: "a record of a wrong type", type: "material.sync", reason: "schema", fact: "cues/2",
    spoil: ({ store }) => store.setCell("cues", "2", "cue", { start: "1", end: 2, text: "" }), carried: crossed(/"2":\[/) },
  { what: "a cell the table does not have", type: "material.sync", reason: "foreign", fact: "cues/2",
    spoil: ({ store }) => store.setRow("cues", "2", { cue: cue(), extra: 1 }), carried: crossed(/"extra"/) },
  { what: "a cue text of 8193 bytes in 4097 characters", type: "material.sync", reason: "size", fact: "cues/2",
    spoil: ({ store }) => store.setCell("cues", "2", "cue", cue(`${"é".repeat(4096)}a`)), carried: crossed(/é{4096}a/) },
  { what: "a deletion of a record", type: "material.sync", reason: "deleted", fact: "cues/2",
    spoil: ({ store }) => store.setCell("cues", "2", "cue", cue()).delRow("cues", "2"), carried: crossed(/"cue":\[null/) },
  { what: "a record without a cell", type: "material.sync", reason: "deleted", fact: "cues/2",
    spoil: ({ store }) => store.setCell("cues", "2", "cue", cue()), tamper: withoutCells, carried: crossed(/"2":\[\{\}/) },
  { what: "record 10001", type: "material.sync", reason: "size", fact: /^cues\/\d+$/,
    spoil: ({ store }) => store.transaction(() => {
      for (let key = 1; key <= 10_001; key += 1) store.setCell("cues", String(key), "cue", cue());
    }), carried: crossed(/"10001":/) },
  ...BAD_SECTIONS.map(({ what, section, reason }) => ({ what: `a chapter ${what}`, type: "material.sync", reason, fact: "chapters/2",
    spoil: ({ store }) => store.setCell("chapters", "2", "chapter", section), carried: crossed(/"chapters"/) })),
  ...BAD_STATES.map(({ what, state, reason }) => ({ what, type: "material.sync", reason, fact: "state",
    spoil: ({ store }) => store.setValue("state", state), carried: crossed(/"state":/) })),
  ...BAD_TRACKS.map(({ what, track, reason }) => ({ what, type: "material.sync", reason, fact: "track",
    spoil: ({ store }) => store.setValue("track", track), carried: crossed(/"track":/) })),
  { what: "a malformed change, its stamps no stamps", type: "material.sync", reason: "library", fact: MALFORMED,
    spoil: ({ store }) => store.setCell("cues", "2", "cue", cue()), tamper: withoutStamps, carried: crossed(/no stamp/) },
  { what: "a change stamped 91 days ahead", type: "material.sync", reason: "library", fact: TOO_FAR_AHEAD,
    spoil: ({ store, clock }) => { clock.offset = 91 * DAY_MS; store.setCell("cues", "2", "cue", cue()); }, carried: crossed(/"2":\[/) },
  ...[
    { what: "a leaving that is a text", type: "server.sync", fact: "leaving", value: "yes" },
    { what: "a state with another metric", type: "proxy.sync", fact: "state", value: { metrics: { uptime: 1 }, holds: [] } },
    { what: "a state whose film has no infoHash", type: "proxy.sync", fact: "state", value: { metrics: {}, holds: [{ progress: 1, bytes: 1 }] } },
    { what: "a state without holds", type: "proxy.sync", fact: "state", value: { metrics: {} } },
    { what: "an endpoint with the port 0", type: "proxy.sync", fact: "endpoint", value: { externalIp: null, externalPort: 0, protocol: "TCP" } },
    { what: "an endpoint with the protocol tcp", type: "proxy.sync", fact: "endpoint", value: { externalIp: null, externalPort: 1, protocol: "tcp" } }
  ].map(({ what, type, fact, value }) => ({ what, type, reason: "schema", fact,
    spoil: ({ store }) => store.setValue(fact, value), carried: crossed(new RegExp(`"${fact}":`)) })),
  ...[
    { what: "an offer that is a text", type: "connecting.sync", fact: "offer", value: "offer" },
    { what: "an answer of the type offer", type: "signalling.sync", fact: "answer",
      value: { offerId: randomUUID(), description: { type: "offer", sdp: "s" }, candidates: [] } },
    { what: "a proxyConnected that is a text", type: "signalling.sync", fact: "proxyConnected", value: "yes" },
    { what: "33 offers", type: "server.sync", fact: "offers", reason: "size", value: byId(Array.from({ length: 33 }, () => offerOf())) },
    { what: "33 answers", type: "proxy.sync", fact: "answers", reason: "size",
      value: Object.fromEntries(Array.from({ length: 33 }, () => randomUUID()).map((id) => [id, answerOf(id)])) },
    { what: "a question with audioTracks", type: "server.sync", fact: "questions", value: { [randomUUID()]: questionOf({ audioTracks: [] }) } },
    { what: "33 verdicts", type: "proxy.sync", fact: "verdicts", reason: "size",
      value: Object.fromEntries(Array.from({ length: 33 }, () => [randomUUID(), null])) },
    ...MISPLACED.map((bad) => ({ ...bad, what: `${bad.fact} with ${bad.what}` }))
  ].map(({ what, type, fact, value, reason = "schema" }) => ({ what, type, reason, fact,
    spoil: ({ store }) => store.setValue(fact, value), carried: crossed(new RegExp(`"${fact}":`)) }))
];
