/**
 * @file A magnet link names its source by the infohash in `xt`, and only the parameters the proxy uses are read from it
 * (torrent-tv/meta#588). The links are only parsed as text; no torrent is made.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { deriveSourceKey } from "../../utils/torrent-source-key.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
/** The same 20 bytes in base32 (RFC 4648). */
const BASE32 = "AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH";
const OTHER = "89abcdef0123456789abcdef0123456789abcdef";
const LINK = `magnet:?xt=urn:btih:${HASH}`;
const KEY = `torrent:${HASH}`;
const UNREAD = "Could not read an infohash from this magnet";

const READ = {
  "an infohash in lower case": LINK,
  "an infohash in upper case": `magnet:?xt=urn:btih:${HASH.toUpperCase()}`,
  "an infohash in base32": `magnet:?xt=urn:btih:${BASE32}`,
  "an infohash in base32 in lower case": `magnet:?xt=urn:btih:${BASE32.toLowerCase()}`,
  "text behind the 40 digits": `magnet:?xt=urn:btih:${HASH}.film`,
  "further digits behind the 40": `magnet:?xt=urn:btih:${HASH}ab`,
  "an xt of a wrong form before it": `magnet:?xt=urn:btih:${"!".repeat(40)}&xt=urn:btih:${HASH}`,
  "an infohash after other parameters": `magnet:?dn=Film&tr=udp%3A%2F%2Fexample.com%3A80&xt=urn:btih:${HASH}`,
  "two infohashes, by the last": `magnet:?xt=urn:btih:${OTHER}&xt=urn:btih:${HASH}`,
  "an infohash of each version": `magnet:?xt=urn:btih:${HASH}&xt=urn:btmh:1220${"ab".repeat(32)}`,
  "the scheme stream-magnet": `stream-${LINK}`,
  "a short range of files": `${LINK}&so=0-2,4`,
  "no link around the infohash": HASH,
  "no link around the infohash in upper case": HASH.toUpperCase(),
  "no link around the infohash in base32": BASE32
};

for (const [name, source] of Object.entries(READ)) {
  test(`a source is named by its infohash with ${name}`, async () => {
    assert.equal(await deriveSourceKey("magnet", source), KEY);
  });
}

test("a source is named by its infohash with an xt of a wrong form behind it", async () => {
  assert.equal(await deriveSourceKey("magnet", `${LINK}&xt=urn:btih:${"!".repeat(40)}`), KEY);
});

// One more entry than an array can have, so a reader that makes the list fails at once and takes no memory.
test("a link that selects more files than a list can hold is named by its infohash", async () => {
  assert.equal(await deriveSourceKey("magnet", `${LINK}&so=0-${2 ** 32 - 1}`), KEY);
});

test("no list is made of the files a link selects", async (t) => {
  const FILES = 1000;
  const from = t.mock.method(Array, "from");
  await deriveSourceKey("magnet", `${LINK}&so=1-${FILES}`);
  const lengths = from.mock.calls.map(({ arguments: [items] }) => items?.length);
  from.mock.restore();
  assert.ok(!lengths.includes(FILES), `a list of ${FILES} was made`);
});

for (const name of ["kt", "so"]) {
  test(`an escape that cannot be decoded in ${name}, which is not used, does not refuse the link`,
    async () => {
      assert.equal(await deriveSourceKey("magnet", `${LINK}&${name}=%zz`), KEY);
    });
}

for (const name of ["dn", "tr", "ws", "as", "xs"]) {
  test(`an escape that cannot be decoded in ${name}, which is used, refuses the link`, async () => {
    await assert.rejects(deriveSourceKey("magnet", `${LINK}&${name}=%zz`), { message: `${UNREAD}: URI malformed` });
  });
}

const USED_BESIDE_XT = ["dn", "tr", "ws", "as", "xs", "x.pe"];

for (const [half, text] of Object.entries({ first: "a\ud83db", second: "a\ude00b" })) {
  for (const name of USED_BESIDE_XT) {
    test(`the ${half} half of a surrogate pair in ${name}, which is used, refuses the link`, async () => {
      await assert.rejects(deriveSourceKey("magnet", `${LINK}&${name}=${text}`), { message: `${UNREAD}: URI malformed` });
    });
  }

  test(`the ${half} half of a surrogate pair in a parameter that is not used does not refuse the link`, async () => {
    assert.equal(await deriveSourceKey("magnet", `${LINK}&kt=${text}`), KEY);
  });
}

for (const [name, text] of Object.entries({ "as it is": "\u{1f600}", "percent-encoded": "%F0%9F%98%80" })) {
  test(`a whole surrogate pair written ${name} in every used parameter does not refuse the link`, async () => {
    const parameters = USED_BESIDE_XT.map((used) => `${used}=${text}`).join("&");
    assert.equal(await deriveSourceKey("magnet", `${LINK}&${parameters}`), KEY);
  });
}

const NO_INFOHASH = {
  "no parameter": "magnet:?",
  "no xt": "magnet:?dn=Film",
  "an empty xt": "magnet:?xt=",
  "an infohash shorter than 32 characters": `magnet:?xt=urn:btih:${HASH.slice(0, 31)}`,
  "an infohash of version 2 only": `magnet:?xt=urn:btmh:1220${"ab".repeat(32)}`,
  "an infohash under xt in upper case": `magnet:?XT=urn:btih:${HASH}`
};

for (const [name, source] of Object.entries(NO_INFOHASH)) {
  test(`a link is refused with ${name}`, async () => {
    await assert.rejects(deriveSourceKey("magnet", source), { message: `${UNREAD}: Invalid torrent identifier` });
  });
}

test("an infohash under another name does not stand in for xt", async () => {
  await assert.rejects(deriveSourceKey("magnet", `magnet:?infoHash=${HASH}`),
    { message: `${UNREAD}: Invalid torrent identifier` });
});

const NOT_INFOHASHES = {
  "40 characters with no hexadecimal digit": "!".repeat(40),
  "40 characters of which the first is not hexadecimal": `g${HASH.slice(1)}`,
  "40 characters of which the last is not hexadecimal": `${HASH.slice(0, -1)}g`,
  "40 characters of base32": BASE32 + "Z".repeat(8),
  "39 hexadecimal digits": HASH.slice(1),
  "39 hexadecimal digits that are also base32": "abcdef234567".repeat(4).slice(0, 39),
  "33 characters of base32": `${BASE32}A`,
  "32 characters of base32 and one of text": `${BASE32}.`,
  "32 characters of base32 and eight of text": BASE32 + ".".repeat(8),
  "32 characters with no character of base32": "!".repeat(32),
  "32 characters of which the first is not base32": `1${BASE32.slice(1)}`,
  "32 characters of which the last is not base32": `${BASE32.slice(0, -1)}1`
};

for (const [name, infoHash] of Object.entries(NOT_INFOHASHES)) {
  test(`${name} are not an infohash`, async () => {
    await assert.rejects(deriveSourceKey("magnet", `magnet:?xt=urn:btih:${infoHash}`),
      { message: `${UNREAD}: Invalid torrent identifier` });
  });
}
