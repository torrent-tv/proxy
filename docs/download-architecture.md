# Download architecture

## Owners and maps

The viewer layer owns source selection, position, playback intent, pause time,
selected tracks and visible files. PriorityOrchestrator builds the per-output
production map and the merged per-file playback map. SourcePreparation owns
metadata and index work derived from those same viewers before an output exists.

DownloadMaps publishes one byte map per file. It combines exact playback input
ranges, native source playback ranges and metadata reads that returned missing
bytes. Only this publication can state download demand. A media read cannot
select a torrent piece, and a storage read cannot create download demand.

A metadata read with no viewer interval and no encode input behind it — the
track table, media info, keyframes or cover a file reads for itself — has the
file as its owner. It is published only while a present viewer has that file
chosen or listed, and published again when one does. The registry orders
groups across every torrent, so such a read left stated after its viewer moved
on held the first class for the whole host; on 2026-10-26 a film whose swarm
gave nothing kept every other film to the one piece its viewer stood on
(torrent-tv/meta#239). The line naming the first class also names which
`file:request` holds it.

The media layer resolves segment input once for both download demand and encoder
admission. It reads available bytes and returns a result, missing ranges, memory
requirements or an explicit terminal refusal. Results belong to the source file;
only outstanding work is withdrawn when viewer demand changes.

## Where a played segment becomes bytes

The projection from a played file's segments to the byte windows the swarm is
told about has one owner, `services/torrent/PlaybackResolution.js`
(`resolve(map)`, `clear`, `forget`). It is handed the file's playback zones and,
from `parts.playedOutputsOf(sourceKey, fileIndex)` (built in
`services/server/wire-outputs.js`), each output a present viewer plays: its
timeline (the same object, so the identity caches hold), its track choices, the
segment sizes read from the segment store, and the encoder speed. For each
segment it asks `services/media/segment-reading.js` which tracks it reads and
over which interval, and `services/media/SegmentSourceRanges.js` for the source
byte ranges, which are cached per range key and forgotten with their source. The
result goes to `DownloadMaps` as `resolvePlayback`, which stays the only
publication of download demand. `PlaybackResolution` keeps the order of awaits,
every `map.isCurrent()` check after an await, and the wait-trace P4.1 schema and
the `download map passes` log line, both byte-identical to before the move.

The start order is in `services/server/start-playback.js`: viewer changes are
subscribed (`parts.viewerChanges`, emitted `"change"`) before segments left
behind by an earlier process are adopted, and each change calls the source
preparation's `refresh`, then the download maps' `viewersChanged`, then the
state notification, in that order. `server.js` only constructs these owners
and calls `startPlayback` before `listen`.

## Publication and scheduling

DemandRegister retains windows by claimant and exposes a revision. SwarmSelection
projects them into public WebTorrent selections and storage priorities. Only
the highest missing urgency and priority group with the earliest required time
is selected. When it is satisfied,
the next group becomes eligible. The map retains all lower groups. The registry
applies this ordering across torrents sharing the host. Adjacent and overlapping
ranges in the eligible group are published as a union, matching the library's
public selection merging. Publishing background ranges alongside urgent ranges
would otherwise merge them and lose the urgent interval's independent selection.

What the torrent is told of a played file is kept from map to map
(`torrent/PlaybackProjection.js`): each output segment's demand and source
ranges, each range with the segments naming it, each band's ranges in byte
order, and the windows made of them. A new map reworks only the segments in the
stretches of film where it says something the last map did not — another
priority, level or deadline — plus the segments made or lost since, and the
next run's input group. A deadline is a time base plus a relative deadline; a
viewer playing on moves only the base, so such a map reworks no segment and the
windows take the base plus the earliest relative deadline they hold. A map
stated in absolute time, two viewers apart, is worked out whole.

A file's zones are resolved to bytes in the order of their deadlines, and the
first pass over a film works out thousands of them. Before that pass works out
a zone of a lower priority than any before it, what it has resolved is
published, with the zones still retained for what it has not reached; the
bytes the swarm is to fetch first never wait for the far end of the film. A
pass over zones already worked out publishes once, at its end. The start
forecast needs the whole pass, so the pass shares the main thread in equal
turns (`utils/take-turns.js`): it hands the thread back once it has run as
long as the rest of the thread took in its own last turn (torrent-tv/meta#178).

WebTorrent chooses peers, protocol blocks, request capacity and reassignment.
The proxy does not replace its methods. Withdrawn selections cancel obsolete
requests; selections shared by remaining demand keep their requests. `critical`
marks missing blocked-read ranges through the public API.

The one bounded exception is late-tail repetition. `download/TailRepeat` may
ask for a second copy only while a piece is in `SwarmSelection.requiredPieces()`
— the currently selected urgent class — and only when at most 16 blocks are
missing, a block has been in flight for at least one WebTorrent wire queue
(1,000 ms), and fewer than two copies are outstanding. It reads the current
required-piece map for each look, so withdrawal stops later repeats, and
disposal removes its listeners and timer. WebTorrent's ordinary queue-capacity
check still runs for every repeat. A refused request restores the freed
reservation; a missing or incompatible private entry disables repetition and
logs one bounded diagnostic, leaving the ordinary picker in charge.
WebSeeds are never repeat targets: WebTorrent's private request path asks a
webseed for the remainder of a piece from a block offset, which would exceed
the one-block copy bound. Existing in-flight requests are counted for every
missing block their byte range covers, including a webseed range. The ordinary
picker may still use webseeds.

`worker/WebTorrentTailRepeatAdapter` is the only live code allowed to inspect
private WebTorrent state and wire request queues. The adapter observes tails
and attempts one requested block. The download layer owns urgency, age,
tail-length and copy-count policy. Tail repeat and the download forecast use
the same definition of a received block. Its length must match the requestable
block length, including a short final block. Wire requests are timestamped
when accepted into the queue.

FutureDownload observes outstanding peer queues and measured peer rates. A
piece whose every missing block is asked for arrives when its queues say: a
block is reserved to the wire it was asked of. Every other missing piece is
left unknown, and the start forecast brings it at the source's measured service
in its own media order (`viewer/playback-readiness.js`). For the pieces with a
time it also counts the bytes not yet received; the registry states their sum,
over every file and viewer of the torrent, as `plannedBytes`, and the start
forecast brings those first. Until 2.101.4 this
module also shared the holders' own speeds out over the bands of the map; that
second model of the same supply came back on the polls where the forecast
answered 21 846 s and 160 774 s while the torrent carried 3.5-5.5 MB/s (r78,
r79, torrent-tv/meta#185), and it is gone. The estimate is conditional on
continued supply and successful verification. It never issues requests or
replaces WebTorrent's picker.
Source reports never wait for a forecast. They are answered with the last
finished one only for a torrent whose map and withdrawals are the ones it was
worked out on; a newer one is worked out beside them, one at a time, once the
maps change, storage is withdrawn or a piece arrives. What is held is read from
the store at the answer: a held piece is available now, and a missing piece
whose forecast time has passed is unknown. That "now" is the torrent thread's clock,
later than the moment the start forecast counts from, so the start forecast reads
what is held from the residence and takes a time only for bytes that are not. A torrent the last forecast does not
describe has its missing bytes estimated from the measured rate. A forecast
whose maps change while it is worked out is not kept. Unknown arrival affects the estimate, not download
selection or encoder admission of bytes that have actually arrived.

## Storage and input

Storage owns residence and atomic acquisition of available input. Held pieces
cannot be evicted. Capacity-driven removal follows the published map and announces
changed availability, causing unfinished media reads and input admission to retry.

The encoder receives complete admitted original-file ranges under its memory
allowance, through a loopback-only HTTP address owned by its run, read through
FFmpeg's `cache:` protocol so that a return to bytes already read is not a new
request: an OpenDML AVI's open goes from its super index to each standard
index and back, 390 requests on a two-hour film against 3 through the cache.
The cache's temporary file holds what the run read, at most what it was
admitted, and is counted on its disk by the budget. A file whole on the proxy's
disk is read without `cache:`: the cache would be a second copy of the film, and
a repeated request is answered from the file itself (torrent-tv/meta#574). The
first piece of an AVI of 1.19 GB with 195 indexes came so after 75-120 ms and
391-392 requests, against 46-75 ms and 197-198 through the cache (developer's
Mac, 2026-12-31). A file not whole on disk that is read without `cache:` is read
with `-short_seek_size 1`: FFmpeg otherwise reads on to a place ahead that is
nearer than the connection's receive buffer, past the end of the range it was
answered with, and ends with exit 0 after one picture. Each response
runs to the end of the retained range the read starts in: FFmpeg 6.1 takes a
shorter answer for the end of the input. From a file whole on disk it runs to
the end of the file. Missing positions return
503 immediately; reading never waits for the torrent. FFmpeg demuxes the original
container and selects its tracks. Matroska Cues supply coarse media ranges without
parsing media block headers. An AVI `idx1` or OpenDML index states every
packet's offset, length and keyframe flag, and its decoding position is its time;
the ranges are the header, the index FFmpeg reads at open, the first packet of
each stream and the packets of the interval, from the keyframe two before it.
Of an OpenDML index only the first parts that cover the interval are among them
(torrent-tv/meta#503). FFmpeg reads every part the super index counts, so the
answer names `edits`: the count in each stream's super index becomes the number
of parts the input holds, and 0 for a stream that is neither picture nor sound.
`OriginalInput` writes them into the bytes it answers, from memory or from a file
whole on disk; the stored bytes, which inputs with other counts share, stay as
they are. The rest of the index is asked for by the download map: the first
segment that is not urgent and not covered names all missing parts. The parts it
needs itself have its own priority. The rest stands a distance ahead of the
nearest viewer, at the priority of the film there and never urgent: the seconds
one part has covered so far in the stream whose parts are longest
(`readAhead.partSeconds`). Film of a higher priority than that goes before the
rest, film of the same priority is fetched together with it, and film of a lower
one after it, wherever the film was opened and whatever parts have arrived.
`DownloadMaps` works the place out from each map and keeps nothing. Where every
viewer in front of the asking segment has yielded it, or no part states a
distance, all parts have that segment's own priority. An output that lacks
the index is not asked again in the same pass; an output that lacks bytes of the
film is asked for every segment. The map of a native viewer leaves out what the
index does not cover yet.
AVI states no presentation time, so a picture whose codec may reorder is
re-encoded rather than copied (`KeyframeTable.copyable`). Original-source input
is enabled when every selected file can name its ranges this way, for fMP4 and
MPEG-TS output alike. Other layouts and AVI without an index retain their
existing indexed input:
a finite FFprobe interval does not establish addresses for the full future map.
A stopped or superseded request releases its
reservation. Completed segments remain available to every compatible viewer.

An original-input run is given one finite stretch of segments, copied once,
so FFmpeg opens the file once per stretch instead of once per segment
(torrent-tv/meta#158). The run starts once what FFmpeg opens with — the
header, the index, the stream search — is copied; the largest range, the film
itself, is copied after it in one read while FFmpeg opens, and
a read inside it waits for it (torrent-tv/meta#178). `EncodeInputs` ends the
stretch at the largest segment, within the plan's bound for the run, such that:

1. every byte of the stretch is downloaded whole now (storage's held ranges; a
   snapshot, and the copy refuses where a piece has gone since);
2. copying it takes no longer than opening the input: the copy service's
   recent capacity, every byte copied whole over each busy period of the
   service (from the first copy in flight until none is; a period in which a
   copy did not settle whole is not kept, torrent-tv/meta#257), times this
   output's recent open,
   which is the time from a run's spawn to the name of its first closed piece
   less that piece's encoding at the run's speed and less the time FFmpeg's
   reads waited for the stretch to be copied. Until both are measured a run
   gets one segment, or two while no speed of the output is known and the second
   is downloaded: a run measures its speed between two closed segments, and the
   open is derived from it, so with one segment a run neither would ever be
   measured (torrent-tv/meta#574). This bound is the copy's. A file whole on the
   proxy's disk is read there and not copied, so an input of such files alone
   reaches the plan's bound for the run;
3. it fits the memory the budget allows. Only one segment is required of the
   budget; a longer stretch is wanted like any other claim. A stretch over the
   allowance or the policy capacity runs as its longest prefix that fits, and
   only one segment over the capacity is terminal.

The run's end, its coverage claim and its failure identity are that stretch. A
failure inside it is recorded at the run's head under the stretch it was given,
so a retry from the head is a new stretch and the same stretch failing again is
refused. Segments past the stretch are placed by the plan when their bytes
arrive or memory is freed. The next stretch is copied once the run's own
stretch is, and an input prepared or held for a start the last plan of its
output does not place — one it starts or holds back, or the number after a run
it left alive — is withdrawn, and a stretch still being copied is dropped when
its read returns. The torrent thread reads a copy's pieces as many at once as
libuv has file threads (`UV_THREADPOOL_SIZE`, 64 as the proxy starts), each written
straight into the copy; a piece shared by several ranges is read once and
divided. One after another, every read from disk waited for the thread's loop
on its own (torrent-tv/meta#178).

A fully retained source is described by its whole files after its torrent closes.
It continues to answer availability and source facts without rebuilding a torrent.
Open admission reads participate in file ownership before asynchronous reading.

## Pause

A paused viewer retains its priorities until urgent selected input, output and
subtitle work is ready. Its priorities then gradually approach 1 as pause time
increases. They never become zero through attenuation. Competition is counted per
source file, including viewers using different outputs; a sole viewer keeps full
priority. Explicit resume restores full demand and a seek resets pause time.
