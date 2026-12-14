## ADDED Requirements

### Requirement: A removed peer is never dialled
When a torrent removes a peer (`removePeer`, by the peer or by its id), the peer SHALL also leave the
torrent's dial queue before the removal's own drain runs, so no later drain dials it. A removal of a peer
that is not queued leaves the queue as it was; a removal of an unknown id changes nothing. The order of the
other queued peers is kept. Installing this on a torrent twice wraps `removePeer` once.

#### Scenario: The head of the queue is removed
- **WHEN** the peer at the head of the queue is removed
- **THEN** it is not dialled, the next live peer is dialled, and the `unowned` clause counts 0

#### Scenario: A queued peer is removed by its id
- **WHEN** a queued peer is removed by its id and the queue is drained
- **THEN** that peer has no connection and the `unowned` clause counts 0
