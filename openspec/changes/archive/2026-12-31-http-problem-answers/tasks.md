# Tasks: every error of the proxy is a problem (proxy)

Issue torrent-tv/meta#574, stage 6. One commit (changeset: proxy `minor`), after `problem-details`; it builds, runs and passes the repository's full command.

- [x] 1.1 `replyProblem`, `installProblemAnswers`, `answerFrameworkError` in `services/server/http-responses.js`; `server.js` installs them. AC 6.
- [x] 1.2 Every route and service answers through `replyProblem`, the computed status of `routes/api/subtitles/get.js` included. AC 6.
- [x] 1.3 `sendProblem` of `services/transport/data-channel-handler.js`. AC 6.
- [x] 1.4 Docs with the old form: `docs/browser-proxy-contract.md`, `docs/logs.md`, `docs/layout.md`, `README.md`.
- [x] 1.5 The proxy's own statements are marked where they are made: the readers of containers, subtitles and chapters, `formatRefusal`, the refusal of metadata (through the thread of the torrents). Everything unmarked is unexpected; an unexpected probe is begun again. AC 6.
- [x] 1.6 Archive this change in the same commit.

## Tests that change

The form alone, unless said: `actual-action-trace-review`, `assignments-hold-outputs`, `audio-warm-recorded`, `bencoded-values`, `byte-range-routes`, `container-work-tags`, `data-channel-body-room`, `delivery-trace-producers`, `direct-body-room`,
`failed-run-production-goes-on`, `input-copy-while-open`, `link-probe`, `metadata-refusal`, `no-disk-figure`, `opening-pre-adoption-plan`, `opening-stats-path-ownership`, `original-input`, `oshash`,
`output-allocation-wait`, `output-file-wait`, `progress-start-refusal`, `proxy-worker-shutdown`, `session-start-after-seek`, `shared-original-input-cuts`, `stated-duration-countable`.

What is expected changes too: `contract-messages-data-channel` (the message behind a 502), `source-refusal` and `opening-stats-intake` (the message of a refusal is in the log), `downloaded-media-route` (the ranges are told to the proxy and not to the reader).
`media-formats`, `media-formats-ffprobe` and `probe-packets` (the words of ffprobe are not in the message), `probe-requests` (an unexpected failure is kept until a plan of the file or bytes of it), `media-read-results` (a plain error of a reader has no message), `segment-serve-wiring` (the fault is named in the log).
`fragment-answer-in-process` changes its app and one answer of its own.

## Acceptance

| AC | Check |
|---|---|
| 6, the proxy's part | `http-problem-answers.test.js`; `unexpected-error-details.test.js`; `words-of-the-proxy.test.js`; `support/refuse-plain-errors.cjs` over every test file; the files above |
