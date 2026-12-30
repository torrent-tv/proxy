# Proxy producer review closure

Supplement to [the original plan](tasks.md) and
[the earlier producer cases](tasks-producers-r3.md). The normative closure
scenarios are RC5, RC6, RC8 and RC12–RC18 in issue #600's approval amendments.

## Scope and risk

- High risk, AC-1 / RC6, RC14: the real allocation route and ViewerRequests
  output ownership with real OutputSpec and Renditions inventory readings.
- High risk, AC-2 / RC8, RC12, RC13, RC15, RC17, RC18: the actual native
  send/receipt boundary, ViewerStores → viewer intents → report and demand
  intake, SourceWaitTrace HTTP terminal, SegmentServing read and format
  judgement, and retained/held init serving in the guarded producer suite.
- High risk, AC-5 / RC5: staged proxy protocol replies drive the paired replay
  fixture. The independently tested browser native owner supplies the other
  endpoint in its own suite; the proxy fixture manually transcribes only what
  its fake endpoint actually received/accepted. Standalone contract grammar and
  replay negatives (including causality, amounts and interval overlap) have
  their own test plan. Browser ledger release/closure belongs to the browser
  producer; proxy tests cover report/demand intake only and must not infer
  local request release or a per-item track key from a received demand list.
  No local end-to-end playback or live deployment is in this pass.

## Levels and commands

Integration through real route, transport, storage and viewer owners uses
Fastify injection, fake native callbacks, actual serialized replica packets
and a supplied owner clock. The format-reading fixture uses in-memory or
temporary-file media, without an encoder. Run the static torrent scan first:
`timeout 15s node scripts/check-tests-start-no-torrent.mjs`. Then run
`timeout --kill-after=2s 9s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-producers.test.js`
with the repository-pinned Node and npm. Lint only the changed file with
`node_modules/.bin/biome lint test/no-torrent/delivery-trace-producers.test.js`.
The complete CI pass/fail command remains `npm test`.

## Cases

- AC-1: known-empty source inventory on a real video-only output remains
  absent although its real getter allows the alternate route. A selected
  standalone soundtrack, selected muxed track, and uncached inventory on
  both output shapes are distinct; requests and replies still come from
  the allocation route, not from a diagnostic assumption.
- AC-2: matching successful ordinary sends use actual encoded header and
  binary frame lengths, C2 uses the real report-envelope size, and separate
  counters preserve admitted application bytes and body bytes. Abort after
  the first sampled native body send preserves physical spend and cannot
  yield final or useful admission. No synthetic ordinal. RC5's paired
  endpoint fixture emits native header receipt, semantic body validity,
  independently counted actual body admission and the actual final once.
- AC-2: admitted output and selected direct source; missing viewer, wrong or
  missing output, wrong source/file and stale seek; actual valid, invalid
  and omitted demand. An unrelated newer action/revision/generation on the
  very same native lane cannot supply page scope. Preserve the positively
  observed authenticated consumer, exact report operation/envelope and
  receipt/adoption relation, with no separate acknowledgement or invented
  full/reduced marker at this endpoint.
- AC-2: one actual HTTP request has its local EOF and enclosing route
  terminal, but the coincident start/finish duration is not additionally
  emitted as a service interval. Timed unrelated native/other-page records
  and replay overlap controls stay in the contract suite.
- AC-2: a null segment read leaves the request waiting, has no claimed byte
  quantity and is not successful; actual retained bytes and thrown reads
  keep their distinct size/outcome. The format judge's complete result and
  both short results (servable and not servable) keep the real verdict and
  product outcome distinct. Held init release follows actual wake/recheck
  for the same output/item and records matching publication if observed,
  otherwise missing publication; generic/unrelated wakes cannot certify
  it. Earlier retained and first-piece cases stay independent.

## Rules and exit

Keep or add AC-specific TODO marks in the producer test file. Before the
R4 implementation, changed red cases must fail on the named proof, not on
setup, imports, malformed fixture packets or timeouts. Existing valid
controls may remain green. Owner events rather than real sleeps make each
stage observable; blocking tests have a runner backstop. Read only the
canonical specification and approved previous folded baseline. Producer
mutation verification after implementation is independent of this pass.
