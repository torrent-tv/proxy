## ADDED Requirements

### Requirement: A cluster is found whatever the order of arrival

A cluster that only a search of the bytes can find SHALL be found once its header and the bytes its check reads are
downloaded, whatever the sizes and the order in which the file's bytes arrive.

#### Scenario: An id cut by the beginning of a downloaded run
- **WHEN** the bytes from inside a cluster's id on arrive first and are searched, and the ones before them later
- **THEN** the cluster is found in the pass after the later arrival

#### Scenario: A short unsearched stretch
- **WHEN** 1, 2 or 3 bytes that were not searched lie before others that were not searched either
- **THEN** the search goes on behind them

#### Scenario: Pieces of any size in any order
- **WHEN** a file without Cues, with bytes between its clusters that are no element, arrives in pieces of one size in
  ascending, descending and shuffled order
- **THEN** every cluster is found, and each subtitle line is given once
