# web-addresses Specification

## Purpose

The proxy contacts the web addresses that a magnet link or a torrent file names only when they are public, and reads
of an answer no more than it can use: a description while the free memory holds it, a piece up to the bytes asked for.

## Requirements

### Requirement: Only public web addresses are contacted

The proxy SHALL keep using the web addresses of a link and of a torrent file (`xs`, `ws`, `as`, `url-list`). It SHALL
make a connection for them only to an address that is public: not in a block that the IANA special-purpose address
registries call not globally reachable, not multicast, not reserved. An IPv4 address inside an IPv6 address SHALL be
judged as the IPv4 address. The address judged SHALL be the one connected to, at each connection.

#### Scenario: By address
- **WHEN** the host is an address that is not public, in any form a URL takes
- **THEN** no connection is made

#### Scenario: By name
- **WHEN** a name has only addresses that are not public
- **THEN** no connection is made

#### Scenario: A name with both
- **WHEN** a name has public addresses and others
- **THEN** only the public ones are tried

#### Scenario: A name that changes
- **WHEN** a name has a public address at one connection and another at the next
- **THEN** each connection is judged by its own answer, and none is made to an address that was not judged

#### Scenario: By a redirect
- **WHEN** a public server redirects, at once or after further redirects, to an address that is not public
- **THEN** the redirect is not followed

#### Scenario: Public servers
- **WHEN** a public server answers, over http or https, or redirects to another public one
- **THEN** the description or the piece is taken

### Requirement: A description is read while memory holds it

The body of an `xs` address SHALL be counted as it arrives, after its content coding, together with the others that are
being read, and read only while the free memory holds a body of that length by the measured need of a request's body.
Up to 262144 bytes in all SHALL be taken without a reading. What is kept of a body SHALL take memory in proportion to
its bytes, not to the number of its parts.

#### Scenario: No room any more
- **WHEN** what has arrived does not fit in the free memory
- **THEN** the reading ends, and the torrent goes on waiting for the swarm

#### Scenario: Many descriptions
- **WHEN** one description was left for want of room and others go on arriving
- **THEN** the next bytes of any of them are judged, so that no number of descriptions holds more than there is room for

#### Scenario: Small parts
- **WHEN** a description arrives in parts of any length, of one byte too
- **THEN** the memory taken for it is in proportion to its bytes, and what is parsed is the bytes as they came

#### Scenario: A short description
- **WHEN** a description of 262144 bytes or less arrives alone and no memory is free
- **THEN** it is taken

### Requirement: A description from a web server passes the checks of a torrent file

What it states SHALL be read and judged by the free memory and the heap before it is parsed, and its infohash SHALL be
the link's. One that fails SHALL NOT be used and SHALL NOT end the torrent.

#### Scenario: Several addresses
- **WHEN** one address of several gives the right description, and the others are silent or fail
- **THEN** it is taken

#### Scenario: An answer that is no description
- **WHEN** the answer is another torrent, not a torrent file, cut, the bytes of the infohash, or has another status than 200
- **THEN** the torrent goes on waiting for the swarm

#### Scenario: The description came from a peer
- **WHEN** the torrent has its description before a web server has answered
- **THEN** the request ends, and no line is logged for it

### Requirement: The answer for a piece is read up to its length

Of the answer to a request for a range the proxy SHALL read no further than the first bytes past those asked for. An
answer of another length SHALL be an error of that request.

#### Scenario: A longer or a shorter answer
- **WHEN** an answer has a byte more or a byte less than asked for
- **THEN** the request ends with an error

#### Scenario: A server that ignores the range
- **WHEN** the answer is the whole file, and the range is a part of it
- **THEN** the request ends with an error

#### Scenario: Several files
- **WHEN** a piece lies in several files
- **THEN** the files that hold it are asked, each part is read up to the length that file has of it, and the piece is
  put together of them

### Requirement: A request ends with its answer

When the answer of a web server was read, refused or left, the proxy SHALL close every connection of that request whose
body has not ended.

#### Scenario: A redirect whose body does not end
- **WHEN** a server redirects with a body that does not end, and the address it leads to answers or is not contacted
- **THEN** the connection to that server is closed

#### Scenario: An answer that is left
- **WHEN** an answer is left for its status, its length or want of room, and its body does not end
- **THEN** its connection is closed

### Requirement: One line for a web address that is left

For each named address that is not contacted, and each whose description is not used, the proxy SHALL log one line for a
torrent, with the origin and the reason, escaped, without the path and the query. Of the origin and of the reason the
line SHALL hold at most 126 characters of their JSON text, a longer one ending with `...`.

#### Scenario: Asked again and again
- **WHEN** a refused web seed is asked for many pieces, or is added again
- **THEN** the log has one line for it

#### Scenario: Another scheme
- **WHEN** a named address does not begin with `http://` or `https://`, or is no address
- **THEN** it is not contacted, and the only line for it says that it is not an http or https address, without its text

#### Scenario: A long host
- **WHEN** the host of a named address, or of one a redirect leads to, is longer than the line holds
- **THEN** the line holds the beginning of the origin or of the reason, and `...`
