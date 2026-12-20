---
"@torrent-tv/proxy": patch
---

Give every video track a picture rate, so no re-encode is refused for a missing frame rate: a track that states none in its headers takes it from its AV1, MPEG-4 Part 2 or VC-1 sequence header, the Matroska statistics tags, the timestamps of its first blocks, the first fragment of a fragmented MP4, or the frame count of the complete packet index. The plan line says where the rate came from.
