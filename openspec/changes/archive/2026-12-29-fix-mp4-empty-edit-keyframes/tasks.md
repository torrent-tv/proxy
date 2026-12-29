## Tasks

- [x] Reproduce the first copy refusal with synthetic MP4 bytes (AC-1).
- [x] Align classic sync times with packet times and confirm exact copy admission (AC-1).

After release, the coordinator verifies the selection on Home Assistant under torrent-tv/meta#602 (AC-2).

## Test plan

### Scope and risk

High risk for playback startup. Exercise `services/media/container/Mp4Container.js`
through `test/no-torrent/mp4-packet-index.test.js`. Use the real cut grid, Timeline and
PacketIndex as consumers. Their rules stay unchanged. Fragmented files already obtain
keyframes from the packet index. No torrent, encoder or network code changes.

### Types and levels

AC-1, integration with an in-memory range reader:

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern="leading empty edit" test/no-torrent/mp4-packet-index.test.js

Related unit cases for missing movie clock, absent edits and cancelled offsets:

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern="edit" test/no-torrent/mp4-composition-times.test.js

AC-2, after release, select file index 0 of c8140cb1 through the Home Assistant proxy.
Correlate the browser's playing event and advancing media time with the same session's
proxy log. Require successful first-segment delivery and no playback error.

### Cases

Use both time scales and both sync times in the scenario. Pass the first interval
from the real grid to copy admission. Reject the old interior cut at 4.004 seconds.
A second scenario has two unequal leading empty edits and a media start that does not
cancel their duration. Its two sync samples have sub-millisecond presentation times;
check the exact numeric times against the fixture, independently of the packet table,
then check that both readers agree exactly. Use a version 1 movie header, whose
timescale field has a different offset.
Existing tests cover missing table bytes and inconsistent sample timing. No asynchronous
dependency beyond the byte reader participates in the mapping.

### Rules and exit

Before the fix, the first interval ends at 4.004 seconds and admission reports
`video-copy-cut-is-not-a-keyframe`. After the fix the interval ends at 4.037 seconds.
Before the fix, the second scenario omits 0.033 seconds from the sync times.
After the fix the two readers give exactly 0.5541555555555556 and 0.5875222222222223.
Use exact comparisons without sleeps or network access. Run `npm test` in CI.
