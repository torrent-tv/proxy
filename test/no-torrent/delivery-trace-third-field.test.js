import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { reconstructDeliveryCut, validateActualTrace } from "../../contract/envelope.js";

const inventoryRows = ("B1 B2 B3 B4.alloc B5 B6.v B6.a.p B6.a.i B7.v B7.a B8.v B8.a B9 B10.v B10.a B11 B12.v " +
  "B12.a C2 R6 P13.v P13.a P12.v P12.a AudioList AudioChange Quality SessionRetry PlaylistRetry Demand HTTP FileRead " +
  "Rewrite Drain HlsCancel MediaList MasterList AudioClock").split(" ").sort();
const browserDigest = "4147f758d583f98f7d4498db227fe65e974d7851eb48822152d3d682cb25dc75";
const proxyDigest = "7e69faf4c938f72656a604f061e7525985b2249cdc70e8ddf54ffcfebf48a87a";

function readTape(owner, digest) {
  const data = gunzipSync(readFileSync(new URL(`./fixtures/delivery-third-field-${owner}.ndjson.gz`, import.meta.url)));
  assert.equal(createHash("sha256").update(data).digest("hex"), digest);
  return data.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line));
}

const browser = readTape("browser", browserDigest);
const remote = readTape("proxy", proxyDigest);
const records = [...browser, ...remote];
const cutAt = sequence => browser[sequence - 1];
const exact = (cut, tape = records) => reconstructDeliveryCut(tape, { ...cut.scope, cut: cut.cut });
const trueGaps = result => result.gaps.filter(gap => gap.kind === "gap");
const ref = record => ({ owner: record.incarnation, sequence: record.sequence });

test("the literal third field accounts for every actual cut and retains its genuine historical loss",
  { timeout: 25000 }, () => {
    const owners = new Map();
    for (const row of records) {
      assert.equal(validateActualTrace(row), null, `${row.producer} sequence ${row.sequence}`);
      const owner = owners.get(row.incarnation) ?? { producer: row.producer, through: 0 };
      assert.equal(row.producer, owner.producer);
      assert.equal(row.sequence, ++owner.through);
      if (row.sequence === 1) assert.deepEqual([row.event, row.phase], ["stream", "begin"]);
      owners.set(row.incarnation, owner);
    }
    assert.equal(records.length, 19871);
    assert.deepEqual([...owners.values()], [{ producer: "browser", through: 3119 },
      { producer: "proxy", through: 10204 }, { producer: "worker", through: 6548 }]);
    const loss = remote.find(row => row.producer === "proxy" && row.sequence === 8401);
    assert.equal(loss?.event, "loss");
    assert.equal(loss.reason, "late-attach");
    const expectedLoss = { kind: "gap", reason: "capture-gap", owner: loss.incarnation, evidence: [ref(loss)] };
    const cuts = browser.filter(row => row.event === "delivery-cut");
    assert.equal(cuts.length, 115);
    assert.equal(new Set(cuts.map(cut => JSON.stringify([cut.scope, cut.cut]))).size, 115);
    const counts = new Map();
    const unexpected = [];
    for (const cut of cuts) {
      const result = exact(cut);
      assert.deepEqual(result.cut, cut, `literal cut at browser sequence ${cut.sequence}`);
      assert.deepEqual(Object.keys(result.rows).sort(), inventoryRows);
      const { action } = cut.scope;
      const seek = action === "frame-2";
      assert.ok(seek || action === "frame-1");
      const actual = trueGaps(result);
      for (const gap of actual) {
        if (!seek || gap.reason !== "capture-gap" || gap.owner !== loss.incarnation ||
            gap.evidence.length !== 1 || gap.evidence[0].owner !== loss.incarnation ||
            gap.evidence[0].sequence !== loss.sequence) {
          unexpected.push([cut.sequence, gap.row ?? null, gap.reason, gap.evidence[0]?.sequence]);
        } else assert.deepEqual(gap, expectedLoss, "do not relabel the genuine historical loss");
      }
      assert.equal(actual.filter(gap => gap.reason === "capture-gap").length, seek ? 1 : 0, cut.cut);
      const count = counts.get(action) ?? { covered: 0, incomplete: 0 };
      count[result.coverage ? "covered" : "incomplete"]++;
      counts.set(action, count);
    }
    const summary = Object.fromEntries([...new Set(unexpected.map(([, row, reason]) => `${row}/${reason}`))]
      .map(reference => [reference, unexpected.filter(([, row, reason]) => `${row}/${reason}` === reference).length]));
    assert.deepEqual(summary, {}, `unexplained gaps in the historical replay (first: ${JSON.stringify(unexpected[0])})`);
    assert.deepEqual([...counts], [["frame-1", { covered: 55, incomplete: 0 }], ["frame-2", { covered: 0, incomplete: 60 }]]);
  });

