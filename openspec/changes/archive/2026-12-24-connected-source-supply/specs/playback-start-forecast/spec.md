## ADDED Requirements

### Requirement: Missing source bytes require a delivering peer

If the torrent worker reports zero delivering peers, the forecast SHALL price no future source arrival from historical download rates or earlier queued arrivals, for the near window or tail. A missing required byte SHALL keep readiness false and its wait unknown (service-not-advancing). Bytes currently held, and pieces already produced or held by the viewer, SHALL NOT require a peer. An unobserved peer count is not evidence that a swarm has no peer. A transition in the observed availability SHALL invalidate a kept forecast; when a delivering peer returns, the current capture and measured service SHALL again be used.

#### Scenario: The last delivering peer disappears

- **GIVEN** a positive measured rate and a queued estimate for a missing piece
- **WHEN** a capture reports zero delivering peers
- **THEN** the missing piece has no stated arrival and the wait is unknown
- **AND** a previous finite kept wait is not served

#### Scenario: A delivering peer returns

- **WHEN** a new capture reports a delivering peer
- **THEN** missing source bytes may again be forecast from measured service

#### Scenario: Source bytes are held locally

- **GIVEN** no delivering peer and every required source byte is held
- **THEN** the absence of a peer does not block the readiness calculation
