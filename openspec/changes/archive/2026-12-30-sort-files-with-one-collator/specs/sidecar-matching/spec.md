## ADDED Requirements

### Requirement: The file list is in reading order

The files of a torrent and its videos SHALL be listed by relative path in the collation of the process's locale, with
runs of digits compared as numbers and only base letters told apart, keeping the torrent's order for paths this
collation holds equal. Listing them SHALL NOT make a collator for each comparison.

#### Scenario: Numbered names
- **WHEN** a torrent lists `ep10` before `ep2`
- **THEN** `ep2` is listed first

#### Scenario: Many files
- **WHEN** the files of a torrent with many files are asked for
- **THEN** their names are compared by one collator made before
