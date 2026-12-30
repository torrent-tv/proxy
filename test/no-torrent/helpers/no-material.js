/** @file The port `material` of `createViewerStores` for a check that is not about the stores of a file: the file has none. */

export const NO_MATERIAL = Object.freeze({ attach() {}, detach() {}, receive() {}, namesOf: () => ({ tracks: {} }) });
