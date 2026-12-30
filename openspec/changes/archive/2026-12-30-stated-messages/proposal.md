# Proposal: the length of a peer's message is checked before its bytes are kept

Issue: torrent-tv/meta#588.

## Why

A peer states the length of a message before the message. The length is a fact from outside, and
is checked where it enters.

## What changes

- A message longer than any this proxy can be sent closes the connection as soon as its length is
  read, with one line in the log.
- The bytes that wait for the rest of their message are copied and held in proportion to its
  length, whatever the parts they come in.
- Of the extended handshakes of a peer a connection keeps what is read after they were handled.
- Every other message, the handshake and the encryption are read as before.
