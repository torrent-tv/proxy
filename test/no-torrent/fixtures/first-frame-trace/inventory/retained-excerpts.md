# Independent historical intake anchors

`retained-excerpts.json` keeps exact text at the original one-based physical
line in the locally prepared AC5 retained evidence (`262-synthetic`,
`262-boundary`, `263-run7`). The original cap had already cut #262 browser
lines 260/280 and 260/274; the retained sanitization removed their unsafe tails,
not the defective marker or its locator. Keys are original line numbers, not
new stream ordinals. Tests reconstruct physical offsets using blank lines; the
excerpts cannot witness capture closure. The paired complete retained inputs
and provenance are separate AC5 artifacts, not checked into Git.

#262 browser and proxy lines include the exact two historical wrapper
prefixes and browser, proxy-main and torrent-worker clocks; `at` is local
to the named clock. #263 endpoint lines record action/revision and browser
frame/confirmation marks. The `page` values in the manifests are original
browser basenames, not observed owner IDs. No unrecorded role, version,
producer watermark or logical action is supplied.
