# Tasks: a film's length is countable, and its pieces have names

Issue torrent-tv/meta#588, rows 1 and 2. The tests of each task are named in its
section of `design.md`.

- [x] 1. Start and length checked at the statement `media-info`; message and log
      line with the stated and the real numbers (section 1).
- [x] 2. MP4 all ones and a Matroska length that is not finite read as unknown;
      an MP4 with whole tables takes its length from the packet index (section 2).
- [x] 3. `maxSegments` stated by the segment formats, the grid held to it, the
      log line of a longer step (section 3).
- [x] 4. A patch changeset, this change archived.
- [ ] 5. Release to npm and the add-on; the proxy runs healthy on Home Assistant.
