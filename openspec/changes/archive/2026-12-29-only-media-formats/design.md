# Design: a file is read as a picture or sound format, or not at all

Issue torrent-tv/meta#588, acceptance criterion 7. Code references are to commit
`89318af7`; FFmpeg references are to n8.1.3. Measured on 2026-12-29.

## Where FFmpeg or ffprobe opens bytes of a torrent

| place | what it opens | who chooses the format today |
|---|---|---|
| `media/probe-packets.js`, statements `streams` and `packets` | `/media` over local HTTP | ffprobe, among all its formats |
| `encode/source-command.js`, picture file and separate soundtrack file | `/encode-input` over local HTTP, directly or through `cache:` | FFmpeg, among all its formats; only Matroska and AVI get here, the two containers with `supportsOriginalSourceRanges` |
| `encode/admitted-command.js:26` | Matroska made by the proxy, `pipe:0` | the command: `-f matroska` |

Nothing else does. A soundtrack in its own file passes the same two places as a
film. Subtitle files are parsed by `SubtitleFileContainer` and covers are read by
the containers, both without FFmpeg. No filter takes a file name. The other
commands (`calibration.js`, `audio-calibration.js`, `hwaccel.js`,
`start-stop-cost.js`, `fingerprint.js`, `input-cache.js`) read the proxy's own
clips or generated pictures.

## The rule

1. **The format is known: it is named.** `readSourceRanges` of `AviContainer` and
   `MatroskaContainer` states `demuxer` (`"avi"`, `"matroska"`) beside
   `streamSearchSeconds`, which is given to FFmpeg the same way. The function
   `openArgs` in `buildOriginalCommand` puts `-f <demuxer>` before each `-i`. An
   input that names none is an error of the program and throws: no run starts
   with the choice left open.
2. **The format is not known: only listed formats.** `probePackets` passes
   `-format_whitelist <list>` before `-i`. ffprobe finds the format by content as
   today and stops before that format's reader starts when it is not listed
   (`libavformat/demux.c`, `avformat_open_input`).

The list has one owner, `services/media/ffprobe-formats.js`, and one user. The
encode layer has no list: it gets one name with its input.

`buildOriginalCommand` finds the output's `-f` with `args.indexOf("-f")`
(`source-command.js:302`) to put `-avoid_negative_ts` before it. With an input `-f`
that finds the input, so it becomes `lastIndexOf`: the output's is the last.

Both options work in every version used. `-format_whitelist` was run with
ffprobe 8.1.3 (the add-on) and 4.4.1 (darwin-arm64), and stands in the source of
5.1. Named inputs were run with FFmpeg 8.1.3 and 6.0.

## The list

`aac, ac3, aiff, asf, au, av1, avi, caf, dhav, dts, dtshd, dv, eac3, flac, flv,
gxf, h264, hevc, ivf, kux, live_flv, lmlm4, loas, lxf, m4v, matroska, mlp, mov,
mp3, mpeg, mpegts, mpegvideo, mxf, nsv, nut, obu, ogg, pva, rm, spdif, truehd,
tta, ty, voc, w64, wav, wtv, wv`

A name is one of ffprobe's own (`-demuxers`); all 48 are in 8.1.3. A name an older
version lacks has no effect there. `mov` is MP4, MOV, M4A and 3GP; `mp3` is also
MP2; `mpegvideo` is raw MPEG-1 and MPEG-2.

A format is listed when one of these holds:

- An extension the proxy offers as a film or a soundtrack names it
  (`VIDEO_FILE_EXTENSIONS`, `AUDIO_SIDECAR_EXTENSIONS` in `torrent/files.js`; the
  page takes the kind of a file from the proxy and has no list of its own): `mov`,
  `matroska`, `avi`, `mpeg` (also Video CD `.dat`), `mpegts`, `asf`, `flv`, `ogg`,
  `mpegvideo`, `mxf`, `rm`, `aac`, `loas`, `ac3`, `eac3`, `dts`, `dtshd`, `flac`,
  `mp3`, `wav`, `w64`, `spdif`, `truehd`, `mlp`.
- A generated file of it plays today (below): `m4v`, `obu`, `aiff`, `au`, `caf`, `voc`.
- It is a recording or film format that carries codecs the proxy passes on
  (`matroskaIdOf`), and no generated file proves more: `av1`, `h264`, `hevc`, `ivf`,
  `nut`, `wtv`, `gxf`, `dv`, `nsv`, `pva`, `ty`, `dhav`, `lmlm4`, `lxf`, `kux`,
  `live_flv`, and the sound formats `tta`, `wv`.

