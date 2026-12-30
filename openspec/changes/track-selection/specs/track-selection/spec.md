# track-selection — delta spec

## ADDED Requirements

### Requirement: The playback plan lists every track
The playback plan SHALL include `audioTracks` and `subtitleTracks` arrays
parsed from the probe: for each track its type-relative index (what
`-map 0:a:N` / `0:s:N` selects), codec, language tag, `title` metadata,
default disposition, and — for subtitles — a `textBased` flag. Output-side
streams of the probe run MUST NOT leak into the inventory.

#### Scenario: MKV with an embedded subtitle
- **WHEN** the plan is requested for an MKV with one video, one audio and one
  ASS subtitle stream
- **THEN** the plan lists exactly one audio track and one subtitle track with
  `textBased: true`

### Requirement: Audio track selection
`POST /api/transcode-sessions` SHALL accept `audioTrackIndex` (type-relative,
default 0) and the session SHALL map that audio track. The index SHALL be
part of the session identity so different tracks never share a session.

#### Scenario: Second audio track
- **WHEN** a session is created with `audioTrackIndex: 1`
- **THEN** ffmpeg maps `0:a:1` and a later request with `audioTrackIndex: 0`
  gets a different session

### Requirement: Subtitle files as WebVTT
`GET /api/subtitles?sourceKey&fileIndex` SHALL serve a subtitle file of the
torrent converted to WebVTT. The lines of an embedded text track are not served
by this route: they are facts of the track's store.

#### Scenario: A subtitle file
- **WHEN** the client requests a `.srt` file of the torrent
- **THEN** the response is `text/vtt` starting with `WEBVTT` and real cues

#### Scenario: A request that names a track
- **WHEN** the request has a `trackIndex`
- **THEN** the proxy responds 400
