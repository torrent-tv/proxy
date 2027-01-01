/**
 * @file The one place a relayed request becomes an HTTP call to the proxy's own
 * Fastify server.
 *
 * Every forwarded request arrives at the local server from the loopback
 * address, so routes that trust loopback callers (`/encode-input/*`, `/media`)
 * would accept it. The path allowlist here keeps a relayed request to the routes
 * the browser uses, and it is checked before the server is called.
 *
 * A request is resolved and its headers are checked once, before the way of the
 * call is chosen, and both ways are given the same address and headers.
 *
 * The call is a new message: the headers about a connection or about the framing
 * of a body are not passed on to it, and `host` and the request id are the
 * proxy's own.
 *
 * A `GET` under `/transcode/` may cross no connection: given `callInProcess`,
 * the server's own in-process call answers it, so bytes this thread already
 * holds are not sent through the kernel to the same thread. `/stream` keeps the
 * connection: it writes views of shared piece memory and frees a piece when the
 * write's callback comes, and an in-process response passes a view on without a
 * copy and calls back at once.
 */

import diagnosticsChannel from "node:diagnostics_channel";
import { validateHeaderValue } from "node:http";

import { Agent } from "undici";

/**
 * The routes the browser uses: /api/*, /stream, /transcode/*, /health, /healthz.
 * See docs/browser-proxy-contract.md.
 */
const PATH_ALLOWLIST_RE = /^(?:\/api\/|\/stream(?:$|\?)|\/?transcode\/|\/health(?:z)?(?:$|\?))/;

// Route availability and caller cancellation determine media request lifetime:
// a held segment request waits for ffmpeg as long as the route says, so undici
// must not cut it off with its default 300 s header or body timeout.
const loopbackDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

// RFC 9110 section 7.6.1: an intermediary does not pass on what is about one
// connection. The last three are about the body the page sent, which this call
// states for itself.
const NOT_FORWARDED_HEADERS = new Set([
  "connection",
  "proxy-connection",
  "keep-alive",
  "te",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "trailer",
  "expect"
]);

/**
 * The headers of a relayed request that go on to the local server. `host` and
 * the request id are left out in any spelling: the proxy writes its own.
 *
 * @param {Record<string, string>} [headers]
 * @returns {Record<string, string>}
 */
function endToEndHeaders(headers) {
  const entries = Object.entries(headers ?? {});
  const listed = new Set(
    entries
      .filter(([name]) => name.toLowerCase() === "connection")
      .flatMap(([, value]) => value.split(",").map((part) => part.trim().toLowerCase()))
  );
  return Object.fromEntries(
    entries.filter(([name]) => {
      const lower = name.toLowerCase();
      return !(
        NOT_FORWARDED_HEADERS.has(lower) ||
        listed.has(lower) ||
        lower === "host" ||
        lower === "x-ttv-forwarded-request-id"
      );
    })
  );
}

/**
 * The headers the local server is given, whichever way the call goes. Throws for
 * a name or a value HTTP does not allow: `Headers` refuses names and joins two
 * spellings, `validateHeaderValue` also refuses the control characters that
 * `Headers` lets through and `fetch` refuses only when it sends.
 *
 * @param {{ port: number, requestId: string, headers?: Record<string, string> }} request
 * @returns {Headers}
 */
function headersOfCall({ port, requestId, headers }) {
  const sent = new Headers(endToEndHeaders(headers));
  sent.set("host", `127.0.0.1:${port}`);
  sent.set("x-ttv-forwarded-request-id", requestId);
  for (const [name, value] of sent) validateHeaderValue(name, value);
  return sent;
}

/**
 * The calls in flight that asked what their connection had carried, by request id.
 *
 * @type {Map<string, (bytesBefore: number) => void>}
 */
const callsInFlight = new Map();

// `fetch` does not say which socket a call used; undici publishes it as it sends
// the headers, before any byte of this call's answer is read from it.
diagnosticsChannel.subscribe("undici:client:sendHeaders", ({ headers, socket }) => {
  const requestId = /\r\nx-ttv-forwarded-request-id: ([^\r\n]*)\r\n/.exec(headers)?.[1];
  try {
    callsInFlight.get(requestId)?.(socket.bytesRead);
  } catch {
    // A throw here would be rethrown by the channel as an uncaught error; the call goes on.
  }
});

/**
 * The path and query the local server is given, or null when the path is
 * refused. The path is checked as written and as the URL parser resolves it: the
 * parser reads `%2e` as a dot, so the server can get another path than the text
 * names. The way of the call is chosen by this address, and both ways are given it.
 *
 * @param {unknown} path
 * @param {string} [query] without the leading "?"
 * @returns {string | null}
 */
function resolveAddress(path, query) {
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("..") || !PATH_ALLOWLIST_RE.test(path)) {
    return null;
  }
  const { pathname, search } = new URL(`http://127.0.0.1${path}${query ? `?${query}` : ""}`);
  return PATH_ALLOWLIST_RE.test(pathname) ? pathname + search : null;
}

