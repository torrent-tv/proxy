/**
 * The worker's memory line says which uTP connections no peer owns, so the
 * growth of torrent-tv/meta#488 can be told apart by cause: dialled or
 * accepted, connected or not, ended by the remote side, dialled for a peer
 * that was already destroyed. Fake connections carry only the three fields
 * the clause reads (`destroyed`, `_connected`, `_readableState.ended`); no
 * socket and no torrent are made here.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as heldObjects from "../../services/torrent/worker/held-objects.js";

// Read at call time, so a missing export fails each test, not the whole file.
const describeUnownedUtp = (...args) => heldObjects.describeUnownedUtp(...args);
const trackDialledUtpConnections = (...args) => heldObjects.trackDialledUtpConnections(...args);

function conn({ destroyed = false, connected = false, ended = false } = {}) {
  const c = new EventEmitter();
  c.destroyed = destroyed;
  c._connected = connected;
  c._readableState = { ended };
  return c;
}

function describe({ dialled = [], accepted = [], owned = [], dialledForDestroyed = [] } = {}) {
  return describeUnownedUtp({
    dialled: new Set(dialled),
    accepted: new Set(accepted),
    owned: new Set(owned),
    dialledForDestroyed: new Set(dialledForDestroyed)
  });
}

test("no connections gives unowned 0 with every count 0", { todo: "AC-1", timeout: 10_000 }, () => {
  assert.equal(
    describe(),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("connections that a peer owns are not counted", { todo: "AC-1", timeout: 10_000 }, () => {
  const a = conn({ connected: true });
  const b = conn({ connected: true });
  assert.equal(
    describe({ dialled: [a], accepted: [b], owned: [a, b] }),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("destroyed connections are not live and are not counted", { todo: "AC-1", timeout: 10_000 }, () => {
  const d = conn({ destroyed: true, connected: true, ended: true });
  const a = conn({ destroyed: true, connected: true });
  assert.equal(
    describe({ dialled: [d], accepted: [a], dialledForDestroyed: [d] }),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("an unowned dialled connection is split by connected, ended and dialled for a destroyed peer", { todo: "AC-1", timeout: 10_000 }, () => {
  const notConnected = conn();
  const connected = conn({ connected: true });
  const ended = conn({ connected: true, ended: true });
  const forDestroyed = conn({ connected: true });
  const forDestroyedEnded = conn({ ended: true });
  assert.equal(
    describe({
      dialled: [notConnected, connected, ended, forDestroyed, forDestroyedEnded],
      dialledForDestroyed: [forDestroyed, forDestroyedEnded]
    }),
    "unowned 5: dialled 5 (connected 3, ended 2, for a destroyed peer 2), accepted 0 (connected 0, ended 0)"
  );
});

test("an unowned accepted connection is split by connected and ended", { todo: "AC-1", timeout: 10_000 }, () => {
  assert.equal(
    describe({
      accepted: [conn(), conn({ connected: true }), conn({ connected: true, ended: true })]
    }),
    "unowned 3: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 3 (connected 2, ended 1)"
  );
});

test("the total is dialled plus accepted, and owned ones are left out of both", { todo: "AC-1", timeout: 10_000 }, () => {
  const ownedDialled = conn({ connected: true });
  const ownedAccepted = conn({ connected: true });
  const dialled = conn({ connected: true });
  const accepted = conn({ ended: true });
  assert.equal(
    describe({ dialled: [ownedDialled, dialled], accepted: [ownedAccepted, accepted], owned: [ownedDialled, ownedAccepted] }),
    "unowned 2: dialled 1 (connected 1, ended 0, for a destroyed peer 0), accepted 1 (connected 0, ended 1)"
  );
});

test("a connection in the destroyed-peer set that a peer owns is not counted", { todo: "AC-1", timeout: 10_000 }, () => {
  const c = conn({ connected: true });
  assert.equal(
    describe({ dialled: [c], owned: [c], dialledForDestroyed: [c] }),
    "unowned 0: dialled 0 (connected 0, ended 0, for a destroyed peer 0), accepted 0 (connected 0, ended 0)"
  );
});

test("the clause accepts a WeakSet of destroyed-peer dials, which has no iterator", { todo: "AC-1", timeout: 10_000 }, () => {
  const c = conn({ connected: true });
  const weak = new WeakSet([c]);
  assert.equal(
    describeUnownedUtp({ dialled: new Set([c]), accepted: new Set(), owned: new Set(), dialledForDestroyed: weak }),
    "unowned 1: dialled 1 (connected 1, ended 0, for a destroyed peer 1), accepted 0 (connected 0, ended 0)"
  );
});

/** A fake `utp-native` module: `connect` returns a fresh fake connection and remembers it. */
function fakeUtp() {
  const made = [];
  return {
    made,
    connect(...args) {
      const c = conn();
      c.args = args;
      made.push(c);
      return c;
    }
  };
}

test("the connect wrapper returns the connection the original made, with its arguments", { todo: "AC-1", timeout: 10_000 }, () => {
  const utp = fakeUtp();
  trackDialledUtpConnections(utp);
  const c = utp.connect(4242, "10.0.0.1");
  assert.equal(c, utp.made[0]);
  assert.deepEqual(c.args, [4242, "10.0.0.1"]);
});

test("the connect wrapper holds each connection it returned until it closes", { todo: "AC-1", timeout: 10_000 }, () => {
  const utp = fakeUtp();
  const dialled = trackDialledUtpConnections(utp);
  const a = utp.connect(1, "10.0.0.1");
  const b = utp.connect(2, "10.0.0.2");
  assert.deepEqual([...dialled], [a, b]);
  a.emit("close");
  assert.deepEqual([...dialled], [b]);
});

test("the connect wrapper holds nothing after every connection has closed", { todo: "AC-1", timeout: 10_000 }, () => {
  const utp = fakeUtp();
  const dialled = trackDialledUtpConnections(utp);
  const all = [1, 2, 3].map((n) => utp.connect(n, "10.0.0.1"));
  for (const c of all) c.emit("close");
  assert.equal(dialled.size, 0);
});

test("wrapping the same module twice keeps one wrapper and one set", { todo: "AC-1", timeout: 10_000 }, () => {
  const utp = fakeUtp();
  const first = trackDialledUtpConnections(utp);
  const wrapped = utp.connect;
  const second = trackDialledUtpConnections(utp);
  assert.equal(utp.connect, wrapped);
  assert.equal(second, first);
  utp.connect(1, "10.0.0.1");
  assert.equal(first.size, 1);
});
