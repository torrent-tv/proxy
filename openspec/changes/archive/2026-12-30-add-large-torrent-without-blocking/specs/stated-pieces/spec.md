# stated-pieces

## ADDED Requirements

### Requirement: Adding a torrent checks only the pieces that are held

When a torrent is added, the proxy SHALL read and hash the pieces its store holds, in
memory, on disk or in files held whole, and no others. A held piece SHALL be trusted only
after its hash agreed. The work for the pieces that are not held SHALL NOT grow with the
product of pieces and files, and SHALL NOT take a buffer for any of them. A source whose
every file is held whole is added with `skipVerify` and is not checked.

#### Scenario: Nothing is held
- **WHEN** a torrent is added of which the store holds no piece
- **THEN** no piece is read, and the torrent becomes ready with no piece verified

#### Scenario: Some pieces are held
- **WHEN** a torrent is added of which some pieces are on disk
- **THEN** each of them is read and hashed, those whose hash agrees are verified, and
  every other piece is downloaded when it is wanted

#### Scenario: Wrong bytes are held
- **WHEN** a held piece has bytes whose hash disagrees
- **THEN** it is not verified

#### Scenario: Sixteen times the pieces and the files
- **WHEN** pieces are looked for in files held whole, for a torrent with pieces and files both
  16 times as many
- **THEN** the entries of the file list that are read grow less than 64 times

### Requirement: The log says what an add checked

When a torrent is ready, its `added:` log line SHALL state its pieces, how many were held,
how many of those were good, the milliseconds of the check and the milliseconds of the add.

#### Scenario: Nothing was held
- **WHEN** a torrent of which nothing is held is ready
- **THEN** its line says `held=0 good=0` and both times

#### Scenario: The check was skipped
- **WHEN** a torrent whose every file is held whole is ready
- **THEN** its line says `held=n/a good=n/a checkMs=n/a`
