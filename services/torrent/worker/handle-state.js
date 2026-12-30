/**
 * @file Whether a torrent handle can still be read from.
 *
 * Its own module so it can be tested: importing the worker starts a torrent
 * client and a piece pool, which a unit test has no business doing.
 */

/**
 * Whether a torrent handle can still be read from.
 *
 * `destroyed` is WebTorrent's own flag and the earliest signal. The empty file
 * list is the symptom that actually reaches a reader — it is what produced
 * `File 0 not found` in the field — and it is also true of a handle whose
 * metadata has not arrived yet, in which case adding the source again is
 * equally right: the add de-duplicates and yields the same torrent once it is
 * ready.
 *
 * @param {{ destroyed?: boolean, files?: unknown[] } | null | undefined} torrent
 * @returns {boolean}
 */
export function isUsableTorrentHandle(torrent) {
  return Boolean(torrent) && torrent.destroyed !== true && (torrent.files?.length ?? 0) > 0;
}

/** Resolve only the source lifetime that the caller originally observed. */
export async function requireCurrentTorrent(handles, sourceKey, pending = handles.get(sourceKey)) {
  const torrent = pending ? await pending : null;
  if (!pending || handles.get(sourceKey) !== pending || !isUsableTorrentHandle(torrent)) {
    if (pending && handles.get(sourceKey) === pending) handles.delete(sourceKey);
    const error = new Error(`Source ${sourceKey} is no longer available.`);
    error.code = "SOURCE_FORGOTTEN";
    throw error;
  }
  return torrent;
}

/**
 * The torrent of a source for one request: the one the thread already waits
 * for, or a new add, known by its key from the moment it begins. A `.torrent`
 * file is given to the pool even when the source is waited for: what is waited
 * for may be a link's metadata, which the file has. The first promise stays the
 * source's own, and the pool settles it with the torrent of either.
 *
 * @param {Map<string, Promise<object>>} handles
 * @param {{ sourceKey: string, sourceType: "magnet" | "torrent" }} source
 * @param {() => Promise<object>} add - Asks the pool for this request's source.
 * @returns {Promise<object>}
 */
export function addOrJoin(handles, { sourceKey, sourceType }, add) {
  const joined = handles.get(sourceKey);
  if (joined) {
    // A refusal that ends what is waited for reaches this request through `joined`.
    if (sourceType === "torrent") add().catch(() => {});
    return joined;
  }
  const pending = add();
  handles.set(sourceKey, pending);
  // A failed add must not be remembered, or every later attempt at this
  // source replays the same failure. The handler also marks the rejection
  // as observed, so it cannot surface as an unhandled one.
  pending.catch(() => {
    if (handles.get(sourceKey) === pending) handles.delete(sourceKey);
  });
  return pending;
}
