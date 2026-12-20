/** Route all levels to the same recorder when a test checks wording only. */
export function recordingLogger(record = () => {}) {
  return { info: record, warn: record, error: record };
}
