## MODIFIED Requirements

### Requirement: Replay isolates state and work through each observable cut

#### Scenario: An ordinary native buffer changes logical selection in the same action scope

- **WHEN** an actual ordinary audio or video buffer attachment references the exact earlier native creation or validated native attachment of the same live physical buffer in the same browser, page, consumer, action, revision, seek, generation and player, with no intervening retirement or creation
- **THEN** the attachment SHALL witness the new logical selection on that physical buffer even when the earlier logical selection differs
- **AND** the new selection SHALL require its own exact transfer, parse, append and range evidence; the prior selection's bytes or media range SHALL NOT become credit for the new selection
- **AND** cross-scope native attachments, retained pages and muxed logical membership SHALL preserve their strict logical selection requirements.
