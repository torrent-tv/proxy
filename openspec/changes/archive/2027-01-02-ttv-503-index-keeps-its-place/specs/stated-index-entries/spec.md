## MODIFIED Requirements

### Requirement: The rest of the index is read behind the film near the viewer

The first segment not covered and not urgent SHALL name all missing parts: those it needs at its own priority, the rest at that of the film as far ahead of the viewer
as the longest part has covered so far. A segment every viewer has yielded SHALL ask at its own. No other reader SHALL ask for the whole index of an OpenDML AVI, and in one pass an output SHALL ask once.

#### Scenario: Film and the rest of the index
- **GIVEN** the rest asked for at the priority of the film at the distance
- **WHEN** the swarm is told what to fetch
- **THEN** film of a higher priority goes before the rest, film of the same priority is fetched together with it, and film of a lower one after it

#### Scenario: After the first parts
- **GIVEN** the first parts held
- **WHEN** the map is worked out
- **THEN** every other part has a zone, and no covered segment up to the distance has a lower priority than it

#### Scenario: More parts arrive
- **GIVEN** the rest asked for
- **WHEN** a further part of each stream arrives
- **THEN** the parts still missing stand at the same distance ahead of the viewer, and none of them is urgent

#### Scenario: The film opens shortly before a part ends
- **GIVEN** parts of 18 s, an allowance of 4 s and a viewer at 8 s
- **WHEN** the segment at 12 s lacks its part
- **THEN** that part is asked for at the segment's priority, and the parts after it at that of the film 18 s ahead

#### Scenario: The viewer plays on
- **WHEN** the viewer moves on and the map is priced again with no new answer
- **THEN** the parts still missing move with the viewer, and film of a higher priority stays before them

#### Scenario: A seek past the parts held
- **WHEN** the viewer seeks to a segment whose parts are missing
- **THEN** the parts up to it are urgent, and once it is covered the parts after them stand at the distance from the new position

#### Scenario: Two viewers
- **WHEN** two viewers watch the film at different places
- **THEN** film of a higher priority for either stays before the rest, and when one leaves the place follows from the other alone

#### Scenario: Every viewer has yielded
- **WHEN** the segment that asks is deferred
- **THEN** the rest has the segment's own priority

#### Scenario: The keyframe table
- **WHEN** the keyframe table of an OpenDML AVI is asked for
- **THEN** it is answered from the headers, no part is read, and the picture is re-encoded
