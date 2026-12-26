# Playback start forecast

## ADDED Requirements

### Requirement: The proxy keeps every media transfer of a viewer's link

The proxy SHALL keep, for each viewer and from every page report it accepts, the
media transfers on the viewer's link: when the first and the last byte came, on
the page's clock, and the bytes. A finished transfer SHALL be read from the
page's fragment samples, once however many reports repeat it. A media request
the page has open SHALL be kept from the first report that shows bytes of it to the
newest, with the bytes received between the two. When such a request completes,
its fragment's sample SHALL stand in its place; when a report states that it ended in
any other way, what was seen of it SHALL be kept. What was seen of a request that a
report no longer lists, or whose received bytes went down, SHALL go. Init segments, playlists, probes and control
requests SHALL NOT be kept. What was seen of the open requests SHALL go when a report is of
another reporter (`requestDemand.epoch`), which counts its attempts from 1 again. The proxy SHALL keep the 256 finished transfers that
ended last, and SHALL let all go when the page's clock is another one. The page's
clock SHALL NOT be compared with the proxy's.

#### Scenario: Reports repeat, and one is lost
- **GIVEN** a report at 10,000 ms with one sample (first byte 2,000, last byte
  4,000, 100 bytes) and `operations` 1
- **WHEN** the same samples are reported again, and then a report at 13,000 ms has that
  sample and two more (5,000 to 6,000, 200 bytes; 7,000 to 9,000, 300 bytes) with
  `operations` 3
- **THEN** three transfers are kept, each once

#### Scenario: A transfer is still open
- **GIVEN** an open request for a media fragment with 0 bytes in the report at
  20,000 ms, 100 at 21,500 and 700 at 24,500
- **WHEN** the transfers are read
- **THEN** one is open, from 21,500 to 24,500 ms, with 600 bytes

#### Scenario: The open transfer completes
- **GIVEN** the open transfer above
- **WHEN** a report lists the request as completed and has the fragment's sample
- **THEN** the sample's transfer is kept and the open one is gone

#### Scenario: The open transfer is cancelled
- **GIVEN** the open transfer above
- **WHEN** a report lists the request as cancelled
- **THEN** the transfer from 21,500 to 24,500 ms with 600 bytes is kept as finished

#### Scenario: The page's reporter starts again
- **GIVEN** an open request with 100 bytes in the report at 1,000 ms and 400 at 2,500,
  both of one `requestDemand.epoch`
- **WHEN** reports of another epoch on the same page clock have the same request id with
  900 bytes at 62,500 ms and 1,500 at 64,000
- **THEN** one transfer is open, from 62,500 to 64,000 ms, with 600 bytes, and none is kept
  as finished

#### Scenario: No forecast runs between the reports
- **GIVEN** three reports with a new sample each and no progress request between them
- **WHEN** a progress request comes
- **THEN** its forecast reads all three transfers

#### Scenario: The page is loaded again
- **GIVEN** kept transfers of one page clock
- **WHEN** a report of another page clock is accepted
- **THEN** only transfers of the new clock are kept

### Requirement: The link's next bytes take as long as its last ones

The forecast SHALL price the viewer's link by the time the same number of bytes took
last: going back from the newest moment over the time during which at least one kept
transfer was on the link, each transfer's bytes spread evenly over its own time,
until that many bytes are covered. Time shared by several transfers SHALL count
once. Bytes beyond those kept SHALL be priced at the overall rate of the kept ones.
The transfers the link serves one after another SHALL be priced as one run of
bytes: each takes the time of all bytes up to its end less the time of all bytes
before it, and the rest of the film follows the last of them. While the viewer has
no kept media transfer with bytes, the newest link sample SHALL be the price.

#### Scenario: A small fast transfer after a large slow one
- **GIVEN** 14,720,457 bytes from 0 to 13,624 ms and 168,817 bytes from 13,700 to
  13,729 ms
- **WHEN** 11,647,973 bytes are priced
- **THEN** they take 10.653 s (within 0.001)

#### Scenario: The start is not stated on the small one
- **GIVEN** 4 s of media in the page, the next piece made and 40 bytes long, a link
  sample of 320 bits per second, and transfers of 40 bytes from 0 to 8,000 ms
  and 5 bytes from 8,000 to 8,010 ms
- **WHEN** the forecast runs
- **THEN** `ready` is false and `delaySeconds` is 3.01
- **AND WHEN** there is no transfer
- **THEN** `ready` is true

#### Scenario: The open transfer is the slow one
- **GIVEN** the same scene with 40 bytes from 0 to 1,000 ms and an open transfer with
  40 bytes from 1,000 to 9,000 ms
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 4

#### Scenario: Two transfers side by side
- **GIVEN** 4,000,000 bytes from 0 to 4,000 ms and 1,000,000 bytes from 1,000 to
  2,000 ms
- **WHEN** 3,000,000, 5,000,000 and 10,000,000 bytes are priced
- **THEN** they take 2.5 s, 4 s and 8 s

