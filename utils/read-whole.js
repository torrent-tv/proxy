/**
 * @file A file read whole with one request for its length.
 *
 * `fs.promises.readFile` asks for a file of known length 512 KiB at a time, and
 * each request waits for a turn of the event loop. On a busy thread those waits
 * are the time a made piece takes to be read (torrent-tv/meta#591).
 */

import { open } from "node:fs/promises";

/**
 * The bytes of the file, asked for in one request of its whole length, and again
 * only for what a short answer left.
 *
 * @param {string} filePath
 * @returns {Promise<Buffer>} shorter than the length first stated when the file
 *   became shorter; errors keep their `code`
 */
export async function readWhole(filePath) {
  const handle = await open(filePath, "r");
  try {
    const { size } = await handle.stat();
    // What `readFile` allocates: its own memory, not a slice of the shared pool.
    const bytes = Buffer.allocUnsafeSlow(size);
    let length = 0;
    while (length < size) {
      const { bytesRead } = await handle.read(bytes, length, size - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return length === size ? bytes : bytes.subarray(0, length);
  } finally {
    await handle.close();
  }
}
