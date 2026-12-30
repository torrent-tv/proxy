# Trace delivery and browser processing to matching buffers

Issue torrent-tv/meta#600.

Produced material, a returned response, a body received by the browser and
current track data appended to a buffer are different facts. A delivered sound
fragment can wait for picture timing with no remaining transfer; a parsed
fragment can still be queued for a buffer. The existing elapsed logs do not say
which operation occupied a particular interval, or which retry produced it.

Extend the existing opt-in actual-evidence contract at actual proxy, transport
and browser owners. Replay the exact current action and observed cut, keep use
and physical traffic separate, and say where internal work is not observable.
Use current viewing-store adoption instead of rebuilding the older allocation
seek loop. Keep forecast, continuity, playback gates, #591 delivery behavior,
#597 opening records and #598 shared production records unchanged.
