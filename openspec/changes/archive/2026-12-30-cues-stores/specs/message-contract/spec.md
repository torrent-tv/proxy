## ADDED Requirements

### Requirement: A track is described without a stated language

The fact `track` of `material.sync` SHALL be closed, with `clusters` and `cut`, and optionally `detectedLanguage` with `code` and `name`.

#### Scenario: Each bad track (AC 4.1)
- **WHEN** `track` has `language`, no `cut`, negative `clusters`, or an empty code
- **THEN** it is not written, and a replica that gets it is refused
