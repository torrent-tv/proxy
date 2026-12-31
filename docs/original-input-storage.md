# Original input storage (#ttv-181)

The container states `commonRanges` and `intervalRanges` before merging them
into `ranges`. Only that merged admission bounds FFmpeg's reads. Common parts
cannot be recovered by comparing merged ranges: near the start of a file the
stream-search prefix and the interval are often contiguous.

`OriginalInputStore`, owned by `EncodeInputs`, keeps disjoint copied parts per
source and file. Admission reserves only missing parts synchronously, before
an asynchronous read can start. A concurrent input joins the pending read.
Reads use the available-only source reader and never request a download.
Splitting new allocations at common-part boundaries prevents a retained prefix
from retaining a large media allocation. A partially referenced allocation
remains charged in full until its last reference leaves.

Runs and unfinished HTTP responses own references. Packet learning explicitly
retains its input until its asynchronous walk ends. Its prefetch is bounded by
the current stored part; HTTP streams existing slices through the end of the
admitted range, preserving compatibility with FFmpeg versions that do not
continue a shorter response. Unused common parts survive seeks while an output
of the file exists. They are wanted memory, not required memory, and can be
reclaimed by an allowance reduction or another input's reservation.

Each part keeps its pins by name: the lease of the input that pinned it
(`lease:<n>`), or `transient` for an admission's protection while its budget is
revised and for an HTTP response's pin. A whole reservation, made for a packets
input or for an original input whose sources state no common ranges, is named
`hold:<n>`, and an admitted input carries its name as `hold`.
`EncodeInputs.memoryOf()` states the reservations, the parts with their pins
and the owned files as a ledger, with the rule of
`services/encode/memory-ledger.js` that answers what an admission is charged
and what a hold frees. This store takes its missing ranges, its trim order and
what an unpinned part keeps from the same file, so the ledger and the store
are one code; the start forecast schedules its runs on that ledger
(torrent-tv/meta#257).

Three sizes have different meanings. `input.bytes` is the complete admitted
input. FFmpeg's on-disk `cache:` file is bounded by `input.bytesNotOnDisk`, the
part of it in files read from a copy. Reservations cover only additional memory. Copy-rate readings use only actually copied bytes and their
copy time; shared bytes and offset reads from completed files do not inflate
the rate. The target used by the download map retains its full-input meaning.

Completed files are leased from their existing worker-side store without
opening a torrent. The main thread opens the leased file, checks its length,
and streams requested offsets in bounded portions. When there is no file, or
one of another length, it says so as it releases the lease, and the worker looks
itself and takes the file off its list. The disk budget counts the
whole file once as required while any lease exists, and eviction skips it.
Closing a run leaves its HTTP reads alive; the last response closes the file
descriptor, releases the worker lease and reapplies the last disk allowance.
FFmpeg reads such a file without `cache:` (`input.wholeOnDisk`,
`services/encode/source-command.js`): its run goes to the end of the film, so the
cache would become a second copy of it, and the budget counts none. Where a run
reads one file from the disk and another from a copy, only the second goes
through the cache (torrent-tv/meta#574). An unavailable file releases its
lease and uses ordinary source admission instead.

The final `encode input storage of run` line reports full input bytes, copied
bytes, shared bytes and actual bytes read from disk after the input closes.
