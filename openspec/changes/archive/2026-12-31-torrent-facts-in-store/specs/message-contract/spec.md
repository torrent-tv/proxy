## ADDED Requirements

### Requirement: The torrent thread's facts are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the facts of `thread.sync`: `wholeFiles`, an object from `<infoHash>/<fileIndex>` to `{ path, length, name }`; `wholeFileBytes` and `spilledBytes`, whole numbers;
and `memoryClaim`, `{ held, wanted }`. `contract/bounds.js` SHALL export `MAX_WHOLE_FILES_BYTES`, 256 000 bytes (chosen), for the list as the store sends it.

#### Scenario: A number as a text (AC 2.2)
- **WHEN** `spilledBytes` arrives as `"5"`
- **THEN** the replica is refused with `reason=schema`, no file is whole on the main thread, and every other message between the threads is still taken
