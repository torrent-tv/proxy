# Design: a transport stream with bytes in front of its first packet plays

The rule, the reads and the log line are stated in `specs/read-media-formats/spec.md`.

## Where the numbers come from

| Number | Source |
|---|---|
| 0x47, the packet sizes, the header fields, the continuity counter | ISO/IEC 13818-1 §2.4.3; 192 and 204 are sizes the proxy read before this change and FFmpeg probes |
| ten packets | `CHECK_COUNT` of `mpegts_probe`, FFmpeg n8.1.2 `libavformat/mpegts.c`; ETSI TR 101 290 §5.2.1 holds five sync bytes enough to acquire synchronisation |
| `s` below 65,536 | `MAX_RESYNC_SIZE` of the same file: how far FFmpeg looks for the next packet |
| 67,377 bytes | 65,535 + 9 × 204, the tenth packet of the last start, and six header bytes of it |
| 2,040 bytes | 10 × 204 |

## What chance and other formats give

- Random bytes: 65,536 positions × 3 sizes × 256^-10 = 1.6 · 10^-19 for the sync bytes alone.
- Content is not random. A signal whose period divides 188 bytes puts 0x47 at every such distance
  of the whole file, so no number of sync bytes rules it out. Rule 4 does: content that repeats
  every four packets or less states, for a PID, a counter that does not count, unless those packets
  are null ones, carry no payload or set `discontinuity_indicator`. A file of 0x47 alone states
  `adaptation_field_control` `00`.
- Accepted limit: content that repeats only every five packets or more, with a valid header at each,
  is taken for a transport stream.
- Trial on 2026-12-30 of this rule: 91 files (the test fixtures, `assets/`, and files written by the
  installed ffmpeg in the formats it writes of `ffprobe-formats.js` and the native ones, plus raw
  video and sound): none taken. FFmpeg's own transport streams of 188 and 192 bytes, with 0 to
  65,000 bytes in front and cut inside their first packet: the exact start in 92 of 92.
- FFmpeg's `analyze` asks only the sync byte and `adaptation_field_control` or the null PID; that
  is not enough here, where the answer must not take a file from ffprobe.

## Reading and what it costs a viewer

- A stream at byte 0: the first 2,040 bytes, in the piece the first 16 bytes are in, unless a piece
  boundary lies among them.
- A stream behind other bytes: up to the ten packets of its start.
- A file of another format that has no reader of its own: its first 67,377 bytes, once, before ffprobe. A
  viewer whose file is still downloading waits for the pieces that hold them: with pieces of 16 KiB
  five or six, with pieces of 256 KiB one or two. They are the start of the file.

The search is `findTransportStreamStart` of `services/media/container/mpeg-ts-start.js`.
`ContainerFactory` asks it after the readers that decide by the first bytes, over the strict reader,
so missing bytes throw `BytesUnavailable` and nothing is kept for the file. It is given the 16 bytes
the factory has read and goes on from them, so a file no longer than they are is not read again.
`MpegTsContainer.detect` is removed. At one sync
position the sizes are asked in the order 188, 192, 204.

## The container

The start and the packet size are found once and given to `MpegTsContainer`. It reads tables,
media facts and packets from that byte on (`#packetLayout`, `#offset`, `#mediaOffset`, and
`state.offset` of `mpeg-ts-packets.js`). A container built without them asks the same search. The
stream still ends at the file's last byte.

## Where the original file goes

- FFmpeg is not given the file of a transport stream: the container states no original source
  ranges, so the encoder reads Matroska that the proxy writes from the stream's packets.
- The page and the server (`torrent-tv/server`, `origin/main`) hold no check of the sync byte
  (`git grep 0x47` over `public`, `services`, `routes`); they know `.ts` and `.m2ts` as names. The
  page hands a whole file to the browser only for a torrent with a web seed
  (`public/components/loading/loading.js`, `hasWebseed`), a path outside this change.

## Test plan

Scope: `mpeg-ts-start.js`, `ContainerFactory`, `MpegTsContainer`, `mpeg-ts-packets.js`, the
container line of `ContainerOrchestrator`. Risk: a film of another format taken for a transport stream, a start
missed or taken too early, a wait for bytes that are not needed, addresses moved wrongly. Levels:
the public readers over streams built byte by byte
(`test/no-torrent/helpers/mpeg-ts-film.js`); FFmpeg's own output in a `-local` file.

`test/no-torrent/mpeg-ts-start.test.js`:

| Case | Expected |
|---|---|
| 188, 192, 204 bytes a packet; 1, 100, 187, 188 and 1,000 bytes in front; a false claim at byte 0 | as the stream alone |
| MPEG-2 video behind 100 bytes | as the stream alone |
| the encoder's input of a piece | the bytes of the stream alone |
| a stream cut inside its first packet | read from the second |
| 0x47 twice at 188 bytes and then not; nine packets and then none | the later, real start |
| a start at a portion's end, at its begin, after two portions | found; no read longer than a portion |
| sync byte at 65,535; at 65,536 | found; ffprobe |
| a file without a start | reads follow one another, none past byte 67,377 |
| bytes not there; bytes past the start's portion not there | `BytesUnavailable`; taken |
| a stream at byte 0 with 2,040 bytes held | taken |
| repeating sound, a repeat of four packets, transport errors, control `00`, control `10` of another length, nine packets | ffprobe |
| 0x47 at byte 0 and no stream | ffprobe |
| another native reader's head before a stream | that reader |
| fewer than ten packets behind other bytes | ffprobe |
| the log | the line with the byte; unchanged at byte 0 |
| a packet sent twice, a counter from 15 to 0, packets without payload, null packets, a stated discontinuity, at the start | read from byte 0 |
| a transport error, a counter jump in the first packets | read from the next ten good packets |
| 192 bytes a packet, cut 1 or 4 bytes into the arrival time | read from the second packet |
| 192 bytes a packet: three packets, one packet, filling the file; ten behind other bytes | taken |
| nine packets and ten bytes; nine behind 188 bytes; a tenth packet without its sync byte; a payload or flags that are no discontinuity | ffprobe |
| the flags of the last start's tenth packet | read |
| 1 MiB of 0x47 | ffprobe, or nothing without it; reads end below byte 67,377 |
| one `s` that holds at 188 and at 204 bytes | 188, the first size asked |
| a container built without a start, over no transport stream | `MPEG-TS packets are not found.` |
| a portion of 0 bytes | no bound |
| `isNative` of a stream behind other bytes | true |
| the reads after the container is built; a container built without a start | none before the start; reads no longer than a portion |

`test/no-torrent/mpeg-ts-start-local.test.js`: FFmpeg's streams of 188 and 192 bytes behind 1,000
bytes read as alone; each format FFmpeg writes of those that go to ffprobe still goes there.

`test/no-torrent/media-read-results.test.js`: the stubs of the withdrawn discovery answer the range
asked, since a file of no native format is now read past its first 16 bytes.

Cases that hold before the code are guards and carry no `todo`.
