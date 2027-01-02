import { AsyncLocalStorage } from "node:async_hooks";

/** The name this memory is claimed under in the machine's budget. */
export const MEDIA_METADATA_CLAIMANT = "media metadata";

/** What one read, or one holder outside any read, has reserved, and the least it was refused at with that; no refusal: infinite. */
const accountOf = file => ({ file, own: 0, total: Number.POSITIVE_INFINITY, isOver: false });

/** Exact binary index ownership and pending growth under the shared budget. */
export class IndexMemory {
  #files = new Map();
  #held = 0;
  #packetBytes = 0;
  #allowed = 0;
  #revise;
  #changed;
  #revisionQueued = false;
  /** What `wanted()` was at the last revision asked for here. */
  #statedWanted = 0;
  #wakeQueued = false;
  /** Whether the wake that is queued comes whatever has room. */
  #isWakeDue = false;
  /** The accounts refused since the last wake. */
  #refused = new Set();
  /** The account of the read that runs, across the event loop. */
  #reading = new AsyncLocalStorage();
  #growthBytes;

  /**
   * @param {object} params
   * @param {() => void} params.reviseBudget
   * @param {() => void} params.changed
   * @param {number} [params.growthBytes] - What one growth of a table can
   *   take at most, kept free beyond what is held while anything is held. A
   *   table grows a block at a time, each twice the last; allowed exactly what
   *   it held, each growth was refused first and its whole read tried again:
   *   a soundtrack piece after a seek was refused three times and ready after
   *   53.7 s (r58, torrent-tv/meta#178).
   */
  constructor({ reviseBudget, changed, growthBytes = 0 }) {
    this.#revise = reviseBudget;
    this.#changed = changed;
    this.#growthBytes = growthBytes;
  }

