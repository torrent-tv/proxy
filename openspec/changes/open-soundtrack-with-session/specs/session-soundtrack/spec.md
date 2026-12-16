## ADDED Requirements

### Requirement: A session that serves audio separately opens its soundtrack output when it opens
When a viewer opens a session whose soundtrack is served as a separate output
(`Renditions.servesAudioSeparately`), the proxy SHALL open the soundtrack output that viewer is
given (`Renditions.soundtrackOf`: track and whether it is re-encoded) and place the viewer on it at
the session's start position, before and without any request of the player for an audio file. The
session's answer SHALL NOT wait for that output to be created. A session that does not serve audio
separately opens no soundtrack output.

#### Scenario: Re-encoded soundtrack at the start
- **WHEN** a viewer opens a session at 0 s whose browser cannot play track 0 as it is
- **THEN** an `audio-only` output of track 0 re-encoded to AAC exists and the viewer is placed on it at 0 s, with no audio request made

#### Scenario: Opened further into the film
- **WHEN** a viewer opens the same session at 600 s
- **THEN** the viewer is placed on the soundtrack output at the position `Renditions` derives for an audio start from 600 s, the same one the audio-file path uses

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
it could not be opened. A failure leaves the audio-file path to open it as before.

#### Scenario: Opening fails
- **WHEN** creating the soundtrack output throws
- **THEN** the session's answer is unchanged, the `not opened` line names the error, and a later audio-file request opens the output

### Requirement: A run that could not be made says why
`encode: no encoder could be made for #<a>..#<b> of <key>` SHALL end with `: <reason>`, one of
`its input is being prepared`, `its input failed here <n> time(s)`, `no session serves it`.

#### Scenario: Input not ready
- **WHEN** a start is planned and the input of its first number is still being prepared
- **THEN** the line ends with `: its input is being prepared`

### Requirement: A held file request says what it waits for
A request for a session file that is not answered at once SHALL log
`[hold] <file> of <session> for <consumer> waits: <reason>` when its wait begins and each time the
reason changes, where the reason names the state that keeps it (for example the segment is not made
yet, the output's encoder is not running, a variant is being opened).

#### Scenario: Segment not made yet
- **WHEN** a request asks for a segment that has no file and no run covers it
- **THEN** one `waits:` line names that state, and no further line is logged until the state changes
