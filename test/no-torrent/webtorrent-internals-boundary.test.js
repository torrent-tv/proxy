import assert from "node:assert/strict";
import { sep } from "node:path";
import test from "node:test";

import { jsFilesUnder, sourceOf } from "./helpers/source-text.js";

const TORRENT = ["services", "torrent"].join(sep);
const ADAPTER = [TORRENT, "worker", "WebTorrentTailRepeatAdapter.js"].join(sep);
const PRIVATE_NAMES = /\b_(?:buffer|buffered|chunks|selections|items|critical|markUnverified|startPiece|request|torrent|peers|peersLength|numQueued|numConns|queue|drain|addPeer|registerPeer|verifyPieces|startDiscovery|onStore|onMetadata|connPool|pendingConns|connected|readableState)\b/;
const REQUEST_PROPERTY = /\.\s*requests\b|\[\s*(['"`])requests\1\s*\]/;
const REQUEST_DESTRUCTURING = /[{,]\s*(?:requests\b|(['"])requests\1)\s*(?=[:},=])[^;{}]*}\s*=(?!=|>)/;

function usesInternals(source) {
  return PRIVATE_NAMES.test(source) || REQUEST_PROPERTY.test(source) || REQUEST_DESTRUCTURING.test(source);
}

function declaresTorrentBlockSize(file, source) {
  return file.startsWith(TORRENT + sep) && /\bconst\s+BLOCK_BYTES\s*=/.test(source);
}

test("the boundary search recognizes the property forms used to reach library internals", () => {
  for (const source of [
    "piece?.['_buffer']",
    "const { _selections: selections } = torrent",
    "otherWire?.requests",
    "otherWire['requests']",
    "const { requests: queued } = otherWire",
    "const { requests } = otherWire",
    "const { status, requests = [] } = otherWire",
    "({ 'requests': queued } = otherWire)",
    "this.requests",
    "// wire.requests is the outstanding queue",
    "owner._markUnverified(index)",
    "torrent._startDiscovery()",
    "torrent['_onStore']()",
    "torrent._onMetadata(metadata)",
  ]) {
    assert.ok(usesInternals(source), source);
  }
  for (const source of [
    "const requests = pendingRequests()",
    "if (!requests) { requests = new Map(); pieceRequests.set(sourceId, requests); }",
    "`${index}(holders=${holders.length},unchoked=${ready},requests=${requests})`",
    "const owner = { requests: [] };",
    "const summary = { requestCount: 0 }",
    "const age = request.askedAt",
    "const name = track._bufferedDuration",
  ]) {
    assert.ok(!usesInternals(source), source);
  }
});

test("only the worker-side adapter names private WebTorrent fields and wire queue properties", () => {
  const sources = jsFilesUnder("services");
  const isAdapter = file => file.endsWith(sep + ADAPTER);
  assert.equal(sources.filter(isAdapter).length, 1);
  const violations = sources.filter(file => !isAdapter(file) && usesInternals(sourceOf(file)));
  assert.deepEqual(violations, []);
});

test("only the adapter declares the shared WebTorrent block size", () => {
  const owners = jsFilesUnder("services")
    .map(file => file.slice(file.lastIndexOf(sep + "services") + 1))
    .filter(file => declaresTorrentBlockSize(file, sourceOf(file)));
  assert.deepEqual(owners, [ADAPTER]);
});

test("a media packet block size does not count as a WebTorrent block size", () => {
  const packets = ["services", "media", "container", "PacketRecords.js"].join(sep);
  const declaration = "const BLOCK_BYTES = 65536;";
  assert.equal(declaresTorrentBlockSize(packets, declaration), false);
  assert.equal(declaresTorrentBlockSize(ADAPTER, declaration), true);
});
