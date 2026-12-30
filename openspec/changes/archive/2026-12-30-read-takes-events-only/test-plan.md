# Test plan: `read` takes events only (contract)

Issue torrent-tv/meta#574, stage 5, AC 5.5. New and changed tests are marked `todo` with their AC, save those that section 3 names.

## 1. Scope and risk

`contract/envelope.js`, the option `legacy` of `read`: `test/no-torrent/contract-envelope.test.js`.

Out of scope: the documents; the other meanings of the word in `services/` and `bin/`, which `tasks.md` names.

Risk is low: no caller passes the option after `questions-in-stores`.

## 2. Levels and commands

Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/contract-envelope.test.js`.

## 3. Cases

1. A kind in its old form is refused with `type`, with the option passed and without.
2. No `.js` file of `contract/` names `legacy` (the changelog may).
3. Passing before and after: "what is no JSON object ..." no longer passes the option, and the helper no longer looks for a `legacy` result.

Removed, because what it checked goes: "a kind in its old form is returned whole when it is listed, and is a bad type when it is not", replaced
by the first case.

## 4. Rules and exit

Both new tests fail while `read` has the option. Exit: `npm test`.
