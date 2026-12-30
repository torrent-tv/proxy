# Witness terminal allocation refusal in delivery replay

A browser can receive a terminal allocation response before selecting a
media item. The delivery log records that refusal, but the previous replay
did not recognize it as a witness for a terminal cut.

Teach replay to certify the exact browser request and refusal without
reporting media success. Browser emission is the companion server change
in [Torrent TV #600](https://github.com/torrent-tv/meta/issues/600).
