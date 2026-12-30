# Proposal: a string with a negative stated length is refused

Issue: torrent-tv/meta#588.

## Why

A bencoded string states its length before its bytes. A length below zero is no length, so
the text that states one cannot be read.

## What changes

- Every copy of `bencode` that a torrent library reads outside bytes with refuses such a
  string: the extended handshake, `ut_metadata`, `ut_pex`, a tracker's answer, a DHT packet
  and `parse-torrent`.
- Each reader answers as it answers bytes it cannot read.
- A copy that cannot be covered stops the start with an error that names the package.
- All other bencoded text is read as before.
