/**
 * @file The order in which the waiting reads of one file are made, and how the time to put them in order grows with
 * their number (torrent-tv/meta#582). A stub container that needs no bytes stands in for a file; no torrent.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { logger } from "../../utils/logger.js";
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";
import { settle } from "./helpers/wait.js";

/** One read as its asker holds it: what it asks, how urgent it is now, and what withdraws it. */
function readOf(id, priority, { fileIndex = 0, statement = "source-navigation", aborted = false } = {}) {
  const controller = new AbortController();
  if (aborted) controller.abort();
  return { id, priority, fileIndex, statement, controller, stale: false, forgotten: false };
}

/**
 * Two files whose reads need no bytes and last until the test ends them: `made` is the order in which the reads were
 * started, `open` those not yet ended, `answers` what each asker was told.
 */
function heldFiles() {
  const orchestrator = new ContainerOrchestrator();
  const made = [];
  const open = [];
  const answers = {};
  const hold = id => new Promise((resolve, reject) => open.push({ id, end: () => resolve(true), fail: reject }));
  const container = {
    supportsOriginalSourceRanges: ({ id }) => hold(id),
    readChapters: async ({ read }) => {
      await hold(read.id);
      return { complete: true };
    }
  };
  const put = () => {
    for (const fileIndex of [0, 1]) orchestrator.cache.set(`s:${fileIndex}`, container);
  };
  put();
  return {
    made, open, answers,
    async ask(read, { onReadStart } = {}) {
      orchestrator.inspect({ sourceKey: "s", fileIndex: read.fileIndex, requestId: read.id, signal: read.controller.signal,
        readPriority: read.priority, isCurrent: () => !read.stale, packetInterval: { id: read.id },
        readRange: Object.assign(async () => null, { id: read.id }),
        onReadStart: () => {
          onReadStart?.();
          made.push(read.id);
        } }, read.statement)
        .then(result => { answers[read.id] = result.reason ?? result.kind; }, error => { answers[read.id] = error.message; });
      await settle();
    },
    async withdraw(read) {
      read.controller.abort();
      await settle();
    },
    async end(index = 0) {
      open.splice(index, 1)[0].end();
      await settle();
    },
    async fail(error) {
      open.shift().fail(error);
      await settle();
    },
    async forget(fileIndex) {
      orchestrator.forget("s", fileIndex);
      put();
      await settle();
    }
  };
}

const ranked = (rank, serves = 0, from = 0, to = 0) => ({ rank, serves, from, to });

test("one read of a file is made at a time, beside those of another file and of its chapters", async () => {
  const files = heldFiles();
  await files.ask(readOf("first", ranked(1)));
  await files.ask(readOf("second", ranked(3)));
  await files.ask(readOf("other", ranked(1), { fileIndex: 1 }));
  await files.ask(readOf("chapters", ranked(1), { statement: "chapters" }));
  await files.ask(readOf("more chapters", ranked(1), { statement: "chapters" }));
  assert.deepEqual(files.made, ["first", "other", "chapters"]);
  await files.end();
  assert.deepEqual(files.made, ["first", "other", "chapters", "second"]);
});

test("a read of a higher rank that joins while others wait is made next", async () => {
  const files = heldFiles();
  await files.ask(readOf("running", ranked(1)));
  await files.ask(readOf("b", ranked(2)));
  await files.ask(readOf("c", ranked(2)));
  await files.end();
  await files.ask(readOf("urgent", ranked(3)));
  await files.end();
  await files.end();
  assert.deepEqual(files.made, ["running", "b", "urgent", "c"]);
});

test("a withdrawn read is answered as obsolete and never made, before and after the order of the others is set", async () => {
  const files = heldFiles();
  const reads = ["running", "a", "b", "c", "d"].map((id, index) => readOf(id, ranked(1, index)));
  for (const read of reads) await files.ask(read);
  await files.withdraw(reads[1]);
  assert.deepEqual(files.answers, { a: "request-obsolete" });
  await files.end();
  await files.withdraw(reads[3]);
  await files.end();
  await files.end();
  assert.deepEqual(files.made, ["running", "b", "d"]);
  assert.deepEqual(files.answers, { a: "request-obsolete", running: "result", c: "request-obsolete", b: "result", d: "result" });
});

