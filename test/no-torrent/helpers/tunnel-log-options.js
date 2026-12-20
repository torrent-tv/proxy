import { recordingLogger } from "./logger.js";

/** Capture tunnel wording across all levels. */
export function tunnelLogOptions(lines) {
  return { logger: recordingLogger((line) => lines.push(line)) };
}
