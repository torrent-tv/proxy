## ADDED Requirements

### Requirement: A soundtrack's name is text and nothing else in a playlist

The master playlist SHALL hold a soundtrack's name and language without a character RFC 8216 forbids, without a reference
to a variable and without the beginning of a tag: the control characters U+0080 to U+009F are written as spaces, `{$` is written as `{ $`, and
`#EXT`, in either case, as `# EXT` with its letters unchanged.

#### Scenario: A name that looks like a variable
- **WHEN** a film names a soundtrack `Mix {$x}`
- **THEN** the master playlist names it `Mix { $x}`, and a player finds no variable in it

#### Scenario: A name that looks like a tag
- **WHEN** a film names a soundtrack `Mix #EXT-X-START:TIME-OFFSET=5`
- **THEN** the master playlist names it `Mix # EXT-X-START:TIME-OFFSET=5`, and a player finds no tag in it

#### Scenario: A brace or a dollar alone
- **WHEN** a film names a soundtrack `{5.1} $ mix`
- **THEN** the name is written as it is
