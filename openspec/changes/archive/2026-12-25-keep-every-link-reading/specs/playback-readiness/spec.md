# Playback readiness

## MODIFIED Requirements

### Requirement: Observations are joined by the page reports that cut both clocks

The proxy SHALL keep, for each viewer and output and over the forecast's
look-ahead, when each page report the forecast read was sent on the page's
clock and received on the proxy's. A report received longer ago than the
look-ahead by the proxy's clock SHALL be let go, whatever the page's clock says. An observation made on the page SHALL belong
to the interval between two consecutive reports in which it finished by the
page's clock, and one made on the proxy to the interval in which it finished by
the proxy's. The two clocks SHALL NOT be compared. A joint window SHALL be the
shortest run of consecutive intervals in which every service the completion
rests on finished at least one matching observation; windows SHALL be taken
from the newest report backwards and SHALL share no interval. An observation
matches when it is of the same operation, resource, unit and scope: an
encoder's reading SHALL be of the track's current running set, and one of the
link SHALL be a finished media transfer of the current page clock, by the moment
its last byte came, or, while the viewer has no finished media transfer, a link
sample of that clock. A transfer still open SHALL NOT be an observation. The
scenario of a window SHALL price the link from the window's own transfers. Reports of another page clock epoch SHALL NOT share
a window.

#### Scenario: Two windows of two reports each
- **GIVEN** reports sent at 10,000, 20,000 and 30,000 ms of the page's clock
  and received at 510,000, 520,050 and 530,020 ms of the proxy's, and one
  matching observation of each service in each of the two intervals
- **WHEN** the windows are made
- **THEN** there are two, 10,000 to 20,000 and 20,000 to 30,000

#### Scenario: An interval without one of the services joins the next
- **GIVEN** four reports, observations of every service in the newest interval,
  and in each of the two older ones all but one, a different one in each
- **WHEN** the windows are made
- **THEN** there are two: the newest interval, and the two older ones together

#### Scenario: An observation is used once
- **GIVEN** an encoder reading that finished at the moment a report was received
- **WHEN** the windows are made
- **THEN** it belongs to the interval that ends with that report and to no other

#### Scenario: The page is loaded again
- **GIVEN** reports of one page clock epoch followed by one of another
- **WHEN** the newest is noted
- **THEN** the earlier ones are let go and no window spans both

#### Scenario: Each window has its own transfers
- **GIVEN** two joint windows, a media transfer of 1,000,000 bytes that took 1 s
  finished in the older and one that took 0.1 s in the newer, and a transfer
  still open
- **WHEN** the scenarios are made
- **THEN** each has the one transfer of its window in `linkTransfers`, and the open
  one is in neither
