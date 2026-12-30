# http-errors Specification

## Purpose

Every error the proxy's HTTP server answers is a problem of RFC 9457 (`contract/problem.js`), and the message of an
error nobody expected does not leave the host in it.

## Requirements

### Requirement: Every error of the proxy's HTTP server is a problem

An answer of 400 or more SHALL have the content type `application/problem+json` and the body `problem(status, details)` of `contract/problem.js`, its `status` equal to that of the answer.
This holds for each route, for an unknown route (404), for a body Fastify refuses, for an error thrown in a route and for an address the router cannot read
(400) or whose parameter is too long (414), which Fastify answers through its option `frameworkErrors`, past the error handler and the hooks. `HEAD` SHALL be answered with the headers of `GET` and
no body. `416` SHALL keep `Content-Range: bytes */<length>`, `503` of a file `Retry-After`, `411` and a refused body `Connection: close`.

No answer SHALL have `error`, `outcome`, `code`, `kind`, `terminal` or `retryable`. What the proxy says about the failure is `detail`; whether the same request may
be repeated is `canRetry`.

Limit: a message that is no HTTP request, which Node refuses before there is a request, is answered by Fastify's `clientErrorHandler` in its own form.

#### Scenario: Each route (AC 6)
- **WHEN** each route the proxy registers gets a request it refuses, by `GET` or `POST`, and by `HEAD` where there is a `GET`
- **THEN** the status is as before and the answer is a problem of that status; to `HEAD` without a body

#### Scenario: An address without a route (AC 6)
- **WHEN** `/none`, a known path with another method, `/transcode/%zz/index.m3u8` or a parameter of 101 characters is asked for
- **THEN** the answer is 404, 404, 400 or 414, a problem each time

#### Scenario: A range outside the file (AC 6)
- **WHEN** `bytes=10-` of a file of 10 bytes is asked for
- **THEN** the answer is 416, a problem, with `Content-Range: bytes */10`

### Requirement: One function writes an error

`replyProblem(reply, status, details)` of `services/server/http-responses.js` SHALL be the only place in `server.js`, `routes/` and `services/` that sets a status of 400 or more on an answer of Fastify, computed ones included.
`installProblemAnswers(app, { logger })` SHALL set the error handler and the handler of unknown routes, and `answerFrameworkError(error, request, reply)` SHALL be the `frameworkErrors` of the server.

#### Scenario: A status set by hand (AC 6)
- **WHEN** a route answers `reply.code(404)` or `reply.code(result.status)` itself
- **THEN** a check of the sources fails with the file

### Requirement: The message of an unexpected error is in the log alone

