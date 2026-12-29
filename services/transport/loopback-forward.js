/**
 * @file The one place a relayed request becomes an HTTP call to the proxy's own
 * Fastify server on 127.0.0.1.
 *
 * Every forwarded request arrives at the local server from the loopback
 * address, so routes that trust loopback callers (`/encode-input/*`, `/media`)
 * would accept it. The path allowlist and the body cap here keep a relayed
 * request to the routes the browser uses and to a bounded size, and both are
 * checked before any connection is opened.
 */

import diagnosticsChannel from "node:diagnostics_channel";

import { Agent } from "undici";

/** Max size of a request body, in bytes (32 MiB), both over a data channel and to the HTTP server. */
export const MAX_REQUEST_BODY_BYTES = 32 * 1024 * 1024;

/**
 * The routes the browser uses: /api/*, /stream, /transcode/*, /health, /healthz.
 * See docs/browser-proxy-contract.md.
 */
const PATH_ALLOWLIST_RE = /^(?:\/api\/|\/stream(?:$|\?)|\/?transcode\/|\/health(?:z)?(?:$|\?))/;

// Route availability and caller cancellation determine media request lifetime:
// a held segment request waits for ffmpeg as long as the route says, so undici
// must not cut it off with its default 300 s header or body timeout.
const loopbackDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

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
 * @param {Record<string, string>} [request.headers]
 * @param {string | Buffer | null} [request.body]
 * @param {AbortSignal} request.signal
 * @param {(bytesBefore: number) => void} [request.onConnection] told the bytes the
 *   call's connection had carried before its answer
 * @returns {Promise<Response>}        the undici fetch Response, unread
 */
export async function forwardToLoopback({ port, requestId, method, path, query, headers, body, signal, onConnection }) {
  if (!isValidRequestPath(path)) throw new LoopbackRefusal("Invalid request path.");
  if (body != null && Buffer.byteLength(body) > MAX_REQUEST_BODY_BYTES) {
    throw new LoopbackRefusal("Request body too large.");
  }
  if (onConnection) callsInFlight.set(requestId, onConnection);
  try {
    return await fetch(`http://127.0.0.1:${port}${path}${query ? `?${query}` : ""}`, {
      method,
      headers: {
        ...(headers ?? {}),
        host: `127.0.0.1:${port}`,
        "x-ttv-forwarded-request-id": requestId
      },
      body: body != null ? body : undefined,
      redirect: "manual",
      dispatcher: loopbackDispatcher,
      signal
    });
  } finally {
    if (callsInFlight.get(requestId) === onConnection) callsInFlight.delete(requestId);
  }
}