function replaceBrowser(sequence, patch, tape = records) {
  const old = cutAt(sequence);
  const { version, producer, incarnation, at, scope } = old;
  const replacement = patch ? { ...old, ...patch } : {
    version, producer, incarnation, sequence, at, scope, event: "delivery-edge", row: "B11", op: `unrelated-${sequence}`,
    kind: "metadata", phase: "end", player: "unrelated-metadata-player", readyState: 1, outcome: "success"
  };
  assert.equal(validateActualTrace(replacement), null, `mutated browser sequence ${sequence}`);
  assert.deepEqual(ref(replacement), ref(old), "a copied observation keeps its original owner and sequence");
  return tape.map(row => row === old ? replacement : row);
}

function isAudioGap(gap, audio) {
  return gap.row === "AudioList" || gap.item === audio.item && ["B7.a", "B8.a", "B9", "B12.a"].includes(gap.row);
}

test("a picture ACK witnesses active current sound without borrowing its later ACK or range",
  { timeout: 15000 }, () => {
    const pictureCut = cutAt(2475);
    const audioCut = cutAt(2489);
    const audioAck = cutAt(2487);
    const audioRange = cutAt(2488);
    assert.equal(pictureCut.kind, "buffer-observed");
    assert.equal(audioCut.kind, "buffer-observed");
    assert.notEqual(pictureCut.selection, audioCut.selection, "picture and audio have distinct selected identities");
    const snapshot = (result, cut, type) => result.items.find(item => item.item === cut.item)?.buffers.find(buffer =>
      buffer.trackType === type && buffer.required && buffer.player === cut.player && buffer.selection === cut.selection);
    const picture = exact(pictureCut);
    const after = exact(audioCut);
    assert.deepEqual(snapshot(picture, pictureCut, "video")?.ranges, cutAt(2473).ranges);
    const pending = picture.items.find(item => item.item === audioCut.item);
    assert.deepEqual([pending?.required, pending?.transfer.state, pending?.transfer.remainingBytes, pending?.page.state],
      [true, "completed", 0, "active"]);
    const before = snapshot(picture, audioCut, "audio");
    assert.deepEqual([before?.state, before?.reason, before?.snapshot, before?.ranges], ["active", "buffer-pending", null, null]);
    for (const sequence of [2469, 2470, 2471]) {
      assert.ok(before.evidence.some(evidence => evidence.owner === audioCut.incarnation && evidence.sequence === sequence));
    }
    assert.ok(!before.evidence.some(evidence => evidence.sequence > pictureCut.sequence));
    const complete = snapshot(after, audioCut, "audio");
    assert.equal(complete?.state, "completed");
    assert.deepEqual(complete.ranges, audioRange.ranges);
    for (const witness of [audioAck, audioRange]) {
      assert.ok(complete.evidence.some(evidence => evidence.owner === witness.incarnation && evidence.sequence === witness.sequence));
    }

    for (const [sequence, patch, label] of [
      [2474, { audioState: "unknown", trackCount: undefined, reason: "audio-unknown", outcome: undefined }, "unknown inventory"],
      [2302, null, "no accepted loader body"],
      [2307, null, "no matching parser result"],
      [2310, null, "no matching queue"],
      [2470, null, "no matching release"],
      [2471, null, "no matching dispatch"],
      [2471, { player: "foreign-player" }, "wrong player dispatch"],
      [2471, { item: "foreign-audio-item" }, "wrong dispatch item"],
      [2471, { selection: "obsolete-selection" }, "wrong selected sound"],
      [2469, { buffer: "retired-physical-buffer" }, "wrong physical membership"],
      [2469, { track: "other-track" }, "wrong logical track membership"]
    ]) {
      const broken = exact(pictureCut, replaceBrowser(sequence, patch));
      assert.deepEqual(snapshot(broken, pictureCut, "video")?.ranges, cutAt(2473).ranges, label);
      assert.ok(trueGaps(broken).some(gap => isAudioGap(gap, audioCut)), label);
    }
    for (const [patch, label] of [
      [null, "no audio range after ACK"],
      [{ selection: "obsolete-selection" }, "wrong audio range selection"],
      [{ ranges: [], slice: 0, slices: 2 }, "incomplete range snapshot"]
    ]) {
      const broken = exact(audioCut, replaceBrowser(audioRange.sequence, patch));
      assert.notEqual(snapshot(broken, audioCut, "audio")?.state, "completed", label);
      assert.ok(trueGaps(broken).some(gap => isAudioGap(gap, audioCut)), label);
    }

    // Move the picture question to the independently observed later time,
    // where a real audio ACK cannot excuse a range outside the seek target.
    const laterPicture = { ...audioCut, op: pictureCut.op, item: pictureCut.item, selection: pictureCut.selection };
    assert.equal(validateActualTrace(laterPicture), null);
    const afterWrongRange = replaceBrowser(audioRange.sequence, { ranges: [[10000, 10001]] })
      .map(row => row === audioCut ? laterPicture : row);
    assert.ok(trueGaps(exact(laterPicture, afterWrongRange)).some(gap => isAudioGap(gap, audioCut)),
      "an observed complete audio ACK outside the current picture target is not enough");

    const audioGaps = trueGaps(picture).filter(gap => isAudioGap(gap, audioCut));
    assert.deepEqual(audioGaps.map(gap => [gap.row, gap.reason]), [],
      "exact selected audio in flight is not unobserved; only the genuine historical capture gap may remain");
  });