test("a read asked for with an aborted signal is answered as obsolete and never made", async () => {
  const files = heldFiles();
  await files.ask(readOf("idle file", ranked(3), { aborted: true }));
  await files.ask(readOf("running", ranked(1)));
  await files.ask(readOf("busy file", ranked(3), { aborted: true }));
  await files.ask(readOf("next", ranked(1)));
  await files.end();
  await files.end();
  assert.deepEqual(files.made, ["running", "next"]);
  assert.deepEqual(files.answers,
    { "idle file": "request-obsolete", "busy file": "request-obsolete", running: "result", next: "result" });
});

test("a read no longer current when its turn comes is passed over", async () => {
  const files = heldFiles();
  const passed = readOf("passed", ranked(3));
  await files.ask(readOf("running", ranked(1)));
  await files.ask(passed);
  await files.ask(readOf("next", ranked(2)));
  passed.stale = true;
  await files.end();
  assert.deepEqual(files.made, ["running", "next"]);
  assert.equal(files.answers.passed, "request-obsolete");
});

test("a failing read, or one whose start is refused, does not stop the reads that wait", async t => {
  t.mock.method(logger, "warn", () => {});
  const files = heldFiles();
  await files.ask(readOf("fails", ranked(3)));
  await files.ask(readOf("refused", ranked(2)), { onReadStart: () => { throw new Error("start refused"); } });
  await files.ask(readOf("next", ranked(1)));
  await files.fail(new Error("broken table"));
  assert.deepEqual(files.made, ["fails", "next"]);
  assert.deepEqual(files.answers, { fails: "media-read-failed", refused: "start refused" });
});

test("forgetting a file answers its waiting reads as obsolete, and a later read does not wait for the old one", async () => {
  const files = heldFiles();
  await files.ask(readOf("running", ranked(1)));
  await files.ask(readOf("waiting", ranked(1)));
  await files.ask(readOf("chapters", ranked(1), { statement: "chapters" }));
  await files.ask(readOf("waiting chapters", ranked(1), { statement: "chapters" }));
  await files.forget(0);
  await files.ask(readOf("later", ranked(1)));
  assert.deepEqual(files.made, ["running", "chapters", "later"]);
  await files.end();
  await files.end();
  await files.end();
  assert.deepEqual(files.answers, { waiting: "request-obsolete", "waiting chapters": "request-obsolete",
    running: "request-obsolete", chapters: "request-obsolete", later: "result" });
});

test("a priority changed after a read was taken is not seen until another read joins", async () => {
  const files = heldFiles();
  const low = ranked(1);
  await files.ask(readOf("running", ranked(1)));
  await files.ask(readOf("b", ranked(3)));
  await files.ask(readOf("c", ranked(2)));
  await files.ask(readOf("raised", low));
  await files.end();
  low.rank = 4;
  await files.end();
  assert.deepEqual(files.made, ["running", "b", "c"]);
  await files.ask(readOf("joins", ranked(2)));
  await files.end();
  assert.deepEqual(files.made, ["running", "b", "c", "raised"]);
});

test("a priority raised after the last read joined is seen when the next read is taken", async () => {
  const files = heldFiles();
  const low = ranked(1);
  await files.ask(readOf("running", ranked(1)));
  await files.ask(readOf("raised", low));
  await files.ask(readOf("c", ranked(2)));
  low.rank = 3;
  await files.end();
  assert.deepEqual(files.made, ["running", "raised"]);
});

/** Highest rank, earliest served time, smallest interval, earliest start, first asked; unranked reads come last. */
function urgencyOf({ priority, sequence }) {
  const rank = priority?.rank;
  if (!(Number.isFinite(rank) && rank > 0)) return [1, sequence];
  const known = value => Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
  const span = Number.isFinite(priority.from) && Number.isFinite(priority.to)
    ? Math.max(0, priority.to - priority.from) : Number.POSITIVE_INFINITY;
  return [0, -rank, known(priority.serves), span, known(priority.from), sequence];
}

