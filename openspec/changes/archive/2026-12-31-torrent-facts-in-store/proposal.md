# Proposal: What the torrent thread holds is in a store that it alone writes

Issue: torrent-tv/meta#574, stage 7, acceptance criterion 7 (the proxy's part, second commit). It stands on the change `threads-in-envelopes`.

## Why

Four facts of the torrent thread are kept a second time on the main thread (`services/torrent/worker/client.js`): the files held whole (`wholeFiles`), what they weigh (`wholeFileBytes`), what the spilled
pieces weigh (`spilledBytes`) and what the pieces hold and ask of memory (`memoryClaim`). The torrent thread says when a file becomes whole and never that it is gone. A file that it removed, because
nobody read it for its idle period, for a smaller allowance or after its last reader, is still whole on the main thread, which goes on to answer from it. The three numbers come only with the reply to an
allowance, so between two of them they are old.

What the viewer gets: a film whose file has just been removed plays on from the torrent, and the disk and the memory are divided by what is held now.

## What changes

- The contract gets the store `thread.sync`, which the torrent thread writes and the main thread reads, with the four facts.
- `services/torrent/worker/torrent-facts.js`, new, is their one writer. `CompletedFiles` and the piece stores say when they change.
- The main thread keeps no copy: `wholeFiles` can only be looked up. The route `/stream` and the client no longer take a file off the list.
- A file that is gone when the main thread opens it is read from the torrent, in the same request.
- The replies of the allowances, `acquire-whole-file`, `release-whole-file` and the message `file-complete` lose what the store now says.

## Impact

- Code: `contract/`, `services/torrent/worker/`, `services/storage/files/CompletedFiles.js`, `services/storage/piece-store/`, `routes/stream/get.js`. Nothing changes on the wire between page, server and proxy.
