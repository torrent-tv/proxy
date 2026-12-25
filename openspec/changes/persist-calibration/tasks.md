# Tasks: persist-calibration (torrent-tv/meta#524)

Planned in worktree `proxy-ttv-524`; the implementer's branch is
`feat/ttv-524-keep-calibration`. No check on this Mac
starts a real torrent or runs ffmpeg: `measureHost` takes fake `measures` as in
`test/no-torrent/measure-host.test.js`; the store takes a temporary directory
(`mkdtempSync`), a fake clock and a recording logger; a failing write is made
with the `fs` override of `writeJsonAtomic` as in
`test/no-torrent/atomic-json.test.js`.

## Pass/fail command

Only the test files of this change and of the files it touches, never the whole
`npm test`, under `timeout` (the test writer records the time of the last passing run of
these files, and the limit is that time plus the build):

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/host-calibration-store.test.js \
  test/no-torrent/measure-host.test.js \
  test/no-torrent/local-encoding-data.test.js \
  test/no-torrent/processor-bound-shares.test.js \
  test/no-torrent/atomic-json.test.js \
  test/no-torrent/state-dir-resolved-once.test.js \
  test/no-torrent/composition-root-states-no-facts.test.js
```

The first file is new; the rest are the existing tests of the touched modules
(`measure-host.js`, `fingerprint.js`, `server.js`). CI runs the full no-torrent
suite.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | A first start with complete results writes records for the decode cost and each calibrated encoder kind, with the proxy version, the time, the duration, the parts and the results, and no raw reading; a second start of the same build on the same host calls neither `benchmarkDecodeCost` nor `calibrateEncoder`, calls every other measure, and returns values deep-equal to the first start's. | Spec scenarios "A calibrated start leaves records", "Raw readings are not kept", "Second start of the same build", "A device host keeps both calibrations" in `host-calibration-store.test.js` and `measure-host.test.js`. |
| AC-2 | A start of another proxy version measures both again, appends a record and leaves the earlier one; a start of the earlier version uses its record. | Spec scenarios "The proxy was updated", "Back to the earlier build". |
| AC-3 | Each part of the fingerprint, changed alone, invalidates exactly the sections the spec table names; `unknown` equals `unknown`; the detected encoder changing measures nothing; `configurationKeyOf` returns what it returned before. | Spec scenarios of "What the fingerprint covers, and when a record is invalid" in `host-calibration-store.test.js`; `local-encoding-data.test.js` and `processor-bound-shares.test.js` unchanged and passing. |
| AC-4 | An empty, cut, non-object, wrongly shaped or unreadable file (a directory at the path), and a record that fails its checks (a time beyond the range of a `Date` included), are never used and never throw; the start measures, the warn line names what is invalid, the file is valid afterwards; a bad newest record does not hide a good older one; a store that throws never stops the start. | Spec scenarios "Corrupt and cut files", "One bad record among good ones", "Records that fail their checks", "A time beyond the range of a Date", "The path of the file is a directory", "The store throws". |
| AC-5 | A null or partial decode model, an incomplete, refused or empty calibration, an aborted run and a failed write keep nothing new and leave the previous file byte for byte; the start continues with the result as today. | Spec scenarios "Incomplete results", "Device with no passing mode", "Aborted run", "The write fails between the two steps". |
| AC-6 | A section keeps at most `RECORDS_KEPT` records, the oldest dropped first. | Spec scenario "The oldest is dropped", written against the exported constant. |
| AC-7 | Two stores on one directory leave a file that parses, with every record passing its checks. | Spec scenarios "Two stores, one directory", "Interleaved saves of one section". |
| AC-8 | An empty state directory writes and reads nothing and says why. | Spec scenario "Nothing is written anywhere". |
| AC-9 | The measurements that are not kept run with the same arguments; the returned keys are unchanged; `bin/cli.js` and the tunnel connection are untouched. | Spec scenario "Order and keys" in `measure-host.test.js`; `git diff origin/main --stat` lists no change in `bin/cli.js`, `services/transport/` or `routes/`. |
| AC-L | The log lines of `design.md` section 10: restored, measured with each reason, kept or not kept, compared with the earlier record or no earlier record; a value from the file appears in a line only as its logged form of at most `LOGGED_VALUE_MAX` characters (item 5 of section 10). | Spec scenarios "Restored", "Measured, with each reason", "Comparison with the earlier record", "Nothing to compare with", "A line break or a control character in the file forges nothing", "An over-long value in the file floods nothing", "The limit itself", with a recording logger. |
| AC-F | On the Home Assistant add-on host: the first start after the release has no file and keeps one; a restart of the same version restores both sections and does not run them; the others run. | `ha-field-check` procedure below, run on demand against the add-on log and `/data/host-calibration.json`. |
| AC-D | `docs/encode-architecture.md` section "Per-machine calibration and admission" and the header comment of `measure-host.js` ("measured once at startup") describe the records, their key and the log lines; a `patch` changeset exists; no document or comment in any repository still says the calibration is measured at every start. | Review; `grep -rn "at every start\|measured once at startup" proxy ha-addon server meta/docs` in the sibling checkouts. |
| AC-P | The pass/fail command exits 0, CI `Required checks` is green, and the change is released by the release App (meta `AGENTS.md` Process rule 10). | Command above; `gh pr checks`; the version published for the merge commit. |

### AC-F procedure (host: Home Assistant add-on)

Facts of the host: state directory `/data` (`ha-addon/torrent_tv_proxy/run.sh:26`),
log `/data/proxy.log`. Nothing on the host is altered: a restart is the add-on's
own Restart.

1. After the add-on carrying this change has started once: in the log between
   `Received SIGTERM` of the old container (or the first line of the new one)
   and `Tunnel connected.`, `grep` finds
   `host calibration: decode cost will be measured because there is no file /data/host-calibration.json`,
   the same for `libx264 calibration`, and
   `host calibration: decode cost kept in /data/host-calibration.json as record 1 of 1 (proxy v<running>`.
2. `jq '.sections | map_values(length)' /data/host-calibration.json` prints the
   section names and the record counts; `jq '.sections.decodeCost[0].parts' ...`
   prints the parts (this settles assumptions 2 and 5 of `design.md`: whether
   `cpu` reads a model, what `machine` reads, and `stat -c %s` gives the size).
3. Restart the add-on (same version). In the log of that start, `grep` finds two
   lines `host calibration: (decode cost|libx264 calibration) restored from /data/host-calibration.json: measured ... by proxy v<running>, ... and is not run now`;
   it finds none of `hwaccel: decode cost measured for` and `calibration: libx264 "`;
   it finds `hwaccel: a second job costs`, `hwaccel: this host copies a picture`,
   `audio calibration:`, `hwaccel: a start costs` and `hwaccel: HDR tone mapping`.
4. The file after step 3 still has one record per section (a restore appends
   nothing).

A start of a later version, and the comparison line it logs, cannot be made on
the host on demand without a second release; AC-2 and AC-L cover them with a
real file and a recording logger.

## Test plan

Written by the test writer from the specification only (skill `writing-tests`).
The tests are marked `{ todo: '<AC id>' }`; the unmark patch removes the marks
when the implementation makes them pass.

### 1. Scope and risk

1. Files in scope and the tests that cover each:
   1. `services/encode/HostCalibrationStore.js` (new): `test/no-torrent/host-calibration-store.test.js`
      (real file I/O in a temporary directory, injected clock and recording logger).
   2. `services/encode/measure-host.js`: `test/no-torrent/measure-host.test.js`
      (unit: fake measures and a fake store with the interface of `design.md`
      section 6) and `host-calibration-store.test.js` (integration: `measureHost`
      with the real store).
   3. `services/encode/fingerprint.js`: `host-calibration-store.test.js`
      (`readHostFingerprint` reads `machine` and `platform`, with a fake
      `startupProcesses.spawn`; `configurationKeyOf` pinned), and
      `local-encoding-data.test.js`, `processor-bound-shares.test.js` unchanged.
   Shared fakes: `test/no-torrent/helpers/host-calibration.js`.
2. Out of scope, and why:
   1. `server.js` wiring (build the store, hand it to `measureHost`): a test
      would start the whole composition root, which builds the torrent pool;
      `state-dir-resolved-once.test.js` and `composition-root-states-no-facts.test.js`
      pass unchanged, and AC-F checks the wiring on the host.
   2. `bin/cli.js`, `services/transport/`, `routes/` untouched (AC-9): checked by
      `git diff origin/main --stat` at review, not by a test.
   3. `utils/atomic-json.js`: unchanged; `atomic-json.test.js` passes unchanged.
   4. Docs and the changeset (AC-D), the host procedure (AC-F), CI (AC-P): not
      unit-testable; see the AC table.
3. Depth per risk area:
   1. Torrent startup: `measureHost` runs in the startup before the tunnel connects,
      so the area is high risk and follows the safety requirement: every check
      uses fake measures, no check imports the torrent pool, WebTorrent or
      `server.js`, and every run loads `refuse-torrent.cjs`.
   2. Disk state (the file, its validity, bounds, concurrent writers): high risk,
      every case of part 3 below.
   3. Fingerprint parts and the reuse rule: high risk, one case per part and per
      direction.
   4. Log lines: medium, each line of `design.md` section 10 with its exact text,
      the reasons one by one.
   5. `measureHost` order and arguments: low, the main case and the pinned
      arguments.

### 2. Types and levels, with the runner command

All use `node:test`.

1. Unit, `measure-host.test.js` (fake store, fake measures):
   `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/measure-host.test.js`
2. Integration, `host-calibration-store.test.js` (real store and file, fake
   measures): the same command with that file. It is an integration check because
   the file's content and the log lines are the behaviour.
3. End to end: AC-F on the Home Assistant host only (procedure above); nothing here
   runs a real ffmpeg or torrent.
4. Pass/fail command: the one in "Pass/fail command" above, under `timeout`. Measured
   2026-12-19 before the change: the seven files run in about 1 s wall, 0.1 s of
   runner time each. The limit for a run is 30 s, a chosen backstop (about 30 times
   the measured wall time), never what a test waits for.

### 3. Case coverage

Counts are tests, including one per table row.

| AC | what is checked | positive | negative and boundary |
|---|---|---|---|
| AC-1 | records written (fields, parts, results, clock); no raw reading; second start restores both sections, calls every other measure, returns equal values; device host keeps both calibrations; a restore appends nothing (same bytes) | 12 integration, 6 unit | a null `interpolationError` and `segmentKbps` of a device mode survive the round trip |
| AC-2 | another version measures and appends, the earlier record is unchanged; the earlier build uses its own record; newest of several; a newer record of another host does not hide a fitting one | 5 | none: the cases are the negatives |
| AC-3 | each part alone (9 rows, `bound` three ways), detected encoder changes, `unknown` equals `unknown`, a part absent from the record; parts per section asked of the store; `readHostFingerprint` machine and platform; `configurationKeyOf` pinned, and unchanged by the new fields | 18 integration, 4 unit | `bound` from none, to none, 1.5 to 2 |
| AC-4 | six corrupt or cut files (not used, warn line, file valid afterwards, next start restores); 12 bad-record kinds of the decode cost and 14 of the calibration, each not used; a bad newest record beside a good older one | 41 | a term of exactly 0 is valid; a time of 0, below 0, null, a string is not |
| AC-4 (round 2) | a time beyond the range of a `Date`: not used in either section, named in the warn line, `restore` and `save` do not throw, the file after the next save holds no such record and restores, an older good record is still used; a directory at the path: measured, warn line, results returned, save warns and leaves no temporary file; a store that throws (`restore`, `save`, both, a thrown string): one warn line per failed call, the calls and the returned values equal a start without a store; a measurement that throws still fails the start | 15 + 3 integration, 12 + 1 unit | the time 1e300 and one millisecond past the last a `Date` holds (fail), the last millisecond itself (valid and used, PINNING); the directory case already passes (PINNING) |
| AC-5 | five incomplete results from the spec plus a calibration that lists modes but is not complete (used by the run as today, nothing kept, line says why); all incomplete leaves the file byte for byte; device with no passing mode; abort in the decode benchmark and in a calibration; a measurement that throws; a write that throws; a rename that fails (no temporary file) | 19 integration, 2 unit | previous file compared byte for byte |
| AC-6 | at, one below and above `RECORDS_KEPT`, oldest dropped, other sections untouched, constant is a whole number of at least 2 | 5 | boundary values |
| AC-7 | two stores, two sections; two stores, one section; the writer handed in is the one used | 3 | the stale-read case: both stores read before either saves |
| AC-8 | nothing written, both measured, both reasons logged | 2 | |
| AC-9 | order with the fingerprint first, with a store the ask-measure-save order, pinned arguments and keys without and with a store, without transcode the store is not asked | 3 todo, 5 pinned | |
| AC-L | restored line, age in each unit and at each unit's edge, parts in the line, device label; each reason alone and combined; several changed parts; newest record's version; kept line; compare lines (calibration, decode, none on one side, newest of several same-parts records, other parts, first record); a restored section logs no compare | 32 | edges 59 s, 60 s, 59 min, 60 min, 23 h, 24 h |
| AC-L (round 2) | each place a value of the file reaches a line (proxy version in the reason and in the compare line, part value, part name, JSON parse message, section name, a figure that fails its check, a preset and a family in the compare line) holds a line break, a control character, a text longer than the limit; the logged form is exact; the limit holds a real host's values whole. The eleven checks of the reason and compare lines that print file text now expect its logged form (marked again) | 27 + 1, 3 PINNING, 11 changed | a value whose logged form has exactly `LOGGED_VALUE_MAX` characters (whole) and one more (cut); the three figure cases with a line break already pass (PINNING: those figures were already written with `JSON.stringify`) |

Not covered, and why:

1. Reading nothing with an empty directory (AC-8): a read is not observable;
   the write is, and `readFileSync("")` fails anyway.
2. The value of `machine` on a host that has `/proc/device-tree/model`: the path is
   fixed and the value host-dependent; only a non-empty string is checked.
3. That `RECORDS_KEPT` is "marked as chosen" in its comment, and its value 20:
   the spec says tests name no number; review checks the comment.
4. Real parallel processes: not deterministic; interleaving is shown by two stores
   in one process (AC-7).
5. The start time: no requirement (owner).
6. How `measureHost` hands an incomplete result to the store: the interface is left
   open (`design.md`, "Interface details the tests fix", item 6); the file and the
   log line are what is checked.
7. A directory the process may not read (permissions): the directory at the path is
   the same read error and is deterministic; a permission change is not (the test
   host may run as a user that can read everything).
8. The words of the warn line when the store throws: the spec fixes its start
   (`host calibration: `) and that it holds the message; the rest is the
   implementer's. Whether `save` is still called after a failed `restore`: left
   open, the checks hold only that the measures and the returned values are those
   of a start without a store.
9. The long-value case of the JSON parse message: V8 bounds the message by its own
   context (about ten characters beside the token, measured with Node 24 on
   2026-12-19), so a long file cannot make it long; only a line break or control
   character in that context is checked.

### 4. Rules and exit

1. Every new test fails before the code exists. The store module is imported
   inside each test, so each test of `host-calibration-store.test.js` fails alone
   with `ERR_MODULE_NOT_FOUND` for `services/encode/HostCalibrationStore.js`,
   under its own AC; the two `readHostFingerprint` tests fail on the missing
   `platform` and `machine`, and the `measure-host.test.js` tests fail on their own
   assertions (order, no restore, no save, no ask). Run:
   `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/host-calibration-store.test.js test/no-torrent/measure-host.test.js`;
   `node:test` lists the todo tests under "failing tests" and exits 0.
2. Checks marked PINNING pass before and after (the keys and arguments of
   `measureHost`, `configurationKeyOf`, no store use without transcode).
3. Deterministic: no timers, no sleeps, no network; the clock and logger are
   injected; files only in a temporary directory removed after the test.
4. Exit: the pass/fail command above.

## Constraints

1. Which measurements run, how each is taken, and their order relative to each
   other do not change; only the fingerprint read moves before the decode
   benchmark, and the kept ones are skipped when a record applies.
2. Nothing about when or how the tunnel connects, the pool or the server
   changes (owner, 2026-12-19: the order is expected). No requirement and no
   check in this change mentions how long a start takes (owner: «то что прокси
   стартует какое то время - это ок»).
3. The store owns `host-calibration.json`; `measureHost` and every other
   component ask it and keep no copy of a record (meta `AGENTS.md`, "Each fact
   has exactly one owner"; `docs/component-architecture.md`, "How components
   talk", rules 1, 3, 6). `server.js` builds it from the resolved `stateDir`
   (`state-dir-resolved-once.test.js` keeps `bin/cli.js` the only reader of
   the option) and the package version it already reads (`server.js:91`).
4. No number is chosen in code except `RECORDS_KEPT`, a named constant marked as
   chosen whose value is 20, the window of `READINGS_KEPT` (`design.md` section 13),
   and `LOGGED_VALUE_MAX`, a named constant marked as chosen (the owner set no
   limit) whose value the implementer sets, at least the logged form of the
   longest value the fixture host reads (`design.md` section 10, item 5). No maximum
   age, no tolerance on a part, no threshold on a difference between records.
5. Write with `writeJsonAtomic`; no lock, no lock file, no wait on another
   process.
6. A part that cannot be read is `unknown`; reading the fingerprint never
   refuses a start (`fingerprint.js` header).
7. `configurationKeyOf` output is byte-identical for today's inputs.
8. Nothing leaves the machine; no new dependency; no route and no CLI command
   to read the file.
9. Zero-touch: no option, no setting to turn the keeping on or off beyond the
   existing `--state-dir`.
10. English in code, comments, specs and logs.

## Out of scope

1. When or how the tunnel connects, what the server or the pool does with a
   proxy that is still measuring.
2. Making any measurement faster or changing what it measures.
3. Keeping the contention, copy speed, audio, start and stop and tone-mapping
   results (`design.md` section 3: raw readings that move between starts).
4. A stored difference between records, a route or a command to read records,
   an alert on a change between builds.
5. A maximum age of a record, a refresh of a record in the background, and
   keeping a refusal of a mode.
6. A commit identifier inside the package (the release workflow).
7. Changing `ha-addon`, `infra` or the server.

## Tasks

1. [x] Planner: this change (proposal, design, spec, tasks).
2. [x] `RECORDS_KEPT` is 20 (`design.md` section 13).
3. [ ] Test writer (skill `writing-tests`): `test/no-torrent/host-calibration-store.test.js`
   with the spec scenarios; the changed order in `measure-host.test.js`
   ("the measures run in the order the startup ran them" moves
   `readHostFingerprint` before `benchmarkDecodeCost`); new tests marked
   `{ todo: '<AC id>' }`, each shown to fail for its AC's reason; mutation
   tests on the new and changed tests only. Commit
   `test(calibration): keep calibration records between starts, AC-1 to AC-9 AC-L #ttv-524`
   (the subject starts with a lower-case word, as the commit-message rule of the
   rulesets of the repository and `scripts/commit-msg.sh` (App commits) require).
4. [ ] Implementer, worktree from the test commit, one commit
   `feat(calibration): keep calibration records between starts #ttv-524`:
   1. `fingerprint.js`: `machine`, `platform`, the per-part view of a section's
      key; `configurationKeyOf` built from it.
   2. `HostCalibrationStore.js` (`design.md` sections 5, 6, 8, 9, 10, 11);
      `RECORDS_KEPT`.
   3. `measure-host.js` (`design.md` section 6); one function builds the decode
      model from `families` for the benchmark and for a restore.
   4. `server.js`: build the store; pass it to `measureHost`.
   5. `docs/encode-architecture.md`, the header of `measure-host.js`, changeset.
   The pass/fail command exits 0; removes each `todo` it makes pass.
5. [ ] Reviewer: one reviewer, every lens; `design.md` sections 3, 4 and 11
   against the diff; no new dependency expected (A03).
6. [ ] Merge, release (rule 10), then AC-F on the host, result on the issue.
