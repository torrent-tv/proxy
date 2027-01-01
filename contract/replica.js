/**
 * @file Facts shared between two sides: a store with one writer, and the
 * replica the other side only reads. The library merges; this file keeps the
 * store to its one writer and refuses what does not belong in it.
 *
 * The only importer of TinyBase. A connection is any object with
 * `send({ type, subject, data })` and `close()`, neither of which throws: a
 * send that fails is the end of that connection. One that sends the stores of
 * files one after another has `inTurn(subject, answer, most, isAnew)` too: a
 * question to such a store is handed to it and `answer` sends the answer when
 * called. No more than `most` questions of the store are to wait for that, and
 * one that `isAnew` ends the waiting of those before it.
 */

import { createMergeableStore } from "tinybase/min/mergeable-store";
import { createMiddleware } from "tinybase/min/middleware";
import { createCustomSynchronizer } from "tinybase/min/synchronizers";

import { bytesOf, logText, MAX_FRAMED_EVENT_BYTES, MAX_MESSAGE_BYTES } from "./envelope.js";
import { validateFact } from "./validators.js";

/** The library's plain store, which nothing merges: for the facts that one program keeps to itself, as the page does. */
export { createStore } from "tinybase/min/store";

/** Records in one table. Chosen. */
export const MAX_RECORDS = 10_000;
/** Bytes of one text of a record, in UTF-8: the proxy's `CHAPTER_LIMITS.textBytes`. */
export const MAX_TEXT_BYTES = 8_192;

/** The lifetime of the site's certificate, 90 days: a page whose clock is further off cannot load. */
const CLOCK_TOLERANCE_SECONDS = 90 * 24 * 60 * 60;
/** The longest a timer takes: a question ends with its answer or with its connection. */
const REQUEST_TIMEOUT_SECONDS = 2_147_483;
/** Each synchronizer has exactly one other side, so its name says nothing. */
const OTHER_SIDE = "other";
/** Kept free in a first answer for the envelope and, beside records, for the store's values. Chosen. */
const RESERVED_BYTES = 4_096;
/** Characters of a `source` in a line: `/proxies/` and a proxy id of 200, the length the server's log lines give an id. */
const MAX_LOGGED_SOURCE_CHARACTERS = "/proxies/".length + 200;
/** What the library puts before the JSON text of an object. */
const JSON_MARK = "\uFFFD";
/** Arrays and objects around a cell in the library's largest message: the body, then a stamp and what it stamps for the tables, a table and a row, and the cell's stamp. */
const MAX_NESTING = 8;
/** As long as every stamp of the library. */
const STAMP = "0".repeat(16);
/** What the library calls an answer: the second element of its message, where a question has its own number. */
const ANSWER = 0;
/** The library's number of the question for the hashes; those for what differs are its numbers from 4 on. */
const HASHES_QUESTION = 1;
/** What a save sends, by the library's number: the hashes when it begins to save by itself, and then each change. */
const SAVES = new Set([2, 3]);
const FIRST_DIFF_QUESTION = 4;
/**
 * The questions about one store that a page's synchronizer can have without an answer at once. It compares its replica
 * with the writer's store twice at the most at a time: once as its loading starts (TinyBase 10.1.0,
 * `synchronizers/index.js`, `getPersisted` to `getChangesFromOtherStore`), and once for the content hashes that a writer
 * sends as it is attached (`registerReceive`, message 2). Each comparison asks its next question only after the answer to
 * the one before (`pullChanges` awaits each `request`).
 *
 * A replica asks for the hashes once, before its other questions (`getPersisted` of a load that begins once, on a channel
 * whose messages come each in a task of its own). So that question says that the page began anew with the store: those of
 * the store that still wait are of a replica that is gone, and are dropped for it.
 */
const MAX_PAGE_QUESTIONS = 2;
/** Questions without an answer that are known for one connection. Chosen. */
const MAX_OPEN_QUESTIONS = 1_000;
/** The errors of a schema that say a value is too large, and not that it is wrong. */
const SIZE_KEYWORDS = new Set(["maxLength", "maxItems", "maxProperties"]);

