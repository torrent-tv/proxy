# Recover after the torrent worker ends

## Why

The worker exit listener fails outstanding work while the proxy continues to advertise health and accept assignments. Calling the existing shutdown after exit also leaves its destroy command waiting for a worker that cannot reply. See [the issue](https://github.com/torrent-tv/meta/issues/474).

## What changes

Give the worker channel a terminal state, propagate unexpected exit through the proxy composition root, report unavailable health, close the tunnel and reuse graceful process shutdown. Add-on restart is specified in the companion change. The server already excludes disconnected tunnels.
