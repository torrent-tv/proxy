/**
 * @file A torrent that was destroyed must not be handed to a reader.
 *
 * The worker remembers each source as a promise, and only ever forgot one when
 * the ADD failed. But the pool destroys a torrent that has gone unread for a
 * quarter of an hour, and under disk pressure — clearing its own map, not this
 * one. The promise then went on resolving to a corpse: a destroyed torrent
 * keeps its object and loses its files.
 *
 * What that did to a viewer, measured 2026-08-06 on two sessions in a row: the
 * plan answered from cache in 23 ms, the session was created from cache in
 * 2 ms, nothing waited for metadata because everything believed the torrent was
 * known, and ffmpeg's first read died 130 ms in with `File 0 not found`. Every
 * request for the playlist then answered 500 until the viewer gave up.
 *
 * The rule under test is the whole fix: a handle that cannot be read from is
 * not returned, it is replaced.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as handleState from "../../services/torrent/worker/handle-state.js";
import { settle } from "./helpers/wait.js";

const { isUsableTorrentHandle, requireCurrentTorrent } = handleState;

test("a late source resolution cannot replace a newer lifetime", async () => {
  let resolve;
  const old = new Promise(done => { resolve = done; });
  const handles = new Map([["source", old]]);
  const read = requireCurrentTorrent(handles, "source");
  const fresh = Promise.resolve({ files: [{ name: "fresh.mkv" }] });
  handles.set("source", fresh);
  resolve({ files: [{ name: "old.mkv" }] });
  await assert.rejects(read, { code: "SOURCE_FORGOTTEN" });
  assert.equal(handles.get("source"), fresh);
  assert.equal((await requireCurrentTorrent(handles, "source")).files[0].name, "fresh.mkv");
});

test("retired and destroyed sources reject reads without creating another source", async () => {
  const dead = Promise.resolve({ destroyed: true, files: [{ name: "old.mkv" }] });
  const handles = new Map([["source", dead]]);
  await assert.rejects(requireCurrentTorrent(handles, "source"), { code: "SOURCE_FORGOTTEN" });
  assert.equal(handles.size, 0);
  await assert.rejects(requireCurrentTorrent(handles, "source"), { code: "SOURCE_FORGOTTEN" });
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  handles.set("source", pending);
  const read = requireCurrentTorrent(handles, "source");
  handles.delete("source");
  resolve({ files: [{ name: "retired.mkv" }] });
  await assert.rejects(read, { code: "SOURCE_FORGOTTEN" });
  assert.equal(handles.size, 0);
});

test("a live torrent is usable", () => {
  assert.equal(isUsableTorrentHandle({ destroyed: false, files: [{ name: "a.mkv" }] }), true);
});

test("a destroyed torrent is not, even while it still lists files", () => {
  assert.equal(
    isUsableTorrentHandle({ destroyed: true, files: [{ name: "a.mkv" }] }),
    false,
    "WebTorrent's own flag is the earliest signal that a handle is finished"
  );
});

test("a torrent with no files is not — that is what the reader actually hits", () => {
  assert.equal(
    isUsableTorrentHandle({ destroyed: false, files: [] }),
    false,
    "an empty file list is what produced `File 0 not found` in the field"
  );
  assert.equal(
    isUsableTorrentHandle({ destroyed: false }),
    false,
    "and a handle with no file list at all is the same case"
  );
});

test("nothing at all is not usable", () => {
  assert.equal(isUsableTorrentHandle(null), false);
  assert.equal(isUsableTorrentHandle(undefined), false);
});

/**
 * A map of sources and a fake pool whose answers the check gives. `add` asks for the source by a link or a file and
 * gives the torrent or the error.
 */
function sourceMap() {
  const handles = new Map();
  const given = [];
  const add = (sourceType) => Promise.resolve(handleState.addOrJoin(handles, { sourceKey: "source", sourceType },
    () => new Promise((resolve, reject) => { given.push({ sourceType, resolve, reject }); }))).catch((error) => error);
  return { handles, given, add, givenTypes: () => given.map(({ sourceType }) => sourceType) };
}

/** A backstop: every check waits for an answer the check itself gives, never for this time. */
const BOUND = { timeout: 10_000 };

const FILM = { files: [{ name: "film.mkv" }] };

test("a file asked for while a link waits is given to the pool and answered with the promise of the link", BOUND,
  async () => {
    const { handles, given, add, givenTypes } = sourceMap();
    const link = add("magnet");
    const first = handles.get("source");
    const file = add("torrent");
    assert.deepEqual(givenTypes(), ["magnet", "torrent"]);
    assert.equal(handles.get("source"), first, "readers compare the promise in the map by identity");
    given[1].resolve({ files: [{ name: "not the answer of the map" }] });
    given[0].resolve(FILM);
    assert.equal(await link, FILM);
    assert.equal(await file, FILM);
    assert.equal(await requireCurrentTorrent(handles, "source", first), FILM);
  });

test("a link asked for while a link or a file waits joins it and is not given to the pool", BOUND, async () => {
  for (const waiting of ["magnet", "torrent"]) {
    const { given, add, givenTypes } = sourceMap();
    const asked = [add(waiting), add("magnet")];
    assert.deepEqual(givenTypes(), [waiting]);
    given[0].resolve(FILM);
    assert.deepEqual(await Promise.all(asked), [FILM, FILM]);
  }
});

test("an add that is refused leaves the map empty, and the next request is given to the pool", BOUND,
  async () => {
    const { handles, given, add, givenTypes } = sourceMap();
    const asked = [add("magnet"), add("torrent")];
    const refusal = new Error("the disk is full");
    for (const { reject } of given) reject(refusal);
    assert.deepEqual(await Promise.all(asked), [refusal, refusal]);
    await settle(); // the runner fails a test that leaves a rejection unhandled in its turns
    assert.equal(handles.size, 0);
    add("magnet");
    assert.deepEqual(givenTypes(), ["magnet", "torrent", "magnet"]);
  });

test("an add that is refused late does not remove a newer promise of the source", BOUND, async () => {
  const { handles, given, add } = sourceMap();
  const old = add("magnet");
  const fresh = Promise.resolve(FILM);
  handles.set("source", fresh);
  given[0].reject(new Error("the disk is full"));
  await old;
  await settle();
  assert.equal(handles.get("source"), fresh);
});

test("a file the pool refuses while a link waits leaves the link in the map", BOUND, async () => {
  const { handles, given, add } = sourceMap();
  const link = add("magnet");
  const first = handles.get("source");
  const file = add("torrent");
  given[1].reject(new Error("the pool did not take it"));
  await settle(); // the runner fails a test that leaves a rejection unhandled in its turns
  assert.equal(handles.get("source"), first);
  given[0].resolve(FILM);
  assert.equal(await link, FILM);
  assert.equal(await file, FILM);
});
