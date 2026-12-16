## ADDED Requirements

### Requirement: A session that serves audio separately opens its soundtrack output when it opens
When a viewer opens a session whose soundtrack is served as a separate output
(`Renditions.servesAudioSeparately`), the proxy SHALL open the soundtrack output that viewer is
given (`Renditions.soundtrackOf`: track and whether it is re-encoded) and place the viewer on it at
the session's start position, before and without any request of the player for an audio file. It
SHALL do so for every viewer the opening admitted on the picture, whether or not that viewer already
had a stated position (the page states one with `/api/playback-plan` before it opens the session). The
session's answer SHALL NOT wait for that output to be created. A session that does not serve audio
separately opens no soundtrack output.

#### Scenario: Re-encoded soundtrack at the start
- **WHEN** a viewer opens a session at 0 s whose browser cannot play track 0 as it is
- **THEN** an `audio-only` output of track 0 re-encoded to AAC exists and the viewer is placed on it at 0 s, with no audio request made

#### Scenario: Opened further into the film
- **WHEN** a viewer opens the same session at 600 s
- **THEN** the viewer is placed on the soundtrack output at the position `Renditions` derives for an audio start from 600 s, the same one the audio-file path uses

#### Scenario: The page selected the file before opening the session
- **WHEN** the viewer's page first posts `/api/playback-plan` with its consumer id and position 0 s
  (which states the viewer's position) and then opens a new session of that file
- **THEN** the soundtrack output of the viewer's track exists and the viewer is placed on it, with
  no audio request made, exactly as for a viewer with no stated position

#### Scenario: The browser plays the soundtrack in the picture's output
- **WHEN** the session carries its audio in its own output
- **THEN** no `audio-only` output is opened

#### Scenario: A second viewer joins
- **WHEN** a second viewer opens the session and is given the same soundtrack
- **THEN** no second soundtrack output is made and the second viewer is placed on the first one

#### Scenario: The player asks for the soundtrack afterwards
- **WHEN** the player then asks for the soundtrack's init and segment 0
- **THEN** they are answered from the output opened with the session

### Requirement: Readiness counts the soundtrack from the session's open
Right after the session opens, readiness for that viewer SHALL find the soundtrack output
(`playbackAudioOutputFor`) and SHALL NOT answer `separate-audio-not-observed` for that reason.

#### Scenario: Readiness before any audio request
- **WHEN** readiness is computed for the viewer after the open and before any audio request
- **THEN** its reason is not `separate-audio-not-observed`

### Requirement: The soundtrack open is logged
The proxy SHALL log one line per opening:
`transcode <session> soundtrack <track> (<copy|aac>) opened with the session for <consumer> at <s>s: <output key>`,
or `transcode <session> soundtrack <track> not opened with the session for <consumer>: <reason>` when
it could not be opened. Every opening of a session for a named viewer that opens no soundtrack output
SHALL log a `not opened with the session` line naming why; where the picture carries its own audio
the line is `transcode <session> soundtrack not opened with the session for <consumer>: the picture carries its own audio`. A failure leaves the audio-file path to open it as before.

#### Scenario: The picture carries its own audio
- **WHEN** a viewer opens a session whose picture output carries its audio
- **THEN** one line `transcode <session> soundtrack not opened with the session for <consumer>: the picture carries its own audio` is logged and no soundtrack output is opened

#### Scenario: Opening fails
- **WHEN** creating the soundtrack output throws
- **THEN** the session's answer is unchanged, the `not opened` line names the error, and a later audio-file request opens the output

### Requirement: A run that could not be made says why
`encode: no encoder could be made for #<a>..#<b> of <key>` SHALL end with `: <reason>`, one of
`its input is being prepared`, `its input failed here <n> time(s)`, `no session serves it`.
An output with an input that `EncodeInputs` holds as terminal (it will never be ready, `EncodeInputs.failureOf`)
SHALL NOT be named `its input is being prepared`: the reason names its failure
(`its input failed: <failure reason>`).

#### Scenario: Input not ready
- **WHEN** a start is planned and the input of its first number is still being prepared
- **THEN** the line ends with `: its input is being prepared`

#### Scenario: Input terminal
- **WHEN** a start is planned and an input of its output is terminal with a failure reason
- **THEN** the line ends with `: its input failed: <that reason>` and never with `its input is being prepared`

### Requirement: A held file request says what it waits for
A request for a session file that is not answered at once SHALL log
`[hold] <file> of <session> for <consumer> waits: <reason>` when its wait begins and each time the
reason changes, where the reason names the state that keeps it (for example the segment is not made
yet, the output's encoder is not running, a variant is being opened).

#### Scenario: Segment not made yet
- **WHEN** a request asks for a segment that has no file and no run covers it
- **THEN** one `waits:` line names that state, and no further line is logged until the state changes

#### Scenario: A consumer id with a line break
- **WHEN** the consumer id of a held request or of a soundtrack open contains a line break or another
  control character
- **THEN** the `[hold] ... waits:`, `opened with the session` and `not opened` lines write it escaped for a log line (control
  characters as JSON escapes), so the log keeps one line per event

### Requirement: The output's header is kept when its first piece is published
When a piece of an output whose pieces carry their own header (`extractInit`) is published and no
header is kept for that output, the proxy SHALL derive the header from that piece alone and keep it
(`SegmentStore.keepInit`) when it carries the output's declared tracks, before any request for the
output's files, and log `segment store: header of <key> kept from #<n> (<tracks> track(s))` once per
output. Serving `init.mp4` or a segment SHALL NOT read more pieces than those up to the first one
whose header carries the declared tracks, SHALL read them one at a time without keeping earlier ones,
and concurrent requests of one output SHALL share one derivation.

#### Scenario: Header kept before any request
- **WHEN** a run publishes piece #0 of a copied picture and nobody has asked for its files
- **THEN** the output's header is kept and the `header of <key> kept from #0` line is logged

#### Scenario: An output published far ahead with no kept header
- **WHEN** an output has 470 proven pieces, no kept header, and piece #0 carries the declared tracks
- **THEN** a request for `init.mp4` reads one piece

#### Scenario: Two requests at once
- **WHEN** `init.mp4` and `segment-00000.mp4` of that output are asked for at the same moment
- **THEN** the pieces needed for the header are read once in all

#### Scenario: The declared tracks are unknown
- **WHEN** an output's declared track set is empty (no cached probe of its file)
- **THEN** no header is kept for it at publish; a request derives the header by reading the proven
  pieces one at a time, keeping only the header with the most tracks so far (no map of pieces), and
  that header is not kept, so a later request with a known declared set derives it again

#### Scenario: A segment served while the declared tracks are unknown
- **WHEN** a segment of an output with an empty declared track set and no kept header is requested
- **THEN** it is prepared against the header derived for that request (rebased and stamped with its
  start time exactly as with a kept header), and the track check reads the same header

#### Scenario: A derivation fails
- **WHEN** the shared derivation of an output's header rejects
- **THEN** the next request starts a new derivation instead of receiving the old rejection
