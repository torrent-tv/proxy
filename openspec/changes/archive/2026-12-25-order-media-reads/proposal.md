# Proposal: order the waiting media reads once

Issue: torrent-tv/meta#582.

## Why

The reads of one file wait in a list that is sorted again for every read that
joins it. The number of reads follows from the duration a film declares, so a
long declared duration is quadratic work on the thread that answers every
viewer (`design.md`).

## What changes

The waiting reads are put in order when one is taken and others joined since,
and a withdrawn read leaves without a search. The same reads in the same order.

## Out of scope

New limits on what a file may state, thread moves, new dependencies.
