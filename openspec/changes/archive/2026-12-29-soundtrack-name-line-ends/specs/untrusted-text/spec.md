## ADDED Requirements

### Requirement: A soundtrack's name stays on its line

The master playlist SHALL hold a soundtrack's name and language without a character that ends a line for a player: the control characters
U+0000 to U+001F and U+007F, and U+2028 and U+2029, are written as spaces.

#### Scenario: A line separator in a name
- **WHEN** a film names a soundtrack with U+2028 or U+2029 in it
- **THEN** the master playlist has a space there, and the soundtrack's line keeps its address