/** The methods that read, of a store or a replica: whoever holds one cannot write with it. */
const READING = [
  "getContent", "getMergeableContent",
  "getValues", "getValueIds", "getValue", "hasValue",
  "getTables", "getTableIds", "getTable", "hasTable", "getRowCount", "getRowIds", "getRow", "hasRow", "getCell", "hasCell"
];

const createMergeable = (now) => createMergeableStore(crypto.randomUUID(), now, CLOCK_TOLERANCE_SECONDS);
const readOnly = (store) => Object.freeze(Object.fromEntries(READING.map((name) => [name, store[name]])));

/** One fact as the library sends it in an answer: with its stamp, an object as marked JSON text. */
const stamped = (value) => [typeof value === "object" ? JSON_MARK + JSON.stringify(value) : value, STAMP];
/** One member of the object that carries it: a comma in place of the two braces. */
const memberBytes = (name, content) => bytesOf(JSON.stringify({ [name]: content })) - 1;
const valueBytes = (name, value) => memberBytes(name, stamped(value));
/** Of a row the library stamps the cells, not the row. */
const recordBytes = (key, record) =>
  memberBytes(key, [Object.fromEntries(Object.entries(record).map(([cell, value]) => [cell, stamped(value)]))]);

const isEmpty = (object) => Object.keys(object).length === 0;
const reasonOf = ({ keyword }) => (SIZE_KEYWORDS.has(keyword) ? "size" : "schema");
/** In JSON a deletion arrives as `null`. */
const isDeleted = (value) => value === undefined || value === null;

/** The facts that are maps by an id, each with the member of an entry that carries the same id. */
const ID_MEMBERS = new Map([["server.sync/offers", "id"], ["proxy.sync/answers", "offerId"]]);

/** Why a value may not be this fact of the store's type, or null. */
function refusedValue(type, name, value) {
  // `<table>/` is how the validators name the rows of a table, and no value has that name.
  const error = name.includes("/") ? { path: "", keyword: "additionalProperties" } : validateFact(type, name, value);
  if (!error) {
    // JSON Schema cannot state that an entry's name equals a member of it, and whoever goes by one of the two loses it.
    const member = ID_MEMBERS.get(`${type}/${name}`);
    return member && Object.entries(value).some(([id, entry]) => entry[member] !== id) ? "schema" : null;
  }
  if (error.path === "" && error.keyword === "additionalProperties") return "foreign";
  return isDeleted(value) ? "deleted" : reasonOf(error);
}

/** Whether the store's type has this table: any other name is an additional property. */
function hasTable(type, table) {
  const error = validateFact(type, `${table}/`, {});
  return !(error?.path === "" && error.keyword === "additionalProperties");
}

