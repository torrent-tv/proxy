import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { probePackets } from "../../services/media/probe-packets.js";
import { ProbeRequests } from "../../services/media/ProbeRequests.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { Statement } from "../../utils/own-words.js";

test("allocation refusal waits for memory rather than source bytes", async () => {
  const probes = new ProbeRequests({ publish: async () => {} });
  let attempts = 0;
  const params = { sourceKey: "source", fileIndex: 0, statement: "packets", probe: async () => {
    if (++attempts === 1) throw new IndexMemoryUnavailable(65536);
    return [];
  } };
  assert.equal((await probes.read(params)).kind, "needs-memory");
  probes.bytesChanged("source", 0);
  assert.equal((await probes.read(params)).kind, "needs-memory");
  assert.equal(attempts, 1);
  probes.memoryChanged();
  assert.equal((await probes.read(params)).kind, "result");
  assert.equal(attempts, 2);
});

test("memory arriving during a refused probe is not lost", async () => {
  const probes = new ProbeRequests({ publish: async () => {} });
  let attempts = 0;
  const params = { sourceKey: "source", fileIndex: 0, statement: "packets", probe: async () => {
    if (++attempts === 1) {
      probes.memoryChanged();
      throw new IndexMemoryUnavailable(65536);
    }
    return [];
  } };
  assert.equal((await probes.read(params)).kind, "needs-memory");
  assert.equal((await probes.read(params)).kind, "result");
  assert.equal(attempts, 2);
});

test("a process rejecting after a missing read still publishes that read's demand", async () => {
  const publications = [];
  const probes = new ProbeRequests({ publish: async result => publications.push(result) });
  let attempts = 0;
  const params = { sourceKey: "source", fileIndex: 0, statement: "packets", probe: async ({ requestId }) => {
    if (++attempts === 1) {
      probes.needs(requestId, 100, 199);
      throw new DOMException("Probe aborted", "AbortError");
    }
    return { packets: [] };
  } };
  assert.deepEqual((await probes.read(params)).ranges, [[100, 199]]);
  assert.equal(publications[0].result.kind, "needs-ranges");
  probes.bytesChanged("source", 0);
  assert.equal((await probes.read(params)).kind, "result");
});

/** Probes of one file, each an ffprobe that prints `stderr` and ends so; `attempts` counts them. */
function probesEnding(stderr, code, signal = null) {
  const probes = new ProbeRequests({ publish: async () => {} });
  const scene = { attempts: 0 };
  const spawnProcess = () => {
    scene.attempts += 1;
    const child = Object.assign(new EventEmitter(), { kill() {} });
    for (const name of ["stdout", "stderr"]) child[name] = Object.assign(new EventEmitter(), { setEncoding() {} });
    queueMicrotask(() => { child.stderr.emit("data", stderr); child.emit("close", code, signal); });
    return child;
  };
  scene.read = () => probes.read({ sourceKey: "source", fileIndex: 0, statement: "packets",
    probe: (request) => probePackets({ url: "http://127.0.0.1:9/media", statement: "packets", signal: request.signal, ffprobeBin: "ffprobe", spawnProcess }) });
  scene.told = [];
  probes.subscribe("source", 0, ({ kind }) => { scene.told.push(kind); });
  scene.bytesChanged = () => probes.bytesChanged("source", 0);
  return scene;
}

