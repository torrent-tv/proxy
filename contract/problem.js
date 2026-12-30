/**
 * @file The one form of an error answer, the problem details of RFC 9457, and its reading. The proxy and the server
 * write it and the page reads it. No text of a problem decides anything: one that somebody acts on has a name.
 *
 * Runs in Node and in the browser.
 */

import { MAX_MESSAGE_BYTES } from "./envelope.js";

/** The content type of a problem (RFC 9457, section 3). */
export const PROBLEM_CONTENT_TYPE = "application/problem+json";

/** The longest body that is read, in characters of its text: the figure of the longest message of the contract. */
export const MAX_PROBLEM_CHARACTERS = MAX_MESSAGE_BYTES;

/**
 * The longest text member of a problem that is read, in characters; the rest is cut off. The page writes `detail` to
 * its log, and this is what the server takes of one line of it (`MAX_MSG_LEN`, `routes/api/client-logs/post.js` of the
 * server repository).
 */
export const MAX_PROBLEM_TEXT_CHARACTERS = 2_000;

/** @param {string} name @param {string} title */
const named = (name, title) => Object.freeze({ type: `tag:webauth.courses,2026:${name}`, title });

/** The problems a reader acts on, by name. `type` is a tag URI: there is no page behind it (RFC 9457, section 3.1.1). */
export const PROBLEMS = Object.freeze({
  /** Nothing at that quality can be opened for this viewer; the same request is answered the same way. */
  "output-unavailable": named("output-unavailable", "No output suits this viewer"),
  /** This proxy cannot take the video, a body or a torrent now; another proxy may. */
  "no-capacity": named("no-capacity", "This proxy has no capacity for this now"),
  /** An address that was given cannot be given again; the page starts a new viewing. */
  "assignment-lost": named("assignment-lost", "The output of this part has gone")
});

/** The phrases of RFC 9110 and RFC 6585 for the statuses of an error. */
const PHRASES = Object.freeze({
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  407: "Proxy Authentication Required",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Content Too Large",
  414: "URI Too Long",
  415: "Unsupported Media Type",
  416: "Range Not Satisfiable",
  417: "Expectation Failed",
  421: "Misdirected Request",
  422: "Unprocessable Content",
  426: "Upgrade Required",
  428: "Precondition Required",
  429: "Too Many Requests",
  431: "Request Header Fields Too Large",
  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
  505: "HTTP Version Not Supported",
  511: "Network Authentication Required"
});

/** A status without a phrase is read as the first of its class (RFC 9110, section 15). */
const phraseOf = (status) => PHRASES[status] ?? PHRASES[status >= 500 ? 500 : 400];

/**
 * The body of an error answer.
 *
 * @param {number} status - The status of the answer.
 * @param {{ type?: string, detail?: string } & Record<string, unknown>} [details] - `type`: a name of `PROBLEMS`,
 *   none for a problem nobody acts on. Every member but `type` and `detail` is an extension member; `title` and
 *   `status` are not taken.
 * @returns {{ type: string, title: string, status: number, detail?: string } & Record<string, unknown>}
 * @throws {TypeError} When `type` is not a name of `PROBLEMS`.
 */
export function problem(status, { type, detail, title: _title, status: _status, ...members } = {}) {
  if (type !== undefined && !Object.hasOwn(PROBLEMS, type)) {
    throw new TypeError(`No problem has the name ${JSON.stringify(type)}.`);
  }
  const known = type === undefined ? null : PROBLEMS[type];
  return {
    type: known?.type ?? "about:blank",
    title: known?.title ?? phraseOf(status),
    status,
    ...(detail === undefined ? {} : { detail }),
    ...members
  };
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON object of a body that says it is a problem, or null. */
function objectOf(contentType, text) {
  if (typeof contentType !== "string" || contentType.split(";", 1)[0].trim().toLowerCase() !== PROBLEM_CONTENT_TYPE) {
    return null;
  }
  if (typeof text !== "string" || text.length > MAX_PROBLEM_CHARACTERS) return null;
  try {
    const body = JSON.parse(text);
    return isObject(body) ? body : null;
  } catch {
    return null;
  }
}

/**
 * Read the answer of an error, whatever it is: the body is not trusted. A body that is no problem (nginx answers HTML)
 * gives an `about:blank` one of the status. Never throws.
 *
 * @param {number} status - The status of the answer, which the result states whatever the body says.
 * @param {string | null | undefined} contentType
 * @param {string} text - The body.
 * @returns {{ type: string, title: string, status: number, detail?: string, reason?: string, canRetry?: boolean,
 *   figures?: object | null }}
 */
export function readProblem(status, contentType, text) {
  const body = objectOf(contentType, text) ?? {};
  const read = {};
  for (const member of ["type", "title", "detail", "reason"]) {
    if (typeof body[member] === "string") read[member] = body[member].slice(0, MAX_PROBLEM_TEXT_CHARACTERS);
  }
  if (typeof body.canRetry === "boolean") read.canRetry = body.canRetry;
  if (body.figures === null || isObject(body.figures)) read.figures = body.figures;
  const type = read.type || "about:blank";
  const title = read.title ?? Object.values(PROBLEMS).find((known) => known.type === type)?.title ?? phraseOf(status);
  return { ...read, type, title, status };
}
