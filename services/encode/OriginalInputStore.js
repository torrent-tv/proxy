import { keptUnpinned, missingRanges, partsOfRange, partsToTrim } from "./memory-ledger.js";

/**
 * The pin of a part that no hold names: an admission's `protect` while its
 * budget is revised, and a pinned answer of `slices`.
 */
const TRANSIENT = "transient";

/**
 * Copied, admitted file ranges shared by live inputs and HTTP responses. Each
 * part keeps the pins that hold it, by the id of the lease that pinned it
 * (`lease:<n>`) or `transient`, so its memory can be stated as a ledger
 * (`memory-ledger.js`), whose rule is this store's.
 */
export class OriginalInputStore {
  #files = new Map();
  #owners = new Map();
  #parts = new Set();
  #leases = 0;
  #changed;

  constructor({ changed = () => {} } = {}) { this.#changed = changed; }

  get bytes() { return [...this.#parts].reduce((sum, part) => sum + (part.charged ? sizeOf(part) : 0), 0); }
  get required() { return [...this.#parts].reduce((sum, part) => sum + (part.charged && (part.pins.length || part.loading) ? sizeOf(part) : 0), 0); }

  /**
   * Every charged part, in the order a trim walks them, as the memory ledger
   * states it: its file (`<sourceKey>:<fileIndex>`), its inclusive bytes, and
   * the pins that hold it.
   *
   * @returns {import("./memory-ledger.js").LedgerPart[]}
   */
  ledgerParts() {
    return [...this.#parts].map(part => ({ file: part.file.name, first: part.start, last: part.end, common: part.common,
      loading: part.loading, pins: [...part.pins] }));
  }

  /** The files with at least one owner, as the memory ledger names them. @returns {string[]} */
  ownedFiles() {
    return [...this.#files.values()].filter(file => file.owners.size > 0).map(file => file.name);
  }

  #file(source) {
    const key = JSON.stringify([source.sourceKey, source.fileIndex]);
    if (!this.#files.has(key)) this.#files.set(key, { key, name: `${source.sourceKey}:${source.fileIndex}`, parts: [], owners: new Set() });
    return this.#files.get(key);
  }

  /** Keep common parts across seeks while an output of this file exists. */
  retain(owner, sources) {
    const files = this.#owners.get(owner) ?? new Set();
    for (const source of sources) {
      const file = this.#file(source);
      file.owners.add(owner);
      files.add(file);
    }
    this.#owners.set(owner, files);
  }

  forget(owner) {
    for (const file of this.#owners.get(owner) ?? []) {
      file.owners.delete(owner);
      for (const part of [...file.parts]) this.#discardUnused(part);
      this.#prune(file);
    }
    this.#owners.delete(owner);
  }

  /** Unused common bytes are wanted, never required, and can leave for room. */
  trim(limit) {
    const discarded = partsToTrim(this.#parts, limit,
      { bytesOf: part => part.charged ? sizeOf(part) : 0, inUse: part => part.pins.length > 0 || part.loading });
    for (const part of discarded) this.#discard(part);
  }

  #prune(file) {
    if (!file.parts.length && !file.owners.size) this.#files.delete(file.key);
  }

  #discard(part) {
    const readable = Boolean(part.buffer);
    part.buffer = null;
    if (part.charged && part.claim) {
      if (readable) part.claim.residence("withdrawn");
      part.claim.release();
    }
    part.charged = false;
    part.ensure = null;
    this.#parts.delete(part);
    const position = part.file.parts.indexOf(part);
    if (position >= 0) part.file.parts.splice(position, 1);
    this.#prune(part.file);
    this.#changed();
  }

  #discardUnused(part) {
    if (part.pins.length) return;
    if (keptUnpinned({ loading: part.loading, common: part.common, whole: !part.failed && Boolean(part.buffer),
      owned: part.file.owners.size > 0 })) return;
    this.#discard(part);
  }

  #pin(parts, pin) {
    for (const part of parts) part.pins.push(pin);
  }

