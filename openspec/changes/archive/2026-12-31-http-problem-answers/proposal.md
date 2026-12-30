# Proposal: every error of the proxy is a problem (proxy)

Issue: torrent-tv/meta#574, stage 6, acceptance criterion 6 (the proxy's part). Needs the change `problem-details`, which has the table of names. The page that reads the new form
is released with this proxy: "No real users yet" (`AGENTS.md`, "Product rules").

## Why

80 lines of `routes/` and `services/` set the status of an error themselves (`git grep -nE "\.(code|status)\([45][0-9]{2}\)" -- routes services server.js`), each with a body of its own. Fastify answers an unknown route and a thrown error in a third form, with the
message of the error, which can hold a path of the viewer's host. `/encode-input` answers without a body.

What the viewer gets: the same refusal leads to the same step of the page, and nothing about the host of a proxy reaches a stranger's browser.

## What changes

- `services/server/http-responses.js`: `replyProblem`, `installProblemAnswers`, `answerFrameworkError`. All routes and services answer through the first; `server.js` installs the other two.
- `error` becomes `detail`; `outcome` becomes the name; `code`, `kind`, `ranges`, `terminal` and `retryable` go; `canRetry`, `reason`, `figures` and the members of the health answers stay.
- `sendProblem` of the data channel uses the contract's body. The title of a body refused for memory is that of `no-capacity`, and the message behind a 502 is in the log alone; until now it was the `detail`.
- The message of an unexpected error leaves the answer. Words reach an answer or a store only when the proxy marked them as its own statement where it made them; the words of ffmpeg and ffprobe are never such.

## Impact

- Modified requirements: `link-messages`, `request-body-room`, `playback-start-forecast`, `viewer-intents`, `read-media-formats`. New capability: `http-errors`.
- The deploy checks and the add-on's health check read `ok`, `version` and the status, which stay.
