import assert from "node:assert/strict";
import fs, { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { logger, logToFile } from "../../utils/logger.js";
import { rotatingAppender } from "../../utils/rotating-appender.js";

// The documented proxy log limit in utils/logger.js.
const FILE_LIMIT_BYTES = 1024 ** 3;
const FIXTURE_TIME = "2026-09-13T16:05:24.123Z";
const EXPECTED_PREFIX = "[proxy-client] [16:05:24.123] ";

// A write callback follows every prior write to this stream, including
// writes queued before it opened.
function flushed(stream) {
  return new Promise((resolve, reject) => {
    stream.write("", (error) => error ? reject(error) : resolve());
  });
}

test("proxy rotation preserves a complete line at the byte cap and keeps the next line readable", {
  // Same loopback/stream backstop used by tunnel-identity.test.js.
  timeout: 3_000
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "ttv-proxy-log-"));
  const file = join(directory, "proxy.log");
  const streams = [];
  const createWriteStream = fs.createWriteStream;
  t.mock.method(fs, "createWriteStream", (...args) => {
    const stream = createWriteStream(...args);
    streams.push(stream);
    return stream;
  });
  syncBuiltinESMExports();
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    try {
      await Promise.all(streams.map((stream) => {
        if (!stream.writableEnded) stream.end();
        return finished(stream, { cleanup: true });
      }));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  t.mock.timers.enable({ apis: ["Date"], now: new Date(FIXTURE_TIME) });
  t.mock.method(console, "log", () => {});
  const boundaryLine = "line at límite";
  const boundaryBytes = Buffer.from(`${EXPECTED_PREFIX}${boundaryLine}\n`);
  writeFileSync(file, "");
  truncateSync(file, FILE_LIMIT_BYTES - boundaryBytes.length);

  logToFile(file);
  logger.info(boundaryLine);
  await flushed(streams.at(-1));
  assert.equal(statSync(file).size, FILE_LIMIT_BYTES);
  assert.equal(existsSync(`${file}.1`), false, "an exact fit stays under the active name");

  const nextLine = "line after rotation";
  logger.info(nextLine);
  await flushed(streams.at(-1));

  const rotated = openSync(`${file}.1`, "r");
  try {
    const tail = Buffer.alloc(boundaryBytes.length);
    assert.equal(readSync(rotated, tail, 0, tail.length, FILE_LIMIT_BYTES - tail.length), tail.length);
    assert.deepEqual(tail, boundaryBytes);
  } finally {
    closeSync(rotated);
  }
  assert.equal(readFileSync(file, "utf8"), `${EXPECTED_PREFIX}${nextLine}\n`);
});

test("rotation reports a retired writer failure and leaves its replacement writable", {
  // Same stream backstop as the proxy rotation test.
  timeout: 3_000
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "ttv-retired-log-"));
  const file = join(directory, "proxy.log");
  const createWriteStream = fs.createWriteStream;
  const { promise: pendingWrite, resolve: holdWrite } = Promise.withResolvers();
  let retired;
  t.mock.method(fs, "createWriteStream", (...args) => {
    const stream = createWriteStream(...args);
    if (!retired) {
      retired = stream;
      stream._write = (_chunk, _encoding, callback) => holdWrite(callback);
    }
    return stream;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(directory, { recursive: true, force: true });
  });

  const oldLine = "old\n";
  const newLines = ["a\n", "b\n"];
  const errors = [];
  const writer = rotatingAppender(file, Buffer.byteLength(newLines.join("")), {
    onError: (error) => errors.push(error)
  });
  writer.append(oldLine);
  const fail = await pendingWrite;
  const retiredClosed = new Promise((resolve) => retired.once("close", resolve));
  try {
    writer.append(newLines[0]);
    assert.ok(existsSync(`${file}.1`));
  } finally {
    fail(new Error("fixture retired write failed"));
    await retiredClosed;
  }
  writer.append(newLines[1]);
  await writer.close();
  assert.equal(readFileSync(file, "utf8"), newLines.join(""));
  assert.deepEqual(errors.map(({ message }) => message), ["fixture retired write failed"]);
});

test("closing the appender awaits a write still pending on the retired file", {
  // Same stream backstop as the proxy rotation test.
  timeout: 3_000
}, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "ttv-closing-log-"));
  const file = join(directory, "proxy.log");
  const createWriteStream = fs.createWriteStream;
  const { promise: pendingWrite, resolve: holdWrite } = Promise.withResolvers();
  let replacement;
  let retired;
  t.mock.method(fs, "createWriteStream", (...args) => {
    const stream = createWriteStream(...args);
    if (retired) {
      replacement = stream;
    } else {
      retired = stream;
      const { _write } = stream;
      stream._write = (...parameters) => holdWrite(() => _write.apply(stream, parameters));
    }
    return stream;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(directory, { recursive: true, force: true });
  });

  const oldLine = "old\n";
  const newLine = "new\n";
  const writer = rotatingAppender(file, Buffer.byteLength(oldLine));
  writer.append(oldLine);
  const completeWrite = await pendingWrite;
  writer.append(newLine);
  const replacementClosed = new Promise((resolve) => replacement.once("close", resolve));
  let closed = false;
  const closing = writer.close().then(() => { closed = true; });
  try {
    await replacementClosed;
    await setImmediate();
    assert.equal(closed, false, "closing still waits for the retired writer");
  } finally {
    completeWrite();
    await closing;
  }
  assert.equal(readFileSync(`${file}.1`, "utf8"), oldLine);
});

for (const rotateAfter of [false, true]) {
  const sink = rotateAfter ? "browser" : "proxy";
  test(`a failed rotation rename preserves the capped ${sink} file and reports the failure`, {
    // Same stream backstop as the proxy rotation test.
    timeout: 3_000
  }, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "ttv-failed-rotation-"));
    const file = join(directory, "proxy.log");
    const savedLine = "saved\n";
    const nextLine = "next\n";
    const errors = [];
    const streams = [];
    const createWriteStream = fs.createWriteStream;
    const renameSync = fs.renameSync;
    const failure = new Error("fixture rotation rename failed");
    let renameBlocked = true;
    t.mock.method(fs, "renameSync", (from, to) => {
      if (from === file && renameBlocked) throw failure;
      renameSync(from, to);
    });
    t.mock.method(fs, "createWriteStream", (...args) => {
      const stream = createWriteStream(...args);
      streams.push(stream);
      return stream;
    });
    syncBuiltinESMExports();
    writeFileSync(file, savedLine);
    const writer = rotatingAppender(file, Buffer.byteLength(savedLine), {
      rotateAfter,
      onError: (error) => errors.push(error)
    });
    t.after(async () => {
      try {
        await writer.close();
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        rmSync(directory, { recursive: true, force: true });
      }
    });

    const blockedLines = ["blocked first\n", "blocked next\n"];
    for (const line of blockedLines) writer.append(line);
    const active = streams.at(-1);
    if (active) {
      if (active.writableEnded) await finished(active, { cleanup: true });
      else await flushed(active);
    }
    assert.ok(errors.some(({ message }) => message.includes(failure.message)),
      "the failed rename reaches the appender error reporter");
    assert.equal(readFileSync(file, "utf8"), savedLine);
    assert.equal(existsSync(`${file}.1`), false);

    renameBlocked = false;
    writer.append(nextLine);
    await writer.close();
    assert.equal(readFileSync(`${file}.1`, "utf8"), savedLine);
    assert.equal(readFileSync(file, "utf8"), nextLine);
  });
}