test("each request-21 receipt establishes only its own dispatch in the literal proxy tape",
  { timeout: 5000 }, () => {
    const previous = cutAt(1206);
    assert.equal(previous.kind, "body-accepted", "the earlier accepted unrelated item is a valid cut anchor");
    const results = [];
    for (const [receiveSequence, sendSequence] of [[1213, 3842], [1216, 3846], [1219, 3850]]) {
      const receive = cutAt(receiveSequence);
      const send = remote.find(row => row.producer === "proxy" && row.sequence === sendSequence);
      assert.deepEqual([receive.request, receive.kind, receive.sizeBytes, send?.request, send?.phase, send?.sizeBytes],
        ["request-21", "response-receive", 65574, "request-21", "dispatch", 65574]);
      // Same real earlier milestone, asked immediately after this receipt.
      // The full historical tape remains unchanged in the all-cuts replay.
      const query = { ...previous, cut: `request-21-after-${receiveSequence}`, sequence: receiveSequence + 1, at: receive.at };
      assert.equal(validateActualTrace(query), null);
      const result = exact(query, [...browser.slice(0, receiveSequence), query, ...remote]);
      const prefix = result.physical.prefixes.find(candidate => candidate.owner === send.incarnation);
      const omitted = trueGaps(result).filter(gap => gap.row === "Drain" && gap.request === receive.request)
        .map(gap => gap.evidence[0].sequence);
      results.push({ receive: receiveSequence, through: prefix?.through, omitted, witness: prefix?.evidence });
    }
    assert.deepEqual(results.map(({ receive, through, omitted }) => [receive, through, omitted]),
      [[1213, 3842, []], [1216, 3846, []], [1219, 3850, []]],
      "the successive partial cut boundaries are the actual dispatches, never later bytes or done");
    for (const { receive, through, witness } of results) {
      assert.ok(witness.some(value => value.owner === cutAt(receive).incarnation && value.sequence === receive));
      assert.ok(witness.some(value => value.owner !== cutAt(receive).incarnation && value.sequence === through));
    }
  });

