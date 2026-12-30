## ADDED Requirements

### Requirement: An event joined from frames has a bound of its own

`read` with `framed: true` SHALL give the reason `size` only above 4 194 304 bytes (`MAX_FRAMED_EVENT_BYTES`, chosen; `[sync] first store= bytes=` measures it), and SHALL check everything else as without it.
`contract/envelope.js` SHALL export the two flags of a frame: 1, the last frame of its id, and 2, the bytes are those of an event.

#### Scenario: A long text (AC 4.1)
- **WHEN** a valid event of 531 313 bytes is read without `framed`, then with it
- **THEN** the first gives `size` and the second the event

#### Scenario: Above the bound (AC 4.1)
- **WHEN** a text of 4 194 305 bytes is read with `framed`
- **THEN** the reason is `size`
