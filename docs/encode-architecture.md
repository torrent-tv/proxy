# Encode architecture — who decides where encoders go

One question, one answer, and the answer is arithmetic.

> Viewers are always independent and always reuse what can be reused. The
> number of encoders is however many are needed; how many are needed follows
> from which sets of output parameters are wanted and where the viewers stand
> inside each. Segments produced by ANY encoder are available to ANY viewer, and
> which viewer asked never enters the question.

## The one authority

`services/encode/EncodePlan.js` decides. Nothing else places an encoder,
nothing else takes one away for scheduling reasons, and there is exactly one
call to `#startEncodeRun` in the whole proxy — the one the plan asks through.

It decides from four things and no others:

| what | where it comes from |
|---|---|
| what is already made | the segment store, asked afresh before every decision |
| what is being made | the coverage map's live claims |
| what is wanted | the priority map of that output |
| how many the machine can hold | `run-budget.js`, from measurements of this host |

**No viewer reaches the decision.** `EncodePlan` and `EncodeOrchestrator` do not
import the viewer layer, name a consumer id or hold a person. What crosses is a
priority map: zones of segment numbers with a rank and a real time, and nobody's
name on it.

## Which input an encoder reads

`services/encode/EncodeInputResolution.js` is the one owner of encoder input: for
an output and a range of its segments, it decides which input a run reads (the
original file, or packets when the file or its format does not allow the
original), the tracks it selects and the interval it reads, and the soundtrack
it walks for in a copy of the input. It is the encoder-side twin of the download side's
`PlaybackResolution`: both use `services/media/segment-reading.js` for what a
segment reads and `services/media/SegmentSourceRanges.js` for the source byte
ranges, so the two sides cannot disagree about a segment. The module imports
nothing. Files, track lists, the output catalog, `paramsFor` and the logs are
constructor ports, which lets `test/no-torrent/encode-input-resolution.test.js`
exercise it with fakes. It decides what an encoder reads, never whether one is
placed: that stays with `EncodePlan`.

**A run of copied sound starts at the packet that plays at its cut**
(torrent-tv/meta#634). `PacketIndex` gives it the packets that start inside the
interval, and one that starts earlier only when it ends past the interval's start
and the next packet of the track has not started by then. The next start is read
because a container that rounds starts (Matroska, to milliseconds) states a
duration longer than the distance between them; a packet that had already ended
would repeat sound of the piece before, which `judgeNeighbors` refuses from two
frames on (`neighbor-discontinuity-soun`).

**The rest of `services/encode/` names people, and holds none.** A step and a
soundtrack are chosen, warmed and left per person, so `Renditions`,
`QualityController` and `CushionReport` say WHOSE — by consumer id, which is a
name and not an object. What they may ask about that name and what they may
tell the viewer layer about it is `services/viewer/choices.js`: the mode a size
was picked in, what a link measured, the soundtrack chosen, the step on screen,
what is being warmed, who is present, and the standing quality ask. Values in,
values out. No `Viewer` crosses the boundary and nothing outside the viewer
layer writes a viewer's record — which is the rule a position cost 77 encoder
starts for breaking (field 2026-09-13).

This paragraph used to claim the whole directory named nobody, which was never
true of `Renditions` and could not be: which soundtrack to make is a fact about
a person. What matters is that it is a NAME, so the viewer's record stays in
one place with one writer.

**What answered a request is the viewer's, until they seek** (roadmap item 97,
step 9). A request carries no mark of the seek it was made under, and none is
refused for it: the page cancels the requests of a place it leaves. What the
viewer's record keeps is which output answered an address, with the ids of the
requests it answered. An adopted seek drops every such entry; a cancellation
drops its request from the entry, also after the whole answer was sent, and the
entry goes with its last request. An entry keeps at most 64 request ids; with
one more it keeps none and stands until the next adopted seek. Three things follow, and each is asked
through `choices.js`, by name:

1. a request that is no longer open makes no entry: it may have been cancelled
   while its output was being resolved;
2. a repeat of a request is answered by the output that
   answered it: the step route records the height asked for and the segment
   (the init as −1), the picture's own route records under the height that
   output is named after. A soundtrack records nothing of this kind;
3. a response holds its output from its first byte to its end, and no output is
   disposed while an assignment holds it — except on a hardware encoder's
   failure, where nothing can go on making what it made. The idle expiry asks
   only the assignments, not whether anybody is registered, so a paused
   viewer's claim on an output stays a separate decision.

**Which output serves a viewer is one rule, asked by every path, and the
choice is the viewer's own** (step 11). A request for a piece is answered, in
order, by what already answered that address (`given`), by the
output chosen for this viewer at that height (`chosen`), and only then by the
rule — and a repeat whose output has gone is served from its stored piece or by
an output with a proven-compatible header, or answered `assignment-lost`. The
rule (`serving-output.js`, `outputSuits`) asks the picture's material, the size
a viewer who picked by hand requires, and uses the viewer's link estimate to
prefer outputs whose picture and chosen soundtrack rates fit the measured
connection. Each part is `known` (a limit), `estimated` (a stated average) or
`unknown` (no figure), and the load is as trustworthy as its least trustworthy
part (`link-budget.js`). Control traffic and link measurements are not added to
the output rate: lifetime connection counters cannot describe the cost of one
video. A link estimate never refuses an output. If no machine-supported output
fits it, `output-format.js` prepares the first available format and playback
readiness waits for media. Machine capacity remains a separate refusal. The
shared `OutputCatalog.servedBy` record
and the worst link over all viewers are gone; the quality budget asks each
viewer's link for that viewer alone.

**A bitrate limit is part of an output, not a figure moved under it** (step
10). A software encode's `-maxrate`/`-bufsize` are named by its key
(`vbv=<maxrate>k-<bufsize>k@<level>`), so two limits are two outputs and a
slow viewer's limit can no longer land on every viewer of a picture — which is
what it did while it was a field of the output set by the worst of their links.
The level is pinned (`-level:v`) to the level of the NOMINAL output of that
size, frame rate and source, so every limit of one source at one size writes
the same header and a viewer can be moved between them under the address they already play.
A limit above the nominal one is refused. Hardware encoders are given no limit
and state none (`vbv=-`). Whether the pinned level is the one x264 would choose
for the nominal output is checked before a release
(`stand/segment-compat/level-check.mjs`).

