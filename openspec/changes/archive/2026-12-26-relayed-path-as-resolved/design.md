# Design: relayed-path-as-resolved

1. `isValidRequestPath(path)`, after its present conditions, also requires
   `PATH_ALLOWLIST_RE.test(new URL(`http://127.0.0.1${path}`).pathname)`. It is the parser `fetch` uses, and the in-process call
   parses alike (light-my-request `lib/parse-url.js`), so the guard decides on what the guarded call acts on ("Process", rule 2,
   of the project). The text's conditions come first, so `path` is a string that starts with `/api/`, `/stream`, `/transcode/`
   or `/health`, and such an address always parses. Its comment says why both are checked.
2. Not chosen: refusing `%2e` in the text. It repeats a part of the parser's rules, and a file name may hold an encoded dot.
3. The refusal is today's: 400, "Invalid request path.", before any call.
4. The page's own paths do not change: `encodeURIComponent` never writes `%2e`, and a path that resolves to an allowed route passes as before.
5. Changeset for `@torrent-tv/proxy`, e.g. "A page can no longer reach the proxy's internal addresses with a specially written path."
