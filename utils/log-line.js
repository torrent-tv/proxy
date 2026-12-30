/**
 * @file A text from outside, as one physical line of the log. It has no imports, so that a layer which is handed its
 * logger can still escape what it puts into a line.
 */

/**
 * What the log does not take as it is: control characters (C0, DEL, C1), line and paragraph separators, and the
 * bidirectional controls, which reorder how a line reads.
 */
export const UNSAFE_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

/** Escape external values in diagnostics that occupy a single physical line. */
export function escapeLogLine(value) {
  return String(value).replace(UNSAFE_CHARACTER,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
