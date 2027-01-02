## ADDED Requirements

### Requirement: A tagged version is not published again

A version's tag SHALL be pushed only after npm accepted its package. The workflow SHALL NOT publish a version whose tag
is on origin, whether npm serves that version or not, and SHALL still create its missing GitHub Release. This holds for
both packages.

#### Scenario: npm holds a tagged version back
- **WHEN** a version's tag is on origin and npm does not serve the version
- **THEN** it is not published again and the versions after it are published, tagged and released
