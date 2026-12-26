# Design: judge a stretch at its end

## Where it occurs

The near window ends at the reported position plus 120 s. The page's limit, at most the same 120 s, counts from the position the forecast plays from, which is not before the first
picture. At position 0 the limit therefore reaches past the window by the first picture's time. In the saved logs 358 of 1,952 forecasts with a demand part
have it, by 0.033 to 0.084 s. A piece that starts in that gap (piece 30 of an even 4 s grid) belongs to the rest of the film, but
is asked for at once. The lines do not say which pieces are not made, so no hit in the field is shown.

`scheduleTail` gives a late piece beyond the limit two runs, to its own end and to the film's end. A piece before the limit had only the film's end:
`made - (film left - reserve)`, 200 - 596 for piece 30 made in 200 s, so 0. A late source piece there is already judged by its own end; only production was not.

## The rule

A piece must be in the page when playback reaches it. Playback that starts after w reaches a piece x seconds ahead at w + x. The piece is not in the page before it is made, so
`w >= made - x`. The film's end is a deadline only for what follows over the link. Both ends of a stretch are judged, as inside it the time a piece is made and
its x both change evenly.

- The page holds the piece: playback needs nothing from the proxy, so there is no deadline.
- The piece is at or beyond the limit: the runs of "A wait is not counted for the link once the page is full" stay.
- The film's last piece keeps the present deadline, the film's end less the reserve. With 4 s pieces and a reserve of 4 s it is the same moment.
- No limit stated: the same rule. The page states no limit only when its streams cannot be read, and then a page that still lacks a piece is normally refused.

The time of the piece itself on the link is not added, as for a late source piece before the limit, so a stop up to that time can be left (0.4 s in the scenes).
Taking the later of the piece's end less the reserve instead would let pieces longer than the reserve stop the film by the difference.

## The changed answers, derived

The page model (`stopSecondsOf`, each stream one piece at a time) gives the least wait after which more waiting makes the stops no shorter.

1. "a late piece the page already holds ...": the page holds 0 to 200 s, piece 40 (160 s) is made in 1,000 s. Without the check of what the page holds
   the rule would state 1000 - 160 = 840. The page needs that piece never, and the model needs 0. The answer stays 504 (1000 + 100 - 596); it was already longer than
   needed, and only a page that holds media past the near window, more than the limit lets it load, can meet it.
2. "the film's end that comes after a late piece before the limit ...": 8 s of link for a piece, the probe has the link for 700 s, piece 49 (196 s) is made in
   1,500 s. It is due at 196, so 1500 - 196 = 1304; the present 808 is 1500 + 808 - 1500. In the model piece 49 is in the page at 1,508 and the last at 2,308: a wait of 808 stops 904 s, 1,304 stops
   408 s, and the least, 204 s, needs 1,508. So 1,304 is right as far as it goes and 808 was wrong. The rest is the probe: the forecast
   does not count what the page opens itself for a wait. Without the probe the film's end gives 1500 + 808 - 800 = 1508, which is what the model needs.
3. "... a page that states no limit waits for them too": piece 99 (396 s) is made at 150 + 480 = 630, so 630 - 396 = 234; the present 34 is 630 - 596. In the model a wait of 34 stops
   201 s, 234 stops 1 s, and 235 is needed, the piece's own second on the link more.

## Numbers

Drawn scenes in which the case occurs (tasks, AC-4), 1,440 with six seeds: 317 stop longer than the least plus one piece of each track, 70.1 s at most, none with the rule; no wait is over 2.5 s longer than needed, before
or after. The generator of `keep-every-link-reading`, section 10, 854 scenes with limits as the page states: no answer changes. Its limits set to 121 to 600 s, which no page
states: 7 answers change, long stops 34 before and 29 after, long waits 84 and 84. The cost does not change measurably (1.3 to 1.8 ms for 3,000 pieces, both).
