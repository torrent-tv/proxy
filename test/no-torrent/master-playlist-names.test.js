/**
 * @file A soundtrack's name and language stay on their line of the master playlist (torrent-tv/meta#588).
 *
 * Both come from a film's metadata. A player's expression ends a line at U+2028 and U+2029 as it does at a line feed
 * (ECMA-262, LineTerminator), so one of them in a name cuts the soundtrack's address off its line.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { masterPlaylistText } from "../../services/encode/output/playlists.js";

/** The soundtrack's line of a master playlist, a line ending wherever a player's expression ends one. */
function soundtrackLines(name, language) {
  const text = masterPlaylistText({
    playlistVersion: 7,
    heights: [],
    sourceWidth: 0,
    sourceHeight: 0,
    renditions: [{ trackIndex: 0, name, language, isDefault: true }],
    playlistFileName: "index.m3u8"
  });
  return text.split(/[\n\r\u2028\u2029]/).slice(2, -1);
}

const written = (name, language) =>
  `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${name}",LANGUAGE="${language}",AUTOSELECT=YES,DEFAULT=YES,URI="a/0/index.m3u8"`;

for (const [separator, named] of [["\u2028", "U+2028"], ["\u2029", "U+2029"]]) {
  test(`${named} in a soundtrack's name is written as one space each, and the line keeps its address`, () => {
    assert.deepEqual(soundtrackLines(`Director's${separator}cut${separator}${separator}mix`, "en"), [written("Director's cut  mix", "en")]);
  });

  test(`${named} in a soundtrack's language is written as a space, and the line keeps its address`, () => {
    assert.deepEqual(soundtrackLines("Commentary", `x${separator}y`), [written("Commentary", "x y")]);
  });
}

test("a name and a language without a line end are written as they are", () => {
  // U+2027 and U+202A stand on either side of the two separators.
  const name = "Дубляж (5.1)\u00a0- A\u2027B\u202aC";
  assert.deepEqual(soundtrackLines(name, "x\u2027y"), [written(name, "x\u2027y")]);
});

test("a control character in a name is written as a space", () => {
  // The first and the last of U+0000 to U+001F, a line feed among them, and U+007F.
  assert.deepEqual(soundtrackLines("a\u0000b\u001fc\nd\u007fe", "en"), [written("a b c d e", "en")]);
});
