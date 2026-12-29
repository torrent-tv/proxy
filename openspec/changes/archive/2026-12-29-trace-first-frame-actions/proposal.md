# First-frame action evidence

Issue torrent-tv/meta#596.

The page, proxy and worker observe an action without changing its readiness,
forecast or playback. A source and an encode run can serve two viewers at once.
Attach and detach demands using the action identity rather than attributing
all work to the last caller or matching timestamps from independent clocks.

The shared contract package carries the versioned record validation, emitter and
stream reader. A bounded client log accepts complete validated records. No
credentials, source addresses or file names belong in a version 2 record.
