# Test plan for proxy logging and loop-delay windows (#305)

## Scope and risk

1. `utils/perf.js` owns the sampling API. `loopDelayMonitor()` creates an
   enabled measurement window exposing `take()` and `close()`.
   `take()` returns `meanMs`, `p99Ms` and `maxMs` in milliseconds for a
   populated window, or null, and begins the next window of that monitor only.
   `close()` ends its sampling without affecting other open monitors.
   `loop-delay-monitor.test.js` supplies deterministic samples through a clock
   and an interval that the test moves, covering isolation of two monitors and
   the result shape and units. The
   data channel keeps its per-response transfer timings and omits the
   event-loop histogram from those timings.
   `host-load.test.js` covers the current host load behavior. The worker's
   empty percentile and maximum remain `null` in its report; worker startup
   is outside local test scope.
2. `utils/logger.js` and `utils/client-log-file.js` use the shared
   `rotatingAppender(path, maxBytes)`. Rotation risks losing pre-rotation
   history or appending to the rotated file while it flushes. Existing
   `client-log-file.test.js` cases cover rotation followed immediately by
   another batch, rename on first selection and a new file on film switch.
   `proxy-log-rotation.test.js` checks the proxy's 1 GiB limit and readability
   through the logger. An additional client test checks the exact 16 MiB limit
   and the byte before it. The limits come from `utils/logger.js` and
   `utils/client-log-file.js` at the issue's implementation base.
   `logger-repeats.test.js` protects exact text matching, suppression across
   levels and forwarding a worker line already checked for repetition.
   At the file-stream boundary, `proxy-log-rotation.test.js` also holds a
   pending write across a real rename, then fails it. It checks error
   reporting and verifies that the replacement can still accept data.
3. `services/transport/tunnel-client.js` and
   `services/transport/data-channel-handler.js` accept a `logger` option with
   `info`, `warn` and `error` methods. `transport-log-levels.test.js`
   covers one observable failure per transport and a regular data-channel
   lifecycle message. Existing tunnel and data-channel checks exercise the
   connection, renewal, loopback and viewer behavior.
   The same logging test controls the upstream body reader after response
   headers to distinguish transfer failure from viewer cancellation.
  It also covers exceptions from sending a binary body or terminal frame,
  unsafe log input before response headers and a tunnel stopped during
  its handshake. The browser-file test invokes the actual client sink
  with a caller logger so a retired writer failure is visible at that boundary.
4. For AC-1, the issue's search covers the other port wiring, including
   `server.js`, `bin/cli.js`, `services/server/wire-outputs.js`, worker and
   WebRTC wiring. These tests do not start the proxy, its worker or WebRTC.
   Torrent-adapter internals and message wording are outside this task.

## Levels and commands

- AC-1, static check from the issue: `grep -rn 'log: (line) => logger.info\|onLog:' server.js bin services`
  produces no matches. `grep -rn monitorEventLoopDelay services utils` matches
  only the comment of `utils/perf.js` that says why it is not used. An exit status of one for the first grep is expected.
- AC-2 and rotation (unit), AC-4 representative message levels (integration
  with a loopback HTTP rejection or a fake data channel), and existing
  regression checks use `node:test`:

  ```sh
  node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/{loop-delay-monitor,proxy-log-rotation,client-log-file,logger-repeats,host-load,transport-log-levels,data-channel-frame,data-channel-loopback,data-channel-send-queue,data-channel-viewer-lifecycle,tunnel-identity,tunnel-move,tunnel-renewal,tunnel-request-ignored}.test.js
  ```

- AC-3, pipeline: required checks pass and the release change records the
  level changes. The repository exit command in continuous integration is
  `npm test`.
- AC-1 and AC-4 review regressions and affected fixture callers (unit and
  integration, using the same no-torrent preload):

  ```sh
  node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/{cold-start-measurements,delivery-probe-field,dial-queue-heap,dial-queue-measure,dial-queue-memory-clause,dial-queue-re-add-rounds,dial-queue-resume,download-maps,encode-input-resolution,encode-inputs,encode-inputs-admission-of,encode-inputs-road,forwarded-response-log,input-copy-while-open,input-selection-diagnostics,media-read-params,open-measurement-stretch,original-input-stretch,packet-witness,packet-witness-ring,playback-resolution,proxy-log-rotation,run-copy-split-forecast,start-playback,subtitle-walk,tail-repeat,transport-log-levels,usrsctp-state,viewer-report-request-demand,withdraw-piece-claim,work-tags-report}.test.js
  ```
- AC-4, follow-up regression checks for browser file rotation, data-channel
  failure and intentional tunnel shutdown:

  ```sh
  node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/{client-log-file,transport-log-levels,tunnel-move,atomic-json}.test.js
  ```
- AC-4 and rotation, chapter-send, queue-log and rename-failure regressions:

  ```sh
  node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern='live chapter notification|stalled send queue.*label|failed rotation rename' test/no-torrent/{data-channel-viewer-lifecycle,data-channel-send-queue,proxy-log-rotation}.test.js
  ```
