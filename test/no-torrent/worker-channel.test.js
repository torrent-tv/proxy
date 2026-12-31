/**
 * @file How a failure crosses from the torrent thread to the main thread: the
 * error is built again with its code, and a read that failed says so.
 *
 * In 2.9.71-2.9.73 a failed read looked exactly like an empty file: its end was
 * sent before its error, and the main thread had no handler for the error of a
 * read. That bytes lent by an owner that still reads them are not transferred,
 * the defect of the same versions, is held in `thread-responder.test.js`, and
 * that a read and a command never share an id in `thread-client.test.js`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createReceiveStream, workerReplyError } from "../../services/torrent/worker/channel.js";

test("an error that crossed the threads keeps its terminal source code", () => {
  const error = workerReplyError({ error: "Source retired.", code: "SOURCE_FORGOTTEN" });
  assert.deepEqual([error.message, error.code], ["Source retired.", "SOURCE_FORGOTTEN"]);
  assert.equal(workerReplyError({}).message, "Torrent worker request failed.");
});

test("a failed read surfaces on the reader instead of ending quietly", async () => {
  const receive = createReceiveStream({ onCancel: () => undefined });

  receive.fail(new Error("read failed in the worker"));

  const reader = receive.stream.getReader();
  await assert.rejects(
    () => reader.read(),
    /read failed in the worker/,
    "the reader saw a clean end instead of the failure"
  );
});
