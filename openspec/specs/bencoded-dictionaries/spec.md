# bencoded-dictionaries Specification

## Purpose

How the dictionaries the torrent libraries read are held in memory, and which copies of their decoder that covers.

## Requirements

### Requirement: Number keys take memory in proportion to the text

Wherever a torrent library decodes bencoded bytes that come from outside, a dictionary SHALL take
memory in proportion to its text, also when its keys are numbers.

#### Scenario: A message, an answer or a file with number keys
- **WHEN** an extended handshake, a `ut_metadata` or `ut_pex` message, a description, a tracker's
  answer, a DHT packet or a `.torrent` file has many dictionaries whose keys are numbers
- **THEN** it is read as one whose keys are words, with memory of the same order

### Requirement: Number keys stay readable

A dictionary SHALL have the keys, the order of keys and the values the library gives it, each an
ordinary property, and SHALL be encoded to the same bytes.

#### Scenario: A directory named by a year
- **WHEN** a dictionary has the key `2019`
- **THEN** its value is read under that key

#### Scenario: A repeated key
- **WHEN** a number key stands twice in a dictionary
- **THEN** the last value is taken

### Requirement: A decoder that cannot be covered stops the start

A copy of the decoder without the function that reads a dictionary, or one that names its keys in
an unknown way, SHALL stop the start with an error that names the folder of the copy.

#### Scenario: A copy without the function
- **WHEN** a copy has no function that reads a dictionary
- **THEN** the start stops with an error that names its folder
