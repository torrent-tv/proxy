/**
 * @file The reading of a file's chapters: once for each file, begun by the first viewer who plays it, and gone on when
 * bytes of the file arrive. Each result is handed to `onChanged`, which keeps it; only the memory it is charged with
 * stays here.
 */
import { chapterResult } from "./container/chapters.js";
import { IndexMemoryUnavailable } from "./container/memory-unavailable.js";

const keyOf = (sourceKey, fileIndex) => `${sourceKey}:${fileIndex}`;
const labelOf = ({ sourceKey, fileIndex }) => `${JSON.stringify(sourceKey.slice(0, 8)).slice(1, -1)}:${fileIndex}`;

export class ChapterOrchestrator {
  /**
   * @param {object} parts
   * @param {(event: { sourceKey: string, fileIndex: number, result: object }) => void} [parts.onChanged] - Each result.
   * @param {(line: string) => void} [parts.log] - The lines of a reading that waits for bytes.
   */
  constructor({ containers, fileFor, subscribe = () => () => {}, withdraw = () => {}, onChanged = () => {}, failed = () => {},
    log = () => {} }) {
    Object.assign(this, { containers, fileFor, subscribe, withdraw, onChanged, failed, log });
    this.files = new Map();
  }

  /** Reads the file's chapters. A file that is being read, or has been read, is left as it is. */
  read(sourceKey, fileIndex) {
    const key = keyOf(sourceKey, fileIndex);
    let entry = this.files.get(key);
    if (entry) {
      // Nothing was asked of the file yet: the source did not know it, or the answer to the ask is not here. Or its
      // reading threw, and a viewer has selected the file since.
      if (!entry.requested && (!entry.result || entry.isToRetry)) this.warm(entry);
      return;
    }
    entry = { sourceKey, fileIndex, reading: null, requested: false, result: null, isWaiting: false, hasThrown: false,
      isToRetry: false, bytes: 0 };
    entry.dispose = () => {
      entry.allocation?.release(entry.bytes + (entry.candidate?.length ?? 0));
      entry.allocation?.dispose();
      entry.bytes = 0;
      entry.candidate = null;
    };
    this.files.set(key, entry);
    entry.unsubscribe = this.subscribe(sourceKey, fileIndex, (event) => {
      if (event.kind === "cancelled") this.forget(sourceKey, fileIndex);
      else if (!entry.requested && event.kind === "bytes-changed") this.warm(entry);
    });
    this.warm(entry);
  }

  /**
   * A viewer has selected the file: a reading of it that threw is begun again when the file is next read. A question of
   * a page does not begin it.
   */
  selected(sourceKey, fileIndex) {
    const entry = this.files.get(keyOf(sourceKey, fileIndex));
    if (entry?.hasThrown) entry.isToRetry = true;
  }

  /** Gives up each reading that has not ended and whose file nobody wants. A complete result stays. */
  releaseUnwanted(isWanted) {
    for (const { sourceKey, fileIndex, result } of [...this.files.values()]) {
      if (!result?.complete && !isWanted(sourceKey, fileIndex)) this.forget(sourceKey, fileIndex);
    }
  }

  update(entry, result) {
    if (this.files.get(keyOf(entry.sourceKey, entry.fileIndex)) !== entry) return;
    let answer;
    if (result.value?.version === 1) answer = result.value;
    else if (result.kind === "needs-ranges") answer = chapterResult("pending", { missingRange: result.ranges[0] });
    else if (result.kind === "needs-memory") answer = chapterResult("pending", { resource: "memory", requiredBytes: result.bytes });
    else if (result.reason === "request-obsolete") return;
    else if (["format-not-supported", "chapter-not-supported"].includes(result.reason)) {
      answer = chapterResult("unsupported", { reason: result.chapterReason ?? result.reason });
    } else answer = chapterResult("error", { reason: result.message ?? result.reason });
    // The size of the result stays charged while the file's reading is kept; the bytes themselves are not.
    const charged = result.value && entry.candidate ? entry.candidate.length : 0;
    if (entry.candidate && !charged) entry.allocation?.release(entry.candidate.length);
    entry.candidate = null;
    entry.allocation?.release(entry.bytes);
    entry.bytes = charged;
    entry.result = answer;
    if (result.kind === "needs-ranges" && !entry.isWaiting) {
      entry.isWaiting = true;
      this.log(`[material] waits file=${labelOf(entry)} for=chapters`);
    } else if (answer.complete) entry.isWaiting = false;
    this.onChanged({ sourceKey: entry.sourceKey, fileIndex: entry.fileIndex, result: answer });
  }

  warm(entry) {
    if (entry.reading) return;
    entry.hasThrown = entry.isToRetry = false;
    entry.reading = (async () => {
      const params = await this.fileFor(entry.sourceKey, entry.fileIndex);
      if (!params || this.files.get(keyOf(entry.sourceKey, entry.fileIndex)) !== entry) return;
      entry.requested = true;
      if (params.invalid) return this.update(entry, { kind: "terminal", reason: "file-index-not-found" });
      const publish = params.onReadResult;
      entry.allocation ??= params.packetMemory?.forRecord?.(entry, "declarations");
      params.acceptChapterResult = (value) => {
        const serialized = JSON.stringify(value);
        const bytes = Buffer.byteLength(serialized);
        if (entry.allocation?.reserve(bytes) === false) throw new IndexMemoryUnavailable(bytes);
        entry.candidate = Buffer.from(serialized);
      };
      params.isCurrent = () => this.files.get(keyOf(entry.sourceKey, entry.fileIndex)) === entry;
      params.onReadResult = async (statement, result, revision) => {
        await publish?.(statement, result, revision);
        this.update(entry, result);
      };
      await this.containers.inspect(params, "chapters");
    })().catch((error) => {
      this.failed(error);
      if (this.files.get(keyOf(entry.sourceKey, entry.fileIndex)) === entry) {
        entry.requested = false;
        entry.hasThrown = true;
        this.update(entry, { kind: "terminal", reason: "chapter-request-failed", message: error.message });
      }
    }).finally(() => { entry.reading = null; });
  }

  /** The file, or without `fileIndex` every file of the source, is read no more and its demand is withdrawn. */
  forget(sourceKey, fileIndex) {
    for (const [key, entry] of this.files) {
      if (entry.sourceKey !== sourceKey || (fileIndex !== undefined && entry.fileIndex !== fileIndex)) continue;
      this.files.delete(key);
      if (entry.isWaiting) this.log(`[material] forgotten file=${labelOf(entry)} for=chapters`);
      entry.dispose();
      entry.unsubscribe?.();
      this.withdraw(entry.sourceKey, entry.fileIndex);
    }
  }
}
