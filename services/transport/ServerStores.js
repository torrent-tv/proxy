/**
 * @file What the proxy says of itself to each server process, written to a store of its own, and what each server
 * process says to the proxy, read from the server's store.
 *
 * A server process is the one writer of `server.sync`: `leaving`, that it is being replaced. The proxy is the only
 * writer of `proxy.sync`: `state`, what it says of itself, and `endpoint`, the address its router mapped. What is in the
 * store is what was last said, so nothing remembers it beside, and a connection that comes back gets what changed.
 *
 * ONE PAIR OF STORES FOR EACH SERVER PROCESS, known by the `source` of its events. Every tunnel connection to that
 * process carries the same two stores. A pair is made at the process's first `server.sync`, so nothing of the proxy
 * leaves a connection before the server has registered it, after its proof. A pair whose last connection has closed
 * is kept while it is the only one, and dropped when another process has a pair.
 *
 * Every fact read here has been checked against the contract by the replica (`contract/replica.js`).
 */

import { MAX_STATE_BYTES } from "../../contract/bounds.js";
import { bytesOf } from "../../contract/envelope.js";

/**
 * @param {{
 *   createReader: typeof import("../../contract/replica.js").createReader,
 *   createWriter: typeof import("../../contract/replica.js").createWriter,
 *   log: (line: string) => void,
 *   now: () => number,
 *   onLeaving: (connections: object[]) => void
 * }} parts - `onLeaving` gets the connections of a server process that is being replaced.
 */
export function createServerStores({ createReader, createWriter, log, now, onLeaving }) {
  /**
   * @typedef {object} Pair
   * @property {object} reader - The replica of the server's store.
   * @property {object} writer - The proxy's store for that server process.
   * @property {Set<object>} connections
   */
  /** @type {Map<string, Pair>} By the server process's `source`. */
  const servers = new Map();
  /** The last value of each fact of the proxy's: the only copy, from which a new pair is filled. */
  const own = { state: undefined, endpoint: undefined };
  /** The last line about films left out of `state`: the same description is not reported twice. */
  let leftOut = null;

  /** Writes a fact of a pair's store when it differs from the value there. */
  function say({ writer }, fact, value) {
    if (value !== undefined && JSON.stringify(writer.store.getValue(fact)) !== JSON.stringify(value)) writer.set(fact, value);
  }

  /**
   * @param {string} source
   * @returns {Pair}
   */
  function begin(source) {
    const pair = { connections: new Set() };
    pair.writer = createWriter({ type: "proxy.sync", log, now });
    pair.reader = createReader({
      type: "server.sync",
      log,
      now,
      // `leaving` is read as a state, at the two moments when it can begin to concern a connection: when it
      // becomes true, and when a connection that joins late has caught up.
      onChange: (facts) => {
        if (facts.includes("leaving") && isLeaving(pair)) onLeaving([...pair.connections]);
      },
      onSynchronized: (connection) => {
        if (isLeaving(pair)) onLeaving([connection]);
      }
    });
    servers.set(source, pair);
    say(pair, "state", own.state);
    say(pair, "endpoint", own.endpoint);
    for (const [other, old] of servers) {
      if (old !== pair && old.connections.size === 0) drop(other);
    }
    return pair;
  }

  const isLeaving = ({ reader }) => reader.replica?.getValue("leaving") === true;

  function drop(source) {
    const pair = servers.get(source);
    servers.delete(source);
    pair.reader.close();
  }

  /**
   * The state with as many of its films as `MAX_STATE_BYTES` takes, the first ones: the store shares one message with
   * what a server asks, and a film left out is still held.
   *
   * @param {{ metrics: object, holds: object[] }} state
   * @returns {{ metrics: object, holds: object[] }}
   */
  function fit(state) {
    const text = JSON.stringify(state);
    const bytes = bytesOf(text);
    let line = null;
    let fitted = state;
    if (bytes > MAX_STATE_BYTES) {
      const { holds } = state;
      let kept = holds.length;
      let size = bytes;
      while (size > MAX_STATE_BYTES && kept > 0) {
        kept -= 1;
        // The film, and the comma before it unless it is the first.
        size -= bytesOf(JSON.stringify(holds[kept])) + (kept > 0 ? 1 : 0);
      }
      fitted = { ...state, holds: holds.slice(0, kept) };
      line = `[tunnel] state left out films=${holds.length - kept} bytes=${bytes}`;
    }
    if (line !== null && line !== leftOut) log(line);
    leftOut = line;
    return fitted;
  }

  /** The pair that holds this connection, or undefined. */
  const pairOf = (connection) => [...servers.entries()].find(([, pair]) => pair.connections.has(connection));

  return {
    /**
     * An event of a store has arrived on a tunnel connection.
     *
     * @param {{ send: (event: object) => void, close: () => void }} connection - One object per WebSocket.
     * @param {{ source: string, type: string, subject: string, data: unknown[] }} event - Checked by the contract.
     */
    receive(connection, event) {
      let pair = servers.get(event.source);
      if (!pair?.connections.has(connection)) {
        // The proxy's store leaves a connection only after the server's own has arrived on it.
        if (event.type !== "server.sync") return;
        pair ??= begin(event.source);
        pair.connections.add(connection);
        pair.reader.connected(connection);
        pair.writer.attach(connection);
      }
      if (event.type === "proxy.sync") pair.writer.receive(connection, event);
      else pair.reader.receive(connection, event);
    },

    /** A tunnel connection has closed. */
    disconnected(connection) {
      const [source, pair] = pairOf(connection) ?? [];
      if (!pair) return;
      pair.connections.delete(connection);
      pair.writer.detach(connection);
      pair.reader.disconnected(connection);
      if (pair.connections.size === 0 && servers.size > 1) drop(source);
    },

    /**
     * What this proxy says of itself now (`transport/proxy-state.js`).
     *
     * @param {{ metrics: object, holds: object[] }} state
     */
    setState(state) {
      own.state = fit(state);
      for (const pair of servers.values()) say(pair, "state", own.state);
    },

    /**
     * The address the router mapped to this proxy.
     *
     * @param {{ externalIp: string | null, externalPort: number, protocol: string }} endpoint
     */
    setEndpoint(endpoint) {
      own.endpoint = endpoint;
      for (const pair of servers.values()) say(pair, "endpoint", endpoint);
    }
  };
}
