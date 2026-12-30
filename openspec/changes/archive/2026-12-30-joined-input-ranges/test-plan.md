# Test plan: a gap is read where it costs less than a range of its own (AC1)

## 1. Scope and risk

In scope: `utils/byte-ranges.js`; the packet tables, `PacketIndex` and `SegmentInputs`; `AdmittedInput`. Every container and every
reader of an input's ranges sees the change.

Out of scope: `joinedWithinPieces` and the download map (`pieces-joined` as it is); the original-file input path, whose
reservation is of stretches of the file.

| area | depth |
|---|---|
| the union and its rule | every boundary: a gap of 458 and of 459, out of file order, codec bytes, two tracks, one film of each container |
| the reservation | each of its terms, several sources, the release with evidence, a refusal one byte short |
| readers of an input | cue work, subtitle reads, the claim of the forecast: one case each |

No path starts a torrent: built bytes, films made by FFmpeg in a temporary directory, and fakes.

## 2. Levels and commands

`node:test`, in `test/no-torrent/`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-concurrency=2 <files>`

Unit: `byte-ranges`, `packet-index`, `packet-index-search`, `sample-runs`, `segment-inputs`, `matroska-packet-index`,
`admitted-input`. Several modules: `input-ranges-joined`, `encode-inputs-admission-of`, `encode-inputs`, `input-copy-while-open`,
`shared-encode-work-producers`, `matroska-track-readings`, `mp4-generated-samples`, `mp4-cue-work`.

## 3. Cases

| behaviour | case | file |
|---|---|---|
| the union with a reach | random lists against a mark for each byte, ascending and not, whole and one at a time | `byte-ranges` |
| the rule | a gap of 458 is inside, 459 leaves two; out of file order; codec bytes; two tracks; each packet keeps its ranges | `packet-index`, `segment-inputs` |
| no list for each packet | 192 000 packets in turn in two parts, under a bound of the heap in a child process | `packet-index-search` |
| the bytes of a table | stated once and ascending | `sample-runs`, `packet-index-search` |
| every container | each against the union of its packets' own ranges, with no pieces and with pieces of 16 MiB | `input-ranges-joined`, `matroska-packet-index` |
| generated files | the reference reading joins by the same rule | `mp4-generated-samples`, `matroska-track-readings`, `mp4-cue-work` |
| packets and bytes | as many packets as bytes of the ranges, and one more | `packet-index` |
| the reservation | its ranges beside bytes, shared packets and records; several sources; refused one byte short | `admitted-input` |
| a soundtrack alone | at 80 Mbit/s nothing of the picture is read; between short pictures one stretch, the same bytes written | `admitted-input` |
| the claim | the reservation is over it by one cost for each claimed range at most | `encode-inputs-admission-of` |
| kept after release | the records alone | `encode-inputs`, `shared-encode-work-producers` |

Inputs varied: the order, the number and the lengths of ranges and gaps; the reach; the codec's ranges; the tracks and sources;
the mode (copy or not) of a picture. The pieces of the torrent are stated to the containers and change nothing.

Not covered: the measured cost itself. It depends on the runtime and its allocator, and is stated in `design.md` with its method.

## 4. Rules and exit

Each new or changed expectation is `todo: "AC1"` and fails before the code: a union with no reach, ranges with no gap inside them,
or a reservation with no range counted. Fixtures whose subject is which packets are chosen keep their packets further apart than
458 bytes and pass before and after. Exit: `npm test`.
