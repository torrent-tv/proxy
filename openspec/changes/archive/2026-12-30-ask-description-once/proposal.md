# Proposal: a description being asked for is not asked for again

Issue: torrent-tv/meta#588.

## Why

A peer may send its extended handshake more than once (BEP 10). The library answers
each one that states a size by starting the description anew: it empties what it has
received and asks for every piece again, also when all of them are already asked for.
So the work done for a peer has no relation to what the peer delivers, and a valid peer
that repeats its handshake between two pieces has its right description refused as a
wrong one.

## What changes

- While the pieces of the description are asked for on a connection, another handshake
  does not start the description anew: what has been received stays, and nothing is
  asked for twice.
- A handshake still starts it when nothing is being asked for: the first that states a
  size, and one after the peer has refused the pieces as often as is tolerated.
- The log says once for a connection that a handshake was repeated meanwhile.
