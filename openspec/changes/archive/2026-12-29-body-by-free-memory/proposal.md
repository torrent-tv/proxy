# Proposal: a request body is taken by free memory

Issue: torrent-tv/meta#588, acceptance criterion 8, the proxy's part.

## Why

The proxy refuses a request body above 32 MiB, and its HTTP server one above
256 MiB. Neither number has a source: a proxy with much free memory refuses a
torrent file it could take, and one with little takes a file it cannot hold.

## What changes

- A body is taken when the memory free at that moment holds what the body needs,
  less what the requests already in progress were promised. The need is read from
  measured points (`design.md`, "Measurements").
- When a torrent's bytes are here, its files are counted before it is parsed, and the
  memory for them is asked in the same way.
- A body no longer than one message of a data channel is always taken, so play,
  seek and viewer reports never depend on free memory.
- A refusal is `409` with the existing outcome `no-capacity`, sent before any
  byte of the body is kept. The log has the stated size, the need and the free
  memory.
- A request sent straight to the HTTP port follows the same rule. It states its
  length (`411` otherwise) and arrives within the time a body on a data channel
  has.
- `MAX_REQUEST_BODY_BYTES` is gone. The HTTP server's own limit becomes the longest
  string the runtime can make, above which it cannot read a body at all.

The page's part (it goes on to the next proxy after this refusal) is in the
server repository. Until it lands the page treats the `409` as it treated the
`413`: opening the torrent fails with its general message.