#### Scenario: Cutting the work into pieces does not make it faster
- **GIVEN** 40 bytes from 0 to 2,000 ms and 10 bytes from 2,000 to 2,100 ms, and two
  jobs of 10 bytes each
- **WHEN** the link serves them
- **THEN** they are delivered at 0.1 s and 0.6 s

#### Scenario: The link brings nothing
- **GIVEN** 10 bytes from 0 to 1,000 ms and an open transfer with no new byte from 1,000
  to 2,000 ms
- **WHEN** 1 byte and 10 bytes are priced
- **THEN** they take 1.1 s and 2 s

### Requirement: A wait is not counted for the link once the page is full

The page asks for no media that begins at or beyond the position plus its forward
limit (`requestDemand.forwardLimitSeconds`) until playback advances: after a wait of w seconds
it asks for a piece that begins d seconds after the position at w + d - limit. A longer
wait therefore helps such a piece only while the piece is not ready by then, or the link is still
busy with what came late before it.

The page SHALL be taken as full when the last transfer of the media it still asks for before
that limit, its processing included, is complete; at once when there is none. Each stream stops at the limit by
itself, so the link time of a piece at or beyond the limit SHALL NOT be part of that moment, whichever track is ahead. For a piece
that begins at or beyond the limit two times SHALL be compared:
- when it is in the page as forecast. That is not before any earlier or equal piece beyond the limit, of any
  track, is made and its source is here, nor before the page is full, plus the time the link and the
  page take from there for all the media of all tracks from that piece to this one;
- when it would be in the page, counted from the start of playback, if the page were full, every
  piece were made and the link had finished what is open for anything but media.

The delay for the piece SHALL be the first time less the larger of the second one and the media
before the piece. This SHALL hold for delivery, processing, production and source, for the pieces of
the near window and for the rest of the film, and whatever the link was priced from. The
delays for media before the limit SHALL NOT change. A film that the link brings slower than it
plays can stop later; a wait longer than this one makes those stops no shorter. When the
page states no limit, no delay changes.

Once the page holds media from the position on, it asks for the piece at the end of that media, never for the one
that ends at the position. A piece that ends within the player's seek tolerance before the position SHALL then have no
part in the forecast, unless the page names it as the one it loads.

A `playback readiness` line that states `delaySeconds` SHALL carry, when this made a positive delay smaller,
`pageFull: { atSeconds, linkDelaySeconds }`: when the page is full, and the largest delay made
smaller, as it was before. The answer to the page SHALL NOT carry it.

The scenarios have a film of 600 s in pieces of 4 s and 4,000,000 bytes, all made and
their source held, position 0, a reserve of 4 s, a near window of 120 s, an idle loader, one
kept transfer of 4,000,000 bytes from 0 to 8,000 ms, and no measured page processing.

#### Scenario: The page is full
- **GIVEN** a limit of 120 s and the page holding 0 to 120 s
- **WHEN** the forecast runs
- **THEN** `ready` is true, `delaySeconds` is 0 and `pageFull` is
  `{ atSeconds: 0, linkDelaySeconds: 364 }`

#### Scenario: The page fills
- **GIVEN** a limit of 120 s and the page holding 0 to 40 s
- **WHEN** the forecast runs
- **THEN** `ready` is false, `delaySeconds` is 160 and `pageFull` is
  `{ atSeconds: 160, linkDelaySeconds: 524 }`

#### Scenario: The limit lies inside the near window
- **GIVEN** a limit of 60 s
- **WHEN** the page holds 60 s, 40 s and nothing
- **THEN** `delaySeconds` is 0, 40 and 120

#### Scenario: One track is ahead of the other
- **GIVEN** a film of 7200 s with a soundtrack a tenth of the picture's size, a limit of 30 s, the page holding 28 s of
  the picture and 4 s of the soundtrack, and a kept transfer from 0 to 4,000 ms
- **WHEN** the forecast runs
- **THEN** `pageFull.atSeconds` is 6.8, the time of one piece of the picture and seven of the soundtrack, and `delaySeconds` is 4.8

#### Scenario: The link keeps up
- **GIVEN** a limit of 120 s, the page holding 0 to 40 s, and the kept transfer from 0 to
  3,800 ms
- **WHEN** the forecast runs
- **THEN** `ready` is true and there is no `pageFull`

#### Scenario: The film ends before the limit
- **GIVEN** a film of 120 s, a limit of 120 s and the page holding 0 to 40 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 44 and there is no `pageFull`

#### Scenario: Media beyond the limit comes late
- **GIVEN** a film of 3600 s, the page holding 0 to 120 s, a limit of 120 s, a kept transfer from 0 to
  4,400 ms, and the source of the piece at 120 s here in 150 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 150 and `holdingBy.kind` is `source`
- **AND** with the late piece at 144 s it is 123.6, and with that piece here in 20 s it is 0

