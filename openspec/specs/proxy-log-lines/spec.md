# proxy-log-lines Specification

## Purpose
TBD - created by archiving change log-text-escaped. Update Purpose after archive.

## Requirements

### Requirement: Control characters in a message are written as visible escapes

The logger SHALL write every control character (`\p{Cc}`), line separator (`\p{Zl}`), paragraph separator (`\p{Zp}`)
and bidirectional control (`\p{Bidi_Control}`) of a message, except tab and line feed, as `\xHH` (at most U+00FF,
upper-case hexadecimal, two digits) or `\u{H}` (above U+00FF). This SHALL apply on the main thread and, again, to a line
that arrives from the torrent thread. Applying the rule to its own output SHALL change nothing.

#### Scenario: A file name carries an escape sequence and a carriage return (AC-22)
- **GIVEN** a message with `\x1b[2J`, `\r`, DEL, U+0085, U+2028, U+202E and a tab
- **WHEN** it is logged at each level
- **THEN** the console line and the file line contain `\x1B[2J`, `\x0D`, `\x7F`, `\x85`, `\u{2028}`, `\u{202E}` and
  the tab as it is, and none of the raw characters

#### Scenario: The same rule on a forwarded line (AC-24)
- **GIVEN** a line forwarded from the torrent thread whose text holds `\x1b`
- **WHEN** `writeAlreadyDecided` writes it
- **THEN** the text is written escaped, once, and the repeat table's key is the escaped text

### Requirement: Only the first line of a message can start a record

A line feed in a message SHALL be kept, and every physical line after the first SHALL start with the marker `| `,
at the start of the physical line, with no prefix or time before it. No physical line other than the first of a message SHALL begin with the logger's
prefix, whatever the message holds.

#### Scenario: A name tries to start a second record (AC-23)
- **GIVEN** a message `torrent "a\n[proxy-client] [12:00:00.000] forged"`
- **WHEN** it is logged to the console and to the file
- **THEN** exactly one physical line begins with `[proxy-client] [` and the forged text sits on a line that begins
  with the marker, in the console line and in the file line

#### Scenario: A multi-line message keeps its lines (AC-23)
- **GIVEN** a message of three lines (an ffmpeg stderr tail)
- **WHEN** it is logged
- **THEN** three physical lines are written, in order, the second and third with the marker, their text unchanged

### Requirement: The lines the encoder and audio-calibration code write carry the rule

A torrent file name used in the `encode-run complete` line of `EncodeRuns` and in the `audio calibration: ... measured on the opened file`
line of `AudioReadings` SHALL reach the log escaped.

#### Scenario: The two named lines with a hostile name (AC-25)
- **GIVEN** a file named `a\n[proxy-client] [00:00:00.000] forged\x1b[2J`, the real logger and a captured console
- **WHEN** the encode run completes and the audio calibration of an output of that file succeeds
- **THEN** each of the two lines appears once, the name's ESC is written `\x1B`, its line feed starts a line with
  the marker, exactly one physical line of each begins with `[proxy-client] [`, and no ESC of the name is in the output (the colour codes of the console aside)

### Requirement: A line about a viewer's connection holds a bounded id

The lines `[dc] Session <tag>: viewer <id> is on this connection`, `... stays — still on <tags> (<why>)` and `... left — <why>` SHALL hold at most the first 64 characters of the id,
the length at which `message-contract` cuts the text of a sender, cut first and then escaped so that the line stays one line. Whoever is told that the viewer is there or gone SHALL be given the whole id.

#### Scenario: The longest id (found by #574)
- **WHEN** a page's id is as long as a message allows
- **THEN** each of the three lines holds its first 64 characters

#### Scenario: An id with a line break (found by #574)
- **WHEN** a page's id is `a`, a line feed and 64 letters
- **THEN** each line holds `a\u000a` and 62 of the letters, and is one line
