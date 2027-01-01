import { createHash, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import fileSystem from "node:fs/promises";
import { join } from "node:path";
import { readCaptureCheckpointReceipt, readCaptureCheckpointRequest } from "../contract/envelope.js";
import { actualTraceRecordKey } from "../contract/actual-trace.js";

const MAX_ARM_BYTES = 1024;
const MAX_LEASE_MS = 600_000;
const MAX_NONCES = 64;

// The byte bound is enforced by the caller before parsing. Check duplicate
// keys at each object level, including escaped spellings, before JSON.parse
// can collapse them.
export function parseCaptureJson(body) {
  try {
    const value = JSON.parse(body);
    const tokens = body.match(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g) ?? [];
    let cursor = 0;
    function scan() {
      const token = tokens[cursor++];
      if (token === "{") {
        const keys = new Set();
        while (tokens[cursor] !== "}") {
          const key = JSON.parse(tokens[cursor++]);
          if (keys.has(key)) throw new Error("duplicate");
          keys.add(key);
          cursor++; // colon
          scan();
          if (tokens[cursor] !== ",") break;
          cursor++;
        }
        cursor++;
      } else if (token === "[") {
        while (tokens[cursor] !== "]") {
          scan();
          if (tokens[cursor] !== ",") break;
          cursor++;
        }
        cursor++;
      }
    }
    scan();
    return value;
  } catch { return undefined; }
}

const exact = (value, fields) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
function tokenDigest(token) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length === 32 && bytes.toString("base64url") === token) return createHash("sha256").update(bytes).digest();
}

export function readCaptureControlBody(body) {
  if (!exact(body, ["token", "request"]) || !tokenDigest(body.token)) return;
  const request = readCaptureCheckpointRequest(body.request);
  if (request) return { token: body.token, request };
}

const matchingDigest = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const privateFile = info => info.isFile() && info.uid === process.geteuid?.() &&
  (info.mode & 0o7777) === 0o600 && info.nlink === 1 && info.size > 0 && info.size <= MAX_ARM_BYTES;
const sameFile = (a, b) => privateFile(a) && privateFile(b) &&
  ["dev", "ino", "size", "mode", "uid", "nlink", "mtimeMs", "ctimeMs"].every(k => a[k] === b[k]);
const sameMovedFile = (a, b) => privateFile(a) && privateFile(b) &&
  ["dev", "ino", "size", "mode", "uid", "nlink", "mtimeMs"].every(k => a[k] === b[k]);

