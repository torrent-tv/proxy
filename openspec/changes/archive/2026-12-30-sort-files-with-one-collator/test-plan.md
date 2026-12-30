# Test plan: the file list is sorted with one collator (AC18 of torrent-tv/meta#588)

## Scope and risk

In scope: `services/torrent/Contents.js`, covered by `test/no-torrent/torrent-contents.test.js`.
Out of scope: the other callers of `localeCompare` in the proxy, which do not sort a torrent's files.
Risk: low, the order of a list. Nothing starts a torrent.

## Level and command

Unit.

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/torrent-contents.test.js

## Cases

1. `files()` of 2000 files calls no `localeCompare` and constructs no `Intl.Collator`.
2. Making the list of pictures of 2000 videos does neither.
3. Guard: generated names (digit runs, case, accents, folders, names equal by base) come from
   `files()` and as pictures in the order of `localeCompare` with `numeric` and base sensitivity.

No wall-clock limit is tested: the time is checked on Home Assistant.

## Expected failures before the code

Cases 1 and 2: `localeCompare` is called at each comparison. Case 3 passes.

## Exit

`npm test`, as CI runs it.
