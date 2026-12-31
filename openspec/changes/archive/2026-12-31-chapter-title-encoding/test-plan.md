# Test plan: A chapter title that is not valid in its encoding (proxy)

Issue torrent-tv/meta#574, AC 6. Tests that need the code are marked `todo: "AC 6"`.

`test/no-torrent/chapters.test.js`: a valid and an invalid title for the UTF-8, UTF-16BE and UTF-16LE titles of an MP4 chapter list, the title of a QuickTime `tx3g` chapter track and the title of a Matroska chapter; each invalid one also through `ContainerOrchestrator.inspect`. One invalid `elng` language of an MP4 chapter track. The Macintosh decoders (Roman and Cyrillic) give a character for every byte, so no title can fail them; a test reads every byte through both.

Each marked test fails before the code exists: the read ends in `TypeError`, and the answer has `isUnexpected`.
