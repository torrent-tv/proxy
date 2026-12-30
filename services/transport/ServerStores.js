/**
 * @file What the proxy says of itself to each server process, written to a store of its own, and what each server
 * process says to the proxy, read from the server's store.
 *
 * A server process is the one writer of `server.sync`: `leaving`, that it is being replaced, `offers`, the offers of the
 * pages that connect to this proxy through it, and `questions`, the files it asks about. The proxy is the only writer of
 * `proxy.sync`: `state`, what it says of itself, `endpoint`, the address its router mapped, `answers`, the answer to each
 * of those offers, and `verdicts`, the answer to each question. What is in the store is what was last said, so nothing
 * remembers it beside, and a connection that comes back gets what changed.
 *
 * The peer connections are not made here: an offer is handed to whoever owns them (`takeOffer`), which also owns the
 * answer, and is told when no server lists an offer any more (`offerGone`). A question is put once to whoever knows
 * what this host can serve (`verdictOn`), and its verdict stands while the question does.
 *
 * AN ANSWER THAT THE STORE WOULD NOT TAKE IS LEFT OUT ALONE. The page chooses what the library writes into the answer
 * to its offer (`a=mid`, the media lines), and `answers` is written whole, so one such answer would keep the answers
 * to every other page out too. Each is checked by itself, against the contract and `MAX_SIGNAL_BYTES`; one written
 * before and refused now is removed.
 *
 * ONE PAIR OF STORES FOR EACH SERVER PROCESS, known by the `source` of its events. Every tunnel connection to that
 * process carries the same two stores. A pair is made at the process's first `server.sync`, so nothing of the proxy
 * leaves a connection before the server has registered it, after its proof. A pair whose last connection has closed
 * is kept while it is the only one, and dropped when another process has a pair.
 *
 * Every fact read here has been checked against the contract by the replica (`contract/replica.js`).
 */

import { MAX_SIGNAL_BYTES, MAX_STATE_BYTES } from "../../contract/bounds.js";
import { bytesOf } from "../../contract/envelope.js";
import { escapeLogLine } from "../../utils/logger.js";

/**
 * @param {{
 *   createReader: typeof import("../../contract/replica.js").createReader,
 *   createWriter: typeof import("../../contract/replica.js").createWriter,
 *   log: (line: string) => void,
 *   now: () => number,
 *   onLeaving: (connections: object[]) => void,
 *   takeOffer: (offer: import("./webrtc-manager.js").Offer) => import("./webrtc-manager.js").Answer | null,
 *   offerGone: (offerId: string) => void,
 *   verdictOn: (mediaInfo: object) => { copy: number[], transcode: number[] } | null
 * }} parts - `onLeaving` gets the connections of a server process that is being replaced.
 */
