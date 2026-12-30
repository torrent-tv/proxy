# Design: memory-mappings-on-growth

1. `services/storage/memory-report.js`
   1. New pure function `mappingsAreDue({ anonymousBytes, sinceWalkMs, mostBrokenDownBytes, changeBytes, quietMs })`, beside
      `readingIsWorthWriting`: true when there was no walk yet (the caller has no height then and passes a figure that is not finite), when `sinceWalkMs >= quietMs`, when either figure is not finite, or
      when `anonymousBytes - mostBrokenDownBytes >= changeBytes`. No new number: both limits are the report's own.
   2. `startMemoryReport` keeps `{ at, mostBrokenDownBytes }` in place of `mappingsReadAt`; a walk sets `at` and raises the most. The comment
      above the condition is rewritten.
   3. `tick` returns at once while an earlier one runs; a flag set before its first statement and cleared in `finally`.
2. What is lost: a fall and a rise back to a height already broken down is broken down once a minute, not at once. A rise to a new
   height, which is what ends in the kernel's kill, is still broken down at once. While a reading takes longer than a second, the next begins
   at the first whole second after it.
3. Both callers (`bin/cli.js`, the torrent worker) have it: the policy is one (`test/no-torrent/memory-report-policy.test.js`).
4. Not chosen: no walk at all (the only reading that says which kind of mapping grows, meta#477); a walk in another thread (a thread for a diagnosis).
5. The file's comments say what the report costs; they are corrected with it. No page of `docs/` names the walk.
6. Changeset for `@torrent-tv/proxy`, e.g. "The proxy spends less of its computer's time on watching its own memory."
