## ADDED Requirements

### Requirement: Chapters are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the fact `state` and the records `chapters` of `material.sync`: a section with `id`, `order`, `startSeconds`, `type` and `title`, and optionally `parentId`, `endSeconds` and
`displayEndSeconds`, or a withdrawal. A title SHALL have at most 8 192 bytes in UTF-8.

#### Scenario: Each bad chapter (AC 4.1)
- **WHEN** a section has no title, a negative start, a type outside the list, a title of 8 193 bytes or a further field
- **THEN** it is not written, and a replica that gets it is refused
