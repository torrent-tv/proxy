import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

import { Command } from "../../services/torrent/worker/protocol.js";
import { fakePool } from "./helpers/fake-torrent-worker.js";

// The worker's production exit grace is five seconds. Tests complete on the
// fake exit event, with that grace as a backstop against a hanging destroy.
const EXIT_TIMEOUT_MS = 5_000;
const SOURCE = { sourceKey: "torrent:worker-exit-fixture" };

for (const code of [0, 1]) {
  test(`an unsolicited worker exit with code ${code} reaches the proxy`, async () => {
    const exits = [];
    const { worker, usedFactory } = await fakePool((exitCode) => exits.push(exitCode));

    worker.emit("exit", code);

    assert.deepEqual(exits, [code]);
    assert.equal(usedFactory(), true);
  });
}

test("the worker exit settles outstanding work and closes the channel before reporting failure", {
  timeout: EXIT_TIMEOUT_MS
}, async () => {
  let afterExit;
  const { worker, pool, messages } = await fakePool(() => {
    afterExit = Promise.all([
      assert.rejects(() => pool.getTorrentTotals(), /worker/i),
      pool.readRangeOf(SOURCE, 0, 0, 0).then((bytes) => assert.equal(bytes, null)),
      pool.destroyAll()
    ]);
    void afterExit.catch(() => undefined);
  });
  const pendingCommand = assert.rejects(pool.getTorrentTotals(), /worker.*end/i);
  const pendingRead = pool.readRangeOf(SOURCE, 0, 0, 0);
  assert.deepEqual(messages, [Command.TORRENT_TOTALS, Command.READ_RANGE]);

  worker.emit("exit", 1);

  await pendingCommand;
  assert.equal(await pendingRead, null);
  assert.ok(afterExit, "the terminal state must be observable from the exit callback");
  assert.deepEqual(messages, [Command.TORRENT_TOTALS, Command.READ_RANGE]);
  await afterExit;
});

test("a requested worker exit completes destroy without a reply or failure notification", {
  timeout: EXIT_TIMEOUT_MS
}, async () => {
  const exits = [];
  const { worker, pool, messages } = await fakePool((code) => exits.push(code));
  const destroyed = pool.destroyAll();
  assert.deepEqual(messages, [Command.DESTROY_ALL]);

  worker.emit("exit", 0);

  const settled = await Promise.race([destroyed.then(() => true), setImmediate().then(() => false)]);
  assert.equal(settled, true, "destroy waited for a reply from an exited worker");
  assert.deepEqual(exits, []);
});
