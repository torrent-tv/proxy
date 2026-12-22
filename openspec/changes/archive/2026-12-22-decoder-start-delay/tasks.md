# Tasks: decoder-start-delay (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Branch `fix/ttv-239-field-3`, worktree `proxy-ttv-239-r3`, from `origin/main` 080e1e5c. No paired server change. Diagnosis:
meta `research/diagnosis-ttv239-ac9-round3-2026-12-22.md` (revised A1, "P1 fix"; M2, M3). Fourth proxy commit, after
`identity-cut-removed`.

## Pass/fail command

The repository's command is `npm test` (`biome lint .`, then every `test/no-torrent` test under the refuse-torrent
preload); CI runs it on the pull request. Locally only the files of the change in hand run, under `timeout` set from the
first measured passing run of the same files (none measured yet):

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/decoder-start-delay.test.js test/no-torrent/admitted-command-local.test.js \
  test/no-torrent/even-grid-cut-by-list.test.js test/no-torrent/quality-variants.test.js \
  test/no-torrent/avi-soundtrack-packets-local.test.js test/no-torrent/mov-negative-ctts-copy-run.test.js \
  test/no-torrent/original-input-avi.test.js
```

The test writer adds, from `git grep -l` on 2026-12-22 or later, the existing test files of every shared file the commit
changes (`services/encode/admitted-command.js`), among them `even-grid-cut-by-list.test.js`, `quality-variants.test.js`,
`avi-soundtrack-packets-local.test.js`, `mov-negative-ctts-copy-run.test.js` and `original-input-avi.test.js`, and lists them
here. No check starts a real torrent: plain values and synthetic ffmpeg input (as `admitted-command-local.test.js`).

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-45 | The command. An audio-only transcoded run `#783..#783`, grid 3132/3136, origin 3131.754, a track `{ codecId: "wmapro", samplingFrequency: 48000, codecPrivateB64: <base64 of the 18 bytes 1800 0300 0000 0000 0000 0000 0000 e000 0000> }` whose first packet pts is 3131.754: `-af` is `asetpts=0/TB+(N+4096)/SR/TB,atrim=start=0.246:end=4.246,aresample=async=1:first_pts=11808` (the leading `0` as `ffmpegSeconds(0)` writes it), `-to 4.246`, `-segment_time 4`. A muxed run whose first audio packet is 0.1 s after the origin: `asetpts=0.1/TB+(N+4096)/SR/TB,...`. The same runs with an AAC track, and a WMA Pro track with no packets: `-af` identical to today's; copied audio: no `-af`. Every other argument equal to today's in all cases. | unit, `test/no-torrent/admitted-command-local.test.js` (the string-level cases beside "transcoded audio fills a codec-frame gap") |
| AC-46 | The delay table. The 18 bytes above at 48000 Hz: 4096; at 44100: 4096; 22050: 2048; 16000: 1024; 96000: 8192; `decode_flags` 0x02, 0x04, 0x06 at 48000: 8192, 2048, 1024; `codecId` `wmav2` or `aac`: 0; private data shorter than 18 bytes, no `codecPrivateB64`, sample rate 0 or `NaN`: 0. | unit, `test/no-torrent/decoder-start-delay.test.js` (new) |
| AC-47 | A source timestamp gap after the first timed frame keeps its length: the filter is `asetpts='max(PTS,<first>/TB+(N+<delay>)/SR/TB)'`. | unit with real ffmpeg, `admitted-command-local.test.js` |
| AC-35 | Field, with the other changes of the branch: reading (6), 0 `not publishing piece`, 0 `segment-end-outside-interval` and 0 `publication-failed` lines after the seek to 60 s before the end. Host confirmation, within minutes, no torrent: the M3 procedure with the add-on's run `-af`: every filter-closed 4 s window has 192000 samples and lag within 48 samples. | end to end on HA |

## Tasks

1. [x] Planner: this change, from the diagnosis of 2026-12-22 (round 3, revised A1).
2. [ ] Test writer (fresh, skill `writing-tests`): the test plan below, filled; tests of AC-45 and AC-46 marked
       `{ todo: '<AC id>' }`, each shown failing for its AC's reason; fakes and synthetic input only; mutation pass on the new
       and changed tests only.
3. [ ] Implementer (fresh, from the test commit): design 2 and 4 as one atomic commit
       `fix(encode): label decoded WMA Pro sound by its sample count #ttv-239` with code, tests, docs, this change archived
       (`openspec archive decoder-start-delay`) and its changeset (`fix`).
4. [ ] Reviewer: one reviewer, every lens; design 2 against the diff.
5. [ ] Coordinator: merge by rebase; release; add-on update; the host confirmation of AC-35.

## Test plan

Written by the test writer (skill `writing-tests`) from the issue and this change only.

### 1. Scope and risk