function byUrgency(left, right) {
  const first = urgencyOf(left);
  const second = urgencyOf(right);
  const at = first.findIndex((value, index) => value !== second[index]);
  if (at < 0) return 0;
  return first[at] < second[at] ? -1 : 1;
}

/**
 * The rule of `3c3cce88` with the one difference of the design: the order of the waiting reads is set when a read is
 * taken and others joined since, not when each joins, so a priority changed in between is seen.
 */
function modelFiles() {
  const queues = new Map();
  const running = [];
  const made = [];
  const answers = {};
  let sequence = 0;
  const nameOf = read => `${read.fileIndex} ${read.statement}`;
  const current = read => !read.stale && !read.forgotten && !read.controller.signal.aborted;
  const obsolete = read => { answers[read.id] = "request-obsolete"; };
  const take = name => {
    const queue = queues.get(name);
    if (queue.running) return;
    queue.order ??= [...queue.waiting].sort(byUrgency);
    while (queue.order.length > 0) {
      const read = queue.order.shift();
      if (!queue.waiting.delete(read)) continue;
      if (!current(read)) {
        obsolete(read);
        continue;
      }
      queue.running = read;
      running.push(read);
      made.push(read.id);
      return;
    }
    queues.delete(name);
  };
  return {
    made, answers,
    ask(read) {
      const name = nameOf(read);
      if (!queues.has(name)) queues.set(name, { waiting: new Set(), order: null, running: null });
      const queue = queues.get(name);
      read.sequence = sequence++;
      queue.waiting.add(read);
      queue.order = null;
      if (read.controller.signal.aborted && queue.waiting.delete(read)) obsolete(read);
      take(name);
    },
    withdraw(read) {
      if (queues.get(nameOf(read))?.waiting.delete(read)) obsolete(read);
    },
    end(index) {
      const [read] = running.splice(index, 1);
      answers[read.id] = current(read) ? "result" : "request-obsolete";
      const queue = queues.get(nameOf(read));
      if (queue?.running !== read) return;
      queue.running = null;
      take(nameOf(read));
    },
    forget(fileIndex) {
      for (const [name, queue] of queues) {
        if (fileIndex !== undefined && !name.startsWith(`${fileIndex} `)) continue;
        for (const read of queue.waiting) obsolete(read);
        if (queue.running) queue.running.forgotten = true;
        queues.delete(name);
      }
    }
  };
}

/** Whole numbers below a limit, the same sequence in every run. */
function numbers() {
  let value = 1;
  return limit => {
    value = (value * 48271) % 2147483647;
    return value % limit;
  };
}

/** Few distinct values, so that reads tie on each field in turn; some fields are missing or are no number. */
function priorityFrom(below) {
  const one = values => values[below(values.length)];
  return {
    rank: one([1, 1, 1, 2, 2, 2, 3, 3, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, "3", undefined]),
    serves: one([0, 0, 1, 1, 2, 2, Number.NaN, undefined]),
    from: one([0, 0, 1, 1, 2, undefined, Number.NaN]),
    to: one([0, 1, 1, 2, 2, 3, undefined, Number.POSITIVE_INFINITY])
  };
}

/**
 * Runs generated sequences of asks, ends, withdrawals and forgets against the model, comparing the reads made after
 * every step and the answers at the end.
 *
 * @param {"none" | "joined" | "any"} changes - Whether a waiting read's priority is changed in place: never, only just
 *   before another read of its file joins, or at any time.
 */
