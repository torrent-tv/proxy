import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/envelope.js";
import { isUsableTorrentHandle } from "../../services/torrent/worker/handle-state.js";
import { createSourceAddJobs } from "../../services/torrent/worker/source-add-jobs.js";
import { createWholeSources } from "../../services/torrent/worker/whole-sources.js";

const hash = "0123456789abcdef0123456789abcdef01234567";
const sourceKey = `torrent:${hash}`;
const incarnation = "late-source-owner";
const scope = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1 });
const request = "original-add-request";
const link = "original-add-link";
const context = Object.freeze({ ...scope, request });

const description = Object.freeze({ infoHash: hash, name: "fixture", pieceLength: 16, files: [
  { index: 0, name: "fixture.mkv", path: "fixture.mkv", length: 45 },
  { index: 1, name: "fixture.srt", path: "fixture.srt", length: 3 }
] });

async function observeLateSource(secondFileHeld, trusted = true) {
  const records = [];
  const checked = [];
  const acquisition = Promise.withResolvers();
  let tick = 100;
  let adds = 0;
  const owner = createSourceAddJobs({ incarnation, now: () => tick, emit: event => records.push(event), acquire(key) {
    assert.equal(key, sourceKey);
    adds++;
    return acquisition.promise;
  } });
  const retained = createWholeSources({ find(infoHash, index) {
    checked.push([infoHash, index]);
    if (infoHash !== hash || (index === 1 && !secondFileHeld)) return null;
    return description.files[index] ?? null;
  } });

  assert.equal(retained.describe(sourceKey), null);
  assert.equal(typeof owner.ipc, "function", "the source owner can observe the accepted ADD_SOURCE command");
  const witness = owner.ipc({ openingContext: context, openingLink: link });
  assert.ok(witness, "the owner accepts an exact command association");
  const pending = owner.add(sourceKey, [context], {}, witness);
  assert.equal(adds, 1);
  assert.deepEqual(checked, []);
  const before = records.slice();

  tick = 140;
  acquisition.resolve({ destroyed: true, files: [] });
  assert.equal(isUsableTorrentHandle(await pending), false);

  retained.remember(sourceKey, description);
  const described = retained.describe(sourceKey);
  assert.deepEqual(checked, [[hash, 0], [hash, 1]]);
  owner.held(described, trusted ? witness : null, "whole-source");
  assert.equal(owner.reply(witness), link);
  assert.equal(adds, 1);
  return { before, described, records };
}

function assertExactIpc(records) {
  const witnesses = records.filter(event => event.event === "opening-witness" && event.row === "W1");
  assert.deepEqual(witnesses.map(event => event.phase), ["ipc-accept", "ipc-reply"],
    "the source owner records one accepted ADD_SOURCE round trip");
  for (const event of witnesses) {
    assert.equal(validateActualTrace(event), null);
    assert.deepEqual([event.producer, event.incarnation, event.link, event.scope, event.request],
      ["worker", incarnation, link, scope, request]);
  }
  const [accepted, reply] = witnesses;
  assert.ok(accepted.op && accepted.resource, "the accepted bracket identifies its original operation and source lifetime");
  assert.deepEqual([reply.op, reply.resource], [accepted.op, accepted.resource]);
  assert.ok(accepted.sequence < reply.sequence);
  return witnesses;
}

const wholeSourceHits = records => records.filter(event =>
  event.event === "opening-cache" && event.row === "W1" && event.kind === "whole-source" && event.cache === "hit");

test("late verified whole-source retention proves the result on the accepted W1 command", { timeout: 5000 }, async () => {
  const { before, described, records } = await observeLateSource(true);
  assert.equal(described, description);
  assert.deepEqual(wholeSourceHits(before), []);
  const hits = wholeSourceHits(records);
  assert.equal(hits.length, 1, "late reuse of both verified files must emit one fresh W1 cache hit");
  const [hit] = hits;
  assert.equal(validateActualTrace(hit), null);
  assert.deepEqual([hit.producer, hit.incarnation, hit.proof, hit.at], ["worker", incarnation, "all-files-held", 140]);
  const [accepted, reply] = assertExactIpc(records);
  const physical = records.filter(event => event.event === "opening-op" && event.row === "W1" &&
    ["dispatch", "start"].includes(event.phase));
  assert.equal(new Set(physical.map(event => event.op)).size, 1, "late reuse is not a second physical source add");
  assert.ok(physical.every(event => event.resource === hit.resource));
  assert.equal(hit.resource, accepted.resource);
  const retains = records.filter(event => event.event === "opening-link" && event.row === "W1" &&
    event.incarnation === incarnation && event.phase === "retain" && event.op === hit.op && event.resource === hit.resource);
  assert.equal(retains.length, 1, "the current accepted request owns the held proof");
  assert.equal(validateActualTrace(retains[0]), null);
  assert.deepEqual([retains[0].scope, retains[0].request], [scope, request]);
  assert.ok(accepted.sequence < hit.sequence && hit.sequence < reply.sequence && retains[0].sequence < reply.sequence);
});

test("late whole-source retention does not claim W1 proof with one missing file", { timeout: 5000 }, async () => {
  const { described, records } = await observeLateSource(false);
  assert.equal(described, null);
  assert.deepEqual(wholeSourceHits(records), []);
  assert.ok(!records.some(event => event.event === "opening-link" && event.row === "W1" && event.phase === "retain"));
  assertExactIpc(records);
});

test("late verified whole-source retention cannot certify an unaccepted W1 association", { timeout: 5000 }, async () => {
  const { described, records } = await observeLateSource(true, false);
  assert.equal(described, description);
  assert.deepEqual(wholeSourceHits(records), []);
  assert.ok(!records.some(event => event.event === "opening-link" && event.row === "W1" && event.phase === "retain"));
  assertExactIpc(records);
});