  held() { return this.#held; }
  packetBytes() { return this.#packetBytes; }
  wanted() {
    const short = [...this.#files.values()].reduce((sum, file) => sum + Math.max(0, file.needed - file.held), 0);
    return this.#held + Math.max(short, this.#held > 0 ? this.#growthBytes : 0);
  }
  /** What is held and asked for, without the margin kept for growth. */
  required() {
    return this.#held + [...this.#files.values()].reduce((sum, file) => sum + Math.max(0, file.needed - file.held), 0);
  }

  allow(bytes) {
    const allowed = Math.max(0, bytes);
    if (allowed === this.#allowed) return;
    this.#allowed = allowed;
    this.#wake();
  }

  /** The waiting reads are tried again, and each states anew what it is refused. */
  #wake() {
    for (const file of this.#files.values()) file.leastNeed = Number.POSITIVE_INFINITY;
    for (const account of this.#refused) account.total = Number.POSITIVE_INFINITY;
    this.#refused.clear();
    this.#isWakeDue = false;
    this.#changed?.();
  }

  /**
   * Wake the waiting reads when one of them has room, which a release may make under an allowance that stays the same and no
   * other event tells, or when `#isWakeDue`. Compared is what each refused read still needs beside what is held now: its own
   * release changes both by the same bytes, so no read wakes itself (torrent-tv/meta#503).
   */
  #wakeIfRoom() {
    if (this.#wakeQueued) return;
    this.#wakeQueued = true;
    queueMicrotask(() => {
      this.#wakeQueued = false;
      if (this.#isWakeDue || this.#held + this.#leastNeed() <= this.#allowed) this.#wake();
    });
  }

  /** The least that any refused read still needs: of a read under way by what it has reserved now, of one that ended as it was then. */
  #leastNeed() {
    let least = Number.POSITIVE_INFINITY;
    for (const file of this.#files.values()) least = Math.min(least, file.leastNeed);
    for (const account of this.#refused) least = Math.min(least, account.total - account.own);
    return least;
  }

  /**
   * States the total `file` must hold for these bytes. The budget is asked when the file needs more than before, and when
   * more is wanted than at the last revision: another file may have taken the room that was given for the same total
   * (torrent-tv/meta#503). Noted for the wake is what the read must reserve in all; without an account, the bytes alone.
   */
  #refuse(file, bytes, account) {
    if (account) {
      account.total = Math.min(account.total, account.own + bytes);
      this.#refused.add(account);
    } else file.leastNeed = Math.min(file.leastNeed, bytes);
    const total = file.held + bytes;
    const isRaised = total > file.needed;
    if (isRaised) file.needed = total;
    if (isRaised || this.wanted() > this.#statedWanted) this.#requestRevision();
    return false;
  }

  /** The account of the read of this file that runs now, if any. */
  #readOf(file) {
    const account = this.#reading.getStore();
    return account?.file === file && !account.isOver ? account : null;
  }

  /** What a read that ends still needs stays as it is now. One that kept memory may have read what another of its file needs. */
  #endRead(account) {
    const { file } = account;
    account.isOver = true;
    this.#refused.delete(account);
    if (file.closed) return;
    const isOtherRefused = Number.isFinite(file.leastNeed) || [...this.#refused].some(other => other.file === file);
    file.leastNeed = Math.min(file.leastNeed, account.total - account.own);
    if (account.own > 0 && isOtherRefused) {
      this.#isWakeDue = true;
      this.#wakeIfRoom();
    }
  }

  #requestRevision() {
    if (this.#revisionQueued) return;
    this.#revisionQueued = true;
    queueMicrotask(() => {
      this.#revisionQueued = false;
      this.#statedWanted = this.wanted();
      this.#revise?.();
    });
  }

  forFile(sourceKey, fileIndex) {
    const key = JSON.stringify([sourceKey, fileIndex]);
    let file = this.#files.get(key);
    if (file) return file.memory;
    file = { sourceKey, held: 0, needed: 0, leastNeed: Number.POSITIVE_INFINITY, records: new Set(), closed: false };
    file.memory = {
      // Whether a reservation of this many bytes would succeed now. Asked by a
      // reader that keeps a refusal and does not reserve again before it fits,
      // so the need is stated here too: what the file took since the refusal
      // may have used up the need stated then (torrent-tv/meta#503).
      fits: bytes => !file.closed && (this.#held + bytes <= this.#allowed || this.#refuse(file, bytes, this.#readOf(file))),
      // Runs one read of the file and answers what it answers: what is reserved and
      // released meanwhile is counted as the read's own.
      reading: async read => {
        const account = accountOf(file);
        try { return await this.#reading.run(account, read); }
        finally { this.#endRead(account); }
      },
      // Whether a refused need of this file still stands: its reads then take
      // turns with those of the other such files (`ContainerOrchestrator`).
      isShort: () => file.needed > file.held,
      // Who refused these bytes, in bytes: what all files hold and may hold,
      // and the total this file must hold for them.
      refusalOf: bytes => ({ owner: MEDIA_METADATA_CLAIMANT, held: this.#held, allowed: this.#allowed, file: file.held + bytes }),
      forRecord: (record, kind = "packets") => {
        file.records.add(record);
        let disposed = false;
        // For what is reserved and released outside any read.
        const own = accountOf(file);
        return {
          reserve: bytes => {
            if (file.closed || disposed) return false;
            const account = this.#readOf(file) ?? own;
            if (this.#held + bytes > this.#allowed) return this.#refuse(file, bytes, account);
            account.own += bytes;
            file.held += bytes;
            this.#held += bytes;
            if (kind === "packets") this.#packetBytes += bytes;
            if (file.held >= file.needed) file.needed = 0;
            return true;
          },
          release: bytes => {
            (this.#readOf(file) ?? own).own -= bytes;
            file.held -= bytes;
            this.#held -= bytes;
            if (kind === "packets") this.#packetBytes -= bytes;
            this.#requestRevision();
            this.#wakeIfRoom();
          },
          dispose: () => { disposed = true; file.records.delete(record); }
        };
      }
    };
    this.#files.set(key, file);
    return file.memory;
  }

  forget(sourceKey) {
    for (const [key, file] of this.#files) {
      if (file.sourceKey !== sourceKey) continue;
      file.closed = true;
      file.needed = 0;
      for (const record of [...file.records]) record.dispose();
      this.#files.delete(key);
    }
    this.#requestRevision();
    this.#wake();
  }
}