async function assertMatchesModel(changes) {
  const below = numbers();
  for (let run = 0; run < 300; run++) {
    const files = heldFiles();
    const model = modelFiles();
    const asked = [];
    const ask = async (options, { stale = false } = {}) => {
      const priority = below(10) === 0 ? undefined : priorityFrom(below);
      const read = readOf(`${asked.length}`, priority, options);
      read.stale = stale;
      asked.push(read);
      model.ask(read);
      await files.ask(read);
    };
    const oneOfTheLast = () => asked[asked.length - 1 - below(Math.min(8, asked.length))];
    const end = async number => {
      if (files.open.length === 0) return;
      const index = number % files.open.length;
      model.end(index);
      await files.end(index);
    };
    const steps = 10 + below(60);
    for (let step = 0; step < steps; step++) {
      const kind = below(100);
      const anyQueue = () => ({ fileIndex: below(4) === 0 ? 1 : 0, statement: below(5) === 0 ? "chapters" : "source-navigation" });
      if (asked.length === 0 || kind < 45) {
        // An ask with an already aborted signal is left out where priorities change at any time.
        await ask({ ...anyQueue(), aborted: changes !== "any" && below(12) === 0 }, { stale: below(20) === 0 });
      } else if (kind < 70) {
        await end(below(100));
      } else if (kind < 80) {
        const read = oneOfTheLast();
        read.controller.abort();
        model.withdraw(read);
        await files.withdraw(read);
      } else if (kind < 84) {
        oneOfTheLast().stale = true;
      } else if (kind < 86) {
        const fileIndex = below(3) === 0 ? undefined : below(2);
        model.forget(fileIndex);
        await files.forget(fileIndex);
      } else if (changes !== "none") {
        const read = oneOfTheLast();
        if (read.priority) Object.assign(read.priority, priorityFrom(below));
        if (changes === "joined") await ask({ fileIndex: read.fileIndex, statement: read.statement });
      }
      assert.deepEqual(files.made, model.made, `run ${run}, step ${step}`);
    }
    while (files.open.length > 0) {
      await end(0);
      assert.deepEqual(files.made, model.made, `run ${run}, at the end`);
    }
    assert.deepEqual(files.answers, model.answers, `run ${run}: answers`);
    assert.equal(Object.keys(files.answers).length, asked.length, `run ${run}: every read is answered`);
  }
}

test("generated reads of unchanging priorities are made and answered as by the earlier rule", async () => {
  await assertMatchesModel("none");
});

test("generated reads whose priorities change just before another joins are made as by the earlier rule", async () => {
  await assertMatchesModel("joined");
});

test("generated reads whose priorities change at any time are ordered as they are when the next one is taken",
  async () => {
    await assertMatchesModel("any");
  });

/**
 * `size` reads of one file asked for in one turn and awaited; with `withdrawn`, all of those waiting but one are taken
 * back in the same turn, the last first; with `lastHalfWithdrawn`, the last ones asked for are taken back once the
 * second is being made and the order is set, as many as still wait or one fewer, and the others are taken among them.
 */
function oneTurn(priorityOf, { withdrawn = false, lastHalfWithdrawn = false } = {}) {
  return async size => async () => {
    const orchestrator = new ContainerOrchestrator();
    orchestrator.cache.set("s:0", { supportsOriginalSourceRanges: async () => false });
    let made = 0;
    // Two are made by then, so two more than half stay.
    const stay = lastHalfWithdrawn ? Math.ceil((size + 2) / 2) : size;
    const onReadStart = () => {
      if (++made === 2) for (let index = size - 1; index >= stay; index--) controllers[index].abort();
    };
    const controllers = Array.from({ length: size }, () => new AbortController());
    const reads = controllers.map(({ signal }, index) => ({ sourceKey: "s", fileIndex: 0, requestId: `${index}`, signal,
      readPriority: priorityOf(index, size), onReadStart }));
    return async () => {
      const answers = reads.map(read => orchestrator.inspect(read, "source-navigation"));
      if (withdrawn) for (let index = size - 1; index > 1; index--) controllers[index].abort();
      await Promise.all(answers);
      assert.equal(made, withdrawn ? 2 : stay);
    };
  };
}

/**
 * Chosen, half the smaller number of the design's table: the code of `3c3cce88` measured 162 to 216 times as long at
 * 16 times as many (Node 24.23.0, Apple M5 Pro), and its failing test ends within seconds.
 */
const READS = 625;

test("reads asked for in the order they are served take time in proportion to their number", async () => {
  await assertGrowsInProportion(READS, oneTurn(index => ranked(1, index)));
});

