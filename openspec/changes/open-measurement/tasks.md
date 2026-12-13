# Tasks: open-measurement (torrent-tv/meta#481)

Branch `fix/ttv-481-open-measurement`. No check on this Mac starts a real
torrent: `EncodeRun` gets the fake process of `test/no-torrent/helpers/encode-run.js`
and a fake clock; `EncodeRuns` gets a fake host as in
`test/no-torrent/encode-inputs-road.test.js`; `EncodeInputs` gets a fake
`resolve` as in `test/no-torrent/original-input-stretch.test.js`.

## Pass/fail command

Only the test files of this change and of the files it touches, never the
whole `npm test`:

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/open-measurement.test.js \
  test/no-torrent/open-measurement-stretch.test.js \
  test/no-torrent/run-open.test.js \
  test/no-torrent/encode-run.test.js \
  test/no-torrent/run-is-told-where-its-pieces-end.test.js \
  test/no-torrent/copy-admitted-on-an-idle-machine.test.js \
  test/no-torrent/speed-readings.test.js \
  test/no-torrent/output-speed.test.js \
  test/no-torrent/original-input-stretch.test.js \
  test/no-torrent/encode-inputs-road.test.js \
  test/no-torrent/start-readings-one-owner.test.js
```

The two `open-measurement*` files are new; the rest are the existing tests of
`run-open.js`, `EncodeRun.js` (and its helper), `SpeedReadings.js`,
`EncodeCost.speedForOutput`, `EncodeInputs` stretch sizing, `EncodeRuns` with a
fake host, and `RunCosts.openOf`.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | A run whose first piece comes after a measured open of X s yields an open of X s within the fake clock's step, not 0: spec scenarios "A one-piece run after a measured open" and "A two-piece run uses its own reading between the pieces"; also "Another run of the output supplies the reading", "No speed at all", "The first reading spans the start, the second does not", "The window keeps the statement". | `test/no-torrent/open-measurement.test.js` (new): `EncodeRun` from the helper with a fake clock; `EncodeRuns` with a fake host whose `encodeCost.startupSpeedForOutput` answers the scenario's speed and whose `encodeOrchestrator.noteOpen` records; `openSpeedOf` directly. |
| AC-2 | With a non-zero open the admission chooses a stretch longer than one segment when the file is on disk: spec scenario "Stretch from a measured open". | `test/no-torrent/open-measurement-stretch.test.js` (new), `EncodeInputs` with a fake `resolve`, the scenario's bytes and rate. |
| AC-3 | On the HA host a copy output's `opened in` lines read more than 0.00 s and its `encode input selection` lines show `targetBytes` > 0. | HA host only (skill `ha-field-check`): one muted playback of a film whose video is copied; read the proxy log of that window; also record which speed source each `opened in` line names (design §3.4). |
| AC-L | The `opened in` line names its speed source; the no-speed line reads as the spec says. | In `open-measurement.test.js`, with a recording logger. |
| AC-D | `docs/playback-start-forecast.md` and the `run-open.js` header describe `fromClosedPiece`; a `fix` changeset is present; no sentence in `services` or `docs` still says the open's speed is "between two closed pieces" where it is not. | Review. |

## Tasks

1. [x] Planner: this change (proposal, design, spec, tasks).
2. [x] Test writer (skill `writing-tests`): test plan below; tests of AC-1,
   AC-2 and AC-L marked `{ todo: '<AC id>' }`; each shown to fail for its AC's
   reason at the planner's commit (AC-2 may already pass: the sizing rule is
   unchanged; then it is a guard and is not marked `todo`, and the plan says
   so). Existing tests that compare a whole reading (`deepEqual` on
   `speedReading` or a window sample) are listed in the plan; they change only
   with the implementer's step 1, by the implementer, when the added field is
   the only difference. Commit
   `test(encode): AC-1 AC-2 AC-L open measured without the run's start #ttv-481`.
3. [ ] Implementer, worktree from the test commit
   (`git worktree add ../proxy-ttv-481-impl <test-sha>`), design §3.5 steps
   1–8 in order; the pass/fail command exits 0 after each commit; removes each
   `todo` its step makes pass. Commits:
   1. `fix(encode-run): a speed reading states whether it starts at a closed piece #ttv-481`
      (design §3.5 steps 1–2);
   2. `fix(encode): measure a run's open from a speed that does not contain it #ttv-481`
      (steps 3–8).
4. [ ] Reviewer: one reviewer, every lens; checks design §3.5 against the
   diff and the A03 license line (no new dependency expected).
5. [ ] Release and install on the HA host (rule 10 of meta `AGENTS.md`).
6. [ ] AC-3 on the HA host; result and log excerpt on the issue.