#### Scenario: The wait prevents every stop
- **GIVEN** a limit of 60 s, the page holding 0 to 60 s, a kept transfer from 0 to 4,400 ms, and the
  source of the piece at 60 s here in 100 s
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 98.2

#### Scenario: The last piece is made and then brought
- **GIVEN** films of 120 s and 180 s, a limit of 60 s, the page holding 0 to 60 s, the first 15 pieces made, an
  encoder at half the film's speed and a kept transfer from 0 to 3,000 ms
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 7 and 67

#### Scenario: The page lacks the piece that ends at the position
- **GIVEN** a film of 800 s, position 200, a limit of 60 s, the page holding exactly 200 to 260 s, and a kept transfer
  from 0 to 4,400 ms
- **WHEN** the source of the piece at 280 s is here in 100 s
- **THEN** `delaySeconds` is 76.2, as when the page holds 196 to 260 s
- **AND** with a kept transfer from 0 to 1,000 ms, and only the source of the piece at 196 s late, by 300 s, it is 0

#### Scenario: Production over a full page
- **GIVEN** the full page, only the first 40 pieces made and an encoder at half the film's
  speed
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0, as the link is slower than the encoder and a wait makes no stop shorter
- **AND** with a kept transfer from 0 to 4,400 ms it is 288.4 and `holdingBy.kind` is `production`

#### Scenario: The newest sample is the price
- **GIVEN** the full page, no kept transfer and a link sample of 4 Mbit/s
- **WHEN** the forecast runs
- **THEN** `ready` is true

### Requirement: The encoder waits for a late source in the rest of the film

In the rest of the film a track's pieces to make are made in film order. A piece that follows one whose mapped source is
late SHALL NOT be taken as made before that source is here plus the track's work from the late piece to the end of this
one. This SHALL apply only where the track itself has to make the late piece from that source.

#### Scenario: The source and the encoder are late together
- **GIVEN** a film of 600 s in pieces of 4 s, a limit of 60 s and the page holding 0 to 60 s, pieces 40 to 99 to make at
  half the film's speed, the source of piece 40 here in 150 s, and 1 s of link for a piece
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 235 and `holdingBy.kind` is `production`
- **AND** with piece 40 alone to make it is 0

### Requirement: The encoder's work left for the rest of the film is counted once

The work an encoder has left for the media after the near window SHALL be that of the pieces not made. What a
live run has processed (`processingRanges`) SHALL be taken off only inside pieces not made: a made piece is
already out of the work left.

#### Scenario: A live run is past the near window
- **GIVEN** a film of 600 s in pieces of 4 s, position 0, a near window of 120 s, a page that holds 0 to 120 s and
  states a limit of 120 s, the first 50 pieces made by a live run from 0 that has processed 200 s, an encoder at half
  the film's speed, a reserve of 4 s, and a kept transfer of one piece in 1,000 ms
- **WHEN** the forecast runs
- **THEN** `holdingTail.work` is 400 and `delaySeconds` is 205
- **AND** with 202 s processed they are 398 and 201

### Requirement: The readiness line states what the link was priced from

A `playback readiness` line of a forecast that priced the link and states
`delaySeconds` SHALL carry `linkReplay`: null when the newest link sample was the price, else
`{ transfers, open, heldBytes, busySeconds, scheduledBytes, scheduledSeconds }`: how
many transfers were read and how many of them were open, their bytes and the time
at least one was on the link, and the bytes of the scheduled transfers with the
time they were priced at. The answer to the page SHALL NOT carry it. A forecast
that ends before the link is priced (`client-buffer-covers-end`) has no `linkReplay`.

#### Scenario: The line has it and the page's answer has not
- **GIVEN** a progress request of a viewer whose reports have one finished media
  transfer
- **WHEN** the line is written
- **THEN** `linkReplay.transfers` is 1 and `linkReplay.open` is 0, and the answer has no
  `linkReplay`

## MODIFIED Requirements

### Requirement: A reading that arrives during a run enters the next run

A report the viewer sends while a run is in progress SHALL NOT change the link readings or the link transfers of
that run, which are those the viewer's reports had given at its start, and SHALL enter the run that begins after it
ends. The transfers of every report received between two runs SHALL enter the next run; of the link samples, the
newest report's.

#### Scenario: A link sample arrives during a run

- **GIVEN** a run in progress that read the viewer's report with link sample S1
- **WHEN** the viewer reports a link sample S2, and the run ends, and a request begins the next run
- **THEN** the first run's `linkReadings` hold S1 and not S2, and the next run's hold S2

#### Scenario: A transfer arrives during a run

- **GIVEN** a run in progress that read one media transfer
- **WHEN** the viewer reports a second, and the run ends, and a request begins the next run
- **THEN** the first run's `linkTransfers` hold one and the next run's hold both

#### Scenario: A transfer does not end a kept result

- **GIVEN** a kept result
- **WHEN** a request arrives whose input differs from the run's only in `linkTransfers`
- **THEN** the answer is served from the kept result