test("forgetting an accepted add forbids late W1 retention on its original bracket", { timeout: 5000 }, async () => {
  const records = [];
  const old = Promise.withResolvers();
  const fresh = Promise.withResolvers();
  const steps = [old, fresh];
  let tick = 100;
  let adds = 0;
  let checks = 0;
  const retained = createWholeSources({ find(infoHash, index) {
    assert.equal(infoHash, hash);
    checks++;
    return description.files[index] ?? null;
  } });
  retained.remember(sourceKey, description);
  const owner = createSourceAddJobs({ incarnation, now: () => tick, emit: event => records.push(event), acquire(key) {
    assert.equal(key, sourceKey);
    return steps[adds++].promise;
  } });
  const replacement = Object.freeze({ ...context, page: "different-page", consumer: "different-viewer", generation: 2 });
  const oldWitness = owner.ipc?.({ openingContext: context, openingLink: link });
  const original = owner.add(sourceKey, [context], {}, oldWitness);
  tick = 110;
  owner.forget(sourceKey);
  tick = 120;
  const newWitness = owner.ipc?.({ openingContext: replacement, openingLink: "new-command" });
  const next = owner.add(sourceKey, [replacement], {}, newWitness);
  tick = 130;
  old.resolve({ destroyed: true, files: [] });
  assert.equal(isUsableTorrentHandle(await original), false);
  const oldFallback = retained.describe(sourceKey);
  assert.equal(oldFallback, description, "the disk lookup itself still succeeds");
  owner.held?.(oldFallback, oldWitness, "whole-source");
  owner.reply?.(oldWitness);
  const afterOld = records.slice();
  tick = 140;
  fresh.resolve({ destroyed: true, files: [] });
  assert.equal(isUsableTorrentHandle(await next), false);
  const freshFallback = retained.describe(sourceKey);
  assert.equal(freshFallback, description);
  owner.held?.(freshFallback, newWitness, "whole-source");
  owner.reply?.(newWitness);
  assert.deepEqual([adds, checks], [2, 4], "both replies retain their original acquisitions and disk lookups");

  assertExactIpc(records.filter(row => row.link === link));
  assert.deepEqual(wholeSourceHits(afterOld), [], "an explicitly forgotten command cannot retain late proof");
  const attached = records.filter(row => row.event === "opening-link" && row.row === "W1" && row.phase === "attach");
  const oldEdge = attached.find(row => row.scope.page === scope.page);
  const freshEdge = attached.find(row => row.scope.page === replacement.page);
  assert.ok(oldEdge && freshEdge);
  assert.notEqual(oldEdge.resource, freshEdge.resource);
  assert.equal(oldEdge.request, freshEdge.request, "literal request text is not the lifetime identity");
  assert.ok(afterOld.some(row => row.event === "opening-link" && row.phase === "detach" && row.edge === oldEdge.edge));
  assert.ok(!afterOld.some(row => row.event === "opening-link" && ["retain", "satisfy"].includes(row.phase) && row.resource === oldEdge.resource));
  const hits = wholeSourceHits(records);
  assert.deepEqual(hits.map(row => [row.resource, row.at]), [[freshEdge.resource, 140]], "the still-eligible command can retain fresh proof");
});

test("a second whole-source fallback rechecks a file evicted after earlier W1 proof", { timeout: 5000 }, async () => {
  const records = [];
  const diskReads = [];
  let tick = 100;
  let evicted = false;
  let adds = 0;
  const retained = createWholeSources({ find(infoHash, index) {
    diskReads.push([infoHash, index]);
    return evicted && index === 1 ? null : description.files[index] ?? null;
  } });
  retained.remember(sourceKey, description);
  const owner = createSourceAddJobs({ incarnation, now: () => tick, emit: event => records.push(event), acquire() {
    adds++;
    return { destroyed: true, files: [] };
  } });
  const firstWitness = owner.ipc?.({ openingContext: context, openingLink: link });
  const unusable = await owner.add(sourceKey, [context], {}, firstWitness);
  assert.equal(isUsableTorrentHandle(unusable), false);
  const firstDescription = retained.describe(sourceKey);
  assert.equal(firstDescription, description);
  owner.held?.(firstDescription, firstWitness, "whole-source");
  owner.reply?.(firstWitness);
  const beforeEviction = records.slice();
  evicted = true;
  tick = 130;
  const second = { ...context, request: "ask-after-eviction" };
  const secondWitness = owner.ipc?.({ openingContext: second, openingLink: "second-command" });
  assert.equal(isUsableTorrentHandle(await owner.add(sourceKey, [second], {}, secondWitness)), false);
  const secondDescription = retained.describe(sourceKey);
  assert.equal(secondDescription, null, "previously held proof is not a permanent cache of disk presence");
  owner.held?.(secondDescription, secondWitness, "whole-source");
  owner.reply?.(secondWitness);
  assert.deepEqual(diskReads, [[hash, 0], [hash, 1], [hash, 0], [hash, 1]]);
  assert.equal(adds, 1, "the attached observer does not request another acquisition");
  assert.equal(wholeSourceHits(beforeEviction).length, 1, "the first lookup proves both files really were held");
  assert.deepEqual(wholeSourceHits(records), wholeSourceHits(beforeEviction),
    "the later lookup cannot emit fresh hits from the evicted file");
  assert.ok(!records.slice(beforeEviction.length).some(row => row.event === "opening-link" && row.phase === "retain" && row.request === second.request));
});
