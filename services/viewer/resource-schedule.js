/**
 * @file The processor, the copy services and the memory of encoder inputs,
 * shared between the start forecast's chains of work (torrent-tv/meta#257).
 *
 * A chain is the ordered work of one forecast track: its runs' admission,
 * copies, opening and pieces, then its tail. This is a fluid
 * (processor-sharing) schedule of resource-constrained chains, dispatched by
 * events: between two events the set of active stages is fixed and each
 * resource's capacity is divided between its active stages; at each event (a
 * stage completes, a release date passes, memory is released) the division is
 * computed again, so a job that ends hands its capacity to the jobs still
 * running. Memory is a renewable resource used for admission only, as in
 * resource-constrained project scheduling: an admission starts when the memory
 * admits its claim, and what a hold frees comes back when it is released. What
 * a claim is charged and what a release frees are answered by the memory's one
 * owner (`EncodeInputs.memoryOf`, its ledger and rule): the schedule keeps the
 * ledger the rule answers and never reads inside it.
 *
 * The processor serves each active job of an interval in one of two ways:
 *
 * 1. Effective: the rate the job's readings measured, where they cover the
 *    interval, that is where the interval's running set (the outputs of the
 *    active jobs and the background runs, one entry per run) is contained in
 *    the set they were taken in, both as multisets. Used unchanged: it already
 *    contains the penalty, the machine's share and the other jobs. A rate
 *    reached beside more encoders is a lower bound of the rate beside fewer of
 *    the same ones, so it cannot promise too much.
 * 2. Intrinsic: a job whose readings do not cover the interval progresses at
 *    `C / (p × (Σc + B))` film seconds per second, with `C` the share of the
 *    machine encoders get, `p` the measured penalty for the other running
 *    jobs, `c` each active job's price in seconds of the whole machine per
 *    second of film on a quiet host, the measured jobs' too, since they take
 *    their part of the machine, and `B` the background runs' price. The same
 *    arithmetic as `EncodeCost`'s prediction for jobs running together. A
 *    cost, a penalty or a capacity is needed only where a job is priced.
 *
 * Copies on one copy resource share its capacity equally; stages on
 * different resources overlap. A point or a join adds no work. A cost, a
 * capacity, a copy resource or a release the schedule needs and is not given
 * is named, never taken as 0. Pure: chains and facts in, the schedule out; no
 * clock and no log.
 */

/**
 * @typedef {{ kind: "until", at: number, opening?: boolean }
 *   | { kind: "delay", seconds: number }
 *   | { kind: "admit", releasing?: string[], choose: (fits: (hold: string, claim: object) =>
 *       ({ chargedBytes: number, copy: { headerBytes: number, deferredBytes: number } } | null), at: number) =>
 *       ({ hold?: string, claim?: object, value: any } | null) }
 *   | { kind: "release", hold: string }
 *   | { kind: "work", resource: "processor" | "copy", key?: string, amount: number }
 *   | { kind: "all", stages: Stage[] }
 *   | { kind: "after", chain: string }} Stage
 * `until` completes at a release date, and says `opening` when that date ends
 * what remains of a live run's opening; `delay`, a run's opening, after a
 * measured time on no shared resource; `admit` when `choose`, asked at once
 * and again after every release, grants an admission: the holds in
 * `releasing` are released first, in the same instant and with no other
 * admission between, then `choose` is given `fits`, which answers what the
 * memory's rule would charge a claim under a hold, or null, and commits
 * nothing but the trim of a refused claim; a granted choice that names a claim
 * takes it under its hold, and one that names none takes no memory. `release`
 * gives back what the rule says its hold frees, at once; `work` is film seconds
 * on the processor or bytes on copy resource `key`; `all` completes when each
 * of its branches has; `after` when chain `chain` has finished.
 */

/**
 * @typedef {object} StageResult - What a chain is told of the stage it yielded last.
 * @property {number} at - When the stage completed, in seconds from the snapshot; Infinity for never.
 * @property {any} [granted] - What an admission was granted.
 * @property {"effective" | "intrinsic" | "both" | null} [model] - How the processor served a processor stage.
 * @property {number | null} [running] - How many entries the running set had in the stage's last interval.
 * @property {number[]} [branches] - When each branch of an `all` completed, in its order.
 */

