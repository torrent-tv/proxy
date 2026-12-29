# Proposal: the memory of a torrent is foreseen from all it states

Issue: torrent-tv/meta#588, criterion 8, follow-up of `body-by-free-memory`.

## Why

Before a `.torrent` is parsed, the proxy foresees the memory of its lists from the number of files.
The parser builds an object for every value of the text, whatever it belongs to, so the number of
files does not say what the parse needs.

## What changes

- Every value of the text is counted, in the same one pass that builds nothing.
- The need is read from points measured for values, among them the two real torrents with the most.
- The parse is also held to the room left in the JavaScript heap of the process.

Of the 574 real torrents none needs more than by the rule of today, and 3 are judged in the place of 26.
