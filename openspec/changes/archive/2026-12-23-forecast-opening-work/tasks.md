## Scheduler coverage test plan

### Scope and risk

- `services/viewer/startup-work.js` is covered by
  `test/no-torrent/startup-work.test.js`. Coverage is high risk because an
  omitted atom can incorrectly produce a numeric opening time.
- The readiness entry point, range-merging owner, browser and release are
  outside this scheduler test stage. Owner integration has a separate stage.

### Level and command

The scheduler unit tests exercise the pure calculation with plain records.
They cover AC-2 for known completion and inapplicability, AC-3 for named
unknowns, and the scheduler part of AC-4 for retention of matching evidence.
Run the focused command in continuous integration:

```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/startup-work.test.js
```

### Cases

- An empty record set with expected atoms yields an unknown total and names
  every expected atom.
- An empty record set without an explicit expected list yields an unknown
  total. A missing record value is already covered by the existing unit tests.
- A single measured atom whose prerequisites are available retains its
  numeric finish time when another expected atom has no record. The absent
  atom is named and the opening total remains unknown.
- Explicit completion and inapplicability each contribute zero work when
  supplied. Omitting either record leaves that expected atom unknown even
  when the other is supplied.
- Invalid identities, unavailable service, waits and retries retain their
  existing behavior. This stage adds no dependency, timer or input protocol.

### Rules and exit

On the base scheduler the two empty inputs return zero, the partial input
returns the measured finish as its total, and deleting either no-work record
still returns zero. The marked tests must fail on these coverage assertions in
continuous integration before the implementation is accepted. With the markers
removed, all focused cases must pass. The inputs have no runtime dependencies,
network access or timers. The continuous integration exit is
`bash scripts/check.sh test`, which invokes the repository pass/fail command
`npm test`.