/**
 * Relative tolerance for a work stage completing at an event computed from
 * another. Chosen, not measured: it absorbs the rounding of
 * `remaining − rate × Δ` over successive events, so a stage whose computed end
 * is the next event completes there instead of leaving a remainder of a few
 * ulps that would make an event of its own.
 */
const SAME_TIME = 1e-12;

/**
 * One name for a set of running outputs, the same for the same outputs the
 * same number of times in any order: the entries sorted and joined by a line
 * break, which no output key holds. `ViewerRequests` names a reading's scope
 * the same way.
 *
 * @param {string[]} outputs
 * @returns {string}
 */
export function runningSetKey(outputs) {
  return outputs.map(String).sort().join("\n");
}

/**
 * Schedule the chains on the shared resources.
 *
 * @param {object} params
 * @param {Array<{ id: string, output: string, stages: Generator<Stage, void, StageResult> }>} params.chains
 * @param {{ capacityShare: number | null, penalties: Array<{ others: number, penalty: number, measured: boolean }>,
 *   background: { outputs: string[], costSecondsPerSecond: number | null } } | null} params.processor
 * @param {Map<string, { effective: number | null, scopeKey: string | null, cost: number | null }>} params.service
 *   Per chain id: its effective work rate, the key of that rate's scope ({@link runningSetKey}), its intrinsic cost.
 * @param {{ ledger: object, admit: Function, release: Function } | null} params.memory - The memory owner's
 *   ledger at the snapshot and its rule (`services/encode/memory-ledger.js`); null where nobody states it.
 * @param {Map<string, number>} params.copyCapacity - Bytes per second of each copy resource.
 * @returns {{ unavailable: { reason: string, resource: string, term: string, chainId?: string, outputs?: string[] } | null,
 *   summary: { intervals: number, effectiveIntervals: number, intrinsicIntervals: number, effectiveSeconds: number,
 *     intrinsicSeconds: number, maxMachineShare: number | null }, An interval is counted effective when every
 *     job in it is served at its measured rate, and intrinsic when any is priced.
 *   penaltyMeasured: boolean,
 *   firstServed: { chains: Map<string, { effective: number | null, intrinsic: number | null, delay: number | null }>,
 *     copy: number | null } }} `penaltyMeasured`: every penalty an interval used was measured. `firstServed`: in
 *   seconds from the snapshot, when each chain was first served by its measured rate, when its price was first used
 *   (for itself or for a job beside it) and first came
 *   to an opening (a measured one, or what remains of a live run's, also one already over), and when the first copy of
 *   any chain was served; null for never (torrent-tv/meta#263).
 */
