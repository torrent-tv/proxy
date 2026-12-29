# Tasks: a file is read as a picture or sound format, or not at all

Issue torrent-tv/meta#588, acceptance criterion 7.

- [x] 1. Tests. With the real ffprobe the proxy chooses and a local HTTP server
      that counts requests: a DASH, an HLS and a concat list, each naming a second
      address, are refused and only the file itself is asked for. A media file
      named with a wrong extension, and MOV files beginning with `free` and `wide`,
      give the same records as without the list. The generated formats that play
      today still play. The refusal's sentence, its fallback, and that another
      ffprobe error is unchanged. `-f` before each `-i` of an original-input run
      with one and two files, directly and through `cache:`; `-avoid_negative_ts`
      still an output option; an input without `demuxer` throws.
- [x] 2. `demuxer` added to the hand-built inputs of the ten test files named in
      `design.md`, "Compared with today".
- [x] 3. `services/media/ffprobe-formats.js` with the list and why each group is
      in it; `probe-packets.js` passes it and words the refusal.
- [x] 4. `demuxer` stated by `AviContainer` and `MatroskaContainer`;
      `source-command.js` names it for each input and finds the output's `-f` with
      `lastIndexOf`.
- [x] 5. `docs/container-architecture.md` (which formats are read, who names them),
      `docs/layout.md` (the new file), `docs/logs.md` (the line).
- [x] 6. A patch changeset, this change archived.
- [ ] 7. Release to npm and the add-on; the proxy runs healthy on Home Assistant
      and a real film plays.
