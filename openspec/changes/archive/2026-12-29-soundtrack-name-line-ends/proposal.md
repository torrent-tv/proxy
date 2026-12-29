# Proposal: line ends in a soundtrack's name

Issue: torrent-tv/meta#588.

## Why

A soundtrack's name and language in a film's metadata go into the master playlist, one line per soundtrack. `escapeAttribute` in
`services/encode/output/playlists.js` turns control characters into spaces, but not U+2028 and U+2029, at which a player's
expression ends a line too. The rest of the line, the soundtrack's address among it, is then lost to the player.

## What changes

These two characters become spaces as well.

## Out of scope

The names shown in the page's own list.
