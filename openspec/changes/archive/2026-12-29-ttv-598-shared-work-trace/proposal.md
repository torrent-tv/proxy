# Trace remaining shared proxy work

Issue torrent-tv/meta#598.

During a first-frame wait the same download, range copy or encode run can
serve multiple outputs. Selection, admission, verified arrival, readable
storage and execution become known at different boundaries. A replay needs
those edges to reconstruct which work remains and which resources serve it
at a particular cut, including work already measured under contention.

Extend the actual-event contract from #596 at the owning boundaries in the
proxy and worker. Use exact identities, resource ownership and same-clock
evidence. Preserve trace opt-in and the original browser action origin.
Allocation, forecast, playback decisions and continuity remain as before.
#264 owns frame forecasts, #265 owns prediction snapshots and outcome joins,
and #266 owns integrated accuracy. The fixes in #535 and #540 and the withdrawn
copy correction in #263 are outside this change.
