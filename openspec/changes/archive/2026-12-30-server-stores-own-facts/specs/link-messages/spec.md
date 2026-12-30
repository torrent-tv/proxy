## REMOVED Requirements

### Requirement: A state too long for a message is shortened, not lost

**Reason**: The state is a fact of the store `proxy.sync`, with a bound of its own (`server-stores`, "The state is one bounded fact").
**Migration**: The same line `[tunnel] state left out` is written, above 65 536 bytes.
