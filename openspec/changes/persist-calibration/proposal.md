# Proposal: Keep the proxy's calibration results between starts

Issue: torrent-tv/meta#524. Design: `design.md` beside this file. Code read at
proxy `origin/main` fcac96b1; logs read: the add-on's proxy log of 2026-12-19
and 2026-12-16 and the Supervisor log of 2026-12-19
(`/Users/silentimp/Work/torrent-tv/logs/session-logs-2026-12-19-ttv521/`).

Owner decisions (verbatim, 2026-12-19, in chat):

1. «калибровка должна сохраняться между запусками»
2. «знаешь, я хочу что бы калибкровка сохранялась между запусками, но при этом
   я бы все равно хотел запускать ее после обновления прокси и хранить так же
   дельту между результатами калибровки»
3. «можно просто хранить результату калибровки с точным идентификатором
   позволяющим понять конкретную версию прокси и таймштамп» (this replaces the
   stored delta of decision 2: the difference is read from the stored records)
4. «то что прокси стартует какое то время - это ок», and the order "measure,
   then connect the tunnel" is the expected behaviour: no start-time goal, and
   nothing about when or how the tunnel connects changes.

## Why

On every start `measureHost` (`services/encode/measure-host.js`) measures the
host again, before anything else, and throws the results away at exit. On the
add-on host (aarch64, 4 cores) the start of 2026-12-19 spent 45.7 s on the
decode cost model and 122.0 s on the libx264 calibration (proxy log, lines
`hwaccel: decode cost measured for ... (in 45.7s)` and
`calibration: libx264 5 of 5 mode(s) usable (122.0s)`), and the add-on was
started four times that day. Both are properties of the host and of the
installed ffmpeg, so the same build on the same host repeats a measurement it
already made. The owner wants the results kept, each with the exact proxy build
and the time that made it, so that a person can compare what one build measured
with what the next one did.

## What changes

1. The decode cost model and each encoder's calibration are written to
   `host-calibration.json` in the state directory as records: the results, the
   exact proxy build (package version), the measurement time, the duration, and
   the host fingerprint they describe.
2. A start reuses a record only when its proxy version equals the running one
   and every fingerprint part of that measurement equals the host's now. Any
   other start measures and appends a record.
3. A start that reuses or measures says which, with the reason, in one log line
   per measurement; a measurement that had an earlier record on this host also
   logs the earlier record's values beside the new ones.
4. A record is written only from a complete result, atomically; a file that
   cannot be read, or a record that does not pass its checks, is measured over,
   never used.
5. The record count per measurement is bounded by one named constant (design
   section 8; its value is an owner question).

Not changed: which measurements run, how any of them is taken, the order in
`measureHost`'s callers (`bin/cli.js:427` awaits `startProxyServer`, which
awaits `measureHost`, `server.js:193-194`), the tunnel, the pool and the
server. The contention, copy speed, audio, start and stop, tonemap and
detection measurements still run on every start (design section 3 says why).

## Capabilities

### New Capabilities

- `host-calibration`: which startup measurements are kept between starts, when
  a kept record applies, and what is logged.

### Modified Capabilities

<!-- none: openspec/specs has no capability for the startup measurements -->

## Impact

- New `services/encode/HostCalibrationStore.js`: the one owner of
  `host-calibration.json`.
- `services/encode/measure-host.js`: reads the fingerprint before the decode
  benchmark, asks the store, measures only what the store did not return, saves
  what it measured.
- `services/encode/fingerprint.js`: two new parts (`machine`, `platform`) and a
  per-part view of a fingerprint; `configurationKeyOf` output is unchanged, so
  `local-observations.json` keys stay valid.
- `server.js`: builds the store from the resolved `stateDir` and the package
  version (`server.js:91`) and hands it to `measureHost`.
- `docs/encode-architecture.md` (section "Per-machine calibration and
  admission"): the sentence on the fingerprint and the file.
- A `patch` changeset. No change in `ha-addon` (`--state-dir /data`,
  `ha-addon/torrent_tv_proxy/run.sh:26`) or in the server.