test("reads asked for in the opposite order take time in proportion to their number", async () => {
  await assertGrowsInProportion(READS, oneTurn((index, size) => ranked(1, size - index)));
});

test("unranked reads take time in proportion to their number", async () => {
  await assertGrowsInProportion(READS, oneTurn(() => undefined));
});

test("reads all withdrawn but one take time in proportion to their number", async () => {
  await assertGrowsInProportion(READS, oneTurn(index => ranked(1, index), { withdrawn: true }));
});

test("reads taken among as many withdrawn ones take time in proportion to their number", async () => {
  await assertGrowsInProportion(READS, oneTurn(index => ranked(1, index), { lastHalfWithdrawn: true }));
});

/**
 * Comparisons per waiting read of one join and the take after it, the `size` waiting reads already put in order by an
 * earlier take. A comparison is seen as the reads of `rank` it makes; how many those are is counted on an order of two.
 */
async function comparisonsPerReadOfOneJoin(size) {
  let rankReads = 0;
  const counted = serves => ({ get rank() { rankReads++; return 1; }, serves, from: 0, to: 0 });
  const waiting = async servedTimes => {
    const files = heldFiles();
    await files.ask(readOf("running", counted(0)));
    for (const [index, serves] of servedTimes.entries()) await files.ask(readOf(`${index}`, counted(serves)));
    rankReads = 0;
    await files.end();
    return files;
  };
  await waiting([1, 2]);
  const readsPerComparison = rankReads;
  assert.ok(readsPerComparison > 0, "a comparison reads the rank");
  const below = numbers();
  const files = await waiting(Array.from({ length: size }, () => below(size)));
  rankReads = 0;
  await files.ask(readOf("joins", counted(Math.floor(size / 2))));
  await files.end();
  assert.equal(files.made.length, 3, "the running read and two takes");
  return rankReads / readsPerComparison / size;
}

test("a read that joins between two takes costs comparisons in proportion to those that wait", async () => {
  // The requests of one film that `MediaReadRequests` records (the change's design).
  const size = 1943;
  // A linear merge takes one comparison per read to find the order already there and at most one to merge the new read
  // into it. A sort of the whole mixed order takes about log2(1943) - 1.25 = 9.7 per read.
  const perRead = await comparisonsPerReadOfOneJoin(size);
  assert.ok(perRead < 2, `${perRead.toFixed(2)} comparisons per waiting read, the limit is 2`);
});

test("a read withdrawn before the order is sorted again is compared no more", async () => {
  let rankReads = 0;
  const files = heldFiles();
  const withdrawn = readOf("withdrawn", { get rank() { rankReads++; return 1; }, serves: 3, from: 0, to: 0 });
  await files.ask(readOf("running", ranked(1)));
  await files.ask(readOf("first", ranked(1, 1)));
  await files.ask(withdrawn);
  await files.ask(readOf("last", ranked(1, 5)));
  await files.end();
  await files.withdraw(withdrawn);
  rankReads = 0;
  await files.ask(readOf("joins", ranked(1, 2)));
  await files.end();
  assert.deepEqual(files.made, ["running", "first", "joins"]);
  assert.equal(rankReads, 0, "the rank of the withdrawn read is read by no comparison");
});

/** A full collection on demand, so that what is still reachable does not depend on when the collector chooses to run. */
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc");

/** The requests of one film that `MediaReadRequests` records (the change's design). */
const WITHDRAWN = 1943;

/**
 * While one read of a file is made and does not end, `WITHDRAWN` reads are asked for and withdrawn one after another,
 * `waiting` others waiting all the time. Answers with how many of the withdrawn reads' parameters are still reachable.
 */
