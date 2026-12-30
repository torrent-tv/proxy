/**
 * @file The one place a relayed request becomes an HTTP call to the proxy's own
 * Fastify server on 127.0.0.1.
 *
 * Every forwarded request arrives at the local server from the loopback
 * address, so routes that trust loopback callers (`/encode-input/*`, `/media`)
 * would accept it. The path allowlist here keeps a relayed request to the routes
 * the browser uses, and it is checked before any connection is opened.
 *
 * The call is a new message: the headers about a connection or about the framing
 * of a body are not passed on to it, and `host` and the request id are the
 * proxy's own.
 */

import diagnosticsChannel from "node:diagnostics_channel";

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
 * True when `path` is an absolute, traversal-free path on a browser route. It is
 * checked as written and as `fetch` resolves it: the URL parser reads `%2e` as a
 * dot, so the server can get another path than the text names.
 *
 * @param {unknown} path
 * @returns {boolean}
 */
export function isValidRequestPath(path) {
  return (
    typeof path === "string" &&
    path.startsWith("/") &&
    !path.includes("..") &&
    PATH_ALLOWLIST_RE.test(path) &&
    PATH_ALLOWLIST_RE.test(new URL(`http://127.0.0.1${path}`).pathname)
  );
}

/** Thrown before any connection is opened when a request is refused. */
export class LoopbackRefusal extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "LoopbackRefusal";
  }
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
 *   call's connection had carried before its answer
 * @returns {Promise<Response>}        the undici fetch Response, unread
 */
export async function forwardToLoopback({ port, requestId, method, path, query, headers, body, signal, onConnection }) {
  if (!isValidRequestPath(path)) throw new LoopbackRefusal("Invalid request path.");
  const forwarded = endToEndHeaders(headers);
  if (onConnection) callsInFlight.set(requestId, onConnection);
  try {
    return await fetch(`http://127.0.0.1:${port}${path}${query ? `?${query}` : ""}`, {
      method,
      headers: {
        ...forwarded,
        host: `127.0.0.1:${port}`,
        "x-ttv-forwarded-request-id": requestId
      },
      // As bytes: for text `fetch` would add a Content-Type of its own.
      body: typeof body === "string" ? Buffer.from(body) : (body ?? undefined),
      redirect: "manual",
      dispatcher: loopbackDispatcher,
      signal
    });
  } finally {
    if (callsInFlight.get(requestId) === onConnection) callsInFlight.delete(requestId);
  }
}