export function createServerStores({ createReader, createWriter, log, now, onLeaving, takeOffer, offerGone, verdictOn }) {
  /**
   * @typedef {object} Pair
   * @property {object} reader - The replica of the server's store.
   * @property {object} writer - The proxy's store for that server process.
   * @property {Set<object>} connections
   * @property {Set<string>} offered - The ids of the offers this process lists.
   */
  /** @type {Map<string, Pair>} By the server process's `source`. */
  const servers = new Map();
  /** The last value of each fact of the proxy's: the only copy, from which a new pair is filled. */
  const own = { state: undefined, endpoint: undefined };
  /** The last line about films left out of `state`: the same description is not reported twice. */
  let leftOut = null;
  /** The answers that wait for the write at the end of this turn of the event loop. @type {Map<string, object>} */
  const due = new Map();
  /** The offers, listed by a server, whose answer has been left out and said so. @type {Set<string>} */
  const refusedAnswers = new Set();

  /**
   * Whether an answer may be in `answers` of a pair. One that may not is named in one line.
   *
   * @param {Pair} pair
   * @param {string} id - The offer's.
   * @param {import("./webrtc-manager.js").Answer} answer
   */
  function isTaken({ writer }, id, answer) {
    const bytes = bytesOf(JSON.stringify(answer));
    const reason = writer.refusalOfValue("answers", { [id]: answer }) ?? (bytes > MAX_SIGNAL_BYTES ? "size" : null);
    if (reason === null) return true;
    if (!refusedAnswers.has(id)) log(`[webrtc] Session ${id.slice(0, 8)}: answer left out reason=${reason} bytes=${bytes}`);
    refusedAnswers.add(id);
    return false;
  }

  /** Writes a fact of a pair's store when it differs from the value there. */
  function say({ writer }, fact, value) {
    if (value !== undefined && JSON.stringify(writer.store.getValue(fact)) !== JSON.stringify(value)) writer.set(fact, value);
  }

  /**
   * @param {string} source
   * @returns {Pair}
   */
  function begin(source) {
    const pair = { connections: new Set(), offered: new Set() };
    pair.writer = createWriter({ type: "proxy.sync", log, now });
    pair.reader = createReader({
      type: "server.sync",
      log,
      now,
      // `leaving` is read as a state, at the two moments when it can begin to concern a connection: when it
      // becomes true, and when a connection that joins late has caught up.
      onChange: (facts) => {
        if (facts.includes("leaving") && isLeaving(pair)) onLeaving([...pair.connections]);
        if (facts.includes("offers")) reconcile(pair, pair.reader.replica.getValue("offers"));
        if (facts.includes("questions")) answerQuestions(pair, pair.reader.replica.getValue("questions"));
      },
      // A store that another replaces, or that is refused, lists nothing and asks nothing any more.
      onReplaced: () => forget(pair),
      onRefused: () => forget(pair),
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
    tellGone(pair.offered);
  }

  /** Says of each of these offers that is in no server's list that it is gone. */
  function tellGone(ids) {
    for (const id of ids) {
      if ([...servers.values()].some(({ offered }) => offered.has(id))) continue;
      refusedAnswers.delete(id);
      offerGone(id);
    }
  }

  /**
   * A server's list of offers as it is now: the ones that are gone first, so that the owner of the peers knows which
   * may be closed to make room, then each one listed, and the answers to them.
   *
   * @param {Pair} pair
   * @param {Record<string, import("./webrtc-manager.js").Offer> | undefined} offers
   */
  function reconcile(pair, offers = {}) {
    const left = [...pair.offered].filter((id) => !Object.hasOwn(offers, id));
    pair.offered = new Set(Object.keys(offers));
    tellGone(left);
    const answers = {};
    for (const [id, offer] of Object.entries(offers)) {
      const answer = takeOffer(offer);
      if (answer && isTaken(pair, id, answer)) answers[id] = answer;
    }
    say(pair, "answers", answers);
  }

  /** @param {Pair} pair */
  function forget(pair) {
    reconcile(pair, {});
    answerQuestions(pair, {});
  }

  /**
   * What this host can serve of a file it is told about, or null when it cannot say.
   *
   * @param {string} id - The question's.
   * @param {object} question
   */
  function verdictFor(id, question) {
    try {
      return verdictOn(question) ?? null;
    } catch (error) {
      log(`[sync] question failed id=${id.slice(0, 8)} error=${escapeLogLine(error?.message ?? error)}`);
      return null;
    }
  }

  /**
   * A server's questions as they are now: a verdict for each, computed for the new ones only.
   *
   * @param {Pair} pair
   * @param {Record<string, object> | undefined} questions
   */
  function answerQuestions(pair, questions = {}) {
    const known = pair.writer.store.getValue("verdicts") ?? {};
    say(pair, "verdicts", Object.fromEntries(Object.entries(questions)
      .map(([id, question]) => [id, Object.hasOwn(known, id) ? known[id] : verdictFor(id, question)])));
  }

  /** One write of `answers` for all that came in one turn: the fact is written whole, and candidates come in groups. */
  function writeDue() {
    for (const pair of servers.values()) {
      const listed = [...due].filter(([id]) => pair.offered.has(id));
      if (listed.length === 0) continue;
      const answers = { ...pair.writer.store.getValue("answers") };
      // An answer that is refused now does not stay as it was written before.
      for (const [id, answer] of listed) {
        if (isTaken(pair, id, answer)) answers[id] = answer;
        else delete answers[id];
      }
      say(pair, "answers", answers);
    }
    due.clear();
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
     * The answer to an offer as it is now. It goes to each server process that lists the offer.
     *
     * @param {string} offerId
     * @param {import("./webrtc-manager.js").Answer} answer
     */
    setAnswer(offerId, answer) {
      if (due.size === 0) setImmediate(writeDue);
      due.set(offerId, answer);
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
