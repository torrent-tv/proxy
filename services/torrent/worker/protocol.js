/**
 * @file The names of the messages between the main thread and the torrent worker. What each carries, and the form of
 * each answer, is in `contract/asyncapi.json`, channel `torrentThread`; `contract/inside.js` writes and checks them.
 *
 * **Why the torrent gets its own thread.** Profiling the live proxy during a
 * seek (2026-08-02) found the main thread ~85% busy, and busy with WebTorrent:
 * buffer concatenation in `uint8-util` ~15%, `_updateWire` and its wrapper ~9%,
 * garbage collection ~5% — and no piece hashing anywhere, which had been the
 * standing assumption. Serving a segment shares that thread, so reading an
 * already-finished 10 MB file off SSD took 12-23 s while handing it to the
 * channel took 125 ms. Two unrelated jobs — one talking to fifty peers in small
 * bursts, one owing a viewer a prompt answer — were queued behind each other
 * for no reason but sharing a thread. Three of the four cores sat idle.
 *
 * **Why this shape, measured rather than assumed** (see the numbers below):
 *
 * | approach                                   | 10 MB   |
 * |--------------------------------------------|---------|
 * | structured clone (copying)                 | 37 ms   |
 * | transferable `ReadableStream` (the standard)| 104 ms  |
 * | **this: transfer inside a stream wrapper**  | **4.8 ms** |
 * | one whole buffer, no chunking              | 0.49 ms |
 *
 * The standard transferable stream is the obvious choice and the wrong one: it
 * negotiates every chunk across the boundary and costs 22x this design. Copying
 * is worse still. So no body is copied across: a read hands over positions in
 * memory that both threads have, bytes read for one question go with their
 * memory (`responder.js`), and the main thread wraps what arrives in an ordinary
 * `ReadableStream` where a caller wants one. Callers cannot tell the difference.
 *
 * The unit of one message follows from the same measurements: a round trip
 * costs ~100 µs, so 64 KB chunks would spend 13 ms per segment on overhead
 * against 0.5 ms sent whole. A read crosses as one message per PIECE fragment —
 * its position in shared memory, not its bytes (`piece-reader.js`) — so a
 * segment of a few pieces is a few messages, and a read is still cancelled at
 * the next fragment.
 *
 * Torrent objects cannot cross a thread boundary, so the main thread names them
 * by `sourceKey` (the identifier the registry already uses) and the worker owns
 * the objects.
 */

/** Who sends a message: its `source`. */
export const MAIN_THREAD = "/threads/main";
export const TORRENT_THREAD = "/threads/torrent";

/**
 * What the torrent thread holds, in a store that it writes and the main thread
 * reads (`torrent-facts.js`). Both threads send it, for a store is synchronized
 * by questions and answers of its own, and `subject` names the store.
 */
export const FACTS = "thread.sync";

/**
 * Commands sent main thread → worker: the `type` of the event, without the prefix.
 *
 * @readonly
 * @enum {string}
 */
