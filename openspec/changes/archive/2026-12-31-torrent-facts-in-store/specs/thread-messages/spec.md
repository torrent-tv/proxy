## ADDED Requirements

### Requirement: No answer overtakes a fact

The torrent thread SHALL write what has changed of its facts before it sends an answer, `file-complete` or `holdings-changed`.

#### Scenario: After an allowance (AC 7)
- **WHEN** the main thread gives the torrent thread a share of the disk or of memory and the answer has come
- **THEN** the number it reads is the one after that share

#### Scenario: A complete file (AC 7)
- **WHEN** the main thread is told that a file is complete
- **THEN** the file is on its list

### Requirement: A wrong message of the store is answered to nobody

A `thread.sync` message that is not of the contract SHALL be dropped with one line, and no `thread.error` SHALL be sent for it.

#### Scenario: Without a store (AC 2.2)
- **WHEN** a `thread.sync` message has no `subject`
- **THEN** one line is written, nothing is sent and the facts stay
