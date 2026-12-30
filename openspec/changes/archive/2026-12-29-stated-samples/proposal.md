# Proposal: an MP4's samples are read by runs

Issue: torrent-tv/meta#588, rows 5 to 9.

## Why

An MP4 states most of its samples in run-length tables: eight bytes give the
time of up to 2^32 samples, twelve bytes the place of a chunk of them. The
readers walk those tables sample by sample, so their work and memory follow the
stated count and not the bytes that state it (`design.md`, "Measurements").

## What changes

One reader of the sample table checks every stated count against the other
tables, the bytes that carry it and the file, and gives the samples as runs.
The packet index, the fragments, the keyframe times and the text subtitles work
by runs and expand single samples only where their bytes are held. Several
text samples may point at one stored text; a text track whose samples together are
more than twice the bytes they cover is refused by itself: it stays in the list and
gives no cues, and the film plays. A picture or sound track whose samples together state
more bytes than the file, in its tables or over all its fragments, is a damaged file.

A valid file gives the same packets, times and keyframes, and the same cues. One
thing is added: a text that several samples point at is shown at each of their
times by the background walk too, which today shows it once.

## Out of scope

Regrouping PCM samples into larger packets. The `sidx` box and compact sample
sizes (`stz2`), which these readers do not read. Matroska, AVI and ASF.
