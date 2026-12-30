# Delivery trace packaging compatibility (AC-5)

## Scope and risk

The exact package file and export allowlists in `test/no-torrent/contract-document.test.js` cover the contract package and the proxy's contract files. `test/no-torrent/install-native-package.test.js` covers the root package entries and explicitly shipped scripts. Packaging is high risk: omitted delivery trace modules or the replay script make replay unavailable to package consumers, while unintended extra files expand the package. Product code and neighboring tests are out of scope; their behavior is covered by the existing delivery trace plans. No torrent startup or playback behavior is changed.

## Types and levels

Package integration: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/contract-document.test.js test/no-torrent/install-native-package.test.js`, with Node 24.22.2 and npm 11.19.1. Both files read manifests or package contents; `npm pack --dry-run --ignore-scripts` cannot run package lifecycle scripts. No browser or live torrent is needed. Full CI exit remains `npm test`, not run locally for this focused compatibility change.

## Cases

AC-5: exact contract pack contents include both delivery trace modules, and proxy pack contains the same contract files; exact contract exports include both module mappings; root files entries include both contract files and delivery replay script; exact script entries include installer and both replay scripts. Each exact equality also rejects unexpected additional entries and missing earlier entries. Empty or extra sets are rejected by equality. Runtime replay semantics are outside this packaging-only scope and covered separately.

## Rules and exit

Mark the four changed assertions TODO AC-5. On the old package base the focused command must report all four TODO failures from the missing specified entries. On the reviewed product overlay, remove only those markers and require all focused tests to pass. Tests use bounded subprocesses and no torrent/network; unchanged tests retain their existing safeguards. CI runs `npm test` for final exit.
