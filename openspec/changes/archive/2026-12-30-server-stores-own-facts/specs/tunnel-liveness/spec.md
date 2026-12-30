## MODIFIED Requirements

### Requirement: Replacing a tunnel connection leaves the viewers' connections alone

Replacing or terminating a tunnel connection SHALL NOT close, reset or re-offer any
WebRTC peer connection or data channel, and SHALL NOT change any viewer's state.
The tunnel client SHALL hold no reference to a peer connection, a session or a
viewer. The replacement SHALL carry the stores of its server process as any other connection does
(`server-stores`); nothing is sent again for it that the server has.

#### Scenario: A viewer is watching while the tunnel is replaced
- **WHEN** the tunnel is replaced while a data channel is open and a request is in flight on it
- **THEN** the channel stays open and the request is answered as before
