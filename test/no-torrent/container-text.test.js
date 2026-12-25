/**
 * @file The NUL padding a container pads a text with is taken off the end, and only there, in time in proportion to
 * the text (torrent-tv/meta#581).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { stripTrailingNuls } from "../../services/media/container/container-text.js";
import { assertLinear, forGeneratedTexts } from "./helpers/linear-text.js";

test("NULs at the end are removed, NULs inside and other characters at the end are kept", () => {
  assert.equal(stripTrailingNuls("Title\0\0\0"), "Title");
  assert.equal(stripTrailingNuls("Ti\0\0tle\0"), "Ti\0\0tle");
  assert.equal(stripTrailingNuls("\0Title"), "\0Title");
  assert.equal(stripTrailingNuls("Title \n\0"), "Title \n");
  assert.equal(stripTrailingNuls("Title\0 "), "Title\0 ");
});

test("an empty text and a text of NULs only give an empty text", () => {
  assert.equal(stripTrailingNuls(""), "");
  assert.equal(stripTrailingNuls("\0"), "");
  assert.equal(stripTrailingNuls("\0\0\0\0"), "");
});

test("the padding is removed as the expression before the scan removed it", () => {
  forGeneratedTexts(5816, ["\0", "\0\0", "a", " ", "\n", "\r", "\u2028", "0", "я"],
    (value) => assert.equal(stripTrailingNuls(value), value.replace(/\0+$/, ""), JSON.stringify(value)));
});

test("a long run of NULs inside a text is read in linear time", () => {
  assertLinear(2000, (size) => {
    const value = `${"\0".repeat(size)}a`;
    return () => stripTrailingNuls(value);
  });
});
