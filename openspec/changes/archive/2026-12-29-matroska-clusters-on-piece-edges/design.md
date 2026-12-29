# Design: Matroska clusters on the edges of arrived pieces

`searchForClusters` in `services/media/container/matroska-clusters.js`. `state.scanned` holds the positions already looked at
as the first byte of an id. The search takes the stretches of a downloaded run that are not in it.

## Causes

1. The bytes read end where the unsearched stretch ends. An id of 4 bytes that begins in the last 3 of them ends in
   searched bytes and is not seen, and the stretch is then marked as searched. This is the order in which the bytes behind
   the id's first ones arrive first.
2. A stretch shorter than the id ends the search of its whole run (`break`). Such a stretch is left where the run ended
   before, within the 11 bytes held back for a header, once a known cluster covers a part of them. All unsearched
   bytes behind it wait, in this pass and in every later one.

## Repair

- The bytes read for a stretch `[start, end]` go up to 3 bytes (`idLength - 1`) past it, and no further than the run. Only
  positions of the stretch are looked at. An id cannot begin before a known cluster and end inside its id: no beginning
  of `1F 43 B6 75` is also its end.
- The search of a run ends only where no whole id fits before the run's end: `start + idLength - 1 > to`.
- The positions held back for a header cut by the end of the run are the last 11 (`MAX_HEADER_BYTES - 1`) of the run,
  whichever stretch they lie in; today they are held back only when the stretch itself ends there. A run that ends with
  the segment holds nothing back, as now. A portion that ends among these positions does not mark them either.

Each stretch costs at most 3 bytes more. The work stays in proportion to the held bytes and the stretches.

## Results

For a file whose bytes arrive in one piece, or from the beginning on, the same clusters as before. Otherwise more
clusters are found. None is found that the check refuses.

## Log

No new line: the walk's line already counts the clusters known.
