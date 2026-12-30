# Peer messages

## ADDED Requirements

### Requirement: An extended handshake that cannot be processed changes nothing on the connection

An extended handshake that cannot be processed SHALL be dropped from the place where it cannot:
the connection SHALL read on and close when it is ended, and one line per connection SHALL be
logged. The numbers read before that place stay.

#### Scenario: A number that cannot be read
- **WHEN** a number of `m` in a handshake cannot be read
- **THEN** the next message is read, and the log names the reason

#### Scenario: Many of them
- **WHEN** a connection gets many such handshakes
- **THEN** one line is logged for it

#### Scenario: A later handshake
- **WHEN** a handshake that can be processed follows
- **THEN** the extensions are given it as before

### Requirement: A piece number that names no piece changes nothing in what the torrent keeps

A number of `have`, `suggest` or `allowed fast`, and the part of a bitfield longer than the
torrent's, that names no piece of the torrent SHALL be skipped, and one line per connection SHALL
be logged. While the number of pieces is not known, a number below 0 SHALL be skipped and the
others kept within the library's limits; when it becomes known, what names no piece SHALL be let go,
but for the bits to spare in the last byte of the torrent's length, which nothing reads.

#### Scenario: A number past the end
- **WHEN** a peer states a number below 0 or not below the number of pieces
- **THEN** no event is given, nothing is kept of it, and the connection reads on

#### Scenario: A longer bitfield
- **WHEN** a bitfield is longer than the torrent's
- **THEN** the bytes of the torrent's length are read

#### Scenario: A link without its description
- **WHEN** numbers come before the number of pieces is known
- **THEN** those that turn out to name no piece are let go once it is known

#### Scenario: Ordinary messages
- **WHEN** every number names a piece
- **THEN** the events, the pieces kept and the rarest piece are the same as before

### Requirement: The addresses of a peer exchange message are bounded

Of one `ut_pex` message at most 100 added and 100 dropped addresses SHALL be taken, IPv4 and IPv6
together, IPv4 first, and only from byte strings. A connection SHALL keep at most 100 added and 100
dropped addresses. One line per connection SHALL be logged when a list is cut, with the numbers the
message states and the number that is taken.

#### Scenario: A message within the number
- **WHEN** a message has at most 100 added and at most 100 dropped addresses
- **THEN** every address is given as before

#### Scenario: A longer message
- **WHEN** a message has more
- **THEN** the first 100 of each are taken, each with its flags, and the connection stays

#### Scenario: A value that is no byte string
- **WHEN** an address list is a dictionary or a list
- **THEN** no address is taken from it, and the other lists are taken

#### Scenario: Many messages
- **WHEN** many messages give more addresses than one does
- **THEN** the connection keeps the last 100 of each
