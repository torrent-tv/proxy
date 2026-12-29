# Proposal: a step that a viewer has left is not on their screen

Issue: torrent-tv/meta#574, acceptance criterion 3.5 (found in the review of its proxy part; the fault is on `main`).

## Why

The proxy keeps for each viewer which step of the picture is on their screen (`Viewer.activeVariantId`). `Viewers.leaves`
takes the viewer off an output and keeps that note. A viewer who watched one film on a step and opens another in the same
page therefore has the first film's step as the output on screen: progress and reports of the second film are read against
an output of the first, until the page states a step of the second.

## What changes

`Viewers.leaves` clears the note when it names the output that is left, as `Viewers.outputGone` does.
