## MODIFIED Requirements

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

## ADDED Requirements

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
