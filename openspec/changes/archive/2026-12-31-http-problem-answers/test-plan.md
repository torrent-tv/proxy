# Test plan: every error of the proxy is a problem (proxy)

Issue torrent-tv/meta#574, stage 6, AC 6. Every test runs without a marker.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `server.js`, `routes/`, `services/server/http-responses.js`, `byte-range-reply.js`, `direct-body-room.js`, `transcode-session-files.js` | `http-problem-answers.test.js`, the files listed in `tasks.md` |
| `services/encode/Renditions.js`, `services/server/SegmentServing.js`, `services/media/SubtitleOrchestrator.js`, `ContainerOrchestrator.js`, `ChapterOrchestrator.js`, the log lines with text of a request | `unexpected-error-details.test.js` |
| `routes/api/sources/files/get.js`, `services/torrent/worker/`, `services/encode/EncodeRuns.js`, `services/media/probe-packets.js`, `ProbeRequests.js`, `container/`, `tracks/` | `words-of-the-proxy.test.js`, `run-refusal-names-reason.test.js`, `probe-requests.test.js`, `probe-packets.test.js`, `media-formats.test.js`, `media-formats-ffprobe.test.js` |
| `services/torrent/PlaybackResolution.js`, `services/media/ProbeRequests.js`, `MediaReadRequests.js`, `playback-planner.js`, `services/encode/EncodeInputs.js`, their joins in `server.js` | `scan-ended-unexpectedly.test.js`, `playback-resolution.test.js`, `words-of-the-proxy.test.js`, `probe-requests.test.js`, `encode-inputs.test.js` |
| `services/transport/data-channel-handler.js` | `contract-messages-data-channel.test.js`, `data-channel-body-room.test.js` |

Depth: high for the names (the page changes the proxy or the viewing by them) and for the message of an unexpected error (it leaves the host).

## 2. Levels and command

Routes over stand-ins in an app of Fastify, by `inject` and once over a socket; the sources read as text. No torrent, no encoder. `server.js` is not started: its routes are read from its text and compared with those of `support/all-routes.js`.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

### The shared check

A test gets an answer of a route in three ways, and there is no one app they share:

1. an app of Fastify made in the test file. `support/refuse-plain-errors.cjs`, loaded by `refuse-torrent.cjs`, hears of each on Fastify's channel `fastify.initialization` and fails the file when one of 400 or more is no problem;
2. `support/fastify-reply.js`, which checks through `checkedReply`;
3. a reply written in the test file, wrapped in `checkedReply` (`helpers/problem-answers.js`) in the files that reach an error.

Way 1 is on (`IS_REFUSED`). A test of its own shows that it finds a plain error.

## 3. Cases

1. The list of routes equals that of `server.js`; each with a request it refuses; `HEAD` of each `GET`; a reader of `/encode-input` from another machine.
2. No route, another method, an address that cannot be decoded, a parameter one character over Fastify's limit of 100, a body of another type.
3. An error thrown with no status, 200, 700 and 503, and a thrown text; the same in nine routes, eight of which catch it themselves, each once without a status and once with 503. The message is once in the log and not in the answer.
   The bounds of a stated status; the level and the stack of the line; a name from the request with a control character; the plan of a source or a file that is not there.
4. Health: three members beside the problem. 416 with `Content-Range`. Length and type over a socket, for `GET` and `HEAD`.
5. Each name in each place of the table in `http-errors`; 410; 503 with `Retry-After`.
6. The sources: no literal status of an error (the command of AC 6), no computed one, none set on the raw answer, outside `http-responses.js`.
7. The data channel: each refusal of its own, the memory one with its name; the message behind a 502 escaped in its line.
8. The preparation of a quality, of one whose first output has gone and of a soundtrack, and the serving of a header and of a piece, each ending in an unexpected error; an error of the file system, which has a `code` too; five refusals of the proxy's own.
   The same for a subtitle file, a playback plan (its bytes cannot be read, ffprobe cannot be started) and the chapters of the page's store; two refusals of a subtitle file and one of damaged chapters keep their words.
   The input of a session: an unexpected error, a refusal, a result with a message and one without, in the 500 of a file and in the progress. The lines of a subtitle track: an unexpected error and a statement of the reader.
9. A source key with the end of a line in two lines of the log; an output, a request, a viewer, the reason of a failed input or start, and the errors around a copied stretch and the support of a completion, each with the end of a line, in one line; the sources: no line writes the name of a viewer, by any variable, or `logReason` as it came. The line of `server.js` about failed chapters, run by `support/server-joins.js`.
10. A plain error with a path of the host, thrown by the torrent client, by each reader (tracks, media information, packets, chapters, a subtitle file, a track's lines), by the probe and by the preparation of an input, is in the log and in no answer and no store.
    An error of the torrent client and the refusal of metadata are sent by the statement of the torrents' thread, taken from its source, cloned and built again.
    The refusal of a `.torrent` file keeps its words. A plan whose reading failed has the line of the reading alone.
11. An encoder that exits with 1 after printing a path: the file, a quality, a soundtrack and the progress. One whose input stopped keeps the proxy's words.
    What is kept of each end of a run: not started, exited, input gone, a piece and the last piece not published (an unexpected error, a statement, no error), complete. The refusal of an incomplete piece is a statement.
12. ffprobe: four errors of the file (fixed sentence, one probe for two plans); a signal, eighteen addresses that failed, three readings cut short, refused options, an error without the address and a plain error (two plans, two probes); a probe given up. The texts are those of the bundled ffprobe against a server on this machine; seven are the words of the C library for the errors of a connection.
13. Statements that keep their words: nine damaged files, one per reader and kind of reading, and a subtitle file; the sources of the readers hold no sentence about a file in a plain `Error`, beside a list of those that state nothing of the file.
14. A probe that ended unexpectedly, over the statements of `server.js` that join its readers (`support/film-joins.js`; ffprobe and the torrent are stand-ins). A signal and bytes in part: three maps over five pieces of two outputs, one start.
    Then a new plan or the arrival of bytes, each with a scan that fails again (one start each) and with a whole one (the pieces of both outputs without a new map; the encoder's input). A plan that needs the scan itself; bytes of another file; a damaged film, which nothing starts again.
    A plan whose declarations could not be read starts ffprobe once, for each unexpected end of case 12. The zones of the pass are held for an unexpected end and not for a statement.
15. The lines about a table of keyframes, a walk of subtitles, a track of the walk and a repeated probe, each with the end of a line in the message and in the text beside it that the page or the torrent gives.
16. The owner of the probes alone, each end given by the check: an ask, bytes during a run, a plan of another file, a plan after an end of each other kind, and who is told of another answer, once. The inputs of an encoder told of it: by the file of the picture and of the sound, during a preparation, after a statement, withdrawn.
    A waited plan read twice and the proxy's own reading of the declarations ask for no new plan. The name of a film in each line about its table of keyframes.

Not covered: the answer of Fastify's `clientErrorHandler` to a message that is no HTTP request (a limit in the spec); that `server.js` gives the handlers to Fastify is read from its text and not run.

## 4. Rules and exit

Every new or changed test failed before the change, for a content type or a member that is not there. Exit: `npm test`.
