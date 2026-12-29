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

// A player reads `{$name}` in a quoted value as a reference to a playlist variable. This is hls.js's expression for one.
const VARIABLE_REFERENCE = /\{\$([a-zA-Z0-9-_]+)\}/;

for (const [what, value, expected] of [
  ["a reference", "Mix {$x}", "Mix { $x}"],
  ["each of a pair of references", "{$a} and {$b}", "{ $a} and { $b}"],
  ["a reference inside a second brace", "{{$x}}", "{{ $x}}"],
  ["an opening of a reference that is not closed", "Mix {$x", "Mix { $x"]
]) {
  test(`${what} in a soundtrack's name is parted, and a player finds no variable`, () => {
    const lines = soundtrackLines(value, "en");
    assert.deepEqual(lines, [written(expected, "en")]);
    assert.doesNotMatch(lines[0], VARIABLE_REFERENCE);
  });

  test(`${what} in a soundtrack's language is parted, and a player finds no variable`, () => {
    const lines = soundtrackLines("Commentary", value.toLowerCase());
    assert.deepEqual(lines, [written("Commentary", expected.toLowerCase())]);
    assert.doesNotMatch(lines[0], VARIABLE_REFERENCE);
  });
}

test("the first and the last of U+0080 to U+009F are written as spaces", () => {
  assert.deepEqual(soundtrackLines("a\u0080b\u009fc", "x\u0080y\u009fz"), [written("a b c", "x y z")]);
});

test("the neighbours of U+007F to U+009F, U+007E and U+00A0, are written as they are", () => {
  assert.deepEqual(soundtrackLines("a\u007eb\u00a0c", "x\u007ey\u00a0z"), [written("a\u007eb\u00a0c", "x\u007ey\u00a0z")]);
});

test("a brace and a dollar that do not stand together as `{$` are written as they are", () => {
  const value = "{ $ $ { { $x} $} {5.1}";
  assert.deepEqual(soundtrackLines(value, value), [written(value, value)]);
});

// Every tag of a playlist begins with `#EXT`, and a player's expressions find one anywhere in the text, not only where a
// line begins. The line's own tag is the one occurrence, at its start.
const tagBeginnings = (line) => [...line.matchAll(/#EXT/gi)].map((match) => match.index);

for (const [what, value, expected] of [
  ["at the start", "#EXT-X-START:TIME-OFFSET=5", "# EXT-X-START:TIME-OFFSET=5"],
  ["in the middle", "Mix #EXT-X-START:TIME-OFFSET=5", "Mix # EXT-X-START:TIME-OFFSET=5"],
  ["written twice", "#EXT-X-START:TIME-OFFSET=5 #EXT-X-START:TIME-OFFSET=5", "# EXT-X-START:TIME-OFFSET=5 # EXT-X-START:TIME-OFFSET=5"],
  ["after a second `#`", "##EXT-X-START:TIME-OFFSET=5", "## EXT-X-START:TIME-OFFSET=5"],
  ["in lower case", "#ext-x-start:time-offset=5", "# ext-x-start:time-offset=5"],
  ["in mixed case", "#eXt-X-Start:TIME-OFFSET=5", "# eXt-X-Start:TIME-OFFSET=5"]
]) {
  test(`a tag's beginning ${what} is parted in a soundtrack's name, and its letters stay`, () => {
    const lines = soundtrackLines(value, "en");
    assert.deepEqual(lines, [written(expected, "en")]);
    assert.deepEqual(tagBeginnings(lines[0]), [0]);
  });

  test(`a tag's beginning ${what} is parted in a soundtrack's language`, () => {
    const lines = soundtrackLines("Commentary", value);
    assert.deepEqual(lines, [written("Commentary", expected.toLowerCase())]);
    assert.deepEqual(tagBeginnings(lines[0]), [0]);
  });
}

test("`#`, `# EXT` and `EXT` that begin no tag are written as they are", () => {
  const value = "# 1 # EXT EXT #EX ext# #-EXT";
  const lines = soundtrackLines(value, value.toLowerCase());
  assert.deepEqual(lines, [written(value, value.toLowerCase())]);
  assert.deepEqual(tagBeginnings(lines[0]), [0]);
});

test("a control character between `#` and `EXT` is written as one space, and no second one is added", () => {
  const lines = soundtrackLines("#\u0001EXT-X-START:TIME-OFFSET=5", "#\u009fext");
  assert.deepEqual(lines, [written("# EXT-X-START:TIME-OFFSET=5", "# ext")]);
});

test("a tag's beginning with no hyphen after `EXT` is parted", () => {
  const lines = soundtrackLines("#EXTINF:4 #EXTM3U", "#EXTM3U");
  assert.deepEqual(lines, [written("# EXTINF:4 # EXTM3U", "# extm3u")]);
});
