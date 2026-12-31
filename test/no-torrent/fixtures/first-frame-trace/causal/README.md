# Independent first-frame graph tapes

`tapes.js` writes only deterministic released trace-wire fields. Its clocks
and independent setup are test inputs, not predicted results.

The R10 NDJSON files are sparse verbatim selections of the *sanitized* #600
final paired December 31 evidence. Original browser/proxy source file line
is the unmodified `sequence` in each selected record, both at these
locations and in the original sanitized pair; current fixture physical line
is its line in this excerpt. There is intentionally no re-numbering or fake
stream closure. Do not treat either excerpt as a complete capture. Both
absolute producer clocks, original scope aliases, and physical and observer
marks are unchanged.

- Browser: gesture 133–134, canonical binding 162–164, dispatch 283–289,
  receipt 303–307, revisions 360/663/844/1316, terminal context 2189–2194.
- Proxy: exact request-2 accept through prepare 21–26.
- Installation provenance: proxy 2.123.0, contract 0.18.0, server 0.79.5,
  add-on 0.110.0, from the accompanying #600 sanitized evidence README.

The #262 arithmetic fixture encodes the printed decimal browser marks from
audit V0 lines 385/394, 389/409 and 392/437, not raw records and not CPU
service. #259/#260 example arithmetic comes from the respective link/page
examples in the pinned first-frame forecast audit, not the forecast code.