test("a refusal of the file's format is a remembered terminal result", async () => {
  const scene = probesEnding("[srt @ 0x1] Format not on whitelist 'aac'\n", 1);
  const first = await scene.read();
  assert.equal(first.reason, "media-probe-failed");
  assert.match(first.message, /^the file's bytes are of format "srt"/);
  scene.bytesChanged();
  assert.equal((await scene.read()).message, first.message);
  assert.equal(scene.attempts, 1);
});

test("a file that ffprobe could not read is a remembered terminal result", async () => {
  const scene = probesEnding("http://127.0.0.1:9/media: Invalid data found when processing input\n", 1);
  assert.equal((await scene.read()).message, "ffprobe could not read the file.");
  scene.bytesChanged();
  assert.equal((await scene.read()).message, "ffprobe could not read the file.");
  assert.equal(scene.attempts, 1);
});

test("the unexpected end of a probe answers each ask until bytes of the file arrive, which start it once", async () => {
  const scene = probesEnding("", null, "SIGKILL");
  const end = await scene.read();
  assert.equal(end.kind, "terminal");
  assert.deepEqual(scene.told, ["terminal"], "whoever waits for the probe is told");
  assert.equal(await scene.read(), end);
  assert.equal(scene.attempts, 1);
  scene.bytesChanged();
  assert.equal((await scene.read()).kind, "terminal");
  assert.equal(scene.attempts, 2);
  assert.deepEqual(scene.told, ["terminal", "terminal"]);
});

/** Probes of "source" file 0 that end when the check says; `began` holds one end for each start, `answered` each notice. */
function probesInHand(publish = () => {}) {
  const scene = { began: [], answered: [], failed: [] };
  scene.probes = new ProbeRequests({ publish, failed: (request, error) => { scene.failed.push([request.key, error.message]); },
    answered: (file) => { scene.answered.push(file); } });
  scene.read = () => scene.probes.read({ sourceKey: "source", fileIndex: 0, statement: "packets",
    probe: ({ requestId }) => new Promise((resolve, reject) => {
      scene.began.push({ whole: () => resolve([]), unexpectedly: () => reject(new Error("killed")), refused: () => reject(new Statement("Damaged.")),
        lacking: () => { scene.probes.needs(requestId, 10, 19); reject(new Error("aborted")); } });
    }) });
  scene.ends = async (how) => { scene.began.at(-1)[how](); await setImmediate(); };
  return scene;
}

test("bytes that arrive while a probe runs start one more after its unexpected end, and none beside it", async () => {
  const scene = probesInHand();
  void scene.read();
  await setImmediate();
  await scene.ends("unexpectedly");
  assert.equal(scene.began.length, 1, "no bytes came");
  scene.probes.bytesChanged("source", 0);
  await setImmediate();
  for (let more = 0; more < 2; more += 1) scene.probes.bytesChanged("source", 0);
  await setImmediate();
  assert.equal(scene.began.length, 2, "none beside the one that runs");
  await scene.ends("unexpectedly");
  assert.equal(scene.began.length, 3, "one after it");
  await scene.ends("unexpectedly");
  assert.equal(scene.began.length, 3, "nothing came during the last one");
});

test("a plan starts an ended probe of its own file only, once, and none beside one that runs", async () => {
  const scene = probesInHand();
  void scene.read();
  await setImmediate();
  await scene.ends("unexpectedly");
  for (const file of [["source", 1], ["other", 0]]) scene.probes.planAsked(...file);
  await setImmediate();
  assert.equal(scene.began.length, 1);
  for (let plans = 0; plans < 2; plans += 1) {
    scene.probes.planAsked("source", 0);
    await setImmediate();
  }
  assert.equal(scene.began.length, 2);
});

for (const how of ["lacking", "refused", "whole"]) {
  test(`a plan does not start a probe that ended as ${how}`, async () => {
    const scene = probesInHand();
    void scene.read();
    await setImmediate();
    await scene.ends(how);
    scene.probes.planAsked("source", 0);
    await setImmediate();
    assert.equal(scene.began.length, 1);
  });
}

for (const how of ["lacking", "refused", "whole"]) {
  test(`a probe that ends as ${how} after an unexpected end is told of once, and no other end is`, async () => {
    const scene = probesInHand();
    void scene.read();
    await setImmediate();
    for (const end of ["lacking", "unexpectedly", "unexpectedly"]) {
      await scene.ends(end);
      assert.deepEqual(scene.answered, [], end);
      scene.probes.bytesChanged("source", 0);
      await setImmediate();
    }
    await scene.ends(how);
    assert.deepEqual(scene.answered, [{ sourceKey: "source", fileIndex: 0 }]);
    // Only the one that lacked bytes is started by these.
    scene.probes.bytesChanged("source", 0);
    await setImmediate();
    await scene.ends("whole");
    assert.equal(scene.answered.length, 1);
  });
}

test("a probe repeated for a plan whose end could not be published is given to the log", async () => {
  let isRefused = false;
  const scene = probesInHand(() => { if (isRefused) throw new Error("not published"); });
  void scene.read();
  await setImmediate();
  await scene.ends("unexpectedly");
  isRefused = true;
  scene.probes.planAsked("source", 0);
  await setImmediate();
  await scene.ends("whole");
  assert.deepEqual(scene.failed, [["source:0:packets", "not published"]]);
});

test("an owner of probes that nobody listens to answers after an unexpected end", async () => {
  let attempts = 0;
  const probes = new ProbeRequests({ publish() {} });
  const read = () => probes.read({ sourceKey: "source", fileIndex: 0, statement: "packets",
    probe: async () => { if (++attempts === 1) throw new Error("killed"); return []; } });
  assert.equal((await read()).kind, "terminal");
  probes.bytesChanged("source", 0);
  assert.equal((await read()).kind, "result");
});

test("a missing read cancels the probe, publishes download-only demand and retries on new bytes", async () => {
  const publications = [];
  const probes = new ProbeRequests({ publish: async result => publications.push(result) });
  let attempts = 0;
  const params = { sourceKey: "source", fileIndex: 2, statement: "codec-probe", probe: async ({ requestId, signal }) => {
    attempts++;
    if (attempts === 1) {
      assert.equal(probes.needs(requestId, 10, 19), true);
      assert.equal(signal.aborted, true);
      return { kind: "terminal", reason: "aborted" };
    }
    return { videoCodec: "h264" };
  } };
  const missing = await probes.read(params);
  assert.equal(missing.kind, "needs-ranges");
  assert.deepEqual(missing.ranges, [[10, 19]]);
  assert.equal((await probes.read(params)), missing);
  assert.equal(attempts, 1);
  probes.bytesChanged("source", 1);
  assert.equal(attempts, 1);
  probes.bytesChanged("source", 2);
  assert.equal((await probes.read(params)).value.videoCodec, "h264");
  assert.equal(attempts, 2);
  assert.deepEqual(publications.map(publication => publication.result.kind), ["needs-ranges", "result"]);
  assert.equal(probes.needs(missing.requestId, 20, 29), false);
});

test("bytes arriving while a probe reports missing input are not lost", async () => {
  const probes = new ProbeRequests({ publish: async () => {} });
  let attempts = 0;
  const params = { sourceKey: "source", fileIndex: 0, statement: "codec-probe", probe: async ({ requestId }) => {
    if (++attempts === 1) {
      probes.needs(requestId, 0, 15);
      probes.bytesChanged("source", 0);
    }
    return { audioCodec: "aac" };
  } };
  assert.equal((await probes.read(params)).kind, "needs-ranges");
  assert.equal((await probes.read(params)).kind, "result");
  assert.equal(attempts, 2);
});

test("terminal probe refusals are remembered independently of later storage events", async () => {
  const probes = new ProbeRequests({ publish: async () => {} });
  let attempts = 0;
  const params = { sourceKey: "source", fileIndex: 0, statement: "codec-probe", probe: async () => {
    attempts++;
    return { kind: "terminal", reason: "unsupported-format" };
  } };
  assert.equal((await probes.read(params)).kind, "terminal");
  probes.bytesChanged("source", 0);
  assert.equal((await probes.read(params)).reason, "unsupported-format");
  assert.equal(attempts, 1);
});

test("withdrawal cancels a running probe and its late result cannot restore demand", async () => {
  const publications = [];
  const probes = new ProbeRequests({ publish: async result => publications.push(result) });
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = probes.read({ sourceKey: "source", fileIndex: 0, statement: "codec-probe", probe: async ({ signal }) => {
    entered();
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    return { videoCodec: "h264" };
  } });
  await started;
  probes.forget("source", 0);
  assert.equal((await pending).kind, "cancelled");
  assert.deepEqual(publications, []);
  probes.bytesChanged("source", 0);
  await Promise.resolve();
  assert.deepEqual(publications, []);
});

test("forgetting a source releases completed readings for every file", async () => {
  const probes = new ProbeRequests({ publish: async () => {} });
  let attempts = 0;
  const params = fileIndex => ({ sourceKey: "source", fileIndex, statement: "codec-probe",
    probe: async () => ({ value: ++attempts }) });
  await probes.read(params(0));
  await probes.read(params(1));
  probes.forget("source");
  await probes.read(params(0));
  await probes.read(params(1));
  assert.equal(attempts, 4);
});
