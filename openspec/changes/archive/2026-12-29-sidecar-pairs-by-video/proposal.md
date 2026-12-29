# Proposal: the files beside a video are found when that video is asked about

Issue: torrent-tv/meta#588, the criterion on the memory a torrent can make the proxy take.

## Why

The proxy keeps, for every video of a torrent, a description of every file that belongs to it. A file that
belongs to several videos is described once for each. What is kept therefore grows with videos times files, not
with the torrent. The answer of the files route repeats the same pairs as numbers. Every reader but that route
asks about one video, and the page uses nothing of the route's pairs that the file list does not already say.

## What changes

- The files beside a video are found when that video is asked about, by the same rules. Only the answers of the videos
  that viewers have chosen, and the last one, are kept.
- `GET /api/sources/:sourceKey/files` names the videos with their episode, without `audio`, `subtitles` and
  `images`. What each file is stays in `files`. The plan of playback carries the files beside its video, as before.
- `TorrentContents` no longer keeps the files that belong to no video, nor which video a file belongs to first:
  nothing in the proxy reads them.

## Not changed

Which files belong to a video, their order, and what is said about each. No limit is added.
