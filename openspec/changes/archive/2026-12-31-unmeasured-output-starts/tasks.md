# Tasks: a film starts on a host that could not measure how fast it makes the output

Issue torrent-tv/meta#574, AC 5.10.

- [x] 1. Test plan and tests, marked `todo: "AC 5.10"`.
- [x] 2. The plan keeps one encoder where a viewer waits and no speed is known; its run leads to a measured speed, also
  for a film whole on disk.
- [x] 3. The comments that say a speed is always measured before a viewer comes, the log line of the failed measurement
  and `docs/encode-architecture.md` say what the code does; a patch changeset; this change archived.

## Test plan

### Scope and risk

- In scope: `planEncoders` at a speed of 0, and all that a film needs to start from there: the orchestrator, the runs,
  their inputs, the speed they measure and the start forecast.
- Out of scope: `benchmarkCopySpeed` itself, whose null answer is given to the manager; the forecast of a soundtrack,
  which reads its codec's own startup measurement and not the copy speed.
- High risk: the encoder is placed and never measures anything, so the viewer waits for ever; a second encoder is
  started, or the first one stopped, at every plan until a speed is known.
- Torrent startup is not reached: the container's answers, the source's bytes and the page are plain values, and the
  encoder is `fakeProcess`.

### Levels and commands

- The plan as a function: `test/no-torrent/plan-without-a-speed.test.js`.
- The whole case with the real manager, store, plan, inputs and forecast: `test/no-torrent/unmeasured-copy-starts.test.js`
  over `test/no-torrent/support/reopened-film.js`.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/plan-without-a-speed.test.js test/no-torrent/unmeasured-copy-starts.test.js test/no-torrent/reopened-film-starts.test.js`

### Cases

1. Positive: a copied and a re-encoded picture, each whole on disk and read from a copy, opened first; the copied one
   opened again after a restart that measured nothing; a copied and a re-encoded soundtrack. One encoder is started
   where the viewer waits; a picture's forecast then answers `ready: true`.
2. Negative: nobody watches, no piece has a stated time, every piece waited for is made, the machine holds no encoder
   more: none is placed. A start the pause rule would pause is held.
3. Boundary: nothing made, a gap between made pieces, the film's last piece; an input that reaches one piece, four, or
   the film's end; starts that cost nothing or what was measured; an encoder with and without a stated end, and past
   its first piece; the run's own speed unknown, too slow and fast enough.
4. Not covered: a run that ends before it has closed two pieces because one piece is all that is left to make.

### Rules and exit

Before the code 15 of the 18 new tests fail: no encoder is started, or the running one is stopped. The three others
guard what holds: nobody waits, no encoder is allowed, a stated speed decides as before. Time is the mocked clock or a
number. Exit: the three files above, unmarked, and the existing plan tests, unchanged, pass.

## Test plan: a film whole on disk

- [x] 4. Tests of the two requirements on a film whole on disk, `test/no-torrent/film-on-disk-starts.test.js`.
- [x] 5. The forecast is answered once the first run has closed two pieces; the film is read without a second copy.

Risk: the first run of such a film goes to its end, so an open noted when a run ends comes after the whole film, and a
speed measured beside another encoder is not kept. FFmpeg's cache of that run grows to the size of the film, and the
budget counts the room for it as held before a byte is written.

What must stay true of `cache:` (`docs/download-architecture.md`, "Storage and input"; `docs/original-input-storage.md`):

1. It is there so that a return to bytes already read is not a new request: the open of an OpenDML AVI made 390 requests
   without it and 3 with it, and its first piece came after 4.8 s against 2.8 s (`services/encode/source-command.js`).
   What is read from a copy keeps it; one unmarked test guards that. For a file on disk those requests are answered
   from the disk. The open of an AVI from disk took 75-120 ms read directly and 46-75 ms through `cache:` on the
   development Mac (review, 2026-12-31). On Home Assistant it is NOT MEASURED.
2. The pieces are the same to the byte with and without it.
3. Where a read through it has not worked, an input is read directly (`input-cache.test.js`).
4. An answer closed before its end destroys its read of the disk and returns its lease (`original-input-disk.test.js`):
   without the cache FFmpeg closes many.
5. Its file lies on the disk of `/tmp`, and what is counted for it is all it can hold.

Cases: a copied and a re-encoded picture; made alone on a host that could not measure the start of an encoder, and, with
and without that measurement, beside the encoder of its own soundtrack or of another viewer's film; faster than playback
and slower, where the wait stated is compared with the time the rest of the film needs, less one piece. The film read on
a host with and without a measured speed; the sound copied from another file; the disk budget as wired, its film, free
space and segments as 2 : 3 : 1.

Before the code 26 of the 27 tests fail: 20 with `run-open-unavailable`, 5 with `cache:` in the address of the film, one
with 1200 MB promised of 900 MB. Not covered: FFmpeg's own reads, which no test here makes.

## Test plan: a film fed packet by packet

- [x] 6. Tests of the requirement, `test/no-torrent/packet-film-starts.test.js` and `test/no-torrent/open-measurement.test.js`.
- [x] 7. A run fed packet by packet gives its output its open.

Cases: a copied and a re-encoded picture, made alone, beside its soundtrack and beside another film, faster and slower
than playback; the open known after a film's first run; a run fed packet by packet that read a speed and one that read
none. Not covered: FFmpeg's own reads of the pipe, which no test here makes.

## Test plan: an open that is not measured

- [x] 8. Tests of the requirement in `test/no-torrent/run-admission-forecast.test.js`.
- [x] 9. The forecast's open follows the order of the requirement.

Cases: 1.1x, 1.3x and 1.5x with one piece held; two pieces held (holds before the change, unmarked); a run's time to its
first piece noted; no speed projected. The order of the measured open and of a startup wait above the piece's encoding is
checked in `unmeasured-copy-starts.test.js`.
