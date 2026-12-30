# Tasks: the encoder's input is read packet by packet

Issue torrent-tv/meta#588. Tests: `design.md`, "Tests". None starts a torrent.

- [x] 1. `PacketExcerpt`, and `snapshot()` of the three tables; ranges that adjoin are joined as they are walked; `inputFor`
      gives the view, and `packetBytes`, `eachPacket` and `packetRuns` go (section 1).
- [x] 2. The readers of the view: `SegmentInputs`, `SubtitleOrchestrator`, `PreparationReads`, `admitted-command`, `copy-boundary-proof`, the `packet input` part
      of the ready line (section 1).
- [x] 3. The admission in one pass, with the thread given back; `rangeAt` (section 2).
- [x] 4. The Matroska writer reads each track one packet ahead and passes over repeated packets by their place (section 3).
- [x] 5. PCM converted as it is written; the reservation and the claim are the source bytes; `pcmNormalized` and
      `pcm-normalization` go, in the open change `forecast-shared-resources` too (section 4).
- [x] 6. The comparison of written bytes over real and generated films.
- [x] 7. `docs/container-architecture.md`, `docs/layout.md`, `docs/playback-start-forecast.md`, a patch changeset, this change
      archived.
- [x] 8. PCM converted in parts of at most 64 KiB; the reservation by the bytes of the packets where they share some
      (section 4).