/**
 * True when `path` is an absolute, traversal-free path on a browser route.
 *
 * @param {unknown} path
 * @returns {boolean}
 */
export function isValidRequestPath(path) {
  return resolveAddress(path) !== null;
}

/** Also recognize an encoded or normalized alias of the private diagnostic
 * endpoint before the data channel can admit trace metadata for it. */
export function isTraceCheckpointAddress(path, query) {
  try {
    const address = resolveAddress(path, query);
    return address !== null && decodeURIComponent(address.split("?", 1)[0]) === "/api/trace-checkpoint";
  } catch {
    return false;
  }
}

/** Thrown before any connection is opened when a request is refused. */
export class LoopbackRefusal extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "LoopbackRefusal";
  }
}

// The statuses for which `fetch` gives no body.
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/**
 * The body of an in-process answer: the route's own chunks, without a copy, read
 * only when asked for. A cancellation destroys the route's stream, also before
 * the first read and while a read waits.
 *
 * @param {import("node:stream").Readable} stream
 * @returns {ReadableStream}
 */
function bodyOf(stream) {
  stream.on("error", () => {}); // the reader is told by its read; an error before the first read has no other listener
  const chunks = stream[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel() { stream.destroy(); }
  }, { highWaterMark: 0 });
}

/**
 * Answer one `GET` by the web server's own in-process call.
 *
 * @param {object} request
 * @param {string} request.address    the resolved path and query
 * @param {Headers} request.headers
 * @param {AbortSignal} request.signal
 * @param {(options: object) => Promise<any>} request.callInProcess
 * @returns {Promise<{ status: number, headers: Headers, body: ReadableStream | null }>}
 */
async function answerInProcess({ address, headers, signal, callInProcess }) {
  signal.throwIfAborted(); // light-my-request throws outside the call for a signal already aborted
  const left = new AbortController();
  const answer = await callInProcess({
    method: "GET",
    url: address,
    headers: Object.fromEntries(headers),
    payloadAsStream: true,
    signal: AbortSignal.any([signal, left.signal])
  });
  const stream = answer.stream();
  // Tells the route that the reader stopped: without it a cancelled body leaves the route's stream open.
  stream.once("close", () => { if (!stream.readableEnded) left.abort(); });
  const answered = new Headers();
  for (const [name, value] of Object.entries(answer.headers)) {
    for (const one of [value].flat()) answered.append(name, one);
  }
  return {
    status: answer.statusCode,
    headers: answered,
    body: NULL_BODY_STATUSES.has(answer.statusCode) ? null : bodyOf(stream)
  };
}

/**
 * Forward one relayed request to the local proxy server.
 *
 * @param {object} request
 * @param {number} request.port        local Fastify port
 * @param {string} request.requestId   sent as x-ttv-forwarded-request-id
 * @param {string} request.method
 * @param {string} request.path
 * @param {string} [request.query]     without the leading "?"
 * @param {Record<string, string>} [request.headers]  passed on but for those about
 *   a connection or the framing, `host` and the request id
 * @param {string | Buffer | null} [request.body]
 * @param {AbortSignal} request.signal
 * @param {(bytesBefore: number) => void} [request.onConnection] told the bytes the
 *   call's connection had carried before its answer; not called for an answer
 *   that crossed no connection
 * @param {(options: object) => Promise<any>} [request.callInProcess] the web
 *   server's in-process call (Fastify `inject`), used for a `GET` under
 *   `/transcode/`
 * @returns {Promise<{ status: number, headers: Headers, body: ReadableStream | null }>}
 *   the answer, unread
 */
export async function forwardToLoopback({
  port, requestId, method, path, query, headers, body, signal, onConnection, callInProcess, delivery, deliveryForwarding
}) {
  const address = resolveAddress(path, query);
  if (address === null) throw new LoopbackRefusal("Invalid request path.");
  const sent = headersOfCall({ port, requestId, headers });
  const inProcess = callInProcess && method === "GET" && body == null && address.startsWith("/transcode/");
  const routed = forward => delivery && deliveryForwarding ?
    deliveryForwarding.with(requestId, { address, method, kind: inProcess ? "in-process" : "loopback",
      observation: delivery.observation }, forward) : forward();
  if (inProcess) return routed(() => answerInProcess({ address, headers: sent, signal, callInProcess }));
  if (onConnection) callsInFlight.set(requestId, onConnection);
  try {
    return await routed(() => fetch(`http://127.0.0.1:${port}${address}`, {
      method,
      headers: sent,
      // As bytes: for text `fetch` would add a Content-Type of its own.
      body: typeof body === "string" ? Buffer.from(body) : (body ?? undefined),
      redirect: "manual",
      dispatcher: loopbackDispatcher,
      signal
    }));
  } finally {
    if (callsInFlight.get(requestId) === onConnection) callsInFlight.delete(requestId);
  }
}
