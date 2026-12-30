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
`of another format` SHALL stand in place of `of format "<name>"`.

When ffprobe ends with an error and prints `Invalid data found when processing input` after its
address, or reads the file to its end and prints errors of it, the read SHALL end the same way with the
message `ffprobe could not read the file.`; what ffprobe printed SHALL be in the log alone. Both are
statements of the file: they SHALL be kept, and a plan SHALL fail with `canRetry` false.

Any other end says nothing of the file: a signal, a start that failed, any other text after the
address (`End of file` too, which is also printed of a closed connection), an error without a line of
the address, and bytes that came only in part, whatever is printed after them. Such a failure SHALL be unexpected: a plan SHALL
fail with `canRetry` true and without its words, and the next one SHALL start one new probe
("An unexpected end of a probe answers until something changes").

#### Scenario: The log and the plan

- **WHEN** a playback plan is asked for a file whose bytes are a subtitle text
- **THEN** the log has the line `media request=<id> terminal=media-read-failed: …`
  with the format `srt`, and the plan fails with `canRetry` false and that message in `detail`

#### Scenario: A damaged media file

- **WHEN** ffprobe prints `<address>: Invalid data found when processing input` of a file of a listed format
- **THEN** the message is `ffprobe could not read the file.`, a second plan starts no probe, and
  the log has what ffprobe printed

#### Scenario: A probe that could not read its input

- **WHEN** ffprobe is ended by a signal, or its address refuses the connection, answers 4xx or 5xx
  or ends before the stated length, or ffprobe refuses its options, or a system's own words follow the address
- **THEN** the plan fails with `Failed to prepare playback plan.` and `canRetry` true, and the next
  plan starts a new probe

### Requirement: An unexpected end of a probe answers until something changes

One unexpected end of a probe SHALL answer every reader of that statement of the file: the readers of one plan,
the pieces of a pass of the download map, of every output, and an encoder's input. A new map alone SHALL NOT start
the probe again.

A new playback plan of the file, known before or not, and the arrival of bytes of that file SHALL each start it once.
Bytes that arrive while the probe runs SHALL start one more after its unexpected end, and none beside it. A waited plan
that is read again and the proxy's own reading of the declarations are no new plan.
When it then reads the file, the pieces that waited SHALL be resolved without a new map of the viewers, and an
encoder's input that met the end SHALL be prepared. Bytes of another file SHALL NOT start it. A statement of the file
SHALL be kept over all of these.

#### Scenario: The scan of the packets is killed

- **WHEN** ffprobe is ended by a signal, or gets its bytes only in part, in the scan of the packets, and two maps ask for
  a hundred pieces
- **THEN** ffprobe is started once for the scan

#### Scenario: The viewer asks again

- **WHEN** the scan ended so and a playback plan of the film is asked for, the plan being known already
- **THEN** ffprobe is started once more, and with a whole scan the pieces are resolved and the encoder gets its input

#### Scenario: Bytes arrive

- **WHEN** the scan ended so and pieces of the film's file arrive
- **THEN** ffprobe is started once more, with the same result

#### Scenario: The declarations could not be read

- **WHEN** ffprobe is ended by a signal while a plan reads the declarations
- **THEN** that plan starts ffprobe once, and the next plan once more

### Requirement: A `.mp3` sound entry is MP3
An MP4 or QuickTime sound entry of type `.mp3` SHALL have the codec `mp3`, whatever
the entry's version.

#### Scenario: A MOV with MP3 sound
- **WHEN** a file's sound entry is `.mp3`, of version 0, 1 or 2
- **THEN** its track is MP3 and its sound is prepared as MP3 of an MP4 file is

### Requirement: A transport stream is looked for where no other reader takes the file

`ContainerFactory` SHALL ask every other native reader first, on the file's first 16 bytes. Only
where none takes the file, it SHALL look for the first packet of a transport stream. The stream SHALL
be read from the first start that holds, in the order of `s`, and at one `s` of the packet size 188,
192, 204. A file with no start that holds goes to ffprobe as before.

#### Scenario: Bytes in front

- **WHEN** a transport stream of 188, 192 or 204 bytes a packet has other bytes before its first
  packet
- **THEN** its tracks, times and packets are those of the stream alone, the addresses moved by the
  number of those bytes, and the encoder's input of a piece is the same bytes

#### Scenario: A 0x47 and no stream

- **WHEN** a file has 0x47 at byte 0 or 4 and no start holds
- **THEN** it goes to ffprobe

### Requirement: Ten packets in a row make a start

A start is a sync position `s` below 65,536 and a packet size of 188, 192 or 204 bytes. A packet of
192 bytes begins four bytes before its sync byte, so `s` is 4 or more for it. A start SHALL hold only
when ten packets in a row, whole in the file, each have the sync byte 0x47, `transport_error_indicator`
0, an `adaptation_field_control` other than `00`, with `10` an `adaptation_field_length` of 183, and a
continuity counter that counts.

#### Scenario: A file of another format

- **WHEN** a file holds 0x47 at a distance of 188, 192 or 204 bytes by its content, but no start
  holds
- **THEN** it is read as before

#### Scenario: A recording that was cut

- **WHEN** the first packets of a stream carry a transport error or a counter jump
- **THEN** the stream is read from the first packet at which ten packets in a row hold

### Requirement: The continuity counter of a start counts

For a PID other than 0x1FFF, a packet with payload SHALL state a `continuity_counter` one above that
of the PID's packet with payload before it among the ten, or the same one once, or any where
`discontinuity_indicator` is set.

#### Scenario: What a stream may hold

- **WHEN** a stream begins with a packet sent twice, a counter that goes from 15 to 0, packets without
  payload, null packets or a stated discontinuity
- **THEN** it is read from byte 0

#### Scenario: A repeating file

- **WHEN** a file repeats every four packets or less, with a payload, no stated discontinuity and
  another packet identifier than that of null packets
- **THEN** no start holds

### Requirement: A file shorter than ten packets is a stream only when whole

Where the file ends before ten packets, only a start at the file's first byte SHALL hold, and only
when its whole packets end at the file's last byte.

#### Scenario: A short stream behind other bytes

- **WHEN** fewer than ten packets have other bytes before them
- **THEN** no start holds

### Requirement: The search reads a bounded part of the file

The search SHALL go on from the 16 bytes already read, in order, so that no byte of the file is read
twice, and SHALL read no byte past the first 67,377. No read SHALL be longer than the portion the
caller states.

#### Scenario: A file without a start

- **WHEN** a file of no native format holds no start
- **THEN** each read begins where the one before ended, and none reaches past the first 67,377 bytes

#### Scenario: No portion stated

- **WHEN** the caller states no portion, or one that is not a positive number
- **THEN** no read is cut to a portion

### Requirement: The search stops at the first start

The search SHALL first read up to byte 2,039, the end of the ten packets of a stream beginning at
byte 0, and read no byte past it where that start holds. No read SHALL begin after the ten packets of
the first start are held. Bytes that are not there yet SHALL be reported as such, never as a file that
is no transport stream.

#### Scenario: A file still downloading

- **WHEN** the bytes the search needs have not arrived
- **THEN** no reader is chosen, the missing range is reported, and the search is made again

### Requirement: The log names where a transport stream begins

Where the first packet is not at byte 0, the line of the chosen container SHALL be
`container: mpegts for "<label>", packets from byte <n>`, `<n>` the byte the first packet begins
at.

#### Scenario: A stream behind 100 bytes

- **WHEN** a stream's first packet begins at byte 100
- **THEN** the log has `container: mpegts for "film.ts", packets from byte 100`
