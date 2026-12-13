import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

const SCOPE_MODULE = new URL("../../services/server/startup-process-scope.js", import.meta.url);
// The worker's exit grace is the backstop. All child events are fake.
const SHUTDOWN_TIMEOUT_MS = 5_000;

async function startupScope(spawnChild, options = {}) {
  const module = await import(SCOPE_MODULE.href).catch((error) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND" || error.url !== SCOPE_MODULE.href) throw error;
    assert.fail("shutdown has no scope for startup measurement children");
  });
  return module.createStartupProcessScope({
    spawnChild,
    platform: "win32",
    // Keep even the previous implementation from reaching process.kill.
    killProcess: () => undefined,
    ...options
  });
}

for (const label of ["running", "running after reporting an error"]) {
  test(`cancellation kills a child ${label} and waits for close`, {
    timeout: SHUTDOWN_TIMEOUT_MS
  }, async () => {
    const child = fakeChild(Number.MAX_SAFE_INTEGER);
    child.on("error", () => undefined);
    const scope = await startupScope(() => child);
    assert.equal(scope.spawn("fake-measurement", [], {}), child);
    child.emit("spawn");
    if (label === "running after reporting an error") {
      child.emit("error", new Error("The measurement child reported a failure."));
    }

    scope.abort();
    const closed = scope.waitForChildren();
    assert.deepEqual(child.directSignals, ["SIGKILL"]);
    assert.equal(await Promise.race([closed.then(() => true), setImmediate().then(() => false)]), false);

    exited(child, null, "SIGKILL");
    child.emit("close", null, "SIGKILL");
    await closed;
  });
}

test("startup rejects an attempted spawn after abort without calling the launcher", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const scope = await startupScope(() => assert.fail("the launcher must not be called after abort"));

  scope.abort();

  assert.equal(scope.signal.aborted, true);
  assert.throws(() => scope.spawn("fake-measurement", [], {}), (error) => error === scope.signal.reason);
  await scope.waitForChildren();
});

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.stdio = [];
  child.directSignals = [];
  child.kill = (signal) => { child.directSignals.push(signal); return true; };
  return child;
}

function exited(child, code, signal) {
  child.exitCode = code;
  child.signalCode = signal;
  child.emit("exit", code, signal);
}

function settlesThisTurn(promise) {
  return Promise.race([promise.then(() => true), setImmediate().then(() => false)]);
}

test("startup forwards native spawn argument forms and options unchanged", {
  timeout: SHUTDOWN_TIMEOUT_MS
}, async () => {
  const launches = [];
  const children = [];
  const scope = await startupScope((...args) => {
    launches.push(args);
    const child = fakeChild(Number.MAX_SAFE_INTEGER - children.length);
    children.push(child);
    return child;
  }, { platform: "linux" });
  const options = { cwd: "/synthetic", env: { FIXTURE: "1" }, stdio: ["ignore", "pipe", "pipe"], detached: false };
  const forms = [
    ["probe"],
    ["probe", ["input"]],
    ["probe", options],
    ["probe", ["input"], { ...options, detached: true }]
  ];
  const expected = structuredClone(forms);
  for (const args of forms) {
    const child = scope.spawn(...args);
    assert.equal(child, children.at(-1));
    child.emit("spawn");
    exited(child, 0, null);
    child.emit("close", 0, null);
  }

  assert.deepEqual(launches, expected);
  assert.deepEqual(forms, expected, "startup does not mutate the caller's spawn options");
  scope.abort();
  assert.deepEqual(children.flatMap((child) => child.directSignals), []);
  await scope.waitForChildren();
});

for (const [platform, beforeAbort] of [
  ["linux", null],
  ["win32", null],
  ["linux", [0, null]],
  ["win32", [null, "SIGTERM"]]
]) {
  test(`${platform} cancellation releases owned pipes ${beforeAbort ? "after an earlier child exit" : "after the direct child exits"}`, {
    timeout: SHUTDOWN_TIMEOUT_MS
  }, async (t) => {
    const child = fakeChild(Number.MAX_SAFE_INTEGER);
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const extra = new PassThrough();
    Object.assign(child, { stdin, stdout, stderr, stdio: [stdin, stdout, stderr, extra] });
    t.after(() => { for (const pipe of child.stdio) pipe.destroy(); });
    const numericSignals = [];
    const scope = await startupScope(() => child, {
      platform,
      killProcess: (...args) => numericSignals.push(args)
    });
    scope.spawn("wrapper", [], {});
    child.emit("spawn");
    if (beforeAbort) exited(child, ...beforeAbort);
    assert.equal(child.stdio.every((pipe) => !pipe.destroyed), true);

    scope.abort();
    scope.abort();
    const closed = scope.waitForChildren();
    if (beforeAbort) {
      assert.deepEqual(child.directSignals, []);
      assert.equal(child.stdio.every((pipe) => pipe.destroyed), true);
    } else {
      assert.deepEqual(child.directSignals, ["SIGKILL"]);
      assert.equal(child.stdio.every((pipe) => !pipe.destroyed), true);
      assert.equal(await settlesThisTurn(closed), false);
      exited(child, null, "SIGKILL");
    }

    await setImmediate();
    assert.equal(child.stdio.every((pipe) => pipe.destroyed), true);
    assert.deepEqual(numericSignals, []);
    assert.equal(await settlesThisTurn(closed), false, "released pipes are not the child's close event");
    child.emit("close", child.exitCode, child.signalCode);
    await closed;
  });
}
