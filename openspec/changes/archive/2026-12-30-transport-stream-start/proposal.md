# Proposal: a transport stream with bytes in front of its first packet plays

Issue: torrent-tv/meta#588.

## Why

A transport stream is looked for at byte 0 and byte 4 only. A file with other bytes before its
first packet goes to ffprobe, whose answer for a transport stream the proxy cannot read, and the
viewer gets HTTP 500.

## What changes

- A file that no other reader takes by its first 16 bytes is searched for the first packet of a
  transport stream, of 188, 192 or 204 bytes a packet.
- The stream is read from that byte on. The addresses of its packets stay addresses in the file.
- A file of another format is read as before. A file that only holds a 0x47 at byte 0 or 4 is no
  longer taken for a transport stream.
- The log names the byte the packets begin at.
