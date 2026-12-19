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
| AC-4 | An empty, cut, non-object, wrongly shaped file, and a record that fails its checks, are never used; the start measures, the warn line names what is invalid, the file is valid afterwards; a bad newest record does not hide a good older one. | Spec scenarios "Corrupt and cut files", "One bad record among good ones", "Records that fail their checks". |
| AC-5 | A null or partial decode model, an incomplete, refused or empty calibration, an aborted run and a failed write keep nothing new and leave the previous file byte for byte; the start continues with the result as today. | Spec scenarios "Incomplete results", "Device with no passing mode", "Aborted run", "The write fails between the two steps". |
| AC-6 | A section keeps at most `RECORDS_KEPT` records, the oldest dropped first. | Spec scenario "The oldest is dropped", written against the exported constant. |
| AC-7 | Two stores on one directory leave a file that parses, with every record passing its checks. | Spec scenarios "Two stores, one directory", "Interleaved saves of one section". |
| AC-8 | An empty state directory writes and reads nothing and says why. | Spec scenario "Nothing is written anywhere". |
| AC-9 | The measurements that are not kept run with the same arguments; the returned keys are unchanged; `bin/cli.js` and the tunnel connection are untouched. | Spec scenario "Order and keys" in `measure-host.test.js`; `git diff origin/main --stat` lists no change in `bin/cli.js`, `services/transport/` or `routes/`. |
| AC-L | The log lines of `design.md` section 10: restored, measured with each reason, kept or not kept, compared with the earlier record or no earlier record. | Spec scenarios "Restored", "Measured, with each reason", "Comparison with the earlier record", "Nothing to compare with" with a recording logger. |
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
   chosen whose value is 20, the window of `READINGS_KEPT` (`design.md` section 13). No maximum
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
   `test(calibration): AC-1 to AC-9 AC-L keep calibration records between starts #ttv-524`.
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
