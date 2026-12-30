# Proposal: the ranges all tracks of a piece hold are found in one pass

Issue: torrent-tv/meta#588.

## Why

A multiplexed piece is playable only where every track holds media, so `servedPresentationRanges`
(`services/encode/segment-formats/mp4-boxes.js`) intersects the ranges of its tracks. It set every range held so far against
every range of the next track, so its work followed the product of the two counts.

## What changes

The two lists are walked once, side by side, in order. The work follows the number of ranges.

The answer stays the same: the same ranges in the same order, on the same common timescale, with the same frames.