  #unpin(parts, pin) {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const part of parts) {
        part.pins.splice(part.pins.indexOf(pin), 1);
        this.#discardUnused(part);
      }
    };
  }

  /** Protect existing bytes during an asynchronous budget revision. */
  protect(sources) {
    const parts = new Set();
    for (const source of sources) {
      for (const part of this.#file(source).parts) {
        if (source.input.ranges.some(([start, end]) => start <= part.end && end >= part.start)) parts.add(part);
      }
    }
    this.#pin(parts, TRANSIENT);
    return this.#unpin(parts, TRANSIENT);
  }

  available(source) {
    const file = this.#files.get(JSON.stringify([source.sourceKey, source.fileIndex]));
    return (file?.parts ?? []).filter(part => !part.failed).map(part => [part.start, part.end]);
  }

  #missing(source) {
    return missingRanges(source.input.ranges, this.#file(source).parts.filter(part => !part.failed).map(part => [part.start, part.end]));
  }

  bytesNeeded(sources) { return sources.reduce((sum, source) => sum + this.#missing(source).reduce((n, [start, end]) => n + end - start + 1, 0), 0); }

  /** Reserve missing ranges synchronously; a second admission sees them pending. */
  acquire(sources, room, { readRanges, now = Date.now, work, observeCopy }) {
    const additionalBytes = this.bytesNeeded(sources);
    if (additionalBytes > room) {
      work?.memory(additionalBytes)?.refuse();
      return null;
    }
    this.#leases += 1;
    const id = `lease:${this.#leases}`;
    const parts = new Set();
    const owned = new Set();
    const stats = { copiedBytes: 0, sharedBytes: 0, copyMs: 0 };
    const demands = work ? new Map() : null;
    for (const source of sources) {
      const file = this.#file(source);
      for (const [start, end] of this.#missing(source)) {
        // A common prefix must never retain the rest of a large media buffer.
        for (const { first, last, common } of partsOfRange(start, end, source.input.commonRanges ?? [])) {
          const part = { file, source, start: first, end: last, pins: [], charged: true, common,
            buffer: null, loading: false, failed: false, promise: null, ensure: null };
          part.claim = work?.memory(sizeOf(part), source, first);
          part.claim?.grant();
          file.parts.push(part);
          this.#parts.add(part);
          owned.add(part);
        }
      }
      file.parts.sort((a, b) => a.start - b.start);
      for (const part of file.parts) {
        for (const [start, end] of source.input.ranges) {
          const bytes = Math.max(0, Math.min(end, part.end) - Math.max(start, part.start) + 1);
          if (!bytes) continue;
          parts.add(part);
          if (demands) {
            const requested = demands.get(part) ?? [];
            requested.push([Math.max(start, part.start), Math.min(end, part.end)]);
            demands.set(part, requested);
          }
          if (!owned.has(part)) stats.sharedBytes += bytes;
        }
      }
    }
    if (work) for (const [part, ranges] of demands) {
      if (!owned.has(part)) {
        if (!part.claim) {
          part.claim = work.memory(sizeOf(part), part.source, part.start, true);
          if (part.buffer) part.claim?.residence("retained");
        }
        part.claim?.reuse(work.request);
      }
      if (part.claim) {
        work.request.link("claim", part.claim.claim);
        part.claim.demand(work.request, "demand-add", ranges);
      }
    }
    if (work) for (const copy of new Set([...parts].filter(part => !owned.has(part)).map(part => part.copyWork).filter(Boolean))) {
      work.request.relate("envelope", copy);
    }
    this.#pin(parts, id);
    let released = false;
    const unpin = this.#unpin(parts, id);
    const copy = async (source, ranges, deferred = false) => {
      const selected = [...parts].filter(part => part.file.key === JSON.stringify([source.sourceKey, source.fileIndex]) &&
        ranges.some(([start, end]) => start <= part.end && end >= part.start));
      const fresh = selected.filter(part => owned.has(part) && !part.promise);
      if (fresh.length) {
        for (const part of fresh) part.loading = true;
        const copyWork = work?.copy(source, fresh.map(part => [part.start, part.end]), deferred);
        const startedAt = now();
        const finishRead = observeCopy?.(copyWork?.work);
        // Defer the read until every part names the same pending operation.
        const operation = Promise.resolve().then(() => readRanges(source, fresh.map(part => [part.start, part.end]), additionalBytes))
          .then(buffers => {
            if (buffers === null) return false;
            if (!Array.isArray(buffers) || buffers.length !== fresh.length || buffers.some((buffer, i) => !Buffer.isBuffer(buffer) || buffer.length !== sizeOf(fresh[i]))) {
              throw new Error("Original input reader returned incomplete ranges.");
            }
            for (let i = 0; i < fresh.length; i++) {
              fresh[i].buffer = buffers[i];
              fresh[i].claim?.residence("readable");
            }
            stats.copiedBytes += fresh.reduce((sum, part) => sum + sizeOf(part), 0);
            return true;
          }).catch(error => { for (const part of fresh) part.error = error; return false; }).then(ok => {
            copyWork?.finish(ok);
            finishRead?.();
            stats.copyMs += Math.max(0, now() - startedAt);
            for (const part of fresh) {
              part.loading = false;
              if (!ok) { part.failed = true; this.#discard(part); }
              else this.#discardUnused(part);
            }
            return ok;
          });
        for (const part of fresh) {
          part.promise = operation;
          part.ensure = null;
          if (copyWork) part.copyWork = copyWork.work;
        }
      }
      for (const part of selected) if (!part.promise) part.ensure();
      const answers = await Promise.all(selected.map(part => part.promise));
      const failure = selected.find(part => part.error);
      if (failure) throw failure.error;
      return !released && answers.every(Boolean);
    };
    for (const part of owned) part.ensure = () => copy(part.source, [[part.start, part.end]]);
    return {
      // The hold this lease is named by in the memory ledger.
      id,
      stats, additionalBytes,
      copy,
      endOf(source, start) {
        if (released) return null;
        const part = [...parts].find(part => part.file.key === JSON.stringify([source.sourceKey, source.fileIndex]) &&
          part.buffer && part.start <= start && part.end >= start);
        return part ? part.end + 1 : null;
      },
      slices(source, start, end, pin = false) {
        if (released) return null;
        const selected = [...parts].filter(part => part.file.key === JSON.stringify([source.sourceKey, source.fileIndex]) && part.start <= end && part.end >= start)
          .sort((a, b) => a.start - b.start);
        if (selected.some(part => !part.buffer || part.failed)) return null;
        const buffers = selected.map(part => part.buffer.subarray(Math.max(start, part.start) - part.start, Math.min(end, part.end) - part.start + 1));
        if (buffers.reduce((sum, buffer) => sum + buffer.length, 0) !== end - start + 1) return null;
        if (pin) this.pinParts(selected);
        return { buffers, release: pin ? this.releaseParts(selected) : () => {} };
      },
      // Bound separately because slices' `this` is the lease, not the store.
      pinParts: selected => this.#pin(selected, TRANSIENT),
      releaseParts: selected => this.#unpin(selected, TRANSIENT),
      release() {
        if (released) return;
        released = true;
        if (work) for (const [part, ranges] of demands) {
          part.claim?.demand(work.request, "demand-remove", ranges);
          if (part.charged) part.claim?.withdraw(work.request);
        }
        unpin();
      }
    };
  }
}

const sizeOf = part => part.end - part.start + 1;
