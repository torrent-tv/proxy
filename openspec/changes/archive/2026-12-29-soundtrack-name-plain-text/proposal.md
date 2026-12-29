# Proposal: a soundtrack's name is plain text to a player

Issue: torrent-tv/meta#588.

## Why

A soundtrack's name and language come from a film's metadata. HLS reads `{$name}` inside a quoted value as a reference to a
variable of the playlist (RFC 8216bis, section 4.3). The proxy defines no variable, so a player finds a reference without
its definition and refuses the whole master playlist: a film whose soundtrack is named so does not play. RFC 8216, section
4.1, also forbids the control characters U+0080 to U+009F in a playlist, and they are written today.

A player also looks for tags anywhere in the text, not only where a line begins, so a name
that holds the beginning of a tag is read as one.

## What changes

`escapeAttribute` in `services/encode/output/playlists.js` parts `{` and `$`, and `#` and `EXT`, with a space and writes U+0080 to U+009F as spaces.

## Out of scope

The names shown in the page's own list.
