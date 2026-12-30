## ADDED Requirements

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
