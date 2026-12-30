# Proposal: web addresses of a torrent are public ones, and their answers are bounded

Issue: torrent-tv/meta#588, AC 29 and AC 30.

## Why

A link names web servers that have the description of its torrent (`xs`), and a link or a torrent
file names web servers that have its pieces (`ws`, `as`, `url-list`). Both the address and the answer
are facts from outside, and are checked where they enter.

## What changes

- These addresses stay in use. Only an address that is public is contacted, judged on the address a
  connection is made to, at every connection and every redirect.
- The body of a description is read while the free memory holds it, and passes the checks of a
  `.torrent` file and the comparison with the infohash.
- Of the answer to a request for a piece no more is read than was asked for.
- One log line for each named address that is left, without its path and its query.
