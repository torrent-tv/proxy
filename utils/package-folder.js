/**
 * @file The folder of a package as the packages that lead to it find it, for a copy that has to be changed where the
 * libraries load it.
 */

import { realpathSync } from "node:fs";
import { findPackageJSON } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * @param {string[]} chain - Each package as a dependency of the one before it.
 * @param {string} from - URL of the file the first one is resolved from.
 * @returns {string} The real folder of the last one.
 * @throws {Error} When a package of the chain is not found.
 */
export function packageFolder(chain, from) {
  let base = from;
  let manifest;
  for (const name of chain) {
    // `require.resolve` cannot follow a package that exports an ES module only.
    // The libraries resolve from their real folder, not from a link to it.
    manifest = realpathSync(findPackageJSON(name, base));
    base = pathToFileURL(manifest).href;
  }
  return path.dirname(manifest);
}