export const Command = {
  /** Add (or join) a torrent; resolves when metadata is ready. */
  ADD_SOURCE: "thread.add-source",
  TRACE_DEMAND: "thread.trace-demand",
  TRACE_CHECKPOINT: "thread.trace-checkpoint",
  /** Live download figures for the progress display. */
  FILE_STATS: "thread.file-stats",
  /** Bytes every torrent here has moved, for pricing the torrent's own cost. */
  TORRENT_TOTALS: "thread.torrent-totals",
  /** Which films this proxy holds right now, for content affinity. */
  HELD_TORRENTS: "thread.held-torrents",
  /**
   * The priority map for one file: seconds of film against a number.
   *
   * What anybody wants and in what order, stated once by the side that knows
   * where the viewers are. The download decides what to fetch and what to keep
   * from this, instead of from the windows the reads themselves used to
   * declare — fifteen reads declaring fifteen windows on a store that holds
   * sixteen pieces is what tore a film apart on 2026-09-05.
   */
  PRIORITY_MAP: "thread.priority-map",
  /**
   * How fast the torrents may download in all, in bytes per second, or
   * null for no limit: the share of the processor the encoders leave
   * (`storage/processor-share.js`, torrent-tv/meta#178).
   */
  DOWNLOAD_RATE: "thread.download-rate",
  /**
   * Whether the speculative levels are held back for the processor the
   * encoders need (`download/registry.js` `holdSpeculative`,
   * torrent-tv/meta#180).
   */
  SPECULATIVE_HOLD: "thread.speculative-hold",
  /** Read a byte range; the body arrives as FRAGMENT messages. */
  READ_RANGE: "thread.read-range",
  /** Abandon an in-flight READ_RANGE (viewer gone, seek superseded). */
  CANCEL_READ: "thread.cancel-read",
  /**
   * The byte ranges of one file the torrent holds WHOLE, so the subtitle walk
   * can decide what it may read without asking the swarm. A list rather than a
   * question per cluster: a pass asks about every cluster of the file, and
   * hundreds of round trips for a walk meant to be free when there is nothing
   * new would be the cost of the split, not of the work.
   */
  HELD_RANGES: "thread.held-ranges",

  /**
   * Bytes of a range the torrent already holds, read from the store and never
   * fetched. The ordinary range read declares demand and steers the swarm,
   * which is right for a viewer waiting on a segment and wrong for a walk that
   * must pull nothing.
   */
  READ_HELD: "thread.read-held",
  /** Acquire all source pieces of an admitted input before copying its ranges. */
  READ_HELD_RANGES: "thread.read-held-ranges",
  /** Pin a completed file; only a matching release permits its eviction. */
  ACQUIRE_WHOLE_FILE: "thread.acquire-whole-file",
  RELEASE_WHOLE_FILE: "thread.release-whole-file",

  /** Shut the client down, optionally deleting downloaded data. */
  /**
   * How much disk the spilled pieces may take between them.
   *
   * Sent from the main thread, because the disk has one owner and this store is
   * not its only user: the segments an encoder produces are on the same disk,
   * and a ceiling one of two users sets for itself is not a ceiling. The worker
   * divides its share between the stores it holds.
   */
  SPILL_ALLOWANCE: "thread.spill-allowance",
  WHOLE_FILES_ALLOWANCE: "thread.whole-files-allowance",
  MEMORY_ALLOWANCE: "thread.memory-allowance",
  /** Profile this thread's processor for some seconds and answer with the profile as JSON text (opt-in, torrent-tv/meta#178). */
  CPU_PROFILE: "thread.cpu-profile",
  DESTROY_ALL: "thread.destroy-all"
};

/**
 * Messages sent worker → main thread, named the same way.
 *
 * @readonly
 * @enum {string}
 */
export const Event = {
  /** A command completed; carries its result. */
  RESULT: "thread.result",
  /** A command failed; carries a message (`Error`s do not survive the boundary). */
  ERROR: "thread.error",
  /**
   * Where a piece of the body sits in the torrent's shared pool — an offset and
   * a length, no bytes at all. The main thread maps the same memory and reads it
   * in place; see `piece-reader.js` for why this replaces sending the bytes.
   */
  FRAGMENT: "thread.fragment",
  /**
   * The main thread has finished with a FRAGMENT and its pin may be dropped:
   * a promise that nothing is reading those bytes any more. The one name here
   * that the main thread says.
   */
  FRAGMENT_DONE: "thread.fragment-done",
  /** A READ_RANGE ended; no further FRAGMENT names it. */
  READ_END: "thread.read-end",
  /** A log line, so worker output reaches the same place as everything else. */
  LOG: "thread.log",
  /** A structured process observation from the torrent thread. */
  WAIT_TRACE: "thread.wait-trace",
  /**
   * Available source bytes changed after verification or withdrawal.
   *
   * ANNOUNCED, not asked: the torrent is the only thing that knows a piece just
   * verified, and what anybody does about it — walk a subtitle track's new
   * clusters, say — is no business of this thread.
   */
  PIECES_CHANGED: "thread.pieces-changed",
  /** A resolved source handle closed; retained media readings must be released. */
  SOURCE_FORGOTTEN: "thread.source-forgotten",

  /**
   * A file has been downloaded whole and written out as a file. It is among
   * the whole files of `FACTS` when this arrives; what is told here is that
   * whoever waited for bytes of it can read on.
   */
  FILE_COMPLETE: "thread.file-complete",
  /**
   * What this proxy holds has changed: a torrent was added or closed, a file
   * was kept whole or let go. Announced by this thread, which owns both; the
   * main thread tells the server, which chooses proxies by what they hold.
   */
  HOLDINGS_CHANGED: "thread.holdings-changed"
};
