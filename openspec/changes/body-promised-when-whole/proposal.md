# Proposal: memory is promised to a body that has arrived

Issue: torrent-tv/meta#588, criterion 8, follow-up of `body-by-free-memory`.

## Why

A body is promised its whole need when its length is stated, up to 60 s before it is here. A slow
upload therefore keeps memory that nobody uses yet, and another viewer's body is refused for it.
A promise also has to end when a connection is lost and no close event comes for its channel.

## What changes

- When a length is stated, the room is only asked. While the bytes arrive it is asked again. The
  promise is made when the body is whole, before it is joined.
- The same for a request sent straight to the HTTP server.
- When a connection is found to be gone, the requests of its channels end, as they do when a
  channel closes.

## Not changed

The measured need, the bodies that are always taken, the 60 s, and the answer to a refused body.
