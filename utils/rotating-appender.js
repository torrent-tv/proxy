import { closeSync, createWriteStream, fstatSync, openSync, renameSync } from "node:fs";

/**
 * Append batches to a file, keeping one rotated file. A proxy line stays whole
 * and goes into the new file if it would exceed the cap. A browser batch stays
 * together in the current file, which rotates when the batch reaches the cap.
 * If rotation fails, keep the current file intact and retry before appending
 * again. `onError` distinguishes a failed rename from a writer failure.
 *
 * @param {string} path
 * @param {number} maxBytes
 * @param {{rotateAfter?: boolean, onError?: (error: Error, phase: "active" | "flush" | "rotate", path: string) => void}} [options]
 */
export function rotatingAppender(path, maxBytes, { rotateAfter = false, onError = () => {} } = {}) {
  let stream = null;
  let bytes = 0;
  let rotationFailed = false;
  const pendingCloses = new Set();

  function open() {
    // Open synchronously so a rename always moves the file the stream writes.
    const fd = openSync(path, "a");
    try {
      bytes = fstatSync(fd).size;
      const active = { writer: createWriteStream(path, { fd }), path };
      const closed = new Promise((resolve) => active.writer.once("close", resolve));
      pendingCloses.add(closed);
      void closed.then(() => pendingCloses.delete(closed));
      active.writer.on("error", (error) => {
        const retiring = stream !== active;
        if (!retiring) stream = null;
        onError(error, retiring ? "flush" : "active", active.path);
      });
      stream = active;
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }

  function finish() {
    if (!stream) return;
    const active = stream;
    stream = null;
    active.writer.end();
  }

  function rotate() {
    const rotated = `${path}.1`;
    try {
      // Pending writes still follow the descriptor to the rotated file.
      renameSync(path, rotated);
    } catch (error) {
      if (!rotationFailed) {
        rotationFailed = true;
        onError(error, "rotate", path);
      }
      return false;
    }
    rotationFailed = false;
    stream.path = rotated;
    finish();
    return true;
  }

  function reopen() {
    try {
      open();
      return true;
    } catch (error) {
      onError(error, "active", path);
      return false;
    }
  }

  open();
  return {
    append(text) {
      if (!stream && !reopen()) return;
      const length = Buffer.byteLength(text);
      const needsRotation = rotateAfter ? bytes >= maxBytes : bytes + length > maxBytes;
      if ((rotationFailed || needsRotation) && (!rotate() || !reopen())) return;
      stream.writer.write(text);
      bytes += length;
      if (rotateAfter && bytes >= maxBytes) rotate();
    },
    rename(target) {
      if (stream) {
        renameSync(path, target);
        stream.path = target;
      }
      path = target;
    },
    async close() {
      finish();
      await Promise.all(pendingCloses);
    }
  };
}