Containers that `ContainerFactory` names itself are listed too: the same format
reaches ffprobe when its first bytes are unusual, as a MOV that begins with `wide`.

Left out:

| formats | reason |
|---|---|
| `concat`, `dash`, `hls`, `imf`, `webm_dash_manifest` | a list of other files or addresses |
| `sdp`, `rtsp`, `rtp`, `sap` | a description of a network stream |
| `image2`, `mlv`, `vobsub`, `dvdvideo` | the media is in several files, found by name |
| devices, `lavfi`, script readers of some builds | not a file of media |
| `*_pipe`, `gif`, `apng`, `mjpeg`, `swf`, `h263`, `yuv4mpegpipe`, `rawvideo` | pictures, or codecs and packets the proxy cannot pass on today (measured for one file each of `gif`, `apng`, `jpeg_pipe`, `swf`, `h263`, `yuv4mpegpipe`) |
| subtitle formats | read by `SubtitleFileContainer`; no picture and no sound |
| `ape`, `tak`, `mpc`, `shn`, `dsf`, `amr`, `ac4` and other codecs without a Matroska id here | cannot be passed on today; refused earlier now |
| clips and sounds of games | not films or soundtracks; not measured |

Every use of `io_open` and `avformat_open_input` in `libavformat` was read. Of the
listed formats only `mov` can open something else, a track kept in another file,
and it does so only with `enable_drefs`, off by default in 4.4.1, 6.0 and 8.1.3; the
proxy never sets it. The Matroska reader does not follow linked segments, and AVI
reads its subtitles from its own packets.

## Compared with today

1. 77 generated files, one for each container and usual codec pair, among them
   ones with an unusual start: MOV beginning with `free` or `wide`, FLAC, AAC, AC-3,
   DTS and MP3 after an ID3 tag, a Video CD in CDXA sectors, a program and a
   transport stream after other bytes. Each, whichever reader it has in the proxy,
   was read by the released `FfprobeContainer` with ffprobe 8.1.3 over HTTP, twice, without and with the
   list: `streams`, `packets`, the admitted input and its Matroska bytes. 71 are the
   same to the byte. The other 6 (`gif`, `apng`, `mjpeg`, `swf`, `h263`, `y4m`) do not
   play through this reader today either. All 30 that do are among the 71.
2. A Matroska, a WebM and an AVI read from the middle by FFmpeg, directly and
   through `cache:`, with and without the name: the same packets, 6.0 and 8.1.3.
3. A prototype of this design ran the 34 test files that read original input or
   probe: 418 pass, as without it, once the inputs that tests build by hand name
   their container. Ten test files build such inputs: `open-gop-junction`,
   `open-measurement`, `original-input-avi`, `original-input-local`,
   `original-input-source-start`, `original-input-stretch`, `original-input`,
   `run-is-told-where-its-pieces-end`, `run-starts-inside-its-input`,
   `speed-reading-scope`. Each gets `demuxer` in its input, and no expectation changes.

ffprobe 5.2.0 (npm installs on Linux) was not run here; the tests run it in
`Checks`.

## A refused file

ffprobe exits with an error that names the format it found. `probePackets`
turns that error into one sentence; every other error stays as it is. The answer
goes the way of any file that cannot be read: the probe ends as `terminal`, the
container throws, the playback plan answers 500 with `media-read-failed` and
`canRetry: false`. The log line is:

`media request=<id> terminal=media-read-failed: the file's bytes are of format "<name>", which is none of the picture and sound formats this proxy reads`

`<name>` is FFmpeg's name of the format, taken only when it consists of lower-case
letters, digits, `_` and `,`; otherwise the sentence says `of another format`. No byte
of the file and no address is written. The name tells which entry is missing
if a real film is ever refused.

## Not taken

- A check of the extension: a film with a wrong extension would stop.
- `-protocol_whitelist`: it limits kinds of addresses, and HTTP, which the proxy
  itself uses, would stay allowed. No listed format opens an address, and for an
  HTTP input FFmpeg already allows no local files (`http.c`, `default_whitelist`).
- A list of refused formats: ffprobe has no such option, and a new version's
  formats would be allowed unseen.
- The proxy's own table of first bytes for all formats: a second copy of what
  ffprobe finds, which would have to agree with it.