/** Why a row may not be a record of this table, or null. */
function refusedRecord(type, table, record) {
  if (isDeleted(record)) return "deleted";
  const cells = Object.values(record);
  if (cells.some(isDeleted) || cells.length === 0) return "deleted";
  const error = validateFact(type, `${table}/`, record);
  if (error) return error.keyword === "additionalProperties" && error.path.lastIndexOf("/") === 0 ? "foreign" : reasonOf(error);
  const isTooLong = cells.some((cell) => Object.values(cell).some((text) => typeof text === "string" && bytesOf(text) > MAX_TEXT_BYTES));
  return isTooLong ? "size" : null;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNumber = (value) => typeof value === "number";
/** An object whose members all have a form. */
const isObjectOf = (isMember) => (value) => isObject(value) && Object.values(value).every(isMember);
/** What the library stamps: an array of the thing alone, or of it and its stamp. */
const isStamped = (isThing) => (value) =>
  Array.isArray(value) && isThing(value[0]) && (value.length === 1 || (value.length === 2 && typeof value[1] === "string"));
const isPair = (isFirst, isSecond) => (value) =>
  Array.isArray(value) && value.length === 2 && isFirst(value[0]) && isSecond(value[1]);

const isValues = isStamped(isObjectOf(isStamped(() => true)));
/** Tables of rows, and a row is stamped like the values. */
const isTables = isStamped(isObjectOf(isStamped(isObjectOf(isValues))));

/** The form of the answer to each question that a reader asks, by the library's number of the question. */
const ANSWER_FORMS = new Map([
  [1, isPair(isNumber, isNumber)],
  [4, isPair(isTables, isObjectOf(isNumber))],
  [5, isPair(isTables, isObjectOf(isObjectOf(isNumber)))],
  [6, isTables],
  [7, isValues]
]);

/**
 * The questions without an answer by connection, each the library's number of the question by its request id. An
 * honest writer may still answer a replica that was dropped, so they outlive the replica that asked.
 *
 * @type {WeakMap<object, Map<string, number>>}
 */
const openQuestions = new WeakMap();

/** Remember a question. */
function noteQuestion(connection, requestId, question) {
  const questions = openQuestions.get(connection) ?? new Map();
  openQuestions.set(connection, questions);
  if (questions.size >= MAX_OPEN_QUESTIONS) questions.delete(questions.keys().next().value);
  questions.set(requestId, question);
}

/**
 * Throws for an answer that nobody asked for, or whose form is that of another question's: the library takes any
 * form for any question, and applies some unchecked.
 */
function checkAnswer(connection, requestId, body) {
  const questions = openQuestions.get(connection);
  const isForm = ANSWER_FORMS.get(questions?.get(requestId));
  if (!isForm) throw new Error("answer to no question");
  questions.delete(requestId);
  if (!isForm(body)) throw new Error("answer of another form");
}

/**
 * Throws for a body that the library cannot decode: a marked text that is no JSON, or an object nested so deep
 * that writing it as JSON overflows the stack. The library applies a change after the first synchronization in a
 * promise that nobody awaits, so what it throws there ends the process. With {@link checkAnswer} nothing is left
 * that it throws on.
 */
function checkBody(body, nesting = 1) {
  if (typeof body === "string" && body.startsWith(JSON_MARK)) JSON.parse(body.slice(JSON_MARK.length));
  if (body === null || typeof body !== "object") return;
  if (nesting > MAX_NESTING) throw new Error("nested too deep");
  for (const inner of Object.values(body)) checkBody(inner, nesting + 1);
}

/** A record's key is a safe integer, as JSON writes it. */
const isRecordKey = (key) => Number.isSafeInteger(Number(key)) && String(Number(key)) === key;

/** Native versions of cue cells, without disclosing their values or content hashes. */
export function cueRecordStamps(store) {
  const records = store.getMergeableContent?.()?.[0]?.[0]?.cues?.[0];
  const stamps = new Map();
  for (const [row, record] of Object.entries(records ?? {})) {
    const stamp = record?.[0]?.cue?.[1];
    if (isRecordKey(row) && Number(row) >= 0 && typeof stamp === "string" && /^[-0-9A-Z_a-z]{16}$/.test(stamp)) {
      stamps.set(Number(row), stamp);
    }
  }
  return stamps;
}

/**
 * The first fact of a change that may not be in the store.
 *
 * @param {string} type
 * @param {[object, object]} change - Tables and values, as the library hands them over.
 * @param {object} store - Where the change goes.
 * @param {(fact: string) => void} onEmpty - Gets each new record that has no cell.
 * @returns {{ fact: string, reason: string } | null}
 */
function refusedChange(type, [tables, values], store, onEmpty) {
  for (const [fact, value] of Object.entries(values)) {
    const reason = refusedValue(type, fact, value);
    if (reason) return { fact, reason };
  }
  for (const [table, rows] of Object.entries(tables)) {
    if (!hasTable(type, table)) return { fact: table, reason: "foreign" };
    if (isDeleted(rows)) return { fact: table, reason: "deleted" };
    let count = store.getRowCount(table);
    for (const [key, record] of Object.entries(rows)) {
      // The key itself stays out of the refusal: it may have any length.
      if (!isRecordKey(key)) return { fact: table, reason: "schema" };
      const isKnown = store.hasRow(table, key);
      if (record && isEmpty(record)) {
        // A record that arrives a second time has no cell left that is newer.
        if (!isKnown) onEmpty(`${table}/${key}`);
        continue;
      }
      const reason = refusedRecord(type, table, record);
      if (reason) return { fact: `${table}/${key}`, reason };
      if (!isKnown) count += 1;
      if (count > MAX_RECORDS) return { fact: `${table}/${key}`, reason: "size" };
    }
  }
  return null;
}

/**
 * The library's synchronizer between a store and one connection.
 *
 * @returns {{ synchronizer: object, receive: (data: unknown[]) => void, unsent: () => Promise<unknown> | null, close: () => void }}
 */
function bind(store, type, subject, connection, onError) {
  /** Saves that have been sent. */
  let sent = 0;
  let take;
  let failPending;
  const synchronizer = createCustomSynchronizer(
    store,
    (_to, requestId, message, body) => {
      if (ANSWER_FORMS.has(message)) noteQuestion(connection, requestId, message);
      if (SAVES.has(message)) sent += 1;
      connection.send({ type, subject, data: [requestId, message, body] });
    },
    (receive, onFailure) => {
      take = receive;
      failPending = onFailure;
    },
    () => {},
    REQUEST_TIMEOUT_SECONDS,
    undefined,
    undefined,
    onError
  );
  return {
    synchronizer,
    receive: ([requestId, message, body]) => take(OTHER_SIDE, requestId, message, body),
    // The library runs one save after another, so the second change of a turn of the event loop waits for the first one's
    // promises. What is given to its queue now runs when they are through, also when one of them failed.
    unsent: () => (synchronizer.getStats().saves > sent ? synchronizer.schedule(() => {}) : null),
    close() {
      // Questions without an answer hold a timer and keep `destroy` waiting.
      failPending(new Error("the connection ended"));
      void synchronizer.destroy();
    }
  };
}

/**
 * The writer's side of a store. It sends and answers and never loads, so no
 * message of a reader changes it. A fact that a reader would refuse is not
 * written: the call returns false and one line says why.
 *
 * @param {{ type: string, log: (line: string) => void, now?: () => number }} options
 */
export function createWriter({ type, log, now }) {
  const store = createMergeable(now);
  const id = crypto.randomUUID();
  const bindings = new Map();
  // An empty reader gets the whole store in one answer, and only a material store may be sent in frames.
  const limit = (type === "material.sync" ? MAX_FRAMED_EVENT_BYTES : MAX_MESSAGE_BYTES) - RESERVED_BYTES;
  const held = { values: 0, records: 0 };

  /** Write a fact that nothing speaks against, if the first answer has room for it. */
  const put = (kind, fact, refusal, addedBytes, write) => {
    const added = refusal ? 0 : addedBytes();
    const reason = refusal ?? (held[kind] + added > limit ? "size" : null);
    if (reason) {
      log(`[sync] left out type=${type} fact=${logText(fact)} reason=${reason}`);
      return false;
    }
    write();
    held[kind] += added;
    return true;
  };

  /** Why a record is refused for what it holds, whatever room the store has; null when it is not. */
  function refusalOf(table, key, record) {
    const row = String(key);
    if (!hasTable(type, table)) return "foreign";
    if (!isRecordKey(row)) return "schema";
    return refusedRecord(type, table, record)
      ?? (!store.hasRow(table, row) && store.getRowCount(table) >= MAX_RECORDS ? "size" : null);
  }

  return {
    store: readOnly(store),
    cueRecordStamps: () => cueRecordStamps(store),
    id,
    /** For who must know why before it writes; nothing is logged. */
    refusalOf,
    /** The same for a value: why it may not be this fact, whatever room the store has; null when it may. */
    refusalOfValue: (fact, value) => refusedValue(type, fact, value),
    /** The bounds of a record that this writer refuses beyond, for who looks before it writes. */
    maxRecords: MAX_RECORDS,
    maxTextBytes: MAX_TEXT_BYTES,
    set: (fact, value) => put(
      "values", fact, refusedValue(type, fact, value),
      () => valueBytes(fact, value) - (store.hasValue(fact) ? valueBytes(fact, store.getValue(fact)) : 0),
      () => store.setValue(fact, value)
    ),
    setRecord(table, key, record) {
      const row = String(key);
      const refusal = refusalOf(table, key, record);
      return put(
        "records", refusal === "foreign" && !hasTable(type, table) ? table : `${table}/${row}`, refusal,
        () => recordBytes(row, record) - (store.hasRow(table, row) ? recordBytes(row, store.getRow(table, row)) : 0),
        () => store.setRow(table, row, record)
      );
    },
    together(write) {
      store.transaction(() => { write(); });
    },
    /**
     * Whether a change that was written has still to be sent, for who has a message that must not come before it.
     *
     * @returns {Promise<unknown> | null} Null when all have been sent; else it ends when they have, or have failed.
     */
    unsent() {
      const waits = [...bindings.values()].map((binding) => binding.unsent()).filter(Boolean);
      return waits.length > 0 ? Promise.all(waits) : null;
    },
    attach(connection) {
      if (bindings.has(connection)) return;
      const binding = bind(store, type, id, connection);
      bindings.set(connection, binding);
      void binding.synchronizer.startAutoSave();
    },
    receive(connection, event) {
      if (event.subject !== id || !bindings.has(connection)) return;
      const answer = () => bindings.get(connection)?.receive(event.data);
      const [, message] = event.data;
      const isQuestion = message === HASHES_QUESTION || message >= FIRST_DIFF_QUESTION;
      // The answer to one question for the tables is the whole store. A connection that sends in turns holds the
      // question, so that a page that repeats it does not make the writer hold an answer for each.
      if (type === "material.sync" && isQuestion && connection.inTurn) {
        connection.inTurn(id, answer, MAX_PAGE_QUESTIONS, message === HASHES_QUESTION);
      } else answer();
    },
    detach(connection) {
      bindings.get(connection)?.close();
      bindings.delete(connection);
    }
  };
}

/**
 * The reader's side: the replica of one writer's current store of a type.
 *
 * With `subject` it reads that store and no other, and asks for it on every
 * connection: whoever named the store has attached it already. Without, the
 * store is the one that the writer's newest open connection speaks of.
 *
 * @param {{
 *   type: string, subject?: string, log: (line: string) => void, now?: () => number,
 *   onChange?: (facts: string[]) => void,
 *   onSynchronized?: (connection: object) => void,
 *   onReplaced?: (subject: string) => void,
 *   onRefused?: (refusal: { type: string, subject: string, source: string, fact: string, reason: string }) => void
 * }} options
 */
export function createReader({ type, subject: only, log, now, ...callbacks }) {
  /**
   * The open connections, oldest first, each with the store it speaks of while
   * a newer connection has another one.
   *
   * @type {Map<object, string | null>}
   */
  const open = new Map();
  /** The replica in use with its bindings by connection. */
  let current = null;
  /** The one store this reader was made for was refused, and is not asked for again. */
  let isOver = false;

  const newest = () => [...open.keys()].at(-1);

  /** The library would take an exception of the reader's own code for an error of the writer. */
  const call = (name, argument) => {
    try {
      callbacks[name]?.(argument);
    } catch (error) {
      log(`[sync] ${name} failed type=${type} error=${error?.message ?? error}`);
    }
  };

  const drop = () => {
    if (!current) return;
    const ended = [...current.bindings.values()];
    current.bindings.clear();
    current = null;
    for (const { binding } of ended) binding.close();
  };

  /** The first bad fact ends the replica, whole. Its writer is faulty or hostile, so its connections go too. */
  const refuse = (replica, fact, reason) => {
    if (current !== replica) return;
    const { subject, source } = replica;
    drop();
    log(`[sync] refused type=${type} source=${logText(source, MAX_LOGGED_SOURCE_CHARACTERS)} fact=${logText(fact)} reason=${reason}`);
    call("onRefused", { type, subject, source, fact, reason });
    if (type === "material.sync") {
      isOver = true;
      return;
    }
    const connections = [...open.keys()];
    open.clear();
    for (const connection of connections) connection.close();
  };

  const start = (subject, source) => {
    const isReplacing = current !== null;
    drop();
    const store = createMergeable(now);
    const replica = {
      subject, source, store, view: readOnly(store), bindings: new Map(),
      // Of the first synchronization, for its line.
      first: { isWritten: false, since: null, messages: 0, bytes: 0 }
    };
    current = replica;
    createMiddleware(store).addWillApplyChangesCallback((change) => {
      // The library takes a cell stamped too far ahead out of its record and reports that right after
      // the transaction, so only a record that came empty is still to be refused in a later microtask.
      const onEmpty = (fact) => queueMicrotask(() => refuse(replica, fact, "deleted"));
      const refusal = refusedChange(type, change, store, onEmpty);
      if (!refusal) return change;
      refuse(replica, refusal.fact, refusal.reason);
      return undefined;
    });
    const changed = new Set();
    store.addValueListener(null, (_store, name) => { changed.add(name); });
    store.addRowListener(null, null, (_store, table, key) => { changed.add(`${table}/${key}`); });
    store.addDidFinishTransactionListener(() => {
      // The callback above is not shown a table without a row, and the store keeps it.
      const foreign = Object.keys(store.getMergeableTableHashes()).find((table) => !hasTable(type, table));
      if (foreign !== undefined) refuse(replica, foreign, "foreign");
      const facts = [...changed];
      changed.clear();
      if (facts.length > 0 && current === replica) call("onChange", facts);
    });
    if (isReplacing) {
      log(`[sync] replaced type=${type} source=${logText(source, MAX_LOGGED_SOURCE_CHARACTERS)}`);
      call("onReplaced", subject);
    }
  };

  /** Read the current store over a connection as well. */
  const join = (connection) => {
    const replica = current;
    const { bindings, first, store, subject } = replica;
    if (bindings.has(connection)) return;
    const entry = { synchronized: false };
    // What the library leaves out it tells nobody else, before the first synchronization and after it.
    entry.binding = bind(store, type, subject, connection, (error) => {
      if (bindings.get(connection) === entry) refuse(replica, String(error?.message ?? error), "library");
    });
    bindings.set(connection, entry);
    first.since ??= performance.now();
    void entry.binding.synchronizer.startAutoLoad().then(() => {
      if (bindings.get(connection) !== entry) return;
      entry.synchronized = true;
      if (!first.isWritten) {
        first.isWritten = true;
        const rows = store.getTableIds().reduce((sum, table) => sum + store.getRowCount(table), 0);
        log(`[sync] first store=${subject} type=${type} ms=${Math.round(performance.now() - first.since)} ` +
          `messages=${first.messages} bytes=${first.bytes} rows=${rows}`);
      }
      call("onSynchronized", connection);
    });
  };

  if (only !== undefined) start(only);

  return {
    /** The reading methods of the replica, or null before the writer's first message and after a refusal. */
    get replica() {
      return current?.view ?? null;
    },
    get subject() {
      return current?.subject ?? null;
    },
    /** Whether the replica has caught up on the newest open connection. */
    get synchronized() {
      return current?.bindings.get(newest())?.synchronized ?? false;
    },
    connected(connection) {
      if (isOver) return;
      open.set(connection, null);
      if (only !== undefined) join(connection);
    },
    receive(connection, event) {
      const { subject, source, data } = event;
      const [requestId, message, body] = data;
      if (isOver || !open.has(connection) || (only !== undefined && subject !== only)) return;
      const isCurrent = subject === current?.subject;
      if (!isCurrent && connection !== newest()) {
        // A late message of a gone process does not bring its store back while a newer connection is open.
        open.set(connection, subject);
        return;
      }
      open.set(connection, null);
      if (!isCurrent) start(subject, source);
      current.source = source;
      try {
        checkBody(body);
        if (message === ANSWER) checkAnswer(connection, requestId, body);
      } catch (error) {
        refuse(current, error.message, "library");
        return;
      }
      if (!current.first.isWritten) {
        current.first.messages += 1;
        current.first.bytes += bytesOf(JSON.stringify(event));
      }
      join(connection);
      current.bindings.get(connection).binding.receive(data);
    },
    disconnected(connection) {
      const entry = current?.bindings.get(connection);
      current?.bindings.delete(connection);
      entry?.binding.close();
      open.delete(connection);
      const next = newest();
      const waiting = open.get(next);
      if (!waiting) return;
      open.set(next, null);
      if (waiting !== current?.subject) start(waiting, current?.source);
      join(next);
    },
    /** End the reading. The replica can still be read by whoever holds it. */
    close() {
      const ended = [...(current?.bindings.values() ?? [])];
      current?.bindings.clear();
      open.clear();
      for (const { binding } of ended) binding.close();
    }
  };
}
