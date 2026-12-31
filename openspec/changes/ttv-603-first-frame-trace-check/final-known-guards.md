# #603 final known acceptance guards

These are only the original observed blockers and their precise independent
controls. They clarify the preceding review appendices; no new scope.

1. Operation eligibility/occurrence uses the exact current attempt,
   consumer and seek identity independently of one another, even when
   revision and generation coincide. An old operation's successful terminal
   is not current completion merely because other coordinates match.
   For each mismatched coordinate, keep the same independently due
   current row in the scenario, supply only the old completion, and require
   its current occurrence to remain missing/unknown with a row-specific
   diagnostic. Rejecting a stale graph edge alone is insufficient. A valid
   explicitly witnessed retained current attachment remains a separate proof.
2. When two predecessor finishes can be strictly ordered on one owner and
   the same continuous epoch, the uniquely later one is the actual last
   predecessor even without browser-clock bounds. Do not retain false
   alternatives solely because the projection to browser time is unavailable.
   Cross-epoch or genuinely incomparable finishes remain alternatives
   unless exact independently witnessed bounds resolve their order.
3. For the same-source conflicting-slot test, the original ordinary event
   has `at: 200` with no `observedAt` (availability therefore 200); a
   contradictory copy of that slot has `at: 200, observedAt: 260`.
   A cut strictly between 200 and 260 retains the original admissible
   observation and exactly its earlier facts. The later contradiction is
   recorded retrospectively. Absence of `observedAt` on the original
   does not invalidate its established availability or permit the late
   copy to erase it.
4. The independent allocation witness must reflect the released browser
   B1 allocation predecessor relation to B4.alloc
   (`server@cdd357b6:public/domain/torrent-session.js:819–827`).
   Supply that actual B1 anchor and its exact current scope, then delete
   the entire B4.alloc operation while leaving B1 intact. Require
   `missing-operation` naming B4.alloc itself; a generic
   missing-predecessor diagnostic or substituted C2 witness does not
   demonstrate this guard. Allocation is not the independent B4.seek row.
5. A capture declared `mode: partial` remains partial even if its own
   file contains a valid natural stream begin and matching end/high-water.
   In the positive regression control, browser is explicitly partial,
   proxy is a clean complete independent stream, and browser begin/end
   rows are retained and valid. Require `missing-capture-boundary`
   identifying the browser owner and no upgrade to complete logging.
   The clean proxy or unrelated capture error cannot substitute for that
   browser-specific verdict.

The existing runtime orphan-handler verification already has a positive
in-memory case; no artificial public injection or mutation seam is required.
Keep all previously protected tests and the published #601 completion gate.