**A software limit follows the source picture rate and output area** (step 14).
The source picture rate is chosen in one place (`SourceFile.pictureRate`):
the picture track's own rate where the container states it (an MP4 track's
sample sizes over its duration, a Matroska track's `BPS` statistics tag);
otherwise the measured whole-file average minus the stated rates of every
embedded audio track; otherwise the whole-file average itself, which bounds the
picture from above (torrent-tv/meta#169). The nominal for an output is that
rate scaled by output area divided by source area; maxrate and buffer remain
1.3 and 1.5 times that nominal. If the file's rate or a dimension is unknown,
the software encode has no ceiling and the link rule has no safe peak estimate.
Opening an output, the same-height move, the offer and the link rule all use
the same source and frame. Lower limits can be added only as explicit values
under this source-specific nominal.

## Where a viewer is, and how it reaches the encoders

A viewer's position has ONE writer — the viewer — and is a function of time:

```
position(now) = stated + (playing ? 1 : 0) × (now − statedAt)
```

A viewer whose picture moves covers a second of film every second, so between
the moments they speak their position is known exactly; one whose picture is
stopped covers nothing. Nothing else writes it, and in particular a request for
a segment does not: a request says the viewer is still here, and the segment
either exists and is served or does not and is waited for.

Held as a stored number instead it was a staircase, flat for the ten seconds
between reports and then a jump — and with two writers filling it in turn the
steps went backwards as often as forwards. Field 2026-09-13, one output over one
second: `p100:#9..#10`, `p100:#18..#20`, `p100:#16..#18`, `p100:#18..#20`, while
the second viewer sat frozen at 1673.6 s. The placement follows the map, so the
machine spent six minutes on 77 encoder starts and 141 stops.

PRESENCE IS A SEPARATE FACT and it is the connection: a viewer is here until
something says otherwise. Silence never says it — a pause, a hidden tab whose
timers are throttled, and a full cushion are all silent and all still watching.

## Viewers become a map, and that is the whole crossing

```mermaid
flowchart TB
  subgraph V["services/viewer — where people are"]
    VW[Viewer<br/>position as a function of time, playing, buffered, chosen track]
    VS[Viewers<br/>the relation, indexed from both ends]
  end

  subgraph P["services/priority — one fact, two scopes"]
    PM[PriorityMap<br/>seconds of film to a rank]
    PO[PriorityOrchestrator<br/>merge, publish, keep]
  end

  subgraph E["services/encode — where encoders go"]
    CM[CoverageMap<br/>ready / making / free]
    EP[EncodePlan<br/>argmin over arrangements]
    RB[run-budget<br/>what this host can hold]
    ER[EncodeRun<br/>one process, one interval]
  end

  subgraph D["services/torrent/demand + torrent/download — what the swarm is told"]
    DR[DemandRegister]
    SS[SwarmSelection]
  end

  VW --> VS
  VS -->|"positions, presence, the segment waited for"| PO
  PM --> PO
  PO -->|"per FILE, in bytes"| DR
  DR --> SS
  PO -->|"per OUTPUT, in segments"| EO[EncodeOrchestrator]
  EO --> EP
  CM --> EP
  RB --> EP
  EP -->|"start / stop / move"| ER
  ST[(SegmentStore<br/>the disk)] -->|"what is ready"| CM
```

## Two scopes of one map, and both are right

The map is built from where the viewers are, once, and read at two scopes.

A viewer is counted from their place, with two exceptions. The player can mean
the segment just before the one that holds the place: hls.js holds a picture's
fragments up to its edit offset later than the playlist states them, so at
780.0 s it asked for #103 while the published grid puts 780.0 s in #104, which
starts at 779.947 s. While a request of the current viewing for exactly that
segment is held, the viewer is counted from its published start on that output
and in the files it reads, and from their place everywhere else. The viewer
keeps which segments their player waits for (`Viewer.startsWaiting`, told by
`SegmentServing.noteHeld`), and `PriorityOrchestrator` asks it when it builds
the map. The place itself does not change, and the start and the end of such a
hold ask for the plan again (torrent-tv/meta#261).

The other is the end. At the end of an output's published grid or after it the
player asks for the last segment, while the map takes every second before the
place as passed. So a viewer standing there is counted on that output from the
published start of its last segment, or of the one before it while that one is
waited for; a sound that ends before the picture is counted so while the picture
is still counted from the place.

**Per FILE, for the swarm.** The picture, a quality step and a soundtrack of one
film read the same bytes, so every viewer of any of them wants that file's
bytes. This is what `PriorityOrchestrator.mapFor(sourceKey, fileIndex)`
answers, and what is published to the download layer.

**Per OUTPUT, for the encoders.** A person watching 480p wants nothing of the
1080p output at all. This is `mapForOutput(address)`.

One map for both was the second authority over encoders. Handed the film's map,
the plan wanted an encoder on every output of the film; what actually stopped
the ones nobody was watching was the session manager killing them by its own
judgement — and since a viewer moving between steps announces itself, the plan
started them again on the very next pass. Two parties answering "should this
encoder exist" by different rules, several times a second.

An output nobody is on gets a map with **nothing in it**, which is a statement
and not an absence: the walk writes one for every output a session exists for,
including the ones everybody has left. That is how the plan is told to stop what
is on it.

## Which output a person is consuming

A person holds a record on more outputs than they are consuming. The picture is
where their record lives — the browser addresses it, their chosen soundtrack is
written on it, their position is read from it — so they are never let go of it;
but the moment they step down to 480p, the 1080p output is producing for nobody.

That distinction is answered where the two facts meet, and neither layer is
handed the other:

- **which step is on their screen** is a fact about a PERSON, read off the
  viewer as one field. The page STATES it (`picture.height` of the
  viewer's store, written the moment hls.js has switched), and `Renditions.viewerPlays`
  records it. It used to be inferred from the first segment requested of a
  rung, which is the player fetching rather than the picture having moved;
- **which output a step supersedes** is a fact about the FILM'S SHAPE, answered
  by `OutputCatalog.supersededBy(session, stepOnScreen)`, which takes a plain id
  and has never seen a viewer.

A step, a soundtrack, and a step being warmed are consumed by whoever is
registered on them — everywhere but the picture, a person who stops watching is
let go of, so being known to an output is consuming it. Whether an output is
wanted at all is asked of the viewer registry and nothing else: an output a
picture made on its own behalf once carried a made-up "family" claim that kept
it alive, which was a second answer to the same question and is gone. Every
viewer has a name; a request that names nobody makes no viewer. Through a warm-up both
the step on screen and the step being made ready are genuinely produced, which
is the price of the switch not being visible.

## The soundtrack opens with the session

The session's open decides which soundtrack a viewer is given and whether it
reaches them re-encoded (`Renditions.soundtrackOf`), so the same open makes that
output and places the viewer on it at the start position
(`Renditions.openSoundtrack`, started by `ViewerRequests.createOrGetSession`
beside `chooseAudioTrack`). The answer to the open does not wait for it: a
failure is logged (`not opened with the session`) and leaves the audio-file path
to open the output as before. A picture that carries its own audio opens none.
The player's later request for the soundtrack's files joins the output that
exists, and readiness finds it from the first answer
(`playbackAudioOutputFor`), where it used to wait for a soundtrack that nobody
had asked for. Which output a viewer needs is one decision made in one place;
before this, the output and the viewer's place on it were made by whichever
file request came first, so a page that had not yet asked left the proxy with
nothing to prepare ahead of the viewer.

The init of an output whose pieces carry their own header (`cutsAtGivenTimes`) is
kept in the same spirit: the header is a fact of production, so it is recorded
when production publishes the first piece that carries the tracks the output
declares (`SegmentServing.keepHeaderOfPublished`, listening to
`SegmentStore.onPublished`; one line `header of <key> kept from #<n>`), and
serving only reads it. An output with no header kept (one published before
the listener, or whose pieces carried too few tracks) is served by a derivation
that reads the proven pieces one at a time, in order, and stops at the first
whose header carries the declared tracks; concurrent requests share it. Where
the declared set is empty (no cached probe) no header is kept, at publish or by a
request: the request reads every proven piece one at a time and serves the header
with the most tracks, and the next request derives it again. A
derivation that read every proven piece into memory at once held 2.4 GB for one
output on the host (2026-12-14) and the process ended.

## A move between two limits of one height

A bitrate limit is part of an output, so a viewer whose link cannot carry the
limit on their screen is given ANOTHER output of the same height at a lower
limit — for them alone, and without their player being told (roadmap item 97,
step 12). The address `v/<height>/…` does not change; what changes is which
output this side answers it with.

1. **Prepared, not switched.** `Renditions.prepareSameHeightSwitch` opens (or
   finds, by its key) the output of the same size at the next limit of
   `limitsFor(height)` that the viewer's link admits, marks it a step of the
   picture, and registers the viewer on it — that is what buys it an encoder.
   The choice (`Assignments.choose`) is not touched: until the move is made they
   are given what they were given. The move being prepared is a field of the
   viewer, `Viewer.sameHeightSwitch`, and not `warmingVariantId`, which is a
   step their player will switch to itself.
2. **Made on the store's own event.** `SegmentStore.onPublished` is filtered by
   the prepared output's key. The move is made when the segment the viewer will
   ask for NEXT is closed on it: one past the highest they were given in the
   viewing they are in now, or — with nothing given in it, straight after a
   seek — the one where they stand. It is read at the moment of the event, so a
   segment closed behind that one, or an event that arrives after a seek, moves
   nothing.
3. **One synchronous stretch.** The choice under each height it was chosen
   under, the verdict, the step on screen, the registration on the new output
   and off the old one change with no `await` between them.
4. **The output left is not disposed.** The picture is never left. A step that
   is left loses the viewer, the plan stops its encoder by its empty map, and the
   idle expiry removes it once no assignment holds it; a repeat of an address it
   answered is still answered by it, because `given` is read before `chosen`.
5. **Cancelled when not wanted.** When the link carries the output on screen
   again, when the prepared output no longer suits, when the player moves to
   another rung, when encoding the prepared output has failed for good, when
   nothing of the film is left to give from it, or when the viewer opens another
   file (`ViewerRequests.adoptSeek`): the viewer stops watching the prepared
   output and nothing else changes for anybody.
6. **Asked again on three events, never on a timer.** A segment closed on the
   prepared output (`SegmentStore.onPublished`); the viewer's own report
   (`Renditions.noteViewerReported`, from `services/server/viewer-intents.js`), which is what
   carries a change of their link; and encoding the prepared output failing for
   good (`Renditions.noteProductionFailed`, told by `EncodeRuns`). Without the
   last two, a move onto an output that closes nothing stood for ever, and the
   quality budget — which leaves a viewer with a move pending alone — never
   decided for them again. Each event may also make the move, on the same one
   condition: the segment they will ask for next is closed. A move is not
   prepared onto an output whose encoding has failed. The fourth way a move can
   wait — no encoder placed on the output — does not arise until the admission
   of step 13 can refuse, and that refusal will be its event.

The quality budget uses this lever first, in both directions: down to the
highest lower limit the link admits, up one limit at a time, and another height
only where the height on screen has no limit left to move to. A copy has no
limit and a hardware encode is given none, so for them the lever is still the
height. The measured table of lower bitrate limits was dropped on 2026-09-27;
the product currently supplies only the nominal limit through `limitsFor`.
Per-machine calibration (step 14) qualifies encoder modes and does not create
lower bitrate limits, so same-height bitrate moves have no target in the current
product configuration.

7. **A move up waits for the cushion; a move down does not** (roadmap item
   98). Once the piece asked for next is closed, a move UP is made only when
   the viewer holds the cushion this file needs (`minimumBufferSeconds`: the
   output's own piece the viewer is in and the longest wait of the source), and
   their next report asks again until they do. A move DOWN was started because
   their buffer would run dry, so it is made the moment the piece is ready.

## A move between two speed settings of one size (torrent-tv/meta#178)

The speed setting of a software encode is part of an output too, so a viewer
whose picture this machine makes slower than realtime is moved, by the same
move as between two limits, onto ANOTHER output of the same size and limit at
a faster setting (`Renditions.preparePresetSwitch`); the move records that it
changes the setting, so their link carrying the output on screen does not
cancel it.

A separate audio-only output may close a segment while this move is being
prepared. Its publication is not a picture the viewer is leaving, so it does
not reconsider the move. Publications from a picture output are checked using
the picture that owns the prepared output and the picture currently on screen.

1. **Which setting.** Down: the best setting faster than the one on screen that
   this machine holds; up: the next better one only, once the viewer has room
   to spare (`#roomToSpare`). Each candidate is priced by
   `EncodeCost.presetSpeedOf`: the startup measurement of that mode at this
   frame, this file's decoding as measured on it, the family's other work and
   the share of the machine left to encoders — and no faster than that mode
   was seen running alone here on comparable material (see
   `encode/LocalObservations.js` below), so a setting a viewer
   was moved off is not priced back above realtime. Then over a run, its open
   included: `effectiveSpeed = film / (open + film / processing)`
   (`quality/effective-speed.js`), at this output's measured open and the
   stretch its inputs give. No ratio between two modes is applied to the whole
   of FFmpeg's work.
2. **Only where segments carry their own parameter sets.** An fMP4 segment is
   read against the init the player fetched once, and another setting changes
   the parameter sets in it; MPEG-TS has no init. Under fMP4 the move is
   refused before anything is prepared, and the lever is the height.
3. **In the budget's order.** For the machine: a faster setting, then a lower
   height. Back up: a higher limit, then a better setting, then a taller height.
   The preparation is counted where it already is: a move down is started when
   the buffer would run dry before another output is ready, a move up only with
   a cushion that outlasts that time, and either holds a place on the machine
   only if the admission gives it one.

The first choice of a setting, when an output is opened
(`EncodeCost.chooseEncodeBudget`), is priced over a run in the same way, at the
host's open and the stretch the inputs size; before a copy rate is measured
the stretch is not known and a mode is priced on encoding alone, because the
first runs of a cold start are short for want of bytes, not because of the
mode.

## When the quality budget moves a viewer (roadmap item 98)

The page has no quality control: the quality is always automatic. What moves a
viewer is decided here, per viewer, and each part of it is a measurement.

1. **Judged on the viewer's report, not on a timer.** `QualityController.noteViewerReported`
   runs for each report of the viewer's store that names an output (`services/server/viewer-intents.js`), for the step down, the picture they see and
   the step up alike. The chosen fifteen-second window of a slow link or a slow
   machine, the 0.95x threshold of slowness, the sixty-second window before a
   step back up, the ten-second buffer threshold, the thirty-second wait after
   every action and the 80 % share of the link are gone. The five-second timer
   only samples the host's load and the torrents' download rates; an encoder's
   price is learned when it closes a piece.
2. **Down when the buffer would run dry first, for a reason a smaller output
   removes.** On the buffer's trend it ends sooner than another output could
   close the piece they need, counting the time until their next report
   (`quality/drain-threat.js`), AND either their link carries less than the
   stream they are given, or this machine makes the picture slower than
   realtime over its run's own working time (`encode/RunClock.js`: the time its
   input waited for the swarm and the time it was stopped are taken out). A
   threat neither explains — the swarm is short — is not answered with a
   smaller picture, which reads the same input. The trend is a least-squares fit
   over the shortest run of their reports spanning one segment
   (`viewer/buffer-trend.js`), because the buffer rises a segment at a time and
   two readings catch only the rise or the fall. The time to readiness is the
   observed preparation time of another output of this mode, else this host's
   measured first-segment time or the piece the viewer is in at the output's
   speed, whichever is longer. The levers: for the link, a lower limit of the
   same height, then a lower height; for the machine, a faster speed setting
   of the same size where its segments carry their own parameter sets, then a
   lower height. A lower
   height is asked of the player as URGENT — their page switches as soon as the
   rung is ready, without waiting for a cushion. Where nothing can be prepared
   they stay on what they are given, with no message.
   A judgement waits while the stream they are given is read, while an output
   is opened for a move and while one refused a place is let go. Where they
   opened another file meanwhile (`isInAnotherFile`, asked first after each of
   those waits), the judgement ends and asks nothing more of them.
3. **The picture the viewer sees bounds a re-encode.** The page sends the
   frame it would show without enlarging, in physical pixels; it is kept on
   `Viewer.visiblePicture`. The bound is the smallest rung of the source's
   ladder whose frame is not smaller (`quality/visible-rung.js`). It sets the
   box an output is opened at (`OutputOpening`), the ceiling of every step up,
   and the rung a step down prefers. A copy of the source is never re-encoded
   for being taller than that.
4. **A smaller picture moves the viewer only onto a READY rung**
   (`Renditions.heightReadyFor`: the piece they ask for next closed on it);
   with none ready, the next judgement of their link or of the machine applies
   the bound.
5. **Up one rung when there is room, every term measured**: the picture on
   their screen is made at least at realtime over its run's own working time (a
   copy is not limited by an encoder), their buffer is not draining and holds
   at least the time another output takes to be ready, their link carries the
   next height, and the picture they see is not already served. A rung this
   host has been measured failing at is not offered, so the step back up cannot
   return to it; no window has to pass.
6. **A request stands for as long as its conditions hold**: each judgement
   of the viewer's report asks for what it needs again, and a request it does
   not repeat is let go — a draining buffer for a step up, a buffer that no
   longer drains for a step down, no room for the output, a picture that is no
   longer smaller. No chosen time ends a request. The page drops the move it
   was preparing when the proxy stops asking for it.
7. **The page switches a variant when the rung is ready**, and for a request
   that is not urgent only once it holds `minimumBufferSeconds`.

## A place on the machine

How many encoders ONE output may run is answered per output
(`EncodeRuns.maxRunsForOutput`) and is always at least one. What refuses the
encoder that would slow everybody is `EncodeAdmission`, across every output at
once (roadmap item 97, step 13).

1. **The unit is seconds of work per second of film**, the one the quality
   offer judges steps in (`EncodeCost.loadOfOutput`). Costs add, and a set of
   encoders is affordable when the machine, corrected for the share of it
   nobody has priced, still makes a second of film per second. A soundtrack is
   a small fraction of a picture; counting processes would refuse a viewer
   their sound. On the addon host the sum reproduces the measurement: two 1080p
   encodes at 1.96x alone cost 1.02 s/s and make 0.98x, measured 0.99x and
   0.98x.
2. **A place is held by an OUTPUT**: by every encoder with work left at its
   output's cost (one that has made its last piece holds none), and by every output a present viewer is being prepared onto — a step
   being warmed or a move to another limit — once however many wait for it.
   The second is read off the viewers' own records (`Viewers.outputsBeingPrepared`),
   so a place ends with its record on whichever path that record is cleared,
   and there is no register of its own to keep in step.
3. **Asked before a preparation is recorded**, in the same synchronous stretch
   as the record: two preparations onto two different outputs with room for
   one cannot both be admitted, because the second is asked after the first is
   written. Refused, a move answers `noPlace` and the budget goes to a lower
   height (never a higher one); a warm-up answers `output-unavailable`.
4. **The plan is bounded by it** (`EncodeOrchestrator.#withinMachine`): an
   output may run no more encoders than still fit, and a new one on a full
   machine gets none until one elsewhere ends.
5. **An admitted encoder is never taken away**, and a place promised to a
   preparation is kept: the machine's answer is never below what already runs
   on an output, nor below one for an output a preparation holds.

Not solved: places go to whoever asks first, so a second encoder catching up on
one output can hold the place a viewer opening another film waits for.

## Who gets the processor first

A place says whether an encoder may exist. Which of the encoders that exist
gets the processor is a second question, and it is answered over every output
at once (`EncodeOrchestrator.shareTheMachine`), because the machine is one.
Each output is planned on its own and is encoded whole in its map's order, so
an output that is cheap to make ran far ahead of one that is dear: field
2026-10-10, a copied soundtrack at 38 minutes while its picture, re-encoded at
0.65–1.31x, was at five and the viewer stalled (torrent-tv/meta#166).

1. **The band** of an encoder is the band of the map its next segment lies in:
   whether that segment is needed before playback can continue (the map's
   `urgent`), then the map's priority. Everything urgent is ONE band, so two
   viewers each short of their own minimum share the machine; priority orders
   only what can wait (`compareUrgency`).
2. **The leading band** is the most urgent band any encoder with work left stands
   in, on any output. One that has made its last piece does not lead and is not
   paused, though its process is still there; paused before, it is let go so that
   it can end (`hasEnded`).
3. **An encoder in a less urgent band is paused** — `SIGSTOP`, so it keeps its
   process, its input and its claim — and **let go** as soon as nothing more
   urgent is being made. The encoder in the leading band is never paused, so
   something is always being made.
4. **A start behind the leading band is not made**: the encoder would be paused
   the moment it exists. The log says `#N of <output> waits — #M of <output>
   is wanted more urgently and is being made`.
5. **Decided again on every pass and on every closed piece** (`EncodeRun`
   `onProduced`), because a closed piece is what moves an encoder into another
   band.

Paused rather than lowered in priority: a lowered priority cannot be raised
again without `CAP_SYS_NICE`, which the add-on's container does not have
(Home Assistant 2026-10-10: `renice 0` after `renice 19` left 19).

## What each of the eight other places used to do

Before 2026-09-08 the plan was one opinion among nine. Each of these placed or
killed encoders by a rule of its own; each now states the fact it knows.

| it knows | it used to do | it now says |
|---|---|---|
| a session was created | start a run at the viewer's position, worked out again | the viewer is placed; the plan reads that |
| a viewer joined further in | start a run there if nothing was being made | as above |
| a step or soundtrack is being warmed | point that session at the switch and start it | this person is at N seconds on it |
| a step was switched to | stop the one left, point the new one | this person is on this step now |
| a step or track was abandoned | stop its encoder | this person has left that output |
| the hardware encoder failed | start a run at the dead one's start | what this host encodes with has changed |
| the input came back | start a run at the last requested segment | decide again |
| the cut table was corrected | restart the members at the measured instant | this run is producing in the wrong place; the instant is in the file's table |
| the bitrate cap changed | restart at where the encoder had got to | nothing: a limit is part of an output since 2.87.0, so another limit is another output and no running encoder is ever told a new one |

A **seek** is not in that list because it was already reduced to one thing: it
puts the viewer where they are. The settle timer behind it, its cooldown and its
one-segment backoff are gone — a second debounce on a signal the browser had
already debounced, and every millisecond of it was dead time in front of the
viewer.

## Whether the map is being served in its own order

The zones say what matters most. What the viewer actually waited for is measured
where a viewer measurably waits — the one place in the proxy that holds a
request for a named segment — and recorded against the rank the map gave that
segment **at the moment it was asked for**. It reaches the `encode:` state line
as `served[...]`:

```
served[now 42 wait(s) median 180ms worst 1900ms, soon 6 wait(s) median 90ms worst 240ms, later none]
```

Read it like this:

| what it says | what is wrong |
|---|---|
| long waits at `now` | the urgent zone is not being served first — a fault in whoever acts on the map |
| long waits at `soon`/`later`, none at `now` | the zones are the wrong width: the urgent one too narrow, so the viewer reaches material only ranked "soon" |
| `now none` while the viewer is watching | nothing was ever urgent — the map is not reaching this output |
| a band reading `none` | silence, not a zero, and it is printed as `none` so it cannot be read as "no waits, all good" |

Ranks are collapsed into three bands because the map's own scale is as long as
the film needs — a hundred ranks on a long file — and a hundred-row table says
nothing a reader can hold. The width of `soon` is a tenth of the top rank, which
is the map's own shape (its zones widen geometrically) rather than a threshold
chosen for the table.

The download half is measured the same way and on the same scale, so the two are
comparable: `download-architecture.md`.

## What the master playlist declares, and why it is not cosmetic

`BANDWIDTH` and `AVERAGE-BANDWIDTH` per variant, both measured
(`services/encode/output/rates.js`):

- the average is the file's own length over its duration, exact and known when
  the session is created;
- the peak is the biggest piece produced over the span it covers, and equals the
  average until a piece exists — a ratio invented meanwhile would be the
  fabrication this replaced;
- a re-encoded height is declared at the cap we impose, which is exact;
- a smaller height at the pixel share of the source's rate, which errs high, and
  high is the safe direction.

It used to be `height * height * 3.2`. **The browser sizes its cushion in BYTES
from `BANDWIDTH`**, so a figure five times low makes the cushion five times
shallow: field 2026-09-08, 3.73 Mbit/s declared for a file carrying 18.4, 120 s
asked bought 56 MB — 26 s of that film — and the deepest the browser ever held
was 17.1 s. Inflating it is not the answer either: hls.js compares it against
its own estimate of the link to decide a level is unplayable, and its recovery
then moves level by itself, which does not honour our pinning.

## The objective is the map's own rank order

Not terms added up in seconds of different worth, but a list compared position by
position. A difference at an earlier position settles it and nothing later can
reopen it:

```
[ served…, late, served elsewhere…, slowed, reach…, done(100), done(99), … done(1) ], encoders, wasted
```

1. `served` says, for each viewer in the order they are served, whether an encoder
   goes to the piece they wait for. A viewer is where the map's rank is highest.
2. `late` is how long the viewers are stopped in all. A viewer who is stopped is not
   watching, so a wait moves every deadline behind it, and the longest lateness is
   that viewer's whole wait. A second of it is a second whatever the piece's rank:
   compared rank by rank, a shorter wait now was taken for a longer one later, and a
   viewer waited 103 s in all where 8.75 s were needed.
3. `served elsewhere` is the same question where the map wants film and no viewer is.
4. `slowed` is how many times slower each encoder works than alone, and `reach` the
   time of the first piece on nobody's road, the later the better. Both count only
   where the roads end before the film does.
5. `done(r)` is when the last number of rank `r` is made.

That is the stated order: nobody stares at a spinner; then the film in front is
encoded as fast as it can be, band by band as the map ranks them; then, with what is
left over and only then, the film behind, in case somebody seeks back.

**Where a road ends the film does not** (`scheduleOf`). A piece on nobody's road is
given to the encoder that ends first, and that one owes a start. The end of an input
was read as a hole in the film, so a second encoder was started beside the first for
the piece after it. Both worked slower, and one viewer waited longer with two encoders
allowed than with one: 32.4 s against 4.9 s in one setting (torrent-tv/meta#574). Now a
second one is started where the later start would be late, or where it slows nobody.

**No number stands for a piece nobody makes.** One did, above every deadline, and it
was added to the waits: with two viewers and one encoder a start that served one of
them changed nothing, or the last bit of the sum, so none was made, or it was made
and stopped by turns.

**The deadlines are those of playing.** The stretch a viewer is in states no time, and
counted from its near edge its last piece was due up to a piece too late. The stretch
after it states when the viewer gets there, and the pieces before are read from that.

Arrivals and deadlines are counted in whole microseconds, as the film's own times
are, so two equal ways to one moment are equal exactly and no margin is needed.

**The places are read off the map**, which names no viewer: its rank falls with
the distance from whoever waits, so where it rises, going forward, somebody else
begins. They are served by rank, then whoever an encoder already serves, then by
the stated time, then by the place in the film (`waitingOn`). An encoder whose
input has an end leaves at that end; one whose input goes on ends its turn
when it has made as much film as the map calls urgent there. With three or more
places and one encoder no such bound holds: the map does not say how long
somebody has waited, so of places due alike the later in the film can be passed
over again and again.

**No weights, and none possible.** A weight would be a figure nobody measured. The map is the
source of truth about what matters and it already says so — ten ranks on a film,
p100 at the number a viewer is stopped on, doubling zones down to p91 for the far
tail, p1 for what lies behind them.

`encoders` ranks below every rank of the map, so spare capacity cannot buy an
encoder where the map is indifferent. `wasted` is the swarm's bill for anything
fetched twice.

## Why an encoder is not moved for nothing, and it is not a rule

There is no threshold here, and there must not be one. What kept an encoder
moving was three quantities computed wrongly, not a policy that needed tuning.

**`delaySec` is when a body finishes the piece it STANDS ON.** It is counted from the
start: the time to open the input (the measured time to a first piece less the making
of that piece), then film at the rate in force; what that comes to past the pieces it
has closed is made of this one. The arrival of anything further on is that plus the
pieces between, and nothing else. Waits for input are not known to the plan, so a piece
can be held to be nearer than it is, by one piece at the most.

It used to be `delay + (index - at + 1) / rate`, which charges every body a whole
piece for the one it is already making. That is right for a body that does not
exist yet and wrong for a run 0.8 s into a 0.9 s piece — and the difference is
the whole fault: from #58, reaching #59 was priced at 1.89 s against 1.88 s for a
kill and a cold start, a coin flip lost by ten milliseconds. Priced correctly it
is 1.08 s against 1.88 s.

**One rate, the one the arrangement puts in force.** Concurrent encoders slow
each other, measured on this host, so a piece costs what it costs at the body
count the arrangement has. Taken from the unpenalised rate while arrivals used
the penalised one, an extra body looked cheaper than it is and the plan bought a
second encoder where one served.

**Each body states its own debt** where it is created, as a function of what one
piece costs — because only there is it known what the body IS, and at the point
of pricing only how many there are. So there is no kind, no tag and no case
analysis.

**The measured start is separated from the piece it contains**, because the two
scale differently: a piece costs more when encoders share the machine, a spawn
does not.

```
spawn overhead  = measured first output - what one piece costs alone
a fresh encoder = spawn overhead + the piece at the rate in force
a moved one     = the kill, and then the same
```

**Both figures are measured before any viewer exists**, and until 2026-09-10
neither was. They were learned only from runs that had ENDED, so at a cold open
both read zero — and zero does not mean "unknown" here, it means "free".

That is not a small bias, it is the whole comparison. Subtract keeping from
moving and what is left is exactly the killing plus the time the run has already
lived:

```
keep a warming run  = firstByteWait - elapsed
move it             = kill + spawn overhead + one piece
                    = kill + firstByteWait                (spawn overhead = firstByteWait - one piece)
move - keep         = kill + elapsed
```

`elapsed` is the warm-up a move throws away — a process started, an input
opened, the first bytes fetched, a decoder filled — and it is the term that
makes moving cost something. Set `firstByteWait` to zero and it cancels out of
both sides along with the kill: keeping and moving then cost the same figure to
the millisecond, the tie falls to position, and any advantage however small wins.

Field 2026-09-08, the first fifteen seconds of a session: start at #68, a second
later kill and start at #69, half a second later kill and start at #68 again,
each dying having produced nothing. Over two days 153 runs were stopped by the
plan and 68 of them made no segment at all, median life 9.6 s.

`services/encode/start-stop-cost.js` measures both from **one ffmpeg run at
startup**: spawn to the first piece the encoder itself announces closed, then
SIGTERM to exit. 0.68 s and 0.02 s on the developer's desktop. `RunCosts` starts
from those and replaces them with readings from real runs as they arrive.

There was an `Infinity` here once for the cost of a move, on the reasoning that
an unmeasured price must not license an irreversible act. It was removed as an
exception in a model that needs none — correctly, but what replaced it was a
floor of zero, which licenses the act rather than forbidding it. A measurement
is what a model like this needs, not an exception and not a floor.

And a run killed before producing anything is a measurement too — a lower bound
on the first output, and the only reading a thrash can supply, since every run in
one is killed before it finishes anything. So a thrash makes its own moves
progressively dearer until it stops.

**An encoder owes the piece it was started for.** The windows move with the
viewers every second, and how much is made of the piece in the making is reckoned
from the clock and not told by the encoder, so the same question asked again can
answer differently. An encoder that has made nothing yet is therefore not stopped, moved
or, where its input has an end, cut, while nobody else goes to its piece. It leaves
only for a piece somebody waits for more urgently and nobody goes to
(`owesItsPiece`, `mayGoTo`). The machine's
limit binds all the same.

One whose input goes on is cut to let another begin on its road, and a cut is a
restart. While a viewer waits for the piece it was started for it is not cut, unless
another viewer waits where it would be (`mayBeCutAt`). Cut later, it loses what is
begun of the next piece.

**An encoder ends where its input does, where it was ordered to or where the next one
begins** (`roadEndOf`). An original input is one stretch and ends at the run's `to`
(`fixedEnd`). A packet input grows a piece at a time, `to` with it, up to the end the
plan ordered or the piece before the next live run on its road (`orderedTo`).
`EncodeRuns` works that out at each reading, for the plan and for what it appends.
Counted as going on past that end, it was held to cover an encoder started behind it,
which was stopped and started again by turns. A start is counted the same way: no
further than the end it is ordered (`reachOfStart`).
Once its input is closed, a packet run's end is the last piece it was given.

**An encoder past that end has ended and takes no place** (`hasEnded`), though its
process is there for a while yet: 0.27 s in the middle of 172 runs, 1.69 s at the most.
The output's limit and the machine's (`EncodeAdmission.placesFor`) both price encoding,
and it encodes nothing. The plan neither places, keeps nor takes it away, its claim is
let go, and the next encoder is started beside its process. Counted, it cost an encoder
that had made nothing its place three times within 40 s (field 2026-12-31). `isAlive`
goes on saying that the process is there. With nobody watching it is stopped like any
other.

The run asks for the plan the moment it has ended (`planEncodersSoon` in `EncodeRuns`),
once: at its last piece, or when its input closes after that piece. The next start does
not wait for the exit. A process that stays is stopped when a run of the same output
started after it makes its first piece (`EncodeOrchestrator.stopEndedBefore`). A later run
that had made its first piece before this one ended gives no signal then; the first piece
of the next start does. No timer is involved.

**Encoders that nobody misses are stopped one at a time**, each asked about
without those already stopped. Asked with the others in place, two that cover
each other were both superfluous and both were stopped. One whose road ends before any
other has opened its input is left: it works beside nobody. One that goes to the
film's end has no such end and is asked about like any other. Over the machine's limit
any may go, one that is being moved as well, so the one that makes the piece a viewer
waits for soonest stays.

### What that was for

Field 2026-09-08: 39 moves in one session, 24 of them between three adjacent
numbers about 0.8 s apart. One viewer on a host affording three runs got three.
The picture stood still for 116.7 s in three interruptions, the worst 91.8 s.

Compounding it, the map states `withinSeconds: null` for the film behind the
viewers — nobody is waiting there — and `deadlineReaderFor` read that through
`Number()`, where `null` is 0. So the film a viewer had already passed was due
IMMEDIATELY and was the most urgent material in the file: it bought encoders, and
it took the run standing in front of the viewer because that run was the nearest
body to it.

Checked by simulation over eighty ticks against the map's real shape — ten zones
doubling ahead of the viewer, one behind — at both one and three runs: the
encoder is placed once, left alone, and moved exactly once, at the viewer's own
seek.

## An output whose speed nobody has measured

Everything above compares arrivals, and an arrival needs a speed. The startup
readings can fail: `benchmarkCopySpeed` answers null, and is not run again before
the proxy is started again. `EncodeCost.speedForOutput` then answers 0 for a
copied picture and for every soundtrack until a run has measured its own speed
with no other encoder at work; for a re-encoded picture it answers 0 where no
encoding was measured. Scored at 0
all arrangements are alike, so the plan placed no encoder and stopped a running
one, and nothing could measure the speed (torrent-tv/meta#574).

With no speed `planEncoders` compares nothing (`planWithoutSpeed`). It takes the
first of the pieces waited for, in the order they are served with a speed too
(`waitingOn`), so an encoder is left where it stands until its turn is over:

1. there is none, or the machine holds no encoder: no encoder is kept or placed;
2. it lies on a running encoder's road: that one is kept and any other stopped;
3. otherwise one encoder is put at it: moved there, or started unless the pause
   rule holds the start.

No number stands for the speed. A run measures it between two closed pieces, so
the input of such a run holds two pieces where two are left to make and both are
here (`EncodeInputs`, `download-architecture.md`). Where one piece is left, its
run makes it and measures nothing; the next missing piece gets the next run.

From its second closed piece the run has a speed of its own and the plan goes by
that, also where it was read beside another encoder. Such a reading is not filed
as a price: it holds the other encoder's work too, and the quality offer would
charge that twice. The start forecast alone reads it, as the least the output
does (`EncodeCost.costAtMostOf`; `playback-start-forecast.md`).

## Where a second encoder joins a stretch

Derived, not halved. A stretch of unmade film runs from `from` to `to`; whoever
is already on it stands at `from` and owes `w` before the piece under it exists;
a fresh one placed at `x` owes its start, `f`, and then its whole stretch — and
both then work at the rate two encoders leave each other, `r` seconds of film per
second, which is measured here. `S(i)` is the second at which piece `i` begins.

```
the one already there closes [from, x-1]:   w + (S(x) - S(from+1)) / r   rises with x
the fresh one closes         [x, to]:       f + (S(to+1) - S(x))   / r   falls with x

S(x*) = (S(from+1) + S(to+1)) / 2  +  (f - w) * r / 2
```

The second encoder begins at the piece that starts nearest to `S(x*)`. Where both
are fresh that is the middle of the film between `from` and `to`, which is the
middle piece only where the pieces are of one length.

**The shift is under one segment in every measured configuration** — 0.24 of a
piece at the addon host's 1080p contention — so halving was very nearly right,
and saying otherwise would be dressing it up.

What the derivation adds is the question halving never asked: **is a second
encoder worth having at all?**

```
one:  w + (S(to+1) - S(from+1)) / rate
two:  w + (S(x*) - S(from+1)) / r
```

Nothing is proposed where the second does not win. At 1920x1080 the measured
penalty for a second encoder on the addon host is 1.98 — it takes very nearly
all of the first's speed — and the objective keeps one; where a second is free it
places three.

## The times are those of the output's own pieces

`planEncoders` is told `startOf(index)`: the second of the film at which a piece
begins and, for the number of pieces, the second at which the last one ends. The
proxy reads it from the output's `Timeline.publishedStartOf` (an address whose
last output has gone has none, and is planned at 4 s a piece until its start is
refused with `no session serves it`), so a piece is due
after the film before it, an encoder reaches it after the film between them, and
film fetched again costs its own seconds. The orchestrator reads the same times
for the speed an encoder's deadlines ask for and the film an encoder has left.
One plan reads them once into a table, and every arrangement it weighs reads the
table.

**A piece nobody makes is later than every deadline.** It has no
time: an encoder started later makes it, or nobody does. It had one, which counted at 4 s a piece
came first: field 2026-12-30, 691 pieces of about 10.4 s of a copied picture, the
first missing one #425 due in about 4 200 s and "never" at about 2 800 s. The
piece was in time without an encoder, none was placed, and a film opened again
waited for ever (torrent-tv/meta#574).

## What a start is priced to reach

The plan prices an encoder by the numbers it reaches in time: an encoder reaches
a number only between where it stands and the end of its road. A live run's road
is its own `to` when its end is fixed. A start is a run that does not exist yet,
and for a copied (original) input the executor makes it only from a prepared
input, which ends at the stretch that was admitted for it. The plan used to price
every start, and every move away from a run's head, as reaching the film's end.
The run that then existed was priced with its true, shorter road, so the next
plan found moving or stopping it always scored better: with one-segment
stretches a young run was stopped or moved before it wrote its segment and the
decision was retaken on every plan (torrent-tv/meta#478, field 2026-12-12 and
2026-12-13: `stopped=9835 complete=482` in one process).

Now `planEncoders` asks `roadFrom(at)` and prices every start with the answer:

| `roadFrom(at)` answers | road of the start |
| --- | --- |
| `+Infinity` (the default, and a packet input) | `+Infinity` |
| a finite `r` | `min(max(at, r), end of the unmade, unclaimed stretch from at)` |
| not a number | `at`, the least an original input is admitted with |

The input admission owns the fact: `EncodeInputs.roadFrom(output, at)` answers the
end of the stretch already prepared for a start at `at` (or at `at - 1`, the
keyframe before), `at` where nothing is prepared, and `+Infinity` for a packet
input. `EncodeRuns.roadFromAt(address, at)` finds the session of the address and
bounds the answer by the recorded input failures, as a run's own start is. Neither
creates a request or reserves memory. The plan keeps no copy; the orchestrator
passes `roadFrom(address, at)` through.

When the stretch is not yet prepared the price is its guaranteed lower bound,
`at`, so what the input later turns out to be can only confirm the decision. The
start and move actions carry the road they were priced with.

## What the log says when anything is placed or taken away

```
encode-plan on <output>: start #58..#481 road #58, stop #?..#?
  [speed=4.45x firstByte=1.26s kill=0.04s refetch=0.000s/s maxRuns=2 live=1]
```

Every action with its INTERVAL, which is what a run is, and for a start and a
move the road it was priced to reach (` road #<n>`, or ` road end` when
unbounded). Per input kind: for a copied input whose stretch is prepared it
equals the `to` of the `encode-run #<from>..#<to>` line made from it; for a
packet input it is `end`; for a start whose input is not prepared yet it is
`#<at>`, the least the admission guarantees, and the run's `to` may lie later.
Then every term the decision was made from. Printed on any pass that does something — a session
where nothing changes says nothing.

The terms are there because an interval says WHAT was decided and only these say
WHY. A decision of this plan is

    delay + film(at + 1 .. index) / rate + madeFilm(at .. index) * refetch    against a deadline

so a recorded decision without the rate can be re-read and not recomputed. That
is not hypothetical: the one-piece intervals of 2026-09-08 were diagnosed by
substituting the rate from the speeds the session reported elsewhere — six
different figures, none of which reproduced the answer the plan had given.

A stop or move of a run that wrote nothing (its head is still its `from`) adds to
its reason, and so to its `encode-run stopped ... (0 segment(s))` line,
`; it wrote nothing in <age>ms, and the plan's inputs since it started are
unchanged`, or `... are changed: <list>` naming each of `windows`,
`ready <a>→<b>`, `maxRuns <a>→<b>`, `speed <a>x→<b>x`, `firstByte <a>s→<b>s` and
`kill <a>s→<b>s` that differs. A run the plan did not start adds `; it wrote
nothing, and the plan did not start it`. The ready count stands for the ready
set, so a set that lost one number and gained another reads unchanged.

A zero in `firstByte`, `kill` or `refetch` is a measurement nobody has taken, not
a free operation. It is printed so that reading it as free is a choice.

**`speed` has one owner: the run.** `EncodeRun.speedX` is the film a run made
from the previous closed piece over its own working time (`encode/RunClock.js`), so
the time its input waited for the swarm and the time it was stopped are not in
it. The run's first piece is no reading for a picture, because its working time
holds the run's open; an audio-only run's first piece gives one with the open of
its codec taken off (torrent-tv/meta#247). The run announces each reading once (`onSpeedMeasured`); `EncodeCost` learns
the price of the output from it, the quality budget and the playback forecast
read the newest reading of the output's runs, and the plan reads the runs
themselves. Before a run has closed two pieces, and after a restart, the plan
uses `startingSpeedFor`: what this output was last measured doing alone, or
what the startup measurements predict. Nothing keeps a copy across restarts,
and ffmpeg's cumulative `speed=` is read by nothing: it divides by every second
the encoder was stopped or starved.

What the swarm delivers is not in this figure, by construction. It is the
separate supply term `refetch`, and while that is unmeasured (printed as zero)
the plan's arrivals assume the input keeps up.

It was missing, and its absence cost three wrong diagnoses of one field session.
The line printed the windows, the budget and where the live runs stood; the
intervals the actions carried were the one thing it did not print. What that
session actually did was give every encoder an interval of exactly ONE segment —
63 runs, each spending 1.26 s reaching its first piece, making that one piece,
reaching the end of its interval and exiting, twelve of them normally. The
reasons printed beside them read as moves back and forth, so the fault was read
as an oscillating placement three times over. An interval of one segment turns
the protection against two encoders writing one name into a mill for processes.

## What proves a segment is finished

Its served name records closure, not by itself availability. A piece being
written is called `making-<from>-00042.mp4` — the tag is the first number of
the stretch its run was given — and it takes `segment-00042.mp4` when the
encoder says it has closed it, which it does on a channel of its own
(`-segment_list pipe:3`). The store performs that rename inside one directory
because it owns the disk. Its available-path index also requires matching
valid boundary evidence wherever proof is required or present. The file
flushed by our request to stop is never published. At a successful early end of input a closed piece can be
published if it holds its whole admitted interval; no unadmitted interval is
published. Every published piece is also shown, from its own media, to reach
its cut (`encode/piece-completeness.js`).

A closed file is read as a walk over its bytes (`segment-formats/closed-samples.js`,
`mp4-boxes.js`), and no object is kept for a sample. Every step from the
encoder's name to the publication is a generator that stops after each 4096
boxes and after each 4096 samples of a walk (`STEP`,
`segment-formats/SampleTimes.js`), and `inTurns` (`utils/take-turns.js`) hands
the thread back there. A piece that has fewer of each is published in the turn its name is answered. `EncodeRun` answers
one thing at a time, in the order it came: the names, the place of our stop
among them, and the end of the process wait for the piece being read. The
signal of a stop is sent at once. The pieces beside it are judged after the
last stop, in one turn with the publication. The line of a published piece
says `read in N parts` where the thread was handed back.

A copied packet-index video piece can own a decoded sample presented outside
its nominal cut (torrent-tv/meta#604). In that case the source slice is known
before the encoder closes the output. The evidence of that particular admitted
piece is taken by the input writer as the bytes pass to the encoder
(`copied-picture-evidence.js`): one SHA-256 over the pictures in order, each
with its length, and a record of 17 bytes for each with its clock stamp, its
duration and its sync and excursion marks, in the Matroska writer's own framing
and microsecond timestamps. No picture is read ahead of the writing; an input
that was not written whole proves nothing. The records are counted in the
input's reservation and stay counted after the input is released, until the
piece is published or its run has ended.
It checks the exceptional slice even if omitting the sample would produce
ordinary interval geometry. `copy-boundary-proof.js` compares the actual
ordered samples read by the fMP4 format's strict payload walk, without
retaining source bytes. The store does not walk them again: it takes the
ranges read with the proof where the digest is that of the bytes it stores. Strict admission checks real sample descriptions,
affine edits and nonoverlapping per-track output decode clocks. Before
walking the samples, it checks complete run declarations,
aggregate sample counts and sizes, disjoint mdat payload intervals and,
for the final proved piece, the admitted picture count. Rewrites of
proof-bearing inputs also preflight their raw runs. The sample clock and rounded output offset determine
placement, with only the declared microsecond edit-position error. FFmpeg
reconstructs DTS from Matroska PTS and rounded BlockDuration,
then repairs equal or nonmonotone DTS: the test-only muxer trace measures
interior steps of 1, 33365, 33367 and 66733 microseconds in the synthetic
fixtures. Source-authorized excursion durations use the measured floor/ceiling
clock conversion; the final sample duration must equal the rounded
BlockDuration. Other reconstructed interior durations may differ but
must fit within the source-supported guarded components. Every sample's judge-only extent is
limited to its nominal source ceiling, and its actual extent must fit within
the same guarded continuity component, where adjacent extents are joined
only within one source-derived frame. Actual and guarded extrema must
agree. The guard does not change the actual media ranges or production frame.

In the synthetic field-shaped 11988 Hz fixture, the copied preceding piece
ends at tick 10143560 on the 1000000 Hz output clock, 33450 ticks past the
cut, retaining a distinct 83-tick sample. The usual frame is 33367 ticks.
A second variant has a leading picture, and a reconstructed DTS step of
66733 ticks, but its source-derived continuity cap is still 33367.
The piece judge uses guarded ranges and the smaller of the actual and
trusted frame for its start, gaps and end. The shift and neighbor judges
likewise cap the actual frame on a proved side. The neighbor judge explains
only the proved overlap at the shared cut and validates both current grid
cuts of each proof. This works whichever piece closes first, including a
preceding piece adopted from disk with valid evidence. Positive gaps have
no such exception. Missing required proof or invalid present proof cannot
unlock the ordinary leading-picture exception.

A grid has no more pieces than a segment name can number (`maxSegments` of the
segment format, from the digits in `encode/segment-formats/segment-names.js`).
A film too long for that is cut into pieces a whole number of times the asked
length, so an encoder whose group of pictures is that length still has a
keyframe at every cut (`computeCutGrid`, torrent-tv/meta#588).

The film's end makes no piece of its own: on either grid no cut stands nearer to
the end than one piece, and the last piece holds the rest (on the even grid from
one step, less 0.001 s, to less than two). The film's length is that of its
longest track, and a piece that starts after the other track's end cannot be
made. This covers a difference below one piece (torrent-tv/meta#634). An output
kept from the earlier rule of the even grid is named `grid=even` and is removed
at the start; the name is now `grid=steps`.

Every output with a grid is cut this way, the even grid of a re-encode
included (`cutsAtGivenTimes` in `encode/output/cut-grid.js`, read by the run
command and by the serving alike). The `hls` muxer, which re-encoded outputs on
the even grid used to take, renames its pieces itself — including the one it
has open when it ends, on our SIGTERM and when its input stops — so a stopped
run left a piece shorter than its span under the served name. Field 2026-09-27
shows what that costs after a backward seek: piece #111 held 0.37 s of its
4.2 s, the browser appended it, counted the fragment as loaded and never asked
for that stretch again. Only a run given no cut list still takes the `hls`
muxer, and at startup the pieces that muxer named in an earlier life of the
process are removed rather than adopted.

Four things follow, and each replaced a guess:

1. **a request can never reach a half-written piece.** Closure used to be
   inferred from the NEXT number existing — sound for one writer walking forward,
   false the moment two runs share an output, which is what the plan gives an
   output whenever it places a second encoder. Field 2026-09-08:
   `segment-00057.mp4` served at 2 268 361 bytes and then at 4 510 940, exactly
   half; the browser appended the half and refused the whole for the rest of the
   session, with the picture frozen at 319.66 s;
2. **the last piece of a run is provable.** Under the successor rule nothing
   followed it, so it never was — the resume case that held one segment for 46 s
   and then answered 404;
3. **clearing up after a dead run is a name match.** Its unfinished pieces are
   the ones carrying its own tag: no stretch to search, no bytes to judge, and no
   way to remove a complete piece somebody else closed. `services/encode/
   open-piece.js` did all three of those by guessing and is gone, along with the
   session manager's copy of it;
4. **stopping a run never leaves a short piece servable.** The plan stops runs
   whenever the map moves, a backward seek among them, and each stop used to
   be able to leave one.

## How a request for a segment ends

A request steers no encoder; the map counts its viewer from one held request
alone, the one for the segment just before their place (above, "Two scopes of
one map"). The file is served if the store holds it whole;
otherwise the request is held (`waitForSessionFile`). It is looked at again on
every change of the output's files (`SegmentStore.subscribeChanges`) and
whenever the waits of that output are invalidated (a seek, a production or an
input that failed, an address given to another output, a viewer leaving a
quality step or a soundtrack nobody else is on, the output being disposed of),
both of which it hears through `SegmentServing.subscribeFileChange`.
The hold ends in an answer (the file, or an error when production failed or the
output is gone), in a supersession (a seek left the segment behind, or nobody's
map wants it: `409`
`request-obsolete`), in the address being given to another output, where the
request is resolved again, or in the requester going. There is no poll and no
deadline: how long it may wait is the requester's, who ends it by closing the
connection.

Which output a request is answered by is decided in the encoding component
(`encode/OutputOpening.js`), without knowing who asked; the server operation
(`server/ViewerRequests.js`) places the requester on it.

## What is checked

`test/no-torrent/one-authority.test.js` holds the shape: one caller of `#startEncodeRun`,
no encoder stopped for being unwatched, the settle machinery absent, each output
reading its own map, and the soundtrack's start instant read off the table
rather than handed in.

`test/no-torrent/priority-map-per-output.test.js` holds the two scopes, over the real
viewer registry, the real `OutputCatalog` and the real `PriorityOrchestrator`.

`test/no-torrent/encode-plan.test.js` holds the arithmetic, including that every encoder
stops when nobody is watching the output.

`test/no-torrent/segment-store.test.js` holds the naming rule: a piece under its served
name is finished — the last one of a run included — one under a working name is
not and cannot be reached, closing it is one rename, and clearing up after one
run leaves every other run's work alone.

## Per-machine calibration and admission (roadmap item 97, step 14)

When a start measures it (below says when it does not), `encode/calibration.js`
qualifies every mode the proxy may select, including the software encoder kept for
runtime fallback. Each mode uses the
production arguments on a generated test clip, and every segment must decode
independently. `encode/fingerprint.js` keys the results to the FFmpeg and x264
versions, CPU model and thread count for software, or FFmpeg version, device
model and driver for hardware. A changed key does not reuse measurements from
the previous configuration.

`encode/HostCalibrationStore.js` keeps the decode cost model and the calibration
of each encoder kind between starts, in `host-calibration.json` of the state
directory (nothing is read or written when the state directory is empty).
`encode/measure-host.js` reads the fingerprint after the encoder is detected and
before the decode benchmark, and asks the store before it measures each of the two.
A record is used when it was made by the same proxy version, byte for
byte, and every fingerprint part of its section equals the host's now: for the
decode cost `ffmpeg`, `cpu`, `machine` (the board's model from
`/proc/device-tree/model`), `platform`, `threads` and, where fewer cores than the
host's are available, `bound`; for the software calibration those and `encoder`
and `x264`; for a device calibration `ffmpeg`, `encoder`, `device` and `driver`.
A part that cannot be read is `unknown`, and `unknown` equals only `unknown`.
`machine` and `platform` are not in `configurationKeyOf`, so the keys of
`local-observations.json` are unchanged. Another proxy version measures again
and appends a record beside the earlier ones; a section keeps `RECORDS_KEPT`
records and drops the oldest first, so the difference between two builds is read
from two records. A result is kept only when it is complete: a decode model that
lacks a family, a calibration that is not assessed, has a refused mode or has no
mode, an aborted measurement and a write that fails keep nothing and leave the
file as it was. A file that does not parse, or a record that fails its checks, is
not used. Contention, copy speed, audio and start and stop cost are raw readings of
the moment, and tone-mapping support is a list ffmpeg gives with no waiting; all of
them, and encoder detection, run on each start.

A record is reused on the premise that one published proxy version is one commit
and one tarball. A working tree with edits to calibration code reports the version
of the last release, so it reuses a record that an earlier build of that version
made; delete `host-calibration.json` to measure again.

The log says what each kept section did: `host calibration: <label> restored from
<file>: measured <time> by proxy v<version>, <age> ago, took <s>s then and is not
run now; <parts>`, or `will be measured because <reasons>` (no file, no record for
the section, the file is invalid, no state directory, the proxy version changed,
the host changed with each part named). After a measurement, `kept in <file> as
record <n> of <m>` or `not kept because <reason>`, and `compared with proxy
"<version>" of <time>: <figures>` against the newest earlier record with the same
parts, or that there is none. Text that comes from the file (a record's version,
part names and values, a parse error, a preset) is written in a line as its JSON
text and cut after `LOGGED_VALUE_MAX` characters, so a value cannot start a line
of its own (a line feed and the other C0 control characters are escaped) or make
a line longer than `LOGGED_VALUE_MAX` characters; the number of values in a line
is the file's.

`encode/throughput.js` measures qualified modes at five frame sizes from
256×144 through 3840×2160. Between measured sizes it interpolates and subtracts
the measured interpolation error; it does not offer a size outside the measured
range. Each preset is read at successive sizes until its own reading falls
below realtime; a faster preset's miss does not end measurements of slower
presets. The size walk ends when even the fastest preset cannot sustain
realtime. If a detected device has no qualified mode, the proxy uses software
encoding.

The software size and preset choice prices each measured mode with the current
free machine share, running encoder costs and their measured contention penalty,
source decoding and the file's measured supply requirement. The playback
readiness forecast uses live source, processing and viewer-link rates to
estimate segment arrival and buffer continuity for the selected output; it does
not forecast future changes in host load.

`encode/LocalObservations.js` stores observations from admitted encodes in the
proxy's `local-observations.json`. It keeps speed without competing encodes,
average and peak segment rates, output preparation time and the viewer buffer at
a transition. A matching fingerprint is required. A speed applies only to a
source of comparable material: the same codec, bit depth, size and picture rate
(`megapixelsPerSecond`), with a bitrate no higher than the one it was seen on.
No speed is filed for a picture whose rate is only bounded by the whole file's;
its segment rates are filed as for any other. These observations refine
output cost, the peak estimate of an unbounded hardware encoder and transition
preparation timing; an empty or stale file leaves the base policy in force.

`encode/EncodeAdmission.js` counts running encoders and outputs that viewers are
being placed on or prepared to use. Opening an output checks capacity and
records the viewer in one synchronous call through `OutputOpening` and
`ViewerRequests`; a second simultaneous opening sees the first reservation. If
no measured mode or remaining capacity is available, the proxy answers 409
`no-capacity` before playback. Unknown costs on occupied outputs count as
unknown capacity, not free capacity. The health report exposes safe encoding
headroom, and the pool's file-specific answer uses the same occupied-cost data.
If the opening is refused, the page asks the pool and prepares the file again
through an eligible proxy before showing video. Each refused proxy is excluded
for that opening attempt, so stale pool answers cannot make the page cycle.
