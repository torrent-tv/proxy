## ADDED Requirements

### Requirement: A packet of copied sound ends where the next one starts

For copied sound the packet index SHALL select the packets that start inside the interval, and a packet that starts before
it only when that packet ends after the interval's start, unless the next packet of the track starts no earlier than that
packet and at or before the interval's start. Re-encoded sound, picture and subtitles SHALL be selected as before.

#### Scenario: A cut just after a rounded start (AC-F1.1)
- **GIVEN** AAC at 48 kHz in Matroska with a `CodecDelay` of 1024 samples, whose packets are stated at 7.978667 s and
  7.999667 s, each 1024 samples long
- **WHEN** copied sound is asked for from 8 s to 12 s
- **THEN** the first packet is the one of 7.999667 s

#### Scenario: A cut inside a packet (AC-F1.2)
- **GIVEN** the same track
- **WHEN** copied sound is asked for from 7.99 s
- **THEN** the first packet is the one of 7.978667 s

#### Scenario: The next record goes back in time (AC-F1.2)
- **GIVEN** a packet that a cut divides, and a next record that starts earlier than that packet
- **WHEN** copied sound is asked for from the cut
- **THEN** the divided packet is selected

#### Scenario: Every cut of a film (AC-F1.3)
- **GIVEN** ten minutes of AAC at 48 kHz and at 44.1 kHz, with and without `CodecDelay`, with starts in whole milliseconds and
  with exact starts
- **WHEN** neighbouring intervals meet at each cut of a grid
- **THEN** at most one packet is in both, and every packet that ends after 0 s is in at least one: the priming packet that
  `CodecDelay` puts before 0 s is in none

#### Scenario: Two runs meet at such a cut (AC-F1.4)
- **GIVEN** the ranges of the piece that ends with the packet of 7.999667 s
- **WHEN** they are judged beside a piece that begins with the first packet selected from 8 s
- **THEN** the two are continuous
- **AND** beside a piece that begins one packet earlier they are refused with `neighbor-discontinuity-soun`