export function scheduleResources({ chains, processor, service, memory, copyCapacity }) {
  const states = chains.map((chain, order) => ({ ...chain, order, node: null, done: false, finishedAt: null }));
  const byId = new Map(states.map(state => [state.id, state]));
  // Intervals of each model, and how long each served: a count says how many
  // events there were, not for how long a model served the processor.
  const summary = { intervals: 0, effectiveIntervals: 0, intrinsicIntervals: 0, effectiveSeconds: 0, intrinsicSeconds: 0,
    maxMachineShare: null };
  let penaltyMeasured = true;
  const firstServed = { chains: new Map(chains.map(chain => [chain.id, { effective: null, intrinsic: null, delay: null }])),
    copy: null };
  /** The memory's ledger now: the snapshot's, as each admission and release the rule answered left it. */
  let ledger = memory?.ledger ?? null;
  /** Admissions waiting for memory, in the order they asked. */
  const waiting = [];
  let unavailable = null;
  let t = 0;
  const name = (reason, resource, term, fields = {}) => {
    unavailable ??= { reason, resource, term, ...fields };
  };

  const activate = (stage, chain) => {
    switch (stage?.kind) {
      case "until":
        // What remains of a live run's opening is noted when the chain comes to
        // it: one that ended while the chain waited for bytes is never active.
        if (stage.opening === true && stage.at > 0 && t < Number.POSITIVE_INFINITY) {
          firstServed.chains.get(chain.id).delay ??= t;
        }
        return { kind: "until", chain, at: stage.at };
      case "delay": return { kind: "delay", chain, end: t + stage.seconds };
      case "work": return { kind: "work", chain, resource: stage.resource, key: stage.key,
        remaining: Math.max(0, stage.amount), models: new Set(), running: null };
      case "admit": {
        const node = { kind: "admit", choose: stage.choose, chain, askedAt: t, granted: false, value: undefined };
        if (memory === null) {
          name("encoder-memory-unavailable", "memory", "capacity", { chainId: chain.id });
          return node;
        }
        // The exchange: what this admission gives back is free for it before
        // any admission waiting is asked again.
        const released = stage.releasing ?? [];
        for (const hold of released) ledger = memory.release(ledger, hold).ledger;
        if (!admit(node)) waiting.push(node);
        if (released.length > 0) retryAdmissions();
        return node;
      }
      case "release":
        // An unknown ledger stays unknown: nothing is given back to it.
        if (memory !== null) {
          ledger = memory.release(ledger, stage.hold).ledger;
          retryAdmissions();
        }
        return { kind: "release" };
      case "after":
        if (!byId.has(stage.chain)) throw new Error(`resource schedule: chain ${chain.id} waits for ${stage.chain}, which is not a chain`);
        return { kind: "after", chain: stage.chain };
      case "all": return { kind: "all", children: stage.stages.map(branch => activate(branch, chain)) };
      default: throw new Error(`resource schedule: chain ${chain.id} yielded a stage of no kind`);
    }
  };
  // What the rule would charge a claim, committing nothing but the trim a
  // refused claim makes, as the memory's owner trims before it refuses.
  const fits = (hold, claim) => {
    const answer = memory.admit(ledger, hold, claim);
    if (answer.refused) {
      ledger = answer.ledger;
      return null;
    }
    return { chargedBytes: answer.chargedBytes, copy: answer.copy };
  };
  const admit = node => {
    const choice = node.choose(fits, t);
    if (!choice) return false;
    if (choice.claim !== undefined) {
      const answer = memory.admit(ledger, choice.hold, choice.claim);
      ledger = answer.ledger;
      if (answer.refused) return false;
    }
    node.granted = true;
    node.value = choice.value;
    return true;
  };
  // Each release lets the admissions waiting ask again, in the order they asked.
  let retrying = false;
  const retryAdmissions = () => {
    if (retrying) return;
    retrying = true;
    for (let index = 0; index < waiting.length;) {
      if (admit(waiting[index])) waiting.splice(index, 1);
      else index += 1;
    }
    retrying = false;
  };
  // Whether a stage has completed by `t`, noting when it first has: every
  // active stage is asked at every event, so that is when it completed.
  const complete = node => {
    if (node.doneAt !== undefined) return true;
    let done;
    switch (node.kind) {
      case "until": done = node.at <= t; break;
      case "delay": done = node.end <= t; break;
      case "work": done = node.remaining <= 0 || t === Number.POSITIVE_INFINITY; break;
      case "admit": done = node.granted; break;
      case "release": done = true; break;
      case "after": done = byId.get(node.chain).done; break;
      case "all": done = node.children.reduce((all, child) => complete(child) && all, true); break;
      default: done = false;
    }
    if (done) node.doneAt = t;
    return done;
  };
  const resultOf = node => {
    const work = node.kind === "work" ? node : null;
    return { at: t, ...(node.kind === "admit" ? { granted: node.value } : {}),
      ...(node.kind === "all" ? { branches: node.children.map(child => child.doneAt) } : {}),
      ...(work && work.resource === "processor" ? { model: modelOf(work.models), running: work.running } : {}) };
  };
  // Run every chain to the stage it waits on at time `t`.
  const settle = () => {
    for (let moved = true; moved && unavailable === null;) {
      moved = false;
      for (const chain of states) {
        while (!chain.done && unavailable === null && (chain.node === null || complete(chain.node))) {
          const step = chain.node === null && !chain.started ? chain.stages.next() : chain.stages.next(resultOf(chain.node));
          chain.started = true;
          moved = true;
          if (step.done) {
            chain.done = true;
            chain.finishedAt = t;
            chain.node = null;
          } else chain.node = activate(step.value, chain);
        }
      }
    }
  };

  for (;;) {
    settle();
    if (unavailable !== null) break;
    if (states.every(chain => chain.done)) break;
    const leaves = [];
    const collect = node => {
      if (node.kind === "all") for (const child of node.children) collect(child);
      else if (!complete(node)) leaves.push(node);
    };
    for (const chain of states) if (chain.node) collect(chain.node);
    const work = leaves.filter(node => node.kind === "work");
    const rates = ratesOf(work);
    if (unavailable !== null) break;
    // Noted before the step: a stage active from `t` is served from `t`.
    for (const node of leaves) {
      if (node.kind === "delay") firstServed.chains.get(node.chain.id).delay ??= t;
      else if (node.kind === "work" && node.resource === "copy") firstServed.copy ??= t;
      else if (node.kind === "work") {
        const served = firstServed.chains.get(node.chain.id);
        if (rates.measured.has(node.chain)) served.effective ??= t;
        // Where any job is priced, every active job's price is part of that rate.
        if (rates.model === "intrinsic") served.intrinsic ??= t;
      }
    }
    let next = Number.POSITIVE_INFINITY;
    for (const node of leaves) {
      if (node.kind === "until") next = Math.min(next, node.at);
      else if (node.kind === "delay") next = Math.min(next, node.end);
      else if (node.kind === "work") {
        const rate = rates.get(node);
        node.finishAt = rate > 0 ? t + node.remaining / rate : Number.POSITIVE_INFINITY;
        next = Math.min(next, node.finishAt);
      }
    }
    if (next === Number.POSITIVE_INFINITY) {
      // Nothing completes in finite time: a stage at a zero rate, a date never
      // reached, and the rest of their chains, complete at infinity. An
      // admission that only a release could answer, with none to come, is named.
      if (t < Number.POSITIVE_INFINITY && leaves.some(node => node.kind === "work" || node.kind === "until" ||
        node.kind === "delay")) {
        t = Number.POSITIVE_INFINITY;
        continue;
      }
      const stuck = waiting[0];
      if (stuck) name("encoder-memory-release-unknown", "memory", "release", { chainId: stuck.chain.id });
      else throw new Error("resource schedule: chains wait on each other");
      break;
    }
    const span = next - t;
    if (span > 0) {
      summary.intervals += 1;
      if (rates.model === "effective") {
        summary.effectiveIntervals += 1;
        summary.effectiveSeconds += span;
      } else if (rates.model === "intrinsic") {
        summary.intrinsicIntervals += 1;
        summary.intrinsicSeconds += span;
        summary.maxMachineShare = Math.max(summary.maxMachineShare ?? 0, rates.machineShare);
      }
    }
    for (const node of work) {
      const rate = rates.get(node);
      if (node.finishAt <= next + SAME_TIME * Math.max(1, next)) node.remaining = 0;
      else node.remaining = Math.max(0, node.remaining - rate * span);
    }
    t = next;
  }
  return { unavailable, summary, penaltyMeasured, firstServed };

  /**
   * The rate of each active work stage in the interval from `t`, with the
   * chains served at their measured rate, how the interval counts in the
   * summary and the machine's use where a job is priced. Names a missing fact.
   *
   * @param {object[]} work
   * @returns {Map<object, number> & { measured?: Set<object>, model?: "effective" | "intrinsic" | null,
   *   machineShare?: number }}
   */
  function ratesOf(work) {
    const rates = new Map();
    rates.model = null;
    rates.measured = new Set();
    const copies = work.filter(node => node.resource === "copy");
    if (copies.length > 1) {
      const nameless = copies.find(node => node.key === undefined || node.key === null);
      if (nameless) {
        name("copy-resource-unavailable", "copy", "resource-identity", { chainId: nameless.chain.id });
        return rates;
      }
    }
    const onKey = new Map();
    for (const node of copies) onKey.set(node.key, (onKey.get(node.key) ?? 0) + 1);
    for (const node of copies) {
      const capacity = copyCapacity?.get(node.key);
      if (!Number.isFinite(capacity) || capacity < 0) {
        name("copy-service-unavailable", "copy", "capacity", { chainId: node.chain.id });
        return rates;
      }
      rates.set(node, capacity / onKey.get(node.key));
    }
    const computing = work.filter(node => node.resource === "processor");
    if (computing.length === 0) return rates;
    if (!processor) {
      name("processor-allocation-unavailable", "processor", "capacity", { chainId: computing[0].chain.id });
      return rates;
    }
    const active = [...new Set(computing.map(node => node.chain))];
    const background = processor.background ?? { outputs: [], costSecondsPerSecond: 0 };
    const outputs = Array.isArray(background.outputs) ? background.outputs : [];
    const set = [...outputs, ...active.map(chain => chain.output)].map(String);
    const running = set.length;
    for (const node of computing) node.running = running;
    // EFFECTIVE: measured beside at least these, so it is used as it was measured.
    for (const chain of active) {
      const own = service?.get(chain.id);
      if (Number.isFinite(own?.effective) && own.effective >= 0 && covers(own.scopeKey, set)) rates.measured.add(chain);
    }
    for (const node of computing) {
      if (!rates.measured.has(node.chain)) continue;
      rates.set(node, service.get(node.chain.id).effective);
      node.models.add("effective");
    }
    if (rates.measured.size === active.length) {
      rates.model = "effective";
      return rates;
    }
    // INTRINSIC: the prices shared under the capacity and the penalty, of every
    // active job; the rate they give serves the jobs no reading covers.
    let costs = 0;
    for (const chain of active) {
      const cost = service?.get(chain.id)?.cost;
      if (!(Number.isFinite(cost) && cost > 0)) {
        name("processor-cost-unavailable", "processor", "intrinsic-cost", { chainId: chain.id });
        return rates;
      }
      costs += cost;
    }
    const backgroundCost = outputs.length === 0 ? 0 : background.costSecondsPerSecond;
    if (!(Number.isFinite(backgroundCost) && backgroundCost >= 0)) {
      name("processor-cost-unavailable", "processor", "background-cost", { chainId: active[0].id, outputs: [...outputs] });
      return rates;
    }
    const capacity = processor.capacityShare;
    const penalty = (processor.penalties ?? []).find(entry => entry.others === running - 1);
    if (!(Number.isFinite(capacity) && capacity >= 0)) {
      name("processor-allocation-unavailable", "processor", "capacity", { chainId: active[0].id });
      return rates;
    }
    if (!(Number.isFinite(penalty?.penalty) && penalty.penalty > 0)) {
      name("processor-allocation-unavailable", "processor", "penalty", { chainId: active[0].id });
      return rates;
    }
    penaltyMeasured &&= penalty.measured === true;
    const speed = capacity / (penalty.penalty * (costs + backgroundCost));
    for (const node of computing) {
      if (rates.measured.has(node.chain)) continue;
      rates.set(node, speed);
      node.models.add("intrinsic");
    }
    rates.model = "intrinsic";
    rates.machineShare = speed * penalty.penalty * (costs + backgroundCost);
    return rates;
  }
}

/**
 * Whether a reading taken in the set `scopeKey` names ({@link runningSetKey})
 * covers a running set: every entry of `set` is in it, as many times.
 *
 * @param {string | null | undefined} scopeKey
 * @param {string[]} set
 * @returns {boolean}
 */
function covers(scopeKey, set) {
  if (typeof scopeKey !== "string") return false;
  const left = scopeKey.split("\n");
  return set.every(output => {
    const at = left.indexOf(output);
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
}

/** How the processor served a stage over its intervals. */
function modelOf(models) {
  if (models.size === 0) return null;
  return models.size > 1 ? "both" : [...models][0];
}
