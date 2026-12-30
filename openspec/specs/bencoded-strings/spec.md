# bencoded-strings Specification

## Purpose

Which bencoded strings the torrent libraries refuse, and which copies of their decoder that covers.

## Requirements

### Requirement: A string with a negative stated length is refused

Wherever a torrent library decodes bencoded bytes that come from outside, a string or key whose
stated length is below zero SHALL be refused, before the decoder's position moves. The reader
SHALL answer as it answers bytes it cannot read. Every other bencoded text SHALL be read as the
library reads it.

#### Scenario: A message of a peer
- **WHEN** an extended handshake, a `ut_metadata` message or a `ut_pex` message states such a
  length
- **THEN** it is dropped, and nothing of it is taken

#### Scenario: A description
- **WHEN** bytes given as a torrent's description state such a length
- **THEN** they are not taken as one

#### Scenario: A tracker's answer
- **WHEN** an HTTP tracker's answer states such a length
- **THEN** the announce ends with the error of an answer that cannot be decoded

#### Scenario: A DHT packet
- **WHEN** a DHT packet states such a length
- **THEN** it is answered with a warning, and no query or response is taken from it

#### Scenario: A `.torrent` file
- **WHEN** `parse-torrent` is given bytes that state such a length
- **THEN** it rejects them

#### Scenario: Other text
- **WHEN** a length is zero or more
- **THEN** the text is read as before

### Requirement: Every copy of the decoder is covered

The copies of `bencode` SHALL be found from the packages that read with them, so that another
nesting of the install is covered. Each step of a chain SHALL be resolved from the real folder of the
package before it, with symbolic links followed, as the libraries resolve, and a copy SHALL be named by
its real folder. A package that is not found, or a copy without the function
that reads a string, SHALL stop the start with an error that names the package.

#### Scenario: Copies nested elsewhere
- **WHEN** the packages that read have copies of their own
- **THEN** each copy refuses such a string

#### Scenario: An install of links
- **WHEN** the packages are symbolic links into a store, whether or not the folder a link stands in
  reaches a copy of `bencode`
- **THEN** each copy the libraries load refuses such a string, and no other is taken for one of them

#### Scenario: A copy that cannot be covered
- **WHEN** a copy has no function that reads a string, or a package of the chain to a copy is
  missing
- **THEN** the start stops with an error that names the package

#### Scenario: The torrent thread
- **WHEN** the torrent thread starts
- **THEN** its copies are covered before it can receive a byte
