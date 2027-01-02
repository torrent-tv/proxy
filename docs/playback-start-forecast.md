# Playback start forecast

## Product requirement and calculation scope

The goal is playback through the film without buffering interruptions. It does
not require scheduling every remaining segment before playback can start.
Precise calculation may be limited to upcoming playback, with a cheap
aggregate estimate of later work when useful. The horizon and detail must be
justified by measured playback reliability and computation cost. Resolving
exact distant source ranges or downloading the whole file is not a startup
requirement. The full-film scheduling described below records the audited
implementation, not a required architecture (owner clarification, 2026-10-25,
torrent-tv/meta#245).

## Audit scope and the calculation to retain

The atomic audit linked below records the earlier implementation and its
measurements. The current forecast follows the scope agreed in
torrent-tv/meta#245: use exact source ranges and segment timing near the viewer,
then estimate remaining source, processing and delivery work from aggregate
measurements. The goal is uninterrupted viewing; the forecast does not resolve
every future segment before playback starts.

The proxy still reports the first required segment estimate separately.
Readiness combines the exact near schedule with a duration-level suffix
estimate. Before enough source, encoder or link measurements exist, the result
states a specific noncomputable reason. Completed waits remain evaluation data,
not another ETA. The [atomic audit](https://github.com/torrent-tv/meta/blob/main/research/forecast-atomic-audit-2026-10-24-ttv185.md)
describes proxy `230cdb3` (2.107.6) and server `2a62d48` (0.66.6), before this
scope change.

```mermaid
flowchart TD
  History["Five medians from completed waits"] --> Early["Early numeric estimate: remove"]
  Input["Exact nearby source ranges and held bytes"] --> Near["Exact near schedule"]
  Missing["Unresolved near input"] --> Estimate["Aggregate file density and measured source service"]
  Near --> Gate["Playback readiness"]
  Estimate --> Gate
  Aggregate["Remaining duration and measured source, encoder and link rates"] --> Suffix["Aggregate suffix estimate"]
  Suffix --> Gate
  Subtitle["Chosen subtitle: finish of its read, or the missing fact"] --> Gate
  Gate --> Frame["Actual advancing audio-ready frame"]
  Browser["Init, remux, append, observation and playback"] --> Frame
```

## Comparing forecast cuts with observed outcomes

`ViewerRequests` submits a diagnostic continuity cut only for a newly computed
result of an admitted request. `continuity-prediction.js` reads the existing
first-required schedule at calculation, while the independent startup cut
reads the actual `startup-work.js` scheduler. A kept continuity answer refers
to the original result, not a deadline rebased on a new poll; a materially
changed startup calculation may still yield a new independent cut. The
chosen subtitle is a dependency of the continuity cut, but its later term is
not inserted back into the earlier capture. This does not change the stated
delay, scheduler, or gate. Trace-off execution does not extract a projection.
The [prediction trace and replay contract](forecast-prediction-trace.md)
specifies the recorded schedule facts, exact native owner binding and evidence
needed to attribute a later error. The absence of that evidence does not make
the model or the actual service zero.

## Current forecast

Processing readings retain the media produced (`workSeconds`) and active
processing time (`workingSeconds`). Their service rate is total media divided
by total active time, so splitting the same work into unequal pieces does not
change the rate. The observation's wall-clock span and descriptive rate means
remain separate quantities. Point-only legacy readings retain their previous
equal-work summary until measured work quantities are available.

Inside the configured look-ahead, the forecast uses exact segment boundaries,
mapped source ranges, held bytes, planned piece arrivals, measured encoding and
client delivery. When a range a piece reads has planned bytes and bytes neither held
nor planned, the piece waits for the later of the planned arrival and the end of
the rest at the measured rate. The time of a plan delays no download of bytes without one:
a plan is the queue of one peer, and the measured rate is of all peers together. Its bytes
do take capacity. What a torrent brings at that rate is one queue: the bytes still missing
of its planned pieces, for any file or viewer (`plannedBytes`, counted at `measuredAt`),
then the bytes without a plan, near window first. With peers of unequal speed a start can
still be stated early: a block not yet asked for may go to a slow peer, which no plan shows.
What is held is read from the residence alone: a time stated for held bytes is no plan.
`partlyPlanned` of the readiness line counts such ranges (`docs/logs.md`).
If a nearby map entry is unresolved, it estimates the input
volume from selected-file length and duration, reduced by the held fraction.
That volume is charged at the measured torrent rate; the estimate creates no
address for held bytes, arrivals or download demand, and never treats guessed
bytes as present. For a run whose pieces are not mapped (near window or
tail), the forecast also derives the run's byte range from the same density,
only to unite it with the container's common ranges and so split the run's
copy into header and stretch (see the run schedule below).
A malformed exact map entry remains an explicit refusal.
The torrent worker also states whether any connected peer has delivered data. With
no delivering peer, the source service is stopped: neither past download rates
nor queued arrival estimates price missing bytes, in the near window or tail.
Locally held bytes still count. A change in that observed fact ends a kept
forecast and the measurements remain available when a supplier returns.

The subtitle the viewer chose inside the file is joined to the media's forecast after it
(`withSubtitleReadiness`, torrent-tv/meta#261), in a kept answer too. `SourcePreparation.subtitleReadOf`
states the step its read is at and the cue packets it needs, `SubtitleOrchestrator.cueWorkOf` the packets
not yet decoded, and `arrivalOfRanges` when their bytes are here, by the held ranges and the torrent
thread's arrival forecast. The packets are priced by the last measured read of the same track of the same
source, in packets per second (`scheduleStartupWork`). The start waits for the later of the two. A missing
fact is named in `subtitles.unknown` and never read as 0: a missing piece without a forecast arrival is
not estimated from the download rate, because its place in the queue is not known. The contract is in
[`browser-proxy-contract.md`](browser-proxy-contract.md).

Past the look-ahead, the forecast does not visit each segment. For each
unfinished source file it estimates remaining bytes from file length, duration
and the fraction not already held or mapped. It estimates unfinished output
work from each track's remaining duration, made on the processor the tracks
share (see "Shared resources" below), and
delivery from output size per media second, priced by the link's last transfers (below). Shared
source files and the client link are charged once. The suffix work scales with
the number of sources and tracks rather than the number of segments.

This suffix is an aggregate estimate. It predicts the effect of measured
sustained rates on the remaining duration, not the arrival time of each future
packet or frame. Exact near scheduling protects the upcoming work; the suffix
accounts for a source, encoder or link that cannot keep pace over time. New
exact ranges and measurements replace estimates on later polls.

Each delivered fragment is in the page only once the page has processed it:
its bytes times the page's measured browser processing rate
(`services/viewer/browser-processing.js`). The page's processing is one
service for both tracks, and its rate is the page's own work over the bytes of
the fragments of both tracks that it reports from its last 30 s: the time
during which the page was parsing them or executing one of their appends after
their loads ended (the length of the union of those spans). A moment when an
append executes while the parse runs, when appends to the picture and the
sound buffer execute together, or when the picture's and the soundtrack's
processing overlap, counts once; a moment when they did not overlap counts as
it happened. An append's wait in its buffer's queue or behind the picture is
not counted, nor is an append that ended after the fragment was buffered, which
belongs to a later load of it. A fragment whose parse began before the 30 s
window is not used: an append of its own may have left the report with the
window. The page processes one fragment at a time, in the order the fragments
are delivered, so a fragment waits while the page processes the other track's.
hls.js asks for a stream's next fragment only after the previous one is
buffered, so a track's next transfer starts when that processing ends, while
the link serves the other track. In the suffix a measured track finishes no
earlier than its own bits alone on the link plus its own processing, and
the page finishes no earlier than the later of the near window's processing
and the start of the suffix's delivery, plus the processing of every track's suffix.
A track with no usable fragment of its own is charged nothing, does not wait
for the page and is named `browser-processing-unmeasured`; the result's
`browserProcessing` states each track's own sample count and the page's rate, or
that reason.

The link's price is a replay of its own last transfers (`services/viewer/link-transfers.js`,
torrent-tv/meta#263): S bytes will take as long as the last S bytes took. Each viewer's media
transfers are kept from every page report: the finished ones from the fragment samples, first
byte to last, and those still open by the bytes that came between two reports. The replay goes
back over the time at least one of them was on the link, so transfers side by side share
one stretch of time, and past the kept bytes it goes on at their overall rate. All jobs of the
link and then the rest of the film are one run of bytes in it, so cutting the same bytes into more
pieces changes nothing. The newest link sample is the price only until the first media transfer is
known: read alone, a small fast piece of sound hides the large slow piece of the picture before
it. The rule reads the past: a host that becomes loaded after the last transfer is not foreseen.
`linkReplay` of the readiness line says what was read (`docs/logs.md`).

A wait counts only while it still helps. hls.js asks for no fragment at or beyond the position plus its forward
limit until playback advances, so after a wait of w seconds it asks for a piece d seconds ahead at w + d - limit. Until the
page is full a wait lets it fill, and until late media beyond the limit is ready a wait lets that media come. Past that point
playback and requests move together, and the same stops only come later. The forecast therefore compares two times for
a piece beyond the limit: when it is in the page as forecast, and when it would be there, counted from the start of playback,
with the page full and everything made. The delay is the first less the larger of the second and the media before
the piece. Each stream stops at the limit by itself, so the page is full once the media of both tracks before the limit is in it;
the pieces beyond it of the track that is ahead are not part of that moment. For a full page with all made the delay is 0. For a page that fills it is at most the time until it is full. If the link is slower than the
film, the film can stop later, and a longer wait makes those stops no shorter (torrent-tv/meta#263, `pageFull` of the
readiness line). In the rest of the film the encoder goes in film order, so what follows a piece whose source is late is made after that
source is here. A piece still to make that the page lacks and asks for before playback advances is due when playback reaches it, unless it is the film's
last; the film's end is the deadline of the last piece and of the media that comes over the link after the others.

The viewer's link is one machine with release dates and precedence
(`services/viewer/link-schedule.js`): whenever it is free it serves the job
with the earliest eligibility (the latest of its production readiness, the
page's release of its request, the completion of the jobs it must follow and
the completion of the previous job of its stream), and it does not idle while a
job is eligible. A job is link work only once the page has released its request
(`requestDemand` of the viewer's report, `browser-proxy-contract.md`): the stream has
at most one media request open and asks for the next only after the previous is
buffered and only below the forward limit hls.js gates on. Production being
ready is not a release, so a ready audio fragment is served before a video
fragment that is still being made, and a request released later than its
production is served from its release. The jobs of one viewer share one link
whichever channel they left on: the stream's init (readable when the proxy
keeps it, when the run opens or when its first piece is made, and shared with
its fragment rather than before it), the playlist a stream waits for, an open
link probe or control request (sized by its path; a control request by the proxy's own
answer: 0 bytes for `fragment-far`, the size of the latest progress answer for `progress`,
the newest completed request of its route, 0 bytes included, for the other control routes). The page's own other requests (its log
posts, and any path the proxy's grammar names no kind for) are no demand of the
link of the viewing: the forecast does not read them. The tail up to
`position + forwardLimitSeconds` is chained per stream after that stream's last
near fragment on the same schedule; the tail beyond it, a stream idle at the
limit are not scheduled as released: they are priced after the schedule's last
delivery and named in `demand.futureDemand`, and the future control traffic is
always named in `demand.unmodeled`. A stream whose next fragment the page
reported no release for is not priced at all: the forecast is unavailable. The
fragment a stream asks for next is the page's fact, because the loader of the
page's player decides it from its own buffer: it is the index of the stream's
open media request of the current viewing, else the `sn` of a stream that is
`FRAG_LOADING`, `PARSING` or `PARSED` (`loaderFragmentOf` of `request-demand.js`).
The fragment the page names is link work whatever the forecast's test of what the
page holds says of it, and the fragments of that stream below it are on the page:
the stream asks in order and holds one request. They are no job, and their served
ranges join what the page holds, so no hole stands where the page's range ends
short of a passed fragment's served end (a piece ending within the player's seek
tolerance of the position is not joined). A
passed fragment still ahead of the position joins only when a range the page reported
overlaps its served range; the first one the page holds none of contradicts the loader
and the forecast is unavailable (`request-release-unavailable`, detail
`loader-ahead-of-page`, naming `segment`, `pageSn`, `openIndex` and `heldTestIndex`), never
ready. A fragment the page names that the forecast does not place (not in the playlist,
or behind the near window) is unavailable with detail `loader-fragment-unknown`. When the open
request and a loading stream's `sn` name different fragments the forecast is
unavailable (`request-release-unavailable`, detail `loader-disagrees`, naming
`pageSn` and `openIndex`). Only for a stream the page names no fragment for (`IDLE`
and the other states) is the fragment the first piece, other than one ending within
the player's seek tolerance of the position, that the forecast's own test does
not count as held, the one test the schedule uses for the media the page already
has: the piece's served ranges against the page's ranges read with the report's
error and the seek tolerance (a track that reported no ranges holds what its
buffered seconds cover). A `STOPPED` stream the page marks `stoppedFor:
"seek-restatement"` (from the `stopLoad()` of a seek to its `startLoad()`, while
the page waits for the proxy's answer to the seek) asks for that fragment when the
proxy adopted the seek the request came with: its release is at
that moment (`seekAnsweredAgeMs`, the age of the time the viewer's record keeps with the
seek), not gated by the forward limit; without an adopted seek
the forecast is unavailable (`request-release-unavailable`, detail
`seek-answer-unknown`). A `STOPPED` stream without `stoppedFor` has no release
fact. An audio stream in `WAITING_INIT_PTS` (its fragment's bytes arrived before the picture's first
timestamps, and the page holds them) whose `sn` is the required fragment, with no open request for it, is
delivered: released at 0, no link work, class `completed`; with another `sn` it is unavailable
(`request-release-unavailable`). A stream in `WAITING_TRACK` (the audio track's playlist is not there yet) is read as
one in `WAITING_LEVEL`: an open playlist request of that track of known size is its dependency, else
`playlist-release-unavailable`. When nothing at the position is held, that is the
fragment containing the position, not one ending at or before it: hls.js 1.7.5 skips a fragment ending within its seek
tolerance of the position. The schedule prices that one only while the page holds nothing at the position, as its served
media can reach past its nominal end, or while the page names it as the one it loads: with media held from the position on,
hls.js looks for its next fragment at the end of that media. A piece past the
near window has no served ranges placed and is read by its nominal bounds
shifted by the page's clock, in seconds; its seek tolerance is measured from its
nominal end. Requests released together are served in the order the page released
them. The page states what it left out of its lists
(`cut`, `browser-proxy-contract.md`): a cut of `open` makes
the capture invalid (`request-demand-invalid`, detail `open-cut`),
a cut of `closed` is history trimmed and only removes a size a control request
could have taken from it (`competing-demand-size-unavailable`, naming `closedCut`).
The forecast reads the page's report through `forecastReportOf` of `request-demand.js`:
without the open requests of kind `other` and, of the closed requests, only the newest
completed twin (the same method, path without its query and kind) of each open `control`
request of a route the proxy does not size itself (`release`, and `/transcode/<id>/warm`)
and of each open `media` request of a session that is no output, the one twin
`demandJobsOf` sizes from (`newestCompletedTwin`); the report the viewer stored is
unchanged. The proxy owns the answers to `fragment-far` (204, no body: 0 bytes) and to
`progress` (a JSON body whose size the progress route notes with `ViewerRequests.noteProgressAnswer`, kept by `Viewer`,
read as `requestDemand.controlAnswerBytes.progress`; with no answer yet an open progress request is
`competing-demand-size-unavailable`), so an open request of those routes is sized by the proxy, not by a closed twin. An open `other` request that reaches `demandJobsOf` uncut, or one whose kind
cannot be told, makes the capture invalid (`request-demand-invalid`, detail
`other-in-report`; two open `other` requests of one route answer `open-route-twice`, checked first). Identical open requests of a control or probe route are separate jobs,
named in `demand.overlap`. What the page did
not report is never zero: no `requestDemand` or one the page says it lacks makes the
forecast unavailable (`request-demand-unavailable`), as do a contradictory
capture (`request-demand-invalid`), more bytes received than the fragment holds
(`request-demand-inconsistent`), a stream with no release fact
(`request-release-unavailable`, naming the track, state, `sn`, segment, the
open request's index and the forecast's own test's fragment), an init or
a competing request of unknown size (`init-size-unavailable`,
`competing-demand-size-unavailable`) and a stream waiting for a playlist nobody
asked for or whose size is unknown because ffmpeg serves its own playlist file
(`playlist-release-unavailable`). The result's `demand` says what it
used: the sizes of the page's lists as the forecast read them and what the page cut (`report`), for each stream the
fragment taken, who named it (`page` or `held-test`), the page's state and `sn`, the
held test's fragment and how many seconds the page's range that contains the start
of that fragment ends short of its served end, and the page's `stoppedFor` of a stream
it stopped for a seek (`required`), and the identical open
requests of a control or probe route (`overlap`). The readiness line carries it,
rewritten when the demand changes, the page's cut or the fragment taken included; a change
of the page's other requests alone does not rewrite it.

Readiness is held by the greatest lateness from the exact near schedule or the
aggregate resource finish against the media already ahead of the viewer. Slow
service adds startup wait when prepared media cannot cover the estimated work.
Missing distant addresses do not stop the delay from being computed or
published: the bytes of the tail with no source map are priced by the file's
density at the source's measured rate and the result is the answer's delay,
as in the near window (`docs/forecast-source-continuity.md`, "Addressed and
unmapped work").

### The encoder run schedule

Every piece to make is made by an actual run, and each run is one schedule, the
longest path of a small dependency graph: its admission, the copy of its input
before the admission answers, then its opening beside the copy of the rest of
its stretch, then its first piece. Each term is a measured quantity with the
definition its measurement uses (`run-open.js` for the open, `EncodeInputs` for
the copy rate and the stretch bound) or it is unknown. The output's input says
which path its runs take: `packets` (nothing is copied), `original-copy` or
`original-file` (the whole file opened from disk, nothing copied).

- A piece inside a live run's span starts no earlier than that run's remaining
  opening (the open less the time since spawn, without stopped time and without
  waits for its copy) and its remaining copy, and is charged no admission and
  no opening.
- A piece inside a prepared stretch (admitted, not yet taken by a run) spawns
  when its input is here; its opening overlaps the copy that remains, and the
  opening and the copy are charged once for the stretch.
- Any other piece starts a run, asked for at the later of the track's previous
  production and the arrival of its bytes, and admitted when the memory of
  encoder inputs has room for its first piece (see "Shared resources" below).
  On `original-copy` the run's copy
  is split at its own start (`EncodeInputs.copySplitAt`): the container's
  common ranges (header, index, tail; for an AVI whose index is in parts, those
  of the last input resolved) and the run's own ranges are united (every
  range its pieces register, and those of the pieces its stretch passes over,
  not their hull, which is the whole file: the registered ranges include the
  common ranges),
  every range but the largest is copied before the answer and the largest,
  usually the stretch of film, while the run opens: the start is the answer
  plus the longer of the opening and the deferred copy. Where the common
  ranges touch the stretch (a run at the film's ends) they join it, and with
  one range the whole stretch is copied before the answer. When the container's
  layout is not known the split is unknown and the run is
  `copy-service-unavailable`, term `header-bytes`. A stretch is the piece
  and the pieces after it whose bytes are held at its admission, within the
  stretch bound (`EncodeInputs.targetInputBytes`) and the memory room left at
  that admission; with no bound known a run holds one piece. On `original-file`
  nothing is copied and there is no bound (`EncodeInputs.admissionOf` states it
  as infinite).
- The suffix charges one such run for each stretch its source bytes need, one
  after another on the track. A piece's bytes there are those its source map
  names, or, where it has none, the file's density over it, whether other
  pieces have a map or not; a packet run has no end and is one run, and so is a
  prepared packets input, which covers every piece from its first. A piece of it
  is made after the openings of the runs up to its own and the work before it in
  film order: a later run's opening delays only what that run and the runs after
  it make. The first and the last piece of each run are judged. After a late source a copied
  run is opened again; a packet run is not.

A required term nobody measured is unknown and the forecast says which, with
the track and the piece, and no unknown is replaced by 0: `encoder-run-stopped`
(a suspended run holds the piece), `encoder-memory-admission-pending` (the
input's request was refused for memory and states no least it could run on),
`run-open-unavailable`,
`encoder-input-path-unknown` and `copy-service-unavailable`. The held start
says what its run charged: `run new admitted at 2.00s, header copy 1.00s, open
5.00s, stretch copy 4.00s`, and the later `encode-run … opened in` and `encode
input … stretch copied` lines give the measured terms to compare with.

A picture's open is noted when its run first reads a speed between two closed
pieces, not when the run ends: the first run of a film whole on disk ends with
the film (torrent-tv/meta#574). A run fed packet by packet notes its open the
same way: it takes only inputs that are ready, so its time to the first piece
holds no wait for one. `runStartSecondsOf` answers, in this order: the
output's measured open; the host's startup wait from spawn to first piece less
that piece's encoding, where that is above 0; else the whole time a run of the
output took to its first piece, noted where the open could not be told from that
piece's encoding (`run-open.js`); else the whole startup wait; else unknown. The
last two are the most an open took: a piece that takes longer than the startup
wait is never an open of 0 s.

An audio-only output's run opens in the startup of its codec and operation on
this host (`runStartSecondsOf` in `services/server/wire-outputs.js`, read from
`AudioReadings` in `services/encode/AudioReadings.js`), from two sources in this
order: the startup benchmark of the packaged sample of that codec, measured at
a proxy start when transcoding is on (`benchmarkAudio`,
`services/encode/measure-host.js:263-265`), else the startup measured on the
opened file. A codec no sample has (WMA Pro, torrent-tv/meta#239) is measured once per
proxy process, on the input of the first packet-fed run of such an output:
`measureAudioStartup` writes that input to one `ffmpeg -benchmark -f matroska
-i pipe:0` beside the run, and the reading keeps the definition of a packaged
one, the elapsed time less the printed `rtime`. Until it ends the open is
`run-open-unavailable`; a failure leaves it so for that codec and operation
until the proxy restarts. The line `audio calibration: wmapro->aac measured on
the opened file "<name>" piece #<n>: startup <s>s, speed <x>x`, or `could not be
measured … : <reason>`, says which; the start summary `audio calibration: <N>
short packaged-sample measurements in <T>s (<codec>-><operation> <s>s, …)`
lists the packaged startups beside it.

### Shared resources

The tracks' runs share three resources of the proxy (torrent-tv/meta#257):
the processor, the copy service the inputs of original files are copied on,
and the memory encoder inputs may hold. Each track's pieces, in media order,
and then its tail are a chain of work (with a chain of its own for each live
run that makes a piece of the near window, below), and the chains are scheduled
together (`services/viewer/resource-schedule.js`) as a fluid schedule
dispatched by events: between two events the stages that are active share each
resource, and when a stage ends (a piece is made, a copy is done, memory comes
back) the shares are worked out again, so a track that ends hands its part of
the machine to the one still encoding. Stages on different resources overlap:
a piece is encoded while another run's input is copied.

The tail's encoder work is that of its pieces not made. A live run's progress takes off only what it did of
those pieces: the made ones are already left out.

Every run of a track's output is that track's work. Each live run that makes
a piece of the near window is a chain of its own, beside the track's main
chain, so two runs of one output alive at once both produce from the snapshot
and the running set holds the output twice while both do; a run's chain gives
its run's hold back after its last piece when the run ends in the window. The
main chain makes every other piece: it waits for a run's chain before the
first piece after that run, so a new run there is still admitted when the
piece before it is made, and for every run's chain before its tail; what
comes back at the end (a run reaching past the window, an input whose piece
is not in it) comes back at the end of the main chain, after the tail. A run's
chain is placed before its track's main chain, so when both ask for memory at
the same instant, the run's chain is asked first. A live run that makes only
tail pieces is part of the tail's one processing stage, one entry of the
running set (a recorded limit: two such runs handing over inside the tail are
charged less contention for the overlap, never more).

The processor serves each track of an interval in one of two ways, decided for
each track on its own:

1. Effective: the track's measured rate, used unchanged, when its readings
   cover the interval, that is when the interval's running set (the outputs of
   the forecast's tracks encoding then and of the other encoders running now,
   one entry per run) is contained in the set they were taken in, both as
   multisets. A rate reached beside more encoders is a lower bound of the rate
   beside fewer of the same ones, so it cannot promise too much; in an equal
   set it is the rate itself. A speed reading carries that set as its scope
   (`EncodeRuns`, from `EncodeOrchestrator.runningOutputs`), or none when the
   set changed during it; the forecast summarizes only the readings of the
   newest reading that states one (`ViewerRequests` `trackRateReadings`), and a
   reading of no known set is not used as a rate. The scope chooses only what
   is summarized: every measured reading stays the encoder's capture, so the
   track keeps the processed seconds and ranges of its live runs. A measured
   rate already contains the penalty, the machine's share and the other
   encoders, so none of them is applied to it.
2. Intrinsic: a track whose readings do not cover the interval progresses at
   `C / (p × (Σc + B))` film seconds per second, with `C` the share of the
   machine encoders get (`ProcessorBudget.leftKnown()`), `p` the measured
   penalty for the other running jobs (`penaltyFor`), `c` each encoding
   track's price on a quiet machine (`EncodeCost.costAtMostOf`), the measured
   tracks' too, since they take their part of the machine, and `B` the
   background's price. A picture nobody has priced, read only beside other
   encoders, is charged that whole reading, with the others' work in it: the
   most it can cost, so no interval it prices promises more than was seen
   (torrent-tv/meta#574). The background is the running set's runs of outputs
   that are no forecast track's, as a multiset; a run of a track's output is
   never background. A cost, a penalty or a capacity is needed only in an
   interval where some track is priced. Where the host's load is not known,
   `C` is unknown and such an interval names it
   (`processor-allocation-unavailable`, term `capacity`). A soundtrack's price
   learned beside the picture has the penalty of its reading taken off, and a
   reading taken beside another encoder is not kept as a speed alone, so the
   penalty is not charged twice, except for that unpriced picture, whose wait
   is then stated too long and never too short.

An interval counts as effective when every track in it is measured, and as
intrinsic otherwise; each piece states the model that served its own track.

Copies on one copy service share its capacity equally. One copy service is
measured, the reads of the torrent thread (`EncodeInputs.COPY_SERVICE`), and
its capacity is every byte copied whole over each busy period of the service
(from the first copy in flight until none is), so two copies at once do not
each read half of it; the `stretch copied` line says `beside <k>`, the most
copies in flight during that copy.

Memory is admission only, and its one owner answers it. `EncodeInputs` states
the memory of encoder inputs as a ledger (`memoryOf`: the allowance the
machine budget would grant the next ask, `MachineBudget.grantableFor`, or what
it last gave where that is unknown; the policy's capacity, every whole
reservation by its hold, every part of the
shared store of original inputs with the holds that pin it, the files with an
owner) beside its rule (`services/encode/memory-ledger.js`), and the schedule
carries that ledger and adds no byte of its own. The rule charges an admission
only the ranges no part holds yet, none for a file read from disk, and a
packets input its piece's bytes after the unused shared parts are trimmed;
what a hold frees when it ends is what no other hold still pins, and the
common ranges of a file stay while the file has an owner. A new run is
admitted under a hold of its own when the rule admits the claim of its first
piece (`admissionOf(output).claimOf`); its stretch is the pieces whose claim
the rule still admits, and its copy reads before the answer and while it opens
what the rule's answer says is not held yet. The hold of a run or a prepared
stretch is given back when its last piece is made; a request refused for
memory that states the least it could run on is scheduled the same way. A run
fed packet by packet holds the input of the piece it writes and of the piece
after it, each under its own hold, the next prepared as soon as a piece is
taken (`next-packet-input.js`): the input ahead is admitted when a piece
starts if the rule admits it, the input of the piece made just before being
given back in the same instant; otherwise it is taken when its own piece is
due, and if the rule does not admit it then either, the run ends there, as
`nextPacketInputs.next` answers null, and the piece begins a new run with its
opening. Each input comes back when its piece is made, a prepared packets
input included. A live run names the hold of its input, and a live packets
run each input it holds now with its piece and hold (`heldInputs`, from
`EncodeRuns`). Memory held by anything else, or under a hold nobody names, and
the other encoders running, go on through the forecast: an admission only
their end could answer is `encoder-memory-release-unknown`, not a guessed
time.

A term the schedule needs and is not given is named in `unavailableResource`
with the resource, the term and the track, and never taken as 0:
`processor-cost-unavailable` (term `intrinsic-cost` for a track without a price
in an interval where some track is priced, `background-cost` with the other encoders'
`outputs`), `processor-allocation-unavailable` (no processor facts, an unknown
share of the machine, term `capacity`, or no penalty for a count of jobs),
`copy-resource-unavailable` (term
`resource-identity`: two copies at once, one of no copy service),
`copy-service-unavailable` (a copy service with no capacity),
`encoder-memory-unavailable` (no memory ledger stated, also after a release),
`encoder-memory-charge-unavailable` (a claim the input cannot state, with its
term: `common-ranges` or `input-path`) and
`encoder-memory-release-unknown`; `resource-facts-unavailable` when the
forecast is given no resource facts at all. The result says
`resourceAllocation` (intervals of each kind, the seconds each processor model
served, `effectiveSeconds` and `intrinsicSeconds`, and the machine's largest
use), `capacityShare`, `capacityKnown` and `penaltyMeasured`; the readiness
line also says the `background` and, for each track, the scope its rate was
summarized in (`readingScope`) and how its readings divide by scope
(`readingsByScope`: summarized, another scope, none). A held start by a piece
of the window says how the processor made its piece and how long its run
waited for memory: `; processor intrinsic 2.00x with 2 running; memory
admission waited 1.00s`. A hold says its `stage`, `window` or `tail`; a hold
by the tail names the tail's first piece not made and is said as the tail's,
with its processing stage and no run:
`by the production of the tail of <track> from #2 in 1440.00s against 840.00s
of media before it; tail work 720.00s from 0.00s to 1440.00s; processor
intrinsic 0.50x with 1 running; background none` (`holdingTail`; the first of
the two times is when its first piece begins to be made, and the readiness line also says
how many `openings` the tail was charged and their `openingSeconds`). A hold by
production tells the encode orchestrator the piece it waits for at either
stage (`noteViewerWaiting`): for a tail hold, the tail's first piece not made,
so the run making it is judged first; a tail hold with no mapped piece tells
no piece.

Recorded limits: a run that is opening or waiting for input is in a reading's
running set but holds no processor in the schedule, and a set that changes and
changes back between two readings is not seen; the tail's runs are admitted
without a wait for memory, its processing being one stage; one copy service
serves every copy until copies are measured on two devices; a track's tail is
dated at the mean rate of its one stage, so a stretch it makes while another
encoder slows it is dated too early (up to 148 s needed and 0 stated in a
constructed scene, torrent-tv/meta#263).

The audit's other findings about service measurements and delivery remain
evaluation questions for field measurements. They do not require scheduling
every remaining segment.

Critical review: future rates can change, average byte density is an initial
mapping rather than an exact packet index, initial audio sample-work scaling
does not model every decoder's nonlinear cost, and the browser's processing
rate is measured on fragments already buffered, so a track is unmeasured until
the page has buffered one of its fragments, and the init's loading and append
are not charged. These are approximation limits, not hidden weights.
Actual progress, segment sizes and link observations refine the prediction.
The client countdown uses elapsed local monotonic time; expiration cannot
authorize playback. Only the proxy's readiness and real track coverage can.

Zero service, missing media facts and a genuine timestamp gap remain explicit
noncomputable states. The UI reports their causes instead of an estimating
placeholder or a fabricated duration.

## Joint service observations

The forecast above is one schedule at one rate per service. How far the
moment the first required fragment of every required track is in the page and
processed (`first-required-fragments-processed`, `firstRequiredSegmentsSeconds`
counted from the snapshot) can move is enumerated from what was observed
(torrent-tv/meta#263, `services/viewer/completion-support.js`). The event
excludes the opening work, the rest of the film (`delaySeconds`), the creation
of buffers and the init append, subtitles, the page's next look at the gate,
the play request and the first advancing frame; nor does it state the
uncertainty of the amount of work, the size of a piece not made being an
estimate.

The schedule never looks ahead, and the page processes one fragment at a time in
the order of its queue. The moment is the end of the processing of the last
first required fragment in that queue; a fragment behind it cannot change it.
Two other moments bound the rest:

- the ENTRY, the latest moment at which that fragment or one ahead of it in the
  queue enters the page. A fragment ahead can enter after that last required
  one, when the latter has no bits left to send and the one ahead, released
  earlier, is still on the link. When the processing of everything ahead is
  measured, the moment is later than the ENTRY; an unmeasured fragment ahead is
  charged nothing, so the ENTRY can then be the later of the two, and that
  fragment leaves the answer unsupported anyway;
- the LAST CHOICE (`decidedAt`), the latest moment at which a job became
  eligible, among the jobs the link had chosen when the last first required
  fragment entered the page. The link chooses among eligible jobs and never
  interrupts a transfer. What an encoder, a copy, an opening or a download
  begins at or after the last choice is ready later still, however fast it is,
  so it cannot get in front of that fragment. Only the link and the page can
  then change the moment.

A planned arrival has no beginning, only a planned time, and bytes can come
earlier. It counts from the moment the schedule first ASKS for them: a chain
comes to the piece they are for; or, after the snapshot, a new run looks at the
piece for its stretch, or a run fed packet by packet looks at it as its next.
A piece waits for the plans of its own bytes only, because no download queues
behind the time of a plan. What a torrent brings, the bytes still missing of
planned pieces first, is one queue that its rate moves from the beginning, so a
download has no beginning to compare: it is named whenever the last choice is
later than the snapshot. The forecast names
the services that are left (`firstRequiredServices`):

| Service | Resource | Named when | Observation |
|---|---|---|---|
| `delivery` | `link` | a transfer with bits to send starts before the entry | the finished media transfers of the page's current clock; its link samples until there is one |
| `page-processing` of a track | `page` | a fragment of the track, of the near window or the tail, is that fragment or ahead of it in the queue | the fragments the processing rate would use |
| `encoding` of a track | `processor` | an interval that begins before the last choice serves the track at its measured rate | the readings of the newest running set |
| `encoding` of a track, term `intrinsic-cost` | `processor` | an interval that begins before the last choice uses the track's price: it serves that track, or one encoding beside it, at the price | none |
| `download` of a source | `torrent` | a near piece has bytes priced from the measured rate, and the last choice is later than the snapshot | the torrent's rate readings |
| `planned-arrival` of a source | `torrent` | the schedule asks before the last choice for bytes that wait for a plan of the source | none: a plan |
| `run-open` of a track | `encoder-run` | a run comes to an opening before the last choice, a live run's remainder included, also one that ended while the run waited for bytes | none |
| `input-copy` | `copy` | a copy is under way before the last choice | none |

What begins exactly at its bound is not named. A moment that never comes rests
on everything the schedule put to work.

Fragments that enter the page at the same moment have an order in the queue, the
one `link-schedule.js` gives them (`pageOrder`), and that order decides. A
moment of 0 rests on nothing. A required track whose page processing is
unmeasured gives no moment, and only those tracks are named; another track
with unmeasured processing, a fragment of which is ahead in the queue, is named
with the same reason, the schedule charging it nothing.

A page report is made at one moment of the page's clock and received at one
moment of the proxy's, and nothing before it was sent can depend on what
happened after it was received. `ViewerPlaybackState` keeps these cuts, one per
report a forecast read, over the look-ahead by the proxy's clock and for one
page clock. An
observation made on the page lies in the interval between two cuts in which it
finished by the page's clock, one made on the proxy by the proxy's; the two
clocks are never compared. A proxy event during a report's transit falls on
the earlier side although the page had sent already; each observation is still
used once. A joint window is the shortest run of consecutive intervals in
which every named service finished an observation; windows are taken from the
newest cut backwards and share no interval. No length is chosen: the service
observed least often sets it. A fragment loaded twice is left out before the
windows are cut.

Each window is one scenario of probability one over the number of windows.
The forecast runs again on its own input with that window's observations in
place of the encoder, download, link and page observations, read by the same
summaries (a track with no page sample in the window has none in the scenario:
the page's rate is one over every track), and its `firstRequiredSegmentsSeconds` is the scenario's
completion. The run has `stopAfter: "first-required-fragments"` in its input: it
returns once the transfers and the page's queue are scheduled. No schedule is cut
short, since a tail that starts before the completion takes part of the
processor, the link and the page; what is not computed is what only reads the
schedules (the constraints of the start, the tail's source, the stock and its
room). The completion and the services are therefore the whole forecast's, and
a stock that does not fit the room refuses no scenario. Rates of different windows are never combined, no distribution is
fitted and no completed wait enters. The answer is `completion`:
`pointSeconds`, `immediateProbability`, `supportCount`, the `support` (each
completion with its window and probability) and the `uncertainty`
(`leastSeconds`, `mostSeconds` and `expectedRelativeError`, the loss the point
minimizes, null without a point, at a point of 0 and for one completion).
Fragments already held are one completion of 0 with no window.

A named service without an observation that shares a window leaves no number:
`unsupported` names it with `no-matching-sample` (no owner holds an
observation of it) or `no-shared-window` (none between the kept cuts, or none
in a scenario's window) or `browser-processing-unmeasured`. A scenario that
rests on such a service, or has no completion, refuses the whole answer with
its `window`: leaving it out would take its outcome out of the distribution. A
forecast with no answer gives its own `reason` with what it named.

The support is made after a fresh forecast only, never for a kept result, and
after the page's answer is determined: the answer has nothing of it and the
request does not wait for a scenario. Where no scenario runs, the line can be
written before the answer leaves. One support at a time is made for a viewer and
output. When the action changes, the viewer leaves or an output is removed, the
support ends unsaid. The `completion support` log line carries it.

The scenarios run on the main event loop, which also hands the media to the data
channel, so they delay the delivery beside them by the time they hold it. Each
runs in a turn of its own, so the longest hold is one scenario. The first support
of an action that has windows runs, and then only one with at least twice the
windows of the last one begun (the factor 2 is chosen; the count is kept for a
viewer and output), so the supports of an action on one output run fewer than
twice the scenarios of the largest. On synthetic films of
two tracks with 2,000 pieces each a scenario took 3.0 to 3.7 ms beside a
forecast of 11.6 to 26.4 ms with live runs to the end, and 10.3 to 13.6 ms beside
18.3 to 33.1 ms with new runs in the tail (2026-12-25). At the field's 106 ms a forecast, measured before
the forecast placed its tail piece by piece, a 30 s wait with a report and a
window every 1.5 s then has 31 scenarios and an estimated 0.6 s to 1.4 s of
them, against 190 and 20 s with whole forecasts at every report.

## Input capture contract — ttv-254

The proxy carries provenance beside forecast values. Capture intervals use the
owner's monotonic `performance.now()` clock and are interpreted only when the
owner epoch matches. Browser marks are serialized as
`performance.timeOrigin + performance.now()` so a browser can bound their age
through a later response on that same clock; proxy and worker marks remain
relative to `performance.now()`. A missing, malformed, superseded or cancelled
input stays unknown or invalid; calculation time never stands in for its
capture time.

| Input family | Owner and units | Capture interval and epoch | Action, seek and revision | Validity and unknown reason |
|---|---|---|---|---|
| Source | Torrent worker; byte ranges, arrival times in milliseconds on the proxy host and the bytes still missing of planned pieces | `sourceCapture.startedAt..completedAt` bounds file stats; `downloadForecast.capture.startedAt..completedAt` separately bounds arrival-range calculation. Rate histories retain each reading or their aggregate capture interval. All use the worker thread's `performance.timeOrigin` | The proxy adds the active wait action and the id of the viewer's seek; worker revision advances for each snapshot | Valid only when the owner returns complete ordered intervals and current source facts. No source handle, failed stats, unavailable arrival forecast, old epoch or malformed interval stays unknown with a reason. |
| Link, media transfers: the forecast's price of the link | Browser; bytes, first and last byte in milliseconds | Each finished transfer from its fragment sample, each open one between two reports, on the page's clock (`captureClockEpoch`) | Kept per viewer from every accepted report; a new page clock clears them, a new reporter epoch clears the open ones | Used when the first byte is known and earlier than the last. With none, the link sample below is the price. |
| Link sample | Browser; raw delivery rate in Mbit/s, converted to byte/s; the forecast's price only until a media transfer is known | `startedAt..completedAt` of `link.sample` bounds the transfer that produced the rate; the browser's `performance.timeOrigin` is `clockEpoch` | None: each transfer is one event, and a later one replaces the reading | The contract refuses a sample without a rate, an interval or an epoch, and one with no rate above zero or its times out of order changes nothing. No transfer remains unknown. |
| Encoder | Proxy encoder owner; media seconds per active second and processed media seconds | A measured speed reading carries its own monotonic capture interval; proxy process `performance.timeOrigin` is the epoch. Run progress carries its monotonic update point. A projected speed has no capture interval or epoch. | The proxy attaches `waitId`, the id of the viewer's seek and the ordered measured-rate revision. A projection records its source (`stored-encode-prediction` or `current-cost-projection`) without inventing a revision. | Measured samples are valid only with complete ordered intervals in one epoch. A prediction may still seed the numeric rate trend, but its capture is `unknown` with reason `projected-encoder-speed-has-no-capture`; it contributes no age. Missing owner marks, reordered samples or mixed epochs remain unknown. |
| Browser buffer | Browser; seconds and media-time ranges | `captureStartedAtBrowser..captureCompletedAtBrowser` bounds the report's viewer and buffer reads; the browser page's `performance.timeOrigin` is the epoch | The report's session id and seek id accompany the snapshot; a later report replaces it whole | Valid only for the address the page asks by (the output the progress request named, which a quality move leaves on the picture) and the seek of the request. A missing or invalid capture, a report of another seek or a cancelled output cannot supply fresh ranges. A report that came with the first synchronization of a store has no time of arrival (`bufferCaptureReceivedAt` is null): it may be older than the connection. |

The progress response preserves each family's capture record and returns age
bounds for browser-owned facts on the browser clock and proxy-owned facts
through the same progress request's monotonic transport bounds. The bounds keep
the measured inbound/outbound asymmetry: no half-RTT assumption and no
cross-host clock subtraction. A fact whose epoch or capture marks cannot be
reconciled has an unknown age. These records do not enable numeric first-frame
ETA; that ETA remains unavailable.

A speed reading is the film between the ends of two published pieces over the
run's own working time between the moments the encoder named them closed; input
waits and stops are not working time, and `-progress` reports do not enter it
(torrent-tv/meta#414). The run is told where a piece ends on the output's
timeline (`pieceEndSeconds`, given by `EncodeRuns`); a piece whose end is unknown
gives no reading. A reading holds no run's open, which the forecast adds as its
own term and `EncodeCost.learnFrom` must not learn again (torrent-tv/meta#247).
The run's first piece is the piece whose baseline is the run's start; its working
time holds the run's open, and a first piece with no known end, no film or no
working time since the start leaves the baseline at the start, so the next piece
is the first. A picture's first piece gives no reading, because the run's open is
derived from that piece (`runOpenOf`); the run logs it once, as
`encode-run #A..#B on <address>: first piece after <s>s of its own work, the run's
open included; <s>s of film; <s>s waiting for input or stopped left out`. An
audio-only output's first piece gives a reading with the run's open taken off,
where that open is the host's audio reading of the codec and operation
(`startupSeconds`, the open the forecast adds for it; `audioStartupSecondsOf` in
`wire-outputs.js`, asked by the run through `audioOpenSecondsOf`): with that open
`o` and working time `w > o`, the reading is the film over `w - o`, it states
`openTakenOffSeconds: o`, and the line is `encode-run #A..#B on <address>: first
piece <x>x — <s>s of film over <w>s of its own work less the run's open of <o>s;
<s>s waiting for input or stopped left out`. With no such open, or with `w <= o`,
it gives no reading and the picture's line is logged. A reading states
`fromClosedPiece`: true when its baseline is the close of an earlier piece of the
run, false for an audio-only first piece. The open of a run (`run-open.js`) is
measured only from readings with `fromClosedPiece: true` (the run's, else the
output's newest), else from the host's startup speed
(`EncodeCost.startupSpeedForOutput`) (torrent-tv/meta#481). A picture output with
no reading yet is forecast from `predictedEncodeSpeedOf`, else
`projectedEncodeSpeedOf`.

The encoder rate trend uses measured speed readings first. While none exists,
`predictedEncodeSpeedOf` supplies the output's stored encode prediction. At the
initial offer, `EncodeCost.notePredictionFor` uses the selected mode's startup
benchmark, the source decode model, already committed family work and machine
availability. A later encoder-mode switch can replace that value through
`EncodeCost.notePriceFor`.
`projectedEncodeSpeedOf` is the fallback: `EncodeCost.projectedSpeedOf` applies
the current output cost (measured run cost when available, otherwise the
startup encode or copy calibration), current contention and machine
availability. These values retain the numeric rate formula, but neither source
stores the interval, epoch or revision of a capture that produced the estimate.
The polling time therefore appears only in the trend calculation; it does not
become an encoder capture mark. A later measured reading replaces the projected
rate and carries its own original capture marks.

The forecast runs on the proxy's main thread, so it avoids repeating work
(torrent-tv/meta#178, torrent-tv/meta#539). It is computed for a viewer only
while that viewer waits (a viewer who plays or has paused is answered
`viewer-not-waiting`), and by one run at a time for each viewer and output: a
progress request that arrives while the run computes is answered
`forecast-running` and starts none. The last result that is `ready: false` with a
stated wait is kept with its MARKS. THE READ RULE: a leaf of the forecast's input is a
mark only if `predict` and the code it calls read it and its value changes by an event
(the position, the buffer, the segments, which source pieces have an arrival time, the
runs, the page's demand by the identity of the requests the forecast reads and its loader's
fragment, the chosen subtitle). The page's own `other` requests (its log posts) and the
closed requests that size no open request are not in the input (`forecastReportOf`), so
they are no marks: a request that opens or finishes among them does not end a kept result,
and an open `media`, `init`, `playlist`, `probe` or `control` request that comes or goes
does. Every other leaf is NOISE, in one of four classes: not read by
`predict` (the page's capture revision and times, the snapshot time, the attempt of a
request, the buffer limit, the count `cut.closed` of closed requests the page left out, which only words the
detail of an answer that is never kept); a clock age of an event the marks identify (the age of the
page's report, of an open request, of the loader's fragment, of a service sample); and a
progress or rate the forecast carries forward in its stated wait (the clock, the link's media
transfers, the link and source rate readings, the encoder's speed, processed seconds and range ends, the bytes
of an open request received, the arrival times); and a bound, the proxy's room
(`sourceStorageBytes`), which the forecast reads only to compare with the stock of its own
result: the room is no mark, the kept result stores that stock beside the result (in no
answer) and is untrue when the room no longer holds it. The pieces the encoder has made are
compared append-only: a piece added in the encoder's order does not end a kept result, a
piece lost, resized or added below the highest kept does. The table, each rule with its
class and the line of the code that settles it, is `NOISE_RULES` in
`services/viewer/stored-forecast.js`; a leaf no rule names is a mark. A later request
whose marks are equal and whose stated wait has not passed is answered from the kept
result, with the wait that remains and `stored: { ageMs }`, and calls no forecast. A field
the input gains later ends a kept result and nothing untrue is served. A request that finds a
kept result untrue writes one line, `forecast kept ... ended after ... and <k> request(s)
answered from it; a mark changed: <name>`, `k` being 0 for a result no request used and
`<name>` the path of the first differing leaf, or `sourceStorageBytes` when the room alone no
longer holds the stored stock (a name, no figure; the marks are compared first, then the
room, then the stated wait) (`logs.md`, "Forecast run lines"). A kept
result never says ready: the release comes from a run. The stock the start has to hold
(`cushionBytes`, with `storageBytes` and `tail` beside it) is the proxy's own: the forecast
computes with the room (`sourceStorageBytes`: the machine budget's limit minus the stock
other viewers' starts reserve) and notes the stock it asks for as the viewer's reserve, but
none of the three leaves the proxy. A kept result ends when the room falls below its stored
stock (`stockFitsRoom`, the forecast's own comparison, strict and with no tolerance); a room
that rises, or falls and still holds the stock, leaves it, and a result with no stock has no
room condition. When the stock is larger than the room the forecast's
reason is `cushion-exceeds-storage`, no wait makes the start safe, and the progress request
is refused `409` `no-capacity` (`figures: null`, no `playbackReadiness`) on every request
that finds it, in every wait; the viewer is not released and no result is kept for it
(`browser-proxy-contract.md`). A piece
already played that was never read and is not made is left out before anything
is converted: it is not scheduled, not where a track starts, places no unread
piece and lends no frame to what the page holds. The exact edges of a piece are
converted once and kept with it; the pieces an output hands over between polls
are the same objects while their edges, read ranges and torrent inputs stay the
same. The request hands the forecast the first piece and the pieces inside its
configured near window. The suffix estimate uses track and source totals; it
does not build a schedule for each later piece.

This forecast covers part of the viewer's wait. The whole wait, from the
viewer's action to the first moving frame, is described process by process,
with its dependencies and shared resources, in `first-frame-wait-model.md`.

## Continuity is decided in exact time

The forecast lives in the viewer component (`services/viewer/`), because what
it predicts is how the viewer's browser will play; the request operation
(`ViewerRequests`) is handed it by `wire-outputs.js`.

1. **The file states integers.** A piece's media is read as presentation
   intervals in the integer ticks of each track's timescale
   (`presentationRangeSteps`, `services/encode/segment-formats/mp4-boxes.js`).
   Intervals are joined there only where they touch or overlap; the format
   states what the samples say and nothing about browsers.
2. **One function places a piece.** The position written into `tfdt` when a
   piece is served and the position its coverage is read at both come from
   `readTrackEdits`, which converts the movie-timescale edit into track ticks
   with one stated rounding. The reader and the writer cannot disagree.
   Serving moves `tfdt` so that the piece keeps its own presentation time under
   the init all pieces share, and the browser takes that init's edit off when it
   appends. The forecast therefore places a piece at its own presentation time
   plus the `timestampOffset` the page states, and never reads the shared init
   (`openspec/specs/media-clock`).
3. **Seconds from the page are exact fractions.** A buffered range, a position
   or a cut time arrives as a JavaScript number, which is a binary fraction;
   `services/viewer/media-time.js` converts it to that fraction exactly. No unit
   is chosen. A buffered range is widened by `REPORTED_TIME_ERROR`, the bound of
   Chromium's three truncations to whole microseconds, so that it denotes every
   exact time the report can stand for.
4. **The join rule holds in every engine.** The Media Source specification
   leaves the threshold to the implementation, so a gap counts as joined only
   when Chromium, Gecko and WebKit all join it: twice the gap within the two
   ranges' longest frames since a keyframe (Gecko's fuzz), and the gap within
   2002/24000 s (WebKit's `timeFudgeFactor`). Chromium's own bound follows from
   the first. Old iOS without Media Source plays HLS in a closed player, and
   nothing is derived for it.

Seconds appear again only for rates, schedules and the answer.

## A piece is finished when its frames reach its cut

A closed non-final fragment is reusable only if the end of its last frame, on
every track, reaches its muxer's cut less `SEGMENT_CUT_TIME_DELTA_SECONDS`,
the delta the muxer is configured with. That is a fact of production, so no
browser frame allowance is used to decide completeness. For explicit cuts the
closure channel is CSV: its reference packet end has not lost the fraction of
a movie tick that MP4's empty edit loses. The first reference packet's time is
recovered from that end minus the first piece's exact sample span (the first
CSV start is zero even after a seek), and is added to the relative cut times
handed to FFmpeg. Comparisons use integer microseconds, as FFmpeg's segment
muxer does. A stored piece without this closure reading carries the upper
uncertainty of its empty edit, read from the movie and track timescales.

The audio filter of a transcoded WMA Pro run labels each decoded sample by its count after the decoder's start delay
(`encode/decoder-start-delay.js`, `asetpts='max(PTS,<first audio packet time>/TB+(N+<delay>)/SR/TB)'` in front of `atrim`). At each
input's start that decoder outputs nothing for its first two frames and gives the frames it then outputs no time, so
ffmpeg numbers them on from the input's first packet and every sample before the first timed frame is labelled earlier
than its place in the film by the delay in samples over the track's sample rate (85 ms for the field film's 48 kHz
track). The label is the later of the count and the time ffmpeg gave the frame, so a timestamp gap after the first
timed frame keeps its length. `atrim` takes its window by those labels: a piece closed by the filter's end would
hold that delay's worth less sound and be refused (`segment-end-outside-interval`), and the sound of a piece closed by
a muxer cut would be placed that much early. With these labels the filter's window holds the samples the muxer's cuts
count. The delay
is 0 for any other track, and the filter is then as it was.

The last frame must still reach the cut on every track. No playable media, a
missing full frame, or a failed rename remains a publication failure. Such a
failure stops the run, records that cause and releases its claimed interval;
the existing repeated-start failure limit applies to subsequent attempts. A
refused file cannot stay claimed while the encoder finishes the whole film.

The encoding decides completeness
(`encode/piece-completeness.js`): `EncodeRuns` judges a closed file before it is
published. The segment store keeps the bytes and the media intervals read from
them and judges nothing. The forecast is answered from the intervals kept; a
stored piece with none, left by an earlier process or named by the `hls` muxer,
is unknown to it until it has been read after the answer, once, in turns with
other work (`encode/StoredPieceRanges.js`). Interrupted
fragments are therefore never served or counted, so the production schedule
treats their media as unfinished work. The final fragment uses its actual media
end rather than the container's approximate duration.
