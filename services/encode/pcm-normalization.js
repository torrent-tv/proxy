/** PCM variants that Matroska requires in a different byte representation. */
export function pcmNormalization(track) {
  if (track.matroskaCodecId) return null;
  const format = /^pcm_([suf])(8|16|24|32|64)(le|be)?$/.exec(track.codecId ?? "");
  if (!format) return null;
  const [, kind, bits, endian] = format;
  const width = Number(bits) / 8;
  const swap = kind === "f" && endian === "be";
  const flipSign = (kind === "s" && width === 1) || (kind === "u" && width > 1);
  return swap || flipSign ? { width, swap, flipSign, little: endian === "le" } : null;
}

/** Refuse a packet that ends inside a sample. */
export function assertWholeSamples(ranges, format) {
  if (ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0) % format.width) throw new Error("PCM packet ends inside a sample.");
}

/**
 * The converted bytes of a packet, in parts of whole samples and at most `partBytes`, each made when it is asked for: a
 * packet may hold any number of samples. No shared source slice is modified.
 */
export function* normalizedPcmParts(slices, { width, swap, flipSign, little }, partBytes) {
  let left = slices.reduce((sum, slice) => sum + slice.length, 0);
  const largest = partBytes - partBytes % width;
  const signByte = little ? width - 1 : 0;
  let part = null, at = 0;
  for (const slice of slices) {
    for (const byte of slice) {
      part ??= Buffer.alloc(Math.min(largest, left));
      const within = at % width;
      part[swap ? at - within + width - 1 - within : at] = flipSign && within === signByte ? byte ^ 0x80 : byte;
      if (++at < part.length) continue;
      yield part;
      left -= at;
      part = null;
      at = 0;
    }
  }
}