- AC-4, Home Assistant only: on the released proxy, open a viewer session
  through the normal player with its video muted as described by the
  `ha-field-check` skill. Capture container output for the session and a
  tunnel/data-channel failure in that window. Verify each failure goes to
  the warning or error stream using the container output with its stream
  designation or the corresponding terminal level formatting. Run the
  `docs/logs.md` greps against the logs named by the document and check that
  their fixtures or observed events still match. If a failure was not
  observed, the level still needs field evidence.

## Cases

- Record an initial sample in the first window. Open the second window and
  give both a sample. Reset the second window and give both a third sample.
  Compare all three fields for each window and compare the first window's
  maximum before and after the second window closes. The overlap and reset
  prove independence in both the accumulation and the reset path. The
  values in the test are synthetic nanoseconds converted to milliseconds.
- Seed log files with sparse bytes to exercise their configured caps without
  producing full log contents. For the proxy log, a formatted UTF-8 line
  reaching the cap still belongs to the active file. On the next line the
  old file with that complete line is readable under `.1` and the next line
  is readable under the live name. For the client, the last byte before the
  cap does not rotate. Reaching the cap keeps the complete batch in `.1`.
- Trigger a rejected tunnel handshake and invoke the data channel error
  callback. Each line is a warning or error. Opening the data channel stays
  informational. Rejected handshake status and the error message are fixture
  values, with no external network or real peer. Testing every failure
  emitter would duplicate the log-port check and field verification.
- Existing cases cover client logs without a path and file name sanitization.
  Fail a queued write after rotating the writer to `.1`. Observe that close
  waits for the retired writer, report the injected error once, and verify
  all data sent to the replacement survives. A real disk-full condition
  and retention beyond the current `.1` rotation are outside the test.
- After headers are sent, reject the outstanding body read. The viewer
  receives the existing response error, and a warning or error identifies
  the request and its failure. Cancel a separate request at the same
  boundary. Once the reader is released, it should have produced neither
  a response error nor a warning or error.
- Inject a binary send exception on a body frame, on the terminal frame
  after a body, and on the terminal frame without a body. The browser gets
  one response error when its control messages still work. One warning or
  error gives the request context, and no completion line claims the
  transfer succeeded. Reuse the cancellation case above for an inactive
  request.
- Reject the loopback fetch before headers arrive. Supply control
  characters in the method, path, query, request id and failure text.
  The response error keeps the original text. One warning or error gives
  the request context with escaped control characters, and the request
  trace stays on a single line.
- Rotate a browser file after holding its final write callback. Write to
  the replacement, fail the retired callback, then write again. The
  caller logger reports the retired failure and both new lines survive.
- Close a tunnel while the initial socket is still connecting. Await its
  shutdown and require silence at warning and error levels. The rejected
  tunnel handshake above still reports an unexpected socket error.
- Change dial-queue fixtures to capture the logger port and require the
  same port at both call sites in the source check. Keep level-specific
  fixtures recording their existing levels.

- Make the live chapter subscriber's fake channel throw on the notification
  send. A warning or error identifies the notification and the failure. The
  existing chapter lifecycle case covers delivery to a matching subscriber
  and silence after closure.
- Hold the fake outbound queue steady for the existing watcher interval and
  stagnation period. Its warning preserves the diagnostic context and formats
  the browser label using the existing single-line log escape convention.
  Node's mocked clock advances by each queue sample; no peer or request runs.
- For both file rotation modes, fail the rename on a file already at its cap.
  Failed rename reaches the appender error callback and subsequent appends
  cannot grow the active file until rotation succeeds. Restore rename and
  verify the preserved file under `.1` and the next line under the active
  name. Only the rename is mocked; the existing temporary file supplies
  independent evidence of growth and recovery.

## Rules and exit

- AC-2 is red on the shared window: resetting the later window discards
  samples the first window must still count. AC-4 failure-level checks are
  red when the existing callback records the failure at info. Cap and
  normal-message cases characterize behavior before it is moved.
- The review baseline sends the body-read error to the viewer but the
  request-context warning or error is missing. It also fails to report
  the retired writer's error. Cancellation, the new file's contents and
  close ordering are characterization checks. The dial-queue source
  check expects the new port name. Fixtures that still need the old port
  on the review baseline switch in the same patch that removes the markers.
- The follow-up baseline swallows binary send exceptions, logs unescaped
  request context before headers, ignores the browser's retired stream
  error and warns when stopping a socket during its handshake. Those
  outcomes are the expected failures of the corresponding marked tests.
- The latest review baseline misses the chapter send warning, inserts the raw
  queue label in its warning, and neither reports the failed rename nor stops
  the active file from growing. Those are the expected red assertions of the
  marked cases. Successful chapter delivery and post-rotation writes remain
  covered by the existing cases.
- Files use each test's temporary directory and synthetic traffic stays
  inside loopback. Histogram samples and fake channel callbacks advance
  explicitly. A handshake or stream test waits for its event or callback.
  Its backstop uses the 3-second bound already used by tunnel tests.
- Run the no-torrent source guard first
  (`node scripts/check-tests-start-no-torrent.mjs`). Scoped checks use the
  command above. The full `npm test` belongs to continuous integration.