Words SHALL reach an answer, or a store that a page reads, only when the proxy marked them as its own statement where it made them. Everything unmarked is unexpected, whatever its class, its `code` or its place: an error of a reader's code, of the file system,
of the torrent client, and every word a child process prints. A mark SHALL survive the way between the thread of the torrents and the main one. An unexpected error is answered with a fixed sentence or a code. Its message SHALL be written to the log once by the one who answers and SHALL NOT be in the answer. The status SHALL be the one the error states when it is
a whole number from 400 to 599, otherwise 500. `canRetry` of a playback plan (`true`) and of the preparation of a quality or a soundtrack (`false`) SHALL stay. A source refused by the registry SHALL be
answered so, with the line `source refused: <message>` as its only one. What the proxy states itself as a result (a file that has no cover, metadata that could not be loaded, an input that failed for good) SHALL stay in `detail`. In a playback plan an error with `canRetry` false is such a statement, and its message SHALL be in `detail`; the message of any other SHALL be in the log alone. An error in the preparation of a quality or a soundtrack for one of its files, or in the serving of a file, SHALL be answered with a sentence that says what could not be made and nothing more:
`Could not prepare the quality variant.` and `Could not prepare the audio rendition.` (503), `Could not serve <file>.` (500). An error with `code` `OUTPUT_UNAVAILABLE`, `OUTPUT_NO_CAPACITY`, `TRANSCODE_DISABLED` or `MEDIA_BYTES_UNAVAILABLE`, or with `canRetry` false, is marked so as the proxy's own refusal: its message SHALL follow the sentence, after a colon.
The same holds for what is read of a file. An unexpected error in the reading of a subtitle file SHALL be answered with 422 and `Could not read the subtitle file.`; an unexpected error in the reading of a film (its bytes could not be read, ffprobe could not be started or could not read its input) SHALL give a playback plan's `detail` as `Failed to prepare playback plan.` and SHALL leave only its code, `media-read-failed` or `chapter-request-failed`, as the `reason` of the chapters in the store of the page. What the reader states of the file itself (a format, a size, a damaged structure) SHALL be marked at the place that finds it and SHALL keep its words in both.
Metadata that could not be loaded SHALL be answered with 502 and `Could not load torrent metadata.`, and one line of the log SHALL name the source with the message. The refusal of metadata that disagrees with its hashes is a statement: its message SHALL follow the sentence, after a colon.
An encoder that could not be started or ended with an error SHALL be `ffmpeg failed for this transcode session.` in the 500 of a session's file, in the `detail` of the preparation of a quality or a soundtrack and in `error` of the progress; what it printed SHALL be in the lines of the log alone.
What the proxy says of an encoder's end itself (its input stopped, a closed piece has incomplete media) SHALL keep its words.
An unexpected error in the preparation of an encoder's input SHALL be `input-preparation-failed: Could not prepare the input.` in the 500 of a session's file and in `error` of its progress; an input that ended without a message SHALL be its code alone in both.
The line of such an error SHALL name the output and the quality, the track or the file. A message, and a text of a request (a source key, a viewer's name, a reason), SHALL be written into a line with its control characters as escapes; the stack follows on lines of its own.

#### Scenario: An error thrown in a route (AC 6)
- **WHEN** a route throws an error with a path of the host in its message
- **THEN** the answer is a problem of 500 without the message, and one line of the log has it

#### Scenario: A quality that could not be prepared (AC 6)
- **WHEN** a file of a quality is asked for and its preparation throws an error with a path of the host in its message
- **THEN** the answer is a problem of 503 with `Could not prepare the quality variant.` and `Retry-After`, and one line of the log has the message with the output and the height

#### Scenario: A file that could not be read (AC 6)
- **WHEN** the reading of a subtitle file, or of a film for its plan or its chapters, throws an error with a path of the host in its message
- **THEN** neither the answer nor the store of the page has the message, and the log has it with its control characters as escapes

#### Scenario: An unmarked error in a reader (AC 6)
- **WHEN** a reader of a container, of subtitles or of chapters, a probe, the preparation of an input or the torrent client throws a plain `Error` with a path of the host in its message
- **THEN** the message is in the log and in no answer and no store

#### Scenario: Metadata that could not be loaded (AC 6)
- **WHEN** the torrent client ends in `ENOSPC` with a path of the host in its message
- **THEN** the answer is a problem of 502 with `Could not load torrent metadata.`, and one line of the log has the message

#### Scenario: An encoder that failed (AC 6)
- **WHEN** ffmpeg prints a path of the host and exits with 1
- **THEN** the file, the preparation of a quality and of a soundtrack and the progress say `ffmpeg failed for this transcode session.`, and the log has what it printed

#### Scenario: A refusal of the proxy's own (AC 6)
- **WHEN** the preparation ends in `MEDIA_BYTES_UNAVAILABLE`
- **THEN** `detail` is `Could not prepare the quality variant: <message>`

### Requirement: Each name is answered where it is meant

| Name | Where | Further members |
|---|---|---|
| `output-unavailable` | the start of a session, the file and the preparation of a quality when no output suits the viewer | `reason`, `figures` |
| `no-capacity` | the start of a session, its progress, a source and a request body when this proxy has no place | `reason`, `figures` |
| `assignment-lost` | the file of a quality whose output has gone, or whose stored piece went meanwhile | `reason` |

The status is 409 each time. The start of a session for a forgotten source SHALL be a 410 without a name and with `canRetry: false`; `/media` SHALL answer bytes that have not arrived with a 409 without a name, and tell the proxy the range as before.

#### Scenario: Another proxy is asked (AC 6)
- **WHEN** a session cannot be started because no encoder has a place
- **THEN** the answer is 409, `no-capacity`, with `reason` and `figures`

### Requirement: The health answers keep their members

`GET /health` and `/healthz` of a proxy that cannot serve SHALL be answered `503` with a problem that also has `ok: false`, `reason` and `version`. A `200` SHALL be as before.

#### Scenario: The torrent worker has stopped (AC 6)
- **WHEN** `/healthz` is asked
- **THEN** the answer is a problem of 503 with `ok: false`, the reason and the version
