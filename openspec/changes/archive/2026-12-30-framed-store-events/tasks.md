# Tasks: A long event of a file's store goes in frames (proxy)

Issue torrent-tv/meta#574, stage 4. One commit (changesets: contract `minor`, proxy `patch`); it builds, runs and passes `bash scripts/check.sh all`. It goes before `chapters-store`, the first
sender. No test starts a torrent: channels are fakes with a queue the test empties. "Design" is `design.md` of this change.

- [x] 1.1 `contract/envelope.js`: `FRAME_LAST`, `FRAME_EVENT`, the option `framed` of `read`. AC 4.1.
- [x] 1.2 `services/transport/data-channel-handler.js`: `encodeFrame` with `isEvent`; the flags by name there and in `handleBodyFrame`; the branch `material.sync` and the queue in `storesOn` with the wait before each message and `forget(subject)`, its end in `endStores`; `EVENT_FRAME_BYTES`
      with "chosen" and the line that measures it; the header comment (l.18-60). `material.sync` is not yet in `INBOUND_TYPES`: nobody would read it. AC 4.1.
- [x] 1.3 `docs/browser-proxy-contract.md`: the frame table and who may send bit 1; `docs/logs.md`: `[sync] framed`. AC 4.1.
- [x] 1.4 This change is archived in the same commit.

## Tests that change

`contract-envelope.test.js` (or the file that holds the `size` cases of `read`), `data-channel-frame.test.js` (the new bit), `data-channel-viewer-lifecycle.test.js` (new cases).

## Acceptance

| AC 4.1 | Check |
|---|---|
| 3 000 cues of 60 characters arrive whole | a store of the contract with 3 000 cues, its writer on the handler's connection; the frames, joined and read with `framed`, are the event, and a reader has 3 000 records |
| The framed events of a connection go one after another | two long events are given; no frame of the second is sent before the last of the first |
| A `seekAnswer` written during one arrives before its last frame | the fake channel holds its queue after the first frame; `viewing.sync` is sent; it stands before the last frame |
| A `seekAnswer` among thirty events just under 262 144 bytes | the fake channel empties its queue once for each step: never more than one of the thirty is handed over and not yet sent; `seekAnswer` stands right after the one that was |
| A store is left | three events of two stores wait, a fourth of the first has sent one frame: after `forget` of the first only the rest of the fourth and the events of the second are sent |
| Exactly 262 144 bytes and one more | one text message; frames |
| The channel closes between two frames | no further send, no promise left open, one line with `ended=closed` |
| `read` of a long text | without `framed`: `size`; with it: read up to 4 194 304 bytes, `size` above |
| A page sends bit 1 | `reason=frame`, as before |
