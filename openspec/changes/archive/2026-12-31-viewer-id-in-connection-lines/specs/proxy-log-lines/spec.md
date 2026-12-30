## ADDED Requirements

### Requirement: A line about a viewer's connection holds a bounded id

The lines `[dc] Session <tag>: viewer <id> is on this connection`, `... stays — still on <tags> (<why>)` and `... left — <why>` SHALL hold at most the first 64 characters of the id,
the length at which `message-contract` cuts the text of a sender, cut first and then escaped so that the line stays one line. Whoever is told that the viewer is there or gone SHALL be given the whole id.

#### Scenario: The longest id (found by #574)
- **WHEN** a page's id is as long as a message allows
- **THEN** each of the three lines holds its first 64 characters

#### Scenario: An id with a line break (found by #574)
- **WHEN** a page's id is `a`, a line feed and 64 letters
- **THEN** each line holds `a\u000a` and 62 of the letters, and is one line
