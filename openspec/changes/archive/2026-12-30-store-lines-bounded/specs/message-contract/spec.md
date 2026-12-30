## ADDED Requirements

### Requirement: A line about a store holds a bounded source

The lines `[sync] refused` and `[sync] replaced` SHALL hold at most 209 characters of `source`, escaped as `logText` escapes a text, so that it is one word. 209 is `/proxies/` and a proxy id of 200 characters, the length that `log-lines` gives an id.

#### Scenario: A long source (AC 5.1)
- **WHEN** a page's `source` has 250 000 characters and its store is replaced or refused
- **THEN** the line holds its first 209 characters, with a space or a line break escaped

#### Scenario: The longest proxy source (AC 5.1)
- **WHEN** the `source` is `/proxies/` and 200 characters
- **THEN** the line holds it whole
