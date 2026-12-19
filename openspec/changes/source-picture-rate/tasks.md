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

- [ ] 1.1 `test/no-torrent/matroska-picture-rate.test.js`, AC-2 and AC-3: the spec's Matroska
  scenarios, each through `readTracks()`; the MPEG-2 header case also with a sequence extension
  whose rate extensions are not 0 (`frame_rate_extension_n` 1, `_d` 0: twice the code's rate);
  a 720x480 MPEG-2 header with `frame_rate_code` 4 and `DefaultDuration` 41708333 (header wins,
  30000/1001); a `CodecPrivate` without a start code, and a truncated one, with and without
  `DefaultDuration`; an audio track with `DefaultDuration` keeps no `fps`.
- [ ] 1.2 `test/no-torrent/mp4-fragment-picture-rate.test.js`, AC-4: the spec's fragmented MP4
  scenario and its zero case; an `avc1` fragmented track with a fixed SPS rate keeps the SPS rate;
  a progressive MP4 keeps its `stts` rate (no marker).
- [ ] 1.3 `test/no-torrent/picture-rate-prices-decode.test.js`, AC-5: Matroska bytes of the Laputa
  shape (720x480 `V_MPEG2`, `DefaultDuration` 41708333, an AC-3 track) through `readTracks`,
  `playbackDeclarations` (`media.bitrateKbps` 7603) and `sourceDecodeCharacteristics`:
  `megapixelsPerSecond` 720·480·(1e9/41708333)/1e6; `EncodeCost.loadForCandidate` for a 360x240
  libx264 ultrafast candidate on a fake host (benchmark measured at 360x240, decode model
  `{ pixelTerm: 0.001439, bitrateTerm: 0.005817, constantTerm: 0 }`) gives `costSec > 0`.
- [ ] 1.4 `test/no-torrent/unpriced-decode.test.js`, AC-6: `canSustainOutput` answers for a
  calibrated host with no decode model, and with a model and no source (`missingDecode`
  `["frame rate"]`): `sustainable` false and the two reasons of the spec; `benchmark` null stays
  `{ speed: null, sustainable: true }`; an observation prices as before (no marker);
  `decideOutputFormat` for a 720x480 source with no `fps` refuses with the spec's reason and
  `bound` `machine`, and, with no serving outputs, its `machineAdmission` fake is never called; `missingDecodeInputs` for
  each missing field and for none.
- [ ] 1.5 `test/no-torrent/decode-cost.test.js`, "an observation prices a host whose clips were
  never fitted": the first assertion (`{ speed: null, sustainable: true }`) becomes the AC-6 answer
  for a host with no decode model. Search every test for other assertions of `sustainable: true`
  on a calibrated host with an unpriced decode and change each the same way, listing them in the
  commit body.
- [ ] 1.6 `test/no-torrent/picture-rate-log.test.js`, AC-7: the plan line through
  `createPlaybackPlanner` with a fake `readDeclarations` and a recording logger (the line with a
  rate, without a rate, with no video track); the encode-choice line through `EncodeCost` with a
  recording logger, priced by the model and unpriced.
- [ ] 1.7 Mutation testing of these new and changed tests by the test writer only: hand mutants of
  a throwaway reference implementation, none committed.

### Test plan

Command for one file (never the whole suite; owner's rule): `timeout 300 node --require
./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<file>`. Lint:
`npx biome lint <files>`. The repository's exit command is `npm test`; the implementer runs it
after the code commit, under `timeout 900` (`TEST_LIMIT_SECONDS`, `scripts/check.sh:46`).

1. Scope: `MatroskaContainer.js`, `Mp4Container.js`, `SourceFile.js`, `hwaccel.js`,
   `output-format.js`, `EncodeCost.js`, `playback-planner.js`; the existing tests of each changed
   file run unchanged except 1.5: `matroska-track-readings`, `container-media-info`,
   `track-start-record-mp4`, `mp4-fragmented-local`, `decode-cost`, `concurrent-cost`,
   `local-encoding-data`, `output-speed`, `rate-control-in-the-output`, `encode-plan-road`,
   `playback-declarations`.
2. Depth: high for AC-2, AC-5 and AC-6 (the field failure and the refusal); medium for AC-3, AC-4
   and AC-7. Torrent startup: none; every byte reader is a function over a `Buffer`, the host and
   logger are fakes.
3. Exit: each `todo` test fails on `origin/main` for its AC's reason (`fps` null, a refusal with the
   old reason, the old log text); `npm test` in proxy passes after 2.

## 2. Code (implementer)

- [ ] 2.1 `services/media/container/MatroskaContainer.js`: one function `pictureRateOf(track,
  fields)` beside `trackFrom` (design, "Matroska"), called in `readTracks` for video tracks after
  the H.264/HEVC branch (`:658-666`).
- [ ] 2.2 `services/media/container/Mp4Container.js`: one `trex` reading used by `readTracks`
  (`:847-868`) and `fragmentTracks` (`:1027-1032`); the rate of design, "Fragmented MP4".
- [ ] 2.3 `services/media/SourceFile.js`: `missingDecodeInputs`; `sourceDecodeCharacteristics`
  uses it.
- [ ] 2.4 `services/encode/hwaccel.js` `canSustainOutput` (`:1298-1335`): the `unpriced` answer and
  the `missingDecode` parameter; its JSDoc.
- [ ] 2.5 `services/encode/quality/output-format.js` (`:168-179`, `:259`, `:312-319`) and
  `services/encode/quality/EncodeCost.js` (`#speedOnThisMachine` `:219`, `#benchmarkSpeedOf`
  `:411`, the encode-choice line `:1302-1305`): pass `missingDecode`, keep the reason, the log
  text.
- [ ] 2.6 `services/media/playback-planner.js` (`:661-669`): the plan line after `videoFacts`.
- [ ] 2.7 `docs/container-architecture.md` ("Source declarations and indexing": a paragraph on
  the picture rate per reader, the table of design), `docs/logs.md` (the two lines and the refusal
  reasons), `.changeset/fix-ttv-520-source-picture-rate.md` (patch, plain short description).

## 3. Verification

- [ ] 3.1 The new and changed test files and the classes of the changed files, each under
  `timeout`, no torrent; never the full suite locally beyond `npm test` once.
- [ ] 3.2 Home Assistant check (skill `ha-field-check`), after the proxy and add-on releases are
  installed and the installed proxy version read back: Laputa_the_Castle_in_the_Sky.mkv opens in
  Chrome Canary, player muted; page log `playback is live`; proxy log has the plan line `picture
  720x480 at <fps> fps`, an encode-choice line with a priced speed (not `unpriced`) and `decoding
  priced from the startup model`, no `no output suits this viewer` for the file; `currentTime`
  passes 10 s. Logs attached to meta#520; tab closed; host cleaned.
