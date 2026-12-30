# #600 third paired field: sanitized typed owner tape

These are the two exact sanitized NDJSON streams from the 2026-12-30 paired
diagnostic, reproduced losslessly with `gzip -n -9`. The ON capture used
server 0.76.4, Home Assistant add-on 0.108.2, proxy 2.120.4 and contract 0.14.3.
It is diagnostic evidence, not a field acceptance pass. Source identities
and UUIDs were aliased consistently before compression. The fixtures contain
no raw logs, source names, media, URLs, private hashes or replay output.

| Fixture | Owners and records | SHA-256 of uncompressed bytes |
| --- | --- | --- |
| `delivery-third-field-browser.ndjson.gz` | browser 1–3119 | `4147f758d583f98f7d4498db227fe65e974d7851eb48822152d3d682cb25dc75` |
| `delivery-third-field-proxy.ndjson.gz` | proxy 1–10204; worker 1–6548 | `7e69faf4c938f72656a604f061e7525985b2249cdc70e8ddf54ffcfebf48a87a` |

The current reducer replays the original 115 literal cut selectors. In the
old capture proxy sequence 8401 records an actual `late-attach` loss. The
historical fixture preserves that record and the incomplete seek cuts it
affects. Named negative controls vary individual witness records in copies
only. The independent source-owner test supplies the missing positive case.
