/**
 * @file Which events the proxy's code sends, read from its source
 * (torrent-tv/meta#574, AC 2.1).
 *
 * A sender is a file of `services/` or `bin/` that imports `write` from
 * `contract/envelope.js`. Each call `write(` in it (not `.write(`) names its
 * type as a literal text; anything else, and an import under another name, is
 * a problem, because then the types cannot be read.
 */

import { codeOf } from "./source-text.js";

const FROM_ENVELOPE = /import\s*([^;]*?)\s*from\s*["'][^"']*contract\/envelope\.js["']/g;

/**
 * @param {string} source
 * @returns {{ sends: boolean, types: string[], problems: string[] }}
 */
export function eventsSentBy(source) {
  const code = codeOf(source);
  const problems = [];
  let sends = false;
  for (const [, clause] of code.matchAll(FROM_ENVELOPE)) {
    if (/\*\s*as\b/.test(clause)) problems.push("imports the whole of contract/envelope.js");
    if (/\bwrite\s+as\b/.test(clause)) problems.push("imports write under another name");
    if (/\bwrite\b/.test(clause)) sends = true;
  }
  if (/import\s*\(\s*["'`][^"'`]*contract\/envelope\.js/.test(code)) problems.push("imports contract/envelope.js dynamically");
  if (!sends) return { sends, types: [], problems };
  const types = [];
  for (const { index } of code.matchAll(/(?<![.\w$])write\s*\(/g)) {
    const literal = /^write\s*\(\s*(["'])([^"'\\]*)\1\s*[,)]/.exec(code.slice(index));
    if (literal) types.push(literal[2]);
    else problems.push(`no literal type in: ${code.slice(index, index + 60).split("\n")[0]}`);
  }
  return { sends, types, problems };
}
