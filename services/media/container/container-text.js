/** Text decoding and normalization shared by container readers. */

import { Statement } from "../../../utils/own-words.js";

/**
 * Strip only terminal NUL padding. Scan from the end so work is bounded by the
 * length of the input even when a file contains a long internal NUL run.
 *
 * @param {string} value
 * @returns {string}
 */
export function stripTrailingNuls(value) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0) end--;
  return value.slice(0, end);
}

/**
 * The text of bytes in the encoding the file states for them. Bytes that are not valid in it are damage of the file.
 *
 * @param {Buffer} bytes
 * @param {"utf-8" | "utf-16be" | "utf-16le"} encoding
 * @returns {string}
 * @throws {Statement} Where the bytes are not valid in the encoding.
 */
export function decodedText(bytes, encoding) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  try {
    return decoder.decode(bytes);
  } catch (error) {
    if (error.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
    throw new Statement(`Text is not valid ${encoding.toUpperCase()}`);
  }
}
