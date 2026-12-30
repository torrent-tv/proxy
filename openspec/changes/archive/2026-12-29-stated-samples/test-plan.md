# Test plan: an MP4's samples are read by runs

Issue torrent-tv/meta#588, rows 5 to 9 of its table. AC1: a stated count is refused or costs
in proportion to the bytes held. AC2: valid files are read as before. AC3: the answer and the
log line of a refusal. The other criteria of the issue belong to its other changes and to the
release.

## Scope and risk

1. In scope: the files of `design.md`, "Files".
2. Out of scope: `mp4-chapters.js`, `sidx` and `stz2` (`design.md`, "Where the numbers go").
3. Risk. High: the doubles of a sample computed inside a run, the packets an interval begins and
   ends with, a fragment rolled back, the samples of a text that share bytes, what a forgotten
   source leaves admitted. Low: the texts of the refusals. Nothing starts a torrent: every input
   is bytes built by the test.

## Levels and command

All tests are `node:test` unit tests in `test/no-torrent/`:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

The files are built by one helper, `helpers/mp4-samples.js`: tables and fragments from the values
stated, a file whose unwritten bytes are filler, an index memory with a limit. The limit (1 MiB in
most tests) ends a read that believes a count before it takes the memory.

Assertions are on memory asked for, reads, questions and refusals. Two tests measure time, both on
keyframe times from the tables, with `helpers/packet-growth.js` as in the change
`linear-packet-reading`: on `a9053e05` (Node 24.23.0, Apple M5 Pro, 2026-12-28) their ratios were
234 and 556, required below 64.

## Cases

Files are under `test/no-torrent/`, without `.test.js`. New tests are marked with their criterion
and fail on `a9053e05`; those of the last column pass there and pin what stays.

| Section of `design.md` | File | Fails today | Pins |
|---|---|---|---|
| 1 tables | `mp4-sample-table-refusals` | AC3: each table with more entries stated than held, each count that disagrees, a sum of sizes and an address past the file, all with both numbers; `media-read-failed` and its log line, for a picture and a text track. AC1: times past the safe integers | the order of `stsc` and `stss`; the tables of the checks agree as they stand |
| 2 runs | `mp4-stated-samples` | AC1: memory of 1e7 samples in one chunk, with one composition offset, in 2000 chunks; MP3 dependencies in pages | packets read after `dispose` |
| 2 interval | `mp4-stated-samples` | AC1: 1e9 packets in 1e6 bytes, one packet more than the bytes, fragments; ranges without packets built | as many packets as bytes |
| 2 keyframe times | `mp4-stated-samples` | AC1: the whole memory asked for first, other work between slices, too little memory, a source forgotten | |
| 2 readers | `segment-inputs`, `admitted-input`, `subtitle-packet-demand` | AC1: planning builds no packet; PCM asks for packets once the ranges are held; a cue read stops at the first packet not held | |
| 2 cue work | `mp4-cue-work` | AC1: one text at two times; the samples looked at follow those read | the work left of 200 generated films, counted sample by sample |
| 3 fragments | `mp4-stated-samples` | AC1: one run of 1e7, a hundred runs of 1e5, the rate of a first run of 1e7; a count unlike its fields, a run past the file or past the safe integers, refused with only the `moof` asked for | the last byte and the last safe tick; a run past its media data box |
| 4 keyframe times | `mp4-stated-samples` | AC1: time, `n` entries of `n` samples, `stts` and `ctts` | |
| 5 text | `mp4-text-samples` | AC1: beyond twice the bytes covered (one byte apart, one sample more, a fragment, a box without text, two-byte samples of one chunk), past the file, another text track still read, the questions of a walk. AC2: at twice, a cue for each sample from the walk, the bytes read. AC3: one log line | at twice, the cues from the packets; the layouts accepted by the table of section 5 |
| all | `mp4-generated-samples` | AC2: shared texts give a cue each; count, bytes, `eachPacket` and `packetRuns` agree with `packets` | packets, bounds, keyframes, intervals and walks of generated files |

## Cases of what the code adds to the design

Written after the code, so they were never red; each is proved by a mutant of the code it checks.

| What the code does | File | Checks |
|---|---|---|
| `prepareAudioDependencies` goes by runs | `mp4-stated-samples` | 100 generated soundtracks: the packets of the interval and the one before it are prepared, and no other; an interval with more packets than bytes reads nothing, one with as many has every dependency |
| `cueWorkOf` states bytes without the codec's header | `preparation-reads` | the header is among the ranges published and not among those of the cue work |
| the walk goes on to the next text track | `mp4-text-samples` | tracks 3 and 5 refused, 4 read; one line for each track and each reason over repeated walks, its name cut and escaped; none for bytes not arrived |
| one line per refused text track | `mp4-text-samples` | two refused tracks, two lines; a refusal without a message, none |
| an `stss` entry of 0 | `mp4-stated-samples` | the keyframe times are those of the other entries; a table of 0 alone has none |
| `SampleRuns` | `sample-runs` (new) | generated runs over three blocks against the list of their samples, cut back and filled again; blocks, memory asked for, given back and refused; pages of decoder dependencies |
| `subtractInclusive` | `byte-ranges` | 2000 generated inputs against a look at each byte |
| `decodeStart` of single records | `packet-index-search` | the earliest record that one of a stretch depends on |

