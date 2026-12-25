# Proposal: match sidecar files once

Issue: torrent-tv/meta#582.

## Why

Matching sidecar files to videos reads every file once per video, reads the
video's name again for every pair and starts over for every media report: on a
torrent of many files that is quadratic work on the thread that answers the
viewer (`design.md`).

## What changes

One index of the video names, names prepared once per video, and no rebuild for
a report that changes no classification. Same items, same lists.

## Out of scope

New limits on what a file may state, thread moves, new dependencies. Regular expressions over names
(torrent-tv/meta#581) and the shape of the `/files` answer.