export function createTraceCaptureControl({ stateDir, waitTrace, now = Date.now, monotonicNow = () => performance.now(), fs = fileSystem }) {
  let lease, claiming = false, closed = false, retryAt = -Infinity;
  const validExpiry = expiresAt => Number.isSafeInteger(expiresAt) && expiresAt > now() && expiresAt - now() <= MAX_LEASE_MS;
  const clear = active => {
    if (lease !== active) return;
    lease = undefined;
    clearTimeout(active.timer);
    active.abort.abort();
  };
  const alive = active => validExpiry(active.expiry) && monotonicNow() < active.deadline;
  const sameLifecycle = (old, next) => old.state === next.state && old.generation === next.generation &&
    old.workerOwner === next.workerOwner && old.proxyOwner === next.proxyOwner;
  async function claim(request, digest, signal) {
    if (!stateDir || closed || claiming || monotonicNow() < retryAt || request.phase !== "start" || signal?.aborted ||
        !constants.O_NOFOLLOW || !constants.O_NONBLOCK) return;
    claiming = true;
    let handle, holder;
    try {
      const path = join(stateDir, "trace-capture-arm.json");
      handle = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const before = await handle.stat();
      if (!privateFile(before)) return;
      const buffer = Buffer.alloc(MAX_ARM_BYTES + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== before.size || !sameFile(before, await handle.stat())) return;
      const arm = parseCaptureJson(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytesRead)));
      if (!exact(arm, ["version", "page", "capture", "tokenSha256", "expiresAt"]) || arm.version !== 1 ||
          arm.page !== request.page || arm.capture !== request.capture || !validExpiry(arm.expiresAt) ||
          typeof arm.tokenSha256 !== "string" || !/^[0-9a-f]{64}$/.test(arm.tokenSha256) ||
          !matchingDigest(digest, Buffer.from(arm.tokenSha256, "hex")) || closed || signal?.aborted) return;
      const native = waitTrace.checkpointLifecycle();
      if (!["active", "unobserved"].includes(native.state)) return;
      holder = await fs.mkdtemp(join(stateDir, ".trace-capture-consume-"));
      // mkdtemp creates a private, exclusive holder. Never unlink a moved
      // inode other than the one authenticated through our open descriptor.
      const moved = join(holder, "arm.json");
      await fs.rename(path, moved);
      const movedInfo = await fs.lstat(moved);
      if (!sameMovedFile(before, movedInfo) || !sameFile(movedInfo, await handle.stat())) return;
      await fs.unlink(moved);
      await fs.rmdir(holder);
      holder = undefined;
      if (closed || signal?.aborted || !validExpiry(arm.expiresAt) || !sameLifecycle(native, waitTrace.checkpointLifecycle())) return;
      const active = { page: arm.page, capture: arm.capture, digest, expiry: arm.expiresAt,
        deadline: monotonicNow() + arm.expiresAt - now(), native, abort: new AbortController(), nonces: new Set() };
      lease = active;
      active.timer = setTimeout(() => clear(active), Math.max(0, active.expiry - now()));
      active.timer.unref?.();
      return active;
    } catch { return undefined; }
    finally {
      try { await handle?.close(); } catch { /* Do not reuse the descriptor. */ }
      claiming = false;
      if (!lease) retryAt = monotonicNow() + 250;
    }
  }

  return {
    async checkpoint(body, { signal } = {}) {
      const parsed = readCaptureControlBody(body);
      if (!parsed || closed || signal?.aborted) return;
      const { request } = parsed;
      const digest = tokenDigest(parsed.token);
      let active = lease;
      if (active && !alive(active)) { clear(active); active = undefined; }
      if (!active) active = await claim(request, digest, signal);
      if (!active || lease !== active || active.busy || active.page !== request.page || active.capture !== request.capture ||
          !matchingDigest(active.digest, digest) || active.nonces.has(request.checkpoint) || active.nonces.size >= MAX_NONCES ||
          (active.nonces.size === 0) !== (request.phase === "start") ||
          active.nonces.size === MAX_NONCES - 1 && request.phase !== "end") return;
      const initial = active.native;
      const currentNative = () => {
        const next = waitTrace.checkpointLifecycle();
        return sameLifecycle(initial, next) || request.phase === "start" && initial.state === "unobserved" &&
          next.state === "active" && next.generation === initial.generation + 1 && next.proxyOwner === initial.proxyOwner;
      };
      if (!currentNative()) { clear(active); return; }
      const demand = request.phase === "sample" ? waitTrace.checkpointDemandOf(request.page, request.scope) : () => true;
      if (!demand?.()) return;
      active.busy = true;
      active.nonces.add(request.checkpoint);
      const cancel = () => clear(active);
      signal?.addEventListener("abort", cancel, { once: true });
      const isCurrent = () => lease === active && !signal?.aborted && !active.abort.signal.aborted &&
        alive(active) && currentNative() && demand();
      let abortListener;
      try {
        if (!isCurrent()) return cancel();
        const aborted = new Promise(resolve => {
          abortListener = () => resolve(undefined);
          active.abort.signal.addEventListener("abort", abortListener, { once: true });
        });
        const response = await Promise.race([waitTrace.captureCheckpoint(request, { isCurrent, signal: active.abort.signal }), aborted]);
        const receipt = readCaptureCheckpointReceipt(response);
        if (!receipt || !isCurrent()) return cancel();
        const { worker, proxy, ...echo } = receipt;
        const native = waitTrace.checkpointLifecycle();
        if (actualTraceRecordKey(echo) !== actualTraceRecordKey(request) || native.state !== "active" ||
            native.workerOwner !== worker.owner || native.proxyOwner !== proxy.owner ||
            active.workerEpoch !== undefined && (active.workerEpoch !== worker.epoch || active.proxyEpoch !== proxy.epoch)) return cancel();
        active.native = native;
        active.workerEpoch = worker.epoch;
        active.proxyEpoch = proxy.epoch;
        if (request.phase === "end") clear(active);
        return receipt;
      } catch { cancel(); }
      finally {
        signal?.removeEventListener("abort", cancel);
        if (abortListener) active.abort.signal.removeEventListener("abort", abortListener);
        active.busy = false;
      }
    },
    close() { closed = true; if (lease) clear(lease); }
  };
}
