## ADDED Requirements

### Requirement: No piece is shorter than a step because the film ends

An even cut grid SHALL have a cut at 0 and at each multiple of its step that is at least a step before the film's end, to
within 0.001 s, and no other cut before the end. The last piece SHALL hold the rest of the film. A film shorter than a step
SHALL be one piece.

#### Scenario: The sound ends just after the picture (AC-F3.1)
- **GIVEN** a re-encoded film of 120.029 s whose picture ends at 120 s
- **WHEN** it is cut at 4 s
- **THEN** it has 30 pieces, and the last one is from 116 s to 120.029 s

#### Scenario: A whole number of pieces (AC-F3.2)
- **WHEN** a film of 120 s, of 120.001 s or of 119.9995 s is cut at 4 s
- **THEN** it has 30 pieces, and the last one starts at 116 s

#### Scenario: A film shorter than two pieces (AC-F3.2)
- **WHEN** a film of 0.5 s, of 4 s or of 7.9 s is cut at 4 s
- **THEN** it is one piece from 0 to its end

#### Scenario: Any length (AC-F3.3)
- **WHEN** a film longer than a step is cut on an even grid
- **THEN** the last piece is at least a step long, less 0.001 s, and shorter than two steps, and every other piece is one step
  long

#### Scenario: The playlists of the picture and of the sound (AC-F3.4)
- **GIVEN** a re-encoded film of 120.029 s with a soundtrack
- **WHEN** the playlists of both are asked for
- **THEN** each lists 30 pieces, and the lengths of each add up to 120.029 s

### Requirement: Pieces cut by an earlier rule are not reused

An output cut on the even grid SHALL be named by a key that no output cut by the earlier rule has. A kept output whose key has
the earlier name SHALL be removed when the proxy starts.

#### Scenario: A start after the update (AC-F3.7)
- **GIVEN** kept outputs with `grid=even`, `grid=steps` and `grid=kf` in their keys
- **WHEN** the proxy starts
- **THEN** the first is removed and the log names it, and the other two are adopted
