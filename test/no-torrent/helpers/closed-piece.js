/**
 * @file The readers of a closed piece, each done in one stretch: what a test asks for is what the product is given in steps.
 */
import { presentationRangeSteps } from "../../../services/encode/segment-formats/mp4-boxes.js";
import { copyBoundaryProofSteps } from "../../../services/encode/copy-boundary-proof.js";
import { leadingPictureSteps, presentationSegmentSteps } from "../../../services/encode/segment-formats/presentation-segment.js";
import { atOnce } from "../../../utils/take-turns.js";
import { fmp4Format as format } from "../../../services/encode/segment-formats/fmp4.js";

const whole = steps => (...given) => atOnce(steps(...given));

export const presentationSegment = whole(presentationSegmentSteps);
export const leadingPictures = whole(leadingPictureSteps);

/** The ranges of a piece's tracks, all at once. */
export const readPresentationRanges = whole(presentationRangeSteps);

/** The product's own object, which tests replace methods of, with the readers above beside them. */
export const fmp4Format = Object.assign(format, {
  readMediaRanges: whole(format.mediaRangeSteps.bind(format)),
  /** The pictures of a piece with the samples as a list. */
  readCopySamples(raw, options) {
    const read = atOnce(format.pictureSampleSteps(raw, options));
    return read && { ...read, samples: [...read.samples].filter(sample => sample !== null) };
  }
});

export function proveCopyBoundary(given, bytes, ranges, expected) {
  let actual;
  try {
    actual = given.readCopySamples(bytes, { expectedCount: expected.count });
  } catch (error) {
    return { reason: error.sampleCount === undefined ? "copy-boundary-malformed-samples" : `copy-boundary-sample-count: actual=${error.sampleCount}`, count: expected.count };
  }
  return atOnce(copyBoundaryProofSteps(bytes, expected, actual && { ...actual, ranges }));
}

/** Whether samples hold the bytes of the pictures the evidence was taken of. */
export function holds(evidence, samples) {
  const comparison = evidence.comparison();
  for (const { bytes } of samples) comparison.add(bytes);
  return comparison.same();
}
