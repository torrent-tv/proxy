import test from "node:test";
import assert from "node:assert/strict";
import { handleMediaGet } from "../../routes/media/get.js";
import { assertProblem, checkedReply } from "./helpers/problem-answers.js";

function replyFor() {
  return checkedReply({
    status: 200, sentHeaders: {}, raw: { destroyed: false },
    code(value) { this.status = value; return this; },
    header(name, value) { this.sentHeaders[name.toLowerCase()] = value; return this; },
    headers(values) { for (const [name, value] of Object.entries(values)) this.header(name, value); return this; },
    getHeaders() { return { ...this.sentHeaders }; },
    send(value) { this.body = value; return this; }
  });
}

function request(range) {
  return { id: "read-1", query: { sourceKey: "known", fileIndex: "0" }, headers: range ? { range } : {} };
}

function poolOver(bytes, available = () => true) {
  const torrent = { pieceLength: 4, files: [{ length: bytes.length }] };
  const reads = [];
  return {
    reads,
    knownTorrent: (key) => key === "known" ? torrent : null,
    async readHeldOf(_torrent, _index, start, end) {
      reads.push([start, end]);
      return available(start, end) ? bytes.subarray(start, end + 1) : null;
    }
  };
}

test("a media read serves existing bytes through bounded storage reads", async () => {
  const pool = poolOver(Buffer.from("0123456789"));
  const reply = replyFor();
  await handleMediaGet(request("bytes=2-8"), reply, { torrentPool: pool });
  const chunks = [];
  for await (const chunk of reply.body) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), "2345678");
  assert.equal(reply.status, 206);
  assert.equal(reply.sentHeaders["content-range"], "bytes 2-8/10");
  assert.deepEqual(pool.reads, [[2, 5], [6, 8]]);
});

test("missing initial bytes are answered 409 without a source wait, and the range is told to the proxy", async () => {
  const pool = poolOver(Buffer.from("0123456789"), () => false);
  const missing = [];
  const reply = replyFor();
  await handleMediaGet(request(), reply, { torrentPool: pool, onMissing: (range) => missing.push(range) });
  assert.equal(reply.status, 409);
  assertProblem(reply.body, 409, { detail: "Media bytes 0-3 have not arrived." });
  assert.deepEqual(missing.map(({ requestId, start, end }) => [requestId, start, end]), [["read-1", 0, 3]]);
  assert.deepEqual(pool.reads, [[0, 3]]);
});

test("missing later bytes fail the response and report the required range", async () => {
  const pool = poolOver(Buffer.from("0123456789"), (start) => start === 0);
  const missing = [];
  const reply = replyFor();
  await handleMediaGet(request(), reply, { torrentPool: pool, onMissing: (range) => missing.push(range) });
  await assert.rejects(async () => {
    for await (const _chunk of reply.body) { /* Consume the available prefix. */ }
  }, { code: "MEDIA_BYTES_UNAVAILABLE" });
  assert.deepEqual(missing.map(({ start, end }) => [start, end]), [[4, 7]]);
});

test("unknown media does not create a torrent and invalid ranges read nothing", async () => {
  const pool = poolOver(Buffer.from("0123456789"));
  const unknown = replyFor();
  await handleMediaGet({ ...request(), query: { sourceKey: "absent", fileIndex: "0" } }, unknown, { torrentPool: pool });
  assert.equal(unknown.status, 404);
  const invalid = replyFor();
  await handleMediaGet(request("bytes=20-30"), invalid, { torrentPool: pool });
  assert.equal(invalid.status, 416);
  assert.deepEqual(pool.reads, []);
});

test("suffix ranges return the final bytes and an empty suffix reads nothing", async () => {
  const pool = poolOver(Buffer.from("0123456789"));
  const reply = replyFor();
  await handleMediaGet(request("bytes=-3"), reply, { torrentPool: pool });
  const chunks = [];
  for await (const chunk of reply.body) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), "789");
  assert.equal(reply.sentHeaders["content-range"], "bytes 7-9/10");
  const empty = replyFor();
  await handleMediaGet(request("bytes=-0"), empty, { torrentPool: pool });
  assert.equal(empty.status, 416);
  assert.deepEqual(pool.reads, [[7, 9]]);
});

// RFC 9110 lets a server ignore a Range it cannot read: a malformed or
// multi-range header is answered as a request for the whole file.
test("malformed and multi-range headers are answered as the whole media file", async () => {
  for (const range of ["bytes=", "bytes=1-2-3", "bytes=1-2,4-5", "bytes=1e2-200"]) {
    const pool = poolOver(Buffer.from("0123456789"));
    const reply = replyFor();
    await handleMediaGet(request(range), reply, { torrentPool: pool });
    assert.equal(reply.status, 200, range);
    assert.equal(reply.sentHeaders["content-range"], undefined, range);
    assert.equal(reply.sentHeaders["content-length"], "10", range);
    const chunks = [];
    for await (const chunk of reply.body) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), "0123456789", range);
  }
});

test("HEAD reports media length without reading or demanding bytes", async () => {
  const pool = poolOver(Buffer.from("0123456789"), () => false);
  const reply = replyFor();
  await handleMediaGet({ ...request(), method: "HEAD" }, reply, { torrentPool: pool });
  assert.equal(reply.sentHeaders["content-length"], "10");
  assert.deepEqual(pool.reads, []);
});
