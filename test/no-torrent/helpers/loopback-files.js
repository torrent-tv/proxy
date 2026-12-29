/**
 * @file Files served over HTTP from 127.0.0.1, whole or by one range, as the proxy serves a file of a torrent to
 * ffprobe. Every address asked for is recorded, those that hold nothing too: they are answered 404.
 */

import { parseRange } from "../../../utils/parse-range.js";
import { startLoopbackServer } from "./loopback-server.js";

/**
 * @param {Record<string, Buffer>} files Each file by its name.
 * @returns {Promise<{ urlOf: (name: string) => string, asked: () => string[], close: () => Promise<void> }>}
 *   `asked` answers the names asked for, each once, in the order of their first request.
 */
export async function serveFiles(files) {
  const nameOf = (url) => decodeURIComponent(new URL(url, "http://127.0.0.1").pathname.slice(1));
  const server = await startLoopbackServer((request, res) => {
    const bytes = files[nameOf(request.url)];
    if (!bytes) return res.writeHead(404).end();
    const range = parseRange(request.headers.range, bytes.length);
    if (range.kind === "unsatisfiable") return res.writeHead(416, { "content-range": `bytes */${bytes.length}` }).end();
    const { start, end } = range.kind === "range" ? range : { start: 0, end: bytes.length - 1 };
    res.writeHead(range.kind === "range" ? 206 : 200, { "accept-ranges": "bytes", "content-type": "application/octet-stream",
      "content-length": end - start + 1, ...(range.kind === "range" ? { "content-range": `bytes ${start}-${end}/${bytes.length}` } : {}) });
    return res.end(bytes.subarray(start, end + 1));
  });
  return {
    urlOf: (name) => `http://127.0.0.1:${server.port}/${encodeURIComponent(name)}`,
    asked: () => [...new Set(server.requests.map((request) => nameOf(request.url)))],
    close: server.close
  };
}
