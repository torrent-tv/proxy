# Test plan: a QuickTime `.mp3` sound entry is MP3 (AC15)

Unit tests, `node:test`, local synthetic media and in-memory files; no torrent.

Run: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/mp3-admitted-local.test.js`

Scope: `services/media/container/Mp4Container.js`, `readAudioSampleEntry`. Other sound entry types are unchanged and covered by the existing cases of the same file.

| Case | Today |
| --- | --- |
| MOV written by `libmp3lame`: codec `mp3`, decoded sound preserved | fails: codec `.mp3` |
| built `.mp3` entry of version 0: codec `mp3` | fails: `.mp3` |
| built `.mp3` entry of version 1: codec `mp3` | fails: `.mp3` |
| built `.mp3` entry of version 2: codec `mp3` | passes |

Exit: `npm test`.
