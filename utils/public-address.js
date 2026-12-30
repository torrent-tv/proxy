/**
 * @file Whether an address is public: not in a block the IANA special-purpose address registries call not globally
 * reachable, not multicast, not reserved (torrent-tv/meta#588, OpenSpec change `web-addresses`, design.md, "Which
 * address is public", with the sources).
 */

import { BlockList, isIP } from "node:net";

const SPECIAL_IPV4 = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
  "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
  "224.0.0.0/4", "240.0.0.0/4"
];
/** Blocks inside global unicast. */
const SPECIAL_IPV6 = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"];

const special = new BlockList();
for (const block of SPECIAL_IPV4) {
  const [address, prefix] = block.split("/");
  // This rule also takes the address mapped into IPv6; the translation of RFC 6052 needs its own.
  special.addSubnet(address, Number(prefix), "ipv4");
  special.addSubnet(`64:ff9b::${address}`, 96 + Number(prefix), "ipv6");
}
for (const block of SPECIAL_IPV6) {
  const [address, prefix] = block.split("/");
  special.addSubnet(address, Number(prefix), "ipv6");
}

/** Global unicast, and the two forms that hold an IPv4 address, which is judged by `special`. */
const reachableIpv6 = new BlockList();
reachableIpv6.addSubnet("2000::", 3, "ipv6");
reachableIpv6.addSubnet("::ffff:0:0", 96, "ipv6");
reachableIpv6.addSubnet("64:ff9b::", 96, "ipv6");

/**
 * @param {string} address
 * @returns {boolean} False also for a text that is no address, and for an address with a zone.
 */
export function isPublicAddress(address) {
  const family = isIP(address);
  if (!family || address.includes("%")) return false;
  const type = `ipv${family}`;
  return (family === 4 || reachableIpv6.check(address, type)) && !special.check(address, type);
}
