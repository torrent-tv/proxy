# Tasks: source picture rate and the unpriced decode

Parent: torrent-tv/meta#520. Branch `ttv-520`. Code anchors are proxy `fa8e6a4d`. Every commit
builds and keeps the existing tests green, except the existing assertions this change replaces
(1.5).

## 1. Tests (test writer)

Fixtures are built byte by byte (`test/no-torrent/helpers/matroska-file.js`: `trackEntry`,
`element`, `uintElement`, `buildMatroska`; `mp4-file.js` and `mp4-movie.js` for MP4), as
`matroska-track-readings.test.js` and `track-start-record-mp4.test.js` do; no ffmpeg, no torrent.
A Matroska video entry with size and duration: `element(ID.TRACK_ENTRY, Buffer.concat([trackEntry(...).subarray(5),
element(0xe0, Buffer.concat([uintElement(0xb0, 720), uintElement(0xba, 480)])), uintElement(0x23e383, ns),
element(0x63a2, codecPrivate)]))`. A test that fails on `origin/main` is marked `todo` with its AC id
of meta#520. Every test file runs under `refuse-torrent.cjs`.

- [x] 1.1 `test/no-torrent/matroska-picture-rate.test.js`, AC-2 and AC-3: the spec's Matroska
  scenarios, each through `readTracks()`; the MPEG-2 header case also with a sequence extension
  whose rate extensions are not 0 (`frame_rate_extension_n` 1, `_d` 0: twice the code's rate);
  a 720x480 MPEG-2 header with `frame_rate_code` 4 and `DefaultDuration` 41708333 (header wins,
  30000/1001); a `CodecPrivate` without a start code, and a truncated one, with and without
  `DefaultDuration`; an audio track with `DefaultDuration` keeps no `fps`.
- [x] 1.2 `test/no-torrent/mp4-fragment-picture-rate.test.js`, AC-4: the spec's fragmented MP4
  scenario and its zero case; an `avc1` fragmented track with a fixed SPS rate keeps the SPS rate;
  a progressive MP4 keeps its `stts` rate (no marker).
- [x] 1.3 `test/no-torrent/picture-rate-prices-decode.test.js`, AC-5: Matroska bytes of the Laputa
  shape (720x480 `V_MPEG2`, `DefaultDuration` 41708333, an AC-3 track) through `readTracks`,
  `playbackDeclarations` (`media.bitrateKbps` 7603) and `sourceDecodeCharacteristics`:
  `megapixelsPerSecond` 720·480·(1e9/41708333)/1e6; `EncodeCost.loadForCandidate` for a 360x240
  libx264 ultrafast candidate on a fake host (benchmark measured at 360x240, decode model
  `{ pixelTerm: 0.001439, bitrateTerm: 0.005817, constantTerm: 0 }`) gives `costSec > 0`.
- [x] 1.4 `test/no-torrent/unpriced-decode.test.js`, AC-6: `canSustainOutput` answers for a
  calibrated host with no decode model, and with a model and no source (`missingDecode`
  `["bitrate"]`; the frame-rate case was removed by `picture-rate-from-timing`): `sustainable` false and the two reasons of the spec; `benchmark` null stays
  `{ speed: null, sustainable: true }`; an observation prices as before (no marker);
  `decideOutputFormat` for a 720x480 source with no `fps` refuses with the spec's reason and
  `bound` `machine`, and, with no serving outputs, its `machineAdmission` fake is never called; `missingDecodeInputs` for
  each missing field and for none.
- [x] 1.5 `test/no-torrent/decode-cost.test.js`, "an observation prices a host whose clips were
  never fitted": the first assertion (`{ speed: null, sustainable: true }`) becomes the AC-6 answer
  for a host with no decode model. Search every test for other assertions of `sustainable: true`
  on a calibrated host with an unpriced decode and change each the same way, listing them in the
  commit body: `decode-cost` (the first assertion) and, in `rate-control-in-the-output`, the cases
  "an unfinished output beyond machine capacity does not prevent a viable requested encode" and "a
  speed setting named in the request is the one given, and only where it was measured at that size",
  which asked a calibrated host with no decode price for an output and now price it from an
  observed decode cost of 0.001 s per second.
- [x] 1.6 `test/no-torrent/picture-rate-log.test.js`, AC-7: the plan line through
  `createPlaybackPlanner` with a fake `readDeclarations` and a recording logger (the line with a
  rate, without a rate, with no video track); the encode-choice line through `EncodeCost` with a
  recording logger, priced by the model and unpriced.
- [x] 1.7 Mutation testing of these new and changed tests by the test writer only: hand mutants of
  a throwaway reference implementation, none committed.

### Test plan

1. Scope and risk.
   1. In scope, with the tests of each: `MatroskaContainer.js` (`matroska-picture-rate`),
      `Mp4Container.js` (`mp4-fragment-picture-rate`), `SourceFile.js` (`unpriced-decode`:
      `missingDecodeInputs`, `sourceDecodeCharacteristics`), `hwaccel.js` (`unpriced-decode`,
      `decode-cost`), `output-format.js` (`unpriced-decode`), `EncodeCost.js`
      (`picture-rate-prices-decode`, `picture-rate-log`), `playback-planner.js`
      (`picture-rate-log`). The chain from the file's bytes to a priced candidate is
      `picture-rate-prices-decode`.
   2. Existing tests of the changed files run unchanged except 1.5: `matroska-track-readings`,
      `container-media-info`, `track-start-record-mp4`, `mp4-fragmented-local`, `concurrent-cost`,
      `local-encoding-data`, `output-speed`, `encode-plan-road`, `playback-declarations`,
      `encode-cost`, `quality-offer`, `quality-variants`, `prediction-per-mode`, `effective-speed`.
   3. Out of scope, with the reason: `OutputOpening.js` (it only hands `file.missingDecode` to
      `decideOutputFormat`; the refusal it turns into 409 `no-capacity` is covered by
      `viewer-requests-admission` and is unchanged); the MPEG-PS, MPEG-TS, AVI, ASF and ffprobe
      readers (no change); the browser and the server (no change); a source with no rate anywhere
      read from block time stamps (out of scope of the change).
   4. Depth: high for AC-2, AC-5 and AC-6 (the field failure and the refusal): every case of part 3.
      Medium for AC-3, AC-4 and AC-7: the positive case of each codec or line, the boundary values
      and one negative. Torrent startup: none in any area. Every reader is a function over a
      `Buffer`; the host, the machine admission, the planner's torrent pool and the logger are
      fakes. Every file runs under `refuse-torrent.cjs`.
2. Types and levels. All are `node:test` and all unit or integration without a process edge; the
   lowest level that shows each AC. Command for one file (never the whole suite; owner's rule):
   `timeout 300 node --require ./test/no-torrent/support/refuse-torrent.cjs --test
   test/no-torrent/<file>`. Lint: `node_modules/.bin/biome lint <files>`.
   1. Unit over a `Buffer`: AC-2 and AC-3 `matroska-picture-rate.test.js`; AC-4
      `mp4-fragment-picture-rate.test.js`.
   2. Unit over plain values with fakes: AC-6 `unpriced-decode.test.js` (`canSustainOutput`,
      `decideOutputFormat` with a recording machine admission, `missingDecodeInputs`) and
      `decode-cost.test.js`.
   3. Integration of real modules: AC-5 `picture-rate-prices-decode.test.js` (Matroska bytes,
      `readTracks`, `playbackDeclarations`, `sourceDecodeCharacteristics`, `SourceFile`,
      `EncodeCost.loadForCandidate` on a fake calibrated host); AC-7 `picture-rate-log.test.js`
      (`createPlaybackPlanner` with fake `readDeclarations`, `EncodeCost.chooseEncodeBudget`, the
      singleton `logger.info` recorded by `t.mock.method`).
   4. End to end: AC-8 on the Home Assistant host (task 3.2); none here.
3. Case coverage. The interface the tests assume where the spec does not name one is marked (a).
   1. AC-2 positive: header `frame_rate_code` 1 with extension 0/0 and `DefaultDuration` 40000000
      reads 24000/1001; code 4 reads 30000/1001 against `DefaultDuration` 41708333; extension
      `n=1, d=0` doubles, `n=1, d=1` keeps; MPEG-1 header with no extension; no `CodecPrivate`
      reads `1e9/41708333`. Negative and boundary: no sequence start code, truncated header and a
      reserved `frame_rate_code` 0 each read `DefaultDuration`'s rate, or null without one, and
      `readTracks` resolves with the soundtrack after the damaged picture track.
   2. AC-3 positive: `V_VP8`, `V_VP9`, `V_AV1`, `V_MPEG4/ISO/ASP`, `V_MPEG1`, `V_MS/VFW/FOURCC` with
      40000000 read 25; H.264 with no fixed rate reads `1e9/33366666`, with a fixed rate keeps the
      SPS rate. Negative and boundary: no `DefaultDuration` reads null; `DefaultDuration` 0 reads null
      (also for H.264 with no fixed rate); a soundtrack with `DefaultDuration` has no `fps`; a
      non-MPEG codec ignores a sequence header in `CodecPrivate`.
   3. AC-4 positive: `vp09` at 24000 with empty `stts` and `trex` 1001 reads 24000/1001; `avc1` with
      no fixed SPS rate reads it too. Negative and boundary: duration 0 reads null; the `trex` of
      another track id is not used; a `trex` for no track of this id reads null; a fixed SPS rate
      wins; samples in `stts` win over the `trex`; a progressive file keeps its `stts` rate; no
      `mvex` and an empty `stts` reads null.
   4. AC-5: the declared `fps`, `megapixelsPerSecond` and `megabitsPerSecond` of the Laputa shape;
      `costSec` of the candidate equals the model's decode cost plus the encode cost at the
      benchmarked speed, and is null for the same file with no rate.
   5. AC-6 positive: no model, and a model with no source, with and without names; names joined
      with `, `; the no-model reason wins over the names; an observation and a priced decode
      carry no `unpriced`; `decideOutputFormat` refuses at the wanted size and at every AUTO rung
      with the reason, `bound` `machine`, and no question to the admission; a priced source is
      given its output; `missingDecodeInputs` names each field in the order size, bitrate
      (frame rate removed by `picture-rate-from-timing`), for 0, negative and NaN, for `null` and for every combination (against
      `sourceDecodeCharacteristics`). Boundary: `benchmark` null stays `sustainable: true`;
      `benchmark` `[]` stays `sustainable: false` with no reason. (a) `decideOutputFormat` reads the
      missing names from `source.missingDecode`, beside `source.decode`; `OutputOpening` fills it
      with `file.missingDecode`, a `SourceFile` getter over `missingDecodeInputs(this.media)`. (a) `missingDecodeInputs` is exported by `SourceFile.js`.
   6. AC-7 positive: the plan line ends ` mpeg2video/ac3 picture 720x480 at 23.976 fps`; the
      encode-choice line says `decoding priced from the startup model at 8.29 Mpx/s and 7.60 Mbit/s`.
      Negative: ` picture 720x480` for a declaration with no rate (changed by `picture-rate-from-timing`, which ends the line ` at <fps> fps (<fpsSource>)`); no `picture` with no video track; `decoding
      unpriced: this machine has no measurement of decoding` with no model; `decoding unpriced: the
      source's decoding cost is unknown` with a model and no source (the line may go on with the
      names; only that prefix is asserted); the measured form `decoding 0.2500 s per second,
      measured on this file` is kept.
   7. Not covered, with the reason: a machine admission that refuses while the size is unpriced
      (`machineRefusal` winning) is unreachable, since `machineCan` refuses every size before the
      admission is asked; a `DefaultDuration` written per field is a recorded limit, not behaviour;
      HEVC in Matroska takes the same branch as H.264 and has no fixed-rate fixture here.
4. Rules and exit.
   1. Each `todo` test fails on `origin/main`'s code for its AC's reason: `fps` null (AC-2, AC-3,
      AC-4, AC-5), `sustainable: true` or no `unpriced` or `missingDecodeInputs is not a function`
      (AC-6), the old plan line or `decoding from the startup model` (AC-7). Recorded by running
      each file with the command of part 2 before the code exists.
   2. No timer, sleep, network or file: every input is a `Buffer` or a value; the logger is
      replaced for the length of one test by `t.mock.method`.
   3. A float rate computed as `1e9 / ns` and as `1 / (ns / 1e9)` differs in the last bits, so a
      `DefaultDuration` rate is compared to a billionth of a frame per second; a rate a codec states
      is compared exactly.
   4. Exit: `npm test` in proxy (lint, then every `no-torrent` test), run by the implementer after
      the code commit under `timeout 900`; locally only the files of this change and of the changed
      files' callers run (owner's rule), and CI runs the rest.

## 2. Code (implementer)

- [x] 2.1 `services/media/container/MatroskaContainer.js`: one function `pictureRateOf(track,
  fields)` beside `trackFrom` (design, "Matroska"), called in `readTracks` for video tracks after
  the H.264/HEVC branch (`:658-666`).
- [x] 2.2 `services/media/container/Mp4Container.js`: one `trex` reading used by `readTracks`
  (`:847-868`) and `fragmentTracks` (`:1027-1032`); the rate of design, "Fragmented MP4".
- [x] 2.3 `services/media/SourceFile.js`: `missingDecodeInputs`; `sourceDecodeCharacteristics`
  uses it.
- [x] 2.4 `services/encode/hwaccel.js` `canSustainOutput` (`:1298-1335`): the `unpriced` answer and
  the `missingDecode` parameter; its JSDoc.
- [x] 2.5 `services/encode/quality/output-format.js` (`:168-179`, `:259`, `:312-319`) and
  `services/encode/quality/EncodeCost.js` (`chooseEncodeBudget` and the encode-choice line): pass
  `missingDecode`, keep the reason, the log text; `#speedOnThisMachine` and `#benchmarkSpeedOf`
  read only `speed` and pass none. `services/encode/OutputOpening.js`: `missingDecode:
  file.missingDecode`.
- [x] 2.6 `services/media/playback-planner.js` (`:661-669`): the plan line after `videoFacts`.
- [x] 2.7 `docs/container-architecture.md` ("Source declarations and indexing": a paragraph on
  the picture rate per reader, the table of design), `docs/logs.md` (the two lines and the refusal
  reasons), `.changeset/fix-ttv-520-source-picture-rate.md` (patch, plain short description).

## 3. Verification

- [x] 3.1 The new and changed test files and the classes of the changed files, each under
  `timeout`, no torrent; never the full suite locally beyond `npm test` once.
- [x] 3.2 Home Assistant check (skill `ha-field-check`), after the proxy and add-on releases are
  installed and the installed proxy version read back: Laputa_the_Castle_in_the_Sky.mkv opens in
  Chrome Canary, player muted; page log `playback is live`; proxy log has the plan line `picture
  720x480 at <fps> fps`, an encode-choice line with a priced speed (not `unpriced`) and `decoding
  priced from the startup model`, no `no output suits this viewer` for the file; `currentTime`
  passes 10 s. Logs attached to meta#520; tab closed; host cleaned. Passed 2026-12-19 (AC-8): https://github.com/torrent-tv/meta/issues/520#issuecomment-7875725574
