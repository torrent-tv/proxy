/** Bounded, role-preserving intake of local sanitized evidence. */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { MAX_ACTUAL_TRACE_BYTES, validateActualTrace } from "../contract/actual-trace.js";

const MAX_INPUT_BYTES = 24 * 1024 * 1024;
const MAX_INPUT_RECORDS = 50_000;
const MAX_LINE_BYTES = 2 * MAX_ACTUAL_TRACE_BYTES;
const MAX_JSON_DEPTH = 8; // Existing typed rows use only bounded, shallow nested facts.
const MARKER = "[wait-trace] ";
const owners = { browser: new Set(["browser"]), proxy: new Set(["proxy", "worker"]) };
const legacyClocks = { browser: new Set(["browser"]), proxy: new Set(["proxy-main", "torrent-worker"]) };
const white = char => char === " " || char === "\n" || char === "\r" || char === "\t";
const invalid = () => { throw new Error("invalid forecast evidence"); };

function nextToken(text, offset) {
  while (offset < text.length && white(text[offset])) offset++;
  return offset;
}

// A document can be pretty-printed. Bound each structural value before
// JSON.parse instead of first expanding the input into an array of objects.
function jsonObjectEnd(text, start) {
  if (text[start] !== "{") invalid();
  const containers = [];
  let quotedAt = -1;
  let escaped = false;
  let significant = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quotedAt !== -1 || !white(char)) significant++;
    if (significant > MAX_LINE_BYTES) invalid();
    if (quotedAt !== -1) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') {
        if (text[nextToken(text, i + 1)] === ":") {
          const keys = containers.at(-1);
          const key = JSON.parse(text.slice(quotedAt, i + 1));
          if (!keys || keys.has(key)) invalid();
          keys.add(key);
        }
        quotedAt = -1;
      }
    } else if (char === '"') quotedAt = i;
    else if (char === "{" || char === "[") {
      if (containers.length >= MAX_JSON_DEPTH) invalid();
      containers.push(char === "{" ? new Set() : null);
    } else if (char === "}" || char === "]") {
      if (Boolean(containers.pop()) !== (char === "}")) invalid();
      if (!containers.length) return i + 1;
    }
  }
  return invalid();
}

function parseObject(text) {
  const start = nextToken(text, 0);
  const end = jsonObjectEnd(text, start);
  if (nextToken(text, end) !== text.length) invalid();
  return JSON.parse(text.slice(start, end));
}

function recognizedV1(row, role) {
  if (!legacyClocks[role].has(row.clock) || !Number.isFinite(row.at) || row.at < 0 || row.producer !== undefined) return false;
  if (row.clock === "torrent-worker" && row.event === undefined) {
    return typeof row.process === "string" && typeof row.phase === "string";
  }
  return typeof row.event === "string" && typeof row.wait === "string" && row.wait.length <= 128 &&
    /^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(row.wait) && Number.isSafeInteger(row.attempt) && row.attempt >= 0;
}

function intake(text, role, tape) {
  if (++tape.count > MAX_INPUT_RECORDS) invalid();
  let row;
  if (text.startsWith(MARKER)) row = parseObject(text.slice(MARKER.length));
  else {
    row = parseObject(text);
    if (row?.version === undefined && typeof row?.msg === "string" && row.msg.startsWith(MARKER)) {
      if (Buffer.byteLength(row.msg) > MAX_LINE_BYTES) invalid();
      row = parseObject(row.msg.slice(MARKER.length));
    }
  }
  if (row?.version === 1 && recognizedV1(row, role) && Buffer.byteLength(JSON.stringify(row)) <= MAX_ACTUAL_TRACE_BYTES) return;
  if (!owners[role].has(row?.producer) || validateActualTrace(row)) invalid();
  tape.records.push(row);
}

function parseTape(text, role, tape) {
  const first = nextToken(text, 0);
  if (first === text.length) return;
  if (text[first] === "[") {
    // The marker is also bracket-prefixed, but is a log line, not a document.
    if (!text.startsWith(MARKER, first)) {
      let start = nextToken(text, first + 1);
      if (text[start] !== "]") {
        for (;;) {
          const end = jsonObjectEnd(text, start);
          intake(text.slice(start, end), role, tape);
          start = nextToken(text, end);
          if (text[start] !== ",") break;
          start = nextToken(text, start + 1);
        }
      }
      if (text[start] !== "]" || nextToken(text, start + 1) !== text.length) invalid();
      return;
    }
  } else if (text[first] === "{") {
    const end = jsonObjectEnd(text, first);
    if (nextToken(text, end) === text.length) {
      intake(text.slice(first, end), role, tape);
      return;
    }
  }

  for (let start = 0; start < text.length;) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    // UTF-8 needs at least one byte per code unit; reject before copying.
    if (end - start > MAX_LINE_BYTES) invalid();
    const line = text.slice(start, end);
    if (Buffer.byteLength(line) > MAX_LINE_BYTES) invalid();
    const clean = line.trim();
    if (clean) intake(clean, role, tape);
    start = end + 1;
  }
}

export async function readPredictionTape(path, role, tape) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const status = await file.stat();
    const remaining = MAX_INPUT_BYTES - tape.bytes;
    if (!status.isFile() || status.size > remaining) invalid();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      bytes += chunk.length;
      if (bytes > remaining) invalid();
      chunks.push(chunk);
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
    tape.bytes += bytes;
    parseTape(text, role, tape);
  } finally {
    await file.close();
  }
}