async function withdrawnStillHeld(waiting) {
  const orchestrator = new ContainerOrchestrator();
  orchestrator.cache.set("s:0", { supportsOriginalSourceRanges: () => new Promise(() => {}) });
  const ask = (requestId, signal) => {
    const params = { sourceKey: "s", fileIndex: 0, requestId, signal, readPriority: ranked(1) };
    return { params, answer: orchestrator.inspect(params, "source-navigation") };
  };
  for (let index = 0; index <= waiting; index++) ask(`stays ${index}`);
  const askAndWithdraw = async () => {
    const carried = [];
    for (let index = 0; index < WITHDRAWN; index++) {
      const controller = new AbortController();
      const { params, answer } = ask(`${index}`, controller.signal);
      carried.push(new WeakRef(params));
      controller.abort();
      assert.equal((await answer).reason, "request-obsolete");
    }
    return carried;
  };
  const carried = await askAndWithdraw();
  await settle();
  collect();
  return carried.filter(reference => reference.deref() !== undefined).length;
}

test("reads withdrawn while another is made are not held when nothing waits", async () => {
  const held = await withdrawnStillHeld(0);
  assert.equal(held, 0, `${held} of ${WITHDRAWN} withdrawn reads are still held`);
});

test("reads withdrawn while another is made are held no more than those that wait", async () => {
  const held = await withdrawnStillHeld(1);
  assert.ok(held <= 1, `${held} of ${WITHDRAWN} withdrawn reads are still held beside one that waits`);
});

test("dropping the withdrawn reads leaves the order of the others as it was set", async () => {
  const files = heldFiles();
  const reads = [1, 2, 3, 4, 5, 6, 7, 8].map(serves => readOf(`${serves}`, ranked(1, serves)));
  await files.ask(readOf("running", ranked(1)));
  for (const read of reads) await files.ask(read);
  await files.end();
  // Changed after the order was set and with no join since: a drop that sorted anew would see it.
  reads[7].priority.rank = 2;
  for (const read of reads.slice(2, 7)) await files.withdraw(read);
  await files.end();
  await files.end();
  assert.deepEqual(files.made, ["running", "1", "2", "8"]);
});

/**
 * One read is made, `WITHDRAWN` + 1 more urgent ones and `WITHDRAWN` less urgent ones wait. The first is taken, which
 * sets the order, and the less urgent are withdrawn: as many as wait, so none has to be dropped yet. The waiting reads
 * are then made one after another; after each of the takes among them named in `takes`, answers with how many wait and how many withdrawn reads' parameters are still
 * reachable.
 */
async function withdrawnHeldAsOthersAreTaken(takes) {
  const orchestrator = new ContainerOrchestrator();
  let end;
  orchestrator.cache.set("s:0",
    { supportsOriginalSourceRanges: () => new Promise(resolve => { end = () => resolve(true); }) });
  const ask = (requestId, serves, signal) => {
    const params = { sourceKey: "s", fileIndex: 0, requestId, signal, readPriority: ranked(1, serves) };
    return { params, answer: orchestrator.inspect(params, "source-navigation") };
  };
  ask("running", 0);
  for (let index = 0; index <= WITHDRAWN; index++) ask(`stays ${index}`, 1);
  const askAndWithdraw = async () => {
    const asked = Array.from({ length: WITHDRAWN }, (_, index) => {
      const controller = new AbortController();
      return { controller, ...ask(`${index}`, 2, controller.signal) };
    });
    await settle();
    end();
    await settle();
    for (const { controller } of asked) controller.abort();
    for (const { answer } of asked) assert.equal((await answer).reason, "request-obsolete");
    return asked.map(({ params }) => new WeakRef(params));
  };
  const carried = await askAndWithdraw();
  const seen = [];
  for (let taken = 1; taken <= Math.max(...takes); taken++) {
    await settle();
    end();
    await settle();
    if (!takes.includes(taken)) continue;
    collect();
    seen.push({ taken, waiting: WITHDRAWN - taken,
      held: carried.filter(reference => reference.deref() !== undefined).length });
  }
  return seen;
}

test("reads withdrawn earlier are held no more than those that wait as these are taken", async () => {
  const seen = await withdrawnHeldAsOthersAreTaken([1, Math.floor(WITHDRAWN / 2), WITHDRAWN - 1]);
  assert.deepEqual(seen.filter(({ held, waiting }) => held > waiting), [], "more withdrawn reads held than wait");
});
