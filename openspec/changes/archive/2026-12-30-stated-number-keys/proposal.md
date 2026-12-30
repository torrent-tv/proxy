# Proposal: a dictionary with number keys takes memory in proportion to its text

Issue: torrent-tv/meta#588.

## Why

The memory a bencoded dictionary takes should follow from the length of its text, whatever its
keys are. A key that is a number, such as a directory named `2019`, is valid text.

## What changes

- Every copy of `bencode` that a torrent library reads outside bytes with holds the number keys
  of a dictionary as it holds the word keys, one entry for each key.
- The values, the order of the keys and what is encoded of them stay as they are.
- What a `.torrent` states is judged with a number key as any other key: `readStated` counts them no
  longer apart, and the room asked for a torrent has no share for them.
- A copy that cannot be covered stops the start with an error that names its folder.
