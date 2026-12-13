## Scope and risk

Worker lifecycle and shutdown are high risk. The worker tests cover the client
and pool adapter. The shutdown tests cover the shutdown controller, both health
route handlers and the WebSocket tunnel client. Startup ordering in the proxy
composition root and command-line entry is checked during review, and release
verification checks registration after restart.

The test boundary stands in for the worker thread and its process exit. Torrent
startup, the native crash itself, data delivery and server registry internals
are outside this change. The Home Assistant release check covers observed
removal and recovery.

## Levels and commands

- Worker integration (AC-1, AC-3, AC-4):
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/torrent-worker-exit.test.js`.
- Local route, shutdown and tunnel integration (AC-1 through AC-4):
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/proxy-worker-shutdown.test.js`.
- On the Home Assistant host after release, record the installed add-on and
  proxy versions, confirm that Watchdog is enabled, and observe a healthy
  registered proxy. Trigger a controlled failure of the add-on process. Observe
  removal from the registry, a Supervisor restart and healthy registration by
  the restarted proxy. Test playback using the Home Assistant procedure when
  a real torrent is needed.

## Cases

- An unrequested exit with code zero or one reaches the exit callback. A
  pending command rejects and a pending byte read settles. Work requested
  from the callback and teardown after exit settle without sending another
  worker message.
- A destroy request followed by an exit with no reply resolves without
  reporting a failure. The healthy route responses and graceful tunnel and
  process exit values remain available during that path.
- The health routes preserve the version in the healthy response and in the
  unavailable response. A worker failure becomes visible before disconnection,
  teardown or process exit. Repeated shutdown triggers share one cleanup.
  Cleanup rejection still results in a nonzero process exit.
- The registry-side socket observes the failure code and reason before the
  fatal disconnection completes. A server-initiated replacement with two open
  connections delivers the same close frame to both; an in-progress handshake
  is canceled. Ordinary disconnect still closes with code 1000 and the
  shutdown reason.
- Immediate callback during proxy startup and failure while binding are
  reviewed at the composition boundary. The local test does not import the
  executable or start the application server, so its worker cannot start.

## Rules and exit

The worker fixture refuses the default worker constructor before handing the
proxy an injected fake. The test preload and the no-torrent source check apply
to both files. Routes use Fastify injection and the tunnel binds only to
127.0.0.1. Test waits follow command, cleanup and socket events.

Before implementation the exit callback and terminal behavior are missing,
destroy waits for a reply that never arrives, both health routes report
healthy, and explicit tunnel close arguments leave the peer with the normal
shutdown frame. The shutdown-controller checks report the missing coordinated
failure behavior until its public entry point exists.

The repository exit command is `npm test` in continuous integration.

## Review regression checks

- The shutdown controller retains healthy state and the graceful tunnel and
  process exit values when an operator signal wins. Cover a worker exit in the
  same JavaScript turn as the signal and another while the disconnection
  promise is pending. The initial implementation changes liveness and the
  process exit classification in both races.
- Run the Fastify close lifecycle with an active streaming response over
  127.0.0.1. Fatal close tears down the connection before the body ends. A
  requested close permits the body to complete. The test uses a synthetic
  response and imports only the shutdown module.
- Run the new shutdown regressions with
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/proxy-worker-shutdown.test.js test/no-torrent/proxy-fatal-http-close.test.js`.
  The fatal HTTP tests report the missing close policy before implementation.
- Strict port selection lives in the composition root. Review the option flow
  with `rg -n 'strict-port|strictPort|selectedPort|getPort|app\.listen' bin/cli.js server.js`.
  Confirm the absent option retains port discovery. Confirm the strict branch
  bypasses discovery, passes the configured port to Fastify, and returns a
  listen error to startup without attempting another port. This source check
  keeps the executable and application server out of the local test.

## Early shutdown and tunnel completion

- The shutdown controller reports `isShuttingDown()` synchronously when an
  operator signal or worker exit wins. A planned stop retains healthy liveness.
  The earlier controller exposes only the health reason.
- Keep the tunnel completion promise pending during operator shutdown. Observe
  the disconnect call, resource cleanup and a successful exit before releasing
  it. The earlier controller remains blocked before cleanup.
- Run the controller and tunnel cases with
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/proxy-worker-shutdown.test.js`.
  The tunnel fixture observes each local open event before treating a registry
  connection as usable. It drains the raw socket of the withheld upgrade and
  awaits each peer close independently of callback order.
- Inspect startup without invoking it using
  `rg -n 'SIGINT|SIGTERM|await |isShuttingDown|registerClientSafe|registerWithRetry|tunnelClient\.connect' bin/cli.js`.
  Signal handlers must precede the asynchronous startup call. Verify the
  shutdown state prevents tunnel connection and registry attempts at startup
  and after each retry delay while allowing any started application to close.

## Stop while startup measurements are pending

- Run the startup cleanup and process scope tests with
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/server-startup-cleanup.test.js test/no-torrent/startup-process-scope.test.js`.
  The tests use a fake child, a deferred measurement and a fake application.
- Cancellation sends `SIGKILL` to an already launched child. A child error
  after launch leaves the child tracked. Only the close event releases the
  wait. A spawn attempt after abort reports the abort reason before launch.
- An operator stop during measurement aborts first. It waits for the child's
  close and deferred output cleanup, then exits successfully without allocating
  the application. An unrelated startup error still propagates.
- A stop after managed startup begins waits for the application. When startup
  hands it over, cleanup closes it and waits for that close before finishing.
  If startup already closed its resources and returns no application, cleanup
  completes without attempting another close.
- Run the fake host and calibration measurements with
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/measure-host.test.js`.
  An abort between stages prevents later calls. An abort during a calibration
  reading removes its transferred raw-frame directory through the normal
  release and prevents a successful result.
- Before this change the process scope is absent, cleanup before managed
  startup returns without canceling, and fake measurements continue when
  their startup signal is aborted.
- Read the wiring without executing it using
  `rg -n 'startupProcesses|measureHost|isShuttingDown|onManagedStartup|serverStartup|WorkerTorrentPool|registerWithRetry' server.js bin/cli.js`.
  Confirm that the command-line entry tracks both binary probes and server
  startup through the cleanup scope, and that the composition root observes
  cancellation before managed allocation or publication.
- Trace nested process launches with
  `rg -n 'startupProcesses|spawn|extractFamilyStreams|decodeToRawFrames|finally|rm(Sync)?\(' services/encode/{measure-host,hwaccel,calibration,fingerprint,audio-calibration,start-stop-cost}.js`.
  Confirm that the family remux runs inside its directory's cleanup scope and
  that the raw-frame producer removes the scratch directory on cancellation
  before transfer. Confirm that calibration releases it after transfer.

## Stop a startup child and release owned streams

- Run the fake process scope checks in continuous integration with
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/startup-process-scope.test.js`.
- The injected launcher receives the native argument forms and options
  unchanged, including the caller's choice of whether to detach. The earlier
  scope rewrites the argument forms and overrides the detached option.
- On the POSIX and non-POSIX fixture paths, cancel an active child twice.
  The scope sends one `SIGKILL` through the child handle. It keeps its
  input, output, error and extra measurement pipes open until the direct
  child's exit, then releases all four. An inert recorder observes any
  attempt at legacy numeric signaling. The earlier POSIX path attempts
  such a signal.
- Cancel after an exit while inherited pipes remain open. The scope closes
  the owned pipes without signaling the exited child, and waits for its
  actual close event. The separate synthetic wrapper probe observed close
  after local pipe destruction while the descendant remained alive. The
  regression reproduces the exit and close sequence with fake handles.
