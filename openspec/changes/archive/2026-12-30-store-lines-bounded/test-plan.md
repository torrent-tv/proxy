# Test plan: The lines about a store hold a bounded source (proxy)

Issue torrent-tv/meta#574, AC 5.1. New tests are marked `todo: "AC 5.1"`.

Scope: the two lines of `contract/replica.js`. Risk: low, the exact text of each line.

`test/no-torrent/contract-replica.test.js`, run with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test`: one test for each line, over the library in memory, with a `source` of 209, 210 and 250 000
characters, the last with a space and a line break.

Each test fails before the code exists: the line holds the whole `source`. Not covered: the `source` that `onRefused` gets, which no line writes.
