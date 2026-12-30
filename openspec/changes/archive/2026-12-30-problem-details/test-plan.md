# Test plan: one form of an error answer (contract)

Issue torrent-tv/meta#574, stage 6, AC 6. Every test runs without a marker.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/problem.js`, `contract/package.json`, `package.json` | `test/no-torrent/contract-problem.test.js`; the lists of the shipped files in `contract-document.test.js` and `install-native-package.test.js` |

Out of scope: who writes and reads a problem (`http-problem-answers`; the server repository).

Depth: `readProblem` is high risk, its input is not trusted. `problem` and the list are high risk, both repositories depend on their exact form.

## 2. Level and command

Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/contract-problem.test.js`.

## 3. Cases

1. Writing: every status of RFC 9110 and RFC 6585 from 400; 499, 520, 599; no details; each name, with the order of the members; a member that would replace
   the title or the status; names that are not in the list, `toString` among them.
2. The list: exactly the three names with type and title; frozen, each entry too.
3. Reading: what `problem` wrote; the content type with parameters and other case, and eight that are another; text that is no JSON object, deep nesting among it; another status in the body;
   each member with a wrong type; members of the old form; a missing title; each text at its limit and one past it; the body at its limit and one past it.
   The content type and the figures of both limits.
4. Shipping: no import but of the package itself; both manifests, whose exact lists `contract-document.test.js` and `install-native-package.test.js` hold.

Not covered: that the server takes 2 000 characters of one line of the page's log; that figure is in the server repository.

## 4. Rules and exit

Before the code existed every test failed with `contract/problem.js is not there`, the one of the manifests with the missing entry of `exports`. Exit: `npm test`.
