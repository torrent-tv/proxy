# Tasks: an MP4's samples are read by runs

Issue torrent-tv/meta#588, rows 5 to 9. Tests, inputs and what each asserts:
`design.md`, "Tests". None starts a torrent.

- [x] 1. The one reader of the sample table, with its checks and runs (section 1).
- [x] 2. `SampleRuns`, and `PacketIndex` by runs, with the interval check, the
      packets built when asked, the work left of a cue read by runs and the keyframe
      times in slices (section 2).
- [x] 3. Fragments as runs, the count checked before the loop (section 3).
- [x] 4. Keyframe times from the tables run against run (section 4).
- [x] 5. Text subtitles by held ranges, a cue for each sample; a track whose samples
      are more than twice the bytes they cover refused by itself, with its log line
      (section 5).
- [x] 6. The comparison of generated valid files with a sample-by-sample oracle.
- [x] 7. `docs/container-architecture.md`, a patch changeset, this change archived.
- [x] 8. The bytes of a track's samples against the file, for samples of their own size and
      over all fragments (sections 1 and 3, "Samples that share bytes").
- [ ] 9. Release to npm and the add-on; the proxy runs healthy on Home Assistant.