The mutation pass over the changed code found these unchecked, and each has a case now:

| File | Checks |
|---|---|
| `mp4-sample-table-refusals` | one entry more than held; a chunk run at the chunk after the last, before the first or of no samples; a table box longer than the movie; a size table without its count; an unknown composition version; an edit list cut short; samples that fill the file to its last byte; a refusal gives back its memory |
| `mp4-stated-samples` | the one request for a table's memory; a fragment run without an address, or one byte outside its media data box; bounds, keyframe count and intervals without a look at each packet; keyframe times out of order, or past the time entries stated or held; sound before its edit, with a codec delay and without; soundtracks shown out of decode order and the first byte a transcoder is given |
| `mp4-text-samples` | samples that go back and forth between two texts; samples by number; one decision per track |
| `mp4-cue-work` | runs of many texts, chunks out of file order, on the bytes of another or in the middle of its texts |
| `mp4-generated-samples` | table entries of no samples; fragments whose first sample is no keyframe while the others are |

Found by the review of the pull request:

| File | Checks |
|---|---|
| `mp4-sample-table-refusals` | AC1, AC3, fails before the repair: samples of their own sizes that share bytes and state one byte more than the file, for a picture and for a sound, refused with both numbers and nothing kept admitted. AC2: samples that state exactly the file are read; a text track with such sizes leaves the film to its other tracks |
| `mp4-stated-samples` | AC1, AC3, fails before the repair: the runs of two fragments, each within the file, one byte past it together. AC2: exactly the file |
| `mp4-stated-samples` | AC1, fails before the fix: a `ctts` of 0, 4, 7 or 12 bytes (no count, or half an entry) gives the keyframe times of a file without one, an `stts` of as many gives none, each before other tables and as the last box of the `moov` |
| `encode-inputs-admission-of` | its PCM stand-in states `packetBytes`, as `inputFor` does; no other stand-in of a converted PCM track lacks it |

Beside the track clock of `fix-mp4-empty-edit-keyframes`, which the runs share:

| File | Checks |
|---|---|
| `mp4-generated-samples` | the sync times of 400 generated tables, some with an empty edit and a media start, are to the bit the times of their packets |
| `mp4-packet-index` | a movie without a timescale keeps the media start in its sync times and leaves out the empty edit; its packets are refused |
| `subtitle-cue-walk` | a Matroska pass that fails is said once for each text track, is not run again for the next one, and pushes no line |

## The generated files

400 files each of tables, of tables that repeat chunks, and 800 of fragments, compared with a
reading sample by sample written from ISO/IEC 14496-12. Which packets an interval has follows the
rules `PacketIndex.inputFor` states on `89318af7`, applied by a look at every packet; a copied picture goes from sync record to
sync record in decode order, as `packet-reading` requires since torrent-tv/meta#604. 40 % of the pictures in tables are shown one
frame apart and out of decode order, so that times recur and a later picture comes before a sync sample; the tables tests count these
cases too. The three interval tests give the same answers on the code of `89318af7`. The file ends in 1.7 s on the machine above. The test counts the
answers it compared and fails when one kind was seen 10 times or fewer.

## Existing tests that change

As `design.md` lists them. Three points beside it:

1. `support/subtitle-prerequisite.js` gives the packets by runs, so 27 tests of
   `subtitle-readiness` and 27 of `progress-subtitle-prerequisite` fail until the code exists and
   are marked `AC1`. In the second file only the marks are added. Two tests of
   `preparation-reads` are marked for the same reason.
2. The PCM stand-in of `admitted-input` states `packetBytes`, which the new code may read alone.
3. `subtitle-cue-walk` reads a built MP4 through the real container, where its stand-in gave a plain list of samples. The
   sample of no bytes is checked with all of the file held too: with nothing held no run of the tables is asked for it.

4. `sample-runs` asks for the keyframe at a time by `firstAtTime` and compares its place with the first in decode order, also where a
   run holds the time twice and where runs go back in time.

## How the specification is read

1. A text track whose samples are together more than the file is refused by itself (section 5 and
   the spec), not with the film (the last check of section 1).
2. The walk of a film gives the cues of its other text tracks when one is refused. Today
   `warmSubtitleCues` (`SubtitleCues.js`) ends at the first track that throws.
3. The refusals with two numbers are those that compare two; the order of `stsc` and `stss` is
   asserted only as a refusal.
4. `runs` of `cuePackets` is the function `packetRuns` of the input, called by the reader.

## Exit

The full command in CI. After the implementation the marks are removed and every test above passes.
