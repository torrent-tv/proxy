/**
 * @file A magnet link reduced to the parameters the proxy uses, before it is parsed.
 *
 * `magnet-uri` makes a field of every parameter, and of `so` one number for each
 * file it names, and WebTorrent copies those fields onto the torrent. So only an
 * allowed list reaches the parser, and of `xt` no infohash of a wrong form
 * (torrent-tv/meta#588).
 */

/** The schemes `parse-torrent` reads as a link, compared as it compares them. */
const MAGNET = /^(?:stream-)?magnet:/;

/** Where `magnet-uri` starts reading; it stops at the next one. */
const QUERY = "magnet:?";

/** `xt`, `dn`, `tr` and `x.pe` are BEP 9; `ws`, `as` and `xs` are read by `magnet-uri`. */
const USED = new Set(["xt", "dn", "tr", "ws", "as", "xs", "x.pe"]);

/**
 * BEP 9: an infohash is 40 characters of hex or 32 of base32. `magnet-uri` takes
 * any 40 characters, and else any 32, so nothing may stand behind the 32.
 */
const WRONG_BTIH = /^xt=urn:btih:(?![0-9a-fA-F]{40}|[A-Za-z2-7]{32}$)/;

const isUsed = (parameter) => USED.has(parameter.split("=", 1)[0]) && !WRONG_BTIH.test(parameter);

/**
 * The text is cut as `magnet-uri` cuts it, so the parser finds each kept
 * parameter as it would have found it in the whole link.
 *
 * @param {string} source - A magnet link, or a bare infohash.
 * @returns {{ link: string, kept: number, leftOut: number }} The link with each
 *   used parameter as it was written and in its order, and how many parameters
 *   were kept and left out; an `xt` of a wrong form is left out. A text that is
 *   not a link is returned as it is, with both counts 0.
 */
export function statedMagnet(source) {
  const [head, query] = MAGNET.test(source) ? source.split(QUERY, 2) : [];
  if (query === undefined) return { link: source, kept: 0, leftOut: 0 };

  const parameters = query.split("&").filter(Boolean);
  const used = parameters.filter(isUsed);
  return {
    link: `${head}${QUERY}${used.join("&")}`,
    kept: used.length,
    leftOut: parameters.length - used.length
  };
}
