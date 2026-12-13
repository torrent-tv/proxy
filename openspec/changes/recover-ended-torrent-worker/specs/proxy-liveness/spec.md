## ADDED Requirements

### Requirement: Unexpected torrent worker exit removes the proxy from service

The proxy SHALL record an unexpected worker exit once, reject outstanding and new worker requests and reads, and start shutdown without a new worker exchange. Both health routes SHALL return HTTP 503 with `ok: false`, `reason: "torrent-worker-ended"` and the existing version while reachable after the failure. The proxy SHALL close every open tunnel with WebSocket code 1011 and reason `torrent-worker-ended`, suppress reconnect attempts and exit nonzero after cleanup. A worker exit during startup SHALL prevent tunnel connection and registration.

#### Scenario: An active worker ends unexpectedly

- **WHEN** the worker exits without a shutdown request, with any exit code
- **THEN** pending requests settle, both health routes report the failure, the server can observe the tunnel close, and the proxy exits nonzero after cleanup

#### Scenario: The worker exits before startup completes

- **WHEN** the worker exits before the server instance is returned to the command-line entry
- **THEN** startup does not publish the proxy and any allocated server instance is closed

### Requirement: Planned worker exit preserves graceful shutdown

Planned shutdown SHALL keep its normal health and tunnel semantics and SHALL settle even if the worker exits in lieu of replying to the destroy command.

#### Scenario: During normal shutdown the worker exits before acknowledging destroy

- **WHEN** the proxy requested the worker to stop and it exits without a destroy reply
- **THEN** worker teardown completes, the failure callback is not invoked, and graceful shutdown retains its existing exit semantics

#### Scenario: An operator signal starts process shutdown first

- **WHEN** a process signal requests normal shutdown before the worker exit notification
- **THEN** the proxy keeps the normal tunnel and exit classification for that shutdown

#### Scenario: A client leaves an HTTP response active

- **WHEN** unexpected worker exit starts shutdown while an HTTP response remains active
- **THEN** the proxy closes the active connection and continues cleanup toward its nonzero exit

#### Scenario: An operator signal interrupts startup measurement

- **WHEN** a process signal requests normal shutdown while a startup measurement owns a child process or temporary output
- **THEN** shutdown cancels the measurement, waits for its child and temporary output cleanup, and exits normally without starting a subsequent measurement or creating the torrent worker

#### Scenario: A startup executable exits while a descendant retains an inherited pipe

- **WHEN** a process signal cancels startup and a directly launched executable has already exited or exits during cancellation
- **THEN** the proxy releases its own pipes, waits for close and cleanup, and exits even if a separate descendant retains the other ends
