# An encoder that has made its last piece takes no place

Issue torrent-tv/meta#574, AC 5.14.

## Why

An encoder's process is still there for a while after its last piece: on the host 0.27 s in the middle of 172 runs of one
output and 1.69 s at the most (proxy 2.121.0 and 2.121.2, 2026-12-31). `EncodeRun.isAlive` is true until the process is
gone, and the orchestrator hands every such run to `planEncoders` and counts it against the limit.

With two viewers and three encoders allowed this cost an encoder its work three times within 40 s, at 05:26:29, 05:26:39 and
05:27:08. In each an ended run, one at work and one that had made nothing were counted as three. The next piece of the
viewer behind had nobody, no place was free, and the one that had made nothing, 7.9 s, 2.5 s and 4.9 s after its start, was
moved there. The ended run was gone 0.7 s, 0.9 s and 0.6 s later.

The order was printed as `#209..#208 road #208`: its end was cut to the piece before the ended run, which stands at the
piece past its own last. The encoder that was started made #209..#211.

## What the limit counts

`maxRunsForOutput` is how many encoders may work at once with each at realtime or faster: the measured speed of one,
divided by what each more beside it was measured to cost. `EncodeAdmission.placesFor` is the same for the whole machine, in
seconds of work for a second of film. Both price encoding, and a run past its last piece encodes nothing. So it is not
counted, and the start does not wait for its process.

## What changes

An encoder that has made its last piece takes no place: neither in the output's limit nor in what the machine is said to
run. The next one is started beside its process, nobody at work is stopped for it, and the order names the pieces it makes.

Nor does it lead when the machine is shared (`EncodeOrchestrator.shareTheMachine`): no start is held back and no encoder at
work is paused as less urgent than it. It is not paused itself, and one that was paused is let go so that it can end.

The run that makes its last piece asks for the plan itself (`EncodeRuns.planEncodersSoon`), so the next start does not wait for
an event that comes with the exit. A process that does not end is counted by no limit, and holds its input: it is stopped once
an encoder of the same output that was started later has made its first piece. That event comes with the next start, so no
timer is needed and such processes do not add up.
