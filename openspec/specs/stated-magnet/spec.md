# stated-magnet Specification

## Purpose

Which parameters of a magnet link are read, when a link is refused, and what the log says of its
parameters.

## Requirements

### Requirement: Only used parameters of a magnet link are read

A magnet link SHALL be reduced to its parameters `xt`, `dn`, `tr`, `ws`, `xs`, `as`
and `x.pe`, as written and in their order, before it is parsed on any thread. Any
other parameter SHALL be left out, and SHALL NOT refuse the link.

#### Scenario: A link with other parameters
- **WHEN** a link holds an infohash and parameters outside the list
- **THEN** it opens, and the torrent gets no field from those parameters

#### Scenario: A link that selects files by ranges
- **WHEN** a link holds `so` with a range of any length
- **THEN** no list of the range is made, and the link opens as without `so`

#### Scenario: A link with used parameters
- **WHEN** a link holds any of the used parameters, once or repeated
- **THEN** its infohash, name, trackers, peers and web addresses are those of the
  link as written

#### Scenario: A bare infohash
- **WHEN** a source is an infohash with no link around it
- **THEN** it is read as before

### Requirement: A link names its content in `xt`

A link SHALL be refused, and no source registered, when `xt` gives no infohash or
when a used parameter cannot be decoded.

#### Scenario: No infohash in `xt`
- **WHEN** a link holds an infohash only under another name
- **THEN** its registration fails with the message that no infohash could be read

#### Scenario: An infohash that is not one
- **WHEN** `xt` holds neither 40 hexadecimal digits nor 32 characters of base32
- **THEN** its registration fails with the message that no infohash could be read

#### Scenario: An escape that cannot be decoded
- **WHEN** a used parameter holds a malformed percent escape or half of a surrogate pair
- **THEN** its registration fails with the reason

#### Scenario: A malformed escape in a parameter left out
- **WHEN** only a parameter outside the list holds a malformed percent escape
- **THEN** the link opens

### Requirement: The log counts what a link held

The proxy SHALL log, for each link it adds, how many parameters were kept and how
many were left out, without their names.

#### Scenario: A link with parameters left out
- **WHEN** a link with two used and three other parameters is added
- **THEN** the log says 2 kept and 3 left out
