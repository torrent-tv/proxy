/**
 * @file A closed uTP socket frees the spare connection it allocated
 * (torrent-tv/meta#477, OpenSpec change `utp-spare-connection-freed`).
 *
 * Every `UTP` socket of the installed `utp-native` allocates a spare connection for an incoming
 * connection and keeps it in `_nextConnection`. That token and a connection's `_handle` are
 * Buffers whose first 8 bytes are a pointer to a native struct; the module writes 0 there when
 * it frees the struct. These checks read the pointers, so they need no peer and no torrent: the
 * sockets talk only to 127.0.0.1 and none of them joins a swarm.
 */
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { createRequire } from "node:module";
import test from "node:test";

const UTP = createRequire(import.meta.url)("utp-native");

const SOCKETS = 200;
// Opening thousands of sockets at once fails `bind` with EINVAL, so they open in batches.
const BATCH = 50;
const BOUND_MS = 60_000;

const pointer = (token) => token.readBigUInt64LE(0);

function closedLoopbackPort() {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", reject);
    socket.bind(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}

function closed(socket) {
  return new Promise((resolve) => socket.once("close", resolve));
}

test(
  "every spare connection token of a closed socket reads null after outgoing connections to a closed port",
  { todo: "AC-2", timeout: BOUND_MS },
  async () => {
    const port = await closedLoopbackPort();
    const spare = [];
    const own = [];
    for (let done = 0; done < SOCKETS; done += BATCH) {
      const batch = [];
      for (let i = 0; i < BATCH; i++) {
        const connection = UTP.connect(port, "127.0.0.1");
        connection.on("error", () => {});
        const socket = connection._utp;
        own.push(connection._handle);
        const done = closed(socket);
        connection.destroy();
        batch.push({ socket, done });
      }
      await Promise.all(batch.map((entry) => entry.done));
      for (const { socket } of batch) spare.push(socket._nextConnection);
    }
    assert.equal(spare.length, SOCKETS);
    // Control: the token of each connection, taken before closing, reads null after it, so the
    // reading itself is sound and only the spare tokens can differ.
    assert.equal(
      own.filter((token) => pointer(token) !== 0n).length,
      0,
      "a connection's own token read non-zero after its socket closed: the control is wrong",
    );
    const stillPointing = spare.filter((token) => pointer(token) !== 0n).length;
    assert.equal(stillPointing, 0, `${stillPointing} of ${SOCKETS} spare tokens still point at memory`);
  },
);

test(
  "the spare connection token of a closed listening socket that accepted nothing reads null",
  { todo: "AC-2", timeout: BOUND_MS },
  async () => {
    const socket = new UTP();
    await new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.listen(0, "127.0.0.1", resolve);
    });
    const token = socket._nextConnection;
    assert.notEqual(pointer(token), 0n, "the spare token must point at memory while the socket is open");
    const done = closed(socket);
    socket.close();
    await done;
    assert.equal(pointer(token), 0n);
  },
);
