# read-media-formats Specification

## Purpose

Which formats a file of a torrent is read as, who names the format to ffprobe and FFmpeg, and what is answered and logged for a file of any other format.

## Requirements

### Requirement: ffprobe reads only listed picture and sound formats

`probePackets` SHALL give ffprobe, before `-i` and for both statements, the option
`-format_whitelist` with the list exported by `services/media/ffprobe-formats.js`.
The list MUST hold no format whose reader opens another file or address. The
format SHALL be decided by the file's bytes; its name, extension, resolution and
tags MUST NOT lead to a refusal.

#### Scenario: A list of addresses

- **WHEN** a file whose bytes are a DASH, HLS or concat list that names a second
  address is probed over HTTP
- **THEN** the probe fails and no address but the file's own is asked for

#### Scenario: A wrong extension

- **WHEN** an FLV or MOV file is named `film.avi` or `film.txt`
- **THEN** its tracks and packets are those read under its right name

#### Scenario: An unusual start

- **WHEN** a MOV file begins with a `wide` or `free` box
- **THEN** it is read through ffprobe as before

### Requirement: FFmpeg is told the container of an original input

The `source-ranges` answer of a container SHALL state `demuxer`, FFmpeg's name of
that container. `buildOriginalCommand` SHALL put `-f <demuxer>` before the `-i` of
each input it opens, and MUST throw when an input states none.

#### Scenario: A picture and a soundtrack in two files

- **WHEN** a run reads its picture from an AVI and its sound from a Matroska file
- **THEN** `-f avi` stands before the first `-i` and `-f matroska` before the second,
  and the output's options stand after both

#### Scenario: No name

- **WHEN** an input states no `demuxer`
- **THEN** `buildOriginalCommand` throws and no run is started

### Requirement: A file of another format is one that cannot be read

When ffprobe refuses a file for its format, the read SHALL end as `terminal` with
reason `media-read-failed` and the message `the file's bytes are of format
"<name>", which is none of the picture and sound formats this proxy reads`.
`<name>` SHALL be FFmpeg's name of the format when it matches `[a-z0-9_,]+`; otherwise
`of another format` SHALL stand in place of `of format "<name>"`. Any other ffprobe
error SHALL keep its message.

#### Scenario: The log and the plan

- **WHEN** a playback plan is asked for a file whose bytes are a subtitle text
- **THEN** the log has the line `media request=<id> terminal=media-read-failed: …`
  with the format `srt`, and the plan fails with that code and `canRetry` false

#### Scenario: A damaged media file

- **WHEN** ffprobe fails on a file of a listed format
- **THEN** the message is `ffprobe refused the input (<code>): …` as before