## Test plan

Written by the test writer. Fakes: the run's process is `fakeProcess`, which
`EncodeRuns` receives where it spawns (`node:child_process` `spawn` replaced
with `syncBuiltinESMExports`); `Date` stands and is moved by `t.mock.timers`
(the fake clock; its step is 1 ms, tolerance 0.001 s); the input admission is
the real `EncodeInputs` over a fake `resolve`, held ranges and reads; the
output's pieces are one-byte files under a format that judges nothing
(`readMediaRanges` absent), so a named piece is published as it is named; the
host's startup speed is `encodeCost.startupSpeedForOutput`, assigned on the
real `EncodeCost` of the test manager; the orchestrator's `noteOpen` is
recorded with `t.mock.method` and still called through. A one-piece run is
`#5..#5`; the pieces of two-piece runs are named 1400 ms and 400 ms (own speed
10x) or 500 ms and 500 ms (12x) after the spawn.

`test/no-torrent/open-measurement.test.js` (todo = marked `{ todo: '<AC id>' }`,
fails at the planner's commit as stated; guard = passes now):

| test | AC | state | fails now because |
|---|---|---|---|
| first reading `fromClosedPiece: false`, second `true` at 10x, on the run's `speedReading` too | AC-1 | todo | the field is absent (`undefined`) |
| the window keeps `true` and `false` | AC-1 | todo | `SpeedReadings.note` drops the field |
| `openSpeedOf`: run's own closed reading first; output's newest closed reading over a newer first reading; startup; none; zero speed and an unstated reading are not used | AC-1 | todo (5 tests) | `run-open.js` exports no `openSpeedOf` |
| one-piece run, open 1.0 s, 8 s piece, startup 20x: open 1.0 s | AC-1 | todo | noted open is 0 (speed 5.71x is the run's first reading) |
| two-piece run, 10x between the pieces: open 1.0 s | AC-1 | guard | passes: `speedX` of a two-piece run is already a closed-piece reading |
| earlier run of the output at 12x then a one-piece run at 3x: its open 1.5 s, the earlier run's 0 | AC-1 | todo | noted open is 0 (own first reading, 3x) |
| no speed at all (startup 0, and no function): no open noted | AC-1 | todo (2 tests) | an open of 0 is noted from the run's first reading |
| the `opened in` line ends with the speed's source: startup, run, output | AC-L | todo (3 tests) | the line names no source |
| the no-speed line reads `no speed measured between two closed pieces and none at startup` | AC-L | todo | the line has the old text and a speed exists |
| `output-speed.test.js`: copied output returns `copySpeedX` even beside a run reading | AC-1 | todo | `EncodeCost.startupSpeedForOutput` does not exist |
| `output-speed.test.js`: re-encoded output returns the benchmark speed for its picture | AC-1 | todo | the function does not exist |
| `output-speed.test.js`: unknown address returns 0 | AC-1 | todo | the function does not exist |
| `output-speed.test.js`: audio-only output returns 0 | AC-1 | todo | the function does not exist |

The four `startupSpeedForOutput` tests are appended to
`test/no-torrent/output-speed.test.js` (existing file, already in the command).
Wrong implementations they catch: copy returns `speedForOutput` or a run reading
(first); re-encode returns `copySpeedX`, `lastAloneSpeed` or 0 (second); unknown
address falls back to `copySpeedX` without looking up the output (third);
audio-only returns `copySpeedX` as a copy output (fourth).

`test/no-torrent/open-measurement-stretch.test.js` (AC-2, both guards, no
`todo`: the sizing rule is unchanged and passes now): an output with a copy
rate of 21480.52333583584 bytes/ms, segments of 12989284, 8913596 and 20000000
bytes and a noted open of 1.5 s has `targetBytes` 32220785 and is given
`#0..#1`; with a noted open of 0 it has `targetBytes` 0 and is given `#0..#0`.

AC-3 is the field check of the HA host (not a test). AC-D is review. Existing
tests that compare a whole reading: none found (`grep` for `deepEqual` on
`speedReading` and on `windowOf` samples: the matches map fields), so the
implementer's step 1 changes no existing test.

Mutation (test writer, new tests only, against a throwaway implementation of
design section 3.5 steps 1, 2, 4 and 5, not committed): 35 mutants of
`EncodeRun`, `SpeedReadings`, `run-open.js`, `EncodeRuns.#noteOpen` and the
sizing line of `EncodeInputs`; 34 killed. The survivor changes the plan's
bound check in `EncodeInputs` to an equivalent one for this fixture; that line
is covered by `original-input-stretch.test.js`.
