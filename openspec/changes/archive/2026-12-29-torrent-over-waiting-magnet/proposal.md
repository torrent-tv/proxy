# Proposal: a `.torrent` file answers who waits for a magnet link

Issue: torrent-tv/meta#588, AC6.

## Why

A magnet link has no file list. Its torrent waits until a peer sends one, and
when no peer answers it waits without end. A `.torrent` file of the same film has
the list, but when it is given later it joins that wait and is not read. Nobody
can open the film until a peer answers or the proxy is restarted (`design.md`).

## What changes

- A `.torrent` file given while a link of the same content waits for its metadata
  takes the link's place. Everyone who waits is answered with the file's torrent.
- A link given while a `.torrent` file is added, or after it, changes nothing.
- An error of the client that ends no torrent no longer ends the requests that
  wait. It left a torrent without files behind, which answered every later request.
- The code that was to replace such a torrent, which WebTorrent never reached, goes.

## Out of scope

How long a link may wait for its swarm when no file is given.
