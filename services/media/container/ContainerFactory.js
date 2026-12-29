/**
 * @file Container factory — detects format and returns the precise Container subclass.
 *
 * Reads the first 16 bytes and selects Matroska, MP4, AVI, TS, PS or ASF.
 * Other formats use the supplied packet probe; without a probe they return null.
 * Orchestrators depend on this, not on concrete constructors.
 */

import { MatroskaContainer } from "./MatroskaContainer.js";
import { Mp4Container } from "./Mp4Container.js";
import { AviContainer } from "./AviContainer.js";
import { MpegTsContainer } from "./MpegTsContainer.js";
import { AsfContainer } from "./AsfContainer.js";
import { MpegPsContainer } from "./MpegPsContainer.js";
import { strictReader } from "./unavailable.js";
import { FfprobeContainer } from "./FfprobeContainer.js";

const SNIFF_BYTES = 16;
const NATIVE_CONTAINERS = [MatroskaContainer, Mp4Container, AviContainer, MpegTsContainer, AsfContainer, MpegPsContainer];

export class ContainerFactory {
  /** The implementations selected by the native detection branches, not a format label. */
  static isNative(container) {
    return NATIVE_CONTAINERS.includes(container?.constructor);
  }

  /**
   * The container these bytes are, built over them.
   *
   * Null means the bytes were read and are none of the formats this knows — a
   * statement about the file. Bytes that have not arrived throw
   * `BytesUnavailable`, which is not one: until 2026-10-01 they came back as
   * null too, and a file whose head was still downloading was remembered as
   * being of no known format.
   *
   * @param {{ readRange: (start:number,end:number)=>Promise<Buffer|null>, fileSize: number, label?: string, portionBytes?: number }} params
   * @returns {Promise<import("./Container.js").Container|null>}
   */
  static async create(params) {
    const { readRange, fileSize, observeRead } = params;
    if (typeof readRange !== "function" || !Number.isFinite(fileSize) || fileSize <= 0) return null;
    const head = await strictReader(readRange, fileSize, observeRead)(0, Math.min(SNIFF_BYTES, fileSize) - 1);
    for (let index = 0; index < NATIVE_CONTAINERS.length; index++) {
      const Native = NATIVE_CONTAINERS[index];
      if (Native.detect(head)) return new Native(params);
    }
    return typeof params.probe === "function" ? new FfprobeContainer(params) : null;
  }
}
