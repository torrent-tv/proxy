# Proposal: one form of an error answer (contract)

Issue: torrent-tv/meta#574, stage 6, acceptance criterion 6 (the contract's part). The proxy's answers are the change
`http-problem-answers`; the server and the page use this module from their own repository.

## Why

An error answer has no form of its own. The page reads `outcome`, `code`, `terminal`, `retryable`, `canRetry` and `error` from it
in several places, each with its own checks, and takes an answer of nginx, which is HTML, for one of the proxy without a word.

What the viewer gets: the page takes the same step for the same refusal wherever it meets it (another proxy, a new viewing), and
an answer it cannot read does not stop it.

## What changes

- A new module `contract/problem.js`: `problem`, `readProblem`, `PROBLEMS` and two limits. The form is RFC 9457.
- It is in `exports` and `files` of `contract/package.json`, and in `files` of `package.json`: the proxy ships the contract's files
  one by one.

## The names

Only a value that a reader compares has a name. Readers were searched in the server's `origin/main` (8aed0b41), `public/`, in the
proxy, and in what FFmpeg and ffprobe do with an answer.

| Old value | Name | Reader |
|---|---|---|
| `outcome: "output-unavailable"` | `output-unavailable` | `public/domain/proxy-outcome.js` `outcomeOf`; `torrent-session.js` `prepareQualityVariant` and the start of a session |
| `outcome: "assignment-lost"` | `assignment-lost` | `proxy-outcome.js` `outcomeOf`; `loading.js:9024` through it |
| `outcome: "no-capacity"` | `no-capacity` | `torrent-session.js`: registration, the start of a session, progress |

Values that get no name:

| Old value | Becomes | Why |
|---|---|---|
| `terminal: true`, `retryable: false` (410 of a session's start) | `canRetry: false` | `torrent-session.js:906,1381` reads only whether to ask again |
| `code: "REQUEST_OBSOLETE"` (409 of a session's start) | `canRetry: false` | no reader in `public/` |
| `reason: "request-obsolete"` (409 of a segment) | `reason` | shown and logged by `webrtc-hls-loader.js`, compared by nobody; `canRetry` decides |
| `code` of a playback plan (`media-read-failed`, `media-probe-no-tracks`) | `canRetry` | `torrent-session.js:640` copies it to the error; no comparison is with one of the proxy's codes |
| `code: "SOURCE_READER_UNAVAILABLE"` (500 of `/stream`) | `canRetry: false` | no reader |
| `kind: "needs-ranges"`, `ranges` (409 of `/media`) | nothing | the client is ffprobe (`services/media/probe-packets.js`), which cannot be changed and reads the status alone; the proxy learns the ranges from the route's `onMissing` (`ProbeRequests.needs`), not from the body |
| the text `HLS playlist is still warming up` | nothing | `torrent-session.js` compares it; no code of the proxy writes it |
| `ok`, `reason`, `version` of the health answers | the same members | read by the deploy checks |

FFmpeg reads the status of an answer too: `services/encode/EncodeRuns.js:131` finds `Server returned 5` in its messages.

## Impact

- Code: `contract/problem.js`, `contract/package.json`, `package.json`. Nothing uses the module yet.
