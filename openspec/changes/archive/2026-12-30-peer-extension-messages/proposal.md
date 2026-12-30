# Proposal: what a peer states in its messages is checked where it enters

Issue: torrent-tv/meta#588, acceptance criteria 25 to 28.

## Why

What a peer states in its extended handshake, in a piece number, in a `ut_pex` message and as the
size of a description is a fact from outside, and is checked where it enters.

## What changes

- An extended handshake that cannot be processed is dropped: the connection reads on, and one line
  per connection is logged.
- At most 100 added and 100 dropped addresses are taken from one `ut_pex` message, only from byte
  strings, and a connection keeps at most 100 of each, with one line per connection.
- A piece number that names no piece of the torrent is skipped, with one line per connection.
  While the number of pieces is not known, a number is kept within the library's limits and
  compared when it becomes known.
- The pieces of a description are held as they come; memory of the stated size is taken only when
  one connection has sent all of them.
- Every other message is read as before.
