# Keep WebTorrent internals in one worker-side adapter

The [issue](https://github.com/torrent-tv/meta/issues/306) and the existing [requirement](specs/one-way-per-task/spec.md#requirement-webtorrent-internals-are-touched-in-one-module-306) define this change. The inspected base is proxy `fcac96b1`.

## Implementation boundary

- Extend `services/torrent/worker/WebTorrentTailRepeatAdapter.js` as the sole owner of private WebTorrent property access and wire request queues. Keep the existing export used by `TailRepeat`. Inventory access in `FutureDownload`, `SelectionLimit`, `SwarmSelection`, `withdraw-claim`, `torrent-pool`, `dial-queue`, `dials`, `worker` and `held-objects`. Include reads, writes, method calls and aliases. Leave connection scheduling, selection and tracing policy with the current callers. Remove the private selection names quoted in `demand/Urgency.js` while keeping the explanation.
- Export the WebTorrent block size from the adapter. Use the same exact-length predicate for a received block in the download forecast and in tail repeat, including the last short block. The size comes from the pinned `torrent-piece` implementation. A nonempty slot with a wrong length does not count as received. Tail repeat must also avoid canceling or reserving an occupied incompatible slot. Keep the cheap rejection of pieces whose confirmed missing block count exceeds the tail limit and preserve the existing yield cadence in `FutureDownload`.
- Move request observation into `installWireRequestTiming(wire, onQueued, now = Date.now)`. It installs once per wire. It preserves the receiver, arguments, result and errors of the underlying request. Stamp the request added to the queue with its time and call `onQueued(index, offset, length, askedAt)` once. Refused requests without a queue addition leave existing timestamps alone. Keep peer labels, trace events and timing policy in `torrent-pool.js`.
- Keep Biome's restriction on general imports from `worker/` into `download/`. Use the narrowest composition that preserves existing call sites and tests. If an import exception is needed, permit only the adapter module. Preserve the wording and level of log sites shared with the separate logging task.

## Verification

1. Add a no-torrent source test for the existing boundary. Cover the tokens listed in the specification and the other private WebTorrent properties confirmed in the inventory. Cover the access forms used by current code, aliases, optional access, brackets and destructuring where applicable. Keep the file-boundary test independent of the adapter's class internals. Keep the earlier check of private file piece boundaries intact.
2. Keep the existing download and dial tests unchanged. Add separate checks for a full block, a short final block, an occupied slot with the wrong length, and one timestamp per accepted request. Use a fake wire and controlled clock. Verify duplicate installation, a refusal with a nonempty queue, forwarding the receiver and arguments, the underlying return value, and the behavior of a thrown request. If the timestamp export is new, prove the behavioral assertions with local mutations after the interface exists. A failed import alone is not evidence that these assertions distinguish behavior.
3. Use only affected files under `test/no-torrent/`. Verify the import graph cannot start a real torrent and load `test/no-torrent/support/refuse-torrent.cjs`. Establish a comparable passing time before choosing a local timeout. The full check runs in GitHub. Put the exact-length change in a changeset so the release job records it in the changelog.
4. On Home Assistant, compare the previous release and the candidate using the same two-hour film. Record startup, seeking and comparable `supply` and tail-repeat lines. Coordinate access with the logging task. A sample with no relevant tail-repeat activity leaves that part of the comparison open.

## Test plan

### Scope and risk

- The source boundary check covers all JavaScript under `services/`. The production access sites in the implementation boundary above and the common block size are checked by file ownership. Examples exercise comments, normal and optional property access, bracket strings, destructuring and receiver aliases. The existing private file-piece boundary check still covers `utils/`.
- The fake-piece and fake-wire checks exercise the two behavior risks in the adapter itself, namely classifying a received block and observing a timed request without changing its call semantics. The existing download, dialing and piece tests cover these consumers' behavior unchanged. The torrent startup, media, storage and browser modules do not get new unit cases because this change does not change their contracts.

### Levels and exact targeted commands

- AC-1 source check: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/webtorrent-internals-boundary.test.js`
- AC-1 adapter unit checks with fake pieces, fake wires and an injected clock: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/webtorrent-internals-behavior.test.js`
- AC-2 download examples: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/future-download.test.js test/no-torrent/swarm-selection.test.js test/no-torrent/selection-limit.test.js test/no-torrent/withdraw-piece-claim.test.js test/no-torrent/tail-repeat.test.js`
- AC-3 uses the GitHub required checks, which run `npm test` for the no-torrent tests, and checks that the changelog records any change to block arrival on release. AC-4 uses the comparative Home Assistant playback check in Verification.

### Cases

- A full first block and a correctly short final block are present. An occupied interior block one byte short is still missing, even when the library occupancy counter reports every slot occupied. It is also unsafe to repeat by canceling or reserving that slot.
- A wire accepts two requests with the same coordinates at distinct observed times. Duplicate installation preserves the first observer. A receiver, callback or argument change is visible to the fake request, and the wrapped call returns the original value. A refusal with a nonempty queue and an exception before enqueueing preserve existing queue entries and propagate the original result or error.
- Existing tests cover empty queues, multi-block queue ranges, a completed piece and missing rates. The new fake-wire cases exercise synchronous request acceptance and failure. They do not simulate connections, callbacks from peers or real timers.

### Baseline and exit

- Before implementation, the source check is expected to list the files with private accesses and the multiple block-size declarations. The fake-piece observation is expected to report zero missing blocks for the occupied but short slot. The occupied-slot repeat case captures the existing safety behavior. On the baseline the wire timing tests reach a missing public function. Once the interface exists, verify those assertions by separately removing the duplicate installation defense, timestamp assignment and queue-growth check, and by breaking call forwarding and error propagation. Verify block behavior by temporarily replacing exact-length classification with occupancy and by permitting repeat of a wrong-length occupied slot.
- Tests use deterministic inputs and no network, waits or timers. Load the refusal preload for each run. Run local targeted tests only with a measured passing duration from the same tests and use the GitHub required checks for the full command.