test("pending sound cannot discharge the picture obligation without its own current native membership and continuity",
  { timeout: 6000 }, () => {
    const picture = cutAt(2475);
    const audio = cutAt(2489);
    const creation = cutAt(1270);
    const attachment = cutAt(2469);
    const dispatch = cutAt(2471);
    const pictureAck = cutAt(2472);
    assert.deepEqual([creation.kind, attachment.kind, attachment.predecessor?.sequence, dispatch.kind],
      ["buffer-created", "buffer-attached", creation.sequence, "append-media"]);
    assert.equal(creation.selection, audio.selection);
    assert.equal(attachment.selection, audio.selection);
    assert.equal(dispatch.cc, pictureAck.cc);
    const audioBuffer = result => result.items.find(item => item.item === audio.item)?.buffers
      .find(buffer => buffer.player === audio.player && buffer.selection === audio.selection && buffer.trackType === "audio");
    const audioGap = result => trueGaps(result).filter(gap => isAudioGap(gap, audio));
    const clean = exact(picture);
    const unrelatedTimeline = records.map(row => {
      if (row.producer !== "browser" || row.item !== audio.item || row.cc !== dispatch.cc) return row;
      const shifted = { ...row, cc: dispatch.cc + 1 };
      assert.equal(validateActualTrace(shifted), null);
      return shifted;
    });
    for (const [label, tape] of [
      ["old selection owns the physical creation", replaceBrowser(creation.sequence, { selection: "retired-audio-selection" })],
      ["old selection owns the physical attachment", replaceBrowser(attachment.sequence, { selection: "retired-audio-selection" })],
      ["current dispatch cites a foreign queue rather than its actual release", replaceBrowser(dispatch.sequence,
        { predecessor: { ...dispatch.predecessor, op: cutAt(2310).op, phase: "queue", sequence: 2310 } })],
      ["the current audio fragment is wholly in another continuity epoch", unrelatedTimeline]
    ]) {
      const broken = exact(picture, tape);
      const video = broken.items.find(item => item.item === picture.item)?.buffers
        .find(buffer => buffer.player === picture.player && buffer.selection === picture.selection && buffer.trackType === "video");
      assert.deepEqual(video?.ranges, cutAt(2473).ranges, `${label}: the same picture proof remains intact`);
      assert.ok(audioGap(broken).length > 0, label);
      assert.notEqual(audioBuffer(broken)?.state, "completed", label);
    }
    assert.deepEqual(audioGap(clean), [], "the unmodified selected sound is already known and in flight");
    assert.deepEqual([audioBuffer(clean)?.state, audioBuffer(clean)?.ranges], ["active", null],
      "current in-flight membership cannot import the later native append result");
    const noAck = exact(audio, replaceBrowser(2487, null));
    assert.notEqual(audioBuffer(noAck)?.state, "completed", "a range snapshot cannot replace its own missing ACK");
    assert.equal(noAck.coverage, false);
  });

test("coherently stale native sound creation and attachment cannot attest a current append",
  { timeout: 5000 }, () => {
    const picture = cutAt(2475);
    const audio = cutAt(2489);
    const creation = cutAt(1270);
    const attachment = cutAt(2469);
    const stale = { selection: "retired-audio-selection" };
    assert.deepEqual(attachment.predecessor, { ...ref(creation), op: creation.op, phase: creation.phase });
    assert.deepEqual([creation.kind, attachment.kind, creation.selection, attachment.selection, cutAt(2471).selection],
      ["buffer-created", "buffer-attached", audio.selection, audio.selection, audio.selection]);
    const copy = replaceBrowser(attachment.sequence, stale, replaceBrowser(creation.sequence, stale));
    assert.equal(copy.length, records.length);
    for (const sequence of [2307, 2310, 2470, 2471, 2472, 2473, 2474, 2475]) {
      assert.equal(copy[sequence - 1], cutAt(sequence), "the current parse, append and picture proof are unchanged");
    }
    const result = exact(picture, copy);
    const selected = result.items.find(item => item.item === picture.item)?.buffers
      .find(buffer => buffer.player === picture.player && buffer.selection === picture.selection && buffer.trackType === "video");
    assert.deepEqual(selected?.ranges, cutAt(2473).ranges);
    assert.ok(trueGaps(result).some(gap => isAudioGap(gap, audio)), "both stale witnesses still leave a scoped audio gap");
  });