1. In scope: `services/encode/decoder-start-delay.js` (`decoderStartDelaySamples`, new) and the audio filter of
   `buildAdmittedCommand` in `services/encode/admitted-command.js`. A wrong delay mislabels every sample of a WMA Pro run;
   a changed command for any other audio changes every other film: both are the risk, so both are tested on every branch of
   the design (2.1 rules 1 to 5, 2.2 conditions).
2. Tests: `test/no-torrent/decoder-start-delay.test.js` (new, AC-46) and the string-level cases of
   `test/no-torrent/admitted-command-local.test.js` (AC-45), beside "transcoded audio fills a codec-frame gap". Plain values
   and the built argument list only: no ffmpeg run, no torrent, no network.
3. Not covered, with the reason:
   1. The effect on real WMA Pro sound (192000 of 192000 samples, lag within 48 samples): AC-35's host confirmation. The
      synthetic WMA Pro input cannot be made here: the binary of `ffmpeg-static` is not installed in
      this checkout (`node_modules/ffmpeg-static/` holds no `ffmpeg`), where the ffmpeg cases of `admitted-command-local.test.js` and of `avi-soundtrack-packets-local`,
      `mov-negative-ctts-copy-run` and `original-input-avi` already fail before this change (identical failing counts with
      and without a temporary implementation).
   2. That the `asetpts` expression is valid for ffmpeg: the same reason; the string is the one the design and the
      measurements M3.8 name.
   3. The measured constant (two frames): a field measurement, not a unit; the tests state the value 4096 for the field's
      track, as AC-46 does.
   4. The documentation sentence of design 4.1 and 4.2: reviewed, not tested.

### 2. Command

```
timeout 300 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

for `decoder-start-delay` and `admitted-command-local`, and the shared files of `admitted-command.js` found by
`git grep -l "buildAdmittedCommand\|admitted-command" -- test` on 2026-12-22: `even-grid-cut-by-list`, `quality-variants`,
`avi-soundtrack-packets-local`, `mov-negative-ctts-copy-run`, `original-input-avi`.

### 3. Cases

| AC | case | expected |
|---|---|---|
| AC-45 | audio-only run #783..#783, grid 3132/3136, origin 3131.754, WMA Pro track, first packet 3131.754 (todo) | `-af` `asetpts='max(PTS,0/TB+(N+4096)/SR/TB)',atrim=start=0.246:end=4.246,aresample=async=1:first_pts=11808`; `-to` 4.246; `-segment_time` 4 |
| AC-45 | muxed run, first audio packet 0.1 s after the origin (todo) | `-af` starts `asetpts='max(PTS,0.1/TB+(N+4096)/SR/TB)',atrim=` and ends as today's; the run maps video and audio |
| AC-45 | WMA Pro at 22050 Hz, and with decode_flags 0x06 (todo) | `(N+2048)` and `(N+1024)` |
| AC-45 | the WMA Pro run against the AAC run, audio-only and muxed (todo) | the argument lists are equal outside the `-af` value, which differs |
| AC-45 | AAC; `wmav2`; WMA Pro with `packets` `[]`, a packet of no `pts`, and a `pts` of NaN | `-af` is today's `atrim=start=0.246:end=4.246,aresample=async=1:first_pts=11808` |
| AC-45 | copied audio, AAC and WMA Pro | no `-af`; `-c:a copy` |
| AC-47 | real ffmpeg (`FFMPEG_BIN`) on synthetic 48 kHz PCM in Matroska whose packet times jump forward by 0.5 s after 1 s, the `asetpts` term of the `-af` built for a delay of 4096, read with `ashowinfo` (todo) | frames before the jump are labelled 4096/48000 s after their input time; the first frame after the jump at its input time (within 2 ms); fails now because the filter labels by count alone, so that frame is labelled 1.088 s, not 1.503 s |
| AC-46 | the field's 18 bytes at 48000 Hz (todo) | 4096 |
| AC-46 | 44100, 22050, 16000, 96000 Hz; and each side of the bounds 16000, 22050, 48000, 96000 (todo) | 4096, 2048, 1024, 8192; 1024/2048, 2048/4096, 4096/8192, 8192/16384 |
| AC-46 | decode_flags 0x02, 0x04, 0x06 at 48000 Hz; other bits set beside them (todo) | 8192, 2048, 1024; only `flags & 6` counts |
| AC-46 | `codecId` `wmav2`, `wmav1`, `wmalossless`, `aac`, `ac3`, empty, absent; no track (todo) | 0 |
| AC-46 | private data of 17 bytes, empty, absent, null; 18 and 21 bytes (todo) | 0; 4096 |
| AC-46 | sample rate 0, negative, NaN, Infinity, absent, null (todo) | 0 |

### 4. Rules and exit

1. Each todo test fails now for its AC's reason: the filter has no `asetpts` term, and the module
   `services/encode/decoder-start-delay.js` does not exist. The cases of an unchanged command (AAC, no packet, copied audio)
   pass before and after and guard it.
2. A string is compared whole where the design states it, so a changed order of terms or of the constant fails.
3. Exit: `npm test`; locally the files of part 2 (the ffmpeg cases need the installed `ffmpeg-static` binary).
