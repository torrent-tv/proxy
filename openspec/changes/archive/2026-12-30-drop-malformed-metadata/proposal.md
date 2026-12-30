# Proposal: a metadata message that cannot be processed is dropped

Issue: torrent-tv/meta#588.

## Why

Peers send the description of a magnet's torrent, and any peer may ask for it, in
metadata messages. The library that reads them drops a message it cannot decode, but
not one it can decode and cannot process: that one ends in an error, after which the
connection neither goes on nor ends. A message from outside must not have that effect.

## What changes

- A metadata message that cannot be processed is dropped, as one that cannot be
  decoded is. The connection goes on with the next message and closes when asked to.
- The log names the peer and the reason, once for a connection.

Valid messages are processed as before.
