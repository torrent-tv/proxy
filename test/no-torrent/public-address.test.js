/**
 * @file Whether an address is public, by the IANA special-purpose address registries (torrent-tv/meta#588, OpenSpec
 * change `web-addresses`, design.md, "Which address is public"). Texts are judged; nothing is contacted.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { exportsOf } from "./helpers/web-torrent.js";

// Without the decision every address is contacted.
const { isPublicAddress = () => true } = await exportsOf("utils/public-address.js");

/** [the block, its first address, its last, the address before it, the address after it]; null: that one is not public either. */
const BLOCKS = [
  ["this network, 0.0.0.0/8", "0.0.0.0", "0.255.255.255", null, "1.0.0.0"],
  ["private, 10.0.0.0/8", "10.0.0.0", "10.255.255.255", "9.255.255.255", "11.0.0.0"],
  ["shared, 100.64.0.0/10", "100.64.0.0", "100.127.255.255", "100.63.255.255", "100.128.0.0"],
  ["loopback, 127.0.0.0/8", "127.0.0.0", "127.255.255.255", "126.255.255.255", "128.0.0.0"],
  ["link-local, 169.254.0.0/16", "169.254.0.0", "169.254.255.255", "169.253.255.255", "169.255.0.0"],
  ["private, 172.16.0.0/12", "172.16.0.0", "172.31.255.255", "172.15.255.255", "172.32.0.0"],
  ["protocol assignments, 192.0.0.0/24", "192.0.0.0", "192.0.0.255", "191.255.255.255", "192.0.1.0"],
  ["documentation, 192.0.2.0/24", "192.0.2.0", "192.0.2.255", "192.0.1.255", "192.0.3.0"],
  ["6to4 relays, 192.88.99.0/24", "192.88.99.0", "192.88.99.255", "192.88.98.255", "192.88.100.0"],
  ["private, 192.168.0.0/16", "192.168.0.0", "192.168.255.255", "192.167.255.255", "192.169.0.0"],
  ["benchmarks, 198.18.0.0/15", "198.18.0.0", "198.19.255.255", "198.17.255.255", "198.20.0.0"],
  ["documentation, 198.51.100.0/24", "198.51.100.0", "198.51.100.255", "198.51.99.255", "198.51.101.0"],
  ["documentation, 203.0.113.0/24", "203.0.113.0", "203.0.113.255", "203.0.112.255", "203.0.114.0"],
  ["multicast, 224.0.0.0/4", "224.0.0.0", "239.255.255.255", "223.255.255.255", null],
  ["reserved and broadcast, 240.0.0.0/4", "240.0.0.0", "255.255.255.255", null, null],
  ["everything before global unicast", "::", "1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", null, "2000::"],
  ["protocol assignments and Teredo, 2001::/23", "2001::", "2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff",
    "2000:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "2001:200::"],
  ["documentation, 2001:db8::/32", "2001:db8::", "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff",
    "2001:db7:ffff:ffff:ffff:ffff:ffff:ffff", "2001:db9::"],
  ["6to4, 2002::/16", "2002::", "2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    "2001:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "2003::"],
  ["documentation, 3fff::/20", "3fff::", "3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff",
    "3ffe:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "3fff:1000::"],
  ["everything after global unicast", "4000::", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    "3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", null]
];

for (const [block, first, last, before, after] of BLOCKS) {
  test(`not public to its edges: ${block}`, () => {
    const beside = [before, after].filter(Boolean);
    assert.deepEqual([first, last].map(isPublicAddress), [false, false]);
    assert.deepEqual(beside.map(isPublicAddress), beside.map(() => true));
  });
}

for (const [kind, address] of [
  ["IPv6 loopback", "::1"],
  ["an IPv4 address in the retired form", "::8.8.8.8"],
  ["translation of a local network", "64:ff9b:1::808:808"],
  ["discard", "100::1"],
  ["segment routing", "5f00::1"],
  ["unique local", "fd12:3456:789a::1"],
  ["link-local", "fe80::1"],
  ["link-local with a zone", "fe80::1%lo0"],
  ["site-local", "fec0::1"],
  ["multicast", "ff02::1"]
]) {
  test(`not public: ${kind}, ${address}`, () => {
    assert.equal(isPublicAddress(address), false);
  });
}

for (const [form, prefix] of [["mapped", "::ffff:"], ["translated", "64:ff9b::"]]) {
  test(`an IPv4 address ${form} into IPv6 is judged as the IPv4 address`, () => {
    const judged = (addresses) => addresses.map((address) => isPublicAddress(`${prefix}${address}`));
    assert.deepEqual(judged(["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.1.1", "0.0.0.0", "7f00:1", "c0a8:101"]),
      Array(7).fill(false));
    assert.deepEqual(judged(["8.8.8.8", "808:808"]), [true, true]);
  });
}

test("the case and the length of the text of an address change nothing", () => {
  assert.deepEqual(["FE80::1", "0:0:0:0:0:0:0:1", "::FFFF:7F00:1", "0:0:0:0:0:ffff:7f00:1"].map(isPublicAddress),
    Array(4).fill(false));
  assert.deepEqual(["2606:4700:4700::1111", "2606:4700:4700:0:0:0:0:1111", "2A00:1450::1"].map(isPublicAddress),
    Array(3).fill(true));
});

test("what is not an address is not public", () => {
  for (const text of ["", "2606:4700:4700::1111%lo0", "localhost", "8.8.8", "8.8.8.8.", "[2606:4700::1]", "8.8.8.8:80", undefined, null]) {
    assert.equal(isPublicAddress(text), false, String(text));
  }
});
